# Architecture

This is the design for the [requirements](requirement.md). For how a seat is reserved and sold, see [How booking works](booking.md). To run the project, see the [README](../README.md).

> **Status:** the data model, API, booking flow and double-booking prevention are built. The sections on availability, scale and performance describe how the system would run in production; their numbers are targets and estimates.

## Contents

- [Code layout](#code-layout)
- [Data model](#data-model)
- [API](#api)
- [Booking and double-booking prevention](#booking-and-double-booking-prevention)
- [Availability: 99.99%](#availability-9999)
- [Scale: 1,000,000 daily users](#scale-1000000-daily-users)
- [Performance: p95 under 500 ms](#performance-p95-under-500-ms)

## Code layout

The backend follows the hexagonal (ports and adapters) layout of [Brocoders' NestJS boilerplate](https://github.com/brocoders/nestjs-boilerplate/blob/main/docs/architecture.md). Each feature (`tickets`, `reservations`, `bookings`) looks like this:

```text
<feature>/
├── domain/                   plain classes, no database code
├── dto/                      request shapes and their validation
├── infrastructure/
│   └── persistence/
│       ├── <name>.repository.ts   port: what the feature needs
│       └── relational/            adapter: entities, mappers, repositories
├── <feature>.controller.ts
├── <feature>.service.ts      business rules; talks to ports only
└── <feature>.module.ts
```

| Port | Adapter |
| --- | --- |
| `TicketRepository`, `BookingRepository` | TypeORM on PostgreSQL |
| `SeatLockRepository` | Redis |
| `PaymentGateway` | Simulated payment |

Not every feature has every folder: `reservations` keeps its data in Redis, so it has no relational adapter.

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
        text seat_row "A to L, front to back"
        int seat_number "the column, 1 to 20"
        text label UK "row and number, for example B7"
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
        text[] seats "the seats that were ordered"
        int total_cents
        text status "PENDING, CONFIRMED, PAYMENT_FAILED, EXPIRED"
        timestamptz expires_at
        timestamptz created_at
    }
```

- Every ticket is one seat with its own row in the table, including General Admission. It has a single `booking_id`, so a seat can't belong to two bookings.
- The demo hall has 12 rows of 20 seats: row A is Front Row, row B is VIP, and rows C to L are General Admission. The layout is set in [ticket-seed.service.ts](../api/src/database/seeds/relational/ticket/ticket-seed.service.ts), and the page draws whatever rows and columns the API returns.
- Check constraints stop impossible states, such as a ticket that is available but has a booking.
- Prices are stored in whole US cents to avoid rounding errors.
- Times are stored in UTC and shown in the user's local time zone.
- Reservations are not in these tables. Each reserved seat is one key in Redis, `seat-lock:<seat>`, which holds the reservation's id and deletes itself after 10 minutes.

## API

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/tickets` | Tiers, prices and every seat with its row, number and availability; reserved seats are not available |
| `PUT /api/v1/reservations/:id` | Reserves the chosen seats for 10 minutes; the client makes up the id, a UUID |
| `DELETE /api/v1/reservations/:id?seats=B7,B8` | Cancels a reservation |
| `POST /api/v1/bookings` | Pays for the chosen seats; requires an `Idempotency-Key` header |
| `GET /api/v1/bookings/:id` | One booking and its tickets |
| `GET /api/v1/health` | Whether this backend copy can reach the database |

Example request:

```bash
curl -X POST http://localhost:3000/api/v1/bookings \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: my-first-booking' \
  -d '{"userId": "user-1", "seats": ["B7", "B8"], "paymentOutcome": "success"}'
```

`paymentOutcome` can be `success` (the default) or `failure`, because payment is simulated. A booking can have 1 to 10 seats, from any mix of tiers. Add the `reservationId` if the buyer reserved the seats; without it, only seats that nobody has reserved can be booked.

When a reservation or booking doesn't go through, the response has a `code`:

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | none | The `Idempotency-Key` header is missing or invalid, or an id in the URL isn't a UUID |
| 422 | none | The request body or query is invalid; `errors` names each field |
| 400 | `UNKNOWN_SEATS` | A chosen seat doesn't exist in this hall |
| 402 | `PAYMENT_FAILED` | The simulated payment failed. A reservation stays, so the buyer can try again |
| 409 | `SEATS_TAKEN` | Someone else has bought or reserved at least one of the seats, listed in `seats`; nothing was reserved, booked or charged |
| 409 | `HOLD_EXPIRED` | The hold ran out and the booking didn't complete |
| 409 | `BOOKING_IN_PROGRESS` | The first copy of this request is still running |
| 422 | `IDEMPOTENCY_KEY_REUSED` | The key was already used for a different order |

## Booking and double-booking prevention

A buyer first reserves seats and then pays for them:

1. **Reserve:** a lock in Redis keeps the seats for one buyer for 10 minutes. It deletes itself, so a buyer who freezes or leaves can't block a seat.
2. **Pay:** a short transaction holds the seats in PostgreSQL, the payment runs outside any transaction, and a second short transaction marks the seats as sold.

PostgreSQL decides who owns a seat, so no seat is sold twice even if Redis is down.

[How booking works](booking.md) has the full flow, the code of each step, what happens when things go wrong, and the tests that prove it.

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
- **Redis fails:** sales continue without reservations, and PostgreSQL still sells each seat only once. A standby copy of Redis would keep this short.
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
- **A waiting room** lets people in at a steady rate when a popular sale opens. This matters more with a seat map, because everyone wants the same few seats.
- **More events** can be spread across several databases, because a booking only ever touches one event.

## Performance: p95 under 500 ms

This is a target budget for a user far from the main region:

| Step | Budget |
| --- | --- |
| Network, user to main region and back | 250 ms |
| Backend work | 30 ms |
| Checking reservations in Redis | 5 ms |
| Hold transaction | 30 ms |
| Simulated payment | 50 ms |
| Confirm transaction | 30 ms |
| **Total** | **395 ms** |

- This leaves 105 ms spare for busy periods.
- On a developer laptop, with no network distance, 50 buyers paying for reserved seats at once see a p95 of about 75 ms, including 50 ms of simulated payment. This checks the code path only; it doesn't prove the target under real load.
- The unique index on the seat label finds the chosen seats directly.
- Connections are kept open at the edge, so users don't pay for a new long-distance connection on each request.
- A real payment provider can take longer than this whole budget. In that case the API would return as soon as the seats are held, and the page would wait for the payment result separately.
