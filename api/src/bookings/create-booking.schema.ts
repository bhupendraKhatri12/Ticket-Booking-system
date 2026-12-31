import { z } from 'zod';
import { seatsSchema } from '../tickets/seats.schema.js';

export const createBookingSchema = z.object({
  userId: z.string().trim().min(1).max(100),
  seats: seatsSchema,
  /**
   * The buyer's own reservation of these seats. Without it, seats can still be
   * bought as long as nobody has reserved them.
   */
  reservationId: z.guid().optional(),
  /** Payment is simulated, so the caller chooses how it turns out. */
  paymentOutcome: z.enum(['success', 'failure']).default('success'),
});

export type CreateBooking = z.infer<typeof createBookingSchema>;
