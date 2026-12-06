import { Module } from '@nestjs/common';
import { AccessService } from './access.service.js';
import { MeController } from './me.controller.js';

@Module({
  controllers: [MeController],
  providers: [AccessService],
  exports: [AccessService],
})
export class AccessModule {}
