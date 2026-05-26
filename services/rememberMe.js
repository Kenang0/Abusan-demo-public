import crypto from 'crypto';
import pool from '../db.js';

const REMEMBER_COOKIE_NAME = 'remember_me';
const DEFAULT_DAYS = Number.parseInt(process.env.REMEMBER_ME_DAYS ?? '30', 10);
const REMEMBER_DURATION_MS = Math.max(
  1,
  Number.isFinite(DEFAULT_DAYS) ? DEFAULT_DAYS : 30
) * 24 * 60 * 60 * 1000;

const COOKIE_BASE_OPTIONS = Object.freeze({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/',
});

let tableReady = false;

const safeUserAgent = (value) => {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 512 ? trimmed.slice(0, 512) : trimmed;
};

const safeIp = (value) => {
  if (!value) return null;
  const trimmed = value.toString().trim();
  return trimmed.length > 100 ? trimmed.slice(0, 100) : trimmed;
};

const hashToken = (token) =>
  crypto.createHash('sha256').update(token || '', 'utf8').digest('hex');

async function ensureTable() {
  if (tableReady) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS auth_tokens (
      id BIGSERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      user_agent TEXT,
      ip_addr TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_used_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ NOT NULL
    )
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_id ON auth_tokens(user_id)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires_at ON auth_tokens(expires_at)');

  tableReady = true;
}

const parseCookies = (req) => {
  const header = req.headers?.cookie;
  if (!header) return {};

  return header.split(';').reduce((acc, part) => {
    const segment = part.trim();
    if (!segment) return acc;
    const eqIndex = segment.indexOf('=');
    if (eqIndex === -1) return acc;
    const key = decodeURIComponent(segment.slice(0, eqIndex));
    const value = decodeURIComponent(segment.slice(eqIndex + 1));
    if (!key) return acc;
    acc[key] = value;
    return acc;
  }, {});
};

export const getRememberCookie = (req) => parseCookies(req)[REMEMBER_COOKIE_NAME] || null;

export const setRememberCookie = (res, token) => {
  res.cookie(REMEMBER_COOKIE_NAME, token, {
    ...COOKIE_BASE_OPTIONS,
    maxAge: REMEMBER_DURATION_MS,
  });
};

export const clearRememberCookie = (res) => {
  res.clearCookie(REMEMBER_COOKIE_NAME, COOKIE_BASE_OPTIONS);
};

export const createRememberToken = async ({ userId, userAgent, ip }) => {
  await ensureTable();
  const token = crypto.randomBytes(48).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + REMEMBER_DURATION_MS);

  await pool.query(
    `INSERT INTO auth_tokens (user_id, token_hash, user_agent, ip_addr, expires_at, last_used_at)
     VALUES ($1, $2, $3, $4, $5, NOW())`,
    [userId, tokenHash, safeUserAgent(userAgent), safeIp(ip), expiresAt]
  );

  return { token, expiresAt };
};

export const rotateRememberToken = async ({ recordId, userAgent, ip }) => {
  await ensureTable();
  const token = crypto.randomBytes(48).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + REMEMBER_DURATION_MS);

  const result = await pool.query(
    `UPDATE auth_tokens
        SET token_hash = $1,
            user_agent = $2,
            ip_addr = $3,
            last_used_at = NOW(),
            expires_at = $4
      WHERE id = $5
      RETURNING id`,
    [tokenHash, safeUserAgent(userAgent), safeIp(ip), expiresAt, recordId]
  );

  if (!result.rowCount) {
    return null;
  }

  return { token, expiresAt };
};

export const deleteRememberToken = async (token) => {
  if (!token) return;
  await ensureTable();
  const tokenHash = hashToken(token);
  await pool.query('DELETE FROM auth_tokens WHERE token_hash = $1', [tokenHash]);
};

export const deleteTokensByUser = async (userId) => {
  if (!userId) return;
  await ensureTable();
  await pool.query('DELETE FROM auth_tokens WHERE user_id = $1', [userId]);
};

export const pruneExpiredTokens = async () => {
  await ensureTable();
  await pool.query('DELETE FROM auth_tokens WHERE expires_at <= NOW()');
};

export const resolveRememberToken = async ({ token, userAgent, ip }) => {
  if (!token) return null;
  await ensureTable();
  const tokenHash = hashToken(token);
  const { rows } = await pool.query(
    `SELECT t.id AS token_id,
            t.user_id,
            t.expires_at,
            u.full_name,
            u.username,
            u.email,
            u.role,
            COALESCE(u.is_active, true) AS is_active
       FROM auth_tokens t
       JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = $1
      LIMIT 1`,
    [tokenHash]
  );

  const record = rows[0];
  if (!record) {
    return null;
  }

  const isExpired = !record.expires_at || new Date(record.expires_at).getTime() <= Date.now();
  if (isExpired) {
    await pool.query('DELETE FROM auth_tokens WHERE id = $1', [record.token_id]);
    return null;
  }

  if (!record.is_active) {
    await pool.query('DELETE FROM auth_tokens WHERE id = $1', [record.token_id]);
    return null;
  }

  const rotated = await rotateRememberToken({
    recordId: record.token_id,
    userAgent,
    ip,
  });

  if (!rotated) {
    return null;
  }

  return {
    user: {
      id: record.user_id,
      full_name: record.full_name,
      username: record.username || null,
      email: record.email,
      role: record.role,
    },
    token: rotated.token,
    expiresAt: rotated.expiresAt,
  };
};

export const REMEMBER_COOKIE = REMEMBER_COOKIE_NAME;
export const REMEMBER_MAX_AGE_MS = REMEMBER_DURATION_MS;
export const REMEMBER_COOKIE_OPTIONS = COOKIE_BASE_OPTIONS;
