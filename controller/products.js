import pool from "../db.js"; // pastikan path sesuai koneksi db kamu

export const fetchActiveProducts = async () => {
  const { rows } = await pool.query(
    `SELECT id, name, price, photo, kategori AS category
     FROM products
     WHERE is_active = true
     ORDER BY urutan_produk ASC, id ASC`
  );

  return rows.map((p) => ({
    ...p,
    photo: p.photo ? `/img/${p.photo}` : '/img/product-placeholder.png',
  }));
};

export const getProductsPage = async (req, res) => {
  try {
    const products = await fetchActiveProducts();
    res.render("products", { products });
  } catch (err) {
    console.error("Error fetching products:", err);
    res.status(500).send("Error fetching products");
  }
};

