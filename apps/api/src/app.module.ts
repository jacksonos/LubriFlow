import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AccessModule } from './access/access.module.js';
import { BranchesModule } from './branches/branches.module.js';
import { UsersModule } from './users/users.module.js';
import { OperatorsModule } from './operators/operators.module.js';
import { BranchContextInterceptor } from './access/branch-context.interceptor.js';
import { RolesInterceptor } from './access/roles.interceptor.js';
import { ConfigModule } from './config/config.module.js';
import { AuthModule } from './auth/auth.module.js';
import { JwtAuthGuard } from './auth/jwt-auth.guard.js';
import { DatabaseModule } from './db/database.module.js';
import { RequestContextMiddleware } from './db/request-context.middleware.js';
import { TenantTransactionInterceptor } from './db/tenant-transaction.interceptor.js';
import { HealthController } from './health/health.controller.js';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    AuthModule,
    AccessModule,
    BranchesModule,
    UsersModule,
    OperatorsModule,
  ],
  controllers: [HealthController],
  providers: [
    // Deny by default: every route needs a valid access token unless marked @Public().
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Authenticated requests run inside one tenant transaction; public routes have no tenantId.
    { provide: APP_INTERCEPTOR, useClass: TenantTransactionInterceptor },
    // Interceptor order: tenant tx -> branch context -> roles.
    // Must stay AFTER the tenant interceptor: it validates X-Branch-Id inside that transaction.
    { provide: APP_INTERCEPTOR, useClass: BranchContextInterceptor },
    // Must stay AFTER the branch interceptor: @Roles is checked against the role it resolves.
    { provide: APP_INTERCEPTOR, useClass: RolesInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
  }
}
