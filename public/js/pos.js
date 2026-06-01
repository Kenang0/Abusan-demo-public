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

const PENDING_CART_STORAGE_KEY = 'abusan:pending-pos-cart';
let pendingCart = {};

const getDraftItemQuantity = (productId) => {
  return Number(pendingCart[String(productId)] || 0);
};

function loadPendingCart() {
  try {
    const raw = window.sessionStorage.getItem(PENDING_CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    pendingCart = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    pendingCart = {};
  }
}

function savePendingCart() {
  try {
    window.sessionStorage.setItem(PENDING_CART_STORAGE_KEY, JSON.stringify(pendingCart));
  } catch (_) {}
}

function clearPendingCart() {
  pendingCart = {};
  try {
    window.sessionStorage.removeItem(PENDING_CART_STORAGE_KEY);
  } catch (_) {}
}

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

  const items = getPendingCartItems();
  const totalQty = items.reduce((acc, item) => acc + Number(item.quantity || 0), 0);
  const total = items.reduce((acc, item) => acc + Number(item.price || 0) * Number(item.quantity || 0), 0);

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

function setProductQuantity(productId, nextQuantity) {
  const key = String(productId);
  const quantity = Math.max(0, Number(nextQuantity || 0));
  if (quantity > 0) {
    pendingCart[key] = quantity;
  } else {
    delete pendingCart[key];
  }
  savePendingCart();
  renderDraftState();
}

function getPendingCartItems() {
  return Object.entries(pendingCart)
    .map(([productId, quantity]) => {
      const card = Array.from(document.querySelectorAll('.product-card'))
        .find((entry) => String(entry.dataset.id) === String(productId));
      if (!card) return null;
      return {
        productId,
        quantity: Number(quantity || 0),
        price: Number(card.dataset.price || 0),
      };
    })
    .filter((item) => item && item.quantity > 0);
}

async function openCart() {
  const items = getPendingCartItems();
  if (!items.length) return;

  try {
    await apiJson('/api/draft/items', {
      method: 'POST',
      body: JSON.stringify({
        items: items.map((item) => ({
          product_id: Number(item.productId),
          quantity: item.quantity,
        })),
      }),
    });
    clearPendingCart();
    window.location.href = '/cart';
  } catch (error) {
    console.error('Gagal membuka keranjang:', error);
    notify(error.message || 'Keranjang tidak dapat disimpan.', 'error');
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
  loadPendingCart();
  document.getElementById('searchInput')?.addEventListener('input', applyFilter);
  document.getElementById('categorySelect')?.addEventListener('change', applyFilter);
  document.getElementById('openCartButton')?.addEventListener('click', (event) => {
    event.preventDefault();
    openCart();
  });
  window.addEventListener('resize', renderDraftSummary);
  applyFilter();
  renderDraftState();
});
