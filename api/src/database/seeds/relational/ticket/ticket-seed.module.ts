import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookingEntity } from '../../../../bookings/infrastructure/persistence/relational/entities/booking.entity.js';
import { TicketEntity } from '../../../../tickets/infrastructure/persistence/relational/entities/ticket.entity.js';
import { TierEntity } from '../../../../tickets/infrastructure/persistence/relational/entities/tier.entity.js';
import { TicketSeedService } from './ticket-seed.service.js';

@Module({
  // BookingEntity is not seeded, but tickets point to it.
  imports: [
    TypeOrmModule.forFeature([TierEntity, TicketEntity, BookingEntity]),
  ],
  providers: [TicketSeedService],
})
export class TicketSeedModule {}
