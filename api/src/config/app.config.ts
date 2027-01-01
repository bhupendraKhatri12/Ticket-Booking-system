import { registerAs } from '@nestjs/config';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import validateConfig from '../utils/validate-config.js';
import type { AppConfig } from './app-config.type.js';

enum Environment {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

class EnvironmentVariablesValidator {
  @IsEnum(Environment)
  @IsOptional()
  NODE_ENV?: Environment;

  @IsInt()
  @Min(0)
  @Max(65535)
  @IsOptional()
  PORT?: number;

  @IsString()
  @IsOptional()
  APP_CORS_ORIGINS?: string;

  @IsString()
  @IsOptional()
  API_PREFIX?: string;

  @IsInt()
  @Min(1)
  @IsOptional()
  APP_MAX_CONCURRENT_READS?: number;

  @IsInt()
  @Min(1)
  @IsOptional()
  APP_MAX_CONCURRENT_WRITES?: number;

  @IsInt()
  @Min(1)
  @IsOptional()
  APP_MAX_LIVE_CONNECTIONS?: number;
}

export default registerAs<AppConfig>('app', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: process.env.PORT ? parseInt(process.env.PORT, 10) : 3000,
    apiPrefix: process.env.API_PREFIX || 'api',
    corsOrigins: (process.env.APP_CORS_ORIGINS || '*')
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
    maxConcurrentReads: process.env.APP_MAX_CONCURRENT_READS
      ? parseInt(process.env.APP_MAX_CONCURRENT_READS, 10)
      : 500,
    maxConcurrentWrites: process.env.APP_MAX_CONCURRENT_WRITES
      ? parseInt(process.env.APP_MAX_CONCURRENT_WRITES, 10)
      : 200,
    maxLiveConnections: process.env.APP_MAX_LIVE_CONNECTIONS
      ? parseInt(process.env.APP_MAX_LIVE_CONNECTIONS, 10)
      : 10_000,
  };
});
