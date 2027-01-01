import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  TypeOrmModuleOptions,
  TypeOrmOptionsFactory,
} from '@nestjs/typeorm';
import { Socket } from 'node:net';
import type { AllConfigType } from '../config/config.type.js';

/** Nothing here takes this long. Without a limit, a request could wait forever. */
const SILENCE_MS = 4_000;

/**
 * A connection to PostgreSQL that closes when no answer comes, for example
 * because the server froze or the network broke. pg's own query_timeout isn't
 * enough: it gives up on the query, but puts the dead connection back in the
 * pool for the next request.
 */
function openSocket() {
  const socket = new Socket();
  return socket.setTimeout(SILENCE_MS, () =>
    socket.destroy(
      Object.assign(new Error('PostgreSQL did not answer in time'), {
        code: 'ETIMEDOUT',
      }),
    ),
  );
}

@Injectable()
export class TypeOrmConfigService implements TypeOrmOptionsFactory {
  constructor(private readonly configService: ConfigService<AllConfigType>) {}

  createTypeOrmOptions(): TypeOrmModuleOptions {
    return {
      type: 'postgres',
      url: this.configService.getOrThrow('database.url', { infer: true }),
      autoLoadEntities: true,
      // Tables change through migrations only.
      synchronize: false,
      logging:
        this.configService.get('app.nodeEnv', { infer: true }) === 'development'
          ? ['error', 'warn', 'migration']
          : false,
      extra: {
        // https://node-postgres.com/apis/pool
        max: this.configService.getOrThrow('database.maxConnections', {
          infer: true,
        }),
        connectionTimeoutMillis: 5_000,
        stream: openSocket,
        // Shorter than SILENCE_MS, so that the pool closes unused connections
        // before they look dead.
        idleTimeoutMillis: 3_000,
        // Waiting for a seat that someone else is booking isn't silence. Longer
        // than the limit below, which frees the seat if that booking is stuck.
        lock_timeout: 3_000,
        // If this process stalls in the middle of a transaction, PostgreSQL ends
        // it and frees its locks. Otherwise buyers waiting for those seats would
        // use up every connection. No transaction here waits for anything but
        // the database.
        idle_in_transaction_session_timeout: 2_000,
      },
    };
  }
}
