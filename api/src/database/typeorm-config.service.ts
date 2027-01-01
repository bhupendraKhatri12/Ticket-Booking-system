import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  TypeOrmModuleOptions,
  TypeOrmOptionsFactory,
} from '@nestjs/typeorm';
import type { AllConfigType } from '../config/config.type.js';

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
        // If this process stalls in the middle of a transaction, PostgreSQL ends
        // it and frees its locks. Otherwise buyers waiting for those seats would
        // use up every connection. No transaction here waits for anything but
        // the database.
        idle_in_transaction_session_timeout: 2_000,
      },
    };
  }
}
