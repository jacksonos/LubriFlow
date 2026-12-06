import { z } from 'zod';

export const ROLES = ['owner', 'admin', 'cashier', 'technician', 'washer'] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

export const OPERATOR_ROLES = ['technician', 'washer'] as const satisfies readonly Role[];

/** True when every role is an operator role (technician/washer). */
export function isOperatorOnly(roles: Role[]): boolean {
  return roles.every((r) => (OPERATOR_ROLES as readonly Role[]).includes(r));
}
