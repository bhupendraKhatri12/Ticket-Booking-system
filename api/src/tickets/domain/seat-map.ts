import { ApiProperty, PickType } from '@nestjs/swagger';
import { Seat } from './seat.js';
import { Tier } from './tier.js';

export class SeatMap {
  @ApiProperty({ type: () => [Tier] })
  tiers: Tier[];

  /** True if the database can't be reached, and this is what was last known. */
  @ApiProperty({ type: Boolean })
  isStale: boolean;
}

export class SeatChange extends PickType(Seat, ['label', 'available']) {}

/** What a live page receives: first the whole map, then only what changed. */
export type SeatUpdate =
  SeatMap | { seats: SeatChange[]; isStale: SeatMap['isStale'] };
