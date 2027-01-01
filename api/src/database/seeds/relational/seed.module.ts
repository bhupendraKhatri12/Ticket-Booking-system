import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import appConfig from '../../../config/app.config.js';
import databaseConfig from '../../config/database.config.js';
import { TypeOrmConfigService } from '../../typeorm-config.service.js';
import { TicketSeedModule } from './ticket/ticket-seed.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, databaseConfig],
      envFilePath: ['.env'],
    }),
    TypeOrmModule.forRootAsync({ useClass: TypeOrmConfigService }),
    TicketSeedModule,
  ],
})
export class SeedModule {}
