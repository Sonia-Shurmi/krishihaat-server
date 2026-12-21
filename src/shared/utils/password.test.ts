import assert from "node:assert/strict";
import { test } from "node:test";
import { isStrongPassword, passwordPolicyMessage, validatePasswordPolicy } from "./password.js";

test("password policy accepts the assignment minimum", () => {
  assert.equal(isStrongPassword("Abcdef"), true);
  assert.deepEqual(validatePasswordPolicy("Abcdef"), []);
});

test("password policy rejects weak passwords without echoing them", () => {
  assert.deepEqual(validatePasswordPolicy("abcdef"), ["one uppercase letter"]);
  assert.deepEqual(validatePasswordPolicy("ABCDEF"), ["one lowercase letter"]);
  assert.deepEqual(validatePasswordPolicy("Ab1"), ["at least 6 characters"]);
  assert.equal(isStrongPassword(undefined), false);

  const message = passwordPolicyMessage();
  assert.match(message, /at least 6 characters/);
  assert.match(message, /one lowercase letter/);
  assert.match(message, /one uppercase letter/);
  assert.doesNotMatch(message, /abcdef|ABCDEF|Ab1/);
});
