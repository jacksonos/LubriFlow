import { Injectable } from '@nestjs/common';
import { validateEnv, type AppConfig } from './env.js';

@Injectable()
export class ConfigService {
  readonly values: AppConfig = validateEnv(process.env);

  get<K extends keyof AppConfig>(key: K): AppConfig[K] {
    return this.values[key];
  }
}
