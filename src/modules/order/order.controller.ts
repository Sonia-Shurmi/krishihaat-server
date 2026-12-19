import { asyncHandler } from "../../shared/middlewares/validateRequest.js";
import { unauthorized } from "../../shared/utils/AppError.js";
import { sendCreated, sendSuccess } from "../../shared/utils/response.js";
import * as orderService from "./order.service.js";

export const createOrder = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const order = await orderService.createOrder(req.body, req.currentUser);
  sendCreated(res, order, "Order created successfully");
});

export const getMyOrders = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const orders = await orderService.listMyOrders(req.currentUser);
  sendSuccess(res, orders);
});

export const getOrderById = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const order = await orderService.getOrderByIdForBuyer(String(req.params.id), req.currentUser);
  sendSuccess(res, order);
});

export const getOrderPaymentResult = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const data = await orderService.getOrderPaymentResult(String(req.params.id), req.currentUser);
  sendSuccess(res, data);
});
