import pool from '../db.js';
import { calculateDraftChanges, recordDraftLog } from './orderDraftLogs.js';

const DRAFT_REQUEST_TABLE = 'order_draft_requests';

const isMissingDraftRequestTable = (error) =>
  error?.code === '42P01' && String(error?.message || '').includes(DRAFT_REQUEST_TABLE);

const missingDraftRequestTableError = () =>
  new Error('Tabel order_draft_requests belum dibuat. Jalankan migrasi schema draft approval terlebih dahulu.');

const parseMaybeJson = (value) => {
  if (!value) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch (_) {
      return null;
    }
  }
  return value;
};

const buildActorFromUserRow = (row) => {
  if (!row?.id) return null;
  return {
    id: row.id,
    full_name: row.full_name || row.email || 'User',
    email: row.email || null,
  };
};

async function fetchUserById(client, userId) {
  if (!userId) return null;
  const { rows } = await client.query(
    `SELECT id, full_name, email
       FROM users
      WHERE id = $1
      LIMIT 1`,
    [userId]
  );
  return buildActorFromUserRow(rows[0]);
}

async function fetchDraftSnapshot(client, draftId) {
  const { rows } = await client.query(
    `SELECT
        d.id,
        d.status,
        d.note,
        d.metode_pembayaran,
        d.total_snapshot,
        COALESCE(
          jsonb_agg(
            jsonb_build_object(
              'id', di.id,
              'productId', di.product_id,
              'productName', di.product_name,
              'productPrice', di.product_price,
              'quantity', di.quantity,
              'subtotal', di.subtotal
            )
            ORDER BY di.id
          ) FILTER (WHERE di.id IS NOT NULL),
          '[]'::jsonb
        ) AS items
      FROM order_drafts d
      LEFT JOIN order_draft_items di ON di.draft_id = d.id
      WHERE d.id = $1
      GROUP BY d.id`,
    [draftId]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    note: row.note || '',
    paymentMethod: row.metode_pembayaran || 'Tunai',
    total: Number(row.total_snapshot ?? 0),
    items: Array.isArray(row.items) ? row.items : [],
    itemCount: Array.isArray(row.items)
      ? row.items.reduce((acc, item) => acc + Number(item.quantity ?? 0), 0)
      : 0,
  };
}

export async function countPendingDraftRequests() {
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS total
         FROM order_draft_requests
        WHERE status = 'pending'`
    );
    return Number(rows?.[0]?.total || 0);
  } catch (error) {
    if (isMissingDraftRequestTable(error)) {
      return 0;
    }
    throw error;
  }
}

export async function getPendingDraftRequestForDraft(draftId) {
  try {
    const { rows } = await pool.query(
      `SELECT *
         FROM order_draft_requests
        WHERE draft_id = $1
          AND status IN ('pending', 'editing_allowed')
        ORDER BY id DESC
        LIMIT 1`,
      [draftId]
    );
    return rows[0] || null;
  } catch (error) {
    if (isMissingDraftRequestTable(error)) {
      return null;
    }
    throw error;
  }
}

export async function createDraftRequest({ draftId, requestType, requestedBy, reason, beforeSnapshot, actor = null }) {
  if (!draftId) throw new Error('Draft tidak valid.');
  if (!requestType) throw new Error('Tipe request draft wajib diisi.');

  const existing = await getPendingDraftRequestForDraft(draftId);
  if (existing) {
    throw new Error('Masih ada request draft yang belum selesai.');
  }

  const payload = beforeSnapshot ? JSON.stringify(beforeSnapshot) : null;
  try {
    const { rows } = await pool.query(
      `INSERT INTO order_draft_requests
         (draft_id, request_type, requested_by, reason, status, before_snapshot, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'pending', $5::jsonb, NOW(), NOW())
       RETURNING id`,
      [draftId, requestType, requestedBy, reason ? String(reason).trim() : null, payload]
    );
    await recordDraftLog({
      action: requestType === 'cancel' ? 'request_cancel_created' : 'request_edit_created',
      draftId,
      requestId: rows[0]?.id ?? null,
      actor: actor || { id: requestedBy },
      note: reason ? String(reason).trim() : null,
      before: beforeSnapshot || null,
      after: null,
      changes: [],
    });
    return rows[0];
  } catch (error) {
    if (isMissingDraftRequestTable(error)) {
      throw missingDraftRequestTableError();
    }
    throw error;
  }
}

export async function listDraftRequests(status = 'pending', options = {}) {
  const params = [];
  const where = [];
  if (status && status !== 'all') {
    params.push(status);
    where.push(`r.status = $${params.length}`);
  }

  if (options.startDate instanceof Date && !Number.isNaN(options.startDate.getTime())) {
    params.push(options.startDate);
    where.push(`r.created_at >= $${params.length}`);
  }

  if (options.endDate instanceof Date && !Number.isNaN(options.endDate.getTime())) {
    params.push(options.endDate);
    where.push(`r.created_at < $${params.length}`);
  }

  const unlimited = String(options.limit || '').toLowerCase() === 'all';
  const safeLimit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : null;
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limitSql = !unlimited && safeLimit ? `LIMIT $${params.length + 1}` : '';
  if (!unlimited && safeLimit) {
    params.push(safeLimit);
  }

  let rows = [];
  try {
    ({ rows } = await pool.query(
      `SELECT
          r.*,
          d.status AS draft_status,
          d.created_by AS draft_created_by,
          requester.full_name AS requester_name,
          requester.email AS requester_email,
          handler.full_name AS handler_name
        FROM order_draft_requests r
        JOIN order_drafts d ON d.id = r.draft_id
        LEFT JOIN users requester ON requester.id = r.requested_by
        LEFT JOIN users handler ON handler.id = r.handled_by
        ${whereSql}
        ORDER BY r.created_at DESC
        ${limitSql}`,
      params
    ));
  } catch (error) {
    if (isMissingDraftRequestTable(error)) {
      return [];
    }
    throw error;
  }

  return rows.map((row) => ({
    id: row.id,
    draftId: row.draft_id,
    requestType: row.request_type,
    status: row.status,
    reason: row.reason || '',
    ownerAction: row.owner_action || null,
    allowCashierEdit: Boolean(row.allow_cashier_edit),
    cashierEditExpiresAt: row.cashier_edit_expires_at,
    beforeSnapshot: parseMaybeJson(row.before_snapshot),
    afterSnapshot: parseMaybeJson(row.after_snapshot),
    requestedBy: {
      id: row.requested_by,
      name: row.requester_name || row.requester_email || 'User',
      email: row.requester_email || '',
    },
    handledBy: row.handled_by ? {
      id: row.handled_by,
      name: row.handler_name || 'Owner',
    } : null,
    handledAt: row.handled_at,
    rejectionReason: row.rejection_reason || '',
    completedAt: row.completed_at,
    createdAt: row.created_at,
    draftStatus: row.draft_status,
  }));
}

export async function allowCashierDraftEdit({ requestId, actor, expiresAt = null }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT *
         FROM order_draft_requests
        WHERE id = $1
        LIMIT 1`,
      [requestId]
    );
    const request = rows[0];
    if (!request) throw new Error('Request draft tidak ditemukan.');
    if (request.status !== 'pending') throw new Error('Request draft sudah diproses.');
    if (request.request_type !== 'edit') throw new Error('Hanya request edit yang bisa diberi izin edit.');
    const targetUser = await fetchUserById(client, request.requested_by);
    const beforeSnapshot = parseMaybeJson(request.before_snapshot) || await fetchDraftSnapshot(client, request.draft_id);

    await client.query(
      `UPDATE order_draft_requests
          SET status = 'editing_allowed',
              owner_action = 'allow_cashier_edit',
              allow_cashier_edit = true,
              cashier_edit_expires_at = $2,
              handled_by = $3,
              handled_at = NOW(),
              updated_at = NOW()
        WHERE id = $1`,
      [requestId, expiresAt, actor?.id ?? null]
    );

    await client.query(
      `UPDATE order_drafts
          SET status = 'editable_by_cashier',
              edit_granted_by = $2,
              edit_granted_at = NOW(),
              edit_granted_until = $3,
              updated_at = NOW(),
              last_activity_at = NOW()
        WHERE id = $1`,
      [request.draft_id, actor?.id ?? null, expiresAt]
    );

    const afterSnapshot = await fetchDraftSnapshot(client, request.draft_id);
    await recordDraftLog({
      action: 'owner_granted_cashier_edit',
      draftId: request.draft_id,
      requestId,
      actor,
      targetUser,
      note: request.reason || 'Owner memberi akses edit ke kasir.',
      before: beforeSnapshot,
      after: afterSnapshot,
      changes: calculateDraftChanges(beforeSnapshot, afterSnapshot),
    }, client);

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (isMissingDraftRequestTable(error)) {
      throw missingDraftRequestTableError();
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function rejectDraftRequest({ requestId, actor, reason }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT *
         FROM order_draft_requests
        WHERE id = $1
        LIMIT 1`,
      [requestId]
    );
    const request = rows[0];
    if (!request) throw new Error('Request draft tidak ditemukan.');
    if (!['pending', 'editing_allowed'].includes(request.status)) throw new Error('Request draft sudah diproses.');
    const beforeSnapshot = parseMaybeJson(request.before_snapshot) || await fetchDraftSnapshot(client, request.draft_id);
    const targetUser = await fetchUserById(client, request.requested_by);

    await client.query(
      `UPDATE order_draft_requests
          SET status = 'rejected',
              owner_action = 'rejected',
              handled_by = $2,
              handled_at = NOW(),
              rejection_reason = $3,
              updated_at = NOW()
        WHERE id = $1`,
      [requestId, actor?.id ?? null, reason ? String(reason).trim() : null]
    );

    await client.query(
      `UPDATE order_drafts
          SET status = 'locked',
              edit_granted_by = NULL,
              edit_granted_at = NULL,
              edit_granted_until = NULL,
              updated_at = NOW(),
              last_activity_at = NOW()
        WHERE id = $1
          AND status <> 'completed'`,
      [request.draft_id]
    );

    const afterSnapshot = await fetchDraftSnapshot(client, request.draft_id);
    await recordDraftLog({
      action: 'owner_rejected_request',
      draftId: request.draft_id,
      requestId,
      actor,
      targetUser,
      note: reason ? String(reason).trim() : (request.reason || 'Request draft ditolak owner.'),
      before: beforeSnapshot,
      after: afterSnapshot,
      changes: calculateDraftChanges(beforeSnapshot, afterSnapshot),
    }, client);

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (isMissingDraftRequestTable(error)) {
      throw missingDraftRequestTableError();
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function approveDraftCancel({ requestId, actor }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT *
         FROM order_draft_requests
        WHERE id = $1
        LIMIT 1`,
      [requestId]
    );
    const request = rows[0];
    if (!request) throw new Error('Request draft tidak ditemukan.');
    if (request.status !== 'pending') throw new Error('Request draft sudah diproses.');
    if (request.request_type !== 'cancel') throw new Error('Hanya request cancel yang bisa disetujui di sini.');
    const beforeSnapshot = parseMaybeJson(request.before_snapshot) || await fetchDraftSnapshot(client, request.draft_id);
    const targetUser = await fetchUserById(client, request.requested_by);

    await client.query(
      `UPDATE order_draft_requests
          SET status = 'completed',
              owner_action = 'approved_cancel',
              handled_by = $2,
              handled_at = NOW(),
              completed_at = NOW(),
              updated_at = NOW()
        WHERE id = $1`,
      [requestId, actor?.id ?? null]
    );

    await client.query(
      `UPDATE order_drafts
          SET status = 'cancelled',
              cancelled_at = NOW(),
              updated_at = NOW(),
              last_activity_at = NOW()
        WHERE id = $1`,
      [request.draft_id]
    );

    const afterSnapshot = await fetchDraftSnapshot(client, request.draft_id);
    await recordDraftLog({
      action: 'owner_approved_cancel',
      draftId: request.draft_id,
      requestId,
      actor,
      targetUser,
      note: request.reason || 'Draft dibatalkan atas persetujuan owner.',
      before: beforeSnapshot,
      after: afterSnapshot,
      changes: calculateDraftChanges(beforeSnapshot, afterSnapshot),
    }, client);

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (isMissingDraftRequestTable(error)) {
      throw missingDraftRequestTableError();
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function markDraftRequestCompleted({ draftId, actor = null, ownerAction = null }) {
  const request = await getPendingDraftRequestForDraft(draftId);
  if (!request || !['pending', 'editing_allowed'].includes(request.status)) return;

  const nextOwnerAction = ownerAction
    || (request.status === 'editing_allowed' ? 'cashier_completed_edit' : 'owner_updated_draft');
  const currentDraftSnapshotObject = await fetchDraftSnapshot(pool, draftId);
  const currentDraftSnapshot = currentDraftSnapshotObject ? JSON.stringify(currentDraftSnapshotObject) : null;
  const beforeSnapshot = parseMaybeJson(request.before_snapshot);

  try {
    await pool.query(
      `UPDATE order_draft_requests
          SET status = 'completed',
              owner_action = $2,
              handled_by = COALESCE(handled_by, $3),
              handled_at = COALESCE(handled_at, NOW()),
              after_snapshot = COALESCE($4::jsonb, after_snapshot),
              completed_at = NOW(),
              updated_at = NOW()
        WHERE id = $1`,
      [request.id, nextOwnerAction, actor?.id ?? null, currentDraftSnapshot]
    );
    const actionMap = {
      owner_updated_draft: 'owner_edited_draft',
      cashier_completed_edit: 'cashier_finished_edit',
    };
    const logAction = actionMap[nextOwnerAction];
    if (logAction) {
      const targetUser = request.requested_by ? await fetchUserById(pool, request.requested_by) : null;
      await recordDraftLog({
        action: logAction,
        draftId,
        requestId: request.id,
        actor,
        targetUser: logAction === 'owner_edited_draft' ? targetUser : null,
        note: request.reason || null,
        before: beforeSnapshot,
        after: currentDraftSnapshotObject,
        changes: calculateDraftChanges(beforeSnapshot, currentDraftSnapshotObject),
      });
    }
  } catch (error) {
    if (isMissingDraftRequestTable(error)) {
      return;
    }
    throw error;
  }
}

export async function getDraftRequestSummaryForCurrentUser(userId) {
  const { rows: draftRows } = await pool.query(
    `SELECT id
       FROM order_drafts
      WHERE created_by = $1
        AND status IN ('open', 'locked', 'editable_by_cashier', 'ready_for_checkout')
      ORDER BY id DESC
      LIMIT 1`,
    [userId]
  );
  const draft = draftRows[0];
  if (!draft?.id) return null;
  const request = await getPendingDraftRequestForDraft(draft.id);
  if (!request) return null;
  return {
    id: request.id,
    type: request.request_type,
    status: request.status,
    reason: request.reason || '',
  };
}

export async function getLatestDraftRequestFeedbackForCurrentUser(userId) {
  const { rows: draftRows } = await pool.query(
    `SELECT id
       FROM order_drafts
      WHERE created_by = $1
        AND status IN ('open', 'locked', 'editable_by_cashier', 'ready_for_checkout', 'cancelled')
      ORDER BY
        CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END ASC,
        updated_at DESC,
        id DESC
      LIMIT 1`,
    [userId]
  );
  const draft = draftRows[0];
  if (!draft?.id) return null;

  const { rows } = await pool.query(
    `SELECT id, request_type, status, reason, owner_action, rejection_reason, handled_at, completed_at, updated_at
       FROM order_draft_requests
      WHERE draft_id = $1
      ORDER BY id DESC
      LIMIT 1`,
    [draft.id]
  );
  const request = rows[0];
  if (!request) return null;

  return {
    id: request.id,
    draftId: draft.id,
    type: request.request_type,
    status: request.status,
    reason: request.reason || '',
    ownerAction: request.owner_action || null,
    rejectionReason: request.rejection_reason || '',
    handledAt: request.handled_at || null,
    completedAt: request.completed_at || null,
    updatedAt: request.updated_at || null,
    signature: `${request.id}:${request.status}:${request.owner_action || '-'}:${request.updated_at || ''}`,
  };
}
