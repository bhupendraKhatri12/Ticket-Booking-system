// Open-loop load: requests arrive at a fixed rate whether or not earlier ones finished.
// Run against a throwaway database only: it makes real bookings.
// usage: API=http://localhost:3100/api/v1 node test/load.mjs <views/s> <bookings/s> <seconds>
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const API = process.env.API ?? 'http://localhost:3100/api/v1';
const WORKERS = 4;
const seats = [...'ABCDEFGHIJKL'].flatMap((r) => Array.from({ length: 20 }, (_, i) => r + (i + 1)));

if (process.env.WORKER) {
  const [views, books, seconds] = process.argv.slice(2).map(Number);
  const stats = { view: { ms: [], tally: {} }, book: { ms: [], tally: {} } };
  let inFlight = 0;
  const send = async (kind) => {
    const s = stats[kind];
    const count = (k) => (s.tally[k] = (s.tally[k] ?? 0) + 1);
    if (inFlight >= 1000) return count('not sent (generator full)');
    inFlight++;
    const start = performance.now();
    try {
      const res = await fetch(API + (kind === 'view' ? '/tickets' : '/bookings'), {
        signal: AbortSignal.timeout(10_000),
        ...(kind === 'book' && {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
          body: JSON.stringify({ userId: 'load', seats: [seats[(Math.random() * 240) | 0]] }),
        }),
      });
      await res.arrayBuffer();
      s.ms.push(performance.now() - start);
      count(res.status);
    } catch (e) {
      count(e.cause?.code ?? e.name);
    }
    inFlight--;
  };
  const start = performance.now();
  const sent = { view: 0, book: 0 };
  const rates = { view: views / WORKERS, book: books / WORKERS };
  await new Promise((done) => {
    const timer = setInterval(() => {
      const t = Math.min(seconds, (performance.now() - start) / 1000);
      for (const kind of ['view', 'book']) while (sent[kind] < rates[kind] * t) (sent[kind]++, void send(kind));
      if (t >= seconds) (clearInterval(timer), done());
    }, 5);
  });
  while (inFlight) await new Promise((r) => setTimeout(r, 100));
  process.send({ stats, seconds: (performance.now() - start) / 1000 }, () => process.exit(0));
} else {
  const results = await Promise.all(
    Array.from({ length: WORKERS }, () => new Promise((resolve) =>
      fork(process.argv[1], process.argv.slice(2), { env: { ...process.env, WORKER: '1' } }).on('message', resolve))),
  );
  const seconds = Math.max(...results.map((r) => r.seconds));
  for (const kind of ['view', 'book']) {
    const ms = results.flatMap((r) => r.stats[kind].ms).sort((a, b) => a - b);
    const tally = {};
    for (const r of results) for (const [k, v] of Object.entries(r.stats[kind].tally)) tally[k] = (tally[k] ?? 0) + v;
    const q = (p) => Math.round(ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] ?? 0);
    console.log(`  ${kind}: ${Math.round(ms.length / seconds)}/s answered, p50 ${q(0.5)} p95 ${q(0.95)} p99 ${q(0.99)} ms ${JSON.stringify(tally)}`);
  }
}
