import { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { mongooseConnection } from "../../config/database.js";
import { CROP_CATEGORIES, BATCH_STATUSES } from "../../shared/types/index.js";

const batchSchema = new Schema(
  {
    cropId: { type: Schema.Types.ObjectId, ref: "Crop", required: true },
    cropName: { type: String, required: true, trim: true },
    category: { type: String, required: true, enum: CROP_CATEGORIES },
    title: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    image: { type: String, trim: true, default: "" },
    district: { type: String, required: true, trim: true },
    harvestDate: { type: Date, required: true },
    totalKg: { type: Number, required: true, min: 1 },
    availableKg: { type: Number, required: true, min: 0 },
    pricePerKg: { type: Number, required: true, min: 1 },
    minOrderKg: { type: Number, required: true, min: 1 },
    deliveryCharge: { type: Number, required: true, min: 0 },
    status: { type: String, required: true, enum: BATCH_STATUSES, default: "open" },
    operatorName: { type: String, required: true, trim: true },
    operatorEmail: { type: String, required: true, trim: true, lowercase: true },
    farmName: { type: String, required: true, trim: true },
    seedKey: { type: String, trim: true, select: false },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

batchSchema.index({ status: 1, harvestDate: 1, createdAt: -1 });
batchSchema.index({ operatorEmail: 1, createdAt: -1 });
batchSchema.index({ cropId: 1 });
batchSchema.index({ category: 1, district: 1, status: 1 });
batchSchema.index({ seedKey: 1 }, { unique: true, sparse: true, name: "batch_seed_key_unique" });

export type Batch = InferSchemaType<typeof batchSchema>;
export type BatchDocument = HydratedDocument<Batch>;

export const BatchModel = mongooseConnection.model("Batch", batchSchema, "batches");
