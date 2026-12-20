import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveGoogleOAuthCredentials } from "./google-oauth.js";

test("Google OAuth is configured when both credentials are present", () => {
  assert.deepEqual(
    resolveGoogleOAuthCredentials(" client-id ", " client-secret "),
    { clientId: "client-id", clientSecret: "client-secret" },
  );
});

test("Google OAuth is omitted when both credentials are absent", () => {
  assert.equal(resolveGoogleOAuthCredentials(undefined, undefined), undefined);
});

test("Google OAuth is omitted when only one credential is present", () => {
  assert.equal(resolveGoogleOAuthCredentials("client-id", undefined), undefined);
  assert.equal(resolveGoogleOAuthCredentials(undefined, "client-secret"), undefined);
});

test("Google OAuth placeholders are treated as missing credentials", () => {
  assert.equal(
    resolveGoogleOAuthCredentials("replace-with-google-client-id", "client-secret"),
    undefined,
  );
  assert.equal(
    resolveGoogleOAuthCredentials("client-id", "replace-with-google-client-secret"),
    undefined,
  );
});
