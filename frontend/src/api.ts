export type PaymentOutcome = 'success' | 'failure'

export interface Seat {
  /** Row and number together, for example B7. */
  label: string
  row: string
  number: number
  available: boolean
}

export interface Tier {
  code: string
  name: string
  priceCents: number
  seats: Seat[]
}

export interface SeatMap {
  tiers: Tier[]
  /** The server can't reach its database, and this is what it last knew. */
  isStale: boolean
}

/** The first message of a live connection has every tier, later ones only the changed seats. */
export type SeatUpdate =
  | (SeatMap & { seats?: undefined })
  | { tiers?: undefined; seats: Pick<Seat, 'label' | 'available'>[]; isStale: boolean }

export interface BookingRequest {
  userId: string
  seats: string[]
  reservationId?: string
  paymentOutcome: PaymentOutcome
}

export interface Booking {
  id: string
  totalCents: number
  tickets: string[]
  createdAt: string
}

/** The server answered, and the answer was no. */
export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  /** The seats someone else took, when that is why a booking failed. */
  readonly takenSeats: string[]

  constructor(status: number, message: string, code?: string, takenSeats: string[] = []) {
    super(message)
    this.status = status
    this.code = code
    this.takenSeats = takenSeats
  }
}

export function fetchSeatMap(): Promise<SeatMap> {
  return request('/api/v1/tickets')
}

/** Calls back with every change to the seats. The browser reconnects by itself. */
export function watchSeatMap(onUpdate: (update: SeatUpdate) => void): EventSource {
  const source = new EventSource('/api/v1/tickets/live')
  source.onmessage = ({ data }) => onUpdate(JSON.parse(data))
  return source
}

/** Seconds left to pay, or null if the server can't hold seats at the moment. */
export function reserveSeats(id: string, seats: string[]): Promise<{ secondsLeft: number | null }> {
  return request(`/api/v1/reservations/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seats }),
  })
}

export function cancelReservation(id: string, seats: string[]): Promise<void> {
  return request(`/api/v1/reservations/${id}?seats=${seats.join(',')}`, { method: 'DELETE' })
}

export function createBooking(booking: BookingRequest, idempotencyKey: string): Promise<Booking> {
  return request('/api/v1/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(booking),
  })
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new ApiError(
      response.status,
      body?.message ?? 'Something went wrong.',
      body?.code,
      body?.seats,
    )
  }
  return body as T
}
