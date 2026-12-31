import { createBookingSchema } from './create-booking.schema.js';

const request = (seats: unknown) => ({ userId: 'user-1', seats });

describe('createBookingSchema', () => {
  it('sorts seats, so the same order always looks the same', () => {
    expect(createBookingSchema.parse(request(['B7', 'A12']))).toEqual(
      createBookingSchema.parse(request(['A12', 'B7'])),
    );
  });

  it('rejects a reservation id that is not a UUID', () => {
    const withId = { ...request(['B7']), reservationId: 'mine' };
    expect(createBookingSchema.safeParse(withId).success).toBe(false);
  });

  it.each([
    ['no seats', []],
    ['a seat without a row', ['7']],
    ['a seat without a number', ['B']],
    ['seat number zero', ['B0']],
    ['the same seat twice', ['B7', 'B7']],
    ['too many seats', Array.from({ length: 11 }, (_, i) => `C${i + 1}`)],
  ])('rejects %s', (_name, seats) => {
    expect(createBookingSchema.safeParse(request(seats)).success).toBe(false);
  });
});
