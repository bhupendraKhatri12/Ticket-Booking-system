import { useState } from 'react'
import type { PaymentOutcome } from './api'
import { formatDateTime, formatPrice, formatSeatCount } from './format'
import { EVENT, USERS } from './mockData'
import { ResultMessage } from './ResultMessage'
import { SeatLegend } from './SeatIcon'
import { SeatMap } from './SeatMap'
import { useBooking } from './useBooking'
import { useTiers } from './useTiers'
import './App.css'

/** The API enforces the same limit. */
const MAX_SEATS_PER_BOOKING = 10

export default function App() {
  const { tiers, isOffline, refresh } = useTiers()
  const { book, result } = useBooking()
  const [isBooking, setIsBooking] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [userId, setUserId] = useState(USERS[0].id)
  const [paymentOutcome, setPaymentOutcome] = useState<PaymentOutcome>('success')

  // Until we know how a booking went, its seats may show as taken by ourselves.
  // Keep the order exactly as it is, so that checking again repeats the same one.
  const isLocked = isBooking || result?.kind === 'unclear'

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
    setSelected(seats.includes(seat) ? seats.filter((s) => s !== seat) : [...seats, seat])
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setIsBooking(true)
    // Drop lost seats for good. Otherwise they would come back into the order
    // while it is locked, and "Check again" would send a different one.
    setSelected(seats)
    const outcome = await book({ userId, seats, paymentOutcome })
    if (outcome.kind === 'confirmed') {
      setSelected([])
    } else if (outcome.kind === 'failed') {
      setSelected(seats.filter((seat) => !outcome.takenSeats.includes(seat)))
    }
    await refresh()
    setIsBooking(false)
  }

  let buttonText = 'Choose a seat to book'
  if (isBooking) {
    buttonText = 'Booking…'
  } else if (isLocked) {
    buttonText = 'Check again'
  } else if (seats.length > 0) {
    buttonText = `Book ${formatSeatCount(seats.length)}`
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
              No longer available, so not in your order: {lostSeats.join(', ')}
            </p>
          )}

          <label>
            Book as
            <select value={userId} disabled={isLocked} onChange={(e) => setUserId(e.target.value)}>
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
              disabled={isLocked}
              onChange={(e) => setPaymentOutcome(e.target.value as PaymentOutcome)}
            >
              <option value="success">Succeeds</option>
              <option value="failure">Fails</option>
            </select>
          </label>

          <button type="submit" className="primary" disabled={isBooking || seats.length === 0}>
            {buttonText}
          </button>
          {result && <ResultMessage result={result} />}
        </section>
      </form>
    </main>
  )
}
