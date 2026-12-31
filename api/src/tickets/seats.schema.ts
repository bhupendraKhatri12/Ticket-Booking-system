import { z } from 'zod';

export const MAX_SEATS_PER_BOOKING = 10;

/** The seats of one order: row letter and seat number, for example B7. */
export const seatsSchema = z
  .array(z.string().regex(/^[A-Z][1-9]\d?$/, 'Seats look like B7'))
  .min(1)
  .max(MAX_SEATS_PER_BOOKING)
  .refine(
    (seats) => new Set(seats).size === seats.length,
    'Each seat can appear only once',
  )
  // A fixed order means the same request always looks the same, which the
  // idempotency check relies on.
  .transform((seats) => seats.toSorted());
