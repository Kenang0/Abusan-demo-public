// routes/auth.js
import express from 'express';
import { ensureGuest } from '../middleware/auth.js';
import {
  showLogin,
  showEmployeeLogin,
  handleLogin,
  handleEmployeeLogin,
  handleLogout,
  handleForgotPassword,
  showResetPassword,
  handleResetPassword
} from '../controller/authController.js';

const router = express.Router();

router.get('/', ensureGuest, showLogin);   // GET /login
router.post('/', ensureGuest, handleLogin); // POST /login
router.get('/pegawai', ensureGuest, showEmployeeLogin);   // GET /login/pegawai
router.post('/pegawai', ensureGuest, handleEmployeeLogin); // POST /login/pegawai
router.post('/forgot', ensureGuest, handleForgotPassword); // POST /login/forgot
router.get('/reset/:token', showResetPassword); // GET /login/reset/:token
router.post('/reset/:token', handleResetPassword); // POST /login/reset/:token
router.post('/logout', handleLogout);       // POST /login/logout (dipanggil dari dashboard)

export default router;
