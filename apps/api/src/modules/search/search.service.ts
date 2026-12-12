import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { summarizeErrorForLog } from '@iwana/db';
import { AuditAction, PLATFORM_USERS_SEARCH_SECTION } from '@iwana/shared';
import { PlatformAuditService } from '../audit/platform-audit.service';
import {
  GlobalSearchExactMatchDto,
  GlobalSearchGroupDto,
  GlobalSearchItemDto,
  GlobalSearchResponseDto,
  GlobalSearchRebuildResponseDto,
} from './dto/global-search-response.dto';
import { PortalSearchRateLimiter } from './portal/portal-search-rate-limiter.service';
import { SearchIndexerService } from './search-indexer.service';
import {
  SearchTypesenseClient,
  TypesenseHttpError,
  TypesenseSearchHit,
} from './typesense/typesense.client';
import {
  SEARCH_COLLECTIONS,
  SearchNavigationDocument,
  SearchTenantDocument,
  SearchUserDocument,
} from './typesense/typesense.schemas';

/** Sustituto del título cuando el usuario no tiene nombre: nunca el correo (riesgo 259). */
export const USER_WITHOUT_NAME_TITLE = 'Usuario sin nombre';

/**
 * Únicos campos de usuario cuyo resaltado viaja (lista de permitidos): el correo y cualquier campo
 * que se indexe después sirven para buscar en el servidor, pero no salen en la respuesta.
 */
const USER_HIGHLIGHT_FIELDS: ReadonlySet<string> = new Set([
  'firstName',
  'lastName',
  'jobTitle',
  'tenantName',
  'tenantSlug',
]);

const fold = (value: string | undefined) => (value ?? '').trim().toLowerCase();

/**
 * Cubeta de la consola en el limitador del portal (riesgo 259): mismos límites, clave
 * `portal-search:platform:<actor>`; un tenant nunca tiene el id `platform`.
 */
const PLATFORM_RATE_SCOPE = 'platform';

/**
 * El correo es el único identificador personal indexado. Basta una `@`: Typesense busca por
 * prefijo y descarta palabras sin resultado, así que `ana@` o `ana@x.co zz` también lo sondean.
 * Marcar de más solo adelanta el límite.
 */
const looksLikeEmail = (query: string) => query.includes('@');

const SEARCH_UNAVAILABLE = 'La búsqueda global no está disponible en este momento.';

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);
  private bootstrapPromise: Promise<void> | null = null;

  constructor(
    private readonly typesenseClient: SearchTypesenseClient,
    private readonly searchIndexerService: SearchIndexerService,
    private readonly rateLimiter: PortalSearchRateLimiter,
    private readonly platformAuditService: PlatformAuditService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * Búsqueda de la consola (riesgo 259): límite de uso por actor antes de buscar y una entrada
   * `LIST_ACCESS` por consulta antes de responder, sin el texto buscado.
   */
  async searchGlobal(
    query: string,
    limit: number,
    actorId: string,
  ): Promise<GlobalSearchResponseDto> {
    const normalizedQuery = query.trim();
    const personal = looksLikeEmail(normalizedQuery);

    const decision = await this.rateLimiter.consume(PLATFORM_RATE_SCOPE, actorId, personal);
    if (!decision.allowed) {
      // Sin término, sin hash ni longitud.
      this.logger.warn(
        `Límite de búsqueda de la consola superado: ventana=${decision.window} actor=${actorId}`,
      );
      throw new HttpException(
        {
          code: 'GLOBAL_SEARCH_RATE_LIMITED',
          message:
            decision.window === 'minute'
              ? 'Hiciste muchas búsquedas en el último minuto.'
              : 'Hiciste muchas búsquedas por correo en la última hora.',
          window: decision.window,
          retryAfterSeconds: decision.retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const result = await this.searchWithBootstrap(normalizedQuery, limit);
    await this.audit(actorId, personal, result);
    return result;
  }

  private async searchWithBootstrap(
    normalizedQuery: string,
    limit: number,
  ): Promise<GlobalSearchResponseDto> {
    try {
      try {
        return await this.executeSearch(normalizedQuery, limit);
      } catch (error) {
        if (!this.shouldBootstrapCollections(error)) throw error;
        await this.bootstrapCollections();
        return await this.executeSearch(normalizedQuery, limit);
      }
    } catch (error) {
      this.logger.warn(`Búsqueda global no disponible: ${summarizeErrorForLog(error)}`);
      throw new ServiceUnavailableException(SEARCH_UNAVAILABLE);
    }
  }

  /** Una entrada por consulta; si no se escribe, la consulta falla (igual que el portal, D9). */
  private async audit(
    actorId: string,
    personal: boolean,
    result: GlobalSearchResponseDto,
  ): Promise<void> {
    try {
      await this.platformAuditService.logWithin(
        {
          action: AuditAction.LIST_ACCESS,
          entityType: 'PlatformGlobalSearch',
          entityId: 'N/A',
          userId: actorId,
          newValue: {
            identifierKind: personal ? 'email' : null,
            exactMatch: result.exactMatch !== null,
            groups: result.groups.map((group) => ({
              type: group.type,
              total: group.total,
              served: group.items.length,
            })),
            tookMs: result.tookMs,
          },
        },
        this.dataSource.manager,
      );
    } catch (error) {
      this.logger.error(`No se pudo auditar la búsqueda global: ${summarizeErrorForLog(error)}`);
      throw new ServiceUnavailableException(SEARCH_UNAVAILABLE);
    }
  }

  async rebuildGlobalIndex(): Promise<GlobalSearchRebuildResponseDto> {
    const isHealthy = await this.typesenseClient.healthCheck();

    if (!isHealthy) {
      throw new ServiceUnavailableException(
        'Typesense no está disponible para reconstruir el índice.',
      );
    }

    return this.searchIndexerService.rebuildAll(true);
  }

  private async executeSearch(
    normalizedQuery: string,
    limit: number,
  ): Promise<GlobalSearchResponseDto> {
    const [tenantsResult, usersResult, modulesResult] = await Promise.all([
      this.typesenseClient.searchDocuments<SearchTenantDocument>(SEARCH_COLLECTIONS.tenants, {
        q: normalizedQuery,
        query_by: ['name', 'slug', 'legalName'],
        per_page: limit,
        sort_by: '_text_match:desc,updatedAt:desc',
      }),
      this.typesenseClient.searchDocuments<SearchUserDocument>(SEARCH_COLLECTIONS.users, {
        q: normalizedQuery,
        query_by: ['email', 'firstName', 'lastName', 'jobTitle', 'tenantName', 'tenantSlug'],
        per_page: limit,
        sort_by: '_text_match:desc,updatedAt:desc',
      }),
      this.typesenseClient.searchDocuments<SearchNavigationDocument>(
        SEARCH_COLLECTIONS.navigationModules,
        {
          q: normalizedQuery,
          query_by: ['title', 'keywords', 'description'],
          per_page: limit,
          sort_by: '_text_match:desc,order:asc',
        },
      ),
    ]);

    const groups = [
      this.mapTenantGroup(tenantsResult.found ?? 0, tenantsResult.hits ?? []),
      this.mapUserGroup(usersResult.found ?? 0, usersResult.hits ?? []),
      this.mapModuleGroup(modulesResult.found ?? 0, modulesResult.hits ?? []),
    ].filter((group) => group.total > 0);

    return {
      query: normalizedQuery,
      groups,
      exactMatch: this.findExactMatch(
        normalizedQuery,
        tenantsResult.hits ?? [],
        usersResult.hits ?? [],
      ),
      tookMs:
        (tenantsResult.search_time_ms ?? 0) +
        (usersResult.search_time_ms ?? 0) +
        (modulesResult.search_time_ms ?? 0),
    };
  }

  private shouldBootstrapCollections(error: unknown): boolean {
    return error instanceof TypesenseHttpError && error.status === 404;
  }

  private async bootstrapCollections(): Promise<void> {
    this.bootstrapPromise ??= this.searchIndexerService
      .rebuildAll(false)
      .then(() => undefined)
      .finally(() => {
        this.bootstrapPromise = null;
      });

    await this.bootstrapPromise;
  }

  private mapTenantGroup(
    total: number,
    hits: Array<TypesenseSearchHit<SearchTenantDocument>>,
  ): GlobalSearchGroupDto {
    return {
      type: 'tenants',
      label: 'Empresas',
      total,
      items: hits.map((hit) => ({
        id: hit.document.id,
        type: 'tenant',
        title: hit.document.name,
        subtitle:
          hit.document.legalName && hit.document.legalName !== hit.document.name
            ? hit.document.legalName
            : `Estado ${this.humanizeStatus(hit.document.status).toLowerCase()}`,
        meta: this.humanizeStatus(hit.document.status),
        route: hit.document.route,
        highlights: this.extractHighlights(hit),
        matchedBy: this.matchedFields(hit).has('slug') ? 'slug' : null,
      })),
    };
  }

  private mapUserGroup(
    total: number,
    hits: Array<TypesenseSearchHit<SearchUserDocument>>,
  ): GlobalSearchGroupDto {
    return {
      type: 'users',
      label: 'Usuarios de empresa',
      total,
      items: hits.map((hit) => {
        const fullName = [hit.document.firstName, hit.document.lastName].filter(Boolean).join(' ');

        // La ruta se arma con ids: un índice anterior a 6895d9b4 aún guarda el correo en la suya.
        const route = `/users?${new URLSearchParams({
          tenant: hit.document.tenantSlug,
          search: hit.document.id,
          openUser: hit.document.id,
        }).toString()}`;

        return {
          id: hit.document.id,
          type: 'user',
          title: fullName || USER_WITHOUT_NAME_TITLE,
          subtitle: hit.document.tenantName,
          meta: `${this.humanizeRole(hit.document.role)} · ${this.humanizeStatus(hit.document.status)}`,
          route,
          highlights: this.extractHighlights(hit, USER_HIGHLIGHT_FIELDS),
          matchedBy: this.matchedFields(hit).has('email') ? 'email' : null,
        };
      }),
    };
  }

  private mapModuleGroup(
    total: number,
    hits: Array<TypesenseSearchHit<SearchNavigationDocument>>,
  ): GlobalSearchGroupDto {
    return {
      type: 'modules',
      label: 'Secciones',
      total,
      items: hits.map((hit) => {
        // Los índices existentes pueden conservar el destino anterior de esta sección.
        const section =
          hit.document.id === PLATFORM_USERS_SEARCH_SECTION.id
            ? PLATFORM_USERS_SEARCH_SECTION
            : hit.document;
        return {
          id: section.id,
          type: 'module',
          title: section.title,
          subtitle: section.description,
          meta: 'Ruta rápida',
          route: section.route,
          highlights: this.extractHighlights(hit),
          matchedBy: null,
        };
      }),
    };
  }

  /**
   * «Mejor coincidencia» (§3.38): el texto es el identificador completo (slug de empresa o correo)
   * de un solo registro. Solo devuelve tipo e id, nunca el valor que coincidió.
   * atajo: cuenta entre los resultados recibidos (`limit`), no en todo el índice; subir si se
   * permiten identificadores repetidos entre empresas por encima de `limit`.
   */
  private findExactMatch(
    query: string,
    tenantHits: Array<TypesenseSearchHit<SearchTenantDocument>>,
    userHits: Array<TypesenseSearchHit<SearchUserDocument>>,
  ): GlobalSearchExactMatchDto | null {
    const needle = fold(query);
    const matches = [
      ...tenantHits
        .filter((hit) => fold(hit.document.slug) === needle)
        .map((hit) => ({ type: 'tenants' as const, id: hit.document.id })),
      ...userHits
        .filter((hit) => fold(hit.document.email) === needle)
        .map((hit) => ({ type: 'users' as const, id: hit.document.id })),
    ];
    return matches.length === 1 ? (matches[0] ?? null) : null;
  }

  /** Nombres de los campos que coincidieron (sin sus valores). */
  private matchedFields<TDocument>(hit: TypesenseSearchHit<TDocument>): Set<string> {
    const fields = new Set<string>();
    for (const highlight of hit.highlights ?? []) {
      if (highlight.field) fields.add(highlight.field);
    }
    if (hit.highlight && typeof hit.highlight === 'object' && !Array.isArray(hit.highlight)) {
      for (const field of Object.keys(hit.highlight)) fields.add(field);
    }
    return fields;
  }

  private extractHighlights<TDocument>(
    hit: TypesenseSearchHit<TDocument>,
    allowedFields?: ReadonlySet<string>,
  ): string[] {
    // Con lista de permitidos, un resaltado sin campo o de otro campo no se envía (falla cerrado).
    const blocked = (field: string | undefined) =>
      allowedFields !== undefined && (!field || !allowedFields.has(field));

    const snippets: string[] = [];

    if (Array.isArray(hit.highlights)) {
      for (const highlight of hit.highlights) {
        if (blocked(highlight.field)) {
          continue;
        }

        if (highlight.snippet) {
          snippets.push(highlight.snippet);
        }

        if (Array.isArray(highlight.snippets)) {
          snippets.push(...highlight.snippets.filter((value): value is string => Boolean(value)));
        }
      }
    }

    if (typeof hit.highlight === 'string' && !blocked(undefined)) {
      snippets.push(hit.highlight);
    }

    if (hit.highlight && typeof hit.highlight === 'object' && !Array.isArray(hit.highlight)) {
      for (const [field, value] of Object.entries(hit.highlight)) {
        if (blocked(field)) {
          continue;
        }

        if (typeof value === 'string') {
          snippets.push(value);
          continue;
        }

        if (value?.snippet) {
          snippets.push(value.snippet);
        }

        if (Array.isArray(value?.snippets)) {
          snippets.push(...value.snippets.filter((item): item is string => Boolean(item)));
        }
      }
    }

    return snippets.filter(Boolean).slice(0, 3);
  }

  private humanizeStatus(status: string): string {
    const normalized = status.replace(/_/g, ' ').toLowerCase();
    return normalized.charAt(0).toUpperCase() + normalized.slice(1);
  }

  private humanizeRole(role: string): string {
    const labels: Record<string, string> = {
      ADMIN: 'Administrador',
      SYSTEM_ADMIN: 'Administrador de sistema',
      NOC: 'Monitoreo operativo',
      SALES: 'Ventas',
      SUPPORT: 'Soporte inicial',
      TECHNICIAN: 'Técnico',
      HR: 'Talento humano',
      ALLY: 'Aliado',
    };

    return labels[role] ?? role.replace(/_/g, ' ');
  }
}
