import { Module } from '@nestjs/common';
import { RedisSeatLockPersistenceModule } from '../reservations/infrastructure/persistence/redis/redis-persistence.module.js';
import { RelationalTicketPersistenceModule } from './infrastructure/persistence/relational/relational-persistence.module.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';

@Module({
  imports: [RelationalTicketPersistenceModule, RedisSeatLockPersistenceModule],
  controllers: [TicketsController],
  providers: [TicketsService],
  exports: [TicketsService, RelationalTicketPersistenceModule],
})
export class TicketsModule {}
