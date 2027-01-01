import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { PaymentGateway } from '../src/bookings/infrastructure/payment/payment.gateway.js';
import { SeatLockRepository } from '../src/reservations/infrastructure/persistence/seat-lock.repository.js';
import { ServiceProxy } from './service-proxy.js';
import { REDIS_URL, startTestApp, type TestApp } from './start-test-app.js';

const SEATS_PER_ROW = 20;

interface Reply {
  status: number;
  body: {
    id: string;
    seats: string[];
    secondsLeft: number;
    code?: string;
    message?: string;
  };
}

// Each test uses its own seats, so they don't get in each other's way.
describe('Reservations (e2e)', () => {
  let test: TestApp;

  const reserve = async (
    seats: string[],
    id: string = randomUUID(),
  ): Promise<Reply> => {
    const response = await fetch(`${test.url}/api/v1/reservations/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seats }),
    });
    return {
      status: response.status,
      body: (await response.json()) as Reply['body'],
    };
  };

  const cancel = async (id: string, seats: string[]) => {
    const url = `${test.url}/api/v1/reservations/${id}?seats=${seats.join(',')}`;
    return (await fetch(url, { method: 'DELETE' })).status;
  };

  const buy = async (
    seats: string[],
    {
      key = randomUUID() as string,
      ...rest
    }: { key?: string; reservationId?: string; paymentOutcome?: string } = {},
  ): Promise<Reply> => {
    const response = await fetch(`${test.url}/api/v1/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ userId: 'user-1', seats, ...rest }),
    });
    return {
      status: response.status,
      body: (await response.json()) as Reply['body'],
    };
  };

  /** Skips ahead to when a seat's reservation has this much time left. */
  const setMsLeft = async (seat: string, ms: number) =>
    expect(await test.redis.pexpire(`seat-lock:${seat}`, ms)).toBe(1);

  beforeAll(async () => {
    test = await startTestApp();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await test?.stop();
  });

  it('should reserve the chosen seats and show them as taken to everyone', async () => {
    const id = randomUUID();
    const { status, body } = await reserve(['A8', 'A7'], id);

    expect(status).toBe(200);
    expect(body).toMatchObject({ id, seats: ['A7', 'A8'] });
    expect(body.secondsLeft).toBeGreaterThan(595);
    expect(body.secondsLeft).toBeLessThanOrEqual(600);

    const free = await test.available('A');
    expect(free).toHaveLength(SEATS_PER_ROW - 2);
    expect(free).not.toContain('A7');
  });

  it('should give a seat to only one of 100 people', async () => {
    const replies = await Promise.all(
      Array.from({ length: 100 }, () => reserve(['B7'])),
    );

    expect(replies.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(
      replies.filter(({ body }) => body.code === 'SEATS_TAKEN'),
    ).toHaveLength(99);
  });

  it('should never reserve part of an order, or a seat twice, when orders overlap', async () => {
    // Person n wants seats n, n+1 and n+2, so everyone overlaps with others.
    const replies = await Promise.all(
      Array.from({ length: 90 }, (_, i) =>
        reserve([0, 1, 2].map((n) => `C${((i + n) % SEATS_PER_ROW) + 1}`)),
      ),
    );

    const reserved = replies.filter(({ status }) => status === 200);
    const seats = reserved.flatMap(({ body }) => body.seats);
    expect(reserved.length).toBeGreaterThan(0);
    expect(seats).toHaveLength(reserved.length * 3);
    expect(new Set(seats).size).toBe(seats.length);
    // Nobody who was turned away is still blocking a seat.
    expect(await test.available('C')).toHaveLength(
      SEATS_PER_ROW - seats.length,
    );
  });

  it("should say that a seat can't be booked, but not that it is only reserved", async () => {
    await reserve(['D7']);
    const { status, body } = await reserve(['D6', 'D7']);

    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: 'SEATS_TAKEN',
      seats: ['D7'],
      message:
        "Seat D7 can't be booked now. It has already been booked or purchased.",
    });
  });

  it('should refuse a sold seat, and leave the rest of the order free', async () => {
    expect((await buy(['E7'])).status).toBe(201);
    const { status, body } = await reserve(['E7', 'E8']);

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'SEATS_TAKEN', seats: ['E7'] });
    expect(await test.available('E')).toContain('E8');
    expect((await reserve(['E8'])).status).toBe(200);
  });

  it('should refuse a seat that is sold just before it is locked', async () => {
    const locks = test.app.get(SeatLockRepository);
    const lock = locks.lock.bind(locks);
    vi.spyOn(locks, 'lock').mockImplementationOnce(async (id, seats) => {
      expect((await buy(['F7'])).status).toBe(201);
      return lock(id, seats);
    });

    expect((await reserve(['F7'])).status).toBe(409);
  });

  it('should free the seats if the buyer freezes or leaves', async () => {
    await reserve(['G7']);
    expect(await test.available('G')).not.toContain('G7');

    // The buyer never comes back. Skip to the end of the 10 minutes.
    await setMsLeft('G7', 50);
    await delay(100);
    expect(await test.available('G')).toContain('G7');
    expect((await reserve(['G7'])).status).toBe(200);
  });

  it('should return the same reservation, with no extra time, when repeated', async () => {
    const id = randomUUID();
    await reserve(['H7'], id);
    await setMsLeft('H7', 5_000);

    const { status, body } = await reserve(['H7'], id);
    expect(status).toBe(200);
    expect(body.secondsLeft).toBeLessThanOrEqual(5);
  });

  it('should free the seats when the buyer cancels, but nobody else can', async () => {
    const id = randomUUID();
    await reserve(['I7', 'I8'], id);

    expect(await cancel(randomUUID(), ['I7', 'I8'])).toBe(204);
    expect(await test.available('I')).toHaveLength(SEATS_PER_ROW - 2);

    expect(await cancel(id, ['I7', 'I8'])).toBe(204);
    expect(await test.available('I')).toHaveLength(SEATS_PER_ROW);
  });

  describe('paying', () => {
    it('should sell a reserved seat only to the person who reserved it', async () => {
      const charge = vi.spyOn(test.app.get(PaymentGateway), 'charge');
      const reservationId = randomUUID();
      await reserve(['K1', 'K2'], reservationId);

      // 50 others go for K1 at the same moment, with and without a reservation.
      const [owner, ...others] = await Promise.all([
        buy(['K1', 'K2'], { reservationId }),
        ...Array.from({ length: 50 }, (_, i) =>
          buy(['K1'], i % 2 ? { reservationId: randomUUID() } : {}),
        ),
      ]);

      expect(owner.status).toBe(201);
      for (const { status, body } of others) {
        expect(status).toBe(409);
        expect(body).toMatchObject({ code: 'SEATS_TAKEN', seats: ['K1'] });
      }
      expect(charge).toHaveBeenCalledOnce();
    });

    it('should sell nothing if someone else reserved one of the seats', async () => {
      await reserve(['K4']);
      const { status, body } = await buy(['K3', 'K4', 'K5']);

      expect(status).toBe(409);
      expect(body.seats).toEqual(['K4']);
      expect(await test.available('K')).toEqual(
        expect.arrayContaining(['K3', 'K5']) as string[],
      );
    });

    it('should keep the reservation if the payment fails, without extra time', async () => {
      const reservationId = randomUUID();
      await reserve(['K7'], reservationId);
      await setMsLeft('K7', 60_000);

      const failed = await buy(['K7'], {
        reservationId,
        paymentOutcome: 'failure',
      });
      expect(failed.status).toBe(402);
      expect(await test.redis.pttl('seat-lock:K7')).toBeLessThanOrEqual(60_000);

      expect(await test.available('K')).not.toContain('K7');
      expect((await reserve(['K7'])).status).toBe(409);
      expect((await buy(['K7'])).status).toBe(409);
      expect((await buy(['K7'], { reservationId })).status).toBe(201);
    });

    it('should refuse a late buyer if someone else has reserved the seat since', async () => {
      const charge = vi.spyOn(test.app.get(PaymentGateway), 'charge');
      const late = randomUUID();
      await reserve(['K9'], late);
      await setMsLeft('K9', 50);
      await delay(100);
      const next = randomUUID();
      await reserve(['K9'], next);

      expect((await buy(['K9'], { reservationId: late })).status).toBe(409);
      expect(charge).not.toHaveBeenCalled();
      expect((await buy(['K9'], { reservationId: next })).status).toBe(201);
    });

    it('should still sell to a late buyer if nobody else took the seat', async () => {
      const reservationId = randomUUID();
      await reserve(['K11'], reservationId);
      await setMsLeft('K11', 50);
      await delay(100);

      expect((await buy(['K11'], { reservationId })).status).toBe(201);
    });

    it('should repeat the original answer, even if the seat is reserved by now', async () => {
      const order = { key: randomUUID(), paymentOutcome: 'failure' };
      expect((await buy(['K13'], order)).status).toBe(402);
      await reserve(['K13']);

      expect((await buy(['K13'], order)).status).toBe(402);
    });
  });

  describe('when Redis is down', () => {
    let normal: TestApp;

    beforeAll(async () => {
      normal = test;
      test = await startTestApp({ redisAddress: 'redis://localhost:1' });
    });

    afterAll(async () => {
      await test.stop();
      test = normal;
    });

    it('should keep selling, and still sell a seat to only one of 50 buyers', async () => {
      const buyers = Array.from({ length: 50 }, () => randomUUID());
      for (const { status, body } of await Promise.all(
        buyers.map((id) => reserve(['L7'], id)),
      )) {
        expect(status).toBe(200);
        expect(body.secondsLeft).toBeNull();
      }

      const replies = await Promise.all(
        buyers.map((reservationId) => buy(['L7'], { reservationId })),
      );
      expect(replies.filter(({ status }) => status === 201)).toHaveLength(1);
      expect(
        replies.filter(({ body }) => body.code === 'SEATS_TAKEN'),
      ).toHaveLength(49);
      expect(await test.available('L')).not.toContain('L7');
    });
  });

  describe('when Redis breaks after a buyer has reserved', () => {
    let normal: TestApp;
    let proxy: ServiceProxy;

    /** Resolves once reservations are kept in Redis again. */
    const reservingWorks = () => {
      const id = randomUUID();
      return vi.waitFor(
        async () => {
          const { body } = await reserve(['A1'], id);
          expect(body.secondsLeft).toBeGreaterThan(0);
          await cancel(id, ['A1']);
        },
        { timeout: 4_000, interval: 100 },
      );
    };

    beforeAll(async () => {
      normal = test;
      proxy = await ServiceProxy.start(REDIS_URL);
      test = await startTestApp({ redisAddress: proxy.url });
    });

    afterAll(async () => {
      await test.stop();
      proxy.stop();
      test = normal;
    });

    it.each([
      { state: 'down', seat: 'C7' },
      { state: 'silent', seat: 'D7' },
    ] as const)(
      'should still sell the seat once, without a long wait, when Redis is $state',
      async ({ state, seat }) => {
        const charge = vi.spyOn(test.app.get(PaymentGateway), 'charge');
        const reservationId = randomUUID();
        const reserved = await reserve([seat], reservationId);
        expect(reserved.body.secondsLeft).toBeGreaterThan(0);
        expect((await buy([seat])).status).toBe(409);

        proxy.set(state);
        const start = performance.now();
        const replies = await Promise.all([
          buy([seat], { reservationId }),
          ...Array.from({ length: 49 }, () => buy([seat])),
        ]);
        expect(performance.now() - start).toBeLessThan(3_000);

        expect(replies.filter(({ status }) => status === 201)).toHaveLength(1);
        expect(
          replies.filter(({ body }) => body.code === 'SEATS_TAKEN'),
        ).toHaveLength(49);
        expect(charge).toHaveBeenCalledOnce();

        // Only the first requests wait for Redis. After that, it counts as down.
        const next = performance.now();
        expect((await reserve([seat])).status).toBe(409);
        expect(performance.now() - next).toBeLessThan(500);

        // The seat stays sold, and reserving starts to work again by itself.
        proxy.set('working');
        await reservingWorks();
        expect((await reserve([seat])).status).toBe(409);
      },
      10_000,
    );
  });

  it('should reject invalid requests', async () => {
    expect((await reserve(['J7'], 'not-an-id')).status).toBe(400);
    expect((await reserve([])).status).toBe(422);
    expect(await cancel(randomUUID(), [])).toBe(422);
    expect(await cancel('not-an-id', ['J7'])).toBe(400);

    const { status, body } = await reserve(['J7', 'Z99']);
    expect(status).toBe(400);
    expect(body.code).toBe('UNKNOWN_SEATS');
    expect(await test.available('J')).toContain('J7');
  });
});
