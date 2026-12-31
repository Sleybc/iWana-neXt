import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { MobileUnitHandoverStatus } from '@iwana/shared';

/** Relevo de integrantes con conteo de lo que hay (ADR-123 D4). */
@Index('uq_mobile_unit_handovers_open', ['tenantId', 'locationId'], {
  unique: true,
  where: `"status" = 'OPEN'`,
})
@Index('idx_mobile_unit_handovers_location', ['tenantId', 'locationId', 'openedAt'])
@Entity({ name: 'mobile_unit_handovers' })
export class MobileUnitHandover {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId: string;

  @Column({ name: 'location_id', type: 'uuid' })
  locationId: string;

  @Column({ type: 'varchar', length: 20, default: 'OPEN' })
  status: MobileUnitHandoverStatus;

  @Column({ name: 'next_lead_user_id', type: 'uuid' })
  nextLeadUserId: string;

  @Column({ name: 'opened_by_user_id', type: 'uuid' })
  openedByUserId: string;

  @Column({ name: 'opened_at', type: 'timestamptz', default: () => 'clock_timestamp()' })
  openedAt: Date;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ name: 'closed_by_user_id', type: 'uuid', nullable: true })
  closedByUserId: string | null;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ name: 'cancelled_by_user_id', type: 'uuid', nullable: true })
  cancelledByUserId: string | null;

  /** Obligatorio al descartar; la supresión de datos lo reemplaza por un marcador. */
  @Column({ name: 'cancel_reason', type: 'text', nullable: true })
  cancelReason: string | null;
}
