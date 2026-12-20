import { Router } from "express";
import {
  verifyAdmin,
  verifyAuthenticatedUser,
  verifyOperatorAccount,
  verifyToken,
  verifyUser,
} from "../../middlewares/auth.middleware.js";
import * as userController from "./user.controller.js";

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
