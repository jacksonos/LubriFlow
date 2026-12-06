import { SetMetadata } from '@nestjs/common';
import type { Role } from '@lubriflow/shared';

export const ROLES_KEY = 'roles';

/**
 * Restricts a handler/controller to the given roles (handler overrides controller).
 *
 * - On a @BranchScoped route: the user's effective role in the working branch must be listed.
 * - On a route that is NOT branch-scoped: only tenant-wide authority applies, so the route is
 *   allowed iff 'owner' is listed and the user is an owner. Tenant-level management (branches)
 *   is therefore owner-only; anything for admin/cashier/etc. must be @BranchScoped.
 *
 * Every business endpoint MUST declare @Roles (enforced by test/roles.e2e-spec.ts); a route
 * without @Roles only requires authentication.
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
