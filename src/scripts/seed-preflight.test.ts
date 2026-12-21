import assert from "node:assert/strict";
import { test } from "node:test";
import { requireSeedCredentials } from "./seed-preflight.js";

const completeCredentials = {
  adminEmail: "admin@example.test",
  adminPassword: "Admin-secret",
  operatorPassword: "Operator-secret",
  buyerPassword: "Buyer-secret",
};

test("seed preflight rejects every missing or whitespace-only required value", () => {
  for (const key of ["adminEmail", "adminPassword", "operatorPassword", "buyerPassword"] as const) {
    assert.throws(
      () => requireSeedCredentials({ ...completeCredentials, [key]: "  " }),
      /ADMIN_SEED_EMAIL, ADMIN_SEED_PASSWORD, OPERATOR_SEED_PASSWORD, and BUYER_SEED_PASSWORD are required/,
      `${key} must not be blank`,
    );
    assert.throws(
      () => requireSeedCredentials({ ...completeCredentials, [key]: undefined }),
      /ADMIN_SEED_EMAIL, ADMIN_SEED_PASSWORD, OPERATOR_SEED_PASSWORD, and BUYER_SEED_PASSWORD are required/,
      `${key} must be provided`,
    );
  }
});

test("seed preflight rejects reused passwords", () => {
  assert.throws(
    () => requireSeedCredentials({
      ...completeCredentials,
      operatorPassword: completeCredentials.adminPassword,
    }),
    /must be distinct/,
  );
});

test("seed preflight rejects passwords that miss the assignment rules", () => {
  assert.throws(
    () => requireSeedCredentials({ ...completeCredentials, buyerPassword: "buyer-secret" }),
    /BUYER_SEED_PASSWORD does not meet the configured password policy/,
  );
});

test("seed preflight returns trimmed credentials without revealing them in errors", () => {
  assert.deepEqual(
    requireSeedCredentials({
      adminEmail: " admin@example.test ",
      adminPassword: " Admin-secret ",
      operatorPassword: " Operator-secret ",
      buyerPassword: " Buyer-secret ",
    }),
    {
      adminEmail: "admin@example.test",
      adminPassword: "Admin-secret",
      operatorPassword: "Operator-secret",
      buyerPassword: "Buyer-secret",
    },
  );
});
