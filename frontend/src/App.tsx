import { useEffect, useEffectEvent, useState } from 'react'
import type { PaymentOutcome } from './api'
import {
  formatDateTime,
  formatPrice,
  formatSeatCount,
  formatTaken,
  formatTimeLeft,
} from './format'
import { EVENT, USERS } from './mockData'
import { ResultMessage } from './ResultMessage'
import { SeatLegend } from './SeatIcon'
import { SeatMap } from './SeatMap'
import { useBooking } from './useBooking'
import { useReservation } from './useReservation'
import { useTiers } from './useTiers'
import './App.css'

/** The API enforces the same limit. */
const MAX_SEATS_PER_BOOKING = 10

export default function App() {
  const { tiers, isOffline, refresh } = useTiers()
  const { reservation, secondsLeft, isTimeUp, reserve, cancel, forget } = useReservation()
  const { book, result, clearResult, unfinishedOrder } = useBooking()
  /** What we are waiting for, as shown on the button. */
  const [busy, setBusy] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [selected, setSelected] = useState(unfinishedOrder?.seats ?? reservation?.seats ?? [])
  const [userId, setUserId] = useState(unfinishedOrder?.userId ?? USERS[0].id)
  const [paymentOutcome, setPaymentOutcome] = useState<PaymentOutcome>(
    unfinishedOrder?.paymentOutcome ?? 'success',
  )

  const isUnclear = result?.kind === 'unclear'
  // The seat map shows our own reserved seats as taken, like everyone else's. So
  // while the order is locked, keep it exactly as it is.
  const isLocked = busy !== undefined || reservation !== undefined || isUnclear

  // Never order a seat that someone else took after it was picked.
  const lines = (tiers ?? [])
    .map((tier) => ({
      tier,
      seats: tier.seats
        .filter((seat) => selected.includes(seat.label) && (seat.available || isLocked))
        .map((seat) => seat.label),
    }))
    .filter(({ seats }) => seats.length > 0)
  const seats = lines.flatMap((line) => line.seats)
  const lostSeats = selected.filter((seat) => !seats.includes(seat))
  const totalCents = lines.reduce((sum, line) => sum + line.tier.priceCents * line.seats.length, 0)

  function toggleSeat(seat: string) {
    setNotice(undefined)
    setSelected(seats.includes(seat) ? seats.filter((s) => s !== seat) : [...seats, seat])
  }

  async function handleReserve() {
    setBusy('Reserving…')
    setNotice(undefined)
    clearResult()
    // Drop lost seats for good. Otherwise they would come back into the order
    // now that it is locked.
    setSelected(seats)
    const refusal = await reserve(seats)
    if (refusal) {
      setNotice(refusal.message)
      setSelected(seats.filter((seat) => !refusal.takenSeats.includes(seat)))
      await refresh()
    }
    setBusy(undefined)
  }

  async function handlePay() {
    // The page may have been frozen past the deadline. If a payment is already on
    // its way, though, first find out how it went.
    if (isTimeUp() && !isUnclear) {
      return handleTimeUp()
    }
    setBusy('Paying…')
    setNotice(undefined)
    const outcome = await book({ userId, seats, reservationId: reservation?.id, paymentOutcome })
    if (outcome.kind === 'confirmed') {
      setSelected([])
      forget()
      await refresh()
    } else if (outcome.kind === 'failed' && outcome.takenSeats.length > 0) {
      await release(seats)
    }
    setBusy(undefined)
  }

  async function handleCancel() {
    setBusy('Cancelling…')
    setNotice(undefined)
    clearResult()
    if (await cancel()) {
      setSelected([])
      forget()
      await refresh()
    } else {
      setNotice('We couldn’t cancel your reservation. Try again, or let it run out by itself.')
    }
    setBusy(undefined)
  }

  async function handleTimeUp() {
    setBusy('Time is up…')
    clearResult()
    const { free, lost } = await release(reservation?.seats ?? [])
    const whatNow =
      lost.length > 0
        ? formatTaken(lost)
        : free.length > 0
          ? 'Your seats are still free, so you can reserve them again.'
          : ''
    setNotice(`Your reservation was cancelled because time ran out. ${whatNow}`)
    setBusy(undefined)
  }

  /** Ends the reservation, and keeps the seats selected that are still free. */
  async function release(wanted: string[]) {
    const isUnlocked = await cancel()
    // Only a map from after the unlock tells our own lock from someone else's.
    const latest = await refresh()
    const available = new Set(
      latest?.flatMap((tier) => tier.seats.filter((s) => s.available).map((s) => s.label)),
    )
    const isKnown = isUnlocked && latest !== undefined
    const free = isKnown ? wanted.filter((seat) => available.has(seat)) : []
    const lost = isKnown ? wanted.filter((seat) => !available.has(seat)) : []
    setSelected(free)
    forget()
    return { free, lost }
  }

  const onTimeUp = useEffectEvent(handleTimeUp)
  const shouldEnd = secondsLeft === 0 && busy === undefined && !isUnclear
  useEffect(() => {
    if (shouldEnd) {
      onTimeUp()
    }
  }, [shouldEnd])

  const isPaying = reservation?.isConfirmed || isUnclear

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    return isPaying ? handlePay() : handleReserve()
  }

  let buttonText = 'Choose a seat to reserve'
  if (busy) {
    buttonText = busy
  } else if (isUnclear) {
    buttonText = 'Check again'
  } else if (isPaying) {
    buttonText = `Pay ${formatPrice(totalCents)}`
  } else if (reservation) {
    buttonText = 'Try again'
  } else if (seats.length > 0) {
    buttonText = `Reserve ${formatSeatCount(seats.length)}`
  }

  return (
    <main>
      <header>
        <h1>{EVENT.name}</h1>
        <p className="muted">
          <time dateTime={EVENT.startsAt}>{formatDateTime(EVENT.startsAt)}</time> (your local time)
        </p>
      </header>

      {isOffline && (
        <p className="message error" role="alert">
          {tiers
            ? 'We can’t refresh the seat map right now, so it may be out of date.'
            : 'We can’t load the seat map right now. Trying again…'}
        </p>
      )}

      <form onSubmit={handleSubmit}>
        <section className="panel seats" aria-labelledby="seats-heading">
          <div className="panel-header">
            <div>
              <h2 id="seats-heading">Choose your seats</h2>
              <p className="muted">Up to {MAX_SEATS_PER_BOOKING} seats per booking</p>
            </div>
            <SeatLegend />
          </div>
          {!tiers && !isOffline && <p className="muted">Loading seats…</p>}
          {tiers && (
            <SeatMap
              tiers={tiers}
              selected={seats}
              isLocked={isLocked}
              isFull={seats.length >= MAX_SEATS_PER_BOOKING}
              onToggle={toggleSeat}
            />
          )}
        </section>

        <section className="panel summary" aria-labelledby="summary-heading">
          <h2 id="summary-heading">Your order</h2>
          {lines.length === 0 ? (
            <p className="muted">No seats selected yet.</p>
          ) : (
            <ul className="lines">
              {lines.map((line) => (
                <li key={line.tier.code}>
                  <span>
                    {line.seats.length} × {line.tier.name}
                    <span className="muted">{line.seats.join(', ')}</span>
                  </span>
                  <span>{formatPrice(line.tier.priceCents * line.seats.length)}</span>
                </li>
              ))}
              <li className="total">
                <span>Total (USD)</span>
                <span>{formatPrice(totalCents)}</span>
              </li>
            </ul>
          )}
          {lostSeats.length > 0 && (
            <p className="message error" role="alert">
              {formatTaken(lostSeats)}
            </p>
          )}

          {isPaying && !isUnclear && (
            <p
              className={`countdown ${secondsLeft !== null && secondsLeft <= 60 ? 'ending' : ''}`}
              role="timer"
            >
              {secondsLeft === null ? (
                'We can’t hold seats at the moment, so pay soon: someone else could be faster.'
              ) : (
                <>
                  Your seats are reserved for <strong>{formatTimeLeft(secondsLeft)}</strong>
                </>
              )}
            </p>
          )}
          {reservation && !isPaying && !busy && (
            <p className="message error" role="alert">
              We couldn’t tell whether your seats were reserved. Please try again.
            </p>
          )}
          {isPaying && (
            <>
              <label>
                Book as
                <select
                  value={userId}
                  disabled={busy !== undefined || isUnclear}
                  onChange={(e) => setUserId(e.target.value)}
                >
                  {USERS.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Simulated payment
                <select
                  value={paymentOutcome}
                  disabled={busy !== undefined || isUnclear}
                  onChange={(e) => setPaymentOutcome(e.target.value as PaymentOutcome)}
                >
                  <option value="success">Succeeds</option>
                  <option value="failure">Fails</option>
                </select>
              </label>
            </>
          )}

          {notice && (
            <p className="message error" role="alert">
              {notice}
            </p>
          )}
          {result && <ResultMessage result={result} />}

          <button
            type="submit"
            className="primary"
            disabled={busy !== undefined || seats.length === 0}
          >
            {buttonText}
          </button>
          {reservation && !isUnclear && (
            <button
              type="button"
              className="secondary"
              disabled={busy !== undefined}
              onClick={handleCancel}
            >
              Cancel reservation
            </button>
          )}
        </section>
      </form>
    </main>
  )
}
