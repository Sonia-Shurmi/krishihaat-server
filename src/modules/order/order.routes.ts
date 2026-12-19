import { Router } from "express";
import { verifyToken, verifyUser } from "../../middlewares/auth.middleware.js";
import * as orderController from "./order.controller.js";

export const orderRoutes = Router();

orderRoutes.post("/", verifyToken, verifyUser, orderController.createOrder);
orderRoutes.get("/my", verifyToken, verifyUser, orderController.getMyOrders);
orderRoutes.get("/:id/payment-result", verifyToken, verifyUser, orderController.getOrderPaymentResult);
orderRoutes.get("/:id", verifyToken, verifyUser, orderController.getOrderById);
