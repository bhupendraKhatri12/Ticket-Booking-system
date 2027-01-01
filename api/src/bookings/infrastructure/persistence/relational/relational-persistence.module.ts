import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DatabaseBreakerModule } from '../../../../database/database-breaker.module.js';
import { DatabaseBreaker } from '../../../../database/database-breaker.js';
import { BookingRepository } from '../booking.repository.js';
import { BookingEntity } from './entities/booking.entity.js';
import { BookingsRelationalRepository } from './repositories/booking.repository.js';

@Module({
  imports: [TypeOrmModule.forFeature([BookingEntity]), DatabaseBreakerModule],
  providers: [
    BookingsRelationalRepository,
    {
      provide: BookingRepository,
      inject: [DatabaseBreaker, BookingsRelationalRepository],
      useFactory: (
        breaker: DatabaseBreaker,
        repository: BookingsRelationalRepository,
      ): BookingRepository =>
        // By then the buyer may have paid, so don't give up without trying.
        breaker.protect(repository, ['confirm', 'release', 'findById']),
    },
  ],
  exports: [BookingRepository],
})
export class RelationalBookingPersistenceModule {}
