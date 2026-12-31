import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { IS_AVAILABLE_SQL } from '../database/schema.js';
import {
  missingFrom,
  seatsTaken,
  unknownSeats,
} from '../tickets/seat-errors.js';
import { SeatLocksService } from './seat-locks.service.js';

export interface Reservation {
  id: string;
  seats: string[];
  /**
   * Time left to pay. Sent as a duration, so a wrong clock on the buyer's device
   * doesn't matter. Null if the seats couldn't be reserved because Redis is down:
   * the buyer can still pay, but someone else may be faster.
   */
  secondsLeft: number | null;
}

@Injectable()
export class ReservationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly locks: SeatLocksService,
  ) {}

  /**
   * Keeps the seats for one buyer while they pay.
   *
   * The lock comes first, and only then the check that the seats aren't sold.
   * The other way round, a seat could be sold right after the check, and we
   * would reserve a seat that is already gone.
   */
  async reserve(id: string, seats: string[]): Promise<Reservation> {
    const { taken, secondsLeft } = await this.locks.lock(id, seats);
    if (taken.length > 0) {
      throw seatsTaken(taken);
    }
    try {
      await this.checkUnsold(seats);
    } catch (error) {
      await this.locks.unlock(id, seats);
      throw error;
    }
    return { id, seats, secondsLeft };
  }

  async cancel(id: string, seats: string[]): Promise<void> {
    await this.locks.unlock(id, seats);
  }

  private async checkUnsold(seats: string[]) {
    const { rows } = await this.db.query<{ label: string; unsold: boolean }>(
      `SELECT label, ${IS_AVAILABLE_SQL} AS unsold
       FROM tickets WHERE label = ANY($1)`,
      [seats],
    );
    const unknown = missingFrom(rows, seats);
    if (unknown.length > 0) {
      throw unknownSeats(unknown);
    }
    const sold = missingFrom(
      rows.filter(({ unsold }) => unsold),
      seats,
    );
    if (sold.length > 0) {
      throw seatsTaken(sold);
    }
  }
}
