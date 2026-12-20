import { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { mongooseConnection } from "../../config/database.js";
import { ORDER_STATUSES, PAYMENT_STATUSES } from "../../shared/types/index.js";

const orderSchema = new Schema(
  {
    batchId: { type: Schema.Types.ObjectId, ref: "Batch", required: true },
    batchTitle: { type: String, required: true, trim: true },
    cropName: { type: String, required: true, trim: true },
    image: { type: String, trim: true, default: "" },
    harvestDate: { type: Date, required: true },
    operatorEmail: { type: String, required: true, trim: true, lowercase: true },
    farmName: { type: String, required: true, trim: true },

    buyerName: { type: String, required: true, trim: true },
    buyerEmail: { type: String, required: true, trim: true, lowercase: true },
    buyerPhone: { type: String, required: true, trim: true },
    deliveryAddress: { type: String, required: true, trim: true },
    deliveryDistrict: { type: String, required: true, trim: true },

    quantityKg: { type: Number, required: true, min: 1 },
    pricePerKg: { type: Number, required: true, min: 1 },
    deliveryCharge: { type: Number, required: true, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },

    status: { type: String, required: true, enum: ORDER_STATUSES, default: "pending" },
    paymentStatus: { type: String, required: true, enum: PAYMENT_STATUSES, default: "unpaid" },
    tranId: { type: String, required: true, unique: true, trim: true },
    seedKey: { type: String, trim: true, select: false },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

orderSchema.index({ buyerEmail: 1, createdAt: -1 });
orderSchema.index({ operatorEmail: 1, createdAt: -1 });
orderSchema.index({ batchId: 1, createdAt: -1 });
orderSchema.index({ seedKey: 1 }, { unique: true, sparse: true, name: "order_seed_key_unique" });

export type Order = InferSchemaType<typeof orderSchema>;
export type OrderDocument = HydratedDocument<Order>;

export const OrderModel = mongooseConnection.model("Order", orderSchema, "orders");
