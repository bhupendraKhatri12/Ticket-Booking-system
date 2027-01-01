import type { NullableType } from '../../../utils/types/nullable.type.js';
import type { Booking } from '../../domain/booking.js';

export interface NewBooking {
  idempotencyKey: string;
  requestFingerprint: string;
  userId: Booking['userId'];
  seats: string[];
  totalCents: Booking['totalCents'];
  /** How long the seats stay held for payment. */
  holdSeconds: number;
}

export type HoldResult =
  | { outcome: 'held'; bookingId: Booking['id'] }
  /** This idempotency key already has a booking. Nothing changed. */
  | {
      outcome: 'repeated';
      bookingId: Booking['id'];
      requestFingerprint: string;
    }
  /** Nothing was saved. */
  | { outcome: 'taken'; seats: string[] };

export abstract class BookingRepository {
  /**
   * Saves a pending booking and holds every one of its seats, or does neither.
   * `refusedSeats` are seats the caller already knows are unavailable; they
   * only stop a new booking, never a repeated one.
   */
  abstract createWithHeldSeats(
    data: NewBooking,
    refusedSeats: string[],
  ): Promise<HoldResult>;

  /** Turns held seats into a sale. False if any of them went to someone else. */
  abstract confirm(id: Booking['id']): Promise<boolean>;

  /** Puts a pending booking's held seats back on sale. Never touches sold seats. */
  abstract release(
    id: Booking['id'],
    status: 'PAYMENT_FAILED' | 'EXPIRED',
  ): Promise<void>;

  abstract hasExpiredHold(id: Booking['id']): Promise<boolean>;

  abstract findById(id: Booking['id']): Promise<NullableType<Booking>>;
}
