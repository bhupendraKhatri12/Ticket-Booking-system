import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';

const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgres://tickets:tickets@localhost:5433/tickets';

export interface TestApp {
  app: INestApplication;
  url: string;
  /** Sees the same keys as the app. */
  redis: Redis;
  /** Labels of the seats in a row that can be booked right now. */
  available: (row: string) => Promise<string[]>;
  stop: () => Promise<void>;
}

/**
 * Starts the API on the real PostgreSQL and Redis ("npm run db:up"), because
 * their locks are what is being tested. It gets its own database schema and
 * Redis key prefix, so your data is safe.
 */
export async function startTestApp(
  redisAddress = process.env.REDIS_URL ?? 'redis://localhost:6380',
): Promise<TestApp> {
  const name = `test_${randomUUID().replaceAll('-', '')}`;

  const admin = new Client({ connectionString: DATABASE_URL });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${name}`);

  const databaseUrl = new URL(DATABASE_URL);
  databaseUrl.searchParams.set('options', `-c search_path=${name}`);
  const redisUrl = new URL(redisAddress);
  redisUrl.searchParams.set('keyPrefix', `${name}:`);
  vi.stubEnv('DATABASE_URL', databaseUrl.toString());
  vi.stubEnv('REDIS_URL', redisUrl.toString());

  const module = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = configureApp(module.createNestApplication());
  await app.listen(0);
  vi.unstubAllEnvs();

  const url = await app.getUrl();
  const redis = new Redis(redisUrl.toString(), { lazyConnect: true });

  return {
    app,
    url,
    redis,
    available: async (row) => {
      const response = await fetch(`${url}/api/tickets`);
      const { tiers } = (await response.json()) as {
        tiers: {
          seats: { label: string; row: string; available: boolean }[];
        }[];
      };
      return tiers
        .flatMap(({ seats }) => seats)
        .filter((seat) => seat.row === row && seat.available)
        .map(({ label }) => label);
    },
    stop: async () => {
      await app.close();
      redis.disconnect();
      await admin.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);
      await admin.end();
    },
  };
}
