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
import { getDefaultRedirectPath } from '../middleware/auth.js';

const formatDateTime = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('id-ID', { dateStyle: 'full', timeStyle: 'short' });
};

const normaliseEmail = (value) => {
  if (!value) return '';
  return value.trim().toLowerCase();
};

const normaliseUsername = (value) => {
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
  res.render('login', {
    data: { email: '' },
    errors: [],
    success: null,
    pageTitle: 'Login Dashboard',
    heading: 'Login Dashboard',
    subtitle: 'Masuk untuk akses dashboard.',
    formAction: '/login',
    credentialField: 'email',
    credentialLabel: 'Email',
    credentialType: 'email',
    showForgotPassword: true,
  });
};

export const showEmployeeLogin = (req, res) => {
  res.render('login', {
    data: { username: '' },
    errors: [],
    success: null,
    pageTitle: 'Login Pegawai',
    heading: 'Login Pegawai',
    subtitle: 'Masuk untuk akses kasir, rekap, dan analytics.',
    formAction: '/login/pegawai',
    credentialField: 'username',
    credentialLabel: 'Username',
    credentialType: 'text',
    showForgotPassword: false,
  });
};

const buildLoginViewModel = ({
  credentialField = 'email',
  credentialValue = '',
  errors = [],
  pageTitle,
  heading,
  subtitle,
  formAction,
  credentialLabel,
  credentialType,
  showForgotPassword = true,
}) => ({
  data: { [credentialField]: credentialValue },
  errors,
  success: null,
  pageTitle,
  heading,
  subtitle,
  formAction,
  credentialField,
  credentialLabel,
  credentialType,
  showForgotPassword,
});

const handleScopedLogin = async (req, res, options) => {
  const {
    pageTitle,
    heading,
    subtitle,
    formAction,
    credentialField,
    credentialLabel,
    credentialType,
    showForgotPassword,
    lookupField,
    allowedRoles,
    successRedirect,
    forbiddenMessage,
  } = options;
  const rawCredential = req.body?.[credentialField] || '';
  const password = req.body?.password || '';

  const errors = [];
  if (!rawCredential || !password) errors.push(`${credentialLabel} & password wajib diisi.`);

  const viewModel = buildLoginViewModel({
    credentialField,
    credentialValue: rawCredential,
    errors: [],
    pageTitle,
    heading,
    subtitle,
    formAction,
    credentialLabel,
    credentialType,
    showForgotPassword,
  });

  if (errors.length) {
    return res.render('login', {
      ...viewModel,
      errors,
    });
  }

  try {
    const credentialValue = lookupField === 'username'
      ? normaliseUsername(rawCredential)
      : normaliseEmail(rawCredential);
    const { rows } = await pool.query(
      lookupField === 'username'
        ? 'SELECT id, full_name, username, email, password_hash, role, COALESCE(is_active, true) AS is_active FROM users WHERE lower(username) = $1 LIMIT 1'
        : 'SELECT id, full_name, username, email, password_hash, role, COALESCE(is_active, true) AS is_active FROM users WHERE email = $1 LIMIT 1',
      [credentialValue]
    );
    const user = rows[0];
    if (!user) {
      return res.render('login', {
        ...viewModel,
        errors: [`${credentialLabel} tidak terdaftar.`],
      });
    }
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      return res.render('login', {
        ...viewModel,
        errors: ['Password salah.'],
      });
    }
    if (!user.is_active) {
      return res.render('login', {
        ...viewModel,
        errors: ['Akun ini sedang dinonaktifkan. Hubungi owner atau admin.'],
      });
    }

    if (Array.isArray(allowedRoles) && allowedRoles.length && !allowedRoles.includes(user.role)) {
      return res.render('login', {
        ...viewModel,
        errors: [forbiddenMessage || 'Akun ini tidak punya akses ke halaman tersebut.'],
      });
    }

    req.session.user = {
      id: user.id,
      full_name: user.full_name,
      username: user.username || null,
      email: user.email,
      role: user.role,
    };

    try {
      // Always-on remember-me: rotate any existing token and issue a new one
      const existingToken = getRememberCookie(req);
      if (existingToken) {
        await deleteRememberToken(existingToken);
      }
      const issued = await createRememberToken({
        userId: user.id,
        userAgent: req.get('User-Agent'),
        ip: req.ip,
      });
      setRememberCookie(res, issued.token);
    } catch (rememberErr) {
      console.error('Remember-me setup error:', rememberErr);
      try { clearRememberCookie(res); } catch (noop) {}
    }

    return res.redirect(successRedirect || getDefaultRedirectPath(user));
  } catch (err) {
    console.error('Login error:', err);
    return res.render('login', {
      ...viewModel,
      errors: ['Terjadi kesalahan server.'],
    });
  }
};

export const handleLogin = async (req, res) => handleScopedLogin(req, res, {
  pageTitle: 'Login Dashboard',
  heading: 'Login Dashboard',
  subtitle: 'Masuk untuk akses dashboard.',
  formAction: '/login',
  credentialField: 'email',
  credentialLabel: 'Email',
  credentialType: 'email',
  showForgotPassword: true,
  lookupField: 'email',
  allowedRoles: ['admin', 'owner'],
  successRedirect: '/dashboard',
  forbiddenMessage: 'Akun ini tidak punya akses ke dashboard.',
});

export const handleEmployeeLogin = async (req, res) => handleScopedLogin(req, res, {
  pageTitle: 'Login Pegawai',
  heading: 'Login Pegawai',
  subtitle: 'Masuk untuk akses kasir, rekap, dan analytics.',
  formAction: '/login/pegawai',
  credentialField: 'username',
  credentialLabel: 'Username',
  credentialType: 'text',
  showForgotPassword: false,
  lookupField: 'username',
  allowedRoles: ['kasir', 'admin', 'owner'],
  successRedirect: '/',
  forbiddenMessage: 'Akun ini tidak punya akses ke area pegawai.',
});

export const handleLogout = async (req, res) => {
  const userRole = req.session?.user?.role || null;
  const redirectPath = req.body?.login_scope === 'pegawai' || userRole === 'kasir'
    ? '/login/pegawai'
    : '/login';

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
  return res.redirect(redirectPath);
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
