import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { MobileUnitMemberRole } from '@iwana/shared';

/**
 * Vigencia de una persona en una unidad móvil (ADR-123 D2). Un trigger solo deja cerrarla.
 * `openedByUserId` es nulo en la carga inicial; `handoverId`, el relevo con el que entró.
 */
@Index('uq_mobile_unit_members_open_person', ['tenantId', 'userId'], {
  unique: true,
  where: `"ended_at" IS NULL`,
})
@Index('uq_mobile_unit_members_open_lead', ['tenantId', 'locationId'], {
  unique: true,
  where: `"ended_at" IS NULL AND "role" = 'LEAD'`,
})
@Index('idx_mobile_unit_members_location', ['tenantId', 'locationId', 'startedAt'])
@Entity({ name: 'mobile_unit_members' })
export class MobileUnitMember {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId: string;

  @Column({ name: 'location_id', type: 'uuid' })
  locationId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 20 })
  role: MobileUnitMemberRole;

  @Column({ name: 'started_at', type: 'timestamptz', default: () => 'clock_timestamp()' })
  startedAt: Date;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt: Date | null;

  @Column({ name: 'opened_by_user_id', type: 'uuid', nullable: true })
  openedByUserId: string | null;

  @Column({ name: 'closed_by_user_id', type: 'uuid', nullable: true })
  closedByUserId: string | null;

  @Column({ name: 'handover_id', type: 'uuid', nullable: true })
  handoverId: string | null;
}
