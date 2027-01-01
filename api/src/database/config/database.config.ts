import { registerAs } from '@nestjs/config';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import validateConfig from '../../utils/validate-config.js';
import type { DatabaseConfig } from './database-config.type.js';

export const DEFAULT_DATABASE_URL =
  'postgres://tickets:tickets@localhost:5433/tickets';

class EnvironmentVariablesValidator {
  @IsString()
  @IsOptional()
  DATABASE_URL?: string;

  @IsInt()
  @Min(1)
  @IsOptional()
  DATABASE_MAX_CONNECTIONS?: number;
}

export default registerAs<DatabaseConfig>('database', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  return {
    url: process.env.DATABASE_URL || DEFAULT_DATABASE_URL,
    maxConnections: process.env.DATABASE_MAX_CONNECTIONS
      ? parseInt(process.env.DATABASE_MAX_CONNECTIONS, 10)
      : 20,
  };
});
