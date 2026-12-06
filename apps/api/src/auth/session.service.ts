import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { authSessions } from '../db/schema/index.js';
import { TenantDb } from '../db/tenant-db.js';

@Injectable()
export class SessionService {
  constructor(private readonly tenantDb: TenantDb) {}

  /** Revokes one session (idempotent). Runs in the current tenant transaction. */
  async revoke(sessionId: string): Promise<void> {
    await this.tenantDb
      .current()
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)));
  }

  /**
   * Revokes every non-revoked session of a user (e.g. on deactivation). Runs in the current tenant
   * transaction; returns the number of sessions revoked.
   */
  async revokeAllForUser(userId: string): Promise<number> {
    const rows = await this.tenantDb
      .current()
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)))
      .returning({ id: authSessions.id });
    return rows.length;
  }
}
