import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  runInTenantSchema,
  ScheduleEvent,
  ScheduleRescheduleLog,
  TenantContext,
  VisitRequest,
} from '@iwana/db';
import {
  AccessPermissionKey,
  addCivilDays,
  AuditAction,
  RESCHEDULE_VISIT_ERROR_CODE,
  ScheduleEventStatus,
  UserStatus,
  VisitRequestStatus,
  WorkOrderPriority,
  WorkOrderSourceContext,
  WfmWorkType,
  zonedInstant,
} from '@iwana/shared';
import { OPEN_VISIT_REQUEST_STATUSES } from './open-visit-request-statuses';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { UsersService } from '../../users/users.service';
import {
  CancelVisitRequestInput,
  CancelVisitRequestSchema,
  CreateVisitRequestInput,
  CreateVisitRequestSchema,
  CreateWorkOrderEmbeddedInput,
  ListVisitRequestsQueryDto,
  ListVisitRequestsQuerySchema,
  RecommendVisitRequestInput,
  RecommendVisitRequestSchema,
  RejectVisitRequestInput,
  RejectVisitRequestSchema,
  ScheduleRecommendationRequest,
  ScheduleVisitRequestInput,
  ScheduleVisitRequestSchema,
  UpdateVisitRequestContextInput,
  UpdateVisitRequestContextSchema,
  VISIT_REQUEST_MISSING_FILTER_VALUE,
  VisitRequestFilterOption,
  VisitRequestFilterOptionsQueryDto,
  VisitRequestFilterOptionsQuerySchema,
  VisitRequestFilterOptionsResponse,
  WfmEligibleAssigneeDto,
} from '../dto';
import { WfmTenantSettingsReadPort } from '../ports/wfm-tenant-settings-read.port';
import { originExpedienteId } from '../privacy/visit-request-titular-link';
import {
  getLocalDateString,
  isScheduleRangeWithinOperatingWindow,
} from './installation-schedule-window';
import { nullableUuid } from './nullable-uuid';
import { OperatingWindowResolverService } from './operating-window-resolver.service';
import {
  assertExecutionOrderPort,
  cancelParkedEvent,
  findParkedEvent,
  lockLinkedEvent,
  scheduleEventAuditSnapshot,
} from './parked-visit';
import { ScheduleConflictService } from './schedule-conflict.service';
import { lockScheduleAssignee } from './schedule-assignee-lock';
import { assertInstallationExpedientes } from './assert-installation-expedientes';
import { assertSchedulableAssignee, isSchedulableAssignee } from './schedulable-assignee';
import { assertScheduleStartNotInPast } from './schedule-past-guard';
import { reassignOpenWorkOrder, WorkOrdersService } from './work-orders.service';
import {
  seesAllDispatch,
  TICKET_LINK_FORBIDDEN_MESSAGE,
  type WfmActorPermissions,
} from './wfm-actor-permissions';
import { CrmExpedienteDisplayNameReadPort } from '../../crm/ports/crm-expediente-display-name-read.port';
import { CrmSubscriberReadPort } from '../../crm/ports/crm-subscriber-read.port';
import { CrmInstallationSchedulingReadPort } from '../../crm/ports/crm-installation-scheduling-read.port';
import { OrganizationSiteReadPort } from '../../organization/ports/organization-site-read.port';
import { EffectivePermissionScopePort } from '../../access-control/ports/effective-permission-scope.port';
import { AuditService } from '../../audit/audit.service';
import {
  EXECUTION_ORDER_SCHEDULING_PORT,
  ExecutionOrderSchedulingPort,
} from '../../tasks/ports/execution-order-scheduling.port';
import {
  AssuranceTicketReferenceReadPort,
  requireTicketId,
} from '../../assurance/ports/assurance-ticket-reference-read.port';
import { clampPage } from '../../../common/pagination/clamp-page';
import { assertTaskReference } from './assert-task-reference';

const CRM_ONLY_MESSAGE =
  'Sin el permiso wfm.dispatch.read solo puedes operar solicitudes originadas desde CRM';

const TERMINAL_VISIT_REQUEST_STATUSES = new Set<VisitRequestStatus>([
  VisitRequestStatus.SCHEDULED,
  VisitRequestStatus.CANCELLED,
  VisitRequestStatus.REJECTED,
  VisitRequestStatus.EXPIRED,
]);

/** Estados de la bandeja de pendientes: los únicos desde los que se cancela o rechaza una solicitud. */
const PENDING_VISIT_REQUEST_STATUSES = new Set<VisitRequestStatus>([
  VisitRequestStatus.PENDING,
  VisitRequestStatus.NEEDS_CONTEXT,
  VisitRequestStatus.READY_TO_SCHEDULE,
  VisitRequestStatus.REQUIRES_RESCHEDULE,
]);

/** Referencias que la orden de trabajo ya copió al crearse: con visita en pendientes no cambian. */
const LINKED_REFERENCE_FIELDS = ['subscriberId', 'expedienteId', 'ticketId', 'contractId'] as const;

/** Datos de la cita que se escriben en la visita al agendarla. */
type ParkedVisitAppointment = Pick<
  ScheduleEvent,
  | 'scheduledStartAt'
  | 'scheduledEndAt'
  | 'assignedUserId'
  | 'organizationSiteId'
  | 'description'
  | 'address'
  | 'municipality'
  | 'sector'
  | 'latitude'
  | 'longitude'
>;

/** Estados terminales de ScheduleEvent (ADR-076 D2; alineados al portal + EXPIRED). */
const TERMINAL_SCHEDULE_EVENT_STATUSES = new Set<ScheduleEventStatus>([
  ScheduleEventStatus.COMPLETED,
  ScheduleEventStatus.CANCELLED,
  ScheduleEventStatus.EXPIRED,
  ScheduleEventStatus.NO_SHOW,
]);

/**
 * Estados programables del ciclo de vida para scope=actionable
 * (bandeja "Pendientes por programar"). Excluye SCHEDULED, IN_EXECUTION,
 * CLOSED, CANCELLED, REJECTED y EXPIRED del listado server-side.
 */
const ACTIONABLE_VISIT_REQUEST_STATUSES: VisitRequestStatus[] = [
  VisitRequestStatus.PENDING,
  VisitRequestStatus.NEEDS_CONTEXT,
  VisitRequestStatus.READY_TO_SCHEDULE,
  VisitRequestStatus.REQUIRES_RESCHEDULE,
];

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MIN_DURATION_MS = 15 * 60 * 1000;
const VISIT_REQUEST_ACTIVE_ORIGIN_UNIQUE = 'idx_visit_requests_active_origin_unique';

type ActiveScheduleWorkHit = {
  visitRequestId: string | null;
  scheduleEventId: string;
};

type VisitRequestListResponse = {
  items: VisitRequestResponse[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
};

type VisitRequestResponse = VisitRequest & { customerDisplayName: string | null };

type VisitRequestSchedulingContext = {
  address?: string | null | undefined;
  municipality?: string | null | undefined;
  requestedWindowStartAt?: Date | string | null | undefined;
  requestedWindowEndAt?: Date | string | null | undefined;
};

type TenantUserSummary = Awaited<ReturnType<UsersService['findAll']>>['data'][number];

@Injectable()
export class VisitRequestsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(WfmTenantSettingsReadPort)
    private readonly tenantSettingsReadPort: WfmTenantSettingsReadPort,
    private readonly operatingWindowResolver: OperatingWindowResolverService,
    private readonly conflictService: ScheduleConflictService,
    private readonly workOrdersService: WorkOrdersService,
    @Inject(CrmExpedienteDisplayNameReadPort)
    private readonly expedienteNames: CrmExpedienteDisplayNameReadPort,
    private readonly usersService: UsersService,
    @Inject(CrmSubscriberReadPort)
    private readonly crmSubscriberReadPort: CrmSubscriberReadPort,
    private readonly auditService: AuditService,
    @Inject(EffectivePermissionScopePort)
    private readonly sitePermissionScope: EffectivePermissionScopePort,
    @Inject(OrganizationSiteReadPort)
    private readonly organizationSiteReadPort: OrganizationSiteReadPort,
    @Inject(CrmInstallationSchedulingReadPort)
    private readonly installationSchedulingPort: CrmInstallationSchedulingReadPort,
    @Optional()
    @Inject(EXECUTION_ORDER_SCHEDULING_PORT)
    private readonly executionOrdersService?: ExecutionOrderSchedulingPort,
    @Optional()
    private readonly ticketReferenceReadPort?: AssuranceTicketReferenceReadPort,
  ) {}

  /** El correo del personal sale solo con `users.read` (B-14); sin esa clave la respuesta no lo trae. */
  async listEligibleOperationalAssignees(
    permissions: WfmActorPermissions,
  ): Promise<WfmEligibleAssigneeDto[]> {
    const users = await this.loadSchedulableAssignees();
    const withEmail = permissions?.includes(AccessPermissionKey.USERS_READ) === true;
    return users.map((user) => ({
      id: user.id,
      ...(withEmail ? { email: user.email } : {}),
      firstName: user.firstName ?? null,
      lastName: user.lastName ?? null,
      role: user.role,
      status: user.status,
      tenantId: user.tenantId,
      isOperationalResource: user.isOperationalResource,
      jobTitle: user.jobTitle ?? null,
      deletedAt: user.deletedAt?.toISOString() ?? null,
    }));
  }

  async listVisitRequests(
    query: ListVisitRequestsQueryDto,
    permissions: WfmActorPermissions,
  ): Promise<VisitRequestListResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ListVisitRequestsQuerySchema.parse({
      ...query,
      page: query.page ?? 1,
      limit: query.limit ?? 20,
    });
    // D-5 / R-4: validar paginación antes de ocupar conexión del pool.
    const { page, limit } = clampPage(validated.page, validated.limit);

    const allOrigins = seesAllDispatch(permissions);
    if (
      !allOrigins &&
      validated.originContext &&
      validated.originContext !== WorkOrderSourceContext.CRM
    ) {
      throw new ForbiddenException(CRM_ONLY_MESSAGE);
    }

    const subscriberExpedienteId = validated.subscriberId
      ? await this.crmSubscriberReadPort.findExpedienteId(
          tenantId,
          schemaName,
          validated.subscriberId,
        )
      : null;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(VisitRequest, 'vr')
        .where('vr.tenant_id = :tenantId', { tenantId })
        .andWhere('vr.deleted_at IS NULL');

      // Sin `wfm.dispatch.read`, solo orígenes CRM (misma regla que get/create por solicitud).
      if (!allOrigins) {
        qb.andWhere('vr.origin_context = :salesOriginContext', {
          salesOriginContext: WorkOrderSourceContext.CRM,
        });
      } else if (validated.originContext) {
        qb.andWhere('vr.origin_context = :originContext', {
          originContext: validated.originContext,
        });
      }

      if (validated.status) {
        this.applyVisitRequestStatusFilter(qb, validated.status);
      }
      if (validated.workType) {
        qb.andWhere('vr.work_type = :workType', { workType: validated.workType });
      }
      if (validated.priority) {
        qb.andWhere('vr.priority = :priority', { priority: validated.priority });
      }
      if (validated.municipality) {
        this.applyMunicipalityFilter(qb, validated.municipality);
      }
      if (validated.sector) {
        this.applySectorFilter(qb, validated.sector);
      }
      // ADR-076: pre-búsqueda por unidad de origen (misma normalización que la guarda).
      const normalizedOriginRef = validated.originRef?.trim();
      if (normalizedOriginRef) {
        qb.andWhere('TRIM(vr.origin_ref) = :originRef', {
          originRef: normalizedOriginRef,
        });
      }
      if (validated.expedienteId) {
        qb.andWhere('vr.expediente_id = :expedienteId', {
          expedienteId: validated.expedienteId,
        });
      }
      if (validated.subscriberId) {
        if (subscriberExpedienteId) {
          qb.andWhere(
            '(vr.subscriber_id = :subscriberId OR vr.expediente_id = :subscriberExpedienteId)',
            {
              subscriberId: validated.subscriberId,
              subscriberExpedienteId,
            },
          );
        } else {
          qb.andWhere('vr.subscriber_id = :subscriberId', {
            subscriberId: validated.subscriberId,
          });
        }
        qb.andWhere('vr.ticket_id IS NULL');
      }
      if (validated.from) {
        qb.andWhere('vr.created_at >= :from', { from: validated.from });
      }
      if (validated.to) {
        qb.andWhere('vr.created_at <= :to', { to: validated.to });
      }

      // scope=actionable: exclusiones server-side para el panel
      // "Pendientes por programar". Con scope=all (default) no se altera
      // el comportamiento actual del listado.
      if (validated.scope === 'actionable') {
        // (1) Solo estados programables del ciclo de vida.
        qb.andWhere('vr.status IN (:...actionableStatuses)', {
          actionableStatuses: ACTIONABLE_VISIT_REQUEST_STATUSES,
        });

        // (2a) Sin evento de agenda activo ya vinculado a esta solicitud
        // (drift: schedule_event_id apunta a un evento existente, no eliminado
        // y con status no terminal). ADR-076 D2.
        qb.andWhere(
          `NOT EXISTS (
            SELECT 1
            FROM schedule_events se
            WHERE se.id = vr.schedule_event_id
              AND se.deleted_at IS NULL
              AND se.status NOT IN (:...terminalLinkedEventStatuses)
          )`,
          {
            terminalLinkedEventStatuses: Array.from(TERMINAL_SCHEDULE_EVENT_STATUSES),
          },
        );

        // (2b) Origen CRM con expediente: excluir si existe un evento activo
        // (no eliminado, status no terminal) con el mismo expediente_id y el
        // mismo work_type (se.type). Solo vínculo estructural, sin heurísticas
        // de título. Semántica de findActiveScheduleWorkByOrigin (ADR-076 D2).
        qb.andWhere(
          `NOT (
            vr.origin_context = :crmOriginContext
            AND vr.expediente_id IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM schedule_events se_exp
              WHERE se_exp.expediente_id = vr.expediente_id
                AND se_exp.type = vr.work_type
                AND se_exp.deleted_at IS NULL
                AND se_exp.status NOT IN (:...terminalExpedienteEventStatuses)
            )
          )`,
          {
            crmOriginContext: WorkOrderSourceContext.CRM,
            terminalExpedienteEventStatuses: Array.from(TERMINAL_SCHEDULE_EVENT_STATUSES),
          },
        );
      }

      // scope=open: lo que cuenta `pendingInbox.totalOpen`, sin las exclusiones de ADR-076.
      // Se suma al filtro `status`: llegando ambos, queda la intersección.
      if (validated.scope === 'open') {
        qb.andWhere('vr.status IN (:...openStatuses)', {
          openStatuses: OPEN_VISIT_REQUEST_STATUSES,
        });
      }

      qb.orderBy('CASE WHEN vr.sla_due_at IS NULL THEN 1 ELSE 0 END', 'ASC')
        .addOrderBy('vr.sla_due_at', 'ASC')
        .addOrderBy('vr.created_at', 'DESC')
        .addOrderBy('vr.id', 'ASC')
        .skip((page - 1) * limit)
        .take(limit);

      const [items, total] = await qb.getManyAndCount();
      const enrichedItems = await this.enrichVisitRequests(items, qr.manager);

      return {
        items: enrichedItems,
        meta: {
          total,
          page,
          limit,
          totalPages: total === 0 ? 0 : Math.ceil(total / limit),
        },
      };
    });
  }

  async getFilterOptions(
    query: VisitRequestFilterOptionsQueryDto,
  ): Promise<VisitRequestFilterOptionsResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = VisitRequestFilterOptionsQuerySchema.parse({
      ...query,
      includeScheduled: query.includeScheduled ?? false,
    });

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const municipalityQb = qr.manager
        .createQueryBuilder(VisitRequest, 'vr')
        .select(
          `COALESCE(NULLIF(TRIM(vr.municipality), ''), '${VISIT_REQUEST_MISSING_FILTER_VALUE}')`,
          'value',
        )
        .addSelect('COUNT(*)::int', 'count')
        .where('vr.tenant_id = :tenantId', { tenantId })
        .andWhere('vr.deleted_at IS NULL')
        .groupBy('value')
        .orderBy('value', 'ASC');

      this.applyFilterOptionsStatusScope(municipalityQb, validated.includeScheduled);

      const sectorQb = qr.manager
        .createQueryBuilder(VisitRequest, 'vr')
        .select(
          `COALESCE(NULLIF(TRIM(vr.sector), ''), '${VISIT_REQUEST_MISSING_FILTER_VALUE}')`,
          'value',
        )
        .addSelect(
          `COALESCE(NULLIF(TRIM(vr.municipality), ''), '${VISIT_REQUEST_MISSING_FILTER_VALUE}')`,
          'municipality',
        )
        .addSelect('COUNT(*)::int', 'count')
        .where('vr.tenant_id = :tenantId', { tenantId })
        .andWhere('vr.deleted_at IS NULL')
        .groupBy('value')
        .addGroupBy('municipality')
        .orderBy('municipality', 'ASC')
        .addOrderBy('value', 'ASC');

      this.applyFilterOptionsStatusScope(sectorQb, validated.includeScheduled);
      if (validated.municipality) {
        this.applyMunicipalityFilter(sectorQb, validated.municipality);
      }

      const municipalityRows = await municipalityQb.getRawMany<RawFilterOptionRow>();
      const sectorRows = await sectorQb.getRawMany<RawFilterOptionRow>();

      return {
        municipalities: municipalityRows.map((row) => this.toFilterOption(row)),
        sectors: sectorRows.map((row) => this.toFilterOption(row, row.municipality)),
      };
    });
  }

  async getVisitRequestById(
    id: string,
    permissions: WfmActorPermissions,
  ): Promise<VisitRequestResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const visitRequest = await qr.manager.findOne(VisitRequest, {
        where: { id, tenantId },
      });

      if (!visitRequest) {
        throw new NotFoundException('Visit request not found');
      }

      this.ensureActorCanAccessVisitRequest(permissions, visitRequest);

      return this.enrichVisitRequest(visitRequest, qr.manager);
    });
  }

  /**
   * `tenantPermissions` son los de empresa, sin sede (SR8-02): deciden el origen y si el 409 de
   * duplicado trae los ids de lo que ya existe (SR8-03).
   */
  async createVisitRequest(
    input: CreateVisitRequestInput,
    actor: JwtPayload,
    tenantPermissions: WfmActorPermissions,
  ): Promise<VisitRequestResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CreateVisitRequestSchema.parse(input);
    this.ensureActorCanUseOrigin(tenantPermissions, validated.originContext);
    // Sin `wfm.schedule.manage` de empresa, el 409 no revela ids de otra sede (SR8-03).
    const revealsDuplicate =
      tenantPermissions?.includes(AccessPermissionKey.WFM_SCHEDULE_MANAGE) === true;

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const organizationSiteId = validated.organizationSiteId ?? null;

      // F3.4: normalizar originRef antes de cualquier comparación o persistencia
      const normalizedOriginRef = validated.originRef?.trim() ?? null;

      if (validated.originContext === WorkOrderSourceContext.TASKS) {
        await assertTaskReference(
          this.executionOrdersService,
          qr.manager,
          tenantId,
          normalizedOriginRef,
        );
      }

      // F3.3 & F3.1: Guarda de unicidad con advisory lock al inicio de la transacción.
      // Si isAdditional=true, la guarda no aplica (ADR-076 D3: la segunda visita
      // legítima es un acto humano explícito con motivo obligatorio).
      if (!validated.isAdditional && normalizedOriginRef) {
        // F3.1: pg_advisory_xact_lock con clave derivada de la unidad de origen.
        // Previene carreras bajo READ COMMITTED serializando el check + create
        // para la misma tupla (tenantId, originContext, originRef, workType).
        await qr.manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `${tenantId}|${validated.originContext}|${normalizedOriginRef}|${validated.workType}`,
        ]);

        const duplicate = await this.findActiveDuplicateByOrigin(
          qr.manager,
          tenantId,
          validated.originContext,
          normalizedOriginRef,
          validated.workType,
        );

        if (duplicate) {
          throw new ConflictException({
            error: 'DUPLICATE_ACTIVE_WORK',
            originRef: normalizedOriginRef,
            ...(revealsDuplicate ? { activeVisitRequestId: duplicate.id } : {}),
          });
        }

        // ADR-076 D2: trabajo de campo ya agendado (VR SCHEDULED + evento no terminal,
        // o ScheduleEvent activo por expediente en CRM).
        const activeScheduleWork = await this.findActiveScheduleWorkByOrigin(
          qr.manager,
          tenantId,
          validated.originContext,
          normalizedOriginRef,
          validated.workType,
          validated.expedienteId ?? null,
        );

        if (activeScheduleWork) {
          throw new ConflictException({
            error: 'DUPLICATE_ACTIVE_WORK',
            originRef: normalizedOriginRef,
            ...(revealsDuplicate && activeScheduleWork.visitRequestId
              ? { activeVisitRequestId: activeScheduleWork.visitRequestId }
              : {}),
            ...(revealsDuplicate
              ? { activeScheduleEventId: activeScheduleWork.scheduleEventId }
              : {}),
          });
        }
      }

      const visitRequest = qr.manager.create(VisitRequest, {
        tenantId,
        status: this.deriveStatusFromContext(validated),
        originContext: validated.originContext,
        // F3.4: persistir originRef normalizado
        originRef: normalizedOriginRef,
        originLabel: validated.originLabel ?? null,
        workType: validated.workType,
        priority: validated.priority ?? WorkOrderPriority.NORMAL,
        title: validated.title,
        description: validated.description ?? null,
        organizationSiteId,
        requestedWindowStartAt: validated.requestedWindowStartAt
          ? new Date(validated.requestedWindowStartAt)
          : null,
        requestedWindowEndAt: validated.requestedWindowEndAt
          ? new Date(validated.requestedWindowEndAt)
          : null,
        slaDueAt: validated.slaDueAt ? new Date(validated.slaDueAt) : null,
        address: validated.address ?? null,
        municipality: validated.municipality ?? null,
        sector: validated.sector ?? null,
        latitude: validated.latitude ?? null,
        longitude: validated.longitude ?? null,
        expedienteId: validated.expedienteId ?? null,
        subscriberId: validated.subscriberId ?? null,
        ticketId: validated.ticketId?.trim()
          ? await requireTicketId(this.ticketReferenceReadPort, validated.ticketId, qr)
          : null,
        contractId: validated.contractId ?? null,
        scheduleEventId: null,
        workOrderId: null,
        executionOrderId: null,
        requestedByUserId: actor.sub,
        scheduledByUserId: null,
        scheduledAt: null,
        cancelledAt: null,
        cancelledByUserId: null,
        cancelReason: null,
        // F3.3: persistir motivo de visita adicional
        additionalReason: validated.isAdditional ? (validated.additionalReason ?? null) : null,
      });

      try {
        const savedVisitRequest = await qr.manager.save(VisitRequest, visitRequest);
        await this.auditWrite(qr.manager, actor, AuditAction.CREATE, savedVisitRequest.id, null, {
          ...this.auditSnapshot(savedVisitRequest),
          isAdditional: validated.isAdditional === true,
        });
        return this.enrichVisitRequest(savedVisitRequest, qr.manager);
      } catch (error) {
        if (this.isActiveOriginUniqueViolation(error)) {
          // Safety net: el índice único de BD detectó una carrera residual.
          // Con el advisory lock esto no debería ocurrir, pero se conserva
          // la defensa para escenarios con escritura directa en BD.
          const existing = await this.findActiveDuplicateByOrigin(
            qr.manager,
            tenantId,
            validated.originContext,
            normalizedOriginRef,
            validated.workType,
          );

          if (existing) {
            throw new ConflictException({
              error: 'DUPLICATE_ACTIVE_WORK',
              originRef: normalizedOriginRef,
              ...(revealsDuplicate ? { activeVisitRequestId: existing.id } : {}),
            });
          }
        }

        throw error;
      }
    });
  }

  /**
   * `tenantPermissions` son los de empresa, sin sede (SR8-02): deciden el origen y si el actor
   * opera cualquier sede. Sin `wfm.visit_requests.manage` de empresa, el perfil de sede debe
   * cubrir la sede actual de la solicitud y la nueva (B-06).
   */
  async updateVisitRequestContext(
    id: string,
    input: UpdateVisitRequestContextInput,
    actor: JwtPayload,
    tenantPermissions: WfmActorPermissions,
  ): Promise<VisitRequestResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = UpdateVisitRequestContextSchema.parse(input);

    // B-06: el alcance y la sede se resuelven antes de abrir la transacción de escritura, para no
    // retener su conexión mientras otros puertos abren las suyas.
    const preRead = await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.manager.findOne(VisitRequest, { where: { id, tenantId } }),
    );
    if (!preRead) {
      throw new NotFoundException('Visit request not found');
    }
    this.ensureActorCanAccessVisitRequest(tenantPermissions, preRead);
    const checkedSiteId = preRead.organizationSiteId ?? null;
    await this.assertContextSiteScope(
      actor,
      tenantPermissions,
      checkedSiteId,
      validated.organizationSiteId,
    );

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const visitRequest = await qr.manager.findOne(VisitRequest, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!visitRequest) {
        throw new NotFoundException('Visit request not found');
      }

      // Si otra petición movió la solicitud de sede entre la comprobación y la escritura, el alcance
      // evaluado ya no vale.
      if ((visitRequest.organizationSiteId ?? null) !== checkedSiteId) {
        throw new ConflictException('La sede de la solicitud cambió; vuelve a intentarlo.');
      }
      // atajo: la sede nueva se valida (existe y está activa) antes de la transacción y no se
      // revalida dentro; subir si se permite desactivar sedes mientras se editan solicitudes.

      if (
        visitRequest.status !== VisitRequestStatus.PENDING &&
        visitRequest.status !== VisitRequestStatus.NEEDS_CONTEXT &&
        visitRequest.status !== VisitRequestStatus.READY_TO_SCHEDULE &&
        visitRequest.status !== VisitRequestStatus.REQUIRES_RESCHEDULE
      ) {
        throw new BadRequestException(
          `La solicitud esta en estado ${visitRequest.status} y no permite completar contexto`,
        );
      }

      // `undefined` = no enviado: el ValidationPipe entrega una instancia del DTO con
      // todas sus propiedades declaradas, así que «propia» no basta. `null` sí borra.
      const hasField = (field: keyof UpdateVisitRequestContextInput): boolean =>
        validated[field] !== undefined;

      // Reenviar el mismo ticket no es un cambio; quitarlo sí. El 403 sale antes de buscarlo.
      const nextTicket = validated.ticketId?.trim() || null;
      const changesTicket =
        hasField('ticketId') &&
        nextTicket?.toLowerCase() !== (visitRequest.ticketId?.trim() || null)?.toLowerCase();
      if (changesTicket && !seesAllDispatch(tenantPermissions)) {
        throw new ForbiddenException(TICKET_LINK_FORBIDDEN_MESSAGE);
      }

      const changesReferences = LINKED_REFERENCE_FIELDS.some(
        (field) =>
          hasField(field) && nullableUuid(validated[field]) !== nullableUuid(visitRequest[field]),
      );
      if (
        changesReferences &&
        (await findParkedEvent(qr.manager, tenantId, visitRequest.scheduleEventId))
      ) {
        throw new ConflictException({
          code: 'VISIT_REQUEST_REFERENCES_LOCKED',
          message:
            'La visita ya tiene una orden de trabajo: no se puede cambiar su cliente, oportunidad, ticket ni contrato.',
        });
      }

      const organizationSiteId = hasField('organizationSiteId')
        ? (validated.organizationSiteId ?? null)
        : (visitRequest.organizationSiteId ?? null);

      let ticketId = visitRequest.ticketId;
      if (changesTicket) {
        ticketId = nextTicket
          ? await requireTicketId(this.ticketReferenceReadPort, nextTicket, qr)
          : null;
      }

      const mergedContext = {
        ...visitRequest,
        ...validated,
        organizationSiteId,
        ticketId,
      };

      const updates: Partial<VisitRequest> = {
        description: hasField('description')
          ? (validated.description ?? null)
          : visitRequest.description,
        organizationSiteId,
        requestedWindowStartAt: hasField('requestedWindowStartAt')
          ? validated.requestedWindowStartAt
            ? new Date(validated.requestedWindowStartAt)
            : null
          : visitRequest.requestedWindowStartAt,
        requestedWindowEndAt: hasField('requestedWindowEndAt')
          ? validated.requestedWindowEndAt
            ? new Date(validated.requestedWindowEndAt)
            : null
          : visitRequest.requestedWindowEndAt,
        slaDueAt: hasField('slaDueAt')
          ? validated.slaDueAt
            ? new Date(validated.slaDueAt)
            : null
          : visitRequest.slaDueAt,
        address: hasField('address') ? (validated.address ?? null) : visitRequest.address,
        municipality: hasField('municipality')
          ? (validated.municipality ?? null)
          : visitRequest.municipality,
        sector: hasField('sector') ? (validated.sector ?? null) : visitRequest.sector,
        latitude: hasField('latitude') ? (validated.latitude ?? null) : visitRequest.latitude,
        longitude: hasField('longitude') ? (validated.longitude ?? null) : visitRequest.longitude,
        expedienteId: hasField('expedienteId')
          ? (validated.expedienteId ?? null)
          : visitRequest.expedienteId,
        subscriberId: hasField('subscriberId')
          ? (validated.subscriberId ?? null)
          : visitRequest.subscriberId,
        ticketId,
        contractId: hasField('contractId')
          ? (validated.contractId ?? null)
          : visitRequest.contractId,
        // ADR-077 D3: al corregir contexto no se degrada REQUIRES_RESCHEDULE.
        status:
          visitRequest.status === VisitRequestStatus.REQUIRES_RESCHEDULE
            ? VisitRequestStatus.REQUIRES_RESCHEDULE
            : this.deriveStatusFromContext(mergedContext, visitRequest.status),
      };

      await qr.manager.update(VisitRequest, { id, tenantId }, updates);
      await this.auditWrite(
        qr.manager,
        actor,
        AuditAction.UPDATE,
        id,
        this.auditSnapshot(visitRequest),
        {
          ...this.auditSnapshot({ ...visitRequest, ...updates } as VisitRequest),
          // Solo los nombres de los campos enviados: los valores son datos del suscriptor.
          fields: Object.keys(validated).filter(
            (field) => validated[field as keyof UpdateVisitRequestContextInput] !== undefined,
          ),
        },
      );
      return this.enrichVisitRequest({ ...visitRequest, ...updates } as VisitRequest, qr.manager);
    });
  }

  async prepareVisitRequestRecommendation(
    id: string,
    input: RecommendVisitRequestInput,
    actor: JwtPayload,
    permissions: WfmActorPermissions,
  ): Promise<ScheduleRecommendationRequest> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = RecommendVisitRequestSchema.parse(input);
    const timezone = await this.tenantSettingsReadPort.getTimezone(tenantId);

    const recommendation = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const visitRequest = await qr.manager.findOne(VisitRequest, {
        where: { id, tenantId },
      });

      if (!visitRequest) {
        throw new NotFoundException('Visit request not found');
      }

      this.ensureActorCanAccessVisitRequest(permissions, visitRequest);

      const horizonWindow = this.resolveSearchHorizonWindow(validated.searchHorizonDays, timezone);
      const hasExplicitWindow = Boolean(validated.windowStartAt || validated.windowEndAt);
      const shouldPrioritizeHorizon =
        !hasExplicitWindow && validated.searchHorizonDays !== undefined;
      const persistedWindowStartAt = visitRequest.requestedWindowStartAt?.toISOString();
      const persistedWindowEndAt = visitRequest.requestedWindowEndAt?.toISOString();
      const effectiveWindowStartAt = shouldPrioritizeHorizon
        ? (horizonWindow?.windowStartAt ?? null)
        : (validated.windowStartAt ??
          persistedWindowStartAt ??
          horizonWindow?.windowStartAt ??
          null);
      const effectiveWindowEndAt = shouldPrioritizeHorizon
        ? (horizonWindow?.windowEndAt ?? null)
        : (validated.windowEndAt ?? persistedWindowEndAt ?? horizonWindow?.windowEndAt ?? null);
      const resolvedMunicipality = validated.municipality ?? visitRequest.municipality;
      const resolvedSector = validated.sector ?? visitRequest.sector;
      const resolvedLatitude = validated.latitude ?? visitRequest.latitude;
      const resolvedLongitude = validated.longitude ?? visitRequest.longitude;

      if (TERMINAL_VISIT_REQUEST_STATUSES.has(visitRequest.status)) {
        throw new BadRequestException('La solicitud esta cerrada y no permite recomendaciones.');
      }

      const missingFields = [
        !(visitRequest.address && visitRequest.address.trim().length > 0)
          ? 'direccion operativa'
          : null,
        !resolvedMunicipality ? 'municipio' : null,
        !(effectiveWindowStartAt && effectiveWindowEndAt) ? 'horizonte de busqueda' : null,
      ].filter((value): value is string => value !== null);

      if (missingFields.length > 0) {
        throw new BadRequestException(
          `La solicitud no esta lista para recomendar agenda. Completa: ${missingFields.join(', ')}.`,
        );
      }

      if (!effectiveWindowStartAt || !effectiveWindowEndAt || !resolvedMunicipality) {
        throw new BadRequestException(
          'La solicitud no tiene contexto suficiente para recomendar agenda.',
        );
      }

      const organizationSiteId =
        validated.organizationSiteId ?? visitRequest.organizationSiteId ?? null;

      return {
        workType: visitRequest.workType,
        durationMinutes: validated.durationMinutes,
        candidateUserIds: validated.candidateUserIds,
        organizationSiteId: organizationSiteId ?? undefined,
        windowStartAt: effectiveWindowStartAt,
        windowEndAt: effectiveWindowEndAt,
        municipality: resolvedMunicipality,
        sector: resolvedSector,
        latitude: resolvedLatitude,
        longitude: resolvedLongitude,
        maxResults: validated.maxResults,
      };
    });

    // Abre su propia conexión: va con la transacción anterior ya cerrada.
    await this.assertEligibleOperationalCandidates(validated.candidateUserIds);
    return recommendation;
  }

  async scheduleVisitRequest(
    id: string,
    input: ScheduleVisitRequestInput,
    actor: JwtPayload,
    permissions: WfmActorPermissions,
  ): Promise<VisitRequestResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ScheduleVisitRequestSchema.parse(input);

    const startAt = new Date(validated.scheduledStartAt);
    const endAt = new Date(validated.scheduledEndAt);
    if (endAt.getTime() - startAt.getTime() < MIN_DURATION_MS) {
      throw new BadRequestException('La duracion minima de la agenda es de 15 minutos');
    }

    assertScheduleStartNotInPast(startAt);

    // Puede abrir su propia conexión: se resuelve antes de retener la de la transacción.
    const timezone = await this.tenantSettingsReadPort.getTimezone(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Orden único de bloqueos: persona de destino → visita → solicitud → orden. La persona va antes
      // del choque: dos agendamientos a la misma persona se esperan.
      await lockScheduleAssignee(qr.manager, tenantId, validated.assignedUserId);
      await lockLinkedEvent(qr.manager, tenantId, id);

      // F3.2: SELECT ... FOR UPDATE — bloqueo pesimista sobre la VisitRequest.
      // Previene que dos schedulers concurrentes agenden la misma solicitud.
      const visitRequest = await qr.manager.findOne(VisitRequest, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!visitRequest) {
        throw new NotFoundException('Visit request not found');
      }

      this.ensureActorCanAccessVisitRequest(permissions, visitRequest);

      // F3.5: Reagendar tras no ejecución NO activa la guarda de unicidad.
      // REQUIRES_RESCHEDULE viene de un intento fallido previo (ADR-077 D8):
      // es el MISMO trabajo que vuelve, no uno nuevo. No se aplica advisory
      // lock ni verificación de duplicados.
      if (visitRequest.status !== VisitRequestStatus.REQUIRES_RESCHEDULE) {
        // F3.1: Advisory lock por unidad de origen para prevenir carreras
        // entre scheduleVisitRequest y createVisitRequest concurrentes.
        const normalizedOriginRef = visitRequest.originRef?.trim() ?? null;
        if (normalizedOriginRef) {
          await qr.manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
            `${tenantId}|${visitRequest.originContext}|${normalizedOriginRef}|${visitRequest.workType}`,
          ]);
        }
      }

      if (visitRequest.status === VisitRequestStatus.SCHEDULED && visitRequest.scheduleEventId) {
        const linkedEvent = await qr.manager.findOne(ScheduleEvent, {
          where: { id: visitRequest.scheduleEventId, tenantId },
        });

        // Evento vencido por barrido (D7): no hay early-return silencioso.
        // El coordinador debe decidir en la vista de revisión (Reprogramar / Cerrar).
        if (linkedEvent?.status === ScheduleEventStatus.EXPIRED) {
          throw new BadRequestException(
            'El evento vinculado está vencido. Debe pasar por la revisión de visitas sin realizar (Reprogramar o Cerrar) antes de agendar.',
          );
        }

        return this.enrichVisitRequest(visitRequest, qr.manager);
      }

      if (TERMINAL_VISIT_REQUEST_STATUSES.has(visitRequest.status)) {
        throw new BadRequestException(
          `La solicitud esta en estado terminal (${visitRequest.status}) y no puede agendarse`,
        );
      }

      if (!this.isSchedulableVisitRequestStatus(visitRequest)) {
        throw new BadRequestException('La solicitud no esta lista para agendar');
      }

      // ADR-077 D4: con retryCount >= 3 exige decisión explícita (no muro ciego).
      // El contador solo se incrementa con causas CUSTOMER.
      if ((visitRequest.retryCount ?? 0) >= 3) {
        if (!validated.attemptDecision) {
          throw new BadRequestException(
            "Se alcanzó el límite de 3 intentos imputables al cliente. Indique attemptDecision: 'FORCE_RESCHEDULE' para forzar reprogramación o 'CLOSE_CASE' para cerrar el caso.",
          );
        }

        if (validated.attemptDecision === 'CLOSE_CASE') {
          const closeReason = validated.closeReason?.trim();
          if (!closeReason) {
            throw new BadRequestException(
              'Al cerrar el caso tras el límite de intentos debes indicar closeReason (motivo del cierre).',
            );
          }
          const closeUpdates: Partial<VisitRequest> = {
            status: VisitRequestStatus.CANCELLED,
            cancelReason: closeReason,
            cancelledAt: new Date(),
            cancelledByUserId: actor.sub,
          };
          await this.cancelParkedVisit(
            qr.manager,
            tenantId,
            visitRequest,
            'Caso cerrado tras el límite de intentos',
            actor,
          );
          await qr.manager.update(VisitRequest, { id, tenantId }, closeUpdates);
          return this.enrichVisitRequest(
            { ...visitRequest, ...closeUpdates } as VisitRequest,
            qr.manager,
          );
        }
        // FORCE_RESCHEDULE → continúa el agendamiento
      }

      await this.assertEligibleOperationalAssignee(qr.manager, validated.assignedUserId);

      const organizationSiteId =
        validated.organizationSiteId ?? visitRequest.organizationSiteId ?? null;

      await this.assertInstallationScheduleWindow(
        qr.manager,
        visitRequest.workType,
        tenantId,
        organizationSiteId,
        validated.assignedUserId,
        startAt,
        endAt,
        timezone,
      );

      const hasConflict = await this.conflictService.hasConflictWithManager(qr.manager, {
        tenantId,
        assignedUserId: validated.assignedUserId,
        scheduledStartAt: validated.scheduledStartAt,
        scheduledEndAt: validated.scheduledEndAt,
      });

      if (hasConflict) {
        throw new BadRequestException(
          'La persona asignada ya tiene un evento activo en ese rango horario',
        );
      }

      const resolvedExpedienteId = this.resolveCrmExpedienteId(visitRequest);

      const appointment: ParkedVisitAppointment = {
        description: visitRequest.description ?? null,
        scheduledStartAt: startAt,
        scheduledEndAt: endAt,
        assignedUserId: validated.assignedUserId,
        organizationSiteId,
        address: visitRequest.address ?? null,
        municipality: visitRequest.municipality ?? null,
        sector: visitRequest.sector ?? null,
        latitude:
          visitRequest.latitude !== null && visitRequest.latitude !== undefined
            ? String(visitRequest.latitude)
            : null,
        longitude:
          visitRequest.longitude !== null && visitRequest.longitude !== undefined
            ? String(visitRequest.longitude)
            : null,
      };

      const parkedEvent = await findParkedEvent(qr.manager, tenantId, visitRequest.scheduleEventId);
      // ADR-076 D7: volver a agendar conserva la misma visita y su orden de trabajo.
      let savedEvent = parkedEvent
        ? await this.reactivateParkedEvent(
            qr.manager,
            tenantId,
            parkedEvent,
            appointment,
            validated,
            actor,
          )
        : null;
      if (!savedEvent) {
        // Se va a crear una visita: la oportunidad debe poder instalarse. Antes de cerrar la anterior.
        if (visitRequest.workType === WfmWorkType.INSTALLATION) {
          await assertInstallationExpedientes(
            this.installationSchedulingPort,
            qr.manager,
            tenantId,
            [resolvedExpedienteId, originExpedienteId(visitRequest)],
          );
        }
        // Con su orden anulada, cancelada o no ejecutada, la visita anterior se cierra y se crea otra.
        await this.cancelParkedVisit(
          qr.manager,
          tenantId,
          visitRequest,
          'Visita reemplazada al agendar desde pendientes',
          actor,
        );
        savedEvent = await qr.manager.save(
          ScheduleEvent,
          qr.manager.create(ScheduleEvent, {
            ...appointment,
            status: ScheduleEventStatus.SCHEDULED,
            tenantId,
            type: visitRequest.workType,
            title: visitRequest.title,
            expedienteId: resolvedExpedienteId,
            subscriberId: visitRequest.subscriberId ?? null,
            ticketId: visitRequest.ticketId ?? null,
            contractId: visitRequest.contractId ?? null,
            workOrderId: null,
            executionOrderId: null,
            createdBy: actor.sub,
            updatedBy: actor.sub,
          }),
        );
      }

      if (validated.createWorkOrder !== false && !savedEvent.workOrderId) {
        const workOrderInput: CreateWorkOrderEmbeddedInput = {
          type: visitRequest.workType,
          priority: visitRequest.priority,
          sourceContext: visitRequest.originContext,
          sourceRef: visitRequest.originRef,
          summary: validated.workOrderSummary?.trim() || visitRequest.title,
          notes: validated.workOrderNotes ?? visitRequest.description,
        };

        const workOrder = await this.workOrdersService.createWithinManager(
          qr.manager,
          tenantId,
          workOrderInput,
          validated.assignedUserId,
          actor.sub,
          savedEvent.id,
        );

        savedEvent.workOrderId = workOrder.id;
      }

      if (this.executionOrdersService && !savedEvent.executionOrderId) {
        const customerDisplayLabel =
          (await this.resolveCustomerDisplayName(visitRequest, qr.manager)) ??
          visitRequest.originLabel ??
          visitRequest.title;

        const executionOrder = await this.executionOrdersService.createFromSchedulingWithManager(
          qr.manager,
          tenantId,
          {
            visitRequestId: visitRequest.id,
            scheduleEventId: savedEvent.id,
            organizationSiteId: savedEvent.organizationSiteId,
            assignedTechnicianId: validated.assignedUserId,
            originContext: visitRequest.originContext,
            originRefId: visitRequest.originRef,
            taskId:
              visitRequest.originContext === WorkOrderSourceContext.TASKS
                ? visitRequest.originRef
                : null,
            ticketId: visitRequest.ticketId ?? null,
            subscriberId: visitRequest.subscriberId ?? null,
            customerDisplayLabel,
            serviceAddress: visitRequest.address ?? null,
            municipality: visitRequest.municipality ?? null,
            sector: visitRequest.sector ?? null,
            workType: visitRequest.workType,
            workSummary: validated.workOrderSummary?.trim() || visitRequest.title,
            workInstructions: validated.workOrderNotes ?? visitRequest.description,
            plannedWindowStartAt: validated.scheduledStartAt,
            plannedWindowEndAt: validated.scheduledEndAt,
          },
          actor,
          seesAllDispatch(permissions),
        );

        if (executionOrder?.id) {
          savedEvent.executionOrderId = executionOrder.id;
        }
      }

      await qr.manager.save(ScheduleEvent, savedEvent);

      // Al reagendar, se reanuda el SLA (limpiar pausa si existía).
      // ADR-077 D5: el SLA nunca se reinicia; la pausa descuenta el tiempo acumulado.
      const shouldResumeSla = visitRequest.slaPausedAt !== null;

      const updates: Partial<VisitRequest> = {
        status: VisitRequestStatus.SCHEDULED,
        scheduleEventId: savedEvent.id,
        workOrderId: savedEvent.workOrderId ?? null,
        executionOrderId: savedEvent.executionOrderId ?? null,
        organizationSiteId,
        scheduledByUserId: actor.sub,
        scheduledAt: new Date(),
        ...(shouldResumeSla ? { slaPausedAt: null } : {}),
        ...(resolvedExpedienteId && !visitRequest.expedienteId
          ? { expedienteId: resolvedExpedienteId }
          : {}),
      };

      await qr.manager.update(VisitRequest, { id, tenantId }, updates);
      return this.enrichVisitRequest({ ...visitRequest, ...updates } as VisitRequest, qr.manager);
    });
  }

  /**
   * Reactiva la visita en pendientes con la cita nueva; sus órdenes cambian en la misma transacción.
   * Devuelve `null`, sin haber escrito nada, si su orden de trabajo ya está cerrada o anulada.
   */
  private async reactivateParkedEvent(
    manager: EntityManager,
    tenantId: string,
    parked: ScheduleEvent,
    appointment: ParkedVisitAppointment,
    input: ScheduleVisitRequestInput,
    actor: JwtPayload,
  ): Promise<ScheduleEvent | null> {
    if (parked.executionOrderId) {
      try {
        await assertExecutionOrderPort(
          this.executionOrdersService,
        ).rescheduleFromSchedulingWithManager(
          manager,
          tenantId,
          {
            executionOrderId: parked.executionOrderId,
            scheduleEventId: parked.id,
            plannedWindowStartAt: appointment.scheduledStartAt.toISOString(),
            plannedWindowEndAt: appointment.scheduledEndAt.toISOString(),
            assignedTechnicianId: appointment.assignedUserId,
            details: {
              serviceAddress: appointment.address,
              municipality: appointment.municipality,
              sector: appointment.sector,
              ...(input.workOrderSummary ? { workSummary: input.workOrderSummary } : {}),
              // Sin notas nuevas, la descripción corregida (o borrada) en pendientes manda.
              ...(input.workOrderNotes || appointment.description !== parked.description
                ? { workInstructions: input.workOrderNotes || appointment.description }
                : {}),
            },
          },
          actor,
        );
      } catch (error) {
        if (this.isClosedExecutionOrderRejection(error)) return null;
        throw error;
      }
      // Después de la orden: con ella cerrada se crea otra visita y la sede sí puede cambiar.
      if (
        nullableUuid(appointment.organizationSiteId) !== nullableUuid(parked.organizationSiteId)
      ) {
        throw new ConflictException({
          code: RESCHEDULE_VISIT_ERROR_CODE.EXECUTION_ORDER_SITE_MISMATCH,
          message: 'La sede de una visita con orden de trabajo no se puede cambiar.',
        });
      }
    }
    await manager.save(
      ScheduleRescheduleLog,
      manager.create(ScheduleRescheduleLog, {
        tenantId,
        scheduleEventId: parked.id,
        fromStartAt: parked.scheduledStartAt,
        fromEndAt: parked.scheduledEndAt,
        toStartAt: appointment.scheduledStartAt,
        toEndAt: appointment.scheduledEndAt,
        fromAssignedUserId: parked.assignedUserId,
        toAssignedUserId: appointment.assignedUserId,
        reason: 'Agendada de nuevo desde pendientes',
        notes: null,
        changedBy: actor.sub,
      }),
    );
    await reassignOpenWorkOrder(manager, tenantId, parked.workOrderId, appointment.assignedUserId);
    const before = scheduleEventAuditSnapshot(parked);
    const fields = (Object.keys(appointment) as Array<keyof ParkedVisitAppointment>).filter(
      (field) => String(parked[field] ?? '') !== String(appointment[field] ?? ''),
    );
    const saved = await manager.save(
      ScheduleEvent,
      Object.assign(parked, appointment, { deletedAt: null, updatedBy: actor.sub }),
    );
    await this.auditService.logWithin(
      {
        action: AuditAction.UPDATE,
        entityType: 'ScheduleEvent',
        entityId: parked.id,
        userId: actor.sub,
        oldValue: before,
        // Solo los nombres de los campos: los valores pueden ser datos del suscriptor.
        newValue: { ...scheduleEventAuditSnapshot(saved), fields },
      },
      manager,
    );
    return saved;
  }

  private isClosedExecutionOrderRejection(error: unknown): boolean {
    if (!(error instanceof ConflictException)) return false;
    const { code } = error.getResponse() as { code?: string };
    return code === 'TERMINAL_EXECUTION_ORDER' || code === 'EXECUTION_ORDER_ANNULLED';
  }

  /** Cierra la visita en pendientes de una solicitud que no se va a volver a agendar con ella. */
  private async cancelParkedVisit(
    manager: EntityManager,
    tenantId: string,
    visitRequest: VisitRequest,
    reason: string,
    actor: JwtPayload,
  ): Promise<void> {
    const parked = await findParkedEvent(manager, tenantId, visitRequest.scheduleEventId);
    if (!parked) return;
    await cancelParkedEvent(
      { audit: this.auditService, executionOrders: this.executionOrdersService },
      manager,
      tenantId,
      parked,
      reason,
      actor,
    );
  }

  private async assertInstallationScheduleWindow(
    manager: EntityManager,
    workType: WfmWorkType,
    tenantId: string,
    organizationSiteId: string | null,
    technicianId: string,
    startAt: Date,
    endAt: Date,
    timezone: string,
  ): Promise<void> {
    if (workType !== WfmWorkType.INSTALLATION) {
      return;
    }

    const dateLocal = getLocalDateString(startAt, timezone);

    if (!dateLocal) {
      throw new BadRequestException(
        'No se pudo determinar el día de la instalación. Revisa la fecha y la zona horaria de la empresa.',
      );
    }

    const window = await this.operatingWindowResolver.resolveWithManager(manager, {
      tenantId,
      organizationSiteId,
      technicianId,
      dateLocal,
      timezone,
    });

    if (
      window.status !== 'OPEN' ||
      !window.startTime ||
      !window.endTime ||
      !isScheduleRangeWithinOperatingWindow(startAt, endAt, timezone, {
        startTime: window.startTime,
        endTime: window.endTime,
      })
    ) {
      throw new BadRequestException(
        'La instalación debe quedar dentro del horario operativo configurado.',
      );
    }
  }

  private assertPendingVisitRequest(visitRequest: VisitRequest, action: string): void {
    if (PENDING_VISIT_REQUEST_STATUSES.has(visitRequest.status)) return;
    throw new ConflictException({
      code: 'VISIT_REQUEST_NOT_PENDING',
      message: `La solicitud ya no está en pendientes y no se puede ${action}.`,
    });
  }

  async cancelVisitRequest(
    id: string,
    input: CancelVisitRequestInput,
    actor: JwtPayload,
    permissions: WfmActorPermissions,
  ): Promise<VisitRequestResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CancelVisitRequestSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await lockLinkedEvent(qr.manager, tenantId, id);
      const visitRequest = await qr.manager.findOne(VisitRequest, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!visitRequest) {
        throw new NotFoundException('Visit request not found');
      }

      this.ensureActorCanAccessVisitRequest(permissions, visitRequest);

      if (visitRequest.status === VisitRequestStatus.CANCELLED) {
        return this.enrichVisitRequest(visitRequest, qr.manager);
      }

      this.assertPendingVisitRequest(visitRequest, 'cancelar');

      const updates: Partial<VisitRequest> = {
        status: VisitRequestStatus.CANCELLED,
        cancelReason: validated.cancelReason,
        cancelledAt: new Date(),
        cancelledByUserId: actor.sub,
      };

      await this.cancelParkedVisit(
        qr.manager,
        tenantId,
        visitRequest,
        'Solicitud de visita cancelada desde pendientes',
        actor,
      );
      await qr.manager.update(VisitRequest, { id, tenantId }, updates);
      await this.auditWrite(
        qr.manager,
        actor,
        AuditAction.UPDATE,
        id,
        this.auditSnapshot(visitRequest),
        {
          ...this.auditSnapshot({ ...visitRequest, ...updates } as VisitRequest),
          // El motivo es texto libre: se audita su longitud, no su contenido.
          cancelReasonLength: validated.cancelReason.length,
        },
      );
      return this.enrichVisitRequest({ ...visitRequest, ...updates } as VisitRequest, qr.manager);
    });
  }

  async rejectVisitRequest(
    id: string,
    input: RejectVisitRequestInput,
    actor: JwtPayload,
    permissions: WfmActorPermissions,
  ): Promise<VisitRequestResponse & { rejectReason?: string | undefined }> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = RejectVisitRequestSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await lockLinkedEvent(qr.manager, tenantId, id);
      const visitRequest = await qr.manager.findOne(VisitRequest, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!visitRequest) {
        throw new NotFoundException('Visit request not found');
      }

      this.ensureActorCanAccessVisitRequest(permissions, visitRequest);

      if (visitRequest.status === VisitRequestStatus.REJECTED) {
        return this.enrichVisitRequest(
          { ...visitRequest, rejectReason: visitRequest.cancelReason ?? undefined },
          qr.manager,
        );
      }

      this.assertPendingVisitRequest(visitRequest, 'rechazar');

      const updates: Partial<VisitRequest> = {
        status: VisitRequestStatus.REJECTED,
        cancelReason: validated.rejectReason,
        cancelledAt: new Date(),
        cancelledByUserId: actor.sub,
      };

      await this.cancelParkedVisit(
        qr.manager,
        tenantId,
        visitRequest,
        'Solicitud de visita rechazada desde pendientes',
        actor,
      );
      await qr.manager.update(VisitRequest, { id, tenantId }, updates);
      await this.auditWrite(
        qr.manager,
        actor,
        AuditAction.UPDATE,
        id,
        this.auditSnapshot(visitRequest),
        {
          ...this.auditSnapshot({ ...visitRequest, ...updates } as VisitRequest),
          // El motivo es texto libre: se audita su longitud, no su contenido.
          cancelReasonLength: validated.rejectReason.length,
        },
      );
      return this.enrichVisitRequest(
        {
          ...visitRequest,
          ...updates,
          rejectReason: validated.rejectReason,
        } as VisitRequest & { rejectReason: string },
        qr.manager,
      );
    });
  }

  /** Estado de la solicitud sin datos del suscriptor ni texto libre, para la auditoría. */
  private auditSnapshot(visitRequest: VisitRequest): Record<string, unknown> {
    return {
      status: visitRequest.status,
      originContext: visitRequest.originContext,
      workType: visitRequest.workType,
      priority: visitRequest.priority,
      organizationSiteId: visitRequest.organizationSiteId ?? null,
    };
  }

  /** Auditoría dentro de la transacción de la escritura: si falla, la escritura se revierte. */
  private auditWrite(
    manager: EntityManager,
    actor: JwtPayload,
    action: AuditAction,
    entityId: string,
    oldValue: Record<string, unknown> | null,
    newValue: Record<string, unknown>,
  ): Promise<void> {
    return this.auditService.logWithin(
      { action, entityType: 'VisitRequest', entityId, userId: actor.sub, oldValue, newValue },
      manager,
    );
  }

  /**
   * B-06: con `wfm.visit_requests.manage` de empresa se opera cualquier sede; sin ella, el perfil
   * de sede debe cubrir la sede actual y la nueva (una solicitud o un destino sin sede exige
   * empresa). La sede nueva debe existir y estar activa en el tenant. `undefined` = sin cambio.
   */
  private async assertContextSiteScope(
    actor: JwtPayload,
    tenantPermissions: WfmActorPermissions,
    currentSiteId: string | null,
    requestedSiteId: string | null | undefined,
  ): Promise<void> {
    const nextSiteId = requestedSiteId === undefined ? currentSiteId : requestedSiteId;
    if (!tenantPermissions?.includes(AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE)) {
      for (const siteId of new Set([currentSiteId, nextSiteId])) {
        const decision = siteId
          ? await this.sitePermissionScope.evaluateSite({
              actorId: actor.sub,
              siteId,
              permissionKey: AccessPermissionKey.WFM_VISIT_REQUESTS_MANAGE,
            })
          : null;
        if (decision !== 'ALLOWED') {
          throw new ForbiddenException(
            'Sin el permiso wfm.visit_requests.manage sobre la sede actual y la nueva de la solicitud',
          );
        }
      }
    }
    if (nextSiteId && nextSiteId !== currentSiteId) {
      const site = await this.organizationSiteReadPort.findReferenceById(nextSiteId);
      if (!site?.isActive) {
        throw new BadRequestException('La sede indicada no existe o no está activa.');
      }
    }
  }

  private async enrichVisitRequest<T extends VisitRequest>(
    visitRequest: T,
    manager: EntityManager,
  ): Promise<T & { customerDisplayName: string | null }> {
    const normalizedVisitRequest = this.normalizeVisitRequestStatus(visitRequest);
    const customerDisplayName = await this.resolveCustomerDisplayName(
      normalizedVisitRequest,
      manager,
    );
    return { ...normalizedVisitRequest, customerDisplayName };
  }

  /**
   * Enriquecimiento batch de visit requests con display names del CRM.
   *
   * Resuelve todos los expedienteId en una sola consulta usando el EntityManager
   * pasado por parámetro (sin abrir nuevas conexiones a la pool). Evita el deadlock
   * N+1 que ocurría cuando cada fila resolvía su nombre por separado.
   */
  private async enrichVisitRequests<T extends VisitRequest>(
    visitRequests: T[],
    manager: EntityManager,
  ): Promise<Array<T & { customerDisplayName: string | null }>> {
    const crmIds: string[] = [];
    const idIndexMap = new Map<number, string>(); // index -> expedienteId

    let index = 0;
    for (const vr of visitRequests) {
      if (vr.originContext === WorkOrderSourceContext.CRM) {
        const expedienteId = this.resolveCrmExpedienteId(vr);
        if (expedienteId) {
          crmIds.push(expedienteId);
          idIndexMap.set(index, expedienteId);
        }
      }
      index++;
    }

    const displayNameMap =
      crmIds.length > 0
        ? await this.expedienteNames.findDisplayNamesByIds(manager, crmIds)
        : new Map<string, string | null>();

    return visitRequests.map((vr, i) => {
      const normalized = this.normalizeVisitRequestStatus(vr);
      const expedienteId = idIndexMap.get(i);
      const customerDisplayName = expedienteId ? (displayNameMap.get(expedienteId) ?? null) : null;
      return { ...normalized, customerDisplayName };
    });
  }

  private async resolveCustomerDisplayName(
    visitRequest: VisitRequest,
    manager: EntityManager,
  ): Promise<string | null> {
    if (visitRequest.originContext !== WorkOrderSourceContext.CRM) {
      return null;
    }

    const expedienteId = this.resolveCrmExpedienteId(visitRequest);
    if (expedienteId) {
      const names = await this.expedienteNames.findDisplayNamesByIds(manager, [expedienteId]);
      return names.get(expedienteId) ?? null;
    }

    const opportunityCode = this.resolveCrmOpportunityCode(visitRequest.originLabel);
    if (!opportunityCode) {
      return null;
    }

    return this.expedienteNames.findDisplayNameByShortCode(manager, opportunityCode);
  }

  private async assertEligibleOperationalCandidates(candidateUserIds: string[]): Promise<void> {
    const eligibleAssignees = await this.loadSchedulableAssignees();
    const eligibleUserIds = new Set(eligibleAssignees.map((user) => user.id));
    const invalidCandidateUserIds = candidateUserIds.filter(
      (userId) => !eligibleUserIds.has(userId),
    );

    if (invalidCandidateUserIds.length > 0) {
      throw new BadRequestException(
        `Los candidatos seleccionados deben ser personas activas y agendables del tenant: ${invalidCandidateUserIds.join(', ')}.`,
      );
    }
  }

  private async assertEligibleOperationalAssignee(
    manager: EntityManager,
    assignedUserId: string,
  ): Promise<void> {
    await assertSchedulableAssignee(this.usersService, manager, assignedUserId);
  }

  private async loadSchedulableAssignees(): Promise<TenantUserSummary[]> {
    const schedulableUsers: TenantUserSummary[] = [];
    let cursor: string | undefined;

    do {
      const params: Parameters<UsersService['findAll']>[0] = {
        limit: 100,
        status: UserStatus.ACTIVE,
      };
      if (cursor) {
        params.cursor = cursor;
      }

      const result = await this.usersService.findAll(params);

      schedulableUsers.push(...result.data.filter((user) => this.isSchedulableAssignee(user)));
      cursor = result.meta.nextCursor ?? undefined;
    } while (cursor);

    return schedulableUsers;
  }

  private isSchedulableAssignee(
    user: Pick<TenantUserSummary, 'status' | 'role' | 'deletedAt'>,
  ): boolean {
    return isSchedulableAssignee(user);
  }

  /** En minúsculas, como PostgreSQL devuelve un `uuid`: `originRef` es texto libre. */
  private resolveCrmExpedienteId(visitRequest: VisitRequest): string | null {
    const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (visitRequest.expedienteId && idPattern.test(visitRequest.expedienteId)) {
      return visitRequest.expedienteId.toLowerCase();
    }

    const originId = originExpedienteId(visitRequest);
    return originId && idPattern.test(originId) ? originId : null;
  }

  private resolveCrmOpportunityCode(originLabel: string | null): string | null {
    const match = originLabel?.trim().match(/^Oportunidad\s+([A-Za-z0-9-]+)/i);
    return match?.[1] ? match[1].toUpperCase() : null;
  }

  /** Sin `wfm.dispatch.read` de empresa, solo se crean solicitudes de origen CRM (D-1, SR8-02). */
  private ensureActorCanUseOrigin(
    tenantPermissions: WfmActorPermissions,
    originContext: WorkOrderSourceContext,
  ): void {
    if (originContext !== WorkOrderSourceContext.CRM && !seesAllDispatch(tenantPermissions)) {
      throw new ForbiddenException(CRM_ONLY_MESSAGE);
    }
  }

  /** Sin `wfm.dispatch.read`, solo se operan solicitudes de origen CRM (D-1). */
  private ensureActorCanAccessVisitRequest(
    permissions: WfmActorPermissions,
    visitRequest: VisitRequest,
  ): void {
    if (
      visitRequest.originContext !== WorkOrderSourceContext.CRM &&
      !seesAllDispatch(permissions)
    ) {
      throw new ForbiddenException(CRM_ONLY_MESSAGE);
    }
  }

  private async findActiveDuplicateByOrigin(
    manager: EntityManager,
    tenantId: string,
    originContext: WorkOrderSourceContext,
    originRef: string | null,
    workType: CreateVisitRequestInput['workType'],
  ): Promise<VisitRequest | null> {
    // F3.4: originRef sin origen o vacío tras trim no es comparable
    const normalizedRef = originRef?.trim();
    if (!normalizedRef) {
      return null;
    }

    return (
      manager
        .createQueryBuilder(VisitRequest, 'vr')
        .where('vr.tenant_id = :tenantId', { tenantId })
        .andWhere('vr.origin_context = :originContext', { originContext })
        // F3.4: comparar con origen normalizado
        .andWhere('TRIM(vr.origin_ref) = :originRef', { originRef: normalizedRef })
        .andWhere('vr.work_type = :workType', { workType })
        .andWhere('vr.deleted_at IS NULL')
        .andWhere('vr.status NOT IN (:...terminalStatuses)', {
          terminalStatuses: Array.from(TERMINAL_VISIT_REQUEST_STATUSES),
        })
        .orderBy('vr.created_at', 'DESC')
        .getOne()
    );
  }

  /**
   * ADR-076 D2 — detecta trabajo de campo ya agendado para la misma unidad de origen.
   * Cubre VR en SCHEDULED con ScheduleEvent no terminal, y (CRM) eventos activos por expediente.
   */
  private async findActiveScheduleWorkByOrigin(
    manager: EntityManager,
    tenantId: string,
    originContext: WorkOrderSourceContext,
    originRef: string | null,
    workType: CreateVisitRequestInput['workType'],
    expedienteId?: string | null,
  ): Promise<ActiveScheduleWorkHit | null> {
    const normalizedRef = originRef?.trim();
    if (!normalizedRef) {
      return null;
    }

    const scheduledVisitRequest = await manager
      .createQueryBuilder(VisitRequest, 'vr')
      .where('vr.tenant_id = :tenantId', { tenantId })
      .andWhere('vr.origin_context = :originContext', { originContext })
      .andWhere('TRIM(vr.origin_ref) = :originRef', { originRef: normalizedRef })
      .andWhere('vr.work_type = :workType', { workType })
      .andWhere('vr.deleted_at IS NULL')
      .andWhere('vr.status = :status', { status: VisitRequestStatus.SCHEDULED })
      .andWhere('vr.schedule_event_id IS NOT NULL')
      .orderBy('vr.created_at', 'DESC')
      .getOne();

    if (scheduledVisitRequest?.scheduleEventId) {
      const linkedEvent = await manager.findOne(ScheduleEvent, {
        where: { id: scheduledVisitRequest.scheduleEventId, tenantId },
      });

      if (
        linkedEvent &&
        linkedEvent.deletedAt == null &&
        !TERMINAL_SCHEDULE_EVENT_STATUSES.has(linkedEvent.status)
      ) {
        return {
          visitRequestId: scheduledVisitRequest.id,
          scheduleEventId: linkedEvent.id,
        };
      }
    }

    if (originContext === WorkOrderSourceContext.CRM) {
      const expedienteLookupId =
        expedienteId?.trim() || (UUID_V4_PATTERN.test(normalizedRef) ? normalizedRef : null);

      if (expedienteLookupId) {
        const activeEvent = await manager
          .createQueryBuilder(ScheduleEvent, 'se')
          .withDeleted()
          .where('se.tenant_id = :tenantId', { tenantId })
          .andWhere('se.expediente_id = :expedienteId', {
            expedienteId: expedienteLookupId,
          })
          .andWhere('se.type = :workType', { workType })
          // En pendientes (ADR-076 D7) está borrada, pero su orden sigue abierta.
          .andWhere(
            `(se.deleted_at IS NULL OR (se.status = :parkedStatus AND EXISTS (
               SELECT 1 FROM visit_requests parked
                WHERE parked.schedule_event_id = se.id
                  AND parked.tenant_id = se.tenant_id
                  AND parked.deleted_at IS NULL
                  AND parked.status IN (:...pendingStatuses))))`,
            {
              parkedStatus: ScheduleEventStatus.SCHEDULED,
              pendingStatuses: [...PENDING_VISIT_REQUEST_STATUSES],
            },
          )
          .andWhere('se.status NOT IN (:...terminalStatuses)', {
            terminalStatuses: Array.from(TERMINAL_SCHEDULE_EVENT_STATUSES),
          })
          .orderBy('se.created_at', 'DESC')
          .getOne();

        if (activeEvent) {
          const linkedVisitRequest = await manager.findOne(VisitRequest, {
            where: {
              tenantId,
              scheduleEventId: activeEvent.id,
            },
          });

          return {
            visitRequestId: linkedVisitRequest?.id ?? null,
            scheduleEventId: activeEvent.id,
          };
        }
      }
    }

    return null;
  }

  private isActiveOriginUniqueViolation(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
      return false;
    }

    const candidate = error as { code?: string; constraint?: string; driverError?: unknown };
    const driverError = candidate.driverError as { code?: string; constraint?: string } | undefined;

    return (
      (candidate.code === '23505' || driverError?.code === '23505') &&
      (candidate.constraint === VISIT_REQUEST_ACTIVE_ORIGIN_UNIQUE ||
        driverError?.constraint === VISIT_REQUEST_ACTIVE_ORIGIN_UNIQUE)
    );
  }

  private deriveStatusFromContext(
    input: VisitRequestSchedulingContext,
    currentStatus?: VisitRequestStatus,
  ): VisitRequestStatus {
    const hasAddress = Boolean(input.address && input.address.trim().length > 0);
    const hasMunicipality = Boolean(input.municipality && input.municipality.trim().length > 0);

    if (hasAddress && hasMunicipality) {
      return VisitRequestStatus.READY_TO_SCHEDULE;
    }

    if (!hasAddress && !hasMunicipality) {
      return VisitRequestStatus.NEEDS_CONTEXT;
    }

    return VisitRequestStatus.NEEDS_CONTEXT;
  }

  /**
   * Proyección de lectura para READY_TO_SCHEDULE / NEEDS_CONTEXT (contexto incompleto).
   * No degrada REQUIRES_RESCHEDULE ni otros estados persistidos (ADR-077 D3).
   */
  private getEffectiveVisitRequestStatus(
    visitRequest: Pick<VisitRequest, 'status' | 'address' | 'municipality'>,
  ): VisitRequestStatus {
    if (
      visitRequest.status === VisitRequestStatus.READY_TO_SCHEDULE ||
      visitRequest.status === VisitRequestStatus.NEEDS_CONTEXT
    ) {
      return this.deriveStatusFromContext(visitRequest, visitRequest.status);
    }

    return visitRequest.status;
  }

  /**
   * Agendabilidad separada de la proyección de status (ADR-077 D3).
   * REQUIRES_RESCHEDULE es agendable sin degradarse a READY_TO_SCHEDULE.
   */
  private isSchedulableVisitRequestStatus(
    visitRequest: Pick<VisitRequest, 'status' | 'address' | 'municipality'>,
  ): boolean {
    if (visitRequest.status === VisitRequestStatus.REQUIRES_RESCHEDULE) {
      return true;
    }

    return (
      this.getEffectiveVisitRequestStatus(visitRequest) === VisitRequestStatus.READY_TO_SCHEDULE
    );
  }

  private normalizeVisitRequestStatus<T extends VisitRequest>(visitRequest: T): T {
    const effectiveStatus = this.getEffectiveVisitRequestStatus(visitRequest);

    if (effectiveStatus === visitRequest.status) {
      return visitRequest;
    }

    return {
      ...visitRequest,
      status: effectiveStatus,
    } as T;
  }

  /**
   * SQL de filtro para READY_TO_SCHEDULE / NEEDS_CONTEXT por contexto.
   * No convierte REQUIRES_RESCHEDULE → READY_TO_SCHEDULE (ADR-077 D3).
   */
  private buildEffectiveStatusSql(alias: string): string {
    return `CASE
      WHEN ${alias}.status IN ('${VisitRequestStatus.READY_TO_SCHEDULE}', '${VisitRequestStatus.NEEDS_CONTEXT}')
      THEN CASE
        WHEN NULLIF(TRIM(${alias}.address), '') IS NOT NULL
         AND NULLIF(TRIM(${alias}.municipality), '') IS NOT NULL
        THEN '${VisitRequestStatus.READY_TO_SCHEDULE}'::visit_request_status
        ELSE '${VisitRequestStatus.NEEDS_CONTEXT}'::visit_request_status
      END
      ELSE ${alias}.status
    END`;
  }

  private buildStatusReconciliationSql(alias: string): string {
    return `CASE
      WHEN NULLIF(TRIM(${alias}.address), '') IS NOT NULL
       AND NULLIF(TRIM(${alias}.municipality), '') IS NOT NULL
      THEN '${VisitRequestStatus.READY_TO_SCHEDULE}'::visit_request_status
      ELSE '${VisitRequestStatus.NEEDS_CONTEXT}'::visit_request_status
    END`;
  }

  private async reconcileOpenVisitRequestStatuses(
    manager: EntityManager,
    tenantId: string,
  ): Promise<void> {
    const nextStatusSql = this.buildStatusReconciliationSql('vr');

    await manager.query(
      `UPDATE visit_requests vr
       SET status = ${nextStatusSql},
           updated_at = NOW()
       WHERE vr.tenant_id = $1
         AND vr.deleted_at IS NULL
         AND vr.status IN ('${VisitRequestStatus.READY_TO_SCHEDULE}'::visit_request_status, '${VisitRequestStatus.NEEDS_CONTEXT}'::visit_request_status)
         AND vr.status IS DISTINCT FROM ${nextStatusSql}`,
      [tenantId],
    );
  }

  private applyVisitRequestStatusFilter(
    qb: ReturnType<EntityManager['createQueryBuilder']>,
    status: VisitRequestStatus,
  ): void {
    if (
      status === VisitRequestStatus.READY_TO_SCHEDULE ||
      status === VisitRequestStatus.NEEDS_CONTEXT
    ) {
      qb.andWhere(`${this.buildEffectiveStatusSql('vr')} = :status`, { status });
      return;
    }

    qb.andWhere('vr.status = :status', { status });
  }

  private applyFilterOptionsStatusScope(
    qb: ReturnType<EntityManager['createQueryBuilder']>,
    includeScheduled: boolean,
  ): void {
    const excludedStatuses = includeScheduled
      ? [VisitRequestStatus.CANCELLED, VisitRequestStatus.REJECTED, VisitRequestStatus.EXPIRED]
      : Array.from(TERMINAL_VISIT_REQUEST_STATUSES);

    qb.andWhere('vr.status NOT IN (:...excludedStatuses)', { excludedStatuses });
  }

  private applyMunicipalityFilter(
    qb: ReturnType<EntityManager['createQueryBuilder']>,
    municipality: string,
  ): void {
    if (municipality === VISIT_REQUEST_MISSING_FILTER_VALUE) {
      qb.andWhere("(vr.municipality IS NULL OR TRIM(vr.municipality) = '')");
      return;
    }

    qb.andWhere('vr.municipality ILIKE :municipality', {
      municipality: `%${municipality}%`,
    });
  }

  private applySectorFilter(
    qb: ReturnType<EntityManager['createQueryBuilder']>,
    sector: string,
  ): void {
    if (sector === VISIT_REQUEST_MISSING_FILTER_VALUE) {
      qb.andWhere("(vr.sector IS NULL OR TRIM(vr.sector) = '')");
      return;
    }

    qb.andWhere('vr.sector ILIKE :sector', { sector: `%${sector}%` });
  }

  private toFilterOption(row: RawFilterOptionRow, municipality?: string): VisitRequestFilterOption {
    const isMissing = row.value === VISIT_REQUEST_MISSING_FILTER_VALUE;
    const option: VisitRequestFilterOption = {
      value: row.value,
      label: isMissing ? 'Sin dato' : row.value,
      count: Number(row.count),
    };

    if (municipality) {
      option.municipality = municipality;
    }

    return option;
  }

  private resolveSearchHorizonWindow(
    searchHorizonDays?: number,
    timezone = 'UTC',
  ): { windowStartAt: string; windowEndAt: string } | null {
    if (!searchHorizonDays) {
      return null;
    }

    const now = new Date();
    const currentLocalDate = getLocalDateString(now, timezone);

    if (!currentLocalDate) {
      return null;
    }

    const end = zonedInstant(
      addCivilDays(currentLocalDate, searchHorizonDays - 1),
      '23:59:59.999',
      timezone,
    );

    return {
      windowStartAt: now.toISOString(),
      windowEndAt: end.toISOString(),
    };
  }
}

type RawFilterOptionRow = {
  value: string;
  count: string | number;
  municipality?: string;
};
