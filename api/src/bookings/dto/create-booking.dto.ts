import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsString, IsUUID, Length, ValidateIf } from 'class-validator';
import { IsSeatList } from '../../tickets/dto/seats.decorator.js';

export class CreateBookingDto {
  @ApiProperty({ type: String, example: 'user-1' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 100)
  userId: string;

  @IsSeatList()
  seats: string[];

  /**
   * The buyer's own reservation of these seats. Without it, seats can still be
   * bought as long as nobody has reserved them.
   */
  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @ValidateIf((dto: CreateBookingDto) => dto.reservationId !== undefined)
  @IsUUID()
  reservationId?: string;

  /** Payment is simulated, so the caller chooses how it turns out. */
  @ApiPropertyOptional({ enum: ['success', 'failure'], default: 'success' })
  @IsIn(['success', 'failure'])
  paymentOutcome: 'success' | 'failure' = 'success';
}
