import { env } from "../../config/env.js";
import { badRequest } from "../../shared/utils/AppError.js";

const MAX_DATA_URL_BYTES = 4_000_000; // ~4MB data URL

const dataUrlToBase64 = (value: string): { base64: string } => {
  const match = value.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) throw badRequest("imageDataUrl must be a base64 image data URL");
  return { base64: match[2] };
};

export const uploadImageToImgbb = async (imageDataUrl: unknown) => {
  if (!env.IMGBB_API_KEY) {
    throw badRequest("Image upload is not configured on the server (missing IMGBB_API_KEY)");
  }
  if (typeof imageDataUrl !== "string" || !imageDataUrl.trim()) {
    throw badRequest("imageDataUrl is required");
  }
  const dataUrl = imageDataUrl.trim();
  if (dataUrl.length > MAX_DATA_URL_BYTES) {
    throw badRequest("Image is too large. Please use an image under 3MB.");
  }
  const { base64 } = dataUrlToBase64(dataUrl);

  const body = new FormData();
  body.append("image", base64);

  const response = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.IMGBB_API_KEY)}`, {
    method: "POST",
    body,
  });

  const json = (await response.json().catch(() => null)) as any;
  if (!response.ok || !json?.success || !json?.data?.url) {
    const message = typeof json?.error?.message === "string" ? json.error.message : "Image upload failed";
    throw badRequest(message);
  }

  return {
    url: String(json.data.url),
    displayUrl: String(json.data.display_url || json.data.url),
  };
};