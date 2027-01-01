import { Injectable } from '@nestjs/common';
import { SeatLockRepository } from '../reservations/infrastructure/persistence/seat-lock.repository.js';
import type { Tier } from './domain/tier.js';
import { TicketRepository } from './infrastructure/persistence/ticket.repository.js';

@Injectable()
export class TicketsService {
  private pending?: Promise<Tier[]>;

  constructor(
    private readonly ticketRepository: TicketRepository,
    private readonly seatLockRepository: SeatLockRepository,
  ) {}

  /**
   * Every seat, from the front of the hall to the back. A snapshot for display
   * only: it can be out of date by the time the user books, so the booking step
   * always checks again under a lock.
   *
   * Requests that arrive while one is being read share its answer, so a crowd
   * costs one database read at a time instead of one each.
   */
  findTiersWithSeats(): Promise<Tier[]> {
    this.pending ??= this.readTiersWithSeats().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async readTiersWithSeats(): Promise<Tier[]> {
    const tiers = await this.ticketRepository.findTiersWithSeats();
    const seats = tiers.flatMap((tier) => tier.seats);
    const locked = new Set(
      await this.seatLockRepository.findLockedByOthers(
        seats.map(({ label }) => label),
      ),
    );
    for (const seat of seats) {
      seat.available &&= !locked.has(seat.label);
    }
    return tiers;
  }
}
