import { asyncHandler } from "../../shared/middlewares/validateRequest.js";
import { unauthorized } from "../../shared/utils/AppError.js";
import { sendSuccess } from "../../shared/utils/response.js";
import * as userService from "./user.service.js";

export const getMe = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const user = await userService.getMe(req.currentUser);
  sendSuccess(res, user);
});

export const updateMe = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const user = await userService.updateMe(req.body, req.currentUser);
  sendSuccess(res, user, "Profile updated successfully");
});

export const getAdminUsers = asyncHandler(async (req, res) => {
  const users = await userService.listUsersForAdmin(req.query as Record<string, unknown>);
  sendSuccess(res, users);
});

export const verifyOperator = asyncHandler(async (req, res) => {
  const user = await userService.setOperatorVerification(String(req.params.id), req.body);
  sendSuccess(res, user, "Operator verification updated");
});

export const getAdminOverview = asyncHandler(async (_req, res) => {
  const data = await userService.getAdminOverview();
  sendSuccess(res, data);
});

export const getOperatorOverview = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const data = await userService.getOperatorOverview(req.currentUser);
  sendSuccess(res, data);
});

export const getBuyerOverview = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const data = await userService.getBuyerOverview(req.currentUser);
  sendSuccess(res, data);
});
