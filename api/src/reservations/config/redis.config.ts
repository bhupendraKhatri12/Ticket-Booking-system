import { registerAs } from '@nestjs/config';
import { IsOptional, IsString } from 'class-validator';
import validateConfig from '../../utils/validate-config.js';
import type { RedisConfig } from './redis-config.type.js';

class EnvironmentVariablesValidator {
  @IsString()
  @IsOptional()
  REDIS_URL?: string;
}

export default registerAs<RedisConfig>('redis', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  return {
    url: process.env.REDIS_URL || 'redis://localhost:6380',
  };
});
