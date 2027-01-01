import { Controller, Get, Header, HttpCode, HttpStatus } from '@nestjs/common';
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
  // A CDN may serve one copy to everyone for a second; browsers always ask again.
  // Booking checks the real data, so a slightly old map can't oversell.
  @Header('Cache-Control', 'public, max-age=0, s-maxage=1')
  async findAll(): Promise<{ tiers: Tier[] }> {
    return { tiers: await this.ticketsService.findTiersWithSeats() };
  }
}
