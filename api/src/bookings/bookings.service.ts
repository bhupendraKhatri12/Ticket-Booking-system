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
import type { CreateBooking } from './create-booking.schema.js';
import { PaymentService } from './payment.service.js';

/** How long tickets stay reserved while the customer pays. */
const HOLD_SECONDS = 120;

type BookingStatus = 'PENDING' | 'CONFIRMED' | 'PAYMENT_FAILED' | 'EXPIRED';

export interface Booking {
  id: string;
  userId: string;
  status: BookingStatus;
  items: CreateBooking['items'];
  totalCents: number;
  /** Labels of the booked tickets. Empty unless the booking is confirmed. */
  tickets: string[];
  createdAt: Date;
}

/**
 * Books tickets in three steps:
 *
 *   1. hold    - short transaction: lock free tickets and reserve them
 *   2. pay     - no transaction, so a slow payment never keeps rows locked
 *   3. confirm - short transaction: turn the hold into a sale, or release it
 */
@Injectable()
export class BookingsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly payments: PaymentService,
  ) {}

  async create(request: CreateBooking, idempotencyKey: string) {
    const hold = await this.holdTickets(request, idempotencyKey);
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
              items,
              total_cents AS "totalCents",
              created_at AS "createdAt",
              ARRAY(SELECT label FROM tickets
                    WHERE booking_id = bookings.id AND status = 'BOOKED'
                    ORDER BY id) AS tickets
       FROM bookings
       WHERE id = $1`,
      [id],
    );
    if (!rows[0]) {
      throw new NotFoundException('Booking not found');
    }
    return rows[0];
  }

  /** Step 1. Either every requested ticket is held, or none are. */
  private holdTickets(request: CreateBooking, idempotencyKey: string) {
    const fingerprint = JSON.stringify(request);

    return this.db.transaction(async (tx) => {
      const totalCents = await this.priceOf(tx, request.items);

      // The unique key makes retries safe. If the same request is already
      // running, this INSERT waits for it and then inserts nothing.
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO bookings (idempotency_key, request_fingerprint, user_id,
                               items, total_cents, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [
          idempotencyKey,
          fingerprint,
          request.userId,
          JSON.stringify(request.items),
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

      const bookingId = inserted.rows[0].id;
      for (const item of request.items) {
        await this.holdTier(tx, bookingId, item);
      }
      return { bookingId, totalCents, isRepeat: false };
    });
  }

  /**
   * This is where double-booking is prevented.
   *
   * - FOR UPDATE locks the chosen rows until the transaction ends, so no other
   *   transaction can take them. Postgres also re-checks the WHERE clause on
   *   the newest version of a row once it has the lock, so a ticket that was
   *   sold a moment ago is not picked from an old snapshot.
   * - SKIP LOCKED makes competing buyers take different tickets instead of
   *   queueing for the same ones. As nobody waits here, buyers can't deadlock.
   *
   * Trade-off: tickets locked by a booking that then fails look unavailable for
   * a moment, so a buyer can be told "not enough tickets" slightly too early.
   */
  private async holdTier(
    tx: PoolClient,
    bookingId: string,
    { tier, quantity }: CreateBooking['items'][number],
  ) {
    const held = await tx.query(
      `WITH picked AS (
         SELECT id
         FROM tickets
         WHERE tier = $1 AND ${IS_AVAILABLE_SQL}
         ORDER BY id
         LIMIT $2
         FOR UPDATE SKIP LOCKED
       )
       UPDATE tickets
       SET status = 'HELD',
           booking_id = $3,
           held_until = (SELECT expires_at FROM bookings WHERE id = $3)
       FROM picked
       WHERE tickets.id = picked.id`,
      [tier, quantity, bookingId],
    );

    if (held.rowCount !== quantity) {
      // Throwing rolls back the whole transaction: no partial orders, and the
      // idempotency key is free to be used again.
      throw new ConflictException({
        code: 'NOT_ENOUGH_TICKETS',
        message: 'Not enough tickets are left for this booking.',
        tier,
      });
    }
  }

  /**
   * Step 3, after a successful payment. Returns false if the hold ran out and
   * any of the tickets went to someone else.
   */
  private async confirm(bookingId: string): Promise<boolean> {
    try {
      await this.db.transaction(async (tx) => {
        const booking = await tx.query<{ quantity: number }>(
          `UPDATE bookings
           SET status = 'CONFIRMED'
           WHERE id = $1 AND status = 'PENDING'
           RETURNING (SELECT sum((item->>'quantity')::int)::int
                      FROM jsonb_array_elements(items) AS item) AS quantity`,
          [bookingId],
        );
        const sold = await tx.query(
          `UPDATE tickets
           SET status = 'BOOKED', held_until = NULL
           WHERE booking_id = $1 AND status = 'HELD'`,
          [bookingId],
        );
        // Sell only if we still own every ticket that was paid for.
        if (sold.rowCount !== booking.rows[0]?.quantity) {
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

  /** Puts a booking's held tickets back on sale. Never touches sold tickets. */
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
        `UPDATE tickets
         SET status = 'AVAILABLE', booking_id = NULL, held_until = NULL
         WHERE booking_id = $1 AND status = 'HELD'`,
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
  private async priceOf(tx: PoolClient, items: CreateBooking['items']) {
    const { rows } = await tx.query<{ code: string; priceCents: number }>(
      'SELECT code, price_cents AS "priceCents" FROM tiers',
    );
    const prices = new Map(rows.map((row) => [row.code, row.priceCents]));
    return items.reduce((total, { tier, quantity }) => {
      const price = prices.get(tier);
      if (price === undefined) {
        throw new Error(`Tier ${tier} has no price`);
      }
      return total + price * quantity;
    }, 0);
  }
}

class HoldLostError extends Error {}

const paymentFailed = () =>
  new HttpException(
    {
      code: 'PAYMENT_FAILED',
      message: 'The payment failed. Your tickets were released.',
    },
    HttpStatus.PAYMENT_REQUIRED,
  );

const holdExpired = () =>
  new ConflictException({
    code: 'HOLD_EXPIRED',
    message: 'Your reservation ran out before it was completed.',
  });
