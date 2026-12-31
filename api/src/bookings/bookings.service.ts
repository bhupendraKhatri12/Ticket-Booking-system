import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service.js';
import { IS_AVAILABLE_SQL } from '../database/schema.js';
import { SeatLocksService } from '../reservations/seat-locks.service.js';
import {
  missingFrom,
  seatsTaken,
  unknownSeats,
} from '../tickets/seat-errors.js';
import type { CreateBooking } from './create-booking.schema.js';
import { PaymentService } from './payment.service.js';

/** How long seats stay reserved while the customer pays. */
const HOLD_SECONDS = 120;

type BookingStatus = 'PENDING' | 'CONFIRMED' | 'PAYMENT_FAILED' | 'EXPIRED';

export interface Booking {
  id: string;
  userId: string;
  status: BookingStatus;
  totalCents: number;
  /** Labels of the booked seats, such as B7. Empty unless the booking is confirmed. */
  tickets: string[];
  createdAt: Date;
}

/**
 * Books seats in three steps:
 *
 *   1. hold    - short transaction: lock the chosen seats and reserve them
 *   2. pay     - no transaction, so a slow payment never keeps rows locked
 *   3. confirm - short transaction: turn the hold into a sale, or release it
 *
 * Seats that someone else has reserved in Redis are refused in step 1. If Redis is
 * down or a reservation has run out, the hold still lets only one buyer through.
 */
@Injectable()
export class BookingsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly payments: PaymentService,
    private readonly locks: SeatLocksService,
  ) {}

  async create(request: CreateBooking, idempotencyKey: string) {
    // Ask before the transaction starts, so that no transaction waits for Redis.
    const reservedByOthers = await this.locks.lockedByOthers(
      request.seats,
      request.reservationId,
    );
    const hold = await this.hold(request, idempotencyKey, reservedByOthers);
    if (hold.isRepeat) {
      return this.replay(hold.bookingId);
    }

    const { bookingId, totalCents } = hold;
    let paid: boolean;
    try {
      paid = await this.payments.charge({
        bookingId,
        amountCents: totalCents,
        outcome: request.paymentOutcome,
      });
    } catch (error) {
      await this.release(bookingId, 'PAYMENT_FAILED');
      throw error;
    }

    if (!paid) {
      await this.release(bookingId, 'PAYMENT_FAILED');
      throw paymentFailed();
    }
    if (!(await this.confirm(bookingId))) {
      await this.payments.refund(bookingId, totalCents);
      await this.release(bookingId, 'EXPIRED');
      throw holdExpired();
    }
    return this.findOne(bookingId);
  }

  async findOne(id: string): Promise<Booking> {
    const { rows } = await this.db.query<Booking>(
      `SELECT id,
              user_id AS "userId",
              status,
              total_cents AS "totalCents",
              created_at AS "createdAt",
              ARRAY(SELECT label FROM tickets
                    WHERE booking_id = bookings.id AND status = 'BOOKED'
                    ORDER BY seat_row, seat_number) AS tickets
       FROM bookings
       WHERE id = $1`,
      [id],
    );
    if (!rows[0]) {
      throw new NotFoundException('Booking not found');
    }
    return rows[0];
  }

  /** Step 1. Either every requested seat is held, or none are. */
  private hold(
    request: CreateBooking,
    idempotencyKey: string,
    reservedByOthers: string[],
  ) {
    const fingerprint = JSON.stringify(request);

    return this.db.transaction(async (tx) => {
      const totalCents = await this.priceOf(tx, request.seats);

      // The unique key makes retries safe. If the same request is already
      // running, this INSERT waits for it and then inserts nothing.
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO bookings (idempotency_key, request_fingerprint, user_id,
                               seats, total_cents, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [
          idempotencyKey,
          fingerprint,
          request.userId,
          request.seats,
          totalCents,
          HOLD_SECONDS,
        ],
      );

      if (!inserted.rows[0]) {
        const existing = await tx.query<{ id: string; fingerprint: string }>(
          `SELECT id, request_fingerprint AS fingerprint
           FROM bookings WHERE idempotency_key = $1`,
          [idempotencyKey],
        );
        if (existing.rows[0].fingerprint !== fingerprint) {
          throw new UnprocessableEntityException({
            code: 'IDEMPOTENCY_KEY_REUSED',
            message: 'This Idempotency-Key was used for a different request.',
          });
        }
        return { bookingId: existing.rows[0].id, totalCents, isRepeat: true };
      }

      // Only now, because a repeated request must get its original answer, even
      // if someone else has reserved the seats since then.
      if (reservedByOthers.length > 0) {
        throw seatsTaken(reservedByOthers);
      }

      const bookingId = inserted.rows[0].id;
      await this.holdSeats(tx, bookingId, request.seats);
      return { bookingId, totalCents, isRepeat: false };
    });
  }

  /**
   * This is where double-booking is prevented.
   *
   * - FOR UPDATE locks the chosen seats until the transaction ends. If two
   *   people want the same seat, the second waits a few milliseconds for the
   *   first. Postgres then re-checks the WHERE clause on the newest version of
   *   the row, sees that the seat is held, and leaves it out.
   * - ORDER BY id makes everyone lock seats in the same order. Without it, two
   *   buyers could each hold a seat the other is waiting for (a deadlock).
   *
   * Trade-off: buyers wait instead of using SKIP LOCKED. Skipping would treat a
   * locked seat as taken even if the other booking then fails, so two buyers with
   * overlapping seats could both be turned away and the seat left unsold.
   */
  private async holdSeats(tx: PoolClient, bookingId: string, seats: string[]) {
    const held = await tx.query<{ label: string }>(
      `WITH picked AS (
         SELECT id
         FROM tickets
         WHERE label = ANY($1) AND ${IS_AVAILABLE_SQL}
         ORDER BY id
         FOR UPDATE
       )
       UPDATE tickets
       SET status = 'HELD',
           booking_id = $2,
           held_until = (SELECT expires_at FROM bookings WHERE id = $2)
       FROM picked
       WHERE tickets.id = picked.id
       RETURNING tickets.label`,
      [seats, bookingId],
    );

    const taken = missingFrom(held.rows, seats);
    if (taken.length > 0) {
      // Throwing rolls back the whole transaction: no partial orders, and the
      // idempotency key is free to be used again.
      throw seatsTaken(taken);
    }
  }

  /**
   * Step 3, after a successful payment. Returns false if the hold ran out and
   * any of the seats went to someone else.
   */
  private async confirm(bookingId: string): Promise<boolean> {
    try {
      await this.db.transaction(async (tx) => {
        const booking = await tx.query<{ seatCount: number }>(
          `UPDATE bookings
           SET status = 'CONFIRMED'
           WHERE id = $1 AND status = 'PENDING'
           RETURNING cardinality(seats) AS "seatCount"`,
          [bookingId],
        );
        const sold = await tx.query(
          `${LOCK_HELD_SEATS_SQL}
           UPDATE tickets
           SET status = 'BOOKED', held_until = NULL
           FROM held
           WHERE tickets.id = held.id`,
          [bookingId],
        );
        // Sell only if we still own every seat that was paid for.
        if (sold.rowCount !== booking.rows[0]?.seatCount) {
          throw new HoldLostError();
        }
      });
      return true;
    } catch (error) {
      if (error instanceof HoldLostError) {
        return false;
      }
      throw error;
    }
  }

  /** Puts a booking's held seats back on sale. Never touches sold seats. */
  private release(bookingId: string, status: 'PAYMENT_FAILED' | 'EXPIRED') {
    return this.db.transaction(async (tx) => {
      const booking = await tx.query(
        `UPDATE bookings SET status = $2 WHERE id = $1 AND status = 'PENDING'`,
        [bookingId, status],
      );
      if (booking.rowCount === 0) {
        return;
      }
      await tx.query(
        `${LOCK_HELD_SEATS_SQL}
         UPDATE tickets
         SET status = 'AVAILABLE', booking_id = NULL, held_until = NULL
         FROM held
         WHERE tickets.id = held.id`,
        [bookingId],
      );
    });
  }

  /** Answers a repeated request with the outcome of the original one. */
  private async replay(bookingId: string): Promise<Booking> {
    // If the server stopped during payment, the booking would stay PENDING.
    // Once its hold has run out, close it so the customer gets an answer.
    const { rowCount } = await this.db.query(
      `SELECT 1 FROM bookings
       WHERE id = $1 AND status = 'PENDING' AND expires_at < now()`,
      [bookingId],
    );
    if (rowCount) {
      await this.release(bookingId, 'EXPIRED');
    }

    const booking = await this.findOne(bookingId);
    switch (booking.status) {
      case 'CONFIRMED':
        return booking;
      case 'PAYMENT_FAILED':
        throw paymentFailed();
      case 'EXPIRED':
        throw holdExpired();
      case 'PENDING':
        throw new ConflictException({
          code: 'BOOKING_IN_PROGRESS',
          message: 'This booking is still being processed. Try again shortly.',
        });
    }
  }

  /** Prices always come from the database, never from the client. */
  private async priceOf(tx: PoolClient, seats: string[]) {
    const { rows } = await tx.query<{ label: string; priceCents: number }>(
      `SELECT tickets.label, tiers.price_cents AS "priceCents"
       FROM tickets JOIN tiers ON tiers.code = tickets.tier
       WHERE tickets.label = ANY($1)`,
      [seats],
    );
    const unknown = missingFrom(rows, seats);
    if (unknown.length > 0) {
      throw unknownSeats(unknown);
    }
    return rows.reduce((total, { priceCents }) => total + priceCents, 0);
  }
}

/**
 * Locks a booking's held seats in the same order as holdSeats, so that finishing
 * one booking can't deadlock with another that is taking over its expired hold.
 */
const LOCK_HELD_SEATS_SQL = `
  WITH held AS (
    SELECT id FROM tickets
    WHERE booking_id = $1 AND status = 'HELD'
    ORDER BY id
    FOR UPDATE
  )
`;

class HoldLostError extends Error {}

const paymentFailed = () =>
  new HttpException(
    {
      code: 'PAYMENT_FAILED',
      message:
        "The payment failed and you haven't been charged. Please try again.",
    },
    HttpStatus.PAYMENT_REQUIRED,
  );

const holdExpired = () =>
  new ConflictException({
    code: 'HOLD_EXPIRED',
    message: 'Your reservation ran out before it was completed.',
  });
