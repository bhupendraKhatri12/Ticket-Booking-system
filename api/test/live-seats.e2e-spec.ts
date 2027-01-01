import { randomUUID } from 'node:crypto';
import type { SeatChange, SeatMap } from '../src/tickets/domain/seat-map.js';
import { startTestApp, type TestApp } from './start-test-app.js';

/** An open page: what it has heard so far, and how its map looks now. */
async function openPage(url: string) {
  const abort = new AbortController();
  const response = await fetch(`${url}/api/v1/tickets/live`, {
    signal: abort.signal,
  });
  const messages: (Partial<SeatMap> & { seats?: SeatChange[] })[] = [];
  const available = new Map<string, boolean>();
  let isOpen = true;

  void (async () => {
    let text = '';
    const decoder = new TextDecoder();
    for await (const chunk of response.body!) {
      text += decoder.decode(chunk as Uint8Array, { stream: true });
      const events = text.split('\n\n');
      text = events.pop()!;
      for (const event of events) {
        const data = /^data: (.*)$/m.exec(event)?.[1];
        if (!data) {
          continue;
        }
        const message = JSON.parse(data) as (typeof messages)[number];
        messages.push(message);
        for (const seat of message.seats ??
          message.tiers!.flatMap(({ seats }) => seats)) {
          available.set(seat.label, seat.available);
        }
      }
    }
  })()
    .catch(() => {})
    .finally(() => (isOpen = false));

  const page = {
    messages,
    isOpen: () => isOpen,
    close: () => abort.abort(),
    waitFor: (seat: string, expected: boolean, timeout: number) =>
      vi.waitFor(() => expect(available.get(seat)).toBe(expected), {
        timeout,
        interval: 20,
      }),
  };
  await vi.waitFor(() => expect(messages).toHaveLength(1), { timeout: 3_000 });
  return page;
}

// Faster than the 5-second refresh, so only an announcement can explain it.
const ANNOUNCED_MS = 2_500;

describe('Live seats (e2e)', () => {
  let test: TestApp;

  const reservation = (id: string, seat: string, method: 'PUT' | 'DELETE') =>
    fetch(
      `${test.url}/api/v1/reservations/${id}${method === 'PUT' ? '' : `?seats=${seat}`}`,
      {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'PUT' ? JSON.stringify({ seats: [seat] }) : undefined,
      },
    );

  const buy = (seat: string, paymentOutcome = 'success') =>
    fetch(`${test.url}/api/v1/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify({ userId: 'user-1', seats: [seat], paymentOutcome }),
    });

  beforeAll(async () => {
    test = await startTestApp();
  });

  afterAll(async () => {
    await test?.stop();
  });

  it('should send the whole map first, and then only the seats that changed', async () => {
    const page = await openPage(test.url);
    expect(page.messages[0].tiers).toHaveLength(3);
    expect(page.messages[0].isStale).toBe(false);

    const id = randomUUID();
    await reservation(id, 'B7', 'PUT');
    await page.waitFor('B7', false, ANNOUNCED_MS);
    expect(page.messages[1]).toEqual({
      seats: [{ label: 'B7', available: false }],
      isStale: false,
    });

    await reservation(id, 'B7', 'DELETE');
    await page.waitFor('B7', true, ANNOUNCED_MS);
    await buy('B8');
    await page.waitFor('B8', false, ANNOUNCED_MS);
    page.close();
  });

  it('should tell a page that opens later about everything before it', async () => {
    const first = await openPage(test.url);
    await reservation(randomUUID(), 'C7', 'PUT');
    await first.waitFor('C7', false, ANNOUNCED_MS);

    const second = await openPage(test.url);
    expect(second.messages[0].tiers).toHaveLength(3);
    await second.waitFor('C7', false, 0);
    first.close();
    second.close();
  });

  it('should hear about a seat that another copy of the API took', async () => {
    const page = await openPage(test.url);
    // What another copy does when it reserves a seat.
    await test.redis.set('seat-lock:D7', randomUUID(), 'EX', 600);
    await test.redis.publish(
      `${test.redis.options.keyPrefix}seats-changed`,
      '',
    );

    await page.waitFor('D7', false, ANNOUNCED_MS);
    page.close();
  });

  it('should notice by itself when a reservation runs out', async () => {
    const page = await openPage(test.url);
    await reservation(randomUUID(), 'E7', 'PUT');
    await page.waitFor('E7', false, ANNOUNCED_MS);

    await test.redis.pexpire('seat-lock:E7', 50);
    await page.waitFor('E7', true, 7_000);
    page.close();
  }, 15_000);

  it('should keep pages up to date while Redis is down', async () => {
    const normal = test;
    test = await startTestApp({ redisAddress: 'redis://localhost:1' });
    const page = await openPage(test.url);

    await buy('F7');
    await page.waitFor('F7', false, ANNOUNCED_MS);
    page.close();
    await test.stop();
    test = normal;
  });

  it('should close live pages on shutdown instead of waiting for them', async () => {
    const stopping = await startTestApp();
    const page = await openPage(stopping.url);

    await stopping.stop();
    await vi.waitFor(() => expect(page.isOpen()).toBe(false));
  });
});
