import {
  ExecutionOrderItemAction,
  ExecutionOrderResult,
  ExecutionOrderStatus,
} from '../../enums/operations';
import { InventoryDisposition } from '../../enums/inventory';
import { WfmWorkType, WorkOrderSourceContext } from '../../enums/wfm';
import { ListMeta } from '../../dto/pagination.dto';
import type { ExecutionOrderRequirementStatus } from './execution-orders-completion';
import { z } from 'zod';

/**
 * Contrato de API tipado congelado de MOD11 — OT de ejecución.
 *
 * Fuentes normativas:
 * - ADR-068: Sincronización de OT de ejecución y proyecciones operativas.
 * - Spec API: docs/specs/2026-07-27-mod09-mod11-ot-instalacion-contrato-api.md
 *
 * Este archivo es la fuente de verdad del contrato v1.11. Los DTOs del controlador
 * y el OpenAPI máquina-legible se derivan de aquí. No modificar sin versionar.
 *
 * Historial:
 * - v1: congelado inicial.
 * - v1.1 (2026-09-14, E2 aprobada por el CTO, spec §7): `ExecutionOrderCompletionView`
 *   gana el campo opcional y aditivo `requirements` (tipo en el archivo hermano
 *   `execution-orders-completion.ts`). Ningún campo existente cambia ni pasa a requerido.
 * - v1.2 (2026-09-14, MOD11 T1 B1, ADR-088 + spec §4.3): la variante `MATERIAL` de
 *   `ExecutionOrderTemplateRequirement` gana el campo opcional y aditivo
 *   `finalDisposition` (disposición final exigida al consumo). Un requisito que no
 *   la declara se comporta exactamente como en v1.1. Ningún campo existente cambia
 *   ni pasa a requerido.
 * - v1.3 (2026-09-15, MOD11 E2, ADR-091 §D1/D5): `ExecutionOrderScheduleView`
 *   admite OT sin cita —`eventId` y `window` pasan a nulables—. Una OT en
 *   `CREATED` despachada sin ventana emite `eventId: null` y `window: null`;
 *   ningún lector debe asumirlos presentes. Nace `DispatchExecutionOrderCommand`
 *   / `DispatchExecutionOrderReceipt` (puerta de despacho, sin ventana).
 * - v1.4 (2026-09-15, MOD11 T2, ADR-090 §D3): la anulación por error viaja
 *   sobre `status = CANCELLED` + discriminador `annulled` (migración 136),
 *   sin estado terminal nuevo. Nacen `ExecutionOrderCancelledV1` y
 *   `ExecutionOrderAnnulledV1` (hechos de dominio; la cancelación ya no es
 *   silenciosa). Ningún campo existente cambia ni pasa a requerido.
 * - v1.5 (2026-10-06, MOD11 historial MATERIAL): `RegisterItemUsageCommand`
 *   acepta `requirementKey` opcional y `ExecutionOrderItemUsage` devuelve
 *   `requirementKey: string | null`. Los registros anteriores quedan nulos;
 *   no se les atribuye una clave retroactivamente.
 * - v1.6 (2026-10-06, MOD11 ↔ MOD12 consumo de OT): nace
 *   `InventoryConsumptionRequestedV2` con contexto completo, esquema Zod runtime
 *   y motivo tipado de rechazo. Los eventos V1 permanecen sin cambios.
 * - v1.7 (2026-10-10, MOD11 ↔ MOD12 reverso de consumo): nacen el comando,
 *   los eventos tipados de reverso y su validación Zod; la proyección de línea
 *   expone el estado del reverso sin sacar el motivo de MOD11.
 * - v1.8 (2026-11-18, MOD11 consola densidad y enlaces, spec 2026-11-18 §4):
 *   `ExecutionOrderDetail` gana `subscriber`, `sourceTicket` y `visit`, opcionales
 *   y nulables. El backend los emite siempre; son `null` sin el permiso del módulo
 *   destino, con titular bloqueado o suprimido (suscriptor) o sin origen. Sin
 *   teléfono ni documento. `visit` es solo enlace de presentación condicionado
 *   al permiso de Programación: `schedule.eventId` sigue viajando como hasta
 *   ahora, sin esa condición (M-3). `site.label` pasa a `string | null`: es el
 *   municipio y ya no cae al nombre del cliente (H-1, decisión del usuario).
 * - v1.9 (2026-12-21, MOD05 cierre de oportunidad, spec 2026-12-21 R6): MOD11 empieza a
 *   producir `VisitScheduledV1` (la OT nace o se vincula con una cita) y
 *   `VisitWindowChangedV1` (reagendamiento), con `aggregateId` = OT. Los tipos ya existían
 *   sin productor: ningún campo cambia.
 * - v1.10 (2027-01-01, MOD11 acciones de órdenes, entrega B): acciones `ANNUL` y
 *   `UNBLOCK_SUPERVISED`; listas cerradas de motivos de bloqueo y de soluciones;
 *   `ExecutionOrderDetail` gana `lastBlock`; asignar, anular, bloquear y desbloquear
 *   devuelven `ExecutionOrderCommandReceipt`. `reason` de `ExecutionOrderAnnulledV1`
 *   pasa a opcional y deja de emitirse: el motivo es texto libre y vive en la orden.
 * - v1.11 (2027-01-01, MOD11 ampliar el plazo del historial): acción `EXTEND_RETENTION`,
 *   `ExtendExecutionOrderRetentionCommand` con lista cerrada de motivos, y
 *   `ExecutionOrderDetail` gana `historyRetention`, opcional. Ningún campo existente cambia.
 */

/** Acciones que el servidor puede ofrecer a la UI según política; no reemplazan la autorización. */
export type ExecutionOrderAllowedAction =
  | 'ASSIGN'
  | 'REASSIGN'
  | 'START'
  | 'REGISTER_ACTIVITY'
  | 'REGISTER_ITEM_USAGE'
  | 'REGISTER_EVIDENCE'
  | 'BLOCK'
  | 'UNBLOCK'
  | 'UNBLOCK_SUPERVISED'
  | 'ANNUL'
  | 'CLOSE'
  | 'CREATE_FOLLOW_UP'
  | 'OPEN'
  | 'REVERSE_ITEM_USAGE'
  | 'EXTEND_RETENTION';

export interface ExecutionOrderTemplateReference {
  id: string;
  key: string;
  version: number;
  label: string;
  /**
   * Requisitos congelados al crear la OT (snapshot inmutable, DATA-P1-3).
   * Aditivo v1.x: se omite cuando el snapshot no está disponible; el portal
   * no debe consultar el catálogo vivo de plantillas para operar la OT.
   */
  requirements?: ExecutionOrderTemplateRequirement[];
}

export interface ExecutionOrderScheduleView {
  /**
   * Vínculo de agenda, no identidad (ADR-091 §D1). Nulo en OT despachadas sin
   * cita (MOD11 E2): la ventana llega después (E3). Los lectores deben tolerar
   * el nulo y responder 200; E4 decide la presentación «sin ventana».
   */
  eventId: string | null;
  /** Ventana planificada; nula hasta que la OT se agenda (E3). */
  window: { startAt: string; endAt: string } | null;
  plannedResource?: { type: 'TECHNICIAN' | 'CREW'; id: string };
}

/**
 * Puerta de despacho (MOD11 E2, ADR-091 §D1): la OT nace de la necesidad —
 * origen explícito, tipo de trabajo y sitio obligatorio—, sin cita ni técnico.
 * Sin `scheduleEventId`, sin ventana y sin responsable: esos llegan después
 * (asignación supervisada, agenda E3). `originContext` es obligatorio y nunca
 * hereda el default `MANUAL`; `PROVISIONING` no tiene camino y se rechaza.
 */
export interface DispatchExecutionOrderCommand {
  originContext: WorkOrderSourceContext;
  originRefId?: string | null;
  workType: WfmWorkType;
  organizationSiteId: string;
  customerDisplayLabel: string;
  serviceAddress?: string | null;
  municipality?: string | null;
  sector?: string | null;
  workSummary: string;
  workInstructions?: string | null;
  ticketId?: string | null;
  taskId?: string | null;
  subscriberId?: string | null;
}

/** Recibo del despacho: la OT nace en `CREATED`, sin vínculo de agenda. */
export interface DispatchExecutionOrderReceipt {
  id: string;
  number: string;
  status: ExecutionOrderStatus;
  originContext: WorkOrderSourceContext;
  originRefId: string | null;
  workType: WfmWorkType;
  organizationSiteId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionOrderAssigneeView {
  type: 'TECHNICIAN' | 'CREW';
  id: string;
  displayLabel?: string;
}

export interface ExecutionOrderTemplateRequirementBase {
  key: string;
  label: string;
  required: boolean;
}

export type ExecutionOrderTemplateRequirement =
  | (ExecutionOrderTemplateRequirementBase & {
      kind: 'FIELD';
      fieldType: 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'SELECT';
      options?: string[];
    })
  | (ExecutionOrderTemplateRequirementBase & {
      kind: 'ACTIVITY';
      activityType: string;
    })
  | (ExecutionOrderTemplateRequirementBase & {
      kind: 'MEASUREMENT';
      measurement: 'NUMBER' | 'TEXT';
      unit?: string;
    })
  | (ExecutionOrderTemplateRequirementBase & {
      kind: 'EVIDENCE';
      evidenceType: 'PHOTO' | 'DOCUMENT' | 'SIGNATURE';
    })
  | (ExecutionOrderTemplateRequirementBase & {
      kind: 'MATERIAL';
      itemCategory: string;
      /**
       * Disposición final exigida al consumo (aditivo v1.2, MOD11 T1 B1,
       * ADR-088 + spec §4.3). Opcional: cuando se declara, el consumo debe
       * coincidir además en `finalDisposition`; cuando se omite, el requisito
       * se comporta exactamente como en v1.1.
       */
      finalDisposition?: InventoryDisposition;
    })
  | (ExecutionOrderTemplateRequirementBase & {
      kind: 'COMPLIANCE';
      policyKey: string;
    })
  | (ExecutionOrderTemplateRequirementBase & {
      kind: 'PROVISIONING';
    });

export interface ExecutionOrderTemplateVersion {
  id: string;
  templateId: string;
  key: string;
  version: number;
  label: string;
  workType: WfmWorkType;
  status: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  effectiveFrom?: string;
  requirements: ExecutionOrderTemplateRequirement[];
  reasonCatalogs: string[];
  publishedAt?: string;
  retiredAt?: string;
}

export interface ExecutionOrderSiteView {
  id: string;
  /**
   * v1.8: municipio de la OT o `null`. Antes caía al nombre del cliente
   * guardado en la OT, que podía ser de un titular bloqueado (H-1). Ampliación
   * nulable: los lectores deben tolerar `null` (el portal ya usa `label || …`).
   */
  label: string | null;
  address?: string;
}

export interface ExecutionOrderCompletionView {
  /** Porcentaje canónico calculado por backend sobre requisitos requeridos (0-100). */
  progress: number;
  /** Cantidad de requisitos requeridos satisfechos; no es un porcentaje. El backend siempre lo publica. */
  completed?: number;
  /** Cantidad total de requisitos requeridos; no es un porcentaje. El backend siempre lo publica. */
  total?: number;
  /**
   * Estado por requisito, publicado por `getCompletion` desde `evaluation.allEvaluations`.
   * Aditivo v1.1 (E2 aprobada, spec §7): opcional y retrocompatible — las OT sin
   * snapshot (legacy) lo omiten y ningún consumidor actual se rompe.
   */
  requirements?: ExecutionOrderRequirementStatus[];
  startedAt?: string;
  closedAt?: string;
}

/**
 * Cliente de la OT (v1.8). Solo con alguna de `CRM_SUBSCRIBER_EMBED_READ_PERMISSIONS`
 * (`crm.subscribers.list`, `.read` o `.read_assigned`) y titular no bloqueado
 * ni suprimido; si no, el campo del detalle es `null`. El nombre lo resuelve CRM;
 * dirección del servicio y municipio son los de la propia OT.
 */
export interface ExecutionOrderSubscriberLink {
  id: string;
  displayName: string | null;
  serviceAddress: string | null;
  municipality: string | null;
}

/** Ticket de origen (v1.8). Solo con `assurance.tickets.read`. */
export interface ExecutionOrderSourceTicketLink {
  id: string;
  number: string;
}

/**
 * Visita en Programación (v1.8): enlace de presentación. Solo si la OT tiene
 * evento y con `wfm.schedule.read`. No sustituye ni condiciona `schedule.eventId`.
 */
export interface ExecutionOrderVisitLink {
  scheduleEventId: string;
}

/** Motivos de bloqueo que acepta la API (v1.10). `OTHER` exige nota. */
export const EXECUTION_ORDER_BLOCK_REASON_CODES = [
  'CUSTOMER_UNAVAILABLE',
  'SITE_ACCESS',
  'MISSING_MATERIAL',
  'UNSAFE_CONDITIONS',
  'NETWORK_UNAVAILABLE',
  'SUPPORT_NEEDED',
  'OTHER',
] as const;

export type ExecutionOrderBlockReasonCode = (typeof EXECUTION_ORDER_BLOCK_REASON_CODES)[number];

/** Soluciones de un bloqueo que acepta la API (v1.10). `OTHER` exige nota. */
export const EXECUTION_ORDER_BLOCK_RESOLUTION_CODES = [
  'CUSTOMER_AVAILABLE',
  'ACCESS_RESTORED',
  'RESOURCE_AVAILABLE',
  'CONDITIONS_OK',
  'OTHER',
] as const;

export type ExecutionOrderBlockResolutionCode =
  (typeof EXECUTION_ORDER_BLOCK_RESOLUTION_CODES)[number];

/** Longitud máxima de la nota de bloqueo o desbloqueo. */
export const EXECUTION_ORDER_BLOCK_NOTE_MAX_LENGTH = 500;

/** Largo del motivo de anulación, ya recortado, y del de asignación. */
export const EXECUTION_ORDER_ANNUL_REASON_MIN_LENGTH = 10;
export const EXECUTION_ORDER_ANNUL_REASON_MAX_LENGTH = 500;
export const EXECUTION_ORDER_ASSIGN_REASON_MAX_LENGTH = 255;

/** Quién bloqueó o desbloqueó; sin etiqueta si la persona ya no se puede resolver. */
export interface ExecutionOrderBlockActor {
  id: string;
  displayLabel?: string;
}

/**
 * Último bloqueo de la orden (v1.10). Los códigos son `null` en registros anteriores a la lista
 * cerrada y la persona es `null` cuando el registro ya se anonimizó.
 */
export interface ExecutionOrderLastBlock {
  reasonCode: ExecutionOrderBlockReasonCode | null;
  note: string | null;
  blockedAt: string;
  blockedBy: ExecutionOrderBlockActor | null;
  /** `null` mientras no se haya desbloqueado, y también si la orden se anuló estando bloqueada. */
  resolution: {
    resolutionCode: ExecutionOrderBlockResolutionCode | null;
    note: string | null;
    resolvedAt: string;
    resolvedBy: ExecutionOrderBlockActor | null;
  } | null;
}

/** Meses que se pueden sumar en cada ampliación del plazo del historial (v1.11). */
export const EXECUTION_ORDER_RETENTION_EXTENSION_MONTHS = [6, 12] as const;

export type ExecutionOrderRetentionExtensionMonths =
  (typeof EXECUTION_ORDER_RETENTION_EXTENSION_MONTHS)[number];

/** Tope de meses ampliados por orden (v1.11); el CHECK de la base fija el mismo. */
export const EXECUTION_ORDER_RETENTION_MAX_EXTENSION_MONTHS = 24;

/** Motivos para ampliar el plazo del historial (v1.11). Lista cerrada, sin texto libre. */
export const EXECUTION_ORDER_RETENTION_EXTENSION_REASON_CODES = [
  'CLAIM_IN_PROGRESS',
  'WARRANTY',
  'INTERNAL_REVIEW',
  'AUTHORITY_REQUEST',
] as const;

export type ExecutionOrderRetentionExtensionReasonCode =
  (typeof EXECUTION_ORDER_RETENTION_EXTENSION_REASON_CODES)[number];

/**
 * Hasta cuándo conserva el historial motivos, autores y notas (v1.11). Las fechas las calcula el
 * servidor: el cliente no suma meses.
 */
export interface ExecutionOrderHistoryRetention {
  expiresAt: string;
  /** Vencimiento con el tope de meses ampliados. */
  maxExpiresAt: string;
  /** `false` si ya se borró algo o el plazo venció, aunque el borrado diario aún no haya corrido. */
  available: boolean;
  /** Ampliaciones que caben bajo el tope, con la fecha que resulta; vacía si no está disponible. */
  options: Array<{ months: ExecutionOrderRetentionExtensionMonths; expiresAt: string }>;
}

/** Recibo de asignar, anular, bloquear, desbloquear (v1.10) y ampliar el plazo del historial (v1.11). */
export interface ExecutionOrderCommandReceipt {
  id: string;
  status: ExecutionOrderStatus;
  version: number;
}

export interface ExecutionOrderDetail {
  id: string;
  number: string;
  version: number;
  status: ExecutionOrderStatus;
  /**
   * Anulación por error (ADR-090 §D3, migración 136): `status = CANCELLED`
   * con `annulled = true` es un hecho distinto de la cancelación operativa.
   * La anulada sale de la bandeja, permanece consultable y se excluye del
   * cálculo de cancelación.
   */
  annulled: boolean;
  result?: ExecutionOrderResult;
  workType: WfmWorkType;
  template: ExecutionOrderTemplateReference | null;
  schedule: ExecutionOrderScheduleView;
  assignee?: ExecutionOrderAssigneeView;
  site: ExecutionOrderSiteView;
  completion: ExecutionOrderCompletionView;
  syncState: 'IN_SYNC' | 'PENDING' | 'DIVERGED' | 'FAILED';
  inventoryReconciliation: 'NOT_REQUIRED' | 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'DIVERGED';
  allowedActions: ExecutionOrderAllowedAction[] | null;
  createdAt: string;
  updatedAt: string;
  /** v1.8: enlace y cabecera del cliente; `null` según la regla de nulo. */
  subscriber?: ExecutionOrderSubscriberLink | null;
  /** v1.8: ticket de origen; `null` sin permiso o sin ticket. */
  sourceTicket?: ExecutionOrderSourceTicketLink | null;
  /** v1.8: visita en Programación; `null` sin permiso o sin evento. */
  visit?: ExecutionOrderVisitLink | null;
  /** v1.10: último bloqueo y su solución; `null` si la orden nunca se bloqueó. */
  lastBlock?: ExecutionOrderLastBlock | null;
  /** v1.11: se omite si la orden está abierta o su cierre no se puede calcular. */
  historyRetention?: ExecutionOrderHistoryRetention;
}

export interface AssignExecutionOrderCommand {
  assigneeType: 'TECHNICIAN' | 'CREW';
  assigneeId: string;
  /** Obligatorio al reasignar una orden bloqueada; en los demás casos puede faltar o ser `null`. */
  reason?: string | null;
}

export interface StartExecutionOrderCommand {
  startedAt?: string;
  note?: string;
}

export interface RegisterActivityCommand {
  activityType: string;
  description: string;
  occurredAt?: string;
  measurements?: Array<{
    key: string;
    value: number | string | boolean;
    unit?: string;
  }>;
}

export interface UpdateActivityCommand {
  activityType?: string;
  description?: string;
}

export interface RegisterItemUsageCommand {
  itemId: string;
  quantity: number;
  /** Requisito MATERIAL del snapshot de la OT desde el que se registra. */
  requirementKey?: string;
  serialNumber?: string | null;
  action: ExecutionOrderItemAction;
  finalDisposition: InventoryDisposition;
  /**
   * Semántica dual documentada (no cambiar sin decisión de arquitectura):
   * en MOD11 (validación de consumo, `assertCustodyAssignment`) es el ID del
   * usuario técnico/cuadrilla asignado a la OT; el worker MOD12 materializa
   * en el ledger el UUID de la ubicación móvil (stock_locations) asociada a
   * ese responsable. Ver informe de fase de custodia del ejecutor.
   */
  technicianCustodyId: string;
}

export interface RegisterEvidenceCommand {
  mediaAssetId: string;
  evidenceType: 'PHOTO' | 'DOCUMENT' | 'SIGNATURE';
  requirementKey: string;
  expiresAt: string;
  capturedAt?: string | null;
}

export interface BlockExecutionOrderCommand {
  reasonCode: ExecutionOrderBlockReasonCode;
  /** Obligatoria con `OTHER`. */
  note?: string;
}

export interface UnblockExecutionOrderCommand {
  resolutionCode: ExecutionOrderBlockResolutionCode;
  /** Obligatoria con `OTHER`. */
  note?: string;
}

/** Desbloqueo por supervisión (v1.10): la nota siempre es obligatoria. */
export interface UnblockSupervisedExecutionOrderCommand {
  resolutionCode: ExecutionOrderBlockResolutionCode;
  note: string;
}

/** Ampliar el plazo del historial de una orden terminada (v1.11). */
export interface ExtendExecutionOrderRetentionCommand {
  months: ExecutionOrderRetentionExtensionMonths;
  reason: ExecutionOrderRetentionExtensionReasonCode;
}

export interface CloseExecutionOrderCommand {
  result: ExecutionOrderResult;
  reasonCode?: string;
  summary: string;
  customerAcceptance?: {
    artifactId: string;
    method: 'SIGNATURE' | 'OTP' | 'OTHER';
  };
  followUp?: { reasonCode: string; dueAt?: string };
}

export interface ExecutionOrderError {
  code:
    | 'BAD_REQUEST'
    | 'UNAUTHORIZED'
    | 'FORBIDDEN'
    | 'NOT_FOUND'
    | 'VERSION_CONFLICT'
    | 'EXECUTION_ORDER_NOT_STARTED'
    | 'EXECUTION_ORDER_STATUS_NOT_ALLOWED'
    | 'TERMINAL_EXECUTION_ORDER'
    | 'EXECUTION_ORDER_EVENT_MISMATCH'
    | 'REASSIGN_REASON_REQUIRED'
    | 'FOLLOW_UP_NOT_ALLOWED'
    | 'EXECUTION_ORDER_HISTORY_PURGED'
    | 'EXECUTION_ORDER_RETENTION_LIMIT_REACHED'
    | 'IDEMPOTENCY_CONFLICT'
    | 'IDEMPOTENCY_EXPIRED'
    | 'TRANSITION_CONFLICT'
    | 'INVENTORY_CONFLICT'
    | 'VALIDATION_ERROR'
    | 'CLOSURE_GATE_INCOMPLETE'
    | 'SERVICE_UNAVAILABLE';
  message: string;
  correlationId: string;
  /** Labels de producto en español; las claves técnicas no se publican. */
  missingRequirements?: string[];
}

export interface Page<T> {
  data: T[];
  meta: ListMeta;
}

export interface ExecutionOrderActivity {
  id: string;
  activityType: string;
  description: string;
  occurredAt?: string;
  actorRef: { type: 'USER' | 'SYSTEM'; id: string };
  measurements?: Array<{
    key: string;
    value: number | string | boolean;
    unit?: string;
  }>;
  createdAt: string;
}

export interface ExecutionOrderItemUsage {
  id: string;
  itemId: string;
  /** `null` identifica registros sin procedencia de requisito almacenada. */
  requirementKey: string | null;
  quantity: number;
  serial?: string;
  action: ExecutionOrderItemAction;
  finalDisposition: InventoryDisposition;
  inventoryRequestId: string;
  movementStatus: 'PENDING' | 'CONFIRMED' | 'REJECTED';
  rejectionReasonCode?: InventoryConsumptionRejectionReasonCode | null;
  /** Estado proyectado del reverso; no contiene el motivo operativo. */
  reversal?: {
    status: 'PENDING' | 'CONFIRMED' | 'REJECTED';
    requestedAt: string;
    rejectionReasonCode: InventoryReversalRejectionReasonCode | null;
  } | null;
  createdAt: string;
}

export interface ExecutionOrderEvidence {
  id: string;
  mediaAssetId: string;
  evidenceType: 'PHOTO' | 'DOCUMENT' | 'SIGNATURE';
  requirementKey: string;
  capturedAt: string | null;
  receivedAt: string;
  verifiedAt?: string;
  status: 'PENDING_ANALYSIS' | 'AVAILABLE' | 'REJECTED' | 'EXPIRED';
  assetStatus?:
    | 'PENDING'
    | 'PENDING_ANALYSIS'
    | 'AVAILABLE'
    | 'REJECTED'
    | 'EXPIRED'
    | 'CLAIM_FAILED'
    | null;
  createdAt: string;
}

export interface InventoryRequestReceipt {
  intentId: string;
  inventoryRequestId: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  version: number;
}

export interface EvidenceAssetReceipt {
  intentId: string;
  mediaAssetId: string;
  status: 'PENDING_ANALYSIS' | 'AVAILABLE' | 'REJECTED' | 'EXPIRED';
  uploadedAt?: string;
  expiresAt?: string;
}

export interface FollowUpReceipt {
  intentId: string;
  resourceRef: string;
  status: 'ACCEPTED' | 'PENDING' | 'COMPLETED' | 'REJECTED';
  version: number;
}

/** Comando estricto para reencolar un evento OT desde la DLQ. */
export interface RedriveExecutionOrderEventCommand {
  /** Código operacional controlado por el consumidor de la DLQ. */
  causeCode: string;
  /** Referencia obligatoria al ticket operativo que autoriza la intervención. */
  ticketId: string;
}

export type OperationalEventTypeV1 =
  | 'VisitScheduledV1'
  | 'VisitWindowChangedV1'
  | 'VisitResourceChangedV1'
  | 'VisitCancelledV1'
  | 'ExecutionOrderStartedV1'
  | 'ExecutionOrderBlockedV1'
  | 'InventoryConsumptionRequestedV1'
  | 'InventoryConsumptionRequestedV2'
  | 'InventoryConsumptionReversalRequestedV1'
  | 'ExecutionOrderClosedV1'
  | 'ExecutionOrderCancelledV1'
  | 'ExecutionOrderAnnulledV1'
  | 'ExecutionOrderFollowUpRequiredV1'
  | 'InventoryMovementConfirmedV1'
  | 'InventoryMovementRejectedV1'
  | 'InventoryReversalConfirmedV1'
  | 'InventoryReversalRejectedV1';

interface EventPayloadBase {
  executionOrderId: string;
  intentId?: string;
}

/**
 * La visita quedó agendada. No repite la OT en el payload: va en `aggregateId` del sobre (v1.9).
 * `eventId` es el evento de agenda.
 */
export interface VisitScheduledV1 {
  eventId: string;
  windowStartAt: string;
  windowEndAt: string;
  resourceId?: string;
}

export interface VisitWindowChangedV1 extends EventPayloadBase {
  eventId: string;
  windowStartAt: string;
  windowEndAt: string;
}

export interface VisitResourceChangedV1 extends EventPayloadBase {
  eventId: string;
  resourceType: 'TECHNICIAN' | 'CREW';
  resourceId: string;
}

export interface VisitCancelledV1 extends EventPayloadBase {
  eventId: string;
  reasonCode: string;
}

export interface ExecutionOrderStartedV1 extends EventPayloadBase {
  startedAt: string;
}

export interface ExecutionOrderBlockedV1 extends EventPayloadBase {
  reasonCode: string;
}

export interface InventoryConsumptionRequestedV1 extends EventPayloadBase {
  inventoryRequestId: string;
  itemId: string;
  quantity: number;
  serial?: string;
}

/** Solicitud de consumo con contexto completo; V1 permanece congelado. */
export interface InventoryConsumptionRequestedV2 extends EventPayloadBase {
  eventId?: string;
  inventoryRequestId: string;
  itemId: string;
  quantity: number;
  serial?: string;
  /** ID del usuario técnico; MOD12 lo resuelve a su ubicación móvil activa por `responsibleRefId`. */
  technicianCustodyId: string;
  action: ExecutionOrderItemAction;
  finalDisposition: InventoryDisposition;
  subscriberId: string | null;
  actorUserId: string;
}

export interface ExecutionOrderClosedV1 extends EventPayloadBase {
  result: ExecutionOrderResult;
  closedAt: string;
}

/**
 * La cancelación deja constancia como hecho de dominio (MOD11 T2, CA-13).
 * Antes era silenciosa: `cancelFromSchedulingWithManager` mutaba sin evento.
 */
export interface ExecutionOrderCancelledV1 extends EventPayloadBase {
  reason: string;
}

/**
 * La anulación por error es hecho distinto de la cancelación (ADR-090 §D3):
 * la OT no debió existir. El discriminador vive en la fila (`is_annulled`,
 * migración 136), no en el tipo de evento.
 */
export interface ExecutionOrderAnnulledV1 extends EventPayloadBase {
  /** v1.10: ya no se emite; sobrevive para los eventos anteriores. */
  reason?: string;
}

export interface ExecutionOrderFollowUpRequiredV1 extends EventPayloadBase {
  followUpId: string;
  reasonCode: string;
}

export interface InventoryMovementConfirmedV1 extends EventPayloadBase {
  inventoryRequestId: string;
  stockMovementId: string;
}

export interface InventoryMovementRejectedV1 extends EventPayloadBase {
  inventoryRequestId: string;
  reasonCode: InventoryConsumptionRejectionReasonCode;
}

/** Comando HTTP de supervisión; el motivo permanece dentro de MOD11 (R9). */
export interface ReverseItemUsageCommand {
  reason: string;
}

/** Solicitud firmada al ledger; deliberadamente no transporta el motivo. */
export interface InventoryConsumptionReversalRequestedV1 extends EventPayloadBase {
  eventId?: string;
  reversalRequestId: string;
  inventoryRequestId: string;
  originalStockMovementId: string;
  technicianCustodyId: string;
  actorUserId: string;
}

export interface InventoryReversalConfirmedV1 extends EventPayloadBase {
  reversalRequestId: string;
  stockMovementId: string;
}

export interface InventoryReversalRejectedV1 extends EventPayloadBase {
  reversalRequestId: string;
  reasonCode: InventoryReversalRejectionReasonCode;
}

export const INVENTORY_CONSUMPTION_REJECTION_REASON_CODES = [
  'CUSTODY_INSUFFICIENT',
  'SERIAL_NOT_IN_CUSTODY',
  'SUBSCRIBER_REQUIRED',
  'ITEM_INACTIVE',
] as const;

export type InventoryConsumptionRejectionReasonCode =
  (typeof INVENTORY_CONSUMPTION_REJECTION_REASON_CODES)[number];

export const INVENTORY_REVERSAL_REJECTION_REASON_CODES = [
  'REVERSAL_ASSET_MOVED',
  'REVERSAL_CUSTODY_INACTIVE',
  'REVERSAL_ORIGINAL_NOT_FOUND',
  'REVERSAL_LOAN_MISMATCH',
] as const;

export type InventoryReversalRejectionReasonCode =
  (typeof INVENTORY_REVERSAL_REJECTION_REASON_CODES)[number];

export const ReverseItemUsageCommandSchema = z
  .object({
    reason: z.string().trim().min(1).max(2000),
  })
  .strict();

export const InventoryConsumptionReversalRequestedV1Schema = z
  .object({
    executionOrderId: z.string().guid(),
    eventId: z.string().guid().optional(),
    intentId: z.string().optional(),
    reversalRequestId: z.string().guid(),
    inventoryRequestId: z.string().guid(),
    originalStockMovementId: z.string().trim().min(1).max(160),
    technicianCustodyId: z.string().trim().min(1).max(160),
    actorUserId: z.string().guid(),
  })
  .strict();

export const InventoryReversalConfirmedV1Schema = z
  .object({
    executionOrderId: z.string().guid(),
    intentId: z.string().optional(),
    reversalRequestId: z.string().guid(),
    stockMovementId: z.string().trim().min(1).max(160),
  })
  .strict();

export const InventoryReversalRejectedV1Schema = z
  .object({
    executionOrderId: z.string().guid(),
    intentId: z.string().optional(),
    reversalRequestId: z.string().guid(),
    reasonCode: z.enum(INVENTORY_REVERSAL_REJECTION_REASON_CODES),
  })
  .strict();

/** Payload validado en runtime al cruzar el límite Redis/API. */
export const InventoryConsumptionRequestedV2Schema = z
  .object({
    executionOrderId: z.string().guid(),
    eventId: z.string().guid().optional(),
    intentId: z.string().optional(),
    inventoryRequestId: z.string().guid(),
    itemId: z.string().trim().min(1).max(160),
    quantity: z.number().finite().positive(),
    serial: z.string().trim().min(1).max(160).optional(),
    technicianCustodyId: z.string().trim().min(1).max(160),
    action: z.nativeEnum(ExecutionOrderItemAction),
    finalDisposition: z.nativeEnum(InventoryDisposition),
    subscriberId: z.string().trim().min(1).max(160).nullable(),
    actorUserId: z.string().guid(),
  })
  .strict()
  .superRefine((payload, context) => {
    if (payload.serial !== undefined && payload.quantity !== 1) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quantity'],
        message: 'Una solicitud con serial debe tener cantidad 1.',
      });
    }

    if (
      payload.finalDisposition !== InventoryDisposition.INSTALLED_AT_CUSTOMER &&
      payload.subscriberId !== null
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['subscriberId'],
        message: 'subscriberId solo corresponde a una instalación en cliente.',
      });
    }
  });

/** Envelope V2 validado antes de seleccionar tenant o invocar el ledger. */
export const InventoryConsumptionRequestedV2EnvelopeSchema = z
  .object({
    eventId: z.string().guid(),
    eventType: z.literal('InventoryConsumptionRequestedV2'),
    tenantId: z.string().guid(),
    aggregateId: z.string().guid(),
    aggregateVersion: z.number().int().positive(),
    occurredAt: z.string().datetime({ offset: true }),
    correlationId: z.string().guid(),
    payload: InventoryConsumptionRequestedV2Schema,
  })
  .strict()
  .superRefine((envelope, context) => {
    if (envelope.aggregateId !== envelope.payload.executionOrderId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['aggregateId'],
        message: 'aggregateId debe coincidir con executionOrderId.',
      });
    }
    if (envelope.payload.eventId !== undefined && envelope.payload.eventId !== envelope.eventId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payload', 'eventId'],
        message: 'El eventId del payload debe coincidir con el envelope.',
      });
    }
    if (envelope.payload.eventId !== undefined && envelope.payload.eventId !== envelope.eventId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payload', 'eventId'],
        message: 'El eventId del payload debe coincidir con el envelope.',
      });
    }
  });

/** Envelope tipado de la solicitud; el motivo no pertenece a este contrato. */
export const InventoryConsumptionReversalRequestedV1EnvelopeSchema = z
  .object({
    eventId: z.string().guid(),
    eventType: z.literal('InventoryConsumptionReversalRequestedV1'),
    tenantId: z.string().guid(),
    aggregateId: z.string().guid(),
    aggregateVersion: z.number().int().positive(),
    occurredAt: z.string().datetime({ offset: true }),
    correlationId: z.string().guid(),
    payload: InventoryConsumptionReversalRequestedV1Schema,
  })
  .strict()
  .superRefine((envelope, context) => {
    if (envelope.aggregateId !== envelope.payload.executionOrderId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['aggregateId'],
        message: 'aggregateId debe coincidir con executionOrderId.',
      });
    }
    if (envelope.payload.eventId !== undefined && envelope.payload.eventId !== envelope.eventId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payload', 'eventId'],
        message: 'El eventId del payload debe coincidir con el envelope.',
      });
    }
  });

/** Job interno firmado que cruza Redis; el HMAC cubre tenantId y envelope. */
export const SignedInventoryExecutionRequestSchema = z
  .object({
    tenantId: z.string().guid(),
    envelope: InventoryConsumptionRequestedV2EnvelopeSchema,
    signature: z.string().regex(/^[a-f0-9]{64}$/iu),
  })
  .strict()
  .superRefine((job, context) => {
    if (job.tenantId !== job.envelope.tenantId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tenantId'],
        message: 'tenantId externo debe coincidir con el del envelope.',
      });
    }
  });

export type SignedInventoryExecutionRequest = z.infer<typeof SignedInventoryExecutionRequestSchema>;

/** Job firmado para la variante de reverso, con el mismo HMAC y aislamiento tenant. */
export const SignedInventoryExecutionReversalRequestSchema = z
  .object({
    tenantId: z.string().guid(),
    envelope: InventoryConsumptionReversalRequestedV1EnvelopeSchema,
    signature: z.string().regex(/^[a-f0-9]{64}$/iu),
  })
  .strict()
  .superRefine((job, context) => {
    if (job.tenantId !== job.envelope.tenantId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tenantId'],
        message: 'tenantId externo debe coincidir con el del envelope.',
      });
    }
  });

export type SignedInventoryExecutionReversalRequest = z.infer<
  typeof SignedInventoryExecutionReversalRequestSchema
>;

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, sortJsonKeys(item)]),
    );
  }
  return value;
}

/** Canonical JSON compartido por el firmante worker y el verificador API. */
export function canonicalizeInventoryExecutionRequest(
  tenantId: unknown,
  envelope: unknown,
): string {
  return JSON.stringify(sortJsonKeys({ tenantId, envelope }));
}

export type OperationalEventPayloadV1 =
  | VisitScheduledV1
  | VisitWindowChangedV1
  | VisitResourceChangedV1
  | VisitCancelledV1
  | ExecutionOrderStartedV1
  | ExecutionOrderBlockedV1
  | InventoryConsumptionRequestedV1
  | InventoryConsumptionRequestedV2
  | InventoryConsumptionReversalRequestedV1
  | ExecutionOrderClosedV1
  | ExecutionOrderCancelledV1
  | ExecutionOrderAnnulledV1
  | ExecutionOrderFollowUpRequiredV1
  | InventoryMovementConfirmedV1
  | InventoryMovementRejectedV1
  | InventoryReversalConfirmedV1
  | InventoryReversalRejectedV1;

interface OperationalEventPayloadByType {
  VisitScheduledV1: VisitScheduledV1;
  VisitWindowChangedV1: VisitWindowChangedV1;
  VisitResourceChangedV1: VisitResourceChangedV1;
  VisitCancelledV1: VisitCancelledV1;
  ExecutionOrderStartedV1: ExecutionOrderStartedV1;
  ExecutionOrderBlockedV1: ExecutionOrderBlockedV1;
  InventoryConsumptionRequestedV1: InventoryConsumptionRequestedV1;
  InventoryConsumptionRequestedV2: InventoryConsumptionRequestedV2;
  InventoryConsumptionReversalRequestedV1: InventoryConsumptionReversalRequestedV1;
  ExecutionOrderClosedV1: ExecutionOrderClosedV1;
  ExecutionOrderCancelledV1: ExecutionOrderCancelledV1;
  ExecutionOrderAnnulledV1: ExecutionOrderAnnulledV1;
  ExecutionOrderFollowUpRequiredV1: ExecutionOrderFollowUpRequiredV1;
  InventoryMovementConfirmedV1: InventoryMovementConfirmedV1;
  InventoryMovementRejectedV1: InventoryMovementRejectedV1;
  InventoryReversalConfirmedV1: InventoryReversalConfirmedV1;
  InventoryReversalRejectedV1: InventoryReversalRejectedV1;
}

export type OperationalEventEnvelopeV1 = {
  [K in OperationalEventTypeV1]: {
    eventId: string;
    eventType: K;
    tenantId: string;
    aggregateId: string;
    aggregateVersion: number;
    occurredAt: string;
    correlationId: string;
    payload: OperationalEventPayloadByType[K];
  };
}[OperationalEventTypeV1];
