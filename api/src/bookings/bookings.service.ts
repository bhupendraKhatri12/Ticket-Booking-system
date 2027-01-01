import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { SeatLockRepository } from '../reservations/infrastructure/persistence/seat-lock.repository.js';
import { SeatEvents } from '../tickets/infrastructure/events/seat-events.js';
import { TicketRepository } from '../tickets/infrastructure/persistence/ticket.repository.js';
import {
  missingFrom,
  seatsTaken,
  unknownSeats,
} from '../tickets/seat-errors.js';
import type { Booking } from './domain/booking.js';
import type { CreateBookingDto } from './dto/create-booking.dto.js';
import { PaymentGateway } from './infrastructure/payment/payment.gateway.js';
import { BookingRepository } from './infrastructure/persistence/booking.repository.js';

/** How long seats stay reserved while the customer pays. */
const HOLD_SECONDS = 120;

/**
 * Books seats in three steps:
 *
 *   1. hold    - short transaction: lock the chosen seats and reserve them
 *   2. pay     - no transaction, so a slow payment never keeps rows locked
 *   3. confirm - short transaction: turn the hold into a sale, or release it
 *
 * Seats that someone else has reserved are refused in step 1. If the reservation
 * store is down or a reservation has run out, the hold still lets only one buyer
 * through.
 */
@Injectable()
export class BookingsService {
  constructor(
    private readonly bookingRepository: BookingRepository,
    private readonly ticketRepository: TicketRepository,
    private readonly seatLockRepository: SeatLockRepository,
    private readonly paymentGateway: PaymentGateway,
    private readonly seatEvents: SeatEvents,
  ) {}

  async create(
    createBookingDto: CreateBookingDto,
    idempotencyKey: string,
  ): Promise<Booking> {
    const { userId, seats, reservationId, paymentOutcome } = createBookingDto;
    // Ask before the transaction starts, so that no transaction waits for Redis.
    const reservedByOthers = await this.seatLockRepository.findLockedByOthers(
      seats,
      reservationId,
    );
    const totalCents = await this.priceOf(seats);
    // The order of these fields is part of what is stored. Don't change it.
    const requestFingerprint = JSON.stringify({
      userId,
      seats,
      reservationId,
      paymentOutcome,
    });

    const hold = await this.bookingRepository.createWithHeldSeats(
      {
        idempotencyKey,
        requestFingerprint,
        userId,
        seats,
        totalCents,
        holdSeconds: HOLD_SECONDS,
      },
      reservedByOthers,
    );
    if (hold.outcome === 'taken') {
      throw seatsTaken(hold.seats);
    }
    if (hold.outcome === 'repeated') {
      if (hold.requestFingerprint !== requestFingerprint) {
        throw new UnprocessableEntityException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'This Idempotency-Key was used for a different request.',
        });
      }
      return this.replay(hold.bookingId);
    }

    this.seatEvents.publish();
    const { bookingId } = hold;
    let paid: boolean;
    try {
      paid = await this.paymentGateway.charge({
        bookingId,
        amountCents: totalCents,
        outcome: paymentOutcome,
      });
    } catch (error) {
      await this.release(bookingId, 'PAYMENT_FAILED');
      throw error;
    }

    if (!paid) {
      await this.release(bookingId, 'PAYMENT_FAILED');
      throw paymentFailed();
    }
    if (!(await this.bookingRepository.confirm(bookingId))) {
      await this.paymentGateway.refund(bookingId, totalCents);
      await this.release(bookingId, 'EXPIRED');
      throw holdExpired();
    }
    return this.findById(bookingId);
  }

  async findById(id: Booking['id']): Promise<Booking> {
    const booking = await this.bookingRepository.findById(id);
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    return booking;
  }

  /** Answers a repeated request with the outcome of the original one. */
  private async replay(bookingId: string): Promise<Booking> {
    // If the server stopped during payment, the booking would stay PENDING.
    // Once its hold has run out, close it so the customer gets an answer.
    if (await this.bookingRepository.hasExpiredHold(bookingId)) {
      await this.release(bookingId, 'EXPIRED');
    }

    const booking = await this.findById(bookingId);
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

  private async release(
    ...args: Parameters<BookingRepository['release']>
  ): Promise<void> {
    await this.bookingRepository.release(...args);
    this.seatEvents.publish();
  }

  /** Prices always come from the database, never from the client. */
  private async priceOf(seats: string[]) {
    const tickets = await this.ticketRepository.findByLabels(seats);
    const unknown = missingFrom(tickets, seats);
    if (unknown.length > 0) {
      throw unknownSeats(unknown);
    }
    return tickets.reduce((total, { priceCents }) => total + priceCents, 0);
  }
}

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
