import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  Unique,
  type Relation,
} from 'typeorm';
import { TicketEntity } from '../../../../../tickets/infrastructure/persistence/relational/entities/ticket.entity.js';
import type { BookingStatus } from '../../../../domain/booking.js';

@Entity({ name: 'bookings' })
@Unique('bookings_idempotency_key_key', ['idempotencyKey'])
@Check('bookings_seats_check', 'cardinality(seats) > 0')
@Check(
  'bookings_status_check',
  `status IN ('PENDING', 'CONFIRMED', 'PAYMENT_FAILED', 'EXPIRED')`,
)
export class BookingEntity {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'bookings_pkey' })
  id: string;

  @Column({ name: 'idempotency_key', type: 'text' })
  idempotencyKey: string;

  @Column({ name: 'request_fingerprint', type: 'text' })
  requestFingerprint: string;

  @Column({ name: 'user_id', type: 'text' })
  userId: string;

  @Column({ type: 'text', array: true })
  seats: string[];

  @Column({ name: 'total_cents', type: 'int' })
  totalCents: number;

  @Column({ type: 'text', default: 'PENDING' })
  status: BookingStatus;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  /** The seats this booking holds or has bought. */
  @OneToMany(() => TicketEntity, (ticket) => ticket.booking)
  tickets?: Relation<TicketEntity[]>;
}
