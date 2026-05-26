import pool from '../db.js';
import { calculateOrderChanges, recordOrderLog } from './orderLogs.js';

const toOrderCode = (id) => `ORD-${String(id).padStart(5, '0')}`;

const toIsoString = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const normaliseCurrencyInput = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(String(value).replace(/[^\d.-]/g, ''));
  return Number.isFinite(numeric) ? numeric : null;
};

const normaliseItemsPayload = (items) => {
  if (!items) return [];
  const list = Array.isArray(items) ? items : Object.values(items);
  return list
    .map((entry) => {
      const parsedId = Number.parseInt(entry?.id, 10);
      const parsedQty = Number.parseInt(entry?.quantity, 10);
      if (!Number.isInteger(parsedId) || parsedId <= 0) return null;
      if (!Number.isInteger(parsedQty) || parsedQty < 0) return null;
      return { id: parsedId, quantity: parsedQty };
    })
    .filter(Boolean);
};

async function fetchOrderSnapshot(client, orderId) {
  const { rows } = await client.query(
    `SELECT
        o.id,
        o.total,
        o.metode_pembayaran,
        o.note,
        o.created_at,
        o.status,
        o.metadata,
        COALESCE(
          jsonb_agg(
            jsonb_build_object(
              'id', oi.id,
              'productId', oi.product_id,
              'productName', oi.product_name,
              'productPrice', oi.product_price,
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
      GROUP BY o.id`,
    [orderId]
  );
  const row = rows[0];
  if (!row) return null;
  const items = Array.isArray(row.items) ? row.items.map((item) => ({
    id: item.id,
    productId: item.productId,
    productName: item.productName,
    productPrice: Number(item.productPrice ?? 0),
    quantity: Number(item.quantity ?? 0),
    subtotal: Number(item.subtotal ?? 0),
  })) : [];
  return {
    id: row.id,
    code: toOrderCode(row.id),
    total: Number(row.total ?? 0),
    paymentMethod: row.metode_pembayaran || 'Tunai',
    cashReceived: Number.isFinite(Number(row.metadata?.cash_received)) ? Number(row.metadata.cash_received) : null,
    cashChange: Number.isFinite(Number(row.metadata?.cash_change)) ? Number(row.metadata.cash_change) : null,
    metadata: row.metadata && typeof row.metadata === 'object' ? row.metadata : {},
    note: row.note || '',
    createdAt: toIsoString(row.created_at),
    status: row.status || 'completed',
    itemCount: items.reduce((acc, item) => acc + Number(item.quantity ?? 0), 0),
    itemSummary: items.map((item) => `${item.productName} x${item.quantity}`).join(', '),
    items,
  };
}

function buildAfterSnapshot(beforeSnapshot, { metodePembayaran, note, createdAt, items, cashReceived, cashChange }) {
  const payloadMap = new Map(normaliseItemsPayload(items).map((item) => [item.id, item.quantity]));
  const nextItems = beforeSnapshot.items
    .map((item) => {
      const nextQty = payloadMap.has(item.id) ? payloadMap.get(item.id) : item.quantity;
      if (nextQty <= 0) return null;
      return {
        ...item,
        quantity: nextQty,
        subtotal: Number(item.productPrice ?? 0) * nextQty,
      };
    })
    .filter(Boolean);

  if (!nextItems.length) {
    throw new Error('Order harus memiliki minimal satu item.');
  }

  const nextCreatedAt = createdAt ? toIsoString(createdAt) : beforeSnapshot.createdAt;
  const nextPaymentMethod = metodePembayaran ? metodePembayaran.trim() : beforeSnapshot.paymentMethod;
  const nextMetadata = {
    ...(beforeSnapshot.metadata && typeof beforeSnapshot.metadata === 'object' ? beforeSnapshot.metadata : {})
  };
  if (nextPaymentMethod === 'Tunai') {
    nextMetadata.cash_received = normaliseCurrencyInput(cashReceived);
    nextMetadata.cash_change = normaliseCurrencyInput(cashChange);
  } else {
    delete nextMetadata.cash_received;
    delete nextMetadata.cash_change;
  }
  return {
    ...beforeSnapshot,
    paymentMethod: nextPaymentMethod,
    cashReceived: nextPaymentMethod === 'Tunai' ? normaliseCurrencyInput(cashReceived) : null,
    cashChange: nextPaymentMethod === 'Tunai' ? normaliseCurrencyInput(cashChange) : null,
    metadata: nextMetadata,
    note: note !== undefined ? (note ? String(note).trim() : '') : beforeSnapshot.note,
    createdAt: nextCreatedAt,
    items: nextItems,
    itemCount: nextItems.reduce((acc, item) => acc + Number(item.quantity ?? 0), 0),
    itemSummary: nextItems.map((item) => `${item.productName} x${item.quantity}`).join(', '),
    total: nextItems.reduce((acc, item) => acc + Number(item.subtotal ?? 0), 0),
  };
}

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

export async function createOrderUpdateRequest({ orderId, metodePembayaran, note, createdAt, items, cashReceived, cashChange, actor, reason }) {
  const parsedOrderId = Number.parseInt(orderId, 10);
  if (!Number.isInteger(parsedOrderId) || parsedOrderId <= 0) throw new Error('ID order tidak valid.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const beforeSnapshot = await fetchOrderSnapshot(client, parsedOrderId);
    if (!beforeSnapshot) throw new Error('Order tidak ditemukan.');
    if (beforeSnapshot.status === 'deleted') throw new Error('Order sudah dihapus.');

    const afterSnapshot = buildAfterSnapshot(beforeSnapshot, {
      metodePembayaran,
      note,
      createdAt,
      items,
      cashReceived,
      cashChange,
    });

    const changes = calculateOrderChanges(beforeSnapshot, afterSnapshot);
    if (!changes.length) {
      throw new Error('Tidak ada perubahan untuk diajukan.');
    }

    await client.query(
      `INSERT INTO order_change_requests
         (order_id, request_type, requested_by, reason, status, before_snapshot, after_snapshot, created_at, updated_at)
       VALUES ($1, 'edit', $2, $3, 'pending', $4::jsonb, $5::jsonb, NOW(), NOW())`,
      [
        parsedOrderId,
        actor?.id ?? null,
        reason ? String(reason).trim() : 'Perubahan order dari dashboard.',
        JSON.stringify(beforeSnapshot),
        JSON.stringify(afterSnapshot),
      ]
    );

    await client.query(
      `UPDATE orders
          SET status = 'pending_edit_approval'
        WHERE id = $1`,
      [parsedOrderId]
    );

    await client.query('COMMIT');
    return { orderId: parsedOrderId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function createOrderDeleteRequest({ orderId, actor, reason }) {
  const parsedOrderId = Number.parseInt(orderId, 10);
  if (!Number.isInteger(parsedOrderId) || parsedOrderId <= 0) throw new Error('ID order tidak valid.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const beforeSnapshot = await fetchOrderSnapshot(client, parsedOrderId);
    if (!beforeSnapshot) throw new Error('Order tidak ditemukan.');
    if (beforeSnapshot.status === 'deleted') throw new Error('Order sudah dihapus.');

    await client.query(
      `INSERT INTO order_change_requests
         (order_id, request_type, requested_by, reason, status, before_snapshot, created_at, updated_at)
       VALUES ($1, 'delete', $2, $3, 'pending', $4::jsonb, NOW(), NOW())`,
      [
        parsedOrderId,
        actor?.id ?? null,
        reason ? String(reason).trim() : 'Permintaan hapus order dari dashboard.',
        JSON.stringify(beforeSnapshot),
      ]
    );

    await client.query(
      `UPDATE orders
          SET status = 'pending_delete_approval'
        WHERE id = $1`,
      [parsedOrderId]
    );

    await client.query('COMMIT');
    return { orderId: parsedOrderId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listOrderChangeRequests(status = 'pending') {
  const params = [];
  let whereSql = '';
  if (status) {
    params.push(status);
    whereSql = 'WHERE r.status = $1';
  }

  const { rows } = await pool.query(
    `SELECT
        r.*,
        requester.full_name AS requester_name,
        requester.email AS requester_email,
        approver.full_name AS approver_name
      FROM order_change_requests r
      LEFT JOIN users requester ON requester.id = r.requested_by
      LEFT JOIN users approver ON approver.id = r.approved_by
      ${whereSql}
      ORDER BY r.created_at DESC`,
    params
  );

  return rows.map((row) => ({
    id: row.id,
    orderId: row.order_id,
    requestType: row.request_type,
    status: row.status,
    reason: row.reason || '',
    beforeSnapshot: parseMaybeJson(row.before_snapshot),
    afterSnapshot: parseMaybeJson(row.after_snapshot),
    requestedBy: {
      id: row.requested_by,
      name: row.requester_name || row.requester_email || 'User',
      email: row.requester_email || '',
    },
    approvedBy: row.approved_by ? {
      id: row.approved_by,
      name: row.approver_name || 'Owner',
    } : null,
    approvedAt: row.approved_at,
    rejectedAt: row.rejected_at,
    rejectionReason: row.rejection_reason || '',
    createdAt: row.created_at,
  }));
}

export async function approveOrderChangeRequest({ requestId, actor }) {
  const parsedRequestId = Number.parseInt(requestId, 10);
  if (!Number.isInteger(parsedRequestId) || parsedRequestId <= 0) throw new Error('Request tidak valid.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT *
         FROM order_change_requests
        WHERE id = $1
        LIMIT 1`,
      [parsedRequestId]
    );
    const request = rows[0];
    if (!request) throw new Error('Request tidak ditemukan.');
    if (request.status !== 'pending') throw new Error('Request sudah diproses.');

    const beforeSnapshot = parseMaybeJson(request.before_snapshot);
    const afterSnapshot = parseMaybeJson(request.after_snapshot);

    if (request.request_type === 'edit') {
      if (!afterSnapshot || !Array.isArray(afterSnapshot.items) || !afterSnapshot.items.length) {
        throw new Error('Snapshot perubahan tidak valid.');
      }

      await client.query(
        `UPDATE orders
            SET total = $2,
                metode_pembayaran = $3,
                note = $4,
                created_at = COALESCE($5::timestamptz, created_at),
                metadata = $6::jsonb,
                status = 'completed'
          WHERE id = $1`,
        [
          request.order_id,
          Number(afterSnapshot.total ?? 0),
          afterSnapshot.paymentMethod || 'Tunai',
          afterSnapshot.note || null,
          afterSnapshot.createdAt || null,
          JSON.stringify(afterSnapshot.metadata || {}),
        ]
      );

      await client.query('DELETE FROM order_items WHERE order_id = $1', [request.order_id]);
      for (const item of afterSnapshot.items) {
        await client.query(
          `INSERT INTO order_items (order_id, product_id, product_name, product_price, quantity, subtotal)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            request.order_id,
            item.productId ?? null,
            item.productName,
            Number(item.productPrice ?? 0),
            Number(item.quantity ?? 0),
            Number(item.subtotal ?? 0),
          ]
        );
      }

      await client.query(
        `UPDATE order_change_requests
            SET status = 'applied',
                approved_by = $2,
                approved_at = NOW(),
                applied_at = NOW(),
                updated_at = NOW()
          WHERE id = $1`,
        [parsedRequestId, actor?.id ?? null]
      );

      const changes = calculateOrderChanges(beforeSnapshot, afterSnapshot);
      await recordOrderLog({
        action: 'update',
        orderId: request.order_id,
        actor,
        before: beforeSnapshot,
        after: afterSnapshot,
        changes,
      }, client);
    } else {
      await client.query(
        `UPDATE orders
            SET status = 'deleted',
                deleted_at = NOW(),
                deleted_by = $2,
                delete_reason = $3
          WHERE id = $1`,
        [request.order_id, actor?.id ?? null, request.reason || 'Dihapus melalui approval owner.']
      );

      await client.query(
        `UPDATE order_change_requests
            SET status = 'applied',
                approved_by = $2,
                approved_at = NOW(),
                applied_at = NOW(),
                updated_at = NOW()
          WHERE id = $1`,
        [parsedRequestId, actor?.id ?? null]
      );

      const changes = calculateOrderChanges(beforeSnapshot, null);
      await recordOrderLog({
        action: 'delete',
        orderId: request.order_id,
        actor,
        before: beforeSnapshot,
        after: null,
        changes,
      }, client);
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function rejectOrderChangeRequest({ requestId, actor, reason }) {
  const parsedRequestId = Number.parseInt(requestId, 10);
  if (!Number.isInteger(parsedRequestId) || parsedRequestId <= 0) throw new Error('Request tidak valid.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, order_id, request_type, status
         FROM order_change_requests
        WHERE id = $1
        LIMIT 1`,
      [parsedRequestId]
    );
    const request = rows[0];
    if (!request) throw new Error('Request tidak ditemukan.');
    if (request.status !== 'pending') throw new Error('Request sudah diproses.');

    await client.query(
      `UPDATE order_change_requests
          SET status = 'rejected',
              rejected_by = $2,
              rejected_at = NOW(),
              rejection_reason = $3,
              updated_at = NOW()
        WHERE id = $1`,
      [parsedRequestId, actor?.id ?? null, reason ? String(reason).trim() : null]
    );

    await client.query(
      `UPDATE orders
          SET status = 'completed'
        WHERE id = $1
          AND status IN ('pending_edit_approval', 'pending_delete_approval')`,
      [request.order_id]
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
