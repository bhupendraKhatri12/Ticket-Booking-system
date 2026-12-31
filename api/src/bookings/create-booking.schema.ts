import { z } from 'zod';

export const MAX_SEATS_PER_BOOKING = 10;

export const createBookingSchema = z.object({
  userId: z.string().trim().min(1).max(100),
  /** Row letter and seat number, for example B7. */
  seats: z
    .array(z.string().regex(/^[A-Z][1-9]\d?$/, 'Seats look like B7'))
    .min(1)
    .max(MAX_SEATS_PER_BOOKING)
    .refine(
      (seats) => new Set(seats).size === seats.length,
      'Each seat can appear only once',
    )
    // A fixed order means the same request always looks the same, which the
    // idempotency check relies on.
    .transform((seats) => seats.toSorted()),
  /** Payment is simulated, so the caller chooses how it turns out. */
  paymentOutcome: z.enum(['success', 'failure']).default('success'),
});

export type CreateBooking = z.infer<typeof createBookingSchema>;
