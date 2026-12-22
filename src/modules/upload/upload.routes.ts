import { Router } from "express";
import { verifyToken } from "../../middlewares/auth.middleware.js";
import { asyncHandler } from "../../shared/middlewares/validateRequest.js";
import * as uploadController from "./upload.controller.js";

export const uploadRoutes = Router();

// Authenticated users can upload images (profile/crop/batch). Resource endpoints still enforce role rules.
uploadRoutes.post("/image", verifyToken, asyncHandler(uploadController.uploadImage));