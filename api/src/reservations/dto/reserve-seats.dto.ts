import { IsSeatList } from '../../tickets/dto/seats.decorator.js';

export class ReserveSeatsDto {
  @IsSeatList()
  seats: string[];
}
