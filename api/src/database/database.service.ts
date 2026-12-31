import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { SCHEMA_SQL, SEED_SQL } from './schema.js';

const DEFAULT_URL = 'postgres://tickets:tickets@localhost:5433/tickets';

@Injectable()
export class DatabaseService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly pool = new Pool({
    connectionString: process.env.DATABASE_URL ?? DEFAULT_URL,
    max: 20,
    connectionTimeoutMillis: 5_000,
    // If this process stalls in the middle of a transaction, PostgreSQL ends it
    // and frees its locks. Otherwise buyers waiting for those seats would use up
    // every connection. No transaction here waits for anything but the database.
    idle_in_transaction_session_timeout: 2_000,
  });

  async onModuleInit() {
    // Without a listener, losing an idle connection would crash the process.
    this.pool.on('error', (error) => this.logger.error(error.message));

    try {
      await this.transaction(async (tx) => {
        // Only one API copy at a time may create the tables and seed the tickets.
        await tx.query('SELECT pg_advisory_xact_lock(727001)');
        await tx.query(SCHEMA_SQL);
        await tx.query(SEED_SQL);
      });
    } catch (error) {
      this.logger.error(
        'Could not set up PostgreSQL. Is it running? Start it with "npm run db:up".',
      );
      throw error;
    }
  }

  async onApplicationShutdown() {
    await this.pool.end();
  }

  query<Row extends QueryResultRow>(sql: string, params: unknown[] = []) {
    return this.pool.query<Row>(sql, params);
  }

  /** Runs `work` in one transaction, and rolls everything back if it throws. */
  async transaction<T>(work: (tx: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let broken: Error | undefined;
    // The pool only listens for errors on idle connections. Without a listener,
    // losing this one between two queries would crash the process.
    const onConnectionLost = (error: Error) => {
      broken = error;
    };
    client.on('error', onConnectionLost);
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: Error) => {
        broken = rollbackError;
      });
      throw error;
    } finally {
      client.off('error', onConnectionLost);
      // Passing an error discards the connection instead of reusing it.
      client.release(broken);
    }
  }
}
