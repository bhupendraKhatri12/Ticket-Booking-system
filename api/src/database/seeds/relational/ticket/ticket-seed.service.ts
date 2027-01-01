import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { TicketEntity } from '../../../../tickets/infrastructure/persistence/relational/entities/ticket.entity.js';
import { TierEntity } from '../../../../tickets/infrastructure/persistence/relational/entities/tier.entity.js';

// Prices come from the requirements. The hall is a demo layout: rows A to L from
// front to back, each with seats 1 to 20.
const TIERS = [
  { code: 'FRONT_ROW', name: 'Front Row', priceCents: 5000, sortOrder: 1 },
  { code: 'VIP', name: 'VIP', priceCents: 10000, sortOrder: 2 },
  { code: 'GA', name: 'General Admission', priceCents: 1000, sortOrder: 3 },
];
const ROWS = 'ABCDEFGHIJKL';
const SEATS_PER_ROW = 20;

const tierOf = (row: string) =>
  row === 'A' ? 'FRONT_ROW' : row === 'B' ? 'VIP' : 'GA';

@Injectable()
export class TicketSeedService {
  constructor(
    @InjectRepository(TierEntity)
    private readonly tierRepository: Repository<TierEntity>,
    @InjectRepository(TicketEntity)
    private readonly ticketRepository: Repository<TicketEntity>,
  ) {}

  async run(): Promise<void> {
    await this.tierRepository
      .createQueryBuilder()
      .insert()
      .values(TIERS)
      .orIgnore()
      .execute();

    if ((await this.ticketRepository.count()) > 0) {
      return;
    }

    await this.ticketRepository
      .createQueryBuilder()
      .insert()
      .values(
        [...ROWS].flatMap((seatRow) =>
          Array.from({ length: SEATS_PER_ROW }, (_, i) => ({
            seatRow,
            seatNumber: i + 1,
            tier: { code: tierOf(seatRow) },
          })),
        ),
      )
      .updateEntity(false)
      .execute();
  }
}
