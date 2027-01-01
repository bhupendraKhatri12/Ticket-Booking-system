import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TicketRepository } from '../ticket.repository.js';
import { TicketEntity } from './entities/ticket.entity.js';
import { TierEntity } from './entities/tier.entity.js';
import { TicketsRelationalRepository } from './repositories/ticket.repository.js';

@Module({
  imports: [TypeOrmModule.forFeature([TicketEntity, TierEntity])],
  providers: [
    { provide: TicketRepository, useClass: TicketsRelationalRepository },
  ],
  exports: [TicketRepository],
})
export class RelationalTicketPersistenceModule {}
