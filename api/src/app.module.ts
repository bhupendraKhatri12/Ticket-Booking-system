import { Module } from '@nestjs/common';
import { BookingsModule } from './bookings/bookings.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthController } from './health.controller.js';
import { TicketsModule } from './tickets/tickets.module.js';

@Module({
  imports: [DatabaseModule, TicketsModule, BookingsModule],
  controllers: [HealthController],
})
export class AppModule {}
