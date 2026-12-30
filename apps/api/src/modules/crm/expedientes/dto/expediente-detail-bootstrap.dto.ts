import { ApiProperty } from '@nestjs/swagger';
import { SUBSCRIBER_FISCAL_MISSING_FIELDS, type SubscriberFiscalMissingField } from '@iwana/shared';
import type { CompletenessResult } from '../completeness-calculator.service';
import type { PipelineRecommendation } from '../pipeline-recommendation.service';
import type { ResponsibilitySnapshot } from '../../responsibilities/responsibilities.service';
import type {
  InstallationReadinessSummary,
  MissingRequirement,
  SectionCompletenessItem,
} from '../expediente-section-completeness.types';

/** Proyección mínima para Vista general; las superficies pesadas se cargan bajo demanda. */
export interface ExpedienteDetailProjection {
  id: string;
  anonymizedAt: Date | null;
  anonymizedRequestId: string | null;
  privacyMarks: import('@iwana/shared').PrivacyMark[];
  privacyRestricted: boolean;
  status: string;
  previousStatus: string | null;
  statusChangedAt: Date;
  dataConsentRevoked: boolean;
  createdAt: Date;
  updatedAt: Date;
  fullName: string;
  documentType: string | null;
  personType: string | null;
  hasLocation: boolean;
  source: string;
  acquisitionChannel: string;
  interestedPlanId: string | null;
  /** Resultado de viabilidad; el portal avisa cuando queda por validar en sitio. */
  feasibility: string | null;
  additionalProductIds: string[] | null;
  additionalServiceIds: string[];
}

export interface ExpedienteDetailOperationalMetadata {
  createdBy: { userId: string | null; name: string | null };
  lastEditedBy: { userId: string | null; name: string | null };
  lastActivityAt: Date | null;
}

export interface CurrentAttributionSummary {
  id: string;
  expedienteId: string;
  attributionRole: string;
  actorRole: string;
  actorName: string;
  acquisitionChannel: string;
  attributedAt: Date;
  revokedAt: Date | null;
}

/** Lo que impide hoy activar al suscriptor (guardas de la etapa 2 de ADR-027). */
export interface SubscriberActivationRequirementsSummary {
  fiscalMissing: SubscriberFiscalMissingField[];
  contactMissing: boolean;
}

export interface SubscriberSummary {
  id: string;
  status: string;
  fullName: string;
  /** Calculado en vivo con el suscriptor sin activar; `null` si ya está activo o no aplica. */
  activationRequirements?: SubscriberActivationRequirementsSummary | null;
}

export interface ConversionFailureSummary {
  eventName: string;
  errorCode: string;
  attempts: number;
  lastFailedAt: Date;
  /** R5: la causa se resuelve en la ficha del suscriptor, no con «Reintentar conversión». */
  causeInSubscriber: boolean;
}

/** Por qué la oportunidad volvió a «Listo para instalación» (R6): plantilla fija del sistema. */
export interface InstallationVisitNotice {
  reason: string;
  occurredAt: Date;
}

/** Último contacto y próximo programado, sin notas ni teléfono. */
export interface ContactSummary {
  lastContact: { attemptedAt: Date; channel: string; result: string } | null;
  nextContactAt: Date | null;
}

export interface ExpedienteDetailBootstrap {
  expediente: ExpedienteDetailProjection;
  completeness: CompletenessResult;
  pipelineRecommendation: PipelineRecommendation | null;
  operationalMetadata: ExpedienteDetailOperationalMetadata;
  currentAttribution: CurrentAttributionSummary | null;
  responsibility: ResponsibilitySnapshot | null;
  subscriberSummary: SubscriberSummary | null;
  conversionFailure: ConversionFailureSummary | null;
  installationVisitNotice: InstallationVisitNotice | null;
  contactSummary: ContactSummary;
  /** R3: el usuario puede pasar la oportunidad a «Cliente activo» a mano (lo fija el controlador). */
  canCloseByException?: boolean;
}

export class MissingRequirementDto implements MissingRequirement {
  @ApiProperty({ type: String })
  sectionKey!: string;

  @ApiProperty({ type: String })
  sectionLabel!: string;

  @ApiProperty({ type: String })
  fieldKey!: string;

  @ApiProperty({ type: String })
  fieldLabel!: string;
}

export class SectionCompletenessItemDto implements SectionCompletenessItem {
  @ApiProperty({ type: String })
  key!: string;

  @ApiProperty({ type: String })
  label!: string;

  @ApiProperty({ type: Number })
  percentage!: number;

  @ApiProperty({ type: Number })
  completedFields!: number;

  @ApiProperty({ type: Number })
  totalFields!: number;

  @ApiProperty({ type: [MissingRequirementDto] })
  missingFields!: MissingRequirementDto[];
}

export class InstallationReadinessSummaryDto implements InstallationReadinessSummary {
  @ApiProperty({ type: String })
  status!: InstallationReadinessSummary['status'];

  @ApiProperty({ type: Boolean })
  canTransition!: boolean;

  @ApiProperty({ type: String })
  title!: string;

  @ApiProperty({ type: String })
  message!: string;

  @ApiProperty({
    type: [MissingRequirementDto],
    description:
      'Lo que impide pasar a «Listo para instalación»; vacía equivale a `canTransition` verdadero.',
  })
  blockingRequirements!: MissingRequirementDto[];
}

export class CompletenessResultDto implements CompletenessResult {
  @ApiProperty({ type: Number })
  commercial!: number;

  @ApiProperty({ type: Number })
  legal!: number;

  @ApiProperty({ type: Number })
  technical!: number;

  @ApiProperty({ type: Number })
  operational!: number;

  @ApiProperty({ type: Number })
  overall!: number;

  @ApiProperty({ type: [SectionCompletenessItemDto] })
  sectionCompleteness!: SectionCompletenessItemDto[];

  @ApiProperty({ type: InstallationReadinessSummaryDto })
  installationReadiness!: InstallationReadinessSummaryDto;

  @ApiProperty({ type: [MissingRequirementDto] })
  missingRequirements!: MissingRequirementDto[];
}

export class PipelineRecommendationDto implements PipelineRecommendation {
  @ApiProperty({ type: String })
  currentStatus!: PipelineRecommendation['currentStatus'];

  @ApiProperty({ type: String, nullable: true })
  suggestedStatus!: PipelineRecommendation['suggestedStatus'];

  @ApiProperty({ type: String, nullable: true })
  recommendationReason!: string | null;

  @ApiProperty({ type: [MissingRequirementDto] })
  blockingRequirements!: MissingRequirementDto[];

  @ApiProperty({ type: [MissingRequirementDto] })
  informationalRequirements!: MissingRequirementDto[];
}

export class ExpedienteDetailActorDto {
  @ApiProperty({ type: String, nullable: true })
  userId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;
}

export class ExpedienteDetailProjectionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  anonymizedAt!: Date | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  anonymizedRequestId!: string | null;

  @ApiProperty({ type: [String] })
  privacyMarks!: string[];

  @ApiProperty({ type: Boolean })
  privacyRestricted!: boolean;

  @ApiProperty({ type: String })
  status!: string;

  @ApiProperty({ type: String, nullable: true })
  previousStatus!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  statusChangedAt!: Date;

  @ApiProperty({ type: Boolean })
  dataConsentRevoked!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;

  @ApiProperty({ type: String })
  fullName!: string;

  @ApiProperty({ type: String, nullable: true })
  documentType!: string | null;

  @ApiProperty({ type: String, nullable: true })
  personType!: string | null;

  @ApiProperty({ type: Boolean })
  hasLocation!: boolean;

  @ApiProperty({ type: String })
  source!: string;

  @ApiProperty({ type: String })
  acquisitionChannel!: string;

  @ApiProperty({ type: String, nullable: true })
  interestedPlanId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  feasibility!: string | null;

  @ApiProperty({ type: [String], nullable: true })
  additionalProductIds!: string[] | null;

  @ApiProperty({ type: [String] })
  additionalServiceIds!: string[];
}

export class ExpedienteDetailOperationalMetadataDto {
  @ApiProperty({ type: ExpedienteDetailActorDto })
  createdBy!: ExpedienteDetailActorDto;

  @ApiProperty({ type: ExpedienteDetailActorDto })
  lastEditedBy!: ExpedienteDetailActorDto;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastActivityAt!: Date | null;
}

export class ResponsibilityActorDto extends ExpedienteDetailActorDto {
  @ApiProperty({ type: String, nullable: true })
  role!: string | null;
}

export class ResponsibilitySnapshotDto {
  @ApiProperty({ type: String, nullable: true })
  currentResponsibleUserId!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  currentResponsibleAssignedAt!: Date | null;

  @ApiProperty({ type: ResponsibilityActorDto })
  currentResponsible!: ResponsibilityActorDto;

  @ApiProperty({ type: String, format: 'uuid' })
  expedienteId!: string;
}

export class CurrentAttributionSummaryDto implements CurrentAttributionSummary {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, format: 'uuid' })
  expedienteId!: string;

  @ApiProperty({ type: String })
  attributionRole!: string;

  @ApiProperty({ type: String })
  actorRole!: string;

  @ApiProperty({ type: String })
  actorName!: string;

  @ApiProperty({ type: String })
  acquisitionChannel!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  attributedAt!: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  revokedAt!: Date | null;
}

export class SubscriberActivationRequirementsSummaryDto implements SubscriberActivationRequirementsSummary {
  @ApiProperty({ type: [String], enum: SUBSCRIBER_FISCAL_MISSING_FIELDS })
  fiscalMissing!: SubscriberFiscalMissingField[];

  @ApiProperty({ type: Boolean, description: 'Sin teléfono ni correo del suscriptor.' })
  contactMissing!: boolean;
}

export class SubscriberSummaryDto implements SubscriberSummary {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String })
  status!: string;

  @ApiProperty({ type: String })
  fullName!: string;

  @ApiProperty({
    type: () => SubscriberActivationRequirementsSummaryDto,
    nullable: true,
    description:
      'Pendientes para activar al suscriptor, calculados en vivo; null si ya está activo o no está en prospecto.',
  })
  activationRequirements!: SubscriberActivationRequirementsSummary | null;
}

export class ConversionFailureSummaryDto implements ConversionFailureSummary {
  @ApiProperty({ type: String })
  eventName!: string;

  @ApiProperty({ type: String })
  errorCode!: string;

  @ApiProperty({ type: Number })
  attempts!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  lastFailedAt!: Date;

  @ApiProperty({
    type: Boolean,
    description:
      'true si la causa vive en el suscriptor (datos fiscales o contacto) y se resuelve en su ficha; false para fallos propios de la conversión.',
  })
  causeInSubscriber!: boolean;
}

export class InstallationVisitNoticeDto implements InstallationVisitNotice {
  @ApiProperty({
    type: String,
    description:
      '«Instalación no realizada: {causa del catálogo}.», «Instalación no realizada.» sin causa, o «Visita cancelada.»',
    example: 'Instalación no realizada: Cliente ausente.',
  })
  reason!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  occurredAt!: Date;
}

export class LastContactSummaryDto {
  @ApiProperty({ type: String, format: 'date-time' })
  attemptedAt!: Date;

  @ApiProperty({ type: String })
  channel!: string;

  @ApiProperty({ type: String })
  result!: string;
}

export class ContactSummaryDto implements ContactSummary {
  @ApiProperty({ type: () => LastContactSummaryDto, nullable: true })
  lastContact!: LastContactSummaryDto | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'null en «Descartado» y «Cliente activo».',
  })
  nextContactAt!: Date | null;
}

export class ExpedienteDetailBootstrapDataDto {
  @ApiProperty({ type: ExpedienteDetailProjectionDto })
  expediente!: ExpedienteDetailProjection;

  @ApiProperty({ type: CompletenessResultDto })
  completeness!: CompletenessResult;

  @ApiProperty({ type: PipelineRecommendationDto, nullable: true })
  pipelineRecommendation!: PipelineRecommendation | null;

  @ApiProperty({ type: ExpedienteDetailOperationalMetadataDto })
  operationalMetadata!: ExpedienteDetailOperationalMetadata;

  @ApiProperty({ type: CurrentAttributionSummaryDto, nullable: true })
  currentAttribution!: CurrentAttributionSummary | null;

  @ApiProperty({ type: ResponsibilitySnapshotDto, nullable: true })
  responsibility!: ResponsibilitySnapshot | null;

  @ApiProperty({ type: SubscriberSummaryDto, nullable: true })
  subscriberSummary!: SubscriberSummary | null;

  @ApiProperty({ type: ConversionFailureSummaryDto, nullable: true })
  conversionFailure!: ConversionFailureSummary | null;

  @ApiProperty({
    type: InstallationVisitNoticeDto,
    nullable: true,
    description:
      'Por qué la oportunidad volvió a «Listo para instalación»: solo si su último cambio de etapa fue ese retroceso automático y sigue en ella; si no, null.',
  })
  installationVisitNotice!: InstallationVisitNotice | null;

  @ApiProperty({
    type: () => ContactSummaryDto,
    nullable: true,
    description: 'null con datos bloqueados.',
  })
  contactSummary!: ContactSummary | null;

  @ApiProperty({
    type: Boolean,
    description:
      'true si el usuario tiene crm.expedientes.transition y crm.expedientes.close_exception (cierre manual a CLIENTE_ACTIVO).',
  })
  canCloseByException!: boolean;
}

export class ExpedienteDetailBootstrapResponseDto {
  @ApiProperty({ type: ExpedienteDetailBootstrapDataDto })
  data!: ExpedienteDetailBootstrapDataDto;
}
