# API

The NestJS backend of the [Ticket Booking System](../README.md). Its layout and API are described in [Architecture](../docs/architecture.md).

Run these from this folder, after `npm run db:up` in the root:

| Command | What it does |
| --- | --- |
| `npm run start:dev` | Starts the API on port 3000, with Swagger at `/docs` |
| `npm test` | Unit tests |
| `npm run test:e2e` | Tests against PostgreSQL and Redis |
| `npm run lint` | ESLint and Prettier |
| `npm run migration:generate -- src/database/migrations/<Name>` | Writes a migration from changed entities |
| `npm run migration:run` | Applies pending migrations |
| `npm run migration:revert` | Undoes the last migration. Undoing the first one deletes all data |
| `npm run seed:run:relational` | Adds the tiers and seats if they are missing |

Settings are in [.env.example](.env.example). All are optional.
