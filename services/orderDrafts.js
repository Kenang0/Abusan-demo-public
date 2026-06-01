import pool from '../db.js';

const ACTIVE_STATUSES = ['open', 'locked', 'editable_by_cashier', 'ready_for_checkout', 'checkout_pending'];

const toNumber = (value) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const mapDraftItems = (rows = []) => rows.map((row) => ({
  id: row.id,
  draftId: row.draft_id,
  productId: row.product_id,
  productName: row.product_name,
  productPrice: Number(row.product_price ?? 0),
  quantity: Number(row.quantity ?? 0),
  subtotal: Number(row.subtotal ?? 0),
}));

const buildDraftPayload = (draftRow, itemRows = []) => {
  if (!draftRow) return null;
  const items = mapDraftItems(itemRows);
  return {
    id: draftRow.id,
    createdBy: draftRow.created_by,
    status: draftRow.status,
    note: draftRow.note || '',
    paymentMethod: draftRow.metode_pembayaran || 'Tunai',
    total: Number(draftRow.total_snapshot ?? 0),
    lockedAt: draftRow.locked_at || null,
    checkoutStartedAt: draftRow.checkout_started_at || null,
    convertedOrderId: draftRow.converted_order_id || null,
    lastActivityAt: draftRow.last_activity_at || null,
    createdAt: draftRow.created_at || null,
    updatedAt: draftRow.updated_at || null,
    items,
    itemCount: items.reduce((acc, item) => acc + Number(item.quantity ?? 0), 0),
  };
};

async function fetchPendingDraftRequestRow(client, draftId) {
  const { rows } = await client.query(
    `SELECT id, status, request_type
       FROM order_draft_requests
      WHERE draft_id = $1
        AND status IN ('pending', 'editing_allowed')
      ORDER BY id DESC
      LIMIT 1`,
    [draftId]
  );
  return rows[0] || null;
}

async function completeEditableDraftRequestForCheckout(client, request, actor) {
  await client.query(
    `UPDATE order_draft_requests
        SET status = 'completed',
            owner_action = 'cashier_completed_edit',
            handled_by = COALESCE(handled_by, $2),
            handled_at = COALESCE(handled_at, NOW()),
            completed_at = NOW(),
            updated_at = NOW()
      WHERE id = $1`,
    [request.id, actor?.id ?? null]
  );
}

async function updateDraftTotal(client, draftId) {
  await client.query(
    `UPDATE order_drafts
        SET total_snapshot = COALESCE((
              SELECT SUM(subtotal)
              FROM order_draft_items
              WHERE draft_id = $1
            ), 0),
            last_activity_at = NOW(),
            updated_at = NOW()
      WHERE id = $1`,
    [draftId]
  );
}

async function fetchDraftById(client, draftId) {
  const { rows: draftRows } = await client.query(
    `SELECT *
       FROM order_drafts
      WHERE id = $1
      LIMIT 1`,
    [draftId]
  );
  const draft = draftRows[0] || null;
  if (!draft) return null;

  const { rows: itemRows } = await client.query(
    `SELECT *
       FROM order_draft_items
      WHERE draft_id = $1
      ORDER BY id ASC`,
    [draftId]
  );

  return buildDraftPayload(draft, itemRows);
}

async function verifyDraftItemByProductId(client, draftId, productId, expectedQuantity) {
  const { rows } = await client.query(
    `SELECT quantity
       FROM order_draft_items
      WHERE draft_id = $1
        AND product_id = $2
      LIMIT 1`,
    [draftId, productId]
  );
  const row = rows[0] || null;
  if (expectedQuantity <= 0) {
    if (row) {
      throw new Error('Perubahan item draft gagal tersimpan. Coba ulangi edit item.');
    }
    return;
  }
  if (!row || Number(row.quantity) !== Number(expectedQuantity)) {
    throw new Error('Perubahan item draft belum masuk ke database. Coba ulangi simpan draft.');
  }
}

async function verifyDraftItemById(client, itemId, expectedQuantity) {
  const { rows } = await client.query(
    `SELECT quantity
       FROM order_draft_items
      WHERE id = $1
      LIMIT 1`,
    [itemId]
  );
  const row = rows[0] || null;
  if (expectedQuantity <= 0) {
    if (row) {
      throw new Error('Hapus item draft gagal tersimpan. Coba ulangi edit draft.');
    }
    return;
  }
  if (!row || Number(row.quantity) !== Number(expectedQuantity)) {
    throw new Error('Update item draft owner belum masuk ke database. Coba ulangi simpan draft.');
  }
}

export async function getDraftById(draftId) {
  const parsedDraftId = Number.parseInt(draftId, 10);
  if (!Number.isInteger(parsedDraftId) || parsedDraftId <= 0) return null;
  return fetchDraftById(pool, parsedDraftId);
}

async function fetchActiveDraftRow(client, userId) {
  const { rows } = await client.query(
    `SELECT *
       FROM order_drafts
      WHERE created_by = $1
        AND status = ANY($2)
      ORDER BY id DESC
      LIMIT 1`,
    [userId, ACTIVE_STATUSES]
  );
  return rows[0] || null;
}

export async function getActiveDraft(userId) {
  if (!userId) return null;
  const client = await pool.connect();
  try {
    const draftRow = await fetchActiveDraftRow(client, userId);
    if (!draftRow) return null;
    return await fetchDraftById(client, draftRow.id);
  } finally {
    client.release();
  }
}

export async function listActiveDrafts() {
  const { rows } = await pool.query(
    `SELECT
        d.id,
        d.created_by,
        d.status,
        d.note,
        d.metode_pembayaran,
        d.total_snapshot,
        d.locked_at,
        d.last_activity_at,
        d.created_at,
        d.updated_at,
        u.full_name AS cashier_name,
        u.username AS cashier_username,
        u.email AS cashier_email,
        COALESCE(SUM(di.quantity), 0)::int AS item_count,
        COALESCE(
          jsonb_agg(
            jsonb_build_object(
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
       LEFT JOIN users u ON u.id = d.created_by
       LEFT JOIN order_draft_items di ON di.draft_id = d.id
      WHERE d.status = ANY($1)
      GROUP BY d.id, u.full_name, u.username, u.email
      ORDER BY d.updated_at DESC, d.id DESC`,
    [ACTIVE_STATUSES]
  );

  return rows.map((row) => ({
    id: row.id,
    createdBy: row.created_by,
    status: row.status,
    note: row.note || '',
    paymentMethod: row.metode_pembayaran || 'Tunai',
    total: Number(row.total_snapshot ?? 0),
    itemCount: Number(row.item_count ?? 0),
    lockedAt: row.locked_at || null,
    lastActivityAt: row.last_activity_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    cashierName: row.cashier_name || row.cashier_username || row.cashier_email || 'Kasir',
    cashierUsername: row.cashier_username || '',
    cashierEmail: row.cashier_email || '',
    items: Array.isArray(row.items) ? row.items : [],
  }));
}

export async function cancelActiveDraftByAdmin({ draftId, actor }) {
  const parsedDraftId = Number.parseInt(draftId, 10);
  if (!Number.isInteger(parsedDraftId) || parsedDraftId <= 0) {
    throw new Error('Draft tidak valid.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const draft = await fetchDraftById(client, parsedDraftId);
    if (!draft) {
      throw new Error('Cart aktif tidak ditemukan.');
    }
    if (!ACTIVE_STATUSES.includes(draft.status)) {
      throw new Error('Cart ini sudah tidak aktif.');
    }

    await client.query(
      `UPDATE order_drafts
          SET status = 'cancelled',
              cancelled_at = NOW(),
              updated_at = NOW(),
              last_activity_at = NOW()
        WHERE id = $1`,
      [parsedDraftId]
    );

    await client.query(
      `UPDATE order_draft_requests
          SET status = 'completed',
              owner_action = COALESCE(owner_action, 'admin_cancelled_draft'),
              handled_by = COALESCE(handled_by, $2),
              handled_at = COALESCE(handled_at, NOW()),
              completed_at = COALESCE(completed_at, NOW()),
              updated_at = NOW()
        WHERE draft_id = $1
          AND status IN ('pending', 'editing_allowed')`,
      [parsedDraftId, actor?.id ?? null]
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function ensureActiveDraft(userId) {
  if (!userId) throw new Error('User draft tidak valid.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let draftRow = await fetchActiveDraftRow(client, userId);
    if (!draftRow) {
      const { rows } = await client.query(
        `INSERT INTO order_drafts (created_by, status, metode_pembayaran, total_snapshot)
         VALUES ($1, 'open', 'Tunai', 0)
         RETURNING *`,
        [userId]
      );
      draftRow = rows[0];
    }
    await client.query('COMMIT');
    return await fetchDraftById(pool, draftRow.id);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function replaceDraftItemsFromCart({ userId, items }) {
  const parsedUserId = Number.parseInt(userId, 10);
  if (!Number.isInteger(parsedUserId) || parsedUserId <= 0) {
    throw new Error('User draft tidak valid.');
  }

  if (!Array.isArray(items)) {
    throw new Error('Item keranjang tidak valid.');
  }

  const itemMap = new Map();
  for (const item of items) {
    const productId = Number.parseInt(item?.product_id ?? item?.productId, 10);
    const quantity = Number.parseInt(item?.quantity, 10);
    if (!Number.isInteger(productId) || productId <= 0) {
      throw new Error('Produk tidak valid.');
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error('Quantity draft tidak valid.');
    }
    itemMap.set(productId, (itemMap.get(productId) || 0) + quantity);
  }

  const normalizedItems = Array.from(itemMap.entries()).map(([productId, quantity]) => ({
    productId,
    quantity,
  }));
  const productIds = normalizedItems.map((item) => item.productId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    let draftRow = await fetchActiveDraftRow(client, parsedUserId);
    if (!draftRow) {
      const { rows } = await client.query(
        `INSERT INTO order_drafts (created_by, status, metode_pembayaran, total_snapshot)
         VALUES ($1, 'open', 'Tunai', 0)
         RETURNING *`,
        [parsedUserId]
      );
      draftRow = rows[0];
    }

    if (!['open', 'editable_by_cashier'].includes(draftRow.status)) {
      throw new Error('Draft ini sedang dikunci. Buka keranjang aktif untuk melanjutkan.');
    }

    if (!normalizedItems.length && draftRow.status === 'open') {
      throw new Error('Item keranjang masih kosong.');
    }

    const { rows: productRows } = normalizedItems.length
      ? await client.query(
          `SELECT id, name, price
             FROM products
            WHERE id = ANY($1::int[])
              AND is_active = true`,
          [productIds]
        )
      : { rows: [] };
    const productsById = new Map(productRows.map((product) => [Number(product.id), product]));
    for (const item of normalizedItems) {
      if (!productsById.has(item.productId)) {
        throw new Error('Produk tidak ditemukan atau tidak aktif.');
      }
    }

    await client.query('DELETE FROM order_draft_items WHERE draft_id = $1', [draftRow.id]);

    for (const item of normalizedItems) {
      const product = productsById.get(item.productId);
      const price = toNumber(product.price);
      const subtotal = price * item.quantity;
      await client.query(
        `INSERT INTO order_draft_items (draft_id, product_id, product_name, product_price, quantity, subtotal)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [draftRow.id, item.productId, product.name, price, item.quantity, subtotal]
      );
      await verifyDraftItemByProductId(client, draftRow.id, item.productId, item.quantity);
    }

    await updateDraftTotal(client, draftRow.id);

    await client.query('COMMIT');
    return await fetchDraftById(pool, draftRow.id);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function updateDraftMeta({ userId, paymentMethod, note, status }) {
  const parsedUserId = Number.parseInt(userId, 10);
  if (!Number.isInteger(parsedUserId) || parsedUserId <= 0) {
    throw new Error('User draft tidak valid.');
  }

  const draft = await ensureActiveDraft(parsedUserId);
  const updates = [];
  const values = [];
  let idx = 1;

  if (typeof paymentMethod === 'string' && paymentMethod.trim()) {
    updates.push(`metode_pembayaran = $${idx++}`);
    values.push(paymentMethod.trim());
  }

  if (note !== undefined) {
    updates.push(`note = $${idx++}`);
    values.push(note ? String(note).trim() : null);
  }

  if (typeof status === 'string' && status.trim()) {
    updates.push(`status = $${idx++}`);
    values.push(status.trim());
    if (status.trim() === 'locked') {
      updates.push(`locked_at = NOW()`);
    }
  }

  if (!updates.length) {
    return draft;
  }

  values.push(draft.id);
  await pool.query(
    `UPDATE order_drafts
        SET ${updates.join(', ')},
            last_activity_at = NOW(),
            updated_at = NOW()
      WHERE id = $${idx}`,
    values
  );

  return getActiveDraft(parsedUserId);
}

export async function lockActiveDraft(userId) {
  const draft = await getActiveDraft(userId);
  if (!draft) return null;
  if (draft.status === 'editable_by_cashier') return draft;
  if (!draft.items.length) return draft;
  return updateDraftMeta({ userId, status: 'locked' });
}

export async function ownerUpdateDraft({ draftId, paymentMethod, note, items, actor }) {
  const parsedDraftId = Number.parseInt(draftId, 10);
  if (!Number.isInteger(parsedDraftId) || parsedDraftId <= 0) {
    throw new Error('Draft tidak valid.');
  }

  const normalisedItems = Array.isArray(items) ? items : Object.values(items || {});
  const payloadItems = normalisedItems
    .map((entry) => {
      const id = Number.parseInt(entry?.id, 10);
      const productId = Number.parseInt(entry?.productId ?? entry?.product_id, 10);
      const quantity = Number.parseInt(entry?.quantity, 10);
      if (!Number.isInteger(id) && !Number.isInteger(productId)) return null;
      if (!Number.isInteger(quantity) || quantity < 0) return null;
      return {
        id: Number.isInteger(id) && id > 0 ? id : null,
        productId: Number.isInteger(productId) && productId > 0 ? productId : null,
        quantity,
      };
    })
    .filter(Boolean);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const draft = await fetchDraftById(client, parsedDraftId);
    if (!draft) throw new Error('Draft tidak ditemukan.');
    if (draft.status === 'completed' || draft.status === 'cancelled') {
      throw new Error('Draft sudah selesai dan tidak dapat diubah.');
    }
    if (draft.items.length && !payloadItems.length) {
      throw new Error('Item draft tidak terbaca. Simpan ulang perubahan owner.');
    }

    const draftItemIds = new Set(draft.items.map((item) => Number(item.id)));
    const hasForeignItem = payloadItems.some((item) => item.id && !draftItemIds.has(Number(item.id)));
    if (hasForeignItem) {
      throw new Error('Ada item draft yang tidak cocok dengan transaksi ini.');
    }

    const existingByProductId = new Map(draft.items.map((item) => [Number(item.productId), item]));
    const payloadMap = new Map(
      payloadItems
        .map((item) => {
          if (item.id) return [Number(item.id), item];
          const existingItem = existingByProductId.get(Number(item.productId));
          if (existingItem?.id) {
            return [Number(existingItem.id), { ...item, id: Number(existingItem.id) }];
          }
          return null;
        })
        .filter(Boolean)
    );

    for (const item of draft.items) {
      const draftItemId = Number(item.id);
      const payloadItem = payloadMap.get(draftItemId);
      const quantity = payloadItem ? payloadItem.quantity : item.quantity;
      if (quantity <= 0) {
        await client.query('DELETE FROM order_draft_items WHERE id = $1', [draftItemId]);
      } else {
        const subtotal = Number(item.productPrice ?? 0) * quantity;
        await client.query(
          `UPDATE order_draft_items
              SET quantity = $2,
                  product_name = $3,
                  product_price = $4,
                  subtotal = $5,
                  updated_at = NOW()
            WHERE id = $1`,
          [draftItemId, quantity, item.productName, Number(item.productPrice ?? 0), subtotal]
        );
      }
      await verifyDraftItemById(client, draftItemId, quantity);
    }

    const newItems = payloadItems.filter((item) => {
      if (!item.productId || item.quantity <= 0) return false;
      return !existingByProductId.has(Number(item.productId));
    });

    for (const item of newItems) {
      const { rows: productRows } = await client.query(
        `SELECT id, name, price
           FROM products
          WHERE id = $1
            AND is_active = true
          LIMIT 1`,
        [item.productId]
      );
      const product = productRows[0];
      if (!product) continue;
      const price = Number(product.price ?? 0);
      const subtotal = price * item.quantity;
      await client.query(
        `INSERT INTO order_draft_items (draft_id, product_id, product_name, product_price, quantity, subtotal)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [parsedDraftId, product.id, product.name, price, item.quantity, subtotal]
      );
      await verifyDraftItemByProductId(client, parsedDraftId, product.id, item.quantity);
    }

    await updateDraftTotal(client, parsedDraftId);
    await client.query(
      `UPDATE order_drafts
          SET metode_pembayaran = COALESCE($2, metode_pembayaran),
              note = $3,
              status = 'locked',
              edit_granted_by = NULL,
              edit_granted_at = NULL,
              edit_granted_until = NULL,
              updated_at = NOW(),
              last_activity_at = NOW()
        WHERE id = $1`,
      [parsedDraftId, paymentMethod ? String(paymentMethod).trim() : null, note ? String(note).trim() : null]
    );

    await client.query('COMMIT');
    return fetchDraftById(pool, parsedDraftId);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function checkoutDraft({ userId, actor, cashReceived = null, cashChange = null }) {
  const parsedUserId = Number.parseInt(userId, 10);
  if (!Number.isInteger(parsedUserId) || parsedUserId <= 0) {
    throw new Error('User draft tidak valid.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const draftRow = await fetchActiveDraftRow(client, parsedUserId);
    if (!draftRow) {
      throw new Error('Draft transaksi tidak ditemukan.');
    }

    const draft = await fetchDraftById(client, draftRow.id);
    if (!draft || !draft.items.length) {
      throw new Error('Draft transaksi kosong.');
    }

    const pendingRequest = await fetchPendingDraftRequestRow(client, draft.id);
    if (pendingRequest && pendingRequest.status !== 'completed') {
      if (pendingRequest.request_type === 'cancel') {
        throw new Error('Draft masih memiliki request pembatalan yang belum selesai.');
      }
      await completeEditableDraftRequestForCheckout(client, pendingRequest, actor);
    }

    await client.query(
      `UPDATE order_drafts
          SET status = 'checkout_pending',
              checkout_started_at = NOW(),
              updated_at = NOW(),
              last_activity_at = NOW()
        WHERE id = $1`,
      [draft.id]
    );

      const total = draft.items.reduce((acc, item) => acc + Number(item.subtotal ?? 0), 0);
      const cleanCashReceived = Number.isFinite(Number(cashReceived)) ? Number(cashReceived) : null;
      const cleanCashChange = Number.isFinite(Number(cashChange)) ? Number(cashChange) : null;
      const metadata = {
        source: 'pos-web',
        draft_id: draft.id,
        actor_id: actor?.id ?? parsedUserId,
        cashier_name: actor?.full_name ?? actor?.name ?? null,
      };
      if ((draft.paymentMethod || 'Tunai') === 'Tunai') {
        metadata.cash_received = cleanCashReceived;
        metadata.cash_change = cleanCashChange;
      }
      const { rows: orderRows } = await client.query(
        `INSERT INTO orders (total, note, metode_pembayaran, metadata, created_by, status)
       VALUES ($1, $2, $3, $4, $5, 'completed')
       RETURNING id, created_at`,
        [
          total,
          draft.note || null,
          draft.paymentMethod || 'Tunai',
          metadata,
          parsedUserId,
        ]
      );
    const order = orderRows[0];

    for (const item of draft.items) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, product_price, quantity, subtotal)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [order.id, item.productId, item.productName, item.productPrice, item.quantity, item.subtotal]
      );
    }

    await client.query(
      `UPDATE order_drafts
          SET status = 'converted',
              converted_order_id = $2,
              updated_at = NOW(),
              last_activity_at = NOW()
        WHERE id = $1`,
      [draft.id, order.id]
    );

    await client.query('COMMIT');
    return {
      orderId: order.id,
      createdAt: order.created_at,
      total,
      paymentMethod: draft.paymentMethod || 'Tunai',
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
