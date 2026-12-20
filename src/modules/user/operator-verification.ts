export type OperatorVerificationStatus = "pending" | "approved" | "rejected";

export type OperatorVerificationUpdate = {
  verificationStatus: OperatorVerificationStatus;
  isVerified: boolean;
};

export const resolveOperatorVerificationUpdate = (
  body: unknown,
): OperatorVerificationUpdate | null => {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;

  const data = body as Record<string, unknown>;
  if ("status" in data && "isVerified" in data) return null;

  let verificationStatus: OperatorVerificationStatus;
  if ("status" in data) {
    if (
      data.status !== "pending" &&
      data.status !== "approved" &&
      data.status !== "rejected"
    ) {
      return null;
    }
    verificationStatus = data.status;
  } else if (typeof data.isVerified === "boolean") {
    verificationStatus = data.isVerified ? "approved" : "pending";
  } else {
    return null;
  }

  return {
    verificationStatus,
    isVerified: verificationStatus === "approved",
  };
};
