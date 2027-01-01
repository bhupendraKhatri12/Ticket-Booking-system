import { Module } from '@nestjs/common';
import { RelationalTicketPersistenceModule } from '../tickets/infrastructure/persistence/relational/relational-persistence.module.js';
import { RedisSeatLockPersistenceModule } from './infrastructure/persistence/redis/redis-persistence.module.js';
import { ReservationsController } from './reservations.controller.js';
import { ReservationsService } from './reservations.service.js';

@Module({
  imports: [RedisSeatLockPersistenceModule, RelationalTicketPersistenceModule],
  controllers: [ReservationsController],
  providers: [ReservationsService],
  exports: [ReservationsService, RedisSeatLockPersistenceModule],
})
export class ReservationsModule {}
