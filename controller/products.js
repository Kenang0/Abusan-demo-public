import pool from "../db.js"; // pastikan path sesuai koneksi db kamu

export const getProductsPage = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, price, photo, kategori AS category
       FROM products
       WHERE is_active = true
       ORDER BY urutan_produk ASC, id ASC`
    );

    // tambahkan prefix path foto
    const products = rows.map(p => ({
      ...p,
      photo: `/img/${p.photo}`,
    }));

    res.render("products", { products });
  } catch (err) {
    console.error("Error fetching products:", err);
    res.status(500).send("Error fetching products");
  }
};

