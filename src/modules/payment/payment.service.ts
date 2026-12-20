import { env } from "../../config/env.js";
import { BatchModel } from "../batch/batch.model.js";
import { OrderModel } from "../order/order.model.js";
import { PaymentModel } from "./payment.model.js";
import { badRequest, forbidden, notFound } from "../../shared/utils/AppError.js";
import { assertValid, requireObjectIdString, requireString, type FieldErrors } from "../../shared/utils/validate.js";
import type { CurrentUser } from "../../types/express.js";
import { buildCallbackUrls, initSslPayment, validateSslPayment } from "./sslcommerz.js";
import { createStripeCheckoutSession, retrieveStripeCheckoutSession } from "./stripe.js";

type PaymentRecordStatus = "VALID" | "FAILED" | "CANCELLED";
type PaymentProvider = "sslcommerz" | "stripe";

const getClientBase = () => env.CLIENT_ORIGIN.replace(/\/$/, "");
const getServerBase = () => (env.SERVER_PUBLIC_URL || env.BETTER_AUTH_URL).replace(/\/$/, "");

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
  orderId: any; batchId: any; provider: PaymentProvider; tranId: string; valId?: string; gatewayRef?: string;
  amount: number; currency?: string; status: PaymentRecordStatus; cardType?: string; buyerEmail: string; operatorEmail: string; cropName: string;
}) => {
  try {
    await PaymentModel.create({
      orderId: data.orderId,
      batchId: data.batchId,
      provider: data.provider,
      tranId: data.tranId,
      valId: data.valId ?? "",
      gatewayRef: data.gatewayRef ?? "",
      amount: data.amount,
      currency: data.currency ?? "BDT",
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
  const validPayment = await PaymentModel.exists({ tranId, status: "VALID" });
  if (validPayment) return;
  await OrderModel.updateOne(
    { _id: orderId, tranId, status: "pending", paymentStatus: "unpaid" },
    { $set: { status: "failed", paymentStatus: "unpaid" } },
  );
};

const markOrderCancelled = async (orderId: any, tranId: string) => {
  const validPayment = await PaymentModel.exists({ tranId, status: "VALID" });
  if (validPayment) return;
  await OrderModel.updateOne(
    { _id: orderId, tranId, status: "pending", paymentStatus: "unpaid" },
    { $set: { status: "cancelled", paymentStatus: "unpaid" } },
  );
};

const applyValidPayment = async (params: {
  tranId: string;
  provider: PaymentProvider;
  valId?: string;
  gatewayRef?: string;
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
  if (order.paymentStatus === "refund_pending") {
    return { kind: "already_final" as const, order };
  }

  const expectedCurrency = "BDT";
  if (params.currency && params.currency.toUpperCase() !== expectedCurrency) {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, provider: params.provider, tranId: order.tranId, valId: params.valId,
      gatewayRef: params.gatewayRef, amount: params.amountFromGateway, currency: params.currency, status: "FAILED", cardType: params.cardType,
      buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderFailed(order._id, order.tranId);
    return { kind: "invalid" as const, order, reason: "Currency mismatch" };
  }

  if (Number(params.amountFromGateway.toFixed(2)) !== Number(order.totalAmount.toFixed(2))) {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, provider: params.provider, tranId: order.tranId, valId: params.valId,
      gatewayRef: params.gatewayRef, amount: params.amountFromGateway, currency: params.currency, status: "FAILED", cardType: params.cardType,
      buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderFailed(order._id, order.tranId);
    return { kind: "invalid" as const, order, reason: "Amount mismatch" };
  }

  // Record VALID payment first (idempotent by tranId+status).
  const inserted = await createPaymentRecordOnce({
    orderId: order._id,
    batchId: order.batchId,
    provider: params.provider,
    tranId: order.tranId,
    valId: params.valId,
    gatewayRef: params.gatewayRef,
    amount: order.totalAmount,
    currency: "BDT",
    status: "VALID",
    cardType: params.cardType,
    buyerEmail: order.buyerEmail,
    operatorEmail: order.operatorEmail,
    cropName: order.cropName,
  });

  if (!inserted) {
    const currentOrder = await OrderModel.findById(order._id).lean();
    if (currentOrder?.paymentStatus === "paid" && currentOrder.status === "confirmed") {
      return { kind: "already_paid" as const, order: currentOrder };
    }
    if (currentOrder?.paymentStatus === "refund_pending") {
      return { kind: "stock_unavailable" as const, order: currentOrder };
    }
    if (
      currentOrder &&
      (currentOrder.status === "failed" || currentOrder.status === "cancelled") &&
      currentOrder.paymentStatus === "unpaid"
    ) {
      await OrderModel.updateOne(
        { _id: currentOrder._id, tranId: currentOrder.tranId, status: { $in: ["failed", "cancelled"] }, paymentStatus: "unpaid" },
        { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
      );
      const reconciledOrder = await OrderModel.findById(currentOrder._id).lean();
      return { kind: "stock_unavailable" as const, order: reconciledOrder ?? currentOrder };
    }
    return { kind: "processing" as const, order: currentOrder ?? order };
  }

  if (order.status === "failed" || order.status === "cancelled") {
    await OrderModel.updateOne(
      { _id: order._id, tranId: order.tranId, status: { $in: ["failed", "cancelled"] }, paymentStatus: "unpaid" },
      { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
    );
    const reconciledOrder = await OrderModel.findById(order._id).lean();
    return { kind: "stock_unavailable" as const, order: reconciledOrder ?? order };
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

  if (!confirmed) {
    const fresh = await OrderModel.findById(order._id).lean();
    return { kind: "already_paid" as const, order: fresh ?? order };
  }

  return { kind: "confirmed" as const, order: confirmed };
};

const getPayableOrder = async (orderId: string, buyer: CurrentUser) => {
  const order = await ensureBuyerOwnsOrder(orderId, buyer);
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
  return order;
};

export const initiateSslcommerzPayment = async (body: unknown, buyer: CurrentUser) => {
  const data = (body ?? {}) as Record<string, unknown>;
  const order = await getPayableOrder(String(data.orderId ?? ""), buyer);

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
    provider: "sslcommerz" as const,
    orderId: String(order._id),
    tranId: order.tranId,
    gatewayUrl: init.gatewayUrl,
  };
};

export const initiatePayment = async (body: unknown, buyer: CurrentUser) => {
  const data = (body ?? {}) as Record<string, unknown>;
  const provider = (typeof data.provider === "string" ? data.provider.toLowerCase() : "sslcommerz");
  if (provider === "stripe") return initiateStripePayment(body, buyer);
  if (provider === "sslcommerz") return initiateSslcommerzPayment(body, buyer);
  throw badRequest("provider must be either 'stripe' or 'sslcommerz'");
};

export const initiateStripePayment = async (body: unknown, buyer: CurrentUser) => {
  const data = (body ?? {}) as Record<string, unknown>;
  const order = await getPayableOrder(String(data.orderId ?? ""), buyer);

  const serverBase = getServerBase();
  const successUrl = `${serverBase}/api/payments/stripe/success?session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = `${serverBase}/api/payments/stripe/cancel?orderId=${encodeURIComponent(String(order._id))}&tranId=${encodeURIComponent(order.tranId)}`;

  const session = await createStripeCheckoutSession({
    orderId: String(order._id),
    tranId: order.tranId,
    amount: order.totalAmount,
    currency: "bdt",
    productName: order.batchTitle,
    buyerEmail: order.buyerEmail,
    successUrl,
    cancelUrl,
  });

  // Record a pending/init attempt is not required; final VALID/FAILED/CANCELLED records are created on verification/webhook.
  return {
    provider: "stripe" as const,
    orderId: String(order._id),
    tranId: order.tranId,
    gatewayUrl: session.url,
    sessionId: session.sessionId,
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

const isValidSslValidation = (
  validation: Awaited<ReturnType<typeof validateSslPayment>>,
  tranId: string,
  valId: string,
) => {
  const status = (validation.status || "").toUpperCase();
  const amount = Number(validation.amount);
  return (
    (status === "VALID" || status === "VALIDATED") &&
    validation.tran_id === tranId &&
    validation.val_id === valId &&
    validation.currency?.toUpperCase() === "BDT" &&
    Number.isFinite(amount)
  );
};

export const handleSslSuccess = async (tranIdParam: string, body: unknown) => {
  const cb = extractCallback(body);
  const tranId = tranIdParam || cb.tranId;
  if (!tranId) return redirectToClient("fail", { reason: "missing_tran_id", provider: "sslcommerz" });

  const order = await OrderModel.findOne({ tranId }).lean();
  if (!order) return redirectToClient("fail", { reason: "order_not_found", tranId, provider: "sslcommerz" });
  if (!cb.valId) {
    return redirectToClient("fail", { reason: "missing_validation_id", tranId, orderId: String(order._id), provider: "sslcommerz" });
  }

  const validation = await validateSslPayment(cb.valId);
  const isValid = isValidSslValidation(validation, tranId, cb.valId);
  const amount = Number(validation.amount);
  const currency = validation.currency;

  if (!isValid) {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, provider: "sslcommerz", tranId, valId: cb.valId,
      amount: Number.isFinite(amount) ? amount : Number.isFinite(cb.amount) ? cb.amount : order.totalAmount, status: "FAILED",
      cardType: validation.card_type ?? cb.cardType, buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderFailed(order._id, tranId);
    return redirectToClient("fail", { reason: "validation_failed", tranId, orderId: String(order._id), provider: "sslcommerz" });
  }

  const result = await applyValidPayment({
    tranId,
    provider: "sslcommerz",
    valId: cb.valId,
    amountFromGateway: amount,
    currency,
    cardType: validation.card_type ?? cb.cardType,
  });

  if (result.kind === "confirmed" || result.kind === "already_paid") {
    return redirectToClient("success", { tranId, orderId: String(order._id), provider: "sslcommerz" });
  }
  if (result.kind === "stock_unavailable") {
    return redirectToClient("fail", { reason: "stock_unavailable_refund_pending", tranId, orderId: String(order._id), provider: "sslcommerz" });
  }
  if (result.kind === "processing") {
    return redirectToClient("fail", { reason: "payment_processing", tranId, orderId: String(order._id), provider: "sslcommerz" });
  }
  return redirectToClient("fail", { reason: "payment_not_confirmed", tranId, orderId: String(order._id), provider: "sslcommerz" });
};

export const handleSslFail = async (tranIdParam: string, body: unknown) => {
  const cb = extractCallback(body);
  const tranId = tranIdParam || cb.tranId;
  const order = tranId ? await OrderModel.findOne({ tranId }).lean() : null;
  if (order) {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, provider: "sslcommerz", tranId: order.tranId, valId: cb.valId,
      amount: Number.isFinite(cb.amount) ? cb.amount : order.totalAmount, status: "FAILED", cardType: cb.cardType,
      buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderFailed(order._id, order.tranId);
    return redirectToClient("fail", { reason: "payment_failed", tranId: order.tranId, orderId: String(order._id), provider: "sslcommerz" });
  }
  return redirectToClient("fail", { reason: "payment_failed", tranId, provider: "sslcommerz" });
};

export const handleSslCancel = async (tranIdParam: string, body: unknown) => {
  const cb = extractCallback(body);
  const tranId = tranIdParam || cb.tranId;
  const order = tranId ? await OrderModel.findOne({ tranId }).lean() : null;
  if (order) {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, provider: "sslcommerz", tranId: order.tranId, valId: cb.valId,
      amount: Number.isFinite(cb.amount) ? cb.amount : order.totalAmount, status: "CANCELLED", cardType: cb.cardType,
      buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderCancelled(order._id, order.tranId);
    return redirectToClient("cancel", { reason: "payment_cancelled", tranId: order.tranId, orderId: String(order._id), provider: "sslcommerz" });
  }
  return redirectToClient("cancel", { reason: "payment_cancelled", tranId, provider: "sslcommerz" });
};

export const handleSslIpn = async (body: unknown) => {
  const cb = extractCallback(body);
  const errors: FieldErrors = {};
  const tranId = requireString(cb.tranId, "tran_id", errors);
  const valId = requireString(cb.valId, "val_id", errors);
  assertValid(errors);

  const validation = await validateSslPayment(valId!);
  const isValid = isValidSslValidation(validation, tranId!, valId!);
  const amount = Number(validation.amount);

  if (!isValid) {
    const order = await OrderModel.findOne({ tranId }).lean();
    if (order) {
      await createPaymentRecordOnce({
        orderId: order._id, batchId: order.batchId, provider: "sslcommerz", tranId: order.tranId, valId: valId!,
        amount: Number.isFinite(amount) ? amount : Number.isFinite(cb.amount) ? cb.amount : order.totalAmount, status: "FAILED", cardType: validation.card_type ?? cb.cardType,
        buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
      });
      await markOrderFailed(order._id, order.tranId);
    }
    return { received: true, confirmed: false, provider: "sslcommerz" as const };
  }

  const result = await applyValidPayment({
    tranId: tranId!,
    provider: "sslcommerz",
    valId: valId!,
    amountFromGateway: amount,
    currency: validation.currency ?? cb.currency,
    cardType: validation.card_type ?? cb.cardType,
  });

  return { received: true, confirmed: result.kind === "confirmed" || result.kind === "already_paid", provider: "sslcommerz" as const };
};

export const handleStripeSuccess = async (sessionId: string) => {
  if (!sessionId) return redirectToClient("fail", { reason: "missing_session_id", provider: "stripe" });

  const session = await retrieveStripeCheckoutSession(sessionId);
  const tranId = session?.metadata?.tranId || session?.payment_intent?.metadata?.tranId || "";
  const orderId = session?.metadata?.orderId || session?.client_reference_id || "";
  const order = tranId
    ? await OrderModel.findOne({ tranId }).lean()
    : (orderId ? await OrderModel.findById(orderId).lean() : null);

  if (!order) return redirectToClient("fail", { reason: "order_not_found", provider: "stripe", sessionId });
  if (session.payment_status !== "paid") {
    return redirectToClient("fail", { reason: "payment_not_paid", provider: "stripe", tranId: order.tranId, orderId: String(order._id) });
  }

  const amount = Number(session.amount_total) / 100;
  const currency = String(session.currency || "bdt").toUpperCase();
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : (session.payment_intent?.id || "");

  const result = await applyValidPayment({
    tranId: order.tranId,
    provider: "stripe",
    gatewayRef: paymentIntentId || session.id,
    amountFromGateway: amount,
    currency,
    cardType: "stripe",
  });

  if (result.kind === "confirmed" || result.kind === "already_paid") {
    return redirectToClient("success", { tranId: order.tranId, orderId: String(order._id), provider: "stripe" });
  }
  if (result.kind === "stock_unavailable") {
    return redirectToClient("fail", { reason: "stock_unavailable_refund_pending", tranId: order.tranId, orderId: String(order._id), provider: "stripe" });
  }
  if (result.kind === "processing") {
    return redirectToClient("fail", { reason: "payment_processing", tranId: order.tranId, orderId: String(order._id), provider: "stripe" });
  }
  return redirectToClient("fail", { reason: "payment_not_confirmed", tranId: order.tranId, orderId: String(order._id), provider: "stripe" });
};

export const handleStripeCancel = async (query: Record<string, unknown>) => {
  const tranId = typeof query.tranId === "string" ? query.tranId : "";
  const orderId = typeof query.orderId === "string" ? query.orderId : "";
  const order = tranId
    ? await OrderModel.findOne({ tranId }).lean()
    : (orderId ? await OrderModel.findById(orderId).lean() : null);

  if (order) {
    await createPaymentRecordOnce({
      orderId: order._id, batchId: order.batchId, provider: "stripe", tranId: order.tranId,
      amount: order.totalAmount, status: "CANCELLED", cardType: "stripe",
      buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
    });
    await markOrderCancelled(order._id, order.tranId);
    return redirectToClient("cancel", { reason: "payment_cancelled", tranId: order.tranId, orderId: String(order._id), provider: "stripe" });
  }
  return redirectToClient("cancel", { reason: "payment_cancelled", provider: "stripe" });
};

export const handleStripeWebhookEvent = async (event: any) => {
  const type = String(event?.type || "");
  const obj = event?.data?.object;

  if (type === "checkout.session.completed") {
    const tranId = obj?.metadata?.tranId;
    const orderId = obj?.metadata?.orderId || obj?.client_reference_id;
    const order = tranId ? await OrderModel.findOne({ tranId }).lean() : (orderId ? await OrderModel.findById(orderId).lean() : null);
    if (!order) return { received: true, ignored: true };

    if (obj?.payment_status !== "paid") return { received: true, ignored: true };
    const amount = Number(obj?.amount_total) / 100;
    const currency = String(obj?.currency || "bdt").toUpperCase();
    const gatewayRef = typeof obj?.payment_intent === "string" ? obj.payment_intent : String(obj?.id || "");

    const result = await applyValidPayment({
      tranId: order.tranId,
      provider: "stripe",
      gatewayRef,
      amountFromGateway: amount,
      currency,
      cardType: "stripe",
    });
    return { received: true, confirmed: result.kind === "confirmed" || result.kind === "already_paid" };
  }

  if (type === "checkout.session.expired" || type === "checkout.session.async_payment_failed" || type === "payment_intent.payment_failed") {
    const tranId = obj?.metadata?.tranId;
    const orderId = obj?.metadata?.orderId;
    const order = tranId ? await OrderModel.findOne({ tranId }).lean() : (orderId ? await OrderModel.findById(orderId).lean() : null);
    if (order) {
      const failed = type !== "checkout.session.expired";
      await createPaymentRecordOnce({
        orderId: order._id, batchId: order.batchId, provider: "stripe", tranId: order.tranId,
        gatewayRef: typeof obj?.payment_intent === "string" ? obj.payment_intent : String(obj?.id || ""),
        amount: order.totalAmount, status: failed ? "FAILED" : "CANCELLED", cardType: "stripe",
        buyerEmail: order.buyerEmail, operatorEmail: order.operatorEmail, cropName: order.cropName,
      });
      if (failed) await markOrderFailed(order._id, order.tranId);
      else await markOrderCancelled(order._id, order.tranId);
    }
    return { received: true, confirmed: false };
  }

  return { received: true, ignored: true };
};

export const getMyPayments = async (buyer: CurrentUser) => {
  return PaymentModel.find({ buyerEmail: buyer.email.toLowerCase() }).sort({ createdAt: -1 }).lean();
};


export const listPaymentsForAdmin = async (query: Record<string, unknown>) => {
  const filter: Record<string, unknown> = {};
  if (typeof query.status === "string" && query.status.trim()) {
    const status = query.status.trim().toUpperCase();
    if (!["VALID", "FAILED", "CANCELLED"].includes(status)) {
      throw badRequest("Invalid payment status filter");
    }
    filter.status = status;
  }
  return PaymentModel.find(filter).sort({ createdAt: -1 }).lean();
};

export const getAdminTransactionsSummary = async () => {
  const [agg] = await PaymentModel.aggregate([
    { $match: { status: "VALID" } },
    { $group: { _id: null, totalRevenue: { $sum: "$amount" }, totalTransactions: { $sum: 1 } } },
  ]);
  return {
    totalValidRevenue: agg?.totalRevenue ?? 0,
    validTransactions: agg?.totalTransactions ?? 0,
  };
};