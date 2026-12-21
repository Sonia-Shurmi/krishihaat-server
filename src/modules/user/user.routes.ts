import { Router } from "express";
import {
  verifyAdmin,
  verifyAuthenticatedUser,
  verifyOperatorAccount,
  verifyToken,
  verifyUser,
} from "../../middlewares/auth.middleware.js";
import * as userController from "./user.controller.js";
import * as batchController from "../batch/batch.controller.js";
import * as paymentController from "../payment/payment.controller.js";

export const userRoutes = Router();

// Shared profile (any authenticated role)
userRoutes.get("/me", verifyToken, verifyAuthenticatedUser, userController.getMe);
userRoutes.patch("/me", verifyToken, verifyAuthenticatedUser, userController.updateMe);

// Buyer dashboard overview
userRoutes.get("/dashboard/buyer", verifyToken, verifyUser, userController.getBuyerOverview);

// Operator dashboard overview (role-only; unverified operators can see status)
userRoutes.get("/dashboard/operator", verifyToken, verifyOperatorAccount, userController.getOperatorOverview);

// Admin
userRoutes.get("/admin/overview", verifyToken, verifyAdmin, userController.getAdminOverview);
userRoutes.get("/", verifyToken, verifyAdmin, userController.getAdminUsers);
userRoutes.patch("/:id/verification", verifyToken, verifyAdmin, userController.verifyOperator);

// Assignment-name aliases (keep existing routes; these are additive for compatibility)
export const adminAliasRoutes = Router();
adminAliasRoutes.get("/stats", verifyToken, verifyAdmin, userController.getAdminOverview);
adminAliasRoutes.get("/users", verifyToken, verifyAdmin, userController.getAdminUsers);
adminAliasRoutes.patch("/users/:id/verify", verifyToken, verifyAdmin, userController.verifyOperator);
adminAliasRoutes.get("/batches", verifyToken, verifyAdmin, batchController.getAdminBatches);
adminAliasRoutes.get("/payments", verifyToken, verifyAdmin, paymentController.getAdminPayments);

export const operatorAliasRoutes = Router();
operatorAliasRoutes.get("/stats", verifyToken, verifyOperatorAccount, userController.getOperatorOverview);
