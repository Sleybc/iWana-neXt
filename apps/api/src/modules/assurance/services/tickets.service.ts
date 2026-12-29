import { randomUUID } from 'crypto';
import { canonicalTitularId } from '../../crm/ports/canonical-titular-id';
import { ticketReferenceMatches } from '../privacy/ticket-scope';
import {
  storedTicketReferences,
  ticketTitularReferences,
} from '../privacy/ticket-titular-references';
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
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { subscriberTicketLinkPredicate } from './subscriber-ticket-link.predicate';
import {
  Brackets,
  DataSource,
  EntityManager,
  In,
  QueryFailedError,
  type QueryRunner,
  type SelectQueryBuilder,
} from 'typeorm';
import {
  SupportTicket,
  TenantContext,
  TicketSlaPolicy,
  TicketWorkOrderLink,
  runInTenantSchema,
  summarizeErrorForLog,
} from '@iwana/db';
import { clampPage } from '../../../common/pagination/clamp-page';
import { applySort } from '../../../common/pagination/apply-sort';
import { buildPageMeta } from '../../../common/pagination/build-page-meta';
import {
  TicketFieldDecision,
  SlaBreachStatus,
  TicketPriority,
  TicketQueue,
  TicketRequesterType,
  TicketSource,
  TicketStatus,
  TicketSubjectType,
  TicketTimelineEventType,
  TicketType,
  AccessPermissionKey,
  type ExecutionOrderLookupResponse,
  type LinkExecutionOrderResponse,
  type TicketDetailExtension,
  type TicketExecutionOrder,
  type TicketListItemExtension,
  type TicketPartyRef,
  type LinkExecutionOrderBody,
  LinkExecutionOrderBodySchema,
} from '@iwana/shared';
import {
  AssignTicketInput,
  AssignTicketSchema,
  CorrectPqrReceivedAtInput,
  CorrectPqrReceivedAtSchema,
  CreateTicketInput,
  CreateTicketSchema,
  FindOrCreateInstallationTicketDto,
  LinkWorkOrderInput,
  LinkWorkOrderSchema,
  ListTicketsQueryInput,
  ListTicketsQuerySchema,
  ListTicketsResponseDto,
  RequestFieldServiceInput,
  RequestFieldServiceSchema,
  TransitionTicketInput,
  TransitionTicketSchema,
  UpdateTicketInput,
  UpdateTicketSchema,
} from '../dto';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { AssuranceFieldServicePort } from '../ports/assurance-field-service.port';
import { FieldServiceWorkPort } from '../ports/field-service-work.port';
import { AssuranceAssigneeNamesPort } from '../ports/assurance-assignee-names.port';
import { PqrService } from './pqr.service';
import { PqrCunService } from './pqr-cun.service';
import { PqrDeadlineShortenService } from './pqr-deadline-shorten.service';
import { PqrBusinessDaysReadPort } from '../../organization/ports/pqr-business-days-read.port';
import {
  escapeLikePattern,
  LIKE_ESCAPE_CLAUSE,
  SLA_BREACH_CASE_SQL,
  WORK_QUEUE_PREDICATE_SQL,
} from './ticket-list-sql';
import { AT_RISK_THRESHOLD_RATIO, type PqrBusinessCalendar, SlaService } from './sla.service';
import { TimelineService } from './timeline.service';
import {
  CrmSubscriberReadPort,
  type CrmTicketPartyLookup,
  type CrmTicketPartySnapshot,
} from '../../crm/ports/crm-subscriber-read.port';
import {
  EXECUTION_ORDER_READ_PORT,
  type ExecutionOrderReadPort,
  type TicketExecutionOrderSummary,
} from '../../tasks/ports/execution-order-read.port';
import type { ReadAccessScope } from '../../access-control/decorators/read-scope-permissions.decorator';
import {
  allowedTicketTransitions,
  isValidTicketTransition,
  needsPqrCompletionCheck,
  requiresPqrCompletion,
  assertTicketScope,
  assertTicketWritable,
} from './ticket-transitions';

/**
 * Quien puede leer el nombre de la parte CRM (D-6). Suscriptor y contrato piden `list` o `read`; con
 * `read_assigned` solo cuando el ticket se ve con alcance «asignados» (el suscriptor que le toca).
 * Expediente pide `crm.expedientes.list` o `read` (ola 5: NOC solo lista).
 */
function canReadCrmParty(
  permissions: ReadonlySet<string>,
  type: CrmTicketPartyLookup['type'],
  scope: ReadAccessScope,
): boolean {
  if (type === 'EXPEDIENTE') {
    return (
      permissions.has(AccessPermissionKey.CRM_EXPEDIENTES_LIST) ||
      permissions.has(AccessPermissionKey.CRM_EXPEDIENTES_READ)
    );
  }
  return (
    permissions.has(AccessPermissionKey.CRM_SUBSCRIBERS_LIST) ||
    permissions.has(AccessPermissionKey.CRM_SUBSCRIBERS_READ) ||
    (scope !== 'ALL' && permissions.has(AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED))
  );
}

/** SR4-03: la orden vinculada se ve con `read` o `read_assigned` (antes, solo `read`). */
function canReadExecutionOrders(permissions: ReadonlySet<string>): boolean {
  return (
    permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ) ||
    permissions.has(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED)
  );
}

function crmPartyType(type: string | null | undefined): CrmTicketPartyLookup['type'] | null {
  return type === 'SUBSCRIBER' || type === 'CONTRACT' || type === 'EXPEDIENTE' ? type : null;
}

function toExecutionOrderView(order: TicketExecutionOrderSummary): TicketExecutionOrder {
  return {
    id: order.id,
    number: order.executionOrderNumber,
    status: order.status,
    result: order.result,
    closedAt: order.closedAt,
  };
}

export type TicketDetailView = SupportTicket & TicketDetailExtension;

const PRIORITY_RANK_SQL = `CASE st.priority
  WHEN '${TicketPriority.CRITICAL}' THEN 0
  WHEN '${TicketPriority.URGENT}' THEN 1
  WHEN '${TicketPriority.HIGH}' THEN 2
  WHEN '${TicketPriority.NORMAL}' THEN 3
  WHEN '${TicketPriority.LOW}' THEN 4
  ELSE 5 END`;

/** Resuelto, cerrado o cancelado: fuera de «abiertos» (spec MOD05 Soporte §5.2, D1). */
const LIST_CLOSED_STATUSES_SQL = [
  TicketStatus.RESOLVED,
  TicketStatus.CLOSED,
  TicketStatus.CANCELLED,
]
  .map((status) => `'${status}'`)
  .join(', ');

/**
 * Orden por urgencia (spec MOD05 Soporte §5.1, §16 B-3), espejo de `compareTickets` del portal.
 * Abiertos: vencido → en riesgo → prioridad → plazo pendiente más próximo (sin plazo al final)
 * → más antiguo. Luego resueltos y cerrados, el más reciente primero. `id` desempata para que
 * la paginación sea estable. Solo literales de enums y columnas propias: sin entrada del usuario.
 */
function applyUrgencyOrder(qb: SelectQueryBuilder<SupportTicket>, slaCaseExpr: string): void {
  const isClosed = `(st.status IN (${LIST_CLOSED_STATUSES_SQL}))`;
  qb.addSelect(`CASE WHEN ${isClosed} THEN 1 ELSE 0 END`, 'urgency_closed')
    .addSelect(
      `CASE WHEN ${isClosed} THEN 2 ELSE CASE (${slaCaseExpr})
         WHEN '${SlaBreachStatus.RESOLUTION_BREACHED}' THEN 0
         WHEN '${SlaBreachStatus.FIRST_RESPONSE_BREACHED}' THEN 0
         WHEN '${SlaBreachStatus.AT_RISK}' THEN 1
         ELSE 2 END END`,
      'urgency_deadline_state',
    )
    .addSelect(`CASE WHEN ${isClosed} THEN 5 ELSE ${PRIORITY_RANK_SQL} END`, 'urgency_priority')
    .addSelect(
      `CASE WHEN ${isClosed} THEN NULL ELSE LEAST(
         CASE WHEN st.first_responded_at IS NULL THEN st.sla_first_response_at END,
         CASE WHEN st.closed_at IS NULL THEN st.sla_resolve_by_at END
       ) END`,
      'urgency_deadline',
    )
    .addSelect(`CASE WHEN ${isClosed} THEN NULL ELSE st.created_at END`, 'urgency_opened_at')
    .addSelect(
      `CASE WHEN ${isClosed} THEN COALESCE(st.closed_at, st.resolved_at, st.updated_at) END`,
      'urgency_closed_at',
    )
    .orderBy('urgency_closed', 'ASC')
    .addOrderBy('urgency_deadline_state', 'ASC')
    .addOrderBy('urgency_priority', 'ASC')
    .addOrderBy('urgency_deadline', 'ASC', 'NULLS LAST')
    .addOrderBy('urgency_opened_at', 'ASC')
    .addOrderBy('urgency_closed_at', 'DESC', 'NULLS LAST')
    .addOrderBy('st.id', 'DESC');
}
const TICKET_NUMBER_RETRY_LIMIT = 3;

/**
 * Campos ordenables del recurso SupportTicket.
 * Vacío hasta Ola 2 (creación de índices compuestos).
 * ADR-065 Ola 1.
 */
const SORTABLE_FIELDS: string[] = [];

const INSTALLATION_OPEN_STATUSES = [
  TicketStatus.OPEN,
  TicketStatus.ASSIGNED,
  TicketStatus.IN_PROGRESS,
  TicketStatus.PENDING_INTERNAL,
  TicketStatus.FIELD_SERVICE_REQUESTED,
];

type UniqueConstraintDriverError = {
  code?: string;
  constraint?: string;
};

function isTicketNumberUniqueViolation(
  error: unknown,
): error is QueryFailedError & { driverError: UniqueConstraintDriverError } {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }

  const driverError = error.driverError as UniqueConstraintDriverError;
  return (
    driverError.code === '23505' && driverError.constraint === 'uq_support_tickets_tenant_number'
  );
}

@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly slaService: SlaService,
    private readonly pqrService: PqrService,
    private readonly pqrCunService: PqrCunService,
    private readonly timelineService: TimelineService,
    private readonly fieldServicePort: AssuranceFieldServicePort,
    @Inject(CrmSubscriberReadPort)
    private readonly crmSubscriberReadPort: CrmSubscriberReadPort,
    private readonly pqrBusinessDays: PqrBusinessDaysReadPort,
    private readonly deadlineShorten: PqrDeadlineShortenService,
    @Optional()
    @Inject(FieldServiceWorkPort)
    private readonly fieldServiceWorkPort?: FieldServiceWorkPort,
    @Optional()
    @Inject(EXECUTION_ORDER_READ_PORT)
    private readonly executionOrderReadPort?: ExecutionOrderReadPort,
    @Optional()
    @Inject(AssuranceAssigneeNamesPort)
    private readonly assigneeNamesPort?: AssuranceAssigneeNamesPort,
  ) {}

  private async pqrCalendar(tenantId: string, schemaName: string): Promise<PqrBusinessCalendar> {
    return {
      saturdayIsBusinessDay: await this.pqrBusinessDays.isSaturdayBusinessDay({
        tenantId,
        schemaName,
      }),
    };
  }

  /**
   * Cierra la carrera con un cambio del sábado: el listener no ve una PQR sin commit. Si el sábado
   * se abrió mientras se guardaba, se acorta su plazo aquí; un fallo solo deja registro.
   */
  private async reconcileSaturday(
    ticket: SupportTicket,
    scope: { tenantId: string; schemaName: string },
    used: PqrBusinessCalendar,
  ): Promise<void> {
    if (used.saturdayIsBusinessDay) return;
    try {
      const current = await this.pqrCalendar(scope.tenantId, scope.schemaName);
      if (!current.saturdayIsBusinessDay) return;
      const shortened = await this.deadlineShorten.shortenTicket(
        { ...scope, ticketId: ticket.id },
        current,
      );
      if (shortened) Object.assign(ticket, shortened);
    } catch (error) {
      this.logger.error(
        `[assurance] pqr_saturday_reconcile_failed tenantId=${scope.tenantId} ${summarizeErrorForLog(error)}`,
      );
    }
  }

  async generateTicketNumber(
    manager: Pick<EntityManager, 'createQueryBuilder'>,
    tenantId: string,
  ): Promise<string> {
    const now = new Date();
    const datePart = now.toISOString().slice(0, 10).replace(/-/g, '');
    const prefix = `TK-${datePart}-`;

    const countResult = await manager
      .createQueryBuilder()
      .select('COUNT(*)', 'count')
      .from('support_tickets', 'st')
      .where('st.ticket_number LIKE :prefix', { prefix: `${prefix}%` })
      .andWhere('st.tenant_id = :tenantId', { tenantId })
      .getRawOne<{ count: string }>();

    const seq = (Number.parseInt(countResult?.count ?? '0', 10) + 1).toString().padStart(3, '0');
    return `${prefix}${seq}`;
  }

  async create(input: CreateTicketInput, actor: JwtPayload): Promise<SupportTicket> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CreateTicketSchema.parse(input);
    // Fuera de la transacción: el puerto abre su propia conexión al schema del tenant.
    const pqrCalendar =
      validated.type === TicketType.PQR ? await this.pqrCalendar(tenantId, schemaName) : null;
    // Igual que el calendario: el IO se lee antes de abrir la transacción y bloquear el contador.
    const pqrOperatorCode =
      validated.type === TicketType.PQR ? await this.pqrCunService.operatorCode(tenantId) : null;

    const created = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await this.crmSubscriberReadPort.assertWritableReferences(
        ticketTitularReferences(validated),
        qr,
      );
      const createdAt = new Date();
      const isPqr = validated.type === TicketType.PQR;
      const initialStatus = validated.assignedUserId ? TicketStatus.ASSIGNED : TicketStatus.OPEN;

      let appliedPolicy: TicketSlaPolicy | null = null;
      if (!isPqr) {
        const requested = validated.slaPolicyId
          ? await qr.manager.findOne(TicketSlaPolicy, {
              where: { id: validated.slaPolicyId, tenantId, isActive: true },
            })
          : null;
        appliedPolicy =
          requested ??
          (await this.slaService.findApplicablePolicy(
            qr.manager,
            tenantId,
            validated.type,
            validated.priority ?? TicketPriority.NORMAL,
          ));
      }

      // El plazo legal de la PQR corre desde su presentación, que puede ser anterior al registro.
      const pqrReceivedAt = isPqr
        ? validated.pqrReceivedAt
          ? new Date(validated.pqrReceivedAt)
          : createdAt
        : null;
      const deadlines =
        pqrReceivedAt && pqrCalendar
          ? {
              slaFirstResponseAt: null,
              slaResolveByAt: this.slaService.calculatePqrDeadline(pqrReceivedAt, pqrCalendar),
            }
          : this.slaService.calculateDeadlines(appliedPolicy, createdAt);

      let saved: SupportTicket | null = null;

      for (let attempt = 0; attempt < TICKET_NUMBER_RETRY_LIMIT; attempt += 1) {
        const ticketNumber = await this.generateTicketNumber(qr.manager, tenantId);

        const ticket = qr.manager.create(SupportTicket, {
          tenantId,
          ticketNumber,
          type: validated.type,
          status: initialStatus,
          priority: validated.priority ?? TicketPriority.NORMAL,
          source: validated.source,
          subject: validated.subject,
          description: validated.description ?? null,
          requesterType: validated.requesterType,
          subjectType: validated.subjectType ?? null,
          ...storedTicketReferences(validated),
          assignedUserId: validated.assignedUserId ?? null,
          queueName: validated.queueName ?? null,
          // La PQR no usa reglas y conserva lo recibido.
          slaPolicyId: isPqr ? (validated.slaPolicyId ?? null) : (appliedPolicy?.id ?? null),
          slaFirstResponseAt: deadlines.slaFirstResponseAt,
          slaResolveByAt: deadlines.slaResolveByAt,
          pqrReceivedAt,
          firstRespondedAt: null,
          resolvedAt: null,
          closedAt: null,
          slaBreachStatus: SlaBreachStatus.OK,
          fieldDecision: validated.fieldDecision,
          workOrderId: null,
          createdByUserId: actor.sub,
          createdAt,
        });

        try {
          saved = await qr.manager.save(SupportTicket, ticket);
          break;
        } catch (error) {
          if (!isTicketNumberUniqueViolation(error) || attempt === TICKET_NUMBER_RETRY_LIMIT - 1) {
            if (attempt === TICKET_NUMBER_RETRY_LIMIT - 1 && isTicketNumberUniqueViolation(error)) {
              throw new ConflictException('No fue posible generar un número único para el ticket');
            }
            throw error;
          }
        }
      }

      if (!saved) {
        throw new ConflictException('No fue posible crear el ticket');
      }

      const derivedStatus = this.slaService.deriveBreachStatus(saved);
      if (derivedStatus !== saved.slaBreachStatus) {
        saved.slaBreachStatus = derivedStatus;
        await qr.manager.update(
          SupportTicket,
          { id: saved.id, tenantId },
          { slaBreachStatus: derivedStatus },
        );
      }

      await this.timelineService.recordWithManager(qr.manager, {
        ticketId: saved.id,
        tenantId,
        eventType: TicketTimelineEventType.CREATED,
        payload: { ticketNumber: saved.ticketNumber, type: saved.type },
        actorUserId: actor.sub,
      });

      if (saved.assignedUserId) {
        await this.timelineService.recordWithManager(qr.manager, {
          ticketId: saved.id,
          tenantId,
          eventType: TicketTimelineEventType.ASSIGNED,
          payload: { assignedUserId: saved.assignedUserId },
          actorUserId: actor.sub,
        });
      }

      if (pqrReceivedAt && deadlines.slaResolveByAt) {
        await this.pqrService.createInitialPqrRecord(
          qr.manager,
          saved.id,
          tenantId,
          deadlines.slaResolveByAt,
        );
        await this.timelineService.recordWithManager(qr.manager, {
          ticketId: saved.id,
          tenantId,
          eventType: TicketTimelineEventType.PQR_DEADLINE_SET,
          payload: {
            receivedAt: pqrReceivedAt.toISOString(),
            deadlineAt: deadlines.slaResolveByAt.toISOString(),
            ...(validated.pqrReceivedAtReason ? { reason: validated.pqrReceivedAtReason } : {}),
          },
          actorUserId: actor.sub,
        });
        const cun = await this.pqrCunService.reserve(
          qr.manager,
          tenantId,
          saved.id,
          createdAt,
          pqrOperatorCode,
        );
        saved.pqrCun = cun.cun;
        saved.pqrCunYear = cun.year;
        saved.pqrCunSeq = cun.seq;
      }

      return saved;
    });

    if (pqrCalendar) {
      await this.reconcileSaturday(created, { tenantId, schemaName }, pqrCalendar);
    }
    return created;
  }

  async list(
    query: ListTicketsQueryInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
    requestPermissions: readonly string[] | undefined,
  ): Promise<ListTicketsResponseDto> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = ListTicketsQuerySchema.parse(query);
    const { page, limit } = clampPage(validated.page, validated.limit);
    const permissions = new Set(requestPermissions ?? []);
    const subscriberContractIds = validated.subscriberId
      ? await this.crmSubscriberReadPort.listContractIds(
          tenantId,
          schemaName,
          validated.subscriberId,
        )
      : [];
    const subscriberExpedienteId = validated.subscriberId
      ? await this.crmSubscriberReadPort.findExpedienteId(
          tenantId,
          schemaName,
          validated.subscriberId,
        )
      : null;

    const slaCaseExpr = SLA_BREACH_CASE_SQL;
    const canReadSubscribers = canReadCrmParty(permissions, 'SUBSCRIBER', scope);

    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const qb = qr.manager
        .createQueryBuilder(SupportTicket, 'st')
        .where('st.tenant_id = :tenantId', { tenantId })
        .addSelect(slaCaseExpr, 'sla_breach_status');

      // SR4-06: con alcance «asignados» el filtro `assignedUserId` del query se ignora.
      if (scope !== 'ALL') {
        qb.andWhere('st.assigned_user_id = :actorId', { actorId: actor.sub });
      } else if (validated.assignedUserId) {
        qb.andWhere('st.assigned_user_id = :assignedUserId', {
          assignedUserId: validated.assignedUserId,
        });
      }

      if (validated.status) {
        qb.andWhere('st.status = :status', { status: validated.status });
      }

      if (validated.type) {
        qb.andWhere('st.type = :type', { type: validated.type });
      }

      if (validated.priority) {
        qb.andWhere('st.priority = :priority', { priority: validated.priority });
      }

      if (validated.queueName) {
        qb.andWhere('st.queue_name = :queueName', { queueName: validated.queueName });
      }

      if (validated.requesterRefId) {
        const titularId = canonicalTitularId(validated.requesterRefId);
        qb.andWhere(
          titularId
            ? ticketReferenceMatches('requester_ref_id', ':requesterRefId::text[]', 'st.')
            : 'st.requester_ref_id = :requesterRefId',
          { requesterRefId: titularId ? [titularId] : validated.requesterRefId },
        );
      }

      if (validated.subscriberId) {
        qb.andWhere(
          subscriberTicketLinkPredicate(
            validated.subscriberId,
            subscriberContractIds,
            subscriberExpedienteId,
          ),
        );
      }

      // Bajar filtro slaBreachStatus al WHERE (DEF-4)
      if (validated.slaBreachStatus) {
        qb.andWhere(`(${slaCaseExpr}) = :slaBreachStatus`, {
          slaBreachStatus: validated.slaBreachStatus,
        });
      }

      // Cola de trabajo (spec MOD10 bandeja §3 J): se combina con los filtros sueltos.
      if (validated.workQueue) {
        qb.andWhere(WORK_QUEUE_PREDICATE_SQL[validated.workQueue], {
          workQueueActorId: actor.sub,
        });
      }

      // Búsqueda (§3 K): número o asunto; cliente solo con list, read o read_assigned de suscriptores y sin titulares
      // protegidos (los filtra el puerto CRM con la regla del detalle).
      if (validated.search) {
        const requesterIds = canReadSubscribers
          ? await this.crmSubscriberReadPort.findTicketRequesterIdsByName(validated.search, qr)
          : [];
        qb.andWhere(
          new Brackets((searchQuery) => {
            searchQuery
              .where(`st.ticket_number ILIKE :searchPattern ${LIKE_ESCAPE_CLAUSE}`)
              .orWhere(`st.subject ILIKE :searchPattern ${LIKE_ESCAPE_CLAUSE}`);
            if (requesterIds.length > 0) {
              searchQuery.orWhere(
                '(st.requester_type = :searchRequesterType AND st.requester_ref_id IN (:...searchRequesterIds))',
                {
                  searchRequesterType: TicketRequesterType.SUBSCRIBER,
                  searchRequesterIds: requesterIds,
                },
              );
            }
          }),
          { searchPattern: `%${escapeLikePattern(validated.search)}%` },
        );
      }

      const totalCount = await qb.getCount();

      // Default primero: TypeORM orderBy() reemplaza el ORDER BY acumulado (O-7(b)).
      if (validated.order === 'urgency') {
        applyUrgencyOrder(qb, slaCaseExpr);
      } else {
        qb.orderBy('st.created_at', 'DESC').addOrderBy('st.id', 'DESC');
      }
      const sortResult = applySort(qb, SORTABLE_FIELDS, validated.sortBy, validated.sortDir);

      const { entities, raw } = await qb
        .skip((page - 1) * limit)
        .take(limit)
        .getRawAndEntities();

      // Merge: el campo derivado sla_breach_status viaja en raw
      const extensions = await this.loadListExtensions(qr, tenantId, entities, permissions, scope);
      const data = entities.map((ticket, idx) => ({
        ...ticket,
        slaBreachStatus: (raw[idx] as Record<string, unknown>)?.sla_breach_status,
        ...extensions(ticket),
      }));

      return { data, total: totalCount, sortResult };
    });

    return {
      data: result.data,
      total: result.total,
      page,
      limit,
      meta: buildPageMeta({
        total: result.total,
        page,
        limit,
        randomAccess: true,
        sortableFields: SORTABLE_FIELDS,
        sortBy: result.sortResult.appliedSortBy ?? undefined,
        sortDir: result.sortResult.appliedSortDir ?? undefined,
      }),
    };
  }

  async getById(id: string, actor: JwtPayload, scope: ReadAccessScope): Promise<SupportTicket> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const ticket = await qr.manager.findOne(SupportTicket, { where: { id, tenantId } });

      if (!ticket) {
        throw new NotFoundException(`Ticket ${id} no encontrado`);
      }

      assertTicketScope(ticket, actor, scope);
      return { ...ticket, slaBreachStatus: this.slaService.deriveBreachStatus(ticket) };
    });
  }

  /**
   * Detalle del ticket con nombres, visita, orden de ejecución y destinos de estado (spec
   * MOD10 2026-11-16 §5, D4 = ejecución). Todas las lecturas ajenas van por puertos públicos y
   * con el manager de esta transacción: una conexión por petición. Visita y orden solo con el
   * permiso de lectura de su módulo, como el listado (CA-12): sin él, ni se consultan.
   */
  async getDetail(
    id: string,
    actor: JwtPayload,
    scope: ReadAccessScope,
    requestPermissions: readonly string[] | undefined,
  ): Promise<TicketDetailView> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    // D-7: los permisos del request; sin ellos, ninguno.
    const permissions = new Set(requestPermissions ?? []);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const ticket = await qr.manager.findOne(SupportTicket, { where: { id, tenantId } });
      if (!ticket) {
        throw new NotFoundException(`Ticket ${id} no encontrado`);
      }
      assertTicketScope(ticket, actor, scope);

      const { requester, relatedTo } = (
        await this.resolvePartiesForTickets([ticket], qr, permissions, true, scope)
      ).get(ticket.id)!;

      const canReadVisits = permissions.has(AccessPermissionKey.WFM_SCHEDULE_READ);
      const canReadOrders = canReadExecutionOrders(permissions);

      const activeVisit =
        this.fieldServiceWorkPort && canReadVisits
          ? await this.fieldServiceWorkPort.findActiveForTicket(qr.manager, tenantId, id)
          : null;

      const orders =
        this.executionOrderReadPort && canReadOrders
          ? await this.executionOrderReadPort.findLatestForTicketWithManager(
              qr.manager,
              tenantId,
              id,
            )
          : null;

      const pqrRecordComplete = needsPqrCompletionCheck(ticket.type, ticket.status)
        ? await this.pqrService.isPqrRecordComplete(qr.manager, id, tenantId)
        : true;

      return {
        ...ticket,
        slaBreachStatus: this.slaService.deriveBreachStatus(ticket),
        requester,
        relatedTo,
        activeVisit: activeVisit
          ? {
              id: activeVisit.id,
              status: activeVisit.status,
              windowKind: activeVisit.windowKind,
              windowStartAt: activeVisit.windowStartAt,
              windowEndAt: activeVisit.windowEndAt,
              scheduleEventId: activeVisit.scheduleEventId,
            }
          : null,
        executionOrder: orders ? toExecutionOrderView(orders.latest) : null,
        executionOrderCount: canReadOrders ? (orders?.count ?? 0) : null,
        allowedTransitions: allowedTicketTransitions(ticket, actor, permissions, pqrRecordComplete),
      };
    });
  }

  /**
   * Búsqueda exacta de una orden de ejecución por número (bloque L). 404 si no existe o
   * está anulada. Sin datos del cliente. Además de `assurance.tickets.manage` (controlador)
   * exige `operations.execution_orders.read` o `read_assigned` con los permisos efectivos, para cubrir perfiles
   * personalizados (S-2): sin él, 403 sin consultar.
   */
  async lookupExecutionOrder(
    executionOrderNumber: string,
    ticketId: string | undefined,
    requestPermissions: readonly string[] | undefined,
  ): Promise<ExecutionOrderLookupResponse> {
    const permissions = new Set(requestPermissions ?? []);
    if (!canReadExecutionOrders(permissions)) {
      throw new ForbiddenException({
        code: 'EXECUTION_ORDERS_READ_REQUIRED',
        message: 'No tienes permiso para consultar órdenes de trabajo.',
      });
    }
    const order = await this.requireExecutionOrderReadPort().findByNumber(executionOrderNumber);
    if (!order || order.isAnnulled) {
      throw new NotFoundException({
        code: 'EXECUTION_ORDER_NOT_FOUND',
        message: 'No hay una orden de trabajo con ese número.',
      });
    }
    return {
      ...toExecutionOrderView(order),
      linkedTicket: !order.ticketId ? 'NONE' : order.ticketId === ticketId ? 'THIS' : 'OTHER',
    };
  }

  /**
   * Vínculo manual ticket → orden de ejecución (D4). MOD11 escribe `ticket_id`; el historial
   * del ticket registra `WORK_ORDER_LINKED` con `executionOrderId`. `work_order_id` no cambia.
   */
  async linkExecutionOrder(
    id: string,
    input: LinkExecutionOrderBody,
    actor: JwtPayload,
  ): Promise<LinkExecutionOrderResponse> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = LinkExecutionOrderBodySchema.parse(input);
    const port = this.requireExecutionOrderReadPort();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const ticket = await this.lockTicket(qr, id, tenantId, actor, 'ALL');
      assertTicketWritable(ticket);
      await this.crmSubscriberReadPort.assertWritableReferences(
        ticketTitularReferences(ticket),
        qr,
      );

      const { order, outcome } = await port.linkTicketWithManager(qr.manager, tenantId, {
        executionOrderId: validated.executionOrderId,
        ticketId: id,
        actorUserId: actor.sub,
      });

      if (outcome === 'LINKED') {
        await this.timelineService.recordWithManager(qr.manager, {
          ticketId: id,
          tenantId,
          eventType: TicketTimelineEventType.WORK_ORDER_LINKED,
          payload: {
            executionOrderId: order.id,
            executionOrderNumber: order.executionOrderNumber,
            notes: validated.notes ?? null,
          },
          actorUserId: actor.sub,
        });
      }

      return { ...toExecutionOrderView(order), outcome };
    });
  }

  private requireExecutionOrderReadPort(): ExecutionOrderReadPort {
    if (!this.executionOrderReadPort) {
      throw new ServiceUnavailableException({
        code: 'EXECUTION_ORDERS_UNAVAILABLE',
        message: 'Las órdenes de trabajo no están disponibles.',
      });
    }
    return this.executionOrderReadPort;
  }

  /**
   * Campos del listado (spec MOD05 pestaña Soporte §16 B-1, B-2): nombre del responsable,
   * visita activa y orden de ejecución, en lote (una consulta por puerto y página) y con el
   * manager de esta transacción. Visita y orden solo con el permiso de lectura de su módulo.
   */
  private async loadListExtensions(
    qr: QueryRunner,
    tenantId: string,
    tickets: readonly SupportTicket[],
    permissions: ReadonlySet<string>,
    scope: ReadAccessScope,
  ): Promise<(ticket: SupportTicket) => TicketListItemExtension> {
    const ticketIds = tickets.map((ticket) => ticket.id);
    const assigneeIds = tickets
      .map((ticket) => ticket.assignedUserId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    const canReadVisits = permissions.has(AccessPermissionKey.WFM_SCHEDULE_READ);
    const canReadOrders = canReadExecutionOrders(permissions);
    const empty = new Map<string, never>();
    const manager = qr.manager;

    const names =
      this.assigneeNamesPort && assigneeIds.length > 0
        ? await this.assigneeNamesPort.findDisplayNames(manager, tenantId, assigneeIds)
        : empty;
    const visits =
      this.fieldServiceWorkPort && canReadVisits && ticketIds.length > 0
        ? await this.fieldServiceWorkPort.findActiveForTickets(manager, tenantId, ticketIds)
        : empty;
    const orders =
      this.executionOrderReadPort && canReadOrders && ticketIds.length > 0
        ? await this.executionOrderReadPort.findLatestForTicketsWithManager(
            manager,
            tenantId,
            ticketIds,
          )
        : empty;
    const parties =
      tickets.length > 0
        ? await this.resolvePartiesForTickets(tickets, qr, permissions, false, scope)
        : new Map<string, { requester: TicketPartyRef }>();

    return (ticket) => {
      const visit = visits.get(ticket.id);
      const order = orders.get(ticket.id);
      return {
        assignedUserDisplayName: ticket.assignedUserId
          ? (names.get(ticket.assignedUserId) ?? null)
          : null,
        activeVisit: visit
          ? {
              id: visit.id,
              status: visit.status,
              windowKind: visit.windowKind,
              windowStartAt: visit.windowStartAt,
              windowEndAt: visit.windowEndAt,
              scheduleEventId: visit.scheduleEventId,
            }
          : null,
        executionOrder: order ? toExecutionOrderView(order) : null,
        requesterDisplayName: parties.get(ticket.id)?.requester.displayName ?? null,
      };
    };
  }

  /**
   * Nombres del solicitante y del relacionado (R4), del detalle y del listado (spec MOD10 bandeja
   * §3 L), en lote: una lectura CRM por llamada. El nombre sale nulo sin permiso de lectura CRM
   * del tipo, con titular protegido, con referencia no resoluble o si CRM falla. La lectura CRM
   * corre en un SAVEPOINT: un error no aborta la transacción del llamante.
   */
  private async resolvePartiesForTickets(
    tickets: readonly SupportTicket[],
    qr: QueryRunner,
    permissions: ReadonlySet<string>,
    includeRelated: boolean,
    scope: ReadAccessScope,
  ): Promise<Map<string, { requester: TicketPartyRef; relatedTo: TicketPartyRef | null }>> {
    type Slot = { type: string; refId: string | null };
    const slotsOf = (ticket: SupportTicket): [Slot, Slot | null] => [
      { type: ticket.requesterType as string, refId: ticket.requesterRefId ?? null },
      includeRelated && ticket.subjectType
        ? { type: ticket.subjectType as string, refId: ticket.subjectRefId ?? null }
        : null,
    ];

    const lookups: CrmTicketPartyLookup[] = [];
    const seen = new Set<string>();
    for (const ticket of tickets) {
      for (const slot of slotsOf(ticket)) {
        if (!slot) continue;
        const crmType = crmPartyType(slot.type);
        const key = `${crmType}:${slot.refId}`;
        if (
          crmType &&
          slot.refId &&
          canReadCrmParty(permissions, crmType, scope) &&
          !seen.has(key)
        ) {
          seen.add(key);
          lookups.push({ type: crmType, id: slot.refId });
        }
      }
    }

    let resolved: CrmTicketPartySnapshot[] | null = [];
    if (lookups.length > 0) {
      await qr.query('SAVEPOINT ticket_detail_parties');
      try {
        resolved = await this.crmSubscriberReadPort.resolveTicketParties(lookups, qr);
        await qr.query('RELEASE SAVEPOINT ticket_detail_parties');
      } catch (error) {
        await qr.query('ROLLBACK TO SAVEPOINT ticket_detail_parties');
        resolved = null;
        // Solo clase y sqlstate: ni mensaje, ni nombre, ni referencia del titular (S-7).
        this.logger.warn(
          `Nombres ${tickets.length === 1 ? `del ticket ${tickets[0]!.id}` : `de ${tickets.length} tickets`} no verificados (fail-closed): ${summarizeErrorForLog(error)}`,
        );
      }
    }

    const toRef = (slot: Slot): TicketPartyRef => {
      const base = { type: slot.type as TicketPartyRef['type'], refId: slot.refId };
      const crmType = crmPartyType(slot.type);
      if (!crmType) {
        return { ...base, displayName: null, nameState: 'NOT_APPLICABLE', profile: null };
      }
      if (!slot.refId) {
        return { ...base, displayName: null, nameState: 'NOT_FOUND', profile: null };
      }
      if (!canReadCrmParty(permissions, crmType, scope)) {
        return { ...base, displayName: null, nameState: 'NOT_PERMITTED', profile: null };
      }
      if (resolved === null) {
        return { ...base, displayName: null, nameState: 'UNAVAILABLE', profile: null };
      }
      const match = resolved.find((item) => item.type === crmType && item.id === slot.refId);
      if (!match) {
        return { ...base, displayName: null, nameState: 'UNAVAILABLE', profile: null };
      }
      return {
        ...base,
        displayName: match.state === 'AVAILABLE' ? match.displayName : null,
        nameState: match.state,
        profile: match.profile,
      };
    };

    return new Map(
      tickets.map((ticket) => {
        const [requesterSlot, relatedSlot] = slotsOf(ticket);
        return [
          ticket.id,
          { requester: toRef(requesterSlot), relatedTo: relatedSlot ? toRef(relatedSlot) : null },
        ];
      }),
    );
  }

  async update(
    id: string,
    input: UpdateTicketInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<SupportTicket> {
    return this._update(id, input, actor, scope);
  }

  private async _update(
    id: string,
    input: UpdateTicketInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
    assignmentNote?: string | null,
  ): Promise<SupportTicket> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = UpdateTicketSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Bloqueo de fila: un cierre concurrente espera o se ve aquí ya confirmado.
      const ticket = await this.lockTicket(qr, id, tenantId, actor, scope);

      assertTicketWritable(ticket);

      // Titular anterior y nuevo en una sola llamada: reenlazar no puede apuntar a uno suprimido.
      const titularReferences = ticketTitularReferences(ticket);
      const linked = {
        requesterType: ticket.requesterType,
        requesterRefId:
          validated.requesterRefId !== undefined ? validated.requesterRefId : ticket.requesterRefId,
        subjectType:
          validated.subjectType !== undefined ? validated.subjectType : ticket.subjectType,
        subjectRefId:
          validated.subjectRefId !== undefined ? validated.subjectRefId : ticket.subjectRefId,
      };
      if (
        validated.requesterRefId !== undefined ||
        validated.subjectType !== undefined ||
        validated.subjectRefId !== undefined
      ) {
        titularReferences.push(...ticketTitularReferences(linked));
      }
      await this.crmSubscriberReadPort.assertWritableReferences(titularReferences, qr);

      const updates: Partial<SupportTicket> = {};
      const stored = storedTicketReferences(linked);
      if (validated.subject !== undefined) updates.subject = validated.subject;
      if (validated.description !== undefined) updates.description = validated.description;
      if (validated.priority !== undefined) updates.priority = validated.priority;
      if (validated.source !== undefined) updates.source = validated.source;
      if (validated.requesterRefId !== undefined) updates.requesterRefId = stored.requesterRefId;
      if (validated.subjectType !== undefined) updates.subjectType = validated.subjectType;
      if (validated.subjectType !== undefined || validated.subjectRefId !== undefined)
        updates.subjectRefId = stored.subjectRefId;
      if (validated.assignedUserId !== undefined) updates.assignedUserId = validated.assignedUserId;
      if (validated.queueName !== undefined) updates.queueName = validated.queueName;
      if (validated.fieldDecision !== undefined) updates.fieldDecision = validated.fieldDecision;

      if (validated.priority !== undefined && ticket.type !== TicketType.PQR) {
        const policy = await this.slaService.findApplicablePolicy(
          qr.manager,
          tenantId,
          ticket.type,
          validated.priority,
        );
        const deadlines = this.slaService.calculateDeadlines(policy, ticket.createdAt);
        updates.slaPolicyId = policy?.id ?? null;
        updates.slaFirstResponseAt = deadlines.slaFirstResponseAt;
        updates.slaResolveByAt = deadlines.slaResolveByAt;
      }

      const nextTicket = Object.assign(new SupportTicket(), ticket, updates);
      updates.slaBreachStatus = this.slaService.deriveBreachStatus(nextTicket);

      await qr.manager.update(SupportTicket, { id, tenantId }, updates);

      if (
        validated.assignedUserId !== undefined &&
        validated.assignedUserId !== ticket.assignedUserId
      ) {
        await this.timelineService.recordWithManager(qr.manager, {
          ticketId: id,
          tenantId,
          eventType: ticket.assignedUserId
            ? TicketTimelineEventType.REASSIGNED
            : TicketTimelineEventType.ASSIGNED,
          payload: {
            previousAssignedUserId: ticket.assignedUserId,
            assignedUserId: validated.assignedUserId,
            ...(assignmentNote ? { note: assignmentNote } : {}),
          },
          actorUserId: actor.sub,
        });
      }

      if (validated.priority !== undefined && validated.priority !== ticket.priority) {
        await this.timelineService.recordWithManager(qr.manager, {
          ticketId: id,
          tenantId,
          eventType: TicketTimelineEventType.PRIORITY_CHANGED,
          payload: { previousPriority: ticket.priority, priority: validated.priority },
          actorUserId: actor.sub,
        });
      }

      return qr.manager.findOneByOrFail(SupportTicket, { id, tenantId });
    });
  }

  /**
   * Corrige la fecha de presentación de una PQR abierta y recalcula su plazo legal en el ticket y
   * en el registro `INITIAL_RESPONSE`, en la misma transacción (spec 2026-11-29 §3.2.2). La
   * justificación va solo al historial.
   */
  async correctPqrReceivedAt(
    id: string,
    input: CorrectPqrReceivedAtInput,
    actor: JwtPayload,
  ): Promise<SupportTicket> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = CorrectPqrReceivedAtSchema.parse(input);
    const calendar = await this.pqrCalendar(tenantId, schemaName);

    const corrected = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const ticket = await qr.manager.findOne(SupportTicket, {
        where: { id, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ticket) {
        throw new NotFoundException('Ticket no encontrado');
      }
      if (ticket.type !== TicketType.PQR) {
        throw new BadRequestException('Solo una PQR tiene fecha de presentación.');
      }
      assertTicketWritable(ticket);

      const receivedAt = new Date(validated.receivedAt);
      // Una presentación posterior al registro alargaría el plazo legal: no se admite.
      if (receivedAt.getTime() > ticket.createdAt.getTime()) {
        throw new BadRequestException(
          'La fecha de presentación no puede ser posterior al registro.',
        );
      }
      const currentReceivedAt = ticket.pqrReceivedAt ?? ticket.createdAt;
      if (receivedAt.getTime() === currentReceivedAt.getTime()) {
        throw new BadRequestException('Es la fecha que ya tiene la PQR.');
      }
      const deadlineAt = this.slaService.calculatePqrDeadline(receivedAt, calendar);
      const updates: Partial<SupportTicket> = {
        pqrReceivedAt: receivedAt,
        slaResolveByAt: deadlineAt,
      };
      updates.slaBreachStatus = this.slaService.deriveBreachStatus(
        Object.assign(new SupportTicket(), ticket, updates),
      );

      await qr.manager.update(SupportTicket, { id, tenantId }, updates);
      await this.pqrService.moveInitialDeadline(qr.manager, id, tenantId, deadlineAt);
      await this.timelineService.recordWithManager(qr.manager, {
        ticketId: id,
        tenantId,
        eventType: TicketTimelineEventType.PQR_DEADLINE_SET,
        payload: {
          previousReceivedAt: currentReceivedAt.toISOString(),
          previousDeadlineAt: ticket.slaResolveByAt?.toISOString() ?? null,
          receivedAt: receivedAt.toISOString(),
          deadlineAt: deadlineAt.toISOString(),
          reason: validated.reason,
        },
        actorUserId: actor.sub,
      });

      return qr.manager.findOneByOrFail(SupportTicket, { id, tenantId });
    });

    await this.reconcileSaturday(corrected, { tenantId, schemaName }, calendar);
    return corrected;
  }

  async assign(id: string, input: AssignTicketInput, actor: JwtPayload): Promise<SupportTicket> {
    const validated = AssignTicketSchema.parse(input);

    return this._update(
      id,
      {
        assignedUserId: validated.assignedUserId,
        queueName: validated.queueName,
      },
      actor,
      'ALL',
      validated.note,
    );
  }

  async transitionStatus(
    id: string,
    input: TransitionTicketInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<SupportTicket> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = TransitionTicketSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Bloqueo de fila: una corrección de la fecha de presentación concurrente espera y el estado
      // de plazo se deriva con el plazo vigente.
      const ticket = await this.lockTicket(qr, id, tenantId, actor, scope);

      if (!isValidTicketTransition(ticket.status, validated.status)) {
        throw new BadRequestException(
          `Transición inválida: ${ticket.status} -> ${validated.status}`,
        );
      }

      // D-BT-7 (ampliada): el cambio de estado queda abierto con titular suprimido, con o sin nota.

      const now = new Date();

      // Resolver una PQR completa su registro abierto con la nota (exigida por el esquema).
      // Si no había ninguno abierto (reapertura), debe existir uno ya completo.
      const resolvesPqr =
        ticket.type === TicketType.PQR && validated.status === TicketStatus.RESOLVED;
      const completedRecords = resolvesPqr
        ? await this.pqrService.completeOpenRecord(qr.manager, id, tenantId, {
            resolvedAt: now,
            notes: validated.notes ?? '',
          })
        : 0;

      // Verificar completitud regulatoria PQR antes de CLOSED (y de RESOLVED sin registro abierto)
      if (
        (requiresPqrCompletion(ticket.type, validated.status) ||
          (resolvesPqr && completedRecords === 0)) &&
        !(await this.pqrService.isPqrRecordComplete(qr.manager, id, tenantId))
      ) {
        throw new BadRequestException(
          'No se puede cerrar un ticket PQR sin completar el registro regulatorio',
        );
      }
      const updates: Partial<SupportTicket> = { status: validated.status };

      if (
        !ticket.firstRespondedAt &&
        [
          TicketStatus.IN_PROGRESS,
          TicketStatus.PENDING_CUSTOMER,
          TicketStatus.PENDING_INTERNAL,
          TicketStatus.RESOLVED,
        ].includes(validated.status)
      ) {
        updates.firstRespondedAt = now;
      }

      if (validated.status === TicketStatus.RESOLVED) {
        updates.resolvedAt = now;
      }

      if (validated.status === TicketStatus.CLOSED) {
        updates.closedAt = now;
      }

      const nextTicket = Object.assign(new SupportTicket(), ticket, updates);
      updates.slaBreachStatus = this.slaService.deriveBreachStatus(nextTicket);

      await qr.manager.update(SupportTicket, { id, tenantId }, updates);

      // F4.2: Si el ticket se resuelve o cierra sin que se haya ejecutado
      // la visita de campo, cancelar la visita activa asociada (V8).
      if (
        (validated.status === TicketStatus.RESOLVED || validated.status === TicketStatus.CLOSED) &&
        this.fieldServiceWorkPort
      ) {
        await this.fieldServiceWorkPort.cancelActiveForTicket(
          qr.manager,
          tenantId,
          id,
          'Ticket resuelto por canal remoto',
          actor.sub,
        );
      }

      await this.timelineService.recordWithManager(qr.manager, {
        ticketId: id,
        tenantId,
        eventType:
          validated.status === TicketStatus.CLOSED
            ? TicketTimelineEventType.CLOSED
            : TicketTimelineEventType.STATUS_CHANGED,
        payload: {
          from: ticket.status,
          to: validated.status,
          notes: validated.notes ?? null,
        },
        actorUserId: actor.sub,
      });

      return qr.manager.findOneByOrFail(SupportTicket, { id, tenantId });
    });
  }

  async requestFieldService(
    id: string,
    input: RequestFieldServiceInput,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<SupportTicket> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = RequestFieldServiceSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const ticket = await this.lockTicket(qr, id, tenantId, actor, scope);
      assertTicketWritable(ticket);

      await this.crmSubscriberReadPort.assertWritableReferences(
        ticketTitularReferences(ticket),
        qr,
      );

      if (![TicketStatus.IN_PROGRESS, TicketStatus.PENDING_INTERNAL].includes(ticket.status)) {
        throw new BadRequestException(
          'Solo se puede solicitar trabajo de campo desde IN_PROGRESS o PENDING_INTERNAL',
        );
      }

      const link = qr.manager.create(TicketWorkOrderLink, {
        // Id propio: viaja en el job para que el worker lea estas notas (sec-eng C-1).
        id: randomUUID(),
        ticketId: id,
        tenantId,
        workOrderId: null,
        requestedAt: new Date(),
        requestedByUserId: actor.sub,
        notes: validated.notes ?? null,
      });
      await qr.manager.save(TicketWorkOrderLink, link);

      const updates: Partial<SupportTicket> = {
        status: TicketStatus.FIELD_SERVICE_REQUESTED,
        fieldDecision: TicketFieldDecision.FIELD_SERVICE_REQUIRED,
      };

      if (!ticket.firstRespondedAt) {
        updates.firstRespondedAt = new Date();
      }

      const nextTicket = Object.assign(new SupportTicket(), ticket, updates);
      updates.slaBreachStatus = this.slaService.deriveBreachStatus(nextTicket);

      await qr.manager.update(SupportTicket, { id, tenantId }, updates);

      await this.timelineService.recordWithManager(qr.manager, {
        ticketId: id,
        tenantId,
        eventType: TicketTimelineEventType.FIELD_SERVICE_REQUESTED,
        payload: { notes: validated.notes ?? null },
        actorUserId: actor.sub,
      });

      // Solo ids (sec-eng C-1): el worker lee asunto y notas del schema tenant.
      await this.fieldServicePort.requestFieldService({
        ticketId: id,
        linkId: link.id,
        tenantId,
        schemaName,
        requestedByUserId: actor.sub,
      });

      return qr.manager.findOneByOrFail(SupportTicket, { id, tenantId });
    });
  }

  async linkWorkOrder(
    id: string,
    input: LinkWorkOrderInput,
    actor: JwtPayload,
  ): Promise<SupportTicket> {
    const { tenantId, schemaName } = TenantContext.getOrThrow();
    const validated = LinkWorkOrderSchema.parse(input);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const ticket = await this.lockTicket(qr, id, tenantId, actor, 'ALL');
      assertTicketWritable(ticket);

      await this.crmSubscriberReadPort.assertWritableReferences(
        ticketTitularReferences(ticket),
        qr,
      );

      const link = qr.manager.create(TicketWorkOrderLink, {
        ticketId: id,
        tenantId,
        workOrderId: validated.workOrderId,
        requestedAt: new Date(),
        requestedByUserId: actor.sub,
        notes: validated.notes ?? null,
      });
      await qr.manager.save(TicketWorkOrderLink, link);

      await qr.manager.update(
        SupportTicket,
        { id, tenantId },
        {
          workOrderId: validated.workOrderId,
          fieldDecision: TicketFieldDecision.FIELD_SERVICE_REQUIRED,
        },
      );

      await this.timelineService.recordWithManager(qr.manager, {
        ticketId: id,
        tenantId,
        eventType: TicketTimelineEventType.WORK_ORDER_LINKED,
        payload: { workOrderId: validated.workOrderId, notes: validated.notes ?? null },
        actorUserId: actor.sub,
      });

      return qr.manager.findOneByOrFail(SupportTicket, { id, tenantId });
    });
  }

  /**
   * Carga el ticket con bloqueo de fila. Con alcance «asignados» comprueba la propiedad antes de
   * bloquear (SR4-06: ningún bloqueo ni escritura antes del alcance) y de nuevo con la fila ya
   * bloqueada, por si se reasignó entre las dos lecturas.
   */
  private async lockTicket(
    qr: QueryRunner,
    id: string,
    tenantId: string,
    actor: JwtPayload,
    scope: ReadAccessScope,
  ): Promise<SupportTicket> {
    if (scope !== 'ALL') {
      const probe = await qr.manager.findOne(SupportTicket, { where: { id, tenantId } });
      if (!probe) throw new NotFoundException(`Ticket ${id} no encontrado`);
      assertTicketScope(probe, actor, scope);
    }
    const ticket = await qr.manager.findOne(SupportTicket, {
      where: { id, tenantId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!ticket) throw new NotFoundException(`Ticket ${id} no encontrado`);
    assertTicketScope(ticket, actor, scope);
    return ticket;
  }

  /**
   * Busca un ticket de instalación abierto para el expediente dado.
   * Si no existe, crea uno nuevo de tipo OPERATIONAL_TASK con cola OPERATIONS.
   * Diseñado para ser idempotente: múltiples llamadas con el mismo expedienteId
   * retornan el mismo ticket mientras haya uno en estado abierto.
   */
  async findOrCreateInstallationTicket(
    dto: FindOrCreateInstallationTicketDto,
    actorUserId: string,
  ): Promise<{ ticket: SupportTicket; created: boolean }> {
    const ctx = TenantContext.getOrThrow();
    const expedienteId = canonicalTitularId(dto.expedienteId) ?? dto.expedienteId;

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const existing = await qr.manager.findOne(SupportTicket, {
        where: {
          type: TicketType.OPERATIONAL_TASK,
          subjectType: TicketSubjectType.EXPEDIENTE,
          subjectRefId: expedienteId,
          status: In(INSTALLATION_OPEN_STATUSES),
        },
        order: { createdAt: 'DESC' },
      });

      if (existing) {
        return { ticket: existing, created: false };
      }

      await this.crmSubscriberReadPort.assertWritableReferences(
        [{ type: 'EXPEDIENTE', id: dto.expedienteId }],
        qr,
      );
      const ticketNumber = await this.generateTicketNumber(qr.manager, ctx.tenantId);

      const ticket = qr.manager.create(SupportTicket, {
        tenantId: ctx.tenantId,
        ticketNumber,
        type: TicketType.OPERATIONAL_TASK,
        subjectType: TicketSubjectType.EXPEDIENTE,
        subjectRefId: expedienteId,
        queueName: TicketQueue.OPERATIONS,
        requesterType: TicketRequesterType.INTERNAL_USER,
        status: TicketStatus.OPEN,
        priority: TicketPriority.NORMAL,
        source: TicketSource.INTERNAL,
        subject: `Instalación — ${dto.expedienteFullName}`.slice(0, 200),
        // Sin el identificador del expediente: no se puede leer y ya está en «Relacionado con».
        description: 'Ticket creado automáticamente al programar la visita de instalación.',
        createdByUserId: actorUserId,
      });

      const saved = await qr.manager.save(SupportTicket, ticket);
      return { ticket: saved, created: true };
    });
  }
}
