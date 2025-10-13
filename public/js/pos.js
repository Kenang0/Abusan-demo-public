/* ===== POS Cart (combined, fixed) ===== */

// storage helpers
const CART_KEY = "pos_cart_v1";
const readCart = () => { try { return JSON.parse(localStorage.getItem(CART_KEY) || "[]"); } catch { return []; } };
const writeCart = (items) => localStorage.setItem(CART_KEY, JSON.stringify(items));
const formatIDR = (n) => new Intl.NumberFormat("id-ID").format(Number(n || 0));

// notify helper using SweetAlert2 if present (with button, no auto-close)
function notify(message, type = 'info') {
  try {
    if (window.Swal && typeof Swal.fire === 'function') {
      const icon = (type === 'success' || type === 'error' || type === 'warning' || type === 'info') ? type : 'info';
      Swal.fire({
        icon,
        title: message,
        confirmButtonText: 'OK',
        allowOutsideClick: true,
        allowEscapeKey: true,
        heightAuto: false
      });
      return;
    }
  } catch(_) {}
  // fallback
  alert(message);
}

let paymentMethodSelect = null;
let cashSection = null;
let cashInput = null;
let changeInfo = null;

const digitsOnly = (value = "") => (value || "").toString().replace(/\D/g, "");
const formatDigits = (value = "") => {
  const digits = digitsOnly(value);
  if (!digits) return "";
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
};
const parseDigitsToNumber = (value = "") => {
  const digits = digitsOnly(value);
  return digits ? Number(digits) : NaN;
};

// helpers
function getCartTotal() {
  return readCart().reduce((sum, item) => sum + (Number(item.price) * Number(item.qty)), 0);
}

function updateCashChange() {
  if (!cashSection || cashSection.classList.contains("d-none") || !cashInput || !changeInfo) return;

  const baseClasses = "small mt-2";
  changeInfo.className = baseClasses;

  const total = getCartTotal();
  const cashValue = parseDigitsToNumber(cashInput.value);
  const hasValue = digitsOnly(cashInput.value).length > 0;

  if (!hasValue) {
    changeInfo.classList.add("text-secondary");
    changeInfo.textContent = "Masukkan nominal uang diterima.";
    return;
  }

  if (Number.isNaN(cashValue)) {
    changeInfo.classList.add("text-danger");
    changeInfo.textContent = "Nominal tidak valid.";
    return;
  }

  if (cashValue < total) {
    const shortage = total - cashValue;
    changeInfo.classList.add("text-danger");
    changeInfo.textContent = `Kurang Rp ${formatIDR(shortage)}`;
    return;
  }

  const change = cashValue - total;
  changeInfo.classList.add("text-success");
  changeInfo.textContent = `Kembalian: Rp ${formatIDR(change)}`;
}

function updateCashVisibility(method) {
  if (!cashSection) return;
  const isCash = method === "Tunai";
  cashSection.classList.toggle("d-none", !isCash);
  if (!isCash) {
    if (cashInput) cashInput.value = "";
    if (changeInfo) {
      changeInfo.className = "small mt-2 text-secondary";
      changeInfo.textContent = "";
    }
  } else {
    updateCashChange();
  }
}

// ringkasan bar di bawah + padding dinamis
function updateCartBar() {
  const items = readCart();
  const totalQty = items.reduce((s, it) => s + Number(it.qty), 0);
  const total = getCartTotal();

  const bar = document.getElementById("cartBar");
  const sum = document.getElementById("cartSummary");
  if (!bar || !sum) return;

  if (totalQty > 0) {
    bar.classList.remove("d-none");
    sum.textContent = `${totalQty} item Rp ${formatIDR(total)}`;
    const h = bar.offsetHeight || 64;
    document.body.style.paddingBottom = `${h + 12}px`;
  } else {
    bar.classList.add("d-none");
    document.body.style.paddingBottom = "";
  }

  updateCashChange();
}

// operasi cart
function upsertCart({ id, name, price, photo }, deltaQty) {
  const cart = readCart();
  const i = cart.findIndex(x => String(x.id) === String(id));
  if (i >= 0) {
    cart[i].qty += deltaQty;
    if (cart[i].qty <= 0) cart.splice(i, 1);
  } else if (deltaQty > 0) {
    cart.push({ id, name, price, photo: photo || "", qty: deltaQty });
  }
  writeCart(cart);
  updateCartBar();
  syncAllCardQty();
}

function removeFromCart(id) {
  writeCart(readCart().filter(x => String(x.id) !== String(id)));
  updateCartBar();
  syncAllCardQty();
}

// helper: dapatkan qty item tertentu dari cart
function getCartItemQty(id) {
  const item = readCart().find(x => String(x.id) === String(id));
  return item ? Number(item.qty) : 0;
}

// sinkronkan qty di semua kartu produk dengan cart
function syncAllCardQty() {
  const cart = readCart();
  document.querySelectorAll(".product-card").forEach(card => {
    const id = card?.dataset?.id;
    if (!id) return;
    const qty = cart.find(x => String(x.id) === String(id))?.qty || 0;
    const input = card.querySelector(".qty-input");
    if (input) input.value = String(qty);
  });
}

// render modal keranjang
function renderCartModal() {
  const items = readCart();
  const tbody = document.getElementById("cartTableBody");
  const totalEl = document.getElementById("cartModalTotal");
  if (!tbody) return;

  if (items.length === 0) {
    tbody.innerHTML = `<tr><td class="text-center py-4 text-muted">Keranjang kosong</td></tr>`;
    if (totalEl) totalEl.textContent = "Total: Rp 0";
    updateCashChange();
    return;
  }

  tbody.innerHTML = items.map(it => `
    <tr data-id="${it.id}">
      <td style="width:52px">
        <img src="${it.photo || "/img/product-placeholder.png"}" class="rounded" style="width:48px;height:48px;object-fit:cover">
      </td>
      <td>
        <div class="fw-semibold">${it.name}</div>
        <div class="text-muted small">Rp ${formatIDR(it.price)}</div>
      </td>
      <td class="text-nowrap">
        <div class="btn-group btn-group-sm align-middle" role="group">
          <button class="btn btn-outline-secondary btn-cart-dec">-</button>
          <span class="px-2 align-middle">${it.qty}</span>
          <button class="btn btn-outline-secondary btn-cart-inc">+</button>
        </div>
      </td>
      <td class="text-end">
        <div class="fw-semibold">Rp ${formatIDR(it.price * it.qty)}</div>
        <button class="btn btn-link text-danger p-0 small btn-cart-del">hapus</button>
      </td>
    </tr>
  `).join("");

  const total = getCartTotal();
  if (totalEl) totalEl.textContent = `Total: Rp ${formatIDR(total)}`;
  updateCashChange();
}

// open modal -> render
document.getElementById("openCartBtn")?.addEventListener("click", renderCartModal);

// click handlers global
document.addEventListener("click", (e) => {
  if (e.target.closest(".btn-cart-inc") || e.target.closest(".btn-cart-dec") || e.target.closest(".btn-cart-del")) {
    const row = e.target.closest("tr[data-id]");
    const id = row?.dataset.id;
    if (!id) return;

    const curr = readCart().find(x => String(x.id) === String(id));
    if (!curr) return;

    if (e.target.closest(".btn-cart-inc"))      upsertCart(curr, +1);
    else if (e.target.closest(".btn-cart-dec")) upsertCart(curr, -1);
    else if (e.target.closest(".btn-cart-del")) removeFromCart(id);

    renderCartModal();
    return;
  }

  if (e.target.closest(".btn-qty")) {
    const btn = e.target.closest(".btn-qty");
    const card = btn.closest(".product-card");
    if (!card) return;

    const item = {
      id: card.dataset.id,
      name: card.dataset.name,
      price: Number(card.dataset.price),
      photo: card.dataset.photo || ""
    };

    const delta = btn.dataset.type === "inc" ? 1 : -1;
    upsertCart(item, delta);

    const input = card.querySelector(".qty-input");
    if (input) input.value = String(getCartItemQty(item.id));
    return;
  }
});

// search & filter
const searchInput = document.getElementById("searchInput");
const categorySelect = document.getElementById("categorySelect");
function applyFilter() {
  const q = (searchInput?.value || "").toLowerCase().trim();
  const cat = categorySelect?.value || "";
  document.querySelectorAll("#productGrid > div.col-6").forEach(col => {
    const name = col.dataset.name || "";
    const c = col.dataset.category || "";
    const matchName = !q || name.includes(q);
    const matchCat = !cat || c === cat;
    col.style.display = (matchName && matchCat) ? "" : "none";
  });
}
searchInput?.addEventListener("input", applyFilter);
categorySelect?.addEventListener("change", applyFilter);

// init + recalc on resize
updateCartBar();
applyFilter();
syncAllCardQty();
window.addEventListener("resize", () => {
  const bar = document.getElementById("cartBar");
  if (bar && !bar.classList.contains("d-none")) {
    const h = bar.offsetHeight || 64;
    document.body.style.paddingBottom = `${h + 12}px`;
  }
});

// ====== META ======
const META_KEY = "pos_cart_meta_v1";
const readMeta  = () => { try { return JSON.parse(localStorage.getItem(META_KEY) || "{}"); } catch { return {}; } };
const writeMeta = (m) => localStorage.setItem(META_KEY, JSON.stringify(m));

document.addEventListener("DOMContentLoaded", () => {
  paymentMethodSelect = document.getElementById("paymentMethodSelect");
  cashSection = document.getElementById("cashSection");
  cashInput = document.getElementById("cashInput");
  changeInfo = document.getElementById("changeInfo");

  const meta = readMeta();

  if (cashInput) {
    if (typeof meta.cash_received === "string") {
      cashInput.value = formatDigits(meta.cash_received);
    }
  }

  if (paymentMethodSelect) {
    const initialMethod = meta.payment_method || paymentMethodSelect.value || "Tunai";
    paymentMethodSelect.value = initialMethod;
    updateCashVisibility(initialMethod);

    paymentMethodSelect.addEventListener("change", () => {
      const method = paymentMethodSelect.value;
      const nextMeta = { ...readMeta(), payment_method: method };
      if (method !== "Tunai") {
        nextMeta.cash_received = "";
        if (cashInput) cashInput.value = "";
      }
      writeMeta(nextMeta);
      updateCashVisibility(method);
    });
  }

  if (cashInput) {
    cashInput.addEventListener("input", () => {
      const digits = digitsOnly(cashInput.value);
      cashInput.value = formatDigits(digits);
      writeMeta({ ...readMeta(), cash_received: digits });
      updateCashChange();
    });
  }

  updateCashChange();
});

// submit order
async function submitOrder() {
  const items = readCart();
  if (!items.length) {
    notify("Keranjang masih kosong.", 'info');
    return;
  }
  const metode = (readMeta().payment_method || paymentMethodSelect?.value || "Tunai");

  if (metode === "Tunai" && cashInput) {
    const total = getCartTotal();
    const digits = digitsOnly(cashInput.value);
    const cashValue = digits ? Number(digits) : NaN;
    if (!digits) {
      if (!confirm("Belum memasukkan nominal uang diterima. Lanjutkan?")) return;
    } else if (Number.isNaN(cashValue)) {
      notify("Nominal uang diterima tidak valid.", 'error');
      return;
    } else if (cashValue < total) {
      const shortage = total - cashValue;
      if (!confirm(`Uang diterima kurang Rp ${formatIDR(shortage)}. Lanjutkan?`)) return;
    }
  }

  const payload = {
    metode_pembayaran: metode,
    note: null,
    items: items.map(it => ({
      product_id: it.id ? Number(it.id) : null,
      product_name: it.name,
      product_price: Number(it.price),
      quantity: Number(it.qty),
      subtotal: Number(it.price) * Number(it.qty)
    })),
  };

  try {
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json().catch(() => null);
    const orderId = data && data.order_id ? data.order_id : null;

    writeCart([]);
    updateCartBar();
    renderCartModal();
    // pastikan semua qty di kartu kembali 0
    if (typeof syncAllCardQty === "function") {
      syncAllCardQty();
    }

    if (cashInput) {
      cashInput.value = "";
    }
    writeMeta({ payment_method: metode, cash_received: "" });
    updateCashVisibility(metode);

    const modalEl = document.getElementById("cartModal");
    const inst = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
    inst.hide();

    // Opsi cetak dari modal jika dicentang
    const printCheckbox = document.getElementById('printReceiptChk');
    const shouldPrint = !!(printCheckbox && printCheckbox.checked);
    if (shouldPrint && orderId) {
      try {
        var frame = document.createElement('iframe');
        frame.style.position = 'fixed';
        frame.style.right = '0';
        frame.style.bottom = '0';
        frame.style.width = '1px';
        frame.style.height = '1px';
        frame.style.opacity = '0';
        frame.setAttribute('aria-hidden','true');
        var ts = Date.now();
        frame.src = '/receipt/' + orderId + '?paper=58&auto=1&embed=1&_=' + ts;
        frame.onload = function(){ setTimeout(function(){ if (frame && frame.parentNode) frame.parentNode.removeChild(frame); }, 10000); };
        document.body.appendChild(frame);
      } catch (e) {
        var ts2 = Date.now();
        window.open('/receipt/' + orderId + '?paper=58&auto=1&_=' + ts2, '_blank');
      }
    }

    notify("Transaksi tersimpan.", 'success');
  } catch (err) {
    console.error("Gagal simpan order:", err);
    notify("Gagal menyimpan transaksi. Coba lagi.", 'error');
  }
}

document.addEventListener("click", (e) => {
  if (e.target && e.target.id === "btnCheckout") {
    submitOrder();
  }
});
