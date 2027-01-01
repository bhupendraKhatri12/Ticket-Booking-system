import { Module } from '@nestjs/common';
import { RedisSeatLockPersistenceModule } from '../reservations/infrastructure/persistence/redis/redis-persistence.module.js';
import { RedisSeatEventsModule } from '../tickets/infrastructure/events/redis/redis-seat-events.module.js';
import { RelationalTicketPersistenceModule } from '../tickets/infrastructure/persistence/relational/relational-persistence.module.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';
import { SimulatedPaymentModule } from './infrastructure/payment/simulated/simulated-payment.module.js';
import { RelationalBookingPersistenceModule } from './infrastructure/persistence/relational/relational-persistence.module.js';

@Module({
  imports: [
    RelationalBookingPersistenceModule,
    RelationalTicketPersistenceModule,
    RedisSeatLockPersistenceModule,
    SimulatedPaymentModule,
    RedisSeatEventsModule,
  ],
  controllers: [BookingsController],
  providers: [BookingsService],
  exports: [BookingsService, RelationalBookingPersistenceModule],
})
export class BookingsModule {}
