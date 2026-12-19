import type { Response } from "express";
import type { ApiSuccess, PaginatedResult } from "../types/index.js";

export const sendSuccess = <T>(res: Response, data: T, message?: string, statusCode = 200): void => {
  const body: ApiSuccess<T> = { success: true, data };
  if (message) body.message = message;
  res.status(statusCode).json(body);
};

export const sendCreated = <T>(res: Response, data: T, message = "Created successfully"): void => {
  sendSuccess(res, data, message, 201);
};

export const sendPaginated = <T>(
  res: Response,
  result: PaginatedResult<T>,
  message?: string,
): void => {
  const body: ApiSuccess<PaginatedResult<T>> = { success: true, data: result };
  if (message) body.message = message;
  res.status(200).json(body);
};
