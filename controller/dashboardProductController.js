import path from 'path';
import fs from 'fs/promises';
import pool from '../db.js';
import { recordProductLog } from '../services/productLogs.js';

const IMAGE_DIR = path.join(process.cwd(), 'public', 'img');

const parsePrice = (value) => {
  if (value === null || value === undefined) return NaN;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  const cleaned = String(value).replace(/[^0-9]/g, '');
  return cleaned ? Number(cleaned) : NaN;
};

const normalisePayload = (body = {}) => {
  const name = (body.name || '').trim();
  const price = parsePrice(body.price);
  const kategoriRaw = body.kategori ?? '';
  const kategori = kategoriRaw === '' ? null : String(kategoriRaw).trim() || null;
  return { name, price, kategori };
};

const ensureValidId = (value) => {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const actorName = (req) => req.session?.user?.full_name || req.session?.user?.email || req.session?.user?.username;
const safeRecordLog = async (...args) => {
  try {
    await recordProductLog(...args);
  } catch (err) {
    console.error('Gagal mencatat log produk:', err);
  }
};

export const listProducts = async (_req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT id, name, price, kategori, photo, is_active
      FROM products
      ORDER BY id DESC
    `);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).send('Gagal mengambil data produk.');
  }
};

export const createProduct = async (req, res) => {
  try {
    const { name, price, kategori } = normalisePayload(req.body);
    if (!name) return res.status(400).send('Nama produk wajib diisi.');
    if (!Number.isFinite(price) || price < 0) return res.status(400).send('Harga tidak valid.');

    const photo = req.file ? req.file.filename : null;

    const { rows } = await pool.query(
      `INSERT INTO products (name, price, kategori, photo, is_active)
       VALUES ($1,$2,$3,$4,true) RETURNING id`,
      [name, price, kategori, photo]
    );

    const productId = rows[0]?.id || null;
    await safeRecordLog('create', productId, { name, price, kategori, photo }, actorName(req));

    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).send(err.message || 'Gagal menambah produk.');
  }
};

export const updateProduct = async (req, res) => {
  if (req.headers['x-method-override'] !== 'PUT') return res.status(405).end();

  const id = ensureValidId(req.params.id);
  if (!id) return res.status(400).send('ID tidak valid.');

  try {
    const { name, price, kategori } = normalisePayload(req.body);
    if (!name) return res.status(400).send('Nama produk wajib diisi.');
    if (!Number.isFinite(price) || price < 0) return res.status(400).send('Harga tidak valid.');

    const photo = req.file ? req.file.filename : null;

    const query = photo
      ? `UPDATE products SET name=$1, price=$2, kategori=$3, photo=$4 WHERE id=$5 RETURNING id`
      : `UPDATE products SET name=$1, price=$2, kategori=$3 WHERE id=$4 RETURNING id`;

    const params = photo ? [name, price, kategori, photo, id] : [name, price, kategori, id];

    const { rows } = await pool.query(query, params);
    if (!rows.length) return res.status(404).send('Produk tidak ditemukan.');

    await safeRecordLog('update', id, { name, price, kategori, photo, photoUpdated: Boolean(photo) }, actorName(req));

    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).send(err.message || 'Gagal mengubah produk.');
  }
};

export const toggleProductStatus = async (req, res) => {
  const id = ensureValidId(req.params.id);
  if (!id) return res.status(400).send('ID tidak valid.');

  try {
    const { rows } = await pool.query(
      `UPDATE products SET is_active = NOT is_active WHERE id=$1 RETURNING id, is_active`,
      [id]
    );
    if (!rows.length) return res.status(404).send('Produk tidak ditemukan.');
    const isActive = rows[0].is_active;
    await safeRecordLog(isActive ? 'activate' : 'deactivate', id, { is_active: isActive }, actorName(req));
    res.json({ ok: true, is_active: isActive });
  } catch (err) {
    console.error(err);
    res.status(500).send(err.message || 'Gagal mengubah status produk.');
  }
};

export const deleteProduct = async (req, res) => {
  const id = ensureValidId(req.params.id);
  if (!id) return res.status(400).send('ID tidak valid.');

  try {
    const { rows } = await pool.query(
      `DELETE FROM products WHERE id=$1 RETURNING id, name, price, kategori, photo`,
      [id]
    );
    if (!rows.length) return res.status(404).send('Produk tidak ditemukan.');

    const deleted = rows[0];
    if (deleted.photo) {
      const filePath = path.join(IMAGE_DIR, deleted.photo);
      try {
        await fs.unlink(filePath);
      } catch (err) {
        if (err.code !== 'ENOENT') console.warn('Gagal menghapus file gambar:', err);
      }
    }

    await safeRecordLog('delete', deleted.id, { name: deleted.name, price: deleted.price, kategori: deleted.kategori, photo: deleted.photo }, actorName(req));

    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).send(err.message || 'Gagal menghapus produk.');
  }
};
