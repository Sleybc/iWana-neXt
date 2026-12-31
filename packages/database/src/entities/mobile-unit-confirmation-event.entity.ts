import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import type { MobileUnitConfirmationAction } from '@iwana/shared';

/** Historial de solo inserción; un trigger solo admite vaciar la nota una vez (ADR-123 D10). */
@Index('idx_mobile_unit_confirmation_events_confirmation', ['confirmationId', 'occurredAt'])
@Entity({ name: 'mobile_unit_confirmation_events' })
export class MobileUnitConfirmationEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId: string;

  @Column({ name: 'confirmation_id', type: 'uuid' })
  confirmationId: string;

  @Column({ name: 'actor_user_id', type: 'uuid' })
  actorUserId: string;

  @Column({ type: 'varchar', length: 20 })
  action: MobileUnitConfirmationAction;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ name: 'note_erased_at', type: 'timestamptz', nullable: true })
  noteErasedAt: Date | null;

  @Column({ name: 'session_jti', type: 'varchar', length: 64, nullable: true })
  sessionJti: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz', default: () => 'clock_timestamp()' })
  occurredAt: Date;
}
