import { asyncHandler } from "../../shared/middlewares/validateRequest.js";
import { sendCreated, sendSuccess } from "../../shared/utils/response.js";
import { requireObjectIdString, assertValid, type FieldErrors } from "../../shared/utils/validate.js";
import * as cropService from "./crop.service.js";

const parseId = (value: unknown) => {
  const errors: FieldErrors = {};
  const id = requireObjectIdString(typeof value === "string" ? value : "", "id", errors);
  assertValid(errors);
  return id!;
};

export const createCrop = asyncHandler(async (req, res) => {
  const crop = await cropService.createCrop(req.body);
  sendCreated(res, crop, "Crop created successfully");
});

export const getCrops = asyncHandler(async (req, res) => {
  const crops = await cropService.listCrops(req.query as Record<string, unknown>);
  sendSuccess(res, crops);
});

export const getActiveCrops = asyncHandler(async (req, res) => {
  const crops = await cropService.listCrops({ ...req.query, active: "true" } as Record<string, unknown>);
  sendSuccess(res, crops);
});

export const getCropById = asyncHandler(async (req, res) => {
  const crop = await cropService.getCropById(parseId(req.params.id));
  sendSuccess(res, crop);
});

export const updateCrop = asyncHandler(async (req, res) => {
  const crop = await cropService.updateCrop(parseId(req.params.id), req.body);
  sendSuccess(res, crop, "Crop updated successfully");
});

export const deleteCrop = asyncHandler(async (req, res) => {
  const crop = await cropService.deleteCrop(parseId(req.params.id));
  sendSuccess(res, crop, "Crop deleted successfully");
});
