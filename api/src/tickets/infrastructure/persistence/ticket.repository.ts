import type { Ticket } from '../../domain/ticket.js';
import type { Tier } from '../../domain/tier.js';

export abstract class TicketRepository {
  /** Every seat, by tier from the front of the hall to the back. */
  abstract findTiersWithSeats(): Promise<Tier[]>;

  /** Labels that don't exist are left out of the result. */
  abstract findByLabels(labels: Ticket['label'][]): Promise<Ticket[]>;
}
