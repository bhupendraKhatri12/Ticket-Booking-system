import { ValidationPipe } from '@nestjs/common';
import validationOptions from '../../utils/validation-options.js';
import { CreateBookingDto } from './create-booking.dto.js';

const pipe = new ValidationPipe(validationOptions);
const parse = (body: object): Promise<CreateBookingDto> =>
  pipe.transform(body, { type: 'body', metatype: CreateBookingDto });
const request = (seats: unknown) => ({ userId: 'user-1', seats });

describe('CreateBookingDto', () => {
  it('should sort seats, so the same order always looks the same', async () => {
    expect(await parse(request(['B7', 'A12']))).toEqual(
      await parse(request(['A12', 'B7'])),
    );
  });

  it('should reject a reservation id that is not a UUID', async () => {
    await expect(
      parse({ ...request(['B7']), reservationId: 'mine' }),
    ).rejects.toThrow();
  });

  it.each([
    ['no seats', []],
    ['a seat without a row', ['7']],
    ['a seat without a number', ['B']],
    ['seat number zero', ['B0']],
    ['the same seat twice', ['B7', 'B7']],
    ['too many seats', Array.from({ length: 11 }, (_, i) => `C${i + 1}`)],
  ])('should reject %s', async (_name, seats) => {
    await expect(parse(request(seats))).rejects.toThrow();
  });
});
