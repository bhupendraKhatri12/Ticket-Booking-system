import { useEffect, useState } from 'react'
import { ApiError, cancelReservation, reserveSeats } from './api'
import { load, save } from './session'

const STORAGE_KEY = 'reservation'

interface Reservation {
  id: string
  seats: string[]
  /** False until the server has answered: the seats may or may not be reserved. */
  isConfirmed: boolean
  /** When time runs out. Null if the server can't hold seats at the moment. */
  deadline: number | null
}

/**
 * The seats this buyer has reserved. The server ends a reservation by itself, so
 * the countdown here only tells the buyer about it. It counts towards a fixed
 * moment, so a page that was frozen or asleep is right again as soon as it wakes.
 */
export function useReservation() {
  const [reservation, setReservation] = useState(() => load<Reservation>(STORAGE_KEY))
  const [now, setNow] = useState(Date.now)

  const deadline = reservation?.deadline ?? null

  useEffect(() => {
    if (deadline === null) {
      return
    }
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [deadline])

  function change(next: Reservation | undefined) {
    save(STORAGE_KEY, next)
    setReservation(next)
  }

  /** Returns the reason if the server says no. */
  async function reserve(seats: string[]): Promise<ApiError | undefined> {
    // Saved before it is sent. If the answer gets lost, trying again sends the
    // same id, and the server returns this reservation instead of refusing it.
    const request = reservation ?? {
      id: crypto.randomUUID(),
      seats,
      isConfirmed: false,
      deadline: null,
    }
    change(request)
    const sentAt = Date.now()
    try {
      const { secondsLeft } = await reserveSeats(request.id, request.seats)
      setNow(Date.now())
      change({
        ...request,
        isConfirmed: true,
        // Counted from before the request, so we never promise too much time.
        deadline: secondsLeft === null ? null : sentAt + secondsLeft * 1000,
      })
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        change(undefined)
        return error
      }
    }
  }

  /** Puts the seats back on sale. Returns false if the server can't be reached. */
  async function cancel(): Promise<boolean> {
    if (!reservation) {
      return true
    }
    try {
      await cancelReservation(reservation.id, reservation.seats)
      return true
    } catch {
      return false
    }
  }

  return {
    reservation,
    secondsLeft: deadline === null ? null : Math.max(0, Math.ceil((deadline - now) / 1000)),
    /** For event handlers: the countdown on screen can be behind after a freeze. */
    isTimeUp: () => deadline !== null && Date.now() >= deadline,
    reserve,
    cancel,
    forget: () => change(undefined),
  }
}
