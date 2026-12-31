import { BadRequestException, ConflictException } from '@nestjs/common';

export const missingFrom = (rows: { label: string }[], seats: string[]) => {
  const found = new Set(rows.map(({ label }) => label));
  return seats.filter((seat) => !found.has(seat));
};

/** Deliberately doesn't say whether the seats are sold or only reserved. */
export const seatsTaken = (seats: string[]) =>
  new ConflictException({
    code: 'SEATS_TAKEN',
    message:
      seats.length === 1
        ? `Seat ${seats[0]} can't be booked now. It has already been booked or purchased.`
        : `Seats ${seats.join(', ')} can't be booked now. They have already been booked or purchased.`,
    seats,
  });

export const unknownSeats = (seats: string[]) =>
  new BadRequestException({
    code: 'UNKNOWN_SEATS',
    message: `These seats don't exist: ${seats.join(', ')}.`,
  });
