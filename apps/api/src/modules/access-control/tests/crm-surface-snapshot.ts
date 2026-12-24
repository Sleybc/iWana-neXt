import { Reflector } from '@nestjs/core';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { TenantContext } from '@iwana/db';
import { AccessPermissionKey } from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ContractsController } from '../../crm/contracts/contracts.controller';
import { ExpedientesController } from '../../crm/expedientes/expedientes.controller';
import {
  CONSENT_FIELD_GROUPS,
  CONTACT_ATTEMPT_FIELD_GROUPS,
  COVERAGE_CHECK_FIELD_GROUPS,
  EXPEDIENTE_FIELD_GROUPS,
  STATUS_CHANGE_FIELD_GROUPS,
} from '../../crm/crm-personal-projection';
import { ContractsPortalSearchProvider } from '../../crm/portal-search/contracts-portal-search.provider';
import { OpportunitiesPortalSearchProvider } from '../../crm/portal-search/opportunities-portal-search.provider';
import { SUBSCRIBER_360_CONTRACT_FIELD_GROUPS } from '../../crm/subscribers/subscriber-projection';
import { describeFields } from './subscriber-surface-snapshot';

/**
 * Foto de campos y modos de búsqueda de contratos y expedientes por categoría (ADR-120 ola 5,
 * B1, SR5-04 y SR5-08). Ejecuta los handlers reales, con los interceptores que declaran, sobre
 * servicios de prueba que devuelven un titular con todos los campos llenos de valores ficticios.
 * Cada campo se anota como en `describeFields`. Una superficie es `null` si la ruta no admite
 * la categoría.
 */

export const CRM_SURFACE_NAMES = [
  'contractList',
  'contractRecord',
  'contractsOfSubscriber',
  'expedienteList',
  'expedienteRecord',
  'expedienteBootstrap',
  'expedienteTimeline',
  'expedienteDocumentSupports',
  'expedienteContactAttempts',
  'expedienteConsents',
  'expedienteCoverageChecks',
  'portalSearchContract',
  'portalSearchOpportunity',
] as const;
export type CrmSurfaceName = (typeof CRM_SURFACE_NAMES)[number];

export interface CrmSurfaceSnapshot {
  contractList: string[] | null;
  contractRecord: string[] | null;
  contractsOfSubscriber: string[] | null;
  expedienteList: string[] | null;
  expedienteRecord: string[] | null;
  expedienteBootstrap: string[] | null;
  expedienteTimeline: string[] | null;
  expedienteDocumentSupports: string[] | null;
  expedienteContactAttempts: string[] | null;
  expedienteConsents: string[] | null;
  expedienteCoverageChecks: string[] | null;
  portalSearchContract: string[] | null;
  portalSearchOpportunity: string[] | null;
  /** `contract:text:alias`, `contract:text:address`, `opportunity:text:name`, `opportunity:document`. */
  searchModes: string[];
}

/** Ruta de la foto de rutas que abre cada superficie. */
export const CRM_SURFACE_ROUTES: Readonly<
  Record<Exclude<CrmSurfaceName, `portal${string}`>, string>
> = {
  contractList: 'GET /crm/contracts',
  contractRecord: 'GET /crm/contracts/:id',
  contractsOfSubscriber: 'GET /crm/subscribers/:subscriberId/contracts',
  expedienteList: 'GET /crm/expedientes',
  expedienteRecord: 'GET /crm/expedientes/:id',
  expedienteBootstrap: 'GET /crm/expedientes/:id/bootstrap',
  expedienteTimeline: 'GET /crm/expedientes/:id/timeline',
  expedienteDocumentSupports: 'GET /crm/expedientes/:id/document-supports',
  expedienteContactAttempts: 'GET /crm/expedientes/:id/contact-attempts',
  expedienteConsents: 'GET /crm/expedientes/:id/consents',
  expedienteCoverageChecks: 'GET /crm/expedientes/:id/coverage-checks',
};

const ID = '00000000-0000-4000-a000-0000000000d1';
const TENANT = { tenantId: '00000000-0000-4000-a000-0000000000d2', schemaName: 'tenant_snapshot' };
const AT = new Date('2026-01-01T00:00:00.000Z');

/** Valor ficticio de cada campo; el documento va con forma de cédula para que se enmascare. */
function sentinelValue(field: string): unknown {
  if (field === 'documentNumber') return '1000000001';
  if (field === 'fiscalDocument') return '3000000003';
  if (/(At|Date)$/u.test(field)) return AT;
  return `s:${field}`;
}

function sentinelOf(groups: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(groups).map((field) => [field, sentinelValue(field)]));
}

/** Relaciones que `findById` carga en la ficha (SEC5-02); `salesAttributions` no se carga. */
const EXPEDIENTE_RELATIONS = [
  'contactAttempts',
  'consents',
  'coverageChecks',
  'statusChanges',
] as const;

function sentinelRelation(groups: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const row = sentinelOf(groups);
  delete row['expediente']; // referencia inversa al expediente
  return row;
}

export function sentinelExpediente(withRelations = false): Record<string, unknown> {
  const record = sentinelOf(EXPEDIENTE_FIELD_GROUPS);
  delete record['salesAttributions'];
  delete record['nextContactAt']; // select: false: la ficha y los listados no lo cargan
  for (const relation of EXPEDIENTE_RELATIONS) delete record[relation];
  // SECD3-01: estructura interna real de los soportes, para que la foto vea qué campos salen.
  record['documentSupports'] = {
    identity_document: {
      versions: [
        {
          id: ID,
          fileName: 's:documentSupports',
          storedFileName: 's:documentSupports',
          mimeType: 'application/pdf',
          sizeBytes: 1,
          uploadedAt: '2026-01-01T00:00:00.000Z',
          uploadedByUserId: ID,
          uploadedByName: 's:documentSupports',
          status: 'UPLOADED',
          note: 's:documentSupports',
        },
      ],
    },
  };
  if (withRelations) {
    record['contactAttempts'] = [sentinelRelation(CONTACT_ATTEMPT_FIELD_GROUPS)];
    record['consents'] = [sentinelRelation(CONSENT_FIELD_GROUPS)];
    record['coverageChecks'] = [sentinelRelation(COVERAGE_CHECK_FIELD_GROUPS)];
    record['statusChanges'] = [sentinelRelation(STATUS_CHANGE_FIELD_GROUPS)];
  }
  return { ...record, id: ID, tenantId: TENANT.tenantId, anonymizedAt: null, privacyMarks: [] };
}

export function sentinelContract(): Record<string, unknown> {
  return {
    ...sentinelOf(SUBSCRIBER_360_CONTRACT_FIELD_GROUPS),
    id: ID,
    status: 'ACTIVE',
    titularAnonymizedAt: null,
  };
}

function sentinelBootstrap(): Record<string, unknown> {
  return {
    expediente: {
      id: ID,
      anonymizedAt: null,
      anonymizedRequestId: null,
      privacyMarks: [],
      privacyRestricted: false,
      status: 'PRECALIFICADO',
      previousStatus: null,
      statusChangedAt: AT,
      dataConsentRevoked: false,
      createdAt: AT,
      updatedAt: AT,
      fullName: 's:fullName',
      documentType: 's:documentType',
      personType: 'NATURAL',
      hasLocation: true,
      source: 's:source',
      acquisitionChannel: 'OTRO',
      interestedPlanId: null,
      additionalProductIds: null,
      additionalServiceIds: [],
    },
    completeness: { overall: 1 },
    pipelineRecommendation: null,
    operationalMetadata: {
      createdBy: { userId: ID, name: 's:createdBy' },
      lastEditedBy: { userId: ID, name: 's:lastEditedBy' },
      lastActivityAt: AT,
    },
    currentAttribution: { id: ID, actorName: 's:actorName', attributedAt: AT },
    responsibility: {
      currentResponsibleUserId: ID,
      currentResponsible: { userId: ID, name: 's:responsible', role: 'SALES' },
    },
    // MOD05 cierre de oportunidad (ADR-027, enmienda 2026-12-21): suscriptor en prospecto con
    // requisitos de activación pendientes y fallo de activación con la causa en el suscriptor.
    subscriberSummary: {
      id: ID,
      status: 'PROSPECT',
      fullName: 's:subscriberSummary.fullName',
      activationRequirements: { fiscalMissing: ['VAT_RESPONSIBILITY'], contactMissing: true },
    },
    conversionFailure: {
      eventName: 'crm.expediente.activated',
      errorCode: 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE',
      attempts: 1,
      lastFailedAt: AT,
      causeInSubscriber: true,
    },
    // R6: motivo de plantilla fija del retroceso por la visita, nunca texto libre.
    installationVisitNotice: { reason: 's:installationVisitNotice', occurredAt: AT },
  };
}

const sentinelTimeline = () => ({
  changes: [
    {
      id: ID,
      fromStatus: 'NUEVO_POTENCIAL',
      toStatus: 'PRECALIFICADO',
      changedAt: AT,
      reason: 's:reason',
      actor: { userId: ID, name: 's:actor', role: 'SALES' },
    },
  ],
  // Forma de `getTimelineSummary`: el intento de contacto copia `notes` en `reason` (SEC5-03).
  activities: [
    {
      id: `contact:${ID}`,
      type: 'CONTACT_ATTEMPT',
      occurredAt: AT,
      actor: { userId: ID, name: 's:actor', role: 'SALES' },
      sectionLabel: 'Intento de contacto',
      fromStatus: null,
      toStatus: null,
      reason: 's:notes',
    },
    {
      id: `status:${ID}`,
      type: 'STATUS_CHANGED',
      occurredAt: AT,
      actor: { userId: ID, name: 's:actor', role: 'SALES' },
      sectionLabel: null,
      fromStatus: 'NUEVO_POTENCIAL',
      toStatus: 'PRECALIFICADO',
      reason: 's:reason',
    },
  ],
  metadata: { createdBy: { userId: ID, name: 's:createdBy', role: 'SALES' }, lastActivityAt: AT },
});

const sentinelSupports = () => ({
  personType: 'PERSONA_NATURAL',
  items: [
    {
      key: 'identity_document',
      label: 'Documento',
      versions: [{ id: ID, fileName: 's:fileName', status: 'UPLOADED', note: 's:note' }],
    },
  ],
  summary: { requiredCount: 1 },
});

function actor(role: string): JwtPayload {
  return {
    sub: '00000000-0000-4000-a000-0000000000d3',
    email: 'hash',
    role,
    tenantId: TENANT.tenantId,
    schemaName: TENANT.schemaName,
    jti: 'snapshot',
    type: 'tenant',
  } as JwtPayload;
}

interface InterceptorLike {
  intercept: (context: unknown, next: { handle: () => Observable<unknown> }) => Observable<unknown>;
}

/**
 * Corre el resultado de un handler por los interceptores que declara (el de la clase por fuera,
 * el del método por dentro), con el request que dejaría el `PermissionsGuard`.
 */
export async function throughInterceptors(
  controller: object,
  method: string,
  permissions: readonly AccessPermissionKey[] | undefined,
  result: unknown,
  user: JwtPayload | { type: 'platform' } = { type: 'tenant' } as JwtPayload,
): Promise<unknown> {
  const proto = Object.getPrototypeOf(controller) as { constructor: object };
  const handler = (controller as Record<string, unknown>)[method] as object;
  const declared = [
    ...((Reflect.getMetadata('__interceptors__', proto.constructor) as unknown[] | undefined) ??
      []),
    ...((Reflect.getMetadata('__interceptors__', handler) as unknown[] | undefined) ?? []),
  ];
  const reflector = new Reflector();
  const instances = declared
    .filter(
      (entry): entry is new (...args: unknown[]) => InterceptorLike => typeof entry === 'function',
    )
    .map((Interceptor) => new Interceptor(reflector));
  const request = { effectivePermissions: permissions, user, body: {} };
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
    getClass: () => proto.constructor,
  };
  let next: { handle: () => Observable<unknown> } = { handle: () => from([result]) };
  for (const interceptor of [...instances].reverse()) {
    const inner = next;
    next = { handle: () => interceptor.intercept(context, inner) };
  }
  return lastValueFrom(next.handle());
}

function contractsController(): ContractsController {
  const row = sentinelContract();
  return new ContractsController({
    findAll: () => Promise.resolve({ data: [row], meta: {} }),
    findAllBySubscriber: () => Promise.resolve({ data: [row], meta: {} }),
    findOneForRead: () => Promise.resolve(row),
  } as never);
}

function expedientesController(): ExpedientesController {
  const consent = sentinelOf(CONSENT_FIELD_GROUPS);
  const attempt = sentinelOf(CONTACT_ATTEMPT_FIELD_GROUPS);
  const coverage = sentinelOf(COVERAGE_CHECK_FIELD_GROUPS);
  delete consent['expediente'];
  delete attempt['expediente'];
  delete coverage['expediente'];
  const service = {
    findAll: () => Promise.resolve({ data: [sentinelExpediente()], total: 1 }),
    findById: () => Promise.resolve(sentinelExpediente(true)),
    findPrivacyState: () => Promise.resolve(sentinelExpediente(true)),
    getPrivacyMarksForExpediente: () => Promise.resolve([]),
    getTimelineSummary: () => Promise.resolve(sentinelTimeline()),
    getDocumentSupports: () => Promise.resolve(sentinelSupports()),
    listContactAttempts: () => Promise.resolve({ data: [attempt], meta: {} }),
    listConsents: () => Promise.resolve([consent]),
    listCoverageChecks: () => Promise.resolve([coverage]),
  };
  return new ExpedientesController(
    service as never,
    {} as never,
    { calculate: () => Promise.resolve({ sectionCompleteness: [] }) } as never,
    { getRecommendation: () => Promise.resolve(null) } as never,
    { getDetailBootstrap: () => Promise.resolve(sentinelBootstrap()) } as never,
    { log: () => Promise.resolve(undefined), logWithin: () => Promise.resolve(undefined) } as never,
    {} as never,
  );
}

const config = { getOrThrow: () => 'ab'.repeat(32), get: () => undefined };

function searchHarness(row: Record<string, unknown>) {
  const sql: string[] = [];
  /** Parámetros de cada consulta: `$3` vacío = el documento no se compara (D-8bis). */
  const bound: unknown[][] = [];
  const queryRunner = {
    connect: () => Promise.resolve(),
    startTransaction: () => Promise.resolve(),
    commitTransaction: () => Promise.resolve(),
    rollbackTransaction: () => Promise.resolve(),
    release: () => Promise.resolve(),
    query: (statement: string, params?: unknown[]) => {
      sql.push(statement);
      bound.push(params ?? []);
      return Promise.resolve(
        statement.includes('FROM ') && /contracts c|expediente_records e/u.test(statement)
          ? [row]
          : [],
      );
    },
    manager: {},
  };
  return { sql, bound, dataSource: { createQueryRunner: () => queryRunner } };
}

const privacyPort = { partyIdsWithActiveMark: () => Promise.resolve([]) } as never;

async function searchItem(
  kind: 'contract' | 'opportunity',
  permissions: readonly AccessPermissionKey[],
): Promise<{ fields: string[]; modes: string[] }> {
  const row =
    kind === 'contract'
      ? {
          id: ID,
          subscriber_id: ID,
          alias: 's:alias',
          status: 'ACTIVE',
          matched_field: 'address',
          plan_name: 's:plan',
          municipality: 's:municipality',
          anonymized_at: null,
          blocked: false,
          total: '1',
        }
      : {
          id: ID,
          full_name: 's:fullName',
          status: 'PRECALIFICADO',
          channel: 'OTRO',
          municipality: 's:municipality',
          created_at: AT,
          anonymized_at: null,
          blocked: false,
          matched_by: 'document',
          total: '1',
        };
  const { sql, bound, dataSource } = searchHarness(row);
  const provider =
    kind === 'contract'
      ? new ContractsPortalSearchProvider(dataSource as never, privacyPort)
      : new OpportunitiesPortalSearchProvider(dataSource as never, config as never, privacyPort, {
          logWithin: () => Promise.resolve(undefined),
        } as never);
  const result = await provider.search({
    query: {
      normalized: 's:value',
      text: 's:value',
      identifiers: new Map([['document', '1000000001']]),
      kind: 'text',
      personal: false,
    } as never,
    actor: { userId: 'snapshot', role: 'ADMIN', permissions: new Set(permissions) } as never,
    limit: 10,
    budgetMs: 1_000,
  });
  const text = sql.join('\n');
  const modes =
    kind === 'contract'
      ? [
          ...(text.includes('c.alias ILIKE') ? ['contract:text:alias'] : []),
          ...(text.includes('installation_address ILIKE') ? ['contract:text:address'] : []),
        ]
      : [
          ...(text.includes('full_name ILIKE') ? ['opportunity:text:name'] : []),
          ...(bound.some((params) => Array.isArray(params[2]) && params[2].length > 0)
            ? ['opportunity:document']
            : []),
        ];
  return { fields: describeFields(result.items[0]), modes };
}

export interface CrmSurfaceAccess {
  /** Superficies de ruta que la categoría pasa hoy, según la foto de rutas. */
  routes: ReadonlySet<CrmSurfaceName>;
  contractSearch: boolean;
  opportunitySearch: boolean;
}

export async function buildCrmSurface(
  role: string,
  permissions: readonly AccessPermissionKey[],
  access: CrmSurfaceAccess,
): Promise<CrmSurfaceSnapshot> {
  return TenantContext.run({ ...TENANT, tenantSlug: 'snapshot' }, async () => {
    const user = actor(role);
    const surface: CrmSurfaceSnapshot = {
      contractList: null,
      contractRecord: null,
      contractsOfSubscriber: null,
      expedienteList: null,
      expedienteRecord: null,
      expedienteBootstrap: null,
      expedienteTimeline: null,
      expedienteDocumentSupports: null,
      expedienteContactAttempts: null,
      expedienteConsents: null,
      expedienteCoverageChecks: null,
      portalSearchContract: null,
      portalSearchOpportunity: null,
      searchModes: [],
    };
    const run = async (
      name: CrmSurfaceName,
      controller: object,
      method: string,
      call: () => Promise<unknown>,
    ) => {
      if (!access.routes.has(name)) return;
      surface[name as Exclude<CrmSurfaceName, `portal${string}`>] = describeFields(
        await throughInterceptors(controller, method, permissions, await call(), user),
      );
    };

    const contracts = contractsController();
    await run('contractList', contracts, 'findAll', () =>
      contracts.findAll(undefined, undefined, undefined, undefined, user, permissions),
    );
    await run('contractRecord', contracts, 'findOne', () =>
      contracts.findOne(ID, user, permissions),
    );
    await run('contractsOfSubscriber', contracts, 'findAllBySubscriber', () =>
      contracts.findAllBySubscriber(ID, undefined, undefined, user, permissions),
    );

    const expedientes = expedientesController();
    await run('expedienteList', expedientes, 'findAll', () =>
      expedientes.findAll(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        user,
        permissions,
      ),
    );
    await run('expedienteRecord', expedientes, 'findOne', () =>
      expedientes.findOne(ID, user, permissions),
    );
    await run('expedienteBootstrap', expedientes, 'getBootstrap', () =>
      expedientes.getBootstrap(ID, user, permissions),
    );
    await run('expedienteTimeline', expedientes, 'getTimeline', () =>
      expedientes.getTimeline(ID, user, permissions),
    );
    await run('expedienteDocumentSupports', expedientes, 'getDocumentSupports', () =>
      expedientes.getDocumentSupports(ID, user, permissions),
    );
    await run('expedienteContactAttempts', expedientes, 'listContactAttempts', () =>
      expedientes.listContactAttempts(ID, user, permissions),
    );
    await run('expedienteConsents', expedientes, 'listConsents', () =>
      expedientes.listConsents(ID, user, permissions),
    );
    await run('expedienteCoverageChecks', expedientes, 'listCoverageChecks', () =>
      expedientes.listCoverageChecks(ID, user, permissions),
    );

    if (access.contractSearch) {
      const found = await searchItem('contract', permissions);
      surface.portalSearchContract = found.fields;
      surface.searchModes.push(...found.modes);
    }
    if (access.opportunitySearch) {
      const found = await searchItem('opportunity', permissions);
      surface.portalSearchOpportunity = found.fields;
      surface.searchModes.push(...found.modes);
    }
    surface.searchModes.sort();
    return surface;
  });
}
