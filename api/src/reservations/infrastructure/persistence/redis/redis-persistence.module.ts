import { Module } from '@nestjs/common';
import { SeatLockRepository } from '../seat-lock.repository.js';
import { SeatLockRedisRepository } from './repositories/seat-lock.repository.js';

@Module({
  providers: [
    { provide: SeatLockRepository, useClass: SeatLockRedisRepository },
  ],
  exports: [SeatLockRepository],
})
export class RedisSeatLockPersistenceModule {}
