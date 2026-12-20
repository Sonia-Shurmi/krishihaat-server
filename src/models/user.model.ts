import { Schema } from "mongoose";
import { mongooseConnection } from "../config/database.js";

/**
 * Read-only helper for the users collection created by Better Auth.
 * Role and verification are deliberately read from the database at request time.
 */
const userSchema = new Schema(
  {
    email: { type: String, required: true },
    role: { type: String, default: "user" },
    isVerified: { type: Boolean, default: false },
    verificationStatus: { type: String, enum: ["pending", "approved", "rejected"] },
    seedKey: { type: String, trim: true, select: false },
    provisioningAttemptId: { type: String, trim: true, select: false },
  },
  {
    strict: false,
    autoIndex: false,
  },
);

userSchema.index({ seedKey: 1 }, { unique: true, sparse: true, name: "user_seed_key_unique" });

export const UserModel = mongooseConnection.model("AuthUser", userSchema, "users");
