import { createHash } from "node:crypto";
import type { Document } from "mongodb";

export const ADMIN_PROVISIONING_LOCK_COLLECTION =
  "admin_provisioning_locks";
export const ADMIN_PROVISIONING_LOCK_ID = "primary-admin";

export interface AdminProvisioningLockRecord extends Document {
  _id: string;
  email: string;
  attemptId: string;
  tokenHash?: string;
  ownerId?: string;
  state: "in_progress" | "completed";
  leaseExpiresAt?: Date;
  userId?: string;
  createdAt: Date;
  updatedAt: Date;
  completedAt?: Date;
}

export interface ProvisionedUserIdentity {
  email?: string;
  provisioningAttemptId?: string | null;
}

export const hashProvisioningToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

export const isOwnedProvisioningUser = (
  user: ProvisionedUserIdentity,
  lock: Pick<AdminProvisioningLockRecord, "email" | "attemptId">,
): boolean =>
  user.email?.toLowerCase() === lock.email &&
  user.provisioningAttemptId === lock.attemptId;
