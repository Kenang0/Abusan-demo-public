import pool from '../db.js';
import { fetchActiveProducts } from './products.js';
import { appendOrderToSheet, isGoogleSheetsConfigured } from '../services/googleSheets.js';
import {
  clearDraft,
  checkoutDraft,
  ensureActiveDraft,
  getActiveDraft,
  lockActiveDraft,
  setDraftItemQuantity,
  updateDraftMeta,
} from '../services/orderDrafts.js';
import {
  createDraftRequest,
  getLatestDraftRequestFeedbackForCurrentUser,
  getDraftRequestSummaryForCurrentUser,
  markDraftRequestCompleted,
} from '../services/orderDraftRequests.js';

const formatDraftForView = (draft) => {
  if (!draft) {
    return {
      id: null,
      status: 'open',
      note: '',
      paymentMethod: 'Tunai',
      total: 0,
      itemCount: 0,
      items: [],
    };
  }
  return {
    ...draft,
    editJson: Buffer.from(JSON.stringify(draft)).toString('base64'),
  };
};

export const getCartPage = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.set('Surrogate-Control', 'no-store');
    const draft = await lockActiveDraft(req.session?.user?.id);
    const requestSummary = draft?.id ? await getDraftRequestSummaryForCurrentUser(req.session?.user?.id) : null;
    const requestFeedback = draft?.id ? await getLatestDraftRequestFeedbackForCurrentUser(req.session?.user?.id) : null;
    const products = await fetchActiveProducts();
    res.render('cart', {
      pageTitle: 'Keranjang',
      draft: formatDraftForView(draft),
      requestSummary,
      requestFeedback,
      products,
    });
  } catch (error) {
    console.error('Gagal memuat halaman keranjang:', error);
    res.status(500).send('Gagal memuat keranjang.');
  }
};

export const getCurrentDraft = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.set('Surrogate-Control', 'no-store');
    const draft = await getActiveDraft(req.session?.user?.id);
    const requestSummary = draft?.id ? await getDraftRequestSummaryForCurrentUser(req.session?.user?.id) : null;
    const requestFeedback = draft?.id ? await getLatestDraftRequestFeedbackForCurrentUser(req.session?.user?.id) : null;
    res.json({ success: true, draft: formatDraftForView(draft), requestSummary, requestFeedback });
  } catch (error) {
    console.error('Gagal memuat draft:', error);
    res.status(500).json({ success: false, message: 'Draft tidak dapat dimuat.' });
  }
};

export const upsertDraftItem = async (req, res) => {
  try {
    const draft = await setDraftItemQuantity({
      userId: req.session?.user?.id,
      productId: req.body?.product_id,
      quantity: req.body?.quantity,
    });
    res.json({ success: true, draft: formatDraftForView(draft) });
  } catch (error) {
    console.error('Gagal menyimpan item draft:', error);
    res.status(400).json({ success: false, message: error.message || 'Item draft tidak dapat disimpan.' });
  }
};

export const saveDraftMeta = async (req, res) => {
  try {
    const activeDraft = await getActiveDraft(req.session?.user?.id);
    const draft = await updateDraftMeta({
      userId: req.session?.user?.id,
      paymentMethod: req.body?.metode_pembayaran,
      note: req.body?.note,
      status: req.body?.status,
    });
    if (activeDraft?.status === 'editable_by_cashier' && (req.body?.status === 'locked' || req.body?.status === 'ready_for_checkout')) {
      await markDraftRequestCompleted({
        draftId: activeDraft.id,
        actor: req.session?.user || null,
        ownerAction: 'cashier_completed_edit',
      });
    }
    const requestSummary = draft?.id ? await getDraftRequestSummaryForCurrentUser(req.session?.user?.id) : null;
    const requestFeedback = draft?.id ? await getLatestDraftRequestFeedbackForCurrentUser(req.session?.user?.id) : null;
    res.json({ success: true, draft: formatDraftForView(draft), requestSummary, requestFeedback });
  } catch (error) {
    console.error('Gagal memperbarui meta draft:', error);
    res.status(400).json({ success: false, message: error.message || 'Meta draft tidak dapat diperbarui.' });
  }
};

export const abandonDraft = async (req, res) => {
  try {
    await clearDraft(req.session?.user?.id);
    res.json({ success: true });
  } catch (error) {
    console.error('Gagal membatalkan draft:', error);
    res.status(500).json({ success: false, message: 'Draft tidak dapat dibatalkan.' });
  }
};

export const createDraftFromCurrentCart = async (req, res) => {
  try {
    const draft = await ensureActiveDraft(req.session?.user?.id);
    res.json({ success: true, draft: formatDraftForView(draft) });
  } catch (error) {
    console.error('Gagal menyiapkan draft:', error);
    res.status(500).json({ success: false, message: 'Draft tidak dapat dibuat.' });
  }
};

export const checkoutCurrentDraft = async (req, res) => {
  try {
    const order = await checkoutDraft({
      userId: req.session?.user?.id,
      actor: req.session?.user || null,
      cashReceived: req.body?.cash_received,
      cashChange: req.body?.cash_change,
    });

    if (isGoogleSheetsConfigured()) {
      const { rows } = await pool.query(
        `SELECT product_id, product_name, product_price, quantity, subtotal
           FROM order_items
          WHERE order_id = $1
          ORDER BY id ASC`,
        [order.orderId]
      );
      appendOrderToSheet({
        order: {
          id: order.orderId,
          code: `ORD-${String(order.orderId).padStart(5, '0')}`,
          total: order.total,
          paymentMethod: order.paymentMethod,
          createdAt: order.createdAt,
        },
        items: rows.map((item) => ({
          product_id: item.product_id,
          product_name: item.product_name,
          product_price: Number(item.product_price ?? 0),
          quantity: Number(item.quantity ?? 0),
          subtotal: Number(item.subtotal ?? 0),
        })),
      }).catch((sheetError) => {
        console.error('Gagal sinkron draft checkout ke Google Sheets:', sheetError);
      });
    }

    res.json({ success: true, order_id: order.orderId });
  } catch (error) {
    console.error('Gagal checkout draft:', error);
    res.status(400).json({ success: false, message: error.message || 'Draft tidak dapat di-checkout.' });
  }
};

export const submitDraftEditRequest = async (req, res) => {
  try {
    const draft = await getActiveDraft(req.session?.user?.id);
    if (!draft?.id) {
      return res.status(400).json({ success: false, message: 'Draft transaksi tidak ditemukan.' });
    }
    await createDraftRequest({
      draftId: draft.id,
      requestType: 'edit',
      requestedBy: req.session?.user?.id,
      actor: req.session?.user || null,
      reason: req.body?.reason || 'Permintaan perubahan pesanan dari kasir.',
      beforeSnapshot: draft,
    });
    const requestSummary = await getDraftRequestSummaryForCurrentUser(req.session?.user?.id);
    const requestFeedback = await getLatestDraftRequestFeedbackForCurrentUser(req.session?.user?.id);
    res.json({ success: true, requestSummary, requestFeedback });
  } catch (error) {
    console.error('Gagal mengirim request edit draft:', error);
    res.status(400).json({ success: false, message: error.message || 'Permintaan perubahan pesanan gagal dikirim.' });
  }
};

export const submitDraftCancelRequest = async (req, res) => {
  try {
    const draft = await getActiveDraft(req.session?.user?.id);
    if (!draft?.id) {
      return res.status(400).json({ success: false, message: 'Draft transaksi tidak ditemukan.' });
    }
    await createDraftRequest({
      draftId: draft.id,
      requestType: 'cancel',
      requestedBy: req.session?.user?.id,
      actor: req.session?.user || null,
      reason: req.body?.reason || 'Permintaan pembatalan pesanan dari kasir.',
      beforeSnapshot: draft,
    });
    const requestSummary = await getDraftRequestSummaryForCurrentUser(req.session?.user?.id);
    const requestFeedback = await getLatestDraftRequestFeedbackForCurrentUser(req.session?.user?.id);
    res.json({ success: true, requestSummary, requestFeedback });
  } catch (error) {
    console.error('Gagal mengirim request cancel draft:', error);
    res.status(400).json({ success: false, message: error.message || 'Permintaan pembatalan pesanan gagal dikirim.' });
  }
};
