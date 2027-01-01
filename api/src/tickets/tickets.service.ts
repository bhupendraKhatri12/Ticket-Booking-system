import { Injectable } from '@nestjs/common';
import { SeatLockRepository } from '../reservations/infrastructure/persistence/seat-lock.repository.js';
import type { Tier } from './domain/tier.js';
import { TicketRepository } from './infrastructure/persistence/ticket.repository.js';

@Injectable()
export class TicketsService {
  constructor(
    private readonly ticketRepository: TicketRepository,
    private readonly seatLockRepository: SeatLockRepository,
  ) {}

  /**
   * Every seat, from the front of the hall to the back. A snapshot for display
   * only: it can be out of date by the time the user books, so the booking step
   * always checks again under a lock.
   */
  async findTiersWithSeats(): Promise<Tier[]> {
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
