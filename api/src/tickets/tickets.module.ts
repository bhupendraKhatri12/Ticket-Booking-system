import { Module } from '@nestjs/common';
import { ReservationsModule } from '../reservations/reservations.module.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';

@Module({
  imports: [ReservationsModule],
  controllers: [TicketsController],
  providers: [TicketsService],
})
export class TicketsModule {}
