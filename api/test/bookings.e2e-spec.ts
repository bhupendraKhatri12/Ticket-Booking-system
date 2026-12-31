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

const VIP_STOCK = 20;

interface Reply {
  status: number;
  body: {
    id: string;
    code?: string;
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
    items: Record<string, number>,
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
        items: Object.entries(items).map(([tier, quantity]) => ({
          tier,
          quantity,
        })),
        paymentOutcome,
      }),
    });
    return {
      status: response.status,
      body: (await response.json()) as Reply['body'],
    };
  };

  const available = async (tier: string): Promise<number> => {
    const response = await fetch(`${url}/api/tickets`);
    const { tiers } = (await response.json()) as {
      tiers: { code: string; availableTickets: string[] }[];
    };
    return tiers.find(({ code }) => code === tier)!.availableTickets.length;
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

  it('lists the three tiers with their prices', async () => {
    const response = await fetch(`${url}/api/tickets`);
    expect(await response.json()).toMatchObject({
      tiers: [
        { code: 'VIP', priceCents: 10000, total: VIP_STOCK },
        { code: 'FRONT_ROW', priceCents: 5000 },
        { code: 'GA', priceCents: 1000 },
      ],
    });
  });

  it('books several tiers at once and charges the right total', async () => {
    const { status, body } = await book({ VIP: 2, GA: 3 });

    expect(status).toBe(201);
    expect(body).toMatchObject({ status: 'CONFIRMED', totalCents: 23000 });
    expect(body.tickets).toHaveLength(5);
    expect(await available('VIP')).toBe(VIP_STOCK - 2);
  });

  describe('when many people book at the same time', () => {
    // Losing buyers must be turned away before they pay. If the row lock is
    // missing, they are charged first and refunded later (HOLD_EXPIRED).
    const expectLosersNeverPaid = (
      replies: Reply[],
      refund: ReturnType<typeof vi.spyOn>,
    ) => {
      const codes = withStatus(replies, 409).map(({ body }) => body.code);
      expect(new Set(codes)).toEqual(new Set(['NOT_ENOUGH_TICKETS']));
      expect(refund).not.toHaveBeenCalled();
    };

    it('sells each ticket exactly once', async () => {
      const refund = vi.spyOn(payments, 'refund');
      const replies = await Promise.all(
        Array.from({ length: 100 }, () => book({ VIP: 1 })),
      );

      const sold = withStatus(replies, 201).flatMap(({ body }) => body.tickets);
      expect(sold).toHaveLength(VIP_STOCK);
      expect(new Set(sold).size).toBe(VIP_STOCK);
      expect(withStatus(replies, 409)).toHaveLength(100 - VIP_STOCK);
      expectLosersNeverPaid(replies, refund);
      expect(await available('VIP')).toBe(0);
    });

    it('never sells part of an order', async () => {
      const refund = vi.spyOn(payments, 'refund');
      const replies = await Promise.all(
        Array.from({ length: 40 }, () => book({ VIP: 3, FRONT_ROW: 1 })),
      );

      const confirmed = withStatus(replies, 201);
      expect(confirmed.length).toBeGreaterThan(0);
      for (const { body } of confirmed) {
        expect(body.tickets).toHaveLength(4);
      }
      const sold = confirmed.flatMap(({ body }) => body.tickets);
      expect(new Set(sold).size).toBe(sold.length);
      expect(await available('VIP')).toBe(VIP_STOCK - confirmed.length * 3);
      expectLosersNeverPaid(replies, refund);
    });
  });

  describe('when a request is repeated with the same key', () => {
    it('returns the original booking', async () => {
      const key = randomUUID();
      const first = await book({ VIP: 1 }, { key });
      const second = await book({ VIP: 1 }, { key });

      expect(second).toEqual(first);
      expect(await available('VIP')).toBe(VIP_STOCK - 1);
    });

    it('creates one booking even if the copies arrive together', async () => {
      const key = randomUUID();
      const replies = await Promise.all(
        Array.from({ length: 10 }, () => book({ VIP: 1 }, { key })),
      );

      const ids = withStatus(replies, 201).map(({ body }) => body.id);
      expect(new Set(ids).size).toBe(1);
      for (const { body } of withStatus(replies, 409)) {
        expect(body.code).toBe('BOOKING_IN_PROGRESS');
      }
      expect(await available('VIP')).toBe(VIP_STOCK - 1);
    });

    it('rejects a different order', async () => {
      const key = randomUUID();
      await book({ VIP: 1 }, { key });
      const { status, body } = await book({ VIP: 2 }, { key });

      expect(status).toBe(422);
      expect(body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });
  });

  it('puts tickets back on sale when the payment fails', async () => {
    const key = randomUUID();
    const failing = { key, paymentOutcome: 'failure' };
    const { status, body } = await book({ VIP: 2 }, failing);

    expect(status).toBe(402);
    expect(body.code).toBe('PAYMENT_FAILED');
    expect(await available('VIP')).toBe(VIP_STOCK);
    expect((await book({ VIP: 2 }, failing)).status).toBe(402);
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

    it('refunds the first buyer if someone else took a ticket', async () => {
      const refund = vi.spyOn(payments, 'refund');
      let faster: Reply | undefined;
      vi.spyOn(payments, 'charge').mockImplementationOnce(async () => {
        await expireHolds();
        faster = await book({ VIP: 1 });
        return true;
      });

      const slower = await book({ VIP: 2 });

      expect(faster?.status).toBe(201);
      expect(slower.status).toBe(409);
      expect(slower.body.code).toBe('HOLD_EXPIRED');
      expect(refund).toHaveBeenCalledOnce();
      expect(await available('VIP')).toBe(VIP_STOCK - 1);
    });

    it('still completes the booking if the tickets are free', async () => {
      vi.spyOn(payments, 'charge').mockImplementationOnce(async () => {
        await expireHolds();
        return true;
      });

      expect((await book({ VIP: 2 })).status).toBe(201);
      expect(await available('VIP')).toBe(VIP_STOCK - 2);
    });
  });

  it('rejects invalid requests', async () => {
    expect((await book({ VIP: 0 })).status).toBe(400);
    expect((await book({ VIP: 1 }, { key: '' })).status).toBe(400);
    expect((await fetch(`${url}/api/bookings/not-an-id`)).status).toBe(400);
    expect((await fetch(`${url}/api/bookings/${randomUUID()}`)).status).toBe(
      404,
    );
  });
});
