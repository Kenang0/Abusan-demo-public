import {
  approveOrderChangeRequest,
  createOrderDeleteRequest,
  createOrderUpdateRequest,
  listOrderChangeRequests,
  rejectOrderChangeRequest,
} from '../services/orderChangeRequests.js';
import { listDraftRequests } from '../services/orderDraftRequests.js';

const DEFAULT_APPROVAL_PATH = '/dashboard/permintaan-perubahan';

const normaliseReturnUrl = (value) => {
  if (typeof value !== 'string' || !value.startsWith('/')) return DEFAULT_APPROVAL_PATH;
  return value.startsWith('/dashboard') ? value : DEFAULT_APPROVAL_PATH;
};

const appendQueryParam = (url, key, value) => {
  try {
    const target = new URL(url, 'http://local');
    target.searchParams.set(key, value);
    return `${target.pathname}${target.search}${target.hash}`;
  } catch (_) {
    return `${DEFAULT_APPROVAL_PATH}?${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  }
};

export const showOrderChangeRequestsPage = async (req, res) => {
  try {
    const requests = await listOrderChangeRequests('pending');
    const draftRequests = await listDraftRequests('pending');
    res.render('order-change-requests', {
      pageTitle: 'Permintaan Perubahan',
      requests,
      draftRequests,
      flashSuccess: req.query?.success ? String(req.query.success) : null,
      flashError: req.query?.error ? String(req.query.error) : null,
    });
  } catch (error) {
    console.error('Gagal memuat request perubahan:', error);
    res.render('order-change-requests', {
      pageTitle: 'Permintaan Perubahan',
      requests: [],
      draftRequests: [],
      flashSuccess: null,
      flashError: 'Permintaan perubahan belum dapat dimuat.',
    });
  }
};

export const submitOrderUpdateRequest = async (req, res) => {
  const returnUrl = normaliseReturnUrl(req.body.returnUrl || '/dashboard/rekap-pemesanan');
  try {
    await createOrderUpdateRequest({
      orderId: req.params.id,
      metodePembayaran: req.body.metode_pembayaran,
      note: req.body.note,
      createdAt: req.body.created_at,
      items: req.body.items,
      cashReceived: req.body.cash_received,
      cashChange: req.body.cash_change,
      actor: req.session?.user || null,
      reason: req.body.request_reason || 'Perubahan order diajukan dari dashboard.',
    });
    res.redirect(appendQueryParam(returnUrl, 'success', 'Permintaan perubahan order berhasil dikirim.'));
  } catch (error) {
    console.error('Gagal mengirim request update order:', error);
    res.redirect(appendQueryParam(returnUrl, 'error', error.message || 'Permintaan perubahan order gagal dikirim.'));
  }
};

export const submitOrderDeleteRequest = async (req, res) => {
  const returnUrl = normaliseReturnUrl(req.body.returnUrl || '/dashboard/rekap-pemesanan');
  try {
    await createOrderDeleteRequest({
      orderId: req.params.id,
      actor: req.session?.user || null,
      reason: req.body.request_reason || 'Permintaan hapus order dari dashboard.',
    });
    res.redirect(appendQueryParam(returnUrl, 'success', 'Permintaan hapus order berhasil dikirim.'));
  } catch (error) {
    console.error('Gagal mengirim request delete order:', error);
    res.redirect(appendQueryParam(returnUrl, 'error', error.message || 'Permintaan hapus order gagal dikirim.'));
  }
};

export const approveRequestEntry = async (req, res) => {
  try {
    await approveOrderChangeRequest({
      requestId: req.params.id,
      actor: req.session?.user || null,
    });
    res.redirect(appendQueryParam(DEFAULT_APPROVAL_PATH, 'success', 'Permintaan berhasil disetujui.'));
  } catch (error) {
    console.error('Gagal approve request:', error);
    res.redirect(appendQueryParam(DEFAULT_APPROVAL_PATH, 'error', error.message || 'Permintaan gagal disetujui.'));
  }
};

export const rejectRequestEntry = async (req, res) => {
  try {
    await rejectOrderChangeRequest({
      requestId: req.params.id,
      actor: req.session?.user || null,
      reason: req.body.rejection_reason || null,
    });
    res.redirect(appendQueryParam(DEFAULT_APPROVAL_PATH, 'success', 'Permintaan berhasil ditolak.'));
  } catch (error) {
    console.error('Gagal reject request:', error);
    res.redirect(appendQueryParam(DEFAULT_APPROVAL_PATH, 'error', error.message || 'Permintaan gagal ditolak.'));
  }
};
