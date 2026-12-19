import { asyncHandler } from "../../shared/middlewares/validateRequest.js";
import { unauthorized } from "../../shared/utils/AppError.js";
import { sendSuccess } from "../../shared/utils/response.js";
import * as aiService from "./ai.service.js";

export const askHarvestAssistant = asyncHandler(async (req, res) => {
  if (!req.currentUser) throw unauthorized();
  const data = await aiService.askHarvestAssistant(req.body, req.currentUser);
  sendSuccess(res, data);
});
