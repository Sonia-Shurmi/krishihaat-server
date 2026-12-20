import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveOperatorVerificationUpdate } from "./operator-verification.js";

test("approval enables verified operator access", () => {
  assert.deepEqual(resolveOperatorVerificationUpdate({ status: "approved" }), {
    verificationStatus: "approved",
    isVerified: true,
  });
});

test("rejection records a rejected status without enabling operator access", () => {
  assert.deepEqual(resolveOperatorVerificationUpdate({ status: "rejected" }), {
    verificationStatus: "rejected",
    isVerified: false,
  });
});

test("legacy unverify requests return the operator to pending", () => {
  assert.deepEqual(resolveOperatorVerificationUpdate({ isVerified: false }), {
    verificationStatus: "pending",
    isVerified: false,
  });
});

test("pending status explicitly keeps operator access disabled", () => {
  assert.deepEqual(resolveOperatorVerificationUpdate({ status: "pending" }), {
    verificationStatus: "pending",
    isVerified: false,
  });
});

test("invalid or conflicting verification updates are rejected", () => {
  assert.equal(resolveOperatorVerificationUpdate({ status: "unknown" }), null);
  assert.equal(
    resolveOperatorVerificationUpdate({ status: "rejected", isVerified: true }),
    null,
  );
});
