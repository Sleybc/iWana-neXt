import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  DataSource,
  DeepPartial,
  EntityManager,
  IsNull,
  MoreThanOrEqual,
  Not,
  QueryFailedError,
} from 'typeorm';
import {
  ExecutionOrder,
  ExecutionOrderActivity,
  ExecutionOrderEvidence,
  ExecutionOrderEvidenceUploadIntent,
  ExecutionOrderInboxEvent,
  ExecutionOrderItemUsage,
  ExecutionOrderItemUsageReversal,
  ExecutionOrderOutboxEvent,
  ExecutionOrderStatusTransition,
  ExecutionOrderTemplateRequirement as DbTemplateRequirement,
  OperationalTask,
  TenantContext,
  runInTenantSchema,
  summarizeErrorForLog,
} from '@iwana/db';
import {
  AuditAction,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  InventoryDisposition,
  TaskStatus,
  WfmWorkType,
  WorkOrderSourceContext,
  AccessPermissionKey,
  OperationalEventEnvelopeV1,
  OperationalEventTypeV1,
  type DispatchExecutionOrderReceipt,
  type ExecutionOrderAllowedAction,
  type ExecutionOrderHistoryRetention,
  type ExecutionOrderLastBlock,
  type ExecutionOrderRetentionExtensionMonths,
  type ExtendExecutionOrderRetentionCommand,
  type ExecutionOrderCompletionView,
  type ExecutionOrderRequirementStatus,
  type ExecutionOrderTemplateRequirement,
  type EvidenceAssetReceipt,
  type ExecutionOrderEvidence as ExecutionOrderEvidenceContract,
  type ExecutionOrderActivity as ExecutionOrderActivityContract,
  type ExecutionOrderItemUsage as ExecutionOrderItemUsageContract,
  type InventoryReversalRejectionReasonCode,
  type ReverseItemUsageCommand,
  type ExecutionOrderListItem,
  type ServiceProvisioningStatus,
  type ListExecutionOrdersResponse,
  type Page,
  EXECUTION_ORDER_BLOCK_REASON_CODES,
  EXECUTION_ORDER_BLOCK_RESOLUTION_CODES,
  EXECUTION_ORDER_QUEUES,
  EXECUTION_ORDER_RETENTION_EXTENSION_MONTHS,
  EXECUTION_ORDER_RETENTION_MAX_EXTENSION_MONTHS,
  EXECUTION_ORDER_TERMINAL_STATUSES,
  NON_REALIZATION_EVIDENCE_REQUIREMENT_KEY,
  OPERATION_PROJECTION_CONSUMER,
  type ExecutionOrderQueueCounts,
} from '@iwana/shared';
import { AuditService } from '../../audit/audit.service';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { applySort, buildPageMeta, clampPage } from '../../../common/pagination';
import {
  CloseExecutionOrderInput,
  CloseExecutionOrderSchema,
  DispatchExecutionOrderInput,
  ListExecutionOrdersQueryInput,
  ListExecutionOrdersQuerySchema,
  RegisterExecutionOrderItemUsageInput,
  RegisterExecutionOrderItemUsageSchema,
  ReverseExecutionOrderItemUsageInput,
  ReverseExecutionOrderItemUsageSchema,
  RegisterFieldWorkInput,
  RegisterFieldWorkSchema,
  StartExecutionOrderInput,
  StartExecutionOrderSchema,
  RedriveExecutionOrderEventInput,
} from '../dto/execution-orders.dto';
import { ExecutionOrderInventoryService } from './execution-order-inventory.service';
import { ExecutionOrderTemplatesService } from './execution-order-templates.service';
import {
  ClosureGateEvaluatorService,
  selectRequirementsForResult,
} from './closure-gate-evaluator.service';
import {
  ASSURANCE_EXECUTION_ORDER_NOTIFIER_PORT,
  AssuranceExecutionOrderNotifierPort,
} from '../ports/assurance-execution-order-notifier.port';
import {
  AssuranceTicketReferenceReadPort,
  requireTicketId,
} from '../../assurance/ports/assurance-ticket-reference-read.port';
import { TasksService } from './tasks.service';
import type { ReadAccessScope } from '../../access-control/decorators/read-scope-permissions.decorator';
import { UsersService } from '../../users/users.service';
import type {
  ExecutionOrderCommandContext,
  IdempotencyReceipt,
} from './execution-order-reliability.service';
import { ExecutionOrderReliabilityService } from './execution-order-reliability.service';
import {
  EVIDENCE_ASSET_PORT,
  type EvidenceUploadResult,
  type IEvidenceAssetPort,
} from '../ports/evidence-asset.port';
import { OrganizationOperationalAccessPort } from '../../organization/ports/organization-operational-access.port';
import { SettingsPriorityTenantReadPort } from '../../tenant/ports/settings-priority-tenant-read.port';
import { WfmEventAssignmentPort } from '../../wfm/ports/wfm-event-assignment.port';
import {
  buildExecutionOrderQueuePredicate,
  escapeLikePattern,
  EXECUTION_ORDER_HISTORY_EXPIRING_SQL,
  EXECUTION_ORDER_HISTORY_EXPIRY_SQL,
  EXECUTION_ORDER_QUEUE_SORT,
  type ExecutionOrderQueueContext,
} from './execution-order-queues';
import {
  taskReferenceNotFound,
  type CancelExecutionOrderFromScheduleOptions,
  type LinkExecutionOrderToScheduleInput,
  type RescheduleExecutionOrderInput,
} from '../ports/execution-order-scheduling.port';
import type {
  ExecutionOrderReadPort,
  ExecutionOrderReference,
  ExecutionOrderTicketLookup,
  ExecutionSnapshot,
  ExpedienteInstallationOrder,
  ExpedienteInstallationOrderClosure,
  InstallationOrdersQuery,
  LinkExecutionOrderToTicketInput,
  LinkExecutionOrderToTicketResult,
  ProvisioningEvidenceSummary,
  TicketExecutionOrderSummary,
} from '../ports/execution-order-read.port';
import {
  SERVICE_PROVISIONING_READ_PORT,
  type ServiceProvisioningReadPort,
} from '../ports/service-provisioning-read.port';
import {
  NON_REALIZATION_CAUSE_READ_PORT,
  type NonRealizationCauseReadPort,
} from '../ports/non-realization-cause-read.port';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CUSTOMER_SIGNATURE_REQUIREMENT_KEY = 'CUSTOMER_SIGNATURE';
const EXECUTION_ORDER_NUMBER_RETRY_LIMIT = 3;
const EXECUTION_ORDER_UNIQUE_CONSTRAINTS = new Set([
  'uq_execution_orders_tenant_number',
  'uq_execution_orders_tenant_schedule_event',
]);
/**
 * MOD11 E1 (ADR-091 §D2 / ADR-076 §D1): la unicidad activa por eje de origen
 * vive en `uq_execution_orders_active_origin_unique` (migración 135), réplica
 * del patrón `idx_visit_requests_active_origin_unique` (035). Se mantiene
 * FUERA de `EXECUTION_ORDER_UNIQUE_CONSTRAINTS` a propósito: una violación de
 * este índice nunca es una colisión de consecutivo y jamás debe entrar al
 * reintento de número de `createFromScheduling` — es un 409 de trabajo
 * duplicado con su propio camino (`isExecutionOrderOriginUniqueViolation`).
 */
const EXECUTION_ORDER_ACTIVE_ORIGIN_UNIQUE = 'uq_execution_orders_active_origin_unique';

/**
 * MOD11 E1: estados que la guarda de origen considera terminales. Es el mismo
 * conjunto del predicado del índice parcial de la migración 135: una OT en
 * cualquiera de ellos libera su tupla de origen para trabajo futuro
 * (reinstalación tras cancelar/cerrar, ADR-076 regla 9). BLOCKED es trabajo
 * vivo —se puede desbloquear— y sigue deduplicando.
 */
const TERMINAL_ORIGIN_STATUSES = new Set([
  ExecutionOrderStatus.CANCELLED,
  ExecutionOrderStatus.COMPLETED,
  ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
  ExecutionOrderStatus.NOT_EXECUTED,
]);
/**
 * Campos ordenables del listado de OT. Vacío en v1 (ADR-065 §22-bis punto 1:
 * la lista vacía es estado conforme); poblarla exige medición de p95 y
 * autorización de AI-EM-ARCH. Con la lista vacía, `applySort` ignora
 * `sortBy`/`sortDir` y se conserva el orden por defecto.
 */
const EXECUTION_ORDER_LIST_SORTABLE_FIELDS: string[] = [];

/**
 * Ejecuta en lo técnico (D-3, SR4-04): `execute` y `read_assigned` sin `read` ni `supervise`. Quien
 * supervisa coordina y no ejecuta, aunque tenga además `execute`.
 */
export function isFieldExecutor(permissions: ReadonlySet<string>): boolean {
  return (
    permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_EXECUTE) &&
    permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED) &&
    !permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ) &&
    !permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE)
  );
}

const EXECUTION_ORDER_LIST_DEFAULT_LIMIT = 20;

/** Estados que mantienen abierta una OT para las lecturas de MOD05 y MOD09. */
const OPEN_ORDER_STATUSES: readonly ExecutionOrderStatus[] = [
  ExecutionOrderStatus.CREATED,
  ExecutionOrderStatus.ASSIGNED,
  ExecutionOrderStatus.EN_ROUTE,
  ExecutionOrderStatus.IN_PROGRESS,
  ExecutionOrderStatus.BLOCKED,
];

interface ExecutionSnapshotRow {
  id: string;
  execution_order_number: string;
  status: string;
  work_type: string;
  is_annulled: boolean;
  subscriber_id: string | null;
  assigned_technician_id: string | null;
  customer_display_label: string;
  closed_at: Date | string | null;
  result: string | null;
}

/** Fila mínima de la orden vista desde un ticket (sin datos del cliente). */
interface TicketOrderSummaryRow {
  id: string;
  execution_order_number: string;
  status: string;
  result: string | null;
  closed_at: Date | string | null;
}

/** Estados en que se admite cada comando; fuera de ellos, 409 `EXECUTION_ORDER_STATUS_NOT_ALLOWED`. */
const COMMAND_STATUSES = {
  assign: [
    ExecutionOrderStatus.CREATED,
    ExecutionOrderStatus.ASSIGNED,
    ExecutionOrderStatus.EN_ROUTE,
    ExecutionOrderStatus.BLOCKED,
  ],
  start: [
    ExecutionOrderStatus.CREATED,
    ExecutionOrderStatus.ASSIGNED,
    ExecutionOrderStatus.EN_ROUTE,
  ],
  block: [ExecutionOrderStatus.IN_PROGRESS],
  unblock: [ExecutionOrderStatus.BLOCKED],
} as const satisfies Record<string, readonly ExecutionOrderStatus[]>;

/** Autor de un asiento anonimizado por vencimiento (migración 134). */
const TRANSITION_RETENTION_ANONYMIZED_SENTINEL = '00000000-0000-0000-0000-000000000000';

/** Lo que `computeAllowedActions` necesita saber de la supervisión y no está en la orden. */
export interface ExecutionOrderSupervisionContext {
  /** El actor supervisa la sede de la orden. */
  supervisesSite: boolean;
  /** La solicitud de visita puede volver a programación (misma regla que `createFollowUp`). */
  canReturnToScheduling: boolean;
}

const NO_SUPERVISION: ExecutionOrderSupervisionContext = {
  supervisesSite: false,
  canReturnToScheduling: false,
};

/** ADR-068 §Eventos mínimos: solo eventos cuyo owner es MOD11 son redriveables. */
const REDRIVE_ALLOWED_EVENT_TYPES = new Set<OperationalEventTypeV1>([
  'ExecutionOrderStartedV1',
  'ExecutionOrderBlockedV1',
  'InventoryConsumptionRequestedV1',
  'InventoryConsumptionRequestedV2',
  'ExecutionOrderClosedV1',
  // MOD11 T2: cancelación y anulación son de la misma familia que el cierre
  // (hechos terminales de MOD11 con idempotencia por inbox del consumidor).
  'ExecutionOrderCancelledV1',
  'ExecutionOrderAnnulledV1',
  'ExecutionOrderFollowUpRequiredV1',
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isOneOf = <T extends string>(value: unknown, values: readonly T[]): value is T =>
  typeof value === 'string' && values.some((candidate) => candidate === value);

function isTemplateRequirement(value: unknown): value is ExecutionOrderTemplateRequirement {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.key) ||
    typeof value.label !== 'string' ||
    typeof value.required !== 'boolean' ||
    typeof value.kind !== 'string'
  ) {
    return false;
  }

  switch (value.kind) {
    case 'FIELD':
      return (
        isOneOf(value.fieldType, ['TEXT', 'NUMBER', 'BOOLEAN', 'SELECT'] as const) &&
        (value.options === undefined ||
          (Array.isArray(value.options) && value.options.every((item) => typeof item === 'string')))
      );
    case 'ACTIVITY':
      return isNonEmptyString(value.activityType);
    case 'MEASUREMENT':
      return (
        isOneOf(value.measurement, ['NUMBER', 'TEXT'] as const) &&
        (value.unit === undefined || typeof value.unit === 'string')
      );
    case 'EVIDENCE':
      return isOneOf(value.evidenceType, ['PHOTO', 'DOCUMENT', 'SIGNATURE'] as const);
    case 'MATERIAL': {
      if (!isNonEmptyString(value.itemCategory)) return false;
      // Aditivo v1.2 (MOD11 T1 B1, spec §4.3): la disposición declarada es
      // opcional. Si está presente debe ser un valor conocido del enum; un
      // valor desconocido invalida el requisito y el snapshot entero se
      // rechaza (fail-closed: la OT queda incerrable, nunca mal cerrable).
      // Ausente = comportamiento v1.1 (retrocompatible).
      if (value.finalDisposition === undefined) return true;
      return (
        typeof value.finalDisposition === 'string' &&
        (Object.values(InventoryDisposition) as string[]).includes(value.finalDisposition)
      );
    }
    case 'COMPLIANCE':
      return isNonEmptyString(value.policyKey);
    case 'PROVISIONING':
      return true;
    default:
      return false;
  }
}

export function readTemplateRequirementsSnapshot(
  value: unknown,
): ExecutionOrderTemplateRequirement[] | null {
  return Array.isArray(value) && value.every(isTemplateRequirement) ? value : null;
}

type UniqueConstraintDriverError = { code?: unknown; constraint?: unknown };

function isExecutionOrderUniqueViolation(error: unknown): boolean {
  const driverError =
    error instanceof QueryFailedError
      ? (error.driverError as UniqueConstraintDriverError)
      : typeof error === 'object' && error !== null && 'driverError' in error
        ? ((error as { driverError?: unknown }).driverError as UniqueConstraintDriverError)
        : undefined;

  return (
    driverError?.code === '23505' &&
    (driverError.constraint === undefined ||
      EXECUTION_ORDER_UNIQUE_CONSTRAINTS.has(String(driverError.constraint)))
  );
}

/**
 * MOD11 E1: detecta la violación del índice único parcial de origen
 * (`uq_execution_orders_active_origin_unique`, migración 135) en cualquiera
 * de las dos formas en que TypeORM la expone —`error.code/constraint` o
 * `error.driverError.code/constraint`—, igual que `createVisitRequest` lo
 * hace con `idx_visit_requests_active_origin_unique`.
 */
function isExecutionOrderOriginUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const candidate = error as { code?: string; constraint?: string; driverError?: unknown };
  const driverError = candidate.driverError as { code?: string; constraint?: string } | undefined;

  return (
    (candidate.code === '23505' || driverError?.code === '23505') &&
    (candidate.constraint === EXECUTION_ORDER_ACTIVE_ORIGIN_UNIQUE ||
      driverError?.constraint === EXECUTION_ORDER_ACTIVE_ORIGIN_UNIQUE)
  );
}

export interface CreateExecutionOrderFromSchedulingInput {
  visitRequestId?: string | null;
  /**
   * MOD11 E2: el vínculo de agenda deja de ser obligatorio en el input del
   * puerto. El camino de agenda sigue pasándolo siempre (comportamiento
   * intacto, incluida la idempotencia por evento); el despacho pasa nulo y la
   * deduplicación vive solo en la guarda de origen.
   */
  scheduleEventId?: string | null;
  organizationSiteId?: string | null;
  assignedTechnicianId?: string | null;
  assignedCrewId?: string | null;
  originContext: string;
  originRefId?: string | null;
  taskId?: string | null;
  ticketId?: string | null;
  subscriberId?: string | null;
  customerDisplayLabel: string;
  serviceAddress?: string | null;
  municipality?: string | null;
  sector?: string | null;
  workType: WfmWorkType;
  workSummary: string;
  workInstructions?: string | null;
  plannedWindowStartAt?: string | null;
  plannedWindowEndAt?: string | null;
}

export interface ReverseExecutionOrderItemUsageReceipt {
  id: string;
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED';
  requestedAt: string;
  /** Versión de la OT tras registrar la solicitud; es el siguiente `If-Match`. */
  version: number;
}

@Injectable()
export class ExecutionOrdersService implements ExecutionOrderReadPort {
  private readonly logger = new Logger(ExecutionOrdersService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Optional() private readonly inventoryService?: ExecutionOrderInventoryService,
    @Optional() private readonly tasksService?: TasksService,
    @Optional()
    @Inject(ASSURANCE_EXECUTION_ORDER_NOTIFIER_PORT)
    private readonly assuranceNotifier?: AssuranceExecutionOrderNotifierPort,
    @Optional()
    @Inject(ExecutionOrderReliabilityService)
    private readonly reliabilityService?: ExecutionOrderReliabilityService,
    @Optional()
    @Inject(ExecutionOrderTemplatesService)
    private readonly templatesService?: ExecutionOrderTemplatesService,
    @Optional()
    @Inject(ClosureGateEvaluatorService)
    private readonly closureGateEvaluator?: ClosureGateEvaluatorService,
    @Optional()
    @Inject(EVIDENCE_ASSET_PORT)
    private readonly evidenceAssetPort?: IEvidenceAssetPort,
    @Optional()
    @Inject(OrganizationOperationalAccessPort)
    private readonly organizationOperationalAccessPort?: OrganizationOperationalAccessPort,
    // SEC-D4: etiqueta del técnico asignado en la bandeja. Opcional para los
    // specs que construyen el servicio sin el módulo de usuarios; con el
    // provider real disponible (TasksModule importa UsersModule) se resuelve
    // con un lookup batch por página.
    @Optional()
    private readonly usersService?: UsersService,
    @Optional()
    @Inject(SERVICE_PROVISIONING_READ_PORT)
    private readonly serviceProvisioningReadPort?: ServiceProvisioningReadPort,
    // v1.1 colas: zona horaria del tenant para «Hoy» (R6). Opcional para los
    // specs que construyen el servicio a mano; el listado con cola falla
    // cerrado (503) sin él.
    @Optional()
    private readonly tenantSettingsReadPort?: SettingsPriorityTenantReadPort,
    // Asignar desde la orden mueve también su visita activa (ampliación 2026-12-17, punto 3). Opcional
    // porque el módulo fino de scheduling no lo provee (no puede importar wfm); `assign` falla
    // cerrado con 503 cuando lo necesita y falta.
    @Optional()
    @Inject(WfmEventAssignmentPort)
    private readonly eventAssignment?: WfmEventAssignmentPort,
    // Opcional por el mismo motivo; el cierre «No ejecutada» falla cerrado con 503 sin él.
    @Optional()
    @Inject(NON_REALIZATION_CAUSE_READ_PORT)
    private readonly nonRealizationCauses?: NonRealizationCauseReadPort,
    // Valida el ticket que escribe el despacho; el módulo fino de scheduling no despacha.
    @Optional()
    private readonly ticketReferenceReadPort?: AssuranceTicketReferenceReadPort,
    // Rastro de quién tenía la orden y quién la recibe; el módulo fino de scheduling no asigna.
    @Optional()
    private readonly auditService?: AuditService,
  ) {}

  async getById(id: string): Promise<ExecutionOrder> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await qr.manager.findOne(ExecutionOrder, { where: { id, tenantId } });
      if (!order) {
        throw new NotFoundException('OT de ejecución no encontrada');
      }
      return order;
    });
  }

  /**
   * Puerto de lectura MOD11 para MOD05. Devuelve únicamente existencia, sin
   * exponer datos de la OT. El tenant y schema proceden del JWT verificado vía
   * TenantContext; el suscriptor solo se usa como parámetro de consulta.
   */
  async hasOpenWithdrawalOrders(subscriberId: string): Promise<boolean> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT 1
           FROM execution_orders
          WHERE tenant_id = $1
            AND subscriber_id = $2
            AND work_type = $3::wfm_work_type
            AND status = ANY($4::execution_order_status[])
            AND is_annulled = FALSE
          LIMIT 1`,
        [tenantId, subscriberId, WfmWorkType.RETIREMENT, OPEN_ORDER_STATUSES],
      )) as unknown[];

      return rows.length > 0;
    });
  }

  async hasOpenInstallationOrderForExpediente(expedienteId: string): Promise<boolean> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // `origin_ref_id` es texto libre: se compara en la forma canónica del uuid.
      const rows = (await qr.query(
        `SELECT 1
           FROM execution_orders
          WHERE tenant_id = $1
            AND origin_context = $2
            AND lower(btrim(origin_ref_id)) = lower($3)
            AND work_type = $4::wfm_work_type
            AND status = ANY($5::execution_order_status[])
            AND is_annulled = FALSE
          LIMIT 1`,
        [
          tenantId,
          WorkOrderSourceContext.CRM,
          expedienteId,
          WfmWorkType.INSTALLATION,
          OPEN_ORDER_STATUSES,
        ],
      )) as unknown[];

      return rows.length > 0;
    });
  }

  async findLatestInstallationOrderForExpediente(
    expedienteId: string,
  ): Promise<ExpedienteInstallationOrder | null> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        // El cierre guarda la causa elegida en el motivo del asiento; solo sale si es un uuid.
        `SELECT eo.id, eo.status,
                (SELECT CASE WHEN t.reason ~* $6 THEN lower(t.reason) END
                   FROM execution_order_status_transitions t
                  WHERE t.tenant_id = eo.tenant_id
                    AND t.execution_order_id = eo.id
                    AND eo.status::text = $5
                    AND t.to_status::text = $5
                  ORDER BY t.changed_at DESC, t.id DESC
                  LIMIT 1) AS "nonRealizationCauseId"
           FROM execution_orders eo
          WHERE eo.tenant_id = $1
            AND eo.origin_context = $2
            AND lower(btrim(eo.origin_ref_id)) = lower($3)
            AND eo.work_type = $4::wfm_work_type
          ORDER BY eo.created_at DESC, eo.id DESC
          LIMIT 1`,
        [
          tenantId,
          WorkOrderSourceContext.CRM,
          expedienteId,
          WfmWorkType.INSTALLATION,
          ExecutionOrderStatus.NOT_EXECUTED,
          UUID_PATTERN.source,
        ],
      )) as ExpedienteInstallationOrder[];

      return rows[0] ?? null;
    });
  }

  async listInstallationOrderClosuresForExpediente(
    expedienteId: string,
  ): Promise<ExpedienteInstallationOrderClosure[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      return (await qr.query(
        `SELECT eo.id AS "orderId", t.to_status::text AS status, t.changed_at AS "closedAt",
                t.changed_by AS "closedBy", eo.planned_window_start_at AS "plannedStartAt",
                CASE WHEN t.reason ~* $6 THEN lower(t.reason) END AS "nonRealizationCauseId"
           FROM execution_orders eo
           JOIN execution_order_status_transitions t
             ON t.tenant_id = eo.tenant_id AND t.execution_order_id = eo.id
          WHERE eo.tenant_id = $1
            AND eo.origin_context = $2
            AND lower(btrim(eo.origin_ref_id)) = lower($3)
            AND eo.work_type = $4::wfm_work_type
            AND eo.is_annulled = FALSE
            AND t.to_status = ANY($5::execution_order_status[])
            -- Una corrección repite el destino del asiento corregido: no es otro cierre.
            AND t.correction_of_id IS NULL
          ORDER BY t.changed_at DESC, t.id DESC
          LIMIT 500`,
        [
          tenantId,
          WorkOrderSourceContext.CRM,
          expedienteId,
          WfmWorkType.INSTALLATION,
          [
            ExecutionOrderStatus.COMPLETED,
            ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
            ExecutionOrderStatus.NOT_EXECUTED,
          ],
          UUID_PATTERN.source,
        ],
      )) as ExpedienteInstallationOrderClosure[];
    });
  }

  async getExecutionSnapshot(executionOrderId: string): Promise<ExecutionSnapshot | null> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT id, execution_order_number, status, work_type, is_annulled,
                subscriber_id, assigned_technician_id, customer_display_label,
                closed_at, result
           FROM execution_orders
          WHERE tenant_id = $1 AND id = $2
          LIMIT 1`,
        [tenantId, executionOrderId],
      )) as ExecutionSnapshotRow[];
      return rows[0] ? this.mapExecutionSnapshot(rows[0]) : null;
    });
  }

  async getExecutionReference(executionOrderId: string): Promise<ExecutionOrderReference | null> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT id, assigned_technician_id
           FROM execution_orders
          WHERE tenant_id = $1 AND id = $2
          LIMIT 1`,
        [tenantId, executionOrderId],
      )) as Array<{ id: string; assigned_technician_id: string | null }>;
      const row = rows[0];
      return row ? { id: row.id, assignedTechnicianId: row.assigned_technician_id } : null;
    });
  }

  async getExecutionSnapshots(executionOrderIds: string[]): Promise<ExecutionSnapshot[]> {
    if (executionOrderIds.length > 100) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'La consulta admite máximo 100 órdenes de ejecución.',
      });
    }
    const uniqueIds = [...new Set(executionOrderIds)];
    if (uniqueIds.length === 0) return [];

    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT id, execution_order_number, status, work_type, is_annulled,
                subscriber_id, assigned_technician_id, customer_display_label,
                closed_at, result
           FROM execution_orders
          WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
        [tenantId, uniqueIds],
      )) as ExecutionSnapshotRow[];
      return rows.map((row) => this.mapExecutionSnapshot(row));
    });
  }

  async hasEvidence(
    executionOrderId: string,
    evidenceId: string,
    types: Array<'PHOTO' | 'DOCUMENT'>,
  ): Promise<boolean> {
    if (types.length === 0) return false;
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT 1
           FROM execution_order_evidence
          WHERE tenant_id = $1 AND execution_order_id = $2 AND id = $3
            AND evidence_type = ANY($4::varchar[])
          LIMIT 1`,
        [tenantId, executionOrderId, evidenceId, types],
      )) as unknown[];
      return rows.length > 0;
    });
  }

  async listProvisioningEvidence(executionOrderId: string): Promise<ProvisioningEvidenceSummary[]> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT id, evidence_type, requirement_key, created_at
           FROM execution_order_evidence
          WHERE tenant_id = $1 AND execution_order_id = $2
            AND evidence_type = ANY($3::varchar[])
          ORDER BY created_at ASC`,
        [tenantId, executionOrderId, ['PHOTO', 'DOCUMENT']],
      )) as Array<{
        id: string;
        evidence_type: 'PHOTO' | 'DOCUMENT';
        requirement_key: string | null;
        created_at: Date | string;
      }>;
      return rows.map((row) => ({
        id: row.id,
        evidenceType: row.evidence_type,
        requirementKey: row.requirement_key,
        createdAt:
          row.created_at instanceof Date
            ? row.created_at.toISOString()
            : new Date(row.created_at).toISOString(),
      }));
    });
  }

  async listInstallationOrders(
    query: InstallationOrdersQuery,
  ): Promise<{ rows: ExecutionSnapshot[]; total: number }> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const limit = Math.min(Math.max(Math.trunc(query.limit) || 1, 1), 100);
    const page = Math.max(Math.trunc(query.page) || 1, 1);
    const offset = (page - 1) * limit;
    const excludedIds = query.excludeIds.slice(0, 100);
    const whereGroup =
      query.group === 'IN_PROGRESS'
        ? `status = 'IN_PROGRESS'::execution_order_status`
        : `status = ANY($4::execution_order_status[])
           AND result = ANY($5::execution_order_result[])`;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const commonParameters = [
        tenantId,
        WfmWorkType.INSTALLATION,
        excludedIds,
        [ExecutionOrderStatus.COMPLETED, ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS],
        [ExecutionOrderResult.EXECUTED, ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS],
      ];
      const groupParams =
        query.group === 'IN_PROGRESS'
          ? [tenantId, WfmWorkType.INSTALLATION, excludedIds]
          : commonParameters;
      const totalRows = (await qr.query(
        `SELECT COUNT(*)::integer AS total
           FROM execution_orders
          WHERE tenant_id = $1
            AND work_type = $2::wfm_work_type
            AND is_annulled = FALSE
            AND ${whereGroup}
            AND NOT (id = ANY($3::uuid[]))`,
        groupParams,
      )) as Array<{ total: number | string }>;
      const rowParameters = [...groupParams, limit, offset];
      const rows = (await qr.query(
        `SELECT id, execution_order_number, status, work_type, is_annulled,
                subscriber_id, assigned_technician_id, customer_display_label,
                closed_at, result
           FROM execution_orders
          WHERE tenant_id = $1
            AND work_type = $2::wfm_work_type
            AND is_annulled = FALSE
            AND ${whereGroup}
            AND NOT (id = ANY($3::uuid[]))
          ORDER BY ${query.group === 'IN_PROGRESS' ? 'execution_order_number ASC' : 'closed_at DESC NULLS LAST'}, id ASC
          LIMIT $${rowParameters.length - 1} OFFSET $${rowParameters.length}`,
        rowParameters,
      )) as ExecutionSnapshotRow[];
      return {
        rows: rows.map((row) => this.mapExecutionSnapshot(row)),
        total: Number(totalRows[0]?.total ?? 0),
      };
    });
  }

  async findLatestForTicketWithManager(
    manager: EntityManager,
    tenantId: string,
    ticketId: string,
  ): Promise<{ latest: TicketExecutionOrderSummary; count: number } | null> {
    const rows = (await manager.query(
      `SELECT id::text AS id, execution_order_number, status, result, closed_at,
              count(*) OVER ()::int AS total
         FROM execution_orders
        WHERE tenant_id = $1::uuid AND ticket_id = $2 AND is_annulled = false
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [tenantId, ticketId],
    )) as Array<TicketOrderSummaryRow & { total: number }>;
    const row = rows[0];
    return row ? { latest: this.mapTicketOrderSummary(row), count: Number(row.total) } : null;
  }

  async findLatestForTicketsWithManager(
    manager: EntityManager,
    tenantId: string,
    ticketIds: readonly string[],
  ): Promise<ReadonlyMap<string, TicketExecutionOrderSummary>> {
    const ids = [...new Set(ticketIds)];
    const orders = new Map<string, TicketExecutionOrderSummary>();
    if (ids.length === 0) return orders;
    const rows = (await manager.query(
      `SELECT DISTINCT ON (ticket_id)
              ticket_id, id::text AS id, execution_order_number, status, result, closed_at
         FROM execution_orders
        WHERE tenant_id = $1::uuid AND ticket_id = ANY($2::varchar[]) AND is_annulled = false
        ORDER BY ticket_id, created_at DESC, id DESC`,
      [tenantId, ids],
    )) as Array<TicketOrderSummaryRow & { ticket_id: string }>;
    for (const row of rows) orders.set(row.ticket_id, this.mapTicketOrderSummary(row));
    return orders;
  }

  async findByNumber(executionOrderNumber: string): Promise<ExecutionOrderTicketLookup | null> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        `SELECT id::text AS id, execution_order_number, status, result, closed_at,
                is_annulled, ticket_id
           FROM execution_orders
          WHERE tenant_id = $1::uuid AND execution_order_number = $2
          LIMIT 1`,
        [tenantId, executionOrderNumber],
      )) as Array<TicketOrderSummaryRow & { is_annulled: boolean; ticket_id: string | null }>;
      const row = rows[0];
      return row
        ? {
            ...this.mapTicketOrderSummary(row),
            isAnnulled: row.is_annulled,
            ticketId: row.ticket_id,
          }
        : null;
    });
  }

  /**
   * MOD10 D4: el vínculo manual ticket → orden de ejecución lo escribe MOD11, dueño de la
   * tabla. Solo enlaza una orden sin ticket o ya de este ticket; sube `version` (ETag).
   */
  async linkTicketWithManager(
    manager: EntityManager,
    tenantId: string,
    input: LinkExecutionOrderToTicketInput,
  ): Promise<LinkExecutionOrderToTicketResult> {
    const rows = (await manager.query(
      `SELECT id::text AS id, execution_order_number, status, result, closed_at,
              is_annulled, ticket_id
         FROM execution_orders
        WHERE tenant_id = $1::uuid AND id = $2::uuid
        FOR UPDATE`,
      [tenantId, input.executionOrderId],
    )) as Array<TicketOrderSummaryRow & { is_annulled: boolean; ticket_id: string | null }>;
    const row = rows[0];
    if (!row || row.is_annulled) {
      throw new NotFoundException({
        code: 'EXECUTION_ORDER_NOT_FOUND',
        message: 'La orden de trabajo no existe.',
      });
    }
    const order = this.mapTicketOrderSummary(row);
    if (row.ticket_id === input.ticketId) return { order, outcome: 'ALREADY_LINKED' };
    if (row.ticket_id) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_LINKED_TO_OTHER_TICKET',
        message: 'La orden de trabajo ya está vinculada a otro caso.',
      });
    }
    await manager.query(
      `UPDATE execution_orders
          SET ticket_id = $3, version = version + 1, updated_by_user_id = $4::uuid,
              updated_at = now()
        WHERE tenant_id = $1::uuid AND id = $2::uuid AND ticket_id IS NULL`,
      [tenantId, input.executionOrderId, input.ticketId, input.actorUserId],
    );
    return { order, outcome: 'LINKED' };
  }

  private mapTicketOrderSummary(row: TicketOrderSummaryRow): TicketExecutionOrderSummary {
    return {
      id: row.id,
      executionOrderNumber: row.execution_order_number,
      status: row.status as ExecutionOrderStatus,
      result: (row.result as ExecutionOrderResult | null) ?? null,
      closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null,
    };
  }

  private mapExecutionSnapshot(row: ExecutionSnapshotRow): ExecutionSnapshot {
    return {
      id: row.id,
      executionOrderNumber: row.execution_order_number,
      status: row.status as ExecutionOrderStatus,
      workType: row.work_type as WfmWorkType,
      isAnnulled: row.is_annulled,
      subscriberId: row.subscriber_id,
      assignedTechnicianId: row.assigned_technician_id,
      customerDisplayLabel: row.customer_display_label,
      closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null,
      result: (row.result as ExecutionOrderResult | null) ?? null,
    };
  }

  /**
   * Calcula el avance exclusivamente desde el snapshot de requisitos y el
   * estado persistido de la OT. `progress` es porcentaje (0-100); `completed`
   * y `total` son conteos independientes.
   */
  async getCompletion(executionOrderId: string): Promise<ExecutionOrderCompletionView> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, executionOrderId);
      const snapshot = readTemplateRequirementsSnapshot(order.templateRequirementsSnapshot);

      if (!snapshot || !this.closureGateEvaluator) {
        return { progress: 0, completed: 0, total: 0 };
      }

      const activities = await qr.manager
        .createQueryBuilder(ExecutionOrderActivity, 'activity')
        .select(['activity.activityType'])
        .where('activity.execution_order_id = :executionOrderId', { executionOrderId })
        .andWhere('activity.tenant_id = :tenantId', { tenantId })
        .getMany();
      const evidences = await qr.manager
        .createQueryBuilder(ExecutionOrderEvidence, 'evidence')
        .select(['evidence.evidenceType', 'evidence.requirementKey', 'evidence.assetStatus'])
        .where('evidence.execution_order_id = :executionOrderId', { executionOrderId })
        .andWhere('evidence.tenant_id = :tenantId', { tenantId })
        .getMany();
      const itemUsages = await qr.manager
        .createQueryBuilder(ExecutionOrderItemUsage, 'usage')
        // Proyección explícita (MOD11 T1 B1, trampa §3): `finalDisposition`
        // debe viajar al contexto del evaluador; sin ella el predicado de
        // disposición sería siempre falso y el requisito quedaría
        // permanentemente pendiente (defecto invertido). `movementStatus` descarta lo rechazado.
        .select([
          'usage.id',
          'usage.itemId',
          'usage.finalDisposition',
          'usage.requirementKey',
          'usage.movementStatus',
        ])
        .where('usage.execution_order_id = :executionOrderId', { executionOrderId })
        .andWhere('usage.tenant_id = :tenantId', { tenantId })
        .getMany();

      // Misma lectura que `close()` (puerto MOD13 `getGateStatus`), solo si la
      // plantilla exige PROVISIONING. Fallo cerrado: sin puerto o con error se
      // omite la clave y el evaluador lo publica como no satisfecho, igual que
      // antes de esta corrección.
      let provisioningStatus: ServiceProvisioningStatus | null | undefined;
      if (
        this.serviceProvisioningReadPort &&
        snapshot.some((requirement) => requirement.kind === 'PROVISIONING')
      ) {
        try {
          provisioningStatus = (
            await this.serviceProvisioningReadPort.getGateStatus(executionOrderId)
          ).status;
        } catch {
          provisioningStatus = undefined;
        }
      }

      const evaluation = this.closureGateEvaluator.evaluate(snapshot, {
        ...(provisioningStatus !== undefined
          ? { provisioning: { status: provisioningStatus } }
          : {}),
        activities: activities.map((activity) => ({ activityType: activity.activityType })),
        evidences: evidences.map((evidence) => ({
          evidenceType: evidence.evidenceType,
          requirementKey: evidence.requirementKey ?? '',
        })),
        itemUsages: await this.buildMaterialEvaluationUsages(
          snapshot,
          await this.selectEffectiveItemUsages(qr.manager, tenantId, executionOrderId, itemUsages),
        ),
        // A4-bis (spec §2.1): el contexto se completa con todo lo persistido.
        // `fieldData` y `measurements` no tienen fuente persistida —deuda activa
        // spec §10.1/§10.2 (`RegisterFieldWorkSchema` es estricto y la actividad
        // no guarda mediciones)—: se pasan vacíos para que FIELD/MEASUREMENT
        // muestren su estado real (pendiente + razón) en vez de indeterminado.
        fieldData: {},
        measurements: [],
        // La misma fuente que el cierre considera aceptación válida
        // (`assertCustomerAcceptanceArtifactLinked`): evidencia SIGNATURE con
        // requirementKey CUSTOMER_SIGNATURE y assetStatus AVAILABLE vinculada
        // a la OT. La comparación estricta contra 'AVAILABLE' es fail-closed
        // (assetStatus puede ser null): coincide con el cierre.
        hasCustomerAcceptance: evidences.some(
          (evidence) =>
            evidence.evidenceType === 'SIGNATURE' &&
            (evidence.requirementKey ?? '') === CUSTOMER_SIGNATURE_REQUIREMENT_KEY &&
            evidence.assetStatus === 'AVAILABLE',
        ),
        // Sin fuente persistida de artefactos de política; el evaluador lo
        // trata como ausente (COMPLIANCE puede satisfacerse vía aceptación).
        complianceArtifacts: [],
      });
      const total = evaluation.totalRequired;
      const completed = evaluation.satisfiedRequired;
      const progress = total === 0 ? 0 : Math.round((completed / total) * 100);
      const requirements: ExecutionOrderRequirementStatus[] = evaluation.allEvaluations.map(
        (item) => ({
          requirementId: item.requirementId,
          label: item.label,
          kind: item.kind,
          satisfied: item.satisfied,
          ...(item.reason !== undefined ? { reason: item.reason } : {}),
        }),
      );

      return { progress, completed, total, requirements };
    });
  }

  /**
   * ABAC server-side. La OT se carga dentro del schema del JWT; nunca se
   * confía en un site/tenant enviado por el cliente.
   *
   * Decide con los permisos efectivos que dejó el guard (ADR-120 ola 4, D-3), nunca con el rol:
   * - Supervisa quien tiene `operations.execution_orders.read` («todas»): lee y coordina, pero
   *   nunca escribe sobre la ejecución técnica, aunque esté asignado.
   * - Ejecuta en lo técnico solo quien tiene `execute` y `read_assigned` sin `read` ni
   *   `supervise`, y siempre con asignación o con la bolsa sin asignar (salvo `CREATED`).
   * - La bolsa la ve solo quien tiene `read_assigned`.
   * Sin permisos (`undefined`) responde 404, como una OT ajena.
   */
  async assertActorAccess(
    id: string,
    actor: JwtPayload,
    permissions: ReadonlySet<string> | undefined,
    write: boolean,
    requiresTechnicalExecution = write,
    requiresSupervisionScope = false,
  ): Promise<void> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      if (!permissions) {
        throw new NotFoundException('OT de ejecución no encontrada');
      }
      // La membresía/vigencia de una cuadrilla pertenece a WFM y no se puede
      // inferir comparando crewId con userId. Hasta disponer del port tipado,
      // una OT asignada a CREW queda fuera del alcance de ejecución.
      const assigned = order.assignedTechnicianId === actor.sub;
      const isUnassigned = !order.assignedTechnicianId && !order.assignedCrewId;
      const isUnassignedPool =
        isUnassigned &&
        permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED) &&
        order.status !== ExecutionOrderStatus.CREATED;
      const supervisor = permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ);
      if (requiresSupervisionScope) {
        await this.assertSupervisionScope(qr.manager, tenantId, order, actor);
        return;
      }
      // Supervisores pueden leer y ejecutar operaciones de coordinación, pero
      // nunca escribir sobre la ejecución técnica, aunque estén asignados.
      if (requiresTechnicalExecution) {
        const canExecuteTechnically =
          isFieldExecutor(permissions) && (assigned || isUnassignedPool);
        if (!canExecuteTechnically) {
          throw new NotFoundException('OT de ejecución no encontrada');
        }
        return;
      }

      // Con alcance «asignados» solo actúa sobre lo asignado; con «todas» coordina sin estar
      // asignado. Permitir leer la bolsa sin asignar (excepto CREATED) para poder reclamarla.
      if (!assigned && !supervisor) {
        if (!isUnassignedPool) {
          throw new NotFoundException('OT de ejecución no encontrada');
        }
      }
    });
  }

  async listActivities(
    executionOrderId: string,
    input: { page?: number; limit?: number },
  ): Promise<Page<ExecutionOrderActivityContract>> {
    const { page, limit } = clampPage(input.page ?? 1, input.limit ?? 25);
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.requireOrder(qr.manager, tenantId, executionOrderId);

      const [activities, total] = await qr.manager
        .createQueryBuilder(ExecutionOrderActivity, 'activity')
        .select([
          'activity.id',
          'activity.activityType',
          'activity.description',
          'activity.actorUserId',
          'activity.createdAt',
        ])
        .where('activity.execution_order_id = :executionOrderId', { executionOrderId })
        .andWhere('activity.tenant_id = :tenantId', { tenantId })
        .orderBy('activity.created_at', 'ASC')
        .addOrderBy('activity.id', 'ASC')
        .skip((page - 1) * limit)
        .take(limit)
        .getManyAndCount();

      return { activities, total };
    });

    return {
      data: result.activities.map((activity) => this.toActivityContract(activity)),
      meta: buildPageMeta({
        total: result.total,
        page,
        limit,
        randomAccess: true,
        sortableFields: [],
      }),
    };
  }

  async listItemUsage(
    executionOrderId: string,
    input: { page?: number; limit?: number },
  ): Promise<Page<ExecutionOrderItemUsageContract>> {
    const { page, limit } = clampPage(input.page ?? 1, input.limit ?? 25);
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.requireOrder(qr.manager, tenantId, executionOrderId);

      const [usages, total] = await qr.manager
        .createQueryBuilder(ExecutionOrderItemUsage, 'usage')
        .select([
          'usage.id',
          'usage.itemId',
          'usage.requirementKey',
          'usage.quantity',
          'usage.serialNumber',
          'usage.action',
          'usage.finalDisposition',
          'usage.inventoryRequestId',
          'usage.movementStatus',
          'usage.rejectionReasonCode',
          'usage.createdAt',
        ])
        .where('usage.execution_order_id = :executionOrderId', { executionOrderId })
        .andWhere('usage.tenant_id = :tenantId', { tenantId })
        .orderBy('usage.created_at', 'ASC')
        .addOrderBy('usage.id', 'ASC')
        .skip((page - 1) * limit)
        .take(limit)
        .getManyAndCount();

      const reversals = usages.length
        ? await qr.manager
            .createQueryBuilder(ExecutionOrderItemUsageReversal, 'reversal')
            .where('reversal.tenant_id = :tenantId', { tenantId })
            .andWhere('reversal.item_usage_id IN (:...usageIds)', {
              usageIds: usages.map((usage) => usage.id),
            })
            .orderBy('reversal.requested_at', 'DESC')
            .addOrderBy('reversal.id', 'DESC')
            .getMany()
        : [];
      const latestByUsage = new Map<string, ExecutionOrderItemUsageReversal>();
      for (const reversal of reversals) {
        if (!latestByUsage.has(reversal.itemUsageId))
          latestByUsage.set(reversal.itemUsageId, reversal);
      }

      return { usages, total, latestByUsage };
    });

    return {
      data: result.usages.map((usage) =>
        this.toItemUsageContract(usage, result.latestByUsage.get(usage.id)),
      ),
      meta: buildPageMeta({
        total: result.total,
        page,
        limit,
        randomAccess: true,
        sortableFields: [],
      }),
    };
  }

  async listEvidences(
    executionOrderId: string,
    input: { page?: number; limit?: number },
  ): Promise<Page<ExecutionOrderEvidenceContract>> {
    const { page, limit } = clampPage(input.page ?? 1, input.limit ?? 25);
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.requireOrder(qr.manager, tenantId, executionOrderId);

      const [evidences, total] = await qr.manager
        .createQueryBuilder(ExecutionOrderEvidence, 'evidence')
        .select([
          'evidence.id',
          'evidence.evidenceType',
          'evidence.mediaAssetId',
          'evidence.requirementKey',
          'evidence.assetStatus',
          'evidence.capturedAt',
          'evidence.createdAt',
        ])
        .where('evidence.execution_order_id = :executionOrderId', { executionOrderId })
        .andWhere('evidence.tenant_id = :tenantId', { tenantId })
        .andWhere('evidence.media_asset_id IS NOT NULL')
        .orderBy('evidence.created_at', 'ASC')
        .addOrderBy('evidence.id', 'ASC')
        .skip((page - 1) * limit)
        .take(limit)
        .getManyAndCount();

      return { evidences, total };
    });

    const data = result.evidences.map((evidence) => this.toEvidenceContract(evidence));
    return {
      data,
      meta: buildPageMeta({
        total: result.total,
        page,
        limit,
        randomAccess: true,
        sortableFields: [],
      }),
    };
  }

  /**
   * Bandeja de OT de ejecución (MOD11 F1, spec §4.7.1).
   *
   * - Una sola query + count sobre el QB ya scopeado: el `total` del pie
   *   refleja el alcance del actor (ADR-065 §15).
   * - Orden por defecto `planned_window_start_at DESC NULLS FIRST, id DESC`;
   *   el desempate por `id` es obligatorio (ADR-065 §12). Índice 130.
   * - Proyección mínima ADR-067: NUNCA invoca `getCompletion`, `getSyncState`
   *   ni `getInventoryReconciliation` (N+1 por fila; causa de rechazo).
   * - Scoping D1 (v1 sin cuadrilla): réplica exacta de la semántica de lectura
   *   de `assertActorAccess` — asignada al técnico o pool sin asignar distinto
   *   de `CREATED`. Ninguna fila listada da 404 al abrirse.
   * - SEC-D4: `assignee.displayLabel` (opcional en el contrato v1) se resuelve
   *   con UN lookup batch por página sobre los IDs de técnicos de la página,
   *   nunca por fila (mismo patrón que `responsibleLabel` en `TasksService`).
   */
  async list(
    query: ListExecutionOrdersQueryInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<ListExecutionOrdersResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ListExecutionOrdersQuerySchema.parse(query);
    const { page, limit } = clampPage(
      validated.page ?? 1,
      validated.limit ?? EXECUTION_ORDER_LIST_DEFAULT_LIMIT,
    );

    // v1.1: la zona del tenant solo se lee si la petición trae cola (conteo
    // de «Hoy»); sin cola el listado no hace ninguna lectura adicional.
    const queueContext: ExecutionOrderQueueContext | undefined = validated.queue
      ? {
          actorSub: actor.sub,
          timezone: await this.resolveTenantTimezone(tenantId),
          now: this.currentInstant(),
        }
      : undefined;

    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(ExecutionOrder, 'order')
        .where('order.tenant_id = :tenantId', { tenantId })
        // DEF-1: orden por defecto + desempate por id para offset estable.
        .orderBy('order.planned_window_start_at', 'DESC', 'NULLS FIRST')
        .addOrderBy('order.id', 'DESC');

      if (scope !== 'ALL') {
        qb.andWhere(
          '(order.assigned_technician_id = :actorSub OR ' +
            '(order.assigned_technician_id IS NULL AND order.assigned_crew_id IS NULL ' +
            'AND order.status <> :poolExcludedStatus))',
          { actorSub: actor.sub, poolExcludedStatus: ExecutionOrderStatus.CREATED },
        );
      }

      // MOD11 T2 (ADR-090 §D3): la OT anulada sale de la bandeja operativa
      // para todos los roles y permanece consultable por id. No es scoping
      // del pool reclamable (que ya la excluía por estado): es la salida
      // de bandeja de un registro que no debió existir. Su historial vence
      // igual: con «Historial por vencer» la lista quien ve todas las órdenes;
      // con alcance limitado saldrían por el pool las de cualquier sede.
      if (validated.historyRetention) {
        qb.andWhere(EXECUTION_ORDER_HISTORY_EXPIRING_SQL, {
          historyTerminalStatuses: [...EXECUTION_ORDER_TERMINAL_STATUSES],
        });
      }
      if (!validated.historyRetention || scope !== 'ALL') {
        qb.andWhere('order.is_annulled = :annulledExcluded', { annulledExcluded: false });
      }

      if (validated.status) {
        qb.andWhere('order.status = :status', { status: validated.status });
      }
      if (validated.result) {
        qb.andWhere('order.result = :result', { result: validated.result });
      }
      if (validated.workType) {
        qb.andWhere('order.work_type = :workType', { workType: validated.workType });
      }
      if (validated.assigneeId) {
        qb.andWhere(
          '(order.assigned_technician_id = :assigneeId OR order.assigned_crew_id = :assigneeId)',
          { assigneeId: validated.assigneeId },
        );
      }
      if (validated.organizationSiteId) {
        qb.andWhere('order.organization_site_id = :organizationSiteId', {
          organizationSiteId: validated.organizationSiteId,
        });
      }
      if (validated.ticketId) {
        qb.andWhere('order.ticket_id = :ticketId', { ticketId: validated.ticketId });
      }
      if (validated.taskId) {
        qb.andWhere('order.task_id = :taskId', { taskId: validated.taskId });
      }
      if (validated.visitRequestId) {
        qb.andWhere('order.visit_request_id = :visitRequestId', {
          visitRequestId: validated.visitRequestId,
        });
      }
      if (validated.windowFrom) {
        qb.andWhere('order.planned_window_start_at >= :windowFrom', {
          windowFrom: validated.windowFrom,
        });
      }
      if (validated.windowTo) {
        qb.andWhere('order.planned_window_start_at <= :windowTo', {
          windowTo: validated.windowTo,
        });
      }
      // v1.1 (spec colas §3 J): solo el número de la OT; nunca cliente (H9).
      if (validated.number) {
        qb.andWhere("order.execution_order_number ILIKE :numberPattern ESCAPE '\\'", {
          numberPattern: `%${escapeLikePattern(validated.number)}%`,
        });
      }

      // v1.1 (spec colas §3 H, CA-9, R3): los conteos salen de un clon del QB
      // con TODO el WHERE anterior (tenant, alcance del actor, anuladas,
      // filtros sueltos y búsqueda) y cada cola usa el mismo predicado que
      // aplica al listado: conteo de la cola = `meta.total` con esa cola.
      let queueCounts: ExecutionOrderQueueCounts | undefined;
      if (queueContext) {
        const countsQb = qb.clone().orderBy();
        countsQb.select('COUNT(*)::int', 'ALL');
        for (const queue of EXECUTION_ORDER_QUEUES) {
          if (queue === 'ALL') continue;
          const predicate = buildExecutionOrderQueuePredicate(queue, queueContext);
          countsQb
            .addSelect(`COUNT(*) FILTER (WHERE ${predicate.sql})::int`, queue)
            .setParameters(predicate.params);
        }
        const raw = (await countsQb.getRawOne<Record<string, unknown>>()) ?? {};
        queueCounts = Object.fromEntries(
          EXECUTION_ORDER_QUEUES.map((queue) => [queue, Number(raw[queue] ?? 0)]),
        ) as ExecutionOrderQueueCounts;

        if (validated.queue && validated.queue !== 'ALL') {
          const predicate = buildExecutionOrderQueuePredicate(validated.queue, queueContext);
          qb.andWhere(predicate.sql, predicate.params);
          // v1.2: cada cola trae su orden; reemplaza el default, con desempate por id.
          const { column, nulls } = EXECUTION_ORDER_QUEUE_SORT[validated.queue];
          qb.orderBy(column, 'ASC', nulls).addOrderBy('order.id', 'ASC');
        }
      }

      if (validated.historyRetention) {
        qb.orderBy(EXECUTION_ORDER_HISTORY_EXPIRY_SQL, 'ASC').addOrderBy('order.id', 'ASC');
      }

      qb.skip((page - 1) * limit).take(limit);

      // Orden dinámico tras el default; con la lista blanca vacía conserva el
      // default y reporta sort null (ADR-065 §22-bis).
      const sortResult = applySort(
        qb,
        EXECUTION_ORDER_LIST_SORTABLE_FIELDS,
        validated.sortBy,
        validated.sortDir,
      );

      const [orders, total] = await qb.getManyAndCount();
      return { orders, total, sortResult, queueCounts };
    });

    // SEC-D4: una sola query de etiquetas por página (nunca una por fila).
    const assigneeLabels = await this.resolveAssigneeLabels(result.orders);

    // CA-12: `queueCounts` solo existe si la petición trajo `queue`; sin ella
    // la forma de la respuesta es idéntica a la v1.
    return {
      ...(result.queueCounts ? { queueCounts: result.queueCounts } : {}),
      data: result.orders.map((order) => this.toListItem(order, assigneeLabels)),
      meta: buildPageMeta({
        total: result.total,
        page,
        limit,
        randomAccess: true,
        sortableFields: EXECUTION_ORDER_LIST_SORTABLE_FIELDS,
        sortBy: result.sortResult.appliedSortBy ?? undefined,
        sortDir: result.sortResult.appliedSortDir ?? undefined,
      }),
    };
  }

  /** Instante de referencia de las colas «Hoy» y «Atrasadas»; aislado para las pruebas. */
  protected currentInstant(): Date {
    return new Date();
  }

  /**
   * Zona horaria del tenant (cola «Hoy», R6). Fail-closed: sin el puerto no
   * se cae a la zona del servidor.
   */
  private async resolveTenantTimezone(tenantId: string): Promise<string> {
    if (!this.tenantSettingsReadPort) {
      throw new ServiceUnavailableException('Zona horaria del tenant no disponible');
    }
    const { timezone } = await this.tenantSettingsReadPort.getSnapshot({ tenantId });
    // SEC-Q1: una zona no IANA rompería el SQL (500); se responde 503 controlado.
    if (typeof timezone !== 'string' || !isValidIanaTimezone(timezone)) {
      throw new ServiceUnavailableException('Zona horaria del tenant no disponible');
    }
    return timezone;
  }

  /**
   * Lookup batch de etiquetas de los técnicos asignados de la página (SEC-D4).
   *
   * - Solo IDs de técnicos: los IDs de cuadrilla pertenecen a WFM y no son
   *   usuarios del directorio; su fila queda sin `displayLabel`.
   * - Una única query por página vía `UsersService.findDisplayLabelsByIds`
   *   (servicio del módulo de usuarios ya importado por TasksModule), que
   *   además filtra IDs no-UUID legacy. Nunca una query por fila.
   * - Sin `UsersService` inyectado (specs aislados) el mapa queda vacío y el
   *   campo opcional se omite; el listado no depende de este lookup.
   */
  private async resolveAssigneeLabels(orders: ExecutionOrder[]): Promise<Map<string, string>> {
    const technicianIds = [
      ...new Set(
        orders
          .map((order) => order.assignedTechnicianId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    ];

    if (technicianIds.length === 0 || !this.usersService) {
      return new Map();
    }

    return this.usersService.findDisplayLabelsByIds(technicianIds);
  }

  async createFromScheduling(
    input: CreateExecutionOrderFromSchedulingInput,
    actor: JwtPayload,
    revealsDuplicate = false,
  ): Promise<ExecutionOrder> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    for (let attempt = 0; attempt < EXECUTION_ORDER_NUMBER_RETRY_LIMIT; attempt += 1) {
      try {
        return await runInTenantSchema(this.dataSource, schemaName, async (qr) =>
          this.createFromSchedulingWithManager(
            qr.manager,
            tenantId,
            input,
            actor,
            revealsDuplicate,
          ),
        );
      } catch (error) {
        // MOD11 E1: una violación del índice de origen que escape hasta aquí
        // (escritura directa en base evadiendo la guarda de servicio) nunca es
        // colisión de consecutivo: se traduce a 409 de trabajo duplicado y no
        // entra al reintento de número. El ConflictException de la guarda
        // interna pasa intacto (no es QueryFailedError).
        if (isExecutionOrderOriginUniqueViolation(error)) {
          throw new ConflictException({
            error: 'DUPLICATE_ACTIVE_WORK',
            message: 'Ya existe una OT activa para el mismo origen y tipo de trabajo.',
          });
        }
        // Una violación única deja la transacción abortada en PostgreSQL. El
        // reintento vuelve a entrar por runInTenantSchema para obtener un
        // QueryRunner y un search_path nuevos.
        if (
          !isExecutionOrderUniqueViolation(error) ||
          attempt === EXECUTION_ORDER_NUMBER_RETRY_LIMIT - 1
        ) {
          if (isExecutionOrderUniqueViolation(error)) {
            throw new ConflictException({
              code: 'EXECUTION_ORDER_NUMBER_CONFLICT',
              message: 'No fue posible generar un consecutivo único para la OT.',
            });
          }
          throw error;
        }
      }
    }

    throw new ConflictException({
      code: 'EXECUTION_ORDER_NUMBER_CONFLICT',
      message: 'No fue posible generar un consecutivo único para la OT.',
    });
  }

  /**
   * MOD11 E2 — puerta de despacho (ADR-091 §D1, spec §3.1/§3.6.1/§3.8).
   *
   * La OT nace de origen + tipo de trabajo + sitio, sin cita ni técnico, en
   * `CREATED`. Delega en `createFromSchedulingWithManager` con evento y
   * ventana nulos: despacho y agenda comparten núcleo, guarda de unicidad y
   * orden de locks (número → origen). No crea `ScheduleEvent` ni reserva
   * capacidad —el chequeo de conflicto de MOD09 corre en E3, sin excepción—.
   *
   * Defensa en el boundary HTTP (`DispatchExecutionOrderSchema`, strict):
   * ventana, evento y responsable no existen en el input del despacho, así
   * que el despacho no puede usarse como agenda por otra puerta (riesgo R1).
   *
   * Decisiones §3.8 (ver informe E2):
   * - `PROVISIONING` se retira: sin camino, se rechaza con
   *   `ORIGIN_WITHOUT_PATH`. El valor sigue en el enum por compatibilidad
   *   (sin DDL en E2); su baja del enum y de la UI es deuda de producto.
   * - Salto `BILLING`/`SYSTEM`→`TASKS`: se acepta la pérdida a un salto. La
   *   trazabilidad vive en `taskId` (= `originRefId` cuando el origen es
   *   `TASKS`) hacia la tarea, que conserva su propio `originContext` de
   *   primer nivel. Extender el enum de origen habría exigido DDL y reabierto
   *   ADR-076 sin necesidad operativa: la unidad de deduplicación del campo
   *   es la tarea, no el documento aguas arriba.
   *
   * MOD11 H1 — alcance de supervisión (spec §3.6.1, ADR-091 §D6 c.3): el
   * despacho valida con `assertSupervisionScope` que el actor supervisa la
   * sede declarada, con el mismo mecanismo fail-closed (404) de los otros
   * comandos de coordinación. La comprobación corre ANTES de delegar en el
   * núcleo: un rechazo nunca inserta, así que el origen nunca queda quemado
   * (el índice de E1 no lleva sede y un inserto denegado bloquearía el
   * despacho legítimo con `DUPLICATE_ACTIVE_WORK`).
   */
  async dispatchFromCoordination(
    input: DispatchExecutionOrderInput,
    actor: JwtPayload,
  ): Promise<DispatchExecutionOrderReceipt> {
    // Cinturón además del schema: el servicio nunca despacha un origen sin
    // camino aunque el boundary se eluda en llamadas internas. El cast cubre
    // al llamante interno que eluda el schema con un contexto fuera de vía.
    const declaredContext = input.originContext as WorkOrderSourceContext;
    if (declaredContext === WorkOrderSourceContext.PROVISIONING) {
      throw new BadRequestException({
        code: 'ORIGIN_WITHOUT_PATH',
        message:
          'PROVISIONING no tiene camino de despacho: retire la etiqueta o abra consulta de producto (MOD11-ORIGEN-OT §3.8).',
      });
    }
    if (input.originContext !== WorkOrderSourceContext.MANUAL) {
      const ref = input.originRefId?.trim() ?? '';
      if (!ref) {
        throw new BadRequestException({
          code: 'ORIGIN_REF_REQUIRED',
          message: `El origen ${input.originContext} exige originRefId: sin referencia la trazabilidad se pierde.`,
        });
      }
    }

    const normalizedRef = input.originRefId?.trim() ? input.originRefId.trim() : null;
    // Con origen Tareas, `task_id` espeja la referencia (como el camino por agenda).
    const taskReference =
      input.originContext === WorkOrderSourceContext.TASKS
        ? normalizedRef
        : input.taskId?.trim() || null;

    // MOD11 H1: la sede la aporta el cliente y la ruta no lleva `:id`, así
    // que el guard no comprueba nada (retorna por `@ExecutionOrderTenantScoped`).
    // El servicio valida el alcance aquí, antes de insertar: sin alcance (o
    // sin puerto que lo acredite) se rechaza con el mismo 404 fail-closed de
    // `assign`/`follow-ups`/reconciliación —uniformidad y mínima información
    // sobre la topología de alcances—. La OT aún no existe, así que la
    // comprobación se hace sobre la sede declarada, no sobre una fila.
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const ticketReference = input.ticketId?.trim() || null;
    let ticketId: string | null = null;
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.assertSupervisionScope(
        qr.manager,
        tenantId,
        { organizationSiteId: input.organizationSiteId } as ExecutionOrder,
        actor,
      );
      if (
        taskReference &&
        !(await this.taskReferenceExistsWithManager(qr.manager, tenantId, taskReference))
      ) {
        throw taskReferenceNotFound();
      }
      if (ticketReference) {
        ticketId = await requireTicketId(this.ticketReferenceReadPort, ticketReference, qr);
      }
    });

    const order = await this.createFromScheduling(
      {
        visitRequestId: null,
        scheduleEventId: null,
        organizationSiteId: input.organizationSiteId,
        assignedTechnicianId: null,
        assignedCrewId: null,
        originContext: input.originContext,
        originRefId: normalizedRef,
        taskId: taskReference,
        ticketId,
        subscriberId: input.subscriberId ?? null,
        customerDisplayLabel: input.customerDisplayLabel.trim(),
        serviceAddress: input.serviceAddress?.trim() ?? null,
        municipality: input.municipality?.trim() ?? null,
        sector: input.sector?.trim() ?? null,
        workType: input.workType,
        workSummary: input.workSummary.trim(),
        workInstructions: input.workInstructions?.trim() ?? null,
        plannedWindowStartAt: null,
        plannedWindowEndAt: null,
      },
      actor,
      // Despachar exige supervisar: el duplicado sí se identifica.
      true,
    );

    const toIso = (value: Date | string): string =>
      value instanceof Date ? value.toISOString() : String(value);
    return {
      id: order.id,
      number: order.executionOrderNumber,
      status: order.status,
      originContext: order.originContext as WorkOrderSourceContext,
      originRefId: order.originRefId ?? null,
      workType: order.workType,
      organizationSiteId: order.organizationSiteId as string,
      createdAt: toIso(order.createdAt),
      updatedAt: toIso(order.updatedAt),
    };
  }

  async taskReferenceExistsWithManager(
    manager: EntityManager,
    tenantId: string,
    reference: string,
  ): Promise<boolean> {
    // Formato antes de consultar: un 22P02 aborta la transacción de quien llama.
    return (
      UUID_PATTERN.test(reference) && manager.existsBy(OperationalTask, { id: reference, tenantId })
    );
  }

  async createFromSchedulingWithManager(
    manager: EntityManager,
    tenantId: string,
    input: CreateExecutionOrderFromSchedulingInput,
    actor: JwtPayload,
    revealsDuplicate = false,
  ): Promise<ExecutionOrder> {
    // La serialización debe preceder a la lectura idempotente de scheduleEventId:
    // dos transacciones pueden haber leído "no existe" antes de competir por
    // el mismo consecutivo o por la unicidad de la visita.
    await this.acquireExecutionOrderNumberLock(manager, tenantId);

    // MOD11 E1 (ADR-091 §D2): guarda única de unicidad por eje de origen
    // (tenant_id, origin_context, origin_ref, work_type), réplica de lo que
    // `createVisitRequest` hace: advisory lock con clave derivada de la tupla
    // al inicio, `origin_ref` normalizado con trim antes de comparar y de
    // persistir. `origin_ref IS NULL` (o vacío tras trim) queda fuera de
    // deduplicación por ADR-076 §D4, sin ampliar la excepción. Ambos caminos
    // de nacimiento —agenda (aquí) y despacho (E2)— pasan por esta guarda vía
    // `findActiveExecutionOrderByOrigin`; E2 la reutiliza sin duplicarla.
    // Orden de locks fijo (número → origen): el despacho futuro debe tomarlos
    // en el mismo orden para no invertir la jerarquía.
    const normalizedOriginRefId =
      typeof input.originRefId === 'string' && input.originRefId.trim().length > 0
        ? input.originRefId.trim()
        : null;

    if (normalizedOriginRefId) {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `execution-order-origin:${tenantId}|${input.originContext}|${normalizedOriginRefId}|${input.workType}`,
      ]);

      const duplicateOrigin = await this.findActiveExecutionOrderByOrigin(
        manager,
        tenantId,
        input.originContext,
        normalizedOriginRefId,
        input.workType,
      );

      if (duplicateOrigin) {
        throw new ConflictException({
          error: 'DUPLICATE_ACTIVE_WORK',
          originRef: normalizedOriginRefId,
          ...(revealsDuplicate
            ? {
                activeExecutionOrderId: duplicateOrigin.id,
                executionOrderNumber: duplicateOrigin.executionOrderNumber,
              }
            : {}),
        });
      }
    }

    // MOD11 E2: sin evento no hay idempotencia por evento que evaluar. Cada
    // despacho con `origin_ref` pasa por la guarda de origen de arriba; con
    // `origin_ref` nulo (MANUAL sin referencia, ADR-076 §D4) cada despacho es
    // una OT nueva, igual que cada evento de agenda era una OT nueva.
    if (input.scheduleEventId) {
      const existing = await manager.findOne(ExecutionOrder, {
        where: {
          tenantId,
          scheduleEventId: input.scheduleEventId,
        },
      });

      if (existing) {
        return existing;
      }
    }

    // Look up active template version for the work type
    let templateVersion: {
      id: string;
      templateId: string;
      templateKey: string;
      version: number;
      label: string;
      requirements: ExecutionOrderTemplateRequirement[];
    } | null = null;
    if (this.templatesService) {
      try {
        const activeVersion = await this.templatesService.getActiveVersionForWorkType(
          manager,
          input.workType,
        );
        templateVersion = activeVersion
          ? {
              id: activeVersion.id,
              templateId: activeVersion.templateId,
              templateKey: activeVersion.templateKey,
              version: activeVersion.version,
              label: activeVersion.label,
              requirements: this.mapTemplateRequirements(activeVersion.requirements),
            }
          : null;
      } catch (error) {
        // Sin plantilla activa se llega con `null` y el cierre falla cerrado; un error de lectura
        // no es eso: se relanza para que se revierta toda la transacción.
        this.logger.error(
          `No se pudo leer la plantilla activa al crear la OT: ${summarizeErrorForLog(error)}`,
        );
        throw error;
      }
    }

    // Una referencia ya guardada que no es tarea no detiene la agenda: la OT nace sin tarea.
    // En minúsculas: `task_id` se compara como texto con el id de la tarea.
    const requestedTaskId = input.taskId?.trim().toLowerCase() || null;
    const taskId =
      requestedTaskId &&
      (await this.taskReferenceExistsWithManager(manager, tenantId, requestedTaskId))
        ? requestedTaskId
        : null;

    const executionOrderNumber = await this.generateExecutionOrderNumber(manager, tenantId);
    const entity = manager.create(ExecutionOrder, {
      tenantId,
      executionOrderNumber,
      visitRequestId: input.visitRequestId ?? null,
      scheduleEventId: input.scheduleEventId ?? null,
      organizationSiteId: input.organizationSiteId ?? null,
      assignedTechnicianId: input.assignedTechnicianId ?? null,
      assignedCrewId: input.assignedCrewId ?? null,
      originContext: input.originContext,
      // MOD11 E1: persistir el ref normalizado (trim), igual que la guarda
      // compara. Sin esto, 'ABC ' y 'ABC' serían la misma unidad con filas
      // distintas bajo el índice.
      originRefId: normalizedOriginRefId,
      taskId,
      ticketId: input.ticketId ?? null,
      subscriberId: input.subscriberId ?? null,
      customerDisplayLabel: input.customerDisplayLabel,
      serviceAddress: input.serviceAddress ?? null,
      municipality: input.municipality ?? null,
      sector: input.sector ?? null,
      workType: input.workType,
      workSummary: input.workSummary,
      workInstructions: input.workInstructions ?? null,
      plannedWindowStartAt: input.plannedWindowStartAt
        ? new Date(input.plannedWindowStartAt)
        : null,
      plannedWindowEndAt: input.plannedWindowEndAt ? new Date(input.plannedWindowEndAt) : null,
      status:
        input.assignedTechnicianId || input.assignedCrewId
          ? ExecutionOrderStatus.ASSIGNED
          : ExecutionOrderStatus.CREATED,
      result: null,
      startedAt: null,
      closedAt: null,
      closeNotes: null,
      // Template snapshot (frozen at OT creation time)
      templateId: templateVersion?.templateId ?? null,
      templateVersionId: templateVersion?.id ?? null,
      templateKey: templateVersion?.templateKey ?? null,
      templateVersionNumber: templateVersion?.version ?? null,
      templateLabel: templateVersion?.label ?? null,
      templateRequirementsSnapshot: templateVersion?.requirements ?? null,
      createdByUserId: actor.sub,
      updatedByUserId: actor.sub,
    });

    let saved: ExecutionOrder;
    try {
      saved = await manager.save(ExecutionOrder, entity);
    } catch (error) {
      // Safety net: el índice único de BD detectó una carrera residual (o una
      // escritura directa que evadió la guarda). Con el advisory lock esto no
      // debería ocurrir; se traduce a 409 igual que `createVisitRequest` hace
      // con su constraint. Sin re-lookup aquí: la violación deja la
      // transacción abortada en PostgreSQL y el SELECT fallaría.
      if (isExecutionOrderOriginUniqueViolation(error)) {
        throw new ConflictException({
          error: 'DUPLICATE_ACTIVE_WORK',
          originRef: normalizedOriginRefId,
        });
      }
      throw error;
    }

    if (requestedTaskId && !taskId) {
      this.logger.warn(
        `OT ${saved.id}: creada sin tarea, la referencia no es una tarea de la empresa (solicitud ${saved.visitRequestId ?? 'sin solicitud'}).`,
      );
    }

    // Sin cita (despacho, ADR-091 D5) no hay visita agendada que informar.
    if (input.scheduleEventId && input.plannedWindowStartAt && input.plannedWindowEndAt) {
      await this.appendSchedulingEvent(manager, saved, 'VisitScheduledV1', {
        eventId: input.scheduleEventId,
        windowStartAt: new Date(input.plannedWindowStartAt).toISOString(),
        windowEndAt: new Date(input.plannedWindowEndAt).toISOString(),
      });
    }
    return saved;
  }

  /**
   * Hecho de la agenda sobre la OT, insertado en la transacción de WFM. Este camino no tiene
   * contexto de comando, así que escribe el outbox directo (mismos campos que `appendOutbox`).
   */
  private async appendSchedulingEvent<
    T extends 'VisitScheduledV1' | 'VisitWindowChangedV1' | 'ExecutionOrderCancelledV1',
  >(
    manager: EntityManager,
    order: Pick<ExecutionOrder, 'id' | 'tenantId' | 'version'>,
    eventType: T,
    payload: Extract<OperationalEventEnvelopeV1, { eventType: T }>['payload'],
    occurredAt = new Date(),
  ): Promise<void> {
    await manager.save(
      ExecutionOrderOutboxEvent,
      manager.create(ExecutionOrderOutboxEvent, {
        eventId: randomUUID(),
        tenantId: order.tenantId,
        aggregateId: order.id,
        aggregateVersion: order.version ?? 1,
        eventType,
        payload,
        correlationId: randomUUID(),
        attemptCount: 0,
        occurredAt,
        availableAt: occurredAt,
        leaseUntil: null,
        publishedAt: null,
        lastError: null,
      }),
    );
  }

  /**
   * MOD11 E1: busca la OT activa para la misma unidad de origen. Guarda común
   * a los dos caminos de nacimiento (agenda hoy, despacho en E2): E2 la llama
   * antes de crear, sin reimplementar el predicado.
   *
   * Activo = estado no terminal (mismo conjunto que el índice parcial de la
   * migración 135). `origin_ref` nulo o vacío tras trim no es comparable y
   * retorna null —fuera de deduplicación, ADR-076 §D4—.
   */
  private async findActiveExecutionOrderByOrigin(
    manager: EntityManager,
    tenantId: string,
    originContext: string,
    originRefId: string | null,
    workType: WfmWorkType,
  ): Promise<ExecutionOrder | null> {
    const normalizedRef = originRefId?.trim();
    if (!normalizedRef) {
      return null;
    }

    return manager
      .createQueryBuilder(ExecutionOrder, 'eo')
      .where('eo.tenant_id = :tenantId', { tenantId })
      .andWhere('eo.origin_context = :originContext', { originContext })
      .andWhere('TRIM(eo.origin_ref_id) = :originRef', { originRef: normalizedRef })
      .andWhere('eo.work_type = :workType', { workType })
      .andWhere('eo.status NOT IN (:...activeOriginTerminalStatuses)', {
        activeOriginTerminalStatuses: Array.from(TERMINAL_ORIGIN_STATUSES),
      })
      .orderBy('eo.created_at', 'DESC')
      .getOne();
  }

  /**
   * MOD11 E3: vincula una OT existente al evento recién creado por MOD09.
   * La lectura con bloqueo y la escritura usan el manager de la transacción
   * iniciada por WFM; MOD09 no accede a tablas ni servicios internos de MOD11.
   */
  async linkFromSchedulingWithManager(
    manager: EntityManager,
    tenantId: string,
    input: LinkExecutionOrderToScheduleInput,
    actor: JwtPayload,
  ): Promise<{ id: string; status: string; originContext: string; originRefId: string | null }> {
    const order = await manager.findOne(ExecutionOrder, {
      where: { id: input.executionOrderId, tenantId },
      lock: { mode: 'pessimistic_write' },
    });

    if (!order) {
      throw new NotFoundException({
        code: 'EXECUTION_ORDER_NOT_FOUND',
        message: 'La orden de trabajo indicada no existe.',
      });
    }
    if (order.isAnnulled === true) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_ANNULLED',
        message: 'La orden de trabajo fue anulada y no puede agendarse.',
      });
    }
    this.assertMutable(order);
    if (
      ![
        ExecutionOrderStatus.CREATED,
        ExecutionOrderStatus.ASSIGNED,
        ExecutionOrderStatus.EN_ROUTE,
      ].includes(order.status)
    ) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_IN_EXECUTION',
        message: 'Coordina con el técnico antes de modificar la agenda de una orden en curso.',
      });
    }
    // schedule_event_id NULL significa que aún no se agenda; en ese caso esta
    // operación establece el primer vínculo. Solo un vínculo existente bloquea.
    if (order.scheduleEventId) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_ALREADY_SCHEDULED',
        message: 'La orden de trabajo ya tiene un evento de agenda vinculado.',
      });
    }
    if (order.workType !== input.workType) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_WORK_TYPE_MISMATCH',
        message: 'El tipo de trabajo del evento no coincide con la orden de trabajo.',
      });
    }
    if (!input.organizationSiteId || order.organizationSiteId !== input.organizationSiteId) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_SITE_MISMATCH',
        message: 'La sede del evento no coincide con la orden de trabajo.',
      });
    }
    if (order.assignedCrewId) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_CREW_ASSIGNMENT_UNSUPPORTED',
        message: 'La agenda requiere una persona asignada a la orden de trabajo.',
      });
    }
    if (order.assignedTechnicianId && order.assignedTechnicianId !== input.assignedTechnicianId) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_TECHNICIAN_MISMATCH',
        message: 'El técnico del evento no coincide con el asignado a la orden de trabajo.',
      });
    }

    const expectedVersion = order.version ?? 1;
    const fromStatus = order.status;
    order.scheduleEventId = input.scheduleEventId;
    order.plannedWindowStartAt = new Date(input.plannedWindowStartAt);
    order.plannedWindowEndAt = new Date(input.plannedWindowEndAt);
    if (!order.assignedTechnicianId) {
      order.assignedTechnicianId = input.assignedTechnicianId;
    }
    if (order.status === ExecutionOrderStatus.CREATED) {
      order.status = ExecutionOrderStatus.ASSIGNED;
    }
    order.version = expectedVersion + 1;
    order.updatedByUserId = actor.sub;

    const saved = await this.persistOrderOptimistically(manager, order, expectedVersion, {
      assignment: true,
      scheduling: true,
    });

    if (fromStatus !== saved.status) {
      await this.recordStatusTransition(manager, tenantId, {
        executionOrderId: saved.id,
        fromStatus,
        toStatus: saved.status,
        actorUserId: actor.sub,
        reason: 'Asignada al programar la orden de trabajo.',
      });
    }

    await this.appendSchedulingEvent(manager, saved, 'VisitScheduledV1', {
      eventId: input.scheduleEventId,
      windowStartAt: order.plannedWindowStartAt.toISOString(),
      windowEndAt: order.plannedWindowEndAt.toISOString(),
    });

    return {
      id: saved.id,
      status: saved.status,
      originContext: order.originContext,
      originRefId: order.originRefId ?? null,
    };
  }

  /** Propaga la ventana de MOD09 a una OT sin permitir cambiar su evento dueño. */
  async rescheduleFromSchedulingWithManager(
    manager: EntityManager,
    tenantId: string,
    input: RescheduleExecutionOrderInput,
    actor: JwtPayload,
  ): Promise<{ id: string; status: string }> {
    const order = await manager.findOne(ExecutionOrder, {
      where: { id: input.executionOrderId, tenantId },
      lock: { mode: 'pessimistic_write' },
    });

    if (!order) {
      throw new NotFoundException({
        code: 'EXECUTION_ORDER_NOT_FOUND',
        message: 'La orden de trabajo indicada no existe.',
      });
    }
    if (order.isAnnulled === true) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_ANNULLED',
        message: 'La orden de trabajo fue anulada y no puede reagendarse.',
      });
    }
    this.assertMutable(order);
    if (
      order.status === ExecutionOrderStatus.IN_PROGRESS ||
      order.status === ExecutionOrderStatus.BLOCKED
    ) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_IN_EXECUTION',
        message: 'Coordina con el técnico antes de modificar la agenda de una orden en curso.',
      });
    }
    // Sin evento dueño no existe una cita que reagendar. El NULL se traduce
    // explícitamente al conflicto de vínculo, sin mutar la ventana ni versión.
    if (!order.scheduleEventId || order.scheduleEventId !== input.scheduleEventId) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_EVENT_MISMATCH',
        message: 'La orden de trabajo no pertenece al evento de agenda indicado.',
      });
    }
    if (input.checkOnly) return { id: order.id, status: order.status };

    const changesTechnician =
      input.assignedTechnicianId !== undefined &&
      (order.assignedTechnicianId ?? '').toLowerCase() !== input.assignedTechnicianId.toLowerCase();
    // Misma regla que al vincular: la agenda exige una persona, no una cuadrilla.
    if (changesTechnician && order.assignedCrewId) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_CREW_ASSIGNMENT_UNSUPPORTED',
        message: 'La agenda requiere una persona asignada a la orden de trabajo.',
      });
    }

    const expectedVersion = order.version ?? 1;
    const fromStatus = order.status;
    order.plannedWindowStartAt = new Date(input.plannedWindowStartAt);
    order.plannedWindowEndAt = new Date(input.plannedWindowEndAt);
    if (changesTechnician) {
      order.assignedTechnicianId = input.assignedTechnicianId ?? null;
      // Como al asignar: quien llega no estaba en ruta ni había confirmado nada.
      order.status = ExecutionOrderStatus.ASSIGNED;
    }
    if (input.details) Object.assign(order, input.details);
    order.version = expectedVersion + 1;
    order.updatedByUserId = actor.sub;

    const saved = await this.persistOrderOptimistically(manager, order, expectedVersion, {
      scheduling: true,
      ...(changesTechnician ? { assignment: true } : {}),
      ...(input.details ? { details: true } : {}),
    });
    if (changesTechnician) {
      // Mismo asiento que deja `assign`: el cambio de responsable queda en el historial de la OT.
      await this.recordStatusTransition(manager, tenantId, {
        executionOrderId: saved.id,
        fromStatus,
        toStatus: saved.status,
        actorUserId: actor.sub,
        reason: 'Responsable cambiado al reagendar la visita.',
      });
    }
    await this.appendSchedulingEvent(manager, saved, 'VisitWindowChangedV1', {
      executionOrderId: saved.id,
      eventId: input.scheduleEventId,
      windowStartAt: order.plannedWindowStartAt.toISOString(),
      windowEndAt: order.plannedWindowEndAt.toISOString(),
    });
    return { id: saved.id, status: saved.status };
  }

  /**
   * Cancela una OT desde la agenda de WFM usando el manager transaccional
   * activo que estableció `runInTenantSchema`. No abre una nueva transacción
   * ni resuelve el schema por su cuenta.
   *
   * Guarda el motivo en `closeNotes` porque la entidad ExecutionOrder no
   * tiene una columna dedicada `cancellationReason` (ver F1.4 PRD).
   */
  async cancelFromSchedulingWithManager(
    manager: EntityManager,
    tenantId: string,
    executionOrderId: string,
    scheduleEventId: string,
    reason: string,
    actor: Pick<JwtPayload, 'sub'>,
    options: CancelExecutionOrderFromScheduleOptions = {},
  ): Promise<{ id: string; status: string }> {
    const order = await manager.findOne(ExecutionOrder, {
      where: { id: executionOrderId, tenantId },
      // Sin bloqueo, el inicio o el cierre en campo podría confirmarse entre esta lectura y la escritura.
      lock: { mode: 'pessimistic_write' },
    });

    if (!order) {
      throw new NotFoundException('La orden de trabajo de la visita no existe.');
    }

    // Integridad: el scheduleEventId debe coincidir con el que se pasa
    // desde WFM para evitar cancelar una OT que fue reasignada a otro evento.
    // Una OT sin evento de agenda no puede cancelarse desde esa agenda.
    if (!order.scheduleEventId || order.scheduleEventId !== scheduleEventId) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_EVENT_MISMATCH',
        message: 'La orden de trabajo ya no pertenece a esta visita.',
      });
    }

    if (
      options.acceptAlreadyUnperformed &&
      (order.status === ExecutionOrderStatus.NOT_EXECUTED ||
        order.status === ExecutionOrderStatus.CANCELLED)
    ) {
      return { id: order.id, status: order.status };
    }

    // MOD11 T2 (CA-12): la cancelación no reescribe un cierre. Sin esta
    // guarda, una OT COMPLETED podía pasar a CANCELLED pisando su resultado.
    this.assertMutable(order, 'La orden de trabajo ya está cerrada.');
    if (
      options.rejectInExecution &&
      (order.status === ExecutionOrderStatus.IN_PROGRESS ||
        order.status === ExecutionOrderStatus.BLOCKED)
    ) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_IN_EXECUTION',
        message: 'La orden de trabajo ya está en curso y la visita no se puede cancelar.',
      });
    }

    const fromStatus = order.status;
    const now = new Date();
    order.status = ExecutionOrderStatus.CANCELLED;
    order.closeNotes = reason;
    order.closedAt = now;
    order.updatedByUserId = actor.sub ?? null;
    (order as { version: number }).version = (order.version ?? 0) + 1;

    const saved = await manager.save(ExecutionOrder, order);

    // MOD11 T1 B1 (ADR-089 §D1): el asiento vive en la misma transacción que
    // el cambio; fuera de ella podría divergir del estado real.
    await this.recordStatusTransition(manager, tenantId, {
      executionOrderId: order.id,
      fromStatus,
      toStatus: ExecutionOrderStatus.CANCELLED,
      changedAt: now,
      actorUserId: actor.sub,
      reason,
    });

    // MOD11 T2 (CA-13): la cancelación emite hecho de dominio; no emitir es el defecto que se cierra.
    await this.appendSchedulingEvent(
      manager,
      saved,
      'ExecutionOrderCancelledV1',
      { executionOrderId: order.id, reason: reason.slice(0, 255) },
      now,
    );

    this.logger.log(
      `OT ${saved.id} cancelada desde agenda. Evento: ${scheduleEventId}. Actor: ${actor.sub}`,
    );

    return { id: saved.id, status: saved.status };
  }

  async start(
    id: string,
    input: StartExecutionOrderInput,
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrder> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = StartExecutionOrderSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.start',
        { executionOrderId: id, input: validated },
        context,
      );
      if (receipt?.replay) return order;
      this.assertVersion(order, context?.ifMatch);
      this.assertStatusAllowed(order, COMMAND_STATUSES.start);

      const expectedVersion = order.version ?? 1;
      const fromStatus = order.status;
      order.status = ExecutionOrderStatus.IN_PROGRESS;
      order.version = expectedVersion + 1;
      // MOD11 T1 B1 (CA-05): `startedAt` conserva su semántica idempotente y
      // el asiento comparte el MISMO instante (sin sesgo de milisegundos).
      const now = order.startedAt ?? new Date();
      order.startedAt = now;
      order.updatedByUserId = actor.sub;
      const saved = await this.persistOrderOptimistically(qr.manager, order, expectedVersion);

      await this.recordStatusTransition(qr.manager, tenantId, {
        executionOrderId: order.id,
        fromStatus,
        toStatus: ExecutionOrderStatus.IN_PROGRESS,
        changedAt: now,
        actorUserId: actor.sub,
        reason: validated.note,
      });

      if (validated.note) {
        await qr.manager.save(
          ExecutionOrderActivity,
          qr.manager.create(ExecutionOrderActivity, {
            executionOrderId: order.id,
            tenantId,
            activityType: 'START',
            description: validated.note,
            actorUserId: actor.sub,
          }),
        );
      }

      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.start',
        id,
        saved.version,
        context,
        receipt,
        'ExecutionOrderStartedV1',
        { startedAt: (saved.startedAt ?? new Date()).toISOString() },
      );

      return saved;
    });
  }

  async registerFieldWork(
    id: string,
    input: RegisterFieldWorkInput,
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrderActivity> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = RegisterFieldWorkSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.activity',
        { executionOrderId: id, input: validated },
        context,
      );
      if (receipt?.replay && receipt.resourceRef) {
        return (await qr.manager.findOne(ExecutionOrderActivity, {
          where: { id: receipt.resourceRef, tenantId },
        })) as ExecutionOrderActivity;
      }
      this.assertVersion(order, context?.ifMatch);
      this.assertMutable(order);
      this.assertRegistrationActive(order);
      const expectedVersion = order.version ?? 1;
      order.version = expectedVersion + 1;
      order.updatedByUserId = actor.sub;
      await this.persistOrderOptimistically(qr.manager, order, expectedVersion);

      const activity = await qr.manager.save(
        ExecutionOrderActivity,
        qr.manager.create(ExecutionOrderActivity, {
          executionOrderId: id,
          tenantId,
          activityType: validated.activityType,
          description: validated.description,
          actorUserId: actor.sub,
        }),
      );
      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.activity',
        activity.id,
        order.version ?? 1,
        context,
        receipt,
        undefined,
      );
      return activity;
    });
  }

  async updateFieldWorkActivity(
    id: string,
    activityId: string,
    input: import('../dto/execution-orders.dto').UpdateFieldWorkInput,
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrderActivity> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = (await import('../dto/execution-orders.dto')).UpdateFieldWorkSchema.parse(
      input,
    );

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      this.assertVersion(order, context?.ifMatch);
      this.assertMutable(order);

      const activity = await qr.manager.findOne(ExecutionOrderActivity, {
        where: { id: activityId, executionOrderId: id, tenantId },
      });
      if (!activity) {
        throw new (await import('@nestjs/common')).NotFoundException(
          'Actividad no encontrada para esta OT.',
        );
      }

      if (validated.activityType !== undefined) {
        activity.activityType = validated.activityType;
      }
      if (validated.description !== undefined) {
        activity.description = validated.description;
      }

      const expectedVersion = order.version ?? 1;
      order.version = expectedVersion + 1;
      order.updatedByUserId = actor.sub;
      await this.persistOrderOptimistically(qr.manager, order, expectedVersion);
      return qr.manager.save(ExecutionOrderActivity, activity);
    });
  }

  async deleteFieldWorkActivity(
    id: string,
    activityId: string,
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<void> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      this.assertVersion(order, context?.ifMatch);
      this.assertMutable(order);

      const activity = await qr.manager.findOne(ExecutionOrderActivity, {
        where: { id: activityId, executionOrderId: id, tenantId },
      });
      if (!activity) {
        throw new (await import('@nestjs/common')).NotFoundException(
          'Actividad no encontrada para esta OT.',
        );
      }

      await qr.manager.remove(ExecutionOrderActivity, activity);

      const expectedVersion = order.version ?? 1;
      order.version = expectedVersion + 1;
      order.updatedByUserId = actor.sub;
      await this.persistOrderOptimistically(qr.manager, order, expectedVersion);
    });
  }

  async registerItemUsage(
    id: string,
    input: RegisterExecutionOrderItemUsageInput,
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrderItemUsage> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = RegisterExecutionOrderItemUsageSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.item_usage',
        { executionOrderId: id, input: validated },
        context,
      );
      if (receipt?.replay && receipt.resourceRef) {
        return (await qr.manager.findOne(ExecutionOrderItemUsage, {
          where: { id: receipt.resourceRef, tenantId },
        })) as ExecutionOrderItemUsage;
      }
      this.assertVersion(order, context?.ifMatch);
      this.assertMutable(order);
      this.assertRegistrationActive(order);

      if (order.assignedCrewId) {
        throw new UnprocessableEntityException({
          code: 'EXECUTION_ORDER_CREW_ASSIGNMENT_UNSUPPORTED',
          message:
            'El consumo de inventario no está disponible cuando la OT está asignada a una cuadrilla.',
        });
      }

      // ── Custodia: validar que el actor está asignado a la OT ────────
      this.assertCustodyAssignment(order, actor.sub, validated.technicianCustodyId);
      await this.assertMaterialRequirementKey(order, validated.itemId, validated.requirementKey);

      const expectedVersion = order.version ?? 1;
      order.version = expectedVersion + 1;
      order.updatedByUserId = actor.sub;
      await this.persistOrderOptimistically(qr.manager, order, expectedVersion);

      const intentId = receipt?.intentId ?? randomUUID();
      const requestedAt = new Date();
      const usage = await qr.manager.save(
        ExecutionOrderItemUsage,
        qr.manager.create(ExecutionOrderItemUsage, {
          executionOrderId: id,
          tenantId,
          itemId: validated.itemId,
          requirementKey: validated.requirementKey ?? null,
          technicianCustodyId: validated.technicianCustodyId,
          quantity: validated.quantity,
          serialNumber: validated.serialNumber ?? null,
          action: validated.action,
          finalDisposition: validated.finalDisposition,
          stockMovementId: null,
          inventoryRequestId: intentId,
          movementStatus: 'PENDING',
          rejectionReasonCode: null,
          lastRequestedAt: requestedAt,
          requestAttempts: 1,
          actorUserId: actor.sub,
        }),
      );
      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.item_usage',
        id,
        order.version ?? 1,
        context,
        receipt,
        'InventoryConsumptionRequestedV2',
        {
          inventoryRequestId: intentId,
          itemId: usage.itemId,
          quantity: Number(usage.quantity),
          ...(usage.serialNumber ? { serial: usage.serialNumber } : {}),
          technicianCustodyId: usage.technicianCustodyId,
          action: usage.action,
          finalDisposition: usage.finalDisposition,
          subscriberId:
            usage.finalDisposition === InventoryDisposition.INSTALLED_AT_CUSTOMER
              ? (order.subscriberId ?? null)
              : null,
          actorUserId: actor.sub,
        },
        usage.id,
      );
      // MOD12 consume la solicitud desde el outbox; no se hace llamada
      // sincrónica que pueda dejar un movimiento externo sin reconciliar.
      return usage;
    });
  }

  async reverseItemUsage(
    executionOrderId: string,
    itemUsageId: string,
    input: ReverseItemUsageCommand,
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ReverseExecutionOrderItemUsageReceipt> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ReverseExecutionOrderItemUsageSchema.parse(input);
    if (!context?.idempotencyKey || !context.ifMatch) {
      throw new BadRequestException({
        code: !context?.idempotencyKey ? 'IDEMPOTENCY_KEY_REQUIRED' : 'IF_MATCH_REQUIRED',
      });
    }
    if (!this.reliabilityService) {
      throw new ServiceUnavailableException({ code: 'EXECUTION_ORDER_AUDIT_UNAVAILABLE' });
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, executionOrderId);
      await this.assertSupervisionScope(qr.manager, tenantId, order, actor);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.item_usage.reversal',
        { executionOrderId, itemUsageId, input: validated },
        context,
      );
      if (!receipt)
        throw new ServiceUnavailableException({ code: 'EXECUTION_ORDER_AUDIT_UNAVAILABLE' });
      if (receipt.replay) {
        if (!receipt.resourceRef) {
          throw new ServiceUnavailableException({ code: 'EXECUTION_ORDER_AUDIT_INCOMPLETE' });
        }
        const existing = await qr.manager.findOne(ExecutionOrderItemUsageReversal, {
          where: { id: receipt.resourceRef, tenantId },
        });
        if (!existing) throw new NotFoundException('Solicitud de reverso no encontrada.');
        return this.toReversalReceipt(existing, receipt.resourceVersion ?? order.version ?? 1);
      }

      this.assertVersion(order, context.ifMatch);
      const usage = await qr.manager
        .createQueryBuilder(ExecutionOrderItemUsage, 'usage')
        .setLock('pessimistic_write')
        .where('usage.id = :itemUsageId', { itemUsageId })
        .andWhere('usage.execution_order_id = :executionOrderId', { executionOrderId })
        .andWhere('usage.tenant_id = :tenantId', { tenantId })
        .getOne();
      if (!usage) throw new NotFoundException('Línea de consumo no encontrada para esta OT.');
      if (
        usage.movementStatus !== 'CONFIRMED' ||
        !usage.stockMovementId ||
        !usage.inventoryRequestId
      ) {
        throw new ConflictException({ code: 'ITEM_USAGE_NOT_REVERSIBLE' });
      }

      const activeReversal = await qr.manager
        .createQueryBuilder(ExecutionOrderItemUsageReversal, 'reversal')
        .where('reversal.tenant_id = :tenantId', { tenantId })
        .andWhere('reversal.item_usage_id = :itemUsageId', { itemUsageId })
        .andWhere('reversal.status IN (:...statuses)', { statuses: ['PENDING', 'CONFIRMED'] })
        .getOne();
      if (activeReversal) {
        throw new ConflictException({
          code: 'ITEM_USAGE_REVERSAL_ALREADY_ACTIVE',
          message: 'La línea ya tiene un reverso pendiente o confirmado.',
        });
      }

      // La reversa muta la OT como todo comando: sube la versión y el evento
      // sale con la nueva, para no compartir `aggregateVersion` con el cierre.
      const expectedVersion = order.version ?? 1;
      order.version = expectedVersion + 1;
      order.updatedByUserId = actor.sub;
      const saved = await this.persistOrderOptimistically(qr.manager, order, expectedVersion);

      const now = new Date();
      const reversalRequestId = randomUUID();
      const reversal = await qr.manager.save(
        ExecutionOrderItemUsageReversal,
        qr.manager.create(ExecutionOrderItemUsageReversal, {
          tenantId,
          executionOrderId,
          itemUsageId,
          reversalRequestId,
          reason: validated.reason,
          requestedBy: actor.sub,
          requestedAt: now,
          status: 'PENDING',
          stockMovementId: null,
          rejectionReasonCode: null,
          decidedAt: null,
          lastRequestedAt: now,
          requestAttempts: 1,
        }),
      );

      // `finishCommand` escribe el recibo idempotente, el asiento durable y
      // el outbox dentro de esta transacción. Solo sale contexto permitido:
      // el motivo vive en la fila MOD11 y nunca cruza a MOD12.
      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.item_usage.reversal',
        executionOrderId,
        saved.version,
        context,
        receipt,
        'InventoryConsumptionReversalRequestedV1',
        {
          reversalRequestId,
          inventoryRequestId: usage.inventoryRequestId,
          originalStockMovementId: usage.stockMovementId,
          technicianCustodyId: usage.technicianCustodyId,
          actorUserId: actor.sub,
        },
        reversal.id,
      );

      return this.toReversalReceipt(reversal, saved.version);
    });
  }

  async close(
    id: string,
    input: CloseExecutionOrderInput,
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrder> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    if (
      input?.result === ExecutionOrderResult.NOT_EXECUTED &&
      (typeof input.reasonCode !== 'string' || input.reasonCode.trim().length === 0)
    ) {
      throw new UnprocessableEntityException({
        code: 'CLOSE_NOT_EXECUTED_REASON_REQUIRED',
        message: 'Elige una causa para cerrar como no ejecutada.',
      });
    }
    const validated = CloseExecutionOrderSchema.parse(input);

    // MOD11 T2 (CA-11): `close` con `result = CANCELLED` deja de ser vía de
    // cancelación. Era puerta trasera abierta al campo que además dejaba la
    // tarea vinculada sin transicionar (`mapCloseResultToTaskStatus` devuelve
    // null para CANCELLED). Vías honestas: anulación por error (supervisión +
    // motivo, `POST :id/annul`) o cancelación desde la agenda. Falla antes de
    // abrir transacción o recibo: no hay nada que idempotar en un camino
    // que ya no existe.
    if (validated.result === ExecutionOrderResult.CANCELLED) {
      throw new UnprocessableEntityException({
        code: 'CLOSE_RESULT_CANCELLED_REMOVED',
        message:
          'Cerrar con resultado CANCELLED ya no cancela la OT. Para un error de creación use la anulación por error (supervisión + motivo); para deshacer trabajo comprometido, cancele desde la agenda.',
      });
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.close',
        { executionOrderId: id, input: validated },
        context,
      );
      if (receipt?.replay) return order;
      this.assertVersion(order, context?.ifMatch);
      this.assertMutable(order);
      // El mismo estado en que `computeAllowedActions` ofrece CLOSE.
      if (order.status !== ExecutionOrderStatus.IN_PROGRESS) {
        throw new ConflictException({
          code: 'EXECUTION_ORDER_NOT_IN_PROGRESS',
          message:
            'Solo puedes cerrar una orden en progreso. Iníciala o desbloquéala antes de cerrarla.',
        });
      }

      if (validated.customerAcceptance?.artifactId) {
        if (validated.customerAcceptance.method !== 'SIGNATURE') {
          throw new UnprocessableEntityException({
            code: 'CUSTOMER_ACCEPTANCE_METHOD_INVALID',
            message: 'La aceptación de cliente para una firma debe usar el método SIGNATURE.',
          });
        }
        await this.assertCustomerAcceptanceArtifactLinked(
          qr.manager,
          tenantId,
          id,
          validated.customerAcceptance.artifactId,
        );
      }
      // customerSignatureRef es la forma legacy del mismo dato. No puede
      // convertirse en un bypass de la validación del artefacto vinculado.
      if (validated.customerSignatureRef) {
        await this.assertCustomerAcceptanceArtifactLinked(
          qr.manager,
          tenantId,
          id,
          validated.customerSignatureRef,
        );
      }

      // ── Closure gate evaluation ────────────────────────────────────
      const snapshot = readTemplateRequirementsSnapshot(order.templateRequirementsSnapshot);
      if (!snapshot) {
        throw new UnprocessableEntityException({
          code: 'CLOSURE_GATE_SNAPSHOT_MISSING',
          message: 'No se puede cerrar la OT porque no tiene una plantilla de cierre congelada.',
          missingRequirements: ['Plantilla de cierre'],
        });
      }
      if (!this.closureGateEvaluator && snapshot.length > 0) {
        throw new ServiceUnavailableException({
          code: 'CLOSURE_GATE_UNAVAILABLE',
          message: 'El gate de cierre no está disponible temporalmente.',
        });
      }
      const executedResults = [
        ExecutionOrderResult.EXECUTED,
        ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS,
        // ADR-099 E1 extiende ADR-098 D5: una instalación con seguimiento
        // cuenta como ejecutada y debe consultar el estado certificado de MOD13.
        ExecutionOrderResult.REQUIRES_FOLLOW_UP,
      ];
      let provisioningContext:
        | { enforced: boolean; status: ServiceProvisioningStatus | null }
        | undefined;
      if (
        order.workType === WfmWorkType.INSTALLATION &&
        executedResults.includes(validated.result)
      ) {
        if (!this.serviceProvisioningReadPort) {
          throw new ServiceUnavailableException({
            code: 'CLOSURE_GATE_UNAVAILABLE',
            message: 'El gate de cierre no está disponible temporalmente.',
          });
        }
        try {
          provisioningContext = await this.serviceProvisioningReadPort.getGateStatus(id);
        } catch {
          throw new ServiceUnavailableException({
            code: 'CLOSURE_GATE_UNAVAILABLE',
            message: 'El gate de cierre no está disponible temporalmente.',
          });
        }
        if (provisioningContext.enforced && provisioningContext.status !== 'CERTIFIED') {
          throw new UnprocessableEntityException({
            code: 'CLOSURE_GATE_INCOMPLETE',
            message: 'No se puede cerrar la OT: requisitos pendientes.',
            missingRequirements: ['Aprovisionamiento certificado'],
          });
        }
      }
      let itemUsagesForEvaluation: ExecutionOrderItemUsage[] | undefined;
      if (validated.result === ExecutionOrderResult.NOT_EXECUTED) {
        await this.assertNonRealizationCause(qr.manager, tenantId, id, validated.reasonCode ?? '');
        const persistedItemUsages = await qr.manager
          .createQueryBuilder(ExecutionOrderItemUsage, 'u')
          .where('u.execution_order_id = :executionOrderId', { executionOrderId: id })
          .andWhere('u.tenant_id = :tenantId', { tenantId })
          .getMany();
        itemUsagesForEvaluation = await this.selectEffectiveItemUsages(
          qr.manager,
          tenantId,
          id,
          persistedItemUsages,
        );
        if (
          itemUsagesForEvaluation.some(
            (usage) => usage.finalDisposition === InventoryDisposition.INSTALLED_AT_CUSTOMER,
          )
        ) {
          throw new UnprocessableEntityException({
            code: 'CLOSE_NOT_EXECUTED_HAS_INSTALLED_EQUIPMENT',
            message:
              'Hay equipos registrados como instalados en el cliente. Revierte esos consumos antes de cerrar como no ejecutada.',
          });
        }
      }

      if (this.closureGateEvaluator) {
        const activities = await qr.manager
          .createQueryBuilder(ExecutionOrderActivity, 'a')
          .where('a.execution_order_id = :executionOrderId', { executionOrderId: id })
          .andWhere('a.tenant_id = :tenantId', { tenantId })
          .getMany();

        const evidences = await qr.manager
          .createQueryBuilder(ExecutionOrderEvidence, 'e')
          .where('e.execution_order_id = :executionOrderId', { executionOrderId: id })
          .andWhere('e.tenant_id = :tenantId', { tenantId })
          .getMany();

        if (!itemUsagesForEvaluation) {
          const persistedItemUsages = await qr.manager
            .createQueryBuilder(ExecutionOrderItemUsage, 'u')
            .where('u.execution_order_id = :executionOrderId', { executionOrderId: id })
            .andWhere('u.tenant_id = :tenantId', { tenantId })
            .getMany();
          itemUsagesForEvaluation = await this.selectEffectiveItemUsages(
            qr.manager,
            tenantId,
            id,
            persistedItemUsages,
          );
        }

        const requirements = selectRequirementsForResult(snapshot, validated.result, {
          provisioningEnforced: provisioningContext?.enforced !== false,
        });
        const evaluation = this.closureGateEvaluator.evaluate(requirements, {
          activities: activities.map((a) => ({ activityType: a.activityType })),
          evidences: evidences.map((e) => ({
            evidenceType: e.evidenceType,
            requirementKey: e.requirementKey ?? '',
          })),
          // La categoría procede del catálogo real de Inventario. Si no puede
          // resolverse, el evaluador falla cerrado y no infiere desde itemId.
          itemUsages: await this.buildMaterialEvaluationUsages(
            requirements,
            itemUsagesForEvaluation,
          ),
          hasCustomerAcceptance: !!validated.customerAcceptance,
          closeCommand: { customerAcceptance: validated.customerAcceptance },
          ...(provisioningContext ? { provisioning: { status: provisioningContext.status } } : {}),
        });

        if (!evaluation.passed) {
          throw new UnprocessableEntityException({
            code: 'CLOSURE_GATE_INCOMPLETE',
            message: 'No se puede cerrar la OT: requisitos pendientes.',
            missingRequirements: evaluation.missingRequirements.map((m) => m.label),
          });
        }
      }

      const persistedItemUsage = await qr.manager
        .createQueryBuilder(ExecutionOrderItemUsage, 'usage')
        .where('usage.execution_order_id = :executionOrderId', { executionOrderId: id })
        .andWhere('usage.tenant_id = :tenantId', { tenantId })
        .orderBy('usage.created_at', 'ASC')
        .getMany();
      const itemUsage = await this.selectEffectiveItemUsages(
        qr.manager,
        tenantId,
        id,
        persistedItemUsage,
      );

      const requiresCustomerSignature =
        [ExecutionOrderResult.EXECUTED, ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS].includes(
          validated.result,
        ) &&
        itemUsage.some(
          (usage) => usage.finalDisposition === InventoryDisposition.INSTALLED_AT_CUSTOMER,
        );

      const acceptanceRef =
        validated.customerSignatureRef ?? validated.customerAcceptance?.artifactId ?? null;
      if (requiresCustomerSignature && !acceptanceRef) {
        throw new BadRequestException(
          'Debes registrar la evidencia de firma del cliente para cerrar esta OT.',
        );
      }

      const expectedVersion = order.version ?? 1;
      const fromStatus = order.status;
      // MOD11 T1 B1 (CA-05): `closedAt` conserva su comportamiento y el
      // asiento comparte el MISMO instante (sin sesgo de milisegundos).
      const now = new Date();
      order.result = validated.result;
      order.status = this.mapResultToStatus(validated.result);
      order.version = expectedVersion + 1;
      order.closedAt = now;
      order.closeNotes = validated.closeNotes ?? validated.summary ?? null;
      order.updatedByUserId = actor.sub;
      const saved = await this.persistOrderOptimistically(qr.manager, order, expectedVersion);

      await this.recordStatusTransition(qr.manager, tenantId, {
        executionOrderId: order.id,
        fromStatus,
        toStatus: order.status,
        changedAt: now,
        actorUserId: actor.sub,
        reason: validated.reasonCode ?? validated.summary ?? validated.result,
      });

      if (acceptanceRef) {
        await this.createEvidenceWithManager(
          qr.manager,
          tenantId,
          order.id,
          'SIGNATURE',
          CUSTOMER_SIGNATURE_REQUIREMENT_KEY,
          acceptanceRef,
          actor,
        );
      }

      if (order.taskId && this.tasksService) {
        const nextTaskStatus = this.mapCloseResultToTaskStatus(validated.result);
        if (nextTaskStatus) {
          // La referencia llega como texto libre desde la visita: se valida antes de consultar,
          // porque un 22P02 dejaría la transacción abortada.
          const projected = UUID_PATTERN.test(order.taskId)
            ? await this.tasksService.applyExecutionOrderClosureWithManager(
                qr.manager,
                tenantId,
                order.taskId,
                { status: nextTaskStatus, executionOrderId: order.id },
                actor,
              )
            : null;
          if (!projected) {
            this.logger.warn(
              `OT ${order.id}: cierre sin proyectar, la referencia no es una tarea de la empresa.`,
            );
          }
        }
      }
      if (order.ticketId) {
        if (this.assuranceNotifier) {
          await this.assuranceNotifier.notifyClosedWithManager(qr.manager, {
            ticketId: order.ticketId,
            executionOrderId: order.id,
            result: validated.result,
            workType: order.workType,
            expedienteId:
              order.originContext === WorkOrderSourceContext.CRM ? order.originRefId : null,
            tenantId,
            actorUserId: actor.sub,
          });
        } else {
          this.logger.warn(`OT ${order.id}: cierre sin avisar al ticket, falta el notificador.`);
        }
      }

      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.close',
        id,
        saved.version,
        context,
        receipt,
        'ExecutionOrderClosedV1',
        { result: validated.result, closedAt: (saved.closedAt ?? new Date()).toISOString() },
      );

      return saved;
    });
  }

  async assign(
    id: string,
    input: { assigneeType: 'TECHNICIAN' | 'CREW'; assigneeId: string; reason?: string | null },
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrder> {
    if (input.assigneeType === 'CREW') {
      throw new ForbiddenException({
        code: 'CREW_MEMBERSHIP_RESOLVER_UNAVAILABLE',
        message: 'La ejecución por cuadrilla requiere resolver membresía y vigencia.',
      });
    }
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    // La zona de la empresa se lee antes de la transacción: una sola conexión por operación.
    const timezone = (await this.eventAssignment?.resolveTimezone(tenantId)) ?? null;
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      let order = await this.requireOrder(qr.manager, tenantId, id);
      await this.assertSupervisionScope(qr.manager, tenantId, order, actor);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.assign',
        { executionOrderId: id, input },
        context,
      );
      if (receipt?.replay) return order;
      this.assertVersion(order, context?.ifMatch);
      this.assertAssignable(order, input.reason);
      const linkedEventId = order.scheduleEventId;
      const technicianChanged =
        (order.assignedTechnicianId ?? '').toLowerCase() !== input.assigneeId.toLowerCase();
      // Una cuadrilla o un proveedor no son personas de la agenda: solo el técnico se valida y mueve la visita.
      if (input.assigneeType === 'TECHNICIAN' && (linkedEventId || technicianChanged)) {
        // Orden único de bloqueos: persona de destino → visita (dentro del puerto) → orden.
        await this.requireEventAssignment().reassignLinkedEventWithManager(
          qr.manager,
          tenantId,
          {
            scheduleEventId: linkedEventId ?? null,
            technicianChanged,
            executionOrderId: order.id,
            assigneeUserId: input.assigneeId,
            timezone,
          },
          actor,
        );
        order = await this.relockOrder(qr.manager, tenantId, id, linkedEventId);
        this.assertVersion(order, context?.ifMatch);
        this.assertAssignable(order, input.reason);
      }
      const expectedVersion = order.version ?? 1;
      const fromStatus = order.status;
      const previousTechnicianId = order.assignedTechnicianId ?? null;
      if (input.assigneeType === 'TECHNICIAN') order.assignedTechnicianId = input.assigneeId;
      else order.assignedCrewId = input.assigneeId;
      // Una bloqueada sigue bloqueada, con su hora de inicio: quien la recibe resuelve el bloqueo.
      if (fromStatus !== ExecutionOrderStatus.BLOCKED) order.status = ExecutionOrderStatus.ASSIGNED;
      order.version = expectedVersion + 1;
      order.updatedByUserId = actor.sub;
      // T0 (CA-01): la asignación se declara como campo persistible. Sin esta
      // declaración el UPDATE escribía solo el núcleo y la base conservaba el
      // técnico anterior mientras la respuesta mostraba el nuevo.
      const saved = await this.persistOrderOptimistically(qr.manager, order, expectedVersion, {
        assignment: true,
      });
      // MOD11 T1 B1 (CA-01): la asignación es una transición y deja asiento
      // en la misma transacción que el cambio.
      await this.recordStatusTransition(qr.manager, tenantId, {
        executionOrderId: order.id,
        fromStatus,
        toStatus: order.status,
        actorUserId: actor.sub,
        reason: input.reason,
      });
      // La respuesta es un recibo: sin esta entrada la auditoría no diría a quién se asignó.
      await this.auditService?.logWithin(
        {
          tenantId,
          schemaName,
          userId: actor.sub,
          action: AuditAction.UPDATE,
          entityType: 'ExecutionOrders',
          entityId: order.id,
          oldValue: { assignedTechnicianId: previousTechnicianId },
          newValue: { assignedTechnicianId: saved.assignedTechnicianId },
        },
        qr.manager,
      );
      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.assign',
        id,
        saved.version,
        context,
        receipt,
        'VisitResourceChangedV1',
        { resourceType: 'TECHNICIAN', resourceId: input.assigneeId },
      );
      return saved;
    });
  }

  /**
   * MOD11 T2 — anulación por error (ADR-090 §D3, CA-09/CA-10).
   *
   * Mecanismo (ver informe T2): `status = CANCELLED` + `is_annulled = true`
   * (migración 136), sin estado terminal nuevo. De ahí sale todo lo demás
   * sin tocar ninguna lista de terminalidad: la anulada libera su origen
   * (135, por estado), entra en la purga de retención (134, por estado),
   * sale del pool y de la bandeja, y ningún comando de ejecución la toca
   * (`assertMutable` ya rechaza `CANCELLED`).
   *
   * - Exige motivo no vacío y rol de supervisión (el guard lo impone por
   *   `@Roles` + `SUPERVISE`; aquí se revalida el alcance como en
   *   `createFollowUp`, para que el servicio sea seguro ante llamantes
   *   internos).
   * - Alcanza a la OT despachada sin cita: no exige evento ni asignación. Si tiene visita abierta,
   *   la cancela en la misma transacción y su solicitud vuelve a «por programar».
   * - Conserva `scheduleEventId`: la revisión de causas de la agenda compara ese vínculo.
   * - No destruye rastro (D5): la fila permanece, con asiento de transición
   *   y hecho de dominio `ExecutionOrderAnnulledV1`.
   * - `result` queda intacto (normalmente null): la anulación no es un
   *   desenlace de ejecución y no debe alimentar lecturas de resultado.
   */
  async annul(
    id: string,
    input: { reason: string },
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrder> {
    const motive = typeof input?.reason === 'string' ? input.reason.trim() : '';
    if (!motive) {
      throw new BadRequestException({
        code: 'ANNULMENT_REASON_REQUIRED',
        message: 'La anulación por error exige el motivo.',
      });
    }
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      let order = await this.requireOrder(qr.manager, tenantId, id);
      await this.assertSupervisionScope(qr.manager, tenantId, order, actor);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.annul',
        { executionOrderId: id, input: { reason: motive } },
        context,
      );
      if (receipt?.replay) return order;
      this.assertVersion(order, context?.ifMatch);
      // Terminal (incluida una OT ya cancelada o ya anulada) no se anula:
      // reescribir un cierre es el defecto CA-12 en otra puerta.
      this.assertMutable(order);
      const linkedEventId = order.scheduleEventId;
      if (linkedEventId) {
        // Orden único de bloqueos: visita (dentro del puerto) → orden.
        await this.requireEventAssignment().cancelLinkedEventWithManager(
          qr.manager,
          tenantId,
          { scheduleEventId: linkedEventId, executionOrderId: order.id },
          actor,
        );
        order = await this.relockOrder(qr.manager, tenantId, id, linkedEventId);
        this.assertVersion(order, context?.ifMatch);
        this.assertMutable(order);
      }
      const expectedVersion = order.version ?? 1;
      const fromStatus = order.status;
      const now = new Date();
      order.status = ExecutionOrderStatus.CANCELLED;
      order.isAnnulled = true;
      order.closedAt = now;
      order.closeNotes = motive;
      order.version = expectedVersion + 1;
      order.updatedByUserId = actor.sub;
      // T0 (doctrina opt-in): la anulación declara su columna; ningún otro
      // comando la persiste.
      const saved = await this.persistOrderOptimistically(qr.manager, order, expectedVersion, {
        annulment: true,
      });
      // MOD11 T1 B1 (CA-01): la anulación es una transición y deja asiento
      // en la misma transacción que el cambio (D5: sin excepción al rastro).
      await this.recordStatusTransition(qr.manager, tenantId, {
        executionOrderId: order.id,
        fromStatus,
        toStatus: ExecutionOrderStatus.CANCELLED,
        changedAt: now,
        actorUserId: actor.sub,
        reason: motive,
      });
      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.annul',
        id,
        saved.version,
        context,
        receipt,
        // El motivo es texto libre: se queda en la orden y no viaja en el evento.
        'ExecutionOrderAnnulledV1',
      );
      this.logger.log(`OT ${id} anulada por error. Motivo registrado. Actor: ${actor.sub}`);
      return saved;
    });
  }

  /**
   * Amplía el plazo tras el que la purga vacía motivo, autor y nota (spec 2027-01-01 §3). Todo se
   * comprueba con la orden bloqueada: si la purga ganó, aquí ya se ven sus asientos vaciados.
   */
  async extendRetention(
    id: string,
    input: ExtendExecutionOrderRetentionCommand,
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<Pick<ExecutionOrder, 'id' | 'status' | 'version'>> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const found = await this.requireOrder(qr.manager, tenantId, id);
      await this.assertSupervisionScope(qr.manager, tenantId, found, actor);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.extend_retention',
        { executionOrderId: id, input },
        context,
      );
      const order = await this.relockOrder(qr.manager, tenantId, id, found.scheduleEventId);
      if (receipt?.replay) return order;
      this.assertVersion(order, context?.ifMatch);
      const retention = await this.readHistoryRetention(qr.manager, tenantId, id);
      if (!retention) {
        throw new ConflictException({
          code: 'EXECUTION_ORDER_STATUS_NOT_ALLOWED',
          message: 'Solo se amplía el plazo del historial de una orden terminada.',
        });
      }
      if (!retention.available) {
        throw new ConflictException({
          code: 'EXECUTION_ORDER_HISTORY_PURGED',
          message: 'El historial ya no conserva motivos, autores ni notas.',
        });
      }
      const option = retention.options.find(({ months }) => months === input.months);
      if (!option) {
        throw new ConflictException({
          code: 'EXECUTION_ORDER_RETENTION_LIMIT_REACHED',
          message: `El plazo del historial se amplía como máximo ${EXECUTION_ORDER_RETENTION_MAX_EXTENSION_MONTHS} meses por orden.`,
        });
      }
      // Ampliar sin dejar constancia no está permitido: sin auditoría se revierte todo.
      if (!this.auditService) {
        throw new ServiceUnavailableException({
          code: 'SERVICE_UNAVAILABLE',
          message: 'La auditoría no está disponible temporalmente.',
        });
      }
      const version = (order.version ?? 1) + 1;
      // Sin `persistOrderOptimistically`: reescribiría las notas de cierre, que pueden estar suprimidas.
      await qr.manager.query(
        `UPDATE execution_orders
            SET retention_extension_months = $3, version = $4, updated_by_user_id = $5
          WHERE id = $1 AND tenant_id = $2`,
        [id, tenantId, order.retentionExtensionMonths + input.months, version, actor.sub],
      );
      await this.auditService.logWithin(
        {
          tenantId,
          schemaName,
          userId: actor.sub,
          action: AuditAction.UPDATE,
          entityType: 'ExecutionOrders',
          entityId: id,
          oldValue: { historyExpiresAt: retention.expiresAt },
          newValue: {
            historyExpiresAt: option.expiresAt,
            months: input.months,
            reasonCode: input.reason,
          },
        },
        qr.manager,
      );
      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.extend_retention',
        id,
        version,
        context,
        receipt,
      );
      return { id, status: order.status, version };
    });
  }

  /** Vencimiento del historial para el detalle; nulo si la orden está abierta. */
  async getHistoryRetention(order: ExecutionOrder): Promise<ExecutionOrderHistoryRetention | null> {
    if (!isOneOf(order.status, EXECUTION_ORDER_TERMINAL_STATUSES)) return null;
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.readHistoryRetention(qr.manager, tenantId, order.id),
    );
  }

  /**
   * Única lectura del vencimiento para el detalle, las acciones y el comando. Nulo si la orden está
   * abierta o su cierre no se puede calcular. Trae una fila por ampliación que cabe, y la de 0 meses.
   */
  private async readHistoryRetention(
    manager: EntityManager,
    tenantId: string,
    executionOrderId: string,
  ): Promise<ExecutionOrderHistoryRetention | null> {
    const expiry = (months: string) =>
      `execution_order_history_expires_at(o.tenant_id, o.id, o.closed_at, ${months})`;
    const [current, ...options] = (await manager.query(
      `SELECT extra.months AS "months",
              ${expiry('o.retention_extension_months + extra.months')} AS "expiresAt",
              ${expiry('$4::int')} AS "maxExpiresAt",
              ${expiry('o.retention_extension_months')} > clock_timestamp()
                AND NOT EXISTS (
                  SELECT 1
                    FROM execution_order_status_transitions t
                   WHERE t.tenant_id = o.tenant_id
                     AND t.execution_order_id = o.id
                     AND t.changed_by = $5
                ) AS "available"
         FROM execution_orders o
        CROSS JOIN unnest($3::int[]) AS extra(months)
        WHERE o.id = $1
          AND o.tenant_id = $2
          AND o.status::text = ANY($6::text[])
          AND o.retention_extension_months + extra.months <= $4::int
        ORDER BY extra.months`,
      [
        executionOrderId,
        tenantId,
        [0, ...EXECUTION_ORDER_RETENTION_EXTENSION_MONTHS],
        EXECUTION_ORDER_RETENTION_MAX_EXTENSION_MONTHS,
        TRANSITION_RETENTION_ANONYMIZED_SENTINEL,
        [...EXECUTION_ORDER_TERMINAL_STATUSES],
      ],
    )) as Array<{
      months: ExecutionOrderRetentionExtensionMonths;
      expiresAt: Date | null;
      maxExpiresAt: Date | null;
      available: boolean;
    }>;
    if (!current?.expiresAt || !current.maxExpiresAt) return null;
    return {
      expiresAt: current.expiresAt.toISOString(),
      maxExpiresAt: current.maxExpiresAt.toISOString(),
      available: current.available,
      options: current.available
        ? options.map(({ months, expiresAt }) => ({ months, expiresAt: expiresAt!.toISOString() }))
        : [],
    };
  }

  async block(
    id: string,
    input: { reasonCode: string; note?: string | null },
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrder> {
    return this.transitionExecutionOrder(
      id,
      ExecutionOrderStatus.BLOCKED,
      actor,
      context,
      'execution_order.block',
      COMMAND_STATUSES.block,
      input,
      'ExecutionOrderBlockedV1',
    );
  }

  async unblock(
    id: string,
    input: { resolutionCode: string; note?: string | null },
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrder> {
    return this.transitionExecutionOrder(
      id,
      ExecutionOrderStatus.IN_PROGRESS,
      actor,
      context,
      'execution_order.unblock',
      COMMAND_STATUSES.unblock,
      input,
      'ExecutionOrderStartedV1',
    );
  }

  /** Desbloqueo por quien supervisa la sede, sin ser quien ejecuta; la nota la exige el DTO. */
  async unblockSupervised(
    id: string,
    input: { resolutionCode: string; note: string },
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrder> {
    return this.transitionExecutionOrder(
      id,
      ExecutionOrderStatus.IN_PROGRESS,
      actor,
      context,
      'execution_order.unblock_supervised',
      COMMAND_STATUSES.unblock,
      input,
      'ExecutionOrderStartedV1',
      { supervised: true },
    );
  }

  /** Último bloqueo de la orden y su solución, sin etiquetas de persona (las pone el detalle). */
  async getLastBlock(executionOrderId: string): Promise<ExecutionOrderLastBlock | null> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Un asiento BLOCKED → BLOCKED es una reasignación, no un bloqueo nuevo.
      const block = await qr.manager.findOne(ExecutionOrderStatusTransition, {
        where: {
          tenantId,
          executionOrderId,
          toStatus: ExecutionOrderStatus.BLOCKED,
          fromStatus: Not(ExecutionOrderStatus.BLOCKED),
          correctionOfId: IsNull(),
        },
        order: { changedAt: 'DESC', createdAt: 'DESC' },
      });
      if (!block) return null;
      const resolution = await qr.manager.findOne(ExecutionOrderStatusTransition, {
        where: {
          tenantId,
          executionOrderId,
          fromStatus: ExecutionOrderStatus.BLOCKED,
          toStatus: ExecutionOrderStatus.IN_PROGRESS,
          correctionOfId: IsNull(),
          changedAt: MoreThanOrEqual(block.changedAt),
        },
        order: { changedAt: 'ASC', createdAt: 'ASC' },
      });
      const person = (userId: string | null) =>
        userId && userId !== TRANSITION_RETENTION_ANONYMIZED_SENTINEL ? { id: userId } : null;
      // Los registros anteriores a la lista cerrada guardaban texto libre: no se exponen.
      return {
        reasonCode: isOneOf(block.reason, EXECUTION_ORDER_BLOCK_REASON_CODES) ? block.reason : null,
        note: block.note ?? null,
        blockedAt: block.changedAt.toISOString(),
        blockedBy: person(block.changedBy),
        resolution: resolution
          ? {
              resolutionCode: isOneOf(resolution.reason, EXECUTION_ORDER_BLOCK_RESOLUTION_CODES)
                ? resolution.reason
                : null,
              note: resolution.note ?? null,
              resolvedAt: resolution.changedAt.toISOString(),
              resolvedBy: person(resolution.changedBy),
            }
          : null,
      };
    });
  }

  /**
   * Corrección aditiva de un asiento de transición (MOD11 T1 B2, ADR-089 §D3,
   * spec §4.3, CA-04).
   *
   * Un asiento nunca se edita ni se borra: la corrección es un asiento NUEVO
   * que referencia al corregido con `correctionOfId`, con su actor
   * (`changedBy`) y su motivo (`reason`). El original permanece visible.
   *
   * Decisiones de alcance T1:
   * - No muta la OT (sin cambio de estado, versión, `startedAt`/`closedAt`):
   *   la corrección documenta el hecho, no re-ejecuta la transición (CA-05).
   * - El asiento nuevo repite el destino del corregido como auto-transición
   *   (`fromStatus = toStatus = original.toStatus`): es neutro para la
   *   derivación de tiempos (ADR-089 §D2) y conserva el contexto del hecho
   *   corregido. La referencia vive en `correctionOfId`, nunca en `reason`
   *   (dictamen B3 §2: `reason` mantiene finalidad operativa).
   * - Sin recibo de comando ni evento de outbox: no hay cambio de estado que
   *   idempotar ni que publicar; el asiento es el hecho auditable.
   * - Sin superficie HTTP en T1: no se amplían `@Roles` ni `@Permissions`;
   *   la consulta paginada es T3 con dictamen sec-eng.
   */
  async correctStatusTransition(
    executionOrderId: string,
    transitionId: string,
    input: { reason: string },
    actor: JwtPayload,
  ): Promise<ExecutionOrderStatusTransition> {
    if (!UUID_PATTERN.test(transitionId)) {
      throw new BadRequestException({
        code: 'TRANSITION_CORRECTION_INVALID_ID',
        message: 'El identificador del asiento a corregir no es válido.',
      });
    }
    const motive = this.toTransitionReason(input?.reason);
    if (!motive) {
      throw new BadRequestException({
        code: 'TRANSITION_CORRECTION_REASON_REQUIRED',
        message: 'La corrección exige el motivo de la enmienda.',
      });
    }
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.requireOrder(qr.manager, tenantId, executionOrderId);
      const original = await qr.manager.findOne(ExecutionOrderStatusTransition, {
        where: { id: transitionId, executionOrderId, tenantId },
      });
      if (!original) {
        throw new NotFoundException('Asiento de transición no encontrado');
      }
      const seat: DeepPartial<ExecutionOrderStatusTransition> = {
        tenantId,
        executionOrderId,
        fromStatus: original.toStatus,
        toStatus: original.toStatus,
        changedAt: new Date(),
        changedBy: actor.sub,
        reason: motive,
        correctionOfId: original.id,
      };
      const saved = await qr.manager.save(ExecutionOrderStatusTransition, seat);
      // B3 §3.4: el log lleva identificadores operativos, nunca `reason` en
      // claro ni volcado del asiento.
      this.logger.log(
        `OT ${executionOrderId} asiento ${original.id} corregido con asiento ${saved.id}. Actor: ${actor.sub}`,
      );
      return saved;
    });
  }

  async registerEvidence(
    id: string,
    input: {
      mediaAssetId: string;
      evidenceType: string;
      requirementKey: string;
      expiresAt: string;
      capturedAt?: string | null;
    },
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<ExecutionOrderEvidenceContract> {
    const port = this.evidenceAssetPort;
    if (!port) {
      throw new ServiceUnavailableException({
        code: 'MEDIA_ASSET_BOUNDARY_UNAVAILABLE',
        message: 'La evidencia requiere validación de Media antes de enlazarse a la OT.',
      });
    }

    this.assertEvidenceExpiresAt(input.expiresAt);

    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.evidence',
        { executionOrderId: id, input },
        context,
      );
      if (receipt?.replay && receipt.resourceRef) {
        const existing = await qr.manager.findOne(ExecutionOrderEvidence, {
          where: { id: receipt.resourceRef, tenantId },
        });
        if (existing) {
          return this.toEvidenceContract(existing);
        }
      }
      this.assertVersion(order, context?.ifMatch);
      this.assertMutable(order);
      this.assertRegistrationActive(order);

      // El asset no puede ser reutilizado por otra OT del mismo tenant aunque
      // todavía esté AVAILABLE y no tenga claim. El upload-intent es la
      // autorización durable que une Media con esta OT; se verifica antes de
      // consultar el asset y, por tanto, antes de cualquier side effect.
      const uploadIntent = await qr.manager.findOne(ExecutionOrderEvidenceUploadIntent, {
        where: {
          mediaAssetId: input.mediaAssetId,
          executionOrderId: id,
          tenantId,
        },
      });
      if (!uploadIntent) {
        throw new ConflictException({
          code: 'EVIDENCE_UPLOAD_INTENT_REQUIRED',
          message: 'El asset no tiene un intento de carga vigente vinculado a esta OT.',
        });
      }
      this.assertEvidenceUploadIntentCurrent(uploadIntent);

      // ── Validación del asset contra Media/Assets ─────────────────────────
      // Verificar que el asset existe y está AVAILABLE
      let assetStatus: { status: string; mimeType: string };
      try {
        assetStatus = await port.getAssetStatus(input.mediaAssetId, schemaName);
      } catch (err: unknown) {
        throw new ConflictException({
          code: 'EVIDENCE_ASSET_NOT_FOUND',
          message: 'El asset de evidencia no existe o no pertenece a este tenant.',
        });
      }

      if (assetStatus.status !== 'AVAILABLE') {
        throw new ConflictException({
          code: 'EVIDENCE_ASSET_NOT_AVAILABLE',
          message: `El asset no está disponible (estado: ${assetStatus.status}). Solo assets en estado AVAILABLE pueden registrarse como evidencia.`,
        });
      }

      // Media ya contrastó este tipo con el contenido real del archivo al subirlo.
      if (input.evidenceType === 'PHOTO' && !assetStatus.mimeType?.startsWith('image/')) {
        throw new BadRequestException({
          code: 'EVIDENCE_PHOTO_NOT_IMAGE',
          message: 'La evidencia de tipo foto debe ser una imagen.',
        });
      }

      // ── Crear registro de evidencia PRIMERO (P0-2: compensación) ────────
      // Si el claim falla después, la evidencia queda con assetStatus 'CLAIM_FAILED'
      // y puede ser retomada por un proceso de reconciliación.
      const expectedVersion = order.version ?? 1;
      order.version = expectedVersion + 1;
      order.updatedByUserId = actor.sub;
      await this.persistOrderOptimistically(qr.manager, order, expectedVersion);

      const evidence = await qr.manager.save(
        ExecutionOrderEvidence,
        qr.manager.create(ExecutionOrderEvidence, {
          executionOrderId: id,
          tenantId,
          evidenceType: input.evidenceType,
          mediaAssetId: input.mediaAssetId,
          requirementKey: input.requirementKey,
          assetStatus: 'PENDING', // Evidencia creada pero asset aún no reclamado (P0-2)
          capturedAt: input.capturedAt ? new Date(input.capturedAt) : null,
          fileName: null,
          notes: null,
          actorUserId: actor.sub,
        }),
      );

      // ── Reclamar el asset atómicamente (P0-2: después de crear evidence) ─
      try {
        await port.claimAsset(input.mediaAssetId, schemaName, id);
      } catch (err: unknown) {
        // El claim falló — marcar evidencia como FAILED (no huérfana)
        await qr.manager.update(ExecutionOrderEvidence, evidence.id, {
          assetStatus: 'CLAIM_FAILED',
        } as Partial<ExecutionOrderEvidence>);
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('reclamado') || msg.includes('claim')) {
          throw new ConflictException({
            code: 'EVIDENCE_ASSET_ALREADY_CLAIMED',
            message: 'El asset ya fue vinculado a otra evidencia u OT.',
          });
        }
        throw err;
      }

      // Claim exitoso — actualizar estado del asset
      evidence.assetStatus = 'AVAILABLE';
      await qr.manager.update(ExecutionOrderEvidence, evidence.id, {
        assetStatus: 'AVAILABLE',
      } as Partial<ExecutionOrderEvidence>);

      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.evidence',
        evidence.id,
        order.version ?? 1,
        context,
        receipt,
      );

      return this.toEvidenceContract({ ...evidence, assetStatus: 'AVAILABLE' });
    });
  }

  async createEvidenceAssetReceipt(
    id: string,
    file: Express.Multer.File,
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<EvidenceAssetReceipt> {
    const port = this.evidenceAssetPort;
    if (!port) {
      throw new ServiceUnavailableException({
        code: 'MEDIA_ASSET_BOUNDARY_UNAVAILABLE',
        message: 'La carga de evidencia no está disponible hasta validar el asset en Media.',
      });
    }

    const { tenantId, schemaName } = TenantContext.getOrThrow();

    const fileFingerprint = this.createEvidenceUploadFingerprint(file);

    // ── Paso 1: Reservar la clave y crear el intent durable ───────────────
    // El intent sobrevive al upload de Media para autorizar polling y
    // reconciliación. Si el upload falla, el intent queda FAILED y es visible
    // en el recibo.
    const intent = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.evidence_asset',
        { executionOrderId: id, fileFingerprint },
        context,
      );

      if (receipt?.replay) {
        // La relación tipada evidenceUploadIntentId es la fuente autoritativa;
        // resourceRef es el fallback de compatibilidad para registros
        // anteriores a la migración (columna null).
        const intentId = receipt.evidenceUploadIntentId ?? receipt.resourceRef;
        if (!intentId) {
          throw new ConflictException({
            code: 'EVIDENCE_UPLOAD_INTENT_PURGED',
            message:
              'La carga original de evidencia no puede reanudarse (no existe un intento de carga asociado). Usa una clave de idempotencia nueva.',
          });
        }

        const replayIntent = await qr.manager.findOne(ExecutionOrderEvidenceUploadIntent, {
          where: {
            id: intentId,
            executionOrderId: id,
            tenantId,
          },
        });
        if (!replayIntent) {
          // Intent purgado (o referencia legacy caducada) con registro vivo:
          // desenlace terminal, no un EVIDENCE_UPLOAD_IN_PROGRESS permanente.
          throw new ConflictException({
            code: 'EVIDENCE_UPLOAD_INTENT_PURGED',
            message:
              'La carga original de evidencia no puede reanudarse (intento purgado o expirado). Usa una clave de idempotencia nueva.',
          });
        }
        if (replayIntent.status === 'FAILED') {
          throw new ConflictException({
            code: 'EVIDENCE_UPLOAD_FAILED',
            message: 'La carga original de evidencia no pudo completarse.',
          });
        }
        if (replayIntent.status === 'REJECTED') {
          throw new ConflictException({
            code: 'EVIDENCE_UPLOAD_REJECTED',
            message: 'La carga original de evidencia fue rechazada por el análisis.',
          });
        }
        if (replayIntent.status === 'EXPIRED') {
          throw new ConflictException({
            code: 'EVIDENCE_UPLOAD_EXPIRED',
            message: 'La carga original de evidencia venció antes de completarse.',
          });
        }
        if (replayIntent.expiresAt !== null && replayIntent.expiresAt.getTime() <= Date.now()) {
          throw new ConflictException({
            code: 'EVIDENCE_UPLOAD_EXPIRED',
            message: 'La carga original de evidencia venció antes de completarse.',
          });
        }
        if (!replayIntent.mediaAssetId) {
          // Único caso legítimo de "en proceso": intent PENDING con la subida
          // realmente en curso. Todo estado terminal ya se resolvió arriba.
          throw new ConflictException({
            code: 'EVIDENCE_UPLOAD_IN_PROGRESS',
            message: 'La carga de evidencia todavía está en proceso.',
          });
        }

        return {
          intent: replayIntent,
          receipt,
          orderVersion: order.version ?? 1,
        };
      }

      this.assertVersion(order, context?.ifMatch);
      this.assertMutable(order);

      const expiresAt = new Date(
        Date.now() + 24 * 60 * 60 * 1000, // 24h TTL
      );

      const createdIntent = await qr.manager.save(
        qr.manager.create(ExecutionOrderEvidenceUploadIntent, {
          executionOrderId: id,
          tenantId,
          mediaAssetId: null,
          status: 'PENDING',
          expiresAt,
          actorUserId: actor.sub,
        }),
      );

      // Vincular la reserva al intent antes de salir de la transacción evita
      // que un retry concurrente pueda reservar un segundo intent mientras
      // Media procesa el binario. La relación tipada evidenceUploadIntentId es
      // la fuente autoritativa del replay; resourceRef se conserva como
      // referencia genérica de compatibilidad con registros legacy.
      if (receipt && this.reliabilityService) {
        await this.reliabilityService.completeIdempotency(qr.manager, receipt.intentId, {
          resourceRef: createdIntent.id,
          evidenceUploadIntentId: createdIntent.id,
          resultCode: 'UPLOAD_INTENT_CREATED',
          resultStatus: 'PENDING',
          resourceVersion: order.version ?? 1,
        });
      }

      return { intent: createdIntent, receipt, orderVersion: order.version ?? 1 };
    });

    if (intent.receipt?.replay) {
      return this.toEvidenceAssetReceipt(intent.intent);
    }

    // ── Paso 2: Subir asset a Media (bounded context independiente) ─────
    let uploadResult: EvidenceUploadResult;
    try {
      uploadResult = await port.createUploadIntent(schemaName, file, actor.sub);
    } catch (err: unknown) {
      // Compensación best-effort: marcar el intent como FAILED no puede
      // sustituir al error real de la subida. Si el UPDATE falla, el
      // diagnóstico que importa es el de Media, no el de la compensación, así
      // que este catch anidado lo aísla y siempre se relanza `err`.
      try {
        await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
          await qr.manager.update(ExecutionOrderEvidenceUploadIntent, intent.intent.id, {
            status: 'FAILED',
            mediaAssetId: null,
          });
        });
      } catch (compensationError: unknown) {
        this.logger.warn(
          `No se pudo marcar el intent de evidencia ${intent.intent.id} como FAILED ` +
            `(${summarizeErrorForLog(compensationError)}); ` +
            `queda para reconciliación por expiración.`,
        );
      }
      throw err;
    }

    // ── Paso 3: Vincular intent con el asset creado ─────────────────────
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await qr.manager.update(ExecutionOrderEvidenceUploadIntent, intent.intent.id, {
        mediaAssetId: uploadResult.mediaAssetId,
        status: 'PENDING_ANALYSIS',
        // El asset quedó vinculado al intent: la reserva de 24h deja de
        // gobernar la retención. A partir de aquí manda el horizonte del
        // registro de idempotencia (90 días), no la reserva original.
        expiresAt: null,
      });

      if (intent.receipt) {
        await this.finishCommand(
          qr.manager,
          tenantId,
          actor,
          'execution_order.evidence_asset',
          id,
          intent.orderVersion,
          context,
          intent.receipt,
          undefined,
          {},
          intent.intent.id,
        );
      }
    });

    return this.toEvidenceAssetReceipt(
      {
        ...intent.intent,
        mediaAssetId: uploadResult.mediaAssetId,
        status: 'PENDING_ANALYSIS',
      },
      uploadResult.uploadedAt,
    );
  }

  async getEvidenceAssetReceipt(id: string, mediaAssetId: string): Promise<EvidenceAssetReceipt> {
    const port = this.evidenceAssetPort;
    if (!port) {
      throw new ServiceUnavailableException({
        code: 'MEDIA_ASSET_BOUNDARY_UNAVAILABLE',
        message: 'El asset de evidencia no puede consultarse sin el boundary de Media.',
      });
    }

    const { tenantId, schemaName } = TenantContext.getOrThrow();

    // Verificar que la OT existe y que el asset está vinculado a ella (P0-1: IDOR)
    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.requireOrder(qr.manager, tenantId, id);

      // Verificar vinculación OT–asset vía evidence e intent.
      // Sin ningún vínculo, NO consultar Media (P0-1: previene enumeración intra-tenant).
      const evidence = await qr.manager.findOne(ExecutionOrderEvidence, {
        where: { mediaAssetId, executionOrderId: id, tenantId },
      });

      const intent = evidence
        ? null // Si ya hay evidence, no necesitamos el intent
        : await qr.manager.findOne(ExecutionOrderEvidenceUploadIntent, {
            where: { mediaAssetId, executionOrderId: id, tenantId },
          });

      if (!intent && !evidence) {
        throw new NotFoundException('OT de ejecución no encontrada');
      }

      if (intent) {
        this.assertEvidenceUploadIntentCurrent(intent);
      }

      // Vinculo existe — consultar estado real en Media
      const status = await port.getAssetStatus(mediaAssetId, schemaName);

      const receipt: EvidenceAssetReceipt = {
        intentId: intent?.id ?? evidence?.id ?? '',
        mediaAssetId,
        status: status.status as EvidenceAssetReceipt['status'],
        uploadedAt: status.uploadedAt,
      };
      if (status.expiresAt) {
        receipt.expiresAt = status.expiresAt;
      }
      return receipt;
    });

    return result;
  }

  /**
   * Obtiene una URL firmada para descargar el contenido de un asset de evidencia.
   *
   * - TTL máximo de 15 minutos (900s)
   * - Re-autorización por cada request de descarga
   * - No expone objectKey, bucket ni secretos en respuesta o logs
   * - Verifica pertenencia al tenant y existencia de la OT
   *
   * Retorna la URL firmada para que el controller emita un 302 redirect.
   */
  async getEvidenceContentRedirect(id: string, mediaAssetId: string): Promise<string> {
    const port = this.evidenceAssetPort;
    if (!port) {
      throw new ServiceUnavailableException({
        code: 'MEDIA_ASSET_BOUNDARY_UNAVAILABLE',
        message: 'La descarga de evidencia no está disponible.',
      });
    }

    const { tenantId, schemaName } = TenantContext.getOrThrow();

    // Verificar que la OT existe y que el asset está vinculado a ella (P0-1: IDOR)
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.requireOrder(qr.manager, tenantId, id);

      const evidence = await qr.manager.findOne(ExecutionOrderEvidence, {
        where: { mediaAssetId, executionOrderId: id, tenantId },
      });

      if (!evidence) {
        throw new NotFoundException('OT de ejecución no encontrada');
      }
    });

    // Obtener signed URL con TTL máximo de 15 minutos
    return port.getSignedUrl(mediaAssetId, schemaName, 900);
  }

  /**
   * «Devolver a programación»: la solicitud de visita vuelve a pedir fecha al proyectarse el evento.
   * Solo desde una orden completada con observaciones cuya solicitud siga cerrada y apunte a ella.
   */
  async createFollowUp(
    id: string,
    input: { reasonCode: string; dueAt?: string | null },
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<{ intentId: string; resourceRef: string; status: 'ACCEPTED'; version: number }> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      await this.assertSupervisionScope(qr.manager, tenantId, order, actor);
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.follow_up',
        { executionOrderId: id, input },
        context,
      );

      if (receipt?.replay && receipt.resourceRef && receipt.resourceVersion !== null) {
        return {
          intentId: receipt.intentId,
          resourceRef: receipt.resourceRef,
          status: 'ACCEPTED',
          version: receipt.resourceVersion,
        };
      }

      this.requireEventAssignment();
      if (!(await this.canReturnToScheduling(qr.manager, tenantId, order, { lock: true }))) {
        throw new ConflictException({
          code: 'FOLLOW_UP_NOT_ALLOWED',
          message:
            'La orden no se puede devolver a programación: debe estar completada con observaciones y su solicitud de visita seguir cerrada.',
        });
      }

      const followUpId = randomUUID();
      const expectedVersion = order.version ?? 1;
      order.version = expectedVersion + 1;
      order.updatedByUserId = actor.sub;
      const saved = await this.persistOrderOptimistically(qr.manager, order, expectedVersion);

      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_order.follow_up',
        id,
        saved.version,
        context,
        receipt,
        'ExecutionOrderFollowUpRequiredV1',
        { followUpId, reasonCode: input.reasonCode },
        followUpId,
      );

      return {
        intentId: receipt?.intentId ?? followUpId,
        resourceRef: followUpId,
        status: 'ACCEPTED',
        version: saved.version,
      };
    });
  }

  async redriveEvent(
    eventId: string,
    input: RedriveExecutionOrderEventInput,
    actor: JwtPayload,
    context?: ExecutionOrderCommandContext,
  ): Promise<{ eventId: string; correlationId: string; status: 'QUEUED' }> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const event = await qr.manager.findOne(ExecutionOrderOutboxEvent, {
        where: { tenantId, eventId },
      });
      if (!event) {
        throw new NotFoundException('Evento operativo no encontrado');
      }

      this.assertRedriveEventShape(event);
      if (!event.lastError) {
        throw new ConflictException({
          code: 'EVENT_NOT_IN_DLQ',
          message: 'El evento no está disponible en la cola de intervención.',
        });
      }

      const order = await this.requireOrder(qr.manager, tenantId, event.aggregateId);
      if (!order.ticketId || order.ticketId !== input.ticketId) {
        throw new NotFoundException('Evento operativo no encontrado');
      }
      await this.assertSupervisionScope(qr.manager, tenantId, order, actor);

      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_event.redrive',
        {
          eventId,
          eventType: event.eventType,
          causeCode: input.causeCode,
          ticketId: input.ticketId,
        },
        context,
      );
      if (receipt?.replay) {
        return { eventId, correlationId: event.correlationId, status: 'QUEUED' };
      }

      const result = await qr.manager
        .createQueryBuilder()
        .update(ExecutionOrderOutboxEvent)
        .set({
          publishedAt: null,
          availableAt: new Date(),
          leaseUntil: null,
          lastError: null,
          // Genera un nuevo identificador de job en el relay sin cambiar el
          // eventId del envelope. Los duplicados siguen siendo neutralizados
          // por el inbox del consumidor.
          attemptCount: () => 'attempt_count + 1',
        })
        .where('id = :id AND tenant_id = :tenantId AND last_error IS NOT NULL', {
          id: event.id,
          tenantId,
        })
        .execute();
      if ((result.affected ?? 0) !== 1) {
        throw new ConflictException({
          code: 'EVENT_REDRIVE_CONFLICT',
          message: 'El evento cambió mientras se solicitaba su redrive.',
        });
      }

      // El marcador terminal de DLQ no es el inbox del consumidor: se limpia
      // para que el operador pueda distinguir el redrive en curso del fallo
      // anterior, sin tocar el historial durable de la operación.
      await qr.manager
        .createQueryBuilder()
        .update(ExecutionOrderInboxEvent)
        .set({ processedAt: null, lastError: null })
        .where('tenant_id = :tenantId AND consumer = :consumer AND event_id = :eventId', {
          tenantId,
          consumer: 'mod11-dlq-terminal',
          eventId,
        })
        .execute();

      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        'execution_event.redrive',
        eventId,
        event.aggregateVersion,
        context,
        receipt,
      );

      return { eventId, correlationId: event.correlationId, status: 'QUEUED' };
    });
  }

  async assertActorCanRedrive(eventId: string, actor: JwtPayload): Promise<void> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const event = await qr.manager.findOne(ExecutionOrderOutboxEvent, {
        where: { tenantId, eventId },
      });
      if (!event) throw new NotFoundException('Evento operativo no encontrado');

      this.assertRedriveEventShape(event);
      if (!event.lastError) {
        throw new NotFoundException('Evento operativo no encontrado');
      }
      const order = await this.requireOrder(qr.manager, tenantId, event.aggregateId);
      await this.assertSupervisionScope(qr.manager, tenantId, order, actor);
    });
  }

  /**
   * Computa las acciones permitidas sobre una OT según estado, permisos del actor y asignación.
   * Una acción se ofrece solo si el actor tiene la clave de su ruta y el alcance sobre la OT (D-4):
   * ejecutar pide `execute` como técnico de campo (`isFieldExecutor`), y revertir un consumo pide
   * `supervise`. Asignar, reasignar, anular, desbloquear por supervisión y devolver a programación
   * piden además supervisar la sede (`supervision`); sin ese dato no se ofrecen. Ampliar el plazo del
   * historial pide también que quepa alguna ampliación (`historyRetention`). Es política pura;
   * no reemplaza la autorización por guardas.
   *
   * Nadie recibe a la vez `UNBLOCK` y `UNBLOCK_SUPERVISED`: `isFieldExecutor` excluye a quien supervisa.
   */
  computeAllowedActions(
    order: ExecutionOrder,
    actor: JwtPayload,
    permissions: ReadonlySet<string>,
    hasReversibleUsage = false,
    supervision: ExecutionOrderSupervisionContext = NO_SUPERVISION,
    historyRetention: ExecutionOrderHistoryRetention | null = null,
  ): ExecutionOrderAllowedAction[] {
    const isAssigned = order.assignedTechnicianId === actor.sub;
    const isUnassigned = !order.assignedTechnicianId && !order.assignedCrewId;
    const isUnassignedPool =
      isUnassigned &&
      permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED) &&
      order.status !== ExecutionOrderStatus.CREATED;
    const canExecute = isFieldExecutor(permissions);
    const isSupervisor = permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE);
    const isTerminal = [
      ExecutionOrderStatus.COMPLETED,
      ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
      ExecutionOrderStatus.NOT_EXECUTED,
      ExecutionOrderStatus.CANCELLED,
    ].includes(order.status);

    const actions: ExecutionOrderAllowedAction[] = [];

    if (isSupervisor && hasReversibleUsage) actions.push('REVERSE_ITEM_USAGE');

    const supervisesSite = isSupervisor && supervision.supervisesSite;

    // ── Estados terminales: devolver a programación y ampliar el plazo del historial ────
    if (isTerminal) {
      if (supervisesSite && supervision.canReturnToScheduling) actions.push('CREATE_FOLLOW_UP');
      if (supervisesSite && historyRetention?.options.length) actions.push('EXTEND_RETENTION');
      return actions;
    }

    // ── Ejecución: técnico/contratista asignado (no supervisor) o pool sin asignar (excepto CREATED) ────
    if (canExecute && (isAssigned || isUnassignedPool)) {
      switch (order.status) {
        case ExecutionOrderStatus.CREATED:
        case ExecutionOrderStatus.ASSIGNED:
        case ExecutionOrderStatus.EN_ROUTE:
          // Pre-inicio: nada se registra en la OT hasta iniciar la ejecución.
          actions.push('START');
          break;
        case ExecutionOrderStatus.IN_PROGRESS:
          actions.push(
            'REGISTER_ACTIVITY',
            'REGISTER_ITEM_USAGE',
            'REGISTER_EVIDENCE',
            'BLOCK',
            'CLOSE',
          );
          break;
        case ExecutionOrderStatus.BLOCKED:
          actions.push('UNBLOCK');
          break;
      }
    }

    // ── Supervisión ─────────────────────────────────────────────────────
    if (supervisesSite) {
      switch (order.status) {
        case ExecutionOrderStatus.CREATED:
          actions.push('ASSIGN');
          break;
        case ExecutionOrderStatus.ASSIGNED:
        case ExecutionOrderStatus.EN_ROUTE:
          actions.push('REASSIGN');
          break;
        case ExecutionOrderStatus.BLOCKED:
          actions.push('UNBLOCK_SUPERVISED', 'REASSIGN');
          break;
      }
      actions.push('ANNUL');
    }

    return actions;
  }

  /** Lo que el detalle necesita para ofrecer las acciones de supervisión; una sola transacción. */
  async getSupervisionContext(
    order: ExecutionOrder,
    actor: JwtPayload,
  ): Promise<ExecutionOrderSupervisionContext> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      if (!(await this.supervisesSite(qr.manager, tenantId, order, actor))) return NO_SUPERVISION;
      return {
        supervisesSite: true,
        canReturnToScheduling: await this.canReturnToScheduling(qr.manager, tenantId, order),
      };
    });
  }

  async hasReversibleItemUsage(executionOrderId: string): Promise<boolean> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.manager.query(
        `SELECT EXISTS (
           SELECT 1
             FROM execution_order_item_usage usage
            WHERE usage.tenant_id = $1
              AND usage.execution_order_id = $2
              AND usage.movement_status = 'CONFIRMED'
              AND usage.stock_movement_id IS NOT NULL
              AND usage.inventory_request_id IS NOT NULL
              AND NOT EXISTS (
                SELECT 1
                  FROM execution_order_item_usage_reversals reversal
                 WHERE reversal.tenant_id = usage.tenant_id
                   AND reversal.item_usage_id = usage.id
                   AND reversal.status IN ('PENDING', 'CONFIRMED')
              )
         ) AS available`,
        [tenantId, executionOrderId],
      )) as Array<{ available: boolean }>;
      return rows[0]?.available === true;
    });
  }

  /**
   * Calcula el estado de sincronización de las proyecciones operativas
   * basado en los eventos del outbox asociados a la OT.
   *
   * - IN_SYNC: todos los eventos publicados (publishedAt no null).
   * - PENDING: hay eventos pendientes de publicación sin error.
   * - DIVERGED: reconciliación detectó discrepancia (reservado).
   * - FAILED: al menos un evento tiene lastError (consumer DLQ'd).
   */
  computeSyncState(
    outboxEvents: Array<{ publishedAt: string | Date | null; lastError: string | null }>,
  ): 'IN_SYNC' | 'PENDING' | 'DIVERGED' | 'FAILED' {
    if (outboxEvents.length === 0) {
      return 'IN_SYNC';
    }

    const hasFailed = outboxEvents.some((e) => e.lastError !== null);
    if (hasFailed) {
      return 'FAILED';
    }

    const hasPending = outboxEvents.some((e) => e.publishedAt === null);
    if (hasPending) {
      return 'PENDING';
    }

    return 'IN_SYNC';
  }

  /**
   * Obtiene los eventos de outbox para una OT y calcula syncState.
   */
  async getSyncState(
    executionOrderId: string,
  ): Promise<'IN_SYNC' | 'PENDING' | 'DIVERGED' | 'FAILED'> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const events = await qr.manager
        .createQueryBuilder(ExecutionOrderOutboxEvent, 'outbox')
        .select(['outbox.publishedAt', 'outbox.lastError'])
        .where('outbox.aggregateId = :aggregateId', { aggregateId: executionOrderId })
        .andWhere('outbox.tenantId = :tenantId', { tenantId })
        .getMany();

      return this.computeSyncState(
        events.map((e) => ({
          publishedAt: e.publishedAt,
          lastError: e.lastError,
        })),
      );
    });
  }

  private async transitionExecutionOrder(
    id: string,
    status: ExecutionOrderStatus,
    actor: JwtPayload,
    context: ExecutionOrderCommandContext | undefined,
    operation: string,
    allowedStatuses: readonly ExecutionOrderStatus[],
    input: { reasonCode?: string; resolutionCode?: string; note?: string | null },
    eventType: OperationalEventTypeV1,
    options: { supervised?: boolean } = {},
  ): Promise<ExecutionOrder> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const order = await this.requireOrder(qr.manager, tenantId, id);
      if (options.supervised) {
        await this.assertSupervisionScope(qr.manager, tenantId, order, actor);
      }
      const receipt = await this.beginCommand(
        qr.manager,
        tenantId,
        actor,
        operation,
        { executionOrderId: id, input },
        context,
      );
      if (receipt?.replay) return order;
      this.assertVersion(order, context?.ifMatch);
      this.assertStatusAllowed(order, allowedStatuses);

      const expectedVersion = order.version ?? 1;
      const fromStatus = order.status;
      order.status = status;
      order.version = expectedVersion + 1;
      order.updatedByUserId = actor.sub;
      const saved = await this.persistOrderOptimistically(qr.manager, order, expectedVersion);
      // MOD11 T1 B1 (CA-02): bloqueo y reanudación dejan asiento cada vez;
      // varios ciclos en la misma OT quedan todos registrados (A1 descartada).
      await this.recordStatusTransition(qr.manager, tenantId, {
        executionOrderId: order.id,
        fromStatus,
        toStatus: status,
        actorUserId: actor.sub,
        reason: input.reasonCode ?? input.resolutionCode,
        note: input.note,
      });
      const payload =
        eventType === 'ExecutionOrderBlockedV1'
          ? { reasonCode: input.reasonCode ?? 'UNSPECIFIED' }
          : { startedAt: new Date().toISOString() };
      await this.finishCommand(
        qr.manager,
        tenantId,
        actor,
        operation,
        id,
        saved.version,
        context,
        receipt,
        eventType,
        payload,
      );
      return saved;
    });
  }

  private async assertCustomerAcceptanceArtifactLinked(
    manager: EntityManager,
    tenantId: string,
    executionOrderId: string,
    artifactId: string,
  ): Promise<void> {
    // El contrato actual permite texto libre. Fail-closed aquí evita que un
    // valor no UUID llegue a una comparación contra una columna uuid y deja
    // explícita la deuda de contrato para R2.1.
    if (!UUID_PATTERN.test(artifactId)) {
      throw new UnprocessableEntityException({
        code: 'CUSTOMER_ACCEPTANCE_ARTIFACT_NOT_LINKED',
        message:
          'El artefacto de aceptación debe ser un MediaAsset UUID vinculado a una evidencia de esta OT.',
      });
    }

    const linkedEvidence = await manager.findOne(ExecutionOrderEvidence, {
      where: { mediaAssetId: artifactId, executionOrderId, tenantId },
    });
    if (!linkedEvidence) {
      throw new UnprocessableEntityException({
        code: 'CUSTOMER_ACCEPTANCE_ARTIFACT_NOT_LINKED',
        message: 'El artefacto de aceptación no está vinculado a una evidencia de esta OT.',
      });
    }

    if (
      linkedEvidence.evidenceType !== 'SIGNATURE' ||
      linkedEvidence.requirementKey !== CUSTOMER_SIGNATURE_REQUIREMENT_KEY
    ) {
      throw new UnprocessableEntityException({
        code: 'CUSTOMER_ACCEPTANCE_ARTIFACT_INVALID_TYPE',
        message:
          'El artefacto de aceptación debe corresponder a una evidencia SIGNATURE con requirementKey CUSTOMER_SIGNATURE.',
      });
    }

    if (linkedEvidence.assetStatus !== 'AVAILABLE') {
      throw new UnprocessableEntityException({
        code: 'CUSTOMER_ACCEPTANCE_ARTIFACT_NOT_AVAILABLE',
        message: 'El artefacto de aceptación debe tener un asset disponible.',
      });
    }
  }

  private assertEvidenceUploadIntentCurrent(intent: ExecutionOrderEvidenceUploadIntent): void {
    const allowedStatuses = new Set(['PENDING_ANALYSIS', 'AVAILABLE']);
    if (!allowedStatuses.has(intent.status)) {
      throw new ConflictException({
        code: 'EVIDENCE_UPLOAD_INTENT_NOT_ALLOWED',
        message: 'El intento de carga no está en un estado permitido para esta operación.',
      });
    }

    // Un intent ya vinculado a un asset (media_asset_id asignado) con la
    // reserva limpia (expires_at null tras completar el enlace) no depende del
    // reloj de 24h: su retención la gobierna el registro de idempotencia.
    if (intent.mediaAssetId && intent.expiresAt === null) {
      return;
    }

    const expiresAt = intent.expiresAt;
    if (
      !(expiresAt instanceof Date) ||
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.getTime() <= Date.now()
    ) {
      throw new ConflictException({
        code: 'EVIDENCE_UPLOAD_INTENT_EXPIRED',
        message: 'El intento de carga de evidencia no tiene una expiración futura válida.',
      });
    }
  }

  private assertEvidenceExpiresAt(expiresAt: string): void {
    if (typeof expiresAt !== 'string' || expiresAt.trim().length === 0) {
      throw new BadRequestException({
        code: 'EVIDENCE_EXPIRES_AT_INVALID',
        message: 'La evidencia debe incluir una expiración válida y futura.',
      });
    }

    const parsed = Date.parse(expiresAt);
    if (!Number.isFinite(parsed) || parsed <= Date.now()) {
      throw new BadRequestException({
        code: 'EVIDENCE_EXPIRES_AT_INVALID',
        message: 'La evidencia debe incluir una expiración válida y futura.',
      });
    }
  }

  private mapCloseResultToTaskStatus(result: ExecutionOrderResult): TaskStatus | null {
    switch (result) {
      case ExecutionOrderResult.EXECUTED:
      case ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS:
      case ExecutionOrderResult.REQUIRES_FOLLOW_UP:
        return TaskStatus.RESOLVED;
      case ExecutionOrderResult.NOT_EXECUTED:
        return TaskStatus.READY;
      case ExecutionOrderResult.CANCELLED:
      default:
        return null;
    }
  }

  /**
   * Reconstruye el requisito compartido desde la fila normalizada de plantilla.
   * La configuración JSONB se valida antes de llegar al snapshot de la OT;
   * nunca se persiste una forma parcialmente tipada para que el gate la adivine.
   */
  private mapTemplateRequirements(
    requirements: DbTemplateRequirement[],
  ): ExecutionOrderTemplateRequirement[] {
    const invalidTemplate = (): never => {
      throw new ConflictException({
        code: 'TEMPLATE_INVALID',
        message: 'La plantilla activa contiene una configuración inválida.',
      });
    };
    const requireString = (config: Record<string, unknown>, key: string): string => {
      const value = config[key];
      return typeof value === 'string' && value.trim().length > 0 ? value : invalidTemplate();
    };

    return requirements.map((requirement) => {
      const config = requirement.config ?? {};
      const base = {
        key: requirement.key,
        label: requirement.label,
        required: requirement.required,
      };

      switch (requirement.kind) {
        case 'FIELD': {
          const fieldType = config.fieldType;
          if (!isOneOf(fieldType, ['TEXT', 'NUMBER', 'BOOLEAN', 'SELECT'] as const)) {
            return invalidTemplate();
          }
          const options = config.options;
          if (
            options !== undefined &&
            (!Array.isArray(options) || !options.every((item) => typeof item === 'string'))
          ) {
            return invalidTemplate();
          }
          return {
            ...base,
            kind: 'FIELD' as const,
            fieldType,
            ...(options === undefined ? {} : { options }),
          };
        }
        case 'ACTIVITY':
          return {
            ...base,
            kind: 'ACTIVITY' as const,
            activityType: requireString(config, 'activityType'),
          };
        case 'MEASUREMENT': {
          const measurement = config.measurement;
          if (!isOneOf(measurement, ['NUMBER', 'TEXT'] as const)) {
            return invalidTemplate();
          }
          const unit = config.unit;
          if (unit !== undefined && typeof unit !== 'string') {
            return invalidTemplate();
          }
          return {
            ...base,
            kind: 'MEASUREMENT' as const,
            measurement,
            ...(unit === undefined ? {} : { unit }),
          };
        }
        case 'EVIDENCE': {
          const evidenceType = config.evidenceType;
          if (!isOneOf(evidenceType, ['PHOTO', 'DOCUMENT', 'SIGNATURE'] as const)) {
            return invalidTemplate();
          }
          return { ...base, kind: 'EVIDENCE' as const, evidenceType };
        }
        case 'MATERIAL': {
          const itemCategory = requireString(config, 'itemCategory');
          // Aditivo v1.2 (MOD11 T1 B1, spec §4.3): la disposición viaja en el
          // config de la fila de plantilla. Ausente = v1.1 (retrocompatible);
          // presente pero desconocida = plantilla inválida (fail-closed).
          const finalDisposition = config.finalDisposition;
          if (finalDisposition !== undefined) {
            if (
              typeof finalDisposition !== 'string' ||
              !(Object.values(InventoryDisposition) as string[]).includes(finalDisposition)
            ) {
              return invalidTemplate();
            }
            return {
              ...base,
              kind: 'MATERIAL' as const,
              itemCategory,
              finalDisposition: finalDisposition as InventoryDisposition,
            };
          }
          return {
            ...base,
            kind: 'MATERIAL' as const,
            itemCategory,
          };
        }
        case 'COMPLIANCE':
          return {
            ...base,
            kind: 'COMPLIANCE' as const,
            policyKey: requireString(config, 'policyKey'),
          };
        case 'PROVISIONING':
          return { ...base, kind: 'PROVISIONING' as const };
        default:
          return invalidTemplate();
      }
    });
  }

  async createEvidence(
    executionOrderId: string,
    evidenceType: string,
    notes: string | null,
    actor: JwtPayload,
  ): Promise<ExecutionOrderEvidence> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      return this.createEvidenceWithManager(
        qr.manager,
        tenantId,
        executionOrderId,
        evidenceType,
        null,
        notes,
        actor,
      );
    });
  }

  private async createEvidenceWithManager(
    manager: EntityManager,
    tenantId: string,
    executionOrderId: string,
    evidenceType: string,
    requirementKey: string | null,
    notes: string | null,
    actor: JwtPayload,
  ): Promise<ExecutionOrderEvidence> {
    await this.requireOrder(manager, tenantId, executionOrderId);
    return manager.save(
      ExecutionOrderEvidence,
      manager.create(ExecutionOrderEvidence, {
        executionOrderId,
        tenantId,
        evidenceType,
        requirementKey,
        fileName: null,
        notes,
        actorUserId: actor.sub,
      }),
    );
  }

  /**
   * Proyección exacta de spec §4.7.1 (`ExecutionOrderListItem`).
   *
   * Solo columnas directas de `execution_orders`, sin joins ni sub-queries.
   * `assignee.displayLabel` llega resuelto en lote por página desde `list()`
   * (SEC-D4); el campo es opcional en el contrato y se omite cuando el ID no
   * resuelve o cuando el asignado es una cuadrilla (sin usuario asociado en
   * el directorio).
   */
  private toListItem(
    order: ExecutionOrder,
    assigneeLabels: Map<string, string>,
  ): ExecutionOrderListItem {
    // MOD11 E2 (contrato shared v1.3): la fila tolera la OT sin cita. Sin
    // vínculo de agenda se emite `eventId: null` y `window: null` y la fila se
    // lista igual (200); la presentación «sin ventana» es de E4. La ventana
    // solo se emite cuando ambos extremos existen: a medio vínculo (dato
    // corrupto) se degrada a nulo antes que romper la consola entera.
    const toIso = (value: Date | string): string =>
      value instanceof Date ? value.toISOString() : String(value);
    const technicianId = order.assignedTechnicianId;
    const technicianLabel = technicianId ? assigneeLabels.get(technicianId) : undefined;
    return {
      id: order.id,
      number: order.executionOrderNumber,
      status: order.status,
      ...(order.result ? { result: order.result } : {}),
      workType: order.workType,
      schedule: {
        eventId: order.scheduleEventId ?? null,
        window:
          order.plannedWindowStartAt != null && order.plannedWindowEndAt != null
            ? {
                startAt: toIso(order.plannedWindowStartAt),
                endAt: toIso(order.plannedWindowEndAt),
              }
            : null,
      },
      ...(technicianId
        ? {
            assignee: {
              type: 'TECHNICIAN' as const,
              id: technicianId,
              ...(technicianLabel ? { displayLabel: technicianLabel } : {}),
            },
          }
        : order.assignedCrewId
          ? { assignee: { type: 'CREW' as const, id: order.assignedCrewId } }
          : {}),
      customerDisplayLabel: order.customerDisplayLabel,
      municipality: order.municipality,
      ticketId: order.ticketId,
      taskId: order.taskId,
      visitRequestId: order.visitRequestId,
      // MOD11 T2 (CA-09): el discriminador viaja en la fila para que ningún
      // consumidor confunda anulación con cancelación. En la bandeja siempre
      // es false (el WHERE excluye anuladas); en el detalle puede ser true.
      annulled: order.isAnnulled ?? false,
      createdAt: toIso(order.createdAt),
      updatedAt: toIso(order.updatedAt),
    };
  }

  private toEvidenceContract(evidence: ExecutionOrderEvidence): ExecutionOrderEvidenceContract {
    const assetStatus = evidence.assetStatus as Exclude<
      ExecutionOrderEvidenceContract['assetStatus'],
      undefined
    >;
    const status: ExecutionOrderEvidenceContract['status'] =
      assetStatus === 'AVAILABLE'
        ? 'AVAILABLE'
        : assetStatus === 'REJECTED' || assetStatus === 'EXPIRED' || assetStatus === 'CLAIM_FAILED'
          ? 'REJECTED'
          : 'PENDING_ANALYSIS';

    const createdAt =
      evidence.createdAt instanceof Date ? evidence.createdAt : new Date(evidence.createdAt ?? 0);

    return {
      id: evidence.id,
      mediaAssetId: evidence.mediaAssetId as string,
      evidenceType: evidence.evidenceType as ExecutionOrderEvidenceContract['evidenceType'],
      requirementKey: evidence.requirementKey ?? '',
      capturedAt: evidence.capturedAt ? evidence.capturedAt.toISOString() : null,
      receivedAt: createdAt.toISOString(),
      status,
      assetStatus,
      createdAt: createdAt.toISOString(),
    };
  }

  private toEvidenceAssetReceipt(
    intent: ExecutionOrderEvidenceUploadIntent,
    uploadedAt?: string,
  ): EvidenceAssetReceipt {
    if (!intent.mediaAssetId) {
      throw new ConflictException({
        code: 'EVIDENCE_UPLOAD_IN_PROGRESS',
        message: 'La carga de evidencia todavía está en proceso.',
      });
    }

    const receipt: EvidenceAssetReceipt = {
      intentId: intent.id,
      mediaAssetId: intent.mediaAssetId,
      status: intent.status as EvidenceAssetReceipt['status'],
      ...(uploadedAt
        ? { uploadedAt }
        : intent.createdAt instanceof Date
          ? { uploadedAt: intent.createdAt.toISOString() }
          : {}),
    };
    if (intent.expiresAt) receipt.expiresAt = intent.expiresAt.toISOString();
    return receipt;
  }

  private createEvidenceUploadFingerprint(file: Express.Multer.File): string {
    return createHash('sha256')
      .update(file.buffer)
      .update('\0')
      .update(file.mimetype ?? '')
      .update('\0')
      .update(String(file.size))
      .digest('hex');
  }

  private toActivityContract(activity: ExecutionOrderActivity): ExecutionOrderActivityContract {
    return {
      id: activity.id,
      activityType: activity.activityType,
      description: activity.description,
      actorRef: activity.actorUserId
        ? { type: 'USER', id: activity.actorUserId }
        : { type: 'SYSTEM', id: 'system' },
      createdAt: activity.createdAt.toISOString(),
    };
  }

  private toItemUsageContract(
    usage: ExecutionOrderItemUsage,
    reversal?: ExecutionOrderItemUsageReversal,
  ): ExecutionOrderItemUsageContract {
    return {
      id: usage.id,
      itemId: usage.itemId,
      requirementKey: usage.requirementKey ?? null,
      quantity: Number(usage.quantity),
      ...(usage.serialNumber ? { serial: usage.serialNumber } : {}),
      action: usage.action,
      finalDisposition: usage.finalDisposition,
      // Las filas heredadas sin intent conservan su identidad como referencia
      // estable de lectura; las nuevas siempre reciben inventoryRequestId.
      inventoryRequestId: usage.inventoryRequestId ?? usage.id,
      movementStatus: usage.movementStatus ?? 'PENDING',
      rejectionReasonCode: usage.rejectionReasonCode ?? null,
      ...(reversal
        ? {
            reversal: {
              status: reversal.status,
              requestedAt: reversal.requestedAt.toISOString(),
              rejectionReasonCode: reversal.rejectionReasonCode,
            },
          }
        : {}),
      createdAt: usage.createdAt.toISOString(),
    };
  }

  private toReversalReceipt(
    reversal: ExecutionOrderItemUsageReversal,
    version: number,
  ): ReverseExecutionOrderItemUsageReceipt {
    return {
      id: reversal.id,
      status: reversal.status,
      requestedAt: reversal.requestedAt.toISOString(),
      version,
    };
  }

  /** Material usado de verdad: ni lo que Inventario rechazó ni lo que ya se reversó. */
  private async selectEffectiveItemUsages(
    manager: EntityManager,
    tenantId: string,
    executionOrderId: string,
    usages: ExecutionOrderItemUsage[],
  ): Promise<ExecutionOrderItemUsage[]> {
    if (usages.length === 0) return usages;
    const reversals = (await manager.query(
      `SELECT item_usage_id
         FROM execution_order_item_usage_reversals
        WHERE tenant_id = $1
          AND execution_order_id = $2
          AND status = 'CONFIRMED'`,
      [tenantId, executionOrderId],
    )) as Array<{ item_usage_id: string }>;
    const reversedUsageIds = new Set(reversals.map((reversal) => reversal.item_usage_id));
    return usages.filter(
      (usage) => usage.movementStatus !== 'REJECTED' && !reversedUsageIds.has(usage.id),
    );
  }

  private async requireOrder(
    manager: EntityManager,
    tenantId: string,
    id: string,
  ): Promise<ExecutionOrder> {
    const order = await manager.findOne(ExecutionOrder, { where: { id, tenantId } });
    if (!order) {
      throw new NotFoundException('OT de ejecución no encontrada');
    }
    return order;
  }

  /**
   * Valida la procedencia declarada contra el snapshot inmutable de la OT y
   * la categoría autoritativa de Inventario. Nunca reconstruye claves viejas.
   */
  private async assertMaterialRequirementKey(
    order: ExecutionOrder,
    itemId: string,
    requirementKey?: string,
  ): Promise<void> {
    if (requirementKey === undefined) return;

    const snapshot = readTemplateRequirementsSnapshot(order.templateRequirementsSnapshot);
    const matches = snapshot?.filter((requirement) => requirement.key === requirementKey) ?? [];
    if (matches.length !== 1 || matches[0]?.kind !== 'MATERIAL') {
      throw new UnprocessableEntityException({
        code: 'MATERIAL_REQUIREMENT_KEY_INVALID',
        message: 'La clave debe identificar un requisito MATERIAL del snapshot de esta OT.',
      });
    }

    if (!this.inventoryService) {
      throw new ServiceUnavailableException({
        code: 'INVENTORY_CATALOG_UNAVAILABLE',
        message: 'La clasificación del artículo no está disponible temporalmente.',
      });
    }

    const receipt = await this.inventoryService.getItemCategoryReceipt(itemId);
    if (receipt.categoryCode.trim() !== matches[0].itemCategory) {
      throw new UnprocessableEntityException({
        code: 'MATERIAL_REQUIREMENT_CATEGORY_MISMATCH',
        message: 'El artículo no pertenece a la categoría del requisito MATERIAL indicado.',
      });
    }
  }

  /**
   * Revalida el alcance server-owned dentro de la misma transacción que lee la
   * OT. La ausencia de cualquiera de las fuentes canónicas es fail-closed.
   */
  private async assertSupervisionScope(
    manager: EntityManager,
    tenantId: string,
    order: ExecutionOrder,
    actor: JwtPayload,
  ): Promise<void> {
    if (!(await this.supervisesSite(manager, tenantId, order, actor))) {
      throw new NotFoundException('OT de ejecución no encontrada');
    }
  }

  private async supervisesSite(
    manager: EntityManager,
    tenantId: string,
    order: ExecutionOrder,
    actor: JwtPayload,
  ): Promise<boolean> {
    if (!order.organizationSiteId || !this.organizationOperationalAccessPort) return false;
    return this.organizationOperationalAccessPort.canSuperviseExecutionOrder(manager, {
      tenantId,
      userId: actor.sub,
      organizationSiteId: order.organizationSiteId,
    });
  }

  private requireEventAssignment(): WfmEventAssignmentPort {
    if (!this.eventAssignment) {
      throw new ServiceUnavailableException({
        code: 'WFM_EVENT_ASSIGNMENT_PORT_UNAVAILABLE',
        message: 'El puerto de asignación de visitas no está disponible.',
      });
    }
    return this.eventAssignment;
  }

  /** Lo leído antes de bloquear la visita se vuelve a leer después, ya con la orden bloqueada. */
  private async relockOrder(
    manager: EntityManager,
    tenantId: string,
    id: string,
    linkedEventId: string | null,
  ): Promise<ExecutionOrder> {
    const locked = await manager.findOne(ExecutionOrder, {
      where: { id, tenantId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!locked || locked.scheduleEventId !== linkedEventId) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'La OT fue modificada por otro actor.',
      });
    }
    return locked;
  }

  /**
   * Regla única de «Devolver a programación», para ofrecerla y para ejecutarla. Con `lock` retiene
   * la solicitud: la segunda de dos devoluciones simultáneas ya ve el evento de la primera.
   */
  private async canReturnToScheduling(
    manager: EntityManager,
    tenantId: string,
    order: ExecutionOrder,
    options: { lock?: boolean } = {},
  ): Promise<boolean> {
    if (
      order.status !== ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS ||
      order.isAnnulled === true ||
      !(await this.eventAssignment?.hasClosedVisitRequestWithManager(
        manager,
        tenantId,
        order.id,
        options,
      ))
    ) {
      return false;
    }
    // El worker proyecta en orden de versión: lo que supere la última aplicada sigue pendiente.
    const rows = (await manager.query(
      `SELECT EXISTS (
         SELECT 1
           FROM execution_order_outbox_events o
          WHERE o.tenant_id = $1
            AND o.aggregate_id = $2
            AND o.event_type = 'ExecutionOrderFollowUpRequiredV1'
            AND o.aggregate_version > COALESCE(
                  (SELECT MAX(i.aggregate_version)
                     FROM execution_order_inbox_events i
                    WHERE i.tenant_id = $1
                      AND i.aggregate_id = $2
                      AND i.consumer = $3
                      AND i.processed_at IS NOT NULL), 0)
       ) AS pending`,
      [tenantId, order.id, OPERATION_PROJECTION_CONSUMER],
    )) as Array<{ pending: boolean }>;
    return rows[0]?.pending !== true;
  }

  private assertRedriveEventShape(
    event: ExecutionOrderOutboxEvent,
  ): asserts event is ExecutionOrderOutboxEvent & { eventType: OperationalEventTypeV1 } {
    if (!REDRIVE_ALLOWED_EVENT_TYPES.has(event.eventType as OperationalEventTypeV1)) {
      throw new NotFoundException('Evento operativo no encontrado');
    }
    if (!isRecord(event.payload) || event.payload.executionOrderId !== event.aggregateId) {
      throw new NotFoundException('Evento operativo no encontrado');
    }
  }

  /**
   * Enriquece el contexto MATERIAL con la categoría canónica del catálogo.
   *
   * El evaluador recibe solo datos autoritativos: el cliente no puede declarar
   * la categoría y el servicio no la infiere desde el identificador del ítem.
   * Si Inventario no puede entregar un recibo, se conserva el itemId sin
   * categoría para que el gate permanezca fail-closed.
   */
  private async buildMaterialEvaluationUsages(
    requirements: ExecutionOrderTemplateRequirement[],
    usages: ExecutionOrderItemUsage[],
  ): Promise<
    Array<{
      itemId: string;
      itemCategory?: string;
      requirementKey?: string;
      finalDisposition?: InventoryDisposition;
    }>
  > {
    const hasMaterialRequirement = requirements.some(
      (requirement) => requirement.kind === 'MATERIAL',
    );
    // La disposición viaja siempre al contexto (MOD11 T1 B1, spec §4.3): es el
    // evaluador quien decide si la exige, según lo declarado por el requisito.
    if (!hasMaterialRequirement) {
      return usages.map((usage) => ({
        itemId: usage.itemId,
        ...(usage.requirementKey == null ? {} : { requirementKey: usage.requirementKey }),
        ...(usage.finalDisposition === undefined
          ? {}
          : { finalDisposition: usage.finalDisposition }),
      }));
    }

    return Promise.all(
      usages.map(async (usage) => {
        // NULL se omite para que el evaluador conserve el fallback histórico
        // por categoría/disposición; solo una clave persistida exige match exacto.
        const requirementKey =
          usage.requirementKey == null ? {} : { requirementKey: usage.requirementKey };
        const disposition =
          usage.finalDisposition === undefined ? {} : { finalDisposition: usage.finalDisposition };
        if (!this.inventoryService) {
          return { itemId: usage.itemId, ...requirementKey, ...disposition };
        }

        try {
          const receipt = await this.inventoryService.getItemCategoryReceipt(usage.itemId);
          const categoryCode = receipt.categoryCode.trim();
          return categoryCode.length > 0
            ? {
                itemId: usage.itemId,
                itemCategory: categoryCode,
                ...requirementKey,
                ...disposition,
              }
            : { itemId: usage.itemId, ...requirementKey, ...disposition };
        } catch {
          return { itemId: usage.itemId, ...requirementKey, ...disposition };
        }
      }),
    );
  }

  private assertVersion(order: ExecutionOrder, ifMatch?: string): void {
    if (!ifMatch) return;
    // `If-Match` es el número de versión de la orden, NO el ETag. Tras retirar
    // el prefijo débil `W/` y las comillas, debe quedar un entero completo:
    // `Number.parseInt('1.1-7', 10)` devuelve 1 sin error, así que un parseo
    // tolerante convertiría un ETag devuelto como `If-Match` en un
    // `VERSION_CONFLICT` engañoso. El formato inválido es 400 (validación),
    // distinto del 409 de conflicto real (MOD11 hallazgo ETag 2026-09-14).
    const unquoted = ifMatch.replace(/^W\//u, '').replace(/^"|"$/gu, '');
    if (!/^\d+$/u.test(unquoted)) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'El encabezado If-Match debe contener únicamente el número de versión de la OT.',
      });
    }
    const expected = Number.parseInt(unquoted, 10);
    if (!Number.isInteger(expected) || expected !== (order.version ?? 1)) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'La OT fue modificada por otro actor.',
      });
    }
  }

  /**
   * Valida que la custodia declarada en un consumo (technicianCustodyId)
   * coincide con el técnico o cuadrilla asignados a la OT.
   *
   * Reglas:
   * - Si la OT tiene assignedTechnicianId, el custodio debe coincidir.
   * - Si la OT tiene assignedCrewId, el custodio debe ser la cuadrilla.
   * - Ninguna de las dos → rechazar (custodia no asignada).
   */
  private assertCustodyAssignment(
    order: ExecutionOrder,
    actorSub: string,
    custodyId: string,
  ): void {
    const assignedTech = order.assignedTechnicianId;
    const assignedCrew = order.assignedCrewId;

    // El custodio debe coincidir con el técnico o cuadrilla asignados
    const isTechCustody = assignedTech && custodyId === assignedTech;
    const isCrewCustody = assignedCrew && custodyId === assignedCrew;

    if (!isTechCustody && !isCrewCustody) {
      throw new ForbiddenException({
        code: 'CUSTODY_MISMATCH',
        message: 'La custodia declarada no corresponde al técnico o cuadrilla asignados a esta OT.',
      });
    }

    // Adicional: el actor debe ser el técnico asignado (o miembro de la cuadrilla)
    // Para técnico: el actor.sub debe coincidir con assignedTechnicianId
    if (assignedTech && actorSub !== assignedTech) {
      throw new ForbiddenException({
        code: 'CUSTODY_NOT_ASSIGNED',
        message: 'Solo el técnico asignado a esta OT puede registrar consumos desde su custodia.',
      });
    }
    // Para cuadrilla: la validación de membresía requiere un port WFM;
    // sin ese port, permitimos el paso pero registramos advertencia.
    if (assignedCrew && !assignedTech) {
      this.logger.warn(
        `Custodia de cuadrilla sin validación de membresía: crew=${assignedCrew} actor=${actorSub}`,
      );
    }
  }

  /** ADR-099 D2: la causa es del catálogo activo de la empresa y trae su foto si la exige. */
  private async assertNonRealizationCause(
    manager: EntityManager,
    tenantId: string,
    executionOrderId: string,
    causeId: string,
  ): Promise<void> {
    if (!this.nonRealizationCauses) {
      throw new ServiceUnavailableException({
        code: 'CLOSURE_GATE_UNAVAILABLE',
        message: 'El gate de cierre no está disponible temporalmente.',
      });
    }
    const cause = UUID_PATTERN.test(causeId)
      ? await this.nonRealizationCauses.findActiveWithManager(manager, tenantId, causeId)
      : null;
    if (!cause) {
      throw new UnprocessableEntityException({
        code: 'CLOSE_NOT_EXECUTED_REASON_INVALID',
        message: 'La causa elegida no está disponible. Elige otra causa de la lista.',
      });
    }
    if (!cause.requiresEvidence) return;

    // Solo `registerEvidence` deja AVAILABLE, y lo hace en su propia transacción tras el análisis.
    const photo = await manager.findOne(ExecutionOrderEvidence, {
      where: {
        tenantId,
        executionOrderId,
        evidenceType: 'PHOTO',
        requirementKey: NON_REALIZATION_EVIDENCE_REQUIREMENT_KEY,
        assetStatus: 'AVAILABLE',
      },
    });
    if (!photo) {
      throw new UnprocessableEntityException({
        code: 'CLOSE_NOT_EXECUTED_EVIDENCE_REQUIRED',
        message: 'Esta causa exige una foto del intento. Agrégala a la orden antes de cerrarla.',
      });
    }
  }

  private assertMutable(
    order: ExecutionOrder,
    message = 'La OT está en un estado terminal.',
  ): void {
    if (
      [
        ExecutionOrderStatus.COMPLETED,
        ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS,
        ExecutionOrderStatus.NOT_EXECUTED,
        ExecutionOrderStatus.CANCELLED,
      ].includes(order.status)
    ) {
      throw new ConflictException({
        code: 'TERMINAL_EXECUTION_ORDER',
        message,
      });
    }
  }

  private assertStatusAllowed(
    order: ExecutionOrder,
    allowed: readonly ExecutionOrderStatus[],
  ): void {
    this.assertMutable(order);
    if (!allowed.includes(order.status)) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_STATUS_NOT_ALLOWED',
        message: 'La orden no admite esta acción en su estado actual.',
      });
    }
  }

  /** Estado admitido y, si la orden está bloqueada, motivo de la reasignación. */
  private assertAssignable(order: ExecutionOrder, reason: string | null | undefined): void {
    this.assertStatusAllowed(order, COMMAND_STATUSES.assign);
    if (order.status === ExecutionOrderStatus.BLOCKED && !reason?.trim()) {
      throw new BadRequestException({
        code: 'REASSIGN_REASON_REQUIRED',
        message: 'Reasignar una orden bloqueada exige el motivo.',
      });
    }
  }

  /**
   * Precondición de los comandos de registro (trabajo realizado, consumo y
   * evidencia): la ejecución debe estar iniciada. Pre-inicio (CREATED,
   * ASSIGNED, EN_ROUTE) se rechaza con 409; la única transición a
   * IN_PROGRESS es start(), que emite ExecutionOrderStartedV1.
   */
  private assertRegistrationActive(order: ExecutionOrder): void {
    if (
      order.status !== ExecutionOrderStatus.IN_PROGRESS &&
      order.status !== ExecutionOrderStatus.BLOCKED
    ) {
      throw new ConflictException({
        code: 'EXECUTION_ORDER_NOT_STARTED',
        message: 'Inicia la ejecución antes de registrar información en esta orden de trabajo.',
      });
    }
  }

  /**
   * Persiste el asiento de transición DENTRO de la misma transacción que el
   * cambio de estado (MOD11 T1 B1, ADR-089 §D1). El caller aporta el manager
   * transaccional activo (`qr.manager` o el de agenda en cancelación): un
   * asiento fuera de esa transacción podría divergir del estado real y
   * vaciaría de valor el registro.
   *
   * Solo hechos (origen, destino, instante, actor, motivo): nunca duraciones
   * calculadas (ADR-089 §D2/R5) ni lecturas de otros módulos (A3).
   */
  private async recordStatusTransition(
    manager: EntityManager,
    tenantId: string,
    input: {
      executionOrderId: string;
      fromStatus: ExecutionOrderStatus;
      toStatus: ExecutionOrderStatus;
      changedAt?: Date;
      actorUserId: string;
      reason?: string | null | undefined;
      note?: string | null | undefined;
    },
  ): Promise<void> {
    const seat: DeepPartial<ExecutionOrderStatusTransition> = {
      tenantId,
      executionOrderId: input.executionOrderId,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      changedAt: input.changedAt ?? new Date(),
      changedBy: input.actorUserId,
      reason: this.toTransitionReason(input.reason),
      note: input.note?.trim() || null,
      // Adenda B1c (spec §4.3): el registro B1 es siempre asiento original,
      // nunca corrección. La lógica de corrección aditiva es B2.
      correctionOfId: null,
    };
    await manager.save(ExecutionOrderStatusTransition, seat);
  }

  /**
   * Normaliza el motivo del asiento a la columna `reason` (varchar 255,
   * nullable): texto recortado o `null` cuando no hay motivo. Nunca inventa
   * un motivo (spec §4.5): ausente es ausente.
   */
  private toTransitionReason(value: string | null | undefined): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    return trimmed.slice(0, 255);
  }

  /**
   * UPDATE condicional para que dos cierres concurrentes no produzcan dos terminales.
   *
   * T0 (CA-01/CA-03): el UPDATE escribe el núcleo que todo comando declara
   * (estado, resultado, versión, instantes, notas y actor) y SOLO además los
   * campos que el comando llamador declara explícitamente en `options`.
   * Ampliar el `.set()` a «todos los campos» sin criterio haría que cualquier
   * mutación accidental en memoria llegara a la base; el mecanismo opt-in por
   * comando conserva la protección del conjunto acotado y hace visible en cada
   * llamada qué persiste. `assignment: true` lo declara únicamente `assign()`.
   */
  private async persistOrderOptimistically(
    manager: EntityManager,
    order: ExecutionOrder,
    expectedVersion: number,
    options?: {
      assignment?: boolean;
      annulment?: boolean;
      scheduling?: boolean;
      details?: boolean;
    },
  ): Promise<ExecutionOrder> {
    if (typeof manager.createQueryBuilder !== 'function') {
      return manager.save(ExecutionOrder, order);
    }
    const queryBuilder = manager.createQueryBuilder();
    if (typeof queryBuilder.update !== 'function') {
      return manager.save(ExecutionOrder, order);
    }
    const result = await queryBuilder
      .update(ExecutionOrder)
      .set({
        status: order.status,
        result: order.result,
        version: order.version,
        startedAt: order.startedAt,
        closedAt: order.closedAt,
        closeNotes: order.closeNotes,
        updatedByUserId: order.updatedByUserId,
        // Solo el comando que declara la asignación la persiste. Ningún otro
        // comando muta estas columnas, así que su valor en memoria es siempre
        // el ya persistido y este spread es neutro para ellos incluso si algún
        // día lo incluyeran por error de llamada: la declaración vive en el
        // llamador, no en el mecanismo.
        ...(options?.assignment === true
          ? {
              assignedTechnicianId: order.assignedTechnicianId,
              assignedCrewId: order.assignedCrewId,
            }
          : {}),
        // MOD11 T2: `annulment: true` lo declara únicamente `annul()`. Misma
        // doctrina que la asignación: la columna discriminadora no viaja en
        // ningún otro UPDATE.
        ...(options?.annulment === true ? { isAnnulled: order.isAnnulled } : {}),
        ...(options?.scheduling === true
          ? {
              scheduleEventId: order.scheduleEventId,
              plannedWindowStartAt: order.plannedWindowStartAt,
              plannedWindowEndAt: order.plannedWindowEndAt,
            }
          : {}),
        ...(options?.details === true
          ? {
              serviceAddress: order.serviceAddress,
              municipality: order.municipality,
              sector: order.sector,
              workSummary: order.workSummary,
              workInstructions: order.workInstructions,
            }
          : {}),
      })
      .where('id = :id AND tenant_id = :tenantId AND version = :expectedVersion', {
        id: order.id,
        tenantId: order.tenantId,
        expectedVersion,
      })
      .execute();
    if ((result.affected ?? 0) !== 1) {
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'La OT fue modificada por otro actor.',
      });
    }
    return order;
  }

  private async beginCommand(
    manager: EntityManager,
    tenantId: string,
    actor: JwtPayload,
    operation: string,
    payload: object,
    context?: ExecutionOrderCommandContext,
  ): Promise<IdempotencyReceipt | null> {
    if (!context?.requireIdempotency && !context?.idempotencyKey) return null;
    if (context.requireIdempotency && !context.idempotencyKey) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Idempotency-Key es obligatorio.',
      });
    }
    if (context.requireIdempotency && context.requireIfMatch !== false && !context.ifMatch) {
      throw new BadRequestException({
        code: 'IF_MATCH_REQUIRED',
        message: 'If-Match es obligatorio.',
      });
    }
    if (!this.reliabilityService || !context.idempotencyKey) return null;
    return this.reliabilityService.beginIdempotent(
      manager,
      tenantId,
      operation,
      context.idempotencyKey,
      {
        tenantId,
        actorId: actor.sub,
        operation,
        payload,
      },
    );
  }

  private async finishCommand(
    manager: EntityManager,
    tenantId: string,
    actor: JwtPayload,
    operation: string,
    aggregateId: string,
    aggregateVersion: number,
    context: ExecutionOrderCommandContext | undefined,
    receipt: IdempotencyReceipt | null,
    eventType?: OperationalEventTypeV1,
    eventPayload: Record<string, unknown> = {},
    resultResourceRef = aggregateId,
  ): Promise<void> {
    if (!this.reliabilityService || !context || !receipt || receipt.replay) return;
    await this.reliabilityService.completeIdempotency(manager, receipt.intentId, {
      resourceRef: resultResourceRef,
      resultCode: 'ACCEPTED',
      resultStatus: 'COMPLETED',
      resourceVersion: aggregateVersion,
    });
    await this.reliabilityService.appendAuditIntent(manager, {
      tenantId,
      intentId: receipt.intentId,
      actorRef: actor.sub,
      operation,
      resourceRef: resultResourceRef,
      resultCode: 'ACCEPTED',
      correlationId: context.correlationId,
    });
    if (eventType) {
      const eventId = randomUUID();
      await this.reliabilityService.appendOutbox(manager, {
        eventId,
        tenantId,
        aggregateId,
        aggregateVersion,
        eventType,
        correlationId: context.correlationId,
        payload: {
          executionOrderId: aggregateId,
          intentId: receipt.intentId,
          eventId,
          ...eventPayload,
        },
      });
    }
  }

  private async generateExecutionOrderNumber(
    manager: Pick<EntityManager, 'query' | 'createQueryBuilder'>,
    tenantId: string,
  ): Promise<string> {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const prefix = `OTE-${datePart}-`;

    await this.acquireExecutionOrderNumberLock(manager, tenantId, datePart);

    const latestOrder = await manager
      .createQueryBuilder(ExecutionOrder, 'executionOrder')
      .where('executionOrder.tenant_id = :tenantId', { tenantId })
      .andWhere('executionOrder.execution_order_number LIKE :prefix', { prefix: `${prefix}%` })
      .orderBy('executionOrder.execution_order_number', 'DESC')
      .getOne();

    const latestSequence = latestOrder?.executionOrderNumber.split('-').at(-1) ?? '000';
    const seq = (Number.parseInt(latestSequence, 10) + 1).toString().padStart(3, '0');
    return `${prefix}${seq}`;
  }

  private async acquireExecutionOrderNumberLock(
    manager: Pick<EntityManager, 'query'>,
    tenantId: string,
    datePart = new Date().toISOString().slice(0, 10).replace(/-/g, ''),
  ): Promise<void> {
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `execution-order-number:${tenantId}:${datePart}`,
    ]);
  }

  private mapResultToStatus(result: ExecutionOrderResult): ExecutionOrderStatus {
    switch (result) {
      case ExecutionOrderResult.EXECUTED:
        return ExecutionOrderStatus.COMPLETED;
      case ExecutionOrderResult.EXECUTED_WITH_OBSERVATIONS:
      case ExecutionOrderResult.REQUIRES_FOLLOW_UP:
        return ExecutionOrderStatus.COMPLETED_WITH_OBSERVATIONS;
      case ExecutionOrderResult.NOT_EXECUTED:
        return ExecutionOrderStatus.NOT_EXECUTED;
      case ExecutionOrderResult.CANCELLED:
        return ExecutionOrderStatus.CANCELLED;
      default:
        return ExecutionOrderStatus.COMPLETED;
    }
  }
}

function isValidIanaTimezone(timezone: string): boolean {
  if (timezone.length === 0) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}
