import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { StockBalanceCondition, type MobileUnitHandoverLineKind } from '@iwana/shared';

/** Quién sale, quién entra y qué se contó en un relevo. */
@Index('idx_mobile_unit_handover_lines_handover', ['handoverId'])
@Entity({ name: 'mobile_unit_handover_lines' })
export class MobileUnitHandoverLine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId: string;

  @Column({ name: 'handover_id', type: 'uuid' })
  handoverId: string;

  @Column({ name: 'line_kind', type: 'varchar', length: 20 })
  lineKind: MobileUnitHandoverLineKind;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ name: 'serialized_asset_id', type: 'uuid', nullable: true })
  serializedAssetId: string | null;

  @Column({ name: 'item_id', type: 'uuid', nullable: true })
  itemId: string | null;

  @Column({ name: 'lot_id', type: 'uuid', nullable: true })
  lotId: string | null;

  @Column({
    type: 'enum',
    enum: StockBalanceCondition,
    enumName: 'stock_balance_condition',
    nullable: true,
  })
  condition: StockBalanceCondition | null;

  @Column({ name: 'expected_quantity', type: 'numeric', precision: 12, scale: 2, nullable: true })
  expectedQuantity: string | null;

  @Column({ name: 'counted_quantity', type: 'numeric', precision: 12, scale: 2, nullable: true })
  countedQuantity: string | null;
}
