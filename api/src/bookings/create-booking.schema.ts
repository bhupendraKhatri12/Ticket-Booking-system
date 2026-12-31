import { z } from 'zod';

export const MAX_TICKETS_PER_TIER = 10;

export const createBookingSchema = z.object({
  userId: z.string().trim().min(1).max(100),
  items: z
    .array(
      z.object({
        tier: z.enum(['VIP', 'FRONT_ROW', 'GA']),
        quantity: z.int().min(1).max(MAX_TICKETS_PER_TIER),
      }),
    )
    .min(1)
    .refine(
      (items) => new Set(items.map((item) => item.tier)).size === items.length,
      'Each tier can appear only once',
    )
    // A fixed order means the same request always looks the same, which the
    // idempotency check relies on.
    .transform((items) =>
      items.toSorted((a, b) => a.tier.localeCompare(b.tier)),
    ),
  /** Payment is simulated, so the caller chooses how it turns out. */
  paymentOutcome: z.enum(['success', 'failure']).default('success'),
});

export type CreateBooking = z.infer<typeof createBookingSchema>;
