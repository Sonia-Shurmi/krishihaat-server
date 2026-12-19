import { env } from "../../config/env.js";
import { CropModel } from "../crop/crop.model.js";
import { BatchModel } from "../batch/batch.model.js";
import { badRequest } from "../../shared/utils/AppError.js";
import { assertValid, requireString, type FieldErrors } from "../../shared/utils/validate.js";
import type { CurrentUser } from "../../types/express.js";

type ChatMessage = { role: "user" | "assistant"; content: string };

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

export const askHarvestAssistant = async (body: unknown, _buyer: CurrentUser) => {
  const { message, history } = parseBody(body);
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) throw badRequest("GEMINI_API_KEY is not configured on the server");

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

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: { temperature: 0.4, maxOutputTokens: 500 },
      }),
    },
  );

  const data = (await response.json().catch(() => ({}))) as any;
  if (!response.ok) {
    const msg = data?.error?.message || "AI service is currently unavailable";
    throw badRequest(msg);
  }

  const text =
    data?.candidates?.[0]?.content?.parts
      ?.map((p: any) => (typeof p?.text === "string" ? p.text : ""))
      .join("")
      .trim() || "";

  if (!text) {
    throw badRequest("AI did not return a response. Please try again.");
  }

  return {
    reply: text,
    context: {
      cropsCount: context.crops.length,
      openBatchesCount: context.openBatches.length,
    },
  };
};
