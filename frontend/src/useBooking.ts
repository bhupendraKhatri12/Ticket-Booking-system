import { useRef, useState } from 'react'
import { ApiError, createBooking, type Booking, type BookingRequest } from './api'

export type BookingResult =
  | { kind: 'confirmed'; booking: Booking }
  | { kind: 'failed'; message: string }

const UNKNOWN_OUTCOME =
  'We couldn’t tell whether your booking went through. Book again to check: you won’t be charged twice.'

export function useBooking() {
  const [isBooking, setIsBooking] = useState(false)
  const [result, setResult] = useState<BookingResult>()
  const attempt = useRef<{ key: string; order: string }>(undefined)

  async function book(request: BookingRequest): Promise<BookingResult> {
    // Retrying the same order after an unclear outcome reuses its key, so the
    // server returns the first booking instead of making a second one.
    const order = JSON.stringify(request)
    if (attempt.current?.order !== order) {
      attempt.current = { key: crypto.randomUUID(), order }
    }

    setIsBooking(true)
    setResult(undefined)
    let outcome: BookingResult
    try {
      const booking = await createBooking(request, attempt.current.key)
      attempt.current = undefined
      outcome = { kind: 'confirmed', booking }
    } catch (error) {
      const isFinal =
        error instanceof ApiError && error.status < 500 && error.code !== 'BOOKING_IN_PROGRESS'
      if (isFinal) {
        attempt.current = undefined
      }
      const isUnknown = !(error instanceof ApiError) || error.status >= 500
      outcome = { kind: 'failed', message: isUnknown ? UNKNOWN_OUTCOME : error.message }
    }
    setResult(outcome)
    setIsBooking(false)
    return outcome
  }

  return { book, isBooking, result }
}
