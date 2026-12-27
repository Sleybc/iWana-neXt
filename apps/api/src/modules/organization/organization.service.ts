import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  OrganizationBusinessHoursException,
  OrganizationCompanyBusinessHours,
  OrganizationSite,
  OrganizationSiteAssignment,
  OrganizationSiteBusinessHour,
  OrganizationSiteCapabilityEntity,
  OrganizationSiteResponsibilityEntity,
  TenantContext,
  runInTenantSchema,
  summarizeErrorForLog,
} from '@iwana/db';
import {
  AccessPermissionKey,
  AuditAction,
  bogotaCivilDate,
  BusinessHoursWeekday,
  OrganizationSiteAssignmentType,
  OrganizationSiteCapability,
  OrganizationSiteResponsibility,
  OrganizationSiteType,
  isPqrSaturdayBusinessDay,
  SECTION_CHANGED,
  SECTION_CHANGED_MESSAGE,
  type ExpectedBusinessHour,
  type ListResponse,
} from '@iwana/shared';
import { DataSource, EntityManager, In, IsNull, LessThanOrEqual, MoreThanOrEqual } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AccessEscalationService } from '../access-control/services/access-escalation.service';
import {
  COMPANY_SATURDAY_CHANGED_EVENT,
  type CompanySaturdayChangedEvent,
} from './events/company-business-hours.events';
import { buildPageMeta, clampLimit } from '../../common/pagination';
import { clampPage } from '../../common/pagination/clamp-page';
import {
  CreateOrganizationSiteDto,
  CreateBusinessHoursExceptionDto,
  ReplaceSiteAssignmentsDto,
  ReplaceSiteBusinessHoursDto,
  ReplaceSiteResponsibilitiesDto,
  ReplaceCompanyBusinessHoursDto,
  UpdateBusinessHoursExceptionDto,
  UpdateOrganizationSiteDto,
} from './dto/organization-site.dto';
import {
  ListOrganizationSitesByCapabilityInput,
  OrganizationSiteSummary,
} from './ports/organization-site-read.port';
import { declareAuditChanges } from '../audit/audit-changed-fields';

interface MutationAuditContext {
  userId?: string | null;
  /** Tipo del token del actor (anti escalada, SR-4); ausente = actor del tenant. */
  actorType?: 'tenant' | 'platform';
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

export interface OrganizationSiteBusinessHourSnapshot {
  weekday: BusinessHoursWeekday;
  isOpen: boolean;
  opensAt: string | null;
  closesAt: string | null;
}

export interface OrganizationBusinessHoursExceptionSnapshot {
  id: string;
  organizationSiteId: string | null;
  exceptionDate: string;
  isRecurring: boolean;
  isOpen: boolean;
  opensAt: string | null;
  closesAt: string | null;
  name: string;
  description: string | null;
  createdAt: Date;
  [key: string]: unknown;
}

export interface OrganizationSiteAssignmentSnapshot {
  userId: string;
  assignmentType: OrganizationSiteAssignmentType;
  validFrom: string;
  validTo: string | null;
  isActive: boolean;
}

export interface OrganizationSiteResponsibilitySnapshot {
  userId: string;
  responsibility: OrganizationSiteResponsibility;
  validFrom: string;
  validTo: string | null;
}

export interface OrganizationSiteDetail extends OrganizationSiteSummary {
  siteType: OrganizationSiteType;
  address: string | null;
  municipality: string | null;
  department: string | null;
  country: string;
  latitude: number | null;
  longitude: number | null;
  contactName: string | null;
  contactPhone: string | null;
  isPrimary: boolean;
  businessHoursMode: 'BASE' | 'OVERRIDE';
  businessHours: OrganizationSiteBusinessHourSnapshot[];
  businessHoursResolved: OrganizationSiteBusinessHourSnapshot[];
  assignments: OrganizationSiteAssignmentSnapshot[];
  responsibilities: OrganizationSiteResponsibilitySnapshot[];
  createdAt: Date;
  updatedAt: Date;
}

/** `HH:mm` y `HH:mm:ss` son la misma hora; un día cerrado no tiene horas que comparar. */
function businessHoursFingerprint(hours: readonly ExpectedBusinessHour[]): string {
  const time = (value: string | null | undefined) =>
    !value ? null : value.length === 5 ? `${value}:00` : value;
  return hours
    .map(({ weekday, isOpen, opensAt, closesAt }) =>
      JSON.stringify([weekday, isOpen, ...(isOpen ? [time(opensAt), time(closesAt)] : [])]),
    )
    .sort()
    .join();
}

function sectionChangedConflict(): ConflictException {
  return new ConflictException({ code: SECTION_CHANGED, message: SECTION_CHANGED_MESSAGE });
}

/** La precondición viaja en el cuerpo: que la auditoría no la cuente como campo cambiado. */
function withoutPreconditionInAudit<T extends object>(result: T, field: string): T {
  return declareAuditChanges(result, { [field]: null }, { [field]: null });
}

@Injectable()
export class OrganizationService {
  private readonly logger = new Logger(OrganizationService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
    private readonly accessEscalationService: AccessEscalationService,
    @Optional()
    private readonly eventEmitter?: EventEmitter2,
  ) {}

  /**
   * RF-ACC-27 y SR3-04: las asignaciones y responsabilidades de sede dan alcance (supervisión de
   * órdenes, `organization-operational-access.adapter.ts`). `userIds` es el delta completo del
   * reemplazo: las altas y las bajas. Quien no es ADMIN no entra en él ni lo toca sin alcance
   * propio en la sede; sin actor se deniega. El hecho de la sede se lee aquí, en las tablas de
   * Organización; la regla es la común de Control de Acceso. La plataforma queda exenta por el tipo
   * de su token (P-5, reconocida hasta la ola 7).
   */
  private async assertSiteScopeGrantAllowed(
    manager: EntityManager,
    tenantId: string,
    siteId: string,
    userIds: readonly string[],
    auditContext: MutationAuditContext | undefined,
  ): Promise<void> {
    const actorId = auditContext?.userId ?? '';
    const ceiling = actorId
      ? await this.accessEscalationService.ceilingFor(manager, tenantId, {
          id: actorId,
          type: auditContext?.actorType ?? 'tenant',
        })
      : new Set<never>();
    const today = this.currentDate();
    const actorSite = { tenantId, siteId, userId: actorId, validFrom: LessThanOrEqual(today) };
    let assignments = 0;
    let responsibilities = 0;
    if (ceiling !== null && actorId !== '') {
      assignments = await manager.count(OrganizationSiteAssignment, {
        where: [
          { ...actorSite, isActive: true, validTo: IsNull() },
          { ...actorSite, isActive: true, validTo: MoreThanOrEqual(today) },
        ],
      });
      responsibilities = await manager.count(OrganizationSiteResponsibilityEntity, {
        where: [
          { ...actorSite, validTo: IsNull() },
          { ...actorSite, validTo: MoreThanOrEqual(today) },
        ],
      });
    }
    this.accessEscalationService.assertSiteScopeWithin(ceiling, {
      actorId,
      userIds,
      actorHasSiteScope: assignments + responsibilities > 0,
    });
  }

  /**
   * SR3-03: con `organization.sites.manage` solo en alcance de sede, el cuerpo no puede traer
   * `code` ni `isPrimary`, aunque el valor no cambie: el 409 de código o sede primaria revelaría
   * datos de otras sedes. En los handlers de sede el request no lleva permisos efectivos, así que
   * se calculan los de empresa (sin sede) antes de cualquier consulta. Si el cálculo falla, se
   * deniega.
   */
  private async assertCompanyScopeForSiteIdentity(
    manager: EntityManager,
    tenantId: string,
    dto: UpdateOrganizationSiteDto,
    auditContext: MutationAuditContext | undefined,
  ): Promise<void> {
    if (dto.code === undefined && dto.isPrimary === undefined) return;
    const actorId = auditContext?.userId ?? '';
    let hasCompanyScope = false;
    if (actorId !== '') {
      try {
        const ceiling = await this.accessEscalationService.ceilingFor(manager, tenantId, {
          id: actorId,
          type: auditContext?.actorType ?? 'tenant',
        });
        hasCompanyScope =
          ceiling === null || ceiling.has(AccessPermissionKey.ORGANIZATION_SITES_MANAGE);
      } catch (error) {
        this.logger.warn(
          `SITE_IDENTITY_SCOPE_CHECK_FAILED tenant=${tenantId}: ${summarizeErrorForLog(error)}`,
        );
      }
    }
    if (!hasCompanyScope) {
      throw new ForbiddenException({
        code: 'ORGANIZATION_SITE_SCOPE_FIELD_FORBIDDEN',
        message:
          'Con acceso a esta sede no puedes cambiar su código ni marcarla como primaria. Pide el permiso para toda la empresa.',
      });
    }
  }

  async findAll(
    filters: {
      page?: number;
      limit?: number;
    } = {},
  ): Promise<ListResponse<OrganizationSiteSummary>> {
    const ctx = TenantContext.getOrThrow();
    const cappedLimit = clampLimit(filters.limit);
    const { page, limit } = clampPage(filters.page ?? 1, cappedLimit);

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const [sites, total] = await qr.manager
        .createQueryBuilder(OrganizationSite, 's')
        .where('s.tenant_id = :tenantId', { tenantId: ctx.tenantId })
        .orderBy('s.name', 'ASC')
        .addOrderBy('s.id', 'ASC')
        .skip((page - 1) * limit)
        .take(limit)
        .getManyAndCount();

      const data = await this.toSummaries(qr.manager, ctx.tenantId, sites);
      return {
        data,
        meta: buildPageMeta({
          total,
          page,
          limit,
          randomAccess: true,
          sortableFields: [],
        }),
      };
    });
  }

  async create(
    dto: CreateOrganizationSiteDto,
    auditContext?: MutationAuditContext,
  ): Promise<OrganizationSiteDetail> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.lockSiteCodeAllocation(qr.manager, ctx.tenantId);
      const code =
        dto.code?.trim().toUpperCase() ??
        (await this.generateSiteCode(qr.manager, ctx.tenantId, dto.name));
      await this.ensureSiteCodeAvailable(qr.manager, ctx.tenantId, code);
      await this.ensurePrimarySiteAvailability(qr.manager, ctx.tenantId, dto.isPrimary ?? false);

      const site = qr.manager.create(OrganizationSite, {
        tenantId: ctx.tenantId,
        name: dto.name.trim(),
        code,
        siteType: dto.siteType,
        address: dto.address?.trim() ?? null,
        municipality: dto.municipality?.trim() ?? null,
        department: dto.department?.trim() ?? null,
        country: dto.country?.trim().toUpperCase() ?? 'CO',
        latitude: this.toNumericColumn(dto.latitude),
        longitude: this.toNumericColumn(dto.longitude),
        contactName: dto.contactName.trim(),
        contactPhone: dto.contactPhone.trim(),
        isPrimary: dto.isPrimary ?? false,
        isActive: dto.isActive ?? true,
      });

      const saved = await qr.manager.save(OrganizationSite, site);

      if (dto.capabilities !== undefined) {
        await this.replaceCapabilitiesInTransaction(
          qr.manager,
          ctx.tenantId,
          saved.id,
          dto.capabilities,
        );
      }

      const detail = await this.loadSiteDetail(qr.manager, ctx.tenantId, saved.id);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.CREATE,
        entityType: 'organization_site',
        entityId: saved.id,
        oldValue: null,
        newValue: this.sanitizeSiteForAudit(detail),
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });

      return detail;
    });
  }

  async findOne(id: string): Promise<OrganizationSiteDetail> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) =>
      this.loadSiteDetail(qr.manager, ctx.tenantId, id),
    );
  }

  async update(
    id: string,
    dto: UpdateOrganizationSiteDto,
    auditContext?: MutationAuditContext,
  ): Promise<OrganizationSiteDetail> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.assertCompanyScopeForSiteIdentity(qr.manager, ctx.tenantId, dto, auditContext);
      const existing = await this.findSiteEntity(qr.manager, ctx.tenantId, id, true);
      if (existing.updatedAt.getTime() !== Date.parse(dto.expectedUpdatedAt)) {
        throw sectionChangedConflict();
      }
      const before = await this.loadSiteDetail(qr.manager, ctx.tenantId, id);

      if (dto.code && dto.code.trim().toUpperCase() !== existing.code) {
        await this.lockSiteCodeAllocation(qr.manager, ctx.tenantId);
        await this.ensureSiteCodeAvailable(qr.manager, ctx.tenantId, dto.code, id);
      }

      if (dto.isPrimary === true && !existing.isPrimary) {
        await this.ensurePrimarySiteAvailability(qr.manager, ctx.tenantId, true, id);
      }

      if (dto.name !== undefined) existing.name = dto.name.trim();
      if (dto.code !== undefined) existing.code = dto.code.trim().toUpperCase();
      if (dto.siteType !== undefined) existing.siteType = dto.siteType;
      if (dto.address !== undefined) existing.address = dto.address?.trim() ?? null;
      if (dto.municipality !== undefined) existing.municipality = dto.municipality?.trim() ?? null;
      if (dto.department !== undefined) existing.department = dto.department?.trim() ?? null;
      if (dto.country !== undefined) existing.country = dto.country.trim().toUpperCase();
      if (dto.latitude !== undefined) existing.latitude = this.toNumericColumn(dto.latitude);
      if (dto.longitude !== undefined) existing.longitude = this.toNumericColumn(dto.longitude);
      if (dto.isPrimary !== undefined) existing.isPrimary = dto.isPrimary;
      if (dto.isActive !== undefined) existing.isActive = dto.isActive;
      if (dto.contactName !== undefined) existing.contactName = dto.contactName?.trim() ?? null;
      if (dto.contactPhone !== undefined) existing.contactPhone = dto.contactPhone?.trim() ?? null;

      await qr.manager.save(OrganizationSite, existing);

      if (dto.capabilities !== undefined) {
        await this.replaceCapabilitiesInTransaction(qr.manager, ctx.tenantId, id, dto.capabilities);
        // Las capacidades viven en otra tabla: sin esto la sede no cambia de versión.
        if ([...dto.capabilities].sort().join() !== [...before.capabilities].sort().join()) {
          await qr.manager.update(
            OrganizationSite,
            { tenantId: ctx.tenantId, id },
            { updatedAt: () => 'CURRENT_TIMESTAMP' },
          );
        }
      }

      const after = await this.loadSiteDetail(qr.manager, ctx.tenantId, id);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'organization_site',
        entityId: id,
        oldValue: this.sanitizeSiteForAudit(before),
        newValue: this.sanitizeSiteForAudit(after),
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });

      return declareAuditChanges(
        after,
        { ...before, expectedUpdatedAt: null },
        { ...after, expectedUpdatedAt: null },
      );
    });
  }

  async remove(id: string, auditContext?: MutationAuditContext): Promise<void> {
    const ctx = TenantContext.getOrThrow();

    await runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const existing = await this.findSiteEntity(qr.manager, ctx.tenantId, id);
      const before = await this.loadSiteDetail(qr.manager, ctx.tenantId, id);

      existing.isActive = false;
      await qr.manager.save(OrganizationSite, existing);
      await qr.manager.softRemove(OrganizationSite, existing);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.DELETE,
        entityType: 'organization_site',
        entityId: id,
        oldValue: this.sanitizeSiteForAudit(before),
        newValue: { id, isActive: false, deleted: true },
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });
    });
  }

  async replaceBusinessHours(
    id: string,
    dto: ReplaceSiteBusinessHoursDto,
    auditContext?: MutationAuditContext,
  ): Promise<OrganizationSiteDetail> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.findSiteEntity(qr.manager, ctx.tenantId, id);
      await this.lockSection(
        qr.manager,
        'organization-site-business-hours',
        `${ctx.tenantId}:${id}`,
      );

      const previous = await qr.manager.find(OrganizationSiteBusinessHour, {
        where: { tenantId: ctx.tenantId, siteId: id },
        order: { weekday: 'ASC' },
      });
      // Se compara la semana que rige en la sede (§15). Si hereda, el candado de la empresa,
      // siempre después del de la sede, impide que cambie entre la comparación y la escritura.
      let resolved: readonly ExpectedBusinessHour[] = previous;
      if (previous.length === 0) {
        await this.lockSection(qr.manager, 'organization-company-business-hours', ctx.tenantId);
        resolved = await qr.manager.find(OrganizationCompanyBusinessHours, {
          where: { tenantId: ctx.tenantId },
        });
      }
      if (
        businessHoursFingerprint(resolved) !== businessHoursFingerprint(dto.expectedBusinessHours)
      ) {
        throw sectionChangedConflict();
      }

      await qr.manager.delete(OrganizationSiteBusinessHour, { tenantId: ctx.tenantId, siteId: id });

      if (dto.businessHours.length > 0) {
        await qr.manager.save(
          OrganizationSiteBusinessHour,
          dto.businessHours.map((entry) =>
            qr.manager.create(OrganizationSiteBusinessHour, {
              tenantId: ctx.tenantId,
              siteId: id,
              weekday: entry.weekday,
              isOpen: entry.isOpen,
              opensAt: entry.isOpen ? (entry.opensAt ?? null) : null,
              closesAt: entry.isOpen ? (entry.closesAt ?? null) : null,
            }),
          ),
        );
      }

      const after = await this.loadSiteDetail(qr.manager, ctx.tenantId, id);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'organization_site_business_hours',
        entityId: id,
        oldValue: { businessHours: previous.map((entry) => this.sanitizeBusinessHour(entry)) },
        newValue: { businessHours: after.businessHours },
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });

      return withoutPreconditionInAudit(after, 'expectedBusinessHours');
    });
  }

  async replaceAssignments(
    id: string,
    dto: ReplaceSiteAssignmentsDto,
    auditContext?: MutationAuditContext,
  ): Promise<OrganizationSiteDetail> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.findSiteEntity(qr.manager, ctx.tenantId, id);
      const previous = await qr.manager.find(OrganizationSiteAssignment, {
        where: { tenantId: ctx.tenantId, siteId: id, isActive: true },
        order: { validFrom: 'ASC' },
      });
      // El delta son las altas y las bajas: la comprobación va antes de cualquier escritura.
      await this.assertSiteScopeGrantAllowed(
        qr.manager,
        ctx.tenantId,
        id,
        [...new Set([...previous, ...dto.assignments].map((entry) => entry.userId))],
        auditContext,
      );
      // B-16: solo las altas; una baja de quien ya está inactivo debe seguir siendo posible.
      await this.accessEscalationService.assertInternalActiveUsers(
        qr.manager,
        ctx.tenantId,
        dto.assignments.filter((entry) => entry.isActive !== false).map((entry) => entry.userId),
      );

      if (previous.length > 0) {
        const today = this.currentDate();
        previous.forEach((entry) => {
          entry.isActive = false;
          entry.validTo = entry.validTo ?? today;
        });
        await qr.manager.save(OrganizationSiteAssignment, previous);
      }

      if (dto.assignments.length > 0) {
        await qr.manager.save(
          OrganizationSiteAssignment,
          dto.assignments.map((entry) =>
            qr.manager.create(OrganizationSiteAssignment, {
              tenantId: ctx.tenantId,
              siteId: id,
              userId: entry.userId,
              assignmentType: entry.assignmentType,
              validFrom: entry.validFrom ?? this.currentDate(),
              validTo: entry.validTo ?? null,
              isActive: entry.isActive ?? true,
            }),
          ),
        );
      }

      const after = await this.loadSiteDetail(qr.manager, ctx.tenantId, id);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'organization_site_assignments',
        entityId: id,
        oldValue: { assignments: previous.map((entry) => this.sanitizeAssignment(entry)) },
        newValue: { assignments: after.assignments },
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });

      return after;
    });
  }

  async replaceResponsibilities(
    id: string,
    dto: ReplaceSiteResponsibilitiesDto,
    auditContext?: MutationAuditContext,
  ): Promise<OrganizationSiteDetail> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.findSiteEntity(qr.manager, ctx.tenantId, id);
      const previous = await qr.manager.find(OrganizationSiteResponsibilityEntity, {
        where: { tenantId: ctx.tenantId, siteId: id, validTo: IsNull() },
        order: { validFrom: 'ASC' },
      });
      await this.assertSiteScopeGrantAllowed(
        qr.manager,
        ctx.tenantId,
        id,
        [...new Set([...previous, ...dto.responsibilities].map((entry) => entry.userId))],
        auditContext,
      );

      if (previous.length > 0) {
        const today = this.currentDate();
        previous.forEach((entry) => {
          entry.validTo = entry.validTo ?? today;
        });
        await qr.manager.save(OrganizationSiteResponsibilityEntity, previous);
      }

      if (dto.responsibilities.length > 0) {
        await qr.manager.save(
          OrganizationSiteResponsibilityEntity,
          dto.responsibilities.map((entry) =>
            qr.manager.create(OrganizationSiteResponsibilityEntity, {
              tenantId: ctx.tenantId,
              siteId: id,
              userId: entry.userId,
              responsibility: entry.responsibility,
              validFrom: entry.validFrom ?? this.currentDate(),
              validTo: entry.validTo ?? null,
            }),
          ),
        );
      }

      const after = await this.loadSiteDetail(qr.manager, ctx.tenantId, id);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'organization_site_responsibilities',
        entityId: id,
        oldValue: { responsibilities: previous.map((entry) => this.sanitizeResponsibility(entry)) },
        newValue: { responsibilities: after.responsibilities },
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });

      return after;
    });
  }

  async listByCapabilityForTenant(
    input: ListOrganizationSitesByCapabilityInput,
  ): Promise<OrganizationSiteSummary[]> {
    const ctx = TenantContext.getOrThrow();

    if (ctx.tenantId !== input.tenantId) {
      throw new BadRequestException({
        code: 'TENANT_CONTEXT_MISMATCH',
        message: 'El tenant solicitado no coincide con el contexto autenticado.',
      });
    }

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const capabilities = await qr.manager.find(OrganizationSiteCapabilityEntity, {
        where: {
          tenantId: ctx.tenantId,
          capability: input.capability,
          isEnabled: true,
        },
      });

      if (capabilities.length === 0) {
        return [];
      }

      const siteIds = capabilities.map((entry) => entry.siteId);
      const sites = await qr.manager.find(OrganizationSite, {
        where: { tenantId: ctx.tenantId, id: In(siteIds), isActive: true },
        order: { name: 'ASC' },
      });

      return this.toSummaries(qr.manager, ctx.tenantId, sites);
    });
  }

  private async toSummaries(
    manager: EntityManager,
    tenantId: string,
    sites: OrganizationSite[],
  ): Promise<OrganizationSiteSummary[]> {
    if (sites.length === 0) {
      return [];
    }

    const siteIds = sites.map((site) => site.id);
    const capabilities = await manager.find(OrganizationSiteCapabilityEntity, {
      where: { tenantId, siteId: In(siteIds), isEnabled: true },
      order: { capability: 'ASC' },
    });

    const groupedCapabilities = new Map<string, OrganizationSiteCapability[]>();
    capabilities.forEach((entry) => {
      const values = groupedCapabilities.get(entry.siteId) ?? [];
      values.push(entry.capability);
      groupedCapabilities.set(entry.siteId, values);
    });

    return sites.map((site) => ({
      id: site.id,
      name: site.name,
      code: site.code,
      siteType: site.siteType,
      address: site.address,
      municipality: site.municipality,
      department: site.department,
      capabilities: groupedCapabilities.get(site.id) ?? [],
      isActive: site.isActive,
    }));
  }

  private async loadSiteDetail(
    manager: EntityManager,
    tenantId: string,
    id: string,
  ): Promise<OrganizationSiteDetail> {
    const site = await this.findSiteEntity(manager, tenantId, id);
    const capabilities = await manager.find(OrganizationSiteCapabilityEntity, {
      where: { tenantId, siteId: id, isEnabled: true },
      order: { capability: 'ASC' },
    });
    const siteBusinessHours = await manager.find(OrganizationSiteBusinessHour, {
      where: { tenantId, siteId: id },
      order: { weekday: 'ASC' },
    });
    const companyBusinessHours = await manager.find(OrganizationCompanyBusinessHours, {
      where: { tenantId },
      order: { weekday: 'ASC' },
    });
    const assignments = await manager.find(OrganizationSiteAssignment, {
      where: { tenantId, siteId: id, isActive: true },
      order: { validFrom: 'ASC' },
    });
    const responsibilities = await manager.find(OrganizationSiteResponsibilityEntity, {
      where: { tenantId, siteId: id, validTo: IsNull() },
      order: { validFrom: 'ASC' },
    });

    const businessHoursMode: 'BASE' | 'OVERRIDE' =
      siteBusinessHours.length > 0 ? 'OVERRIDE' : 'BASE';

    const businessHoursResolved =
      businessHoursMode === 'OVERRIDE'
        ? siteBusinessHours.map((entry) => this.sanitizeBusinessHour(entry))
        : companyBusinessHours.map((entry) => ({
            weekday: entry.weekday,
            isOpen: entry.isOpen,
            opensAt: entry.opensAt,
            closesAt: entry.closesAt,
          }));

    return {
      id: site.id,
      name: site.name,
      code: site.code,
      capabilities: capabilities.map((entry) => entry.capability),
      isActive: site.isActive,
      siteType: site.siteType,
      address: site.address,
      municipality: site.municipality,
      department: site.department,
      country: site.country,
      latitude: this.toNumber(site.latitude),
      longitude: this.toNumber(site.longitude),
      contactName: site.contactName,
      contactPhone: site.contactPhone,
      isPrimary: site.isPrimary,
      businessHoursMode,
      businessHours: siteBusinessHours.map((entry) => this.sanitizeBusinessHour(entry)),
      businessHoursResolved,
      assignments: assignments.map((entry) => this.sanitizeAssignment(entry)),
      responsibilities: responsibilities.map((entry) => this.sanitizeResponsibility(entry)),
      createdAt: site.createdAt,
      updatedAt: site.updatedAt,
    };
  }

  private async findSiteEntity(
    manager: EntityManager,
    tenantId: string,
    id: string,
    forUpdate = false,
  ): Promise<OrganizationSite> {
    const site = await manager.findOne(OrganizationSite, {
      where: { tenantId, id },
      ...(forUpdate ? { lock: { mode: 'for_no_key_update' as const } } : {}),
    });
    if (!site) {
      throw new NotFoundException(`Sede ${id} no encontrada.`);
    }
    return site;
  }

  private async lockSiteCodeAllocation(manager: EntityManager, tenantId: string): Promise<void> {
    await this.lockSection(manager, 'organization-site-code', tenantId);
  }

  /** Candado hasta el fin de la transacción. */
  private async lockSection(manager: EntityManager, section: string, key: string): Promise<void> {
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [section, key]);
  }

  private async generateSiteCode(
    manager: EntityManager,
    tenantId: string,
    name: string,
  ): Promise<string> {
    const normalized = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/gu, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/gu, ' ')
      .trim();
    const base = normalized
      ? normalized
          .split(/\s+/u)
          .map((word) => word[0])
          .join('')
      : 'SEDE';
    for (let sequence = 1; sequence <= 999999; sequence += 1) {
      const suffix = String(sequence).padStart(2, '0');
      const candidate = `${base.slice(0, 40 - suffix.length)}${suffix}`;
      const existing = await manager.findOne(OrganizationSite, {
        where: { tenantId, code: candidate },
      });
      if (!existing) return candidate;
    }
    throw new ConflictException('No se pudo generar un código único para la sede.');
  }

  private async ensureSiteCodeAvailable(
    manager: EntityManager,
    tenantId: string,
    code: string,
    excludeId?: string,
  ): Promise<void> {
    const existing = await manager.findOne(OrganizationSite, {
      where: { tenantId, code: code.trim().toUpperCase() },
    });

    if (existing && existing.id !== excludeId) {
      throw new ConflictException('Ya existe una sede activa con ese código.');
    }
  }

  private async ensurePrimarySiteAvailability(
    manager: EntityManager,
    tenantId: string,
    isPrimary: boolean,
    excludeId?: string,
  ): Promise<void> {
    if (!isPrimary) {
      return;
    }

    const currentPrimary = await manager.findOne(OrganizationSite, {
      where: { tenantId, isPrimary: true },
    });

    if (currentPrimary && currentPrimary.id !== excludeId) {
      throw new ConflictException('Ya existe una sede primaria activa para este tenant.');
    }
  }

  private async replaceCapabilitiesInTransaction(
    manager: EntityManager,
    tenantId: string,
    siteId: string,
    capabilities: OrganizationSiteCapability[],
  ): Promise<void> {
    await manager.delete(OrganizationSiteCapabilityEntity, { tenantId, siteId });

    if (capabilities.length === 0) {
      return;
    }

    await manager.save(
      OrganizationSiteCapabilityEntity,
      capabilities.map((capability) =>
        manager.create(OrganizationSiteCapabilityEntity, {
          tenantId,
          siteId,
          capability,
          isEnabled: true,
        }),
      ),
    );
  }

  private sanitizeSiteForAudit(site: OrganizationSiteDetail) {
    return {
      id: site.id,
      name: site.name,
      code: site.code,
      siteType: site.siteType,
      address: site.address,
      municipality: site.municipality,
      department: site.department,
      country: site.country,
      latitude: site.latitude,
      longitude: site.longitude,
      contactName: site.contactName,
      contactPhone: site.contactPhone,
      isPrimary: site.isPrimary,
      isActive: site.isActive,
      capabilities: site.capabilities,
      businessHours: site.businessHours,
      assignments: site.assignments,
      responsibilities: site.responsibilities,
    };
  }

  private sanitizeBusinessHour(
    entry: OrganizationSiteBusinessHour,
  ): OrganizationSiteBusinessHourSnapshot {
    return {
      weekday: entry.weekday,
      isOpen: entry.isOpen,
      opensAt: entry.opensAt,
      closesAt: entry.closesAt,
    };
  }

  private sanitizeAssignment(
    entry: OrganizationSiteAssignment,
  ): OrganizationSiteAssignmentSnapshot {
    return {
      userId: entry.userId,
      assignmentType: entry.assignmentType,
      validFrom: entry.validFrom,
      validTo: entry.validTo,
      isActive: entry.isActive,
    };
  }

  private sanitizeResponsibility(
    entry: OrganizationSiteResponsibilityEntity,
  ): OrganizationSiteResponsibilitySnapshot {
    return {
      userId: entry.userId,
      responsibility: entry.responsibility,
      validFrom: entry.validFrom,
      validTo: entry.validTo,
    };
  }

  private toNumericColumn(value?: number | null): string | null {
    if (value === undefined || value === null) {
      return null;
    }

    return value.toString();
  }

  private toNumber(value: string | null): number | null {
    return value === null ? null : Number(value);
  }

  /** Fecha civil de Bogotá: la que evalúa la supervisión por sede (ADR-120 B8-4). */
  private currentDate(): string {
    return bogotaCivilDate();
  }

  // ─── Horario base empresa ──────────────────────────────────────────────────

  async getCompanyHours(): Promise<OrganizationSiteBusinessHourSnapshot[]> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const rows = await qr.manager.find(OrganizationCompanyBusinessHours, {
        where: { tenantId: ctx.tenantId },
        order: { weekday: 'ASC' },
      });

      return rows.map((entry) => ({
        weekday: entry.weekday,
        isOpen: entry.isOpen,
        opensAt: entry.opensAt,
        closesAt: entry.closesAt,
      }));
    });
  }

  async replaceCompanyHours(
    dto: ReplaceCompanyBusinessHoursDto,
    auditContext?: MutationAuditContext,
  ): Promise<OrganizationSiteBusinessHourSnapshot[]> {
    const ctx = TenantContext.getOrThrow();

    const { hours, notifyPqr } = await runInTenantSchema(
      this.dataSource,
      ctx.schemaName,
      async (qr) => {
        // Candado y no `FOR UPDATE`: en el primer guardado no hay filas que bloquear.
        await this.lockSection(qr.manager, 'organization-company-business-hours', ctx.tenantId);
        const previous = await qr.manager.find(OrganizationCompanyBusinessHours, {
          where: { tenantId: ctx.tenantId },
          order: { weekday: 'ASC' },
        });
        if (
          businessHoursFingerprint(previous) !== businessHoursFingerprint(dto.expectedBusinessHours)
        ) {
          throw sectionChangedConflict();
        }

        await qr.manager.delete(OrganizationCompanyBusinessHours, { tenantId: ctx.tenantId });

        if (dto.businessHours.length > 0) {
          await qr.manager.save(
            OrganizationCompanyBusinessHours,
            dto.businessHours.map((entry) =>
              qr.manager.create(OrganizationCompanyBusinessHours, {
                tenantId: ctx.tenantId,
                weekday: entry.weekday,
                isOpen: entry.isOpen,
                opensAt: entry.isOpen ? (entry.opensAt ?? null) : null,
                closesAt: entry.isOpen ? (entry.closesAt ?? null) : null,
              }),
            ),
          );
        }

        const after = await qr.manager.find(OrganizationCompanyBusinessHours, {
          where: { tenantId: ctx.tenantId },
          order: { weekday: 'ASC' },
        });

        await this.auditService.log({
          tenantId: ctx.tenantId,
          schemaName: ctx.schemaName,
          userId: auditContext?.userId ?? null,
          action: AuditAction.UPDATE,
          entityType: 'organization_company_business_hours',
          entityId: ctx.tenantId,
          oldValue: {
            businessHours: previous.map((e) => ({
              weekday: e.weekday,
              isOpen: e.isOpen,
              opensAt: e.opensAt,
              closesAt: e.closesAt,
            })),
          },
          newValue: {
            businessHours: after.map((e) => ({
              weekday: e.weekday,
              isOpen: e.isOpen,
              opensAt: e.opensAt,
              closesAt: e.closesAt,
            })),
          },
          ipAddress: auditContext?.ipAddress ?? null,
          userAgent: auditContext?.userAgent ?? null,
          requestId: auditContext?.requestId ?? null,
        });

        return {
          hours: after.map((entry) => ({
            weekday: entry.weekday,
            isOpen: entry.isOpen,
            opensAt: entry.opensAt,
            closesAt: entry.closesAt,
          })),
          // Con el sábado abierto se emite aunque no cambie: volver a guardar repara un evento perdido;
          // el listener solo acorta plazos, así que repetirlo no cambia nada.
          notifyPqr:
            isPqrSaturdayBusinessDay(after) ||
            isPqrSaturdayBusinessDay(previous) !== isPqrSaturdayBusinessDay(after),
        };
      },
    );

    // Tras el commit: el listener lee el horario nuevo con su propia conexión.
    if (notifyPqr) {
      await this.emitSaturdayChanged({ tenantId: ctx.tenantId, schemaName: ctx.schemaName });
    }
    return withoutPreconditionInAudit(hours, 'expectedBusinessHours');
  }

  /** Un fallo al recalcular plazos PQR no revierte el horario ya guardado y auditado. */
  private async emitSaturdayChanged(payload: CompanySaturdayChangedEvent): Promise<void> {
    try {
      await this.eventEmitter?.emitAsync(COMPANY_SATURDAY_CHANGED_EVENT, payload);
    } catch (error) {
      this.logger.error(
        `organization.company_saturday_listener_failed tenantId=${payload.tenantId} ${summarizeErrorForLog(error)}`,
      );
    }
  }

  // ─── Override semanal de sede ──────────────────────────────────────────────

  async clearSiteOverride(
    siteId: string,
    auditContext?: MutationAuditContext,
  ): Promise<OrganizationSiteDetail> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.findSiteEntity(qr.manager, ctx.tenantId, siteId);
      // Sin precondición, pero en fila con el guardado del horario de la sede (§15).
      await this.lockSection(
        qr.manager,
        'organization-site-business-hours',
        `${ctx.tenantId}:${siteId}`,
      );

      const previous = await qr.manager.find(OrganizationSiteBusinessHour, {
        where: { tenantId: ctx.tenantId, siteId },
        order: { weekday: 'ASC' },
      });

      if (previous.length > 0) {
        await qr.manager.delete(OrganizationSiteBusinessHour, {
          tenantId: ctx.tenantId,
          siteId,
        });

        await this.auditService.log({
          tenantId: ctx.tenantId,
          schemaName: ctx.schemaName,
          userId: auditContext?.userId ?? null,
          action: AuditAction.DELETE,
          entityType: 'organization_site_business_hours',
          entityId: siteId,
          oldValue: { businessHours: previous.map((e) => this.sanitizeBusinessHour(e)) },
          newValue: { businessHoursMode: 'BASE' },
          ipAddress: auditContext?.ipAddress ?? null,
          userAgent: auditContext?.userAgent ?? null,
          requestId: auditContext?.requestId ?? null,
        });
      }

      return this.loadSiteDetail(qr.manager, ctx.tenantId, siteId);
    });
  }

  // ─── Excepciones por fecha ─────────────────────────────────────────────────

  async getExceptions(siteId?: string): Promise<OrganizationBusinessHoursExceptionSnapshot[]> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const rows = await qr.manager.find(OrganizationBusinessHoursException, {
        where: siteId
          ? [
              { tenantId: ctx.tenantId, organizationSiteId: siteId },
              { tenantId: ctx.tenantId, organizationSiteId: IsNull() },
            ]
          : { tenantId: ctx.tenantId },
        order: { exceptionDate: 'ASC' },
      });

      return rows.map((e) => this.sanitizeException(e));
    });
  }

  async createException(
    dto: CreateBusinessHoursExceptionDto,
    auditContext?: MutationAuditContext,
  ): Promise<OrganizationBusinessHoursExceptionSnapshot> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      if (dto.organizationSiteId) {
        await this.findSiteEntity(qr.manager, ctx.tenantId, dto.organizationSiteId);
      }

      const exception = qr.manager.create(OrganizationBusinessHoursException, {
        tenantId: ctx.tenantId,
        organizationSiteId: dto.organizationSiteId ?? null,
        exceptionDate: dto.exceptionDate,
        isRecurring: dto.isRecurring ?? false,
        isOpen: dto.isOpen,
        opensAt: dto.isOpen ? (dto.opensAt ?? null) : null,
        closesAt: dto.isOpen ? (dto.closesAt ?? null) : null,
        name: dto.name.trim(),
        description: dto.description?.trim() ?? null,
      });

      const saved = await qr.manager.save(OrganizationBusinessHoursException, exception);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.CREATE,
        entityType: 'organization_business_hours_exception',
        entityId: saved.id,
        oldValue: null,
        newValue: this.sanitizeException(saved),
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });

      return this.sanitizeException(saved);
    });
  }

  async updateException(
    id: string,
    dto: UpdateBusinessHoursExceptionDto,
    auditContext?: MutationAuditContext,
  ): Promise<OrganizationBusinessHoursExceptionSnapshot> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const existing = await qr.manager.findOne(OrganizationBusinessHoursException, {
        where: { tenantId: ctx.tenantId, id },
      });

      if (!existing) {
        throw new NotFoundException(`Excepción ${id} no encontrada.`);
      }

      const before = this.sanitizeException(existing);

      if (dto.organizationSiteId !== undefined) {
        if (dto.organizationSiteId) {
          await this.findSiteEntity(qr.manager, ctx.tenantId, dto.organizationSiteId);
        }
        existing.organizationSiteId = dto.organizationSiteId ?? null;
      }

      if (dto.exceptionDate !== undefined) existing.exceptionDate = dto.exceptionDate;
      if (dto.isRecurring !== undefined) existing.isRecurring = dto.isRecurring;
      if (dto.isOpen !== undefined) existing.isOpen = dto.isOpen;
      if (dto.name !== undefined) existing.name = dto.name.trim();
      if (dto.description !== undefined) existing.description = dto.description?.trim() ?? null;

      if (existing.isOpen) {
        if (dto.opensAt !== undefined) existing.opensAt = dto.opensAt ?? null;
        if (dto.closesAt !== undefined) existing.closesAt = dto.closesAt ?? null;
      } else {
        existing.opensAt = null;
        existing.closesAt = null;
      }

      const saved = await qr.manager.save(OrganizationBusinessHoursException, existing);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'organization_business_hours_exception',
        entityId: id,
        oldValue: before,
        newValue: this.sanitizeException(saved),
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });

      return this.sanitizeException(saved);
    });
  }

  async deleteException(id: string, auditContext?: MutationAuditContext): Promise<void> {
    const ctx = TenantContext.getOrThrow();

    await runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const existing = await qr.manager.findOne(OrganizationBusinessHoursException, {
        where: { tenantId: ctx.tenantId, id },
      });

      if (!existing) {
        throw new NotFoundException(`Excepción ${id} no encontrada.`);
      }

      await qr.manager.remove(OrganizationBusinessHoursException, existing);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.DELETE,
        entityType: 'organization_business_hours_exception',
        entityId: id,
        oldValue: this.sanitizeException(existing),
        newValue: null,
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });
    });
  }

  private sanitizeException(
    entry: OrganizationBusinessHoursException,
  ): OrganizationBusinessHoursExceptionSnapshot {
    return {
      id: entry.id,
      organizationSiteId: entry.organizationSiteId,
      exceptionDate:
        typeof entry.exceptionDate === 'string'
          ? entry.exceptionDate
          : (entry.exceptionDate as unknown as Date).toISOString().slice(0, 10),
      isRecurring: entry.isRecurring,
      isOpen: entry.isOpen,
      opensAt: entry.opensAt,
      closesAt: entry.closesAt,
      name: entry.name,
      description: entry.description,
      createdAt: entry.createdAt,
    };
  }
}
