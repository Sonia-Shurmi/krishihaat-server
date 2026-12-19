import { Router } from "express";
import { verifyToken, verifyUser } from "../../middlewares/auth.middleware.js";
import * as paymentController from "./payment.controller.js";

export const paymentRoutes = Router();

// Buyer initiates payment for their own pending order
paymentRoutes.post("/initiate", verifyToken, verifyUser, paymentController.initiatePayment);
paymentRoutes.get("/my", verifyToken, verifyUser, paymentController.getMyPayments);

// SSLCommerz callbacks (server-to-server/browser redirect posts). No auth header.
paymentRoutes.post("/ssl/success/:tranId", paymentController.sslSuccess);
paymentRoutes.post("/ssl/fail/:tranId", paymentController.sslFail);
paymentRoutes.post("/ssl/cancel/:tranId", paymentController.sslCancel);
paymentRoutes.post("/ssl/ipn", paymentController.sslIpn);

// Some gateways may use GET redirects; support safely.
paymentRoutes.get("/ssl/success/:tranId", paymentController.sslSuccess);
paymentRoutes.get("/ssl/fail/:tranId", paymentController.sslFail);
paymentRoutes.get("/ssl/cancel/:tranId", paymentController.sslCancel);
