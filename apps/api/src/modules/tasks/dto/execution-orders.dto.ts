import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow } from 'class-validator';
import { z } from 'zod';
import {
  EXECUTION_ORDER_ANNUL_REASON_MAX_LENGTH,
  EXECUTION_ORDER_ANNUL_REASON_MIN_LENGTH,
  EXECUTION_ORDER_ASSIGN_REASON_MAX_LENGTH,
  EXECUTION_ORDER_BLOCK_NOTE_MAX_LENGTH,
  EXECUTION_ORDER_BLOCK_REASON_CODES,
  EXECUTION_ORDER_BLOCK_RESOLUTION_CODES,
  EXECUTION_ORDER_HISTORY_RETENTION_FILTERS,
  EXECUTION_ORDER_NUMBER_SEARCH_MAX_LENGTH,
  EXECUTION_ORDER_QUEUES,
  EXECUTION_ORDER_RETENTION_EXTENSION_MONTHS,
  EXECUTION_ORDER_RETENTION_EXTENSION_REASON_CODES,
  ExecutionOrderItemAction,
  ExecutionOrderNumberSearchSchema,
  ExecutionOrderQueueSchema,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  InventoryDisposition,
  WfmWorkType,
  WorkOrderSourceContext,
} from '@iwana/shared';
import type {
  ExecutionOrderQueue,
  ExecutionOrderAllowedAction,
  ExecutionOrderBlockReasonCode,
  ExecutionOrderBlockResolutionCode,
  ExecutionOrderCommandReceipt,
  ExecutionOrderHistoryRetention,
  ExecutionOrderHistoryRetentionFilter,
  ExecutionOrderLastBlock,
  ExecutionOrderRetentionExtensionMonths,
  ExecutionOrderRetentionExtensionReasonCode,
  ExecutionOrderTemplateRequirement,
  InventoryReversalRejectionReasonCode,
} from '@iwana/shared';
import { ListMetaDto, MAX_LIMIT } from '../../../common/pagination';

/**
 * Patrones colombianos de PII que no deben aparecer en campos de texto libre.
 *
 * - Cédula: patrones como "CC 1234567890", "C.C. 12.345.678", "cdla NNNNNN"
 * - Teléfono: 10 dígitos que empiezan con 3 (celular) o patrones con +57
 *
 * Estas validaciones son de defensa en profundidad (SEC-F02/SEC-F03).
 * No reemplazan la política de que ningún texto libre debe contener PII.
 */
const COLOMBIAN_PII_PATTERNS = [
  // Patrón de cédula: CC/C.C./cédula seguido de dígitos
  /CC\s*[#.:]?\s*\d{6,12}/i,
  /C\.C\.\s*[#.:]?\s*\d{6,12}/i,
  /[Cc]édula\s*[#.:]?\s*\d{6,12}/i,
  /[Cc]dla\.?\s*\d{6,12}/i,
  // Números de celular colombiano: 10 dígitos que empiezan con 3
  /\b3\d{9}\b/,
  // Patrón con código +57
  /\+\s*5\s*7\s*\d{8,10}/,
  // Teléfono con formato (XXX) XXX XXXX o XXX-XXX-XXXX de 10 dígitos
  /\b[36]\d{2}[\s.-]?\d{3}[\s.-]?\d{4}\b/,
];

const noColombianPII = (value: string, ctx: z.RefinementCtx) => {
  for (const pattern of COLOMBIAN_PII_PATTERNS) {
    if (pattern.test(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'El texto no debe contener datos personales como números de identificación o teléfono.',
      });
      return;
    }
  }
};

/**
 * Campo de texto libre protegido: máximo 4000 caracteres, recortado,
 * sin PII colombiano detectable.
 */
export const safeTextField = (max: number) =>
  z.string().trim().max(max).superRefine(noColombianPII);

const UUID_VALUE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Código de causa sin PII. Un uuid se exceptúa: sus dígitos pueden coincidir con «CC 123456». */
const reasonCodeField = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .superRefine((value, ctx) => {
    if (!UUID_VALUE.test(value)) noColombianPII(value, ctx);
  });

export const StartExecutionOrderSchema = z
  .object({
    note: safeTextField(2000).optional().nullable(),
  })
  .strict();

export type StartExecutionOrderInput = z.infer<typeof StartExecutionOrderSchema>;

export class StartExecutionOrderDto {
  @ApiPropertyOptional()
  @Allow()
  note?: string | null;
}

export const RegisterFieldWorkSchema = z
  .object({
    activityType: z.string().trim().min(1).max(64),
    description: safeTextField(4000),
  })
  .strict();

export type RegisterFieldWorkInput = z.infer<typeof RegisterFieldWorkSchema>;

export class RegisterFieldWorkDto {
  @ApiProperty()
  @Allow()
  activityType!: string;

  @ApiProperty()
  @Allow()
  description!: string;
}

export const UpdateFieldWorkSchema = z
  .object({
    activityType: z.string().trim().min(1).max(64).optional(),
    description: safeTextField(4000).optional(),
  })
  .strict()
  .refine((value) => value.activityType !== undefined || value.description !== undefined, {
    message: 'Debe proporcionar al menos activityType o description.',
  });

export type UpdateFieldWorkInput = z.infer<typeof UpdateFieldWorkSchema>;

export class UpdateFieldWorkDto {
  @ApiPropertyOptional()
  @Allow()
  activityType?: string;

  @ApiPropertyOptional()
  @Allow()
  description?: string;
}

export const RegisterExecutionOrderItemUsageSchema = z
  .object({
    itemId: z.string().trim().min(1).max(160),
    technicianCustodyId: z.string().trim().min(1).max(160),
    quantity: z.coerce.number().int().positive().default(1),
    serialNumber: z.string().trim().max(160).optional().nullable(),
    requirementKey: z.string().trim().min(1).max(128).optional(),
    action: z.nativeEnum(ExecutionOrderItemAction),
    finalDisposition: z.nativeEnum(InventoryDisposition),
    stockMovementId: z.string().trim().max(160).optional().nullable(),
  })
  .strict();

export type RegisterExecutionOrderItemUsageInput = z.infer<
  typeof RegisterExecutionOrderItemUsageSchema
>;

export class RegisterExecutionOrderItemUsageDto {
  @ApiProperty()
  @Allow()
  itemId!: string;

  @ApiProperty({ default: 1, minimum: 1, type: 'integer' })
  @Allow()
  quantity!: number;

  @ApiPropertyOptional()
  @Allow()
  serialNumber?: string | null;

  @ApiPropertyOptional({ minLength: 1, maxLength: 128 })
  @Allow()
  requirementKey?: string;

  @ApiProperty()
  @Allow()
  technicianCustodyId!: string;

  @ApiProperty({ enum: ExecutionOrderItemAction })
  @Allow()
  action!: ExecutionOrderItemAction;

  @ApiProperty({ enum: InventoryDisposition })
  @Allow()
  finalDisposition!: InventoryDisposition;
}

export const ReverseExecutionOrderItemUsageSchema = z
  .object({
    reason: safeTextField(2000).refine((value) => value.length > 0, {
      message: 'El reverso exige un motivo operativo.',
    }),
  })
  .strict();

export type ReverseExecutionOrderItemUsageInput = z.infer<
  typeof ReverseExecutionOrderItemUsageSchema
>;

export class ReverseExecutionOrderItemUsageDto {
  @ApiProperty({ minLength: 1, maxLength: 2000 })
  @Allow()
  reason!: string;
}

export const CloseExecutionOrderSchema = z
  .object({
    result: z.nativeEnum(ExecutionOrderResult),
    reasonCode: reasonCodeField.optional(),
    summary: safeTextField(4000),
    closeNotes: safeTextField(4000).optional().nullable(),
    customerSignatureRef: z.string().trim().max(160).optional().nullable(),
    customerAcceptance: z
      .object({
        artifactId: z.string().trim().min(1).max(160),
        method: z.enum(['SIGNATURE', 'OTP', 'OTHER']),
      })
      .optional(),
    followUp: z
      .object({
        reasonCode: reasonCodeField,
        dueAt: z.string().datetime().optional(),
      })
      .optional(),
  })
  .strict();

export type CloseExecutionOrderInput = z.infer<typeof CloseExecutionOrderSchema>;

export class CloseExecutionOrderDto {
  @ApiProperty({ enum: ExecutionOrderResult })
  @Allow()
  result!: ExecutionOrderResult;

  @ApiPropertyOptional({
    description:
      'Obligatorio cuando el resultado es NOT_EXECUTED: id de una causa activa del catálogo ' +
      '`GET /wfm/non-realization-causes`. No admite datos personales.',
    maxLength: 64,
  })
  @Allow()
  reasonCode?: string;

  @ApiProperty()
  @Allow()
  summary!: string;

  @ApiPropertyOptional()
  @Allow()
  closeNotes?: string | null;

  @ApiPropertyOptional()
  @Allow()
  customerSignatureRef?: string | null;

  @ApiPropertyOptional()
  @Allow()
  customerAcceptance?: { artifactId: string; method: 'SIGNATURE' | 'OTP' | 'OTHER' };

  @ApiPropertyOptional()
  @Allow()
  followUp?: { reasonCode: string; dueAt?: string };
}

/**
 * MOD11 T2 — anulación por error (ADR-090 §D3, CA-10): motivo obligatorio.
 * Sin motivo se rechaza; el copy de los motivos es de AI-PROD-UX (spec §7).
 */
export const AnnulExecutionOrderSchema = z
  .object({
    // El mínimo se mide ya recortado. El servicio conserva su propio cinturón para llamantes
    // internos que eludan el schema.
    reason: safeTextField(EXECUTION_ORDER_ANNUL_REASON_MAX_LENGTH).refine(
      (value) => value.length >= EXECUTION_ORDER_ANNUL_REASON_MIN_LENGTH,
      {
        message: `El motivo exige al menos ${EXECUTION_ORDER_ANNUL_REASON_MIN_LENGTH} caracteres.`,
      },
    ),
  })
  .strict();

export type AnnulExecutionOrderInput = z.infer<typeof AnnulExecutionOrderSchema>;

export class AnnulExecutionOrderDto {
  @ApiProperty({
    minLength: EXECUTION_ORDER_ANNUL_REASON_MIN_LENGTH,
    maxLength: EXECUTION_ORDER_ANNUL_REASON_MAX_LENGTH,
  })
  @Allow()
  reason!: string;
}

export const AssignExecutionOrderSchema = z
  .object({
    assigneeType: z.enum(['TECHNICIAN', 'CREW']),
    assigneeId: z.string().guid(),
    reason: safeTextField(EXECUTION_ORDER_ASSIGN_REASON_MAX_LENGTH).optional().nullable(),
  })
  .strict();

export type AssignExecutionOrderInput = z.infer<typeof AssignExecutionOrderSchema>;

export class AssignExecutionOrderDto {
  @ApiProperty({ enum: ['TECHNICIAN', 'CREW'] }) @Allow() assigneeType!: 'TECHNICIAN' | 'CREW';
  @ApiProperty() @Allow() assigneeId!: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: EXECUTION_ORDER_ASSIGN_REASON_MAX_LENGTH,
    description: 'Obligatorio al reasignar una orden bloqueada.',
  })
  @Allow()
  reason?: string | null;
}

/** Nota del bloqueo o del desbloqueo: texto libre, con el filtro de datos personales. */
const blockNoteField = safeTextField(EXECUTION_ORDER_BLOCK_NOTE_MAX_LENGTH);
const BLOCK_NOTE_REQUIRED = { path: ['note'], message: 'Escribe una nota que explique el caso.' };

export const BlockExecutionOrderSchema = z
  .object({
    reasonCode: z.enum(EXECUTION_ORDER_BLOCK_REASON_CODES),
    note: blockNoteField.optional().nullable(),
  })
  .strict()
  .refine((value) => value.reasonCode !== 'OTHER' || Boolean(value.note), BLOCK_NOTE_REQUIRED);

export class BlockExecutionOrderDto {
  @ApiProperty({ enum: EXECUTION_ORDER_BLOCK_REASON_CODES })
  @Allow()
  reasonCode!: ExecutionOrderBlockReasonCode;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: EXECUTION_ORDER_BLOCK_NOTE_MAX_LENGTH,
    description: 'Obligatoria con OTHER. Sin datos personales.',
  })
  @Allow()
  note?: string | null;
}

export const UnblockExecutionOrderSchema = z
  .object({
    resolutionCode: z.enum(EXECUTION_ORDER_BLOCK_RESOLUTION_CODES),
    note: blockNoteField.optional().nullable(),
  })
  .strict()
  .refine((value) => value.resolutionCode !== 'OTHER' || Boolean(value.note), BLOCK_NOTE_REQUIRED);

export class UnblockExecutionOrderDto {
  @ApiProperty({ enum: EXECUTION_ORDER_BLOCK_RESOLUTION_CODES })
  @Allow()
  resolutionCode!: ExecutionOrderBlockResolutionCode;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: EXECUTION_ORDER_BLOCK_NOTE_MAX_LENGTH,
    description: 'Obligatoria con OTHER. Sin datos personales.',
  })
  @Allow()
  note?: string | null;
}

export const UnblockSupervisedExecutionOrderSchema = z
  .object({
    resolutionCode: z.enum(EXECUTION_ORDER_BLOCK_RESOLUTION_CODES),
    note: blockNoteField.refine((value) => value.length > 0, {
      message: BLOCK_NOTE_REQUIRED.message,
    }),
  })
  .strict();

export class UnblockSupervisedExecutionOrderDto {
  @ApiProperty({ enum: EXECUTION_ORDER_BLOCK_RESOLUTION_CODES })
  @Allow()
  resolutionCode!: ExecutionOrderBlockResolutionCode;

  @ApiProperty({
    minLength: 1,
    maxLength: EXECUTION_ORDER_BLOCK_NOTE_MAX_LENGTH,
    description: 'Siempre obligatoria. Sin datos personales.',
  })
  @Allow()
  note!: string;
}

export const ExtendExecutionOrderRetentionSchema = z
  .object({
    months: z.literal(EXECUTION_ORDER_RETENTION_EXTENSION_MONTHS),
    reason: z.enum(EXECUTION_ORDER_RETENTION_EXTENSION_REASON_CODES),
  })
  .strict();

export class ExtendExecutionOrderRetentionDto {
  @ApiProperty({
    type: 'integer',
    enum: EXECUTION_ORDER_RETENTION_EXTENSION_MONTHS,
    description: 'Meses que se suman al vencimiento actual.',
  })
  @Allow()
  months!: ExecutionOrderRetentionExtensionMonths;

  @ApiProperty({ enum: EXECUTION_ORDER_RETENTION_EXTENSION_REASON_CODES })
  @Allow()
  reason!: ExecutionOrderRetentionExtensionReasonCode;
}

/** Recibo de asignar, anular, bloquear, desbloquear (v1.10) y ampliar el plazo (v1.11). */
export class ExecutionOrderCommandReceiptDto implements ExecutionOrderCommandReceipt {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ExecutionOrderStatus })
  status!: ExecutionOrderStatus;

  @ApiProperty({ minimum: 1 })
  version!: number;
}

export const RegisterEvidenceSchema = z
  .object({
    mediaAssetId: z.string().guid(),
    evidenceType: z.enum(['PHOTO', 'DOCUMENT', 'SIGNATURE']),
    requirementKey: z.string().trim().min(1).max(128),
    expiresAt: z
      .string()
      .datetime()
      .max(128)
      .refine((value) => new Date(value).getTime() > Date.now(), {
        message: 'expiresAt debe ser una fecha futura.',
      }),
    capturedAt: z.string().datetime().nullable().optional(),
  })
  .strict();

export type RegisterEvidenceInput = z.infer<typeof RegisterEvidenceSchema>;

export class RegisterEvidenceDto {
  @ApiProperty() @Allow() mediaAssetId!: string;
  @ApiProperty({ enum: ['PHOTO', 'DOCUMENT', 'SIGNATURE'] })
  @Allow()
  evidenceType!: 'PHOTO' | 'DOCUMENT' | 'SIGNATURE';
  @ApiProperty({ minLength: 1, maxLength: 128 })
  @Allow()
  requirementKey!: string;
  @ApiProperty({
    format: 'date-time',
    description: 'Expiración del intento de evidencia; debe ser futura.',
  })
  @Allow()
  expiresAt!: string;
  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  @Allow()
  capturedAt?: string | null;
}

export const ListExecutionOrderEntriesSchema = z
  .object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional().default(25),
  })
  .strict();

export type ListExecutionOrderEntriesInput = z.infer<typeof ListExecutionOrderEntriesSchema>;

export class ListExecutionOrderEntriesQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1, description: 'Número de página (1-based).' })
  @Allow()
  page?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_LIMIT,
    default: 25,
    description: 'Número máximo de registros por página.',
  })
  @Allow()
  limit?: number;
}

export class ExecutionOrderActivityResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  activityType!: string;

  @ApiProperty()
  description!: string;

  @ApiPropertyOptional({ format: 'date-time' })
  occurredAt?: string;

  @ApiProperty({
    type: Object,
    example: { type: 'USER', id: 'user-001' },
  })
  actorRef!: { type: 'USER' | 'SYSTEM'; id: string };

  @ApiPropertyOptional({ type: Array })
  measurements?: Array<{ key: string; value: number | string | boolean; unit?: string }>;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class ExecutionOrderActivityPageDto {
  @ApiProperty({ type: [ExecutionOrderActivityResponseDto] })
  data!: ExecutionOrderActivityResponseDto[];

  @ApiProperty({ type: ListMetaDto })
  meta!: ListMetaDto;
}

export class ExecutionOrderItemUsageResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  itemId!: string;

  @ApiProperty({ type: String, nullable: true, maxLength: 128 })
  requirementKey!: string | null;

  @ApiProperty({ minimum: 1, type: 'integer' })
  quantity!: number;

  @ApiPropertyOptional()
  serial?: string;

  @ApiProperty({ enum: ExecutionOrderItemAction })
  action!: ExecutionOrderItemAction;

  @ApiProperty({ enum: InventoryDisposition })
  finalDisposition!: InventoryDisposition;

  @ApiProperty({ format: 'uuid' })
  inventoryRequestId!: string;

  @ApiProperty({ enum: ['PENDING', 'CONFIRMED', 'REJECTED'] })
  movementStatus!: 'PENDING' | 'CONFIRMED' | 'REJECTED';

  @ApiPropertyOptional({
    nullable: true,
    type: 'object',
    properties: {
      status: { enum: ['PENDING', 'CONFIRMED', 'REJECTED'] },
      requestedAt: { type: 'string', format: 'date-time' },
      rejectionReasonCode: { type: 'string', nullable: true },
    },
  })
  reversal?: {
    status: 'PENDING' | 'CONFIRMED' | 'REJECTED';
    requestedAt: string;
    rejectionReasonCode: InventoryReversalRejectionReasonCode | null;
  } | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class ExecutionOrderItemUsagePageDto {
  @ApiProperty({ type: [ExecutionOrderItemUsageResponseDto] })
  data!: ExecutionOrderItemUsageResponseDto[];

  @ApiProperty({ type: ListMetaDto })
  meta!: ListMetaDto;
}

export const ListExecutionOrderEvidencesSchema = ListExecutionOrderEntriesSchema;

export type ListExecutionOrderEvidencesInput = z.infer<typeof ListExecutionOrderEvidencesSchema>;

export class ListExecutionOrderEvidencesQueryDto extends ListExecutionOrderEntriesQueryDto {}

export class ExecutionOrderEvidenceResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['PENDING_ANALYSIS', 'AVAILABLE', 'REJECTED', 'EXPIRED'] })
  status!: 'PENDING_ANALYSIS' | 'AVAILABLE' | 'REJECTED' | 'EXPIRED';

  @ApiProperty({ enum: ['PHOTO', 'DOCUMENT', 'SIGNATURE'] })
  evidenceType!: 'PHOTO' | 'DOCUMENT' | 'SIGNATURE';

  @ApiProperty()
  requirementKey!: string;

  @ApiProperty({ format: 'uuid' })
  mediaAssetId!: string;

  @ApiProperty({ nullable: true, type: String })
  capturedAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  receivedAt!: string;

  @ApiProperty({
    nullable: true,
    enum: ['PENDING', 'PENDING_ANALYSIS', 'AVAILABLE', 'REJECTED', 'EXPIRED', 'CLAIM_FAILED'],
  })
  assetStatus!:
    | 'PENDING'
    | 'PENDING_ANALYSIS'
    | 'AVAILABLE'
    | 'REJECTED'
    | 'EXPIRED'
    | 'CLAIM_FAILED'
    | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class ExecutionOrderEvidencePageDto {
  @ApiProperty({ type: [ExecutionOrderEvidenceResponseDto] })
  data!: ExecutionOrderEvidenceResponseDto[];

  @ApiProperty({ type: ListMetaDto })
  meta!: ListMetaDto;
}

export class ExecutionOrderTemplateReferenceResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  key!: string;

  @ApiProperty({ minimum: 1 })
  version!: number;

  @ApiProperty()
  label!: string;

  /**
   * Requisitos congelados al crear la OT (snapshot inmutable). Se omite cuando
   * el snapshot no está disponible (OT legacy o snapshot no parseable).
   */
  @ApiPropertyOptional({ type: [Object] })
  requirements?: ExecutionOrderTemplateRequirement[];
}

export class ExecutionOrderScheduleResponseDto {
  /**
   * Nulable desde MOD11 E2 (contrato shared v1.3): la OT despachada sin cita
   * no tiene vínculo de agenda hasta E3. Nunca 500 por nulo: se emite null.
   */
  @ApiProperty({ format: 'uuid', nullable: true })
  eventId!: string | null;

  @ApiProperty({ type: Object, nullable: true })
  window!: { startAt: string; endAt: string } | null;

  @ApiPropertyOptional({ type: Object })
  plannedResource?: { type: 'TECHNICIAN' | 'CREW'; id: string };
}

export class ExecutionOrderAssigneeResponseDto {
  @ApiProperty({ enum: ['TECHNICIAN', 'CREW'] })
  type!: 'TECHNICIAN' | 'CREW';

  @ApiProperty()
  id!: string;

  @ApiPropertyOptional()
  displayLabel?: string;
}

export class ExecutionOrderSiteResponseDto {
  @ApiProperty()
  id!: string;

  /** v1.8: municipio de la OT o null (sin caer al nombre del cliente). */
  @ApiProperty({ type: String, nullable: true })
  label!: string | null;

  @ApiPropertyOptional()
  address?: string;
}

/** Ítem de estado por requisito (`ExecutionOrderRequirementStatus`, contrato v1.1). */
export class ExecutionOrderRequirementStatusResponseDto {
  @ApiProperty()
  requirementId!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty()
  kind!: string;

  @ApiProperty()
  satisfied!: boolean;

  @ApiPropertyOptional()
  reason?: string | undefined;
}

export class ExecutionOrderCompletionResponseDto {
  @ApiProperty({ minimum: 0, maximum: 100, type: Number })
  progress!: number;

  @ApiProperty({ minimum: 0, type: Number })
  completed!: number;

  @ApiProperty({ minimum: 0, type: Number })
  total!: number;

  /**
   * Estado por requisito (aditivo v1.1 del contrato, E2 aprobada spec §7).
   * Opcional y retrocompatible: se omite cuando la OT no tiene snapshot.
   */
  @ApiPropertyOptional({ type: [ExecutionOrderRequirementStatusResponseDto] })
  requirements?: ExecutionOrderRequirementStatusResponseDto[];

  @ApiPropertyOptional({ format: 'date-time' })
  startedAt?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  closedAt?: string;
}

/** Cliente de la OT (contrato v1.8). Sin teléfono ni documento. */
export class ExecutionOrderSubscriberLinkResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  displayName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  serviceAddress!: string | null;

  @ApiProperty({ type: String, nullable: true })
  municipality!: string | null;
}

/** Ticket de origen de la OT (contrato v1.8). */
export class ExecutionOrderSourceTicketLinkResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  number!: string;
}

/** Visita de la OT en Programación (contrato v1.8). */
export class ExecutionOrderVisitLinkResponseDto {
  @ApiProperty({ format: 'uuid' })
  scheduleEventId!: string;
}

/** Quién bloqueó o desbloqueó la orden (contrato v1.10). */
export class ExecutionOrderBlockActorResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional()
  displayLabel?: string;
}

/** Solución del último bloqueo (contrato v1.10). */
export class ExecutionOrderBlockResolutionResponseDto {
  @ApiProperty({ enum: EXECUTION_ORDER_BLOCK_RESOLUTION_CODES, nullable: true })
  resolutionCode!: ExecutionOrderBlockResolutionCode | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ format: 'date-time' })
  resolvedAt!: string;

  @ApiProperty({ type: ExecutionOrderBlockActorResponseDto, nullable: true })
  resolvedBy!: ExecutionOrderBlockActorResponseDto | null;
}

/** Último bloqueo de la orden (contrato v1.10). */
export class ExecutionOrderLastBlockResponseDto implements ExecutionOrderLastBlock {
  @ApiProperty({
    enum: EXECUTION_ORDER_BLOCK_REASON_CODES,
    nullable: true,
    description: 'Nulo en bloqueos anteriores a la lista cerrada de motivos.',
  })
  reasonCode!: ExecutionOrderBlockReasonCode | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ format: 'date-time' })
  blockedAt!: string;

  @ApiProperty({ type: ExecutionOrderBlockActorResponseDto, nullable: true })
  blockedBy!: ExecutionOrderBlockActorResponseDto | null;

  @ApiProperty({
    type: ExecutionOrderBlockResolutionResponseDto,
    nullable: true,
    description: 'Nula mientras no se haya desbloqueado.',
  })
  resolution!: ExecutionOrderBlockResolutionResponseDto | null;
}

/** Ampliación que cabe bajo el tope (contrato v1.11). */
export class ExecutionOrderRetentionOptionResponseDto {
  @ApiProperty({ type: 'integer', enum: EXECUTION_ORDER_RETENTION_EXTENSION_MONTHS })
  months!: ExecutionOrderRetentionExtensionMonths;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;
}

/** Hasta cuándo conserva el historial motivos, autores y notas (contrato v1.11). */
export class ExecutionOrderHistoryRetentionResponseDto implements ExecutionOrderHistoryRetention {
  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;

  @ApiProperty({ format: 'date-time', description: 'Vencimiento con el tope de meses ampliados.' })
  maxExpiresAt!: string;

  @ApiProperty({
    description: 'Falso si ya se borró algo o el plazo venció, aunque falte el borrado diario.',
  })
  available!: boolean;

  @ApiProperty({
    type: [ExecutionOrderRetentionOptionResponseDto],
    description: 'Ampliaciones que caben bajo el tope; vacía si el historial no está disponible.',
  })
  options!: ExecutionOrderRetentionOptionResponseDto[];
}

/** Respuesta tipada del detalle de una OT; una OT puede no tener plantilla. */
export class ExecutionOrderDetailResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  number!: string;

  @ApiProperty({ minimum: 1 })
  version!: number;

  @ApiProperty({ enum: ExecutionOrderStatus })
  status!: ExecutionOrderStatus;

  /**
   * MOD11 T2 (CA-09, contrato shared v1.4): distingue la anulación por error
   * de la cancelación operativa sobre el mismo `status = CANCELLED`.
   */
  @ApiProperty()
  annulled!: boolean;

  @ApiPropertyOptional({ enum: ExecutionOrderResult })
  result?: ExecutionOrderResult;

  @ApiProperty({ enum: WfmWorkType })
  workType!: WfmWorkType;

  @ApiProperty({ type: ExecutionOrderTemplateReferenceResponseDto, nullable: true })
  template!: ExecutionOrderTemplateReferenceResponseDto | null;

  @ApiProperty({ type: ExecutionOrderScheduleResponseDto })
  schedule!: ExecutionOrderScheduleResponseDto;

  @ApiPropertyOptional({ type: ExecutionOrderAssigneeResponseDto })
  assignee?: ExecutionOrderAssigneeResponseDto;

  @ApiProperty({ type: ExecutionOrderSiteResponseDto })
  site!: ExecutionOrderSiteResponseDto;

  @ApiProperty({ type: ExecutionOrderCompletionResponseDto })
  completion!: ExecutionOrderCompletionResponseDto;

  @ApiProperty({ enum: ['IN_SYNC', 'PENDING', 'DIVERGED', 'FAILED'] })
  syncState!: 'IN_SYNC' | 'PENDING' | 'DIVERGED' | 'FAILED';

  @ApiProperty({
    enum: ['NOT_REQUIRED', 'PENDING', 'CONFIRMED', 'REJECTED', 'DIVERGED'],
  })
  inventoryReconciliation!: 'NOT_REQUIRED' | 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'DIVERGED';

  @ApiProperty({ type: [String], nullable: true })
  allowedActions!: ExecutionOrderAllowedAction[] | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;

  /** v1.8: `null` sin `crm.subscribers.read`, `list` ni `read_assigned`, con titular bloqueado o suprimido, o sin suscriptor. */
  @ApiPropertyOptional({
    type: ExecutionOrderSubscriberLinkResponseDto,
    nullable: true,
    description:
      'Nulo sin crm.subscribers.read, list ni read_assigned, con titular bloqueado o suprimido, o si la OT no tiene suscriptor.',
  })
  subscriber?: ExecutionOrderSubscriberLinkResponseDto | null;

  /** v1.8: `null` sin `assurance.tickets.read` ni `read_assigned`, o sin ticket de origen. */
  @ApiPropertyOptional({
    type: ExecutionOrderSourceTicketLinkResponseDto,
    nullable: true,
    description:
      'Nulo sin assurance.tickets.read ni assurance.tickets.read_assigned, o si la OT no nace de un ticket.',
  })
  sourceTicket?: ExecutionOrderSourceTicketLinkResponseDto | null;

  /** v1.8: `null` sin `wfm.schedule.read` o sin evento de agenda. */
  @ApiPropertyOptional({
    type: ExecutionOrderVisitLinkResponseDto,
    nullable: true,
    description: 'Nulo sin wfm.schedule.read o si la OT no tiene evento de agenda.',
  })
  visit?: ExecutionOrderVisitLinkResponseDto | null;

  @ApiPropertyOptional({
    type: ExecutionOrderLastBlockResponseDto,
    nullable: true,
    description: 'Último bloqueo y su solución; nulo si la orden nunca se bloqueó.',
  })
  lastBlock?: ExecutionOrderLastBlockResponseDto | null;

  @ApiPropertyOptional({
    type: ExecutionOrderHistoryRetentionResponseDto,
    description: 'Se omite si la orden está abierta o su cierre no se puede calcular.',
  })
  historyRetention?: ExecutionOrderHistoryRetentionResponseDto;
}

export class EvidenceAssetUploadIntentDto {
  @ApiProperty() @Allow() mediaAssetId!: string;
  @ApiPropertyOptional() @Allow() mimeType?: string;
}

export const FollowUpSchema = z
  .object({
    reasonCode: z.string().trim().min(1).max(200).superRefine(noColombianPII),
    dueAt: z.string().datetime().optional().nullable(),
  })
  .strict();

export type FollowUpInput = z.infer<typeof FollowUpSchema>;

export class FollowUpDto {
  @ApiProperty() @Allow() reasonCode!: string;
  @ApiPropertyOptional() @Allow() dueAt?: string;
}

/**
 * El catálogo de causas vive en la operación de DLQ, no en el cliente. El
 * boundary HTTP acota su forma para impedir valores arbitrarios o payloads
 * extensibles; el servicio conserva el valor como metadata mínima.
 */
export const RedriveExecutionOrderEventSchema = z
  .object({
    causeCode: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[A-Z0-9][A-Z0-9_.:-]*$/u),
    ticketId: z.string().trim().min(1).max(160),
  })
  .strict();

export type RedriveExecutionOrderEventInput = z.infer<typeof RedriveExecutionOrderEventSchema>;

export class RedriveExecutionOrderEventDto {
  @ApiProperty({ minLength: 1, maxLength: 64, pattern: '^[A-Z0-9][A-Z0-9_.:-]*$' })
  @Allow()
  causeCode!: string;

  @ApiProperty({ minLength: 1, maxLength: 160 })
  @Allow()
  ticketId!: string;
}

// ─── F1 — Listado de OT (spec §4.7.1, ADR-065) ─────────────────────────────

/**
 * Query de `GET /tasks/execution-orders` (spec §4.7.1, ADR-065 §10).
 *
 * - `limit` default 20, tope 100; `page * limit <= 10_000` vía `clampPage`.
 * - `cursor` NO se acepta: `page` y `cursor` son excluyentes (ADR-065 §10) y
 *   el recurso declara `randomAccess: true`.
 * - `sortBy`/`sortDir` se aceptan por el pipeline uniforme de ADR-065 §17,
 *   pero con `sortableFields: []` el servicio los ignora (orden por defecto)
 *   y OpenAPI NO los anuncia (ADR-065 §22-bis punto 3). Poblar la lista
 *   blanca exige medición de p95 y autorización de AI-EM-ARCH.
 */
export const ListExecutionOrdersQuerySchema = z
  .object({
    status: z.nativeEnum(ExecutionOrderStatus).optional(),
    result: z.nativeEnum(ExecutionOrderResult).optional(),
    workType: z.nativeEnum(WfmWorkType).optional(),
    assigneeId: z.string().guid().optional(),
    organizationSiteId: z.string().guid().optional(),
    ticketId: z.string().trim().max(160).optional(),
    taskId: z.string().trim().max(160).optional(),
    visitRequestId: z.string().trim().max(160).optional(),
    windowFrom: z.string().datetime().optional(),
    windowTo: z.string().datetime().optional(),
    // v1.1 (spec 2026-11-19 colas §3 H/J): aditivos; sin ellos el listado no cambia.
    queue: ExecutionOrderQueueSchema.optional(),
    number: ExecutionOrderNumberSearchSchema.optional(),
    historyRetention: z.enum(EXECUTION_ORDER_HISTORY_RETENTION_FILTERS).optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional().default(20),
    sortBy: z.string().optional(),
    sortDir: z.enum(['asc', 'desc']).optional(),
  })
  .strict();

export type ListExecutionOrdersQueryInput = z.input<typeof ListExecutionOrdersQuerySchema>;

export class ListExecutionOrdersQueryDto {
  @ApiPropertyOptional({ enum: ExecutionOrderStatus })
  @Allow()
  status?: ExecutionOrderStatus;

  @ApiPropertyOptional({ enum: ExecutionOrderResult })
  @Allow()
  result?: ExecutionOrderResult;

  @ApiPropertyOptional({ enum: WfmWorkType })
  @Allow()
  workType?: WfmWorkType;

  @ApiPropertyOptional({ format: 'uuid', description: 'Técnico o cuadrilla.' })
  @Allow()
  assigneeId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Allow()
  organizationSiteId?: string;

  @ApiPropertyOptional()
  @Allow()
  ticketId?: string;

  @ApiPropertyOptional()
  @Allow()
  taskId?: string;

  @ApiPropertyOptional()
  @Allow()
  visitRequestId?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Desde (inclusive) sobre la ventana planificada.',
  })
  @Allow()
  windowFrom?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Hasta (inclusive) sobre la ventana planificada.',
  })
  @Allow()
  windowTo?: string;

  @ApiPropertyOptional({
    enum: EXECUTION_ORDER_QUEUES,
    description:
      'Cola de la bandeja, combinable con los demás filtros. Con cola la respuesta incluye `queueCounts` y ordena según la cola.',
  })
  @Allow()
  queue?: ExecutionOrderQueue;

  @ApiPropertyOptional({
    maxLength: EXECUTION_ORDER_NUMBER_SEARCH_MAX_LENGTH,
    pattern: '^[A-Za-z0-9._/-]+$',
    description: 'Búsqueda parcial por número de OT, sin distinguir mayúsculas. Solo el número.',
  })
  @Allow()
  number?: string;

  @ApiPropertyOptional({
    enum: EXECUTION_ORDER_HISTORY_RETENTION_FILTERS,
    description: 'Historial que vence en los próximos 30 días; anuladas, solo para quien ve todas.',
  })
  @Allow()
  historyRetention?: ExecutionOrderHistoryRetentionFilter;

  @ApiPropertyOptional({ minimum: 1, default: 1, description: 'Número de página (1-based).' })
  @Allow()
  page?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_LIMIT,
    default: 20,
    description: 'Número máximo de registros por página.',
  })
  @Allow()
  limit?: number;

  /**
   * Aceptados por `ListExecutionOrdersQuerySchema` (pipeline ADR-065 §17) pero
   * INTENCIONALMENTE sin `@ApiProperty`: con la lista blanca vacía el servidor
   * los ignora y OpenAPI no debe anunciarlos (ADR-065 §22-bis punto 3).
   * No añadir decorador Swagger aquí sin medición de p95 y autorización de
   * AI-EM-ARCH — el test `tasks.swagger.spec.ts` lo bloquea.
   */
  @Allow()
  sortBy?: string;

  @Allow()
  sortDir?: 'asc' | 'desc';
}

export class ExecutionOrderListWindowDto {
  @ApiProperty({ format: 'date-time' })
  startAt!: string;

  @ApiProperty({ format: 'date-time' })
  endAt!: string;
}

export class ExecutionOrderListScheduleDto {
  @ApiProperty({ format: 'uuid', nullable: true })
  eventId!: string | null;

  @ApiProperty({ type: ExecutionOrderListWindowDto, nullable: true })
  window!: ExecutionOrderListWindowDto | null;
}

export class ExecutionOrderListAssigneeDto {
  @ApiProperty({ enum: ['TECHNICIAN', 'CREW'] })
  type!: 'TECHNICIAN' | 'CREW';

  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional()
  displayLabel?: string;
}

/**
 * Fila de la bandeja (`ExecutionOrderListItem`, contrato
 * `execution-orders-list.ts` v1). Proyección mínima ADR-067: sin `completion`,
 * `syncState`, `inventoryReconciliation` (N+1 por fila), sin `serviceAddress`,
 * `workInstructions` ni contacto, sin `template*`.
 */
export class ExecutionOrderListItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  number!: string;

  @ApiProperty({ enum: ExecutionOrderStatus })
  status!: ExecutionOrderStatus;

  /**
   * MOD11 T2 (CA-09): en la bandeja solo puede ser true con el filtro
   * `historyRetention` y viendo todas las órdenes; si no, el WHERE las excluye.
   */
  @ApiProperty()
  annulled!: boolean;

  @ApiPropertyOptional({ enum: ExecutionOrderResult })
  result?: ExecutionOrderResult;

  @ApiProperty({ enum: WfmWorkType })
  workType!: WfmWorkType;

  @ApiProperty({ type: ExecutionOrderListScheduleDto })
  schedule!: ExecutionOrderListScheduleDto;

  @ApiPropertyOptional({ type: ExecutionOrderListAssigneeDto })
  assignee?: ExecutionOrderListAssigneeDto;

  @ApiProperty()
  customerDisplayLabel!: string;

  @ApiProperty({ nullable: true })
  municipality!: string | null;

  @ApiProperty({ nullable: true })
  ticketId!: string | null;

  @ApiProperty({ nullable: true })
  taskId!: string | null;

  @ApiProperty({ nullable: true })
  visitRequestId!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

export class ExecutionOrderQueueCountsDto implements Record<ExecutionOrderQueue, number> {
  @ApiProperty({ minimum: 0 }) ALL!: number;
  @ApiProperty({ minimum: 0 }) ACTIVE!: number;
  @ApiProperty({ minimum: 0 }) TO_SCHEDULE!: number;
  @ApiProperty({ minimum: 0 }) UNASSIGNED!: number;
  @ApiProperty({ minimum: 0 }) TODAY!: number;
  @ApiProperty({ minimum: 0 }) MINE!: number;
  @ApiProperty({ minimum: 0 }) OVERDUE!: number;
}

export class ExecutionOrderListPageDto {
  @ApiProperty({ type: [ExecutionOrderListItemDto] })
  data!: ExecutionOrderListItemDto[];

  @ApiProperty({ type: ListMetaDto })
  meta!: ListMetaDto;

  @ApiPropertyOptional({
    type: ExecutionOrderQueueCountsDto,
    description:
      'Solo cuando la petición trae `queue`: total por cola con los mismos filtros y alcance.',
  })
  queueCounts?: ExecutionOrderQueueCountsDto;
}

// ─── E2 — Puerta de despacho (ADR-091 §D1, spec §3.1/§3.6.1/§3.8) ────────────

/**
 * Orígenes con camino de despacho. `PROVISIONING` no tiene ninguno (spec §3.8,
 * decisión E2: se retira, no se le inventa uno) y se rechaza en el refine con
 * `ORIGIN_WITHOUT_PATH`, no con un genérico de enum.
 */
const DISPATCHABLE_ORIGIN_CONTEXTS = [
  WorkOrderSourceContext.CRM,
  WorkOrderSourceContext.ASSURANCE,
  WorkOrderSourceContext.TASKS,
  WorkOrderSourceContext.MANUAL,
] as const;

export const DispatchExecutionOrderSchema = z
  .object({
    // Explícito y sin default: heredar `MANUAL` haría indistinguible «se creó
    // a mano» de «nadie declaró nada» (spec §3.8). Ausente = 400.
    originContext: z
      .nativeEnum(WorkOrderSourceContext)
      .refine(
        (value): boolean =>
          value !== WorkOrderSourceContext.PROVISIONING &&
          value !== WorkOrderSourceContext.MIGRATION,
        {
          message:
            'PROVISIONING y MIGRATION no tienen camino de despacho: PROVISIONING se retira (MOD11-ORIGEN-OT §3.8) y MIGRATION solo lo declara la importación.',
          params: { code: 'ORIGIN_WITHOUT_PATH' },
        },
      ),
    originRefId: z.string().trim().max(160).optional().nullable(),
    workType: z.nativeEnum(WfmWorkType),
    // Obligatoria (spec §3.6.1): sin sede la OT nace muerta —visible pero
    // inasignable por el fail-closed de `assertSupervisionScope`—.
    organizationSiteId: z.string().guid(),
    customerDisplayLabel: z.string().trim().min(1).max(160),
    serviceAddress: z.string().trim().max(500).optional().nullable(),
    municipality: z.string().trim().max(160).optional().nullable(),
    sector: z.string().trim().max(160).optional().nullable(),
    workSummary: safeTextField(500),
    workInstructions: safeTextField(4000).optional().nullable(),
    ticketId: z.string().trim().max(160).optional().nullable(),
    taskId: z.string().trim().max(160).optional().nullable(),
    subscriberId: z.string().guid().optional().nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    // Trazabilidad (decisión E2 §3.8): quien declara un origen aguas arriba
    // entrega su referencia; solo MANUAL puede nacer sin ella.
    if (value.originContext !== WorkOrderSourceContext.MANUAL) {
      const ref = value.originRefId?.trim() ?? '';
      if (!ref) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['originRefId'],
          message: `El origen ${value.originContext} exige originRefId: sin referencia la trazabilidad se pierde.`,
          params: { code: 'ORIGIN_REF_REQUIRED' },
        });
      }
    }
  });

export type DispatchExecutionOrderInput = z.infer<typeof DispatchExecutionOrderSchema>;

export class DispatchExecutionOrderDto {
  @ApiProperty({ enum: WorkOrderSourceContext })
  @Allow()
  originContext!: WorkOrderSourceContext;

  @ApiPropertyOptional({ maxLength: 160 })
  @Allow()
  originRefId?: string | null;

  @ApiProperty({ enum: WfmWorkType })
  @Allow()
  workType!: WfmWorkType;

  @ApiProperty({ format: 'uuid' })
  @Allow()
  organizationSiteId!: string;

  @ApiProperty({ maxLength: 160 })
  @Allow()
  customerDisplayLabel!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @Allow()
  serviceAddress?: string | null;

  @ApiPropertyOptional({ maxLength: 160 })
  @Allow()
  municipality?: string | null;

  @ApiPropertyOptional({ maxLength: 160 })
  @Allow()
  sector?: string | null;

  @ApiProperty({ maxLength: 500 })
  @Allow()
  workSummary!: string;

  @ApiPropertyOptional({ maxLength: 4000 })
  @Allow()
  workInstructions?: string | null;

  @ApiPropertyOptional({ maxLength: 160 })
  @Allow()
  ticketId?: string | null;

  @ApiPropertyOptional({ maxLength: 160 })
  @Allow()
  taskId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @Allow()
  subscriberId?: string | null;
}

export class DispatchExecutionOrderReceiptDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  number!: string;

  @ApiProperty({ enum: ExecutionOrderStatus })
  status!: ExecutionOrderStatus;

  @ApiProperty({ enum: WorkOrderSourceContext })
  originContext!: WorkOrderSourceContext;

  @ApiProperty({ nullable: true })
  originRefId!: string | null;

  @ApiProperty({ enum: WfmWorkType })
  workType!: WfmWorkType;

  @ApiProperty({ format: 'uuid' })
  organizationSiteId!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}
