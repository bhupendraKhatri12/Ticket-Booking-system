import { Controller, Get, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Tier } from './domain/tier.js';
import { TicketsService } from './tickets.service.js';

@ApiTags('Tickets')
@Controller({ path: 'tickets', version: '1' })
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @ApiOkResponse({ type: [Tier], description: 'Wrapped in { tiers }' })
  @Get()
  @HttpCode(HttpStatus.OK)
  async findAll(): Promise<{ tiers: Tier[] }> {
    return { tiers: await this.ticketsService.findTiersWithSeats() };
  }
}
