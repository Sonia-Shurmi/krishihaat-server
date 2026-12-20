import { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { mongooseConnection } from "../../config/database.js";
import { CROP_CATEGORIES } from "../../shared/types/index.js";

const cropSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    category: { type: String, required: true, enum: CROP_CATEGORIES },
    image: { type: String, trim: true, default: "" },
    season: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true },
    seedKey: { type: String, trim: true, select: false },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

cropSchema.index({ category: 1, isActive: 1 });
cropSchema.index({ seedKey: 1 }, { unique: true, sparse: true, name: "crop_seed_key_unique" });

export type Crop = InferSchemaType<typeof cropSchema>;
export type CropDocument = HydratedDocument<Crop>;

export const CropModel = mongooseConnection.model("Crop", cropSchema, "crops");
