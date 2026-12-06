import { z } from 'zod';
import { passwordSchema } from '../auth/schemas.js';
import { uuidSchema } from '../common/uuid.js';
import { isOperatorOnly, roleSchema } from './roles.js';

export const assignRoleRequestSchema = z
  .object({ role: roleSchema, branchId: uuidSchema.nullable() })
  .superRefine((v, ctx) => {
    if (v.role === 'owner' && v.branchId !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['branchId'],
        message: 'owner role must not have a branch',
      });
    }
    if (v.role !== 'owner' && v.branchId === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['branchId'],
        message: 'branchId is required for non-owner roles',
      });
    }
  });
export type AssignRoleRequest = z.infer<typeof assignRoleRequestSchema>;

const normalizedEmail = z.string().trim().toLowerCase().pipe(z.email());

export const createUserRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: normalizedEmail.nullish(),
    password: passwordSchema.nullish(),
    roles: z.array(assignRoleRequestSchema).min(1),
  })
  .superRefine((v, ctx) => {
    const hasEmail = v.email != null;
    const hasPassword = v.password != null;
    if (hasEmail && !hasPassword) {
      ctx.addIssue({
        code: 'custom',
        path: ['password'],
        message: 'password is required when email is set',
      });
    }
    if (hasPassword && !hasEmail) {
      ctx.addIssue({
        code: 'custom',
        path: ['email'],
        message: 'email is required when password is set',
      });
    }
    if (!isOperatorOnly(v.roles.map((r) => r.role)) && !(hasEmail && hasPassword)) {
      ctx.addIssue({
        code: 'custom',
        path: ['email'],
        message: 'email and password are required unless all roles are technician/washer',
      });
    }
  });
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

export const meResponseSchema = z.object({
  user: z.object({ id: uuidSchema, name: z.string(), email: z.string().nullable() }),
  tenant: z.object({ id: uuidSchema, tradeName: z.string() }),
  branches: z.array(z.object({ id: uuidSchema, name: z.string(), role: roleSchema })),
  isOwner: z.boolean(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

const branchName = z.string().trim().min(1).max(120);

export const createBranchRequestSchema = z.object({
  name: branchName,
  address: z.string().trim().max(250).optional(),
});
export type CreateBranchRequest = z.infer<typeof createBranchRequestSchema>;

export const renameBranchRequestSchema = z.object({ name: branchName });
export type RenameBranchRequest = z.infer<typeof renameBranchRequestSchema>;

export const branchSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  address: z.string().nullable(),
  status: z.enum(['active', 'inactive']),
});
export type Branch = z.infer<typeof branchSchema>;
