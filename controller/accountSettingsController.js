import bcrypt from 'bcrypt';
import pool from '../db.js';

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normaliseName = (value = '') => value.trim();
const normaliseEmail = (value = '') => value.trim().toLowerCase();

const addError = (errors, fieldErrors, field, message) => {
  if (!message) return;
  if (field && !fieldErrors[field]) fieldErrors[field] = message;
  if (!errors.includes(message)) errors.push(message);
};

const renderSettingsPage = (res, { data, errors = [], success = null, fieldErrors = {} }) => {
  res.render('account-settings', {
    pageTitle: 'Pengaturan Akun',
    data,
    errors,
    success,
    fieldErrors
  });
};

export const showAccountSettings = async (req, res) => {
  const userId = req.session?.user?.id;
  if (!userId) return res.redirect('/login');

  try {
    const { rows } = await pool.query(
      'SELECT full_name, email FROM users WHERE id = $1 LIMIT 1',
      [userId]
    );
    const user = rows[0];

    if (!user) {
      return req.session.destroy(() => {
        res.clearCookie('sid');
        res.redirect('/login');
      });
    }

    const data = {
      full_name: user.full_name || '',
      email: user.email || ''
    };

    const queryError = req.query?.error;
    const success = req.query?.success || null;
    const errors = queryError ? [queryError] : [];

    renderSettingsPage(res, { data, errors, success, fieldErrors: {} });
  } catch (err) {
    console.error('Gagal memuat pengaturan akun:', err);
    renderSettingsPage(res, {
      data: { full_name: '', email: '' },
      errors: ['Pengaturan akun tidak dapat dimuat saat ini.'],
      success: null,
      fieldErrors: {}
    });
  }
};

export const updateAccountSettings = async (req, res) => {
  const userId = req.session?.user?.id;
  if (!userId) return res.redirect('/login');

  const inputFullName = normaliseName(req.body?.full_name || '');
  const inputEmail = normaliseEmail(req.body?.email || '');
  const currentPassword = req.body?.current_password || '';
  const newPassword = req.body?.new_password || '';
  const confirmPassword = req.body?.confirm_password || '';

  const errors = [];
  const fieldErrors = {};

  try {
    const { rows } = await pool.query(
      'SELECT full_name, email, password_hash FROM users WHERE id = $1 LIMIT 1',
      [userId]
    );
    const user = rows[0];

    if (!user) {
      return req.session.destroy(() => {
        res.clearCookie('sid');
        res.redirect('/login');
      });
    }

    if (!inputFullName || inputFullName.length < 2) {
      addError(errors, fieldErrors, 'full_name', 'Nama minimal 2 karakter.');
    }

    if (!inputEmail || !emailRegex.test(inputEmail)) {
      addError(errors, fieldErrors, 'email', 'Email tidak valid.');
    }

    const wantsPasswordChange = Boolean(
      newPassword || confirmPassword || currentPassword
    );

    if (wantsPasswordChange) {
      if (!currentPassword) {
        addError(errors, fieldErrors, 'current_password', 'Masukkan password saat ini untuk mengganti password.');
      } else {
        const currentMatches = await bcrypt.compare(currentPassword, user.password_hash);
        if (!currentMatches) {
          addError(errors, fieldErrors, 'current_password', 'Password saat ini tidak sesuai.');
        }
      }

      if (!newPassword || newPassword.length < 8) {
        addError(errors, fieldErrors, 'new_password', 'Password baru minimal 8 karakter.');
      } else {
        const sameAsOld = await bcrypt.compare(newPassword, user.password_hash);
        if (sameAsOld) {
          addError(errors, fieldErrors, 'new_password', 'Password baru tidak boleh sama dengan password saat ini.');
        }
      }

      if (newPassword !== confirmPassword) {
        addError(errors, fieldErrors, 'confirm_password', 'Konfirmasi password tidak cocok.');
      }
    }

    if (inputEmail && inputEmail !== user.email && !fieldErrors.email) {
      const { rowCount } = await pool.query(
        'SELECT 1 FROM users WHERE email = $1 AND id <> $2 LIMIT 1',
        [inputEmail, userId]
      );
      if (rowCount > 0) {
        addError(errors, fieldErrors, 'email', 'Email sudah digunakan oleh akun lain.');
      }
    }

    if (errors.length) {
      return renderSettingsPage(res, {
        data: { full_name: inputFullName, email: inputEmail },
        errors,
        success: null,
        fieldErrors
      });
    }

    const updates = [];
    const values = [];
    let paramIndex = 1;

    if (inputFullName !== user.full_name) {
      updates.push(`full_name = $${paramIndex++}`);
      values.push(inputFullName);
    }

    if (inputEmail !== user.email) {
      updates.push(`email = $${paramIndex++}`);
      values.push(inputEmail);
    }

    if (wantsPasswordChange) {
      const hashedPassword = await bcrypt.hash(newPassword, 12);
      updates.push(`password_hash = $${paramIndex++}`);
      values.push(hashedPassword);
    }

    if (!updates.length) {
      return res.redirect('/dashboard/settings?success=Tidak ada perubahan yang perlu disimpan.');
    }

    values.push(userId);
    const updateQuery = `UPDATE users SET ${updates.join(', ')} WHERE id = $${paramIndex}`;
    await pool.query(updateQuery, values);

    if (inputFullName !== user.full_name && req.session?.user) {
      req.session.user.full_name = inputFullName;
    }

    if (inputEmail !== user.email && req.session?.user) {
      req.session.user.email = inputEmail;
    }

    return res.redirect('/dashboard/settings?success=Pengaturan akun berhasil diperbarui.');
  } catch (err) {
    console.error('Gagal memperbarui pengaturan akun:', err);
    return renderSettingsPage(res, {
      data: { full_name: inputFullName, email: inputEmail || '' },
      errors: ['Terjadi kesalahan saat memperbarui pengaturan akun.'],
      success: null,
      fieldErrors
    });
  }
};
