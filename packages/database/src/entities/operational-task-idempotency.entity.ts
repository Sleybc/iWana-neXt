import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Llave de idempotencia de `POST /tasks` (schema tenant, migración 239). Solo guarda HMAC. */
@Index('uq_operational_task_idempotency_key', ['tenantId', 'keyHmac'], { unique: true })
@Index('idx_operational_task_idempotency_task', ['taskId'])
@Entity({ name: 'operational_task_idempotency_records' })
export class OperationalTaskIdempotencyRecord {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId: string;
  @Column({ name: 'key_hmac', type: 'char', length: 64 }) keyHmac: string;
  @Column({ name: 'payload_hmac', type: 'char', length: 64 }) payloadHmac: string;
  @Column({ name: 'task_id', type: 'uuid' }) taskId: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
