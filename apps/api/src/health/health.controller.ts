import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/public.decorator.js';
import { ConfigService } from '../config/config.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly config: ConfigService) {}

  @Public()
  @Get()
  check(): { status: 'ok' } {
    void this.config.get('PORT');
    return { status: 'ok' };
  }
}
