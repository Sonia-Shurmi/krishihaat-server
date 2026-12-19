import { asyncHandler } from "../../shared/middlewares/validateRequest.js";
import { unauthorized } from "../../shared/utils/AppError.js";
import { sendSuccess } from "../../shared/utils/response.js";
import * as paymentService from "./payment.service.js";

export const initiatePayment = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const result = await paymentService.initiatePayment(req.body, req.currentUser);
  sendSuccess(res, result, "Payment session created");
});

export const sslSuccess = asyncHandler(async (req, res) => {
  const redirectUrl = await paymentService.handleSslSuccess(String(req.params.tranId || ""), req.body);
  res.redirect(302, redirectUrl);
});

export const sslFail = asyncHandler(async (req, res) => {
  const redirectUrl = await paymentService.handleSslFail(String(req.params.tranId || ""), req.body);
  res.redirect(302, redirectUrl);
});

export const sslCancel = asyncHandler(async (req, res) => {
  const redirectUrl = await paymentService.handleSslCancel(String(req.params.tranId || ""), req.body);
  res.redirect(302, redirectUrl);
});

export const sslIpn = asyncHandler(async (req, res) => {
  const result = await paymentService.handleSslIpn(req.body);
  sendSuccess(res, result, "IPN received");
});

export const getMyPayments = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const payments = await paymentService.getMyPayments(req.currentUser);
  sendSuccess(res, payments);
});
