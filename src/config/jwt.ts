import { createRemoteJWKSet } from "jose";
import { env } from "./env.js";

const authUrl = env.BETTER_AUTH_URL.replace(/\/+$/, "");

export const jwtIssuer = authUrl;
export const jwtAudience = authUrl;

export const jwtJwks = createRemoteJWKSet(new URL(`${authUrl}/api/auth/jwks`));
