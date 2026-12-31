# Architecture

This is the design for the [requirements](requirement.md). To run the project, see the [README](../README.md).

> **Status:** the data model, API, booking flow and double-booking prevention are built. The sections on availability, scale and performance describe how the system would run in production; their numbers are targets and estimates.

## Contents

- [Data model](#data-model)
- [API](#api)
- [Booking flow](#booking-flow)
- [Preventing double-booking](#preventing-double-booking)
- [Availability: 99.99%](#availability-9999)
- [Scale: 1,000,000 daily users](#scale-1000000-daily-users)
- [Performance: p95 under 500 ms](#performance-p95-under-500-ms)

## Data model

```mermaid
erDiagram
    TIERS ||--o{ TICKETS : contains
    BOOKINGS |o--o{ TICKETS : holds
    TIERS {
        text code PK "VIP, FRONT_ROW, GA"
        text name
        int price_cents "10000, 5000, 1000"
        int sort_order
    }
    TICKETS {
        int id PK
        text label UK "for example VIP-001"
        text tier FK
        text status "AVAILABLE, HELD, BOOKED"
        uuid booking_id FK "empty when available"
        timestamptz held_until "set only while held"
    }
    BOOKINGS {
        uuid id PK
        text idempotency_key UK
        text request_fingerprint
        text user_id "mocked user"
        jsonb items "tiers and quantities"
        int total_cents
        text status "PENDING, CONFIRMED, PAYMENT_FAILED, EXPIRED"
        timestamptz expires_at
        timestamptz created_at
    }
```

- Every ticket is its own row, including general admission. A ticket has a single `booking_id`, so it can't belong to two bookings.
- Check constraints stop impossible states, such as a ticket that is available but has a booking.
- Prices are stored in whole US cents to avoid rounding errors.
- Times are stored in UTC and shown in the user's local time zone.

## API

| Method and path | Purpose |
| --- | --- |
| `GET /api/tickets` | Tiers, prices and the tickets available in each |
| `POST /api/bookings` | Books one or more tickets per tier; requires an `Idempotency-Key` header |
| `GET /api/bookings/:id` | One booking and its tickets |
| `GET /api/health` | Whether this backend copy can reach the database |

Example request:

```bash
curl -X POST http://localhost:3000/api/bookings \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: my-first-booking' \
  -d '{"userId": "user-1", "items": [{"tier": "VIP", "quantity": 2}], "paymentOutcome": "success"}'
```

`paymentOutcome` can be `success` (the default) or `failure`, because payment is simulated. Each tier can have 1 to 10 tickets per booking.

When a booking doesn't go through, the response has a `code`:

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | none | The request or the `Idempotency-Key` header is missing or invalid |
| 402 | `PAYMENT_FAILED` | The simulated payment failed and the tickets were released |
| 409 | `NOT_ENOUGH_TICKETS` | Not enough tickets are free; nothing was charged |
| 409 | `HOLD_EXPIRED` | The hold ran out and the booking didn't complete |
| 409 | `BOOKING_IN_PROGRESS` | The first copy of this request is still running |
| 422 | `IDEMPOTENCY_KEY_REUSED` | The key was already used for a different order |

## Booking flow

```mermaid
sequenceDiagram
    actor U as User
    participant A as Backend
    participant D as PostgreSQL
    participant P as Simulated payment

    U->>A: POST /api/bookings
    rect rgba(127, 127, 127, 0.15)
        Note over A,D: Transaction 1: hold
        A->>D: Create PENDING booking
        A->>D: Lock and hold tickets
    end
    alt Not enough tickets
        A->>D: Roll back
        A-->>U: 409 Conflict
    else Tickets held
        A->>P: Charge
        alt Payment succeeds
            A->>D: Transaction 2: mark tickets BOOKED
            A-->>U: 201 Created
        else Payment fails
            A->>D: Transaction 2: release tickets
            A-->>U: 402 Payment Required
        end
    end
```

Payment happens between two short transactions, so a slow payment never keeps rows locked.

## Preventing double-booking

The code is in [bookings.service.ts](../api/src/bookings/bookings.service.ts). The queries below are shortened versions of it.

### 1. Lock the tickets while holding them

```sql
WITH picked AS (
  SELECT id
  FROM tickets
  WHERE tier = $1
    AND (status = 'AVAILABLE' OR (status = 'HELD' AND held_until < now()))
  ORDER BY id
  LIMIT $2
  FOR UPDATE SKIP LOCKED
)
UPDATE tickets t
SET status = 'HELD',
    booking_id = $3,
    held_until = $4
FROM picked
WHERE t.id = picked.id
RETURNING t.id;
```

- `FOR UPDATE` locks the chosen rows, so no other transaction can take them. `$4` is 2 minutes from now.
- `SKIP LOCKED` makes a second buyer move on to other tickets instead of waiting. Because nobody waits here, buyers can't deadlock on tickets.
- If fewer rows come back than requested, the whole transaction is rolled back. A customer never gets part of an order.

### 2. Confirm only tickets that are still held

```sql
UPDATE tickets
SET status = 'BOOKED', held_until = NULL
WHERE booking_id = $1 AND status = 'HELD';
```

The number of updated rows must match the number of tickets ordered. If it doesn't, the hold expired and someone else took a ticket, so the transaction is rolled back, the booking fails and the payment is refunded.

### 3. Make retries safe

The client sends the same `Idempotency-Key` each time it retries a request. The key is unique in the `bookings` table, so a repeat gets the outcome of the original request instead of creating a second booking. If the first request is still running, the repeat waits for its hold step and is then told the booking is in progress.

The server also stores the order that came with each key, and refuses the key if it's reused for a different order.

### What happens when things go wrong

| Situation | Result |
| --- | --- |
| Two people want the last ticket | One gets it, the other gets `409 Conflict` |
| A user double-clicks, or the network retries | One booking |
| Payment fails | Tickets go back on sale immediately |
| The backend crashes during payment | The hold expires after 2 minutes and the tickets can be booked again |
| The backend crashes after payment but before confirming | Same as above, but the payment needs a refund. A real system would find these by comparing bookings with the provider's records; that isn't built |
| Payment succeeds after the hold was lost | The booking fails and the payment is refunded |

### How it is tested

The [end-to-end tests](../api/test/bookings.e2e-spec.ts) run against a real PostgreSQL database, because its locks are what matters:

- 100 people book 20 VIP tickets at once: exactly 20 are sold, each one once, and nobody else is charged.
- 40 people book mixed orders at once: every confirmed order is complete.
- 10 copies of the same request arrive together: one booking is made.
- A hold runs out during payment and someone else takes the ticket: the first buyer is refunded.

The lock and the ownership check in step 2 protect against different problems. Removing the lock makes the race tests fail, because buyers are charged and then refunded. Removing the ownership check makes the expired hold test fail.

## Availability: 99.99%

99.99% allows about 52 minutes of downtime a year, so recovery has to be automatic.

```mermaid
flowchart TB
    users([Users worldwide]) --> edge["CDN + global load balancer"]
    edge --> apiA["Backend copies<br/>Region A"]
    edge --> apiB["Backend copies<br/>Region B"]
    apiA --> cacheA[("Cache A")]
    apiB --> cacheB[("Cache B")]
    apiA --> primary
    apiB -->|bookings| primary
    apiB -->|reads| replica
    subgraph regionA [Region A database]
        primary[("Primary<br/>Zone 1")] -->|synchronous| standby[("Standby<br/>Zone 2")]
    end
    primary -->|asynchronous| replica[("Read replica<br/>Region B")]
```

- **A backend copy fails:** health checks remove it and the others continue.
- **The main database fails:** the standby takes over. It is updated synchronously, so no confirmed booking is lost. Bookings pause briefly while it switches.
- **A whole region fails:** traffic moves to the other region and its replica is promoted. That replica can be slightly behind, so recent bookings must be checked against payment records before sales reopen.
- **During any database outage:** people can still view tickets from the cache, and bookings return a clear "try again" message.

**Trade-off:** all bookings for an event go to one main database, which makes correctness simple but adds distance for faraway users. A database that accepts writes in several regions, such as CockroachDB or Spanner, would survive a region failure better, but each booking would be slower and it costs more to run.

## Scale: 1,000,000 daily users

These are estimates for the peak of 50,000 people at once:

| Traffic | Assumption | Load |
| --- | --- | --- |
| Viewing availability | Each person refreshes every 5 seconds | 10,000 requests per second |
| Booking | Each person tries to book once a minute | About 830 requests per second |

- **Views** would come from a cache that refreshes about once a second, so the database sees only a few of these requests.
- **Backend copies** are added automatically as load increases, because they keep no state.
- **Connection pooling** (PgBouncer) lets many backend copies share a limited number of database connections.
- **A waiting room** lets people in at a steady rate when a popular sale opens.
- **More events** can be spread across several databases, because a booking only ever touches one event.

## Performance: p95 under 500 ms

This is a target budget for a user far from the main region:

| Step | Budget |
| --- | --- |
| Network, user to main region and back | 250 ms |
| Backend work | 30 ms |
| Hold transaction | 30 ms |
| Simulated payment | 50 ms |
| Confirm transaction | 30 ms |
| **Total** | **390 ms** |

- This leaves 110 ms spare for busy periods.
- On a developer laptop, with no network distance, 50 buyers booking at once see a p95 of about 75 ms, including 50 ms of simulated payment. This checks the code path only; it doesn't prove the target under real load.
- An index on ticket tier and status keeps the search for free tickets fast.
- Connections are kept open at the edge, so users don't pay for a new long-distance connection on each request.
- A real payment provider can take longer than this whole budget. In that case the API would return as soon as the tickets are held, and the page would wait for the payment result separately.
