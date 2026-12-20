import { Types } from "mongoose";
import { BatchModel } from "./batch.model.js";
import { CropModel } from "../crop/crop.model.js";
import { OrderModel } from "../order/order.model.js";
import { sumRealPaidOrderRevenue } from "../order/seed-order-financials.js";
import { BANGLADESH_DISTRICTS, DEFAULT_LIMIT, DEFAULT_PAGE, MAX_LIMIT } from "../../shared/constants/index.js";
import { BATCH_STATUSES, type BatchStatus } from "../../shared/types/index.js";
import { badRequest, conflict, forbidden, notFound } from "../../shared/utils/AppError.js";
import { isBeforeBangladeshToday } from "../../shared/utils/date.js";
import {
  assertValid,
  optionalString,
  parsePagination,
  requireDate,
  requireEnum,
  requireNumber,
  requireObjectIdString,
  requireString,
  type FieldErrors,
} from "../../shared/utils/validate.js";
import type { CurrentUser } from "../../types/express.js";

const VALID_TRANSITIONS: Record<BatchStatus, BatchStatus[]> = {
  open: ["dispatched", "cancelled"],
  dispatched: ["delivered"],
  delivered: [],
  cancelled: [],
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getOwnedBatch = async (id: string, operator: CurrentUser) => {
  const batch = await BatchModel.findById(id);
  if (!batch) throw notFound("Batch not found");
  if (batch.operatorEmail.toLowerCase() !== operator.email.toLowerCase()) {
    throw forbidden("You can only manage your own batches");
  }
  return batch;
};

const parseCreatePayload = (body: unknown) => {
  const errors: FieldErrors = {};
  const data = (body ?? {}) as Record<string, unknown>;

  const cropId = requireObjectIdString(data.cropId, "cropId", errors);
  const title = requireString(data.title, "title", errors, { min: 4, max: 120 });
  const description = requireString(data.description, "description", errors, { min: 10, max: 2000 });
  const image = optionalString(data.image, "image", errors, { max: 500 });
  const district = requireEnum(data.district, "district", BANGLADESH_DISTRICTS, errors);
  const harvestDate = requireDate(data.harvestDate, "harvestDate", errors);
  const totalKg = requireNumber(data.totalKg, "totalKg", errors, { min: 1, integer: true });
  const pricePerKg = requireNumber(data.pricePerKg, "pricePerKg", errors, { min: 1 });
  const minOrderKg = requireNumber(data.minOrderKg, "minOrderKg", errors, { min: 1, integer: true });
  const deliveryCharge = requireNumber(data.deliveryCharge, "deliveryCharge", errors, { min: 0 });

  if (harvestDate) {
    if (isBeforeBangladeshToday(harvestDate)) {
      errors.harvestDate = ["harvestDate must be today or a future date"];
    }
  }

  if (totalKg !== undefined && minOrderKg !== undefined && minOrderKg > totalKg) {
    errors.minOrderKg = ["minOrderKg cannot be greater than totalKg"];
  }

  assertValid(errors);

  return {
    cropId: cropId!,
    title: title!,
    description: description!,
    image: image ?? "",
    district: district!,
    harvestDate: harvestDate!,
    totalKg: totalKg!,
    pricePerKg: pricePerKg!,
    minOrderKg: minOrderKg!,
    deliveryCharge: deliveryCharge!,
  };
};

const parseUpdatePayload = (body: unknown) => {
  const errors: FieldErrors = {};
  const data = (body ?? {}) as Record<string, unknown>;
  const payload: Record<string, unknown> = {};

  if ("cropId" in data) {
    payload.cropId = requireObjectIdString(data.cropId, "cropId", errors);
  }
  if ("title" in data) payload.title = requireString(data.title, "title", errors, { min: 4, max: 120 });
  if ("description" in data) payload.description = requireString(data.description, "description", errors, { min: 10, max: 2000 });
  if ("image" in data) payload.image = optionalString(data.image, "image", errors, { max: 500 }) ?? "";
  if ("district" in data) payload.district = requireEnum(data.district, "district", BANGLADESH_DISTRICTS, errors);
  if ("harvestDate" in data) {
    const harvestDate = requireDate(data.harvestDate, "harvestDate", errors);
    if (harvestDate) {
      if (isBeforeBangladeshToday(harvestDate)) {
        errors.harvestDate = ["harvestDate must be today or a future date"];
      }
      payload.harvestDate = harvestDate;
    }
  }
  if ("totalKg" in data) payload.totalKg = requireNumber(data.totalKg, "totalKg", errors, { min: 1, integer: true });
  if ("pricePerKg" in data) payload.pricePerKg = requireNumber(data.pricePerKg, "pricePerKg", errors, { min: 1 });
  if ("minOrderKg" in data) payload.minOrderKg = requireNumber(data.minOrderKg, "minOrderKg", errors, { min: 1, integer: true });
  if ("deliveryCharge" in data) payload.deliveryCharge = requireNumber(data.deliveryCharge, "deliveryCharge", errors, { min: 0 });

  assertValid(errors);
  if (Object.keys(payload).length === 0) throw badRequest("No valid fields provided for update");
  return payload;
};

export const createBatch = async (body: unknown, operator: CurrentUser) => {
  const payload = parseCreatePayload(body);
  const crop = await CropModel.findById(payload.cropId).lean();
  if (!crop) throw notFound("Crop not found");
  if (!crop.isActive) throw badRequest("Only active crops can be used for new batches");

  const operatorRecord = await (await import("../../models/user.model.js")).UserModel.findOne({ email: operator.email.toLowerCase() }).lean() as
    | { name?: unknown; farmName?: unknown }
    | null;
  const farmName = typeof operatorRecord?.farmName === "string" && operatorRecord.farmName.trim()
    ? operatorRecord.farmName.trim()
    : "KrishiHaat Farm";
  const operatorName = typeof operatorRecord?.name === "string" && operatorRecord.name.trim()
    ? operatorRecord.name.trim()
    : operator.email;

  return BatchModel.create({
    cropId: crop._id,
    cropName: crop.name,
    category: crop.category,
    title: payload.title,
    description: payload.description,
    image: payload.image || crop.image || "",
    district: payload.district,
    harvestDate: payload.harvestDate,
    totalKg: payload.totalKg,
    availableKg: payload.totalKg,
    pricePerKg: payload.pricePerKg,
    minOrderKg: payload.minOrderKg,
    deliveryCharge: payload.deliveryCharge,
    status: "open",
    operatorName,
    operatorEmail: operator.email.toLowerCase(),
    farmName,
  });
};

export const listPublicBatches = async (query: Record<string, unknown>) => {
  const { page: requestedPage, limit } = parsePagination(query, { page: DEFAULT_PAGE, limit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });
  const filter: Record<string, unknown> = { status: "open" };
  const errors: FieldErrors = {};

  const search = optionalString(query.search, "search", errors, { max: 80 });
  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ title: rx }, { cropName: rx }];
  }

  if (query.category !== undefined && query.category !== "") {
    filter.category = requireEnum(query.category, "category", (await import("../../shared/types/index.js")).CROP_CATEGORIES, errors);
  }
  if (query.district !== undefined && query.district !== "") {
    filter.district = requireEnum(query.district, "district", BANGLADESH_DISTRICTS, errors);
  }
  if (query.availableOnly !== undefined && query.availableOnly !== "") {
    const availableOnly = requireEnum(query.availableOnly, "availableOnly", ["true", "false"], errors);
    if (availableOnly === "true") filter.availableKg = { $gt: 0 };
  }
  assertValid(errors);

  const sortValue = typeof query.sort === "string" ? query.sort : "newest";
  const sort: Record<string, 1 | -1> =
    sortValue === "price-asc" ? { pricePerKg: 1, createdAt: -1 }
    : sortValue === "price-desc" ? { pricePerKg: -1, createdAt: -1 }
    : sortValue === "harvest-soonest" ? { harvestDate: 1, createdAt: -1 }
    : { createdAt: -1 };

  const total = await BatchModel.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(requestedPage, totalPages);
  const items = await BatchModel.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean();

  return {
    items,
    total,
    page,
    totalPages,
    limit,
  };
};

export const getPublicBatchById = async (id: string) => {
  const batch = await BatchModel.findById(id).lean();
  if (!batch) throw notFound("Batch not found");
  return batch;
};

export const listMyBatches = async (operator: CurrentUser) => {
  return BatchModel.find({ operatorEmail: operator.email.toLowerCase() }).sort({ createdAt: -1 }).lean();
};

export const listAllBatchesForAdmin = async (query: Record<string, unknown>) => {
  const filter: Record<string, unknown> = {};
  if (typeof query.status === "string" && query.status.trim()) {
    const errors: FieldErrors = {};
    filter.status = requireEnum(query.status, "status", BATCH_STATUSES, errors);
    assertValid(errors);
  }
  return BatchModel.find(filter).sort({ createdAt: -1 }).lean();
};

export const updateBatch = async (id: string, body: unknown, operator: CurrentUser) => {
  const batch = await getOwnedBatch(id, operator);
  if (batch.status !== "open") throw badRequest("Only open batches can be edited");

  const payload = parseUpdatePayload(body);
  const committedOrders = await OrderModel.countDocuments({
    batchId: batch._id,
    $or: [{ paymentStatus: "paid" }, { status: { $in: ["pending", "confirmed", "dispatched", "delivered"] } }],
  });

  if (payload.cropId) {
    const crop = await CropModel.findById(String(payload.cropId)).lean();
    if (!crop) throw notFound("Crop not found");
    if (!crop.isActive) throw badRequest("Only active crops can be used");
    batch.cropId = crop._id;
    batch.cropName = crop.name;
    batch.category = crop.category;
    if (!payload.image && !batch.image) batch.image = crop.image || "";
  }

  if (payload.title !== undefined) batch.title = String(payload.title);
  if (payload.description !== undefined) batch.description = String(payload.description);
  if (payload.image !== undefined) batch.image = String(payload.image);
  if (payload.district !== undefined) batch.district = String(payload.district);
  if (payload.harvestDate !== undefined) batch.harvestDate = payload.harvestDate as Date;
  if (payload.pricePerKg !== undefined) batch.pricePerKg = Number(payload.pricePerKg);
  if (payload.deliveryCharge !== undefined) batch.deliveryCharge = Number(payload.deliveryCharge);

  const nextTotalKg = payload.totalKg !== undefined ? Number(payload.totalKg) : batch.totalKg;
  const nextMinOrderKg = payload.minOrderKg !== undefined ? Number(payload.minOrderKg) : batch.minOrderKg;
  const soldKg = batch.totalKg - batch.availableKg;

  if (nextTotalKg < soldKg) {
    throw badRequest(`totalKg cannot be lower than already sold quantity (${soldKg} kg)`);
  }
  if (nextMinOrderKg > nextTotalKg) {
    throw badRequest("minOrderKg cannot be greater than totalKg");
  }
  if (committedOrders > 0 && payload.totalKg !== undefined && nextTotalKg !== batch.totalKg && nextTotalKg < batch.totalKg) {
    // reduction already bounded by soldKg; no extra action
  }

  if (payload.totalKg !== undefined) {
    batch.availableKg = nextTotalKg - soldKg;
    batch.totalKg = nextTotalKg;
  }
  if (payload.minOrderKg !== undefined) batch.minOrderKg = nextMinOrderKg;

  await batch.save();
  return batch.toObject();
};

export const updateBatchStatus = async (id: string, body: unknown, operator: CurrentUser) => {
  const errors: FieldErrors = {};
  const data = (body ?? {}) as Record<string, unknown>;
  const status = requireEnum(data.status, "status", BATCH_STATUSES, errors);
  assertValid(errors);

  const batch = await getOwnedBatch(id, operator);
  const next = status as BatchStatus;
  if (batch.status === next) return batch.toObject();

  const allowed = VALID_TRANSITIONS[batch.status as BatchStatus];
  if (!allowed.includes(next)) {
    throw badRequest(`Invalid status transition from ${batch.status} to ${next}`);
  }

  batch.status = next;
  await batch.save();

  if (next === "dispatched") {
    await OrderModel.updateMany({ batchId: batch._id, status: "confirmed" }, { $set: { status: "dispatched" } });
  }
  if (next === "delivered") {
    await OrderModel.updateMany({ batchId: batch._id, status: "dispatched" }, { $set: { status: "delivered" } });
  }
  if (next === "cancelled") {
    await OrderModel.updateMany(
      { batchId: batch._id, status: "confirmed" },
      { $set: { status: "cancelled", paymentStatus: "refund_pending" } },
    );
  }

  return batch.toObject();
};

export const deleteBatch = async (id: string, operator: CurrentUser) => {
  const batch = await getOwnedBatch(id, operator);

  const confirmedOrder = await OrderModel.exists({
    batchId: batch._id,
    $or: [{ paymentStatus: "paid" }, { status: { $in: ["confirmed", "dispatched", "delivered"] } }],
  });
  if (confirmedOrder) {
    throw conflict("This batch has confirmed/paid orders and cannot be deleted");
  }

  await BatchModel.deleteOne({ _id: batch._id });
  return batch.toObject();
};

export const getBatchOrdersForOperator = async (id: string, operator: CurrentUser) => {
  const batch = await getOwnedBatch(id, operator);
  const orders = await OrderModel.find({ batchId: batch._id }).sort({ createdAt: -1 }).lean();

  const totalKgSold = orders
    .filter((o) => o.paymentStatus === "paid" && !["failed", "cancelled"].includes(o.status))
    .reduce((sum, o) => sum + o.quantityKg, 0);
  const revenue = sumRealPaidOrderRevenue(orders);

  return {
    batch,
    orders,
    summary: {
      totalOrders: orders.length,
      totalKgSold,
      kgLeft: batch.availableKg,
      revenue,
    },
  };
};
