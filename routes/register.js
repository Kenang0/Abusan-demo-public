// routes/register.js
import express from "express";
import { ensureRoles } from '../middleware/auth.js';
import bcrypt from "bcrypt";
import pg from "pg";
import pool from "../db.js";

const router = express.Router();
const ensureDashboardAdmin = ensureRoles(['admin', 'owner'], {
  loginPath: '/login',
  forbiddenRedirectPath: '/',
});




// GET /register - tampilkan form
router.get("/", ensureDashboardAdmin, (req, res) => {
  res.render("register", {
    data: { full_name: "", email: "", role: "admin" },
    errors: [],
    success: null,
  });
});

// POST /register - proses simpan user baru
router.post("/", ensureDashboardAdmin, async (req, res) => {
  const { full_name, email, password, confirm_password, role } = req.body;
  const errors = [];

  // validasi sederhana
  if (!full_name || full_name.trim().length < 2) errors.push("Nama minimal 2 karakter.");
  if (!email || !email.includes("@")) errors.push("Email tidak valid.");
  if (!password || password.length < 8) errors.push("Password minimal 8 karakter.");
  if (password !== confirm_password) errors.push("Konfirmasi password tidak cocok.");
  if (!role) errors.push("Role wajib dipilih.");

  if (errors.length) {
    return res.render("register", {
      data: { full_name, email, role },
      errors,
      success: null,
    });
  }

  try {
    const password_hash = await bcrypt.hash(password, 12);

    const { rows } = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, full_name, email, role, created_at`,
      [full_name.trim(), email.trim().toLowerCase(), password_hash, role]
    );

    const user = rows[0];

    return res.render("register", {
      data: { full_name: "", email: "", role: "admin" },
      errors: [],
      success: `Akun berhasil dibuat: ${user.full_name} (${user.email}) dengan role ${user.role}.`,
    });
  } catch (err) {
    // duplikat email (unique constraint)
    if (err.code === "23505") {
      return res.render("register", {
        data: { full_name, email, role },
        errors: ["Email sudah terdaftar."],
        success: null,
      });
    }
    console.error("Register error:", err);
    return res.render("register", {
      data: { full_name, email, role },
      errors: ["Terjadi kesalahan server."],
      success: null,
    });
  }
});

export default router;
