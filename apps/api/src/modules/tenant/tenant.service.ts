import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  Inject,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { DataSource, Repository, type SelectQueryBuilder } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import {
  MediaUsage,
  TENANT_AUDIT_ENTITY,
  Tenant,
  runInTenantSchema,
  summarizeErrorForLog,
} from '@iwana/db';
import type { MediaThemeVariant } from '@iwana/db';
import {
  AuditAction,
  AdditionalProductCategory,
  isTenantStatusSummaryPeriodMonths,
  TENANT_ATTENTION_STATUSES,
  TENANT_STATUS_SUMMARY_DEFAULT_PERIOD_MONTHS,
  SECTION_CHANGED,
  TENANT_PROFILE_SECTION_FIELDS,
  TENANT_SETTINGS_SECTION_FIELDS,
  TenantStatus,
} from '@iwana/shared';
import type {
  TenantStatusCounts,
  TenantStatusSummary,
  TenantStatusSummaryPeriodMonths,
} from '@iwana/shared';
import { clampPage } from '../../common/pagination/clamp-page';
import {
  TENANT_RESTORED_EVENT,
  TENANT_RETIRED_EVENT,
  type TenantLifecycleEvent,
} from './events/tenant-lifecycle.events';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { MediaService } from '../media/media.service';
import { SearchQueueService } from '../search/search-queue.service';
import type { MediaAssetResponseDto } from '../media/dto/media-asset-response.dto';
import { REDIS_CLIENT } from '../redis/redis.module';
import { CreateTenantDto, TenantResponseDto, UpdateTenantDto } from './dto/tenant.dto';
import { TenantSettingsResponseDto, UpdateTenantSettingsDto } from './dto/tenant-settings.dto';
import { assertSectionUnchanged } from '../../common/section-precondition';
import {
  TenantPublicBrandingResponseDto,
  TenantSelfResponseDto,
  TenantSelfSettingsResponseDto,
} from './dto/tenant-self.dto';
import { TenantPublicBrandingDto, UploadTenantBrandingAssetDto } from './dto/tenant-branding.dto';
import {
  UpdateTenantSelfBrandingDto,
  UpdateTenantSelfProfileDto,
  UpdateTenantSelfSettingsDto,
} from './dto/tenant-self-update.dto';
import {
  CreateCommercialNodeDto,
  CreateCoverageZoneDto,
  CoverageAdminResponseDto,
  CoverageCheckResponseDto,
  UpdateCommercialNodeDto,
  UpdateCoverageZoneDto,
} from './dto/tenant-commercial-coverage.dto';
import {
  CreatePlanCatalogItemDto,
  PlanCatalogItemResponseDto,
  UpdatePlanCatalogItemDto,
} from './dto/tenant-plan-catalog.dto';
import {
  CreateAdditionalProductDto,
  UpdateAdditionalProductDto,
  AdditionalProductResponseDto,
} from './dto/tenant-additional-products.dto';
import { CommercialNode } from './entities/commercial-node.entity';
import { CoverageZone } from './entities/coverage-zone.entity';
import { PlanCatalogItem } from './entities/plan-catalog-item.entity';
import { reconstructActiveAtClose, TENANT_STATUS_EVENT_ACTIONS } from './tenant-active-at-close';
import {
  assertTenantStatusTransition,
  tenantStatusTransitionConflict,
  tenantUpdateInProgressConflict,
  type TenantStatusRoute,
} from './tenant-status-transitions';
import {
  TENANT_PQR_OPERATOR_CODE_SET_EVENT,
  type TenantPqrOperatorCodeSetEvent,
} from './events/tenant-settings.events';
import { changedFieldsBetween, declareAuditChanges } from '../audit/audit-changed-fields';
import { settingsRequireMfaForAll } from './ports/tenant-mfa-policy-read.adapter';

const TENANT_CACHE_TTL_SECONDS = 5 * 60;
/** Vida de la marca que deja una invalidación e impide guardar una copia leída antes de ella. */
const TENANT_CACHE_INVALIDATION_TTL_SECONDS = 60;

/** Zona del mes calendario del resumen de plataforma (contrato v1.1). */
const SUMMARY_TIME_ZONE = 'America/Bogota';
/**
 * `entity_type` de las altas, bajas y cambios de estado de empresa en `public.platform_audit_logs`.
 * Una sola constante con el aprovisionador del worker (`@iwana/db`, F2-D2).
 */
const TENANT_AUDIT_ENTITY_TYPE = TENANT_AUDIT_ENTITY;

/** `YYYY-MM` del mes en curso en {@link SUMMARY_TIME_ZONE}. */
function currentBogotaMonth(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SUMMARY_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '0000';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  return `${year}-${month}`;
}

type BrandingUrlKey =
  | 'logoLightUrl'
  | 'logoDarkUrl'
  | 'sealLightUrl'
  | 'sealDarkUrl'
  | 'faviconLightUrl'
  | 'faviconDarkUrl'
  | 'loginBackgroundLightUrl'
  | 'loginBackgroundDarkUrl';

type BrandingAssetKey =
  | 'logoLightAssetId'
  | 'logoDarkAssetId'
  | 'sealLightAssetId'
  | 'sealDarkAssetId'
  | 'faviconLightAssetId'
  | 'faviconDarkAssetId'
  | 'loginBackgroundLightAssetId'
  | 'loginBackgroundDarkAssetId';

interface BrandingSlotConfig {
  usage: MediaUsage;
  themeVariant: NonNullable<MediaThemeVariant>;
  urlKey: BrandingUrlKey;
  assetKey: BrandingAssetKey;
}

const BRANDING_SLOT_CONFIGS: BrandingSlotConfig[] = [
  {
    usage: MediaUsage.LOGO,
    themeVariant: 'light',
    urlKey: 'logoLightUrl',
    assetKey: 'logoLightAssetId',
  },
  {
    usage: MediaUsage.LOGO,
    themeVariant: 'dark',
    urlKey: 'logoDarkUrl',
    assetKey: 'logoDarkAssetId',
  },
  {
    usage: MediaUsage.SEAL,
    themeVariant: 'light',
    urlKey: 'sealLightUrl',
    assetKey: 'sealLightAssetId',
  },
  {
    usage: MediaUsage.SEAL,
    themeVariant: 'dark',
    urlKey: 'sealDarkUrl',
    assetKey: 'sealDarkAssetId',
  },
  {
    usage: MediaUsage.FAVICON,
    themeVariant: 'light',
    urlKey: 'faviconLightUrl',
    assetKey: 'faviconLightAssetId',
  },
  {
    usage: MediaUsage.FAVICON,
    themeVariant: 'dark',
    urlKey: 'faviconDarkUrl',
    assetKey: 'faviconDarkAssetId',
  },
  {
    usage: MediaUsage.LOGIN_BACKGROUND,
    themeVariant: 'light',
    urlKey: 'loginBackgroundLightUrl',
    assetKey: 'loginBackgroundLightAssetId',
  },
  {
    usage: MediaUsage.LOGIN_BACKGROUND,
    themeVariant: 'dark',
    urlKey: 'loginBackgroundDarkUrl',
    assetKey: 'loginBackgroundDarkAssetId',
  },
];

const DEFAULT_TENANT_SETTINGS = {
  timezone: 'America/Bogota',
  currency: 'COP',
  language: 'es-CO',
  country: 'CO',
  features: {
    billing: false,
    mfa_required_all: false,
  },
};

interface TenantListFilters {
  status?: TenantStatus | TenantStatus[];
  search?: string;
}

interface EffectiveTenantBrandingMetadata {
  displayName: string;
  productName: string;
  surfaceName: string;
  metadataTitle: string;
  metadataDescription: string;
}

/**
 * Servicio de gestion de tenants (ISPs clientes).
 *
 * Responsabilidades Sprint 1:
 * - CRUD completo de tenants en public.tenants
 * - Derivacion y validacion del schema_name a partir del slug
 *
 * El provisioning real del schema y el seed inicial viven fuera de este servicio:
 * - TenantController crea el tenant y luego encola provisioning via BullMQ.
 * - El worker ejecuta tenant_template.sql y el seed inicial del ADMIN.
 * - Este servicio conserva la logica CRUD y de configuracion sobre public.tenants.
 *
 * Referencias:
 * - HLD-MOD01-ARQUITECTURA-v1.0 Seccion 1 (@iwana/tenant)
 * - ADR-017: Multi-tenant schema-per-tenant isolation
 */
@Injectable()
export class TenantService {
  private readonly logger = new Logger(TenantService.name);

  constructor(
    @InjectRepository(Tenant)
    private readonly tenantRepo: Repository<Tenant>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @Inject(REDIS_CLIENT)
    private readonly redis: Redis,
    private readonly auditService: AuditService,
    private readonly mediaService: MediaService,
    private readonly searchQueueService: SearchQueueService,
    private readonly platformAuditService: PlatformAuditService,
    // `EventEmitterModule.forRoot()` es global (CrmModule): la app siempre lo resuelve. El `?`
    // solo deja construir el servicio a mano en pruebas que no lo usan.
    private readonly eventEmitter?: EventEmitter2,
  ) {}

  /**
   * Crea un tenant nuevo.
   *
   * El schemaName se deriva del slug con prefijo "tenant_" y guiones
   * convertidos a guiones_bajos (ej: "mi-isp" → "tenant_mi_isp").
   * El provisioning del schema PostgreSQL real se delega al worker BullMQ.
   */
  async create(dto: CreateTenantDto): Promise<TenantResponseDto> {
    const schemaName = this.buildSchemaName(dto.slug);

    // Verificar unicidad antes de insertar para devolver error comprensible
    const existing = await this.tenantRepo.findOne({
      where: [{ slug: dto.slug }, { schemaName }],
    });
    if (existing) {
      throw new ConflictException(
        `Ya existe un tenant con slug "${dto.slug}" o schema_name "${schemaName}".`,
      );
    }

    const requestedSettings = dto.settings ?? {};
    if (requestedSettings.timezone !== undefined) {
      this.assertValidTimezone(requestedSettings.timezone);
    }
    const requestedFeatures = requestedSettings.features ?? {};
    const validatedSettings: Record<string, unknown> = {
      timezone: requestedSettings.timezone ?? DEFAULT_TENANT_SETTINGS.timezone,
      currency: requestedSettings.currency ?? DEFAULT_TENANT_SETTINGS.currency,
      language: requestedSettings.language ?? DEFAULT_TENANT_SETTINGS.language,
      country: requestedSettings.country ?? DEFAULT_TENANT_SETTINGS.country,
      features: {
        billing: requestedFeatures.billing ?? DEFAULT_TENANT_SETTINGS.features.billing,
        mfa_required_all:
          requestedFeatures.mfa_required_all ?? DEFAULT_TENANT_SETTINGS.features.mfa_required_all,
      },
    };

    const tenant = this.tenantRepo.create({
      name: dto.name,
      slug: dto.slug,
      schemaName,
      contactEmail: dto.contactEmail,
      adminEmail: dto.adminEmail,
      maxSubscribers: dto.maxSubscribers ?? null,
      settings: validatedSettings,
      status: TenantStatus.PROVISIONING, // El worker lo activa a ACTIVE post-provisioning
      // Datos legales opcionales
      legalName: dto.legalName ?? null,
      nit: dto.nit ?? null,
      nitDv: dto.nitDv ?? null,
      companyType: dto.companyType ?? null,
      // Dirección opcional
      address: dto.address ?? null,
      city: dto.city ?? null,
      department: dto.department ?? null,
      countryCode: dto.countryCode ?? 'CO',
      postalCode: dto.postalCode ?? null,
      coordinates: dto.coordinates ?? null,
      // Contacto adicional opcional
      phone: dto.phone ?? null,
      website: dto.website ?? null,
      economicSector: dto.economicSector ?? null,
    });

    const saved = await this.tenantRepo.save(tenant);
    this.logger.log(`Tenant creado: id=${saved.id} slug=${saved.slug}`);
    void this.searchQueueService.enqueueTenantUpsert(saved.id);
    void this.searchQueueService.enqueueNavigationRebuild();

    return this.toResponseDto(saved);
  }

  /**
   * Resumen de estados de empresas para la portada de plataforma
   * (`TenantStatusSummary` v1.2). Tres consultas fijas sobre `public.tenants` más
   * dos lecturas del módulo audit, sin N+1, todas ancladas al mismo `generatedAt`.
   * `months` ya validado por `TenantStatusSummaryQuerySchema` (6, 12 o 24).
   */
  async getStatusSummary(
    months: TenantStatusSummaryPeriodMonths = TENANT_STATUS_SUMMARY_DEFAULT_PERIOD_MONTHS,
  ): Promise<TenantStatusSummary> {
    if (!isTenantStatusSummaryPeriodMonths(months)) {
      throw new RangeError(`Periodo no admitido: ${months}`);
    }
    const generatedAt = new Date();
    const countRows: Array<{
      status: string;
      count: string;
      recent: string;
      oldest_created_at?: Date | string | null;
    }> = await this.dataSource.query(
      `SELECT status,
                COUNT(*) AS count,
                COUNT(*) FILTER (WHERE updated_at >= $1::timestamptz - interval '7 days') AS recent,
                MIN(created_at) AS oldest_created_at
           FROM public.tenants
          GROUP BY status`,
      [generatedAt.toISOString()],
    );
    const attentionRows: Array<{
      id: string;
      name: string;
      status: TenantStatus;
      updated_at: Date;
    }> = await this.dataSource.query(
      `SELECT id, name, status, updated_at
           FROM public.tenants
          WHERE status::text = ANY($1::text[])
          ORDER BY CASE status
                     WHEN 'PROVISIONING_FAILED' THEN 0
                     WHEN 'MARKED_FOR_DELETION' THEN 1
                     ELSE 2
                   END,
                   updated_at DESC,
                   id DESC
          LIMIT 5`,
      [[...TENANT_ATTENTION_STATUSES]],
    );
    // v1.1: altas y bajas por mes (America/Bogota), propiedad del módulo audit.
    const lifecycle = await this.platformAuditService.countEntityLifecycleByMonth(
      TENANT_AUDIT_ENTITY_TYPE,
      generatedAt,
      months,
    );
    // v1.2: activas al cierre = estado actual de cada empresa + sus cambios de estado auditados.
    const tenantRows: Array<{ id: string; status: TenantStatus; created_at: Date | string }> =
      await this.dataSource.query(
        `SELECT id, status, created_at
           FROM public.tenants
          WHERE created_at <= $1::timestamptz`,
        [generatedAt.toISOString()],
      );
    const statusEvents = await this.platformAuditService.listEntityStatusEvents(
      TENANT_AUDIT_ENTITY_TYPE,
      TENANT_STATUS_EVENT_ACTIONS,
      generatedAt,
      months,
    );

    const byStatus = Object.fromEntries(
      Object.values(TenantStatus).map((status) => [status, 0]),
    ) as Record<TenantStatus, number>;
    let total = 0;
    let updatedLast7Days = 0;
    let oldestProvisioningAt: string | null = null;
    for (const row of countRows) {
      if (row.status === TenantStatus.PROVISIONING && row.oldest_created_at) {
        oldestProvisioningAt = new Date(row.oldest_created_at).toISOString();
      }
      const count = Number(row.count);
      total += count;
      updatedLast7Days += Number(row.recent);
      if (row.status in byStatus) byStatus[row.status as TenantStatus] = count;
    }

    const activeAtClose = reconstructActiveAtClose({
      months: lifecycle.map((month) => month.month),
      events: statusEvents,
      tenants: tenantRows.map((row) => ({
        id: row.id,
        status: row.status,
        createdAt: new Date(row.created_at),
      })),
      currentActive: byStatus[TenantStatus.ACTIVE],
    });
    const monthly = lifecycle.map((month, index) => ({
      ...month,
      activeAtClose: activeAtClose[index] ?? null,
    }));

    return {
      total,
      byStatus,
      updatedLast7Days,
      attention: attentionRows.map((row) => ({
        id: row.id,
        name: row.name,
        status: row.status,
        updatedAt: new Date(row.updated_at).toISOString(),
      })),
      generatedAt: generatedAt.toISOString(),
      period: monthly[monthly.length - 1] ?? {
        month: currentBogotaMonth(generatedAt),
        created: 0,
        removed: 0,
        activeAtClose: byStatus[TenantStatus.ACTIVE],
      },
      monthly,
      oldestProvisioningAt,
    };
  }

  /** Lista tenants con paginación y filtros operativos de plataforma. */
  async findAll(
    limit = 50,
    offset = 0,
    filters: TenantListFilters = {},
  ): Promise<{ data: TenantResponseDto[]; total: number }> {
    const { page, limit: safeLimit } = clampPage(
      Math.floor(offset / (limit || 50)) + 1,
      limit || 50,
    );
    const safeOffset = (page - 1) * safeLimit;
    if (filters.status || filters.search?.trim()) {
      const queryBuilder = this.tenantRepo
        .createQueryBuilder('tenant')
        // DEF-1: desempate por id para paginación offset estable.
        .orderBy('tenant.createdAt', 'DESC')
        .addOrderBy('tenant.id', 'DESC')
        .take(safeLimit)
        .skip(safeOffset);

      if (Array.isArray(filters.status)) {
        queryBuilder.andWhere('tenant.status IN (:...statuses)', { statuses: filters.status });
      } else if (filters.status) {
        queryBuilder.andWhere('tenant.status = :status', { status: filters.status });
      }

      this.applyDirectorySearch(queryBuilder, filters.search);

      const [tenants, total] = await queryBuilder.getManyAndCount();

      return {
        data: tenants.map((t) => this.toResponseDto(t)),
        total,
      };
    }

    const [tenants, total] = await this.tenantRepo.findAndCount({
      // DEF-1: desempate por id (rama findAndCount sin filtros).
      order: { createdAt: 'DESC', id: 'DESC' },
      take: safeLimit,
      skip: safeOffset,
    });

    return {
      data: tenants.map((t) => this.toResponseDto(t)),
      total,
    };
  }

  /** Conteo del directorio por estado, con el mismo predicado de búsqueda que `findAll`. */
  async countByStatus(search?: string): Promise<TenantStatusCounts> {
    const queryBuilder = this.tenantRepo
      .createQueryBuilder('tenant')
      .select('tenant.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('tenant.status');
    this.applyDirectorySearch(queryBuilder, search);
    const rows = await queryBuilder.getRawMany<{ status: TenantStatus; count: string }>();

    const byStatus = Object.fromEntries(
      Object.values(TenantStatus).map((status) => [status, 0]),
    ) as Record<TenantStatus, number>;
    let total = 0;
    for (const row of rows) {
      byStatus[row.status] = Number(row.count);
      total += Number(row.count);
    }
    return { total, byStatus };
  }

  private applyDirectorySearch(queryBuilder: SelectQueryBuilder<Tenant>, search?: string): void {
    if (search?.trim()) {
      queryBuilder.andWhere(
        '(tenant.name ILIKE :search OR tenant.slug ILIKE :search OR tenant.contactEmail ILIKE :search)',
        { search: `%${search.trim()}%` },
      );
    }
  }

  /** Busca un tenant por su UUID */
  async findOne(id: string): Promise<TenantResponseDto> {
    const tenant = await this.findTenantEntityById(id);
    if (!tenant) {
      throw new NotFoundException(`Tenant con id "${id}" no encontrado.`);
    }
    return this.toResponseDto(tenant);
  }

  // ─────────────────────────────────────────────────────────────────────────
  // SELF-SERVICE DEL TENANT AUTENTICADO
  // HLD-MOD02-DASHBOARD-EMPRESA-v1.0 §3.2
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Retorna datos base del tenant para el panel empresarial (self-service).
   * Expone solo los campos no sensibles relevantes para el dashboard.
   */
  async getTenantSelf(tenantId: string): Promise<TenantSelfResponseDto> {
    const tenant = await this.findTenantEntityById(tenantId);
    if (!tenant) {
      throw new NotFoundException(`Tenant con id "${tenantId}" no encontrado.`);
    }
    return this.toSelfResponseDto(tenant);
  }

  /**
   * Retorna el branding público consumido por el login del portal.
   * Solo expone URLs resolubles y el nombre comercial del tenant activo.
   */
  async getTenantPublicBranding(slug: string): Promise<TenantPublicBrandingResponseDto> {
    const normalizedSlug = slug.trim().toLowerCase();
    if (!normalizedSlug) {
      throw new BadRequestException('slug es requerido.');
    }

    const tenant = await this.findBySlug(normalizedSlug);
    if (!tenant || tenant.status !== TenantStatus.ACTIVE) {
      throw new NotFoundException(`Tenant con slug "${normalizedSlug}" no encontrado.`);
    }

    return this.toPublicBrandingDto(tenant);
  }

  /**
   * Retorna la configuración operativa del tenant autenticado (self-service).
   * Aplica defaults para claves faltantes — nunca devuelve undefined.
   */
  async getTenantSelfSettings(tenantId: string): Promise<TenantSelfSettingsResponseDto> {
    const tenant = await this.findTenantEntityById(tenantId);
    if (!tenant) {
      throw new NotFoundException(`Tenant con id "${tenantId}" no encontrado.`);
    }
    return this.toSelfSettingsDto(tenant);
  }

  /**
   * Actualiza solo campos tenant-managed del perfil empresarial self-service.
   * `name`, `slug` y `status` permanecen fuera del alcance hasta confirmación de ownership.
   */
  async updateTenantSelfProfile(
    tenantId: string,
    dto: UpdateTenantSelfProfileDto,
    actorUserId?: string,
  ): Promise<TenantSelfResponseDto> {
    const patch: Partial<Tenant> = {};
    if (dto.contactEmail !== undefined) patch.contactEmail = dto.contactEmail;
    if (dto.legalName !== undefined) patch.legalName = dto.legalName ?? null;
    if (dto.nit !== undefined) patch.nit = dto.nit ?? null;
    if (dto.nitDv !== undefined) patch.nitDv = dto.nitDv ?? null;
    if (dto.city !== undefined) patch.city = dto.city ?? null;
    if (dto.department !== undefined) patch.department = dto.department ?? null;
    if (dto.countryCode !== undefined) patch.countryCode = dto.countryCode ?? null;
    if (dto.phone !== undefined) patch.phone = dto.phone ?? null;
    if (dto.website !== undefined) patch.website = dto.website ?? null;

    const { previous, saved } = await this.writeTenantSection(tenantId, (current) => {
      assertSectionUnchanged(TENANT_PROFILE_SECTION_FIELDS, dto, this.toSelfResponseDto(current));
      return patch;
    });

    const oldValue = this.toSelfResponseDto(previous);
    const newValue = this.toSelfResponseDto(saved);

    await this.auditService.log({
      tenantId: saved.id,
      schemaName: saved.schemaName,
      userId: actorUserId ?? null,
      action: AuditAction.UPDATE,
      entityType: 'TenantProfile',
      entityId: saved.id,
      oldValue: oldValue as unknown as Record<string, unknown>,
      newValue: newValue as unknown as Record<string, unknown>,
    });
    // Después del asiento: un fallo de Redis no debe dejar sin auditar lo ya confirmado.
    await this.invalidateTenantCache(saved.id, saved.slug);

    // La precondición viaja en el cuerpo: que la auditoría no la cuente como campo cambiado.
    return declareAuditChanges(newValue, { expected: null }, { expected: null });
  }

  /**
   * Actualiza solo settings tenant-managed del portal empresarial.
   * Cualquier campo de plataforma queda fuera del contrato self-service.
   */
  async updateTenantSelfSettings(
    tenantId: string,
    dto: UpdateTenantSelfSettingsDto,
    actorUserId?: string,
  ): Promise<TenantSelfSettingsResponseDto> {
    if (dto.timezone !== undefined) {
      this.assertValidTimezone(dto.timezone);
    }

    const { previous, saved } = await this.writeTenantSection(tenantId, (current) => {
      assertSectionUnchanged(TENANT_SETTINGS_SECTION_FIELDS, dto, this.toSelfSettingsDto(current));
      return {
        settings: {
          ...this.asRecord(current.settings),
          ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
          ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
          ...(dto.language !== undefined ? { language: dto.language } : {}),
          ...(dto.country !== undefined ? { country: dto.country } : {}),
          ...(dto.pqrOperatorCode !== undefined ? { pqrOperatorCode: dto.pqrOperatorCode } : {}),
          ...(dto.features
            ? {
                features: {
                  ...this.storedFeatures(current),
                  ...(dto.features.mfa_required_all !== undefined
                    ? { mfa_required_all: dto.features.mfa_required_all }
                    : {}),
                },
              }
            : {}),
        },
      };
    });
    await this.invalidateTenantCache(saved.id, saved.slug);

    const oldValue = this.toSelfSettingsDto(previous);
    const newValue = this.toSelfSettingsDto(saved);

    const before = this.auditView(previous, { ...oldValue }, oldValue);
    const after = this.auditView(saved, { ...newValue }, newValue);

    await this.auditService.log({
      tenantId: saved.id,
      schemaName: saved.schemaName,
      userId: actorUserId ?? null,
      action: AuditAction.UPDATE,
      entityType: 'TenantSettings',
      entityId: saved.id,
      oldValue: oldValue as unknown as Record<string, unknown>,
      newValue: newValue as unknown as Record<string, unknown>,
      changedFields: changedFieldsBetween(before, after),
    });

    if (dto.pqrOperatorCode !== undefined) {
      await this.emitPqrOperatorCodeSet(saved);
    }

    return declareAuditChanges(
      newValue,
      { ...before, expected: null },
      { ...after, expected: null },
    );
  }

  /**
   * Actualiza solo campos de branding del tenant autenticado.
   * Campos de plataforma quedan fuera del contrato self-service.
   */
  async updateTenantSelfBranding(
    tenantId: string,
    dto: UpdateTenantSelfBrandingDto,
    actorUserId?: string,
  ): Promise<TenantSelfResponseDto> {
    const saved = await this.updateBrandingState(tenantId, dto, actorUserId);
    return this.toSelfResponseDto(saved);
  }

  /**
   * Actualiza branding de un tenant desde la consola de plataforma.
   * Reutiliza el mismo contrato híbrido URL/assetId del endpoint self-service.
   */
  async updateTenantBranding(
    tenantId: string,
    dto: UpdateTenantSelfBrandingDto,
    actorUserId?: string,
  ): Promise<TenantResponseDto> {
    const saved = await this.updateBrandingState(tenantId, dto, actorUserId);
    return this.toResponseDto(saved);
  }

  /**
   * Sube un asset de branding y lo asigna inmediatamente al slot correspondiente.
   */
  async uploadTenantBrandingAsset(
    tenantId: string,
    dto: UploadTenantBrandingAssetDto,
    file: Express.Multer.File,
    actorUserId?: string,
  ): Promise<MediaAssetResponseDto> {
    const tenant = await this.tenantRepo.findOne({ where: { id: tenantId } });
    if (!tenant) {
      throw new NotFoundException(`Tenant con id "${tenantId}" no encontrado.`);
    }

    const asset = await this.mediaService.upload(
      tenant.schemaName,
      { usage: dto.usage, themeVariant: dto.themeVariant },
      file,
      actorUserId,
    );

    const slotConfig = this.getBrandingSlotConfig(dto.usage, dto.themeVariant);
    const patch = await this.assignBrandingAssetToSlot(tenant, slotConfig, asset);

    const { previous, saved } = await this.writeTenant(tenantId, () => patch);
    await this.invalidateTenantCache(saved.id, saved.slug);

    await this.auditService.log({
      tenantId: saved.id,
      schemaName: saved.schemaName,
      userId: actorUserId ?? null,
      action: AuditAction.UPDATE,
      entityType: 'TenantBranding',
      entityId: saved.id,
      oldValue: this.toBrandingAuditPayload(previous),
      newValue: this.toBrandingAuditPayload(saved),
    });

    return asset;
  }

  /**
   * Devuelve la configuración comercial de cobertura para administración tenant.
   */
  async getCoverageAdmin(tenantId: string, schemaName: string): Promise<CoverageAdminResponseDto> {
    try {
      return await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
        const nodes = await qr.manager.find(CommercialNode, {
          where: { tenantId },
          order: { createdAt: 'DESC' },
        });
        const zones = await qr.manager.find(CoverageZone, {
          where: { tenantId },
          order: { createdAt: 'DESC' },
        });

        return {
          nodes: nodes.map((item) => this.toCommercialNodeDto(item)),
          zones: zones.map((item) => this.toCoverageZoneDto(item)),
        };
      });
    } catch (error) {
      // Compatibilidad temporal: algunos tenants legacy aun no tienen tablas MOD03 en su schema.
      if (this.isTenantCommercialSchemaCompatibilityError(error)) {
        this.logger.warn(
          `Cobertura comercial no disponible en schema ${schemaName}. Se retorna configuración vacía hasta aplicar migraciones tenant.`,
        );
        return { nodes: [], zones: [] };
      }
      throw error;
    }
  }

  /**
   * Evalúa factibilidad comercial inicial sin invadir lógica de provisioning técnico.
   */
  async checkCoverage(
    tenantId: string,
    schemaName: string,
    address: string,
    latitude?: number,
    longitude?: number,
  ): Promise<CoverageCheckResponseDto> {
    try {
      return await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
        const nodes = await qr.manager.find(CommercialNode, {
          where: { tenantId, isActive: true },
        });
        const zones = await qr.manager.find(CoverageZone, {
          where: { tenantId, isActive: true },
        });

        const matches: Array<{
          id: string;
          name: string;
          type: 'NODE' | 'ZONE';
          available: boolean;
        }> = [];

        if (latitude !== undefined && longitude !== undefined) {
          for (const node of nodes) {
            const distanceKm = this.calculateDistanceKm(
              latitude,
              longitude,
              node.latitude,
              node.longitude,
            );
            if (distanceKm <= 5) {
              matches.push({ id: node.id, name: node.name, type: 'NODE', available: true });
            }
          }

          for (const zone of zones) {
            const distanceKm = this.calculateDistanceKm(
              latitude,
              longitude,
              zone.centerLatitude,
              zone.centerLongitude,
            );
            if (distanceKm <= Number(zone.radiusKm)) {
              matches.push({ id: zone.id, name: zone.name, type: 'ZONE', available: true });
            }
          }
        }

        if (matches.length > 0) {
          return {
            available: true,
            reason: 'Cobertura comercial disponible para la ubicación consultada.',
            matches,
          };
        }

        return {
          available: false,
          reason:
            latitude !== undefined && longitude !== undefined
              ? 'No se encontró cobertura comercial activa para la ubicación consultada.'
              : `No hay cobertura comercial activa configurada para la dirección ${address}.`,
          matches: [],
        };
      });
    } catch (error) {
      if (this.isTenantCommercialSchemaCompatibilityError(error)) {
        this.logger.warn(
          `Validación de cobertura no disponible en schema ${schemaName}. Se retorna respuesta no viable por compatibilidad temporal.`,
        );
        return {
          available: false,
          reason:
            'La cobertura comercial aún no está habilitada para esta empresa. Aplica migraciones tenant y reintenta.',
          matches: [],
        };
      }
      throw error;
    }
  }

  /**
   * Crea un nodo comercial en el schema del tenant autenticado con auditoría.
   */
  async createCommercialNode(
    tenantId: string,
    schemaName: string,
    dto: CreateCommercialNodeDto,
    actorUserId?: string,
  ): Promise<CoverageAdminResponseDto> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = qr.manager.create(CommercialNode, {
        tenantId,
        name: dto.name,
        latitude: dto.latitude,
        longitude: dto.longitude,
        isActive: dto.isActive ?? true,
      });
      const saved = await qr.manager.save(CommercialNode, entity);

      await this.auditService.log({
        tenantId,
        schemaName,
        userId: actorUserId ?? null,
        action: AuditAction.CREATE,
        entityType: 'CommercialNode',
        entityId: saved.id,
        newValue: this.toCommercialNodeDto(saved) as unknown as Record<string, unknown>,
      });

      return this.getCoverageAdmin(tenantId, schemaName);
    });
  }

  /**
   * Actualiza un nodo comercial tenant-managed y registra delta de auditoría.
   */
  async updateCommercialNode(
    tenantId: string,
    schemaName: string,
    nodeId: string,
    dto: UpdateCommercialNodeDto,
    actorUserId?: string,
  ): Promise<CoverageAdminResponseDto> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(CommercialNode, {
        where: { id: nodeId, tenantId },
      });
      if (!entity) {
        throw new NotFoundException(`Nodo comercial con id "${nodeId}" no encontrado.`);
      }

      const oldValue = this.toCommercialNodeDto(entity);
      if (dto.name !== undefined) entity.name = dto.name;
      if (dto.latitude !== undefined) entity.latitude = dto.latitude;
      if (dto.longitude !== undefined) entity.longitude = dto.longitude;
      if (dto.isActive !== undefined) entity.isActive = dto.isActive;

      const saved = await qr.manager.save(CommercialNode, entity);

      await this.auditService.log({
        tenantId,
        schemaName,
        userId: actorUserId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'CommercialNode',
        entityId: saved.id,
        oldValue: oldValue as unknown as Record<string, unknown>,
        newValue: this.toCommercialNodeDto(saved) as unknown as Record<string, unknown>,
      });

      return declareAuditChanges(
        await this.getCoverageAdmin(tenantId, schemaName),
        oldValue,
        this.toCommercialNodeDto(saved),
      );
    });
  }

  async createCoverageZone(
    tenantId: string,
    schemaName: string,
    dto: CreateCoverageZoneDto,
    actorUserId?: string,
  ): Promise<CoverageAdminResponseDto> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = qr.manager.create(CoverageZone, {
        tenantId,
        name: dto.name,
        centerLatitude: dto.centerLatitude,
        centerLongitude: dto.centerLongitude,
        radiusKm: dto.radiusKm.toFixed(2),
        isActive: dto.isActive ?? true,
      });
      const saved = await qr.manager.save(CoverageZone, entity);

      await this.auditService.log({
        tenantId,
        schemaName,
        userId: actorUserId ?? null,
        action: AuditAction.CREATE,
        entityType: 'CoverageZone',
        entityId: saved.id,
        newValue: this.toCoverageZoneDto(saved) as unknown as Record<string, unknown>,
      });

      return this.getCoverageAdmin(tenantId, schemaName);
    });
  }

  async updateCoverageZone(
    tenantId: string,
    schemaName: string,
    zoneId: string,
    dto: UpdateCoverageZoneDto,
    actorUserId?: string,
  ): Promise<CoverageAdminResponseDto> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(CoverageZone, {
        where: { id: zoneId, tenantId },
      });
      if (!entity) {
        throw new NotFoundException(`Zona de cobertura con id "${zoneId}" no encontrada.`);
      }

      const oldValue = this.toCoverageZoneDto(entity);
      if (dto.name !== undefined) entity.name = dto.name;
      if (dto.centerLatitude !== undefined) entity.centerLatitude = dto.centerLatitude;
      if (dto.centerLongitude !== undefined) entity.centerLongitude = dto.centerLongitude;
      if (dto.radiusKm !== undefined) entity.radiusKm = dto.radiusKm.toFixed(2);
      if (dto.isActive !== undefined) entity.isActive = dto.isActive;

      const saved = await qr.manager.save(CoverageZone, entity);

      await this.auditService.log({
        tenantId,
        schemaName,
        userId: actorUserId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'CoverageZone',
        entityId: saved.id,
        oldValue: oldValue as unknown as Record<string, unknown>,
        newValue: this.toCoverageZoneDto(saved) as unknown as Record<string, unknown>,
      });

      return declareAuditChanges(
        await this.getCoverageAdmin(tenantId, schemaName),
        oldValue,
        this.toCoverageZoneDto(saved),
      );
    });
  }

  /**
   * Soft-delete idempotente para nodos comerciales tenant-managed.
   */
  async removeCoverageNode(
    tenantId: string,
    schemaName: string,
    nodeId: string,
    actorUserId?: string,
  ): Promise<CoverageAdminResponseDto> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(CommercialNode, {
        where: { id: nodeId, tenantId },
        withDeleted: true,
      });
      if (!entity) {
        throw new NotFoundException(`Nodo comercial con id "${nodeId}" no encontrado.`);
      }

      if (entity.deletedAt) {
        return this.getCoverageAdmin(tenantId, schemaName);
      }

      const oldValue = this.toCommercialNodeDto(entity);
      entity.isActive = false;
      entity.deletedAt = new Date();

      await qr.manager.save(CommercialNode, entity);

      await this.auditService.log({
        tenantId,
        schemaName,
        userId: actorUserId ?? null,
        action: AuditAction.DELETE,
        entityType: 'CommercialNode',
        entityId: entity.id,
        oldValue: oldValue as unknown as Record<string, unknown>,
        newValue: this.toCommercialNodeDto(entity) as unknown as Record<string, unknown>,
      });

      return this.getCoverageAdmin(tenantId, schemaName);
    });
  }

  /**
   * Soft-delete idempotente para zonas de cobertura tenant-managed.
   */
  async removeCoverageZone(
    tenantId: string,
    schemaName: string,
    zoneId: string,
    actorUserId?: string,
  ): Promise<CoverageAdminResponseDto> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(CoverageZone, {
        where: { id: zoneId, tenantId },
        withDeleted: true,
      });
      if (!entity) {
        throw new NotFoundException(`Zona de cobertura con id "${zoneId}" no encontrada.`);
      }

      if (entity.deletedAt) {
        return this.getCoverageAdmin(tenantId, schemaName);
      }

      const oldValue = this.toCoverageZoneDto(entity);
      entity.isActive = false;
      entity.deletedAt = new Date();

      await qr.manager.save(CoverageZone, entity);

      await this.auditService.log({
        tenantId,
        schemaName,
        userId: actorUserId ?? null,
        action: AuditAction.DELETE,
        entityType: 'CoverageZone',
        entityId: entity.id,
        oldValue: oldValue as unknown as Record<string, unknown>,
        newValue: this.toCoverageZoneDto(entity) as unknown as Record<string, unknown>,
      });

      return this.getCoverageAdmin(tenantId, schemaName);
    });
  }

  /**
   * Retorna catálogo activo para consumo self-service y CRM read-only.
   */
  async getPlanCatalog(
    tenantId: string,
    schemaName: string,
  ): Promise<PlanCatalogItemResponseDto[]> {
    try {
      return await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
        const items = await qr.manager.find(PlanCatalogItem, {
          where: { tenantId },
          order: { createdAt: 'DESC' },
        });
        return items.map((item) => this.toPlanCatalogDto(item));
      });
    } catch (error) {
      if (this.isTenantCommercialSchemaCompatibilityError(error)) {
        this.logger.warn(
          `Catalogo comercial no disponible en schema ${schemaName}. Se retorna lista vacía hasta aplicar migraciones tenant.`,
        );
        return [];
      }
      throw error;
    }
  }

  async createPlanCatalogItem(
    tenantId: string,
    schemaName: string,
    dto: CreatePlanCatalogItemDto,
    actorUserId?: string,
  ): Promise<PlanCatalogItemResponseDto[]> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // Regla comercial: installationRule faltante se interpreta como ALWAYS.
      // Si la regla es NONE, la instalacion siempre se cobra en 0 sin importar el payload.
      const installationRule = dto.installationRule ?? 'ALWAYS';
      const installationFee =
        installationRule === 'NONE' ? '0.00' : (dto.installationFee ?? 0).toFixed(2);

      const entity = qr.manager.create(PlanCatalogItem, {
        tenantId,
        name: dto.name,
        technology: dto.technology,
        installationRule,
        downloadSpeedMbps: dto.downloadSpeedMbps,
        uploadSpeedMbps: dto.uploadSpeedMbps,
        basePrice: dto.basePrice.toFixed(2),
        installationFee,
        validFrom: dto.validFrom ? new Date(dto.validFrom) : null,
        validTo: dto.validTo ? new Date(dto.validTo) : null,
        isActive: dto.isActive ?? true,
      });

      const saved = await qr.manager.save(PlanCatalogItem, entity);

      await this.auditService.log({
        tenantId,
        schemaName,
        userId: actorUserId ?? null,
        action: AuditAction.CREATE,
        entityType: 'PlanCatalogItem',
        entityId: saved.id,
        newValue: this.toPlanCatalogDto(saved) as unknown as Record<string, unknown>,
      });

      return this.getPlanCatalog(tenantId, schemaName);
    });
  }

  async updatePlanCatalogItem(
    tenantId: string,
    schemaName: string,
    planId: string,
    dto: UpdatePlanCatalogItemDto,
    actorUserId?: string,
  ): Promise<PlanCatalogItemResponseDto[]> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(PlanCatalogItem, {
        where: { id: planId, tenantId },
      });
      if (!entity) {
        throw new NotFoundException(`Plan con id "${planId}" no encontrado.`);
      }

      const oldValue = this.toPlanCatalogDto(entity);

      if (dto.name !== undefined) entity.name = dto.name;
      if (dto.technology !== undefined) entity.technology = dto.technology;
      if (dto.downloadSpeedMbps !== undefined) entity.downloadSpeedMbps = dto.downloadSpeedMbps;
      if (dto.uploadSpeedMbps !== undefined) entity.uploadSpeedMbps = dto.uploadSpeedMbps;
      if (dto.basePrice !== undefined) entity.basePrice = dto.basePrice.toFixed(2);
      if (dto.installationRule !== undefined) entity.installationRule = dto.installationRule;
      // La regla efectiva siempre manda sobre installationFee para evitar estados inconsistentes.
      if (entity.installationRule === 'NONE') {
        entity.installationFee = '0.00';
      } else if (dto.installationFee !== undefined) {
        entity.installationFee = dto.installationFee.toFixed(2);
      }
      if (dto.validFrom !== undefined)
        entity.validFrom = dto.validFrom ? new Date(dto.validFrom) : null;
      if (dto.validTo !== undefined) entity.validTo = dto.validTo ? new Date(dto.validTo) : null;
      if (dto.isActive !== undefined) entity.isActive = dto.isActive;

      const saved = await qr.manager.save(PlanCatalogItem, entity);

      await this.auditService.log({
        tenantId,
        schemaName,
        userId: actorUserId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'PlanCatalogItem',
        entityId: saved.id,
        oldValue: oldValue as unknown as Record<string, unknown>,
        newValue: this.toPlanCatalogDto(saved) as unknown as Record<string, unknown>,
      });

      return declareAuditChanges(
        await this.getPlanCatalog(tenantId, schemaName),
        oldValue,
        this.toPlanCatalogDto(saved),
      );
    });
  }

  /**
   * Soft-delete idempotente de plan del catálogo para el tenant autenticado.
   */
  async removePlanCatalogItem(
    tenantId: string,
    schemaName: string,
    planId: string,
    actorUserId?: string,
  ): Promise<PlanCatalogItemResponseDto[]> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const entity = await qr.manager.findOne(PlanCatalogItem, {
        where: { id: planId, tenantId },
        withDeleted: true,
      });
      if (!entity) {
        throw new NotFoundException(`Plan con id "${planId}" no encontrado.`);
      }

      if (entity.deletedAt) {
        return this.getPlanCatalog(tenantId, schemaName);
      }

      const oldValue = this.toPlanCatalogDto(entity);
      entity.isActive = false;
      entity.deletedAt = new Date();

      await qr.manager.save(PlanCatalogItem, entity);

      await this.auditService.log({
        tenantId,
        schemaName,
        userId: actorUserId ?? null,
        action: AuditAction.DELETE,
        entityType: 'PlanCatalogItem',
        entityId: entity.id,
        oldValue: oldValue as unknown as Record<string, unknown>,
        newValue: this.toPlanCatalogDto(entity) as unknown as Record<string, unknown>,
      });

      return this.getPlanCatalog(tenantId, schemaName);
    });
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // ADDITIONAL PRODUCTS (legacy — lectura desde MOD06; escritura deshabilitada)
  // ══════════════════════════════════════════════════════════════════════════════

  private static readonly LEGACY_PRODUCTS_SUNSET_MESSAGE =
    'Los endpoints /tenants/me/additional-products están deprecados. Usa /commercial/catalog/products.';

  private mapCommercialCategoryToLegacy(category: string): AdditionalProductCategory {
    if (Object.values(AdditionalProductCategory).includes(category as AdditionalProductCategory)) {
      return category as AdditionalProductCategory;
    }

    return AdditionalProductCategory.CONNECTIVITY;
  }

  /**
   * Shim de lectura legacy sobre tablas de MOD06.
   * Retiro planificado: 2026-09-30. No se cablea CommercialCatalogReadPort aquí
   * (ciclo TenantModule ↔ CommercialModule). El puerto no trae `category`,
   * requerido por AdditionalProductResponseDto — no romper el DTO del path deprecado.
   */
  async getAdditionalProducts(
    tenantId: string,
    schemaName: string,
  ): Promise<AdditionalProductResponseDto[]> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const rows = (await qr.query(
        `
        SELECT
          ci.id,
          ci.name,
          pd.category,
          ci.is_active AS "isActive",
          ci.created_at AS "createdAt",
          ci.updated_at AS "updatedAt"
        FROM catalog_items ci
        INNER JOIN product_details pd ON pd.item_id = ci.id
        WHERE ci.tenant_id = $1
          AND ci.type = 'PRODUCT'
          AND ci.deleted_at IS NULL
        ORDER BY pd.category ASC, ci.name ASC
        `,
        [tenantId],
      )) as Array<{
        id: string;
        name: string;
        category: string;
        isActive: boolean;
        createdAt: Date;
        updatedAt: Date;
      }>;

      return rows.map((row, index) => ({
        id: row.id,
        name: row.name,
        category: this.mapCommercialCategoryToLegacy(row.category),
        sortOrder: index,
        isActive: row.isActive,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }));
    });
  }

  async createAdditionalProduct(
    _tenantId: string,
    _schemaName: string,
    _dto: CreateAdditionalProductDto,
    _actorUserId?: string,
  ): Promise<AdditionalProductResponseDto[]> {
    throw new GoneException(TenantService.LEGACY_PRODUCTS_SUNSET_MESSAGE);
  }

  async updateAdditionalProduct(
    _tenantId: string,
    _schemaName: string,
    _productId: string,
    _dto: UpdateAdditionalProductDto,
    _actorUserId?: string,
  ): Promise<AdditionalProductResponseDto[]> {
    throw new GoneException(TenantService.LEGACY_PRODUCTS_SUNSET_MESSAGE);
  }

  async removeAdditionalProduct(
    _tenantId: string,
    _schemaName: string,
    _productId: string,
    _actorUserId?: string,
  ): Promise<AdditionalProductResponseDto[]> {
    throw new GoneException(TenantService.LEGACY_PRODUCTS_SUNSET_MESSAGE);
  }

  /** Mapea Tenant a TenantSelfResponseDto — solo campos del panel empresarial. */
  private toSelfResponseDto(tenant: Tenant): TenantSelfResponseDto {
    const dto = new TenantSelfResponseDto();
    dto.id = tenant.id;
    dto.name = tenant.name;
    dto.slug = tenant.slug;
    dto.status = tenant.status;
    dto.contactEmail = tenant.contactEmail;
    dto.legalName = tenant.legalName ?? null;
    dto.nit = tenant.nit ?? null;
    dto.nitDv = tenant.nitDv ?? null;
    dto.city = tenant.city ?? null;
    dto.department = tenant.department ?? null;
    dto.countryCode = tenant.countryCode ?? null;
    dto.phone = tenant.phone ?? null;
    dto.website = tenant.website ?? null;
    dto.createdAt = tenant.createdAt;
    // Branding
    dto.logoLightUrl = tenant.logoLightUrl ?? null;
    dto.logoLightAssetId = tenant.logoLightAssetId ?? null;
    dto.logoDarkUrl = tenant.logoDarkUrl ?? null;
    dto.logoDarkAssetId = tenant.logoDarkAssetId ?? null;
    dto.sealLightUrl = tenant.sealLightUrl ?? null;
    dto.sealLightAssetId = tenant.sealLightAssetId ?? null;
    dto.sealDarkUrl = tenant.sealDarkUrl ?? null;
    dto.sealDarkAssetId = tenant.sealDarkAssetId ?? null;
    dto.faviconLightUrl = tenant.faviconLightUrl ?? null;
    dto.faviconLightAssetId = tenant.faviconLightAssetId ?? null;
    dto.faviconDarkUrl = tenant.faviconDarkUrl ?? null;
    dto.faviconDarkAssetId = tenant.faviconDarkAssetId ?? null;
    dto.loginBackgroundLightUrl = tenant.loginBackgroundLightUrl ?? null;
    dto.loginBackgroundLightAssetId = tenant.loginBackgroundLightAssetId ?? null;
    dto.loginBackgroundDarkUrl = tenant.loginBackgroundDarkUrl ?? null;
    dto.loginBackgroundDarkAssetId = tenant.loginBackgroundDarkAssetId ?? null;
    dto.showTenantName = tenant.showTenantName ?? true;
    dto.brandingProductName = tenant.brandingProductName ?? null;
    dto.brandingSurfaceName = tenant.brandingSurfaceName ?? null;
    dto.brandingMetadataTitle = tenant.brandingMetadataTitle ?? null;
    dto.brandingMetadataDescription = tenant.brandingMetadataDescription ?? null;
    return dto;
  }

  private toPublicBrandingDto(tenant: Tenant): TenantPublicBrandingDto {
    const metadata = this.resolveEffectiveBrandingMetadata(tenant);

    return {
      displayName: metadata.displayName,
      productName: metadata.productName,
      surfaceName: metadata.surfaceName,
      metadataTitle: metadata.metadataTitle,
      metadataDescription: metadata.metadataDescription,
      showTenantName: tenant.showTenantName ?? true,
      logoLightUrl: tenant.logoLightUrl ?? null,
      logoDarkUrl: tenant.logoDarkUrl ?? null,
      sealLightUrl: tenant.sealLightUrl ?? null,
      sealDarkUrl: tenant.sealDarkUrl ?? null,
      faviconLightUrl: tenant.faviconLightUrl ?? null,
      faviconDarkUrl: tenant.faviconDarkUrl ?? null,
      loginBackgroundLightUrl: tenant.loginBackgroundLightUrl ?? null,
      loginBackgroundDarkUrl: tenant.loginBackgroundDarkUrl ?? null,
    };
  }

  private toCommercialNodeDto(entity: CommercialNode) {
    return {
      id: entity.id,
      name: entity.name,
      latitude: entity.latitude,
      longitude: entity.longitude,
      isActive: entity.isActive,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }

  private toCoverageZoneDto(entity: CoverageZone) {
    return {
      id: entity.id,
      name: entity.name,
      centerLatitude: entity.centerLatitude,
      centerLongitude: entity.centerLongitude,
      radiusKm: Number(entity.radiusKm),
      isActive: entity.isActive,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }

  private toPlanCatalogDto(entity: PlanCatalogItem): PlanCatalogItemResponseDto {
    return {
      id: entity.id,
      name: entity.name,
      technology: entity.technology,
      installationRule: entity.installationRule,
      downloadSpeedMbps: entity.downloadSpeedMbps,
      uploadSpeedMbps: entity.uploadSpeedMbps,
      basePrice: Number(entity.basePrice),
      installationFee: Number(entity.installationFee),
      validFrom: entity.validFrom,
      validTo: entity.validTo,
      isActive: entity.isActive,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }

  private calculateDistanceKm(latA: number, lonA: number, latB: number, lonB: number): number {
    const earthRadiusKm = 6371;
    const dLat = this.toRadians(latB - latA);
    const dLon = this.toRadians(lonB - lonA);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(this.toRadians(latA)) *
        Math.cos(this.toRadians(latB)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return earthRadiusKm * c;
  }

  private toRadians(value: number): number {
    return (value * Math.PI) / 180;
  }

  private isTenantCommercialSchemaCompatibilityError(error: unknown): boolean {
    const pgCode = this.extractPgErrorCode(error);
    return pgCode === '42P01' || pgCode === '42703';
  }

  private extractPgErrorCode(error: unknown): string | undefined {
    if (!error || typeof error !== 'object') {
      return undefined;
    }

    const visited = new Set<object>();
    const stack: Array<Record<string, unknown>> = [error as Record<string, unknown>];

    while (stack.length > 0) {
      const current = stack.pop();
      if (!current || visited.has(current)) {
        continue;
      }
      visited.add(current);

      if (typeof current.code === 'string') {
        return current.code;
      }

      if (current.driverError && typeof current.driverError === 'object') {
        stack.push(current.driverError as Record<string, unknown>);
      }

      if (current.cause && typeof current.cause === 'object') {
        stack.push(current.cause as Record<string, unknown>);
      }
    }

    return undefined;
  }

  /** Normaliza configuración operativa aplicando defaults. */
  private toSelfSettingsDto(tenant: Tenant): TenantSelfSettingsResponseDto {
    const settings = this.asRecord(tenant.settings);
    const features = this.asRecord(settings['features']);
    const dto = new TenantSelfSettingsResponseDto();
    dto.timezone = String(settings['timezone'] ?? 'America/Bogota');
    dto.currency = String(settings['currency'] ?? 'COP');
    dto.language = String(settings['language'] ?? 'es-CO');
    dto.country = String(settings['country'] ?? 'CO');
    dto.fiberInstallationThresholdMeters = Number(
      settings['fiberInstallationThresholdMeters'] ?? 50,
    );
    dto.pqrOperatorCode =
      typeof settings['pqrOperatorCode'] === 'string' ? settings['pqrOperatorCode'] : null;
    dto.features = {
      billing: Boolean(features['billing'] ?? false),
      mfa_required_all: Boolean(features['mfa_required_all'] ?? false),
    };
    return dto;
  }

  /**
   * Administrador principal designado del tenant (ADR-063), o `null` si aún no
   * hay ninguno.
   *
   * Lee siempre contra la base y no contra la caché de tenant: la designación es
   * un control de privilegio y una lectura obsoleta decidiría mal quién puede
   * ser eliminado.
   */
  async getPrincipalAdminUserId(tenantId: string): Promise<string | null> {
    const tenant = await this.tenantRepo.findOne({
      where: { id: tenantId },
      select: { id: true, principalAdminUserId: true },
    });

    if (!tenant) {
      throw new NotFoundException(`Tenant con id "${tenantId}" no encontrado.`);
    }

    return tenant.principalAdminUserId;
  }

  /**
   * Designa el administrador principal del tenant (ADR-063).
   *
   * Operación explícita y auditada — nunca un efecto colateral. El módulo de
   * usuarios es quien valida que `userId` sea un ADMIN activo de este tenant:
   * la tabla `users` vive en su schema y es su boundary, no el de este módulo.
   * Aquí se persiste la designación y se deja el asiento de auditoría.
   */
  async setPrincipalAdminUserId(
    tenantId: string,
    userId: string,
    actorUserId?: string,
  ): Promise<void> {
    const { previous, saved } = await this.writeTenant(tenantId, (current) =>
      current.principalAdminUserId === userId ? null : { principalAdminUserId: userId },
    );
    if (previous.principalAdminUserId === userId) {
      return;
    }

    await this.invalidateTenantCache(saved.id, saved.slug);

    await this.auditService.log({
      tenantId: saved.id,
      schemaName: saved.schemaName,
      userId: actorUserId ?? null,
      action: AuditAction.UPDATE,
      entityType: 'TenantPrincipalAdmin',
      entityId: saved.id,
      oldValue: { principalAdminUserId: previous.principalAdminUserId },
      newValue: { principalAdminUserId: userId },
    });
  }

  /** Busca un tenant por su slug — usado en TenantMiddleware */
  async findBySlug(slug: string): Promise<Tenant | null> {
    const cachedTenant = await this.getCachedTenant(this.buildSlugCacheKey(slug));
    if (cachedTenant) {
      return cachedTenant;
    }

    const tenant = await this.tenantRepo.findOne({ where: { slug } });
    if (tenant) {
      await this.cacheTenant(tenant);
    }
    return tenant;
  }

  /**
   * Busca un tenant por UUID devolviendo la entidad completa.
   * Se usa en el resolver de contexto cuando el JWT ya trae tenantId + schemaName.
   */
  async findById(id: string): Promise<Tenant | null> {
    return this.findTenantEntityById(id);
  }

  /**
   * Actualiza datos de un tenant existente.
   *
   * INMUTABLE: slug y schemaName no se pueden modificar post-creacion.
   * Si se intenta cambiar el status a SUSPENDED, se registra en auditoria
   * (implementado en Sprint 1 Semana 2+ via AuditInterceptor).
   */
  async update(id: string, dto: UpdateTenantDto): Promise<TenantResponseDto> {
    // DT-4 v1.1 §8.4: el estado por PATCH solo se mueve entre ACTIVE, SUSPENDED
    // e INACTIVE. Se valida antes de escribir: un 409 no modifica nada.
    let previousStatus: TenantStatus | undefined;
    if (dto.status !== undefined) {
      previousStatus = await this.getCurrentStatus(id);
      assertTenantStatusTransition('patch', previousStatus, dto.status);
    }
    if (dto.settings?.timezone !== undefined) {
      this.assertValidTimezone(dto.settings.timezone);
    }

    // Aplicar solo los campos presentes en el DTO (operacion PATCH).
    const patch: Partial<Tenant> = {};
    const assign = <K extends keyof Tenant>(key: K, value: Tenant[K]): void => {
      patch[key] = value;
    };
    if (dto.name !== undefined) assign('name', dto.name);
    if (dto.status !== undefined) assign('status', dto.status);
    if (dto.contactEmail !== undefined) assign('contactEmail', dto.contactEmail);
    if (dto.maxSubscribers !== undefined) assign('maxSubscribers', dto.maxSubscribers ?? null);
    // Datos legales
    if (dto.legalName !== undefined) assign('legalName', dto.legalName ?? null);
    if (dto.nit !== undefined) assign('nit', dto.nit ?? null);
    if (dto.nitDv !== undefined) assign('nitDv', dto.nitDv ?? null);
    if (dto.companyType !== undefined) assign('companyType', dto.companyType ?? null);
    // Dirección
    if (dto.address !== undefined) assign('address', dto.address ?? null);
    if (dto.city !== undefined) assign('city', dto.city ?? null);
    if (dto.department !== undefined) assign('department', dto.department ?? null);
    if (dto.countryCode !== undefined) assign('countryCode', dto.countryCode ?? null);
    if (dto.postalCode !== undefined) assign('postalCode', dto.postalCode ?? null);
    if (dto.coordinates !== undefined) assign('coordinates', dto.coordinates ?? null);
    // Contacto adicional
    if (dto.phone !== undefined) assign('phone', dto.phone ?? null);
    if (dto.website !== undefined) assign('website', dto.website ?? null);
    if (dto.economicSector !== undefined) assign('economicSector', dto.economicSector ?? null);

    const { settings } = dto;
    const { previous, saved: updated } = await this.writeTenant(
      id,
      (current) =>
        settings === undefined
          ? patch
          : { ...patch, settings: this.mergeSettings(current, settings) },
      previousStatus,
    );
    await this.invalidateTenantCache(updated.id, updated.slug);
    this.logger.log(`Tenant actualizado: id=${updated.id} status=${updated.status}`);
    void this.searchQueueService.enqueueTenantUpsert(updated.id);

    return declareAuditChanges(
      this.toResponseDto(updated),
      this.auditView(previous, { ...previous }, previous.settings),
      this.auditView(updated, { ...updated }, updated.settings),
    );
  }

  /**
   * Suspende un tenant y fuerza invalidacion de cache para cortar acceso inmediato.
   * DT-4 v1.1 §8.4: solo desde ACTIVE o SUSPENDED (idempotente).
   */
  async suspend(id: string): Promise<TenantResponseDto> {
    return this.updateStatus(id, TenantStatus.SUSPENDED, 'suspend');
  }

  /**
   * Activa un tenant suspendido, inactivo o marcado para eliminación (restauración
   * de ADR-033). DT-4 v1.1 §8.4: nunca salta el aprovisionamiento.
   */
  async activate(id: string): Promise<TenantResponseDto> {
    return this.updateStatus(id, TenantStatus.ACTIVE, 'activate');
  }

  /**
   * Actualiza el estado de provisioning con invalidación de caché consistente.
   * Se usa desde el encolado (`enqueue`, a PROVISIONING_FAILED si la cola falla)
   * y desde `retryProvisioning` (a PROVISIONING).
   *
   * DT-4 v1.1: aplica su propia fila de la tabla de transiciones (vía
   * `provisioning`): a PROVISIONING solo desde PROVISIONING o PROVISIONING_FAILED;
   * a PROVISIONING_FAILED solo desde PROVISIONING. Pasa por el mismo UPDATE
   * condicional que las vías públicas: un tenant marcado o activo nunca vuelve
   * a aprovisionamiento por aquí (409 TENANT_STATUS_TRANSITION_NOT_ALLOWED).
   */
  async setProvisioningStatus(
    id: string,
    status: TenantStatus.PROVISIONING | TenantStatus.PROVISIONING_FAILED,
  ): Promise<TenantResponseDto> {
    return this.updateStatus(id, status, 'provisioning');
  }

  /**
   * Estado actual del tenant leído de la base, sin pasar por la caché.
   * Lo usa la guarda inicial de `retry-provisioning` (DT-4 v1.1 §8.2).
   */
  async getCurrentStatus(id: string): Promise<TenantStatus> {
    const tenant = await this.tenantRepo.findOne({ where: { id } });
    if (!tenant) {
      throw new NotFoundException(`Tenant con id "${id}" no encontrado.`);
    }
    return tenant.status;
  }

  /**
   * Lee settings funcionales del tenant aplicando defaults para claves faltantes.
   */
  async getSettings(tenantId: string): Promise<TenantSettingsResponseDto> {
    const tenant = await this.tenantRepo.findOne({ where: { id: tenantId } });
    if (!tenant) {
      throw new NotFoundException(`Tenant con id "${tenantId}" no encontrado.`);
    }

    return this.normalizeTenantSettings(tenant);
  }

  /**
   * Aplica merge parcial de configuración funcional y persiste el JSONB `settings`.
   */
  async updateSettings(
    tenantId: string,
    dto: UpdateTenantSettingsDto,
    actorUserId?: string,
  ): Promise<TenantSettingsResponseDto> {
    if (dto.timezone !== undefined) {
      this.assertValidTimezone(dto.timezone);
    }

    const { previous, saved } = await this.writeTenant(tenantId, (current) => ({
      settings: this.mergeSettings(current, dto),
      ...(dto.maxSubscribers !== undefined ? { maxSubscribers: dto.maxSubscribers } : {}),
    }));
    await this.invalidateTenantCache(saved.id, saved.slug);

    const oldValue = this.normalizeTenantSettings(previous);
    const newValue = this.normalizeTenantSettings(saved);

    const before = this.auditView(previous, { ...oldValue }, oldValue);
    const after = this.auditView(saved, { ...newValue }, newValue);

    await this.auditService.log({
      tenantId: saved.id,
      schemaName: saved.schemaName,
      userId: actorUserId ?? null,
      action: AuditAction.UPDATE,
      entityType: 'TenantSettings',
      entityId: saved.id,
      oldValue: oldValue as unknown as Record<string, unknown>,
      newValue: newValue as unknown as Record<string, unknown>,
      changedFields: changedFieldsBetween(before, after),
    });

    return declareAuditChanges(newValue, before, after);
  }

  /**
   * Convierte el slug del tenant al nombre del schema PostgreSQL.
   *
   * Reglas:
   * - Prefijo fijo: "tenant_"
   * - Guiones "-" → guiones_bajos "_" (PostgreSQL acepta _ en nombres de schema)
   * - Solo caracteres validos: [a-z0-9_]
   * - Longitud maxima resultante: 63 chars (limite PostgreSQL)
   *
   * Ejemplo: "mi-isp-colombia" → "tenant_mi_isp_colombia"
   */
  buildSchemaName(slug: string): string {
    const normalized = slug.toLowerCase().replace(/-/g, '_');
    return `tenant_${normalized}`;
  }

  /** Mapea entidad Tenant a DTO de respuesta publica */
  private toResponseDto(tenant: Tenant): TenantResponseDto {
    const dto = new TenantResponseDto();
    dto.id = tenant.id;
    dto.name = tenant.name;
    dto.slug = tenant.slug;
    dto.schemaName = tenant.schemaName;
    dto.status = tenant.status;
    dto.contactEmail = tenant.contactEmail;
    dto.adminEmail = tenant.adminEmail ?? null;
    dto.maxSubscribers = tenant.maxSubscribers;
    dto.settings = tenant.settings;
    // Datos legales
    dto.legalName = tenant.legalName ?? null;
    dto.nit = tenant.nit ?? null;
    dto.nitDv = tenant.nitDv ?? null;
    dto.companyType = tenant.companyType ?? null;
    // Dirección
    dto.address = tenant.address ?? null;
    dto.city = tenant.city ?? null;
    dto.department = tenant.department ?? null;
    dto.countryCode = tenant.countryCode ?? null;
    dto.postalCode = tenant.postalCode ?? null;
    dto.coordinates = tenant.coordinates ?? null;
    // Contacto adicional
    dto.phone = tenant.phone ?? null;
    dto.website = tenant.website ?? null;
    dto.economicSector = tenant.economicSector ?? null;
    // Branding
    dto.logoLightUrl = tenant.logoLightUrl ?? null;
    dto.logoLightAssetId = tenant.logoLightAssetId ?? null;
    dto.logoDarkUrl = tenant.logoDarkUrl ?? null;
    dto.logoDarkAssetId = tenant.logoDarkAssetId ?? null;
    dto.sealLightUrl = tenant.sealLightUrl ?? null;
    dto.sealLightAssetId = tenant.sealLightAssetId ?? null;
    dto.sealDarkUrl = tenant.sealDarkUrl ?? null;
    dto.sealDarkAssetId = tenant.sealDarkAssetId ?? null;
    dto.faviconLightUrl = tenant.faviconLightUrl ?? null;
    dto.faviconLightAssetId = tenant.faviconLightAssetId ?? null;
    dto.faviconDarkUrl = tenant.faviconDarkUrl ?? null;
    dto.faviconDarkAssetId = tenant.faviconDarkAssetId ?? null;
    dto.loginBackgroundLightUrl = tenant.loginBackgroundLightUrl ?? null;
    dto.loginBackgroundLightAssetId = tenant.loginBackgroundLightAssetId ?? null;
    dto.loginBackgroundDarkUrl = tenant.loginBackgroundDarkUrl ?? null;
    dto.loginBackgroundDarkAssetId = tenant.loginBackgroundDarkAssetId ?? null;
    dto.showTenantName = tenant.showTenantName ?? true;
    dto.brandingProductName = tenant.brandingProductName ?? null;
    dto.brandingSurfaceName = tenant.brandingSurfaceName ?? null;
    dto.brandingMetadataTitle = tenant.brandingMetadataTitle ?? null;
    dto.brandingMetadataDescription = tenant.brandingMetadataDescription ?? null;
    dto.createdAt = tenant.createdAt;
    dto.updatedAt = tenant.updatedAt;
    return dto;
  }

  private async updateBrandingState(
    tenantId: string,
    dto: UpdateTenantSelfBrandingDto,
    actorUserId?: string,
  ): Promise<Tenant> {
    const tenant = await this.tenantRepo.findOne({ where: { id: tenantId } });
    if (!tenant) {
      throw new NotFoundException(`Tenant con id "${tenantId}" no encontrado.`);
    }

    const patch = await this.resolveBrandingPatch(tenant, dto);
    if (dto.showTenantName !== undefined) {
      patch.showTenantName = dto.showTenantName;
    }
    if (dto.brandingProductName !== undefined) {
      patch.brandingProductName = dto.brandingProductName ?? null;
    }
    if (dto.brandingSurfaceName !== undefined) {
      patch.brandingSurfaceName = dto.brandingSurfaceName ?? null;
    }
    if (dto.brandingMetadataTitle !== undefined) {
      patch.brandingMetadataTitle = dto.brandingMetadataTitle ?? null;
    }
    if (dto.brandingMetadataDescription !== undefined) {
      patch.brandingMetadataDescription = dto.brandingMetadataDescription ?? null;
    }

    const { previous, saved } = await this.writeTenant(tenantId, () => patch);
    await this.invalidateTenantCache(saved.id, saved.slug);

    await this.auditService.log({
      tenantId: saved.id,
      schemaName: saved.schemaName,
      userId: actorUserId ?? null,
      action: AuditAction.UPDATE,
      entityType: 'TenantBranding',
      entityId: saved.id,
      oldValue: this.toBrandingAuditPayload(previous),
      newValue: this.toBrandingAuditPayload(saved),
    });

    return saved;
  }

  private async resolveBrandingPatch(
    tenant: Tenant,
    dto: UpdateTenantSelfBrandingDto,
  ): Promise<Partial<Tenant>> {
    const patch: Partial<Tenant> = {};
    for (const config of BRANDING_SLOT_CONFIGS) {
      const nextUrl = dto[config.urlKey];
      const nextAssetId = dto[config.assetKey];

      if (nextUrl === undefined && nextAssetId === undefined) {
        continue;
      }

      const previousAssetId = tenant[config.assetKey];

      if (nextAssetId !== undefined) {
        if (nextAssetId === null) {
          await this.softDeletePreviousBrandingAsset(tenant.schemaName, previousAssetId, null);
          patch[config.assetKey] = null;
          patch[config.urlKey] = nextUrl ?? null;
          continue;
        }

        const asset = await this.assertBrandingAssetMatchesSlot(
          nextAssetId,
          tenant.schemaName,
          config,
        );
        await this.softDeletePreviousBrandingAsset(tenant.schemaName, previousAssetId, asset.id);
        patch[config.assetKey] = asset.id;
        patch[config.urlKey] = this.requireBrandingPublicUrl(asset, config);
        continue;
      }

      await this.softDeletePreviousBrandingAsset(tenant.schemaName, previousAssetId, null);
      patch[config.assetKey] = null;
      patch[config.urlKey] = nextUrl ?? null;
    }
    return patch;
  }

  private async assignBrandingAssetToSlot(
    tenant: Tenant,
    config: BrandingSlotConfig,
    asset: MediaAssetResponseDto,
  ): Promise<Partial<Tenant>> {
    const previousAssetId = tenant[config.assetKey];
    await this.softDeletePreviousBrandingAsset(tenant.schemaName, previousAssetId, asset.id);
    return {
      [config.assetKey]: asset.id,
      [config.urlKey]: this.requireBrandingPublicUrl(asset, config),
    };
  }

  private getBrandingSlotConfig(
    usage: MediaUsage,
    themeVariant: NonNullable<MediaThemeVariant>,
  ): BrandingSlotConfig {
    const config = BRANDING_SLOT_CONFIGS.find(
      (item) => item.usage === usage && item.themeVariant === themeVariant,
    );

    if (!config) {
      throw new BadRequestException(
        `No existe un slot de branding para usage='${usage}' y themeVariant='${themeVariant}'.`,
      );
    }

    return config;
  }

  private async assertBrandingAssetMatchesSlot(
    assetId: string,
    tenantSchema: string,
    config: BrandingSlotConfig,
  ): Promise<MediaAssetResponseDto> {
    const asset = await this.mediaService.findOne(assetId, tenantSchema);

    if (asset.usage !== config.usage) {
      throw new BadRequestException(
        `El asset ${assetId} no corresponde al usage esperado para el slot ${config.urlKey}.`,
      );
    }

    if (asset.themeVariant !== config.themeVariant) {
      throw new BadRequestException(
        `El asset ${assetId} no corresponde a la variante ${config.themeVariant}.`,
      );
    }

    return asset;
  }

  private requireBrandingPublicUrl(
    asset: MediaAssetResponseDto,
    config: BrandingSlotConfig,
  ): string {
    if (!asset.publicUrl) {
      throw new BadRequestException(
        `El asset asignado al slot ${config.urlKey} no tiene una URL pública resoluble.`,
      );
    }

    return asset.publicUrl;
  }

  private async softDeletePreviousBrandingAsset(
    tenantSchema: string,
    previousAssetId: string | null,
    nextAssetId: string | null,
  ): Promise<void> {
    if (!previousAssetId || previousAssetId === nextAssetId) {
      return;
    }

    await this.mediaService.softDelete(previousAssetId, tenantSchema);
  }

  private toBrandingAuditPayload(tenant: Tenant): Record<string, unknown> {
    return {
      logoLightUrl: tenant.logoLightUrl ?? null,
      logoLightAssetId: tenant.logoLightAssetId ?? null,
      logoDarkUrl: tenant.logoDarkUrl ?? null,
      logoDarkAssetId: tenant.logoDarkAssetId ?? null,
      sealLightUrl: tenant.sealLightUrl ?? null,
      sealLightAssetId: tenant.sealLightAssetId ?? null,
      sealDarkUrl: tenant.sealDarkUrl ?? null,
      sealDarkAssetId: tenant.sealDarkAssetId ?? null,
      faviconLightUrl: tenant.faviconLightUrl ?? null,
      faviconLightAssetId: tenant.faviconLightAssetId ?? null,
      faviconDarkUrl: tenant.faviconDarkUrl ?? null,
      faviconDarkAssetId: tenant.faviconDarkAssetId ?? null,
      loginBackgroundLightUrl: tenant.loginBackgroundLightUrl ?? null,
      loginBackgroundLightAssetId: tenant.loginBackgroundLightAssetId ?? null,
      loginBackgroundDarkUrl: tenant.loginBackgroundDarkUrl ?? null,
      loginBackgroundDarkAssetId: tenant.loginBackgroundDarkAssetId ?? null,
      showTenantName: tenant.showTenantName ?? true,
      brandingProductName: tenant.brandingProductName ?? null,
      brandingSurfaceName: tenant.brandingSurfaceName ?? null,
      brandingMetadataTitle: tenant.brandingMetadataTitle ?? null,
      brandingMetadataDescription: tenant.brandingMetadataDescription ?? null,
    };
  }

  private resolveEffectiveBrandingMetadata(tenant: Tenant): EffectiveTenantBrandingMetadata {
    const fallbackDisplayName = this.normalizeNullableBrandingText(tenant.legalName) ?? tenant.name;
    const productName =
      this.normalizeNullableBrandingText(tenant.brandingProductName) ?? fallbackDisplayName;
    const surfaceName =
      this.normalizeNullableBrandingText(tenant.brandingSurfaceName) ?? 'Portal empresarial';
    const metadataTitle =
      this.normalizeNullableBrandingText(tenant.brandingMetadataTitle) ??
      `${productName} — Portal empresarial`;
    const metadataDescription =
      this.normalizeNullableBrandingText(tenant.brandingMetadataDescription) ??
      `Portal empresarial para la operación de ${productName} en iWana neXt.`;

    return {
      displayName: productName,
      productName,
      surfaceName,
      metadataTitle,
      metadataDescription,
    };
  }

  private normalizeNullableBrandingText(value: string | null | undefined): string | null {
    if (!value) {
      return null;
    }

    const normalized = value.trim();
    return normalized === '' ? null : normalized;
  }

  /** Busca un tenant por id con cache Redis para evitar lecturas repetidas al schema publico. */
  private async findTenantEntityById(id: string): Promise<Tenant | null> {
    const cachedTenant = await this.getCachedTenant(this.buildIdCacheKey(id));
    if (cachedTenant && cachedTenant.status !== 'PROVISIONING') {
      return cachedTenant;
    }

    const tenant = await this.tenantRepo.findOne({ where: { id } });
    if (tenant) {
      await this.cacheTenant(tenant);
    }
    return tenant;
  }

  /**
   * Guarda en cache por id y slug lo que una lectura acaba de traer de la base. Solo pueblan las
   * lecturas: tras escribir, otra petición pudo cambiar la fila antes de guardar la copia.
   *
   * - `NX`: la marca de una invalidación posterior a la lectura impide guardar la copia vieja.
   * - Una empresa en aprovisionamiento no se guarda: el worker la activa sin invalidar.
   */
  private async cacheTenant(tenant: Tenant): Promise<void> {
    if (tenant.status === TenantStatus.PROVISIONING) return;
    const serializedTenant = JSON.stringify(tenant);
    // atajo: no cubre una lectura que tarde más que la marca entre leer y guardar; si ocurre, subirla.
    await Promise.all(
      [this.buildIdCacheKey(tenant.id), this.buildSlugCacheKey(tenant.slug)].map((key) =>
        this.redis.set(key, serializedTenant, 'EX', TENANT_CACHE_TTL_SECONDS, 'NX'),
      ),
    );
  }

  /**
   * Pisa las entradas cacheadas con una marca vacía, que `getCachedTenant` trata como ausencia. Un
   * `DEL` dejaría que una lectura anterior al cambio repusiera su copia (p. ej. una empresa activa
   * recién suspendida). Se llama siempre después de confirmar la escritura. Las dos claves van en una
   * transacción: `TenantMiddleware` lee por id con sesión y por slug sin ella, y no deben discrepar.
   */
  private async invalidateTenantCache(id: string, slug: string): Promise<void> {
    const results = await this.redis
      .multi()
      .set(this.buildIdCacheKey(id), '', 'EX', TENANT_CACHE_INVALIDATION_TTL_SECONDS)
      .set(this.buildSlugCacheKey(slug), '', 'EX', TENANT_CACHE_INVALIDATION_TTL_SECONDS)
      .exec();
    // `exec` no lanza si falla un comando: devuelve su error.
    const failure = results?.find(([error]) => error)?.[0];
    if (failure) throw failure;
  }

  /** Lee y deserializa un tenant desde Redis. */
  private async getCachedTenant(cacheKey: string): Promise<Tenant | null> {
    const cachedValue = await this.redis.get(cacheKey);
    if (!cachedValue) {
      return null;
    }

    return JSON.parse(cachedValue) as Tenant;
  }

  private buildIdCacheKey(id: string): string {
    return `tenant:id:${id}`;
  }

  private buildSlugCacheKey(slug: string): string {
    return `tenant:slug:${slug}`;
  }

  /** Normaliza settings JSONB para entregar un contrato estable en API. */
  private normalizeTenantSettings(tenant: Tenant): TenantSettingsResponseDto {
    const settings = this.asRecord(tenant.settings);
    const features = this.asRecord(settings['features']);

    return {
      tenantId: tenant.id,
      timezone: this.stringOrDefault(settings['timezone'], DEFAULT_TENANT_SETTINGS.timezone),
      currency: this.stringOrDefault(settings['currency'], DEFAULT_TENANT_SETTINGS.currency),
      language: this.stringOrDefault(settings['language'], DEFAULT_TENANT_SETTINGS.language),
      country: this.stringOrDefault(settings['country'], DEFAULT_TENANT_SETTINGS.country),
      maxSubscribers: tenant.maxSubscribers,
      fiberInstallationThresholdMeters:
        typeof settings['fiberInstallationThresholdMeters'] === 'number' &&
        Number.isFinite(settings['fiberInstallationThresholdMeters'])
          ? settings['fiberInstallationThresholdMeters']
          : 50,
      features: {
        billing: this.booleanOrDefault(
          features['billing'],
          DEFAULT_TENANT_SETTINGS.features.billing,
        ),
        mfa_required_all: this.booleanOrDefault(
          features['mfa_required_all'],
          DEFAULT_TENANT_SETTINGS.features.mfa_required_all,
        ),
      },
    };
  }

  /** Fusiona un cambio parcial sobre los settings guardados, también dentro de `features`. */
  private mergeSettings(
    current: Tenant,
    dto: Omit<UpdateTenantSettingsDto, 'maxSubscribers'>,
  ): Record<string, unknown> {
    return {
      ...this.asRecord(current.settings),
      ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
      ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
      ...(dto.language !== undefined ? { language: dto.language } : {}),
      ...(dto.country !== undefined ? { country: dto.country } : {}),
      ...(dto.fiberInstallationThresholdMeters !== undefined
        ? { fiberInstallationThresholdMeters: dto.fiberInstallationThresholdMeters }
        : {}),
      ...(dto.features
        ? {
            features: {
              ...this.storedFeatures(current),
              ...(dto.features.billing !== undefined ? { billing: dto.features.billing } : {}),
              ...(dto.features.mfa_required_all !== undefined
                ? { mfa_required_all: dto.features.mfa_required_all }
                : {}),
            },
          }
        : {}),
    };
  }

  /**
   * `features` guardado. Uno malformado exige MFA (`TenantMfaPolicyReadAdapter`): se conserva esa
   * lectura para que fusionar otra clave no apague la política.
   */
  private storedFeatures(tenant: Tenant): Record<string, unknown> {
    const features = this.asRecord(tenant.settings)['features'];
    const malformed =
      features !== undefined &&
      (typeof features !== 'object' || features === null || Array.isArray(features));
    return malformed ? { mfa_required_all: true } : this.asRecord(features);
  }

  /**
   * Vista plana para auditar: los campos de `settings` y `features` se comparan sueltos, así
   * `changedFields` los nombra a ellos (`mfa_required_all`) y no al contenedor. La política de dos
   * pasos se lee como al aplicarla.
   */
  private auditView(tenant: Tenant, row: object, settings: unknown): Record<string, unknown> {
    const nested = this.asRecord(settings);
    return {
      ...nested,
      ...this.asRecord(nested['features']),
      ...row,
      settings: null,
      features: null,
      mfa_required_all: settingsRequireMfaForAll(tenant.settings),
    };
  }

  private assertValidTimezone(timezone: string): void {
    try {
      new Intl.DateTimeFormat('es-CO', { timeZone: timezone }).format(new Date());
    } catch {
      throw new BadRequestException('timezone inválida. Debe ser un identificador IANA.');
    }
  }

  private asRecord(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }

    return value as Record<string, unknown>;
  }

  private stringOrDefault(value: unknown, fallback: string): string {
    return typeof value === 'string' && value.trim() ? value : fallback;
  }

  private booleanOrDefault(value: unknown, fallback: boolean): boolean {
    return typeof value === 'boolean' ? value : fallback;
  }

  /**
   * Actualiza solo el estado operativo del tenant manteniendo invalidez de cache consistente.
   *
   * DT-4 v1.1: toda vía (`suspend`, `activate`, `provisioning`) aplica su fila de
   * la tabla de transiciones y escribe con un UPDATE condicional al estado leído
   * (compare-and-set). Si el estado cambió entre la lectura y la escritura, 0
   * filas → 409 TENANT_STATUS_TRANSITION_NOT_ALLOWED sin tocar caché ni auditoría.
   */
  private async updateStatus(
    id: string,
    status: TenantStatus,
    route: TenantStatusRoute,
  ): Promise<TenantResponseDto> {
    const previousStatus = await this.getCurrentStatus(id);
    assertTenantStatusTransition(route, previousStatus, status);
    const restoringMarked =
      previousStatus === TenantStatus.MARKED_FOR_DELETION && status === TenantStatus.ACTIVE;
    const patch: Partial<Tenant> =
      status === TenantStatus.ACTIVE ? { status, deletedAt: null } : { status };
    const { previous, saved: updated } = await this.writeTenant(id, () => patch, previousStatus);
    await this.invalidateTenantCache(updated.id, updated.slug);

    if (restoringMarked) {
      // DT-4 v1.1 §8.4: la restauración de un tenant marcado (ADR-033) queda
      // auditada desde el servicio, como delete(); no depende del interceptor.
      await this.auditService.log({
        tenantId: updated.id,
        schemaName: updated.schemaName,
        userId: null,
        action: AuditAction.UPDATE,
        entityType: TENANT_AUDIT_ENTITY_TYPE,
        entityId: updated.id,
        oldValue: this.toResponseDto(previous) as unknown as Record<string, unknown>,
        newValue: this.toResponseDto(updated) as unknown as Record<string, unknown>,
      });
      await this.emitLifecycle(TENANT_RESTORED_EVENT, updated);
    }

    this.logger.log(`Tenant ${status.toLowerCase()}: id=${updated.id} status=${updated.status}`);

    // `suspend` / `activate` / `retry-provisioning` no nombran el estado en el cuerpo.
    return declareAuditChanges(this.toResponseDto(updated), previous, updated);
  }

  /**
   * DT-4 v1.1: UPDATE condicional (compare-and-set) de `public.tenants`. Escribe
   * `patch` solo si la fila sigue en `expectedStatus`, en una única sentencia
   * parametrizada (compatible con pgBouncer en modo transacción).
   *
   * @returns el `updatedAt` guardado, o `null` si el estado ya no era el esperado.
   */
  private async compareAndSetTenant(
    repo: Repository<Tenant>,
    id: string,
    expectedStatus: TenantStatus,
    patch: Partial<Tenant>,
  ): Promise<Date | null> {
    const result = await repo
      .createQueryBuilder()
      .update(Tenant)
      .set(patch as QueryDeepPartialEntity<Tenant>)
      .where('id = :id AND status = :expectedStatus', { id, expectedStatus })
      .returning('updated_at')
      .execute();
    return (result.raw as Array<{ updated_at: Date }>)[0]?.updated_at ?? null;
  }

  /**
   * Única vía de escritura sobre una empresa existente: lee la fila vigente bloqueada, construye el
   * cambio sobre ella y persiste solo esas columnas. Así ninguna escritura repone un valor leído
   * antes de otro cambio (p. ej. `settings` sin la política MFA recién activada).
   *
   * - `buildPatch` devuelve `null` si no hay nada que escribir. No debe llamar a otros servicios: la
   *   fila está bloqueada.
   * - Con `expectedStatus` escribe con el UPDATE condicional de DT-4 v1.1 (409 si cambió).
   * - `previous` y `saved` son la fila real: sirven para auditoría y respuesta.
   * - Espera la fila 5 s como máximo; agotados, 409 `TENANT_UPDATE_IN_PROGRESS`.
   */
  private async writeTenant(
    id: string,
    buildPatch: (current: Tenant) => Partial<Tenant> | null,
    expectedStatus?: TenantStatus,
  ): Promise<{ previous: Tenant; saved: Tenant }> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        // Hay llamadores con otra conexión y filas bloqueadas (`transferPrincipalAdmin`): PostgreSQL
        // no ve ese ciclo, así que la espera tiene tope.
        await manager.query(`SET LOCAL lock_timeout = '5s'`);
        const repo = manager.getRepository(Tenant);
        const current = await repo.findOne({
          where: { id },
          // El bloqueo de un UPDATE sin claves: no choca con las FK que apuntan a la empresa.
          lock: { mode: 'for_no_key_update' },
        });
        if (!current) {
          throw new NotFoundException(`Tenant con id "${id}" no encontrado.`);
        }

        const previous = { ...current };
        const patch = buildPatch(current);
        if (patch === null) {
          return { previous, saved: current };
        }
        if (expectedStatus === undefined) {
          return { previous, saved: await repo.save(Object.assign(current, patch)) };
        }
        const updatedAt = await this.compareAndSetTenant(repo, id, expectedStatus, patch);
        if (updatedAt === null) {
          throw tenantStatusTransitionConflict();
        }
        return { previous, saved: Object.assign(current, patch, { updatedAt }) };
      });
    } catch (error) {
      if (this.extractPgErrorCode(error) === '55P03') throw tenantUpdateInProgressConflict();
      throw error;
    }
  }

  /**
   * `writeTenant` de una sección con precondición. Ante un `SECTION_CHANGED` suelta la copia en
   * caché: el cliente va a releer y no debe recibir otra vez lo que ya tenía.
   */
  private async writeTenantSection(
    id: string,
    buildPatch: (current: Tenant) => Partial<Tenant>,
  ): Promise<{ previous: Tenant; saved: Tenant }> {
    let slug: string | undefined;
    try {
      return await this.writeTenant(id, (current) => {
        slug = current.slug;
        return buildPatch(current);
      });
    } catch (error) {
      const response = error instanceof ConflictException ? error.getResponse() : null;
      if (slug && (response as { code?: string } | null)?.code === SECTION_CHANGED) {
        await this.invalidateTenantCache(id, slug).catch((cacheError) =>
          this.logger.warn(
            `tenant_cache.invalidate_failed tenantId=${id} ${summarizeErrorForLog(cacheError)}`,
          ),
        );
      }
      throw error;
    }
  }

  /** Marca el tenant para eliminacion diferida; el schema queda retenido hasta la purga. */
  async delete(id: string): Promise<void> {
    const { previous, saved } = await this.writeTenant(id, (current) =>
      current.status === TenantStatus.MARKED_FOR_DELETION
        ? null
        : { status: TenantStatus.MARKED_FOR_DELETION, deletedAt: new Date() },
    );

    // DT-4 v1.1 §8.3 (R1): borrar de nuevo un tenant ya marcado es idempotente.
    // No reinicia deleted_at (el plazo de retención corre desde el primer
    // borrado), no guarda la fila y no registra un segundo DELETE.
    // Sí invalida la caché: la lectura de arriba no pasa por ella y una entrada
    // vieja (p. ej. de antes del primer borrado) seguiría resolviendo el tenant.
    if (previous.status === TenantStatus.MARKED_FOR_DELETION) {
      await this.invalidateTenantCache(saved.id, saved.slug);
      this.logger.log(`Tenant ya marcado para eliminacion (sin cambios): id=${id}`);
      return;
    }

    await this.invalidateTenantCache(saved.id, saved.slug);

    await this.auditService.log({
      tenantId: saved.id,
      schemaName: saved.schemaName,
      userId: null,
      action: AuditAction.DELETE,
      entityType: TENANT_AUDIT_ENTITY_TYPE,
      entityId: saved.id,
      oldValue: this.toResponseDto(previous) as unknown as Record<string, unknown>,
      newValue: this.toResponseDto(saved) as unknown as Record<string, unknown>,
    });

    this.logger.log(`Tenant marcado para eliminacion: id=${id} schema=${saved.schemaName}`);
    await this.emitLifecycle(TENANT_RETIRED_EVENT, saved);
  }

  /**
   * Assurance compone los CUN pendientes con el IO nuevo. Un fallo del oyente no revierte el IO
   * guardado: los pendientes se componen en la siguiente creación de PQR.
   */
  private async emitPqrOperatorCodeSet(tenant: Tenant): Promise<void> {
    const payload: TenantPqrOperatorCodeSetEvent = {
      tenantId: tenant.id,
      schemaName: tenant.schemaName,
    };
    try {
      await this.eventEmitter?.emitAsync(TENANT_PQR_OPERATOR_CODE_SET_EVENT, payload);
    } catch (error) {
      this.logger.warn(
        `tenant_settings.pqr_operator_code_listener_failed tenantId=${tenant.id} ${summarizeErrorForLog(error)}`,
      );
    }
  }

  /**
   * Avisa a los módulos con repetibles por empresa. Un fallo del oyente no revierte el cambio de
   * estado: el procesador del repetible se defiende solo (retira el suyo si la empresa ya no
   * está vigente).
   */
  private async emitLifecycle(event: string, tenant: Tenant): Promise<void> {
    const payload: TenantLifecycleEvent = {
      tenantId: tenant.id,
      schemaName: tenant.schemaName,
    };
    try {
      await this.eventEmitter?.emitAsync(event, payload);
    } catch (error) {
      this.logger.warn(
        `tenant_lifecycle.listener_failed event=${event} tenantId=${tenant.id} ${summarizeErrorForLog(error)}`,
      );
    }
  }
}
