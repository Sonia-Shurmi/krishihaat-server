import { Router } from "express";
import { verifyToken, verifyUser } from "../../middlewares/auth.middleware.js";
import { env } from "../../config/env.js";
import * as aiController from "./ai.controller.js";

export const aiRoutes = Router();

// Buyer feature (assignment): protected by default; can be explicitly relaxed by env.
if (env.CHATBOT_REQUIRE_AUTH) {
  aiRoutes.post("/harvest-assistant", verifyToken, verifyUser, aiController.askHarvestAssistant);
} else {
  // Explicit opt-out only; default remains protected.
  aiRoutes.post("/harvest-assistant", aiController.askHarvestAssistant);
}