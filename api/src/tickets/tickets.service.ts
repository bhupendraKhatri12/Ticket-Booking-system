import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { IS_AVAILABLE_SQL } from '../database/schema.js';

export interface Seat {
  /** Row and number together, for example B7. */
  label: string;
  row: string;
  number: number;
  /** Whether the seat can be booked right now. */
  available: boolean;
}

export interface TierSeats {
  code: string;
  name: string;
  priceCents: number;
  seats: Seat[];
}

@Injectable()
export class TicketsService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * Every seat, from the front of the hall to the back. A snapshot for display
   * only: it can be out of date by the time the user books, so the booking step
   * always checks again under a lock.
   */
  async listSeats(): Promise<TierSeats[]> {
    const { rows } = await this.db.query<TierSeats>(`
      SELECT tiers.code,
             tiers.name,
             tiers.price_cents AS "priceCents",
             json_agg(
               json_build_object(
                 'label', tickets.label,
                 'row', tickets.seat_row,
                 'number', tickets.seat_number,
                 'available', ${IS_AVAILABLE_SQL}
               )
               ORDER BY tickets.seat_row, tickets.seat_number
             ) AS seats
      FROM tiers
      JOIN tickets ON tickets.tier = tiers.code
      GROUP BY tiers.code
      ORDER BY tiers.sort_order
    `);
    return rows;
  }
}
