import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hashProvisioningToken,
  isOwnedProvisioningUser,
  type AdminProvisioningLockRecord,
} from "./admin-provisioning.js";

const lock: Pick<AdminProvisioningLockRecord, "email" | "attemptId"> = {
  email: "admin@example.test",
  attemptId: "attempt-123",
};

test("provisioning ownership requires both the exact attempt and email", () => {
  assert.equal(
    isOwnedProvisioningUser(
      { email: "ADMIN@example.test", provisioningAttemptId: "attempt-123" },
      lock,
    ),
    true,
  );
  assert.equal(
    isOwnedProvisioningUser(
      { email: "admin@example.test", provisioningAttemptId: "other-attempt" },
      lock,
    ),
    false,
  );
  assert.equal(
    isOwnedProvisioningUser({ email: "other@example.test", provisioningAttemptId: "attempt-123" }, lock),
    false,
  );
});

test("provisioning token hashes are deterministic without storing the raw token", () => {
  const firstHash = hashProvisioningToken("one-time-token");

  assert.equal(firstHash, hashProvisioningToken("one-time-token"));
  assert.notEqual(firstHash, hashProvisioningToken("different-token"));
  assert.notEqual(firstHash, "one-time-token");
});
