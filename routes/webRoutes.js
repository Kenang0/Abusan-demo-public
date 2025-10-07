import express from "express";
import { getProductsPage } from "../controller/products.js";
import { createOrder,getRekapOrders } from "../controller/orders.js";
import { getAnalytics } from "../controller/analytics.js";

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



export default router;




