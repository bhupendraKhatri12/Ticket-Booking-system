import { useRef, useState } from 'react'
import { ApiError, createBooking, type Booking, type BookingRequest } from './api'
import { load, save } from './session'

export type BookingResult =
  | { kind: 'confirmed'; booking: Booking }
  | { kind: 'failed'; message: string; takenSeats: string[] }
  /** The booking may or may not have gone through. Sending it again tells us. */
  | { kind: 'unclear'; message: string }

const STORAGE_KEY = 'payment'

const UNKNOWN_OUTCOME =
  'We couldn’t tell whether your booking went through. Check again: you won’t be charged twice.'

interface Attempt {
  key: string
  request: BookingRequest
}

const isSame = (a: BookingRequest, b: BookingRequest) => JSON.stringify(a) === JSON.stringify(b)

export function useBooking() {
  // Left over if the page was refreshed before the answer to a payment came in.
  const [unfinished] = useState(() => load<Attempt>(STORAGE_KEY))
  const attempt = useRef(unfinished)
  const [result, setResult] = useState<BookingResult | undefined>(
    unfinished && { kind: 'unclear', message: UNKNOWN_OUTCOME },
  )

  function setAttempt(next: Attempt | undefined) {
    save(STORAGE_KEY, next)
    attempt.current = next
  }

  async function book(request: BookingRequest): Promise<BookingResult> {
    // Retrying the same order after an unclear outcome reuses its key, so the
    // server returns the first booking instead of making a second one.
    const { key } =
      attempt.current && isSame(attempt.current.request, request)
        ? attempt.current
        : { key: crypto.randomUUID() }
    setAttempt({ key, request })

    setResult(undefined)
    let outcome: BookingResult
    try {
      const booking = await createBooking(request, key)
      setAttempt(undefined)
      outcome = { kind: 'confirmed', booking }
    } catch (error) {
      const isFinal =
        error instanceof ApiError && error.status < 500 && error.code !== 'BOOKING_IN_PROGRESS'
      if (isFinal) {
        setAttempt(undefined)
        outcome = { kind: 'failed', message: error.message, takenSeats: error.takenSeats }
      } else {
        // These stay unclear too: this try or an earlier one may have gone through.
        const isExplained =
          error instanceof ApiError &&
          (error.status < 500 ||
            error.code === 'OVERLOADED' ||
            error.code === 'DATABASE_UNAVAILABLE')
        outcome = { kind: 'unclear', message: isExplained ? error.message : UNKNOWN_OUTCOME }
      }
    }
    setResult(outcome)
    return outcome
  }

  return {
    book,
    result,
    clearResult: () => setResult(undefined),
    unfinishedOrder: unfinished?.request,
  }
}
