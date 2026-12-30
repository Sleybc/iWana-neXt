import { IPqrRetentionReadPort } from './ports/pqr-retention-read.port';
import { lockPartyAuthorizations } from '../authorizations/lock-party-authorizations';
import { IBillingStandingReadPort } from './ports/billing-standing-read.port';
import { ConservationDutyService } from '../retention/conservation-duty.service';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Optional,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  addColombiaBusinessDays,
  AuditAction,
  AccessPermissionKey,
  AssignRequestTitular,
  CreateDataSubjectRequest,
  DocumentTypeParty,
  ErasureBlocker,
  ErasureCategory,
  ErasurePreview,
  ListDataSubjectRequestsQuery,
  PrivacyMark,
  RequestKind,
  RequestLegalBasis,
  RequestRight,
  RequestStatus,
  RequestSummary,
  RequestTaskKind,
  RequesterKind,
  ResponseChannel,
  IdentityVerificationMethod,
  DataSubjectRequestDetail,
  VerifyIdentityRequest,
  completeRequestTaskOperatorSchema,
  completeRequestTaskSchema,
} from '@iwana/shared';
import { TenantContext } from '@iwana/db';
import { DataSource, EntityManager } from 'typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { normalizeDocumentNumber } from '@iwana/shared';
import { hmacPii, resolvePiiHashKey } from '../../../common/crypto/pii-hash-key.util';
import {
  decryptAes256Gcm,
  encryptAes256Gcm,
  loadPiiAesGcmKeyPair,
} from '../../../common/crypto/aes-gcm.util';
import { AuditService } from '../../audit/audit.service';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { MediaService } from '../../media/media.service';
import { MediaUsage } from '@iwana/db';
import { IContractImpersonationPort } from '../ports/contract-impersonation.port';
import {
  isTitularNumberReconciled,
  IPersonalDataErasurePort,
  type PersonalDataErasurePlan,
  type TitularDocument,
  type TitularPartyDocument,
} from '../ports/personal-data-erasure.port';
import { withPrivacyTenant, bogotaCivilDate } from '../ports/privacy-tenant-query';
import {
  erasureActiveAccount,
  erasureCandidatesChanged,
  erasureConfirmationRequired,
  erasureIdentityRequired,
  erasureNotApplicable,
  erasureTooManyCandidates,
  erasureUnreconciledTitular,
  requestDocumentMismatch,
  requestTitularDuplicated,
  requestTitularMismatch,
  requestTitularRequired,
  requestTitularReviewRequired,
} from './erasure-errors';
import {
  calculateDesistAt,
  calculateExtendedUntil,
  calculateImpersonationComplaintDueAt,
  calculateInitialDueAt,
  calculateRequestTaskDueAt,
  civilDateAtBogotaNoon,
  isWithinBusinessDeadline,
  nextRequestStatus,
  requestTransitionAllowed,
  RequestAction,
} from './requests-domain';
import { IContractStandingReadPort } from './ports/contract-standing-read.port';
import { ITitularPartyReadPort, type TitularPartyMatch } from './ports/titular-party-read.port';

type DbRow = Record<string, unknown>;
type RequestEventDto = {
  id: string;
  fromStatus: RequestStatus | null;
  toStatus: RequestStatus;
  reason: string | null;
  occurredAt: string;
};
type RequestTaskDto = {
  id: string;
  kind: RequestTaskKind;
  dueAt: string;
  doneAt: string | null;
  doneBy: string | null;
  note: string | null;
};
type RequestPublicDto = {
  id: string;
  partyId: string | null;
  requesterKind: RequesterKind;
  kind: RequestKind;
  right: RequestRight;
  purpose: NonNullable<CreateDataSubjectRequest['purpose']> | null;
  status: RequestStatus;
  receivedAt: string;
  completeAt: string | null;
  dueAt: string;
  impersonationComplaintDueAt: string | null;
  suspendedContractIds: string[];
  extendedUntil: string | null;
  infoRequiredAt: string | null;
  desistAt: string | null;
  responseText: string | null;
  responseChannel: ResponseChannel | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  transferredTo: string | null;
  legalBasis: RequestLegalBasis | null;
  transferDueAt: string;
  transferredLate: boolean | null;
  erasedAt: string | null;
  erasureCategories: ErasureCategory[];
};
type RequestDetailDto = DataSubjectRequestDetail;
type RequestCreateResponse = {
  request: RequestPublicDto & {
    requesterName: string;
    requesterDocumentType: DocumentTypeParty;
    requesterDocument: string;
    requesterContact: string;
    requesterEvidenceMediaId: string | null;
    identityVerificationMethod: IdentityVerificationMethod | null;
    identityVerifiedAt: string | null;
    identityVerifiedBy: string | null;
  };
  suspendedContractIds: string[];
  tasks: RequestTaskDto[];
};

const OPEN_STATUSES: RequestStatus[] = ['RADICADA', 'INCOMPLETA', 'EN_TRAMITE', 'PRORROGADA'];

function stringValue(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  throw new Error('La base de datos devolvió un valor inválido.');
}

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return stringValue(value);
}

function dateOnly(value: unknown): string {
  return stringValue(value).slice(0, 10);
}

function toTask(row: DbRow): RequestTaskDto {
  return {
    id: stringValue(row['id']),
    kind: row['kind'] as RequestTaskKind,
    dueAt: dateOnly(row['due_at']),
    doneAt: row['done_at'] ? stringValue(row['done_at']) : null,
    doneBy: nullableString(row['done_by']),
    note: nullableString(row['note']),
  };
}

function toEvent(row: DbRow): RequestEventDto {
  return {
    id: stringValue(row['id']),
    fromStatus: (row['from_status'] as RequestStatus | null) ?? null,
    toStatus: row['to_status'] as RequestStatus,
    reason: nullableString(row['reason']),
    occurredAt: stringValue(row['occurred_at']),
  };
}

function toPublicRequest(row: DbRow): RequestPublicDto {
  const receivedAt = stringValue(row['received_at']);
  const categories = row['erasure_categories'];
  const erasureCategories = (Array.isArray(categories) ? categories : []) as ErasureCategory[];
  return {
    id: stringValue(row['id']),
    partyId: nullableString(row['party_id']),
    requesterKind: row['requester_kind'] as RequesterKind,
    kind: row['kind'] as RequestKind,
    right: row['right'] as RequestRight,
    purpose: (row['purpose'] as CreateDataSubjectRequest['purpose']) ?? null,
    status: row['status'] as RequestStatus,
    receivedAt: stringValue(row['received_at']),
    completeAt: nullableString(row['complete_at']),
    dueAt: dateOnly(row['due_at']),
    impersonationComplaintDueAt: row['impersonation_complaint_due_at']
      ? dateOnly(row['impersonation_complaint_due_at'])
      : null,
    suspendedContractIds: Array.isArray(row['suspended_contract_ids'])
      ? (row['suspended_contract_ids'] as string[])
      : [],
    extendedUntil: row['extended_until'] ? dateOnly(row['extended_until']) : null,
    infoRequiredAt: nullableString(row['info_required_at']),
    desistAt: row['desist_at'] ? dateOnly(row['desist_at']) : null,
    responseText: nullableString(row['response_text']),
    responseChannel: nullableString(row['response_channel']) as ResponseChannel | null,
    resolvedAt: nullableString(row['resolved_at']),
    resolvedBy: nullableString(row['resolved_by']),
    transferredTo: nullableString(row['transferred_to']),
    legalBasis: nullableString(row['legal_basis']) as RequestLegalBasis | null,
    transferDueAt: transferDueAtFor(receivedAt),
    transferredLate: null,
    erasedAt: nullableString(row['erased_at']),
    erasureCategories,
  };
}

/** Plazo de traslado: radicación + 2 días hábiles colombianos (R11, sin columna). */
function transferDueAtFor(receivedAt: string): string {
  return addColombiaBusinessDays(bogotaCivilDate(new Date(receivedAt)), 2);
}

/** Tardío si la fecha civil de Bogotá del traslado supera el plazo; null si no hay traslado. */
function transferredLateFor(transferDueAt: string, trasladadaAt: string | null): boolean | null {
  if (!trasladadaAt) return null;
  return bogotaCivilDate(new Date(trasladadaAt)) > transferDueAt;
}

/** Las fichas que se pueden asignar: las vigentes del documento o, si no hay, las borradas. */
function assignableParties(matches: TitularPartyMatch[]): TitularPartyMatch[] {
  const sameType = matches.filter((match) => match.sameType);
  const current = sameType.filter((match) => match.state === 'CURRENT');
  return current.length > 0 ? current : sameType.filter((match) => match.state === 'DELETED');
}

@Injectable()
export class PrivacyRequestsService {
  private readonly encryptionKey: Buffer;
  private readonly previousEncryptionKeys: Buffer[];
  private readonly hashKey: Buffer;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    configService: ConfigService,
    private readonly auditService: AuditService,
    private readonly impersonationPort: IContractImpersonationPort,
    private readonly standingPort: IContractStandingReadPort,
    private readonly mediaService: MediaService,
    private readonly effectivePermissionsService?: EffectivePermissionsService,
    private readonly erasurePort?: IPersonalDataErasurePort,
    private readonly billingStandingPort?: IBillingStandingReadPort,
    @Optional() private readonly pqrRetentionPort?: IPqrRetentionReadPort,
    @Optional() conservationDutyService?: ConservationDutyService,
    private readonly titularPartyPort?: ITitularPartyReadPort,
  ) {
    const keys = loadPiiAesGcmKeyPair(configService);
    this.encryptionKey = keys.activeKey;
    this.previousEncryptionKeys = keys.previousKey;
    this.hashKey = resolvePiiHashKey(configService);
    // Evaluación compartida H-EXP: en Nest la inyecta el módulo; fuera de él
    // (specs existentes) se construye con los mismos puertos ya recibidos.
    this.duty =
      conservationDutyService ??
      new ConservationDutyService(standingPort, billingStandingPort, pqrRetentionPort);
  }

  private readonly duty: ConservationDutyService;

  async create(input: CreateDataSubjectRequest, actorId: string): Promise<RequestCreateResponse> {
    const { schemaName } = TenantContext.getOrThrow();
    const requestId = randomUUID();
    const receivedAt = input.receivedAt ?? bogotaCivilDate(new Date());
    const receivedTimestamp = civilDateAtBogotaNoon(receivedAt);
    const now = new Date();
    const document = normalizeDocumentNumber(input.requesterDocumentType, input.requesterDocument);
    if (!document) throw new BadRequestException('El documento no tiene un formato válido.');

    const requesterNameEncrypted = this.encryptField(input.requesterName, 'nombre');
    const requesterDocumentEncrypted = this.encryptField(document, 'documento');
    const requesterContactEncrypted = this.encryptField(input.requesterContact, 'contacto');
    const requesterDocumentHmac = hmacPii(document, this.hashKey);
    const identityVerificationMethod = input.identityVerificationMethod ?? null;
    const identityVerified = identityVerificationMethod !== null;

    if (input.requesterEvidenceMediaId) {
      const asset = await this.mediaService.findOne(input.requesterEvidenceMediaId, schemaName);
      if (asset.usage !== MediaUsage.PRIVACY_EVIDENCE) {
        throw new BadRequestException('El archivo indicado no es una evidencia de privacidad.');
      }
    }
    if (
      input.kind === 'SUPLANTACION' &&
      (!input.partyId || !identityVerificationMethod || !input.disputedContractIds?.length)
    ) {
      throw new UnprocessableEntityException(
        'La suplantación requiere titular, verificación de identidad y contratos impugnados.',
      );
    }
    if (input.kind !== 'SUPLANTACION' && input.disputedContractIds?.length) {
      throw new UnprocessableEntityException(
        'Los contratos impugnados solo aplican a una solicitud de suplantación.',
      );
    }

    const result = await withPrivacyTenant(this.dataSource, async (manager) => {
      const dueAt = calculateInitialDueAt(input.kind, receivedAt, null);
      let suspendedContractIds: string[] = [];
      let complaintDueAt: string | null = null;
      const party =
        input.partyId && input.requesterKind === 'TITULAR'
          ? await this.requireErasurePort().titularDocument(input.partyId, { manager })
          : null;
      const documentMismatch = Boolean(
        party?.hmac && !party.anonymized && party.hmac !== requesterDocumentHmac,
      );
      if (documentMismatch && !input.documentMismatchConfirmed) throw requestDocumentMismatch();
      if (input.kind === 'SUPLANTACION') {
        complaintDueAt = calculateImpersonationComplaintDueAt(receivedAt);
        const suspended = await this.impersonationPort.suspendForImpersonation(
          {
            partyId: input.partyId!,
            contractIds: input.disputedContractIds!,
            requestId,
            actorId,
          },
          { manager },
        );
        suspendedContractIds = suspended.suspendedContractIds;
      }

      const rows = (await manager.query(
        `INSERT INTO data_subject_requests
          (id, party_id, requester_document_hmac, requester_name_encrypted,
           requester_document_type, requester_document_encrypted, requester_contact_encrypted,
           requester_evidence_media_id, identity_verification_method, identity_verified_at,
           identity_verified_by, requester_kind, kind, "right", purpose, status, received_at,
           complete_at, due_at, impersonation_complaint_due_at, suspended_contract_ids,
           disputed_contract_ids)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
                 'RADICADA', $16, NULL, $17, $18, $19::uuid[], $20::uuid[])
         RETURNING *`,
        [
          requestId,
          input.partyId ?? null,
          requesterDocumentHmac,
          requesterNameEncrypted,
          input.requesterDocumentType,
          requesterDocumentEncrypted,
          requesterContactEncrypted,
          input.requesterEvidenceMediaId ?? null,
          identityVerificationMethod,
          identityVerified ? now : null,
          identityVerified ? actorId : null,
          input.requesterKind,
          input.kind,
          input.right,
          input.purpose ?? null,
          receivedTimestamp,
          dueAt,
          complaintDueAt,
          suspendedContractIds,
          input.disputedContractIds ?? [],
        ],
      )) as DbRow[];
      const row = rows[0];
      if (!row) throw new Error('No se pudo crear la solicitud.');

      await manager.query(
        `INSERT INTO data_subject_request_events (request_id, from_status, to_status, actor_id, reason)
         VALUES ($1, NULL, 'RADICADA', $2, 'RADICACION')`,
        [requestId, actorId],
      );

      const tasks: RequestTaskDto[] = [];
      if (input.kind === 'SUPLANTACION') {
        await this.appendMark(
          manager,
          input.partyId!,
          'VICTIMA_FALSEDAD_PERSONAL',
          'OPEN',
          requestId,
          actorId,
        );

        const taskKinds: RequestTaskKind[] = [
          'SUSPENDER_COBRO_EXTERNO',
          'ENTREGAR_COPIA_DOCUMENTOS',
          'FORMULAR_DENUNCIA_OPERADOR',
          'COMUNICAR_PLAZO_DENUNCIA',
        ];
        const complaintTaskDueAt = complaintDueAt;
        if (!complaintTaskDueAt) {
          throw new Error('La suplantación debe tener un plazo de denuncia.');
        }
        for (const kind of taskKinds) {
          const taskRows = (await manager.query(
            `INSERT INTO data_subject_request_tasks (request_id, kind, due_at)
             VALUES ($1, $2, $3) RETURNING *`,
            [
              requestId,
              kind,
              calculateRequestTaskDueAt(kind, receivedAt, complaintTaskDueAt, dueAt),
            ],
          )) as DbRow[];
          const task = taskRows[0];
          if (task) tasks.push(toTask(task));
        }

        const updateRows = (await manager.query(
          `UPDATE data_subject_requests SET suspended_contract_ids = $2::uuid[]
           WHERE id = $1 RETURNING *`,
          [requestId, suspendedContractIds],
        )) as DbRow[];
        if (updateRows[0]) Object.assign(row, updateRows[0]);
      }

      return { row, suspendedContractIds, tasks, documentMismatch };
    }).catch(async (error: unknown) => {
      const code =
        error instanceof HttpException && (error.getResponse() as { code?: string }).code;
      if (code === 'PRIVACY_REQUEST_DOCUMENT_MISMATCH') {
        // No hay solicitud: el intento queda en la ficha. Si falla, el usuario recibe igual el aviso.
        await this.auditService
          .log({
            action: AuditAction.UPDATE,
            entityType: 'Party',
            entityId: input.partyId!,
            userId: actorId,
            newValue: { operation: 'REQUEST_FILE_FAILED', code },
          })
          .catch(() => undefined);
      }
      throw error;
    });

    await this.audit(AuditAction.CREATE, requestId, actorId, {
      operation: 'REQUEST_FILED',
      kind: input.kind,
      status: 'RADICADA',
      ...(result.documentMismatch ? { documentMismatchConfirmed: true } : {}),
    });
    return {
      request: {
        ...toPublicRequest(result.row),
        requesterName: input.requesterName,
        requesterDocumentType: input.requesterDocumentType,
        requesterDocument: document,
        requesterContact: input.requesterContact,
        requesterEvidenceMediaId: input.requesterEvidenceMediaId ?? null,
        identityVerificationMethod,
        identityVerifiedAt: identityVerified ? now.toISOString() : null,
        identityVerifiedBy: identityVerified ? actorId : null,
      },
      suspendedContractIds: result.suspendedContractIds,
      tasks: result.tasks,
    };
  }

  async list(query: ListDataSubjectRequestsQuery): Promise<{
    data: RequestSummary[];
    meta: { nextCursor: string | null; total: number; limit: number };
  }> {
    const today = bogotaCivilDate(new Date());
    const baseClauses: string[] = [];
    const parameters: unknown[] = [];
    const addCondition = (sql: (index: number) => string, value: unknown) => {
      parameters.push(value);
      baseClauses.push(sql(parameters.length));
    };
    if (query.status) addCondition((i) => `status = $${i}`, query.status);
    if (query.kind) addCondition((i) => `kind = $${i}`, query.kind);
    if (query.pendingTask) {
      addCondition(
        (i) =>
          `EXISTS (SELECT 1 FROM data_subject_request_tasks task
                    WHERE task.request_id = data_subject_requests.id
                      AND task.kind = $${i} AND task.done_at IS NULL)`,
        query.pendingTask,
      );
    }
    if (query.dueWithinDays !== undefined) {
      const dueLimit = addColombiaBusinessDays(today, query.dueWithinDays);
      addCondition((i) => `COALESCE(extended_until, due_at) <= $${i}::date`, dueLimit);
    }

    return withPrivacyTenant(this.dataSource, async (manager) => {
      const baseWhere = baseClauses.length ? `WHERE ${baseClauses.join(' AND ')}` : '';
      const totals = (await manager.query(
        `SELECT COUNT(*)::int AS total FROM data_subject_requests ${baseWhere}`,
        parameters,
      )) as Array<{ total: number }>;
      const total = Number(totals[0]?.total ?? 0);

      const pageParameters = [...parameters];
      let cursorClause = '';
      if (query.cursor) {
        const cursorRows = (await manager.query(
          `SELECT due_at::text FROM data_subject_requests WHERE id = $1`,
          [query.cursor],
        )) as Array<{ due_at: string }>;
        const cursorRow = cursorRows[0];
        if (!cursorRow) throw new BadRequestException('El cursor de paginación no existe.');
        pageParameters.push(cursorRow.due_at, query.cursor);
        const dueIndex = pageParameters.length - 1;
        const idIndex = pageParameters.length;
        cursorClause = `${baseWhere ? ' AND' : ' WHERE'} (due_at, id) > ($${dueIndex}::date, $${idIndex}::uuid)`;
      }
      pageParameters.push(query.limit + 1);
      const limitIndex = pageParameters.length;
      const rows = (await manager.query(
        `SELECT * FROM data_subject_requests ${baseWhere}${cursorClause}
         ORDER BY due_at ASC, id ASC LIMIT $${limitIndex}`,
        pageParameters,
      )) as DbRow[];
      const hasNext = rows.length > query.limit;
      const items = hasNext ? rows.slice(0, query.limit) : rows;
      const transferEvents =
        items.length === 0
          ? []
          : ((await manager.query(
              `SELECT request_id::text AS request_id, occurred_at
               FROM data_subject_request_events
               WHERE request_id = ANY($1::uuid[]) AND to_status = 'TRASLADADA'`,
              [items.map((row) => stringValue(row['id']))],
            )) as Array<{ request_id: string; occurred_at: string | Date }>);
      const transferByRequest = new Map(
        transferEvents.map((event) => [event.request_id, stringValue(event.occurred_at)]),
      );
      // Proyección explícita: el listado no expone lo que solo se lee en el detalle.
      const data = items.map((row): RequestSummary => {
        const request = toPublicRequest(row);
        const effectiveDueAt = request.extendedUntil ?? request.dueAt;
        return {
          id: request.id,
          kind: request.kind,
          right: request.right,
          purpose: request.purpose,
          status: request.status,
          receivedAt: request.receivedAt,
          dueAt: request.dueAt,
          extendedUntil: request.extendedUntil,
          isOverdue: OPEN_STATUSES.includes(request.status) && effectiveDueAt < today,
          transferDueAt: request.transferDueAt,
          transferredLate: transferredLateFor(
            request.transferDueAt,
            transferByRequest.get(request.id) ?? null,
          ),
          erasedAt: request.erasedAt,
          erasureCategories: request.erasureCategories,
        };
      });
      return {
        data,
        meta: {
          nextCursor: hasNext
            ? items[items.length - 1]
              ? stringValue(items[items.length - 1]!['id'])
              : null
            : null,
          total,
          limit: query.limit,
        },
      };
    });
  }

  async erasurePreview(id: string): Promise<ErasurePreview> {
    return withPrivacyTenant(this.dataSource, async (manager) => {
      await this.lockTitularErasure(manager, id);
      const rows = (await manager.query(
        `SELECT id, "right", status, party_id, requester_kind, requester_document_type,
                requester_document_hmac, identity_verified_at
         FROM data_subject_requests WHERE id = $1`,
        [id],
      )) as DbRow[];
      const current = rows[0];
      if (!current) throw new NotFoundException('No se encontró la solicitud indicada.');
      if ((current['right'] as RequestRight) !== 'SUPRIMIR') throw erasureNotApplicable();

      const blockers: ErasureBlocker[] = [];
      if (!current['identity_verified_at']) blockers.push('IDENTITY_NOT_VERIFIED');
      const status = current['status'] as RequestStatus;
      if (status !== 'EN_TRAMITE' && status !== 'PRORROGADA') blockers.push('INVALID_STATUS');
      const document = await this.titularDocument(manager, current);
      const pending = await this.pendingTitular(manager, current, document, false);
      const { reconciled } = pending;
      if (pending.unassigned) blockers.push('TITULAR_NOT_ASSIGNED');
      if (pending.review) blockers.push('TITULAR_DOCUMENT_REVIEW');
      // El resto se evalúa como quedará al asignar la ficha encontrada.
      const partyId = nullableString(current['party_id']) ?? pending.partyId;
      const { additionalPartyIds } = pending;
      if (
        reconciled &&
        (await this.hasConservationDuty(manager, [partyId, ...additionalPartyIds], document))
      ) {
        blockers.push('CONSERVATION_DUTY');
      }
      const plan = await this.requireErasurePort().plan(
        {
          requestId: id,
          partyId,
          additionalPartyIds,
          requesterDocumentHmac: document.hmac,
          requesterDocumentType: document.type,
        },
        { manager },
      );
      const planBlockers = [...plan.blockers];
      if (
        !reconciled ||
        !(await this.isTitularReconciled(
          manager,
          { ...current, party_id: partyId },
          document.hmac,
          plan,
          additionalPartyIds,
        ))
      ) {
        planBlockers.unshift('UNRECONCILED_TITULAR');
      }
      for (const blocker of planBlockers) {
        // Sin saber cuál es la ficha, la conciliación se comprueba después de asignarla.
        if (blocker === 'UNRECONCILED_TITULAR' && pending.unassigned && !partyId) continue;
        if (!blockers.includes(blocker)) blockers.push(blocker);
      }
      const tooManyCandidates = plan.candidateExpedienteIds.length > 500;
      if (tooManyCandidates && !blockers.includes('TOO_MANY_CANDIDATES')) {
        blockers.push('TOO_MANY_CANDIDATES');
      }
      const categories = (Object.keys(plan.counts) as ErasureCategory[]).filter(
        (category) => (plan.counts[category] ?? 0) > 0,
      );
      return {
        eligible: blockers.length === 0,
        blockers,
        candidateExpedienteIds: tooManyCandidates ? [] : plan.candidateExpedienteIds,
        additionalPartyIds,
        counts: plan.counts,
        categories,
      };
    });
  }

  /**
   * `grantedPermissions` son los permisos que ya resolvió `PermissionsGuard` en la petición
   * (SR2-06); sin ellos, se calculan. El solicitante solo se proyecta con la lectura sensible.
   */
  async get(
    id: string,
    actorId: string,
    grantedPermissions?: readonly AccessPermissionKey[],
  ): Promise<RequestDetailDto> {
    const permissions =
      grantedPermissions ??
      (await this.effectivePermissionsService?.getEffectivePermissionsForUser(actorId));
    const canViewRequester =
      permissions?.includes(AccessPermissionKey.PRIVACY_REQUESTS_SENSITIVE_READ) ?? false;
    const detail = await withPrivacyTenant(this.dataSource, async (manager) => {
      const requesterProjection = canViewRequester
        ? `, requester_name_encrypted, requester_document_type,
             requester_document_encrypted, requester_contact_encrypted, minimized_at`
        : '';
      const rows = (await manager.query(
        `SELECT id, party_id, requester_kind, kind, "right", purpose, status, received_at,
                complete_at, due_at, impersonation_complaint_due_at, suspended_contract_ids,
                extended_until, info_required_at, desist_at, response_text, response_channel,
                resolved_at, resolved_by, transferred_to, legal_basis,
                erased_at, erasure_categories,
                identity_verification_method, identity_verified_at,
                requester_evidence_media_id IS NOT NULL AS has_requester_evidence
                ${requesterProjection}
         FROM data_subject_requests WHERE id = $1`,
        [id],
      )) as DbRow[];
      const row = rows[0];
      if (!row) throw new NotFoundException('No se encontró la solicitud indicada.');
      const events = (await manager.query(
        `SELECT id::text, from_status, to_status, reason, occurred_at
         FROM data_subject_request_events WHERE request_id = $1 ORDER BY occurred_at, id`,
        [id],
      )) as DbRow[];
      const tasks = (await manager.query(
        `SELECT id::text, kind, due_at::text, done_at, done_by::text, note
         FROM data_subject_request_tasks WHERE request_id = $1 ORDER BY due_at, id`,
        [id],
      )) as DbRow[];
      const identityVerifiedAt = nullableString(row['identity_verified_at']);
      const identityStatus = identityVerifiedAt ? ('VERIFICADA' as const) : ('PENDIENTE' as const);
      const request = toPublicRequest(row);
      const transferEvent = events.find((event) => event['to_status'] === 'TRASLADADA');
      request.transferredLate = transferredLateFor(
        request.transferDueAt,
        transferEvent ? stringValue(transferEvent['occurred_at']) : null,
      );
      // Al minimizar se borran los cuatro a la vez; cualquier otro hueco sigue siendo un error.
      const minimized =
        Boolean(row['minimized_at']) &&
        [
          row['requester_name_encrypted'],
          row['requester_document_type'],
          row['requester_document_encrypted'],
          row['requester_contact_encrypted'],
        ].every((value) => value === null);
      const requester =
        canViewRequester && !minimized
          ? {
              name: this.decryptField(row['requester_name_encrypted']),
              documentType: row['requester_document_type'] as DocumentTypeParty,
              document: this.decryptField(row['requester_document_encrypted']),
              contact: this.decryptField(row['requester_contact_encrypted']),
            }
          : null;
      return {
        request: {
          ...request,
          identityStatus,
          identityVerificationMethod:
            (row['identity_verification_method'] as IdentityVerificationMethod | null) ?? null,
          identityVerifiedAt,
          hasRequesterEvidence: row['has_requester_evidence'] === true,
          requester,
        },
        events: events.map(toEvent),
        tasks: tasks.map(toTask),
      };
    });
    if (detail.request.requester) {
      await this.audit(AuditAction.RECORD_ACCESS, id, actorId, {
        operation: 'REQUEST_IDENTITY_VIEWED',
        requestId: id,
      });
    }
    return detail;
  }

  async getRequesterEvidence(
    requestId: string,
    actorId: string,
  ): Promise<{ url: string; expiresAt: string }> {
    const { schemaName } = TenantContext.getOrThrow();
    const evidenceMediaId = await withPrivacyTenant(this.dataSource, async (manager) => {
      const rows = (await manager.query(
        `SELECT requester_evidence_media_id FROM data_subject_requests WHERE id = $1`,
        [requestId],
      )) as DbRow[];
      const row = rows[0];
      if (!row) throw new NotFoundException('No se encontró la solicitud indicada.');
      const mediaId = nullableString(row['requester_evidence_media_id']);
      if (!mediaId) {
        throw new NotFoundException({
          code: 'PRIVACY_REQUEST_EVIDENCE_NOT_FOUND',
          message: 'La solicitud no tiene evidencia del solicitante.',
        });
      }
      return mediaId;
    });

    let evidence: { signedUrl: string; expiresAt: Date };
    try {
      evidence = await this.mediaService.getPrivacyEvidenceSignedUrl(evidenceMediaId, schemaName);
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw new NotFoundException({
          code: 'PRIVACY_REQUEST_EVIDENCE_NOT_FOUND',
          message: 'No se encontró la evidencia del solicitante.',
        });
      }
      throw error;
    }
    await this.audit(AuditAction.RECORD_ACCESS, requestId, actorId, {
      operation: 'REQUEST_EVIDENCE_VIEWED',
      requestId,
    });
    return { url: evidence.signedUrl, expiresAt: evidence.expiresAt.toISOString() };
  }

  async verifyIdentity(
    requestId: string,
    input: VerifyIdentityRequest,
    actorId: string,
  ): Promise<RequestDetailDto> {
    const { schemaName } = TenantContext.getOrThrow();
    if (
      input.identityVerificationMethod !== 'DOCUMENTO_PRESENCIAL' &&
      !input.requesterEvidenceMediaId
    ) {
      throw new BadRequestException('Este método requiere adjuntar la evidencia de identidad.');
    }
    if (input.requesterEvidenceMediaId) {
      const asset = await this.mediaService.findOne(input.requesterEvidenceMediaId, schemaName);
      if (asset.usage !== MediaUsage.PRIVACY_EVIDENCE) {
        throw new BadRequestException('El archivo indicado no es una evidencia de privacidad.');
      }
    }

    await withPrivacyTenant(this.dataSource, async (manager) => {
      const rows = (await manager.query(
        `SELECT status, requester_kind, identity_verified_at
         FROM data_subject_requests WHERE id = $1 FOR UPDATE`,
        [requestId],
      )) as DbRow[];
      const current = rows[0];
      if (!current) throw new NotFoundException('No se encontró la solicitud indicada.');
      if (current['identity_verified_at']) {
        throw new ConflictException({
          code: 'PRIVACY_REQUEST_IDENTITY_ALREADY_VERIFIED',
          message: 'La identidad de esta solicitud ya fue verificada.',
        });
      }
      if (!['RADICADA', 'INCOMPLETA'].includes(String(current['status']))) {
        throw new ConflictException({
          code: 'PRIVACY_REQUEST_INVALID_TRANSITION',
          message: 'No se puede verificar la identidad en el estado actual.',
        });
      }
      this.assertIdentityMethodForRequester(
        input.identityVerificationMethod,
        current['requester_kind'] as RequesterKind,
      );
      const verifiedAt = new Date();
      await manager.query(
        `UPDATE data_subject_requests
         SET requester_evidence_media_id = COALESCE($2, requester_evidence_media_id),
             identity_verification_method = $3,
             identity_verified_at = $4,
             identity_verified_by = $5
         WHERE id = $1`,
        [
          requestId,
          input.requesterEvidenceMediaId ?? null,
          input.identityVerificationMethod,
          verifiedAt,
          actorId,
        ],
      );
      await manager.query(
        `INSERT INTO data_subject_request_events (request_id, from_status, to_status, actor_id, reason)
         VALUES ($1, $2, $2, $3, 'IDENTIDAD_VERIFICADA')`,
        [requestId, current['status'], actorId],
      );
    });
    await this.audit(AuditAction.UPDATE, requestId, actorId, {
      operation: 'REQUEST_IDENTITY_VERIFIED',
      requestId,
    });
    return this.get(requestId, actorId);
  }

  /** Enlaza la ficha del titular a una solicitud abierta que se radicó sin ella. */
  async assignTitular(
    requestId: string,
    input: AssignRequestTitular,
    actorId: string,
  ): Promise<RequestDetailDto> {
    const document = normalizeDocumentNumber(input.documentType, input.documentNumber);
    if (!document) throw new BadRequestException('El documento no tiene un formato válido.');
    const documentHmac = hmacPii(document, this.hashKey);

    const assign = withPrivacyTenant(this.dataSource, async (manager) => {
      const rows = (await manager.query(
        `SELECT status, kind, "right", party_id, requester_kind, requester_document_type,
                requester_document_hmac
         FROM data_subject_requests WHERE id = $1 FOR UPDATE`,
        [requestId],
      )) as DbRow[];
      const current = rows[0];
      if (!current) throw new NotFoundException('No se encontró la solicitud indicada.');
      const status = current['status'] as RequestStatus;
      if (!OPEN_STATUSES.includes(status)) {
        throw new ConflictException({
          code: 'PRIVACY_REQUEST_INVALID_TRANSITION',
          message: 'La solicitud está cerrada y no admite asignar al titular.',
        });
      }
      if (current['party_id']) {
        throw new ConflictException({
          code: 'PRIVACY_REQUEST_TITULAR_ALREADY_ASSIGNED',
          message: 'La solicitud ya tiene asignada la ficha del titular.',
        });
      }
      if (
        current['requester_kind'] === 'TITULAR' &&
        (current['requester_document_type'] !== input.documentType ||
          current['requester_document_hmac'] !== documentHmac)
      ) {
        throw new ConflictException({
          code: 'PRIVACY_REQUEST_TITULAR_MISMATCH',
          message:
            'El documento no coincide con el de la solicitud. La presentó el propio titular, así que debe ser el mismo.',
        });
      }
      const [party, another] = assignableParties(
        await this.partiesByDocument(manager, input.documentType, documentHmac, true),
      );
      // En una supresión, las demás se anonimizan junto con la asignada.
      if (another && current['right'] !== 'SUPRIMIR') throw requestTitularDuplicated();
      if (!party) {
        throw new NotFoundException({
          code: 'PRIVACY_REQUEST_TITULAR_NOT_FOUND',
          message:
            'No hay una ficha vigente con ese tipo y número de documento. Crea la ficha del titular o corrige su documento y vuelve a intentarlo.',
        });
      }
      const partyId = party.id;
      await manager.query('UPDATE data_subject_requests SET party_id = $2 WHERE id = $1', [
        requestId,
        partyId,
      ]);
      // `complete` no abrió la marca porque no había ficha; antes de ese paso la abrirá él.
      if (current['kind'] === 'RECLAMO' && (status === 'EN_TRAMITE' || status === 'PRORROGADA')) {
        await this.appendMark(manager, partyId, 'RECLAMO_EN_TRAMITE', 'OPEN', requestId, actorId);
      }
      await manager.query(
        `INSERT INTO data_subject_request_events (request_id, from_status, to_status, actor_id, reason)
         VALUES ($1, $2, $2, $3, 'TITULAR_ASIGNADO')`,
        [requestId, status, actorId],
      );
      await this.auditService.logWithin(
        {
          action: AuditAction.UPDATE,
          entityType: 'DataSubjectRequest',
          entityId: requestId,
          userId: actorId,
          newValue: {
            operation: 'REQUEST_TITULAR_ASSIGNED',
            requestId,
            ...(party.state === 'DELETED' ? { deletedParty: true } : {}),
          },
        },
        manager,
      );
    });
    try {
      await assign;
    } catch (error) {
      const code =
        error instanceof HttpException && (error.getResponse() as { code?: string }).code;
      if (
        code === 'PRIVACY_REQUEST_TITULAR_NOT_FOUND' ||
        code === 'PRIVACY_REQUEST_TITULAR_DUPLICATED' ||
        code === 'PRIVACY_REQUEST_TITULAR_MISMATCH'
      ) {
        // Si el registro falla, el usuario recibe igual el error original.
        await this.audit(AuditAction.UPDATE, requestId, actorId, {
          operation: 'REQUEST_TITULAR_ASSIGN_FAILED',
          requestId,
          code,
        }).catch(() => undefined);
      }
      throw error;
    }
    return this.get(requestId, actorId);
  }

  async markDesisted(today: string, manager: EntityManager): Promise<{ count: number }> {
    const rows = (await manager.query(
      `WITH desisted AS (
         UPDATE data_subject_requests
         SET status = 'DESISTIDA', closed_at = now()
         WHERE status = 'INCOMPLETA' AND desist_at <= $1::date
         RETURNING id
       ), logged AS (
         INSERT INTO data_subject_request_events (request_id, from_status, to_status, actor_id, reason)
         SELECT id, 'INCOMPLETA', 'DESISTIDA', NULL, 'DESISTIMIENTO_AUTOMATICO'
         FROM desisted
         RETURNING request_id
       )
       SELECT request_id::text AS id FROM logged`,
      [today],
    )) as Array<{ id: string }>;
    for (const row of rows) {
      await this.audit(AuditAction.UPDATE, row.id, null, {
        operation: 'REQUEST_AUTO_DESISTED',
        requestId: row.id,
      });
    }
    return { count: rows.length };
  }

  async transition(
    id: string,
    action: RequestAction,
    body: Record<string, unknown>,
    actorId: string,
  ): Promise<RequestDetailDto> {
    const result = await withPrivacyTenant(this.dataSource, async (manager) => {
      // De los rechazos, solo este fundamento deja bloqueados los datos de la ficha.
      if (action === 'resolve' || body['legalBasis'] === 'DEBER_LEGAL_CONSERVACION') {
        await this.lockTitularErasure(manager, id);
      }
      const rows = (await manager.query(
        'SELECT * FROM data_subject_requests WHERE id = $1 FOR UPDATE',
        [id],
      )) as DbRow[];
      const current = rows[0];
      if (!current) throw new NotFoundException('No se encontró la solicitud indicada.');
      const currentStatus = current['status'] as RequestStatus;
      if (!requestTransitionAllowed(currentStatus, action)) {
        throw new ConflictException({
          code: 'PRIVACY_REQUEST_INVALID_TRANSITION',
          message: 'La solicitud no admite esta acción en su estado actual.',
        });
      }
      const nextStatus = nextRequestStatus(currentStatus, action);
      const kind = current['kind'] as RequestKind;
      const right = current['right'] as RequestRight;
      const partyId = nullableString(current['party_id']);
      const today = bogotaCivilDate(new Date());
      const receivedAt = bogotaCivilDate(new Date(stringValue(current['received_at'])));
      const now = new Date();
      let reasonCode = action.toUpperCase().replace('-', '_');
      let otherDocumentTypeReviewed = false;

      if (action === 'require-info') {
        if (!isWithinBusinessDeadline(today, receivedAt, 5)) {
          throw new ConflictException(
            'El requerimiento de información excede los cinco días hábiles.',
          );
        }
        const missingItems = String(body['missingItems']);
        await manager.query(
          `UPDATE data_subject_requests
           SET status = $2, info_required_at = $3, desist_at = $4::date,
               response_text = $5, response_channel = $6
           WHERE id = $1`,
          [id, nextStatus, now, calculateDesistAt(today), missingItems, body['channel']],
        );
      } else if (action === 'complete') {
        if (!current['identity_verified_at'] || !current['identity_verified_by']) {
          throw new UnprocessableEntityException(
            'Verifica la identidad del solicitante antes de completar.',
          );
        }
        const completedAt = String(body['completedAt'] ?? today);
        if (completedAt < receivedAt || completedAt > today) {
          throw new ConflictException(
            'La fecha de completitud debe estar entre la radicación y hoy.',
          );
        }
        const newDueAt = calculateInitialDueAt(kind, receivedAt, completedAt);
        await manager.query(
          `UPDATE data_subject_requests
           SET status = $2, complete_at = $3, due_at = $4::date,
               info_required_at = NULL, desist_at = NULL
           WHERE id = $1`,
          [id, nextStatus, civilDateAtBogotaNoon(completedAt), newDueAt],
        );
        if (kind === 'RECLAMO' && partyId) {
          await this.appendMark(manager, partyId, 'RECLAMO_EN_TRAMITE', 'OPEN', id, actorId);
        }
      } else if (action === 'extend') {
        if (kind === 'SUPLANTACION') {
          throw new ConflictException('La solicitud de suplantación no admite prórroga.');
        }
        if (current['extended_until']) {
          throw new ConflictException('La solicitud ya tiene una prórroga registrada.');
        }
        const extendedUntil = calculateExtendedUntil(kind, dateOnly(current['due_at']));
        await manager.query(
          `UPDATE data_subject_requests SET status = $2, extended_until = $3::date,
             response_text = $4 WHERE id = $1`,
          [id, nextStatus, extendedUntil, body['reason']],
        );
      } else if (action === 'resolve') {
        if (right === 'SUPRIMIR') {
          reasonCode = 'RESOLVE';
          await this.resolveSuppression(manager, {
            id,
            current,
            body,
            actorId,
            now,
            nextStatus,
            kind,
            partyId,
          });
          return { status: nextStatus, kind, audited: true };
        }
        if (body['erasure'] !== undefined) throw erasureNotApplicable();
        if (right === 'REVOCAR') {
          otherDocumentTypeReviewed = (
            await this.assertTitularDecided(
              manager,
              current,
              await this.titularDocument(manager, current),
              body,
            )
          ).review;
        }
        const requiresConservationCheck =
          right === 'REVOCAR' && current['purpose'] === 'TRATAMIENTO_CONTRACTUAL';
        if (requiresConservationCheck) {
          if (!partyId) {
            throw new ConflictException(
              'No se puede verificar el deber de conservación sin identificar al titular.',
            );
          }
          if (
            await this.hasConservationDuty(
              manager,
              [partyId],
              await this.titularDocument(manager, current),
            )
          ) {
            throw new ConflictException(
              'La solicitud requiere una decisión de no procedencia por deber de conservación.',
            );
          }
        }
        const dataChangeReference = body['dataChangeReference'];
        const responseText =
          typeof dataChangeReference === 'string' && dataChangeReference.length > 0
            ? `${String(body['responseText'])}\n\nReferencia de cambio: ${dataChangeReference}`
            : body['responseText'];
        await manager.query(
          `UPDATE data_subject_requests SET status = $2, response_text = $3,
           response_channel = $4, resolved_at = $5, resolved_by = $6 WHERE id = $1`,
          [id, nextStatus, responseText, body['responseChannel'], now, actorId],
        );
        if (right === 'REVOCAR' && partyId && current['purpose']) {
          await lockPartyAuthorizations(manager, partyId);
          await manager.query(
            `INSERT INTO data_authorizations
              (party_id, purpose, kind, granted, channel, evidence_media_id, legal_text_id,
               ip, user_agent, captured_by, captured_at, source_ref)
             VALUES ($1, $2, 'REVOCATION', false, $3, NULL, NULL, NULL, NULL, $4, $5, $6)
             ON CONFLICT (source_ref) WHERE source_ref IS NOT NULL DO NOTHING`,
            [
              partyId,
              current['purpose'],
              body['responseChannel'],
              actorId,
              // Hora tomada tras el cerrojo: nada confirmado durante la espera queda por delante.
              new Date(),
              `privacy-request:${id}:REVOCATION`,
            ],
          );
        }
        if (kind === 'RECLAMO' && partyId) {
          await this.appendMark(manager, partyId, 'RECLAMO_EN_TRAMITE', 'CLOSE', id, actorId);
        }
      } else if (action === 'reject') {
        const basis = body['legalBasis'] as RequestLegalBasis;
        if (!current['identity_verified_at'] && basis !== 'SOLICITANTE_NO_LEGITIMADO') {
          throw new UnprocessableEntityException({
            code: 'PRIVACY_REQUEST_IDENTITY_REQUIRED',
            message:
              'Verifica la identidad del solicitante antes de declarar la solicitud no procedente.',
          });
        }
        const requiresConservationCheck =
          Boolean(current['identity_verified_at']) &&
          (right === 'SUPRIMIR' ||
            (right === 'REVOCAR' && current['purpose'] === 'TRATAMIENTO_CONTRACTUAL'));
        let duty = { applies: false, openContract: false };
        let additionalPartyIds: string[] = [];
        let anonymized = false;
        if (requiresConservationCheck) {
          let document = await this.titularDocument(manager, current);
          const blocksData = right === 'SUPRIMIR' && basis === 'DEBER_LEGAL_CONSERVACION';
          if (blocksData && partyId) {
            // Un alta o un contrato suyo termina antes de decidir, o espera y encuentra la marca.
            await this.requireErasurePort().lockTitular(partyId, document, { manager });
            document = await this.titularDocument(manager, current);
          }
          let { reconciled } = document;
          // El deber de cualquiera de las fichas impide suprimir, así que también sustenta el rechazo.
          if (right === 'SUPRIMIR') {
            ({ additionalPartyIds, reconciled } = await this.pendingTitular(
              manager,
              current,
              document,
              blocksData,
            ));
          }
          // Sin saber que la ficha es suya, su deber no sustenta nada ni se bloquean sus datos.
          if (reconciled) {
            duty = await this.conservationDuty(manager, [partyId, ...additionalPartyIds], document);
          } else if (basis === 'DEBER_CONTRACTUAL' || basis === 'DEBER_LEGAL_CONSERVACION') {
            throw requestTitularMismatch();
          }
          anonymized = document.anonymized;
        }

        if (requiresConservationCheck && !partyId) {
          throw new ConflictException(
            'No se puede verificar el deber de conservación sin identificar al titular.',
          );
        }
        if (duty.applies) {
          const requiredBasis: RequestLegalBasis = duty.openContract
            ? 'DEBER_CONTRACTUAL'
            : 'DEBER_LEGAL_CONSERVACION';
          if (basis !== requiredBasis) {
            throw new ConflictException(
              'El fundamento debe corresponder al deber de conservación vigente.',
            );
          }
        } else if (basis === 'DEBER_CONTRACTUAL' || basis === 'DEBER_LEGAL_CONSERVACION') {
          throw new ConflictException(
            'No se encontró un deber vigente que sustente esta decisión.',
          );
        }

        if (basis === 'DEBER_CONTRACTUAL' || basis === 'DEBER_LEGAL_CONSERVACION') {
          if (right === 'REVOCAR' && current['purpose'] !== 'TRATAMIENTO_CONTRACTUAL') {
            throw new ConflictException(
              'Esta finalidad no se puede rechazar por deber contractual.',
            );
          }
          if (right !== 'REVOCAR' && right !== 'SUPRIMIR') {
            throw new ConflictException(
              'El fundamento de conservación solo aplica a revocación o supresión.',
            );
          }
          if (right === 'SUPRIMIR' && basis === 'DEBER_LEGAL_CONSERVACION') {
            if (!partyId)
              throw new ConflictException('No se puede abrir la marca sin identificar al titular.');
            // Una ficha ya anonimizada no tiene datos que bloquear.
            for (const blockedId of anonymized ? [] : [partyId, ...additionalPartyIds]) {
              await this.appendMark(manager, blockedId, 'DATOS_BLOQUEADOS', 'OPEN', id, actorId);
            }
          }
        } else if (right === 'REVOCAR' && current['purpose'] === 'CONTACTO_COMERCIAL') {
          // Esta finalidad siempre procede; solo se rechaza por una causa distinta de conservación.
        }
        await manager.query(
          `UPDATE data_subject_requests SET status = $2, response_text = $3,
           response_channel = $4, legal_basis = $5, resolved_at = $6, resolved_by = $7
           WHERE id = $1`,
          [id, nextStatus, body['responseText'], body['responseChannel'], basis, now, actorId],
        );
        if (kind === 'RECLAMO' && partyId) {
          await this.appendMark(manager, partyId, 'RECLAMO_EN_TRAMITE', 'CLOSE', id, actorId);
        }
      } else if (action === 'transfer') {
        reasonCode = String(body['reason']);
        await manager.query(
          `UPDATE data_subject_requests
           SET status = $2, transferred_to = $3, response_channel = $4, closed_at = $5
           WHERE id = $1`,
          [id, nextStatus, body['transferredTo'], body['channel'], now],
        );
      }

      await manager.query(
        `INSERT INTO data_subject_request_events (request_id, from_status, to_status, actor_id, reason)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, currentStatus, nextStatus, actorId, reasonCode],
      );
      const transferLate =
        action === 'transfer'
          ? today > transferDueAtFor(stringValue(current['received_at']))
          : undefined;
      return { status: nextStatus, kind, transferLate, otherDocumentTypeReviewed };
    });

    const auditValue: Record<string, unknown> = {
      operation: 'REQUEST_TRANSITION',
      action,
      toStatus: result.status,
    };
    if (result.transferLate !== undefined) auditValue['late'] = result.transferLate;
    if (result.otherDocumentTypeReviewed) auditValue['otherDocumentTypeReviewed'] = true;
    if (!result.audited) {
      await this.audit(AuditAction.UPDATE, id, actorId, auditValue);
    }
    return this.get(id, actorId);
  }

  private requireErasurePort(): IPersonalDataErasurePort {
    const port = this.erasurePort;
    if (!port) {
      throw new ServiceUnavailableException(
        'La integración de anonimización aún no está instalada.',
      );
    }
    return port;
  }

  /**
   * Resuelve una supresión en la misma transacción (R2, §2.7).
   *
   * Orden: identidad verificada, deber de conservación con Party, plan del
   * puerto (UNRECONCILED_TITULAR y ACTIVE_USER_ACCOUNT sin Party deciden por
   * el puerto), anonimización, registro de `erased_at`/`erasure_categories`,
   * cierre de marcas y auditoría sin PII ni HMAC dentro de la misma transacción.
   * Cualquier fallo, incluido el de auditoría, revierte todo antes del commit.
   */
  private async resolveSuppression(
    manager: EntityManager,
    args: {
      id: string;
      current: DbRow;
      body: Record<string, unknown>;
      actorId: string;
      now: Date;
      nextStatus: RequestStatus;
      kind: RequestKind;
      partyId: string | null;
    },
  ): Promise<void> {
    const { id, current, body, actorId, now, nextStatus, kind, partyId } = args;
    const erasure = body['erasure'] as
      | { confirm?: unknown; expedienteIds?: unknown; additionalPartyIds?: string[] }
      | undefined;
    if (!erasure || erasure.confirm !== true || !Array.isArray(erasure.expedienteIds)) {
      throw erasureConfirmationRequired();
    }
    if (!current['identity_verified_at']) throw erasureIdentityRequired();
    const port = this.requireErasurePort();
    const found = await this.titularDocument(manager, current);
    const pending = await this.pendingTitular(manager, current, found, false);
    await port.lockScope(
      {
        requestId: id,
        partyId,
        additionalPartyIds: pending.additionalPartyIds,
        requesterDocumentHmac: found.hmac,
      },
      { manager },
    );
    // Con todo tomado se decide de nuevo.
    const document = await this.titularDocument(manager, current);
    const { review: partyReviewed, additionalPartyIds } = await this.assertTitularDecided(
      manager,
      current,
      document,
      body,
    );
    if (additionalPartyIds.join() !== pending.additionalPartyIds.join()) {
      throw erasureCandidatesChanged();
    }
    const target = {
      requestId: id,
      partyId,
      additionalPartyIds,
      requesterDocumentHmac: document.hmac,
      requesterDocumentType: document.type,
    };
    const plan = await port.plan(target, { manager });
    const expedienteReview = plan.blockers.includes('TITULAR_DOCUMENT_REVIEW');
    if (expedienteReview && body['otherDocumentTypeReviewed'] !== true) {
      throw requestTitularReviewRequired();
    }
    const otherDocumentTypeReviewed = partyReviewed || expedienteReview;
    if (await this.hasConservationDuty(manager, [partyId, ...additionalPartyIds], document)) {
      throw new ConflictException(
        'La solicitud requiere una decisión de no procedencia por deber de conservación.',
      );
    }
    if (plan.candidateExpedienteIds.length > 500) throw erasureTooManyCandidates();
    if (
      plan.blockers.includes('UNRECONCILED_TITULAR') ||
      !(await this.isTitularReconciled(manager, current, document.hmac, plan, additionalPartyIds))
    ) {
      throw erasureUnreconciledTitular();
    }
    if (plan.blockers.includes('ACTIVE_USER_ACCOUNT')) throw erasureActiveAccount();
    // Es irreversible: solo se anonimizan las fichas que mostró la vista previa.
    const confirmed = [...(erasure.additionalPartyIds ?? [])].sort();
    if (confirmed.join() !== additionalPartyIds.join()) throw erasureCandidatesChanged();
    const result = await port.anonymize(
      { ...target, expedienteIds: erasure.expedienteIds as string[], actorId },
      { manager },
    );
    const dataChangeReference = body['dataChangeReference'];
    const responseText =
      typeof dataChangeReference === 'string' && dataChangeReference.length > 0
        ? `${String(body['responseText'])}\n\nReferencia de cambio: ${dataChangeReference}`
        : body['responseText'];
    await manager.query(
      `UPDATE data_subject_requests SET status = $2, response_text = $3,
       response_channel = $4, resolved_at = $5, resolved_by = $6,
       erased_at = $5, erasure_categories = $7 WHERE id = $1`,
      [id, nextStatus, responseText, body['responseChannel'], now, actorId, result.categories],
    );
    await manager.query(
      `INSERT INTO data_subject_request_events (request_id, from_status, to_status, actor_id, reason)
       VALUES ($1, $2, $3, $4, 'RESOLVE')`,
      [id, current['status'], nextStatus, actorId],
    );
    if (kind === 'RECLAMO' && partyId) {
      await this.appendMark(manager, partyId, 'RECLAMO_EN_TRAMITE', 'CLOSE', id, actorId);
    }
    for (const erasedId of partyId ? [partyId, ...additionalPartyIds] : []) {
      await this.closeActiveBlockedDataMark(manager, erasedId, id, actorId);
    }
    await this.auditService.logWithin(
      {
        action: AuditAction.UPDATE,
        entityType: 'DataSubjectRequest',
        entityId: id,
        userId: actorId,
        newValue: {
          operation: 'REQUEST_TRANSITION',
          action: 'resolve',
          toStatus: nextStatus,
          ...(otherDocumentTypeReviewed ? { otherDocumentTypeReviewed } : {}),
          erasure: {
            categories: result.categories,
            changedRows: result.changedRows,
            additionalParties: additionalPartyIds.length,
          },
        },
      },
      manager,
    );
    // Último acto: después de él ya no hay nada que pueda revertir las filas.
    await port.removeFiles(result.fileKeys);
  }

  async completeTask(
    requestId: string,
    taskId: string,
    note: string,
    actorId: string,
  ): Promise<RequestTaskDto> {
    const result = await withPrivacyTenant(this.dataSource, async (manager) => {
      const rows = (await manager.query(
        `SELECT task.*, request.status FROM data_subject_request_tasks task
         INNER JOIN data_subject_requests request ON request.id = task.request_id
         WHERE task.id = $1 AND task.request_id = $2 FOR UPDATE OF task`,
        [taskId, requestId],
      )) as DbRow[];
      const task = rows[0];
      if (!task) throw new NotFoundException('No se encontró la tarea indicada.');
      if (task['done_at']) throw new ConflictException('La tarea ya fue completada.');
      const taskKind = task['kind'] as RequestTaskKind;
      const noteSchema =
        taskKind === 'FORMULAR_DENUNCIA_OPERADOR' || taskKind === 'COMUNICAR_PLAZO_DENUNCIA'
          ? completeRequestTaskOperatorSchema
          : completeRequestTaskSchema;
      const parsedNote = noteSchema.safeParse({ note });
      if (!parsedNote.success) {
        throw new BadRequestException('La nota no cumple los requisitos de la tarea.');
      }
      const validatedNote = parsedNote.data.note;
      const now = new Date();
      const updated = (await manager.query(
        `UPDATE data_subject_request_tasks SET done_at = $2, done_by = $3, note = $4
         WHERE id = $1 AND done_at IS NULL RETURNING id`,
        [taskId, now, actorId, validatedNote],
      )) as DbRow[];
      if (!updated[0]) throw new ConflictException('La tarea ya fue completada.');
      await manager.query(
        `INSERT INTO data_subject_request_events (request_id, from_status, to_status, actor_id, reason)
         VALUES ($1, $2, $2, $3, $4)`,
        [requestId, task['status'], actorId, `TAREA_COMPLETADA:${task['kind']}`],
      );
      return toTask({ ...task, done_at: now, done_by: actorId, note: validatedNote });
    });
    await this.audit(AuditAction.UPDATE, taskId, actorId, {
      operation: 'REQUEST_TASK_COMPLETED',
      requestId,
    });
    return result;
  }

  /**
   * Pone en fila las vistas previas y resoluciones de supresión de un mismo titular: bloquean las
   * mismas filas en distinto orden. Va antes de cualquier bloqueo de fila, y con una clave por la
   * ficha y otra por cada número de documento para cubrir solicitudes que solo comparten uno.
   */
  private async lockTitularErasure(manager: EntityManager, requestId: string): Promise<void> {
    const rows = (await manager.query(
      `SELECT party_id, requester_kind, requester_document_hmac
         FROM data_subject_requests WHERE id = $1 AND "right" = 'SUPRIMIR'`,
      [requestId],
    )) as DbRow[];
    const request = rows[0];
    if (!request) return;
    const partyId = nullableString(request['party_id']);
    const party =
      partyId && (await this.requireErasurePort().titularDocument(partyId, { manager }));
    const { tenantId } = TenantContext.getOrThrow();
    const keys = [
      partyId,
      party && party.hmac,
      request['requester_kind'] === 'TITULAR' && request['requester_document_hmac'],
    ].flatMap((value) =>
      // Resumido aquí: el parámetro de la consulta puede acabar en un registro de errores.
      value
        ? [
            createHash('sha256')
              .update(`privacy-erasure:${tenantId}:${String(value)}`)
              .digest()
              .readBigInt64BE()
              .toString(),
          ]
        : [],
    );
    // En orden, para que dos solicitudes que comparten claves no se esperen entre sí.
    for (const key of [...new Set(keys)].sort()) {
      await manager.query('SELECT pg_advisory_xact_lock($1::bigint)', [key]);
    }
  }

  private partiesByDocument(
    manager: EntityManager,
    documentType: DocumentTypeParty | null,
    documentHmac: string,
    lock: boolean,
  ): Promise<TitularPartyMatch[]> {
    if (!this.titularPartyPort) {
      throw new ServiceUnavailableException('La consulta de fichas no está disponible.');
    }
    return this.titularPartyPort.findByDocument(documentType, documentHmac, { manager, lock });
  }

  /**
   * Qué falta decidir sobre la ficha del titular antes de resolver una supresión o revocación.
   * `partyId` es la ficha que quedaría al asignarla, si se pudo determinar, y `additionalPartyIds`
   * las demás del mismo documento, que una supresión anonimiza con ella.
   */
  private async pendingTitular(
    manager: EntityManager,
    request: DbRow,
    document: TitularPartyDocument & { reconciled: boolean },
    lock: boolean,
  ): Promise<{
    reconciled: boolean;
    unassigned: boolean;
    partyId: string | null;
    additionalPartyIds: string[];
    duplicated: boolean;
    review: boolean;
  }> {
    const nothing = {
      reconciled: document.reconciled,
      unassigned: false,
      partyId: null,
      additionalPartyIds: [],
      duplicated: false,
      review: false,
    };
    const assignedId = nullableString(request['party_id']);
    const revocation = request['right'] === 'REVOCAR';
    if (!assignedId && request['requester_kind'] !== 'TITULAR') {
      // La supresión de un tercero sin ficha ya la bloquea UNRECONCILED_TITULAR.
      return { ...nothing, unassigned: revocation };
    }
    // Sin conciliar el número, otra ficha que coincida puede ser de otra persona.
    if (!document.hmac || !document.reconciled || (!document.type && !document.anonymized)) {
      return { ...nothing, unassigned: !assignedId };
    }
    const others = (
      await this.partiesByDocument(manager, document.type, document.hmac, lock)
    ).filter((match) => match.id !== assignedId);
    const sameType = others.filter((match) => match.sameType);
    const review = sameType.length < others.length;
    const unassigned = !assignedId && sameType.length > 0;
    // Contra una ficha ya anonimizada no se puede probar que la otra sea de la misma persona.
    if (document.anonymized && sameType.length > 0)
      return { ...nothing, reconciled: false, review };
    if (revocation) {
      const duplicated = sameType.some((match) => match.state === 'CURRENT');
      return { ...nothing, unassigned, duplicated, review };
    }
    const partyId = assignedId ?? assignableParties(sameType)[0]?.id ?? null;
    return {
      ...nothing,
      unassigned,
      partyId,
      additionalPartyIds: partyId
        ? sameType.flatMap(({ id }) => (id === partyId ? [] : [id])).sort()
        : [],
      review,
    };
  }

  /** `review`: la resolución se apoya en la declaración de que la otra ficha es de otra persona. */
  private async assertTitularDecided(
    manager: EntityManager,
    request: DbRow,
    document: TitularPartyDocument & { reconciled: boolean },
    body: Record<string, unknown>,
  ): Promise<{ review: boolean; additionalPartyIds: string[] }> {
    const { reconciled, unassigned, duplicated, review, additionalPartyIds } =
      await this.pendingTitular(manager, request, document, true);
    if (!reconciled) {
      throw request['right'] === 'REVOCAR'
        ? requestTitularMismatch()
        : erasureUnreconciledTitular();
    }
    if (unassigned) throw requestTitularRequired();
    if (duplicated) throw requestTitularDuplicated();
    if (review && body['otherDocumentTypeReviewed'] !== true) throw requestTitularReviewRequired();
    return { review, additionalPartyIds };
  }

  /**
   * Documento con que se busca al titular: el de su ficha y, sin ella o ya anonimizada, el de la
   * solicitud si la presentó él. `reconciled` es falso si la solicitud trae un número distinto del
   * de la ficha.
   */
  private async titularDocument(
    manager: EntityManager,
    request: DbRow,
  ): Promise<TitularPartyDocument & { reconciled: boolean }> {
    const own: TitularDocument =
      request['requester_kind'] === 'TITULAR'
        ? {
            type: (request['requester_document_type'] as DocumentTypeParty | null) ?? null,
            hmac: nullableString(request['requester_document_hmac']),
          }
        : { type: null, hmac: null };
    const partyId = nullableString(request['party_id']);
    if (!partyId) return { ...own, anonymized: false, reconciled: true };
    const party = await this.requireErasurePort().titularDocument(partyId, { manager });
    const { anonymized } = party;
    // Revocar solo escribe en la ficha asignada: el documento de la solicitud sirve para detectar
    // que hay otra vigente con él.
    const useOwn = anonymized || (request['right'] === 'REVOCAR' && own.type && own.hmac);
    return {
      ...(useOwn ? own : party),
      anonymized,
      reconciled: anonymized || isTitularNumberReconciled(own, party),
    };
  }

  /** Los candidatos son del titular y no falta ninguno; si no presenta él, exige ficha y documento. */
  private async isTitularReconciled(
    manager: EntityManager,
    request: DbRow,
    documentHmac: string | null,
    plan: PersonalDataErasurePlan,
    additionalPartyIds: string[],
  ): Promise<boolean> {
    const partyId = nullableString(request['party_id']);
    if (request['requester_kind'] !== 'TITULAR' && (!partyId || !documentHmac)) return false;
    return this.standingPort.isErasureScopeReconciled(partyId, plan.candidateExpedienteIds, {
      manager,
      additionalPartyIds,
    });
  }

  private async conservationDuty(
    manager: EntityManager,
    partyIds: Array<string | null>,
    document: TitularDocument | null,
  ): Promise<{ applies: boolean; openContract: boolean }> {
    const duty = { applies: false, openContract: false };
    let unreconciled: ConflictException | null = null;
    for (const partyId of partyIds) {
      try {
        const { applies, openContract } = await this.duty.evaluate(manager, partyId, document);
        duty.applies ||= applies;
        duty.openContract ||= openContract;
      } catch (error) {
        // Un contrato o factura sin fecha en una ficha no impide que otra tenga el deber.
        if (!(error instanceof ConflictException)) throw error;
        unreconciled ??= error;
      }
    }
    if (unreconciled && !duty.applies) throw unreconciled;
    return duty;
  }

  private async hasConservationDuty(
    manager: EntityManager,
    partyIds: Array<string | null>,
    document: TitularDocument | null,
  ): Promise<boolean> {
    for (const partyId of partyIds) {
      if (await this.duty.hasDuty(manager, partyId, document)) return true;
    }
    return false;
  }

  private assertIdentityMethodForRequester(
    method: IdentityVerificationMethod,
    requesterKind: RequesterKind,
  ): void {
    if (
      (requesterKind === 'REPRESENTANTE' || requesterKind === 'APODERADO') &&
      method !== 'PODER_O_REPRESENTACION'
    ) {
      throw new BadRequestException('La representación requiere validar el poder correspondiente.');
    }
    if (requesterKind === 'CAUSAHABIENTE' && method !== 'DECLARACION_CAUSAHABIENTE') {
      throw new BadRequestException('El causahabiente requiere validar su declaración.');
    }
  }

  private appendMark(
    manager: EntityManager,
    partyId: string,
    mark: PrivacyMark,
    event: 'OPEN' | 'CLOSE',
    requestId: string,
    actorId: string,
  ): Promise<unknown> {
    // now() es el inicio de la transacción: quien esperó un bloqueo dejaría el cierre antes de la apertura.
    return manager.query(
      `INSERT INTO party_privacy_marks (party_id, mark, event, request_id, actor_id, occurred_at)
       VALUES ($1, $2, $3, $4, $5, clock_timestamp())`,
      [partyId, mark, event, requestId, actorId],
    );
  }

  private async closeActiveBlockedDataMark(
    manager: EntityManager,
    partyId: string,
    requestId: string,
    actorId: string,
  ): Promise<void> {
    const rows = (await manager.query(
      `SELECT event FROM party_privacy_marks
       WHERE party_id = $1 AND mark = 'DATOS_BLOQUEADOS'
       ORDER BY occurred_at DESC, id DESC LIMIT 1 FOR UPDATE`,
      [partyId],
    )) as DbRow[];
    if (rows[0]?.['event'] === 'OPEN') {
      await this.appendMark(manager, partyId, 'DATOS_BLOQUEADOS', 'CLOSE', requestId, actorId);
    }
  }

  private encryptField(value: string, label: string): string {
    if (Buffer.byteLength(value, 'utf8') > 221) {
      throw new BadRequestException(`El campo ${label} excede el máximo que admite el cifrado.`);
    }
    const encrypted = encryptAes256Gcm(value, this.encryptionKey);
    if (encrypted.length > 500) {
      throw new BadRequestException(`El campo ${label} excede el tamaño permitido.`);
    }
    return encrypted;
  }

  private decryptField(value: unknown): string {
    if (typeof value !== 'string') {
      throw new Error('La base de datos devolvió un campo cifrado inválido.');
    }
    return decryptAes256Gcm(value, this.encryptionKey, this.previousEncryptionKeys);
  }

  private async audit(
    action: AuditAction,
    entityId: string,
    actorId: string | null,
    safeValue: Record<string, unknown>,
  ): Promise<void> {
    await this.auditService.log({
      action,
      entityType: 'DataSubjectRequest',
      entityId,
      userId: actorId,
      newValue: safeValue,
    });
  }
}
