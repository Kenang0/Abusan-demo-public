import express from "express";
import { getProductsPage } from "../controller/products.js";
import { createOrder, getRekapOrders, getOrderReceipt, getLatestOrderReceipt } from "../controller/orders.js";
import { getAnalytics, getPaymentBreakdown } from "../controller/analytics.js";
import { ensureRoles } from "../middleware/auth.js";
import { redirectToActiveDraft } from "../middleware/activeDraft.js";
import {
  abandonDraft,
  checkoutCurrentDraft,
  createDraftFromCurrentCart,
  getCartPage,
  getCurrentDraft,
  saveDraftMeta,
  submitDraftCancelRequest,
  submitDraftEditRequest,
  upsertDraftItem
} from "../controller/drafts.js";

const router = express.Router();

const ensureEmployeePage = ensureRoles(['kasir', 'admin', 'owner'], {
  loginPath: '/login/pegawai'
});

const ensureEmployeeApi = ensureRoles(['kasir', 'admin', 'owner'], {
  loginPath: '/login/pegawai',
  api: true
});

router.post("/api/orders", ensureEmployeeApi, createOrder);

router.get("/", ensureEmployeePage, redirectToActiveDraft, getProductsPage);

router.get("/cart", ensureEmployeePage, getCartPage);
router.get("/api/draft/current", ensureEmployeeApi, getCurrentDraft);
router.post("/api/draft/ensure", ensureEmployeeApi, createDraftFromCurrentCart);
router.post("/api/draft/item", ensureEmployeeApi, upsertDraftItem);
router.patch("/api/draft/meta", ensureEmployeeApi, saveDraftMeta);
router.post("/api/draft/request-edit", ensureEmployeeApi, submitDraftEditRequest);
router.post("/api/draft/request-cancel", ensureEmployeeApi, submitDraftCancelRequest);
router.post("/api/draft/checkout", ensureEmployeeApi, checkoutCurrentDraft);
router.post("/api/draft/abandon", ensureEmployeeApi, abandonDraft);

router.get("/rekap", ensureEmployeePage, redirectToActiveDraft, (req, res) => {
  res.render("rekap");
});

router.get("/api/orders/rekap", ensureEmployeeApi, getRekapOrders);

router.get("/analytics", ensureEmployeePage, redirectToActiveDraft, (req, res) => {
  res.render("analytics");
});

router.get("/api/orders/analytics", ensureEmployeeApi, getAnalytics);
router.get("/api/orders/analytics/payments", ensureEmployeeApi, getPaymentBreakdown);

router.get("/receipt/:id", ensureEmployeePage, getOrderReceipt);
router.get("/receipt/latest", ensureEmployeePage, getLatestOrderReceipt);

export default router;
