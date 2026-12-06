import { z } from 'zod';
import { roleSchema, uuidSchema, type CreateUserRequest } from '@lubriflow/shared';
import { apiFetch } from '@/lib/api';

export const userViewSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  email: z.string().nullable(),
  status: z.enum(['active', 'inactive']),
  hasPin: z.boolean(),
  pinLocked: z.boolean(),
  roles: z.array(z.object({ id: uuidSchema, role: roleSchema, branchId: uuidSchema.nullable() })),
});
export type UserView = z.infer<typeof userViewSchema>;

export const listUsers = () =>
  apiFetch('/users', { branchScoped: true, schema: z.array(userViewSchema) });

export const createUser = (body: CreateUserRequest) =>
  apiFetch('/users', { method: 'POST', body, branchScoped: true, schema: userViewSchema });

export const removeUserRole = (userId: string, roleId: string) =>
  apiFetch(`/users/${userId}/roles/${roleId}`, { method: 'DELETE', branchScoped: true });

export const deactivateUser = (userId: string) =>
  apiFetch(`/users/${userId}/deactivate`, {
    method: 'POST',
    branchScoped: true,
    schema: userViewSchema,
  });
