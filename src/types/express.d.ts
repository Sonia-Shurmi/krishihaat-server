export type UserRole = "user" | "operator" | "admin";

export interface VerifiedTokenUser {
  id: string;
  email: string;
}

export interface CurrentUser extends VerifiedTokenUser {
  role: UserRole;
  isVerified: boolean;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: VerifiedTokenUser;
      currentUser?: CurrentUser;
    }
  }
}
