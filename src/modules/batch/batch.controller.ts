import { asyncHandler } from "../../shared/middlewares/validateRequest.js";
import { unauthorized } from "../../shared/utils/AppError.js";
import { sendCreated, sendPaginated, sendSuccess } from "../../shared/utils/response.js";
import { assertValid, requireObjectIdString, type FieldErrors } from "../../shared/utils/validate.js";
import * as batchService from "./batch.service.js";

const parseId = (value: unknown) => {
  const errors: FieldErrors = {};
  const id = requireObjectIdString(typeof value === "string" ? value : "", "id", errors);
  assertValid(errors);
  return id!;
};

export const createBatch = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const batch = await batchService.createBatch(req.body, req.currentUser);
  sendCreated(res, batch, "Batch created successfully");
});

export const getBatches = asyncHandler(async (req, res) => {
  const result = await batchService.listPublicBatches(req.query as Record<string, unknown>);
  sendPaginated(res, result);
});

export const getBatchById = asyncHandler(async (req, res) => {
  const batch = await batchService.getPublicBatchById(parseId(req.params.id));
  sendSuccess(res, batch);
});

export const getMyBatches = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const batches = await batchService.listMyBatches(req.currentUser);
  sendSuccess(res, batches);
});

export const updateBatch = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const batch = await batchService.updateBatch(parseId(req.params.id), req.body, req.currentUser);
  sendSuccess(res, batch, "Batch updated successfully");
});

export const updateBatchStatus = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const batch = await batchService.updateBatchStatus(parseId(req.params.id), req.body, req.currentUser);
  sendSuccess(res, batch, "Batch status updated successfully");
});

export const deleteBatch = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const batch = await batchService.deleteBatch(parseId(req.params.id), req.currentUser);
  sendSuccess(res, batch, "Batch deleted successfully");
});

export const getBatchOrders = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const data = await batchService.getBatchOrdersForOperator(parseId(req.params.id), req.currentUser);
  sendSuccess(res, data);
});

export const getAdminBatches = asyncHandler(async (req, res) => {
  const batches = await batchService.listAllBatchesForAdmin(req.query as Record<string, unknown>);
  sendSuccess(res, batches);
});
