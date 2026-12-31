type SeatState = 'available' | 'selected' | 'taken'

/** An armchair. Each state has its own shape as well as its own colour. */
export function SeatIcon({ state }: { state: SeatState }) {
  return (
    <svg className={`seat-icon ${state}`} viewBox="0 0 24 20" aria-hidden="true">
      <path d="M5 8V3.5A1.5 1.5 0 0 1 6.5 2h11A1.5 1.5 0 0 1 19 3.5V8" />
      <path d="M5 14V9.5a1.75 1.75 0 0 0-3.5 0V17A1.5 1.5 0 0 0 3 18.5h18a1.5 1.5 0 0 0 1.5-1.5V9.5a1.75 1.75 0 0 0-3.5 0V14Z" />
      {state === 'taken' && <path d="m9.5 5 5 5m0-5-5 5" />}
    </svg>
  )
}

export function SeatLegend() {
  return (
    <ul className="legend">
      <li>
        <SeatIcon state="available" /> Available
      </li>
      <li>
        <SeatIcon state="selected" /> Selected
      </li>
      <li>
        <SeatIcon state="taken" /> Taken
      </li>
    </ul>
  )
}
