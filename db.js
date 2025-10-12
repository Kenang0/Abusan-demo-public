import pkg from "pg";
import dotenv from "dotenv";

dotenv.config();
const { Pool } = pkg;

// local
const pool = new Pool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: process.env.DB_PORT,
  });


// host 
// const pool = new Pool({
//   host: process.env.DB_HOST,
//   port: Number(process.env.DB_PORT),
//   user: process.env.DB_USER,
//   password: process.env.DB_PASSWORD,
//   database: process.env.DB_NAME,
//   ssl: {
//     rejectUnauthorized: false
//   }
// });

// Pastikan semua koneksi DB menggunakan timezone lokal (default: Asia/Jakarta)
const APP_TZ = process.env.APP_TZ || "Asia/Jakarta";
pool.on("connect", (client) => {
  client.query(`SET TIME ZONE '${APP_TZ}'`).catch((err) => {
    console.error("Gagal set timezone sesi Postgres:", err);
  });
});

export default pool;
