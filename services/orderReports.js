import pool from '../db.js';
import { recordOrderLog, calculateOrderChanges } from './orderLogs.js';

const normaliseDateInput = (value) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
};

const ensureRange = ({ startDate, endDate }) => {
  const start = normaliseDateInput(startDate);
  const end = normaliseDateInput(endDate);
  if (!start || !end) {
    throw new Error('Start date dan end date wajib diisi untuk rekap order.');
  }
  return { start, end };
};

const normaliseItemsPayload = (items) => {
  if (!items) return [];
  const list = Array.isArray(items) ? items : Object.values(items);
  return list
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const parsedId = Number.parseInt(entry.id, 10);
      const parsedQty = Number.parseInt(entry.quantity, 10);
      if (!Number.isInteger(parsedId) || parsedId <= 0) return null;
      if (!Number.isInteger(parsedQty) || parsedQty < 0) return null;
      return { id: parsedId, quantity: parsedQty };
    })
    .filter(Boolean);
};

const toOrderCode = (id) => {
  if (!Number.isInteger(id) || id <= 0) return null;
  return `ORD-${String(id).padStart(5, '0')}`;
};

const buildItemsFromSnapshotRow = (rowItems) => {
  if (!Array.isArray(rowItems)) return [];
  return rowItems.map((item) => ({
    id: item.id,
    productId: item.product_id,
    productName: item.product_name,
    productPrice: Number(item.product_price ?? 0),
    quantity: Number(item.quantity ?? 0),
    subtotal: Number(item.subtotal ?? 0)
  }));
};

const toIsoString = (value) => {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const normaliseCurrencyInput = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(String(value).replace(/[^\d.-]/g, ''));
  return Number.isFinite(numeric) ? numeric : null;
};

async function fetchOrderSnapshot(client, orderId) {
  const { rows } = await client.query(
    `
      SELECT
        o.id,
        o.total,
        o.metode_pembayaran,
        o.note,
        o.created_at,
        o.metadata,
        COALESCE(SUM(oi.quantity), 0) AS item_count,
        COALESCE(string_agg(oi.product_name || ' x' || oi.quantity, ', ' ORDER BY oi.id), '') AS item_summary,
        COALESCE(
          jsonb_agg(
            jsonb_build_object(
              'id', oi.id,
              'product_id', oi.product_id,
              'product_name', oi.product_name,
              'product_price', oi.product_price,
              'quantity', oi.quantity,
              'subtotal', oi.subtotal
            )
            ORDER BY oi.id
          ) FILTER (WHERE oi.id IS NOT NULL),
          '[]'::jsonb
        ) AS items
      FROM orders o
      LEFT JOIN order_items oi ON oi.order_id = o.id
      WHERE o.id = $1
        AND COALESCE(o.status, 'completed') <> 'deleted'
      GROUP BY o.id
    `,
    [orderId]
  );

  const row = rows[0];
  if (!row) return null;

  const items = buildItemsFromSnapshotRow(row.items);
  const itemCount = Number(row.item_count ?? 0);
  const itemSummary = row.item_summary || (items.length ? items.map((item) => `${item.productName} x${item.quantity}`).join(', ') : '');

  return {
    id: row.id,
    code: toOrderCode(row.id),
    total: Number(row.total ?? 0),
    paymentMethod: row.metode_pembayaran || null,
    cashReceived: Number.isFinite(Number(row.metadata?.cash_received)) ? Number(row.metadata.cash_received) : null,
    cashChange: Number.isFinite(Number(row.metadata?.cash_change)) ? Number(row.metadata.cash_change) : null,
    metadata: row.metadata && typeof row.metadata === 'object' ? row.metadata : {},
    note: row.note || '',
    createdAt: toIsoString(row.created_at),
    itemCount,
    itemSummary,
    items
  };
}

export async function getOrderRecap({ startDate, endDate }) {
  const { start, end } = ensureRange({ startDate, endDate });

  const params = [start, end];

  const ordersQuery = pool.query(
    `
    SELECT 
      o.id,
      o.total,
      o.note,
      o.metode_pembayaran,
      o.metadata,
      o.created_at,
      COALESCE(MAX(u.full_name), '') AS cashier_name,
      COALESCE(SUM(oi.quantity), 0) AS item_count,
      COALESCE(SUM(oi.subtotal), 0) AS item_total,
      COALESCE(string_agg(oi.product_name || ' x' || oi.quantity, ', ' ORDER BY oi.id), '') AS item_summary,
      COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', oi.id,
            'product_id', oi.product_id,
            'product_name', oi.product_name,
            'product_price', oi.product_price,
            'quantity', oi.quantity,
            'subtotal', oi.subtotal
          )
          ORDER BY oi.id
        ) FILTER (WHERE oi.id IS NOT NULL),
        '[]'::jsonb
      ) AS items
    FROM orders o
    LEFT JOIN order_items oi ON oi.order_id = o.id
    LEFT JOIN users u ON u.id = o.created_by
    WHERE o.created_at >= $1::timestamptz
      AND o.created_at < $2::timestamptz + INTERVAL '1 day'
      AND COALESCE(o.status, 'completed') <> 'deleted'
    GROUP BY o.id
    ORDER BY o.created_at DESC
    `,
    params
  );

  const perDayQuery = pool.query(
    `
    WITH day_orders AS (
      SELECT 
        o.id,
        o.total,
        timezone('Asia/Jakarta', o.created_at)::date AS day,
        COALESCE(SUM(oi.quantity), 0) AS items_sold
      FROM orders o
      LEFT JOIN order_items oi ON oi.order_id = o.id
      WHERE o.created_at >= $1::timestamptz
        AND o.created_at < $2::timestamptz + INTERVAL '1 day'
        AND COALESCE(o.status, 'completed') <> 'deleted'
      GROUP BY o.id, day
    )
    SELECT
      day,
      COUNT(*) AS total_orders,
      COALESCE(SUM(total), 0) AS revenue,
      COALESCE(AVG(total), 0) AS average_order,
      COALESCE(SUM(items_sold), 0) AS items_sold
    FROM day_orders
    GROUP BY day
    ORDER BY day ASC
    `,
    params
  );

  const [ordersResult, perDayResult] = await Promise.all([ordersQuery, perDayQuery]);

  const orders = ordersResult.rows.map((row) => ({
    id: row.id,
    total: Number(row.total ?? 0),
    note: row.note,
    paymentMethod: row.metode_pembayaran || 'Tidak diketahui',
    cashierName: row.cashier_name || '',
    metadata: row.metadata || {},
    createdAt: row.created_at,
    itemCount: Number(row.item_count ?? 0),
    itemTotal: Number(row.item_total ?? 0),
    itemSummary: row.item_summary || '',
    items: Array.isArray(row.items) ? row.items : []
  }));

  const dailySummaries = perDayResult.rows.map((row) => ({
    day: row.day,
    totalOrders: Number(row.total_orders ?? 0),
    revenue: Number(row.revenue ?? 0),
    averageOrder: Number(row.average_order ?? 0),
    itemsSold: Number(row.items_sold ?? 0)
  }));

  return { orders, dailySummaries };
}

// Ringkasan per jam (WIB) untuk rentang satu hari.
// Menghasilkan 24 bucket (00-23) termasuk yang nol agar tabel konsisten.
export async function getHourlySummaryRange({ startDate, endDate }) {
  const start = normaliseDateInput(startDate);
  const end = normaliseDateInput(endDate);
  if (!start || !end) throw new Error('Start/end wajib diisi untuk hourly summary');

  const { rows } = await pool.query(
    `WITH base AS (
       SELECT
         EXTRACT(HOUR FROM timezone('Asia/Jakarta', o.created_at))::int AS hour,
         COUNT(*) AS total_orders,
         COALESCE(SUM(o.total), 0) AS revenue
       FROM orders o
       WHERE o.created_at >= $1::timestamptz
         AND o.created_at <  $2::timestamptz + INTERVAL '1 day'
         AND COALESCE(o.status, 'completed') <> 'deleted'
       GROUP BY 1
     )
     SELECT h AS hour,
            COALESCE(b.total_orders, 0) AS total_orders,
            COALESCE(b.revenue, 0) AS revenue
     FROM generate_series(0,23) h
     LEFT JOIN base b ON b.hour = h
     ORDER BY h ASC`,
    [start, end]
  );

  return rows.map(r => ({
    hour: Number(r.hour || 0),
    totalOrders: Number(r.total_orders || 0),
    revenue: Number(r.revenue || 0)
  }));
}

export async function updateOrderWithItems({ id, metodePembayaran, note, createdAt, items, cashReceived, cashChange, actor }) {
  const parsedId = Number.parseInt(id, 10);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    throw new Error('ID order tidak valid.');
  }

  const cleanMetode = metodePembayaran ? metodePembayaran.trim() : null;
  const cleanNote = note ? note.trim() : null;
  const cleanCashReceived = normaliseCurrencyInput(cashReceived);
  const cleanCashChange = normaliseCurrencyInput(cashChange);
  const cleanCreatedAt = createdAt ? new Date(createdAt) : null;
  if (cleanCreatedAt && Number.isNaN(cleanCreatedAt.getTime())) {
    throw new Error('Tanggal order tidak valid.');
  }

  const normalisedItems = normaliseItemsPayload(items);
  if (!normalisedItems.length) {
    throw new Error('Order harus memiliki minimal satu item.');
  }

  const payloadMap = new Map(normalisedItems.map((item) => [item.id, item.quantity]));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const beforeSnapshot = await fetchOrderSnapshot(client, parsedId);
    if (!beforeSnapshot) {
      throw new Error('Order tidak ditemukan.');
    }

    if (!beforeSnapshot.items.length) {
      throw new Error('Order tidak memiliki item.');
    }

    const allowedIds = new Set(beforeSnapshot.items.map((item) => Number(item.id)));
    for (const itemId of payloadMap.keys()) {
      if (!allowedIds.has(itemId)) {
        throw new Error('Item order tidak valid.');
      }
    }

    let newTotal = 0;
    let totalItems = 0;

    for (const item of beforeSnapshot.items) {
      const itemId = Number(item.id);
      const quantity = payloadMap.has(itemId) ? payloadMap.get(itemId) : 0;

      if (quantity <= 0) {
        await client.query('DELETE FROM order_items WHERE id = $1', [itemId]);
        continue;
      }

      const price = Number(item.productPrice ?? 0);
      const subtotal = price * quantity;
      newTotal += subtotal;
      totalItems += quantity;

      await client.query(
        `UPDATE order_items SET quantity = $2, subtotal = $3 WHERE id = $1`,
        [itemId, quantity, subtotal]
      );
    }

    if (newTotal <= 0) {
      throw new Error('Total order tidak boleh nol.');
    }

    const nextPaymentMethod = cleanMetode || beforeSnapshot.paymentMethod || 'Tunai';
    const nextMetadata = {
      ...(beforeSnapshot.metadata && typeof beforeSnapshot.metadata === 'object' ? beforeSnapshot.metadata : {})
    };
    if (nextPaymentMethod === 'Tunai') {
      nextMetadata.cash_received = cleanCashReceived;
      nextMetadata.cash_change = cleanCashChange;
    } else {
      delete nextMetadata.cash_received;
      delete nextMetadata.cash_change;
    }

    await client.query(
      `UPDATE orders
          SET total = $2,
              metode_pembayaran = $3,
              note = $4,
              created_at = COALESCE($5::timestamptz, created_at),
              metadata = $6::jsonb
        WHERE id = $1`,
      [parsedId, newTotal, cleanMetode, cleanNote, cleanCreatedAt, JSON.stringify(nextMetadata)]
    );

    const afterSnapshot = await fetchOrderSnapshot(client, parsedId);
    if (!afterSnapshot) {
      throw new Error('Order tidak dapat dimuat setelah diperbarui.');
    }
    const changes = calculateOrderChanges(beforeSnapshot, afterSnapshot);
    if (changes.length) {
      await recordOrderLog(
        {
          action: 'update',
          orderId: parsedId,
          actor,
          before: beforeSnapshot,
          after: afterSnapshot,
          changes
        },
        client
      );
    }

    await client.query('COMMIT');
    return { id: parsedId, total: newTotal, items: totalItems };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteOrder({ id, actor }) {
  const parsedId = Number.parseInt(id, 10);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    throw new Error('ID order tidak valid.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const beforeSnapshot = await fetchOrderSnapshot(client, parsedId);
    if (!beforeSnapshot) {
      throw new Error('Order tidak ditemukan.');
    }

    await client.query(
      `UPDATE orders
          SET status = 'deleted',
              deleted_at = NOW(),
              deleted_by = $2,
              delete_reason = COALESCE(delete_reason, 'Dihapus langsung dari dashboard owner.')
        WHERE id = $1
        RETURNING id`,
      [parsedId, actor?.id ?? null]
    );

    const changes = calculateOrderChanges(beforeSnapshot, null);
    await recordOrderLog(
      {
        action: 'delete',
        orderId: parsedId,
        actor,
        before: beforeSnapshot,
        after: null,
        changes
      },
      client
    );

    await client.query('COMMIT');
    return { id: parsedId };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
