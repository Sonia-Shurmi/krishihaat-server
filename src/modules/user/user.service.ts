import { UserModel } from "../../models/user.model.js";
import { BatchModel } from "../batch/batch.model.js";
import { OrderModel } from "../order/order.model.js";
import { realPaidOrdersFilterForBuyer } from "../order/seed-order-financials.js";
import { PaymentModel } from "../payment/payment.model.js";
import { badRequest, forbidden, notFound } from "../../shared/utils/AppError.js";
import { assertValid, optionalString, requireObjectIdString, requireString, type FieldErrors } from "../../shared/utils/validate.js";
import type { CurrentUser } from "../../types/express.js";
import { resolveOperatorVerificationUpdate } from "./operator-verification.js";

const safeUser = (user: any) => ({
  id: String(user._id),
  name: user.name ?? "",
  email: user.email ?? "",
  image: user.image ?? "",
  role: user.role ?? "user",
  phone: user.phone ?? "",
  district: user.district ?? "",
  address: user.address ?? "",
  farmName: user.farmName ?? "",
  isVerified: user.isVerified === true,
  ...(user.role === "operator"
    ? {
        verificationStatus:
          user.isVerified === true
            ? "approved"
            : user.verificationStatus === "rejected"
              ? "rejected"
              : "pending",
      }
    : {}),
  createdAt: user.createdAt ?? null,
});

export const getMe = async (current: CurrentUser) => {
  const user = await UserModel.findOne({ email: current.email.toLowerCase() }).lean();
  if (!user) throw notFound("User not found");
  return safeUser(user);
};

export const updateMe = async (body: unknown, current: CurrentUser) => {
  const errors: FieldErrors = {};
  const data = (body ?? {}) as Record<string, unknown>;

  // Read-only fields must never be changed through this endpoint.
  if ("email" in data || "role" in data || "isVerified" in data || "accountType" in data) {
    throw badRequest("Email, role, and verification status cannot be changed");
  }

  const name = data.name === undefined ? undefined : requireString(data.name, "name", errors, { min: 2, max: 80 });
  const image = data.image === undefined ? undefined : (optionalString(data.image, "image", errors, { max: 500 }) ?? "");
  const phone = data.phone === undefined ? undefined : (optionalString(data.phone, "phone", errors, { max: 30 }) ?? "");
  const district = data.district === undefined ? undefined : (optionalString(data.district, "district", errors, { max: 60 }) ?? "");
  const address = data.address === undefined ? undefined : (optionalString(data.address, "address", errors, { max: 300 }) ?? "");
  const farmName = data.farmName === undefined ? undefined : (optionalString(data.farmName, "farmName", errors, { max: 120 }) ?? "");

  if (farmName !== undefined && current.role !== "operator") {
    throw forbidden("Only operators can update farm name");
  }

  assertValid(errors);
  const $set: Record<string, unknown> = {};
  if (name !== undefined) $set.name = name;
  if (image !== undefined) $set.image = image;
  if (phone !== undefined) $set.phone = phone;
  if (district !== undefined) $set.district = district;
  if (address !== undefined) $set.address = address;
  if (farmName !== undefined) $set.farmName = farmName;

  if (Object.keys($set).length === 0) throw badRequest("No valid fields provided for update");

  const updated = await UserModel.findOneAndUpdate(
    { email: current.email.toLowerCase() },
    { $set },
    { new: true },
  ).lean();

  if (!updated) throw notFound("User not found");
  return safeUser(updated);
};

export const listUsersForAdmin = async (query: Record<string, unknown>) => {
  const filter: Record<string, unknown> = {};
  if (typeof query.role === "string" && query.role.trim()) {
    const role = query.role.trim();
    if (!["user", "operator", "admin"].includes(role)) throw badRequest("Invalid role filter");
    filter.role = role;
  }

  const users = await UserModel.find(filter).sort({ createdAt: -1 }).lean();
  return users.map(safeUser);
};

export const setOperatorVerification = async (userId: string, body: unknown) => {
  const errors: FieldErrors = {};
  const id = requireObjectIdString(userId, "id", errors);
  assertValid(errors);
  const verificationUpdate = resolveOperatorVerificationUpdate(body);
  if (!verificationUpdate) {
    throw badRequest("Verification status must be pending, approved, or rejected");
  }

  const user = await UserModel.findById(id).lean();
  if (!user) throw notFound("User not found");
  if (user.role !== "operator") throw badRequest("Only operator accounts can be reviewed");

  const updated = await UserModel.findByIdAndUpdate(
    id,
    { $set: verificationUpdate },
    { new: true },
  ).lean();
  if (!updated) throw notFound("User not found");
  return safeUser(updated);
};

export const getAdminOverview = async () => {
  // Every headline number comes from an aggregation pipeline, as the assignment requires.
  const [totalUsersAgg, totalOperatorsAgg, pendingOperatorsAgg, totalBatchesAgg, revenueAgg, batchStatusAgg, cropCategoryAgg] = await Promise.all([
    UserModel.aggregate([{ $group: { _id: null, count: { $sum: 1 } } }]),
    UserModel.aggregate([
      { $match: { role: "operator" } },
      { $group: { _id: null, count: { $sum: 1 } } },
    ]),
    UserModel.aggregate([
      { $match: { role: "operator", isVerified: { $ne: true }, verificationStatus: { $ne: "rejected" } } },
      { $group: { _id: null, count: { $sum: 1 } } },
    ]),
    BatchModel.aggregate([{ $group: { _id: null, count: { $sum: 1 } } }]),
    PaymentModel.aggregate([
      { $match: { status: "VALID", demoOnly: { $ne: true }, tranId: { $not: /^KH-SEED-/ } } },
      { $group: { _id: null, totalRevenue: { $sum: "$amount" }, totalTransactions: { $sum: 1 } } },
    ]),
    BatchModel.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    BatchModel.aggregate([{ $group: { _id: "$category", count: { $sum: 1 } } }]),
  ]);

  return {
    totalUsers: totalUsersAgg[0]?.count ?? 0,
    totalOperators: totalOperatorsAgg[0]?.count ?? 0,
    pendingOperatorVerifications: pendingOperatorsAgg[0]?.count ?? 0,
    totalBatches: totalBatchesAgg[0]?.count ?? 0,
    totalRevenue: revenueAgg[0]?.totalRevenue ?? 0,
    validTransactions: revenueAgg[0]?.totalTransactions ?? 0,
    charts: {
      batchesByStatus: batchStatusAgg.map((x) => ({ status: x._id, count: x.count })),
      batchesByCategory: cropCategoryAgg.map((x) => ({ category: x._id, count: x.count })),
    },
  };
};

export const getOperatorOverview = async (operator: CurrentUser) => {
  const email = operator.email.toLowerCase();
  const [totalBatchesAgg, openBatchesAgg, soldAgg, revenueAgg] = await Promise.all([
    BatchModel.aggregate([
      { $match: { operatorEmail: email } },
      { $group: { _id: null, count: { $sum: 1 } } },
    ]),
    BatchModel.aggregate([
      { $match: { operatorEmail: email, status: "open" } },
      { $group: { _id: null, count: { $sum: 1 } } },
    ]),
    OrderModel.aggregate([
      { $match: { operatorEmail: email, paymentStatus: "paid", status: { $nin: ["failed", "cancelled"] } } },
      { $group: { _id: null, totalKgSold: { $sum: "$quantityKg" } } },
    ]),
    PaymentModel.aggregate([
      { $match: { operatorEmail: email, status: "VALID", demoOnly: { $ne: true }, tranId: { $not: /^KH-SEED-/ } } },
      { $group: { _id: null, totalRevenue: { $sum: "$amount" } } },
    ]),
  ]);

  return {
    totalBatches: totalBatchesAgg[0]?.count ?? 0,
    openBatches: openBatchesAgg[0]?.count ?? 0,
    totalKgSold: soldAgg[0]?.totalKgSold ?? 0,
    totalRevenue: revenueAgg[0]?.totalRevenue ?? 0,
    isVerified: operator.isVerified,
  };
};

export const getBuyerOverview = async (buyer: CurrentUser) => {
  const email = buyer.email.toLowerCase();
  const [totalOrdersAgg, activeOrdersAgg, quantityAgg, spendingAgg] = await Promise.all([
    OrderModel.aggregate([
      { $match: { buyerEmail: email } },
      { $group: { _id: null, count: { $sum: 1 } } },
    ]),
    OrderModel.aggregate([
      { $match: { buyerEmail: email, status: { $in: ["confirmed", "dispatched"] } } },
      { $group: { _id: null, count: { $sum: 1 } } },
    ]),
    OrderModel.aggregate([
      { $match: { buyerEmail: email, paymentStatus: "paid" } },
      { $group: { _id: null, totalKgPurchased: { $sum: "$quantityKg" } } },
    ]),
    OrderModel.aggregate([
      { $match: realPaidOrdersFilterForBuyer(email) },
      { $group: { _id: null, totalSpent: { $sum: "$totalAmount" } } },
    ]),
  ]);

  return {
    totalOrders: totalOrdersAgg[0]?.count ?? 0,
    activeOrders: activeOrdersAgg[0]?.count ?? 0,
    totalKgPurchased: quantityAgg[0]?.totalKgPurchased ?? 0,
    totalSpent: spendingAgg[0]?.totalSpent ?? 0,
  };
};
