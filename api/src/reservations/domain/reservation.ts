import { ApiProperty } from '@nestjs/swagger';

export class Reservation {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ type: [String], example: ['B7', 'B8'] })
  seats: string[];

  /**
   * Time left to pay. Sent as a duration, so a wrong clock on the buyer's device
   * doesn't matter. Null if the seats couldn't be reserved because Redis is down:
   * the buyer can still pay, but someone else may be faster.
   */
  @ApiProperty({ type: Number, nullable: true, example: 600 })
  secondsLeft: number | null;
}
