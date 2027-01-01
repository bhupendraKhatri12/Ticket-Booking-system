# Architecture

This is the design for the [requirements](requirement.md). For how a seat is reserved and sold, see [How booking works](booking.md). To run the project, see the [README](../README.md).

> **Status:** the data model, API, booking flow and double-booking prevention are built. How it would run at scale is in [Scale and availability](scaling.md).

## Contents

- [Code layout](#code-layout)
- [Data model](#data-model)
- [API](#api)
- [Booking and double-booking prevention](#booking-and-double-booking-prevention)
- [Live seat map](#live-seat-map)
- [Scale, availability and performance](#scale-availability-and-performance)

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
| `TicketRepository`, `BookingRepository` | TypeORM on PostgreSQL, behind a [circuit breaker](scaling.md#when-postgresql-fails) |
| `SeatLockRepository` | Redis |
| `SeatEvents` | Redis pub/sub |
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
| `GET /api/v1/tickets` | Tiers, prices and every seat with its row, number and availability; reserved seats are not available. `isStale` is true if the database is down and this is what was last known |
| `GET /api/v1/tickets/live` | The same as server-sent events: first the whole map, then `seats` with only what changed |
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
| 503 | `OVERLOADED` | Too many requests are in progress. Nothing was done with this one; try again after `Retry-After` seconds |
| 503 | `DATABASE_UNAVAILABLE` | PostgreSQL can't be reached. The request may or may not have gone through, so repeat it with the same id or key |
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

## Live seat map

```mermaid
sequenceDiagram
    actor A as Asha's page
    actor B as Ben's page
    participant C1 as Backend copy 1
    participant R as Redis
    participant C2 as Backend copy 2

    B->>C2: Open live connection
    C2-->>B: The whole map
    A->>C1: Reserve B7
    C1->>R: Lock B7
    C1->>R: Publish "seats changed"
    R-->>C2: Seats changed
    C2->>C2: Read the map, at most once per second
    C2-->>B: B7 is taken
```

- **The message carries no data.** It only says "look again", so messages that arrive late, twice or out of order can't show a wrong map.
- **Messages can get lost,** and nobody announces that a reservation ran out. Each backend copy therefore also looks every 5 seconds while pages are connected.
- **The page** reloads the whole map every 30 seconds, in case its connection died unnoticed. Without a live connection it asks every 5 seconds.
- **Without Redis,** pages connected to the copy that made the change still hear about it at once, and the others within 5 seconds.

The code is in [tickets.service.ts](../api/src/tickets/tickets.service.ts) and [useTiers.ts](../frontend/src/useTiers.ts).

## Scale, availability and performance

1,000,000 daily users, 50,000 at once, 99.99% availability and a booking p95 under 500 ms are covered in [Scale and availability](scaling.md), with load test results and what is still to be built.
