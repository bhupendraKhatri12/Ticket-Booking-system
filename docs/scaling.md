# Scale and availability

How this system would serve **1,000,000 daily users and 50,000 at once**, what it does today when there is too much load, and what still has to be built. For the code, see [Architecture](architecture.md).

## Contents

- [The load to carry](#the-load-to-carry)
- [What was measured](#what-was-measured)
- [Target architecture](#target-architecture)
- [How it avoids collapse](#how-it-avoids-collapse)
- [When PostgreSQL fails](#when-postgresql-fails)
- [The parts](#the-parts)
- [Availability: 99.99%](#availability-9999)
- [Backups](#backups)
- [Booking p95 under 500 ms](#booking-p95-under-500-ms)
- [Watching it](#watching-it)
- [What to build, in order](#what-to-build-in-order)

## The load to carry

The brief gives the user numbers. The rest are assumptions, so change them if real traffic differs.

| Quantity | Value | Where it comes from |
| --- | --- | --- |
| Daily users | 1,000,000 | Brief |
| At once, at peak | 50,000 | Brief |
| Seat map views at peak | About 1,700 per second | Every open page reloads the map every 30 seconds |
| The same without live updates | 10,000 per second | Every page asks every 5 seconds |
| Live connections at peak | 50,000 | One per open page |
| Booking attempts at peak | 830 per second | Assumed: each person tries once a minute |
| Seat map views, daily average | About 1,200 per second | Assumed: 100 views per user per day |

Without live updates, views outnumber bookings 12 to 1, and almost all of them ask the same question. That is the key to the design: answer views from a copy, and keep the database for bookings.

## What was measured

These figures are from before live updates, when every page asked every 5 seconds. They now show the worst case: all pages have lost their live connection.

[load.mjs](../api/test/load.mjs) sends requests at a fixed rate, whether or not the backend keeps up. The figures are from a 10-core laptop that also ran the load generator, PostgreSQL and Redis, for 20 seconds at each rate. The 240 seats sell out early in each run, so most booking attempts are refusals.

With 4 backend processes (15 database connections each):

| Views + bookings per second | Views served | Booking p95 | Verdict |
| --- | --- | --- | --- |
| 1,000 + 83 (10% of peak) | All | 120 ms | Meets the target |
| 5,000 + 415 (50%) | All | 84 ms | Meets the target |
| 10,000 + 830 (peak) | About 77% | 780 ms | **Misses it on this machine** |
| 20,000 + 1,660 (double) | About 29% | 990 ms | Refuses the excess and stays up |

- No seat was sold twice at any rate, and the health check answered after every run.
- One process at peak served 28% of views, with a booking p95 of 520 ms and about half of the bookings refused.
- Before load shedding and the faster seat list, one process at peak answered under 100 views per second and nearly every request timed out.

**Live updates,** measured separately: one process kept 2,000 pages connected and told all of them about a change within about 50 ms, with 61 bytes each instead of 13 KB for the whole map. The process used about 280 MB. 50,000 connections were not tested.

**So the peak is not proven.** A laptop cannot open 50,000 connections or separate the generator from the servers. Before a real sale, repeat this against production-sized infrastructure, with load sent from other machines.

## Target architecture

```mermaid
flowchart TB
    users([50,000 buyers]) --> cdn["CDN and firewall<br/>caches the seat map for 1 s<br/>limits each client"]
    cdn --> room["Waiting room<br/>admits buyers at a set rate"]
    room --> lb["Load balancer"]
    lb --> api["Backend copies, autoscaled<br/>refuse work past their limit"]
    api --> redis[("Redis<br/>primary + replica<br/>seat reservations")]
    api --> bouncer["PgBouncer"]
    bouncer --> primary[("PostgreSQL primary")]
    primary -->|synchronous| standby[("Standby, second zone")]
    primary -->|asynchronous| replica[("Replica, second region")]
    api --> pay["Payment provider"]
    pay -->|webhook| queue["Queue"]
    queue --> worker["Confirm and reconcile"]
    worker --> bouncer
```

## How it avoids collapse

A system collapses when work arrives faster than it finishes and waits in a queue. Every request then takes longer than its caller will wait, so the system works at full power and serves nobody. Each layer below stops that queue from growing.

| Layer | What it does | Status |
| --- | --- | --- |
| CDN cache of the seat map | 10,000 views per second become about one backend request per second per CDN location | Header built; needs a CDN |
| Rate limit per client | Stops one script from using the whole capacity | Not built |
| Waiting room | Lets buyers in only as fast as bookings can be served, with a place in line | Not built |
| Shared seat map read | Requests that arrive together share one database read | Built |
| Load shedding | Past 500 reads or 200 writes in progress, a process answers 503 `OVERLOADED` at once | Built |
| Reads counted apart from writes | A crowd of viewers cannot use up the room for buyers | Built |
| Bounded database pool | At most 20 connections per process, waiting at most 5 seconds | Built |
| Time limits | A stuck transaction ends after 2 seconds; a silent Redis counts as down after 1 second | Built |
| Live seat map | Pages get only the changes, and each process reads the map at most once per second for all of them | Built |
| Limit on live connections | Past 10,000 per process, a page falls back to asking every 5 seconds | Built |
| Circuit breaker | While PostgreSQL keeps failing, requests are answered at once | Built |
| Redis optional | If Redis fails, sales continue and PostgreSQL still sells each seat once | Built |
| Safe retries | A refused or lost request can be sent again without buying twice | Built |
| Calmer clients | Pages add random delay to refreshes and slow down after a 503 | Not built |

The limits are set with `APP_MAX_CONCURRENT_READS`, `APP_MAX_CONCURRENT_WRITES` and `APP_MAX_LIVE_CONNECTIONS`. Tune them from load tests: too high brings the queue back, too low refuses people who could have been served.

## When PostgreSQL fails

| State | What happens |
| --- | --- |
| Normal | Every call goes through. One that gets no answer for 4 seconds ends, and its connection is thrown away |
| Open | After more than half of at least 5 calls in 10 seconds failed, calls are refused at once. The seat map shows what was last known |
| Trying | 5 seconds later, one call goes through. If it works, everything resumes. If not, it waits another 5 seconds |

- **The time limit matters most.** Before it, requests to a frozen database were still waiting after 30 seconds, and a breaker can only count calls that end.
- **Confirming and releasing a booking always go through,** because the buyer may have paid by then.
- **Wrong requests don't count.** Only connection problems open the breaker.
- **Each process decides for itself,** so no extra service is needed to share the state.
- **Redis has no separate breaker.** It counts as down after 1 second without an answer and is then skipped, which has the same effect.
- **Payment has none yet.** It first needs a time limit, and a way to find out later whether a payment that timed out was taken.

The code is in [database-breaker.ts](../api/src/database/database-breaker.ts), and [database-outage](../api/test/database-outage.e2e-spec.ts) tests it against a database that is down and one that doesn't answer.

## The parts

### Seat map views

The CDN caches `GET /api/v1/tickets` for one second (`s-maxage=1`), so the backend's view load no longer grows with the number of viewers. A map that is a second old is harmless, because booking always checks the real data. Changes reach open pages through a [live connection](architecture.md#live-seat-map). Use HTTP/2 in front of it: over HTTP/1.1, a browser allows only 6 connections to one site, so a seventh tab would hang.

### Backend copies

They keep no state, so more can be added at any time. Run several processes per machine, since one Node.js process uses one CPU core for requests. Start with enough copies for the expected peak before a sale opens: a rush arrives faster than autoscaling reacts.

### Database

- **Connections:** copies times pool size must stay below what PostgreSQL allows. Put PgBouncer in front, in transaction mode. Set the 2-second transaction limit on the database role, because PgBouncer may not pass it on from the client.
- **Writes:** all bookings for one event go to one primary. That keeps double-booking prevention simple.
- **Refusals:** a request for a sold seat still starts a transaction today. At a sell-out this is most of the traffic. Refusing it before the transaction would save that work, but a repeated request must still get its original answer.
- **Growth:** the schema holds one event. Add an `event_id`, then spread events across databases. A booking only ever touches one event.

### Redis

Run a replica that takes over automatically. One Redis is enough for this load. Redis Cluster would need a change first: one script locks all the seats of an order, so their keys must share a slot, for example `seat-lock:{event-1}:B7`.

### Payments

The simulated payment takes 50 ms. A real one can take seconds and can reply after the hold has ended. Then:

1. Answer the buyer as soon as the seats are held.
2. Let the provider report the result to a webhook, and handle it from a queue, so a burst waits there and not in the API.
3. Compare bookings with the provider's records regularly, and refund payments that have no booking.

## Availability: 99.99%

This allows about 52 minutes of downtime a year, so recovery must be automatic.

| Failure | What happens |
| --- | --- |
| A backend copy | Health checks remove it; the others continue |
| A whole zone | Copies in other zones serve; the standby database takes over |
| The primary database | The circuit breaker answers at once. The synchronous standby takes over, so no confirmed booking is lost. Bookings pause briefly |
| Redis | Sales continue without reservations |
| The payment provider | Stop new payments and say so; keep showing seats |
| A whole region | Move traffic and promote the replica. It can be slightly behind, so check recent bookings against payment records before sales reopen |
| A bad release | Release to a few copies first, and roll back automatically if errors rise |

All bookings go to one region, which adds distance for faraway buyers. A database that accepts writes in several regions would survive a region failure better, but each booking would be slower and it costs more.

## Backups

**Built:** a daily `pg_dump` with 7 days kept, for this project's Docker setup ([backup.sh](../scripts/backup.sh)). A standby database is not a backup: it copies a mistaken delete at once.

**A daily dump can lose up to a day of bookings, so production also needs:**

- Continuous log archiving, to restore to any moment and lose seconds, not a day.
- Copies in another region and account, encrypted, that the application cannot delete.
- An alert when a backup is missing, and a restore rehearsed on a schedule.

## Booking p95 under 500 ms

A budget for a buyer far from the main region:

| Step | Budget |
| --- | --- |
| Network, buyer to region and back | 250 ms |
| Backend work | 30 ms |
| Checking reservations in Redis | 5 ms |
| Hold transaction | 30 ms |
| Simulated payment | 50 ms |
| Confirm transaction | 30 ms |
| **Total** | **395 ms** |

The measured figures above have no network distance, so add it. A real payment provider can take longer than the whole budget, which is why the payment result would arrive separately.

## Watching it

Alert on what buyers feel: booking p95, the share of 5xx and 503 answers, and bookings that stay `PENDING`. Watch the causes too: database connections in use, lock waits, Redis reachability and event loop delay. A steady rate of 503 means add capacity or admit fewer people.

## What to build, in order

1. CDN in front of the seat map, and random delay plus backoff in the page. Cheapest, and removes most of the load.
2. A load test on production-sized infrastructure, to set the shedding limits and the number of copies.
3. PgBouncer, a standby database and a Redis replica.
4. Accounts and rate limits.
5. Waiting room for popular sales.
6. Asynchronous payments and reconciliation.
7. A second region.
