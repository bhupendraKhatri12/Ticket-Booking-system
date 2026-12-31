import type { BookingResult } from './useBooking'
import { formatDateTime, formatPrice, formatTicketCount } from './format'

export function ResultMessage({ result }: { result: BookingResult }) {
  if (result.kind === 'failed') {
    return (
      <p className="message error" role="alert">
        {result.message}
      </p>
    )
  }

  const { booking } = result
  return (
    <div className="message success" role="status">
      <strong>
        You’re going! {formatTicketCount(booking.tickets.length)} booked for{' '}
        {formatPrice(booking.totalCents)}.
      </strong>
      <ul className="labels">
        {booking.tickets.map((label) => (
          <li key={label}>{label}</li>
        ))}
      </ul>
      <p className="muted">
        Booking {booking.id}
        <br />
        {formatDateTime(booking.createdAt)}
      </p>
    </div>
  )
}
