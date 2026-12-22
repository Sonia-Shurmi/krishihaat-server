import "dotenv/config";
import { resolveGoogleOAuthCredentials } from "./google-oauth.js";

const readRequired = (name: string): string => {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
};

const readPort = (): number => {
  const value = process.env.PORT?.trim() ?? "5000";
  const port = Number(value);

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error("PORT must be a valid TCP port number");
  }

  return port;
};

const readBoolean = (name: string, defaultValue: boolean): boolean => {
  const value = process.env[name]?.trim();

  if (!value) {
    return defaultValue;
  }

  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  throw new Error(`${name} must be either true or false`);
};

const readOptional = (name: string): string | undefined => {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
};

const googleOAuthCredentials = resolveGoogleOAuthCredentials(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
);

export const env = Object.freeze({
  PORT: readPort(),
  MONGODB_URI: readRequired("MONGODB_URI"),
  MONGODB_DB: readRequired("MONGODB_DB"),
  MONGODB_TRANSACTIONS: readBoolean("MONGODB_TRANSACTIONS", true),
  BETTER_AUTH_SECRET: readRequired("BETTER_AUTH_SECRET"),
  BETTER_AUTH_URL: readRequired("BETTER_AUTH_URL"),
  CLIENT_ORIGIN: readRequired("CLIENT_ORIGIN"),
  GOOGLE_CLIENT_ID: googleOAuthCredentials?.clientId,
  GOOGLE_CLIENT_SECRET: googleOAuthCredentials?.clientSecret,
  SERVER_PUBLIC_URL: readOptional("SERVER_PUBLIC_URL"),
  GEMINI_API_KEY: readOptional("GEMINI_API_KEY"),
  GEMINI_MODEL: readOptional("GEMINI_MODEL") ?? "gemini-3.5-flash-lite",
  CHATBOT_REQUIRE_AUTH: readBoolean("CHATBOT_REQUIRE_AUTH", true),
  SSLCOMMERZ_STORE_ID: readOptional("SSLCOMMERZ_STORE_ID"),
  SSLCOMMERZ_STORE_PASSWORD: readOptional("SSLCOMMERZ_STORE_PASSWORD"),
  SSLCOMMERZ_IS_SANDBOX: readBoolean("SSLCOMMERZ_IS_SANDBOX", true),
  STRIPE_SECRET_KEY: readOptional("STRIPE_SECRET_KEY"),
  STRIPE_WEBHOOK_SECRET: readOptional("STRIPE_WEBHOOK_SECRET"),
  IMGBB_API_KEY: readOptional("IMGBB_API_KEY"),
});