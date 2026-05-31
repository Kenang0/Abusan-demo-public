import pool from '../db.js';

let tableReady = false;

async function ensureTable() {
  if (tableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS order_logs (
      id SERIAL PRIMARY KEY,
      order_id INTEGER NOT NULL,
      action VARCHAR(32) NOT NULL,
      actor_id INTEGER,
      actor_name VARCHAR(120),
      actor_email VARCHAR(120),
      before_data JSONB,
      after_data JSONB,
      change_summary JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  tableReady = true;
}

const FIELD_DEFINITIONS = [
  { key: 'total', label: 'Total Pembayaran' },
  { key: 'paymentMethod', label: 'Metode Pembayaran' },
  { key: 'cashReceived', label: 'Uang Diterima' },
  { key: 'cashChange', label: 'Kembalian' },
  { key: 'note', label: 'Catatan' },
  { key: 'createdAt', label: 'Tanggal Order' }
];

const toNumber = (value) => {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isNaN(num) ? null : num;
};

const normaliseFieldValue = (field, value) => {
  if (value === null || value === undefined) return null;
  switch (field) {
    case 'total':
    case 'cashReceived':
    case 'cashChange':
      return toNumber(value);
    case 'createdAt': {
      const date = value instanceof Date ? value : new Date(value);
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
    }
    case 'note':
      return String(value).trim();
    default:
      return String(value).trim();
  }
};

const equalValues = (left, right) => {
  if (left === right) return true;
  if (left === null || right === null) return left === right;
  if (typeof left === 'number' || typeof right === 'number') {
    return Number(left) === Number(right);
  }
  return false;
};

const normaliseItem = (item = {}) => {
  const productId = item.productId ?? item.product_id ?? null;
  const id = item.id ?? productId ?? null;
  return {
    id,
    productId,
    productName: item.productName ?? item.product_name ?? `Item #${id ?? '?'}`,
    quantity: toNumber(item.quantity) ?? 0,
    subtotal: toNumber(item.subtotal) ?? 0,
    productPrice: toNumber(item.productPrice ?? item.product_price)
  };
};

const toItemMap = (items = []) => {
  const map = new Map();
  items.forEach((raw) => {
    const item = normaliseItem(raw);
    const key = String(item.id ?? item.productId);
    map.set(key, item);
  });
  return map;
};

export function calculateOrderChanges(before, after) {
  if (before && !after) {
    return [
      {
        field: 'order',
        label: 'Order',
        type: 'order',
        changeType: 'deleted',
        before: {
          total: before.total ?? null,
          paymentMethod: before.paymentMethod ?? null,
          itemCount: before.itemCount ?? null
        },
        after: null
      }
    ];
  }

  if (!before && after) {
    return [
      {
        field: 'order',
        label: 'Order',
        type: 'order',
        changeType: 'created',
        before: null,
        after: {
          total: after.total ?? null,
          paymentMethod: after.paymentMethod ?? null,
          itemCount: after.itemCount ?? null
        }
      }
    ];
  }

  if (!before || !after) return [];

  const changes = [];

  FIELD_DEFINITIONS.forEach((field) => {
    const beforeRaw = before[field.key] ?? null;
    const afterRaw = after[field.key] ?? null;
    const beforeValue = normaliseFieldValue(field.key, beforeRaw);
    const afterValue = normaliseFieldValue(field.key, afterRaw);
    if (!equalValues(beforeValue, afterValue)) {
      changes.push({
        field: field.key,
        label: field.label,
        type: 'field',
        changeType: 'updated',
        before: beforeRaw ?? null,
        after: afterRaw ?? null
      });
    }
  });

  const beforeItems = toItemMap(before.items);
  const afterItems = toItemMap(after.items);
  const itemKeys = new Set([...beforeItems.keys(), ...afterItems.keys()]);

  itemKeys.forEach((key) => {
    const beforeItem = beforeItems.get(key) ?? null;
    const afterItem = afterItems.get(key) ?? null;

    if (!beforeItem && afterItem) {
      changes.push({
        field: `item:${key}`,
        label: afterItem.productName,
        type: 'item',
        changeType: 'added',
        before: null,
        after: {
          quantity: afterItem.quantity,
          subtotal: afterItem.subtotal,
          productPrice: afterItem.productPrice
        },
        meta: { itemId: afterItem.id, productId: afterItem.productId }
      });
      return;
    }

    if (beforeItem && !afterItem) {
      changes.push({
        field: `item:${key}`,
        label: beforeItem.productName,
        type: 'item',
        changeType: 'removed',
        before: {
          quantity: beforeItem.quantity,
          subtotal: beforeItem.subtotal,
          productPrice: beforeItem.productPrice
        },
        after: null,
        meta: { itemId: beforeItem.id, productId: beforeItem.productId }
      });
      return;
    }

    if (!beforeItem || !afterItem) return;

    const quantityEqual = beforeItem.quantity === afterItem.quantity;
    const subtotalEqual = beforeItem.subtotal === afterItem.subtotal;

    if (!quantityEqual || !subtotalEqual) {
      changes.push({
        field: `item:${key}`,
        label: afterItem.productName || beforeItem.productName,
        type: 'item',
        changeType: 'updated',
        before: {
          quantity: beforeItem.quantity,
          subtotal: beforeItem.subtotal,
          productPrice: beforeItem.productPrice
        },
        after: {
          quantity: afterItem.quantity,
          subtotal: afterItem.subtotal,
          productPrice: afterItem.productPrice
        },
        meta: { itemId: afterItem.id ?? beforeItem.id, productId: afterItem.productId ?? beforeItem.productId }
      });
    }
  });

  return changes;
}

const parseMaybeJson = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch (err) {
      return null;
    }
  }
  return value;
};

export async function recordOrderLog({ action, orderId, actor, before, after, changes }, client) {
  if (!action) throw new Error('Action log pemesanan wajib diisi.');
  if (!orderId) throw new Error('Order ID log pemesanan wajib diisi.');
  await ensureTable();
  const runner = client ?? pool;
  const actorId = actor?.id ?? actor?.userId ?? null;
  const actorName = actor?.full_name ?? actor?.name ?? null;
  const actorEmail = actor?.email ?? null;

  const beforeJson = before ? JSON.stringify(before) : null;
  const afterJson = after ? JSON.stringify(after) : null;
  const changeJson = Array.isArray(changes) && changes.length ? JSON.stringify(changes) : null;

  await runner.query(
    `INSERT INTO order_logs (action, order_id, actor_id, actor_name, actor_email, before_data, after_data, change_summary)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb)`,
    [action, orderId, actorId, actorName, actorEmail, beforeJson, afterJson, changeJson]
  );
}

export async function fetchOrderLogs(options = 200) {
  await ensureTable();
  const config = typeof options === 'number' ? { limit: options } : (options || {});
  const unlimited = String(config.limit || '').toLowerCase() === 'all';
  const safeLimit = Number.isInteger(config.limit) && config.limit > 0 ? config.limit : 200;
  const params = [];
  const where = [];

  if (config.startDate instanceof Date && !Number.isNaN(config.startDate.getTime())) {
    params.push(config.startDate);
    where.push(`l.created_at >= $${params.length}`);
  }

  if (config.endDate instanceof Date && !Number.isNaN(config.endDate.getTime())) {
    params.push(config.endDate);
    where.push(`l.created_at < $${params.length}`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limitSql = unlimited ? '' : `LIMIT $${params.length + 1}`;
  if (!unlimited) {
    params.push(safeLimit);
  }

  const { rows } = await pool.query(
    `SELECT
        l.id,
        l.action,
        l.order_id,
        l.actor_id,
        l.actor_name,
        l.actor_email,
        l.before_data,
        l.after_data,
        l.change_summary,
        l.created_at,
        o.created_by AS cashier_id,
        COALESCE(cashier.full_name, o.metadata->>'cashier_name', '') AS cashier_name,
        COALESCE(cashier.email, '') AS cashier_email
       FROM order_logs l
       LEFT JOIN orders o ON o.id = l.order_id
       LEFT JOIN users cashier ON cashier.id = o.created_by
       ${whereSql}
       ORDER BY l.created_at DESC
       ${limitSql}`,
    params
  );

  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    orderId: row.order_id,
    actorId: row.actor_id,
    actorName: row.actor_name,
    actorEmail: row.actor_email,
    cashierId: row.cashier_id,
    cashierName: row.cashier_name,
    cashierEmail: row.cashier_email,
    createdAt: row.created_at,
    before: parseMaybeJson(row.before_data),
    after: parseMaybeJson(row.after_data),
    changeSummary: parseMaybeJson(row.change_summary) ?? []
  }));
}
