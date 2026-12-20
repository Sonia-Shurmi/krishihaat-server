import { asyncHandler } from "../../shared/middlewares/validateRequest.js";
import { unauthorized } from "../../shared/utils/AppError.js";
import { sendSuccess } from "../../shared/utils/response.js";
import * as paymentService from "./payment.service.js";
import { verifyStripeWebhook } from "./stripe.js";

export const initiatePayment = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const result = await paymentService.initiatePayment(req.body, req.currentUser);
  sendSuccess(res, result, "Payment session created");
});

export const sslSuccess = asyncHandler(async (req, res) => {
  const callback = req.method === "GET" ? req.query : req.body;
  const redirectUrl = await paymentService.handleSslSuccess(String(req.params.tranId || ""), callback);
  res.redirect(302, redirectUrl);
});

export const sslFail = asyncHandler(async (req, res) => {
  const callback = req.method === "GET" ? req.query : req.body;
  const redirectUrl = await paymentService.handleSslFail(String(req.params.tranId || ""), callback);
  res.redirect(302, redirectUrl);
});

export const sslCancel = asyncHandler(async (req, res) => {
  const callback = req.method === "GET" ? req.query : req.body;
  const redirectUrl = await paymentService.handleSslCancel(String(req.params.tranId || ""), callback);
  res.redirect(302, redirectUrl);
});

export const sslIpn = asyncHandler(async (req, res) => {
  const result = await paymentService.handleSslIpn(req.body);
  sendSuccess(res, result, "IPN received");
});

export const stripeSuccess = asyncHandler(async (req, res) => {
  const redirectUrl = await paymentService.handleStripeSuccess(String(req.query.session_id || ""));
  res.redirect(302, redirectUrl);
});

export const stripeCancel = asyncHandler(async (req, res) => {
  const redirectUrl = await paymentService.handleStripeCancel(req.query as Record<string, unknown>);
  res.redirect(302, redirectUrl);
});

export const stripeWebhook = asyncHandler(async (req, res) => {
  const signature = req.headers["stripe-signature"];
  const rawBody = req.body as Buffer;
  const event = verifyStripeWebhook(rawBody, typeof signature === "string" ? signature : undefined);
  const result = await paymentService.handleStripeWebhookEvent(event);
  sendSuccess(res, result, "Webhook received");
});

export const getMyPayments = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const payments = await paymentService.getMyPayments(req.currentUser);
  sendSuccess(res, payments);
});

export const getAdminPayments = asyncHandler(async (req, res) => {
  const payments = await paymentService.listPaymentsForAdmin(req.query as Record<string, unknown>);
  sendSuccess(res, payments);
});

export const getAdminTransactionsSummary = asyncHandler(async (_req, res) => {
  const summary = await paymentService.getAdminTransactionsSummary();
  sendSuccess(res, summary);
});
