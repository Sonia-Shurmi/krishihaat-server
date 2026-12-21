import express, { Router } from "express";
import { verifyAdmin, verifyToken, verifyUser } from "../../middlewares/auth.middleware.js";
import * as paymentController from "./payment.controller.js";

export const paymentRoutes = Router();

// Buyer initiates payment for their own pending order (provider: sslcommerz|stripe)
paymentRoutes.post("/initiate", verifyToken, verifyUser, paymentController.initiatePayment);
paymentRoutes.post("/init", verifyToken, verifyUser, paymentController.initiatePayment); // assignment alias
paymentRoutes.get("/my", verifyToken, verifyUser, paymentController.getMyPayments);

// Admin
paymentRoutes.get("/admin/summary", verifyToken, verifyAdmin, paymentController.getAdminTransactionsSummary);
paymentRoutes.get("/admin", verifyToken, verifyAdmin, paymentController.getAdminPayments);

// SSLCommerz callbacks (server-to-server/browser redirect posts). No auth header.
paymentRoutes.post("/ssl/success/:tranId", paymentController.sslSuccess);
paymentRoutes.post("/ssl/fail/:tranId", paymentController.sslFail);
paymentRoutes.post("/ssl/cancel/:tranId", paymentController.sslCancel);
paymentRoutes.post("/ssl/ipn", paymentController.sslIpn);
// Some gateways may use GET redirects; support safely.
paymentRoutes.get("/ssl/success/:tranId", paymentController.sslSuccess);
paymentRoutes.get("/ssl/fail/:tranId", paymentController.sslFail);
paymentRoutes.get("/ssl/cancel/:tranId", paymentController.sslCancel);

// Stripe Checkout return URLs (browser redirects) + webhook (raw body required for signature verification)
paymentRoutes.get("/stripe/success", paymentController.stripeSuccess);
paymentRoutes.get("/stripe/cancel", paymentController.stripeCancel);
paymentRoutes.post("/stripe/webhook", express.raw({ type: "application/json" }), paymentController.stripeWebhook);
