import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  type Relation,
} from 'typeorm';
import { BookingEntity } from '../../../../../bookings/infrastructure/persistence/relational/entities/booking.entity.js';
import { TierEntity } from './tier.entity.js';

export type TicketStatus = 'AVAILABLE' | 'HELD' | 'BOOKED';

@Entity({ name: 'tickets' })
@Unique('tickets_label_key', ['label'])
@Check('tickets_seat_row_check', `seat_row ~ '^[A-Z]$'`)
@Check('tickets_seat_number_check', 'seat_number > 0')
@Check('tickets_status_check', `status IN ('AVAILABLE', 'HELD', 'BOOKED')`)
@Check('tickets_check', `(status = 'AVAILABLE') = (booking_id IS NULL)`)
@Check('tickets_check1', `(status = 'HELD') = (held_until IS NOT NULL)`)
export class TicketEntity {
  @PrimaryGeneratedColumn('identity', {
    generatedIdentity: 'ALWAYS',
    primaryKeyConstraintName: 'tickets_pkey',
  })
  id: number;

  @Column({ name: 'seat_row', type: 'text' })
  seatRow: string;

  @Column({ name: 'seat_number', type: 'int' })
  seatNumber: number;

  /** The database builds this from the row and number. */
  @Column({
    type: 'text',
    generatedType: 'STORED',
    asExpression: 'seat_row || seat_number::text',
    insert: false,
    update: false,
  })
  label: string;

  @ManyToOne(() => TierEntity, { nullable: false })
  @JoinColumn({
    name: 'tier',
    referencedColumnName: 'code',
    foreignKeyConstraintName: 'tickets_tier_fkey',
  })
  tier: Relation<TierEntity>;

  @Column({ type: 'text', default: 'AVAILABLE' })
  status: TicketStatus;

  @Index('tickets_booking_idx')
  @Column({ name: 'booking_id', type: 'uuid', nullable: true })
  bookingId: string | null;

  @ManyToOne(() => BookingEntity, (booking) => booking.tickets)
  @JoinColumn({
    name: 'booking_id',
    foreignKeyConstraintName: 'tickets_booking_id_fkey',
  })
  booking?: Relation<BookingEntity> | null;

  @Column({ name: 'held_until', type: 'timestamptz', nullable: true })
  heldUntil: Date | null;
}
