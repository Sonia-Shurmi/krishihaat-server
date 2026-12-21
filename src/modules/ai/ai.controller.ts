import { Request, Response } from "express";
import { unauthorized } from "../../shared/utils/AppError.js";
import { env } from "../../config/env.js";
import * as aiService from "./ai.service.js";

export const askHarvestAssistant = async (req: Request, res: Response) => {
  if (env.CHATBOT_REQUIRE_AUTH && !req.currentUser) throw unauthorized();
  const result = await aiService.askHarvestAssistant(req.body, req.currentUser);
  res.status(200).json({ success: true, data: result });
};