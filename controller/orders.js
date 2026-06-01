// controller/orders.js
import pool from "../db.js";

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
    AND COALESCE(o.status, 'completed') <> 'deleted'
  GROUP BY o.id
  ORDER BY o.created_at DESC
`;

  const { rows } = await pool.query(q, params);
  res.json(rows);
};

// render halaman struk untuk satu order
export const getOrderReceipt = async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).send("Invalid order id");
  }

  try {
    const { rows } = await pool.query(
      `SELECT 
         o.id,
         o.total,
         o.metode_pembayaran,
         o.note,
         o.metadata,
         o.created_by,
         o.created_at,
         MAX(u.full_name) AS cashier_name,
         to_char(timezone('Asia/Jakarta', o.created_at), 'YYYY-MM-DD HH24:MI') AS created_wib,
         COALESCE(
           json_agg(
             json_build_object(
               'product_name', oi.product_name,
               'product_price', oi.product_price,
               'quantity', oi.quantity,
               'subtotal', oi.subtotal
             )
           ) FILTER (WHERE oi.id IS NOT NULL),
           '[]'::json
         ) AS items
       FROM orders o
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN users u ON u.id = o.created_by
       WHERE o.id = $1
         AND COALESCE(o.status, 'completed') <> 'deleted'
       GROUP BY o.id, o.metadata, o.created_by`,
      [id]
    );

    if (!rows.length) return res.status(404).send("Order tidak ditemukan");
    const row = rows[0];
    const metadata = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
    const order = {
      id: row.id,
      code: `ORD-${String(row.id).padStart(5, '0')}`,
      total: Number(row.total || 0),
      paymentMethod: row.metode_pembayaran || '-',
      note: row.note || '',
      cashierName: row.cashier_name || metadata.cashier_name || '',
      cashReceived: Number.isFinite(Number(metadata.cash_received)) ? Number(metadata.cash_received) : null,
      cashChange: Number.isFinite(Number(metadata.cash_change)) ? Number(metadata.cash_change) : null,
      createdAtLabel: row.created_wib,
      items: Array.isArray(row.items) ? row.items : []
    };

    const shop = {
      name: process.env.SHOP_NAME || 'Abusan Karawaci',
      address: process.env.SHOP_ADDRESS || '',
      phone: process.env.SHOP_PHONE || ''
    };

    const paper = (req.query.paper === '80') ? '80' : '58';
    const auto = req.query.auto === '1';
    const plain = req.query.plain === '1';
    const tailFeedMm = (() => {
      const q = Number(req.query.tail);
      if (Number.isFinite(q) && q >= 0 && q <= 50) return Math.round(q);
      const envVal = Number(process.env.RECEIPT_TAIL_MM);
      if (Number.isFinite(envVal) && envVal >= 0 && envVal <= 50) return Math.round(envVal);
      return 12; // default 12mm
    })();

    res.render('receipt', { order, shop, paper, auto, tailFeedMm, plain });
  } catch (e) {
    console.error(e);
    res.status(500).send('Gagal memuat struk');
  }
};

// render struk untuk order terbaru (by created_at desc)
export const getLatestOrderReceipt = async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT id FROM orders WHERE COALESCE(status, 'completed') <> 'deleted' ORDER BY created_at DESC LIMIT 1"
    );
    if (!rows.length) return res.status(404).send("Belum ada order");

    const id = rows[0].id;
    const allowed = ["paper", "auto", "tail"]; // teruskan opsi print
    const qs = new URLSearchParams();
    for (const k of allowed) {
      if (Object.prototype.hasOwnProperty.call(req.query, k)) {
        qs.set(k, String(req.query[k]));
      }
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return res.redirect(`/receipt/${id}${suffix}`);
  } catch (e) {
    console.error(e);
    return res.status(500).send("Gagal memuat order terbaru");
  }
};
