import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { AppModule } from '../src/app.module.js';
import { PaymentService } from '../src/bookings/payment.service.js';
import { configureApp } from '../src/configure-app.js';
import { DatabaseService } from '../src/database/database.service.js';

// These tests need the real PostgreSQL ("npm run db:up"), because its row locks
// are what is being tested. They use their own schema, so your data is safe.
const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgres://tickets:tickets@localhost:5433/tickets';
const SCHEMA = `test_${randomUUID().replaceAll('-', '')}`;

const SEATS_PER_ROW = 20;

interface Reply {
  status: number;
  body: {
    id: string;
    code?: string;
    seats?: string[];
    status: string;
    totalCents: number;
    tickets: string[];
  };
}

describe('Bookings (e2e)', () => {
  let admin: Client;
  let app: INestApplication;
  let db: DatabaseService;
  let payments: PaymentService;
  let url: string;

  const book = async (
    seats: string[],
    {
      key = randomUUID() as string,
      paymentOutcome = 'success',
    }: { key?: string; paymentOutcome?: string } = {},
  ): Promise<Reply> => {
    const response = await fetch(`${url}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({
        userId: 'user-1',
        seats,
        paymentOutcome,
      }),
    });
    return {
      status: response.status,
      body: (await response.json()) as Reply['body'],
    };
  };

  /** Labels of the seats in a row that can be booked right now. */
  const available = async (row: string): Promise<string[]> => {
    const response = await fetch(`${url}/api/tickets`);
    const { tiers } = (await response.json()) as {
      tiers: { seats: { label: string; row: string; available: boolean }[] }[];
    };
    return tiers
      .flatMap(({ seats }) => seats)
      .filter((seat) => seat.row === row && seat.available)
      .map(({ label }) => label);
  };

  const withStatus = (replies: Reply[], status: number) =>
    replies.filter((reply) => reply.status === status);

  beforeAll(async () => {
    admin = new Client({ connectionString: DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${SCHEMA}`);

    const testUrl = new URL(DATABASE_URL);
    testUrl.searchParams.set('options', `-c search_path=${SCHEMA}`);
    vi.stubEnv('DATABASE_URL', testUrl.toString());

    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = configureApp(module.createNestApplication());
    await app.listen(0);
    url = await app.getUrl();
    db = app.get(DatabaseService);
    payments = app.get(PaymentService);
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await db.query(
      `UPDATE tickets SET status = 'AVAILABLE', booking_id = NULL, held_until = NULL`,
    );
    await db.query('DELETE FROM bookings');
  });

  afterAll(async () => {
    await app?.close();
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.end();
    vi.unstubAllEnvs();
  });

  it('lists every seat by row and number, from front to back', async () => {
    const response = await fetch(`${url}/api/tickets`);
    const { tiers } = (await response.json()) as {
      tiers: { code: string; priceCents: number; seats: { row: string }[] }[];
    };

    expect(tiers).toMatchObject([
      { code: 'FRONT_ROW', priceCents: 5000 },
      { code: 'VIP', priceCents: 10000 },
      { code: 'GA', priceCents: 1000 },
    ]);
    expect(tiers[1].seats).toHaveLength(SEATS_PER_ROW);
    expect(tiers[1].seats[6]).toEqual({
      label: 'B7',
      row: 'B',
      number: 7,
      available: true,
    });
    const rows = tiers.flatMap(({ seats }) => seats.map(({ row }) => row));
    expect([...new Set(rows)].join('')).toBe('ABCDEFGHIJKL');
  });

  it('books the chosen seats and charges the right total', async () => {
    const { status, body } = await book(['C10', 'B7', 'B8', 'C9']);

    expect(status).toBe(201);
    expect(body).toMatchObject({ status: 'CONFIRMED', totalCents: 22000 });
    expect(body.tickets).toEqual(['B7', 'B8', 'C9', 'C10']);
    expect(await available('B')).toHaveLength(SEATS_PER_ROW - 2);
    expect(await available('B')).not.toContain('B7');
  });

  it('says which seats are taken, and books none of the others', async () => {
    await book(['B7']);
    const { status, body } = await book(['B6', 'B7', 'B8']);

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'SEATS_TAKEN', seats: ['B7'] });
    expect(await available('B')).toEqual(
      expect.arrayContaining(['B6', 'B8']) as string[],
    );
  });

  describe('when many people book at the same time', () => {
    // Losing buyers must be turned away before they pay. If the row lock is
    // missing, they are charged first and refunded later (HOLD_EXPIRED).
    const expectLosersNeverPaid = (
      replies: Reply[],
      refund: ReturnType<typeof vi.spyOn>,
    ) => {
      const codes = withStatus(replies, 409).map(({ body }) => body.code);
      expect(new Set(codes)).toEqual(new Set(['SEATS_TAKEN']));
      expect(refund).not.toHaveBeenCalled();
    };

    it('sells a seat to only one of 100 buyers', async () => {
      const refund = vi.spyOn(payments, 'refund');
      const replies = await Promise.all(
        Array.from({ length: 100 }, () => book(['B7'])),
      );

      expect(withStatus(replies, 201)).toHaveLength(1);
      expect(withStatus(replies, 409)).toHaveLength(99);
      expectLosersNeverPaid(replies, refund);
      expect(await available('B')).toHaveLength(SEATS_PER_ROW - 1);
    });

    it('never sells part of an order, or a seat twice, when orders overlap', async () => {
      const refund = vi.spyOn(payments, 'refund');
      // Buyer n wants seats n, n+1 and n+2, so everyone overlaps with others.
      const orders = Array.from({ length: 90 }, (_, i) =>
        [0, 1, 2].map((offset) => `B${((i + offset) % SEATS_PER_ROW) + 1}`),
      );
      const replies = await Promise.all(orders.map((seats) => book(seats)));

      const confirmed = withStatus(replies, 201);
      expect(confirmed.length).toBeGreaterThan(0);
      // Anything else, such as a 500, would mean a deadlock.
      expect(confirmed.length + withStatus(replies, 409).length).toBe(90);
      for (const { body } of confirmed) {
        expect(body.tickets).toHaveLength(3);
      }
      const sold = confirmed.flatMap(({ body }) => body.tickets);
      expect(new Set(sold).size).toBe(sold.length);
      expect(await available('B')).toHaveLength(SEATS_PER_ROW - sold.length);
      expectLosersNeverPaid(replies, refund);
    });
  });

  it('frees a seat if a transaction gets stuck while holding its lock', async () => {
    let unstick!: () => void;
    const stuckForever = new Promise<void>((resolve) => (unstick = resolve));
    let onLocked!: () => void;
    const locked = new Promise<void>((resolve) => (onLocked = resolve));

    const stuck = db.transaction(async (tx) => {
      await tx.query(`SELECT 1 FROM tickets WHERE label = 'B7' FOR UPDATE`);
      onLocked();
      await stuckForever;
      await tx.query('SELECT 1');
    });
    await locked;

    // Without the timeout this would wait forever.
    expect((await book(['B7'])).status).toBe(201);

    unstick();
    await expect(stuck).rejects.toThrow();
    expect((await book(['B8'])).status).toBe(201);
  });

  describe('when a request is repeated with the same key', () => {
    it('returns the original booking', async () => {
      const key = randomUUID();
      const first = await book(['B7'], { key });
      const second = await book(['B7'], { key });

      expect(second).toEqual(first);
      expect(await available('B')).toHaveLength(SEATS_PER_ROW - 1);
    });

    it('creates one booking even if the copies arrive together', async () => {
      const key = randomUUID();
      const replies = await Promise.all(
        Array.from({ length: 10 }, () => book(['B7'], { key })),
      );

      const ids = withStatus(replies, 201).map(({ body }) => body.id);
      expect(new Set(ids).size).toBe(1);
      for (const { body } of withStatus(replies, 409)) {
        expect(body.code).toBe('BOOKING_IN_PROGRESS');
      }
      expect(await available('B')).toHaveLength(SEATS_PER_ROW - 1);
    });

    it('rejects a different order', async () => {
      const key = randomUUID();
      await book(['B7'], { key });
      const { status, body } = await book(['B8'], { key });

      expect(status).toBe(422);
      expect(body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });
  });

  it('puts seats back on sale when the payment fails', async () => {
    const key = randomUUID();
    const failing = { key, paymentOutcome: 'failure' };
    const { status, body } = await book(['B7', 'B8'], failing);

    expect(status).toBe(402);
    expect(body.code).toBe('PAYMENT_FAILED');
    expect(await available('B')).toHaveLength(SEATS_PER_ROW);
    expect((await book(['B7', 'B8'], failing)).status).toBe(402);
  });

  describe('when a hold runs out during payment', () => {
    const expireHolds = async () => {
      await db.query(
        `UPDATE tickets SET held_until = now() - interval '1 second'
         WHERE status = 'HELD'`,
      );
      await db.query(
        `UPDATE bookings SET expires_at = now() - interval '1 second'
         WHERE status = 'PENDING'`,
      );
    };

    it('refunds the first buyer if someone else took a seat', async () => {
      const refund = vi.spyOn(payments, 'refund');
      let faster: Reply | undefined;
      vi.spyOn(payments, 'charge').mockImplementationOnce(async () => {
        await expireHolds();
        faster = await book(['B7']);
        return true;
      });

      const slower = await book(['B7', 'B8']);

      expect(faster?.status).toBe(201);
      expect(slower.status).toBe(409);
      expect(slower.body.code).toBe('HOLD_EXPIRED');
      expect(refund).toHaveBeenCalledOnce();
      expect(await available('B')).toHaveLength(SEATS_PER_ROW - 1);
    });

    it('still completes the booking if the seats are free', async () => {
      vi.spyOn(payments, 'charge').mockImplementationOnce(async () => {
        await expireHolds();
        return true;
      });

      expect((await book(['B7', 'B8'])).status).toBe(201);
      expect(await available('B')).toHaveLength(SEATS_PER_ROW - 2);
    });
  });

  it('rejects invalid requests', async () => {
    expect((await book([])).status).toBe(400);
    expect((await book(['B7'], { key: '' })).status).toBe(400);
    const { status, body } = await book(['B7', 'Z99']);
    expect(status).toBe(400);
    expect(body.code).toBe('UNKNOWN_SEATS');
    expect((await fetch(`${url}/api/bookings/not-an-id`)).status).toBe(400);
    expect((await fetch(`${url}/api/bookings/${randomUUID()}`)).status).toBe(
      404,
    );
  });
});
