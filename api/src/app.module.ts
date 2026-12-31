import { Module } from '@nestjs/common';
import { BookingsModule } from './bookings/bookings.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthController } from './health.controller.js';
import { ReservationsModule } from './reservations/reservations.module.js';
import { TicketsModule } from './tickets/tickets.module.js';

@Module({
  imports: [DatabaseModule, ReservationsModule, TicketsModule, BookingsModule],
  controllers: [HealthController],
})
export class AppModule {}
