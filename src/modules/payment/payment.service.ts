import { env } from "../../config/env.js";
import type { ClientSession } from "mongoose";
import { mongooseConnection } from "../../config/database.js";
import { BatchModel } from "../batch/batch.model.js";
import { OrderModel } from "../order/order.model.js";
import { PaymentModel } from "./payment.model.js";
import {
  recordVerifiedPaymentFailure,
  settleValidatedPayment,
  type PaymentSettlementStore,
} from "./payment-settlement.js";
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

const createMongoPaymentSettlementStore = (session: ClientSession): PaymentSettlementStore<ClientSession> => ({
    transaction: (work) => session.withTransaction(() => work(session)),
    findOrder: async (currentSession, tranId) => {
      const order = await OrderModel.findOne({ tranId }).session(currentSession).lean();
      if (!order) return null;
      return {
        tranId: order.tranId,
        batchId: order.batchId,
        quantityKg: order.quantityKg,
        totalAmount: order.totalAmount,
        status: order.status,
        paymentStatus: order.paymentStatus,
      };
    },
    findValidPayment: async (currentSession, tranId) => {
      const payment = await PaymentModel.findOne({ tranId, status: "VALID" })
        .session(currentSession)
        .lean();
      return payment
        ? {
            provider: payment.provider,
            valId: payment.valId,
            gatewayRef: payment.gatewayRef,
            amount: payment.amount,
            currency: payment.currency,
          }
        : null;
    },
    insertValidPayment: async (currentSession, record) => {
      await PaymentModel.create([record], { session: currentSession });
    },
    findPayment: async (currentSession, tranId, status) =>
      Boolean(await PaymentModel.exists({ tranId, status }).session(currentSession)),
    insertPayment: async (currentSession, record) => {
      await PaymentModel.create([record], { session: currentSession });
    },
    markOrderFailedOrCancelled: async (currentSession, tranId, status) => {
      const result = await OrderModel.updateOne(
        { tranId, status: "pending", paymentStatus: "unpaid" },
        { $set: { status, paymentStatus: "unpaid" } },
        { session: currentSession },
      );
      if (result.matchedCount !== 1) {
        const order = await OrderModel.findOne({ tranId }).session(currentSession).lean();
        if (order?.paymentStatus === "paid" || order?.paymentStatus === "refund_pending") return;
        throw new Error("Could not update the order after verified payment failure.");
      }
    },
    reserveInventory: async (currentSession, order) => Boolean(await BatchModel.findOneAndUpdate(
      { _id: order.batchId, status: "open", availableKg: { $gte: order.quantityKg } },
      { $inc: { availableKg: -order.quantityKg } },
      { new: true, session: currentSession },
    )),
    markRefundPending: async (currentSession, tranId) => {
      const result = await OrderModel.updateOne(
        { tranId, status: { $in: ["pending", "failed", "cancelled"] }, paymentStatus: "unpaid" },
        { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
        { session: currentSession },
      );
      return result.matchedCount === 1;
    },
    confirmOrder: async (currentSession, tranId) => {
      const order = await OrderModel.findOneAndUpdate(
        { tranId, status: "pending", paymentStatus: "unpaid" },
        { $set: { status: "confirmed", paymentStatus: "paid" } },
        { new: true, session: currentSession },
      );
      return Boolean(order);
    },
});

const applyValidPayment = async (params: {
  tranId: string;
  provider: PaymentProvider;
  valId?: string;
  gatewayRef?: string;
  amountFromGateway: number;
  currency?: string;
  cardType?: string;
}) => {
  const session = await mongooseConnection.startSession();
  try {
    const order = await OrderModel.findOne({ tranId: params.tranId }).lean();
    if (!order) return { kind: "not_found" as const };
    const store = createMongoPaymentSettlementStore(session);
    const currency = params.currency?.toUpperCase() ?? "";
    const amount = Number(params.amountFromGateway);
    const paymentRecord = {
      orderId: order._id,
      batchId: order.batchId,
      provider: params.provider,
      tranId: order.tranId,
      valId: params.valId ?? "",
      gatewayRef: params.gatewayRef ?? "",
      amount,
      currency,
      status: "VALID" as const,
      cardType: params.cardType ?? "",
      buyerEmail: order.buyerEmail,
      operatorEmail: order.operatorEmail,
      cropName: order.cropName,
    };

    return await settleValidatedPayment(store, {
      tranId: order.tranId,
      provider: params.provider,
      valId: params.valId,
      gatewayRef: params.gatewayRef,
      amount,
      currency,
      record: paymentRecord,
    });
  } finally {
    await session.endSession();
  }
};

const recordVerifiedSslFailure = async (
  order: {
    _id: unknown;
    batchId: unknown;
    tranId: string;
    totalAmount: number;
    buyerEmail: string;
    operatorEmail: string;
    cropName: string;
  },
  validation: Awaited<ReturnType<typeof validateSslPayment>>,
  status: "FAILED" | "CANCELLED",
  valId: string,
) => {
  const session = await mongooseConnection.startSession();
  try {
    const amount = Number(validation.amount);
    const record = {
      orderId: order._id,
      batchId: order.batchId,
      provider: "sslcommerz" as const,
      tranId: order.tranId,
      valId,
      amount: Number.isFinite(amount) ? amount : order.totalAmount,
      currency: validation.currency ?? "BDT",
      status,
      cardType: validation.card_type ?? "",
      buyerEmail: order.buyerEmail,
      operatorEmail: order.operatorEmail,
      cropName: order.cropName,
    };
    return await recordVerifiedPaymentFailure(
      createMongoPaymentSettlementStore(session),
      { tranId: order.tranId, status, record },
    );
  } finally {
    await session.endSession();
  }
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
  const cardType = typeof data.card_type === "string" ? data.card_type : "";
  return { tranId, valId, cardType };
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

type SslCallbackResult =
  | { kind: "settled"; result: Awaited<ReturnType<typeof applyValidPayment>>; orderId: string }
  | { kind: "failed" | "cancelled" | "pending" | "unverified" | "not_found"; orderId?: string };

const processSslCallback = async (
  tranId: string,
  valId: string,
  callbackCardType: string,
): Promise<SslCallbackResult> => {
  if (!tranId || !valId) return { kind: "unverified" };

  const validation = await validateSslPayment(valId);
  if (validation.tran_id !== tranId || validation.val_id !== valId) {
    return { kind: "unverified" };
  }

  const order = await OrderModel.findOne({ tranId }).lean();
  if (!order) return { kind: "not_found" };

  if (isValidSslValidation(validation, tranId, valId)) {
    const result = await applyValidPayment({
      tranId,
      provider: "sslcommerz",
      valId,
      amountFromGateway: Number(validation.amount),
      currency: validation.currency,
      cardType: validation.card_type ?? callbackCardType,
    });
    return { kind: "settled", result, orderId: String(order._id) };
  }

  const validationStatus = (validation.status ?? "").toUpperCase();
  const status =
    validationStatus === "CANCELLED" || validationStatus === "CANCELED"
      ? "CANCELLED"
      : validationStatus === "FAILED" || validationStatus === "INVALID_TRANSACTION"
        ? "FAILED"
        : null;

  if (!status) return { kind: "pending", orderId: String(order._id) };

  await recordVerifiedSslFailure(order, validation, status, valId);
  return {
    kind: status === "CANCELLED" ? "cancelled" : "failed",
    orderId: String(order._id),
  };
};

const redirectForSslResult = (
  result: SslCallbackResult,
  tranId: string,
  fallback: "success" | "fail" | "cancel",
) => {
  const orderId = result.orderId;
  if (result.kind === "settled") {
    if (result.result.kind === "confirmed" || result.result.kind === "already_paid") {
      return redirectToClient("success", { tranId, orderId: result.orderId, provider: "sslcommerz" });
    }
    const reason = result.result.kind === "stock_unavailable"
      ? "stock_unavailable_refund_pending"
      : result.result.kind === "refund_pending"
        ? "validated_payment_refund_pending"
        : "payment_not_confirmed";
    return redirectToClient("fail", { reason, tranId, orderId: result.orderId, provider: "sslcommerz" });
  }

  const status = result.kind === "cancelled"
    ? "cancel"
    : result.kind === "failed"
      ? "fail"
      : fallback;
  const reason = result.kind === "failed"
    ? "payment_failed"
    : result.kind === "cancelled"
      ? "payment_cancelled"
      : result.kind === "pending"
        ? "payment_confirmation_pending"
        : "payment_unconfirmed";
  return redirectToClient(status, {
    reason,
    tranId,
    ...(orderId ? { orderId } : {}),
    provider: "sslcommerz",
  });
};

export const handleSslSuccess = async (tranIdParam: string, body: unknown) => {
  const cb = extractCallback(body);
  const tranId = tranIdParam || cb.tranId;
  if (!tranId) return redirectToClient("fail", { reason: "missing_tran_id", provider: "sslcommerz" });
  if (cb.tranId && cb.tranId !== tranId) {
    return redirectToClient("fail", { reason: "payment_unconfirmed", tranId, provider: "sslcommerz" });
  }
  const result = await processSslCallback(tranId, cb.valId, cb.cardType);
  return redirectForSslResult(result, tranId, "success");
};

const recordUnverifiedSslOutcome = async (
  tranId: string,
  status: "FAILED" | "CANCELLED",
): Promise<SslCallbackResult> => {
  const order = await OrderModel.findOne({ tranId }).lean();
  if (!order) return { kind: "not_found" };

  // Never overwrite a validated payment. If it's already paid/refund-pending, just redirect safely.
  if (order.paymentStatus === "paid" || order.paymentStatus === "refund_pending") {
    return { kind: "settled", orderId: String(order._id), result: { kind: "already_paid" } as Awaited<ReturnType<typeof applyValidPayment>> };
  }

  await createPaymentRecordOnce({
    orderId: order._id,
    batchId: order.batchId,
    provider: "sslcommerz",
    tranId: order.tranId,
    valId: "",
    amount: order.totalAmount,
    currency: "BDT",
    status,
    cardType: "",
    buyerEmail: order.buyerEmail,
    operatorEmail: order.operatorEmail,
    cropName: order.cropName,
  });

  if (status === "FAILED") await markOrderFailed(order._id, order.tranId);
  else await markOrderCancelled(order._id, order.tranId);

  return { kind: status === "FAILED" ? "failed" : "cancelled", orderId: String(order._id) };
};

export const handleSslFail = async (tranIdParam: string, body: unknown) => {
  const cb = extractCallback(body);
  const tranId = tranIdParam || cb.tranId;
  if (!tranId || (cb.tranId && cb.tranId !== tranId)) {
    return redirectToClient("fail", { reason: "payment_unconfirmed", tranId, provider: "sslcommerz" });
  }
  // Some fail redirects may not include val_id; do not confirm payment, but record a safe failure.
  if (!cb.valId) {
    return redirectForSslResult(await recordUnverifiedSslOutcome(tranId, "FAILED"), tranId, "fail");
  }
  return redirectForSslResult(
    await processSslCallback(tranId, cb.valId, cb.cardType),
    tranId,
    "fail",
  );
};

export const handleSslCancel = async (tranIdParam: string, body: unknown) => {
  const cb = extractCallback(body);
  const tranId = tranIdParam || cb.tranId;
  if (!tranId || (cb.tranId && cb.tranId !== tranId)) {
    return redirectToClient("cancel", { reason: "payment_unconfirmed", tranId, provider: "sslcommerz" });
  }
  // Some cancel redirects may not include val_id; do not confirm payment, but record a safe cancellation.
  if (!cb.valId) {
    return redirectForSslResult(await recordUnverifiedSslOutcome(tranId, "CANCELLED"), tranId, "cancel");
  }
  return redirectForSslResult(
    await processSslCallback(tranId, cb.valId, cb.cardType),
    tranId,
    "cancel",
  );
};

export const handleSslIpn = async (body: unknown) => {
  const cb = extractCallback(body);
  const errors: FieldErrors = {};
  const tranId = requireString(cb.tranId, "tran_id", errors);
  const valId = requireString(cb.valId, "val_id", errors);
  assertValid(errors);

  const result = await processSslCallback(tranId!, valId!, cb.cardType);
  return {
    received: true,
    confirmed: result.kind === "settled" &&
      (result.result.kind === "confirmed" || result.result.kind === "already_paid"),
    provider: "sslcommerz" as const,
  };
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
  if (result.kind === "refund_pending") {
    return redirectToClient("fail", { reason: "validated_payment_refund_pending", tranId: order.tranId, orderId: String(order._id), provider: "stripe" });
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
    { $match: { status: "VALID", demoOnly: { $ne: true }, tranId: { $not: /^KH-SEED-/ } } },
    { $group: { _id: null, totalRevenue: { $sum: "$amount" }, totalTransactions: { $sum: 1 } } },
  ]);
  return {
    totalValidRevenue: agg?.totalRevenue ?? 0,
    validTransactions: agg?.totalTransactions ?? 0,
  };
};