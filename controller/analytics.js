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

