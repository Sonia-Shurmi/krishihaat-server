import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middlewares/auth.middleware.js";
import * as cropController from "./crop.controller.js";

export const cropRoutes = Router();

// Public (assignment requires GET /api/crops)
cropRoutes.get("/", cropController.getCrops);
cropRoutes.get("/active", cropController.getActiveCrops);

// Admin mutations
cropRoutes.post("/", verifyToken, verifyAdmin, cropController.createCrop);
cropRoutes.get("/:id", verifyToken, verifyAdmin, cropController.getCropById);
cropRoutes.patch("/:id", verifyToken, verifyAdmin, cropController.updateCrop);
cropRoutes.delete("/:id", verifyToken, verifyAdmin, cropController.deleteCrop);
