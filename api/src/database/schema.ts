/**
 * Every ticket is one seat, and every seat is its own row with a single
 * booking_id. A seat therefore can't belong to two bookings, whatever the
 * application code does.
 */
export const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS tiers (
    code        text PRIMARY KEY,
    name        text NOT NULL,
    price_cents int  NOT NULL CHECK (price_cents > 0),
    sort_order  int  NOT NULL
  );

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
  );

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
  );

  CREATE INDEX IF NOT EXISTS tickets_booking_idx ON tickets (booking_id);
`;

/**
 * Prices come from the requirements. The hall is a demo layout: rows A to L from
 * front to back, each with seats 1 to 20.
 */
export const SEED_SQL = `
  INSERT INTO tiers (code, name, price_cents, sort_order) VALUES
    ('FRONT_ROW', 'Front Row', 5000, 1),
    ('VIP', 'VIP', 10000, 2),
    ('GA', 'General Admission', 1000, 3)
  ON CONFLICT (code) DO NOTHING;

  INSERT INTO tickets (seat_row, seat_number, tier)
  SELECT seat_row,
         seat_number,
         CASE seat_row WHEN 'A' THEN 'FRONT_ROW' WHEN 'B' THEN 'VIP' ELSE 'GA' END
  FROM unnest(string_to_array('A,B,C,D,E,F,G,H,I,J,K,L', ',')) AS seat_row,
       generate_series(1, 20) AS seat_number
  WHERE NOT EXISTS (SELECT 1 FROM tickets)
  ORDER BY seat_row, seat_number;
`;

/** A seat can be taken if it's free, or if someone's hold on it ran out. */
export const IS_AVAILABLE_SQL = `
  (status = 'AVAILABLE' OR (status = 'HELD' AND held_until < now()))
`;
