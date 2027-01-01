import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  Matches,
} from 'class-validator';

export const MAX_SEATS_PER_BOOKING = 10;

/**
 * The seats of one order: row letter and seat number, for example B7. In a URL
 * they arrive as one string, for example B7,B8.
 */
export function IsSeatList() {
  return applyDecorators(
    ApiProperty({ type: [String], example: ['B7', 'B8'] }),
    // A fixed order means the same request always looks the same, which the
    // idempotency check relies on.
    Transform(({ value }: { value: unknown }) => {
      const seats = typeof value === 'string' ? value.split(',') : value;
      return Array.isArray(seats) ? seats.toSorted() : seats;
    }),
    IsArray(),
    ArrayMinSize(1),
    ArrayMaxSize(MAX_SEATS_PER_BOOKING),
    ArrayUnique({ message: 'Each seat can appear only once' }),
    Matches(/^[A-Z][1-9]\d?$/, { each: true, message: 'Seats look like B7' }),
  );
}
