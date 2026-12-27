import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { Allow, IsInt, IsOptional, Max, Min } from 'class-validator';
import { z } from 'zod';
import type { AssuranceWorkQueue, ListMeta, ListTicketsOrder } from '@iwana/shared';
import {
  ASSURANCE_WORK_QUEUES,
  AssuranceWorkQueueSchema,
  SLA_POLICY_MAX_MINUTES,
  SLA_POLICY_TICKET_TYPES,
  ListTicketsOrderSchema,
  TICKET_LIST_SEARCH_MAX_LENGTH,
  TICKET_LIST_SEARCH_MIN_LENGTH,
  TicketListSearchSchema,
  TICKET_LIST_ORDERS,
  TicketFieldDecision,
  SlaBreachStatus,
  TicketPriority,
  TicketQueue,
  TicketRequesterType,
  TicketSource,
  TicketStatus,
  TicketSubjectType,
  TicketType,
} from '@iwana/shared';

// ─── Zod Schemas ─────────────────────────────────────────────────────────────

export const CreateTicketSchema = z
  .object({
    type: z.nativeEnum(TicketType),
    priority: z.nativeEnum(TicketPriority).optional().default(TicketPriority.NORMAL),
    source: z.nativeEnum(TicketSource).optional().default(TicketSource.MANUAL),
    subject: z.string().min(1).max(200),
    description: z.string().optional().nullable(),
    requesterType: z.nativeEnum(TicketRequesterType),
    requesterRefId: z.string().max(160).optional().nullable(),
    subjectType: z.nativeEnum(TicketSubjectType).optional().nullable(),
    subjectRefId: z.string().max(160).optional().nullable(),
    assignedUserId: z.string().guid().optional().nullable(),
    queueName: z.nativeEnum(TicketQueue).optional().nullable(),
    fieldDecision: z
      .nativeEnum(TicketFieldDecision)
      .optional()
      .default(TicketFieldDecision.NOT_REQUIRED),
    slaPolicyId: z.string().guid().optional().nullable(),
    /** Fecha de presentación de la PQR (spec 2026-11-29 §3.2.1); sin ella vale la creación. */
    // atajo: sin fecha mínima de presentación; agregar una si aparecen fechas absurdas en la operación.
    pqrReceivedAt: z
      .string()
      .datetime({ offset: true, message: 'Fecha de presentación inválida.' })
      .optional(),
    pqrReceivedAtReason: z.string().trim().min(5).max(500).optional(),
  })
  .refine((v) => !v.pqrReceivedAt || v.type === TicketType.PQR, {
    message: 'La fecha de presentación solo aplica a una PQR.',
    path: ['pqrReceivedAt'],
  })
  .refine((v) => !v.pqrReceivedAt || new Date(v.pqrReceivedAt).getTime() <= Date.now(), {
    message: 'La fecha de presentación no puede ser futura.',
    path: ['pqrReceivedAt'],
  })
  .refine((v) => !v.pqrReceivedAt || Boolean(v.pqrReceivedAtReason), {
    message: 'Si cambias la fecha de presentación, escribe la justificación.',
    path: ['pqrReceivedAtReason'],
  })
  .refine((v) => !v.pqrReceivedAtReason || Boolean(v.pqrReceivedAt), {
    message: 'La justificación solo aplica si cambias la fecha de presentación.',
    path: ['pqrReceivedAtReason'],
  });

/** Corrección posterior de la fecha de presentación de una PQR (spec 2026-11-29 §3.2.2). */
export const CorrectPqrReceivedAtSchema = z.object({
  receivedAt: z
    .string()
    .datetime({ offset: true, message: 'Fecha de presentación inválida.' })
    .refine(
      (v) => new Date(v).getTime() <= Date.now(),
      'La fecha de presentación no puede ser futura.',
    ),
  reason: z.string().trim().min(5).max(500),
});

export const UpdateTicketSchema = z.object({
  subject: z.string().min(1).max(200).optional(),
  description: z.string().optional().nullable(),
  priority: z.nativeEnum(TicketPriority).optional(),
  source: z.nativeEnum(TicketSource).optional(),
  requesterRefId: z.string().max(160).optional().nullable(),
  subjectType: z.nativeEnum(TicketSubjectType).optional().nullable(),
  subjectRefId: z.string().max(160).optional().nullable(),
  assignedUserId: z.string().guid().optional().nullable(),
  queueName: z.nativeEnum(TicketQueue).optional().nullable(),
  fieldDecision: z.nativeEnum(TicketFieldDecision).optional(),
});

export const TransitionTicketSchema = z
  .object({
    status: z.nativeEnum(TicketStatus),
    notes: z.string().optional().nullable(),
  })
  .refine(
    (data) => {
      // RESOLVED requiere notes no vacías
      if (data.status === TicketStatus.RESOLVED) {
        return typeof data.notes === 'string' && data.notes.trim().length > 0;
      }
      return true;
    },
    { message: 'El estado RESOLVED requiere notes con contenido', path: ['notes'] },
  );

export const AddCommentSchema = z.object({
  body: z.string().min(1),
  // Obligatorio: sin valor explícito no se adivina la visibilidad (falla cerrado).
  isInternal: z.boolean(),
});

/**
 * Campos de texto del comentario con adjuntos (`multipart/form-data`, spec MOD09 adjuntos
 * §2.2): en multipart todo llega como texto, así que `isInternal` se lee de "true"/"false".
 */
export const AddCommentWithAttachmentsSchema = z
  .object({
    body: z.string().min(1),
    isInternal: z.enum(['true', 'false']).transform((value) => value === 'true'),
  })
  .strict();
export type AddCommentWithAttachmentsInput = z.output<typeof AddCommentWithAttachmentsSchema>;

/** Enlace firmado de un adjunto: `inline` abre fotos y PDF; `attachment` fuerza la descarga. */
export const TicketAttachmentLinkQuerySchema = z
  .object({
    disposition: z.enum(['inline', 'attachment']).optional().default('inline'),
  })
  .strict();
export type TicketAttachmentLinkQuery = z.output<typeof TicketAttachmentLinkQuerySchema>;

export const RequestFieldServiceSchema = z.object({
  notes: z.string().optional().nullable(),
});

export const ASSIGNMENT_NOTE_MAX_LENGTH = 2000;

export const AssignTicketSchema = z
  .object({
    assignedUserId: z.string().guid().optional().nullable(),
    queueName: z.nativeEnum(TicketQueue).optional().nullable(),
    /** Nota opcional de la (re)asignación; se guarda en el payload del historial (CA-6). */
    note: z.string().trim().max(ASSIGNMENT_NOTE_MAX_LENGTH).optional().nullable(),
  })
  .refine(
    (value) => value.assignedUserId !== undefined || value.queueName !== undefined,
    'Debes enviar assignedUserId o queueName',
  );

export const LinkWorkOrderSchema = z.object({
  workOrderId: z.string().guid(),
  notes: z.string().optional().nullable(),
});

export const ListTicketsQuerySchema = z
  .object({
    status: z.nativeEnum(TicketStatus).optional(),
    type: z.nativeEnum(TicketType).optional(),
    priority: z.nativeEnum(TicketPriority).optional(),
    slaBreachStatus: z.nativeEnum(SlaBreachStatus).optional(),
    queueName: z.nativeEnum(TicketQueue).optional(),
    requesterRefId: z.string().max(160).optional(),
    subscriberId: z.string().guid().optional(),
    assignedUserId: z.string().guid().optional(),
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
    sortBy: z.string().optional(),
    sortDir: z.enum(['asc', 'desc']).optional(),
    /** Spec MOD05 pestaña Soporte §16 B-3: `urgency` ordena en servidor como la pestaña. */
    order: ListTicketsOrderSchema,
    /** Spec MOD10 bandeja §3 J: cola de trabajo; se combina con los filtros anteriores. */
    workQueue: AssuranceWorkQueueSchema.optional(),
    /** Spec MOD10 bandeja §3 K: número, asunto o cliente (este último con list, read o read_assigned de suscriptores). */
    search: TicketListSearchSchema.optional(),
  })
  .superRefine((value, ctx) => {
    // applySort reemplazaría el ORDER BY de urgencia: la combinación es ambigua y se rechaza.
    if (value.order === 'urgency' && value.sortBy) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sortBy'],
        message: 'sortBy no se combina con order=urgency',
      });
    }
  });

export type CreateTicketInput = z.input<typeof CreateTicketSchema>;
export type CorrectPqrReceivedAtInput = z.input<typeof CorrectPqrReceivedAtSchema>;
export type UpdateTicketInput = z.input<typeof UpdateTicketSchema>;
export type TransitionTicketInput = z.input<typeof TransitionTicketSchema>;
export type AddCommentInput = z.input<typeof AddCommentSchema>;
export type RequestFieldServiceInput = z.input<typeof RequestFieldServiceSchema>;
export type AssignTicketInput = z.input<typeof AssignTicketSchema>;
export type LinkWorkOrderInput = z.input<typeof LinkWorkOrderSchema>;
export type ListTicketsQueryInput = z.input<typeof ListTicketsQuerySchema>;

// ─── DTOs para OpenAPI y typing — validación real via ZodValidationPipe ──────

/**
 * DTO clase para NestJS (compatible con class-validator pipe).
 * La validación real la hace ZodValidationPipe con CreateTicketSchema.
 */
export class CreateTicketDto {
  @ApiProperty({ enum: TicketType })
  @Allow()
  type!: TicketType;

  @ApiPropertyOptional({ enum: TicketPriority, default: TicketPriority.NORMAL })
  @Allow()
  priority?: TicketPriority;

  @ApiPropertyOptional({ enum: TicketSource, default: TicketSource.MANUAL })
  @Allow()
  source?: TicketSource;

  @ApiProperty({ example: 'No hay conectividad en zona norte', maxLength: 200 })
  @Allow()
  subject!: string;

  @ApiPropertyOptional()
  @Allow()
  description?: string | null;

  @ApiProperty({ enum: TicketRequesterType })
  @Allow()
  requesterType!: TicketRequesterType;

  @ApiPropertyOptional({ maxLength: 160 })
  @Allow()
  requesterRefId?: string | null;

  @ApiPropertyOptional({ enum: TicketSubjectType })
  @Allow()
  subjectType?: TicketSubjectType | null;

  @ApiPropertyOptional({ maxLength: 160 })
  @Allow()
  subjectRefId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @Allow()
  assignedUserId?: string | null;

  @ApiPropertyOptional({ enum: TicketQueue })
  @Allow()
  queueName?: TicketQueue | null;

  @ApiPropertyOptional({ enum: TicketFieldDecision, default: TicketFieldDecision.NOT_REQUIRED })
  @Allow()
  fieldDecision?: TicketFieldDecision;

  @ApiPropertyOptional({ format: 'uuid' })
  @Allow()
  slaPolicyId?: string | null;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Solo PQR: fecha de presentación, nunca futura. Sin ella vale la creación. Si se envía, ' +
      'exige pqrReceivedAtReason.',
  })
  @Allow()
  pqrReceivedAt?: string;

  @ApiPropertyOptional({ minLength: 5, maxLength: 500 })
  @Allow()
  pqrReceivedAtReason?: string;
}

/**
 * DTO clase para NestJS (compatible con class-validator pipe).
 * La validación real la hace ZodValidationPipe con CorrectPqrReceivedAtSchema.
 */
export class CorrectPqrReceivedAtDto {
  @ApiProperty({ format: 'date-time', description: 'Fecha de presentación; nunca futura.' })
  @Allow()
  receivedAt!: string;

  @ApiProperty({ minLength: 5, maxLength: 500, description: 'Justificación; va al historial.' })
  @Allow()
  reason!: string;
}

/**
 * DTO clase para NestJS (compatible con class-validator pipe).
 * La validación real la hace ZodValidationPipe con UpdateTicketSchema.
 */
export class UpdateTicketDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @Allow()
  subject?: string;

  @ApiPropertyOptional()
  @Allow()
  description?: string | null;

  @ApiPropertyOptional({ enum: TicketPriority })
  @Allow()
  priority?: TicketPriority;

  @ApiPropertyOptional({ enum: TicketSource })
  @Allow()
  source?: TicketSource;

  @ApiPropertyOptional({ maxLength: 160 })
  @Allow()
  requesterRefId?: string | null;

  @ApiPropertyOptional({ enum: TicketSubjectType })
  @Allow()
  subjectType?: TicketSubjectType | null;

  @ApiPropertyOptional({ maxLength: 160 })
  @Allow()
  subjectRefId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @Allow()
  assignedUserId?: string | null;

  @ApiPropertyOptional({ enum: TicketQueue })
  @Allow()
  queueName?: TicketQueue | null;

  @ApiPropertyOptional({ enum: TicketFieldDecision })
  @Allow()
  fieldDecision?: TicketFieldDecision;
}

/**
 * DTO clase para NestJS (compatible con class-validator pipe).
 * La validación real la hace ZodValidationPipe con TransitionTicketSchema.
 */
export class TransitionTicketDto {
  @ApiProperty({ enum: TicketStatus })
  @Allow()
  status!: TicketStatus;

  @ApiPropertyOptional()
  @Allow()
  notes?: string | null;
}

/**
 * DTO clase para NestJS (compatible con class-validator pipe).
 * La validación real la hace ZodValidationPipe con AddCommentSchema.
 */
export class AddCommentDto {
  @ApiProperty({ example: 'Se reiniciaron los equipos de la zona.' })
  @Allow()
  body!: string;

  @ApiProperty({
    type: Boolean,
    description: 'Comentario interno — no visible al solicitante. Obligatorio.',
  })
  @Allow()
  isInternal!: boolean;
}

/**
 * DTO clase para NestJS (compatible con class-validator pipe).
 * La validación real la hace ZodValidationPipe con RequestFieldServiceSchema.
 */
export class RequestFieldServiceDto {
  @ApiPropertyOptional()
  @Allow()
  notes?: string | null;
}

/**
 * DTO clase para NestJS (compatible con class-validator pipe).
 * La validación real la hace ZodValidationPipe con CreateSlaPolicySchema.
 */
export class CreateSlaPolicyDto {
  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Si falta, se deriva del tipo y la prioridad',
  })
  @Allow()
  name?: string;

  @ApiPropertyOptional({
    enum: SLA_POLICY_TICKET_TYPES,
    nullable: true,
    description: 'null = cualquiera',
  })
  @Allow()
  appliesToType?: TicketType | null;

  @ApiPropertyOptional({ enum: TicketPriority, nullable: true, description: 'null = cualquiera' })
  @Allow()
  appliesToPriority?: TicketPriority | null;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: SLA_POLICY_MAX_MINUTES, example: 60 })
  @Allow()
  firstResponseMinutes!: number;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: SLA_POLICY_MAX_MINUTES, example: 480 })
  @Allow()
  resolutionMinutes!: number;

  @ApiPropertyOptional({ default: true })
  @Allow()
  isActive?: boolean;
}

/** La validación real la hace ZodValidationPipe con UpdateSlaPolicySchema. */
export class UpdateSlaPolicyDto {
  @ApiProperty({ format: 'date-time', description: 'El `updatedAt` que se leyó' })
  @Allow()
  expectedUpdatedAt!: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: SLA_POLICY_MAX_MINUTES })
  @Allow()
  firstResponseMinutes?: number;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: SLA_POLICY_MAX_MINUTES })
  @Allow()
  resolutionMinutes?: number;

  @ApiPropertyOptional()
  @Allow()
  isActive?: boolean;
}

/**
 * DTO clase para NestJS (compatible con class-validator pipe).
 * La validación real la hace ZodValidationPipe con AssignTicketSchema.
 */
export class AssignTicketDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @Allow()
  assignedUserId?: string | null;

  @ApiPropertyOptional({ enum: TicketQueue })
  @Allow()
  queueName?: TicketQueue | null;

  @ApiPropertyOptional({
    maxLength: ASSIGNMENT_NOTE_MAX_LENGTH,
    description: 'Nota opcional de la (re)asignación; se guarda en el historial',
  })
  @Allow()
  note?: string | null;
}

/**
 * DTO clase para NestJS (compatible con class-validator pipe).
 * La validación real la hace ZodValidationPipe con LinkWorkOrderSchema.
 */
export class LinkWorkOrderDto {
  @ApiProperty({ format: 'uuid' })
  @Allow()
  workOrderId!: string;

  @ApiPropertyOptional()
  @Allow()
  notes?: string | null;
}

/**
 * DTO clase para NestJS (compatible con class-validator pipe).
 * La validación real la hace ZodValidationPipe con ListTicketsQuerySchema.
 */
export class ListTicketsQueryDto {
  @ApiPropertyOptional({ enum: TicketStatus })
  @Allow()
  status?: TicketStatus;

  @ApiPropertyOptional({ enum: TicketType })
  @Allow()
  type?: TicketType;

  @ApiPropertyOptional({ enum: TicketPriority })
  @Allow()
  priority?: TicketPriority;

  @ApiPropertyOptional({ enum: SlaBreachStatus })
  @Allow()
  slaBreachStatus?: SlaBreachStatus;

  @ApiPropertyOptional({ enum: TicketQueue })
  @Allow()
  queueName?: TicketQueue;

  @ApiPropertyOptional({ maxLength: 160 })
  @Allow()
  requesterRefId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Allow()
  subscriberId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @Allow()
  assignedUserId?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Campo por el cual ordenar (ADR-065 Ola 1). Vacío = orden por defecto.',
  })
  @Allow()
  sortBy?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], description: 'Dirección de ordenamiento' })
  @Allow()
  sortDir?: 'asc' | 'desc';

  @ApiPropertyOptional({
    enum: TICKET_LIST_ORDERS,
    default: 'recent',
    description:
      'recent: más reciente primero. urgency: abiertos primero (vencido, en riesgo, prioridad, ' +
      'plazo más próximo, más antiguo); luego resueltos, cerrados y cancelados, el más reciente primero. ' +
      'urgency no admite sortBy (400).',
  })
  @Allow()
  order?: ListTicketsOrder;

  @ApiPropertyOptional({
    enum: ASSURANCE_WORK_QUEUES,
    description:
      'Cola de trabajo; se combina con los demás filtros. Activo = estado distinto de RESOLVED, ' +
      'CLOSED y CANCELLED. mine: activos asignados a quien consulta. dueSoon: plazo AT_RISK. ' +
      'waitingCustomer: PENDING_CUSTOMER. fieldService: FIELD_SERVICE_REQUESTED. unassigned: ' +
      'activos sin responsable. breached: plazo FIRST_RESPONSE_BREACHED o RESOLUTION_BREACHED ' +
      '(igual que breachedCount del resumen). all: todos los activos.',
  })
  @Allow()
  workQueue?: AssuranceWorkQueue;

  @ApiPropertyOptional({
    minLength: TICKET_LIST_SEARCH_MIN_LENGTH,
    maxLength: TICKET_LIST_SEARCH_MAX_LENGTH,
    example: 'TCK-0042',
    description:
      'Texto (se recorta) que busca en el número y el asunto del ticket y, con ' +
      'crm.subscribers.read, en el nombre del suscriptor solicitante. Nunca encuentra por nombre ' +
      'a un titular suprimido o con datos bloqueados.',
  })
  @Allow()
  search?: string;
}

export interface ListTicketsResponseDto {
  data: unknown[];
  /** @deprecated Usar meta.total */
  total: number;
  /** @deprecated Usar meta.page */
  page: number;
  /** @deprecated Usar meta.limit */
  limit: number;
  meta: ListMeta;
}

export const FindOrCreateInstallationTicketSchema = z.object({
  expedienteId: z.string().guid({ message: 'expedienteId debe ser UUID válido' }),
  expedienteFullName: z.string().min(1).max(200),
});

export type FindOrCreateInstallationTicketDto = z.infer<
  typeof FindOrCreateInstallationTicketSchema
>;
