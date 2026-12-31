import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { IS_AVAILABLE_SQL } from '../database/schema.js';

export interface TierAvailability {
  code: string;
  name: string;
  priceCents: number;
  total: number;
  /** Labels of the tickets that can be booked right now. */
  availableTickets: string[];
}

@Injectable()
export class TicketsService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * A snapshot for display only. It can be out of date by the time the user
   * books, so the booking step always checks again under a lock.
   */
  async listAvailability(): Promise<TierAvailability[]> {
    const { rows } = await this.db.query<TierAvailability>(`
      SELECT tiers.code,
             tiers.name,
             tiers.price_cents AS "priceCents",
             count(tickets.id)::int AS total,
             coalesce(
               array_agg(tickets.label ORDER BY tickets.id)
                 FILTER (WHERE ${IS_AVAILABLE_SQL}),
               '{}'
             ) AS "availableTickets"
      FROM tiers
      LEFT JOIN tickets ON tickets.tier = tiers.code
      GROUP BY tiers.code
      ORDER BY tiers.sort_order
    `);
    return rows;
  }
}
