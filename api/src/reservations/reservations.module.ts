import { Module } from '@nestjs/common';
import { ReservationsController } from './reservations.controller.js';
import { ReservationsService } from './reservations.service.js';
import { SeatLocksService } from './seat-locks.service.js';

@Module({
  controllers: [ReservationsController],
  providers: [ReservationsService, SeatLocksService],
  exports: [SeatLocksService],
})
export class ReservationsModule {}
