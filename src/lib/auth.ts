import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import { mongoClient, mongoDb } from "../config/database.js";
import { env } from "../config/env.js";

const readText = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

export const auth = betterAuth({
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
  },

  socialProviders: {
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    },
  },

  user: {
    modelName: "users",
    additionalFields: {
      // Server-owned. The client cannot set this field directly.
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
      // Server-owned. Only an admin-managed database update can change it.
      isVerified: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
        returned: true,
      },
      // Temporary registration input. It is validated and removed before storage.
      accountType: {
        type: "string",
        required: false,
        input: true,
        returned: false,
      },
    },
  },

  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const requestedAccountType = readText(user.accountType);
          const isOperator = requestedAccountType === "operator";

          if (isOperator && !readText(user.farmName)) {
            throw new APIError("BAD_REQUEST", {
              message: "Farm or group name is required for an operator account",
            });
          }

          const {
            accountType: _accountType,
            role: _clientSuppliedRole,
            isVerified: _clientSuppliedVerification,
            ...safeUserData
          } = user;

          return {
            data: {
              ...safeUserData,
              role: isOperator ? "operator" : "user",
              isVerified: false,
            },
          };
        },
      },
      update: {
        before: async (user) => {
          const {
            role: _clientSuppliedRole,
            isVerified: _clientSuppliedVerification,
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
});
