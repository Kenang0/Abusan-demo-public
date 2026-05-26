import bcrypt from 'bcrypt';
import pool from '../db.js';
import { deleteTokensByUser } from '../services/rememberMe.js';

const USERNAME_REGEX = /^[a-z0-9._-]{3,30}$/i;
const EMPLOYEE_ROLES = new Set(['kasir']);

const normaliseName = (value = '') => value.trim();
const normaliseUsername = (value = '') => value.trim().toLowerCase();
const buildEmployeeEmail = (username = '') => `${normaliseUsername(username)}@pegawai.local`;

const buildPageUrl = (params = {}) => {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      qs.set(key, String(value));
    }
  });
  const suffix = qs.toString();
  return suffix ? `/dashboard/pegawai?${suffix}` : '/dashboard/pegawai';
};

const fetchEmployees = async (excludeUserId = null) => {
  const params = ['kasir'];
  let whereSql = 'WHERE role = ANY($1)';
  whereSql = 'WHERE role = $1';

  if (excludeUserId) {
    params.push(excludeUserId);
    whereSql += ' AND id <> $2';
  }

  const { rows } = await pool.query(
    `SELECT id, full_name, username, role, COALESCE(is_active, true) AS is_active, created_at
       FROM users
       ${whereSql}
      ORDER BY created_at DESC, id DESC`,
    params
  );
  return rows;
};

const renderEmployeePage = async (req, res, options = {}) => {
  const users = await fetchEmployees(req.session?.user?.id || null);
  return res.render('employee-management', {
    pageTitle: 'Kelola Pegawai',
    users,
    createData: options.createData || { full_name: '', username: '', role: 'kasir' },
    createErrors: options.createErrors || [],
    createSuccess: options.createSuccess || null,
    pageError: options.pageError || null,
    updateErrors: options.updateErrors || [],
    updateTargetId: options.updateTargetId || null,
    resetErrors: options.resetErrors || [],
    resetTargetId: options.resetTargetId || null,
  });
};

const validateIdentityFields = async ({
  fullName,
  username,
  role,
  ignoreUserId = null,
}) => {
  const errors = [];

  if (!fullName || fullName.length < 2) {
    errors.push('Nama minimal 2 karakter.');
  }

  if (!username || !USERNAME_REGEX.test(username)) {
    errors.push('Username harus 3-30 karakter dan hanya boleh huruf, angka, titik, garis bawah, atau strip.');
  }

  if (!EMPLOYEE_ROLES.has(role)) {
    errors.push('Role pegawai tidak valid.');
  }

  if (!errors.length) {
    const params = [username];
    let usernameQuery = 'SELECT id FROM users WHERE lower(username) = $1';
    if (ignoreUserId) {
      params.push(ignoreUserId);
      usernameQuery += ' AND id <> $2';
    }
    usernameQuery += ' LIMIT 1';
    const usernameExists = await pool.query(usernameQuery, params);
    if (usernameExists.rowCount > 0) {
      errors.push('Username sudah digunakan oleh akun lain.');
    }

    const generatedEmail = buildEmployeeEmail(username);
    const emailParams = [generatedEmail];
    let emailQuery = 'SELECT id FROM users WHERE email = $1';
    if (ignoreUserId) {
      emailParams.push(ignoreUserId);
      emailQuery += ' AND id <> $2';
    }
    emailQuery += ' LIMIT 1';
    const emailExists = await pool.query(emailQuery, emailParams);
    if (emailExists.rowCount > 0) {
      errors.push('Email sudah digunakan oleh akun lain.');
    }
  }

  return errors;
};

export const showEmployeeManagement = async (req, res) => {
  try {
    return await renderEmployeePage(req, res, {
      createSuccess: req.query?.success || null,
      pageError: req.query?.error || null,
    });
  } catch (error) {
    console.error('Gagal memuat halaman pegawai:', error);
    return res.status(500).send('Gagal memuat halaman pegawai.');
  }
};

export const createEmployee = async (req, res) => {
  const fullName = normaliseName(req.body?.full_name || '');
  const username = normaliseUsername(req.body?.username || '');
  const role = String(req.body?.role || 'kasir').trim().toLowerCase();
  const password = req.body?.password || '';
  const confirmPassword = req.body?.confirm_password || '';
  const email = buildEmployeeEmail(username);

  try {
    const errors = await validateIdentityFields({ fullName, username, role });

    if (!password || password.length < 8) {
      errors.push('Password minimal 8 karakter.');
    }
    if (password !== confirmPassword) {
      errors.push('Konfirmasi password tidak cocok.');
    }

    if (errors.length) {
      return await renderEmployeePage(req, res, {
        createData: { full_name: fullName, username, role },
        createErrors: errors,
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    await pool.query(
      `INSERT INTO users (full_name, username, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)`,
      [fullName, username, email, passwordHash, role]
    );

    return res.redirect(buildPageUrl({ success: `Akun pegawai ${fullName} berhasil dibuat.` }));
  } catch (error) {
    console.error('Gagal membuat akun pegawai:', error);
    return renderEmployeePage(req, res, {
      createData: { full_name: fullName, username, role },
      createErrors: ['Terjadi kesalahan saat membuat akun pegawai.'],
    });
  }
};

export const updateEmployee = async (req, res) => {
  const employeeId = Number.parseInt(req.params.id, 10);
  const fullName = normaliseName(req.body?.full_name || '');
  const username = normaliseUsername(req.body?.username || '');
  const role = String(req.body?.role || 'kasir').trim().toLowerCase();
  const email = buildEmployeeEmail(username);

  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    return res.redirect(buildPageUrl({ error: 'ID pegawai tidak valid.' }));
  }

  try {
    const existing = await pool.query(
        `SELECT id
         FROM users
        WHERE id = $1
          AND role = $2
        LIMIT 1`,
      [employeeId, 'kasir']
    );

    if (!existing.rowCount) {
      return res.redirect(buildPageUrl({ error: 'Akun pegawai tidak ditemukan.' }));
    }

    const errors = await validateIdentityFields({
      fullName,
      username,
      role,
      ignoreUserId: employeeId,
    });

    if (errors.length) {
      return await renderEmployeePage(req, res, {
        updateErrors: errors,
        updateTargetId: employeeId,
      });
    }

    await pool.query(
      `UPDATE users
          SET full_name = $2,
              username = $3,
              email = $4,
              role = $5
        WHERE id = $1`,
      [employeeId, fullName, username, email, role]
    );

    return res.redirect(buildPageUrl({ success: `Data pegawai ${fullName} berhasil diperbarui.` }));
  } catch (error) {
    console.error('Gagal memperbarui akun pegawai:', error);
    return renderEmployeePage(req, res, {
      updateErrors: ['Terjadi kesalahan saat memperbarui akun pegawai.'],
      updateTargetId: employeeId,
    });
  }
};

export const resetEmployeePassword = async (req, res) => {
  const employeeId = Number.parseInt(req.params.id, 10);
  const newPassword = req.body?.new_password || '';
  const confirmPassword = req.body?.confirm_password || '';

  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    return res.redirect(buildPageUrl({ error: 'ID pegawai tidak valid.' }));
  }

  try {
    const existing = await pool.query(
      `SELECT id, full_name
         FROM users
        WHERE id = $1
          AND role = $2
        LIMIT 1`,
      [employeeId, 'kasir']
    );
    const user = existing.rows[0];

    if (!user) {
      return res.redirect(buildPageUrl({ error: 'Akun pegawai tidak ditemukan.' }));
    }

    const errors = [];
    if (!newPassword || newPassword.length < 8) {
      errors.push('Password baru minimal 8 karakter.');
    }
    if (newPassword !== confirmPassword) {
      errors.push('Konfirmasi password tidak cocok.');
    }

    if (errors.length) {
      return await renderEmployeePage(req, res, {
        resetErrors: errors,
        resetTargetId: employeeId,
      });
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [employeeId, passwordHash]);

    return res.redirect(buildPageUrl({ success: `Password ${user.full_name} berhasil direset.` }));
  } catch (error) {
    console.error('Gagal reset password pegawai:', error);
    return renderEmployeePage(req, res, {
      resetErrors: ['Terjadi kesalahan saat reset password pegawai.'],
      resetTargetId: employeeId,
    });
  }
};

export const toggleEmployeeActive = async (req, res) => {
  const employeeId = Number.parseInt(req.params.id, 10);

  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    return res.redirect(buildPageUrl({ error: 'ID pegawai tidak valid.' }));
  }

  try {
    const { rows } = await pool.query(
      `SELECT id, full_name, COALESCE(is_active, true) AS is_active
         FROM users
        WHERE id = $1
          AND role = $2
        LIMIT 1`,
      [employeeId, 'kasir']
    );
    const user = rows[0];

    if (!user) {
      return res.redirect(buildPageUrl({ error: 'Akun pegawai tidak ditemukan.' }));
    }

    const nextActive = !user.is_active;
    await pool.query(
      `UPDATE users
          SET is_active = $2
        WHERE id = $1`,
      [employeeId, nextActive]
    );

    if (!nextActive) {
      await deleteTokensByUser(employeeId);
    }

    return res.redirect(buildPageUrl({
      success: `Akun ${user.full_name} ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`,
    }));
  } catch (error) {
    console.error('Gagal mengubah status aktif pegawai:', error);
    return res.redirect(buildPageUrl({ error: 'Status aktif pegawai gagal diperbarui.' }));
  }
};
