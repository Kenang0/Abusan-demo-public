import pool from '../db.js';

let tableReady = false;

async function ensureTable() {
  if (tableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_logs (
      id SERIAL PRIMARY KEY,
      action VARCHAR(32) NOT NULL,
      product_id INTEGER,
      actor VARCHAR(120),
      payload JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  tableReady = true;
}

export async function recordProductLog(action, productId, payload = null, actor = null) {
  await ensureTable();
  const payloadJson = payload == null ? null : JSON.stringify(payload);
  await pool.query(
    `INSERT INTO product_logs (action, product_id, payload, actor)
     VALUES ($1, $2, $3::jsonb, $4)`,
    [action, productId, payloadJson, actor]
  );
}

export async function fetchProductLogs(limit = 200) {
  await ensureTable();
  const { rows } = await pool.query(
    `SELECT l.id, l.action, l.product_id, l.payload, l.actor, l.created_at,
            COALESCE(p.name, l.payload->>'name') AS product_name
       FROM product_logs l
       LEFT JOIN products p ON p.id = l.product_id
       ORDER BY l.created_at DESC
       LIMIT $1`,
    [limit]
  );
  return rows;
}
