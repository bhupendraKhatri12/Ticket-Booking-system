import type { Tier } from './api'
import { formatPrice } from './format'

const MAX_PER_BOOKING = 10

interface Props {
  tier: Tier
  quantity: number
  disabled: boolean
  onChange: (quantity: number) => void
}

export function TierCard({ tier, quantity, disabled, onChange }: Props) {
  const available = tier.availableTickets.length
  const max = Math.min(available, MAX_PER_BOOKING)

  return (
    <li className="tier">
      <div className="tier-main">
        <div>
          <h3>{tier.name}</h3>
          <p className="muted">
            {available === 0 ? 'Sold out' : `${available} of ${tier.total} available`}
          </p>
        </div>
        <p className="price">{formatPrice(tier.priceCents)}</p>
        <div className="stepper" role="group" aria-label={`${tier.name} quantity`}>
          <button
            type="button"
            aria-label={`Remove one ${tier.name} ticket`}
            disabled={disabled || quantity === 0}
            onClick={() => onChange(quantity - 1)}
          >
            −
          </button>
          <output>{quantity}</output>
          <button
            type="button"
            aria-label={`Add one ${tier.name} ticket`}
            disabled={disabled || quantity >= max}
            onClick={() => onChange(quantity + 1)}
          >
            +
          </button>
        </div>
      </div>
      {available > 0 && (
        <details>
          <summary>See available tickets</summary>
          <ul className="labels">
            {tier.availableTickets.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}
