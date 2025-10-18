import express from "express";
import { getProductsPage } from "../controller/products.js";
import { createOrder, getRekapOrders, getOrderReceipt, getLatestOrderReceipt } from "../controller/orders.js";
import { getAnalytics, getPaymentBreakdown } from "../controller/analytics.js";

const router = express.Router();

router.get("/", getProductsPage);
router.post("/api/orders", createOrder);

// halaman rekap (render EJS kosong, nanti isi pakai fetch)
router.get("/rekap", (req, res) => {
  res.render("rekap");
});

// data rekap (JSON untuk fetch)
router.get("/api/orders/rekap", getRekapOrders);

// halaman analytics
router.get("/analytics", (req, res) => {
  res.render("analytics");
});

// data analytics (JSON buat fetch)
router.get("/api/orders/analytics", getAnalytics);
router.get("/api/orders/analytics/payments", getPaymentBreakdown);

// halaman struk (print-friendly) untuk RawBT / print service
router.get("/receipt/:id", getOrderReceipt);

// receipt terbaru (tanpa perlu ID) – pakai data asli
router.get("/receipt/latest", getLatestOrderReceipt);



export default router;




