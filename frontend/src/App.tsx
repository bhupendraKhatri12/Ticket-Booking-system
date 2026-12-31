import { useState } from 'react'
import type { PaymentOutcome, TierCode } from './api'
import { formatDateTime, formatPrice, formatTicketCount } from './format'
import { EVENT, USERS } from './mockData'
import { ResultMessage } from './ResultMessage'
import { TierCard } from './TierCard'
import { useBooking } from './useBooking'
import { useTiers } from './useTiers'
import './App.css'

type Quantities = Partial<Record<TierCode, number>>

export default function App() {
  const { tiers, isOffline, refresh } = useTiers()
  const { book, isBooking, result } = useBooking()
  const [quantities, setQuantities] = useState<Quantities>({})
  const [userId, setUserId] = useState(USERS[0].id)
  const [paymentOutcome, setPaymentOutcome] = useState<PaymentOutcome>('success')

  // Never ask for more than is left, even if tickets sold since they were picked.
  const order = (tiers ?? [])
    .map((tier) => ({
      tier,
      quantity: Math.min(quantities[tier.code] ?? 0, tier.availableTickets.length),
    }))
    .filter(({ quantity }) => quantity > 0)
  const count = order.reduce((sum, { quantity }) => sum + quantity, 0)
  const totalCents = order.reduce((sum, { tier, quantity }) => sum + tier.priceCents * quantity, 0)

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const outcome = await book({
      userId,
      items: order.map(({ tier, quantity }) => ({ tier: tier.code, quantity })),
      paymentOutcome,
    })
    if (outcome.kind === 'confirmed') {
      setQuantities({})
    }
    await refresh()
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
            ? 'We can’t refresh availability right now, so these numbers may be out of date.'
            : 'We can’t load tickets right now. Trying again…'}
        </p>
      )}

      <form onSubmit={handleSubmit}>
        <section aria-labelledby="tickets-heading">
          <h2 id="tickets-heading">Choose tickets</h2>
          {!tiers && !isOffline && <p className="muted">Loading tickets…</p>}
          <ul className="tiers">
            {tiers?.map((tier) => (
              <TierCard
                key={tier.code}
                tier={tier}
                quantity={order.find((line) => line.tier === tier)?.quantity ?? 0}
                disabled={isBooking}
                onChange={(quantity) => setQuantities({ ...quantities, [tier.code]: quantity })}
              />
            ))}
          </ul>
        </section>

        <section className="summary" aria-labelledby="summary-heading">
          <h2 id="summary-heading">Your order</h2>
          {order.length === 0 ? (
            <p className="muted">No tickets selected yet.</p>
          ) : (
            <ul className="lines">
              {order.map(({ tier, quantity }) => (
                <li key={tier.code}>
                  <span>
                    {quantity} × {tier.name}
                  </span>
                  <span>{formatPrice(tier.priceCents * quantity)}</span>
                </li>
              ))}
              <li className="total">
                <span>Total (USD)</span>
                <span>{formatPrice(totalCents)}</span>
              </li>
            </ul>
          )}

          <label>
            Book as
            <select value={userId} disabled={isBooking} onChange={(e) => setUserId(e.target.value)}>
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
              disabled={isBooking}
              onChange={(e) => setPaymentOutcome(e.target.value as PaymentOutcome)}
            >
              <option value="success">Succeeds</option>
              <option value="failure">Fails</option>
            </select>
          </label>

          <button type="submit" className="primary" disabled={isBooking || count === 0}>
            {isBooking ? 'Booking…' : count === 0 ? 'Book tickets' : `Book ${formatTicketCount(count)}`}
          </button>
          {result && <ResultMessage result={result} />}
        </section>
      </form>
    </main>
  )
}
