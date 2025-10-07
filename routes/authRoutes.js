// routes/auth.js
import express from 'express';
import { ensureGuest } from '../middleware/auth.js';
import { showLogin, handleLogin, handleLogout, handleForgotPassword, showResetPassword, handleResetPassword } from '../controller/authController.js';

const router = express.Router();

router.get('/', ensureGuest, showLogin);   // GET /login
router.post('/', ensureGuest, handleLogin); // POST /login
router.post('/forgot', ensureGuest, handleForgotPassword); // POST /login/forgot
router.get('/reset/:token', ensureGuest, showResetPassword); // GET /login/reset/:token
router.post('/reset/:token', ensureGuest, handleResetPassword); // POST /login/reset/:token
router.post('/logout', handleLogout);       // POST /login/logout (dipanggil dari dashboard)

export default router;
