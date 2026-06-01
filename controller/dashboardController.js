// controllers/dashboardController.js
import pool from '../db.js';
import path from 'path';
import { promises as fs } from 'fs';
import { fetchProductLogs } from '../services/productLogs.js';
import { fetchOrderLogs } from '../services/orderLogs.js';
import { calculateDraftChanges } from '../services/orderDraftLogs.js';
import { listDraftRequests } from '../services/orderDraftRequests.js';
import { cancelActiveDraftByAdmin, listActiveDrafts } from '../services/orderDrafts.js';
import { getOrderRecap, getHourlySummaryRange, updateOrderWithItems, deleteOrder } from '../services/orderReports.js';
import { createOrderDeleteRequest, createOrderUpdateRequest } from '../services/orderChangeRequests.js';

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

const draftLogActionMeta = {
  request_edit_pending: { label: 'Permintaan perubahan dibuat', badgeClass: 'bg-warning-subtle text-warning' },
  request_cancel_pending: { label: 'Permintaan pembatalan dibuat', badgeClass: 'bg-warning-subtle text-warning' },
  allow_cashier_edit: { label: 'Akses edit diberikan', badgeClass: 'bg-primary-subtle text-primary' },
  owner_updated_draft: { label: 'Owner mengedit pesanan', badgeClass: 'bg-info-subtle text-info' },
  cashier_completed_edit: { label: 'Kasir menyelesaikan edit', badgeClass: 'bg-success-subtle text-success' },
  approved_cancel: { label: 'Pembatalan disetujui', badgeClass: 'bg-danger-subtle text-danger' },
  rejected: { label: 'Permintaan ditolak', badgeClass: 'bg-danger-subtle text-danger' },
  completed: { label: 'Permintaan selesai', badgeClass: 'bg-success-subtle text-success' }
};

const draftLogParticipantMeta = {
  request_edit_pending: { actorLabel: 'Diminta oleh', targetLabel: null },
  request_cancel_pending: { actorLabel: 'Diminta oleh', targetLabel: null },
  allow_cashier_edit: { actorLabel: 'Izin diberikan oleh', targetLabel: 'Untuk kasir' },
  owner_updated_draft: { actorLabel: 'Diubah oleh', targetLabel: 'Permintaan dari' },
  cashier_completed_edit: { actorLabel: 'Diedit oleh', targetLabel: null },
  approved_cancel: { actorLabel: 'Disetujui oleh', targetLabel: 'Permintaan dari' },
  rejected: { actorLabel: 'Ditolak oleh', targetLabel: 'Permintaan dari' },
  completed: { actorLabel: 'Diselesaikan oleh', targetLabel: null }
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

const buildDraftCode = (id) => {
  if (!Number.isInteger(id) || id <= 0) return null;
  return `PSN-${String(id).padStart(5, '0')}`;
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

const LOG_LIMIT_OPTIONS = [10, 25, 50, 100, 200, 'all'];

const parseLogLimit = (value) => {
  if (String(value || '').toLowerCase() === 'all') return 'all';
  const parsed = Number.parseInt(String(value || ''), 10);
  return LOG_LIMIT_OPTIONS.includes(parsed) ? parsed : 25;
};

const endOfDayExclusive = (date) => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
};

const buildLogFilters = (query = {}) => {
  const startDate = parseDateInput(query.start);
  const endDate = parseDateInput(query.end);
  return {
    limit: parseLogLimit(query.limit),
    startDate,
    endDate,
    endDateExclusive: endOfDayExclusive(endDate),
    startInput: startDate ? toDateInputValue(startDate) : '',
    endInput: endDate ? toDateInputValue(endDate) : '',
  };
};

const buildLogRangeLabel = (filters) => {
  if (filters.startDate && filters.endDate) {
    return formatDateRangeLabel(filters.startDate, filters.endDate);
  }
  if (filters.startDate) {
    return `Mulai ${formatDateLabel(filters.startDate)}`;
  }
  if (filters.endDate) {
    return `Sampai ${formatDateLabel(filters.endDate)}`;
  }
  return 'Semua tanggal';
};

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const startOfWeek = (date) => {
  const d = startOfDay(date);
  // ISO week: Monday start
  const day = d.getDay(); // 0=Sun,1=Mon,...
  const diff = (day === 0 ? -6 : 1 - day); // move to Monday
  d.setDate(d.getDate() + diff);
  return d;
};
const endOfWeek = (date) => {
  const start = startOfWeek(date);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  return end;
};
const startOfMonth = (date) => new Date(date.getFullYear(), date.getMonth(), 1);
const endOfMonth = (date) => new Date(date.getFullYear(), date.getMonth() + 1, 0);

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
  const paymentMethod = String(snapshot.paymentMethod || '').trim().toLowerCase();
  const shouldShowCashFields = paymentMethod.includes('tunai')
    || paymentMethod.includes('cash')
    || snapshot.cashReceived !== null && snapshot.cashReceived !== undefined
    || snapshot.cashChange !== null && snapshot.cashChange !== undefined;
  summary.push({ label: 'Total Pembayaran', value: totalDisplay });
  summary.push({ label: 'Metode Pembayaran', value: snapshot.paymentMethod || 'Tidak ada' });
  if (shouldShowCashFields) {
    summary.push({ label: 'Uang Diterima', value: snapshot.cashReceived === null || snapshot.cashReceived === undefined ? 'Tidak ada' : (formatCurrency(snapshot.cashReceived) || String(snapshot.cashReceived)) });
    summary.push({ label: 'Kembalian', value: snapshot.cashChange === null || snapshot.cashChange === undefined ? 'Tidak ada' : (formatCurrency(snapshot.cashChange) || String(snapshot.cashChange)) });
  }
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

const buildDraftSnapshotSummary = (snapshot) => {
  if (!snapshot) return [];
  const summary = [];
  summary.push({ label: 'Status Pesanan', value: snapshot.status || 'Tidak ada' });
  const totalDisplay = snapshot.total === null || snapshot.total === undefined
    ? 'Tidak ada'
    : (formatCurrency(snapshot.total) || String(snapshot.total));
  summary.push({ label: 'Total Pembayaran', value: totalDisplay });
  summary.push({ label: 'Metode Pembayaran', value: snapshot.paymentMethod || 'Tidak ada' });
  summary.push({ label: 'Catatan', value: snapshot.note ? snapshot.note : 'Tidak ada' });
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
  const rawPreset = query.preset || 'today';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let preset = rawPreset;
  let start = new Date(today);
  let end = new Date(today);

  const defaultRange = () => {
    // Default: hari ini
    preset = 'today';
    start = new Date(today);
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
      start = new Date(today);
      start.setDate(start.getDate() - 6);
      end = new Date(today);
      preset = '7d';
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
      pool.query(`SELECT id, name, price, photo, kategori, is_active, COALESCE(urutan_produk, 0) AS urutan_produk
                  FROM products
                  ORDER BY urutan_produk ASC, id ASC`),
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
  const filters = buildLogFilters(req.query);
  try {
    const rows = await fetchProductLogs({
      limit: filters.limit,
      startDate: filters.startDate,
      endDate: filters.endDateExclusive
    });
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
      filters: {
        limit: filters.limit,
        start: filters.startInput,
        end: filters.endInput
      },
      rangeLabel: buildLogRangeLabel(filters),
      shownCount: logs.length,
      limitOptions: LOG_LIMIT_OPTIONS,
      currentPath: req.originalUrl
    });
  } catch (err) {
    console.error(err);
    res.render('log-produk', {
      pageTitle: 'Log Produk',
      logs: [],
      error: 'Log produk belum dapat dimuat.',
      filters: {
        limit: filters.limit,
        start: filters.startInput,
        end: filters.endInput
      },
      rangeLabel: buildLogRangeLabel(filters),
      shownCount: 0,
      limitOptions: LOG_LIMIT_OPTIONS,
      currentPath: req.originalUrl
    });
  }
};

export const orderLogs = async (req, res) => {
  const filters = buildLogFilters(req.query);
  try {
    const entries = await fetchOrderLogs({
      limit: filters.limit,
      startDate: filters.startDate,
      endDate: filters.endDateExclusive
    });
    const logs = entries.map((entry) => {
      const actionMeta = orderLogActionMeta[entry.action] || { label: entry.action, badgeClass: 'bg-secondary-subtle text-secondary' };
      const actorName = entry.actorName || entry.actorEmail || 'Sistem';
      const actorEmail = entry.actorEmail || null;
      const cashierName = entry.cashierName || null;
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
        cashierName,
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
      filters: {
        limit: filters.limit,
        start: filters.startInput,
        end: filters.endInput
      },
      rangeLabel: buildLogRangeLabel(filters),
      shownCount: logs.length,
      limitOptions: LOG_LIMIT_OPTIONS,
      currentPath: req.originalUrl
    });
  } catch (err) {
    console.error(err);
    res.render('log-pemesanan', {
      pageTitle: 'Log Pemesanan',
      logs: [],
      error: 'Log pemesanan belum dapat dimuat.',
      filters: {
        limit: filters.limit,
        start: filters.startInput,
        end: filters.endInput
      },
      rangeLabel: buildLogRangeLabel(filters),
      shownCount: 0,
      limitOptions: LOG_LIMIT_OPTIONS,
      currentPath: req.originalUrl
    });
  }
};

export const draftLogs = async (req, res) => {
  const filters = buildLogFilters(req.query);
  try {
    const entries = await listDraftRequests('all', {
      limit: filters.limit,
      startDate: filters.startDate,
      endDate: filters.endDateExclusive
    });
    const logs = entries.map((entry) => {
      const actionKey = entry.ownerAction
        || (entry.status === 'pending' ? `request_${entry.requestType}_pending` : entry.status);
      const actionMeta = draftLogActionMeta[actionKey] || { label: actionKey, badgeClass: 'bg-secondary-subtle text-secondary' };
      const participantMeta = draftLogParticipantMeta[actionKey] || { actorLabel: 'Oleh', targetLabel: 'Terkait' };
      const beforeSnapshot = entry.beforeSnapshot || null;
      const afterSnapshot = entry.afterSnapshot || null;
      const rawChanges = calculateDraftChanges(beforeSnapshot, afterSnapshot);
      const actorSource = ['owner_updated_draft', 'allow_cashier_edit', 'approved_cancel', 'rejected'].includes(entry.ownerAction)
        ? (entry.handledBy || entry.requestedBy)
        : entry.requestedBy;
      const actorName = actorSource?.name || actorSource?.email || 'Sistem';
      const actorEmail = actorSource?.email || null;
      const targetSource = entry.ownerAction === 'allow_cashier_edit'
        ? entry.requestedBy
        : (entry.ownerAction === 'owner_updated_draft' || entry.ownerAction === 'approved_cancel' || entry.ownerAction === 'rejected'
          ? entry.requestedBy
          : null);
      const targetName = targetSource?.name || targetSource?.email || null;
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

        return {
          id: entry.id,
          draftId: entry.draftId,
          draftCode: buildDraftCode(entry.draftId) || `PSN #${entry.draftId}`,
          requestId: entry.id,
          action: actionKey,
          badgeText: actionMeta.label,
          badgeClass: actionMeta.badgeClass,
          actorName,
          actorEmail,
          actorLabel: participantMeta.actorLabel,
          targetName,
          targetEmail: targetSource?.email || null,
          targetLabel: targetName ? participantMeta.targetLabel : null,
          note: entry.rejectionReason || entry.reason || '',
          createdAtLabel: formatDateTimeLabel(entry.completedAt || entry.handledAt || entry.createdAt),
          beforeSummary: buildDraftSnapshotSummary(beforeSnapshot),
          afterSummary: buildDraftSnapshotSummary(afterSnapshot),
          changes,
        };
      });

    res.render('log-keranjang', {
      pageTitle: 'Log Keranjang',
      logs,
      filters: {
        limit: filters.limit,
        start: filters.startInput,
        end: filters.endInput
      },
      rangeLabel: buildLogRangeLabel(filters),
      shownCount: logs.length,
      limitOptions: LOG_LIMIT_OPTIONS,
      currentPath: req.originalUrl
    });
  } catch (err) {
    console.error(err);
    res.render('log-keranjang', {
      pageTitle: 'Log Keranjang',
      logs: [],
      error: 'Log keranjang belum dapat dimuat.',
      filters: {
        limit: filters.limit,
        start: filters.startInput,
        end: filters.endInput
      },
      rangeLabel: buildLogRangeLabel(filters),
      shownCount: 0,
      limitOptions: LOG_LIMIT_OPTIONS,
      currentPath: req.originalUrl
    });
  }
};

export const activeCarts = async (req, res) => {
  const flashSuccess = req.query.success ? String(req.query.success) : null;
  const flashError = req.query.error ? String(req.query.error) : null;
  try {
    const carts = await listActiveDrafts();
    res.render('cart-aktif', {
      pageTitle: 'Cart Aktif',
      carts,
      flashSuccess,
      flashError,
      currentPath: req.originalUrl,
      formatCurrency,
      formatDateTimeLabel,
    });
  } catch (error) {
    console.error('Gagal memuat cart aktif:', error);
    res.render('cart-aktif', {
      pageTitle: 'Cart Aktif',
      carts: [],
      flashSuccess,
      flashError: flashError || 'Cart aktif belum dapat dimuat.',
      currentPath: req.originalUrl,
      formatCurrency,
      formatDateTimeLabel,
    });
  }
};

export const deleteActiveCart = async (req, res) => {
  try {
    await cancelActiveDraftByAdmin({
      draftId: req.params.id,
      actor: req.session?.user || null,
    });
    res.redirect('/dashboard/cart-aktif?success=Cart aktif berhasil dihapus.');
  } catch (error) {
    console.error('Gagal menghapus cart aktif:', error);
    const message = encodeURIComponent(error.message || 'Cart aktif gagal dihapus.');
    res.redirect(`/dashboard/cart-aktif?error=${message}`);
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
        cashierName: order.cashierName || '',
        cashReceived: Number.isFinite(Number(order.metadata?.cash_received)) ? Number(order.metadata.cash_received) : null,
        cashChange: Number.isFinite(Number(order.metadata?.cash_change)) ? Number(order.metadata.cash_change) : null,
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
        cashierName: order.cashierName || '',
        metadata: order.metadata || {},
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

    // Breakdown metode pembayaran (Tunai vs QRIS)
    const methodTotals = ordersView.reduce((acc, o) => {
      const m = String(o.paymentMethod || '').toLowerCase();
      const val = Number(o.total || 0);
      if (m.includes('qris')) acc.qris += val;
      else if (m.includes('tunai') || m.includes('cash')) acc.tunai += val;
      return acc;
    }, { tunai: 0, qris: 0 });
    const methodCounts = ordersView.reduce((acc, o) => {
      const m = String(o.paymentMethod || '').toLowerCase();
      if (m.includes('qris')) acc.qris += 1;
      else if (m.includes('tunai') || m.includes('cash')) acc.tunai += 1;
      return acc;
    }, { tunai: 0, qris: 0 });

    const summary = {
      totalOrders,
      revenue,
      averageOrder,
      itemsSold,
      methodTotals,
      methodCounts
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
      summary: { totalOrders: 0, revenue: 0, averageOrder: 0, itemsSold: 0, methodTotals: { tunai: 0, qris: 0 }, methodCounts: { tunai: 0, qris: 0 } },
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

// (di bawah ini: versi exportOrderRecapPdf dengan fallback HTML)

// Helpers khusus export PDF
const getMonthLastDate = (year, monthIndex) => {
  // monthIndex: 0-11
  return new Date(year, monthIndex + 1, 0).getDate();
};

const detectExportMode = (startDate, endDate) => {
  const s = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const e = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  const sameDay = s.getTime() === e.getTime();
  if (sameDay) return 'harian';

  const firstOfMonth = s.getDate() === 1;
  const lastDate = getMonthLastDate(e.getFullYear(), e.getMonth());
  const isSameMonth = (s.getMonth() === e.getMonth()) && (s.getFullYear() === e.getFullYear());
  const isWholeMonth = firstOfMonth && isSameMonth && (e.getDate() === lastDate);
  // Anggap mode bulanan untuk month-to-date juga (awal bulan s.d. hari ini)
  if (firstOfMonth && isSameMonth) return 'bulanan';

  return 'mingguan';
};

const formatCurrencyId = (value) => `Rp ${new Intl.NumberFormat('id-ID').format(Math.round(Number(value) || 0))}`;

export const exportOrderRecapPdf = async (req, res) => {
  // Gunakan filter yang sama dengan halaman (preset/start/end)
  const range = buildRangeFromQuery(req.query || {});

  try {
    const { orders, dailySummaries } = await getOrderRecap({
      startDate: range.startDate,
      endDate: range.endDate
    });

    // Hitung ringkasan umum
    const totalOrders = orders.length;
    const revenue = orders.reduce((acc, o) => acc + Number(o.total || 0), 0);
    const itemsSold = orders.reduce((acc, o) => acc + Number(o.itemCount || 0), 0);
    const averageOrder = totalOrders ? revenue / totalOrders : 0;

    // Breakdown metode pembayaran (Tunai vs QRIS)
    let totalTunai = 0;
    let totalQris = 0;
    for (const o of orders) {
      const method = String(o.paymentMethod || '').trim().toUpperCase();
      if (method.includes('QRIS')) totalQris += Number(o.total || 0);
      else if (method.includes('TUNAI') || method.includes('CASH')) totalTunai += Number(o.total || 0);
      else {
        // metode tak dikenal masuk ke Tunai? biarkan tak masuk breakdown
      }
    }

    const summary = { totalOrders, revenue, itemsSold, averageOrder, totalTunai, totalQris };

    const exportMode = detectExportMode(range.startDate, range.endDate);
    // Build human-readable preset label from query param
    const rawPreset = String(req.query?.preset || '').toLowerCase();
    const humanPreset = (() => {
      switch (rawPreset) {
        case 'today': return 'hari ini';
        case 'yesterday': return 'kemarin';
        case 'week': return 'minggu ini';
        case '7d': return '7 hari terakhir';
        case '30d': return '30 hari terakhir';
        case 'month': return 'bulan ini';
        case 'day': return 'per tanggal';
        case 'custom': return 'rentang tanggal';
        default: return exportMode; // fallback ke deteksi
      }
    })();

    // Siapkan HTML via EJS (render to string)
    // methodTotals & methodCounts untuk template (tunai/qris/lain)
    const methodTotals = orders.reduce((acc, o) => {
      const m = String(o.paymentMethod || '').toLowerCase();
      const val = Number(o.total || 0);
      if (m.includes('qris')) acc.qris += val;
      else if (m.includes('tunai') || m.includes('cash')) acc.tunai += val;
      return acc;
    }, { tunai: 0, qris: 0 });

    const methodCounts = orders.reduce((acc, o) => {
      const m = String(o.paymentMethod || '').toLowerCase();
      if (m.includes('qris')) acc.qris += 1;
      else if (m.includes('tunai') || m.includes('cash')) acc.tunai += 1;
      return acc;
    }, { tunai: 0, qris: 0 });

    // Siapkan logo sebagai data URL agar tampil di PDF (tanpa base URL)
    let logoSrc = null;
    try {
      const logoPath = path.resolve(process.cwd(), 'public', 'img', 'logo.jpg');
      const buf = await fs.readFile(logoPath);
      logoSrc = `data:image/jpeg;base64,${buf.toString('base64')}`;
    } catch (e) {
      logoSrc = null;
    }

    // Hitung ringkasan per jam bila 1 hari
    // (Tidak menghitung ringkasan per jam; kembali ke perilaku sebelumnya)

    // Siapkan ringkasan per jam hanya untuk periode harian
    let hourlySummary = [];
    try {
      if (exportMode === 'harian') {
        hourlySummary = await getHourlySummaryRange({ startDate: range.startDate, endDate: range.endDate });
      }
    } catch (_) { hourlySummary = []; }

    const viewData = {
      pageTitle: 'Rekap Pemesanan',
      rangeLabel: formatDateRangeLabel(range.startDate, range.endDate),
      // kompatibilitas variabel template
      period: exportMode,
      periodTitle: humanPreset,
      printedAt: new Date(),
      logoSrc,
      formatCurrency,
      formatDateLabel,
      // data
      orders: orders.map((o) => ({
        code: `ORD-${String(o.id).padStart(5, '0')}`,
        createdAtLabel: formatDateTimeLabel(o.createdAt),
        paymentMethod: o.paymentMethod,
        cashierName: o.cashierName || '',
        itemSummary: o.itemSummary,
        itemCount: o.itemCount,
        total: o.total,
        note: o.note || ''
      })),
      dailySummary: dailySummaries, // gunakan bentuk asli (memiliki field day)
      hourlySummary,
      summary: { totalOrders, revenue, averageOrder, itemsSold },
      methodTotals,
      methodCounts
    };

    // Render HTML
    req.app.render('rekap-pemesanan-pdf', viewData, async (err, html) => {
      if (err) {
        console.error('Gagal render template PDF:', err);
        return res.status(500).send('Gagal memproses template PDF');
      }

      // Coba gunakan Puppeteer (ESM atau require fallback)
      let puppeteer = null;
      try {
        const mod = await import('puppeteer');
        puppeteer = mod?.default || mod;
      } catch (e1) {
        try {
          const { createRequire } = await import('module');
          const require = createRequire(import.meta.url);
          const mod = require('puppeteer');
          puppeteer = mod?.default || mod;
        } catch (e2) {
          console.error('Puppeteer load error:', e1?.message || e1, '| fallback:', e2?.message || e2);
          puppeteer = null;
        }
      }

      if (!puppeteer) {
        console.error('Puppeteer tidak tersedia: pastikan paket terpasang.');
        return res.status(503).send('Export PDF sementara tidak tersedia. Hubungi admin untuk mengaktifkan mesin PDF.');
      }

      try {
        const browser = await puppeteer.launch({
          headless: 'new',
          args: ['--no-sandbox', '--disable-setuid-sandbox'],
          executablePath: (() => {
            const fromEnv = process.env.PUPPETEER_EXECUTABLE_PATH || '';
            if (fromEnv) return fromEnv;
            const candidates = [
              'C\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',
              'C\\\\Program Files (x86)\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',
              'C\\\\Program Files\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe',
              '/usr/bin/google-chrome',
              '/usr/bin/chromium',
              '/usr/bin/chromium-browser'
            ];
            try {
              const fs = require('fs');
              for (const p of candidates) {
                if (fs.existsSync(p)) return p;
              }
            } catch (_) {}
            return undefined;
          })()
        });
        const page = await browser.newPage();
        await page.setContent(html, { waitUntil: 'networkidle0' });
        const pdfBuffer = await page.pdf({
          format: 'A4',
          printBackground: true,
          margin: { top: '12mm', right: '12mm', bottom: '14mm', left: '12mm' }
        });
        await browser.close();

        const pad2 = (n) => String(n).padStart(2, '0');
        const formatForFile = (d) => `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()}`;
        const startLabel = formatForFile(range.startDate);
        const endLabel = formatForFile(range.endDate);
        const datePart = exportMode === 'harian' ? startLabel : `${startLabel}_sampai_${endLabel}`;
        const safePeriod = exportMode || 'periode';
        const filename = `rekap-pemesanan-${safePeriod}_${datePart}.pdf`;

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        return res.send(pdfBuffer);
      } catch (e) {
        console.error('Gagal generate PDF:', e);
        // fallback kirim HTML untuk dicetak manual
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(`<!-- Fallback HTML karena gagal generate PDF -->${html}`);
      }
    });
  } catch (err) {
    console.error('Export PDF error:', err);
    return res.status(500).send('Gagal membuat PDF rekap.');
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
    if (req.session?.user?.role === 'owner') {
      await updateOrderWithItems({
        id: req.params.id,
        metodePembayaran,
        note,
        createdAt,
        items,
        cashReceived: req.body.cash_received,
        cashChange: req.body.cash_change,
        actor: req.session?.user || null
      });
    } else {
      await createOrderUpdateRequest({
        orderId: req.params.id,
        metodePembayaran,
        note,
        createdAt,
        items,
        cashReceived: req.body.cash_received,
        cashChange: req.body.cash_change,
        actor: req.session?.user || null,
        reason: req.body.request_reason || 'Perubahan order diajukan dari dashboard.'
      });
    }
    const message = req.session?.user?.role === 'owner'
      ? 'Order berhasil diperbarui.'
      : 'Permintaan perubahan order berhasil dikirim.';
    const redirectTarget = appendQueryParam(returnUrl, 'success', message);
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
    if (req.session?.user?.role === 'owner') {
      await deleteOrder({ id: req.params.id, actor: req.session?.user || null });
    } else {
      await createOrderDeleteRequest({
        orderId: req.params.id,
        actor: req.session?.user || null,
        reason: req.body.request_reason || 'Permintaan hapus order diajukan dari dashboard.'
      });
    }
    const message = req.session?.user?.role === 'owner'
      ? 'Order berhasil dihapus.'
      : 'Permintaan hapus order berhasil dikirim.';
    const redirectTarget = appendQueryParam(returnUrl, 'success', message);
    res.redirect(redirectTarget);
  } catch (err) {
    console.error('Gagal menghapus order:', err);
    const message = err.message || 'Order gagal dihapus.';
    const redirectTarget = appendQueryParam(returnUrl, 'error', message);
    res.redirect(redirectTarget);
  }
};

