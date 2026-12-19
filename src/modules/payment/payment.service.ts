import { env } from "../../config/env.js";
import { BatchModel } from "../batch/batch.model.js";
import { OrderModel } from "../order/order.model.js";
import { PaymentModel } from "./payment.model.js";
import { badRequest, forbidden, notFound } from "../../shared/utils/AppError.js";
import { assertValid, requireObjectIdString, requireString, type FieldErrors } from "../../shared/utils/validate.js";
import type { CurrentUser } from "../../types/express.js";
import { buildCallbackUrls, initSslPayment, validateSslPayment } from "./sslcommerz.js";

type PaymentRecordStatus = "VALID" | "FAILED" | "CANCELLED";

const getClientBase = () => env.CLIENT_ORIGIN.replace(/\/$/, "");

const redirectToClient = (status: "success" | "fail" | "cancel", params: Record<string, string>) => {
  const url = new URL(`${getClientBase()}/payment/${status}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
};

const ensureBuyerOwnsOrder = async (orderId: string, buyer: CurrentUser) => {
  const errors: FieldErrors = {};
  const id = requireObjectIdString(orderId, "orderId", errors);
  assertValid(errors);
  const order = await OrderModel.findById(id);
  if (!order) throw notFound("Order not found");
  if (order.buyerEmail.toLowerCase() !== buyer.email.toLowerCase()) {
    throw forbidden("You can only pay for your own order");
  }
  return order;
};

const createPaymentRecordOnce = async (data: {
  orderId: any; batchId: any; tranId: string; valId?: string; amount: number;
  status: PaymentRecordStatus; cardType?: string; buyerEmail: string; operatorEmail: string; cropName: string;
}) => {
  try {
    await PaymentModel.create({
      orderId: data.orderId,
      batchId: data.batchId,
      tranId: data.tranId,
      valId: data.valId ?? "",
      amount: data.amount,
      currency: "BDT",
      status: data.status,
      cardType: data.cardType ?? "",
      buyerEmail: data.buyerEmail.toLowerCase(),
      operatorEmail: data.operatorEmail.toLowerCase(),
      cropName: data.cropName,
    });
    return true;
  } catch (err: any) {
    // Duplicate callback/idempotency: unique (tranId,status) means we already recorded it.
    if (err?.code === 11000) return false;
    throw err;
  }
};

const markOrderFailed = async (orderId: any, tranId: string) => {
  await OrderModel.updateOne(
    { _id: orderId, tranId, status: "pending", paymentStatus: "unpaid" },
    { $set: { status: "failed", paymentStatus: "unpaid" } },
  );
};

const markOrderCancelled = async (orderId: any, tranId: string) => {
  await OrderModel.updateOne(
    { _id: orderId, tranId, status: "pending", paymentStatus: "unpaid" },
    { $set: { status: "cancelled", paymentStatus: "unpaid" } },
  );
};

const applyValidPayment = async (params: {
  tranId: string;
  valId: string;
  amountFromGateway: number;
  currency?: string;
  cardType?: string;
}) => {
  const order = await OrderModel.findOne({ tranId: params.tranId });
  if (!order) return { kind: "not_found" as const };

  // Idempotency: if already finalized, do not touch inventory again.
  if (order.paymentStatus === "paid" && order.status === "confirmed") {
    return { kind: "already_paid" as const, order };
  }
  if (order.paymentStatus === "refund_pending" || order.status === "cancelled") {
    return { kind: "already_final" as const, order };
  }
  if (order.status === "failed") {
    return { kind: "already_final" as const, order };
  }

  // Amount and currency must match the server-created order.
  if (params.currency && params.currency !== "BDT") {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, tranId: order.tranId, valId: params.valId,
      amount: params.amountFromGateway, status: "FAILED", cardType: params.cardType,
      buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderFailed(order._id, order.tranId);
    return { kind: "invalid" as const, order, reason: "Currency mismatch" };
  }

  if (Number(params.amountFromGateway.toFixed(2)) !== Number(order.totalAmount.toFixed(2))) {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, tranId: order.tranId, valId: params.valId,
      amount: params.amountFromGateway, status: "FAILED", cardType: params.cardType,
      buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderFailed(order._id, order.tranId);
    return { kind: "invalid" as const, order, reason: "Amount mismatch" };
  }

  // Record VALID payment first (idempotent by tranId+status). If duplicate, treat as already handled.
  const inserted = await createPaymentRecordOnce({
    orderId: order._id,
    batchId: order.batchId,
    tranId: order.tranId,
    valId: params.valId,
    amount: order.totalAmount,
    status: "VALID",
    cardType: params.cardType,
    buyerEmail: order.buyerEmail,
    operatorEmail: order.operatorEmail,
    cropName: order.cropName,
  });

  if (!inserted && order.paymentStatus === "paid") {
    return { kind: "already_paid" as const, order };
  }

  // Atomic inventory reservation (prevents overselling). Only pending/unpaid order can be confirmed.
  const updatedBatch = await BatchModel.findOneAndUpdate(
    { _id: order.batchId, status: "open", availableKg: { $gte: order.quantityKg } },
    { $inc: { availableKg: -order.quantityKg } },
    { new: true },
  );

  if (!updatedBatch) {
    await OrderModel.updateOne(
      { _id: order._id, tranId: order.tranId },
      { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
    );
    return { kind: "stock_unavailable" as const, order };
  }

  const confirmed = await OrderModel.findOneAndUpdate(
    { _id: order._id, tranId: order.tranId, status: "pending", paymentStatus: "unpaid" },
    { $set: { status: "confirmed", paymentStatus: "paid" } },
    { new: true },
  );

  // If another callback already confirmed, keep idempotent result.
  if (!confirmed) {
    const fresh = await OrderModel.findById(order._id).lean();
    return { kind: "already_paid" as const, order: fresh ?? order };
  }

  return { kind: "confirmed" as const, order: confirmed };
};

export const initiatePayment = async (body: unknown, buyer: CurrentUser) => {
  const data = (body ?? {}) as Record<string, unknown>;
  const order = await ensureBuyerOwnsOrder(String(data.orderId ?? ""), buyer);

  if (order.paymentStatus === "paid" || order.status === "confirmed") {
    throw badRequest("This order is already paid");
  }
  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    throw badRequest("Only pending unpaid orders can be paid");
  }

  const batch = await BatchModel.findById(order.batchId).lean();
  if (!batch) throw notFound("Batch not found");
  if (batch.status !== "open") throw badRequest("This batch is no longer open for payment");
  if (batch.availableKg < order.quantityKg) throw badRequest("Insufficient stock available for this order");

  const urls = buildCallbackUrls(order.tranId);
  const init = await initSslPayment({
    total_amount: order.totalAmount,
    tran_id: order.tranId,
    ...urls,
    cus_name: order.buyerName,
    cus_email: order.buyerEmail,
    cus_add1: order.deliveryAddress,
    cus_city: order.deliveryDistrict,
    cus_phone: order.buyerPhone,
    product_name: order.batchTitle,
    product_category: order.cropName,
    product_profile: "general",
  });

  return {
    orderId: String(order._id),
    tranId: order.tranId,
    gatewayUrl: init.gatewayUrl,
  };
};

const extractCallback = (body: unknown) => {
  const data = (body ?? {}) as Record<string, unknown>;
  const tranId = typeof data.tran_id === "string" ? data.tran_id : "";
  const valId = typeof data.val_id === "string" ? data.val_id : "";
  const amount = Number(data.amount ?? data.currency_amount ?? NaN);
  const status = typeof data.status === "string" ? data.status : "";
  const cardType = typeof data.card_type === "string" ? data.card_type : "";
  const currency = typeof data.currency === "string" ? data.currency : "";
  return { tranId, valId, amount, status, cardType, currency };
};

export const handleSslSuccess = async (tranIdParam: string, body: unknown) => {
  const cb = extractCallback(body);
  const tranId = tranIdParam || cb.tranId;
  if (!tranId) return redirectToClient("fail", { reason: "missing_tran_id" });

  const order = await OrderModel.findOne({ tranId }).lean();
  if (!order) return redirectToClient("fail", { reason: "order_not_found", tranId });

  if (!cb.valId) {
    return redirectToClient("fail", { reason: "missing_validation_id", tranId, orderId: String(order._id) });
  }

  // Always validate with SSLCommerz validation API before confirming.
  const validation = await validateSslPayment(cb.valId);
  const validStatus = (validation.status || "").toUpperCase();
  const isValid = validStatus === "VALID" || validStatus === "VALIDATED";

  const amount = Number(validation.amount ?? cb.amount);
  const currency = validation.currency ?? cb.currency;
  const valTranId = validation.tran_id ?? tranId;

  if (!isValid || valTranId !== tranId || !Number.isFinite(amount)) {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, tranId, valId: cb.valId,
      amount: Number.isFinite(amount) ? amount : order.totalAmount, status: "FAILED",
      cardType: validation.card_type ?? cb.cardType,
      buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderFailed(order._id, tranId);
    return redirectToClient("fail", { reason: "validation_failed", tranId, orderId: String(order._id) });
  }

  const result = await applyValidPayment({
    tranId,
    valId: cb.valId,
    amountFromGateway: amount,
    currency,
    cardType: validation.card_type ?? cb.cardType,
  });

  if (result.kind === "confirmed" || result.kind === "already_paid") {
    return redirectToClient("success", { tranId, orderId: String(order._id) });
  }
  if (result.kind === "stock_unavailable") {
    return redirectToClient("fail", { reason: "stock_unavailable_refund_pending", tranId, orderId: String(order._id) });
  }
  return redirectToClient("fail", { reason: "payment_not_confirmed", tranId, orderId: String(order._id) });
};

export const handleSslFail = async (tranIdParam: string, body: unknown) => {
  const cb = extractCallback(body);
  const tranId = tranIdParam || cb.tranId;
  const order = tranId ? await OrderModel.findOne({ tranId }).lean() : null;
  if (order) {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, tranId: order.tranId, valId: cb.valId,
      amount: Number.isFinite(cb.amount) ? cb.amount : order.totalAmount, status: "FAILED", cardType: cb.cardType,
      buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderFailed(order._id, order.tranId);
    return redirectToClient("fail", { reason: "payment_failed", tranId: order.tranId, orderId: String(order._id) });
  }
  return redirectToClient("fail", { reason: "payment_failed", tranId });
};

export const handleSslCancel = async (tranIdParam: string, body: unknown) => {
  const cb = extractCallback(body);
  const tranId = tranIdParam || cb.tranId;
  const order = tranId ? await OrderModel.findOne({ tranId }).lean() : null;
  if (order) {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, tranId: order.tranId, valId: cb.valId,
      amount: Number.isFinite(cb.amount) ? cb.amount : order.totalAmount, status: "CANCELLED", cardType: cb.cardType,
      buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderCancelled(order._id, order.tranId);
    return redirectToClient("cancel", { reason: "payment_cancelled", tranId: order.tranId, orderId: String(order._id) });
  }
  return redirectToClient("cancel", { reason: "payment_cancelled", tranId });
};

export const handleSslIpn = async (body: unknown) => {
  const cb = extractCallback(body);
  const errors: FieldErrors = {};
  const tranId = requireString(cb.tranId, "tran_id", errors);
  const valId = requireString(cb.valId, "val_id", errors);
  assertValid(errors);

  const validation = await validateSslPayment(valId!);
  const validStatus = (validation.status || "").toUpperCase();
  const isValid = validStatus === "VALID" || validStatus === "VALIDATED";
  const amount = Number(validation.amount ?? cb.amount);
  const vTranId = validation.tran_id ?? tranId!;

  if (!isValid || vTranId !== tranId || !Number.isFinite(amount)) {
    const order = await OrderModel.findOne({ tranId }).lean();
    if (order) {
      await createPaymentRecordOnce({
        orderId: order._id, batchId: order.batchId, tranId: order.tranId, valId: valId!,
        amount: Number.isFinite(amount) ? amount : order.totalAmount, status: "FAILED", cardType: validation.card_type ?? cb.cardType,
        buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
      });
      await markOrderFailed(order._id, order.tranId);
    }
    return { received: true, confirmed: false };
  }

  const result = await applyValidPayment({
    tranId: tranId!,
    valId: valId!,
    amountFromGateway: amount,
    currency: validation.currency ?? cb.currency,
    cardType: validation.card_type ?? cb.cardType,
  });

  return { received: true, confirmed: result.kind === "confirmed" || result.kind === "already_paid" };
};

export const getMyPayments = async (buyer: CurrentUser) => {
  return PaymentModel.find({ buyerEmail: buyer.email.toLowerCase() }).sort({ createdAt: -1 }).lean();
};
