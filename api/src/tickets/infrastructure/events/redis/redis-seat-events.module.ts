import { Module } from '@nestjs/common';
import { SeatEvents } from '../seat-events.js';
import { RedisSeatEvents } from './seat-events.js';

@Module({
  providers: [{ provide: SeatEvents, useClass: RedisSeatEvents }],
  exports: [SeatEvents],
})
export class RedisSeatEventsModule {}
