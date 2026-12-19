import { AppError } from "./AppError.js";

type FieldErrors = Record<string, string[]>;

const addError = (errors: FieldErrors, field: string, message: string): void => {
  if (!errors[field]) errors[field] = [];
  errors[field]!.push(message);
};

export const assertValid = (errors: FieldErrors): void => {
  if (Object.keys(errors).length > 0) {
    throw new AppError(400, "Validation failed", errors);
  }
};

export const requireString = (
  value: unknown,
  field: string,
  errors: FieldErrors,
  options: { min?: number; max?: number } = {},
): string | undefined => {
  if (typeof value !== "string") {
    addError(errors, field, `${field} is required`);
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    addError(errors, field, `${field} is required`);
    return undefined;
  }
  if (options.min !== undefined && trimmed.length < options.min) {
    addError(errors, field, `${field} must be at least ${options.min} characters`);
  }
  if (options.max !== undefined && trimmed.length > options.max) {
    addError(errors, field, `${field} must be at most ${options.max} characters`);
  }
  return trimmed;
};

export const optionalString = (
  value: unknown,
  field: string,
  errors: FieldErrors,
  options: { max?: number } = {},
): string | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") {
    addError(errors, field, `${field} must be a string`);
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (options.max !== undefined && trimmed.length > options.max) {
    addError(errors, field, `${field} must be at most ${options.max} characters`);
  }
  return trimmed;
};

export const requireNumber = (
  value: unknown,
  field: string,
  errors: FieldErrors,
  options: { min?: number; max?: number; integer?: boolean } = {},
): number | undefined => {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(num)) {
    addError(errors, field, `${field} must be a number`);
    return undefined;
  }
  if (options.integer && !Number.isInteger(num)) {
    addError(errors, field, `${field} must be a whole number`);
  }
  if (options.min !== undefined && num < options.min) {
    addError(errors, field, `${field} must be at least ${options.min}`);
  }
  if (options.max !== undefined && num > options.max) {
    addError(errors, field, `${field} must be at most ${options.max}`);
  }
  return num;
};

export const requireBoolean = (value: unknown, field: string, errors: FieldErrors): boolean | undefined => {
  if (typeof value !== "boolean") {
    addError(errors, field, `${field} must be true or false`);
    return undefined;
  }
  return value;
};

export const requireEnum = <T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
  errors: FieldErrors,
): T | undefined => {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    addError(errors, field, `${field} must be one of: ${allowed.join(", ")}`);
    return undefined;
  }
  return value as T;
};

export const requireDate = (value: unknown, field: string, errors: FieldErrors): Date | undefined => {
  if (typeof value !== "string" && !(value instanceof Date)) {
    addError(errors, field, `${field} is required`);
    return undefined;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    addError(errors, field, `${field} must be a valid date`);
    return undefined;
  }
  return date;
};

export const requireObjectIdString = (value: unknown, field: string, errors: FieldErrors): string | undefined => {
  if (typeof value !== "string" || !/^[a-fA-F0-9]{24}$/.test(value)) {
    addError(errors, field, `${field} must be a valid id`);
    return undefined;
  }
  return value;
};

export const parsePagination = (
  query: Record<string, unknown>,
  defaults: { page: number; limit: number; maxLimit: number },
): { page: number; limit: number; skip: number } => {
  const pageRaw = Number(query.page);
  const limitRaw = Number(query.limit);
  const page = Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : defaults.page;
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, defaults.maxLimit) : defaults.limit;
  return { page, limit, skip: (page - 1) * limit };
};

export type { FieldErrors };
