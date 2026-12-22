import { Request, Response } from "express";
import { uploadImageToImgbb } from "./upload.service.js";

export const uploadImage = async (req: Request, res: Response) => {
  const { url, displayUrl } = await uploadImageToImgbb((req.body as any)?.imageDataUrl);
  res.status(201).json({ success: true, data: { url, displayUrl }, message: "Image uploaded" });
};