/// <reference types="vite/client" />
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { BookingEntity } from '../src/bookings/infrastructure/persistence/relational/entities/booking.entity.js';
import { configureApp } from '../src/configure-app.js';
import { TicketSeedService } from '../src/database/seeds/relational/ticket/ticket-seed.service.js';
import { TicketEntity } from '../src/tickets/infrastructure/persistence/relational/entities/ticket.entity.js';
import { TierEntity } from '../src/tickets/infrastructure/persistence/relational/entities/tier.entity.js';

export const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgres://tickets:tickets@localhost:5433/tickets';

export const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6380';

const migrations = Object.values(
  import.meta.glob<Record<string, new () => object>>(
    '../src/database/migrations/*.ts',
    { eager: true },
  ),
).flatMap((exports) => Object.values(exports));

/** Creates the tables and seats, as "npm run db:up" does. */
async function setUpDatabase(url: string) {
  const dataSource = new DataSource({
    type: 'postgres',
    url,
    entities: [TierEntity, TicketEntity, BookingEntity],
    migrations,
  });
  await dataSource.initialize();
  await dataSource.runMigrations();
  await new TicketSeedService(
    dataSource.getRepository(TierEntity),
    dataSource.getRepository(TicketEntity),
  ).run();
  await dataSource.destroy();
}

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
export async function startTestApp({
  redisAddress = REDIS_URL,
  databaseAddress = DATABASE_URL,
} = {}): Promise<TestApp> {
  const name = `test_${randomUUID().replaceAll('-', '')}`;

  const admin = new Client({ connectionString: DATABASE_URL });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${name}`);

  const databaseUrl = new URL(DATABASE_URL);
  databaseUrl.searchParams.set('options', `-c search_path=${name}`);
  const redisUrl = new URL(redisAddress);
  redisUrl.searchParams.set('keyPrefix', `${name}:`);
  await setUpDatabase(databaseUrl.toString());
  const appDatabaseUrl = new URL(databaseAddress);
  appDatabaseUrl.search = databaseUrl.search;
  vi.stubEnv('DATABASE_URL', appDatabaseUrl.toString());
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
      const response = await fetch(`${url}/api/v1/tickets`);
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
