import type { RedisOptions } from 'ioredis';

/**
 * For Redis commands that a buyer waits for. Redis is a helper, so an outage
 * must not slow requests down.
 */
export const FAIL_FAST: RedisOptions = {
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
};
