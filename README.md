# Ticket Booking System

A concert ticket booking app with a React + TypeScript frontend and a NestJS + TypeScript backend, backed by PostgreSQL and Redis. The main design goal is that the same ticket can never be sold twice, and that nobody can take a seat while someone else is buying it.

**Start here: [How booking works](docs/booking.md)** shows how a seat is reserved for 10 minutes, paid for, and protected from double-booking.

## Documentation

| Document | What it covers |
| --- | --- |
| [How booking works](docs/booking.md) | Reserving and paying step by step, double-booking prevention, what happens when things go wrong, and the tests that prove it |
| [Architecture](docs/architecture.md) | Code layout, data model and API |
| [Scale and availability](docs/scaling.md) | Load test results, the design for peak traffic, and what is still to be built |
| [Requirements](docs/requirement.md) | The original assignment brief |

## Run the system

You need:

- [Node.js](https://nodejs.org) 22.12 or newer, which includes npm
- [Docker](https://www.docker.com), running, for PostgreSQL and Redis

```bash
git clone https://github.com/bhupendraKhatri12/Ticket-Booking-system.git
cd Ticket-Booking-system
npm install
npm run db:up
npm run dev
```

Then open <http://localhost:5173>. `npm run db:up` creates the tables (a TypeORM migration) and adds the demo seats.

| Part | Address |
| --- | --- |
| Frontend | <http://localhost:5173> |
| Backend API | <http://localhost:3000/api/v1> |
| API reference (Swagger) | <http://localhost:3000/docs> |
| PostgreSQL | `localhost:5433` |
| Redis | `localhost:6380` |

Press `Ctrl+C` to stop both apps, and run `npm run db:down` to stop PostgreSQL and Redis.

### Other commands

Run these from the root:

| Command | What it does |
| --- | --- |
| `npm run db:reset` | Deletes all bookings and reservations and starts again with fresh databases |
| `npm run db:backup` | Saves a backup of the database in `backups/` now |
| `npm run db:restore -- <file>` | **Replaces** the database with a backup from `backups/` |
| `npm test` | Runs the backend unit tests |
| `npm run test:e2e` | Runs the reservation and booking tests against PostgreSQL and Redis, including the race conditions (needs `npm run db:up`) |
| `npm run build` | Builds both apps |
| `npm run lint` | Lints both apps |
| `npm run dev:api` | Starts only the backend |
| `npm run dev:frontend` | Starts only the frontend |

### Backups

While `npm run db:up` is running, the `backup` service saves one `pg_dump` a day as `backups/tickets-<date>.dump` and deletes those older than 7 days. The folder is not committed to Git. To restore, stop `npm run dev` first, then run for example:

```bash
npm run db:restore -- tickets-2027-01-01.dump
```

These backups sit on the same machine as the database. See [Backups](docs/scaling.md#backups) for what production needs.

### Things to try

- **Reserve seats:** click any green seat on the map, then "Reserve". The seats are yours for 10 minutes, and the page counts down.
- **Failed payment:** reserve a seat, set "Simulated payment" to "Fails" and pay. The seat stays reserved, so you can try again.
- **Two buyers:** open the page in two windows and pick the same seat in both. Reserve it in one, and about a second later the other says that it can't be booked now.
- **Leaving:** reserve a seat and leave the page open. After 10 minutes the reservation is cancelled, and the seat is free for others.
- **Redis outage:** run `docker compose stop redis` and buy a ticket. The page says that it can't hold seats, but the sale works. `npm run db:up` starts Redis again.
- **Database outage:** run `docker compose stop db`. Within about 5 seconds the page warns that the map may be out of date. Run `npm run db:up`, and the warning goes away by itself.

## System architecture

```mermaid
flowchart TB
    user([User]) --> web["Frontend<br/>React + Vite"]
    web -->|"/api/v1"| limits
    subgraph api["Backend: NestJS"]
        limits["Load limits<br/>503 when too busy"]
        limits --> tickets["Tickets<br/>live seat map"]
        limits --> reservations["Reservations<br/>10-minute seat locks"]
        limits --> bookings["Bookings<br/>hold, pay, confirm"]
        breaker["Circuit breaker<br/>stops calls that keep failing"]
        health["Health"]
    end
    tickets --> breaker
    reservations --> breaker
    bookings --> breaker
    breaker --> db[("PostgreSQL<br/>who owns a seat")]
    health --> db
    tickets --> redis[("Redis<br/>who is buying a seat,<br/>and news about seats")]
    reservations --> redis
    bookings --> redis
    bookings --> pay["Simulated payment"]
    backup["Daily backup<br/>pg_dump"] --> db
```

- **Frontend:** shows the hall as a seat map with rows and columns, updates it live, and lets buyers reserve seats and pay for them. Dates appear in the visitor's own time zone, and prices are always in US dollars.
- **Backend:** checks requests, runs the booking logic and is the only part that talks to PostgreSQL and Redis. It keeps no state of its own, so more copies can be added as traffic grows.
- **PostgreSQL:** the single source of truth for who owns which seat.
- **Redis:** remembers for 10 minutes who is buying which seat, and tells every backend copy when seats change (pub/sub). Sales continue without it.
- **Circuit breaker:** when PostgreSQL keeps failing, requests get "try again" at once instead of waiting. The page keeps showing the last known seats.
- **Simulated payment:** returns success or failure. No real provider is involved.
- **Daily backup:** a small Docker service that saves the database once a day.

### Backend modules

The backend uses hexagonal (ports and adapters) architecture, following [Brocoders' NestJS boilerplate](https://github.com/brocoders/nestjs-boilerplate). The business rules of a module talk only to ports, which are abstract classes. Adapters behind the ports talk to PostgreSQL, Redis and the payment, so each can be replaced without changing the rules.

| Module | What it does | Ports it uses |
| --- | --- | --- |
| [Tickets](api/src/tickets) | Lists every seat with its price and whether it can be booked, and keeps open pages up to date | `TicketRepository`, `SeatLockRepository`, `SeatEvents` |
| [Reservations](api/src/reservations) | Keeps seats for one buyer for 10 minutes | `SeatLockRepository`, `TicketRepository`, `SeatEvents` |
| [Bookings](api/src/bookings) | Holds the seats, takes the payment and confirms the sale | `BookingRepository`, `TicketRepository`, `SeatLockRepository`, `PaymentGateway`, `SeatEvents` |
| [Health](api/src/health) | Tells a load balancer whether this copy can reach the database | None; it asks the database directly |

| Port | Adapter |
| --- | --- |
| `TicketRepository`, `BookingRepository` | TypeORM on PostgreSQL, behind the circuit breaker |
| `SeatLockRepository` | Redis |
| `SeatEvents` | Redis pub/sub |
| `PaymentGateway` | Simulated payment |

The folders inside a module are described in [Code layout](docs/architecture.md#code-layout).

### Project structure

```text
.
├── api/                  NestJS backend
│   ├── src/tickets/      Seats and their availability
│   ├── src/reservations/ 10-minute seat reservations
│   ├── src/bookings/     Booking flow and simulated payment
│   ├── src/health/       Health check
│   ├── src/config/       App settings, read from the environment
│   ├── src/database/     TypeORM setup, circuit breaker, migrations and seeds
│   ├── src/utils/        Load limits and shared validation
│   └── test/             End-to-end tests, including race conditions, and a load generator
├── frontend/             React app
├── docs/                 How booking works, architecture, scaling and requirements
├── scripts/              Database backup and restore
├── docker-compose.yml    Local PostgreSQL, Redis and daily backup
└── package.json          npm workspaces and shared scripts
```

## How double-booking is prevented

A seat is protected from the moment a buyer reserves it:

1. **Reserve:** Redis locks the chosen seats for one buyer, all of them or none. The lock deletes itself after 10 minutes, even if the buyer freezes or leaves the page open.
2. **Pay:** a short PostgreSQL transaction locks the seats' rows with `FOR UPDATE` and holds them for this booking. Seats that someone else has reserved or bought are refused before any payment. The payment then runs outside the transaction, so a slow one never blocks other buyers.
3. **Confirm:** a second short transaction completes the sale only if every seat still belongs to this booking. Otherwise the payment is refunded.

Two more safeguards back this up:

- **One row per seat:** each seat has a single `booking_id`, so PostgreSQL can't record two owners, even if Redis is down.
- **Idempotency keys:** a double click or network retry returns the original booking instead of making a second one.

The [end-to-end tests](api/test) include 100 people reserving the same seat, 100 people buying the same seat, 50 people trying to buy a seat while its owner pays, and 50 people going for one seat while Redis fails. Each time, exactly one person gets it.

**[How booking works](docs/booking.md)** has the full flow with diagrams, code and examples.

## Availability, scale and performance

[Scale and availability](docs/scaling.md) is the full design for 1,000,000 daily users, 50,000 at once, 99.99% availability and a booking p95 under 500 ms.

- **Under too much load** the backend refuses the excess at once with "try again", and keeps serving the rest. Page views are limited separately from bookings.
- **When PostgreSQL fails** a circuit breaker answers at once, and lets one call through every 5 seconds to find out whether it is back.
- **Measured on one laptop, before live updates:** half of the peak load meets the target. At the full peak it stays up and sells correctly, but refuses about a quarter of views and misses the p95. The full peak needs a CDN, more machines and a load test on real infrastructure.

## Decisions and trade-offs

| Decision | Why | What it costs |
| --- | --- | --- |
| PostgreSQL | Transactions and row locks prevent double-booking directly | One main database handles all writes for an event |
| TypeORM behind a repository port | The business logic doesn't depend on the database, and the locking stays in one adapter | Mappers to maintain, and the locking is less obvious than in plain SQL |
| One row per seat | Simple to lock, and the database itself allows only one booking per seat | More rows than keeping a count per tier |
| Wait for a locked seat instead of skipping it | If the other booking falls through, the seat is still sold to someone | Many buyers after one seat queue briefly, and everyone must lock seats in the same order to avoid deadlocks |
| Reservations in Redis | Fast, and each one deletes itself after 10 minutes, so a buyer who leaves can't block a seat | One more service to run, and reservations are lost if it restarts |
| Keep selling when Redis is down | An outage of a helper shouldn't stop all sales | Until it is back, someone else can be faster while a buyer is paying |
| Say only that a seat can't be booked, not that it is reserved | Simple for buyers, and it doesn't reveal what others are doing | Buyers aren't told that the seat might become free again |
| Hold seats, then take payment | A slow payment doesn't keep database locks open | Holds need an expiry time, and a very late payment may need a refund |
| Buyers choose exact seats on a map | Familiar from cinema booking, and buyers know where they will sit | Popular seats attract many buyers at once, and those who miss out must choose again |
| General Admission seats are numbered too | One map and one booking flow for every tier | Differs from the usual meaning of general admission, where you sit or stand anywhere |
| Correctness over availability for bookings | Refusing a sale is better than selling a ticket twice | Bookings would pause briefly while the database fails over |
| Versioned migrations, run by `npm run db:up` | Every database changes the same, reviewable way | A schema change needs a migration before the backend can use it |
| Live updates with Redis pub/sub and server-sent events | Buyers see a taken seat within about a second, and only changes are sent | Every open page keeps a connection. Messages can get lost, so the backend also looks every 5 seconds and the page every 30 |
| A circuit breaker for PostgreSQL, but not for confirming a paid booking | Nobody waits for a database that is down, and a buyer who has paid still gets every chance | After a recovery, it can take about 5 seconds before sales resume |
| One repo with npm workspaces | One install and one command run everything | Both apps share a lockfile |

### Known limits

- There are no user accounts. The page offers demo users, and the API trusts the `userId` it is sent. One person could also block many seats by making many reservations.
- There is one event in one demo hall of 12 rows and 20 columns: row A is Front Row, row B is VIP, and rows C to L are General Admission.
- The frontend has no automated tests.
- A payment has no time limit. With a real provider it would need one, and a check afterwards whether the money was taken.
