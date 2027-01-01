import { NestFactory } from '@nestjs/core';
import { SeedModule } from './seed.module.js';
import { TicketSeedService } from './ticket/ticket-seed.service.js';

const app = await NestFactory.create(SeedModule);
await app.get(TicketSeedService).run();
await app.close();
