import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatabaseBreakerModule } from '../../../../database/database-breaker.module.js';
import { DatabaseBreaker } from '../../../../database/database-breaker.js';
import { TicketRepository } from '../ticket.repository.js';
import { TicketEntity } from './entities/ticket.entity.js';
import { TierEntity } from './entities/tier.entity.js';
import { TicketsRelationalRepository } from './repositories/ticket.repository.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([TicketEntity, TierEntity]),
    DatabaseBreakerModule,
  ],
  providers: [
    TicketsRelationalRepository,
    {
      provide: TicketRepository,
      inject: [DatabaseBreaker, TicketsRelationalRepository],
      useFactory: (
        breaker: DatabaseBreaker,
        repository: TicketsRelationalRepository,
      ): TicketRepository => breaker.protect(repository),
    },
  ],
  exports: [TicketRepository],
})
export class RelationalTicketPersistenceModule {}
