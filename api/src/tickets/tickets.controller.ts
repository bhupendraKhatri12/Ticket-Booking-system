import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Sse,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map, type Observable } from 'rxjs';
import { SeatMap, type SeatUpdate } from './domain/seat-map.js';
import { TicketsService } from './tickets.service.js';

@ApiTags('Tickets')
@Controller({ path: 'tickets', version: '1' })
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @ApiOkResponse({ type: SeatMap })
  @Get()
  @HttpCode(HttpStatus.OK)
  // A CDN may serve one copy to everyone for a second; browsers always ask again.
  // Booking checks the real data, so a slightly old map can't oversell.
  @Header('Cache-Control', 'public, max-age=0, s-maxage=1')
  findAll(): Promise<SeatMap> {
    return this.ticketsService.findSeatMap();
  }

  @ApiOperation({
    summary: 'Server-sent events: the whole seat map, then every change',
  })
  @Sse('live')
  watch(): Observable<{ data: SeatUpdate }> {
    return this.ticketsService.watchSeatMap().pipe(map((data) => ({ data })));
  }
}
