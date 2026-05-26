function notify(message, type = 'info') {
  try {
    if (window.Swal && typeof Swal.fire === 'function') {
      Swal.fire({
        icon: ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info',
        title: message,
        confirmButtonText: 'OK',
        allowOutsideClick: true,
        allowEscapeKey: true,
        heightAuto: false,
      });
      return;
    }
  } catch (_) {}
  alert(message);
}

const formatIDR = (n) => new Intl.NumberFormat('id-ID').format(Number(n || 0));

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

let currentDraft = null;

const getDraftItemQuantity = (productId) => {
  const item = (currentDraft?.items || []).find((entry) => String(entry.productId) === String(productId));
  return Number(item?.quantity || 0);
};

function applyFilter() {
  const searchInput = document.getElementById('searchInput');
  const categorySelect = document.getElementById('categorySelect');
  const q = (searchInput?.value || '').toLowerCase().trim();
  const cat = categorySelect?.value || '';
  document.querySelectorAll('#productGrid > div.col-6').forEach((col) => {
    const name = col.dataset.name || '';
    const c = col.dataset.category || '';
    col.style.display = (!q || name.includes(q)) && (!cat || c === cat) ? '' : 'none';
  });
}

function renderDraftSummary() {
  const cartBar = document.getElementById('cartBar');
  const summary = document.getElementById('cartSummary');
  if (!cartBar || !summary) return;

  const items = currentDraft?.items || [];
  const totalQty = items.reduce((acc, item) => acc + Number(item.quantity || 0), 0);
  const total = Number(currentDraft?.total || 0);

  if (totalQty > 0) {
    cartBar.classList.remove('d-none');
    summary.textContent = `${totalQty} item • Rp ${formatIDR(total)}`;
    const height = cartBar.offsetHeight || 64;
    document.body.style.paddingBottom = `${height + 12}px`;
  } else {
    cartBar.classList.add('d-none');
    document.body.style.paddingBottom = '';
  }
}

function syncProductQuantities() {
  document.querySelectorAll('.product-card').forEach((card) => {
    const input = card.querySelector('.qty-input');
    if (!input) return;
    input.value = String(getDraftItemQuantity(card.dataset.id));
  });
}

function renderDraftState() {
  syncProductQuantities();
  renderDraftSummary();
}

async function refreshDraft() {
  const payload = await apiJson(`/api/draft/current?_=${Date.now()}`, {
    method: 'GET',
    cache: 'no-store',
  });
  currentDraft = payload?.draft || null;
  renderDraftState();
}

async function setProductQuantity(productId, nextQuantity) {
  try {
    const payload = await apiJson('/api/draft/item', {
      method: 'POST',
      body: JSON.stringify({
        product_id: Number(productId),
        quantity: Math.max(0, Number(nextQuantity || 0)),
      }),
    });
    currentDraft = payload?.draft || null;
    renderDraftState();
  } catch (error) {
    console.error('Gagal update draft item:', error);
    notify(error.message || 'Keranjang tidak dapat diperbarui.', 'error');
  }
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('.btn-qty');
  if (!button) return;
  const card = button.closest('.product-card');
  if (!card) return;
  const currentQty = getDraftItemQuantity(card.dataset.id);
  const delta = button.dataset.type === 'inc' ? 1 : -1;
  setProductQuantity(card.dataset.id, currentQty + delta);
});

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('searchInput')?.addEventListener('input', applyFilter);
  document.getElementById('categorySelect')?.addEventListener('change', applyFilter);
  window.addEventListener('resize', renderDraftSummary);
  applyFilter();

  try {
    await refreshDraft();
  } catch (error) {
    console.error('Gagal memuat draft POS:', error);
    notify('Draft transaksi tidak dapat dimuat.', 'error');
  }
});
