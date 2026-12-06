import { SetMetadata, createParamDecorator } from '@nestjs/common';
import type { Role } from '@lubriflow/shared';
import { RequestContext } from '../db/request-context.js';

export const BRANCH_SCOPED_KEY = 'branchScoped';

/** Marks a handler/controller as branch-scoped: requires a valid X-Branch-Id header. */
export const BranchScoped = () => SetMetadata(BRANCH_SCOPED_KEY, true);

export interface WorkingBranch {
  branchId: string;
  role: Role;
}

/** Injects the validated working branch and the user's effective role there. */
export const CurrentBranch = createParamDecorator((): WorkingBranch => {
  const s = RequestContext.get();
  if (!s?.branchId || !s.role) {
    throw new Error('CurrentBranch used on a route that is not @BranchScoped');
  }
  return { branchId: s.branchId, role: s.role };
});
