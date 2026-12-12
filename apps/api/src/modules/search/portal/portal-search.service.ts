import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTenantSchema, summarizeErrorForLog, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  AuditAction,
  PortalSearchItemSchema,
  PortalSearchResultSchema,
  UserRole,
  type PortalSearchExactMatch,
  type PortalSearchGroup,
  type PortalSearchGroupType,
  type PortalSearchItem,
  type PortalSearchRateLimited,
  type PortalSearchRequest,
  type PortalSearchResult,
} from '@iwana/shared';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { tenantSearchRateScope } from '../../../common/personal-identifier-lookup-limiter';
import {
  portalSearchPermissionKeys,
  type PortalSearchClassifiedQuery,
  type PortalSearchExecution,
  type PortalSearchProvider,
} from '../ports/portal-search-provider.port';
import { PortalSearchProviderRegistry } from './portal-search-provider.registry';
import { classifyPortalSearchQuery } from './portal-search-query-classifier';
import { PortalSearchRateLimiter } from './portal-search-rate-limiter.service';

/**
 * Presupuesto por grupo (D7), aplicado en PostgreSQL por cada proveedor.
 * atajo: valor de partida sin medición; recalibrar con la p95 de D2 tras dos semanas.
 */
export const PORTAL_SEARCH_GROUP_BUDGET_MS = 1_000;
/** Margen del corte en JS: cubre la espera de conexión, que `statement_timeout` no mide. */
const JS_GRACE_MS = 500;
const STATEMENT_TIMEOUT_SQLSTATE = '57014';
const TENANT_ROLES = new Set<string>(Object.values(UserRole));

class PortalSearchBudgetExceeded extends Error {}

interface GroupOutcome {
  readonly group: PortalSearchGroup;
  readonly blockedServed: number;
}

function sqlState(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const driver = (error as { driverError?: { code?: unknown } }).driverError;
  const code = driver?.code ?? (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function accepts(provider: PortalSearchProvider, query: PortalSearchClassifiedQuery): boolean {
  return (
    (provider.searchesText && query.text !== null) ||
    provider.identifierKinds.some((kind) => query.identifiers.has(kind))
  );
}

/** Contexto de la consulta para decidir `exactMatch` (D4 enmendado tras B7). */
export interface ExactMatchContext {
  /** La consulta es un documento, teléfono o correo: con coincidencias de suscriptor, decide ese grupo. */
  readonly personal: boolean;
  /** Grupos consultados cuyo proveedor reconoce el identificador de la consulta. */
  readonly recognizing: ReadonlySet<PortalSearchGroupType>;
}

/**
 * D4 y ADR-119 M1: `exactMatch` solo si un único ítem servido coincide por identificador y
 * su grupo no puede esconder otra coincidencia por identificador fuera de lo servido (los
 * proveedores ordenan esas coincidencias primero). Con `context`:
 * - si un grupo que reconoce el identificador quedó en `error` o `timeout`, no hay salto
 *   (podría esconder otra coincidencia);
 * - con documento, teléfono o correo, si el grupo `subscriber` trae coincidencias, el salto se
 *   decide solo en él: un suscriptor y su oportunidad comparten la parte y no se anulan. Sin
 *   coincidencias de suscriptor (un prospecto que aún no lo es) vale la regla general.
 */
export function resolvePortalSearchExactMatch(
  groups: readonly PortalSearchGroup[],
  context?: ExactMatchContext,
): PortalSearchExactMatch | null {
  if (context && groups.some((g) => g.status !== 'ok' && context.recognizing.has(g.type))) {
    return null;
  }
  const matchesOf = (candidates: readonly PortalSearchGroup[]) =>
    candidates.flatMap((group) =>
      group.items.filter((item) => item.matchedBy !== null).map((item) => ({ group, item })),
    );
  const subscribers = groups.filter((g) => g.type === 'subscriber');
  const scoped = context?.personal && matchesOf(subscribers).length > 0 ? subscribers : groups;
  const matches = matchesOf(scoped);
  if (matches.length !== 1) return null;
  const { group, item } = matches[0]!;
  const complete =
    group.items.length === group.total || group.items.some((served) => served.matchedBy === null);
  if (!complete || item.matchedBy === null) return null;
  return { type: item.type, id: item.id, matchedBy: item.matchedBy };
}

/** Orquestador de `POST /portal/search`: no lee tablas de otros módulos ni cachea (D3). */
@Injectable()
export class PortalSearchService {
  private readonly logger = new Logger(PortalSearchService.name);

  constructor(
    private readonly registry: PortalSearchProviderRegistry,
    private readonly rateLimiter: PortalSearchRateLimiter,
    private readonly effectivePermissionsService: EffectivePermissionsService,
    private readonly auditService: AuditService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async search(user: JwtPayload, request: PortalSearchRequest): Promise<PortalSearchResult> {
    const startedAt = Date.now();
    const { tenantId, schemaName, role } = this.assertTenantActor(user);
    const query = classifyPortalSearchQuery(request.q);

    const decision = await this.rateLimiter.consume(
      tenantSearchRateScope(tenantId),
      user.sub,
      query.personal,
    );
    if (!decision.allowed) {
      // Alerta de D1: sin término, sin hash ni longitud.
      this.logger.warn(
        `Límite de búsqueda del portal superado: ventana=${decision.window} tenant=${tenantId} actor=${user.sub}`,
      );
      const body: PortalSearchRateLimited = {
        code: 'PORTAL_SEARCH_RATE_LIMITED',
        message:
          decision.window === 'minute'
            ? 'Hiciste muchas búsquedas en el último minuto.'
            : 'Hiciste muchas búsquedas por documento, teléfono o correo en la última hora.',
        window: decision.window,
        retryAfterSeconds: decision.retryAfterSeconds,
      };
      throw new HttpException(body, HttpStatus.TOO_MANY_REQUESTS);
    }

    const permissions = new Set(
      await this.effectivePermissionsService.getEffectivePermissionsForUser(user.sub),
    );
    const execution: PortalSearchExecution = {
      query,
      actor: { userId: user.sub, role, permissions },
      limit: request.limit,
      budgetMs: PORTAL_SEARCH_GROUP_BUDGET_MS,
    };
    // D5: un grupo sin acceso no se consulta ni aparece.
    // `groups` del cuerpo solo acota: la intersección con lo elegible, nunca amplía el acceso.
    const requested = request.groups ? new Set<PortalSearchGroupType>(request.groups) : null;
    const eligible = this.registry
      .providers()
      .filter(
        (provider) =>
          (provider.requiredRoles?.includes(role) ?? true) &&
          portalSearchPermissionKeys(provider).some((key) => permissions.has(key)) &&
          (!requested || requested.has(provider.group)) &&
          accepts(provider, query),
      );
    const recognizing = new Set(
      eligible
        .filter((provider) => provider.identifierKinds.some((kind) => query.identifiers.has(kind)))
        .map((provider) => provider.group),
    );
    const outcomes = await Promise.all(
      eligible.map((provider) => this.runProvider(provider, execution)),
    );
    const groups = outcomes.map((outcome) => outcome.group);
    const result = PortalSearchResultSchema.parse({
      // Eco de la consulta tal como llegó (recortada por Zod) para descartar respuestas obsoletas.
      q: request.q,
      queryKind: query.kind,
      exactMatch: resolvePortalSearchExactMatch(groups, { personal: query.personal, recognizing }),
      groups,
    });

    await this.audit(user, role, schemaName, result, outcomes, permissions, Date.now() - startedAt);
    return result;
  }

  private assertTenantActor(user: JwtPayload): {
    tenantId: string;
    schemaName: string;
    role: UserRole;
  } {
    // D1 / H3: PermissionsGuard aprueba siempre a plataforma; aquí solo pasa un actor tenant.
    const context = TenantContext.get();
    if (
      user.type !== 'tenant' ||
      !user.tenantId ||
      !user.schemaName ||
      !TENANT_ROLES.has(user.role) ||
      !context ||
      context.tenantId !== user.tenantId ||
      context.schemaName !== user.schemaName
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'No tienes autorización para esta operación.',
      });
    }
    return { tenantId: user.tenantId, schemaName: user.schemaName, role: user.role as UserRole };
  }

  private async runProvider(
    provider: PortalSearchProvider,
    execution: PortalSearchExecution,
  ): Promise<GroupOutcome> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        provider.search(execution),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new PortalSearchBudgetExceeded()),
            execution.budgetMs + JS_GRACE_MS,
          );
        }),
      ]);
      const items = result.items.map((item) => PortalSearchItemSchema.parse(item));
      if (
        items.length > execution.limit ||
        items.some((item) => item.type !== provider.group) ||
        !Number.isInteger(result.total) ||
        result.total < items.length
      ) {
        throw new Error('Resultado de proveedor fuera de contrato');
      }
      return {
        group: { type: provider.group, status: 'ok', total: result.total, items },
        blockedServed: result.blockedServed,
      };
    } catch (error) {
      const status =
        error instanceof PortalSearchBudgetExceeded ||
        sqlState(error) === STATEMENT_TIMEOUT_SQLSTATE
          ? 'timeout'
          : 'error';
      // El resumen distingue el corte: sqlstate=57014 o class=PortalSearchBudgetExceeded.
      this.logger.warn(
        `Grupo ${provider.group} de la búsqueda del portal degradado: ${summarizeErrorForLog(error)}`,
      );
      return { group: { type: provider.group, status, total: null, items: [] }, blockedServed: 0 };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** D9: una entrada por consulta, antes de responder; si no se escribe, la consulta falla. */
  private async audit(
    user: JwtPayload,
    role: UserRole,
    schemaName: string,
    result: PortalSearchResult,
    outcomes: readonly GroupOutcome[],
    permissions: ReadonlySet<AccessPermissionKey>,
    tookMs: number,
  ): Promise<void> {
    const blockedServed = outcomes.reduce((sum, outcome) => sum + outcome.blockedServed, 0);
    const entry: Parameters<AuditService['logWithin']>[0] = {
      action: AuditAction.LIST_ACCESS,
      entityType: 'PortalGlobalSearch',
      entityId: 'N/A',
      userId: user.sub,
      newValue: {
        role,
        identifierKind: result.queryKind,
        exactMatch: result.exactMatch !== null,
        documentNumberAccess: 'MASKED',
        groups: result.groups.map((group) => ({
          type: group.type,
          status: group.status,
          served: group.items.length,
        })),
        blockedServed,
        // Mismo formato que el acceso a datos bloqueados del CRM (`logBlockedDataAccess`).
        ...(blockedServed > 0
          ? {
              privacyMark: 'DATOS_BLOQUEADOS',
              grantedBy: permissions.has(AccessPermissionKey.PRIVACY_READ)
                ? 'PRIVACY_READ'
                : 'CRM_BLOCKED_DATA_READ',
            }
          : {}),
        tookMs,
      },
    };
    try {
      await runInTenantSchema(this.dataSource, schemaName, (queryRunner) =>
        this.auditService.logWithin(entry, queryRunner.manager),
      );
    } catch (error) {
      this.logger.error(
        `No se pudo auditar la búsqueda del portal: ${summarizeErrorForLog(error)}`,
      );
      throw new ServiceUnavailableException({
        code: 'PORTAL_SEARCH_AUDIT_UNAVAILABLE',
        message: 'La búsqueda no está disponible en este momento. Intenta de nuevo.',
      });
    }
  }
}
