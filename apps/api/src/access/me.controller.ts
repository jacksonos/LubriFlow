import { Controller, Get, Inject, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { ErrorCode, type MeResponse } from '@lubriflow/shared';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { tenants, users } from '../db/schema/index.js';
import { TenantDb } from '../db/tenant-db.js';
import { AccessService } from './access.service.js';

@Controller('me')
export class MeController {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    private readonly access: AccessService,
  ) {}

  /** Profile plus selectable branches. Not branch-scoped; the client auto-selects if exactly one. */
  @Get()
  async me(@CurrentUser() auth: AuthUser): Promise<MeResponse> {
    const tx = this.db.current();
    const [user] = await tx
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, auth.userId));
    const [tenant] = await tx
      .select({ id: tenants.id, tradeName: tenants.tradeName })
      .from(tenants)
      .where(eq(tenants.id, auth.tenantId));
    if (!user || !tenant) {
      throw new NotFoundException({ code: ErrorCode.NOT_FOUND, message: 'User not found' });
    }
    const branchList = await this.access.listSelectableBranches(auth.userId);
    return {
      user,
      tenant,
      branches: branchList,
      isOwner: await this.access.isOwner(auth.userId),
    };
  }
}
