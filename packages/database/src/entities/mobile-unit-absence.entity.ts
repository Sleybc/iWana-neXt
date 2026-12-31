import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { MobileUnitAbsenceKind } from '@iwana/shared';

/**
 * Apoyo a otra unidad o «Fuera temporalmente» (ADR-123 D4). `homeLocationId` es nulo cuando apoya
 * un técnico sin unidad. Las dos listas guardan lo que se confirmó al empezar y al terminar.
 */
@Index('uq_mobile_unit_absences_open_person', ['tenantId', 'userId'], {
  unique: true,
  where: `"ended_at" IS NULL AND "voided_at" IS NULL`,
})
@Index('idx_mobile_unit_absences_home', ['tenantId', 'homeLocationId'])
@Index('idx_mobile_unit_absences_host', ['tenantId', 'hostLocationId'])
@Entity({ name: 'mobile_unit_absences' })
export class MobileUnitAbsence {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 20 })
  kind: MobileUnitAbsenceKind;

  @Column({ name: 'home_location_id', type: 'uuid', nullable: true })
  homeLocationId: string | null;

  @Column({ name: 'host_location_id', type: 'uuid', nullable: true })
  hostLocationId: string | null;

  @Column({ name: 'started_at', type: 'timestamptz', default: () => 'clock_timestamp()' })
  startedAt: Date;

  @Column({ name: 'started_by_user_id', type: 'uuid' })
  startedByUserId: string;

  @Column({ name: 'expected_return_on', type: 'date' })
  expectedReturnOn: string;

  @Column({ name: 'start_contents', type: 'jsonb', nullable: true })
  startContents: unknown;

  @Column({ name: 'end_contents', type: 'jsonb', nullable: true })
  endContents: unknown;

  @Column({ name: 'end_requested_at', type: 'timestamptz', nullable: true })
  endRequestedAt: Date | null;

  @Column({ name: 'end_requested_by_user_id', type: 'uuid', nullable: true })
  endRequestedByUserId: string | null;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt: Date | null;

  @Column({ name: 'ended_by_user_id', type: 'uuid', nullable: true })
  endedByUserId: string | null;

  @Column({ name: 'end_reason', type: 'text', nullable: true })
  endReason: string | null;

  @Column({ name: 'voided_at', type: 'timestamptz', nullable: true })
  voidedAt: Date | null;

  @Column({ name: 'voided_by_user_id', type: 'uuid', nullable: true })
  voidedByUserId: string | null;

  @Column({ name: 'void_reason', type: 'text', nullable: true })
  voidReason: string | null;
}
