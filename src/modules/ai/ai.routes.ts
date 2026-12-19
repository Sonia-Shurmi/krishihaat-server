import { Router } from "express";
import { verifyToken, verifyUser } from "../../middlewares/auth.middleware.js";
import * as aiController from "./ai.controller.js";

export const aiRoutes = Router();

// Buyer feature (assignment): protected by verifyToken + verifyUser
aiRoutes.post("/harvest-assistant", verifyToken, verifyUser, aiController.askHarvestAssistant);
