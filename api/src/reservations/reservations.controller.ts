import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Reservation } from './domain/reservation.js';
import { CancelReservationDto } from './dto/cancel-reservation.dto.js';
import { ReserveSeatsDto } from './dto/reserve-seats.dto.js';
import { ReservationsService } from './reservations.service.js';

/**
 * The buyer's page makes up the reservation id. If our reply gets lost, it can
 * send the same request again and get its own reservation back, instead of being
 * told that its seats are taken.
 */
@ApiTags('Reservations')
@Controller({ path: 'reservations', version: '1' })
export class ReservationsController {
  constructor(private readonly reservationsService: ReservationsService) {}

  @ApiOkResponse({ type: Reservation })
  @Put(':id')
  @HttpCode(HttpStatus.OK)
  reserve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() reserveSeatsDto: ReserveSeatsDto,
  ): Promise<Reservation> {
    return this.reservationsService.reserve(id, reserveSeatsDto.seats);
  }

  @ApiNoContentResponse()
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CancelReservationDto,
  ): Promise<void> {
    return this.reservationsService.cancel(id, query.seats);
  }
}
