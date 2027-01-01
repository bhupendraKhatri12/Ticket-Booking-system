import { ApiProperty } from '@nestjs/swagger';
import { Seat } from './seat.js';

export class Tier {
  @ApiProperty({ type: String, example: 'VIP' })
  code: string;

  @ApiProperty({ type: String, example: 'VIP' })
  name: string;

  @ApiProperty({ type: Number, example: 10000 })
  priceCents: number;

  @ApiProperty({ type: () => [Seat] })
  seats: Seat[];
}
