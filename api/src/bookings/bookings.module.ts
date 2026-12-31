import { Module } from '@nestjs/common';
import { ReservationsModule } from '../reservations/reservations.module.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';
import { PaymentService } from './payment.service.js';

@Module({
  imports: [ReservationsModule],
  controllers: [BookingsController],
  providers: [BookingsService, PaymentService],
})
export class BookingsModule {}
