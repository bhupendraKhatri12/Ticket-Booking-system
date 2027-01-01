import { Check, Column, Entity, PrimaryColumn } from 'typeorm';

@Entity({ name: 'tiers' })
@Check('tiers_price_cents_check', 'price_cents > 0')
export class TierEntity {
  @PrimaryColumn({ type: 'text', primaryKeyConstraintName: 'tiers_pkey' })
  code: string;

  @Column({ type: 'text' })
  name: string;

  @Column({ name: 'price_cents', type: 'int' })
  priceCents: number;

  @Column({ name: 'sort_order', type: 'int' })
  sortOrder: number;
}
