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
  },
  {
    strict: false,
    autoIndex: false,
  },
);

export const UserModel = mongooseConnection.model("AuthUser", userSchema, "users");
