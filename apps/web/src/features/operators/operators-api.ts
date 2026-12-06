import { z } from 'zod';
import { apiFetch } from '@/lib/api';

const operatorUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  status: z.enum(['active', 'inactive']),
  hasPin: z.boolean(),
  pinLocked: z.boolean(),
  roles: z.array(z.object({ id: z.string(), role: z.string(), branchId: z.string().nullable() })),
});
const usersSchema = z.array(operatorUserSchema);

export type OperatorUser = z.infer<typeof operatorUserSchema> & { branchRoles: string[] };

const ROLE_ORDER: Record<string, number> = { technician: 0, washer: 1, cashier: 2, admin: 3 };

/** Active users holding a non-owner role in the branch; technicians/washers first. */
export async function listOperatorCandidates(branchId: string): Promise<OperatorUser[]> {
  const users = await apiFetch('/users', { schema: usersSchema, branchScoped: true });
  const rank = (roles: string[]) => Math.min(...roles.map((r) => ROLE_ORDER[r] ?? 9));
  return users
    .filter((u) => u.status === 'active')
    .map((u) => ({
      ...u,
      branchRoles: u.roles
        .filter((r) => r.role !== 'owner' && r.branchId === branchId)
        .map((r) => r.role),
    }))
    .filter((u) => u.branchRoles.length > 0)
    .sort((a, b) => rank(a.branchRoles) - rank(b.branchRoles) || a.name.localeCompare(b.name));
}

export async function setOperatorPin(userId: string, pin: string): Promise<void> {
  await apiFetch(`/operators/${userId}/pin`, {
    method: 'PUT',
    body: { pin },
    branchScoped: true,
  });
}

export async function removeOperatorPin(userId: string): Promise<void> {
  await apiFetch(`/operators/${userId}/pin`, { method: 'DELETE', branchScoped: true });
}

export async function unlockOperator(userId: string): Promise<void> {
  await apiFetch(`/operators/${userId}/unlock`, { method: 'POST', branchScoped: true });
}
