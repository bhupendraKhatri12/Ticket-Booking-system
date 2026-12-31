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
import {
  reserveSeatsSchema,
  seatListSchema,
  type ReserveSeats,
} from './reservation.schema.js';
import { ReservationsService } from './reservations.service.js';

/**
 * The buyer's page makes up the reservation id. If our reply gets lost, it can
 * send the same request again and get its own reservation back, instead of being
 * told that its seats are taken.
 */
@Controller('reservations')
export class ReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  @Put(':id')
  reserve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: reserveSeatsSchema }) { seats }: ReserveSeats,
  ) {
    return this.reservations.reserve(id, seats);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('seats', { schema: seatListSchema }) seats: string[],
  ) {
    return this.reservations.cancel(id, seats);
  }
}
