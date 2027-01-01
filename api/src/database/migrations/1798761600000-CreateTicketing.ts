import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every ticket is one seat, and every seat is its own row with a single
 * booking_id. A seat therefore can't belong to two bookings, whatever the
 * application code does.
 *
 * "IF NOT EXISTS" lets a database that the API once set up by itself keep its
 * data.
 */
export class CreateTicketing1798761600000 implements MigrationInterface {
  name = 'CreateTicketing1798761600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS tiers (
        code        text PRIMARY KEY,
        name        text NOT NULL,
        price_cents int  NOT NULL CHECK (price_cents > 0),
        sort_order  int  NOT NULL
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS bookings (
        id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        idempotency_key     text NOT NULL UNIQUE,
        request_fingerprint text NOT NULL,
        user_id             text NOT NULL,
        seats               text[] NOT NULL CHECK (cardinality(seats) > 0),
        total_cents         int  NOT NULL,
        status              text NOT NULL DEFAULT 'PENDING'
          CHECK (status IN ('PENDING', 'CONFIRMED', 'PAYMENT_FAILED', 'EXPIRED')),
        expires_at          timestamptz NOT NULL,
        created_at          timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS tickets (
        id          int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        seat_row    text NOT NULL CHECK (seat_row ~ '^[A-Z]$'),
        seat_number int  NOT NULL CHECK (seat_number > 0),
        label       text NOT NULL UNIQUE
          GENERATED ALWAYS AS (seat_row || seat_number::text) STORED,
        tier        text NOT NULL REFERENCES tiers (code),
        status      text NOT NULL DEFAULT 'AVAILABLE'
          CHECK (status IN ('AVAILABLE', 'HELD', 'BOOKED')),
        booking_id  uuid REFERENCES bookings (id),
        held_until  timestamptz,
        CHECK ((status = 'AVAILABLE') = (booking_id IS NULL)),
        CHECK ((status = 'HELD') = (held_until IS NOT NULL))
      )
    `);
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS tickets_booking_idx ON tickets (booking_id)',
    );

    // TypeORM remembers generated columns here. Without this row it would think
    // "label" had changed, and generate a migration that recreates it.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS typeorm_metadata (
        "type" varchar NOT NULL, "database" varchar, "schema" varchar,
        "table" varchar, "name" varchar, "value" text
      )
    `);
    await queryRunner.query(`
      INSERT INTO typeorm_metadata
        ("type", "database", "schema", "table", "name", "value")
      VALUES ('GENERATED_COLUMN', current_database(), current_schema(),
              'tickets', 'label', 'seat_row || seat_number::text')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP TABLE tickets, bookings, tiers, typeorm_metadata',
    );
  }
}
