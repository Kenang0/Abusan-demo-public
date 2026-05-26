import pool from "../db.js";

export const getAnalytics = async (req, res) => {
  const { range, start, end } = req.query;

  // default: today by hour
  let whereSQL = "";
  let params = [];
  let truncUnit = "hour";       // hour | day | month
  let labelSQL = `to_char(date_trunc('hour', o.created_at), 'HH24:00')`;
  let orderSQL = `date_trunc('hour', o.created_at)`;

  // helper untuk set periode relatif
  const today = `CURRENT_DATE`;

  if (range === "day" || !range) {
    // hari ini per jam
    whereSQL = `o.created_at::date = ${today}`;
    truncUnit = "hour";
    labelSQL = `to_char(date_trunc('hour', o.created_at), 'HH24:00')`;
    orderSQL = `date_trunc('hour', o.created_at)`;
  } else if (range === "week") {
    // minggu ini per tanggal
    whereSQL = `o.created_at >= date_trunc('week', ${today}) AND o.created_at < date_trunc('week', ${today}) + interval '7 day'`;
    truncUnit = "day";
    labelSQL = `to_char(date_trunc('day', o.created_at), 'DD Mon')`;
    orderSQL = `date_trunc('day', o.created_at)`;
  } else if (range === "month") {
    // bulan ini per tanggal
    whereSQL = `o.created_at >= date_trunc('month', ${today}) AND o.created_at < (date_trunc('month', ${today}) + interval '1 month')`;
    truncUnit = "day";
    labelSQL = `to_char(date_trunc('day', o.created_at), 'DD Mon')`;
    orderSQL = `date_trunc('day', o.created_at)`;
  } else if (range === "year") {
    // tahun ini per bulan
    whereSQL = `o.created_at >= date_trunc('year', ${today}) AND o.created_at < (date_trunc('year', ${today}) + interval '1 year')`;
    truncUnit = "month";
    labelSQL = `to_char(date_trunc('month', o.created_at), 'Mon YYYY')`;
    orderSQL = `date_trunc('month', o.created_at)`;
  } else if (range === "custom" && start && end) {
    // custom → tentukan granularitas otomatis dari selisih hari
    params.push(start, end);
    whereSQL = `o.created_at::date BETWEEN $1 AND $2`;

    // pilih granularitas
    const qSpan = `
      SELECT GREATEST(0, $2::date - $1::date) AS days
    `;
    const { rows: spanRows } = await pool.query(qSpan, params);
    const days = Number(spanRows?.[0]?.days ?? 0);

    if (days <= 2) {
      truncUnit = "hour";
      labelSQL  = `to_char(date_trunc('hour', o.created_at), 'DD Mon HH24:00')`;
      orderSQL  = `date_trunc('hour', o.created_at)`;
    } else if (days <= 92) { // ~3 bulan
      truncUnit = "day";
      labelSQL  = `to_char(date_trunc('day', o.created_at), 'DD Mon YYYY')`;
      orderSQL  = `date_trunc('day', o.created_at)`;
    } else {
      truncUnit = "month";
      labelSQL  = `to_char(date_trunc('month', o.created_at), 'Mon YYYY')`;
      orderSQL  = `date_trunc('month', o.created_at)`;
    }
  } else {
    // fallback: semua data per hari
    whereSQL = `TRUE`;
    truncUnit = "day";
    labelSQL = `to_char(date_trunc('day', o.created_at), 'DD Mon YYYY')`;
    orderSQL = `date_trunc('day', o.created_at)`;
  }

  const q = `
    SELECT
      ${orderSQL} AS bucket,
      ${labelSQL} AS label,
      COUNT(*)::int               AS jumlah_order,
      COALESCE(SUM(o.total), 0)   AS total_penjualan
    FROM orders o
    WHERE ${whereSQL}
      AND COALESCE(o.status, 'completed') <> 'deleted'
    GROUP BY 1, 2
    ORDER BY 1 ASC
  `;

  try {
    const { rows } = await pool.query(q, params);
    res.json({ unit: truncUnit, rows });
  } catch (err) {
    console.error("Error getAnalytics:", err);
    res.status(500).json({ success: false, message: "DB error" });
  }
};

// Ringkasan per metode pembayaran (Tunai vs QRIS) mengikuti filter periode yang sama
export const getPaymentBreakdown = async (req, res) => {
  const { range, start, end } = req.query;

  let whereSQL = "";
  let params = [];
  const today = `CURRENT_DATE`;

  if (range === "day" || !range) {
    whereSQL = `o.created_at::date = ${today}`;
  } else if (range === "week") {
    whereSQL = `o.created_at >= date_trunc('week', ${today}) AND o.created_at < date_trunc('week', ${today}) + interval '7 day'`;
  } else if (range === "month") {
    whereSQL = `o.created_at >= date_trunc('month', ${today}) AND o.created_at < (date_trunc('month', ${today}) + interval '1 month')`;
  } else if (range === "year") {
    whereSQL = `o.created_at >= date_trunc('year', ${today}) AND o.created_at < (date_trunc('year', ${today}) + interval '1 year')`;
  } else if (range === "custom" && start && end) {
    params.push(start, end);
    whereSQL = `o.created_at::date BETWEEN $1 AND $2`;
  } else {
    whereSQL = `TRUE`;
  }

  const q = `
    SELECT
      COALESCE(SUM(o.total) FILTER (WHERE lower(o.metode_pembayaran) LIKE 'tunai%'), 0)   AS tunai_total,
      COUNT(*) FILTER (WHERE lower(o.metode_pembayaran) LIKE 'tunai%')                    AS tunai_transaksi,
      COALESCE(SUM(o.total) FILTER (WHERE lower(o.metode_pembayaran) LIKE 'qris%'), 0)    AS qris_total,
      COUNT(*) FILTER (WHERE lower(o.metode_pembayaran) LIKE 'qris%')                     AS qris_transaksi
    FROM orders o
    WHERE ${whereSQL}
      AND COALESCE(o.status, 'completed') <> 'deleted'
  `;

  try {
    const { rows } = await pool.query(q, params);
    const r = rows?.[0] || {};
    res.json({
      tunai: { total: Number(r.tunai_total || 0), transaksi: Number(r.tunai_transaksi || 0) },
      qris:  { total: Number(r.qris_total  || 0), transaksi: Number(r.qris_transaksi  || 0) }
    });
  } catch (err) {
    console.error("Error getPaymentBreakdown:", err);
    res.status(500).json({ success: false, message: "DB error" });
  }
};

