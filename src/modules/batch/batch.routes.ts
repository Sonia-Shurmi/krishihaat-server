import { Router } from "express";
import { verifyAdmin, verifyOperatorAccount, verifyToken, verifyVerifiedOperator } from "../../middlewares/auth.middleware.js";
import * as batchController from "./batch.controller.js";

export const batchRoutes = Router();

// Public
batchRoutes.get("/", batchController.getBatches);

// Admin
batchRoutes.get("/admin/all", verifyToken, verifyAdmin, batchController.getAdminBatches);

// Operator (role-only access allowed for read routes; verification required for mutations)
batchRoutes.get("/mine", verifyToken, verifyOperatorAccount, batchController.getMyBatches);
batchRoutes.get("/:id/orders", verifyToken, verifyOperatorAccount, batchController.getBatchOrders);
batchRoutes.post("/", verifyToken, verifyVerifiedOperator, batchController.createBatch);
batchRoutes.patch("/:id", verifyToken, verifyVerifiedOperator, batchController.updateBatch);
batchRoutes.patch("/:id/status", verifyToken, verifyVerifiedOperator, batchController.updateBatchStatus);
batchRoutes.delete("/:id", verifyToken, verifyVerifiedOperator, batchController.deleteBatch);

// Public detail (kept after /mine to avoid route capture)
batchRoutes.get("/:id", batchController.getBatchById);
