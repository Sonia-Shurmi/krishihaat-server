import { env } from "../../config/env.js";
import { CropModel } from "../crop/crop.model.js";
import { BatchModel } from "../batch/batch.model.js";
import { AppError, badRequest } from "../../shared/utils/AppError.js";
import { assertValid, requireString, type FieldErrors } from "../../shared/utils/validate.js";
import type { CurrentUser } from "../../types/express.js";

type ChatMessage = { role: "user" | "assistant"; content: string };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const parseBody = (body: unknown) => {
  const errors: FieldErrors = {};
  const data = (body ?? {}) as Record<string, unknown>;
  const message = requireString(data.message, "message", errors, { min: 2, max: 1000 });

  const historyRaw = Array.isArray(data.history) ? data.history : [];
  const history: ChatMessage[] = historyRaw
    .slice(-6)
    .map((item) => {
      const row = (item ?? {}) as Record<string, unknown>;
      const role = row.role === "assistant" ? "assistant" : row.role === "user" ? "user" : null;
      const content = typeof row.content === "string" ? row.content.trim().slice(0, 500) : "";
      if (!role || !content) return null;
      return { role, content };
    })
    .filter((x): x is ChatMessage => Boolean(x));

  assertValid(errors);
  return { message: message!, history };
};

const buildContext = async () => {
  const [crops, batches] = await Promise.all([
    CropModel.find({ isActive: true }).select("name category season description").sort({ name: 1 }).limit(20).lean(),
    BatchModel.find({ status: "open" }).select("title cropName category district harvestDate availableKg pricePerKg minOrderKg deliveryCharge farmName").sort({ harvestDate: 1 }).limit(20).lean(),
  ]);

  return {
    crops: crops.map((c) => ({ name: c.name, category: c.category, season: c.season, description: c.description })),
    openBatches: batches.map((b) => ({
      title: b.title,
      cropName: b.cropName,
      category: b.category,
      district: b.district,
      harvestDate: b.harvestDate,
      availableKg: b.availableKg,
      pricePerKg: b.pricePerKg,
      minOrderKg: b.minOrderKg,
      deliveryCharge: b.deliveryCharge,
      farmName: b.farmName,
    })),
  };
};

export const askHarvestAssistant = async (body: unknown, _buyer: CurrentUser | undefined) => {
  const { message, history } = parseBody(body);
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) throw new AppError(503, "The harvest assistant is not configured on the server.");

  const context = await buildContext();
  const systemInstruction = [
    "You are KrishiHaat Harvest Assistant for a Bangladesh farm-to-home harvest pre-order platform.",
    "Help buyers with crop information, seasonal guidance, open batch choices, quantity suggestions, and how pre-ordering works on KrishiHaat.",
    "Use the provided real platform data when relevant. If no matching open batch exists, say so clearly.",
    "Do not invent prices, stock, farms, or delivery promises not present in the data.",
    "Do not ask for or expose secrets, passwords, tokens, or payment card data.",
    "Keep answers short, practical, and friendly. Use BDT for prices.",
  ].join(" ");

  const contents = [
    ...history.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    {
      role: "user",
      parts: [{ text: `Platform data (JSON):\n${JSON.stringify(context)}\n\nBuyer question:\n${message}` }],
    },
  ];

  let response: Response;
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          generationConfig: { temperature: 0.4, maxOutputTokens: 500 },
        }),
      },
    );
  } catch {
    throw new AppError(502, "The harvest assistant is temporarily unavailable. Please try again.");
  }

  const responseText = await response.text();
  let data: unknown;
  try {
    data = responseText ? JSON.parse(responseText) : null;
  } catch {
    throw new AppError(502, "The harvest assistant returned an invalid response. Please try again.");
  }

  if (!response.ok) {
    // Keep provider details server-side; return a friendly message to the client.
    throw new AppError(502, "The harvest assistant is temporarily unavailable. Please try again.");
  }

  const candidates = isRecord(data) && Array.isArray(data.candidates) ? data.candidates : [];
  const firstCandidate = candidates[0];
  const content = isRecord(firstCandidate) && isRecord(firstCandidate.content) ? firstCandidate.content : null;
  const parts = content && Array.isArray(content.parts) ? content.parts : [];
  const text = parts
    .map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : ""))
    .join("")
    .trim();

  if (!text) {
    throw new AppError(502, "The harvest assistant did not return a response. Please try again.");
  }

  return {
    reply: text,
    context: {
      cropsCount: context.crops.length,
      openBatchesCount: context.openBatches.length,
    },
  };
};