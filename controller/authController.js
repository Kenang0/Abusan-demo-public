// controllers/authController.js
import bcrypt from 'bcrypt';
import pool from '../db.js';
import { sendMail } from '../services/mailer.js';
import {
  createRememberToken,
  deleteRememberToken,
  getRememberCookie,
  setRememberCookie,
  clearRememberCookie,
} from '../services/rememberMe.js';
import {
  createPasswordResetToken,
  findResetToken,
  consumeResetToken,
  invalidateActiveTokens,
  isTokenExpired,
  hasTokenBeenUsed
} from '../services/passwordReset.js';

const formatDateTime = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('id-ID', { dateStyle: 'full', timeStyle: 'short' });
};

const normaliseEmail = (value) => {
  if (!value) return '';
  return value.trim().toLowerCase();
};

const buildBaseUrl = (req) => {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/?$/, '');
  }
  const host = req.get('host');
  const protocol = req.protocol || 'http';
  return `${protocol}://${host}`;
};

const sendResetEmail = async ({ user, resetUrl, expiresAt }) => {
  const expiresLabel = formatDateTime(expiresAt);
  const subject = 'Permintaan Reset Password';
  const html = `
    <p>Halo ${user.full_name || user.email},</p>
    <p>Kami menerima permintaan untuk mengganti password akun Anda. Klik tautan berikut untuk melanjutkan:</p>
    <p><a href="${resetUrl}" target="_blank" rel="noopener">Reset Password</a></p>
    <p>Tautan ini akan kedaluwarsa pada ${expiresLabel}. Jika Anda tidak meminta reset password, abaikan pesan ini.</p>
    <p>Terima kasih,<br/>Tim Abusan Karawaci</p>
  `;
  const text = [
    `Halo ${user.full_name || user.email},`,
    'Kami menerima permintaan untuk mengganti password akun Anda.',
    `Gunakan tautan berikut sebelum kedaluwarsa: ${resetUrl}`,
    `Tautan berlaku sampai ${expiresLabel}.`,
    'Jika Anda tidak meminta reset password, abaikan pesan ini.',
    '',
    'Terima kasih,',
    'Tim Abusan Karawaci'
  ].join('\n');

  await sendMail({ to: user.email, subject, html, text });
};

const sendPasswordChangedEmail = async ({ user }) => {
  const subject = 'Password Berhasil Diperbarui';
  const html = `
    <p>Halo ${user.full_name || user.email},</p>
    <p>Password akun Anda telah berhasil diperbarui melalui tautan reset password.</p>
    <p>Jika Anda tidak melakukan perubahan ini, segera hubungi administrator.</p>
    <p>Terima kasih,<br/>Tim Abusan Karawaci</p>
  `;
  const text = [
    `Halo ${user.full_name || user.email},`,
    'Password akun Anda telah berhasil diperbarui melalui tautan reset password.',
    'Jika Anda tidak melakukan perubahan ini, segera hubungi administrator.',
    '',
    'Terima kasih,',
    'Tim Abusan Karawaci'
  ].join('\n');

  await sendMail({ to: user.email, subject, html, text });
};

const buildResetViewModel = ({ token, record = null }) => {
  return {
    pageTitle: 'Reset Password',
    token,
    email: record?.email || null,
    errors: [],
    success: null,
    invalid: !record,
    expired: record ? isTokenExpired(record) : false,
    alreadyUsed: record ? hasTokenBeenUsed(record) : false
  };
};

export const showLogin = (req, res) => {
  res.render('login', { data: { email: '', remember: false }, errors: [], success: null });
};

export const handleLogin = async (req, res) => {
  const { email, password } = req.body;
  const rememberRaw = req.body?.remember;
  const rememberRequested = typeof rememberRaw === 'string'
    ? ['1', 'true', 'on'].includes(rememberRaw.toLowerCase())
    : Boolean(rememberRaw);

  const errors = [];
  if (!email || !password) errors.push('Email & password wajib diisi.');

  const viewData = { email, remember: rememberRequested };

  if (errors.length) {
    return res.render('login', { data: viewData, errors, success: null });
  }

  try {
    const normalisedEmail = normaliseEmail(email);
    const { rows } = await pool.query(
      'SELECT id, full_name, email, password_hash, role FROM users WHERE email=$1 LIMIT 1',
      [normalisedEmail]
    );
    const user = rows[0];
    if (!user) {
      return res.render('login', { data: viewData, errors: ['Email tidak terdaftar.'], success: null });
    }
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      return res.render('login', { data: viewData, errors: ['Password salah.'], success: null });
    }

    req.session.user = { id: user.id, full_name: user.full_name, email: user.email, role: user.role };

    try {
      const existingToken = getRememberCookie(req);
      if (rememberRequested) {
        if (existingToken) {
          await deleteRememberToken(existingToken);
        }
        const issued = await createRememberToken({
          userId: user.id,
          userAgent: req.get('User-Agent'),
          ip: req.ip,
        });
        setRememberCookie(res, issued.token);
      } else {
        if (existingToken) {
          await deleteRememberToken(existingToken);
        }
        clearRememberCookie(res);
      }
    } catch (rememberErr) {
      console.error('Remember-me setup error:', rememberErr);
      clearRememberCookie(res);
    }

    return res.redirect('/dashboard');
  } catch (err) {
    console.error('Login error:', err);
    return res.render('login', { data: viewData, errors: ['Terjadi kesalahan server.'], success: null });
  }
};

export const handleLogout = async (req, res) => {
  try {
    const token = getRememberCookie(req);
    if (token) {
      await deleteRememberToken(token);
    }
  } catch (rememberErr) {
    console.error('Remember-me cleanup error:', rememberErr);
  } finally {
    try {
      clearRememberCookie(res);
    } catch (noop) {
      // ignore
    }
  }

  await new Promise((resolve) => {
    if (!req.session) {
      return resolve();
    }
    req.session.destroy((err) => {
      if (err) {
        console.error('Session destroy error:', err);
      }
      resolve();
    });
  });

  res.clearCookie('sid');
  return res.redirect('/login');
};

export const handleForgotPassword = async (req, res) => {
  const email = normaliseEmail(req.body.email);
  if (!email) {
    return res.status(400).json({ success: false, message: 'Email wajib diisi.' });
  }

  try {
    const { rows } = await pool.query(
      'SELECT id, full_name, email FROM users WHERE email=$1 LIMIT 1',
      [email]
    );
    const user = rows[0];
    if (!user) {
      return res.status(404).json({ success: false, message: 'Email tidak ditemukan di sistem.' });
    }

    const { token, expiresAt } = await createPasswordResetToken({ userId: user.id });
    const baseUrl = buildBaseUrl(req);
    const resetUrl = `${baseUrl}/login/reset/${token}`;

    await sendResetEmail({ user, resetUrl, expiresAt });

    return res.json({ success: true, message: 'Link reset password telah dikirim ke email Anda.' });
  } catch (err) {
    console.error('Forgot password error:', err);
    return res.status(500).json({ success: false, message: 'Terjadi kesalahan server. Silakan coba lagi.' });
  }
};

export const showResetPassword = async (req, res) => {
  const { token } = req.params;
  try {
    const record = await findResetToken(token);
    const viewModel = buildResetViewModel({ token, record });
    return res.render('reset-password', viewModel);
  } catch (err) {
    console.error('Show reset password error:', err);
    return res.render('reset-password', {
      pageTitle: 'Reset Password',
      token,
      email: null,
      errors: ['Terjadi kesalahan server.'],
      success: null,
      invalid: true,
      expired: false,
      alreadyUsed: false
    });
  }
};

export const handleResetPassword = async (req, res) => {
  const { token } = req.params;
  const { password, confirm_password: confirmPassword } = req.body;
  try {
    const record = await findResetToken(token);
    const viewModel = buildResetViewModel({ token, record });
    if (!record) {
      return res.render('reset-password', viewModel);
    }
    if (viewModel.alreadyUsed || viewModel.expired) {
      return res.render('reset-password', viewModel);
    }

    const errors = [];
    if (!password || password.length < 8) {
      errors.push('Password minimal 8 karakter.');
    }
    if (password !== confirmPassword) {
      errors.push('Konfirmasi password tidak cocok.');
    }

    if (errors.length) {
      viewModel.errors = errors;
      return res.render('reset-password', viewModel);
    }

    const passwordHash = await bcrypt.hash(password, 12);
    await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [record.userId, passwordHash]);

    await consumeResetToken(record.id);
    await invalidateActiveTokens(record.userId, record.id);

    await sendPasswordChangedEmail({ user: { full_name: record.fullName, email: record.email } });

    viewModel.success = 'Password berhasil diperbarui. Anda dapat login dengan password baru.';
    return res.render('reset-password', viewModel);
  } catch (err) {
    console.error('Handle reset password error:', err);
    return res.render('reset-password', {
      pageTitle: 'Reset Password',
      token,
      email: null,
      errors: ['Terjadi kesalahan server. Silakan coba lagi.'],
      success: null,
      invalid: true,
      expired: false,
      alreadyUsed: false
    });
  }
};
