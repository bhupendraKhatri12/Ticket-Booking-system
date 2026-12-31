import type { Seat, Tier } from './api'
import { formatPrice } from './format'
import { SeatIcon } from './SeatIcon'

interface Props {
  tiers: Tier[]
  selected: string[]
  /** No seat can be changed, for example while a booking is being made. */
  isLocked: boolean
  /** The order has as many seats as allowed, so seats can only be removed. */
  isFull: boolean
  onToggle: (seat: string) => void
}

/** The hall as rows and columns, with the stage at the top as in a cinema. */
export function SeatMap({ tiers, selected, isLocked, isFull, onToggle }: Props) {
  const allSeats = tiers.flatMap((tier) => tier.seats)
  const columns = [...new Set(allSeats.map((seat) => seat.number))].sort((a, b) => a - b)

  function renderSeat(tier: Tier, seat: Seat) {
    const isSelected = selected.includes(seat.label)
    const isTaken = !seat.available && !isSelected
    const price = formatPrice(tier.priceCents)
    return (
      <button
        type="button"
        className="seat"
        title={`${seat.label} · ${tier.name} · ${isTaken ? 'Taken' : price}`}
        aria-label={`Row ${seat.row}, seat ${seat.number}, ${tier.name}, ${isTaken ? 'taken' : price}`}
        aria-pressed={isSelected}
        disabled={isTaken || isLocked || (isFull && !isSelected)}
        onClick={() => onToggle(seat.label)}
      >
        <SeatIcon state={isTaken ? 'taken' : isSelected ? 'selected' : 'available'} />
      </button>
    )
  }

  return (
    <div className="hall">
      <div className="hall-inner">
        <div className="stage">
          <span className="stay-in-view">Stage</span>
          <svg viewBox="0 0 300 24" aria-hidden="true">
            <linearGradient id="stage-light" x2="0" y2="1">
              <stop offset="0.2" stopColor="var(--stage)" />
              <stop offset="1" stopColor="var(--stage)" stopOpacity="0" />
            </linearGradient>
            <path d="M10 11Q150-7 290 11L300 23Q150 7 0 23Z" fill="url(#stage-light)" />
          </svg>
        </div>
        <table aria-labelledby="seats-heading">
          <thead>
            <tr>
              <td />
              {columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          {tiers.map((tier) => (
            <tbody key={tier.code}>
              <tr>
                <th colSpan={columns.length + 1} scope="rowgroup" className="tier">
                  <span className="stay-in-view">
                    {tier.name} {formatPrice(tier.priceCents)}
                    <small>{availabilityOf(tier)}</small>
                  </span>
                </th>
              </tr>
              {[...new Set(tier.seats.map((seat) => seat.row))].map((row) => (
                <tr key={row}>
                  <th scope="row">{row}</th>
                  {columns.map((column) => {
                    const seat = tier.seats.find((s) => s.row === row && s.number === column)
                    return <td key={column}>{seat && renderSeat(tier, seat)}</td>
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  )
}

function availabilityOf(tier: Tier) {
  const available = tier.seats.filter((seat) => seat.available).length
  return available === 0 ? 'Sold out' : `${available} of ${tier.seats.length} available`
}
