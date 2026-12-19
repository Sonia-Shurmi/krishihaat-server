import type { ErrorRequestHandler } from "express";
import mongoose from "mongoose";
import { AppError } from "../utils/AppError.js";
import type { ApiErrorBody } from "../types/index.js";

const isDuplicateKeyError = (error: unknown): error is { code: number; keyValue?: Record<string, unknown> } => {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000;
};

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  let statusCode = 500;
  let message = "Internal server error";
  let errors: Record<string, string[]> | undefined;

  if (error instanceof AppError) {
    statusCode = error.statusCode;
    message = error.message;
    errors = error.errors;
  } else if (error instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    message = "Validation failed";
    errors = {};
    for (const [field, detail] of Object.entries(error.errors)) {
      errors[field] = [detail.message];
    }
  } else if (error instanceof mongoose.Error.CastError) {
    statusCode = 400;
    message = `Invalid ${error.path}`;
  } else if (isDuplicateKeyError(error)) {
    statusCode = 409;
    const fields = Object.keys(error.keyValue ?? {});
    message = fields.length > 0 ? `${fields.join(", ")} already exists` : "Duplicate value";
  } else if (error instanceof SyntaxError && "body" in error) {
    statusCode = 400;
    message = "Invalid JSON body";
  }

  if (statusCode >= 500) {
    console.error("Unhandled server error:", error);
  }

  const body: ApiErrorBody = { success: false, message };
  if (errors) body.errors = errors;
  res.status(statusCode).json(body);
};
