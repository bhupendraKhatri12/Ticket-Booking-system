import { Module } from '@nestjs/common';
import { DatabaseBreaker } from './database-breaker.js';

@Module({
  providers: [DatabaseBreaker],
  exports: [DatabaseBreaker],
})
export class DatabaseBreakerModule {}
