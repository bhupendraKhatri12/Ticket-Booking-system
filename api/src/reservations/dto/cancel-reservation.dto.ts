import { IsSeatList } from '../../tickets/dto/seats.decorator.js';

/** The same seats in a URL, for example ?seats=B7,B8. */
export class CancelReservationDto {
  @IsSeatList()
  seats: string[];
}
