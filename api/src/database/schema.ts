/**
 * Every ticket, including general admission, is its own row with a single
 * booking_id. A ticket therefore can't belong to two bookings, whatever the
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
    items               jsonb NOT NULL,
    total_cents         int  NOT NULL,
    status              text NOT NULL DEFAULT 'PENDING'
      CHECK (status IN ('PENDING', 'CONFIRMED', 'PAYMENT_FAILED', 'EXPIRED')),
    expires_at          timestamptz NOT NULL,
    created_at          timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS tickets (
    id         int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    label      text NOT NULL UNIQUE,
    tier       text NOT NULL REFERENCES tiers (code),
    status     text NOT NULL DEFAULT 'AVAILABLE'
      CHECK (status IN ('AVAILABLE', 'HELD', 'BOOKED')),
    booking_id uuid REFERENCES bookings (id),
    held_until timestamptz,
    CHECK ((status = 'AVAILABLE') = (booking_id IS NULL)),
    CHECK ((status = 'HELD') = (held_until IS NOT NULL))
  );

  CREATE INDEX IF NOT EXISTS tickets_tier_status_idx ON tickets (tier, status, id);
  CREATE INDEX IF NOT EXISTS tickets_booking_idx ON tickets (booking_id);
`;

/** Prices come from the requirements. The stock per tier is a demo value. */
export const SEED_SQL = `
  INSERT INTO tiers (code, name, price_cents, sort_order) VALUES
    ('VIP', 'VIP', 10000, 1),
    ('FRONT_ROW', 'Front Row', 5000, 2),
    ('GA', 'General Admission', 1000, 3)
  ON CONFLICT (code) DO NOTHING;

  INSERT INTO tickets (label, tier)
  SELECT stock.prefix || '-' || lpad(n::text, 3, '0'), stock.tier
  FROM (VALUES ('VIP', 'VIP', 20), ('FR', 'FRONT_ROW', 50), ('GA', 'GA', 200))
         AS stock (prefix, tier, quantity),
       generate_series(1, stock.quantity) AS n
  WHERE NOT EXISTS (SELECT 1 FROM tickets)
  ORDER BY stock.tier, n;
`;

/** A ticket can be taken if it's free, or if someone's hold on it ran out. */
export const IS_AVAILABLE_SQL = `
  (status = 'AVAILABLE' OR (status = 'HELD' AND held_until < now()))
`;
