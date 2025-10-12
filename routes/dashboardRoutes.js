// routes/dashboard.js
import express from 'express';
import { ensureAuth } from '../middleware/auth.js';
import { index, productLogs, orderLogs, orderRecap, updateOrderEntry, deleteOrderEntry, exportOrderRecapPdf } from '../controller/dashboardController.js';
import { showAccountSettings, updateAccountSettings } from '../controller/accountSettingsController.js';

const router = express.Router();
router.get('/', ensureAuth, index);
router.get('/log-produk', ensureAuth, productLogs);
router.get('/log-pemesanan', ensureAuth, orderLogs);
router.get('/rekap-pemesanan', ensureAuth, orderRecap);
router.get('/rekap-pemesanan/export.pdf', ensureAuth, exportOrderRecapPdf);
router.get('/settings', ensureAuth, showAccountSettings);
router.post('/rekap-pemesanan/:id', ensureAuth, updateOrderEntry);
router.post('/rekap-pemesanan/:id/delete', ensureAuth, deleteOrderEntry);
router.post('/settings', ensureAuth, updateAccountSettings);

export default router;
