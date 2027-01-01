import { ApiProperty } from '@nestjs/swagger';

export type BookingStatus =
  'PENDING' | 'CONFIRMED' | 'PAYMENT_FAILED' | 'EXPIRED';

export class Booking {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ type: String })
  userId: string;

  @ApiProperty({ type: String, example: 'CONFIRMED' })
  status: BookingStatus;

  @ApiProperty({ type: Number, example: 20000 })
  totalCents: number;

  /** Labels of the booked seats, such as B7. Empty unless the booking is confirmed. */
  @ApiProperty({ type: [String] })
  tickets: string[];

  @ApiProperty({ type: Date })
  createdAt: Date;
}
