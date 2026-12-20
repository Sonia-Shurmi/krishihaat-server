import type { NextFunction, Request, RequestHandler, Response } from "express";
import { jwtVerify } from "jose";
import { jwtAudience, jwtIssuer, jwtJwks } from "../config/jwt.js";
import { UserModel } from "../models/user.model.js";
import type { UserRole } from "../types/express.js";

const unauthorized = (res: Response): void => {
  res.status(401).json({
    success: false,
    message: "Unauthorized",
  });
};

const forbidden = (res: Response, message = "Forbidden"): void => {
  res.status(403).json({
    success: false,
    message,
  });
};

export const verifyToken: RequestHandler = async (req, res, next) => {
  const header = req.headers.authorization;

  if (!header) {
    unauthorized(res);
    return;
  }

  const parts = header.split(" ");

  if (parts.length !== 2 || parts[0]!.toLowerCase() !== "bearer" || !parts[1]!.trim()) {
    unauthorized(res);
    return;
  }

  try {
    const { payload } = await jwtVerify(parts[1]!.trim(), jwtJwks, {
      issuer: jwtIssuer,
      audience: jwtAudience,
    });

    const id = typeof payload.sub === "string" ? payload.sub : payload.id;
    const email = payload.email;

    if (typeof id !== "string" || !id || typeof email !== "string" || !email) {
      unauthorized(res);
      return;
    }

    req.authUser = { id, email };
    next();
  } catch {
    unauthorized(res);
  }
};

const requireRole = (
  allowedRoles: readonly UserRole[],
  options: { requireVerifiedOperator?: boolean } = {},
): RequestHandler => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.authUser) {
      unauthorized(res);
      return;
    }

    try {
      const user = await UserModel.findOne({ email: req.authUser.email })
        .select("email role isVerified")
        .lean();

      if (!user) {
        unauthorized(res);
        return;
      }

      const role = user.role as UserRole | undefined;

      if (!role || !allowedRoles.includes(role)) {
        forbidden(res);
        return;
      }

      if (options.requireVerifiedOperator && (role !== "operator" || user.isVerified !== true)) {
        forbidden(res, "Operator account is not verified");
        return;
      }

      req.currentUser = {
        id: req.authUser.id,
        email: user.email,
        role,
        isVerified: user.isVerified === true,
      };

      next();
    } catch {
      console.error("User lookup failed during authorization");
      res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  };
};

export const verifyUser = requireRole(["user"]);
export const verifyAuthenticatedUser = requireRole(["user", "operator", "admin"]);

/**
 * Role-only operator check.
 * Allows both verified and unverified operators so they can access
 * read-only routes like dashboard/profile/verification status.
 */
export const verifyOperatorAccount = requireRole(["operator"]);

/**
 * Verified operator check.
 * Required for protected mutations such as creating/editing/publishing batches.
 */
export const verifyVerifiedOperator = requireRole(["operator"], {
  requireVerifiedOperator: true,
});

// Backward-compatible alias used by existing Phase 2 test route.
export const verifyOperator = verifyVerifiedOperator;

export const verifyAdmin = requireRole(["admin"]);
