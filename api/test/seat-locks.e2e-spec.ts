import { Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  RESERVATION_SECONDS,
  SeatLocksService,
} from '../src/reservations/seat-locks.service.js';

// These tests need the real Redis ("npm run db:up"). Every test has its own key
// prefix, so your locks are safe. What is left over expires by itself.
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6380';

describe('Seat locks (e2e)', () => {
  let redis: Redis;
  let prefix: string;
  let locks: SeatLocksService;

  const connect = async (url: string) => {
    vi.stubEnv('REDIS_URL', url);
    const service = new SeatLocksService();
    vi.unstubAllEnvs();
    await service.onModuleInit();
    return service;
  };

  const msLeft = (seat: string) => redis.pttl(`${prefix}seat-lock:${seat}`);

  /** Skips ahead to when a seat has this much time left. */
  const setMsLeft = async (seat: string, ms: number) =>
    expect(await redis.pexpire(`${prefix}seat-lock:${seat}`, ms)).toBe(1);

  beforeAll(() => {
    Logger.overrideLogger(false);
    redis = new Redis(REDIS_URL);
  });

  beforeEach(async () => {
    prefix = `test_${randomUUID()}:`;
    const url = new URL(REDIS_URL);
    url.searchParams.set('keyPrefix', prefix);
    locks = await connect(url.toString());
  });

  afterEach(() => {
    locks.onApplicationShutdown();
  });

  afterAll(() => {
    redis.disconnect();
  });

  it('gives a seat to only one of 100 buyers', async () => {
    const results = await Promise.all(
      Array.from({ length: 100 }, () => locks.lock(randomUUID(), ['B7'])),
    );

    const winners = results.filter(({ taken }) => taken.length === 0);
    expect(winners).toHaveLength(1);
    expect(winners[0].secondsLeft).toBeGreaterThan(0);
  });

  it('locks all the seats of an order, or none of them', async () => {
    await locks.lock('first', ['B7']);

    expect(await locks.lock('second', ['B6', 'B7', 'B8'])).toMatchObject({
      taken: ['B7'],
    });
    expect(await locks.lockedByOthers(['B6', 'B7', 'B8'])).toEqual(['B7']);
  });

  it('frees the seats after 10 minutes if the buyer freezes or leaves', async () => {
    const seats = ['B7', 'B8'];
    await locks.lock('gone', seats);
    for (const seat of seats) {
      expect(await msLeft(seat)).toBeGreaterThan(595_000);
      expect(await msLeft(seat)).toBeLessThanOrEqual(600_000);
    }

    // The buyer never cancels. Skip to the last moment of the 10 minutes.
    await setMsLeft('B7', 200);
    await setMsLeft('B8', 200);
    expect((await locks.lock('next', seats)).taken).toEqual(seats);
    await delay(250);
    expect(await locks.lock('next', seats)).toEqual({
      taken: [],
      secondsLeft: RESERVATION_SECONDS,
    });
  });

  it('gives a reservation no extra time when it is repeated', async () => {
    await locks.lock('buyer', ['B7']);
    await setMsLeft('B7', 5_000);

    const { taken, secondsLeft } = await locks.lock('buyer', ['B7']);
    expect(taken).toEqual([]);
    expect(secondsLeft).toBeLessThanOrEqual(5);
    expect(await msLeft('B7')).toBeLessThanOrEqual(5_000);
  });

  it('lets only the owner unlock a seat', async () => {
    await locks.lock('owner', ['B7']);

    await locks.unlock('someone-else', ['B7']);
    expect(await locks.lockedByOthers(['B7'])).toEqual(['B7']);

    await locks.unlock('owner', ['B7']);
    expect(await locks.lockedByOthers(['B7'])).toEqual([]);
  });

  it("doesn't count a buyer's own seats as locked by others", async () => {
    await locks.lock('owner', ['B7']);

    expect(await locks.lockedByOthers(['B7', 'B8'], 'owner')).toEqual([]);
    expect(await locks.lockedByOthers(['B7', 'B8'], 'other')).toEqual(['B7']);
  });

  it('still sees the locks when the API is too busy to read the answer', async () => {
    await locks.lock('owner', ['B7']);

    const answer = locks.lockedByOthers(['B7']);
    const end = Date.now() + 500;
    while (Date.now() < end) {
      // Keep the process busy.
    }
    expect(await answer).toEqual(['B7']);
  });

  it('counts no seat as locked when Redis is unreachable', async () => {
    const offline = await connect('redis://localhost:1');

    expect(await offline.lock('buyer', ['B7'])).toEqual({
      taken: [],
      secondsLeft: null,
    });
    expect(await offline.lockedByOthers(['B7'])).toEqual([]);
    await expect(offline.unlock('buyer', ['B7'])).resolves.toBeUndefined();
    offline.onApplicationShutdown();
  });
});
