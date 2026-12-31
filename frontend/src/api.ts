export type TierCode = 'VIP' | 'FRONT_ROW' | 'GA'
export type PaymentOutcome = 'success' | 'failure'

export interface Tier {
  code: TierCode
  name: string
  priceCents: number
  total: number
  availableTickets: string[]
}

export interface BookingRequest {
  userId: string
  items: { tier: TierCode; quantity: number }[]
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

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function fetchTiers(): Promise<Tier[]> {
  const { tiers } = await request<{ tiers: Tier[] }>('/api/tickets')
  return tiers
}

export function createBooking(booking: BookingRequest, idempotencyKey: string): Promise<Booking> {
  return request('/api/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(booking),
  })
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new ApiError(response.status, body?.message ?? 'Something went wrong.', body?.code)
  }
  return body as T
}
