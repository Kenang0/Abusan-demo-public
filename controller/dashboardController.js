// controllers/dashboardController.js
import pool from '../db.js';
import { fetchProductLogs } from '../services/productLogs.js';
import { fetchOrderLogs } from '../services/orderLogs.js';
import { getOrderRecap, updateOrderWithItems, deleteOrder } from '../services/orderReports.js';

const DEFAULT_RECAP_PATH = '/dashboard/rekap-pemesanan';

const LOCAL_TZ = process.env.APP_TZ || 'Asia/Jakarta';

const formatCurrency = (value) => {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return null;
  return `Rp ${new Intl.NumberFormat('id-ID').format(Number(value))}`;
};

const actionLabels = {
  create: 'Produk ditambahkan',
  update: 'Produk diperbarui',
  delete: 'Produk dihapus',
  activate: 'Produk diaktifkan',
  deactivate: 'Produk dinonaktifkan'
};

const badgeClasses = {
  create: 'bg-success-subtle text-success',
  update: 'bg-info-subtle text-info',
  delete: 'bg-danger-subtle text-danger',
  activate: 'bg-success-subtle text-success',
  deactivate: 'bg-warning-subtle text-warning'
};

const orderLogActionMeta = {
  update: { label: 'Order diperbarui', badgeClass: 'bg-info-subtle text-info' },
  delete: { label: 'Order dihapus', badgeClass: 'bg-danger-subtle text-danger' }
};

const changeTypeBadges = {
  added: { label: 'Ditambahkan', className: 'bg-success-subtle text-success' },
  removed: { label: 'Dihapus', className: 'bg-danger-subtle text-danger' },
  updated: { label: 'Diubah', className: 'bg-primary-subtle text-primary' },
  deleted: { label: 'Order dihapus', className: 'bg-danger-subtle text-danger' },
  created: { label: 'Order dibuat', className: 'bg-success-subtle text-success' }
};

const buildOrderCode = (id) => {
  if (!Number.isInteger(id) || id <= 0) return null;
  return `ORD-${String(id).padStart(5, '0')}`;
};

const toDateInputValue = (date) => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const toDatetimeLocalValue = (date) => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

const parseDateInput = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
};

const formatDateRangeLabel = (startDate, endDate) => {
  if (!(startDate instanceof Date) || !(endDate instanceof Date)) return null;
  const formatter = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  const startLabel = formatter.format(startDate);
  const endLabel = formatter.format(endDate);
  return startLabel === endLabel ? startLabel : `${startLabel} - ${endLabel}`;
};

const formatDateLabel = (date) => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: LOCAL_TZ });
};

const formatDateTimeLabel = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: LOCAL_TZ });
};

const formatChangeValue = (entry, value) => {
  if (value === null || value === undefined || value === '') return 'Tidak ada';

  if (entry.field === 'order' && value && typeof value === 'object') {
    const parts = [];
    if (value.total !== undefined && value.total !== null) {
      const total = formatCurrency(value.total);
      parts.push(`Total ${total || value.total}`);
    }
    if (value.paymentMethod) parts.push(`Metode ${value.paymentMethod}`);
    if (value.itemCount !== undefined && value.itemCount !== null) {
      parts.push(`Item ${value.itemCount}`);
    }
    return parts.length ? parts.join(' | ') : 'Tidak ada';
  }

  if (entry.type === 'item' && value && typeof value === 'object') {
    const parts = [];
    if (value.quantity !== undefined && value.quantity !== null) {
      parts.push(`Qty ${value.quantity}`);
    }
    if (value.productPrice !== undefined && value.productPrice !== null) {
      const price = formatCurrency(value.productPrice);
      parts.push(`Harga ${price || value.productPrice}`);
    }
    if (value.subtotal !== undefined && value.subtotal !== null) {
      const subtotal = formatCurrency(value.subtotal);
      parts.push(`Subtotal ${subtotal || value.subtotal}`);
    }
    return parts.length ? parts.join(' | ') : 'Tidak ada';
  }

  if (entry.field === 'total') {
    return formatCurrency(value) || String(value);
  }

  if (entry.field === 'createdAt') {
    return formatDateTimeLabel(value);
  }

  if (entry.field === 'note') {
    return value ? value : 'Tidak ada';
  }

  return String(value);
};

const buildOrderSnapshotSummary = (snapshot) => {
  if (!snapshot) return [];
  const summary = [];
  const totalDisplay = snapshot.total === null || snapshot.total === undefined
    ? 'Tidak ada'
    : (formatCurrency(snapshot.total) || String(snapshot.total));
  summary.push({ label: 'Total Pembayaran', value: totalDisplay });
  summary.push({ label: 'Metode Pembayaran', value: snapshot.paymentMethod || 'Tidak ada' });
  summary.push({ label: 'Catatan', value: snapshot.note ? snapshot.note : 'Tidak ada' });
  summary.push({ label: 'Tanggal Order', value: snapshot.createdAt ? formatDateTimeLabel(snapshot.createdAt) : 'Tidak ada' });
  const itemsSummary = Array.isArray(snapshot.items) && snapshot.items.length
    ? snapshot.items
        .map((item) => {
          const subtotal = formatCurrency(item.subtotal) || String(item.subtotal ?? 'Tidak ada');
          return `${item.productName || 'Item'} x${item.quantity} (${subtotal})`;
        })
        .join(', ')
    : 'Tidak ada';
  summary.push({ label: 'Rincian Produk', value: itemsSummary });
  summary.push({ label: 'Jumlah Item', value: snapshot.itemCount ?? (Array.isArray(snapshot.items) ? snapshot.items.reduce((acc, item) => acc + Number(item.quantity ?? 0), 0) : 0) });
  return summary;
};

const buildRangeFromQuery = (query = {}) => {
  const rawPreset = query.preset || '7d';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let preset = rawPreset;
  let start = new Date(today);
  let end = new Date(today);

  const defaultRange = () => {
    preset = '7d';
    start = new Date(today);
    start.setDate(start.getDate() - 6);
    end = new Date(today);
  };

  switch (rawPreset) {
    case 'today': {
      preset = 'today';
      break;
    }
    case 'yesterday': {
      start.setDate(start.getDate() - 1);
      end = new Date(start);
      preset = 'yesterday';
      break;
    }
    case '7d': {
      defaultRange();
      break;
    }
    case '30d': {
      start.setDate(start.getDate() - 29);
      end = new Date(today);
      preset = '30d';
      break;
    }
    case 'month': {
      start = new Date(today.getFullYear(), today.getMonth(), 1);
      end = new Date(today);
      preset = 'month';
      break;
    }
    case 'day': {
      const selectedDay = parseDateInput(query.day) || parseDateInput(query.start);
      if (selectedDay) {
        start = new Date(selectedDay);
        end = new Date(selectedDay);
        preset = 'day';
      } else {
        defaultRange();
      }
      break;
    }
    case 'custom': {
      const startDate = parseDateInput(query.start);
      const endDate = parseDateInput(query.end);
      if (startDate && endDate) {
        start = new Date(startDate);
        end = new Date(endDate);
        preset = 'custom';
      } else if (startDate) {
        start = new Date(startDate);
        end = new Date(startDate);
        preset = 'custom';
      } else {
        defaultRange();
      }
      break;
    }
    default: {
      defaultRange();
      break;
    }
  }

  if (start > end) {
    const temp = start;
    start = end;
    end = temp;
  }

  return {
    preset,
    startDate: start,
    endDate: end,
    startInput: toDateInputValue(start),
    endInput: toDateInputValue(end)
  };
};

const normaliseReturnUrl = (value) => {
  if (typeof value !== 'string' || !value.startsWith('/')) return DEFAULT_RECAP_PATH;
  return value.startsWith(DEFAULT_RECAP_PATH) ? value : DEFAULT_RECAP_PATH;
};

const appendQueryParam = (url, key, value) => {
  try {
    const target = new URL(url, 'http://local');
    target.searchParams.set(key, value);
    return `${target.pathname}${target.search}${target.hash}`;
  } catch (err) {
    console.warn('Gagal memproses URL redirect, fallback ke default:', err);
    return `${DEFAULT_RECAP_PATH}?${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  }
};

export const index = async (req, res) => {
  try {
    const [{ rows: products }, { rows: cats }] = await Promise.all([
      pool.query(`SELECT id, name, price, photo, kategori, is_active
                  FROM products ORDER BY id DESC`),
      pool.query(`SELECT DISTINCT kategori AS name
                  FROM products WHERE kategori IS NOT NULL AND kategori <> ''
                  ORDER BY kategori`)
    ]);
    res.render('dashboard', { products, categories: cats.map(c => c.name), currentPath: req.originalUrl });
  } catch (e) {
    console.error(e);
    res.render('dashboard', { products: [], categories: [], error: 'Gagal memuat data.', currentPath: req.originalUrl });
  }
};

export const productLogs = async (req, res) => {
  try {
    const rows = await fetchProductLogs(200);
    const logs = rows.map(row => {
      const payload = row.payload || {};
      const name = row.product_name || payload.name || 'Produk tanpa nama';
      const actor = row.actor || 'Sistem';
      const badgeText = actionLabels[row.action] || row.action;
      const detailEntries = [];
      if (payload.kategori) detailEntries.push({ label: 'Kategori', value: payload.kategori });
      if (payload.price !== undefined && payload.price !== null) detailEntries.push({ label: 'Harga', value: formatCurrency(payload.price) });
      if (payload.photo) detailEntries.push({ label: 'Foto', value: payload.photo });
      if (payload.photoUpdated) detailEntries.push({ label: 'Foto diganti', value: payload.photoUpdated ? 'Ya' : 'Tidak' });
      if (payload.is_active !== undefined) detailEntries.push({ label: 'Status', value: payload.is_active ? 'Aktif' : 'Nonaktif' });

      return {
        id: row.id,
        title: name,
        badgeText,
        badgeClass: badgeClasses[row.action] || 'bg-secondary-subtle text-secondary',
        description: `${badgeText} oleh ${actor}. ID Produk: ${row.product_id ?? '-'}.`,
        actor,
        timestamp: new Date(row.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }),
        details: detailEntries
      };
    });

    res.render('log-produk', {
      pageTitle: 'Log Produk',
      logs,
      currentPath: req.originalUrl
    });
  } catch (err) {
    console.error(err);
    res.render('log-produk', {
      pageTitle: 'Log Produk',
      logs: [],
      error: 'Log produk belum dapat dimuat.',
      currentPath: req.originalUrl
    });
  }
};

export const orderLogs = async (req, res) => {
  try {
    const entries = await fetchOrderLogs(200);
    const logs = entries.map((entry) => {
      const actionMeta = orderLogActionMeta[entry.action] || { label: entry.action, badgeClass: 'bg-secondary-subtle text-secondary' };
      const actorName = entry.actorName || entry.actorEmail || 'Sistem';
      const actorEmail = entry.actorEmail || null;
      const createdAtLabel = formatDateTimeLabel(entry.createdAt);
      const beforeSnapshot = entry.before || null;
      const afterSnapshot = entry.after || null;
      const rawChanges = Array.isArray(entry.changeSummary) ? entry.changeSummary : [];
      const changes = rawChanges.map((change) => {
        const type = change.type || (String(change.field || '').startsWith('item:') ? 'item' : 'field');
        const changeType = change.changeType || 'updated';
        const label = change.label || change.field || 'Perubahan';
        const badge = changeTypeBadges[changeType] || null;
        const beforeDisplay = changeType === 'added' || changeType === 'created'
          ? 'Tidak ada'
          : formatChangeValue({ ...change, type }, change.before);
        const afterDisplay = changeType === 'removed' || changeType === 'deleted'
          ? 'Tidak ada'
          : formatChangeValue({ ...change, type }, change.after);
        return {
          field: change.field,
          label,
          type,
          changeType,
          badge,
          beforeDisplay,
          afterDisplay
        };
      });

      const orderCode = beforeSnapshot?.code || afterSnapshot?.code || buildOrderCode(entry.orderId) || `Order #${entry.orderId}`;

      return {
        id: entry.id,
        action: entry.action,
        badgeText: actionMeta.label,
        badgeClass: actionMeta.badgeClass,
        orderId: entry.orderId,
        orderCode,
        actorName,
        actorEmail,
        createdAtLabel,
        createdAtRaw: entry.createdAt,
        beforeSnapshot,
        afterSnapshot,
        beforeSummary: buildOrderSnapshotSummary(beforeSnapshot),
        afterSummary: buildOrderSnapshotSummary(afterSnapshot),
        changes,
        changeCount: changes.length
      };
    });

    res.render('log-pemesanan', {
      pageTitle: 'Log Pemesanan',
      logs,
      currentPath: req.originalUrl
    });
  } catch (err) {
    console.error(err);
    res.render('log-pemesanan', {
      pageTitle: 'Log Pemesanan',
      logs: [],
      error: 'Log pemesanan belum dapat dimuat.',
      currentPath: req.originalUrl
    });
  }
};

export const orderRecap = async (req, res) => {
  const range = buildRangeFromQuery(req.query);
  const flashSuccess = req.query.success ? String(req.query.success) : null;
  const flashError = req.query.error ? String(req.query.error) : null;

  try {
    const { orders, dailySummaries } = await getOrderRecap({
      startDate: range.startDate,
      endDate: range.endDate
    });

    const ordersView = orders.map((order) => {
      const createdAt = order.createdAt instanceof Date ? order.createdAt : new Date(order.createdAt);
      const items = Array.isArray(order.items) ? order.items : [];
      const totalItems = items.reduce((acc, item) => acc + Number(item.quantity ?? 0), 0);
      const code = `ORD-${String(order.id).padStart(5, '0')}`;
      const createdAtInput = toDatetimeLocalValue(createdAt);
      const itemSummary = items.length
        ? items.map((item) => `${item.product_name} x${item.quantity}`).join(', ')
        : order.itemSummary || '';
      const editPayload = {
        id: order.id,
        code,
        total: order.total,
        paymentMethod: order.paymentMethod,
        note: order.note || '',
        createdAt: createdAtInput,
        items,
        itemSummary,
        totalItems
      };
      const editData = Buffer.from(JSON.stringify(editPayload)).toString('base64');

      return {
        id: order.id,
        code,
        paymentMethod: order.paymentMethod,
        total: order.total,
        createdAt,
        createdAtLabel: formatDateTimeLabel(createdAt),
        createdAtInput,
        itemSummary,
        itemCount: totalItems,
        note: order.note,
        items,
        editData
      };
    });

    const dailyView = dailySummaries.map((day) => {
      const dateObj = day.day instanceof Date ? day.day : new Date(day.day);
      return {
        date: toDateInputValue(dateObj),
        dateLabel: formatDateLabel(dateObj),
        totalOrders: day.totalOrders,
        revenue: day.revenue,
        averageOrder: day.averageOrder,
        itemsSold: day.itemsSold
      };
    });

    const totalOrders = ordersView.length;
    const revenue = ordersView.reduce((acc, order) => acc + order.total, 0);
    const itemsSold = ordersView.reduce((acc, order) => acc + order.itemCount, 0);
    const averageOrder = totalOrders ? revenue / totalOrders : 0;

    const summary = {
      totalOrders,
      revenue,
      averageOrder,
      itemsSold
    };

    const paymentMethods = ['Tunai', 'QRIS'];

    res.render('rekap-pemesanan', {
      pageTitle: 'Rekap Pemesanan',
      orders: ordersView,
      dailySummary: dailyView,
      summary,
      paymentMethods,
      flashSuccess,
      flashError,
      filters: {
        preset: range.preset,
        start: range.startInput,
        end: range.endInput
      },
      rangeLabel: formatDateRangeLabel(range.startDate, range.endDate),
      currentPath: req.originalUrl
    });
  } catch (err) {
    console.error(err);
    res.render('rekap-pemesanan', {
      pageTitle: 'Rekap Pemesanan',
      orders: [],
      dailySummary: [],
      summary: { totalOrders: 0, revenue: 0, averageOrder: 0, itemsSold: 0 },
      paymentMethods: ['Tunai', 'QRIS'],
      flashSuccess,
      flashError: flashError || 'Rekap pemesanan belum dapat dimuat.',
      filters: {
        preset: range.preset,
        start: range.startInput,
        end: range.endInput
      },
      rangeLabel: formatDateRangeLabel(range.startDate, range.endDate),
      currentPath: req.originalUrl
    });
  }
};

export const updateOrderEntry = async (req, res) => {
  const returnUrl = normaliseReturnUrl(req.body.returnUrl);
  const {
    metode_pembayaran: metodePembayaran,
    note,
    created_at: createdAt,
    items
  } = req.body;

  try {
    await updateOrderWithItems({
      id: req.params.id,
      metodePembayaran,
      note,
      createdAt,
      items,
      actor: req.session?.user || null
    });
    const redirectTarget = appendQueryParam(returnUrl, 'success', 'Order berhasil diperbarui.');
    res.redirect(redirectTarget);
  } catch (err) {
    console.error('Gagal memperbarui order:', err);
    const message = err.message || 'Order gagal diperbarui.';
    const redirectTarget = appendQueryParam(returnUrl, 'error', message);
    res.redirect(redirectTarget);
  }
};

export const deleteOrderEntry = async (req, res) => {
  const returnUrl = normaliseReturnUrl(req.body.returnUrl);

  try {
    await deleteOrder({ id: req.params.id, actor: req.session?.user || null });
    const redirectTarget = appendQueryParam(returnUrl, 'success', 'Order berhasil dihapus.');
    res.redirect(redirectTarget);
  } catch (err) {
    console.error('Gagal menghapus order:', err);
    const message = err.message || 'Order gagal dihapus.';
    const redirectTarget = appendQueryParam(returnUrl, 'error', message);
    res.redirect(redirectTarget);
  }
};

