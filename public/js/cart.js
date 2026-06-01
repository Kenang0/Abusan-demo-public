function notify(message, type = 'info') {
  try {
    if (window.Swal && typeof Swal.fire === 'function') {
      return Swal.fire({
        icon: ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info',
        title: message,
        confirmButtonText: 'OK',
        allowOutsideClick: true,
        allowEscapeKey: true,
        heightAuto: false,
      });
    }
  } catch (_) {}
  alert(message);
  return Promise.resolve();
}

const formatIDR = (n) => new Intl.NumberFormat('id-ID').format(Number(n || 0));

const qs = (selector, root = document) => root.querySelector(selector);
const qsa = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const byId = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function askReason({ title, label, placeholder, confirmText }) {
  if (window.Swal && typeof Swal.fire === 'function') {
    const result = await Swal.fire({
      title,
      html: `
        <div class="text-start">
          <label for="swal-reason-input" class="form-label small text-secondary mb-2">${label} <span class="text-muted">(Opsional)</span></label>
          <textarea id="swal-reason-input" class="swal2-textarea" placeholder="${placeholder}" style="display:block;width:100%;min-height:120px;margin:0;"></textarea>
        </div>
      `,
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: confirmText,
      cancelButtonText: 'Batal',
      heightAuto: false,
      preConfirm: () => byId('swal-reason-input')?.value?.trim() || '',
    });
    return result.isConfirmed ? result.value : null;
  }

  const reason = window.prompt(label);
  return reason === null ? null : reason.trim();
}

async function apiJson(url, options = {}) {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    ...options,
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch (_) {
    payload = null;
  }
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.message || 'Request gagal.');
  }
  return payload;
}

let draft = window.__INITIAL_DRAFT__ || null;
let requestSummary = null;
let requestFeedback = window.__INITIAL_REQUEST_FEEDBACK__ || null;
let refreshIntervalId = null;
let cashReceived = 0;
const DRAFT_NOTE_STORAGE_PREFIX = 'abusan:draft-note:';
const DRAFT_PAYMENT_STORAGE_PREFIX = 'abusan:draft-payment:';
const REQUEST_FEEDBACK_ACK_PREFIX = 'abusan:request-feedback-seen:';
let isDraftNoteDirty = false;
let isDraftPaymentDirty = false;
let editableDraftItems = new Map();
let editableDraftItemsDirty = false;
let editableDraftId = null;

function applyDraftPayload(payload = {}) {
  draft = payload?.draft || null;
  requestSummary = payload?.requestSummary || null;
  requestFeedback = payload?.requestFeedback || null;
}

function clearStoredDraftForm() {
  clearStoredDraftNote();
  clearStoredDraftPaymentMethod();
  isDraftNoteDirty = false;
  isDraftPaymentDirty = false;
}

function getPaymentMethodValue() {
  return byId('paymentMethodSelect')?.value || 'Tunai';
}

function getDraftNoteValue() {
  return byId('draftNote')?.value || '';
}

function getCashReceivedValue() {
  return Math.max(0, parseCurrencyInput(byId('cashReceivedInput')?.value || cashReceived || 0));
}

function humanizeIdentifier(value) {
  if (!value) return '';
  return String(value)
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

const draftStatusLabels = {
  open: 'Draft Baru',
  locked: 'Menunggu Persetujuan',
  editable_by_cashier: 'Boleh Diedit Kasir',
  ready_for_checkout: 'Siap Dibayar',
  checkout_pending: 'Sedang Diproses',
  converted: 'Sudah Dibayar',
  cancelled: 'Dibatalkan',
};

const requestTypeLabels = {
  edit: 'Permintaan edit',
  cancel: 'Permintaan batal',
};

const requestStatusLabels = {
  pending: 'menunggu owner',
  editing_allowed: 'izin edit sudah diberikan',
  completed: 'sudah selesai',
  rejected: 'ditolak',
};

function formatRequestSummary(summary) {
  if (!summary) return '';
  const typeLabel = requestTypeLabels[summary.type] || humanizeIdentifier(summary.type) || 'Request aktif';
  const statusLabel = requestStatusLabels[summary.status] || humanizeIdentifier(summary.status);
  const reason = summary.reason ? ` Alasan: ${summary.reason}` : '';
  return `${typeLabel} ${statusLabel}.${reason}`;
}

function getRequestFeedbackMessage(feedback) {
  if (!feedback) return null;
  if (feedback.ownerAction === 'allow_cashier_edit' || feedback.status === 'editing_allowed') {
    return { message: 'Owner memberi izin edit. Silakan koreksi pesanan ini.', type: 'info' };
  }
  if (feedback.ownerAction === 'owner_updated_draft') {
    return { message: 'Pesanan ini sudah dikoreksi owner. Silakan cek kembali.', type: 'info' };
  }
  if (feedback.ownerAction === 'rejected' || feedback.status === 'rejected') {
    const isCancel = feedback.type === 'cancel';
    return {
      message: isCancel
        ? 'Permintaan pembatalan pesanan ditolak owner.'
        : 'Permintaan perubahan pesanan ditolak owner.',
      type: 'warning',
    };
  }
  if (feedback.ownerAction === 'approved_cancel') {
    return { message: 'Permintaan pembatalan pesanan disetujui owner.', type: 'info', redirectHome: true };
  }
  return null;
}

function getRequestFeedbackAckKey(feedback) {
  return feedback?.signature ? `${REQUEST_FEEDBACK_ACK_PREFIX}${feedback.signature}` : null;
}

function hasSeenRequestFeedback(feedback) {
  const key = getRequestFeedbackAckKey(feedback);
  if (!key) return false;
  try {
    return window.localStorage.getItem(key) === '1';
  } catch (_) {
    return false;
  }
}

function markRequestFeedbackSeen(feedback) {
  const key = getRequestFeedbackAckKey(feedback);
  if (!key) return;
  try {
    window.localStorage.setItem(key, '1');
  } catch (_) {}
}

async function showRequestFeedbackNotice(feedbackNotice, feedback = requestFeedback) {
  if (!feedbackNotice) return;
  if (hasSeenRequestFeedback(feedback)) return;
  markRequestFeedbackSeen(feedback);
  await notify(feedbackNotice.message, feedbackNotice.type);
  if (feedbackNotice.redirectHome) {
    clearStoredDraftNote();
    clearStoredDraftPaymentMethod();
    window.location.href = '/';
  }
}

function getDraftTotal() {
  return Number(draft?.total || 0);
}

function parseCurrencyInput(value) {
  const digits = String(value ?? '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

function formatCurrencyInput(value) {
  return formatIDR(parseCurrencyInput(value));
}

function isCashPayment() {
  return getPaymentMethodValue() === 'Tunai';
}

function updateCashCalculator() {
  const section = byId('cashCalculatorSection');
  const receivedLabel = byId('cashReceivedLabel');
  const changeLabel = byId('cashChangeLabel');
  const hint = byId('cashChangeHint');
  const input = byId('cashReceivedInput');
  if (!section || !receivedLabel || !changeLabel || !hint || !input) return;

  const visible = isCashPayment();
  section.classList.toggle('d-none', !visible);
  if (!visible) return;

  const total = getDraftTotal();
  const received = Math.max(0, parseCurrencyInput(input.value || cashReceived || 0));
  cashReceived = received;
  input.value = received > 0 ? formatCurrencyInput(received) : '';
  const change = received - total;

  receivedLabel.textContent = `Rp ${formatIDR(received)}`;
  changeLabel.textContent = `Rp ${formatIDR(Math.max(change, 0))}`;
  changeLabel.classList.toggle('text-danger', change < 0);
  changeLabel.classList.toggle('text-success', change >= 0);
  hint.classList.toggle('d-none', change >= 0);
}

function getItemCount(items = []) {
  return items.reduce((acc, item) => acc + Number(item.quantity || 0), 0);
}

function isEditableByCashier() {
  return draft?.status === 'editable_by_cashier';
}

function getProductMeta(productId) {
  const productCard = qsa('[data-product-card]')
    .find((card) => String(card.dataset.productId) === String(productId));
  return {
    productId: Number(productId),
    productName: productCard?.dataset.productName || `Item #${productId}`,
    productPrice: Number(productCard?.dataset.productPrice || 0),
  };
}

function initEditableDraftItems() {
  if (!isEditableByCashier()) {
    editableDraftItems = new Map();
    editableDraftItemsDirty = false;
    editableDraftId = null;
    return;
  }

  if (editableDraftId === draft?.id && editableDraftItemsDirty) return;

  editableDraftId = draft?.id || null;
  editableDraftItems = new Map();
  (draft?.items || []).forEach((item) => {
    editableDraftItems.set(String(item.productId), {
      id: item.id || null,
      productId: Number(item.productId),
      productName: item.productName,
      productPrice: Number(item.productPrice || 0),
      quantity: Number(item.quantity || 0),
    });
  });
  editableDraftItemsDirty = false;
}

function getDisplayDraft() {
  if (!isEditableByCashier()) return draft;
  initEditableDraftItems();
  const items = Array.from(editableDraftItems.values())
    .filter((item) => Number(item.quantity || 0) > 0)
    .map((item) => {
      const quantity = Number(item.quantity || 0);
      const productPrice = Number(item.productPrice || 0);
      return {
        ...item,
        quantity,
        productPrice,
        subtotal: productPrice * quantity,
      };
    });
  return {
    ...draft,
    items,
    total: items.reduce((acc, item) => acc + Number(item.subtotal || 0), 0),
    itemCount: getItemCount(items),
  };
}

function setEditableDraftItem(productId, quantity) {
  initEditableDraftItems();
  const key = String(productId);
  const existing = editableDraftItems.get(key);
  const productMeta = existing || getProductMeta(productId);
  editableDraftItems.set(key, {
    ...productMeta,
    quantity: Math.max(0, Number(quantity || 0)),
  });
  editableDraftItemsDirty = true;
  renderItems();
}

function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function getDraftNoteStorageKey() {
  return draft?.id ? `${DRAFT_NOTE_STORAGE_PREFIX}${draft.id}` : null;
}

function getDraftPaymentStorageKey() {
  return draft?.id ? `${DRAFT_PAYMENT_STORAGE_PREFIX}${draft.id}` : null;
}

function getStoredDraftNote() {
  const key = getDraftNoteStorageKey();
  if (!key) return null;
  try {
    return window.sessionStorage.getItem(key);
  } catch (_) {
    return null;
  }
}

function getStoredDraftPaymentMethod() {
  const key = getDraftPaymentStorageKey();
  if (!key) return null;
  try {
    return window.sessionStorage.getItem(key);
  } catch (_) {
    return null;
  }
}

function storeDraftNote(value) {
  const key = getDraftNoteStorageKey();
  if (!key) return;
  try {
    window.sessionStorage.setItem(key, value);
  } catch (_) {}
}

function storeDraftPaymentMethod(value) {
  const key = getDraftPaymentStorageKey();
  if (!key) return;
  try {
    window.sessionStorage.setItem(key, value);
  } catch (_) {}
}

function clearStoredDraftNote() {
  const key = getDraftNoteStorageKey();
  if (!key) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch (_) {}
}

function clearStoredDraftPaymentMethod() {
  const key = getDraftPaymentStorageKey();
  if (!key) return;
  try {
    window.sessionStorage.removeItem(key);
  } catch (_) {}
}

function syncMetaFields(viewDraft = draft) {
  const paymentSelect = byId('paymentMethodSelect');
  if (paymentSelect && document.activeElement !== paymentSelect && !isDraftPaymentDirty) {
    paymentSelect.value = getStoredDraftPaymentMethod() ?? draft?.paymentMethod ?? 'Tunai';
  }
  const draftNote = byId('draftNote');
  if (draftNote && document.activeElement !== draftNote && !isDraftNoteDirty) {
    draftNote.value = getStoredDraftNote() ?? draft?.note ?? '';
  }
  byId('itemCountLabel').textContent = String(getItemCount(viewDraft?.items || []));
  byId('draftTotalLabel').textContent = `Rp ${formatIDR(viewDraft?.total || 0)}`;
  byId('draftStatusLabel').textContent = draftStatusLabels[draft?.status] || humanizeIdentifier(draft?.status) || 'Draft Baru';
  const updatedAtLabel = byId('draftUpdatedAtLabel');
  if (updatedAtLabel) {
    updatedAtLabel.textContent = draft?.updatedAt
      ? `Perubahan terakhir: ${formatDateTime(draft.updatedAt)}`
      : '';
  }
  const requestInfo = byId('requestInfo');
  if (requestInfo) {
    if (requestSummary) {
      requestInfo.classList.remove('d-none');
      requestInfo.textContent = formatRequestSummary(requestSummary);
    } else {
      requestInfo.classList.add('d-none');
      requestInfo.textContent = '';
    }
  }

  const editableByCashier = draft?.status === 'editable_by_cashier';
  const editableMenuSection = byId('editableMenuSection');
  const editableDraftSummarySection = byId('editableDraftSummarySection');
  const editableSaveGroup = byId('editableSaveGroup');
  const checkoutPanel = byId('checkoutPanel');
  const checkoutBtn = byId('btnCheckout');
  const requestEditBtn = byId('btnRequestEdit');
  const requestCancelBtn = byId('btnRequestCancel');
  if (editableMenuSection) {
    editableMenuSection.classList.toggle('d-none', !editableByCashier);
  }
  if (editableDraftSummarySection) {
    editableDraftSummarySection.classList.toggle('d-none', !editableByCashier);
  }
  if (editableSaveGroup) {
    editableSaveGroup.classList.toggle('d-none', !editableByCashier);
  }
  if (checkoutPanel) {
    checkoutPanel.classList.toggle('d-none', editableByCashier);
  }
  if (checkoutBtn) checkoutBtn.classList.toggle('d-none', editableByCashier);
  if (requestEditBtn) requestEditBtn.classList.toggle('d-none', editableByCashier);
  if (requestCancelBtn) requestCancelBtn.classList.toggle('d-none', editableByCashier);
  qsa('.item-qty-btn, .qty-input').forEach((el) => {
    el.disabled = !editableByCashier;
  });
  const saveBtn = byId('btnSaveDraft');
  if (saveBtn) {
    saveBtn.textContent = 'Selesai Koreksi';
  }
  if (requestEditBtn) requestEditBtn.disabled = Boolean(requestSummary) || editableByCashier || !(draft?.items || []).length;
  if (requestCancelBtn) requestCancelBtn.disabled = Boolean(requestSummary) || !(draft?.items || []).length;
  if (checkoutBtn) checkoutBtn.disabled = Boolean(requestSummary && requestSummary.status !== 'completed') || !(draft?.items || []).length;
  updateCashCalculator();
}

function renderDraftSummary() {
  const summarySection = byId('editableDraftSummarySection');
  const emptyState = byId('draftSummaryEmpty');
  const list = byId('draftSummaryList');
  const countLabel = byId('summaryItemCount');
  const items = getDisplayDraft()?.items || [];

  if (!summarySection || !emptyState || !list || !countLabel) return;

  countLabel.textContent = `${getItemCount(items)} item`;

  if (!items.length) {
    emptyState.classList.remove('d-none');
    list.classList.add('d-none');
    list.innerHTML = '';
    return;
  }

  emptyState.classList.add('d-none');
  list.classList.remove('d-none');
  list.innerHTML = items.map((item) => `
    <div class="d-flex align-items-start justify-content-between gap-3 py-2 border-bottom">
      <div class="flex-grow-1">
        <div class="fw-semibold small">${escapeHtml(item.productName)}</div>
        <div class="text-secondary small">${Number(item.quantity || 0)} x Rp ${formatIDR(item.productPrice)}</div>
      </div>
      <div class="small fw-semibold text-nowrap">Rp ${formatIDR(item.subtotal)}</div>
    </div>
  `).join('');
}

function renderItems() {
  const emptyState = byId('emptyState');
  const container = byId('itemsContainer');
  const viewDraft = getDisplayDraft();
  const items = viewDraft?.items || [];

  if (!items.length) {
    emptyState.classList.remove('d-none');
    container.classList.add('d-none');
    container.innerHTML = '';
    syncMetaFields(viewDraft);
    renderDraftSummary();
    return;
  }

  emptyState.classList.add('d-none');
  container.classList.remove('d-none');
  container.innerHTML = items.map((item) => `
    <div class="border rounded-3 p-3 mb-3" data-item-id="${item.id}" data-product-id="${item.productId}">
      <div class="d-flex align-items-center justify-content-between gap-3">
        <div class="flex-grow-1">
          <div class="fw-semibold">${escapeHtml(item.productName)}</div>
          <div class="text-secondary small">Rp ${formatIDR(item.productPrice)}</div>
        </div>
        <div class="d-flex align-items-center gap-2">
          <button type="button" class="btn btn-outline-secondary btn-sm item-qty-btn" data-action="decrease">-</button>
          <input type="number" min="0" class="form-control form-control-sm text-center qty-input" value="${item.quantity}">
          <button type="button" class="btn btn-outline-secondary btn-sm item-qty-btn" data-action="increase">+</button>
        </div>
      </div>
      <div class="d-flex align-items-center justify-content-between mt-3">
        <div class="text-secondary small">Subtotal</div>
        <div class="fw-semibold">Rp ${formatIDR(item.subtotal)}</div>
      </div>
    </div>
  `).join('');
  qsa('[data-product-card]').forEach((card) => {
    const input = qs('.qty-input', card);
    if (!input) return;
    const productId = card.dataset.productId;
    const item = items.find((entry) => String(entry.productId) === String(productId));
    input.value = String(Number(item?.quantity || 0));
  });
  syncMetaFields(viewDraft);
  renderDraftSummary();
}

async function refreshDraft() {
  const payload = await apiJson(`/api/draft/current?_=${Date.now()}`, {
    method: 'GET',
    cache: 'no-store',
  });
  applyDraftPayload(payload);
  renderItems();
}

async function refreshDraftSilently() {
  try {
    const previousUpdatedAt = draft?.updatedAt || null;
    const previousFeedbackSignature = requestFeedback?.signature || null;
    const payload = await apiJson(`/api/draft/current?_=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
    });
    applyDraftPayload(payload);
    renderItems();

    const nextFeedbackSignature = requestFeedback?.signature || null;
    if (previousFeedbackSignature && nextFeedbackSignature && previousFeedbackSignature !== nextFeedbackSignature) {
      const feedbackNotice = getRequestFeedbackMessage(requestFeedback);
      if (feedbackNotice) {
        await showRequestFeedbackNotice(feedbackNotice, requestFeedback);
        return;
      }
    }

    if (previousUpdatedAt && draft?.updatedAt && previousUpdatedAt !== draft.updatedAt && requestFeedback?.ownerAction !== 'cashier_completed_edit') {
      notify('Pesanan ini sudah diperbarui. Koreksi terbaru dari owner sudah masuk.', 'info');
    }
  } catch (error) {
    console.error('Gagal auto-refresh draft:', error);
  }
}

async function saveEditableDraftItems() {
  if (!isEditableByCashier() || !editableDraftItemsDirty) return;
  const items = Array.from(editableDraftItems.values())
    .map((item) => ({
      product_id: Number(item.productId),
      quantity: Math.max(0, Number(item.quantity || 0)),
    }))
    .filter((item) => item.quantity > 0);
  const payload = await apiJson('/api/draft/items', {
    method: 'POST',
    body: JSON.stringify({
      items,
    }),
  });
  draft = payload?.draft || draft;
  editableDraftItemsDirty = false;
}

async function saveMeta() {
  await saveEditableDraftItems();
  const payload = await apiJson('/api/draft/meta', {
    method: 'PATCH',
    body: JSON.stringify({
      metode_pembayaran: getPaymentMethodValue(),
      note: getDraftNoteValue(),
      status: 'locked',
    }),
  });
  applyDraftPayload(payload);
  clearStoredDraftForm();
  renderItems();
  notify(draft?.status === 'locked' ? 'Koreksi draft disimpan.' : 'Draft disimpan.', 'success');
}

function saveDraftNoteLocally() {
  const noteInput = byId('draftNote');
  if (!noteInput) return;
  isDraftNoteDirty = true;
  storeDraftNote(noteInput.value);
}

function saveDraftPaymentMethodLocally() {
  const paymentSelect = byId('paymentMethodSelect');
  if (!paymentSelect) return;
  isDraftPaymentDirty = true;
  storeDraftPaymentMethod(paymentSelect.value);
}

async function checkoutDraft() {
  if (!(draft?.items || []).length) {
    notify('Keranjang masih kosong.', 'warning');
    return;
  }

  await apiJson('/api/draft/meta', {
    method: 'PATCH',
    body: JSON.stringify({
      metode_pembayaran: getPaymentMethodValue(),
      note: getDraftNoteValue(),
      status: 'locked',
    }),
  });

  const payload = await apiJson('/api/draft/checkout', {
    method: 'POST',
    body: JSON.stringify({
      cash_received: isCashPayment() ? getCashReceivedValue() : null,
      cash_change: isCashPayment()
        ? Math.max(0, getCashReceivedValue() - getDraftTotal())
        : null,
    }),
  });
  clearStoredDraftForm();
  notify('Transaksi tersimpan.', 'success');
  window.location.href = `/receipt/${payload.order_id}?paper=58&auto=1&_=${Date.now()}`;
}

async function requestDraftEdit() {
  const reason = await askReason({
    title: 'Minta Perubahan Pesanan',
    label: 'Jelaskan alasan perubahan pesanan ini',
    placeholder: 'Contoh: salah input jumlah Chicken Katsu',
    confirmText: 'Kirim Permintaan',
  });
  if (reason === null) return;
  const payload = await apiJson('/api/draft/request-edit', {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  requestSummary = payload?.requestSummary || null;
  requestFeedback = payload?.requestFeedback || null;
  renderItems();
  notify('Permintaan perubahan dikirim ke owner.', 'success');
}

async function requestDraftCancel() {
  const reason = await askReason({
    title: 'Minta Pembatalan Pesanan',
    label: 'Jelaskan alasan pembatalan pesanan ini',
    placeholder: 'Contoh: pelanggan mengganti pesanan',
    confirmText: 'Kirim Permintaan',
  });
  if (reason === null) return;
  const payload = await apiJson('/api/draft/request-cancel', {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
  requestSummary = payload?.requestSummary || null;
  requestFeedback = payload?.requestFeedback || null;
  renderItems();
  notify('Permintaan pembatalan dikirim ke owner.', 'success');
}

document.addEventListener('click', async (event) => {
  const button = event.target.closest('.item-qty-btn');
  if (!button) return;
  const row = button.closest('[data-product-id]');
  if (!row) return;
  const input = qs('.qty-input', row);
  const currentValue = Number(input?.value || 0);
  const nextValue = button.dataset.action === 'increase' ? currentValue + 1 : Math.max(0, currentValue - 1);
  if (!isEditableByCashier()) return;
  setEditableDraftItem(row.dataset.productId, nextValue);
});

document.addEventListener('change', async (event) => {
  if (!event.target.classList.contains('qty-input')) return;
  const row = event.target.closest('[data-product-id]');
  if (!row) return;
  if (!isEditableByCashier()) return;
  setEditableDraftItem(row.dataset.productId, event.target.value);
});

document.addEventListener('DOMContentLoaded', async () => {
  renderItems();
  byId('paymentMethodSelect')?.addEventListener('change', async () => {
    saveDraftPaymentMethodLocally();
    updateCashCalculator();
  });
  byId('draftNote')?.addEventListener('input', saveDraftNoteLocally);
  byId('cashReceivedInput')?.addEventListener('input', (event) => {
    cashReceived = Math.max(0, parseCurrencyInput(event.target.value || 0));
    event.target.value = cashReceived > 0 ? formatCurrencyInput(cashReceived) : '';
    updateCashCalculator();
  });
  byId('btnRefreshDraft')?.addEventListener('click', async () => {
    try {
      await refreshDraft();
      notify('Data draft berhasil dimuat ulang.', 'success');
    } catch (error) {
      console.error('Gagal refresh manual draft:', error);
      notify(error.message || 'Data draft tidak dapat dimuat ulang.', 'error');
    }
  });
  byId('btnSaveDraft')?.addEventListener('click', async () => {
    try {
      await saveMeta();
    } catch (error) {
      console.error('Gagal simpan draft:', error);
      notify(error.message || 'Draft tidak dapat disimpan.', 'error');
    }
  });
  byId('btnCheckout')?.addEventListener('click', async () => {
    try {
      await checkoutDraft();
    } catch (error) {
      console.error('Gagal checkout draft:', error);
      notify(error.message || 'Draft tidak dapat di-checkout.', 'error');
    }
  });
  byId('btnRequestEdit')?.addEventListener('click', async () => {
    try {
      await requestDraftEdit();
    } catch (error) {
      console.error('Gagal request edit draft:', error);
      notify(error.message || 'Permintaan perubahan pesanan gagal dikirim.', 'error');
    }
  });
  byId('btnRequestCancel')?.addEventListener('click', async () => {
    try {
      await requestDraftCancel();
    } catch (error) {
      console.error('Gagal request cancel draft:', error);
      notify(error.message || 'Permintaan pembatalan pesanan gagal dikirim.', 'error');
    }
  });

  try {
    await refreshDraft();
    const feedbackNotice = getRequestFeedbackMessage(requestFeedback);
    if (feedbackNotice) {
      await showRequestFeedbackNotice(feedbackNotice, requestFeedback);
      if (feedbackNotice.redirectHome) return;
    }
  } catch (error) {
    console.error('Gagal refresh draft:', error);
    notify('Draft transaksi tidak dapat dimuat.', 'error');
  }

  refreshIntervalId = window.setInterval(refreshDraftSilently, 5000);
});

window.addEventListener('beforeunload', () => {
  if (refreshIntervalId) {
    window.clearInterval(refreshIntervalId);
    refreshIntervalId = null;
  }
});
