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
export const formatTicketCount = (count: number) => `${count} ${count === 1 ? 'ticket' : 'tickets'}`
