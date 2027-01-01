import { randomUUID } from 'node:crypto';
import { PaymentGateway } from '../src/bookings/infrastructure/payment/payment.gateway.js';
import { ServiceProxy } from './service-proxy.js';
import { DATABASE_URL, startTestApp, type TestApp } from './start-test-app.js';

describe('When PostgreSQL fails (e2e)', () => {
  let test: TestApp;
  let proxy: ServiceProxy;

  const send = async (path: string, init?: RequestInit) => {
    const start = performance.now();
    const response = await fetch(`${test.url}/api/v1${path}`, init);
    const body = (await response.json()) as {
      code?: string;
      isStale?: boolean;
      tiers?: object[];
    };
    return { status: response.status, body, ms: performance.now() - start };
  };

  const buy = (seat: string) =>
    send('/bookings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify({ userId: 'user-1', seats: [seat] }),
    });

  /** Enough failures at once to open the breaker. */
  const failTogether = () =>
    Promise.all(Array.from({ length: 10 }, (_, i) => buy(`L${i + 1}`)));

  /** Resolves once the breaker has found out that the database is back. */
  const recover = () => {
    proxy.set('working');
    return vi.waitFor(
      async () => expect((await send('/tickets')).body.isStale).toBe(false),
      { timeout: 10_000, interval: 200 },
    );
  };

  beforeAll(async () => {
    proxy = await ServiceProxy.start(DATABASE_URL);
    test = await startTestApp({ databaseAddress: proxy.url });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await test?.stop();
    proxy?.stop();
  });

  it.each([
    { state: 'down', seat: 'B7' },
    { state: 'silent', seat: 'C7' },
  ] as const)(
    'should refuse quickly, show the last known seats and recover by itself when it is $state',
    async ({ state, seat }) => {
      // Leaves busy connections behind, which is when silence hurts most.
      await Promise.all(Array.from({ length: 10 }, () => send('/tickets')));
      const charge = vi.spyOn(test.app.get(PaymentGateway), 'charge');

      proxy.set(state);
      for (const { status, body, ms } of await failTogether()) {
        expect(status).toBe(503);
        expect(body.code).toBe('DATABASE_UNAVAILABLE');
        expect(ms).toBeLessThan(6_000);
      }

      // From now on nobody waits.
      const refused = await buy(seat);
      expect(refused.status).toBe(503);
      expect(refused.ms).toBeLessThan(200);
      const map = await send('/tickets');
      expect(map.status).toBe(200);
      expect(map.body).toMatchObject({ isStale: true });
      expect(map.body.tiers).toHaveLength(3);
      expect(map.ms).toBeLessThan(200);
      expect(charge).not.toHaveBeenCalled();

      const health = await send('/health');
      expect(health.status).toBe(503);
      expect(health.ms).toBeLessThan(6_000);

      await recover();
      expect((await buy(seat)).status).toBe(201);
    },
    30_000,
  );

  it('should still confirm a booking that is already paid while the breaker is open', async () => {
    vi.spyOn(test.app.get(PaymentGateway), 'charge').mockImplementationOnce(
      async () => {
        proxy.set('down');
        await failTogether();
        proxy.set('working');
        // The database works again, but the breaker doesn't know yet.
        expect((await buy('D8')).status).toBe(503);
        return true;
      },
    );

    expect((await buy('D7')).status).toBe(201);
    await recover();
    expect(await test.available('D')).not.toContain('D7');
    expect((await buy('D7')).status).toBe(409);
  }, 30_000);

  it('should not stop sales because of mistakes in requests', async () => {
    await Promise.all(Array.from({ length: 20 }, () => buy('Z99')));
    expect((await buy('E7')).status).toBe(201);
  });
});
