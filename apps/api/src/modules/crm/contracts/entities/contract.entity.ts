import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ContractStatus } from '../../enums/contract-status.enum';
import { CustomerSegment, ServiceUsage } from '@iwana/shared';
import type {
  ContractAdditionalVatSnapshot,
  ContractItemVatSnapshot,
  ContractServicePointSnapshot,
} from '@iwana/shared';

@Entity({ name: 'contracts' })
@Index('idx_contracts_tenant_status', ['tenantId', 'status'])
@Index('idx_contracts_quote', ['quoteId'])
@Index('idx_contracts_tenant_subscriber', ['tenantId', 'subscriberId'])
@Index('idx_contracts_status_billing_cycle_day', ['status', 'billingCycleDay'])
@Index('uq_contracts_stratum_evidence', ['stratumEvidenceMediaId'], {
  unique: true,
  where: '"stratum_evidence_media_id" IS NOT NULL',
})
export class Contract {
  /** El reloj de conservación es interno y no forma parte del contrato HTTP. */
  toJSON(): Record<string, unknown> {
    return Object.fromEntries(Object.entries(this).filter(([key]) => key !== 'terminatedAt'));
  }

  /** Marca del suscriptor asociada a las proyecciones HTTP; no es columna de contracts. */
  titularAnonymizedAt: string | null = null;

  /** F-15: existencia del soporte de estrato tras la proyección; no es columna de contracts. */
  hasStratumEvidence = false;

  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'tenant_id' })
  tenantId: string;

  @Column({ type: 'uuid', name: 'quote_id', nullable: true })
  quoteId: string | null;

  @Column({ type: 'uuid', name: 'subscriber_id' })
  subscriberId: string;

  @Column({ type: 'varchar', length: 120, name: 'plan_id' })
  planId: string;

  @Column({ type: 'jsonb', name: 'plan_snapshot_json' })
  planSnapshotJson: Record<string, unknown>;

  @Column({ type: 'enum', enum: ContractStatus, name: 'status', default: ContractStatus.DRAFT })
  status: ContractStatus;

  @Column({ type: 'varchar', length: 40, name: 'status_reason_code', nullable: true })
  statusReasonCode: string | null;

  @Column({ type: 'timestamptz', name: 'status_changed_at', nullable: true })
  statusChangedAt: Date | null;

  @Column({ type: 'timestamptz', name: 'terminated_at', nullable: true })
  terminatedAt: Date | null;

  /** Alias visible del servicio. Obligatorio; autogenerado si no se provee. */
  @Column({ type: 'varchar', length: 120, name: 'alias' })
  alias: string;

  // ── Dirección de instalación ──────────────────────────────────────────────

  @Column({ type: 'varchar', length: 255, name: 'installation_address', nullable: true })
  installationAddress: string | null;

  @Column({ type: 'varchar', length: 120, name: 'installation_city', nullable: true })
  installationCity: string | null;

  @Column({ type: 'varchar', length: 120, name: 'installation_department', nullable: true })
  installationDepartment: string | null;

  @Column({ type: 'varchar', length: 20, name: 'installation_postal_code', nullable: true })
  installationPostalCode: string | null;

  @Column({ type: 'text', name: 'installation_notes', nullable: true })
  installationNotes: string | null;

  // ── Segmento override (NULL → hereda el segmento del subscriber) ──────────

  @Column({
    type: 'varchar',
    length: 20,
    name: 'customer_segment',
    nullable: true,
    enum: CustomerSegment,
  })
  customerSegment: CustomerSegment | null;

  @Column({ type: 'varchar', length: 20, name: 'service_usage', nullable: true })
  serviceUsage: ServiceUsage | null;

  @Column({ type: 'smallint', name: 'installation_stratum', nullable: true })
  installationStratum: number | null;

  @Column({ type: 'uuid', name: 'stratum_evidence_media_id', nullable: true })
  stratumEvidenceMediaId: string | null;

  @Column({ type: 'jsonb', name: 'vat_snapshot', nullable: true })
  vatSnapshot: ContractServicePointSnapshot['vatSnapshot'];

  // ── Add-ons del catálogo ──────────────────────────────────────────────────

  @Column({ type: 'jsonb', name: 'additional_product_ids', default: [] })
  additionalProductIds: string[];

  @Column({ type: 'jsonb', name: 'additional_service_ids', default: [] })
  additionalServiceIds: string[];

  /**
   * IVA de cada adicional congelado al agregarlo (migración 201, spec MOD14 2026-11-12 R2): el
   * tratamiento de su ítem del catálogo, por defecto STANDARD 19 %.
   */
  @Column({ type: 'jsonb', name: 'additional_vat_snapshot', default: () => "'[]'::jsonb" })
  additionalVatSnapshot?: ContractAdditionalVatSnapshot[];

  // ── Facturación por servicio ──────────────────────────────────────────────

  @Column({ type: 'varchar', length: 30, name: 'payment_method', nullable: true })
  paymentMethod: string | null;

  /**
   * Cargo de instalación congelado al crear el contrato (de la copia del plan; migración 191).
   * Null en contratos heredados o importados sin instalación pactada.
   */
  @Column({
    type: 'numeric',
    precision: 14,
    scale: 2,
    name: 'installation_fee',
    nullable: true,
    transformer: {
      to: (value: number | null | undefined) => (value == null ? value : value.toFixed(2)),
      from: (value: string | null) => (value === null ? null : Number(value)),
    },
  })
  installationFee: number | null;

  /**
   * IVA del cargo de instalación congelado al crear el contrato (migración 201, spec MOD14
   * 2026-11-12 R2; sustituye D-F1): el tratamiento propio del cargo en el plan, por defecto
   * STANDARD 19 %. Null en contratos heredados sin cargo congelado.
   */
  @Column({ type: 'jsonb', name: 'installation_vat_snapshot', nullable: true })
  installationVatSnapshot?: ContractItemVatSnapshot | null;

  @Column({ type: 'varchar', length: 20, name: 'billing_cycle', nullable: true })
  /** @deprecated Dato libre heredado; los contratos nuevos usan billingCycleDay. */
  billingCycle: string | null;

  @Column({ type: 'smallint', name: 'billing_cycle_day', nullable: true })
  billingCycleDay: number | null;

  /**
   * Expediente que originó el contrato creado de forma automática al pasar la oportunidad a
   * «lista para instalación» (fase 2, bloque A; migración 192). Null en contratos manuales.
   */
  @Column({ type: 'uuid', name: 'source_expediente_id', nullable: true })
  sourceExpedienteId?: string | null;

  /** Lote de la importación de UISP; null en contratos creados en el sistema. */
  @Column({ type: 'uuid', name: 'import_batch_id', nullable: true })
  importBatchId?: string | null;

  @Column({ type: 'varchar', length: 200, name: 'fiscal_name', nullable: true })
  fiscalName: string | null;

  @Column({ type: 'varchar', length: 30, name: 'fiscal_document', nullable: true })
  fiscalDocument: string | null;

  @Column({
    type: 'varchar',
    length: 500,
    name: 'fiscal_document_encrypted',
    nullable: true,
    select: false,
  })
  fiscalDocumentEncrypted?: string | null;

  @Column({
    type: 'varchar',
    length: 64,
    name: 'fiscal_document_hmac',
    nullable: true,
    select: false,
  })
  fiscalDocumentHmac?: string | null;

  @Column({ type: 'varchar', length: 255, name: 'fiscal_address', nullable: true })
  fiscalAddress: string | null;

  // ── Vigencia ──────────────────────────────────────────────────────────────

  @Column({ type: 'date', name: 'start_date', nullable: true })
  startDate: string | null;

  @Column({ type: 'date', name: 'end_date', nullable: true })
  endDate: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
