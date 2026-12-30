import { Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import {
  addCalendarMonths,
  addColombiaBusinessDays,
  AuditAction,
  RETENTION_EXPIRY_REASONS,
  type DocumentTypeParty,
  type RetentionCaseErrorCode,
  type RetentionDecisionReason,
  type RetentionExpiryReason,
} from '@iwana/shared';
import { summarizeErrorForLog, TenantContext } from '@iwana/db';
import { bogotaCivilDate, toBogotaCivilDate } from '../ports/privacy-tenant-query';
import { ConservationDutyService } from './conservation-duty.service';
import { RetentionAuditPort } from './retention-audit.port';
import { IContractStandingReadPort } from '../requests/ports/contract-standing-read.port';
import {
  isTitularNumberReconciled,
  IPersonalDataErasurePort,
  matchProspectDocument,
  type PersonalDataErasureTarget,
  type ProspectIdentity,
  type TitularDocument,
} from '../ports/personal-data-erasure.port';
import { IPqrRetentionReadPort } from '../requests/ports/pqr-retention-read.port';
import { ITitularPartyReadPort, type PartyNumber } from '../requests/ports/titular-party-read.port';
import { hasPqrConservationDuty } from '../requests/pqr-retention';

/** Versión de reglas del barrido; cambiarla obliga a verificar antes de remediar. */
export const RETENTION_EXPIRY_RULES_VERSION = 1;

/** Objetivos por lote y actor del sistema para corridas sin operador humano. */
export const RETENTION_EXPIRY_BATCH_LIMIT = 100;
export const RETENTION_EXPIRY_SYSTEM_ACTOR = '00000000-0000-0000-0000-000000000000';

const REQUEST_RETENTION_CATEGORY = 'SOLICITUDES_TITULAR';
const PROSPECT_RETENTION_CATEGORY = 'PROSPECTO_SIN_CONTRATO';
const CLASSIFICATION_TASK_KIND = 'CLASIFICAR_DESTINO_TRASLADO';
const CLASSIFICATION_SLA_BUSINESS_DAYS = 5;
const MANUAL_REVIEW_SLA_BUSINESS_DAYS = 5;
const MAX_EXPEDIENTES_PER_OBJECTIVE = 500;
const PROSPECT_GROUP = 100;

/**
 * Supresión negada que mantiene bloqueada la ficha `blocked.party_id`: una propia, o la de otra ficha
 * que la bloqueó como repetida. La minimizada ya no tiene ficha y no sirve.
 */
const blockingSuppressionSql = (r: string) => `${r}."right" = 'SUPRIMIR'
  AND ${r}.status = 'NO_PROCEDENTE'
  AND ${r}.legal_basis IN ('DEBER_LEGAL_CONSERVACION', 'DEBER_CONTRACTUAL')
  AND ${r}.identity_verified_at IS NOT NULL AND ${r}.party_id IS NOT NULL
  AND (${r}.party_id = blocked.party_id OR EXISTS (
    SELECT 1 FROM party_privacy_marks m
     WHERE m.party_id = blocked.party_id AND m.request_id = ${r}.id
       AND m.mark = 'DATOS_BLOQUEADOS' AND m.event = 'OPEN'))`;

/** Con la que el motor puede procesar la ficha (alias `r`): exige alguna negada por deber legal. */
const BLOCKING_SUPPRESSION_SQL = `${blockingSuppressionSql('r')} AND EXISTS (
  SELECT 1 FROM data_subject_requests legal
   WHERE ${blockingSuppressionSql('legal')} AND legal.legal_basis = 'DEBER_LEGAL_CONSERVACION')`;

/** Otra sesión está con los mismos registros: se reintenta, no es una falla del caso. */
const isBusy = (error: unknown): boolean => {
  const code = (error as { driverError?: { code?: unknown } } | null)?.driverError?.code;
  if (code === '55P03' || code === '40P01') return true;
  const response = (error as { response?: { code?: unknown } } | null)?.response;
  return response?.code === 'PRIVACY_ERASURE_CANDIDATES_CHANGED';
};

/** Sin constancia no se ejecuta: nunca se anota como motivo del caso. */
export class RetentionAuditError extends Error {}

const DUTY_REASONS: readonly RetentionExpiryReason[] = [
  'OPEN_CONTRACT',
  'CONTRACT_RETENTION',
  'FISCAL_RETENTION',
  'PQR_RETENTION',
];
/** El caso dejó de cumplir el plazo. */
const NOT_DUE_REASONS: readonly RetentionExpiryReason[] = ['REQUEST_CHANGED', 'MARK_NOT_ACTIVE'];
/** Falló la operación, no hay una duda que aclarar. */
const FAILURE_REASONS: readonly RetentionExpiryReason[] = [
  'PARTICIPANT_ERROR',
  'RESIDUAL_MISMATCH',
  'SCHEMA_INCOMPATIBLE',
  'PORT_UNAVAILABLE',
];

/** Datos que la constancia de una decisión agrega a la del acto. */
type DecisionTrail = Record<string, unknown>;

type CaseAttempt =
  | { done: true; transferPending: boolean }
  | { done: false; code: RetentionCaseErrorCode }
  | { done: false; reason: RetentionExpiryReason };

/** Lo decidido sobre un caso; se responde después de confirmar la transacción. */
export type RetentionCaseDecision =
  | { ok: true; transferClassificationPending: boolean }
  | { ok: false; code: RetentionCaseErrorCode; reviewReason?: RetentionExpiryReason };

interface CaseRow {
  tipo: 'TITULAR' | 'REQUEST';
  target_id: string;
  request_id: string | null;
  eligible_on: string;
  estado: string;
  reason_code: RetentionExpiryReason | null;
}

const CASE_OPERATION = {
  TITULAR: 'RETENTION_EXPIRY_TITULAR',
  PROSPECT: 'RETENTION_EXPIRY_PROSPECTO',
  REQUEST: 'RETENTION_EXPIRY_SOLICITUD',
} as const;

export { RETENTION_EXPIRY_REASONS, type RetentionExpiryReason };

/**
 * `classify` solo deja en el ledger quién espera una decisión; `apply` anonimiza y minimiza, y ningún
 * proceso lo usa: lo decide una persona.
 */
export type RetentionExpiryMode = 'classify' | 'apply';
type RetentionExpiryAction = RetentionExpiryMode | 'dry-run';

export type RetentionExpiryPhase = 'TITULAR' | 'PROSPECTO' | 'SOLICITUD';
export type RetentionExpiryBatchStatus = 'CONTINUE' | 'COMPLETE' | 'ATTENTION_REQUIRED';

/** Primer objetivo sin procesar: el lote siguiente empieza en él, incluido. */
export interface RetentionExpiryCursor {
  phase: RetentionExpiryPhase;
  eligibleOn: string;
  /** En TITULAR es la solicitud de referencia del titular, no la persona. */
  id: string;
}

export interface RetentionExpiryBatchResult {
  status: RetentionExpiryBatchStatus;
  nextCursor: RetentionExpiryCursor | null;
  /** Con `classify`, los que esperan una decisión y, en `failed`, los que requieren revisión. */
  counts: { titulares: number; prospectos: number; solicitudes: number; failed: number };
  reasonCounts: Partial<Record<RetentionExpiryReason, number>>;
}

export interface RetentionExpiryPreview {
  scanned: { titulares: number; prospectos: number; solicitudes: number };
  eligible: {
    titulares: Array<{ partyId: string; requestId: string }>;
    prospectos: Array<{ expedienteId: string }>;
    solicitudes: Array<{ requestId: string }>;
  };
  /** B4-R2 B-5: objetivos que el lote dejará en ATTENTION_REQUIRED, con su código. */
  unreconciled: {
    titulares: Array<{ partyId: string; requestId: string; reasonCode: RetentionExpiryReason }>;
    prospectos: Array<{ expedienteId: string; reasonCode: RetentionExpiryReason }>;
    solicitudes: Array<{ requestId: string; reasonCode: RetentionExpiryReason }>;
  };
  /** Negadas por un contrato ya terminado y sin plazos vigentes: las decide una persona. */
  revisionManual: Array<{ partyId: string; requestId: string }>;
  generatedAt: string;
}

export interface RetentionExpiryVerification {
  vencidosSinProcesar: number;
  /** De los vencidos, los que solo esperan la decisión de una persona. */
  esperanDecision: { titulares: number; prospectos: number; solicitudes: number; total: number };
  /** Los demás vencidos: dudosos o sin conciliar. */
  requierenRevision: number;
  antiguedadMasAntigua: string | null;
  solicitudesVencidasSinMinimizar: number;
  solicitudesSinCierre: number;
  tareasClasificacionVencidas: number;
  /** Marcas abiertas que el motor no puede procesar: sin solicitud utilizable o con el acto ya COMPLETE. */
  titularesBloqueadosSinSolicitud: number;
  /** Negadas por contrato, ya sin deber que las sustente (o sin poder evaluarlo) y sin revisar. */
  supresionesPorRevisar: number;
  mediaPendiente: number;
  ultimaCorridaCompleta: string | null;
  /** Última anotación de la tarea diaria entre lo que sigue listado. */
  ultimaClasificacion: string | null;
  /** Vencidos que no se pudieron evaluar porque otra sesión los estaba usando. */
  noEvaluadosPorEstarEnUso: number;
  tenantConciliado: boolean;
}

type DbRow = Record<string, unknown>;

interface SuppressionRow {
  id: string;
  party_id: string;
  requester_kind: string;
  type: DocumentTypeParty | null;
  hmac: string | null;
}

interface AwaitingReviewRow extends SuppressionRow {
  resolved_at: Date | null;
  reviewed_at: Date | null;
}

interface DueProspect {
  expedienteId: string;
  eligibleOn: string;
  hasSubscriber: boolean;
  /** Descartado sin fecha verificable: no se decide nada más. */
  unreconciled: RetentionExpiryReason | null;
}

interface ProspectDecision {
  outcome: 'EXPIRE' | 'RETAIN' | RetentionExpiryReason;
  /** Lo que se probó que es suyo. */
  partyIds: string[];
  subscriberIds: string[];
  expedienteIds: string[];
  documents: TitularDocument[];
}

/**
 * Motor transaccional del vencimiento de retención (H-EXP B1, §5).
 *
 * API humana, CLI y job usan esta misma evaluación con `manager` explícito. La tarea diaria solo
 * clasifica: ningún proceso anonimiza por su cuenta.
 * Cada objetivo se procesa en su propio `SAVEPOINT`: un fallo revierte solo
 * ese objetivo y queda en el resumen pendiente sin bloquear a los demás. El
 * ledger `privacy_retention_expiry_runs` (único por tipo, objetivo y versión)
 * hace idempotente el reintento: un acto COMPLETE es no-op.
 *
 * El prospecto se registra como TITULAR con `target_id` del expediente y
 * `request_id` del acto del ledger (no se radica otra solicitud).
 */
@Injectable()
export class RetentionExpiryService {
  private readonly logger = new Logger(RetentionExpiryService.name);

  constructor(
    private readonly duty: ConservationDutyService,
    private readonly standingPort: IContractStandingReadPort,
    @Optional() private readonly erasurePort?: IPersonalDataErasurePort,
    @Optional() private readonly auditPort?: RetentionAuditPort,
    @Optional() private readonly pqrRetentionPort?: IPqrRetentionReadPort,
    private readonly titularPartyPort?: ITitularPartyReadPort,
  ) {}

  async previewTenant(manager: EntityManager, today?: string): Promise<RetentionExpiryPreview> {
    const civilToday = today ?? bogotaCivilDate(new Date());
    const titulares = await this.selectTitulares(manager, civilToday, null);
    for (const item of titulares.eligible)
      item.unreconciled = await this.titularBlocker(manager, item);
    const prospectos = await this.selectProspectos(manager, civilToday);
    const solicitudes = await this.selectSolicitudes(manager, civilToday, null);
    for (const item of solicitudes.eligible)
      item.unreconciled = await this.requestBlocker(manager, item);
    return {
      scanned: {
        titulares: titulares.scanned,
        prospectos: prospectos.scanned,
        solicitudes: solicitudes.scanned,
      },
      eligible: {
        titulares: titulares.eligible
          .filter((item) => item.unreconciled === null)
          .map((item) => ({ partyId: item.partyId, requestId: item.requestId })),
        prospectos: prospectos.eligible
          .filter((item) => item.unreconciled === null)
          .map((item) => ({ expedienteId: item.expedienteId })),
        solicitudes: solicitudes.eligible
          .filter((item) => item.unreconciled === null)
          .map((item) => ({ requestId: item.requestId })),
      },
      unreconciled: {
        titulares: titulares.eligible.flatMap((item) =>
          item.unreconciled === null
            ? []
            : [{ partyId: item.partyId, requestId: item.requestId, reasonCode: item.unreconciled }],
        ),
        prospectos: prospectos.eligible.flatMap((item) =>
          item.unreconciled === null
            ? []
            : [{ expedienteId: item.expedienteId, reasonCode: item.unreconciled }],
        ),
        solicitudes: solicitudes.eligible.flatMap((item) =>
          item.unreconciled === null
            ? []
            : [{ requestId: item.requestId, reasonCode: item.unreconciled }],
        ),
      },
      revisionManual: (await this.selectManualReviews(manager, civilToday)).map(
        ({ partyId, requestId }) => ({ partyId, requestId }),
      ),
      generatedAt: civilToday,
    };
  }

  /** `apply` exige antes una transacción por caso: un archivo borrado no vuelve si se revierte el lote. */
  async runTenantBatch(
    manager: EntityManager,
    input: {
      mode: RetentionExpiryMode;
      actorId: string;
      runId: string;
      limit?: number;
      cursor?: RetentionExpiryCursor | null;
      today?: string;
      dryRun?: boolean;
    },
  ): Promise<RetentionExpiryBatchResult> {
    const today = input.today ?? bogotaCivilDate(new Date());
    const action = input.dryRun === true ? 'dry-run' : input.mode;
    const limit = input.limit ?? RETENTION_EXPIRY_BATCH_LIMIT;
    const result: RetentionExpiryBatchResult = {
      status: 'COMPLETE',
      nextCursor: null,
      counts: { titulares: 0, prospectos: 0, solicitudes: 0, failed: 0 },
      reasonCounts: {},
    };
    // Exclusión mutua por tenant dentro de la transacción (pgBouncer: xact).
    const lockKey = TenantContext.get()?.tenantId ?? 'sin-contexto';
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`hexp:${lockKey}`]);
    if (action === 'apply') await this.lockPolicies(manager);
    const startCursor = input.cursor ?? (await this.loadCursor(manager, input.runId));
    if (!startCursor) {
      this.mergeOutcome(result, await this.openManualReviews(manager, today, action === 'dry-run'));
    }
    const remaining = { count: limit };
    const phases: RetentionExpiryPhase[] = ['TITULAR', 'PROSPECTO', 'SOLICITUD'];
    const startPhase = startCursor ? phases.indexOf(startCursor.phase) : 0;
    for (let index = startPhase; index < phases.length; index += 1) {
      const phase = phases[index]!;
      const cursorInPhase = startCursor && startCursor.phase === phase ? startCursor : null;
      const outcome =
        phase === 'TITULAR'
          ? await this.runTitulares(manager, input.actorId, today, remaining, cursorInPhase, action)
          : phase === 'PROSPECTO'
            ? await this.runProspectos(
                manager,
                input.actorId,
                today,
                remaining,
                cursorInPhase,
                action,
              )
            : await this.runSolicitudes(
                manager,
                input.actorId,
                today,
                remaining,
                cursorInPhase,
                action,
              );
      this.mergeOutcome(result, outcome);
      if (outcome.nextCursor) {
        result.status = outcome.needsAttention ? 'ATTENTION_REQUIRED' : 'CONTINUE';
        result.nextCursor = outcome.nextCursor;
        await this.saveCursor(manager, input.runId, outcome.nextCursor);
        return result;
      }
      if (outcome.needsAttention) result.status = 'ATTENTION_REQUIRED';
    }
    if (result.counts.failed > 0 && result.status === 'COMPLETE') {
      result.status = 'ATTENTION_REQUIRED';
    }
    return result;
  }

  /**
   * Decisión de una persona sobre un solo caso del registro, dentro de la transacción del llamador.
   * Comparte la exclusión de la tarea diaria sin esperar: entre personas no se excluyen, solo por
   * las filas. Un rechazo revierte los cambios de datos y deja la anotación y su constancia.
   */
  async decideCase(
    manager: EntityManager,
    input: { caseId: string; actorId: string; reason: RetentionDecisionReason },
  ): Promise<RetentionCaseDecision> {
    if (!this.auditPort) throw new RetentionAuditError('Sin puerto de auditoría');
    const { caseId, actorId, reason } = input;
    const trail: DecisionTrail = { caseId, reasonCode: reason };
    let entityId = caseId;
    let operation: string = 'RETENTION_EXPIRY';
    const reject = async (
      code: RetentionCaseErrorCode,
      reviewReason?: RetentionExpiryReason,
    ): Promise<RetentionCaseDecision> => {
      await this.record(manager, actorId, entityId, {
        operation,
        ...trail,
        result: code,
        changedRows: 0,
        ...(reviewReason ? { reviewReason } : {}),
      });
      return { ok: false, code, ...(reviewReason ? { reviewReason } : {}) };
    };

    await manager.query(`SET LOCAL lock_timeout = '1s'`);
    const lockKey = TenantContext.getOrThrow().tenantId;
    const lock = (await manager.query(
      'SELECT pg_try_advisory_xact_lock_shared(hashtext($1)) AS taken',
      [`hexp:${lockKey}`],
    )) as Array<{ taken: boolean }>;
    if (!lock[0]?.taken) return reject('RETENTION_REVIEW_RUNNING');

    let row: CaseRow | undefined;
    try {
      row = await this.withSavepoint(manager, 'hexp_fila', async () => {
        await this.lockPolicies(manager, 'SHARE');
        const rows = (await manager.query(
          `SELECT tipo, target_id::text AS target_id, request_id::text AS request_id,
                  eligible_on::text AS eligible_on, estado, reason_code
             FROM privacy_retention_expiry_runs
            WHERE id = $1::uuid AND rules_version = $2 FOR UPDATE NOWAIT`,
          [caseId, RETENTION_EXPIRY_RULES_VERSION],
        )) as CaseRow[];
        return rows[0];
      });
    } catch (error) {
      if (!isBusy(error)) throw error;
      return reject('RETENTION_CASE_IN_USE');
    }
    if (!row) return reject('RETENTION_CASE_NOT_FOUND');
    const type = row.tipo === 'REQUEST' ? 'REQUEST' : row.request_id ? 'TITULAR' : 'PROSPECT';
    entityId = row.target_id;
    operation = CASE_OPERATION[type];
    if (row.estado === 'COMPLETE') return reject('RETENTION_ALREADY_DONE');
    if (row.estado !== 'PENDING' && row.estado !== 'FAILED')
      return reject('RETENTION_REVIEW_REQUIRED', row.reason_code ?? undefined);
    if (reason === 'DEFERRED_ERASURE' && type !== 'TITULAR')
      return reject('RETENTION_REASON_NOT_ALLOWED');

    await manager.query('SAVEPOINT hexp_caso');
    let attempt: CaseAttempt;
    try {
      attempt = await this.attemptCase(manager, actorId, type, row, trail);
    } catch (error) {
      if (error instanceof RetentionAuditError) throw error;
      this.logger.warn(`Intento sobre un caso vencido revertido: ${summarizeErrorForLog(error)}`);
      attempt = isBusy(error)
        ? { done: false, code: 'RETENTION_CASE_IN_USE' }
        : { done: false, reason: this.toReasonCode(error) };
    }
    if (attempt.done) {
      await manager.query('RELEASE SAVEPOINT hexp_caso');
      return { ok: true, transferClassificationPending: attempt.transferPending };
    }
    await manager.query('ROLLBACK TO SAVEPOINT hexp_caso');
    await manager.query('RELEASE SAVEPOINT hexp_caso');

    const failure = 'reason' in attempt ? attempt.reason : null;
    const code: RetentionCaseErrorCode =
      'code' in attempt
        ? attempt.code
        : DUTY_REASONS.includes(attempt.reason)
          ? 'RETENTION_DUTY_APPEARED'
          : NOT_DUE_REASONS.includes(attempt.reason)
            ? 'RETENTION_NOT_DUE'
            : FAILURE_REASONS.includes(attempt.reason)
              ? 'RETENTION_ATTEMPT_FAILED'
              : 'RETENTION_REVIEW_REQUIRED';
    if (code === 'RETENTION_DUTY_APPEARED' || code === 'RETENTION_NOT_DUE') {
      await manager.query('DELETE FROM privacy_retention_expiry_runs WHERE id = $1::uuid', [
        caseId,
      ]);
      return reject(code);
    }
    if (failure) {
      await manager.query(
        `UPDATE privacy_retention_expiry_runs
            SET estado = 'FAILED', reason_code = $2, changed_rows = 0, completed_at = now()
          WHERE id = $1::uuid`,
        [caseId, failure],
      );
    }
    return reject(code, failure ?? undefined);
  }

  private async attemptCase(
    manager: EntityManager,
    actorId: string,
    type: 'TITULAR' | 'PROSPECT' | 'REQUEST',
    row: CaseRow,
    trail: DecisionTrail,
  ): Promise<CaseAttempt> {
    const today = bogotaCivilDate(new Date());
    const complete = { ...trail, result: 'COMPLETE' };
    const done = { done: true, transferPending: false } as const;
    const notDue = { done: false, code: 'RETENTION_NOT_DUE' } as const;
    if (type === 'TITULAR') {
      const reason = await this.processTitular(
        manager,
        actorId,
        { partyId: row.target_id, requestId: row.request_id!, eligibleOn: row.eligible_on },
        complete,
      );
      return reason ? { done: false, reason } : done;
    }
    if (type === 'REQUEST') {
      // Con la fila tomada: estado terminal y plazo se leen otra vez, con la misma selección.
      await manager.query('SELECT 1 FROM data_subject_requests WHERE id = $1::uuid FOR UPDATE', [
        row.target_id,
      ]);
      const { eligible } = await this.selectSolicitudes(manager, today, null, row.target_id);
      const item = eligible[0];
      if (!item) return notDue;
      if (item.unreconciled) return { done: false, reason: item.unreconciled };
      const reason = await this.processSolicitud(manager, actorId, item, today, {
        ...complete,
        changedRows: 1,
      });
      if (!reason) return done;
      // Con un traslado sin clasificar se minimiza y además se informa la retención.
      if (await this.isComplete(manager, 'REQUEST', row.target_id))
        return { done: true, transferPending: true };
      return { done: false, reason };
    }
    const stillDue = async (): Promise<DueProspect | undefined> =>
      (await this.dueProspects(manager, today)).due.find(
        (item) => item.expedienteId === row.target_id,
      );
    const item = await stillDue();
    if (!item) return notDue;
    const decisions = await this.decideProspects(manager, [item], today);
    const { outcome } = decisions.get(item.expedienteId)!;
    if (outcome === 'RETAIN') return { done: false, code: 'RETENTION_DUTY_APPEARED' };
    if (outcome !== 'EXPIRE') return { done: false, reason: outcome };
    const result = {
      needsAttention: false,
      prospectos: 0,
      failed: 0,
      reasons: {} as Partial<Record<RetentionExpiryReason, number>>,
    };
    const retained = await this.expireProspects(
      manager,
      actorId,
      today,
      [item],
      decisions,
      new Set(),
      result,
      complete,
    );
    if (result.prospectos === 1 && result.failed === 0 && retained.length === 0) return done;
    if (!(await stillDue())) return notDue;
    if (retained.length > 0) return { done: false, code: 'RETENTION_DUTY_APPEARED' };
    const reason = Object.keys(result.reasons)[0] as RetentionExpiryReason | undefined;
    return reason ? { done: false, reason } : { done: false, code: 'RETENTION_CASE_IN_USE' };
  }

  /** La constancia va en la transacción del acto; si falla, se revierte todo. */
  private async record(
    manager: EntityManager,
    actorId: string,
    entityId: string,
    newValue: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.auditPort?.logWithin(
        {
          action: AuditAction.UPDATE,
          entityType: 'RetentionExpiryRun',
          entityId,
          userId: actorId,
          newValue,
        },
        manager,
      );
    } catch (error) {
      throw new RetentionAuditError(error instanceof Error ? error.message : 'audit');
    }
  }

  async verifyTenant(manager: EntityManager, today?: string): Promise<RetentionExpiryVerification> {
    const civilToday = today ?? bogotaCivilDate(new Date());
    const titulares = await this.selectTitulares(manager, civilToday, null);
    const pendientes = titulares.eligible.filter((item) => !item.alreadyComplete);
    const prospectos = await this.selectProspectos(manager, civilToday);
    const solicitudes = await this.selectSolicitudes(manager, civilToday, null);
    const vencidas = solicitudes.eligible.filter((item) => item.anchor !== null);
    const esperanDecision = {
      titulares: 0,
      prospectos: prospectos.eligible.filter((item) => item.unreconciled === null).length,
      solicitudes: 0,
      total: 0,
    };
    let enUso = 0;
    for (const item of pendientes) {
      try {
        if (!(await this.titularBlocker(manager, item))) esperanDecision.titulares += 1;
      } catch (error) {
        if (!isBusy(error)) throw error;
        enUso += 1;
      }
    }
    for (const item of solicitudes.eligible)
      if (!item.alreadyComplete && !(await this.requestBlocker(manager, item)))
        esperanDecision.solicitudes += 1;
    esperanDecision.total =
      esperanDecision.titulares + esperanDecision.prospectos + esperanDecision.solicitudes;
    const sinCierre = solicitudes.sinCierre;
    const tareas = (await manager.query(
      `SELECT COUNT(*)::int AS total FROM data_subject_request_tasks
        WHERE kind = 'CLASIFICAR_DESTINO_TRASLADO' AND done_at IS NULL AND due_at < $1`,
      [civilToday],
    )) as Array<{ total: number }>;
    const sinSolicitud = (await manager.query(
      `SELECT COUNT(*)::int AS total FROM unnest($1::uuid[]) AS blocked(party_id)
        WHERE NOT EXISTS (
                SELECT 1 FROM data_subject_requests r WHERE ${BLOCKING_SUPPRESSION_SQL})
           OR EXISTS (
                SELECT 1 FROM privacy_retention_expiry_runs l
                 WHERE l.tipo = 'TITULAR' AND l.target_id = blocked.party_id
                   AND l.rules_version = $2 AND l.estado = 'COMPLETE')`,
      [await this.blockedPartyIds(manager), RETENTION_EXPIRY_RULES_VERSION],
    )) as Array<{ total: number }>;
    const corridas = (await manager.query(
      `SELECT max(completed_at) FILTER (WHERE estado = 'COMPLETE')::text AS last,
              max(completed_at) FILTER (WHERE estado IN ('PENDING', 'ATTENTION_REQUIRED'))::text
                AS classified
         FROM privacy_retention_expiry_runs`,
    )) as Array<{ last: string | null; classified: string | null }>;
    const counts = {
      vencidosSinProcesar: pendientes.length + prospectos.eligible.length,
      esperanDecision,
      requierenRevision:
        pendientes.length +
        prospectos.eligible.length +
        solicitudes.eligible.length -
        esperanDecision.total -
        enUso,
      antiguedadMasAntigua: this.oldestEligible([
        ...pendientes.map((item) => item.eligibleOn),
        ...prospectos.eligible.map((item) => item.eligibleOn),
        ...vencidas.map((item) => item.anchor as string),
      ]),
      solicitudesVencidasSinMinimizar: vencidas.length,
      solicitudesSinCierre: sinCierre,
      tareasClasificacionVencidas: tareas[0]?.total ?? 0,
      titularesBloqueadosSinSolicitud: sinSolicitud[0]?.total ?? 0,
      supresionesPorRevisar: (await this.selectManualReviews(manager, civilToday)).length,
      mediaPendiente: 0,
      ultimaCorridaCompleta: corridas[0]?.last ?? null,
      ultimaClasificacion: corridas[0]?.classified ?? null,
      noEvaluadosPorEstarEnUso: enUso,
      tenantConciliado: false,
    };
    counts.tenantConciliado =
      counts.requierenRevision === 0 &&
      counts.noEvaluadosPorEstarEnUso === 0 &&
      counts.solicitudesSinCierre === 0 &&
      counts.tareasClasificacionVencidas === 0 &&
      counts.titularesBloqueadosSinSolicitud === 0 &&
      counts.supresionesPorRevisar === 0;
    return counts;
  }

  // -- Selección (solo lectura) -------------------------------------------

  /** Titulares cuya marca vigente (último evento por party, igual que MarksService) es OPEN. */
  private async blockedPartyIds(manager: EntityManager): Promise<string[]> {
    const rows = (await manager.query(
      `SELECT party_id::text AS party_id FROM (
         SELECT party_id, event,
                ROW_NUMBER() OVER (
                  PARTITION BY party_id, mark ORDER BY occurred_at DESC, id DESC
                ) AS rn
           FROM party_privacy_marks WHERE mark = 'DATOS_BLOQUEADOS'
       ) latest WHERE rn = 1 AND event = 'OPEN'`,
    )) as Array<{ party_id: string }>;
    return rows.map((row) => row.party_id);
  }

  private async selectTitulares(
    manager: EntityManager,
    today: string,
    cursor: RetentionExpiryCursor | null,
  ): Promise<{
    scanned: number;
    /** Todos los vencidos, también los anteriores al cursor. */
    due: string[];
    /** Bloqueados sin una solicitud con la que procesarlos. */
    unusable: string[];
    eligible: Array<{
      partyId: string;
      requestId: string;
      orderId: string;
      eligibleOn: string;
      alreadyComplete: boolean;
      document: TitularDocument | null;
      /** B4-R2 B-5: código saneado si la evaluación falló cerrado. */
      unreconciled: RetentionExpiryReason | null;
    }>;
  }> {
    const partyIds = await this.blockedPartyIds(manager);
    if (partyIds.length === 0) return { scanned: 0, due: [], unusable: [], eligible: [] };
    const rows = (await manager.query(
      `SELECT blocked.party_id::text AS blocked_party_id, r.id::text AS id,
              r.party_id::text AS party_id, r.requester_kind AS requester_kind,
              r.requester_document_type AS type, r.requester_document_hmac AS hmac
         FROM unnest($1::uuid[]) AS blocked(party_id)
         JOIN data_subject_requests r ON ${BLOCKING_SUPPRESSION_SQL}
        ORDER BY r.party_id <> blocked.party_id, r.received_at, r.id`,
      [partyIds],
    )) as Array<SuppressionRow & { blocked_party_id: string }>;
    const byParty = new Map<string, SuppressionRow[]>();
    for (const row of rows) {
      const blockedId = row.blocked_party_id;
      byParty.set(blockedId, [...(byParty.get(blockedId) ?? []), row]);
    }
    const eligible: Awaited<ReturnType<RetentionExpiryService['selectTitulares']>>['eligible'] = [];
    const due: string[] = [];
    for (const [partyId, requests] of byParty) {
      const requestId = requests[0]!.id;
      // Las repetidas comparten la solicitud de otra ficha: el orden del lote necesita uno propio.
      const orderId = requests[0]!.party_id === partyId ? requestId : partyId;
      const document = await this.titularDocument(manager, partyId, requests);
      // La evaluación por titular no oculta a los demás: si el deber falla
      // cerrado aquí, el lote lo reevalúa dentro del savepoint y lo clasifica.
      let evaluation: Awaited<ReturnType<ConservationDutyService['evaluate']>> | null = null;
      let unreconciled: RetentionExpiryReason | null = document ? null : 'UNRECONCILED_SCOPE';
      try {
        evaluation = await this.duty.evaluate(
          manager,
          partyId,
          document,
          new Date(`${today}T12:00:00-05:00`),
        );
      } catch (error) {
        unreconciled ??= this.toReasonCode(error);
      }
      if (evaluation?.applies) continue;
      due.push(partyId);
      const eligibleOn =
        [evaluation?.clocks.contract?.expiresOn, evaluation?.clocks.fiscal?.expiresOn]
          .filter((value): value is string => typeof value === 'string')
          .sort()
          .pop() ?? today;
      if (
        cursor &&
        (eligibleOn < cursor.eligibleOn ||
          (eligibleOn === cursor.eligibleOn && orderId < cursor.id))
      )
        continue;
      const alreadyComplete = await this.isComplete(manager, 'TITULAR', partyId);
      eligible.push({
        partyId,
        requestId,
        orderId,
        eligibleOn,
        alreadyComplete,
        document,
        unreconciled,
      });
    }
    eligible.sort((a, b) =>
      a.eligibleOn === b.eligibleOn
        ? a.orderId < b.orderId
          ? -1
          : 1
        : a.eligibleOn < b.eligibleOn
          ? -1
          : 1,
    );
    return {
      scanned: byParty.size,
      due,
      unusable: partyIds.filter((id) => !byParty.has(id)),
      eligible,
    };
  }

  /**
   * Supresiones negadas solo por contrato vigente y sin decisión posterior, por titular y de la más
   * reciente a la más antigua. Las fichas con el mismo tipo y número son un solo titular, y la ya
   * anonimizada está atendida. Si el número no concilia, `document` va vacío: puede ser de otra persona.
   * `retained` suma la solicitud que lleva la decisión mientras quede otra anterior a ella: sin su
   * tarea, la otra se volvería a revisar.
   */
  private async awaitingReviews(manager: EntityManager): Promise<
    Array<{
      document: TitularDocument;
      requests: AwaitingReviewRow[];
      retained: AwaitingReviewRow[];
    }>
  > {
    const rows = (await manager.query(
      `SELECT r.id::text AS id, r.party_id::text AS party_id, r.requester_kind AS requester_kind,
              r.requester_document_type AS type, r.requester_document_hmac AS hmac,
              r.resolved_at AS resolved_at, review.done_at AS reviewed_at
         FROM data_subject_requests r
         LEFT JOIN data_subject_request_tasks review
           ON review.request_id = r.id AND review.kind = 'REVISAR_SUPRESION_NEGADA'
        WHERE r."right" = 'SUPRIMIR' AND r.status = 'NO_PROCEDENTE'
          AND r.legal_basis = 'DEBER_CONTRACTUAL' AND r.identity_verified_at IS NOT NULL
          AND r.party_id IS NOT NULL
          AND NOT EXISTS (
                SELECT 1 FROM unnest($1::uuid[]) AS blocked(party_id)
                 WHERE blocked.party_id = r.party_id AND ${BLOCKING_SUPPRESSION_SQL})
        ORDER BY r.resolved_at DESC, r.id DESC`,
      [await this.blockedPartyIds(manager)],
    )) as AwaitingReviewRow[];
    if (rows.length === 0) return [];
    if (!this.erasurePort) throw new Error('Personal data erasure port is not registered');
    const documents = new Map<string, TitularDocument>();
    for (const partyId of new Set(rows.map((row) => row.party_id))) {
      const party = await this.erasurePort.titularDocument(partyId, { manager });
      if (party.anonymized) continue;
      const reconciled = rows.every(
        (row) =>
          row.party_id !== partyId ||
          row.requester_kind !== 'TITULAR' ||
          isTitularNumberReconciled(row, party),
      );
      documents.set(partyId, reconciled ? party : { type: null, hmac: null });
    }
    const titulares = new Map<
      string,
      { document: TitularDocument; requests: AwaitingReviewRow[] }
    >();
    for (const row of rows) {
      const document = documents.get(row.party_id);
      if (!document) continue;
      const key = document.hmac ? `${document.type}:${document.hmac}` : row.party_id;
      const titular = titulares.get(key) ?? { document, requests: [] };
      titular.requests.push(row);
      titulares.set(key, titular);
    }
    return [...titulares.values()].map(({ document, requests }) => {
      const reviewedAt = Math.max(...requests.map((row) => row.reviewed_at?.getTime() ?? -1));
      const awaiting = requests.filter((row) => (row.resolved_at?.getTime() ?? 0) > reviewedAt);
      const decision = requests.find((row) => row.reviewed_at?.getTime() === reviewedAt);
      const covers = requests.some(
        (row) => row !== decision && row.resolved_at && row.resolved_at.getTime() <= reviewedAt,
      );
      return {
        document,
        requests: awaiting,
        retained: decision && covers ? [...awaiting, decision] : awaiting,
      };
    });
  }

  /** Un pendiente por titular, en su negativa más reciente: las anteriores vencen antes. */
  private async selectManualReviews(
    manager: EntityManager,
    today: string,
  ): Promise<Array<{ partyId: string; requestId: string; failure: RetentionExpiryReason | null }>> {
    const pending: Awaited<ReturnType<RetentionExpiryService['selectManualReviews']>> = [];
    for (const { document, requests } of await this.awaitingReviews(manager)) {
      if (requests.length === 0) continue;
      const partyIds = new Set(requests.map((row) => row.party_id));
      let applies = false;
      let failure: RetentionExpiryReason | null = null;
      try {
        await this.withSavepoint(manager, 'hexp_revision', async () => {
          if (document.hmac) {
            if (!this.titularPartyPort) throw new Error('Titular party port is not registered');
            // El contrato de una ficha repetida también sustentó la negativa.
            const parties = await this.titularPartyPort.findByDocument(
              document.type,
              document.hmac,
              { manager, lock: false },
            );
            for (const party of parties) if (party.sameType) partyIds.add(party.id);
          }
          for (const partyId of partyIds) {
            try {
              applies ||= (
                await this.duty.evaluate(
                  manager,
                  partyId,
                  document,
                  new Date(`${today}T12:00:00-05:00`),
                )
              ).applies;
            } catch (error) {
              const reason = this.toReasonCode(error);
              // Un reloj sin fecha lo aclara la misma persona; lo demás es una falla del sistema.
              if (reason !== 'CONTRACT_UNRECONCILED' && reason !== 'FISCAL_UNRECONCILED') {
                throw error;
              }
            }
          }
        });
      } catch (error) {
        failure = this.toReasonCode(error);
      }
      if (!applies) {
        pending.push({ partyId: requests[0]!.party_id, requestId: requests[0]!.id, failure });
      }
    }
    return pending;
  }

  /** Descartados con el plazo cumplido y sin anonimizar, en el orden del lote. Solo mira lo barato. */
  private async dueProspects(
    manager: EntityManager,
    today: string,
    expedienteIds?: string[],
  ): Promise<{ scanned: number; due: DueProspect[] }> {
    const details = expedienteIds
      ? await this.standingPort.findProspectDiscard(expedienteIds, { manager })
      : await this.standingPort.listProspectDiscard({ manager });
    const years = await this.policyYears(manager, PROSPECT_RETENTION_CATEGORY);
    const due = details.flatMap((detail): DueProspect[] => {
      // B4-R2 B-3: sin fecha de descarte verificable no se salta en silencio ni se inventa: queda
      // en ATTENTION_REQUIRED con PROSPECT_UNRECONCILED.
      const eligibleOn = detail.discardedAt
        ? addCalendarMonths(toBogotaCivilDate(detail.discardedAt), years * 12)
        : today;
      if (detail.hasContract || eligibleOn > today) return [];
      return [
        {
          expedienteId: detail.expedienteId,
          eligibleOn,
          hasSubscriber: detail.hasSubscriber,
          unreconciled: detail.discardedAt ? null : 'PROSPECT_UNRECONCILED',
        },
      ];
    });
    const rows = (await manager.query(
      `SELECT target_id::text AS id FROM privacy_retention_expiry_runs
        WHERE tipo = 'TITULAR' AND estado = 'COMPLETE' AND rules_version = $1
          AND target_id = ANY($2::uuid[])`,
      [RETENTION_EXPIRY_RULES_VERSION, due.map((item) => item.expedienteId)],
    )) as Array<{ id: string }>;
    const complete = new Set(rows.map((row) => row.id));
    return {
      scanned: details.length,
      due: due
        .filter((item) => !complete.has(item.expedienteId))
        .sort((a, b) =>
          `${a.eligibleOn}${a.expedienteId}` < `${b.eligibleOn}${b.expedienteId}` ? -1 : 1,
        ),
    };
  }

  /**
   * Única decisión sobre un prospecto vencido, para la vista previa, los conteos y el proceso. Mira
   * todas las fichas y los suscriptores con su documento o su NIT fiscal:
   * - un deber vigente en lo que se prueba que es suyo, o una PQR de una oportunidad con su número,
   *   lo conserva;
   * - si no, un plazo sin conciliar o cualquier duda de identidad queda para revisión;
   * - sin nada de eso, vence.
   */
  private async decideProspects(
    manager: EntityManager,
    items: DueProspect[],
    today: string,
    /** Suscriptores ilegibles de los que ya se avisó en este lote. */
    warned = new Set<string>(),
  ): Promise<Map<string, ProspectDecision>> {
    const decisions = new Map<string, ProspectDecision>();
    const none = { partyIds: [], subscriberIds: [], expedienteIds: [], documents: [] };
    for (const { expedienteId, unreconciled } of items)
      if (unreconciled) decisions.set(expedienteId, { ...none, outcome: unreconciled });
    const pending = items.filter((item) => !item.unreconciled);
    if (pending.length === 0) return decisions;
    const ids = pending.map((item) => item.expedienteId);
    let identities: ProspectIdentity[] = [];
    let parties: PartyNumber[] = [];
    try {
      await this.withSavepoint(manager, 'hexp_identidad', async () => {
        if (!this.erasurePort) throw new Error('Personal data erasure port is not registered');
        identities = await this.erasurePort.prospectIdentities(ids, { manager });
        const hmacs = identities.flatMap(({ documents, subscribers }) => [
          ...documents.flatMap((document) => [...document.hmacs, ...document.doubtful]),
          // Para saber si al que no se puede leer lo identifica su ficha.
          ...subscribers.flatMap(({ unreadable, hmac }) => (unreadable && hmac ? [hmac] : [])),
        ]);
        if (hmacs.length === 0) return;
        if (!this.titularPartyPort) throw new Error('Titular party port is not registered');
        parties = await this.titularPartyPort.findByNumbers([...new Set(hmacs)], { manager });
      });
    } catch (error) {
      if (isBusy(error)) throw error;
      const outcome = this.toReasonCode(error);
      for (const id of ids) decisions.set(id, { ...none, outcome });
      return decisions;
    }
    const identityOf = new Map(identities.map((identity) => [identity.expedienteId, identity]));
    const partiesOf = new Map<string | null, PartyNumber[]>();
    for (const party of parties)
      partiesOf.set(party.hmac, [...(partiesOf.get(party.hmac) ?? []), party]);
    // Por mitades: una lectura descarta a todos los que no tienen PQR.
    const pqrOf = new Map<string, true | RetentionExpiryReason>();
    const findPqr = async (group: string[]): Promise<void> => {
      const expedienteIds = group.flatMap((id) => [
        id,
        ...(identityOf.get(id)?.otherExpedienteIds ?? []),
      ]);
      let found: true | RetentionExpiryReason = true;
      try {
        const retained = await this.withSavepoint(manager, 'hexp_pqr', () =>
          this.hasProspectDuty(manager, [...new Set(expedienteIds)], today),
        );
        if (!retained) return;
      } catch (error) {
        if (isBusy(error)) throw error;
        found = this.toReasonCode(error);
      }
      if (group.length === 1) {
        pqrOf.set(group[0]!, found);
        return;
      }
      const half = Math.ceil(group.length / 2);
      await findPqr(group.slice(0, half));
      await findPqr(group.slice(half));
    };
    await findPqr(ids);
    // Una PQR en una oportunidad de número ilegible puede ser de la misma persona: es una duda.
    let illegiblePqr: boolean | RetentionExpiryReason = false;
    const illegibleOthers = identities.flatMap((identity) => identity.illegibleExpedienteIds ?? []);
    if (illegibleOthers.length > 0) {
      try {
        illegiblePqr = await this.withSavepoint(manager, 'hexp_pqr', () =>
          this.hasProspectDuty(manager, [...new Set(illegibleOthers)], today),
        );
      } catch (error) {
        if (isBusy(error)) throw error;
        illegiblePqr = this.toReasonCode(error);
      }
    }
    const now = new Date(`${today}T12:00:00-05:00`);
    const illegibleIds = new Set<string>();
    for (const { expedienteId, hasSubscriber } of pending) {
      const {
        documents = [],
        unreadable = false,
        subscribers = [],
        otherExpedienteIds: expedienteIds = [],
        illegibleExpedienteIds: illegibleExpedientes = [],
      } = identityOf.get(expedienteId) ?? {};
      const forms = documents.flatMap(({ hmacs, doubtful }) => [...hmacs, ...doubtful]);
      const owned: Array<{ partyId: string | null; document: TitularDocument }> = [];
      let doubt = unreadable || hasSubscriber || (forms.length > 0 && partiesOf.has(null));
      for (const party of new Set(forms.flatMap((form) => partiesOf.get(form) ?? []))) {
        const match = matchProspectDocument(documents, { type: party.type, hmacs: [party.hmac!] });
        if (match?.proven) owned.push({ partyId: party.id, document: match.document });
        else if (match) doubt = true;
      }
      const own = documents.flatMap(({ type, hmacs }) => hmacs.map((hmac) => ({ type, hmac })));
      // El principal puede no tener tipo aunque lo pruebe el otro.
      const typed = own.find(({ type }) => type);
      const partyIds = owned.map(({ partyId }) => partyId!);
      // La ficha de un suscriptor suyo también lo es, con todos los demás que tenga.
      for (const { partyId, proven: isOwn } of subscribers)
        if (isOwn && partyId && !partyIds.includes(partyId)) {
          partyIds.push(partyId);
          owned.push({ partyId, document: typed! });
        }
      const others = subscribers.filter(
        ({ partyId, hmac, unreadable: illegible }) =>
          !partyId ||
          (!partyIds.includes(partyId) &&
            // Al que no se puede leer solo lo descarta su ficha si tiene la misma huella.
            !(illegible && hmac && partiesOf.get(hmac)?.some(({ id }) => id === partyId))),
      );
      const proven = others.filter((subscriber) => subscriber.proven);
      doubt ||= proven.length < others.length;
      for (const { id, unreadable: illegible } of others) if (illegible) illegibleIds.add(id);
      if (proven.length > 0 && owned.length === 0) owned.push({ partyId: null, document: typed! });
      const pqr = pqrOf.get(expedienteId) ?? null;
      let retained = pqr === true;
      let reason = pqr === true ? null : pqr;
      for (const { partyId, document } of owned) {
        if (retained) break;
        try {
          retained = await this.withSavepoint(
            manager,
            'hexp_deber',
            async () => (await this.duty.evaluate(manager, partyId, document, now, proven)).applies,
          );
        } catch (error) {
          if (isBusy(error)) throw error;
          reason ??= this.toReasonCode(error);
        }
      }
      if (illegibleExpedientes.length > 0) {
        if (illegiblePqr === true) doubt = true;
        else if (illegiblePqr) reason ??= illegiblePqr;
      }
      decisions.set(expedienteId, {
        outcome: retained ? 'RETAIN' : (reason ?? (doubt ? 'UNRECONCILED_SCOPE' : 'EXPIRE')),
        partyIds,
        subscriberIds: proven.map((subscriber) => subscriber.id),
        expedienteIds,
        documents: own,
      });
    }
    const unwarned = [...illegibleIds].filter((id) => !warned.has(id));
    for (const id of unwarned) warned.add(id);
    if (unwarned.length > 0)
      this.logger.warn(
        `${unwarned.length} suscriptor(es) con un número de documento ilegible dejan prospectos en revisión: corrígelos. Identificadores (máximo 20): ${unwarned.slice(0, 20).join(', ')}.`,
      );
    return decisions;
  }

  private async selectProspectos(
    manager: EntityManager,
    today: string,
  ): Promise<{
    scanned: number;
    eligible: Array<{
      expedienteId: string;
      eligibleOn: string;
      unreconciled: RetentionExpiryReason | null;
    }>;
  }> {
    const { scanned, due } = await this.dueProspects(manager, today);
    const decisions = await this.decideProspects(manager, due, today);
    return {
      scanned,
      eligible: due.flatMap(({ expedienteId, eligibleOn }) => {
        const { outcome } = decisions.get(expedienteId)!;
        if (outcome === 'RETAIN') return [];
        return [{ expedienteId, eligibleOn, unreconciled: outcome === 'EXPIRE' ? null : outcome }];
      }),
    };
  }

  private async selectSolicitudes(
    manager: EntityManager,
    today: string,
    cursor: RetentionExpiryCursor | null,
    onlyId: string | null = null,
  ): Promise<{
    scanned: number;
    sinCierre: number;
    /** Todas las vencidas, también las anteriores al cursor. */
    due: string[];
    eligible: Array<{
      requestId: string;
      partyId: string | null;
      anchor: string | null;
      eligibleOn: string;
      alreadyComplete: boolean;
      unreconciled: RetentionExpiryReason | null;
    }>;
  }> {
    const rows = (await manager.query(
      `SELECT r.id::text AS id, r.status AS status, r.party_id::text AS party_id,
              r.resolved_at AS resolved_at, r.closed_at AS closed_at,
              r.minimized_at AS minimized_at,
              (r.id = ANY($2::uuid[]) OR EXISTS (
                SELECT 1 FROM unnest($1::uuid[]) AS blocked(party_id)
                 WHERE ${BLOCKING_SUPPRESSION_SQL})) AS retained
         FROM data_subject_requests r
        WHERE r.status IN ('RESUELTA', 'NO_PROCEDENTE', 'TRASLADADA', 'DESISTIDA')
          AND r.minimized_at IS NULL AND ($3::uuid IS NULL OR r.id = $3::uuid)
        ORDER BY COALESCE(r.closed_at, r.resolved_at), r.id`,
      [
        await this.blockedPartyIds(manager),
        (await this.awaitingReviews(manager)).flatMap(({ retained }) =>
          retained.map((row) => row.id),
        ),
        onlyId,
      ],
    )) as Array<{
      id: string;
      status: string;
      party_id: string | null;
      resolved_at: Date | string | null;
      closed_at: Date | string | null;
      minimized_at: Date | string | null;
      retained: boolean | null;
    }>;
    const years = await this.policyYears(manager, REQUEST_RETENTION_CATEGORY);
    const eligible: Awaited<ReturnType<RetentionExpiryService['selectSolicitudes']>>['eligible'] =
      [];
    const due: string[] = [];
    let sinCierre = 0;
    for (const row of rows) {
      const raw =
        row.status === 'RESUELTA' || row.status === 'NO_PROCEDENTE'
          ? row.resolved_at
          : row.closed_at;
      if (!raw) sinCierre += 1;
      // Es la referencia que necesita la fase TITULAR o la revisión manual: espera a que se cierre la
      // marca o se decida. Sin fecha de cierre sigue adelante, para no esconder esa incidencia.
      else if (row.retained) continue;
      // B4-R2 B-3: una solicitud terminal sin cierre verificable no se
      // minimiza ni se salta en silencio: el lote deja ATTENTION_REQUIRED
      // con MISSING_REQUEST_CLOSURE y nunca inventa la fecha.
      const anchor = raw ? toBogotaCivilDate(new Date(raw).toISOString()) : null;
      const eligibleOn = anchor ? addCalendarMonths(anchor, years * 12) : today;
      if (eligibleOn > today) continue;
      due.push(row.id);
      if (
        cursor &&
        (eligibleOn < cursor.eligibleOn || (eligibleOn === cursor.eligibleOn && row.id < cursor.id))
      )
        continue;
      eligible.push({
        requestId: row.id,
        partyId: row.party_id,
        anchor,
        eligibleOn,
        alreadyComplete: await this.isComplete(manager, 'REQUEST', row.id),
        unreconciled: anchor ? null : 'MISSING_REQUEST_CLOSURE',
      });
    }
    // Orden estable (eligibleOn, id) para que el cursor no salte objetivos.
    eligible.sort((a, b) =>
      a.eligibleOn === b.eligibleOn
        ? a.requestId < b.requestId
          ? -1
          : 1
        : a.eligibleOn < b.eligibleOn
          ? -1
          : 1,
    );
    return { scanned: rows.length, sinCierre, due, eligible };
  }

  // -- Ejecución por fase --------------------------------------------------

  /** Crea la tarea de revisión que le falte a cada pendiente; no anonimiza a nadie. */
  private async openManualReviews(
    manager: EntityManager,
    today: string,
    dryRun: boolean,
  ): Promise<{ failed: number; reasons: Partial<Record<RetentionExpiryReason, number>> }> {
    const reasons: Partial<Record<RetentionExpiryReason, number>> = {};
    const requestIds: string[] = [];
    let failed = 0;
    for (const { requestId, failure } of await this.selectManualReviews(manager, today)) {
      if (failure) {
        failed += 1;
        reasons[failure] = (reasons[failure] ?? 0) + 1;
      } else requestIds.push(requestId);
    }
    if (!dryRun && requestIds.length > 0) {
      await manager.query(
        `INSERT INTO data_subject_request_tasks (request_id, kind, due_at)
         SELECT target.id, 'REVISAR_SUPRESION_NEGADA', $2::date
           FROM unnest($1::uuid[]) AS target(id)
          WHERE NOT EXISTS (
                  SELECT 1 FROM data_subject_request_tasks task
                   WHERE task.request_id = target.id AND task.kind = 'REVISAR_SUPRESION_NEGADA')`,
        [requestIds, addColombiaBusinessDays(today, MANUAL_REVIEW_SLA_BUSINESS_DAYS)],
      );
    }
    return { failed, reasons };
  }

  private async runTitulares(
    manager: EntityManager,
    actorId: string,
    today: string,
    remaining: { count: number },
    cursor: RetentionExpiryCursor | null,
    action: RetentionExpiryAction,
  ): Promise<{
    nextCursor: RetentionExpiryCursor | null;
    needsAttention: boolean;
    titulares: number;
    failed: number;
    reasons: Partial<Record<RetentionExpiryReason, number>>;
  }> {
    const outcome = {
      nextCursor: null as RetentionExpiryCursor | null,
      needsAttention: false,
      titulares: 0,
      failed: 0,
      reasons: {} as Partial<Record<RetentionExpiryReason, number>>,
    };
    const { eligible, due, unusable } = await this.selectTitulares(manager, today, cursor);
    // Al bloqueado sin solicitud utilizable no se le quita el aviso: sigue pendiente por esa causa.
    if (action !== 'dry-run')
      await this.retireLedger(
        manager,
        'titulares',
        `tipo = 'TITULAR' AND request_id IS NOT NULL AND target_id <> ALL($2::uuid[])
          AND (estado = 'PENDING' OR target_id <> ALL($3::uuid[]))`,
        [due, unusable],
      );
    for (const item of eligible) {
      if (remaining.count <= 0) {
        outcome.nextCursor = { phase: 'TITULAR', eligibleOn: item.eligibleOn, id: item.orderId };
        return outcome;
      }
      if (item.alreadyComplete) continue;
      remaining.count -= 1;
      if (action === 'classify') {
        try {
          const blocker = await this.titularBlocker(manager, item);
          if (await this.classify(manager, 'TITULAR', item.partyId, item, blocker, outcome))
            outcome.titulares += 1;
        } catch (error) {
          // Alguien lo está usando: queda como estaba hasta la próxima corrida.
          if (!isBusy(error)) throw error;
          outcome.needsAttention = true;
        }
        continue;
      }
      outcome.titulares += 1;
      if (action === 'dry-run') continue;
      const reason = await this.inSavepoint(
        manager,
        `hexp_t_${outcome.titulares}`,
        {
          tipo: 'TITULAR',
          targetId: item.partyId,
          requestId: item.requestId,
          eligibleOn: item.eligibleOn,
        },
        () => this.processTitular(manager, actorId, item),
      );
      if (reason) {
        outcome.failed += 1;
        outcome.reasons[reason] = (outcome.reasons[reason] ?? 0) + 1;
      }
    }
    return outcome;
  }

  private async runProspectos(
    manager: EntityManager,
    actorId: string,
    today: string,
    remaining: { count: number },
    cursor: RetentionExpiryCursor | null,
    action: RetentionExpiryAction,
  ): Promise<{
    nextCursor: RetentionExpiryCursor | null;
    needsAttention: boolean;
    prospectos: number;
    failed: number;
    reasons: Partial<Record<RetentionExpiryReason, number>>;
  }> {
    const outcome = {
      nextCursor: null as RetentionExpiryCursor | null,
      needsAttention: false,
      prospectos: 0,
      failed: 0,
      reasons: {} as Partial<Record<RetentionExpiryReason, number>>,
    };
    const { due } = await this.dueProspects(manager, today);
    const pending = due.filter(
      (item) =>
        !cursor ||
        item.eligibleOn > cursor.eligibleOn ||
        (item.eligibleOn === cursor.eligibleOn && item.expedienteId >= cursor.id),
    );
    const cursorAt = ({ eligibleOn, expedienteId: id }: DueProspect): RetentionExpiryCursor => ({
      phase: 'PROSPECTO',
      eligibleOn,
      id,
    });
    const retained: string[] = [];
    const warned = new Set<string>();
    // Por grupos: un lote no decide sobre los que no va a alcanzar.
    for (let from = 0; from < pending.length && !outcome.nextCursor; from += PROSPECT_GROUP) {
      if (remaining.count <= 0) {
        outcome.nextCursor = cursorAt(pending[from]!);
        break;
      }
      const group = pending.slice(from, from + PROSPECT_GROUP);
      const decisions = await this.decideProspects(manager, group, today, warned);
      const expiring: DueProspect[] = [];
      for (const item of group) {
        const decision = decisions.get(item.expedienteId)!.outcome;
        if (decision === 'RETAIN') {
          retained.push(item.expedienteId);
          continue;
        }
        if (remaining.count <= 0) {
          outcome.nextCursor = cursorAt(item);
          break;
        }
        if (decision === 'EXPIRE') {
          remaining.count -= 1;
          if (action === 'apply') {
            expiring.push(item);
            continue;
          }
          outcome.prospectos += 1;
          if (action === 'classify')
            await this.classify(manager, 'TITULAR', item.expedienteId, item, null, outcome);
        } else if (action !== 'dry-run') {
          await this.failProspect(manager, item, decision, outcome);
        }
      }
      retained.push(
        ...(await this.expireProspects(
          manager,
          actorId,
          today,
          expiring,
          decisions,
          warned,
          outcome,
        )),
      );
    }
    if (action !== 'dry-run')
      await this.retireLedger(
        manager,
        'prospectos',
        `tipo = 'TITULAR' AND request_id IS NULL
          AND (target_id = ANY($2::uuid[]) OR target_id <> ALL($3::uuid[]))`,
        [retained, due.map((item) => item.expedienteId)],
      );
    return outcome;
  }

  private async failProspect(
    manager: EntityManager,
    item: DueProspect,
    reason: RetentionExpiryReason,
    outcome: { failed: number; reasons: Partial<Record<RetentionExpiryReason, number>> },
  ): Promise<void> {
    await this.fail(manager, 'TITULAR', item.expedienteId, null, item.eligibleOn, reason);
    outcome.failed += 1;
    outcome.reasons[reason] = (outcome.reasons[reason] ?? 0) + 1;
  }

  /**
   * Toma a los elegidos, vuelve a decidir con todo tomado y anonimiza a los que siguen vencidos.
   * Devuelve los que ahora se conservan. El que otra sesión está usando, o que cambió, queda sin fila
   * para la próxima corrida.
   */
  private async expireProspects(
    manager: EntityManager,
    actorId: string,
    today: string,
    items: DueProspect[],
    decisions: Map<string, ProspectDecision>,
    warned: Set<string>,
    outcome: {
      needsAttention: boolean;
      prospectos: number;
      failed: number;
      reasons: Partial<Record<RetentionExpiryReason, number>>;
    },
    trail?: DecisionTrail,
  ): Promise<string[]> {
    const locked: string[] = [];
    for (const item of items) {
      const { partyIds, subscriberIds, documents, ...others } = decisions.get(item.expedienteId)!;
      const { expedienteId } = item;
      const expedienteIds = [expedienteId, ...others.expedienteIds];
      const scope = { expedienteIds, partyIds, subscriberIds, documents };
      try {
        const taken = await this.withSavepoint(manager, 'hexp_cerrojo', () =>
          this.erasurePort!.tryLockProspect(scope, { manager }),
        );
        if (taken) locked.push(expedienteId);
        else outcome.needsAttention = true;
      } catch (error) {
        if (trail && isBusy(error)) throw error;
        await this.failProspect(manager, item, this.toReasonCode(error), outcome);
      }
    }
    if (locked.length === 0) return [];
    const { due } = await this.dueProspects(manager, today, locked);
    const current = await this.decideProspects(manager, due, today, warned);
    for (const item of due) {
      const before = decisions.get(item.expedienteId)!;
      const now = current.get(item.expedienteId)!;
      const decision = now.outcome;
      if (decision === 'RETAIN') continue;
      // Lo suyo que apareció después no está tomado.
      if (
        (['partyIds', 'subscriberIds', 'expedienteIds'] as const).some((key) =>
          now[key].some((id) => !before[key].includes(id)),
        )
      ) {
        outcome.needsAttention = true;
        continue;
      }
      outcome.prospectos += 1;
      if (decision !== 'EXPIRE') {
        await this.failProspect(manager, item, decision, outcome);
        continue;
      }
      const reason = await this.inSavepoint(
        manager,
        `hexp_p_${outcome.prospectos}`,
        {
          tipo: 'TITULAR',
          targetId: item.expedienteId,
          requestId: null,
          eligibleOn: item.eligibleOn,
        },
        () => this.anonymizeProspect(manager, actorId, item, trail),
        Boolean(trail),
      );
      if (reason) {
        outcome.failed += 1;
        outcome.reasons[reason] = (outcome.reasons[reason] ?? 0) + 1;
      }
    }
    return locked.filter((id) => (current.get(id)?.outcome ?? 'RETAIN') === 'RETAIN');
  }

  private async runSolicitudes(
    manager: EntityManager,
    actorId: string,
    today: string,
    remaining: { count: number },
    cursor: RetentionExpiryCursor | null,
    action: RetentionExpiryAction,
  ): Promise<{
    nextCursor: RetentionExpiryCursor | null;
    needsAttention: boolean;
    solicitudes: number;
    failed: number;
    reasons: Partial<Record<RetentionExpiryReason, number>>;
  }> {
    const outcome = {
      nextCursor: null as RetentionExpiryCursor | null,
      needsAttention: false,
      solicitudes: 0,
      failed: 0,
      reasons: {} as Partial<Record<RetentionExpiryReason, number>>,
    };
    const { eligible, due } = await this.selectSolicitudes(manager, today, cursor);
    if (action !== 'dry-run')
      await this.retireLedger(
        manager,
        'solicitudes',
        `tipo = 'REQUEST' AND target_id <> ALL($2::uuid[])`,
        [due],
      );
    for (const item of eligible) {
      if (remaining.count <= 0) {
        outcome.nextCursor = {
          phase: 'SOLICITUD',
          eligibleOn: item.eligibleOn,
          id: item.requestId,
        };
        return outcome;
      }
      if (item.alreadyComplete) continue;
      remaining.count -= 1;
      if (action === 'classify') {
        const blocker = await this.requestBlocker(manager, item);
        if (await this.classify(manager, 'REQUEST', item.requestId, item, blocker, outcome))
          outcome.solicitudes += 1;
        continue;
      }
      if (item.unreconciled) {
        if (action === 'dry-run') continue;
        const reason = await this.fail(
          manager,
          'REQUEST',
          item.requestId,
          null,
          item.eligibleOn,
          item.unreconciled,
        );
        outcome.failed += 1;
        outcome.reasons[reason] = (outcome.reasons[reason] ?? 0) + 1;
        continue;
      }
      outcome.solicitudes += 1;
      if (action === 'dry-run') continue;
      const reason = await this.inSavepoint(
        manager,
        `hexp_s_${outcome.solicitudes}`,
        { tipo: 'REQUEST', targetId: item.requestId, requestId: null, eligibleOn: item.eligibleOn },
        () => this.processSolicitud(manager, actorId, item, today),
      );
      if (reason === 'REQUEST_ACTIVE_HOLD') outcome.needsAttention = true;
      if (reason) {
        outcome.failed += reason === 'REQUEST_ACTIVE_HOLD' ? 0 : 1;
        outcome.reasons[reason] = (outcome.reasons[reason] ?? 0) + 1;
      }
    }
    return outcome;
  }

  /** Anota la decisión pendiente o su duda; devuelve si espera la decisión. No toca nada más. */
  private async classify(
    manager: EntityManager,
    tipo: 'TITULAR' | 'REQUEST',
    targetId: string,
    item: { requestId?: string; eligibleOn: string },
    blocker: RetentionExpiryReason | null,
    outcome: { failed: number; reasons: Partial<Record<RetentionExpiryReason, number>> },
  ): Promise<boolean> {
    const requestId = tipo === 'TITULAR' ? (item.requestId ?? null) : null;
    if (!blocker) {
      await this.writeLedger(manager, tipo, targetId, requestId, item.eligibleOn, 'PENDING', 0);
      return true;
    }
    await this.fail(manager, tipo, targetId, requestId, item.eligibleOn, blocker);
    outcome.failed += 1;
    outcome.reasons[blocker] = (outcome.reasons[blocker] ?? 0) + 1;
    return false;
  }

  /**
   * Lo que impide anonimizar a un titular ya sin deberes. Calcular el alcance toma sus filas: se
   * revierte siempre para soltarlas en el acto, y no espera a quien las esté usando.
   */
  private async titularBlocker(
    manager: EntityManager,
    item: {
      partyId: string;
      requestId: string;
      document: TitularDocument | null;
      unreconciled: RetentionExpiryReason | null;
    },
  ): Promise<RetentionExpiryReason | null> {
    if (item.unreconciled || !item.document) return item.unreconciled ?? 'UNRECONCILED_SCOPE';
    await manager.query('SAVEPOINT hexp_alcance');
    try {
      await manager.query(`SET LOCAL lock_timeout = '200ms'`);
      const scope = await this.titularScope(manager, item, item.document, false);
      return typeof scope === 'string' ? scope : null;
    } catch (error) {
      if (isBusy(error)) throw error;
      return this.toReasonCode(error);
    } finally {
      await manager.query('ROLLBACK TO SAVEPOINT hexp_alcance');
      await manager.query('RELEASE SAVEPOINT hexp_alcance');
    }
  }

  private async requestBlocker(
    manager: EntityManager,
    item: {
      requestId: string;
      partyId: string | null;
      unreconciled: RetentionExpiryReason | null;
    },
  ): Promise<RetentionExpiryReason | null> {
    if (item.unreconciled) return item.unreconciled;
    return (await this.isRequestHeld(manager, item.requestId, item.partyId))
      ? 'REQUEST_ACTIVE_HOLD'
      : null;
  }

  private mergeOutcome(
    result: RetentionExpiryBatchResult,
    outcome: {
      titulares?: number;
      prospectos?: number;
      solicitudes?: number;
      failed: number;
      reasons: Partial<Record<RetentionExpiryReason, number>>;
    },
  ): void {
    result.counts.titulares += outcome.titulares ?? 0;
    result.counts.prospectos += outcome.prospectos ?? 0;
    result.counts.solicitudes += outcome.solicitudes ?? 0;
    result.counts.failed += outcome.failed;
    for (const [reason, count] of Object.entries(outcome.reasons)) {
      const key = reason as RetentionExpiryReason;
      result.reasonCounts[key] = (result.reasonCounts[key] ?? 0) + (count ?? 0);
    }
  }

  // -- Actos por objetivo (un savepoint cada uno) ---------------------------

  /**
   * Documento de la ficha, o null si el titular no presentó ninguna solicitud sobre ella (la de otra
   * ficha solo la bloqueó como repetida) o si alguna suya trae otro número. Una ficha ya anonimizada
   * perdió el suyo: vale el de las solicitudes que la bloquean, si es uno solo.
   */
  private async titularDocument(
    manager: EntityManager,
    partyId: string,
    rows: SuppressionRow[],
  ): Promise<TitularDocument | null> {
    if (!this.erasurePort) return null;
    const party = await this.erasurePort.titularDocument(partyId, { manager });
    const own = rows.filter(
      (row) => row.requester_kind === 'TITULAR' && (party.anonymized || row.party_id === partyId),
    );
    const document = (party.anonymized && own.find((row) => row.hmac)) || party;
    return own.length > 0 && own.every((row) => isTitularNumberReconciled(row, document))
      ? document
      : null;
  }

  private async processTitular(
    manager: EntityManager,
    actorId: string,
    item: { partyId: string; requestId: string; eligibleOn: string },
    trail?: DecisionTrail,
  ): Promise<RetentionExpiryReason | null> {
    if (!this.erasurePort || !this.titularPartyPort)
      return this.fail(
        manager,
        'TITULAR',
        item.partyId,
        item.requestId,
        item.eligibleOn,
        'PORT_UNAVAILABLE',
      );
    const locked = (await manager.query(
      `SELECT r.id::text AS id, r.party_id::text AS party_id, r.requester_kind AS requester_kind,
              r.requester_document_type AS type, r.requester_document_hmac AS hmac
         FROM data_subject_requests r, (SELECT $1::uuid AS party_id) blocked
        WHERE ${BLOCKING_SUPPRESSION_SQL}
        ORDER BY r.id FOR UPDATE OF r`,
      [item.partyId],
    )) as SuppressionRow[];
    if (!locked.some((row) => row.id === item.requestId)) {
      return this.fail(
        manager,
        'TITULAR',
        item.partyId,
        item.requestId,
        item.eligibleOn,
        'REQUEST_CHANGED',
      );
    }
    const found = await this.titularDocument(manager, item.partyId, locked);
    await this.erasurePort.lockScope(
      {
        requestId: item.requestId,
        partyId: item.partyId,
        requesterDocumentHmac: found?.hmac ?? null,
      },
      { manager },
    );
    if (!(await this.markStillOpen(manager, item.partyId))) {
      return this.fail(
        manager,
        'TITULAR',
        item.partyId,
        item.requestId,
        item.eligibleOn,
        'MARK_NOT_ACTIVE',
      );
    }
    const document = await this.titularDocument(manager, item.partyId, locked);
    if (!document) {
      return this.fail(
        manager,
        'TITULAR',
        item.partyId,
        item.requestId,
        item.eligibleOn,
        'UNRECONCILED_SCOPE',
      );
    }
    const evaluation = await this.duty.evaluate(manager, item.partyId, document);
    if (evaluation.applies) {
      return this.fail(
        manager,
        'TITULAR',
        item.partyId,
        item.requestId,
        item.eligibleOn,
        evaluation.openContract
          ? 'OPEN_CONTRACT'
          : evaluation.contractRetained
            ? 'CONTRACT_RETENTION'
            : evaluation.fiscalRetained
              ? 'FISCAL_RETENTION'
              : 'PQR_RETENTION',
      );
    }
    const scope = await this.titularScope(manager, item, document, true);
    if (typeof scope === 'string')
      return this.fail(manager, 'TITULAR', item.partyId, item.requestId, item.eligibleOn, scope);
    let applied: { changedRows: number; fileKeys: string[] };
    try {
      applied = await this.erasurePort.anonymize({ ...scope, actorId }, { manager });
    } catch (error) {
      if (isBusy(error)) throw error;
      this.logger.warn(`Anonimización revertida: ${summarizeErrorForLog(error)}`);
      return this.fail(
        manager,
        'TITULAR',
        item.partyId,
        item.requestId,
        item.eligibleOn,
        this.toReasonCode(error),
      );
    }
    const { changedRows, fileKeys } = applied;
    await this.closeBlockedMark(manager, item.partyId, item.requestId, actorId);
    await this.writeLedger(
      manager,
      'TITULAR',
      item.partyId,
      item.requestId,
      item.eligibleOn,
      'COMPLETE',
      changedRows,
    );
    await this.record(manager, actorId, item.partyId, {
      operation: 'RETENTION_EXPIRY_TITULAR',
      requestId: item.requestId,
      changedRows,
      ...trail,
    });
    await this.erasurePort.removeFiles(fileKeys);
    return null;
  }

  /** Alcance de la anonimización de un titular, o lo que la impide. */
  private async titularScope(
    manager: EntityManager,
    item: { partyId: string; requestId: string },
    document: TitularDocument,
    lock: boolean,
  ): Promise<
    | RetentionExpiryReason
    | (PersonalDataErasureTarget & { partyId: string; expedienteIds: string[] })
  > {
    if (!this.erasurePort || !this.titularPartyPort) return 'PORT_UNAVAILABLE';
    // Otra ficha con su número, de cualquier tipo, quedaría sin anonimizar o puede ser de otro.
    if (document.hmac) {
      const parties = await this.titularPartyPort.findByDocument(document.type, document.hmac, {
        manager,
        lock,
      });
      if (parties.some((party) => party.id !== item.partyId)) return 'UNRECONCILED_SCOPE';
    }
    const target = {
      requestId: item.requestId,
      partyId: item.partyId,
      requesterDocumentHmac: document.hmac,
      requesterDocumentType: document.type,
    };
    const { blockers, candidateExpedienteIds: expedienteIds } = await this.erasurePort.plan(
      target,
      { manager },
    );
    if (expedienteIds.length > MAX_EXPEDIENTES_PER_OBJECTIVE) return 'TOO_MANY_CANDIDATES';
    // Sin nadie que revise los expedientes con otro tipo de documento, no se anonimiza nada.
    if (blockers.includes('UNRECONCILED_TITULAR') || blockers.includes('TITULAR_DOCUMENT_REVIEW'))
      return 'UNRECONCILED_SCOPE';
    if (blockers.includes('ACTIVE_USER_ACCOUNT')) return 'ACTIVE_ACCOUNT';
    if (blockers.includes('SUPPLIER_PROFILE_LINKED')) return 'SUPPLIER_LINKED';
    // El deber solo mira los contratos de esta ficha y el borrado solo alcanza por documento.
    const reconciled = await this.standingPort.isErasureScopeReconciled(
      item.partyId,
      expedienteIds,
      { manager },
    );
    return reconciled ? { ...target, expedienteIds } : 'UNRECONCILED_SCOPE';
  }

  private async anonymizeProspect(
    manager: EntityManager,
    actorId: string,
    item: DueProspect,
    trail?: DecisionTrail,
  ): Promise<RetentionExpiryReason | null> {
    // P3: el UUID solo alimenta la marca anonymized_request_id del expediente
    // (diseño vigente del adaptador); el ledger guarda request_id NULL.
    const markingId = randomUUID();
    const target = {
      requestId: markingId,
      partyId: null,
      requesterDocumentHmac: null as string | null,
      prospectExpedienteId: item.expedienteId,
    };
    const plan = await this.erasurePort!.plan(target, { manager });
    if (plan.blockers.length > 0)
      return this.fail(
        manager,
        'TITULAR',
        item.expedienteId,
        null,
        item.eligibleOn,
        'UNRECONCILED_SCOPE',
      );
    let applied: { changedRows: number; fileKeys: string[] };
    try {
      applied = await this.erasurePort!.anonymize(
        { ...target, expedienteIds: [item.expedienteId], actorId },
        { manager },
      );
    } catch (error) {
      if (isBusy(error)) throw error;
      this.logger.warn(`Anonimización revertida: ${summarizeErrorForLog(error)}`);
      return this.fail(
        manager,
        'TITULAR',
        item.expedienteId,
        null,
        item.eligibleOn,
        this.toReasonCode(error),
      );
    }
    const { changedRows, fileKeys } = applied;
    await this.writeLedger(
      manager,
      'TITULAR',
      item.expedienteId,
      null,
      item.eligibleOn,
      'COMPLETE',
      changedRows,
    );
    await this.record(manager, actorId, item.expedienteId, {
      operation: 'RETENTION_EXPIRY_PROSPECTO',
      changedRows,
      ...trail,
    });
    await this.erasurePort!.removeFiles(fileKeys);
    return null;
  }

  private async processSolicitud(
    manager: EntityManager,
    actorId: string,
    item: { requestId: string; anchor: string | null; eligibleOn: string },
    today: string,
    trail?: DecisionTrail,
  ): Promise<RetentionExpiryReason | null> {
    const locked = (await manager.query(
      `SELECT id::text AS id, status AS status, party_id::text AS party_id,
              minimized_at AS minimized_at, transferred_to AS transferred_to,
              transfer_destination_kind AS kind,
              transfer_destination_code AS code,
              transfer_destination_name AS name
         FROM data_subject_requests WHERE id = $1 FOR UPDATE`,
      [item.requestId],
    )) as Array<{
      id: string;
      status: string;
      party_id: string | null;
      minimized_at: Date | string | null;
      transferred_to: string | null;
      kind: string | null;
      code: string | null;
      name: string | null;
    }>;
    const current = locked[0];
    if (!current || current.minimized_at) {
      return this.fail(
        manager,
        'REQUEST',
        item.requestId,
        null,
        item.eligibleOn,
        'REQUEST_CHANGED',
      );
    }
    if (await this.isRequestHeld(manager, item.requestId, current.party_id)) {
      return this.fail(
        manager,
        'REQUEST',
        item.requestId,
        null,
        item.eligibleOn,
        'REQUEST_ACTIVE_HOLD',
      );
    }
    const classification = await this.classifyTransfer(
      manager,
      item.requestId,
      current.transferred_to,
      current.kind,
      today,
    );
    if (classification.status === 'CLASSIFICATION_INVALID') {
      return this.fail(
        manager,
        'REQUEST',
        item.requestId,
        null,
        item.eligibleOn,
        'CLASSIFICATION_INVALID',
      );
    }
    const { kind, code, name } = classification;
    await manager.query(
      `UPDATE data_subject_requests SET
         requester_name_encrypted = NULL, requester_document_type = NULL,
         requester_document_encrypted = NULL, requester_contact_encrypted = NULL,
         requester_document_hmac = NULL, requester_evidence_media_id = NULL,
         response_text = NULL, party_id = NULL,
         suspended_contract_ids = '{}', disputed_contract_ids = '{}',
         transfer_destination_kind = $2, transfer_destination_code = $3,
         transfer_destination_name = $4,
         transferred_to = CASE WHEN $2 = 'UNCLASSIFIED' THEN transferred_to ELSE NULL END,
         minimized_at = now(), retention_closed_at = now()
       WHERE id = $1 AND minimized_at IS NULL`,
      [item.requestId, kind, code, name],
    );
    await manager.query(
      `UPDATE data_subject_request_tasks SET note = NULL
        WHERE request_id = $1 AND note IS NOT NULL`,
      [item.requestId],
    );
    await manager.query(
      `UPDATE data_subject_request_events SET reason = NULL
        WHERE request_id = $1 AND reason IS NOT NULL
          AND reason NOT IN ('RESOLVE', 'TRASLADO', 'DESISTIMIENTO', 'PRORROGA', 'REAPERTURA')
          AND reason NOT LIKE 'TAREA_COMPLETADA:%'`,
      [item.requestId],
    );
    await this.writeLedger(
      manager,
      'REQUEST',
      item.requestId,
      null,
      item.eligibleOn,
      'COMPLETE',
      1,
    );
    await this.record(manager, actorId, item.requestId, {
      operation: 'RETENTION_EXPIRY_SOLICITUD',
      transferKind: kind,
      ...trail,
    });
    return kind === 'UNCLASSIFIED' ? 'REQUEST_ACTIVE_HOLD' : null;
  }

  /** Otra solicitud viva del titular o una tarea sin cerrar la retienen. */
  private async isRequestHeld(
    manager: EntityManager,
    requestId: string,
    partyId: string | null,
  ): Promise<boolean> {
    if (partyId) {
      const open = (await manager.query(
        `SELECT 1 FROM data_subject_requests
          WHERE party_id = $1 AND status IN ('RADICADA', 'INCOMPLETA', 'EN_TRAMITE', 'PRORROGADA')
          LIMIT 1`,
        [partyId],
      )) as Array<{ [key: string]: unknown }>;
      if (open.length > 0) return true;
    }
    // La revisión sin decidir ya la retuvo la selección; la que llega aquí quedó sin objeto.
    const pending = (await manager.query(
      `SELECT kind AS kind FROM data_subject_request_tasks
        WHERE request_id = $1 AND done_at IS NULL
          AND kind NOT IN ('CLASIFICAR_DESTINO_TRASLADO', 'REVISAR_SUPRESION_NEGADA')`,
      [requestId],
    )) as Array<{ kind: string }>;
    return pending.length > 0;
  }

  /**
   * Clasificación del traslado (D-EXP-3). Sin texto libre nunca es institución:
   * con destino presente y sin clasificar se retiene como UNCLASSIFIED con
   * tarea de 5 días hábiles; PERSON minimiza todo; una fila ya clasificada
   * conserva su tripleta. `transferred_to` solo sobrevive en UNCLASSIFIED.
   */
  private async classifyTransfer(
    manager: EntityManager,
    requestId: string,
    transferredTo: string | null,
    currentKind: string | null,
    today: string,
  ): Promise<
    | {
        status: 'INSTITUTION' | 'PERSON' | 'UNCLASSIFIED';
        kind: string;
        code: string | null;
        name: string | null;
      }
    | { status: null; kind: null; code: null; name: null }
    | { status: 'CLASSIFICATION_INVALID'; kind: null; code: null; name: null }
  > {
    if (
      currentKind === 'INSTITUTION' ||
      currentKind === 'PERSON' ||
      currentKind === 'UNCLASSIFIED'
    ) {
      const current = (await manager.query(
        `SELECT transfer_destination_code AS code, transfer_destination_name AS name
           FROM data_subject_requests WHERE id = $1`,
        [requestId],
      )) as Array<{ code: string | null; name: string | null }>;
      return {
        status: currentKind,
        kind: currentKind,
        code: current[0]?.code ?? null,
        name: current[0]?.name ?? null,
      };
    }
    if (!transferredTo) return { status: null, kind: null, code: null, name: null };
    if (currentKind)
      return { status: 'CLASSIFICATION_INVALID', kind: null, code: null, name: null };
    const open = (await manager.query(
      `SELECT id::text AS id FROM data_subject_request_tasks
        WHERE request_id = $1 AND kind = 'CLASIFICAR_DESTINO_TRASLADO' AND done_at IS NULL
        LIMIT 1`,
      [requestId],
    )) as Array<{ id: string }>;
    if (open.length === 0) {
      await manager.query(
        `INSERT INTO data_subject_request_tasks (request_id, kind, due_at, note)
         VALUES ($1, 'CLASIFICAR_DESTINO_TRASLADO', $2, NULL)`,
        [requestId, addColombiaBusinessDays(today, CLASSIFICATION_SLA_BUSINESS_DAYS)],
      );
    }
    return { status: 'UNCLASSIFIED', kind: 'UNCLASSIFIED', code: null, name: null };
  }

  // -- Infraestructura -----------------------------------------------------

  /** Un error SQL dentro no deja abortada la transacción del lote. */
  private async withSavepoint<T>(
    manager: EntityManager,
    name: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    await manager.query(`SAVEPOINT ${name}`);
    try {
      const result = await operation();
      await manager.query(`RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (error) {
      await manager.query(`ROLLBACK TO SAVEPOINT ${name}`);
      await manager.query(`RELEASE SAVEPOINT ${name}`);
      throw error;
    }
  }

  private async inSavepoint(
    manager: EntityManager,
    name: string,
    ledger: {
      tipo: 'TITULAR' | 'REQUEST';
      targetId: string;
      requestId: string | null;
      eligibleOn: string;
    },
    operation: () => Promise<RetentionExpiryReason | null>,
    human = false,
  ): Promise<RetentionExpiryReason | null> {
    try {
      return await this.withSavepoint(manager, name, operation);
    } catch (error) {
      // En la decisión de una persona no son motivos del caso: los responde `decideCase`.
      if (human && (isBusy(error) || error instanceof RetentionAuditError)) throw error;
      this.logger.warn(`Caso revertido: ${summarizeErrorForLog(error)}`);
      const reason = this.toReasonCode(error);
      const terminal = reason === 'PARTICIPANT_ERROR' || reason === 'RESIDUAL_MISMATCH';
      // B2-R2: el throw revierte el objetivo, pero el acto queda registrado
      // con su código saneado en lugar de perderse en el resumen en memoria.
      await this.writeLedger(
        manager,
        ledger.tipo,
        ledger.targetId,
        ledger.requestId,
        ledger.eligibleOn,
        terminal ? 'FAILED' : 'ATTENTION_REQUIRED',
        0,
        reason,
      );
      return reason;
    }
  }

  private async fail(
    manager: EntityManager,
    tipo: 'TITULAR' | 'REQUEST',
    targetId: string,
    requestId: string | null,
    eligibleOn: string,
    reason: RetentionExpiryReason,
  ): Promise<RetentionExpiryReason> {
    const terminal = reason === 'PARTICIPANT_ERROR' || reason === 'RESIDUAL_MISMATCH';
    await this.writeLedger(
      manager,
      tipo,
      targetId,
      requestId,
      eligibleOn,
      terminal ? 'FAILED' : 'ATTENTION_REQUIRED',
      0,
      reason,
    );
    return reason;
  }

  private async writeLedger(
    manager: EntityManager,
    tipo: 'TITULAR' | 'REQUEST',
    targetId: string,
    requestId: string | null,
    eligibleOn: string,
    estado: 'PENDING' | 'COMPLETE' | 'FAILED' | 'ATTENTION_REQUIRED',
    changedRows: number,
    reasonCode: RetentionExpiryReason | null = null,
  ): Promise<void> {
    await manager.query(
      `INSERT INTO privacy_retention_expiry_runs
         (tipo, target_id, request_id, eligible_on, rules_version, estado, changed_rows, completed_at, reason_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8)
       ON CONFLICT (tipo, target_id, rules_version) DO UPDATE SET
         estado = EXCLUDED.estado, changed_rows = EXCLUDED.changed_rows,
         completed_at = EXCLUDED.completed_at, eligible_on = EXCLUDED.eligible_on,
         request_id = COALESCE(EXCLUDED.request_id, privacy_retention_expiry_runs.request_id),
          reason_code = EXCLUDED.reason_code
       WHERE privacy_retention_expiry_runs.estado <> 'COMPLETE'
         AND (privacy_retention_expiry_runs.estado <> 'FAILED' OR EXCLUDED.estado = 'COMPLETE')`,
      [
        tipo,
        targetId,
        requestId,
        eligibleOn,
        RETENTION_EXPIRY_RULES_VERSION,
        estado,
        changedRows,
        reasonCode,
      ],
    );
  }

  /**
   * Una fila sin completar solo la reescribe otro intento: se retira la de quien ya no está vencido o
   * ahora se conserva. Las de titulares llevan su solicitud; las de prospectos, no.
   */
  private async retireLedger(
    manager: EntityManager,
    group: 'titulares' | 'prospectos' | 'solicitudes',
    condition: string,
    ids: string[][],
  ): Promise<void> {
    const [removed = []] = (await manager.query(
      `DELETE FROM privacy_retention_expiry_runs
        WHERE estado <> 'COMPLETE' AND rules_version = $1 AND ${condition}
        RETURNING estado`,
      [RETENTION_EXPIRY_RULES_VERSION, ...ids],
    )) as [Array<{ estado: string }>?];
    const failed = removed.filter(({ estado }) => estado === 'FAILED').length;
    if (removed.length > 0)
      this.logger.log(
        `Vencimiento de ${group}: ${removed.length} anotación(es) anterior(es) retirada(s), ${failed} con fallo.`,
      );
  }

  private async isComplete(
    manager: EntityManager,
    tipo: 'TITULAR' | 'REQUEST',
    targetId: string,
  ): Promise<boolean> {
    const rows = (await manager.query(
      `SELECT estado FROM privacy_retention_expiry_runs
        WHERE tipo = $1 AND target_id = $2::uuid AND rules_version = $3`,
      [tipo, targetId, RETENTION_EXPIRY_RULES_VERSION],
    )) as Array<{ estado: string }>;
    return rows[0]?.estado === 'COMPLETE';
  }

  private async saveCursor(
    manager: EntityManager,
    runId: string,
    cursor: RetentionExpiryCursor,
  ): Promise<void> {
    await manager.query(
      `INSERT INTO privacy_retention_expiry_cursors (run_id, phase, last_eligible_on, last_id, updated_at)
       VALUES ($1::uuid, $2, $3, $4::uuid, now())
       ON CONFLICT (run_id) DO UPDATE SET
         phase = EXCLUDED.phase, last_eligible_on = EXCLUDED.last_eligible_on,
         last_id = EXCLUDED.last_id, updated_at = now()`,
      [runId, cursor.phase, cursor.eligibleOn, cursor.id],
    );
  }

  private async loadCursor(
    manager: EntityManager,
    runId: string,
  ): Promise<RetentionExpiryCursor | null> {
    const rows = (await manager.query(
      `SELECT phase AS phase, last_eligible_on::text AS eligible_on, last_id::text AS id
         FROM privacy_retention_expiry_cursors WHERE run_id = $1::uuid`,
      [runId],
    )) as Array<{ phase: RetentionExpiryPhase; eligible_on: string; id: string }>;
    const row = rows[0];
    if (!row || !row.eligible_on || !row.id) return null;
    return { phase: row.phase, eligibleOn: row.eligible_on, id: row.id };
  }

  /** Una vez por lote y antes de seleccionar: lo que se seleccione después ve el plazo confirmado. */
  private async lockPolicies(
    manager: EntityManager,
    strength: 'UPDATE' | 'SHARE' = 'UPDATE',
  ): Promise<void> {
    await manager.query(
      `SELECT category FROM retention_policies WHERE category = ANY($1)
        ORDER BY category FOR ${strength}`,
      [
        [
          'IDENTIFICACION_DIRECCION_CONTRATO_SUSCRIPTOR',
          'FACTURACION_SOPORTES_CONTABLES',
          'PQR_SOPORTES',
          PROSPECT_RETENTION_CATEGORY,
          REQUEST_RETENTION_CATEGORY,
        ],
      ],
    );
  }

  private async policyYears(manager: EntityManager, category: string): Promise<number> {
    const rows = (await manager.query('SELECT years FROM retention_policies WHERE category = $1', [
      category,
    ])) as Array<{ years: number }>;
    const years = Number(rows[0]?.years ?? 0);
    if (!years) throw new Error(`Missing retention policy: ${category}`);
    return years;
  }

  private async markStillOpen(manager: EntityManager, partyId: string): Promise<boolean> {
    const rows = (await manager.query(
      `SELECT event FROM party_privacy_marks
        WHERE party_id = $1 AND mark = 'DATOS_BLOQUEADOS'
        ORDER BY occurred_at DESC, id DESC LIMIT 1 FOR UPDATE`,
      [partyId],
    )) as Array<{ event: string }>;
    return rows[0]?.event === 'OPEN';
  }

  private async closeBlockedMark(
    manager: EntityManager,
    partyId: string,
    requestId: string,
    actorId: string,
  ): Promise<void> {
    if (!(await this.markStillOpen(manager, partyId))) return;
    // now() es el inicio del lote: el cierre quedaría antes de una marca abierta mientras corre.
    await manager.query(
      `INSERT INTO party_privacy_marks (party_id, mark, event, request_id, actor_id, occurred_at)
       VALUES ($1, 'DATOS_BLOQUEADOS', 'CLOSE', $2, $3, clock_timestamp())`,
      [partyId, requestId, actorId],
    );
  }

  /**
   * B4-R2 M-2 (ADR-104): al prospecto se le aplica el reloj completo de
   * PQR_SOPORTES, igual que al titular: retiene toda PQR pendiente y la
   * respondida hasta 3 años (catálogo) desde la notificación o la respuesta.
   * Los soportes se conservan por la PQR, no por el tipo de titular.
   */
  private async hasProspectDuty(
    manager: EntityManager,
    expedienteIds: string[],
    today: string,
  ): Promise<boolean> {
    if (!this.pqrRetentionPort) throw new Error('PQR retention port is not registered');
    return hasPqrConservationDuty(
      this.pqrRetentionPort,
      { subscriberIds: [], contractIds: [], expedienteIds },
      manager,
      today,
    );
  }

  private oldestEligible(dates: string[]): string | null {
    return dates.length > 0 ? ([...dates].sort()[0] ?? null) : null;
  }

  private toReasonCode(error: unknown): RetentionExpiryReason {
    const message = error instanceof Error ? error.message : String(error);
    if (/CONTRACT_UNRECONCILED/i.test(message)) return 'CONTRACT_UNRECONCILED';
    if (/FISCAL_UNRECONCILED/i.test(message)) return 'FISCAL_UNRECONCILED';
    if (/retention policy/i.test(message)) return 'MISSING_POLICY';
    if (/not registered|no.+disponible|ServiceUnavailable/i.test(message))
      return 'PORT_UNAVAILABLE';
    if (/UNRECONCILED_TITULAR|sin conciliar|datos del titular cambiaron/i.test(message))
      return 'UNRECONCILED_SCOPE';
    if (/ACTIVE_USER_ACCOUNT|cuenta.*activa/i.test(message)) return 'ACTIVE_ACCOUNT';
    if (/SUPPLIER_PROFILE_LINKED|proveedor/i.test(message)) return 'SUPPLIER_LINKED';
    if (/500 expedientes|TOO_MANY/i.test(message)) return 'TOO_MANY_CANDIDATES';
    if (/VERIFICATION_FAILED|residual/i.test(message)) return 'RESIDUAL_MISMATCH';
    if (/column|relation|schema/i.test(message)) return 'SCHEMA_INCOMPATIBLE';
    return 'PARTICIPANT_ERROR';
  }
}
