import { Seat } from '../../../../domain/seat.js';
import { Ticket } from '../../../../domain/ticket.js';
import { Tier } from '../../../../domain/tier.js';
import type { TicketEntity } from '../entities/ticket.entity.js';
import type { TierEntity } from '../entities/tier.entity.js';

export class TicketMapper {
  static toDomain(raw: TicketEntity, available: boolean): Ticket {
    const domainEntity = new Ticket();
    domainEntity.label = raw.label;
    domainEntity.priceCents = raw.tier.priceCents;
    domainEntity.available = available;
    return domainEntity;
  }

  static toSeat(raw: TicketEntity, available: boolean): Seat {
    const domainEntity = new Seat();
    domainEntity.label = raw.label;
    domainEntity.row = raw.seatRow;
    domainEntity.number = raw.seatNumber;
    domainEntity.available = available;
    return domainEntity;
  }

  static toTier(raw: TierEntity): Tier {
    const domainEntity = new Tier();
    domainEntity.code = raw.code;
    domainEntity.name = raw.name;
    domainEntity.priceCents = raw.priceCents;
    domainEntity.seats = [];
    return domainEntity;
  }
}
