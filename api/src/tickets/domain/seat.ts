import { ApiProperty } from '@nestjs/swagger';

export class Seat {
  /** Row and number together, for example B7. */
  @ApiProperty({ type: String, example: 'B7' })
  label: string;

  @ApiProperty({ type: String, example: 'B' })
  row: string;

  @ApiProperty({ type: Number, example: 7 })
  number: number;

  /** Whether the seat can be booked right now: not sold, and not reserved. */
  @ApiProperty({ type: Boolean })
  available: boolean;
}
