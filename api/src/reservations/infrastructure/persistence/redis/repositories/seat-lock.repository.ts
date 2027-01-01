import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis, ReplyError } from 'ioredis';
import type { AllConfigType } from '../../../../../config/config.type.js';
import {
  RESERVATION_SECONDS,
  type LockResult,
  type SeatLockRepository,
} from '../../seat-lock.repository.js';

/**
 * Locks every seat for one reservation, or none of them.
 *
 * Redis runs a script from start to finish before it does anything else, so no
 * other buyer can get in between the check and the lock.
 *
 * EX makes Redis delete the lock by itself. It doesn't matter whether the buyer
 * cancels, freezes, or walks away with the page open: a seat can't stay locked.
 * NX leaves an existing lock alone, so repeating a request never adds time.
 */
const LOCK_SCRIPT = `
  local taken = {}
  for i, key in ipairs(KEYS) do
    local owner = redis.call('GET', key)
    if owner and owner ~= ARGV[1] then
      table.insert(taken, i)
    end
  end
  if #taken > 0 then
    return { taken, 0 }
  end

  local msLeft = ARGV[2] * 1000
  for _, key in ipairs(KEYS) do
    redis.call('SET', key, ARGV[1], 'NX', 'EX', ARGV[2])
    msLeft = math.min(msLeft, redis.call('PTTL', key))
  end
  return { taken, msLeft }
`;

/**
 * Unlocks only what this reservation still owns. A late cancel must not remove
 * the lock of the buyer who came next.
 */
const UNLOCK_SCRIPT = `
  for _, key in ipairs(KEYS) do
    if redis.call('GET', key) == ARGV[1] then
      redis.call('DEL', key)
    end
  end
`;

const keyOf = (seat: string) => `seat-lock:${seat}`;

/**
 * Talks to Redis, which remembers who is buying which seat right now.
 *
 * Redis is a helper, not the source of truth: PostgreSQL decides who owns a
 * seat. The API therefore starts and keeps working without Redis, and the
 * settings below make sure that an outage doesn't slow requests down.
 */
@Injectable()
export class SeatLockRedisRepository
  implements SeatLockRepository, OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(SeatLockRedisRepository.name);
  private readonly redis: Redis;

  constructor(configService: ConfigService<AllConfigType>) {
    const url = configService.getOrThrow('redis.url', { infer: true });
    this.redis = new Redis(url, {
      lazyConnect: true,
      connectTimeout: 1_000,
      // While disconnected, fail at once instead of saving commands for later.
      enableOfflineQueue: false,
      // If Redis is connected but silent for a second, treat it as down. Don't make
      // this much shorter: these timers also run out when this process is busy, and
      // it would then ignore reservations although Redis is fine.
      commandTimeout: 1_000,
      socketTimeout: 1_000,
      retryStrategy: () => 1_000,
    });
  }

  async onModuleInit() {
    // The client reports every failed attempt to reconnect. Log only the changes.
    let isDown = false;
    this.redis.on('error', () => {}); // always followed by 'reconnecting'
    this.redis.on('reconnecting', () => {
      if (!isDown) {
        isDown = true;
        this.logger.warn(
          'Redis is unreachable. Sales continue, but seats can\'t be reserved. Start it with "npm run db:up".',
        );
      }
    });
    this.redis.on('ready', () => {
      isDown = false;
      this.logger.log('Connected to Redis');
    });

    // If this fails, the client keeps trying in the background.
    await this.redis.connect().catch(() => {});
  }

  onApplicationShutdown() {
    this.redis.disconnect();
  }

  lock(reservationId: string, seats: string[]): Promise<LockResult> {
    return this.ask<LockResult>({ taken: [], secondsLeft: null }, async () => {
      const [taken, msLeft] = (await this.redis.eval(
        LOCK_SCRIPT,
        seats.length,
        ...seats.map(keyOf),
        reservationId,
        RESERVATION_SECONDS,
      )) as [number[], number];
      return {
        // Lua counts from 1.
        taken: taken.map((position) => seats[position - 1]),
        secondsLeft: Math.floor(msLeft / 1000),
      };
    });
  }

  async unlock(reservationId: string, seats: string[]): Promise<void> {
    await this.ask(null, () =>
      this.redis.eval(
        UNLOCK_SCRIPT,
        seats.length,
        ...seats.map(keyOf),
        reservationId,
      ),
    );
  }

  /** Which of these seats are locked, not counting the given reservation's own. */
  findLockedByOthers(
    seats: string[],
    reservationId?: string,
  ): Promise<string[]> {
    return this.ask<string[]>([], async () => {
      const owners = await this.redis.mget(seats.map(keyOf));
      return seats.filter((_, i) => owners[i] && owners[i] !== reservationId);
    });
  }

  /** Without an answer from Redis, no seat counts as locked: PostgreSQL decides. */
  private async ask<T>(fallback: T, question: () => Promise<T>): Promise<T> {
    try {
      return await question();
    } catch (error) {
      // Lost connections are logged above. This is Redis refusing a command.
      if (error instanceof ReplyError) {
        this.logger.error(error);
      }
      return fallback;
    }
  }
}
