import { Injectable } from '@nestjs/common';
import { SeatEvents } from '../tickets/infrastructure/events/seat-events.js';
import { TicketRepository } from '../tickets/infrastructure/persistence/ticket.repository.js';
import {
  missingFrom,
  seatsTaken,
  unknownSeats,
} from '../tickets/seat-errors.js';
import type { Reservation } from './domain/reservation.js';
import { SeatLockRepository } from './infrastructure/persistence/seat-lock.repository.js';

@Injectable()
export class ReservationsService {
  constructor(
    private readonly ticketRepository: TicketRepository,
    private readonly seatLockRepository: SeatLockRepository,
    private readonly seatEvents: SeatEvents,
  ) {}

  /**
   * Keeps the seats for one buyer while they pay.
   *
   * The lock comes first, and only then the check that the seats aren't sold.
   * The other way round, a seat could be sold right after the check, and we
   * would reserve a seat that is already gone.
   */
  async reserve(id: string, seats: string[]): Promise<Reservation> {
    const { taken, secondsLeft } = await this.seatLockRepository.lock(
      id,
      seats,
    );
    if (taken.length > 0) {
      throw seatsTaken(taken);
    }
    try {
      await this.checkUnsold(seats);
    } catch (error) {
      await this.seatLockRepository.unlock(id, seats);
      throw error;
    }
    this.seatEvents.publish();
    return { id, seats, secondsLeft };
  }

  async cancel(id: string, seats: string[]): Promise<void> {
    await this.seatLockRepository.unlock(id, seats);
    this.seatEvents.publish();
  }

  private async checkUnsold(seats: string[]) {
    const tickets = await this.ticketRepository.findByLabels(seats);
    const unknown = missingFrom(tickets, seats);
    if (unknown.length > 0) {
      throw unknownSeats(unknown);
    }
    const sold = missingFrom(
      tickets.filter(({ available }) => available),
      seats,
    );
    if (sold.length > 0) {
      throw seatsTaken(sold);
    }
  }
}
