import { createBookingSchema } from './create-booking.schema.js';

const request = (items: unknown) => ({ userId: 'user-1', items });

describe('createBookingSchema', () => {
  it('sorts tiers, so the same order always looks the same', () => {
    const vip = { tier: 'VIP', quantity: 1 };
    const ga = { tier: 'GA', quantity: 2 };

    expect(createBookingSchema.parse(request([vip, ga]))).toEqual(
      createBookingSchema.parse(request([ga, vip])),
    );
  });

  it.each([
    ['no tickets', []],
    ['a quantity of zero', [{ tier: 'VIP', quantity: 0 }]],
    ['a fractional quantity', [{ tier: 'VIP', quantity: 1.5 }]],
    ['too many tickets', [{ tier: 'VIP', quantity: 11 }]],
    ['an unknown tier', [{ tier: 'BALCONY', quantity: 1 }]],
    [
      'the same tier twice',
      [
        { tier: 'VIP', quantity: 1 },
        { tier: 'VIP', quantity: 1 },
      ],
    ],
  ])('rejects %s', (_name, items) => {
    expect(createBookingSchema.safeParse(request(items)).success).toBe(false);
  });
});
