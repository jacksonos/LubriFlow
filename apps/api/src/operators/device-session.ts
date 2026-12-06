import { UnauthorizedException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ErrorCode } from '@lubriflow/shared';
import type { TenantDb } from '../db/tenant-db.js';

/**
 * Requires the shared-device session to still be live (exists, shared_device, not revoked).
 * Throws 401 UNAUTHENTICATED so the client refreshes, which fails for a revoked session.
 */
export async function assertDeviceSessionActive(db: TenantDb, sessionId: string): Promise<void> {
  const res = await db.current().execute(
    sql`select 1 from auth_sessions
      where id = ${sessionId} and kind = 'shared_device' and revoked_at is null`,
  );
  if (res.rows.length === 0) {
    throw new UnauthorizedException({
      code: ErrorCode.UNAUTHENTICATED,
      message: 'Device session is no longer active',
    });
  }
}
