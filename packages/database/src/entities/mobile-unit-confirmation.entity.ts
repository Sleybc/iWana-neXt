import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { MobileUnitConfirmationStatus, MobileUnitConfirmationSubject } from '@iwana/shared';

/** Estado actual de lo que una persona confirma; apunta a un solo hecho (ADR-123 D3, D10). */
@Index('uq_mobile_unit_confirmations_delivery', ['tenantId', 'movementId', 'userId'], {
  unique: true,
  where: `"movement_id" IS NOT NULL`,
})
@Index('idx_mobile_unit_confirmations_location_status', ['tenantId', 'locationId', 'status'])
@Index('idx_mobile_unit_confirmations_user_status', ['tenantId', 'userId', 'status'])
@Entity({ name: 'mobile_unit_confirmations' })
export class MobileUnitConfirmation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId: string;

  @Column({ name: 'location_id', type: 'uuid' })
  locationId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 20 })
  subject: MobileUnitConfirmationSubject;

  @Column({ name: 'movement_id', type: 'uuid', nullable: true })
  movementId: string | null;

  @Column({ name: 'handover_id', type: 'uuid', nullable: true })
  handoverId: string | null;

  @Column({ name: 'absence_id', type: 'uuid', nullable: true })
  absenceId: string | null;

  @Column({ type: 'varchar', length: 20, default: 'PENDING' })
  status: MobileUnitConfirmationStatus;

  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'clock_timestamp()' })
  createdAt: Date;
}
