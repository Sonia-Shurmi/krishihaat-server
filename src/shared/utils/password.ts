export const PASSWORD_MIN_LENGTH = 6;

/** Returns the unmet rules for a password without echoing the password itself. */
export const validatePasswordPolicy = (password: unknown): string[] => {
  const value = typeof password === "string" ? password : "";
  const failures: string[] = [];

  if (value.length < PASSWORD_MIN_LENGTH) failures.push(`at least ${PASSWORD_MIN_LENGTH} characters`);
  if (!/[a-z]/.test(value)) failures.push("one lowercase letter");
  if (!/[A-Z]/.test(value)) failures.push("one uppercase letter");

  return failures;
};

export const isStrongPassword = (password: unknown): boolean =>
  validatePasswordPolicy(password).length === 0;

export const passwordPolicyMessage = (): string =>
  `Password must contain ${validatePasswordPolicy("").join(", ")}.`;
