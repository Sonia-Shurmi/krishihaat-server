import { CropModel } from "./crop.model.js";
import { BatchModel } from "../batch/batch.model.js";
import { CROP_CATEGORIES, type CropCategory } from "../../shared/types/index.js";
import { badRequest, conflict, notFound } from "../../shared/utils/AppError.js";
import { assertValid, optionalString, requireBoolean, requireEnum, requireString, type FieldErrors } from "../../shared/utils/validate.js";

const normalizeName = (name: string) => name.trim();

const parseCropPayload = (body: unknown, partial: boolean) => {
  const errors: FieldErrors = {};
  const data = (body ?? {}) as Record<string, unknown>;

  const name = partial
    ? optionalString(data.name, "name", errors, { max: 80 })
    : requireString(data.name, "name", errors, { min: 2, max: 80 });
  const category = partial
    ? (data.category === undefined ? undefined : requireEnum(data.category, "category", CROP_CATEGORIES, errors))
    : requireEnum(data.category, "category", CROP_CATEGORIES, errors);
  const image = optionalString(data.image, "image", errors, { max: 500 });
  const season = partial
    ? optionalString(data.season, "season", errors, { max: 60 })
    : requireString(data.season, "season", errors, { min: 2, max: 60 });
  const description = partial
    ? optionalString(data.description, "description", errors, { max: 1000 })
    : requireString(data.description, "description", errors, { min: 10, max: 1000 });
  const isActive = data.isActive === undefined ? undefined : requireBoolean(data.isActive, "isActive", errors);

  assertValid(errors);

  return {
    ...(name !== undefined ? { name: normalizeName(name) } : {}),
    ...(category !== undefined ? { category: category as CropCategory } : {}),
    ...(image !== undefined ? { image } : {}),
    ...(season !== undefined ? { season } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(isActive !== undefined ? { isActive } : {}),
  };
};

export const createCrop = async (body: unknown) => {
  const payload = parseCropPayload(body, false);
  const existing = await CropModel.findOne({ name: new RegExp(`^${escapeRegex(payload.name!)}$`, "i") }).lean();
  if (existing) throw conflict("A crop with this name already exists");

  return CropModel.create({
    ...payload,
    image: payload.image ?? "",
    isActive: payload.isActive ?? true,
  });
};

export const listCrops = async (query: Record<string, unknown>) => {
  const filter: Record<string, unknown> = {};

  if (query.category !== undefined) {
    const errors: FieldErrors = {};
    const category = requireEnum(query.category, "category", CROP_CATEGORIES, errors);
    assertValid(errors);
    filter.category = category;
  }

  // Public route can request only active crops; admin can omit this filter.
  if (query.active === "true") filter.isActive = true;
  if (query.active === "false") filter.isActive = false;

  return CropModel.find(filter).sort({ name: 1 }).lean();
};

export const getCropById = async (id: string) => {
  const crop = await CropModel.findById(id).lean();
  if (!crop) throw notFound("Crop not found");
  return crop;
};

export const updateCrop = async (id: string, body: unknown) => {
  const payload = parseCropPayload(body, true);
  if (Object.keys(payload).length === 0) throw badRequest("No valid fields provided for update");

  if (payload.name) {
    const existing = await CropModel.findOne({
      _id: { $ne: id },
      name: new RegExp(`^${escapeRegex(payload.name)}$`, "i"),
    }).lean();
    if (existing) throw conflict("A crop with this name already exists");
  }

  const crop = await CropModel.findByIdAndUpdate(id, { $set: payload }, { new: true, runValidators: true }).lean();
  if (!crop) throw notFound("Crop not found");

  // Keep copied crop info in sync for existing batches when admin renames/recategorizes.
  if (payload.name || payload.category) {
    await BatchModel.updateMany(
      { cropId: crop._id },
      {
        $set: {
          ...(payload.name ? { cropName: crop.name } : {}),
          ...(payload.category ? { category: crop.category } : {}),
        },
      },
    );
  }

  return crop;
};

export const deleteCrop = async (id: string) => {
  const crop = await CropModel.findById(id).lean();
  if (!crop) throw notFound("Crop not found");

  const usedByBatch = await BatchModel.exists({ cropId: crop._id });
  if (usedByBatch) {
    throw conflict("This crop is used by existing batches and cannot be deleted. Deactivate it instead.");
  }

  await CropModel.deleteOne({ _id: crop._id });
  return crop;
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
