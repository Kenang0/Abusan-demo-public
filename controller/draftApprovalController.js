import { getDraftById, ownerUpdateDraft } from '../services/orderDrafts.js';
import { fetchActiveProducts } from './products.js';
import {
  allowCashierDraftEdit,
  approveDraftCancel,
  listDraftRequests,
  markDraftRequestCompleted,
  rejectDraftRequest,
} from '../services/orderDraftRequests.js';

const DEFAULT_PATH = '/dashboard/permintaan-perubahan';

const extractDraftItemsFromBody = (body = {}) => {
  if (typeof body.items_payload === 'string' && body.items_payload.trim()) {
    try {
      const parsed = JSON.parse(body.items_payload);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch (_) {
      // fall through to legacy field parsing
    }
  }

  if (Array.isArray(body.items)) {
    return body.items;
  }

  if (body.items && typeof body.items === 'object') {
    return Object.values(body.items);
  }

  const bucket = new Map();
  for (const [key, value] of Object.entries(body)) {
    const match = key.match(/^items\[(\d+)\]\[(id|quantity)\]$/);
    if (!match) continue;
    const index = match[1];
    const field = match[2];
    if (!bucket.has(index)) bucket.set(index, {});
    bucket.get(index)[field] = value;
  }

  return Array.from(bucket.values());
};

const appendQueryParam = (url, key, value) => {
  try {
    const target = new URL(url, 'http://local');
    target.searchParams.set(key, value);
    return `${target.pathname}${target.search}${target.hash}`;
  } catch (_) {
    return `${DEFAULT_PATH}?${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  }
};

export const showDraftEditPage = async (req, res) => {
  try {
    const draft = await getDraftById(req.params.id);
    if (!draft) return res.status(404).send('Pesanan tidak ditemukan.');
    const products = await fetchActiveProducts();
    res.render('edit-draft-owner', {
      pageTitle: 'Edit Pesanan',
      draft,
      products,
      flashError: req.query?.error ? String(req.query.error) : null,
      flashSuccess: req.query?.success ? String(req.query.success) : null,
    });
  } catch (error) {
    console.error('Gagal memuat draft owner:', error);
    res.status(500).send('Pesanan tidak dapat dimuat.');
  }
};

export const handleOwnerDraftEdit = async (req, res) => {
  try {
    const draft = await ownerUpdateDraft({
      draftId: req.params.id,
      paymentMethod: req.body?.metode_pembayaran,
      note: req.body?.note,
      items: extractDraftItemsFromBody(req.body),
      actor: req.session?.user || null,
    });
    await markDraftRequestCompleted({
      draftId: draft.id,
      actor: req.session?.user || null,
      ownerAction: 'owner_updated_draft',
    });
    res.redirect(appendQueryParam(`${DEFAULT_PATH}`, 'success', 'Pesanan berhasil diperbarui oleh owner.'));
  } catch (error) {
    console.error('Gagal edit draft owner:', error);
    res.redirect(appendQueryParam(`/dashboard/drafts/${req.params.id}/edit`, 'error', error.message || 'Pesanan gagal diperbarui.'));
  }
};

export const allowCashierEditDraftRequest = async (req, res) => {
  try {
    await allowCashierDraftEdit({
      requestId: req.params.id,
      actor: req.session?.user || null,
      expiresAt: null,
    });
    res.redirect(appendQueryParam(DEFAULT_PATH, 'success', 'Kasir diberi izin mengoreksi pesanan.'));
  } catch (error) {
    console.error('Gagal beri akses edit draft:', error);
    res.redirect(appendQueryParam(DEFAULT_PATH, 'error', error.message || 'Izin edit pesanan gagal diberikan.'));
  }
};

export const rejectDraftRequestEntry = async (req, res) => {
  try {
    await rejectDraftRequest({
      requestId: req.params.id,
      actor: req.session?.user || null,
      reason: req.body?.rejection_reason || null,
    });
    res.redirect(appendQueryParam(DEFAULT_PATH, 'success', 'Permintaan pesanan berhasil ditolak.'));
  } catch (error) {
    console.error('Gagal menolak request draft:', error);
    res.redirect(appendQueryParam(DEFAULT_PATH, 'error', error.message || 'Permintaan pesanan gagal ditolak.'));
  }
};

export const approveDraftCancelEntry = async (req, res) => {
  try {
    await approveDraftCancel({
      requestId: req.params.id,
      actor: req.session?.user || null,
    });
    res.redirect(appendQueryParam(DEFAULT_PATH, 'success', 'Pesanan berhasil dibatalkan.'));
  } catch (error) {
    console.error('Gagal membatalkan draft:', error);
    res.redirect(appendQueryParam(DEFAULT_PATH, 'error', error.message || 'Pesanan gagal dibatalkan.'));
  }
};
