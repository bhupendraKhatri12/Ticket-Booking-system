# Ticket Booking System

A concert ticket booking app with a React + TypeScript frontend and a NestJS + TypeScript backend, backed by PostgreSQL. The main design goal is that the same ticket can never be sold twice, even when many people try to book it at once.

## Documentation

| Document | What it covers |
| --- | --- |
| [Requirements](docs/requirement.md) | The original assignment brief |
| [Architecture](docs/architecture.md) | Data model, API, booking flow, double-booking prevention, scaling and availability |

## Run the system

You need:

- [Node.js](https://nodejs.org) 22.12 or newer, which includes npm
- [Docker](https://www.docker.com), running, for the PostgreSQL database

```bash
git clone https://github.com/bhupendraKhatri12/Ticket-Booking-system.git
cd Ticket-Booking-system
npm install
npm run db:up
npm run dev
```

Then open <http://localhost:5173>. The backend creates the tables and adds demo tickets the first time it starts.

| Part | Address |
| --- | --- |
| Frontend | <http://localhost:5173> |
| Backend API | <http://localhost:3000/api> |
| PostgreSQL | `localhost:5433` |

Press `Ctrl+C` to stop both apps, and run `npm run db:down` to stop the database.

### Other commands

Run these from the root:

| Command | What it does |
| --- | --- |
| `npm run db:reset` | Deletes all bookings and starts again with a fresh database |
| `npm test` | Runs the backend unit tests |
| `npm run test:e2e` | Runs the booking tests against PostgreSQL, including the race conditions (needs `npm run db:up`) |
| `npm run build` | Builds both apps |
| `npm run lint` | Lints both apps |
| `npm run dev:api` | Starts only the backend |
| `npm run dev:frontend` | Starts only the frontend |

After `npm run db:reset`, restart `npm run dev` so that the tables are created again.

### Things to try

- **Failed payment:** set "Simulated payment" to "Fails" and book. The tickets go back on sale.
- **Two buyers:** open the page in two windows, book in one, and watch the other update within 5 seconds.

## System architecture

```mermaid
flowchart LR
    user([User]) --> web["Frontend<br/>React + Vite"]
    web -->|"/api"| api["Backend<br/>NestJS"]
    api --> db[("PostgreSQL")]
    api --> pay["Simulated payment"]
```

- **Frontend:** shows available tickets, refreshes them every 5 seconds and sends booking requests. Dates appear in the visitor's own time zone, and prices are always in US dollars.
- **Backend:** checks requests, runs the booking logic and is the only part that talks to the database. It keeps no state of its own, so more copies can be added as traffic grows.
- **PostgreSQL:** the single source of truth for who holds which ticket.
- **Simulated payment:** returns success or failure. No real provider is involved.

### Project structure

```text
.
├── api/                  NestJS backend
│   ├── src/bookings/     Booking flow and simulated payment
│   ├── src/tickets/      Ticket availability
│   ├── src/database/     Connection, transactions and schema
│   └── test/             End-to-end tests, including race conditions
├── frontend/             React app
├── docs/                 Requirements and architecture
├── docker-compose.yml    Local PostgreSQL
└── package.json          npm workspaces and shared scripts
```

## How double-booking is prevented

The logic is in [bookings.service.ts](api/src/bookings/bookings.service.ts), with comments on each step. A booking has three steps:

1. **Hold:** a short transaction locks free tickets with `FOR UPDATE SKIP LOCKED` and reserves them for 2 minutes. Competing buyers get different tickets, and if there aren't enough, nothing is held.
2. **Pay:** no transaction is open, so a slow payment never blocks other buyers.
3. **Confirm:** a second short transaction completes the sale only if every ticket still belongs to this booking. Otherwise the payment is refunded.

Two more safeguards back this up:

- **One row per ticket:** each ticket has a single `booking_id`, so the database can't record two owners.
- **Idempotency keys:** a double click or network retry returns the original booking instead of making a second one.

The [end-to-end tests](api/test/bookings.e2e-spec.ts) send 100 simultaneous requests for 20 tickets and check that exactly 20 are sold, each one once, and that nobody who missed out was charged.

## Availability, scale and performance

These parts are a design, not something this repo runs. [Architecture](docs/architecture.md) has the detail.

- **99.99% availability:** this allows about 52 minutes of downtime a year. The backend would run in at least two regions, and the database would have a standby in a second zone that takes over automatically.
- **1,000,000 daily users, 50,000 at once:** most traffic is people viewing availability, which would come from a cache refreshed about once a second. Only bookings would reach the main database, and a waiting room would absorb the rush when sales open.
- **Booking p95 under 500 ms:** booking transactions are short, never wait for another buyer's ticket lock, and never stay open during payment. Most of the time budget goes to the network distance for faraway users.

## Decisions and trade-offs

| Decision | Why | What it costs |
| --- | --- | --- |
| PostgreSQL | Transactions and row locks prevent double-booking directly | One main database handles all writes for an event |
| SQL without an ORM | The locking is the core of the app, so it should be easy to see and review | Queries and row types are written by hand |
| One row per ticket | Simple to lock, and the database itself allows only one booking per ticket | More rows than keeping a count per tier |
| Skip locked tickets instead of waiting | Stays fast when many people book at once | A buyer may see "not enough tickets" while another booking is still in progress |
| Hold tickets, then take payment | A slow payment doesn't keep database locks open | Holds need an expiry time, and a very late payment may need a refund |
| Buyers choose a quantity, not a seat | Matches the requirements and avoids many people fighting over one seat | No seat map |
| Correctness over availability for bookings | Refusing a sale is better than selling a ticket twice | Bookings would pause briefly while the database fails over |
| Tables created when the backend starts | Fewer steps to run the project | A production system would need versioned migrations |
| Refreshing every 5 seconds instead of live updates | Simple, and easy to cache | Displayed counts can be a few seconds old; the booking step always checks the real data |
| One repo with npm workspaces | One install and one command run everything | Both apps share a lockfile |

### Known limits

- There are no user accounts. The page offers demo users, and the API trusts the `userId` it is sent.
- There is one event, with demo stock of 20 VIP, 50 Front Row and 200 General Admission tickets.
- The frontend has no automated tests.
