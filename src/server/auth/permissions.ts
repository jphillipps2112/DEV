import type { Role } from "@/generated/prisma/client";
import type { AuthContext } from "./sessions";

export class ForbiddenError extends Error {
  constructor(message = "You don't have permission to do that.") {
    super(message);
  }
}

export function hasRole(ctx: Pick<AuthContext, "role">, ...roles: Role[]): boolean {
  return roles.includes(ctx.role);
}

export function requireRole(ctx: Pick<AuthContext, "role">, ...roles: Role[]): void {
  if (!hasRole(ctx, ...roles)) throw new ForbiddenError();
}

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Admin",
  OFFICE: "Office",
  SHOP_FLOOR: "Shop Floor",
};
