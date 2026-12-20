import { randomUUID } from "node:crypto";
import { BatchModel } from "../batch/batch.model.js";
import { OrderModel } from "./order.model.js";
import { PaymentModel } from "../payment/payment.model.js";
import { UserModel } from "../../models/user.model.js";
import { BANGLADESH_DISTRICTS } from "../../shared/constants/index.js";
import { badRequest, forbidden, notFound } from "../../shared/utils/AppError.js";
import { isBeforeBangladeshToday } from "../../shared/utils/date.js";
import {
  assertValid,
  requireEnum,
  requireNumber,
  requireObjectIdString,
  requireString,
  type FieldErrors,
} from "../../shared/utils/validate.js";
import type { CurrentUser } from "../../types/express.js";

const makeTranId = () => `KH-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;

const parseCreateOrderPayload = (body: unknown) => {
  const errors: FieldErrors = {};
  const data = (body ?? {}) as Record<string, unknown>;

  const batchId = requireObjectIdString(data.batchId, "batchId", errors);
  const quantityKg = requireNumber(data.quantityKg, "quantityKg", errors, { min: 1, integer: true });
  const buyerPhone = requireString(data.buyerPhone, "buyerPhone", errors, { min: 6, max: 30 });
  const deliveryAddress = requireString(data.deliveryAddress, "deliveryAddress", errors, { min: 5, max: 300 });
  const deliveryDistrict = requireEnum(data.deliveryDistrict, "deliveryDistrict", BANGLADESH_DISTRICTS, errors);

  assertValid(errors);
  return {
    batchId: batchId!,
    quantityKg: quantityKg!,
    buyerPhone: buyerPhone!,
    deliveryAddress: deliveryAddress!,
    deliveryDistrict: deliveryDistrict!,
  };
};

export const createOrder = async (body: unknown, buyer: CurrentUser) => {
  const payload = parseCreateOrderPayload(body);

  const [batch, buyerRecord] = await Promise.all([
    BatchModel.findById(payload.batchId).lean(),
    UserModel.findOne({ email: buyer.email.toLowerCase() }).lean() as Promise<{ name?: unknown; phone?: unknown } | null>,
  ]);

  if (!batch) throw notFound("Batch not found");
  if (batch.status !== "open") throw badRequest("Orders are allowed only for open batches");
  if (isBeforeBangladeshToday(batch.harvestDate)) {
    throw badRequest("This batch harvest date has already passed");
  }
  if (payload.quantityKg < batch.minOrderKg) throw badRequest(`Minimum order is ${batch.minOrderKg} kg`);
  if (payload.quantityKg > batch.availableKg) throw badRequest("Requested quantity exceeds available stock");

  // Prevent duplicate pending-unpaid order for same buyer+batch+quantity in a short window? keep simple: block if an unpaid pending exists.
  const existingPending = await OrderModel.findOne({
    batchId: batch._id,
    buyerEmail: buyer.email.toLowerCase(),
    status: "pending",
    paymentStatus: "unpaid",
  }).lean();
  if (existingPending) {
    throw badRequest("You already have a pending unpaid order for this batch. Please complete or wait for it to expire.");
  }

  const buyerName = typeof buyerRecord?.name === "string" && buyerRecord.name.trim() ? buyerRecord.name.trim() : buyer.email;
  const totalAmount = payload.quantityKg * batch.pricePerKg + batch.deliveryCharge;
  const tranId = makeTranId();

  const order = await OrderModel.create({
    batchId: batch._id,
    batchTitle: batch.title,
    cropName: batch.cropName,
    image: batch.image || "",
    harvestDate: batch.harvestDate,
    operatorEmail: batch.operatorEmail,
    farmName: batch.farmName,
    buyerName,
    buyerEmail: buyer.email.toLowerCase(),
    buyerPhone: payload.buyerPhone,
    deliveryAddress: payload.deliveryAddress,
    deliveryDistrict: payload.deliveryDistrict,
    quantityKg: payload.quantityKg,
    pricePerKg: batch.pricePerKg,
    deliveryCharge: batch.deliveryCharge,
    totalAmount,
    status: "pending",
    paymentStatus: "unpaid",
    tranId,
  });

  return order.toObject();
};

export const listMyOrders = async (buyer: CurrentUser) => {
  return OrderModel.find({ buyerEmail: buyer.email.toLowerCase() }).sort({ createdAt: -1 }).lean();
};

export const getOrderByIdForBuyer = async (id: string, buyer: CurrentUser) => {
  const errors: FieldErrors = {};
  const orderId = requireObjectIdString(id, "id", errors);
  assertValid(errors);
  const order = await OrderModel.findById(orderId).lean();
  if (!order) throw notFound("Order not found");
  if (order.buyerEmail.toLowerCase() !== buyer.email.toLowerCase()) throw forbidden("You can only access your own orders");
  return order;
};

export const getOrderPaymentResult = async (id: string, buyer: CurrentUser) => {
  const order = await getOrderByIdForBuyer(id, buyer);
  const payment = await PaymentModel.findOne({ orderId: order._id }).sort({ createdAt: -1 }).lean();
  return { order, payment };
};
