import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { OperatorAuthController } from './operator-auth.controller.js';
import { OperatorAuthService } from './operator-auth.service.js';
import { OperatorsController } from './operators.controller.js';
import { OperatorsService } from './operators.service.js';

@Module({
  imports: [AuthModule],
  controllers: [OperatorsController, OperatorAuthController],
  providers: [OperatorsService, OperatorAuthService],
})
export class OperatorsModule {}
