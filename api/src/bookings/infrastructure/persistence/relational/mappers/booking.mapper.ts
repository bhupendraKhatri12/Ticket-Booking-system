import { Booking } from '../../../../domain/booking.js';
import type { BookingEntity } from '../entities/booking.entity.js';

export class BookingMapper {
  static toDomain(raw: BookingEntity): Booking {
    const domainEntity = new Booking();
    domainEntity.id = raw.id;
    domainEntity.userId = raw.userId;
    domainEntity.status = raw.status;
    domainEntity.totalCents = raw.totalCents;
    domainEntity.tickets = (raw.tickets ?? []).map(({ label }) => label);
    domainEntity.createdAt = raw.createdAt;
    return domainEntity;
  }
}
