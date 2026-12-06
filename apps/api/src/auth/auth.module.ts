import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { AccessTokenService } from './access-token.service.js';
import { AuthController } from './auth.controller.js';
import { AuthLookupRepository } from './auth-lookup.repository.js';
import { AuthService } from './auth.service.js';
import { PasswordHasher } from './password-hasher.service.js';
import { RefreshTokenService } from './refresh-token.service.js';
import { SessionService } from './session.service.js';

@Module({
  imports: [AccessModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthLookupRepository,
    PasswordHasher,
    AccessTokenService,
    RefreshTokenService,
    SessionService,
  ],
  exports: [AccessTokenService, PasswordHasher, SessionService],
})
export class AuthModule {}
