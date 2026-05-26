import pool from '../db.js';

let tableReady = false;

async function ensureTable() {
  if (tableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS order_draft_logs (
      id SERIAL PRIMARY KEY,
      draft_id BIGINT NOT NULL,
      request_id BIGINT,
      action VARCHAR(64) NOT NULL,
      actor_id INTEGER,
      actor_name VARCHAR(120),
      actor_email VARCHAR(120),
      target_user_id INTEGER,
      target_user_name VARCHAR(120),
      target_user_email VARCHAR(120),
      note TEXT,
      before_data JSONB,
      after_data JSONB,
      change_summary JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  tableReady = true;
}

const FIELD_DEFINITIONS = [
  { key: 'status', label: 'Status Draft' },
  { key: 'paymentMethod', label: 'Metode Pembayaran' },
  { key: 'note', label: 'Catatan' },
  { key: 'total', label: 'Total Pembayaran' },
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
      return toNumber(value);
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
    productPrice: toNumber(item.productPrice ?? item.product_price),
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

export function calculateDraftChanges(before, after) {
  if (!before && !after) return [];

  const changes = [];

  FIELD_DEFINITIONS.forEach((field) => {
    const beforeRaw = before?.[field.key] ?? null;
    const afterRaw = after?.[field.key] ?? null;
    const beforeValue = normaliseFieldValue(field.key, beforeRaw);
    const afterValue = normaliseFieldValue(field.key, afterRaw);
    if (!equalValues(beforeValue, afterValue)) {
      changes.push({
        field: field.key,
        label: field.label,
        type: 'field',
        changeType: 'updated',
        before: beforeRaw,
        after: afterRaw,
      });
    }
  });

  const beforeItems = toItemMap(before?.items || []);
  const afterItems = toItemMap(after?.items || []);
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
          productPrice: afterItem.productPrice,
        },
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
          productPrice: beforeItem.productPrice,
        },
        after: null,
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
          productPrice: beforeItem.productPrice,
        },
        after: {
          quantity: afterItem.quantity,
          subtotal: afterItem.subtotal,
          productPrice: afterItem.productPrice,
        },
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
    } catch (_) {
      return null;
    }
  }
  return value;
};

export async function recordDraftLog({
  action,
  draftId,
  requestId = null,
  actor = null,
  targetUser = null,
  note = null,
  before = null,
  after = null,
  changes = [],
}, client = null) {
  if (!action) throw new Error('Action log draft wajib diisi.');
  if (!draftId) throw new Error('Draft ID log draft wajib diisi.');

  await ensureTable();
  const runner = client ?? pool;
  const beforeJson = before ? JSON.stringify(before) : null;
  const afterJson = after ? JSON.stringify(after) : null;
  const changeJson = Array.isArray(changes) && changes.length ? JSON.stringify(changes) : null;

  await runner.query(
    `INSERT INTO order_draft_logs
      (draft_id, request_id, action, actor_id, actor_name, actor_email, target_user_id, target_user_name, target_user_email, note, before_data, after_data, change_summary)
     VALUES
      ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb)`,
    [
      draftId,
      requestId,
      action,
      actor?.id ?? actor?.userId ?? null,
      actor?.full_name ?? actor?.name ?? null,
      actor?.email ?? null,
      targetUser?.id ?? null,
      targetUser?.full_name ?? targetUser?.name ?? null,
      targetUser?.email ?? null,
      note ? String(note).trim() : null,
      beforeJson,
      afterJson,
      changeJson,
    ]
  );
}

export async function fetchDraftLogs(limit = 200) {
  await ensureTable();
  const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 200;
  const { rows } = await pool.query(
    `SELECT id, draft_id, request_id, action, actor_id, actor_name, actor_email, target_user_id, target_user_name, target_user_email, note, before_data, after_data, change_summary, created_at
       FROM order_draft_logs
      ORDER BY created_at DESC
      LIMIT $1`,
    [safeLimit]
  );

  return rows.map((row) => ({
    id: row.id,
    draftId: row.draft_id,
    requestId: row.request_id,
    action: row.action,
    actorId: row.actor_id,
    actorName: row.actor_name,
    actorEmail: row.actor_email,
    targetUserId: row.target_user_id,
    targetUserName: row.target_user_name,
    targetUserEmail: row.target_user_email,
    note: row.note || '',
    before: parseMaybeJson(row.before_data),
    after: parseMaybeJson(row.after_data),
    changeSummary: parseMaybeJson(row.change_summary) ?? [],
    createdAt: row.created_at,
  }));
}
