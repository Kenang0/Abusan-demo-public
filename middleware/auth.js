import pool from '../db.js';
import { clearRememberCookie, deleteRememberToken, getRememberCookie } from '../services/rememberMe.js';

const DASHBOARD_ROLES = new Set(['admin', 'owner']);
const POS_ROLES = new Set(['kasir', 'admin', 'owner']);

export function getDefaultRedirectPath(user) {
  if (!user) return '/login';
  if (POS_ROLES.has(user.role) && !DASHBOARD_ROLES.has(user.role)) return '/';
  return '/dashboard';
}

function rejectRequest(req, res, options = {}) {
  const {
    loginPath = '/login',
    api = false,
    forbiddenRedirectPath = null,
  } = options;

  if (!req.session?.user) {
    if (api) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    return res.redirect(loginPath);
  }

  if (api) {
    return res.status(403).json({ success: false, message: 'Forbidden' });
  }

  if (forbiddenRedirectPath) {
    return res.redirect(forbiddenRedirectPath);
  }

  return res.redirect(getDefaultRedirectPath(req.session.user));
}

export function ensureAuth(req, res, next) {
  if (req.session?.user) return next();
  return res.redirect('/login');
}

export function ensureGuest(req, res, next) {
  if (req.session?.user) return res.redirect(getDefaultRedirectPath(req.session.user));
  return next();
}

export function ensureRoles(roles, options = {}) {
  const allowedRoles = new Set(Array.isArray(roles) ? roles : [roles]);

  return (req, res, next) => {
    const user = req.session?.user;
    if (!user) {
      return rejectRequest(req, res, options);
    }
    if (allowedRoles.has(user.role)) {
      return next();
    }
    return rejectRequest(req, res, options);
  };
}

export function bindUserToLocals(req, res, next) {
  res.locals.currentUser = req.session?.user || null;
  const base = req.baseUrl || '';
  const pathPart = req.path === '/' ? '' : req.path;
  const fullPath = (base + pathPart) || '/';
  res.locals.currentPath = fullPath;
  next();
}

const getLoginPathForRole = (role) => (role === 'kasir' ? '/login/pegawai' : '/login');

const getLoginPathForRequest = (req, role) => {
  if (req.body?.login_scope === 'pegawai' || req.query?.login_scope === 'pegawai') {
    return '/login/pegawai';
  }
  return getLoginPathForRole(role);
};

const destroyActiveSession = (req) =>
  new Promise((resolve) => {
    if (!req.session) return resolve();
    req.session.destroy(() => resolve());
  });

export async function enforceActiveSession(req, res, next) {
  const user = req.session?.user;
  if (!user?.id) {
    return next();
  }

  try {
    const { rows } = await pool.query(
      `SELECT role, COALESCE(is_active, true) AS is_active
         FROM users
        WHERE id = $1
        LIMIT 1`,
      [user.id]
    );
    const freshUser = rows[0];

    if (freshUser?.is_active) {
      return next();
    }

    const rememberToken = getRememberCookie(req);
    if (rememberToken) {
      await deleteRememberToken(rememberToken);
    }
    clearRememberCookie(res);
    await destroyActiveSession(req);

    if (req.path?.startsWith('/api/')) {
      return res.status(401).json({
        success: false,
        message: 'Akun ini sedang dinonaktifkan. Silakan login kembali.',
        redirectTo: getLoginPathForRequest(req, user.role || freshUser?.role),
      });
    }

    return res.redirect(getLoginPathForRequest(req, user.role || freshUser?.role));
  } catch (error) {
    console.error('Gagal memverifikasi status aktif user:', error);
    return next();
  }
}
