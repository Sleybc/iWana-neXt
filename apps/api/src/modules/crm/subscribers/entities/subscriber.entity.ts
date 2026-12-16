import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  PersonType,
  CustomerSegment,
  VatTreatment,
  TaxRegime,
  SubscriberStatus,
  DocumentType,
  VatResponsibility,
} from '@iwana/shared';
import type { ContractAutoCreationIssue } from '@iwana/shared';

/**
 * Entidad Subscriber — registro central del suscriptor post-activación.
 *
 * Dos dimensiones ortogonales (ADR-025):
 * - personType (NATURAL | JURIDICA): dimensión fiscal, determina IVA y tipo de documento
 * - customerSegment (RESIDENTIAL | SOHO | PYME | CORPORATE | GOVERNMENT | WHOLESALE):
 *   dimensión de negocio, determina tipo de plan, SLA y provisioning
 *
 * El tratamiento IVA informativo se calcula según el uso (personType + customerSegment, ADR-093)
 * y el estrato; el estrato solo es obligatorio con uso residencial (null = comercial).
 */
@Entity({ name: 'subscribers' })
@Index('idx_subscribers_tenant_status', ['tenantId', 'status'])
@Index('idx_subscribers_tenant_stratum', ['tenantId', 'stratum'])
@Index('idx_subscribers_tenant_segment', ['tenantId', 'customerSegment'])
@Index('idx_subscribers_tenant_expediente', ['tenantId', 'expedienteId'])
@Index('idx_subscribers_party_id', ['tenantId', 'partyId'], { where: 'party_id IS NOT NULL' })
export class Subscriber {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // ── Multi-tenant ──
  @Column({ type: 'uuid', name: 'tenant_id' })
  tenantId: string;

  // ── Relación 1:1 con USER (nullable: el subscriber existe antes del portal) ──
  @Column({ type: 'uuid', name: 'user_id', nullable: true })
  userId: string | null;

  // ── Vínculo a Party (MOD08 — ADR-030) ──
  @Column({ type: 'uuid', name: 'party_id', nullable: true })
  partyId: string | null;

  // ── Dimensión fiscal (régimen tributario colombiano) ──
  @Column({ type: 'enum', enum: PersonType, enumName: 'person_type_enum', name: 'person_type' })
  personType: PersonType;

  // ── Dimensión de negocio (segmento ISP) ──
  @Column({
    type: 'enum',
    enum: CustomerSegment,
    enumName: 'customer_segment_enum',
    name: 'customer_segment',
  })
  customerSegment: CustomerSegment;

  // ── Persona Natural ──
  @Column({ type: 'varchar', length: 20, name: 'document_type', nullable: true })
  documentType: DocumentType | null;

  @Column({ type: 'varchar', length: 500, name: 'document_number_encrypted', nullable: true })
  documentNumberEncrypted: string | null;

  // HMAC-SHA-256 para búsqueda determinista sin descifrar (SEC-P1 / migración 108)
  @Column({ type: 'varchar', length: 64, name: 'document_number_hmac', nullable: true })
  documentNumberHash: string | null;

  @Column({ type: 'varchar', length: 64, name: 'email_hmac', nullable: true })
  emailHash: string | null;

  @Column({ type: 'varchar', length: 64, name: 'phone_hmac', nullable: true })
  phoneHash: string | null;

  @Column({ type: 'varchar', length: 300, name: 'first_name', nullable: true })
  firstName: string | null;

  @Column({ type: 'varchar', length: 300, name: 'last_name', nullable: true })
  lastName: string | null;

  @Column({ type: 'int', name: 'stratum', nullable: true })
  stratum: number | null;

  @Column({ type: 'date', name: 'birth_date', nullable: true })
  birthDate: Date | string | null;

  // ── Persona Jurídica ──
  @Column({ type: 'varchar', length: 500, name: 'nit', nullable: true })
  nit: string | null;

  @Column({ type: 'varchar', length: 1, name: 'nit_verification_digit', nullable: true })
  nitVerificationDigit: string | null;

  @Column({ type: 'varchar', length: 300, name: 'business_name', nullable: true })
  businessName: string | null;

  @Column({ type: 'varchar', length: 300, name: 'commercial_name', nullable: true })
  commercialName: string | null;

  // Representante legal: FK a otro subscriber (persona natural)
  @Column({ type: 'uuid', name: 'legal_representative_id', nullable: true })
  legalRepresentativeId: string | null;

  @Column({ type: 'uuid', name: 'legal_representative_party_id', nullable: true })
  legalRepresentativePartyId: string | null;

  /** Nombre de presentación hidratado por IPartyReadPort; no es columna de subscribers. */
  legalRepresentativeDisplayName: string | null = null;

  // ── Compartido (ambos tipos) ──
  @Column({ type: 'varchar', length: 500, name: 'email_encrypted', nullable: true })
  emailEncrypted: string | null;

  @Column({ type: 'varchar', length: 100, name: 'phone_encrypted', nullable: true })
  phoneEncrypted: string | null;

  @Column({ type: 'varchar', length: 160, name: 'alt_contact_name', nullable: true })
  altContactName: string | null;

  @Column({ type: 'varchar', length: 100, name: 'alt_contact_phone_encrypted', nullable: true })
  altContactPhoneEncrypted: string | null;

  @Column({ type: 'varchar', length: 50, name: 'whatsapp', nullable: true })
  whatsapp: string | null;

  @Column({ type: 'varchar', length: 500, name: 'whatsapp_encrypted', nullable: true })
  whatsappEncrypted: string | null;

  @Column({ type: 'varchar', length: 64, name: 'whatsapp_hmac', nullable: true })
  whatsappHmac: string | null;

  // ── Fiscal (calculado automáticamente por VatTreatmentService) ──
  @Column({
    type: 'enum',
    enum: VatTreatment,
    enumName: 'vat_treatment_enum',
    name: 'vat_treatment',
  })
  vatTreatment: VatTreatment;

  @Column({
    type: 'enum',
    enum: VatResponsibility,
    enumName: 'vat_responsibility_enum',
    name: 'vat_responsibility',
    nullable: true,
  })
  vatResponsibility: VatResponsibility | null;

  @Column({ type: 'text', array: true, name: 'rut_responsibilities', default: () => "'{}'" })
  rutResponsibilities: string[];

  /** @deprecated Columna conservada para lectura de datos legados; no se escribe. */
  @Column({
    type: 'enum',
    enum: TaxRegime,
    enumName: 'tax_regime_enum',
    name: 'tax_regime',
    nullable: true,
  })
  taxRegime: TaxRegime | null;

  // ── Ubicación ──
  @Column({ type: 'varchar', length: 500, name: 'address' })
  address: string;

  @Column({ type: 'varchar', length: 100, name: 'neighborhood', nullable: true })
  neighborhood: string | null;

  @Column({ type: 'varchar', length: 50, name: 'city', nullable: true })
  city: string | null;

  @Column({ type: 'varchar', length: 50, name: 'department', nullable: true })
  department: string | null;

  @Column({ type: 'varchar', length: 20, name: 'postal_code', nullable: true })
  postalCode: string | null;

  @Column({ type: 'numeric', precision: 10, scale: 7, name: 'latitude', nullable: true })
  latitude: number | null;

  @Column({ type: 'numeric', precision: 10, scale: 7, name: 'longitude', nullable: true })
  longitude: number | null;

  // ── Cobertura ──
  @Column({ type: 'uuid', name: 'coverage_node_id', nullable: true })
  coverageNodeId: string | null;

  // ── Trazabilidad conversión expediente → subscriber ──
  @Column({ type: 'uuid', name: 'expediente_id', nullable: true })
  expedienteId: string | null;

  @Column({ type: 'timestamptz', name: 'converted_at', nullable: true })
  convertedAt: Date | null;

  @Column({ type: 'timestamptz', name: 'anonymized_at', nullable: true })
  anonymizedAt: Date | null;

  @Column({ type: 'uuid', name: 'anonymized_request_id', nullable: true })
  anonymizedRequestId: string | null;

  @Column({ type: 'timestamptz', name: 'activated_at', nullable: true })
  activatedAt: Date | null;

  @Column({ type: 'varchar', name: 'manual_override_reason', length: 500, nullable: true })
  manualOverrideReason: string | null;

  // ── Ciclo de vida ──
  @Column({
    type: 'enum',
    enum: SubscriberStatus,
    enumName: 'subscriber_status_enum',
    name: 'status',
    default: SubscriberStatus.LEAD,
  })
  status: SubscriberStatus;

  @Column({ type: 'varchar', length: 160, name: 'external_id', nullable: true })
  externalId: string | null;

  /**
   * Aviso «No se pudo crear el contrato: falta X» del contrato automático (fase 2, bloque A;
   * migración 192). Solo códigos; se limpia al crear un contrato.
   */
  @Column({ type: 'jsonb', name: 'contract_auto_creation_issue', nullable: true })
  contractAutoCreationIssue?: ContractAutoCreationIssue | null;

  // ── Auditoría ──
  @Column({ type: 'uuid', name: 'created_by' })
  createdBy: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
