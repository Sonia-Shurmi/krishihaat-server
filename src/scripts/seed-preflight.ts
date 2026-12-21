import { isStrongPassword, passwordPolicyMessage } from "../shared/utils/password.js";

export type SeedCredentials = {
  adminEmail: string;
  adminPassword: string;
  operatorPassword: string;
  buyerPassword: string;
};

export const requireSeedCredentials = (input: {
  adminEmail: string | undefined;
  adminPassword: string | undefined;
  operatorPassword: string | undefined;
  buyerPassword: string | undefined;
}): SeedCredentials => {
  const adminEmail = input.adminEmail?.trim();
  const adminPassword = input.adminPassword?.trim();
  const operatorPassword = input.operatorPassword?.trim();
  const buyerPassword = input.buyerPassword?.trim();

  if (!adminEmail || !adminPassword || !operatorPassword || !buyerPassword) {
    throw new Error(
      "ADMIN_SEED_EMAIL, ADMIN_SEED_PASSWORD, OPERATOR_SEED_PASSWORD, and BUYER_SEED_PASSWORD are required for seeding",
    );
  }

  if (new Set([adminPassword, operatorPassword, buyerPassword]).size !== 3) {
    throw new Error("Admin, operator, and buyer seed passwords must be distinct");
  }

  for (const [name, password] of [
    ["ADMIN_SEED_PASSWORD", adminPassword],
    ["OPERATOR_SEED_PASSWORD", operatorPassword],
    ["BUYER_SEED_PASSWORD", buyerPassword],
  ] as const) {
    if (!isStrongPassword(password)) {
      throw new Error(`${name} does not meet the configured password policy. ${passwordPolicyMessage()}`);
    }
  }

  return { adminEmail, adminPassword, operatorPassword, buyerPassword };
};
