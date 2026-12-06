import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { ApiExceptionFilter } from './common/api-exception.filter.js';
import { AppModule } from './app.module.js';
import { ConfigService } from './config/config.service.js';

export const GLOBAL_PREFIX = 'api/v1';

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  // req.ip (used for login throttling) is only trustworthy behind a proxy when configured here.
  app.set('trust proxy', app.get(ConfigService).get('TRUST_PROXY'));
  app.setGlobalPrefix(GLOBAL_PREFIX);
  app.use(cookieParser());
  app.useGlobalFilters(new ApiExceptionFilter());
  return app;
}
