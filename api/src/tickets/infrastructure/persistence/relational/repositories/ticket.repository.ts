import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, type SelectQueryBuilder } from 'typeorm';
import type { Ticket } from '../../../../domain/ticket.js';
import type { Tier } from '../../../../domain/tier.js';
import type { TicketRepository } from '../../ticket.repository.js';
import { TicketEntity } from '../entities/ticket.entity.js';
import { isAvailable } from '../is-available.js';
import { TicketMapper, type SeatRow } from '../mappers/ticket.mapper.js';

@Injectable()
export class TicketsRelationalRepository implements TicketRepository {
  constructor(
    @InjectRepository(TicketEntity)
    private readonly ticketsRepository: Repository<TicketEntity>,
  ) {}

  // Plain rows instead of entities: this runs for every visitor every few
  // seconds, and building 240 objects with their relations is too slow.
  async findTiersWithSeats(): Promise<Tier[]> {
    const rows = await this.ticketsRepository
      .createQueryBuilder('ticket')
      .innerJoin('ticket.tier', 'tier')
      .select('tier.code', 'code')
      .addSelect('tier.name', 'name')
      .addSelect('tier.priceCents', 'priceCents')
      .addSelect('ticket.label', 'label')
      .addSelect('ticket.seatRow', 'row')
      .addSelect('ticket.seatNumber', 'number')
      .addSelect(isAvailable('ticket'), 'available')
      .orderBy('tier.sortOrder')
      .addOrderBy('ticket.seatRow')
      .addOrderBy('ticket.seatNumber')
      .getRawMany<SeatRow>();

    const tiers = new Map<string, Tier>();
    for (const row of rows) {
      let tier = tiers.get(row.code);
      if (!tier) {
        tier = TicketMapper.toTier(row);
        tiers.set(tier.code, tier);
      }
      tier.seats.push(TicketMapper.toSeat(row));
    }
    return [...tiers.values()];
  }

  async findByLabels(labels: Ticket['label'][]): Promise<Ticket[]> {
    const rows = await this.findWithAvailability(
      this.withTier().where('ticket.label IN (:...labels)', { labels }),
    );
    return rows.map(({ entity, available }) =>
      TicketMapper.toDomain(entity, available),
    );
  }

  private withTier() {
    return this.ticketsRepository
      .createQueryBuilder('ticket')
      .innerJoinAndSelect('ticket.tier', 'tier');
  }

  /** The database's clock decides whether a hold has run out. */
  private async findWithAvailability(query: SelectQueryBuilder<TicketEntity>) {
    const { entities, raw } = await query
      .addSelect(isAvailable('ticket'), 'available')
      .getRawAndEntities<{ ticket_id: number; available: boolean }>();
    const available = new Map(raw.map((row) => [row.ticket_id, row.available]));
    return entities.map((entity) => ({
      entity,
      available: available.get(entity.id) === true,
    }));
  }
}
