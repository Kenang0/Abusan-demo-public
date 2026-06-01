// routes/dashboard.js
import express from 'express';
import { ensureRoles } from '../middleware/auth.js';
import { bindDashboardNotifications } from '../middleware/dashboardNotifications.js';
import { activeCarts, deleteActiveCart, index, productLogs, orderLogs, draftLogs, orderRecap, updateOrderEntry, deleteOrderEntry, exportOrderRecapPdf } from '../controller/dashboardController.js';
import { showAccountSettings, updateAccountSettings } from '../controller/accountSettingsController.js';
import { showEmployeeManagement, createEmployee, updateEmployee, resetEmployeePassword, toggleEmployeeActive } from '../controller/employeeManagementController.js';
import { approveRequestEntry, rejectRequestEntry, showOrderChangeRequestsPage } from '../controller/orderApprovalController.js';
import { allowCashierEditDraftRequest, approveDraftCancelEntry, handleOwnerDraftEdit, rejectDraftRequestEntry, showDraftEditPage } from '../controller/draftApprovalController.js';

const router = express.Router();
const ensureDashboardAccess = ensureRoles(['admin', 'owner'], {
  loginPath: '/login',
  forbiddenRedirectPath: '/',
});
const ensureOwnerAccess = ensureRoles(['owner'], {
  loginPath: '/login',
  forbiddenRedirectPath: '/dashboard',
});
const ensureAdminAccess = ensureRoles(['admin'], {
  loginPath: '/login',
  forbiddenRedirectPath: '/dashboard',
});

router.use(ensureDashboardAccess, bindDashboardNotifications);

router.get('/', ensureDashboardAccess, index);
router.get('/log-produk', ensureDashboardAccess, productLogs);
router.get('/log-pemesanan', ensureDashboardAccess, orderLogs);
router.get('/log-keranjang', ensureDashboardAccess, draftLogs);
router.get('/cart-aktif', ensureAdminAccess, activeCarts);
router.post('/cart-aktif/:id/delete', ensureAdminAccess, deleteActiveCart);
router.get('/rekap-pemesanan', ensureDashboardAccess, orderRecap);
router.get('/rekap-pemesanan/export.pdf', ensureDashboardAccess, exportOrderRecapPdf);
router.get('/permintaan-perubahan', ensureOwnerAccess, showOrderChangeRequestsPage);
router.get('/drafts/:id/edit', ensureOwnerAccess, showDraftEditPage);
router.post('/drafts/:id/edit', ensureOwnerAccess, handleOwnerDraftEdit);
router.post('/draft-requests/:id/allow-edit', ensureOwnerAccess, allowCashierEditDraftRequest);
router.post('/draft-requests/:id/approve-cancel', ensureOwnerAccess, approveDraftCancelEntry);
router.post('/draft-requests/:id/reject', ensureOwnerAccess, rejectDraftRequestEntry);
router.post('/permintaan-perubahan/:id/approve', ensureOwnerAccess, approveRequestEntry);
router.post('/permintaan-perubahan/:id/reject', ensureOwnerAccess, rejectRequestEntry);
router.get('/pegawai', ensureDashboardAccess, showEmployeeManagement);
router.post('/pegawai', ensureDashboardAccess, createEmployee);
router.post('/pegawai/:id', ensureDashboardAccess, updateEmployee);
router.post('/pegawai/:id/reset-password', ensureDashboardAccess, resetEmployeePassword);
router.post('/pegawai/:id/toggle-active', ensureDashboardAccess, toggleEmployeeActive);
router.get('/settings', ensureDashboardAccess, showAccountSettings);
router.post('/rekap-pemesanan/:id', ensureDashboardAccess, updateOrderEntry);
router.post('/rekap-pemesanan/:id/delete', ensureDashboardAccess, deleteOrderEntry);
router.post('/settings', ensureDashboardAccess, updateAccountSettings);

export default router;
