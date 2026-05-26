import pool from '../db.js';

export async function bindDashboardNotifications(req, res, next) {
  res.locals.pendingOrderChangeRequestCount = 0;

  const user = req.session?.user;
  if (!user || user.role !== 'owner') {
    return next();
  }

  try {
    const { rows } = await pool.query(
      `SELECT
          COALESCE((
            SELECT COUNT(*)
            FROM order_change_requests
            WHERE status = 'pending'
          ), 0)
          +
          COALESCE((
            SELECT COUNT(*)
            FROM order_draft_requests
            WHERE status = 'pending'
          ), 0) AS total`
    );
    res.locals.pendingOrderChangeRequestCount = Number(rows?.[0]?.total || 0);
  } catch (error) {
    console.error('Gagal memuat notifikasi dashboard:', error);
    res.locals.pendingOrderChangeRequestCount = 0;
  }

  return next();
}
