// `undefined` means the visitor's own locale, so dates and numbers look familiar
// anywhere in the world. The currency is always US dollars.
const usd = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
})

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'full',
  timeStyle: 'short',
})

export const formatPrice = (cents: number) => usd.format(cents / 100)
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso))
export const formatSeatCount = (count: number) => `${count} ${count === 1 ? 'seat' : 'seats'}`

export const formatTimeLeft = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/** The same words as the API's SEATS_TAKEN error. */
export const formatTaken = (seats: string[]) =>
  seats.length === 1
    ? `Seat ${seats[0]} can’t be booked now. It has already been booked or purchased.`
    : `Seats ${seats.join(', ')} can’t be booked now. They have already been booked or purchased.`
