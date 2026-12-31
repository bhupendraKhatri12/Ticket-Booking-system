import { z } from 'zod';
import { seatsSchema } from '../tickets/seats.schema.js';

export const reserveSeatsSchema = z.object({ seats: seatsSchema });

export type ReserveSeats = z.infer<typeof reserveSeatsSchema>;

/** The same seats in a URL, for example B7,B8. */
export const seatListSchema = z
  .string()
  .transform((list) => list.split(','))
  .pipe(seatsSchema);
