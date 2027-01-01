import { Seat } from '../../../../domain/seat.js';
import { Ticket } from '../../../../domain/ticket.js';
import { Tier } from '../../../../domain/tier.js';
import type { TicketEntity } from '../entities/ticket.entity.js';

/** One seat joined with its tier, as the seat list query returns it. */
export interface SeatRow {
  code: string;
  name: string;
  priceCents: number;
  label: string;
  row: string;
  number: number;
  available: boolean;
}

export class TicketMapper {
  static toDomain(raw: TicketEntity, available: boolean): Ticket {
    const domainEntity = new Ticket();
    domainEntity.label = raw.label;
    domainEntity.priceCents = raw.tier.priceCents;
    domainEntity.available = available;
    return domainEntity;
  }

  static toSeat(raw: SeatRow): Seat {
    const domainEntity = new Seat();
    domainEntity.label = raw.label;
    domainEntity.row = raw.row;
    domainEntity.number = raw.number;
    domainEntity.available = raw.available;
    return domainEntity;
  }

  static toTier(raw: SeatRow): Tier {
    const domainEntity = new Tier();
    domainEntity.code = raw.code;
    domainEntity.name = raw.name;
    domainEntity.priceCents = raw.priceCents;
    domainEntity.seats = [];
    return domainEntity;
  }
}
