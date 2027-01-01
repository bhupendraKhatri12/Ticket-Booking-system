/** One seat as the booking steps need it. */
export class Ticket {
  label: string;
  priceCents: number;
  /** Not sold and not held. Reservations are kept elsewhere. */
  available: boolean;
}
