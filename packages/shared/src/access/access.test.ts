import { describe, expect, it } from 'vitest';
import {
  assignRoleRequestSchema,
  createBranchRequestSchema,
  createUserRequestSchema,
  roleSchema,
} from '../index.js';

const B = '3f2b8c1e-8a4d-4c1b-9d57-0a1b2c3d4e5f';

describe('roles', () => {
  it('rejects unknown role', () => {
    expect(roleSchema.safeParse('boss').success).toBe(false);
  });
});

describe('assignRoleRequestSchema', () => {
  it('rejects owner with branchId', () => {
    expect(assignRoleRequestSchema.safeParse({ role: 'owner', branchId: B }).success).toBe(false);
  });
  it('accepts owner without branch', () => {
    expect(assignRoleRequestSchema.safeParse({ role: 'owner', branchId: null }).success).toBe(true);
  });
  it('rejects washer without branchId', () => {
    expect(assignRoleRequestSchema.safeParse({ role: 'washer', branchId: null }).success).toBe(
      false,
    );
  });
});

describe('createUserRequestSchema', () => {
  it('accepts washer without email', () => {
    const r = createUserRequestSchema.safeParse({
      name: 'Juan',
      roles: [{ role: 'washer', branchId: B }],
    });
    expect(r.success).toBe(true);
  });
  it('rejects cashier without email', () => {
    const r = createUserRequestSchema.safeParse({
      name: 'Ana',
      roles: [{ role: 'cashier', branchId: B }],
    });
    expect(r.success).toBe(false);
  });
  it('rejects email without password', () => {
    const r = createUserRequestSchema.safeParse({
      name: 'Ana',
      email: 'a@b.com',
      roles: [{ role: 'washer', branchId: B }],
    });
    expect(r.success).toBe(false);
  });
  it('normalizes email', () => {
    const r = createUserRequestSchema.parse({
      name: ' Ana ',
      email: '  A@B.com ',
      password: '1234567890',
      roles: [{ role: 'cashier', branchId: B }],
    });
    expect(r.email).toBe('a@b.com');
    expect(r.name).toBe('Ana');
  });
});

describe('createBranchRequestSchema', () => {
  it('validates name', () => {
    expect(createBranchRequestSchema.safeParse({ name: 'Main' }).success).toBe(true);
    expect(createBranchRequestSchema.safeParse({ name: '  ' }).success).toBe(false);
    expect(createBranchRequestSchema.safeParse({ name: 'a'.repeat(121) }).success).toBe(false);
    expect(
      createBranchRequestSchema.safeParse({ name: 'x', address: 'a'.repeat(251) }).success,
    ).toBe(false);
  });
});
