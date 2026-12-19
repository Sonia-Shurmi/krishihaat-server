import { Router } from "express";
import {
  verifyAdmin,
  verifyOperator,
  verifyToken,
  verifyUser,
} from "../middlewares/auth.middleware.js";

/**
 * Temporary Phase 2 routes used to verify role-based access.
 * These are removed or replaced when the real business modules are added.
 */
export const protectedTestRoutes = Router();

protectedTestRoutes.get("/buyer", verifyToken, verifyUser, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Buyer access granted",
    user: req.currentUser,
  });
});

protectedTestRoutes.get("/operator", verifyToken, verifyOperator, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Operator access granted",
    user: req.currentUser,
  });
});

protectedTestRoutes.get("/admin", verifyToken, verifyAdmin, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Admin access granted",
    user: req.currentUser,
  });
});
