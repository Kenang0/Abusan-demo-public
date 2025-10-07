// controller/orders.js
import pool from "../db.js";
import { appendOrderToSheet, isGoogleSheetsConfigured } from "../services/googleSheets.js";

const SAFE_SOURCE = "pos-web";

// buat pesanan baru
export const createOrder = async (req, res) => {
  const { items = [], metode_pembayaran = "Tunai", note = null } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ success: false, message: "Items kosong." });
  }

  const total = items.reduce(
    (s, it) => s + Number(it.subtotal || (it.product_price * it.quantity) || 0),
    0
  );

  const client = await pool.connect();
  const orderItems = [];
  try {
    await client.query("BEGIN");

    const { rows } = await client.query(
      `INSERT INTO orders (total, note, metode_pembayaran, metadata)
       VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
      [total, note, metode_pembayaran, { source: SAFE_SOURCE }]
    );
    const { id: orderId, created_at: createdAt } = rows[0];
    const orderCode = `ORD-${String(orderId).padStart(5, "0")}`;

    for (const rawItem of items) {
      const productId = rawItem.product_id ?? null;
      const name = rawItem.product_name;
      const price = Number(rawItem.product_price);
      const quantity = Number(rawItem.quantity);
      const subtotal = Number(rawItem.subtotal || (price * quantity));

      orderItems.push({
        product_id: productId,
        product_name: name,
        product_price: price,
        quantity,
        subtotal
      });

      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, product_price, quantity, subtotal)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [orderId, productId, name, price, quantity, subtotal]
      );
    }

    await client.query("COMMIT");
    res.json({ success: true, order_id: orderId });

    if (isGoogleSheetsConfigured()) {
      const orderPayload = {
        id: orderId,
        code: orderCode,
        total,
        paymentMethod: metode_pembayaran,
        createdAt
      };

      appendOrderToSheet({ order: orderPayload, items: orderItems }).catch((error) => {
        console.error("Gagal menyinkronkan pesanan ke Google Sheets:", error);
      });
    }
  } catch (e) {
    await client.query("ROLLBACK");
    console.error(e);
    res.status(500).json({ success: false, message: "DB error." });
  } finally {
    client.release();
  }
};

// ambil rekap pesanan
export const getRekapOrders = async (req, res) => {
  const { range, start, end } = req.query;
  let where = "";
  let params = [];

  if (range === "today") {
    where = "o.created_at::date = CURRENT_DATE";
  } else if (range === "week") {
    where = "o.created_at >= date_trunc('week', CURRENT_DATE)";
  } else if (range === "month") {
    where = "o.created_at >= date_trunc('month', CURRENT_DATE)";
  } else if (range === "custom" && start && end) {
    params.push(start, end);
    where = "o.created_at::date BETWEEN $1 AND $2";
  } else {
    where = "true";
  }

 const q = `
  SELECT
    o.id,
    o.total,
    o.metode_pembayaran,
    to_char(o.created_at, 'YYYY-MM-DD HH24:MI') AS created_wib,
    COALESCE(
      json_agg(
        json_build_object(
          'product_name', oi.product_name,
          'product_price', oi.product_price,
          'quantity', oi.quantity,
          'subtotal', oi.subtotal,
          'photo', p.photo
        )
      ) FILTER (WHERE oi.id IS NOT NULL),
      '[]'::json
    ) AS items
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id
  LEFT JOIN products p ON p.id = oi.product_id
  WHERE ${where}
  GROUP BY o.id
  ORDER BY o.created_at DESC
`;

  const { rows } = await pool.query(q, params);
  res.json(rows);
};
