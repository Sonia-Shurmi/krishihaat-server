import { mongodbAdapter } from "@better-auth/mongo-adapter";
import {
  betterAuth,
  type BetterAuthOptions,
  type User,
} from "better-auth";
import { APIError } from "better-auth/api";
import { hashPassword } from "better-auth/crypto";
import { jwt } from "better-auth/plugins";
import { mongoClient, mongoDb } from "../config/database.js";
import { env } from "../config/env.js";
import { resolveGoogleOAuthCredentials } from "../config/google-oauth.js";
import {
  ADMIN_PROVISIONING_LOCK_COLLECTION,
  ADMIN_PROVISIONING_LOCK_ID,
  hashProvisioningToken,
  type AdminProvisioningLockRecord,
} from "./admin-provisioning.js";
import { isStrongPassword, passwordPolicyMessage } from "../shared/utils/password.js";

const readText = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const googleOAuthCredentials = resolveGoogleOAuthCredentials(
  env.GOOGLE_CLIENT_ID,
  env.GOOGLE_CLIENT_SECRET,
);

const createAuthOptions = (autoSignIn: boolean) =>
  ({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.CLIENT_ORIGIN],

    database: mongodbAdapter(mongoDb, {
      client: mongoClient,
      transaction: env.MONGODB_TRANSACTIONS,
    }),

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      autoSignIn,
      // BetterAuth only checks length. Wrap its hasher so every password
      // created through sign-up or admin provisioning follows the assignment rule.
      password: {
        hash: async (password: string) => {
          if (!isStrongPassword(password)) {
            throw new APIError("BAD_REQUEST", { message: passwordPolicyMessage() });
          }
          return hashPassword(password);
        },
      },
    },

    ...(googleOAuthCredentials
      ? { socialProviders: { google: googleOAuthCredentials } }
      : {}),
    ...(!autoSignIn ? { logger: { disabled: true } } : {}),

    user: {
      modelName: "users",
      additionalFields: {
        // Only trusted server-side code can assign roles.
        role: {
          type: "string",
          required: false,
          defaultValue: "user",
          input: false,
          returned: true,
        },
        phone: {
          type: "string",
          required: false,
        },
        district: {
          type: "string",
          required: false,
        },
        address: {
          type: "string",
          required: false,
        },
        farmName: {
          type: "string",
          required: false,
        },
        // Only admin-managed server operations can change operator verification.
        isVerified: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
          returned: true,
        },
        accountType: {
          type: "string",
          required: false,
          input: true,
          returned: false,
        },
        // A one-time token is validated against the provisioning lock in the create hook.
        provisioningToken: {
          type: "string",
          required: false,
          input: true,
          returned: false,
        },
        // Hidden marker written only after the lock token has been verified.
        provisioningAttemptId: {
          type: "string",
          required: false,
          input: false,
          returned: false,
        },
      },
    },

    databaseHooks: {
      user: {
        create: {
          before: async (user: User & Record<string, unknown>) => {
            const requestedAccountType = readText(user.accountType);
            const isOperator = requestedAccountType === "operator";
            const provisioningToken = readText(user.provisioningToken);
            let provisioningAttemptId: string | undefined;

            if (provisioningToken && requestedAccountType === "operator") {
              throw new APIError("FORBIDDEN", {
                message: "Invalid admin provisioning authorization",
              });
            }

            if (isOperator && !readText(user.farmName)) {
              throw new APIError("BAD_REQUEST", {
                message: "Farm or group name is required for an operator account",
              });
            }

            if (provisioningToken) {
              const lock = await mongoDb
                .collection<AdminProvisioningLockRecord>(
                  ADMIN_PROVISIONING_LOCK_COLLECTION,
                )
                .findOne({
                  _id: ADMIN_PROVISIONING_LOCK_ID,
                  email: user.email.toLowerCase(),
                  tokenHash: hashProvisioningToken(provisioningToken),
                  state: "in_progress",
                  leaseExpiresAt: { $gt: new Date() },
                });

              if (!lock) {
                throw new APIError("FORBIDDEN", {
                  message: "Invalid admin provisioning authorization",
                });
              }
              provisioningAttemptId = lock.attemptId;
            }

            const {
              accountType: _accountType,
              role: _clientSuppliedRole,
              isVerified: _clientSuppliedVerification,
              provisioningToken: _provisioningToken,
              provisioningAttemptId: _clientSuppliedProvisioningAttemptId,
              ...safeUserData
            } = user;

            return {
              data: {
                ...safeUserData,
                role: isOperator ? "operator" : "user",
                isVerified: false,
                ...(provisioningAttemptId ? { provisioningAttemptId } : {}),
              },
            };
          },
        },
        update: {
          before: async (user: Partial<User> & Record<string, unknown>) => {
            const {
              role: _clientSuppliedRole,
              isVerified: _clientSuppliedVerification,
              provisioningToken: _provisioningToken,
              provisioningAttemptId: _clientSuppliedProvisioningAttemptId,
              ...safeUserData
            } = user;

            return { data: safeUserData };
          },
        },
      },
    },

    plugins: [
      jwt({
        jwt: {
          issuer: env.BETTER_AUTH_URL,
          audience: env.BETTER_AUTH_URL,
          definePayload: ({ user }) => ({
            id: user.id,
            email: user.email,
          }),
        },
      }),
    ],
  } satisfies BetterAuthOptions);

export const auth = betterAuth(createAuthOptions(true));
export const adminProvisioningAuth = betterAuth(createAuthOptions(false));
