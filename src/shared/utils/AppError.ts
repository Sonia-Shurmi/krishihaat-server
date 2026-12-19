export class AppError extends Error {
  public readonly statusCode: number;
  public readonly errors?: Record<string, string[]>;

  constructor(statusCode: number, message: string, errors?: Record<string, string[]>) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.errors = errors;
  }
}

export const badRequest = (message: string, errors?: Record<string, string[]>) =>
  new AppError(400, message, errors);

export const unauthorized = (message = "Unauthorized") => new AppError(401, message);

export const forbidden = (message = "Forbidden") => new AppError(403, message);

export const notFound = (message = "Resource not found") => new AppError(404, message);

export const conflict = (message: string) => new AppError(409, message);
