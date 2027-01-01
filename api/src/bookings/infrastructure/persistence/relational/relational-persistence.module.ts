import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookingRepository } from '../booking.repository.js';
import { BookingEntity } from './entities/booking.entity.js';
import { BookingsRelationalRepository } from './repositories/booking.repository.js';

@Module({
  imports: [TypeOrmModule.forFeature([BookingEntity])],
  providers: [
    { provide: BookingRepository, useClass: BookingsRelationalRepository },
  ],
  exports: [BookingRepository],
})
export class RelationalBookingPersistenceModule {}
