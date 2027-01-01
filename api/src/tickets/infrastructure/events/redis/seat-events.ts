import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { Subject } from 'rxjs';
import type { AllConfigType } from '../../../../config/config.type.js';
import { FAIL_FAST } from '../../../../reservations/config/fail-fast.js';
import type { SeatEvents } from '../seat-events.js';

/** Redis pub/sub. A message reaches only those who are connected right now. */
@Injectable()
export class RedisSeatEvents
  implements SeatEvents, OnModuleInit, OnApplicationShutdown
{
  readonly changes = new Subject<void>();
  private readonly publisher: Redis;
  /** ioredis adds a key prefix to keys, but not to channels. */
  private readonly channel: string;
  /** Redis allows no other commands on a connection that subscribes. */
  private readonly subscriber: Redis;

  constructor(configService: ConfigService<AllConfigType>) {
    const url = configService.getOrThrow('redis.url', { infer: true });
    this.publisher = new Redis(url, FAIL_FAST);
    this.channel = `${this.publisher.options.keyPrefix ?? ''}seats-changed`;
    // No time limits here: it is normal to hear nothing for a long time.
    this.subscriber = new Redis(url, {
      lazyConnect: true,
      connectTimeout: 1_000,
      maxRetriesPerRequest: null,
      retryStrategy: () => 1_000,
    });
  }

  onModuleInit() {
    // The seat lock repository already logs when Redis goes away and comes back.
    this.publisher.on('error', () => {});
    this.subscriber.on('error', () => {});
    this.subscriber.on('message', () => this.changes.next());

    // Not awaited: the API starts without Redis, and both keep trying.
    this.publisher.connect().catch(() => {});
    this.subscriber.subscribe(this.channel).catch(() => {});
  }

  onApplicationShutdown() {
    this.publisher.disconnect();
    this.subscriber.disconnect();
  }

  publish() {
    // Without Redis, at least the pages connected to this process hear about it.
    this.publisher.publish(this.channel, '').catch(() => this.changes.next());
  }
}
