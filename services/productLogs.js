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

export async function fetchProductLogs(options = 200) {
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
    `SELECT l.id, l.action, l.product_id, l.payload, l.actor, l.created_at,
            COALESCE(p.name, l.payload->>'name') AS product_name
       FROM product_logs l
       LEFT JOIN products p ON p.id = l.product_id
       ${whereSql}
       ORDER BY l.created_at DESC
       ${limitSql}`,
    params
  );
  return rows;
}
