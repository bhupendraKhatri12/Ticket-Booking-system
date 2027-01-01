import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { TicketEntity } from '../../../../../tickets/infrastructure/persistence/relational/entities/ticket.entity.js';
import { isAvailable } from '../../../../../tickets/infrastructure/persistence/relational/is-available.js';
import { missingFrom } from '../../../../../tickets/seat-errors.js';
import type { NullableType } from '../../../../../utils/types/nullable.type.js';
import type { Booking } from '../../../../domain/booking.js';
import type {
  BookingRepository,
  HoldResult,
  NewBooking,
} from '../../booking.repository.js';
import { BookingEntity } from '../entities/booking.entity.js';
import { BookingMapper } from '../mappers/booking.mapper.js';

/** Thrown inside a transaction to roll all of it back. */
class SeatsTakenRollback extends Error {
  constructor(readonly seats: string[]) {
    super('Seats are taken');
  }
}

class HoldLostRollback extends Error {}

@Injectable()
export class BookingsRelationalRepository implements BookingRepository {
  constructor(
    @InjectRepository(BookingEntity)
    private readonly bookingsRepository: Repository<BookingEntity>,
  ) {}

  async createWithHeldSeats(
    data: NewBooking,
    refusedSeats: string[],
  ): Promise<HoldResult> {
    const { holdSeconds, ...booking } = data;
    try {
      return await this.bookingsRepository.manager.transaction(
        async (manager): Promise<HoldResult> => {
          // The unique key makes retries safe. If the same request is already
          // running, this INSERT waits for it and then inserts nothing.
          const inserted = await manager
            .createQueryBuilder()
            .insert()
            .into(BookingEntity)
            .values({
              ...booking,
              expiresAt: () => 'now() + make_interval(secs => :holdSeconds)',
            })
            .setParameter('holdSeconds', holdSeconds)
            .orIgnore()
            .returning('id')
            .updateEntity(false)
            .execute();
          const [row] = inserted.raw as { id: string }[];

          if (!row) {
            const existing = await manager.findOneByOrFail(BookingEntity, {
              idempotencyKey: booking.idempotencyKey,
            });
            return {
              outcome: 'repeated',
              bookingId: existing.id,
              requestFingerprint: existing.requestFingerprint,
            };
          }

          // Only now, because a repeated request must get its original answer,
          // even if someone else has reserved the seats since then.
          if (refusedSeats.length > 0) {
            throw new SeatsTakenRollback(refusedSeats);
          }

          await this.holdSeats(manager, row.id, booking.seats);
          return { outcome: 'held', bookingId: row.id };
        },
      );
    } catch (error) {
      // No partial orders, and the idempotency key is free to be used again.
      if (error instanceof SeatsTakenRollback) {
        return { outcome: 'taken', seats: error.seats };
      }
      throw error;
    }
  }

  async confirm(id: Booking['id']): Promise<boolean> {
    try {
      await this.bookingsRepository.manager.transaction(async (manager) => {
        const updated = await manager
          .createQueryBuilder()
          .update(BookingEntity)
          .set({ status: 'CONFIRMED' })
          .where({ id, status: 'PENDING' })
          .returning('cardinality(seats) AS "seatCount"')
          .updateEntity(false)
          .execute();
        const [booking] = updated.raw as { seatCount: number }[];

        const held = await this.lockHeldSeats(manager, id);
        // Sell only if we still own every seat that was paid for.
        if (held.length !== booking?.seatCount) {
          throw new HoldLostRollback();
        }
        await manager.update(
          TicketEntity,
          { id: In(held) },
          { status: 'BOOKED', heldUntil: null },
        );
      });
      return true;
    } catch (error) {
      if (error instanceof HoldLostRollback) {
        return false;
      }
      throw error;
    }
  }

  async release(
    id: Booking['id'],
    status: 'PAYMENT_FAILED' | 'EXPIRED',
  ): Promise<void> {
    await this.bookingsRepository.manager.transaction(async (manager) => {
      const { affected } = await manager.update(
        BookingEntity,
        { id, status: 'PENDING' },
        { status },
      );
      if (!affected) {
        return;
      }
      const held = await this.lockHeldSeats(manager, id);
      if (held.length === 0) {
        return;
      }
      await manager.update(
        TicketEntity,
        { id: In(held) },
        { status: 'AVAILABLE', bookingId: null, heldUntil: null },
      );
    });
  }

  hasExpiredHold(id: Booking['id']): Promise<boolean> {
    return this.bookingsRepository
      .createQueryBuilder('booking')
      .where('booking.id = :id', { id })
      .andWhere("booking.status = 'PENDING'")
      .andWhere('booking.expiresAt < now()')
      .getExists();
  }

  async findById(id: Booking['id']): Promise<NullableType<Booking>> {
    // One statement, so the status and the seats belong to the same moment.
    const entity = await this.bookingsRepository
      .createQueryBuilder('booking')
      .leftJoinAndSelect(
        'booking.tickets',
        'ticket',
        "ticket.status = 'BOOKED'",
      )
      .where('booking.id = :id', { id })
      .orderBy('ticket.seatRow')
      .addOrderBy('ticket.seatNumber')
      .getMany();

    return entity[0] ? BookingMapper.toDomain(entity[0]) : null;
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
  private async holdSeats(
    manager: EntityManager,
    bookingId: string,
    seats: string[],
  ) {
    const picked = await manager
      .createQueryBuilder(TicketEntity, 'ticket')
      .where('ticket.label IN (:...seats)', { seats })
      .andWhere(isAvailable('ticket'))
      .orderBy('ticket.id')
      .setLock('pessimistic_write')
      .getMany();

    const taken = missingFrom(picked, seats);
    if (taken.length > 0) {
      throw new SeatsTakenRollback(taken);
    }

    await manager
      .createQueryBuilder()
      .update(TicketEntity)
      .set({
        status: 'HELD',
        bookingId,
        heldUntil: () =>
          '(SELECT expires_at FROM bookings WHERE id = :bookingId)',
      })
      .where({ id: In(picked.map(({ id }) => id)) })
      .setParameter('bookingId', bookingId)
      .execute();
  }

  /**
   * Locks a booking's held seats in the same order as holdSeats, so that
   * finishing one booking can't deadlock with another that is taking over its
   * expired hold.
   */
  private async lockHeldSeats(manager: EntityManager, bookingId: string) {
    const held = await manager
      .createQueryBuilder(TicketEntity, 'ticket')
      .where('ticket.bookingId = :bookingId', { bookingId })
      .andWhere("ticket.status = 'HELD'")
      .orderBy('ticket.id')
      .setLock('pessimistic_write')
      .getMany();
    return held.map(({ id }) => id);
  }
}
