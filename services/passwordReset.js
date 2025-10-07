import crypto from 'crypto';
import pool from '../db.js';

let tableReady = false;

const TOKEN_BYTES = 32;
const DEFAULT_EXPIRES_HOURS = 24;

const hashToken = (token) => {
  return crypto.createHash('sha256').update(token).digest('hex');
};

async function ensureTable() {
  if (tableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash VARCHAR(128) NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx
      ON password_reset_tokens(user_id);
  `);
  tableReady = true;
}

const cleanupUserTokens = async (client, userId) => {
  await client.query(
    `DELETE FROM password_reset_tokens
       WHERE user_id = $1
         AND (consumed_at IS NOT NULL OR expires_at < NOW())`,
    [userId]
  );
};

export async function createPasswordResetToken({ userId, expiresInHours = DEFAULT_EXPIRES_HOURS }) {
  await ensureTable();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await cleanupUserTokens(client, userId);
    await client.query(
      `UPDATE password_reset_tokens
          SET consumed_at = NOW()
        WHERE user_id = $1
          AND consumed_at IS NULL`,
      [userId]
    );

    const token = crypto.randomBytes(TOKEN_BYTES).toString('hex');
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000);

    const { rows } = await client.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)
       RETURNING id, expires_at`,
      [userId, tokenHash, expiresAt]
    );

    await client.query('COMMIT');

    return {
      token,
      tokenId: rows[0].id,
      expiresAt: rows[0].expires_at
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function findResetToken(token) {
  if (!token) return null;
  await ensureTable();
  const tokenHash = hashToken(token);
  const { rows } = await pool.query(
    `SELECT t.id, t.user_id, t.expires_at, t.consumed_at, t.created_at, u.email, u.full_name
       FROM password_reset_tokens t
       JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = $1
      LIMIT 1`,
    [tokenHash]
  );
  if (!rows.length) return null;
  const row = rows[0];
  return {
    id: row.id,
    userId: row.user_id,
    email: row.email,
    fullName: row.full_name,
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
    createdAt: row.created_at
  };
}

export async function consumeResetToken(tokenId) {
  await ensureTable();
  const { rows } = await pool.query(
    `UPDATE password_reset_tokens
        SET consumed_at = NOW()
      WHERE id = $1
        AND consumed_at IS NULL
      RETURNING user_id`,
    [tokenId]
  );
  return rows[0] ? rows[0].user_id : null;
}

export async function invalidateActiveTokens(userId, excludeTokenId = null) {
  await ensureTable();
  const params = [userId];
  let query = `UPDATE password_reset_tokens
                  SET consumed_at = NOW()
                WHERE user_id = $1
                  AND consumed_at IS NULL`;
  if (excludeTokenId) {
    params.push(excludeTokenId);
    query += ' AND id <> $2';
  }
  await pool.query(query, params);
}

export const isTokenExpired = (record) => {
  if (!record?.expiresAt) return true;
  const expires = record.expiresAt instanceof Date ? record.expiresAt : new Date(record.expiresAt);
  return expires.getTime() <= Date.now();
};

export const hasTokenBeenUsed = (record) => {
  return Boolean(record?.consumedAt);
};
