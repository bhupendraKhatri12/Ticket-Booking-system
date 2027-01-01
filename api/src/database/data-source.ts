import 'dotenv/config';
import 'reflect-metadata';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { DEFAULT_DATABASE_URL } from './config/database.config.js';

/** Used by the TypeORM command line, on the built files. */
export const AppDataSource = new DataSource({
  type: 'postgres',
  url: process.env.DATABASE_URL || DEFAULT_DATABASE_URL,
  synchronize: false,
  entities: [join(import.meta.dirname, '/../**/*.entity.js')],
  migrations: [join(import.meta.dirname, '/migrations/**/*.js')],
});
