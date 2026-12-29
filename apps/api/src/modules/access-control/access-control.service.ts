import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  AccessPermissionCatalog,
  AccessProfile,
  AccessProfilePermission,
  TenantContext,
  User,
  UserAccessProfile,
  runInTenantSchema,
} from '@iwana/db';
import {
  ACCESS_CONTROL_ERROR_CODES,
  ACCESS_PROFILE_SECTION_FIELDS,
  AccessPermissionAvailability,
  AccessPermissionCatalogVersion,
  AccessPermissionKey,
  AuditAction,
  bogotaCivilDate,
  type CreateAccessProfileRequest,
  isAccessProfileEffectiveForUser,
  isAdminOnlyPermissionKey,
  isCompanyWideOnlyPermissionKey,
  isInternalUserRole,
  isPlatformOnlyRole,
  type UpdateAccessProfileRequest,
  UserRole,
  SECTION_CHANGED,
  SECTION_CHANGED_MESSAGE,
} from '@iwana/shared';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import { assertSectionUnchanged } from '../../common/section-precondition';
import { AuditService } from '../audit/audit.service';
import {
  AccessEscalationService,
  type AccessActor,
  type PermissionCeiling,
} from './services/access-escalation.service';
import { AccessGovernanceService, lockAdminGovernance } from './services/access-governance.service';
import { EffectivePermissionsService } from './services/effective-permissions.service';
import {
  ADMIN_FULL_ACCESS_PERMISSIONS,
  MOD00_ACCESS_V1_SYSTEM_ROLE_TEMPLATES,
  MOD00_ACCESS_V2_CATALOG,
  MOD00_ACCESS_V2_DEPRECATED_KEYS,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
  PERSONAL_DATA_PERMISSION_PURPOSES,
  ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2,
  SUSPENDABLE_PERMISSION_KEYS,
  suspensionKeysAllowedFor,
} from './access-control.constants';

/** Claves que gana y pierde cada usuario afectado por un cambio de acceso (RF-ACC-30). */
export interface PermissionDeltaEntry {
  userId: string;
  added: AccessPermissionKey[];
  removed: AccessPermissionKey[];
}
import { ReplaceProfilePermissionsDto, ReplaceUserProfilesDto } from './dto/access-control.dto';
import { changedFieldsBetween, declareAuditChanges } from '../audit/audit-changed-fields';

const SUSPENDABLE_KEY_SET: ReadonlySet<string> = new Set(SUSPENDABLE_PERMISSION_KEYS);

const LEGACY_V1_TEMPLATE_NAMES: readonly string[] = MOD00_ACCESS_V1_SYSTEM_ROLE_TEMPLATES.filter(
  (template) => template.baseRoleConstraint !== UserRole.ADMIN,
).map((template) => template.name);

const V2_TEMPLATE_NAME_BY_ROLE = new Map(
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.map((template) => [
    template.baseRoleConstraint,
    template.name,
  ]),
);

interface MutationAuditContext {
  userId?: string | null;
  /** Tipo del token del actor; sin él se trata como actor del tenant (anti escalada por BD). */
  actorType?: 'tenant' | 'platform';
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

export interface AccessProfileView {
  id: string;
  name: string;
  description: string | null;
  baseRoleConstraint: UserRole | null;
  purpose: string | null;
  /** Solo lectura (contrato v1.1): categoría cuya plantilla estándar es este perfil. */
  standardTemplateRole: UserRole | null;
  scopeSiteId: string | null;
  isSystem: boolean;
  isActive: boolean;
  permissions: AccessPermissionKey[];
  createdAt: Date;
  updatedAt: Date;
}

export interface EffectivePermissionSourceView {
  profileId: string;
  profileName: string;
  permissions: AccessPermissionKey[];
}

export interface EffectivePermissionsSummaryView {
  userId: string;
  role: UserRole;
  effectivePermissions: AccessPermissionKey[];
  recoveryPermissions: AccessPermissionKey[];
  profileSources: EffectivePermissionSourceView[];
}

@Injectable()
export class AccessControlService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
    private readonly accessGovernanceService: AccessGovernanceService,
    private readonly effectivePermissionsService: EffectivePermissionsService,
    private readonly accessEscalationService: AccessEscalationService,
  ) {}

  async listPermissions() {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.ensurePermissionCatalogSeeded(qr.manager, ctx.tenantId);

      const permissions = await qr.manager.find(AccessPermissionCatalog, {
        where: { tenantId: ctx.tenantId, isActive: true },
        order: { moduleKey: 'ASC', permissionKey: 'ASC' },
      });

      return {
        version: AccessPermissionCatalogVersion.MOD00_ACCESS_V2,
        permissions,
        compatibilityMatrix: ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2,
      };
    });
  }

  async listProfiles(auditContext?: MutationAuditContext): Promise<AccessProfileView[]> {
    const ctx = TenantContext.getOrThrow();
    let remappedProfileIds: string[] = [];
    let remappedAssignmentCount = 0;

    const result = await runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.ensurePermissionCatalogSeeded(qr.manager, ctx.tenantId);
      const remap = await this.ensureSystemRoleTemplatesSeeded(qr.manager, ctx.tenantId);
      remappedProfileIds = remap.remappedProfileIds;
      remappedAssignmentCount = remap.remappedAssignmentCount;
      const profiles = await qr.manager.find(AccessProfile, {
        where: { tenantId: ctx.tenantId, isActive: true },
        order: { isSystem: 'DESC', name: 'ASC' },
        take: 100,
      });

      return this.toProfileViews(qr.manager, ctx.tenantId, profiles);
    });

    if (remappedProfileIds.length > 0) {
      await this.effectivePermissionsService.invalidateByProfiles(
        ctx.tenantId,
        ctx.schemaName,
        remappedProfileIds,
      );

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'user_access_profiles',
        entityId: 'v1-to-v2-remap',
        oldValue: { source: 'MOD00_ACCESS_V1_TEMPLATES' },
        newValue: {
          catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V2,
          remappedProfileIds,
          remappedAssignmentCount,
        },
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });
    }

    return result;
  }

  async getEffectivePermissionsSummary(userId: string): Promise<EffectivePermissionsSummaryView> {
    const ctx = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const user = await qr.manager.findOne(User, {
        where: { tenantId: ctx.tenantId, id: userId },
      });

      if (!user) {
        throw new NotFoundException(`Usuario ${userId} no encontrado.`);
      }

      const recoveryPermissions = this.getRecoveryPermissions(user.role);
      const { sources: profileSources, currentProfileIds } =
        await this.loadEffectivePermissionSources(qr.manager, ctx.tenantId, userId, user.role);
      const effectivePermissions = new Set<AccessPermissionKey>(recoveryPermissions);

      // Las fuentes listan toda asignación activa, también la de vigencia futura (B6-3), para
      // que el portal no la pierda al guardar; los permisos efectivos solo cuentan las vigentes.
      profileSources
        .filter((source) => currentProfileIds.has(source.profileId))
        .forEach((source) => {
          source.permissions.forEach((permission) => {
            effectivePermissions.add(permission);
          });
        });

      return {
        userId,
        role: user.role,
        effectivePermissions: [...effectivePermissions].sort(),
        recoveryPermissions,
        profileSources,
      };
    });
  }

  async createProfile(
    dto: CreateAccessProfileRequest,
    auditContext?: MutationAuditContext,
  ): Promise<AccessProfileView> {
    const ctx = TenantContext.getOrThrow();

    const result = await runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.ensurePermissionCatalogSeeded(qr.manager, ctx.tenantId);

      const permissionKeys = dto.permissionKeys ?? [];
      await this.validatePermissionKeys(qr.manager, ctx.tenantId, {
        permissionKeys,
        baseRoleConstraint: dto.baseRoleConstraint ?? null,
        purpose: dto.purpose ?? null,
      });
      this.assertCompanyWideKeys(dto.scopeSiteId, permissionKeys);
      const ceiling = await this.ceilingFor(qr.manager, ctx.tenantId, auditContext);
      this.accessEscalationService.assertKeysWithin(ceiling, permissionKeys);

      const existing = await qr.manager.findOne(AccessProfile, {
        where: { tenantId: ctx.tenantId, name: dto.name.trim() },
      });
      if (existing) {
        throw new BadRequestException({
          code: 'PROFILE_NAME_ALREADY_EXISTS',
          message: 'Ya existe un perfil activo con ese nombre.',
        });
      }

      const profile = qr.manager.create(AccessProfile, {
        tenantId: ctx.tenantId,
        name: dto.name.trim(),
        description: dto.description?.trim() ?? null,
        baseRoleConstraint: dto.baseRoleConstraint ?? null,
        purpose: dto.purpose ?? null,
        scopeSiteId: dto.scopeSiteId ?? null,
        isSystem: false,
        isActive: true,
      });

      const saved = await qr.manager.save(AccessProfile, profile);
      await this.replaceProfilePermissionsInternal(
        qr.manager,
        ctx.tenantId,
        saved.id,
        permissionKeys,
      );
      const after = await this.loadProfileView(qr.manager, ctx.tenantId, saved.id);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.CREATE,
        entityType: 'access_profile',
        entityId: saved.id,
        oldValue: null,
        newValue: this.sanitizeProfileForAudit(after),
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });

      return after;
    });

    // Crear perfil no tiene usuarios asignados aún — no hay fan-out necesario.
    return result;
  }

  async updateProfile(
    id: string,
    dto: UpdateAccessProfileRequest,
    auditContext?: MutationAuditContext,
  ): Promise<AccessProfileView> {
    const ctx = TenantContext.getOrThrow();

    const result = await runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.ensurePermissionCatalogSeeded(qr.manager, ctx.tenantId);

      // Bloqueada antes de leer `before`: la comparación ve lo que se va a sobrescribir (§15).
      const profile = await this.findProfileEntity(qr.manager, ctx.tenantId, id, true);
      const before = await this.loadProfileView(qr.manager, ctx.tenantId, id);

      if (dto.name && dto.name.trim() !== profile.name) {
        const existing = await qr.manager.findOne(AccessProfile, {
          where: { tenantId: ctx.tenantId, name: dto.name.trim() },
        });
        if (existing && existing.id !== id) {
          throw new BadRequestException({
            code: 'PROFILE_NAME_ALREADY_EXISTS',
            message: 'Ya existe un perfil activo con ese nombre.',
          });
        }
      }

      // La categoría es informativa (RF-ACC-22): se puede quitar con `null`.
      const nextBaseRole =
        dto.baseRoleConstraint !== undefined ? dto.baseRoleConstraint : profile.baseRoleConstraint;
      // Se revalida lo que cambia el contenido exigible: categoría, finalidad o reactivación.
      // Renombrar o desactivar un perfil antiguo sin finalidad no lo exige.
      if (dto.baseRoleConstraint !== undefined || dto.purpose !== undefined || dto.isActive) {
        await this.validatePermissionKeys(qr.manager, ctx.tenantId, {
          permissionKeys: before.permissions,
          baseRoleConstraint: nextBaseRole,
          purpose: dto.purpose !== undefined ? dto.purpose : profile.purpose,
        });
      }

      // Sobre la sede final, al fijarla o al reactivar el rol (SECD7-01); renombrar o desactivar no lo exige.
      const nextSiteId = dto.scopeSiteId !== undefined ? dto.scopeSiteId : profile.scopeSiteId;
      if (dto.scopeSiteId || (dto.isActive === true && !profile.isActive))
        this.assertCompanyWideKeys(nextSiteId, before.permissions);

      // Anti escalada: reactivar o ampliar el alcance de sede vuelve a conceder sus claves.
      const ceiling = await this.ceilingFor(qr.manager, ctx.tenantId, auditContext);
      const grantsAgain =
        (dto.isActive === true && !profile.isActive) ||
        (dto.scopeSiteId !== undefined && dto.scopeSiteId !== profile.scopeSiteId);
      if (grantsAgain) this.accessEscalationService.assertKeysWithin(ceiling, before.permissions);
      assertSectionUnchanged(ACCESS_PROFILE_SECTION_FIELDS, dto, before);
      const assignees = await this.activeAssigneeIds(qr.manager, ctx.tenantId, id);
      const keysBefore = await this.effectiveByUser(qr.manager, ctx.tenantId, assignees);

      if (dto.name !== undefined) profile.name = dto.name.trim();
      if (dto.description !== undefined) profile.description = dto.description?.trim() ?? null;
      if (dto.baseRoleConstraint !== undefined) profile.baseRoleConstraint = nextBaseRole;
      if (dto.purpose !== undefined) profile.purpose = dto.purpose ?? null;
      if (dto.scopeSiteId !== undefined) profile.scopeSiteId = dto.scopeSiteId ?? null;
      if (dto.isActive !== undefined) profile.isActive = dto.isActive;

      await qr.manager.save(AccessProfile, profile);
      const after = await this.loadProfileView(qr.manager, ctx.tenantId, id);
      const keysAfter = await this.effectiveByUser(qr.manager, ctx.tenantId, assignees);
      if (grantsAgain) this.accessEscalationService.assertUsersWithin(ceiling, keysAfter);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'access_profile',
        entityId: id,
        oldValue: this.sanitizeProfileForAudit(before),
        newValue: {
          ...this.sanitizeProfileForAudit(after),
          ...this.deltaAuditFields(keysBefore, keysAfter, auditContext),
        },
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });

      // La precondición viaja en el cuerpo: que la auditoría no la cuente como campo cambiado.
      return declareAuditChanges(
        after,
        { ...before, expected: null },
        { ...after, expected: null },
      );
    });

    // Invalidación por abanico: editar perfil afecta a usuarios con asignación activa
    await this.effectivePermissionsService.invalidateByProfile(ctx.tenantId, ctx.schemaName, id);

    return result;
  }

  async removeProfile(id: string, auditContext?: MutationAuditContext): Promise<void> {
    const ctx = TenantContext.getOrThrow();

    // Capturar usuarios afectados antes de desactivar
    let affectedUserIds: string[] = [];
    await runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.ensurePermissionCatalogSeeded(qr.manager, ctx.tenantId);

      const profile = await this.findProfileEntity(qr.manager, ctx.tenantId, id);
      if (profile.isSystem) {
        throw new ForbiddenException('Los perfiles del sistema no se pueden eliminar.');
      }

      const before = await this.loadProfileView(qr.manager, ctx.tenantId, id);
      const assignees = await this.activeAssigneeIds(qr.manager, ctx.tenantId, id);
      const keysBefore = await this.effectiveByUser(qr.manager, ctx.tenantId, assignees);
      await qr.manager.softDelete(AccessProfile, { tenantId: ctx.tenantId, id });

      const assignments = await qr.manager.find(UserAccessProfile, {
        where: { tenantId: ctx.tenantId, profileId: id, isActive: true },
      });
      affectedUserIds = [...new Set(assignments.map((a) => a.userId))];
      if (assignments.length > 0) {
        assignments.forEach((entry) => {
          entry.isActive = false;
          entry.validTo = entry.validTo ?? this.currentDate();
        });
        await qr.manager.save(UserAccessProfile, assignments);
      }
      const keysAfter = await this.effectiveByUser(qr.manager, ctx.tenantId, assignees);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.DELETE,
        entityType: 'access_profile',
        entityId: id,
        oldValue: this.sanitizeProfileForAudit(before),
        newValue: this.deltaAuditFields(keysBefore, keysAfter, auditContext),
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });
    });

    await this.effectivePermissionsService.invalidateUsersPermissions(
      ctx.tenantId,
      affectedUserIds,
    );
  }

  async replaceProfilePermissions(
    id: string,
    dto: ReplaceProfilePermissionsDto,
    auditContext?: MutationAuditContext,
  ): Promise<AccessProfileView> {
    const ctx = TenantContext.getOrThrow();

    const result = await runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      await this.ensurePermissionCatalogSeeded(qr.manager, ctx.tenantId);

      // Con la fila bloqueada, dos guardados del mismo perfil van uno detrás del otro.
      const profile = await this.findProfileEntity(qr.manager, ctx.tenantId, id, true);
      await this.validatePermissionKeys(qr.manager, ctx.tenantId, {
        permissionKeys: dto.permissionKeys,
        baseRoleConstraint: profile.baseRoleConstraint,
        purpose: profile.purpose,
      });
      this.assertCompanyWideKeys(profile.scopeSiteId, dto.permissionKeys);
      const ceiling = await this.ceilingFor(qr.manager, ctx.tenantId, auditContext);
      this.accessEscalationService.assertKeysWithin(ceiling, dto.permissionKeys);

      const before = await this.loadProfileView(qr.manager, ctx.tenantId, id);
      const loaded = new Set<string>(dto.expectedPermissionKeys);
      if (
        loaded.size !== before.permissions.length ||
        !before.permissions.every((key) => loaded.has(key))
      ) {
        throw new ConflictException({ code: SECTION_CHANGED, message: SECTION_CHANGED_MESSAGE });
      }
      const assignees = await this.activeAssigneeIds(qr.manager, ctx.tenantId, id);
      const keysBefore = await this.effectiveByUser(qr.manager, ctx.tenantId, assignees);
      await this.replaceProfilePermissionsInternal(
        qr.manager,
        ctx.tenantId,
        id,
        dto.permissionKeys,
      );
      // D7.4: añadir la clave al rol confirma su suspensión para quienes lo tienen asignado.
      await this.confirmSuspensions(
        qr.manager,
        ctx.tenantId,
        assignees,
        dto.permissionKeys.filter((key) => !before.permissions.includes(key)),
      );
      const after = await this.loadProfileView(qr.manager, ctx.tenantId, id);
      const keysAfter = await this.effectiveByUser(qr.manager, ctx.tenantId, assignees);
      this.accessEscalationService.assertUsersWithin(ceiling, keysAfter);

      await this.auditService.log({
        tenantId: ctx.tenantId,
        schemaName: ctx.schemaName,
        userId: auditContext?.userId ?? null,
        action: AuditAction.UPDATE,
        entityType: 'access_profile_permissions',
        entityId: id,
        changedFields: changedFieldsBetween(
          { permissions: [...before.permissions].sort() },
          { permissions: [...after.permissions].sort() },
        ),
        oldValue: {
          permissions: before.permissions,
          permissionImpact: this.buildCollectionDelta(before.permissions, after.permissions),
        },
        newValue: {
          permissions: after.permissions,
          permissionImpact: this.buildCollectionDelta(before.permissions, after.permissions),
          profileName: after.name,
          ...this.deltaAuditFields(keysBefore, keysAfter, auditContext),
        },
        ipAddress: auditContext?.ipAddress ?? null,
        userAgent: auditContext?.userAgent ?? null,
        requestId: auditContext?.requestId ?? null,
      });

      // `permissionKeys` del cuerpo no informa: cuenta `permissions`, y solo si cambió el conjunto.
      return declareAuditChanges(
        after,
        {
          permissionKeys: null,
          expectedPermissionKeys: null,
          permissions: [...before.permissions].sort(),
        },
        {
          permissionKeys: null,
          expectedPermissionKeys: null,
          permissions: [...after.permissions].sort(),
        },
      );
    });

    await this.effectivePermissionsService.invalidateByProfile(ctx.tenantId, ctx.schemaName, id);

    return result;
  }

  async replaceUserProfiles(
    userId: string,
    dto: ReplaceUserProfilesDto,
    auditContext?: MutationAuditContext,
  ): Promise<{ userId: string; role: UserRole; profileIds: string[] }> {
    const ctx = TenantContext.getOrThrow();
    const result = await runInTenantSchema(this.dataSource, ctx.schemaName, (qr) =>
      this.replaceUserProfilesWithin(qr.manager, ctx, userId, dto.profileIds, auditContext),
    );
    await this.effectivePermissionsService.invalidateUserPermissions(ctx.tenantId, userId);
    return result;
  }

  /**
   * Suma roles de empresa a los que el usuario ya tiene: el alta masiva y la importación UISP
   * los añaden a la plantilla estándar del alta (RF-ACC-26), no la sustituyen. Lee y reemplaza
   * en la misma transacción (B7-H8), con las reglas y la auditoría de `replaceUserProfiles`.
   */
  async addUserProfiles(
    userId: string,
    profileIds: readonly string[],
    auditContext?: MutationAuditContext,
  ): Promise<{ userId: string; role: UserRole; profileIds: string[] }> {
    const ctx = TenantContext.getOrThrow();
    const result = await runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const current = await qr.manager.find(UserAccessProfile, {
        where: { tenantId: ctx.tenantId, userId, isActive: true },
      });
      return this.replaceUserProfilesWithin(
        qr.manager,
        ctx,
        userId,
        [...new Set([...current.map((entry) => entry.profileId), ...profileIds])],
        auditContext,
      );
    });
    await this.effectivePermissionsService.invalidateUserPermissions(ctx.tenantId, userId);
    return result;
  }

  /**
   * RF-ACC-22/B6-1: al pasar a una categoría externa, el usuario deja todos sus roles de empresa
   * en la misma transacción del cambio. Devuelve los perfiles desactivados.
   */
  async deactivateUserProfilesWithin(
    manager: EntityManager,
    tenantId: string,
    userId: string,
  ): Promise<string[]> {
    const assignments = await manager.find(UserAccessProfile, {
      where: { tenantId, userId, isActive: true },
    });
    if (assignments.length === 0) return [];
    assignments.forEach((entry) => {
      entry.isActive = false;
      entry.validTo = entry.validTo ?? this.currentDate();
    });
    await manager.save(UserAccessProfile, assignments);
    return assignments.map((entry) => entry.profileId).sort();
  }

  /**
   * Núcleo de la asignación. Conserva las asignaciones de los perfiles que siguen (con su
   * vigencia, también la futura: B6-3), desactiva las que salen y crea las nuevas.
   */
  private async replaceUserProfilesWithin(
    manager: EntityManager,
    ctx: { tenantId: string; schemaName: string },
    userId: string,
    profileIds: readonly string[],
    auditContext?: MutationAuditContext,
  ): Promise<{ userId: string; role: UserRole; profileIds: string[] }> {
    await this.ensurePermissionCatalogSeeded(manager, ctx.tenantId);

    const user = await manager.findOne(User, { where: { tenantId: ctx.tenantId, id: userId } });
    if (!user) {
      throw new NotFoundException(`Usuario ${userId} no encontrado.`);
    }

    if (isPlatformOnlyRole(user.role)) {
      throw new ForbiddenException({
        code: 'PLATFORM_ROLE_NOT_TENANT_ASSIGNABLE',
        message: 'No se pueden asignar perfiles tenant a roles de plataforma.',
      });
    }

    // RF-ACC-22: los usuarios externos no reciben roles de empresa. Una lista vacía se acepta
    // (idempotente): deja al externo sin roles, que es su estado correcto (B6-1).
    if (!isInternalUserRole(user.role) && profileIds.length > 0) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Los usuarios externos no reciben roles de empresa.',
      });
    }

    const profiles = profileIds.length
      ? await manager.find(AccessProfile, {
          where: { tenantId: ctx.tenantId, id: In([...profileIds]), isActive: true },
        })
      : [];

    if (profiles.length !== profileIds.length) {
      throw new NotFoundException('Uno o más perfiles no existen o no están activos.');
    }

    // RF-ACC-22: cualquier rol de empresa activo se asigna a cualquier usuario interno; la
    // categoría del perfil ya no decide (ADR-120 D2).
    const ceiling = await this.ceilingFor(manager, ctx.tenantId, auditContext);
    const keysBefore = await this.effectiveByUser(manager, ctx.tenantId, [userId]);

    const currentAssignments = await manager.find(UserAccessProfile, {
      where: { tenantId: ctx.tenantId, userId, isActive: true },
    });
    const nextIds = new Set(profiles.map((profile) => profile.id));
    const leaving = currentAssignments.filter((entry) => !nextIds.has(entry.profileId));
    const staying = new Set(
      currentAssignments.filter((entry) => nextIds.has(entry.profileId)).map((e) => e.profileId),
    );
    if (leaving.length > 0) {
      leaving.forEach((entry) => {
        entry.isActive = false;
        entry.validTo = entry.validTo ?? this.currentDate();
      });
      await manager.save(UserAccessProfile, leaving);
    }

    const arriving = profiles.filter((profile) => !staying.has(profile.id));
    if (arriving.length > 0) {
      await manager.save(
        UserAccessProfile,
        arriving.map((profile) =>
          manager.create(UserAccessProfile, {
            tenantId: ctx.tenantId,
            userId,
            profileId: profile.id,
            validFrom: this.currentDate(),
            validTo: null,
            isActive: true,
          }),
        ),
      );
    }

    // D7.4: asignar el rol confirma las suspensiones del usuario en sus claves.
    if (arriving.length > 0) {
      const arrivingKeys = await manager.find(AccessProfilePermission, {
        where: { tenantId: ctx.tenantId, profileId: In(arriving.map((profile) => profile.id)) },
      });
      await this.confirmSuspensions(
        manager,
        ctx.tenantId,
        [userId],
        arrivingKeys.map((entry) => entry.permissionKey),
      );
    }

    const newProfileIds = profiles.map((profile) => profile.id);
    const keysAfter = await this.effectiveByUser(manager, ctx.tenantId, [userId]);
    this.accessEscalationService.assertUsersWithin(ceiling, keysAfter);
    const previousProfileIds = currentAssignments.map((entry) => entry.profileId);
    const profileDelta = this.buildCollectionDelta(previousProfileIds, newProfileIds);
    await this.auditService.log({
      tenantId: ctx.tenantId,
      schemaName: ctx.schemaName,
      userId: auditContext?.userId ?? null,
      action: AuditAction.UPDATE,
      entityType: 'user_access_profiles',
      entityId: userId,
      changedFields: changedFieldsBetween(
        { accessProfiles: [...previousProfileIds].sort() },
        { accessProfiles: [...newProfileIds].sort() },
      ),
      oldValue: {
        role: user.role,
        profileIds: previousProfileIds,
        assignmentImpact: profileDelta,
      },
      newValue: {
        role: user.role,
        profileIds: newProfileIds,
        assignmentImpact: profileDelta,
        ...this.deltaAuditFields(keysBefore, keysAfter, auditContext),
      },
      ipAddress: auditContext?.ipAddress ?? null,
      userAgent: auditContext?.userAgent ?? null,
      requestId: auditContext?.requestId ?? null,
    });

    // `profileIds` del cuerpo no informa: cuenta `accessProfiles`, y solo si cambió el conjunto.
    return declareAuditChanges(
      { userId, role: user.role, profileIds: newProfileIds },
      { profileIds: null, accessProfiles: [...previousProfileIds].sort() },
      { profileIds: null, accessProfiles: [...newProfileIds].sort() },
    );
  }

  /**
   * Puerto para invalidación desde UsersService en cambio de role/status.
   */
  async invalidateUserCache(tenantId: string, userId: string): Promise<void> {
    await this.effectivePermissionsService.invalidateUserPermissions(tenantId, userId);
  }

  /**
   * RF-ACC-26: asigna al usuario la plantilla estándar de su categoría, dentro de la transacción
   * del alta. La plantilla se identifica por `isSystem` y su clave estable, nunca por el nombre.
   * Devuelve su id, o `null` si la categoría no tiene plantilla (usuarios externos).
   */
  async assignStandardTemplateWithin(
    manager: EntityManager,
    tenantId: string,
    userId: string,
    role: string,
  ): Promise<string | null> {
    const template = await this.findStandardTemplate(manager, tenantId, role);
    if (!template) return null;
    const active = await manager.findOne(UserAccessProfile, {
      where: { tenantId, userId, profileId: template.id, isActive: true },
    });
    if (!active) {
      await manager.save(
        UserAccessProfile,
        manager.create(UserAccessProfile, {
          tenantId,
          userId,
          profileId: template.id,
          validFrom: this.currentDate(),
          validTo: null,
          isActive: true,
        }),
      );
    }
    return template.id;
  }

  /**
   * RF-ACC-26: al cambiar de categoría sustituye, en la misma transacción, la plantilla estándar
   * anterior por la nueva y conserva los roles de empresa propios. Sin esto, un ADMIN degradado
   * conservaría «Administrador general» (ADR-120 D2). También levanta las suspensiones D7.4 de las
   * claves cuyo techo admite la nueva categoría: el delta de la auditoría del llamador las recoge.
   * La caché la invalida el llamador tras el commit.
   */
  async replaceStandardTemplateWithin(
    manager: EntityManager,
    tenantId: string,
    userId: string,
    previousRole: string,
    nextRole: string,
  ): Promise<{
    removedProfileId: string | null;
    addedProfileId: string | null;
    liftedSuspensions: string[];
  }> {
    const previous = await this.findStandardTemplate(manager, tenantId, previousRole);
    let removedProfileId: string | null = null;
    if (previous) {
      const assignments = await manager.find(UserAccessProfile, {
        where: { tenantId, userId, profileId: previous.id, isActive: true },
      });
      if (assignments.length > 0) {
        assignments.forEach((entry) => {
          entry.isActive = false;
          entry.validTo = entry.validTo ?? this.currentDate();
        });
        await manager.save(UserAccessProfile, assignments);
        removedProfileId = previous.id;
      }
    }
    const addedProfileId = await this.assignStandardTemplateWithin(
      manager,
      tenantId,
      userId,
      nextRole,
    );
    const liftable = suspensionKeysAllowedFor(nextRole);
    let lifted: Array<{ permission_key: string }> = [];
    if (liftable.length > 0) {
      // En PostgreSQL, `DELETE … RETURNING` llega como `[filas, afectadas]`.
      const [rows] = (await manager.query(
        `DELETE FROM access_permission_suspensions
          WHERE tenant_id = $1 AND user_id = $2 AND permission_key = ANY($3::text[])
          RETURNING permission_key`,
        [tenantId, userId, liftable],
      )) as [Array<{ permission_key: string }>, number];
      lifted = rows;
    }
    return {
      removedProfileId,
      addedProfileId,
      liftedSuspensions: lifted.map((row) => row.permission_key).sort(),
    };
  }

  /** Permisos efectivos de cada usuario leídos en la transacción en curso (RF-ACC-30). */
  async effectiveByUser(
    manager: EntityManager,
    tenantId: string,
    userIds: readonly string[],
  ): Promise<Map<string, AccessPermissionKey[]>> {
    const result = new Map<string, AccessPermissionKey[]>();
    for (const userId of new Set(userIds)) {
      try {
        result.set(
          userId,
          await this.effectivePermissionsService.computeForUserWithin(manager, tenantId, userId),
        );
      } catch (error) {
        // Un usuario borrado conserva asignaciones vivas: no tiene permisos que comparar.
        if (!(error instanceof NotFoundException)) throw error;
      }
    }
    return result;
  }

  /** Delta de claves por usuario: solo los que cambian, solo claves (RF-ACC-30, sin PII). */
  permissionDelta(
    before: ReadonlyMap<string, readonly AccessPermissionKey[]>,
    after: ReadonlyMap<string, readonly AccessPermissionKey[]>,
  ): PermissionDeltaEntry[] {
    return [...new Set([...before.keys(), ...after.keys()])]
      .sort()
      .map((userId) => ({
        userId,
        ...this.buildCollectionDelta(
          [...(before.get(userId) ?? [])],
          [...(after.get(userId) ?? [])],
        ),
      }))
      .filter((entry) => entry.added.length > 0 || entry.removed.length > 0);
  }

  /** Anti escalada sobre la cuenta de otro usuario (reiniciar clave, correo de acceso, reactivar). */
  async assertTargetWithinActor(
    manager: EntityManager,
    tenantId: string,
    actor: AccessActor,
    targetUserId: string,
  ): Promise<void> {
    await this.accessEscalationService.assertTargetWithin(manager, tenantId, actor, targetUserId);
  }

  /** Serializa por tenant todo cambio de quién es ADMIN activo (SR7-10); dentro de la transacción. */
  async lockAdminGovernanceWithin(manager: EntityManager, tenantId: string): Promise<void> {
    await lockAdminGovernance(manager, tenantId);
  }

  /** Bloqueo del último administrador ante un cambio de categoría o estado (RF-ACC-28). */
  async assertAdminRemainsWithin(
    manager: EntityManager,
    tenantId: string,
    change: { userId: string; nextRole?: string; nextStatus?: string },
  ): Promise<void> {
    await this.accessGovernanceService.assertAdminRemains(manager, tenantId, change);
  }

  private async findStandardTemplate(
    manager: EntityManager,
    tenantId: string,
    role: string,
  ): Promise<AccessProfile | null> {
    return manager.findOne(AccessProfile, {
      where: { tenantId, standardTemplateRole: role as UserRole, isSystem: true, isActive: true },
    });
  }

  /**
   * Confirmación de D7.4 (ADR-120 ola 2, SR2-05): un acto explícito del administrador sobre el
   * rol (asignarlo o añadirle la clave) levanta la suspensión de esas claves para esos usuarios.
   * Va antes de calcular el «después», así que el delta auditado (RF-ACC-30) muestra la ganancia.
   */
  private async confirmSuspensions(
    manager: EntityManager,
    tenantId: string,
    userIds: readonly string[],
    permissionKeys: readonly string[],
  ): Promise<void> {
    const keys = permissionKeys.filter((key) => SUSPENDABLE_KEY_SET.has(key));
    if (userIds.length === 0 || keys.length === 0) return;
    await manager.query(
      `DELETE FROM access_permission_suspensions
        WHERE tenant_id = $1 AND user_id = ANY($2::uuid[]) AND permission_key = ANY($3::text[])`,
      [tenantId, [...userIds], keys],
    );
  }

  private async activeAssigneeIds(
    manager: EntityManager,
    tenantId: string,
    profileId: string,
  ): Promise<string[]> {
    const rows = await manager.find(UserAccessProfile, {
      where: { tenantId, profileId, isActive: true },
    });
    return [...new Set(rows.map((row) => row.userId))];
  }

  private ceilingFor(
    manager: EntityManager,
    tenantId: string,
    auditContext: MutationAuditContext | undefined,
  ): Promise<PermissionCeiling> {
    // Sin actor identificado no se concede nada: techo vacío.
    if (!auditContext?.userId) return Promise.resolve(new Set<AccessPermissionKey>());
    return this.accessEscalationService.ceilingFor(manager, tenantId, {
      id: auditContext.userId,
      type: auditContext.actorType ?? 'tenant',
    });
  }

  private deltaAuditFields(
    before: ReadonlyMap<string, readonly AccessPermissionKey[]>,
    after: ReadonlyMap<string, readonly AccessPermissionKey[]>,
    auditContext: MutationAuditContext | undefined,
  ): { permissionDelta: PermissionDeltaEntry[]; actorType: 'tenant' | 'platform' } {
    return {
      permissionDelta: this.permissionDelta(before, after),
      actorType: auditContext?.actorType ?? 'tenant',
    };
  }

  private async ensurePermissionCatalogSeeded(
    manager: EntityManager,
    tenantId: string,
  ): Promise<void> {
    const catalogKeys = MOD00_ACCESS_V2_CATALOG.map((entry) => entry.permissionKey);
    const allKeys = [...catalogKeys, ...MOD00_ACCESS_V2_DEPRECATED_KEYS];
    const existing = await manager.find(AccessPermissionCatalog, {
      where: {
        tenantId,
        permissionKey: In(allKeys),
      },
    });

    const existingByKey = new Map(existing.map((entry) => [entry.permissionKey, entry]));
    const toSave: AccessPermissionCatalog[] = [];

    for (const definition of MOD00_ACCESS_V2_CATALOG) {
      const current = existingByKey.get(definition.permissionKey);
      if (current) {
        current.moduleKey = definition.moduleKey;
        current.action = definition.action;
        current.description = definition.description;
        current.catalogVersion = definition.catalogVersion;
        current.availability = definition.availability;
        current.personalData =
          PERSONAL_DATA_PERMISSION_PURPOSES[definition.permissionKey] !== undefined;
        current.purpose = PERSONAL_DATA_PERMISSION_PURPOSES[definition.permissionKey] ?? null;
        current.isSystem = true;
        current.isActive = true;
        toSave.push(current);
      } else {
        toSave.push(
          manager.create(AccessPermissionCatalog, {
            tenantId,
            permissionKey: definition.permissionKey,
            moduleKey: definition.moduleKey,
            action: definition.action,
            description: definition.description,
            catalogVersion: definition.catalogVersion,
            availability: definition.availability,
            personalData: PERSONAL_DATA_PERMISSION_PURPOSES[definition.permissionKey] !== undefined,
            purpose: PERSONAL_DATA_PERMISSION_PURPOSES[definition.permissionKey] ?? null,
            isSystem: true,
            isActive: true,
          }),
        );
      }
    }

    // Deprecación canónica: marcar inactivas las claves deprecadas
    for (const deprecatedKey of MOD00_ACCESS_V2_DEPRECATED_KEYS) {
      const current = existingByKey.get(deprecatedKey);
      if (current && current.isActive) {
        current.isActive = false;
        current.isSystem = true;
        toSave.push(current);
      }
    }

    if (toSave.length > 0) {
      await manager.save(AccessPermissionCatalog, toSave);
    }
  }

  private async ensureSystemRoleTemplatesSeeded(
    manager: EntityManager,
    tenantId: string,
  ): Promise<{ remappedProfileIds: string[]; remappedAssignmentCount: number }> {
    // Canon V2: 10 plantillas, identificadas por su clave estable `standardTemplateRole`.
    const templates = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES;
    const roles = templates.map((t) => t.baseRoleConstraint);

    // SEC-5: se buscan por la clave, nunca por el nombre: un rol propio renombrado como una
    // plantilla no se convierte en plantilla de sistema.
    const keyed = await manager.find(AccessProfile, {
      where: { tenantId, standardTemplateRole: In(roles), isSystem: true },
    });
    const byRole = new Map<UserRole, AccessProfile>();
    for (const profile of keyed) {
      if (profile.standardTemplateRole) byRole.set(profile.standardTemplateRole, profile);
    }
    // Respaldo para un schema sin la clave rellenada: solo perfiles de sistema sin clave.
    const unresolved = templates.filter((t) => !byRole.has(t.baseRoleConstraint));
    if (unresolved.length > 0) {
      const legacy = await manager.find(AccessProfile, {
        where: {
          tenantId,
          name: In(unresolved.map((t) => t.name)),
          isSystem: true,
          standardTemplateRole: IsNull(),
        },
      });
      for (const template of unresolved) {
        const match = legacy.find((profile) => profile.name === template.name);
        if (match) byRole.set(template.baseRoleConstraint, match);
      }
    }

    const profilesToUpsert: AccessProfile[] = [];
    const resolved: Array<{ template: (typeof templates)[number]; profile: AccessProfile }> = [];

    for (const template of templates) {
      const current = byRole.get(template.baseRoleConstraint);
      if (!current) {
        const created = manager.create(AccessProfile, {
          tenantId,
          name: template.name,
          description: template.description,
          baseRoleConstraint: template.baseRoleConstraint,
          standardTemplateRole: template.baseRoleConstraint,
          purpose: template.purpose ?? null,
          scopeSiteId: null,
          isSystem: true,
          isActive: true,
        });
        profilesToUpsert.push(created);
        resolved.push({ template, profile: created });
        continue;
      }
      resolved.push({ template, profile: current });

      // Drift-repair determinista hacia el canon V2: solo campos canónicos.
      const hasCanonicalDrift =
        current.name !== template.name ||
        current.description !== template.description ||
        current.baseRoleConstraint !== template.baseRoleConstraint ||
        current.purpose !== (template.purpose ?? null) ||
        current.standardTemplateRole !== template.baseRoleConstraint ||
        current.scopeSiteId !== null ||
        !current.isSystem ||
        !current.isActive;

      if (!hasCanonicalDrift) {
        continue;
      }

      current.name = template.name;
      current.description = template.description;
      current.baseRoleConstraint = template.baseRoleConstraint;
      current.purpose = template.purpose ?? null;
      current.standardTemplateRole = template.baseRoleConstraint;
      current.scopeSiteId = null;
      current.isSystem = true;
      current.isActive = true;
      profilesToUpsert.push(current);
    }

    const savedTemplates = profilesToUpsert.length
      ? await manager.save(AccessProfile, profilesToUpsert)
      : [];
    // `save` devuelve las mismas entidades con su id: se reconcilian por posición.
    profilesToUpsert.forEach((profile, index) => {
      const saved = savedTemplates[index];
      const entry = resolved.find((item) => item.profile === profile);
      if (saved && entry) entry.profile = saved;
    });

    const canonicalByName = new Map<string, AccessProfile>(
      resolved.map(({ template, profile }) => [template.name, profile]),
    );

    const remapped = await this.remapLegacyV1AssignmentsToCanonicalV2(
      manager,
      tenantId,
      canonicalByName,
    );

    const savedIds = new Set(savedTemplates.map((p) => p.id));
    for (const { template: definition, profile } of resolved) {
      await this.validatePermissionKeys(manager, tenantId, {
        permissionKeys: definition.permissionKeys,
        baseRoleConstraint: definition.baseRoleConstraint,
        purpose: definition.purpose ?? null,
      });

      const currentPermissionKeys = await this.loadProfilePermissionKeys(
        manager,
        tenantId,
        profile.id,
      );
      const hasPermissionDrift =
        currentPermissionKeys.length !== definition.permissionKeys.length ||
        currentPermissionKeys.some(
          (permissionKey, index) => permissionKey !== definition.permissionKeys[index],
        );

      if (!savedIds.has(profile.id) && !hasPermissionDrift) {
        continue;
      }

      await this.replaceProfilePermissionsInternal(
        manager,
        tenantId,
        profile.id,
        definition.permissionKeys,
      );
    }

    return remapped;
  }

  /**
   * Reasigna asignaciones activas de plantillas V1 a la plantilla V2 del mismo
   * `baseRoleConstraint` antes de desactivar la V1. Incluye V1 ya inactivas
   * que aún tengan asignaciones vivas. Idempotente (ON CONFLICT DO NOTHING).
   * No remapea ni desactiva V1 si la V2 canónica no está activa.
   */
  private async remapLegacyV1AssignmentsToCanonicalV2(
    manager: EntityManager,
    tenantId: string,
    canonicalByName: Map<string, AccessProfile>,
  ): Promise<{ remappedProfileIds: string[]; remappedAssignmentCount: number }> {
    const empty = { remappedProfileIds: [] as string[], remappedAssignmentCount: 0 };
    const legacyNameSet = new Set<string>(LEGACY_V1_TEMPLATE_NAMES);
    const legacyProfiles = (
      await manager.find(AccessProfile, {
        where: { tenantId, name: In([...LEGACY_V1_TEMPLATE_NAMES]), isSystem: true },
      })
    ).filter((profile) => legacyNameSet.has(profile.name));

    if (legacyProfiles.length === 0) {
      return empty;
    }

    const remappable: Array<{ v1: AccessProfile; v2: AccessProfile }> = [];
    for (const v1 of legacyProfiles) {
      if (!v1.baseRoleConstraint) {
        continue;
      }
      const v2Name = V2_TEMPLATE_NAME_BY_ROLE.get(v1.baseRoleConstraint);
      if (!v2Name) {
        continue;
      }
      const v2 = canonicalByName.get(v2Name);
      if (!v2 || !v2.isActive) {
        continue;
      }
      remappable.push({ v1, v2 });
    }

    if (remappable.length === 0) {
      return empty;
    }

    const v1Ids = remappable.map((pair) => pair.v1.id);

    const insertedRows = (await manager.query(
      `
        INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, valid_from, valid_to, is_active)
        SELECT uap.tenant_id, uap.user_id, v2.id, $4::date, NULL, true
        FROM user_access_profiles uap
        INNER JOIN access_profiles v1
          ON v1.id = uap.profile_id
         AND v1.tenant_id = uap.tenant_id
         AND v1.is_system = true
         AND v1.name = ANY($2::text[])
        INNER JOIN access_profiles v2
          ON v2.tenant_id = uap.tenant_id
         AND v2.is_system = true
         AND v2.is_active = true
         AND v2.deleted_at IS NULL
         AND v2.name = CASE v1.name
           WHEN 'Monitoreo operativo' THEN 'Acceso estándar NOC'
           WHEN 'Soporte inicial' THEN 'Acceso estándar Soporte'
           WHEN 'Técnico de campo' THEN 'Acceso estándar Técnico'
           WHEN 'Contratista' THEN 'Acceso estándar Contratista'
           WHEN 'Auditor' THEN 'Acceso estándar Auditoría'
           ELSE NULL
         END
        WHERE uap.tenant_id = $1
          AND uap.is_active = true
          AND uap.profile_id = ANY($3::uuid[])
        ON CONFLICT (tenant_id, user_id, profile_id) WHERE is_active = true DO NOTHING
        RETURNING id
      `,
      // Fecha civil de Bogotá, no la del servidor (ADR-120 B8-4).
      [tenantId, [...LEGACY_V1_TEMPLATE_NAMES], v1Ids, this.currentDate()],
    )) as Array<{ id: string }> | undefined;

    await manager.query(
      `
        UPDATE user_access_profiles
           SET is_active = false,
               valid_to = COALESCE(valid_to, $3::date)
         WHERE tenant_id = $1
           AND is_active = true
           AND profile_id = ANY($2::uuid[])
      `,
      [tenantId, v1Ids, this.currentDate()],
    );

    const stillActiveV1 = remappable.map((pair) => pair.v1).filter((profile) => profile.isActive);
    if (stillActiveV1.length > 0) {
      for (const legacy of stillActiveV1) {
        legacy.isActive = false;
      }
      await manager.save(AccessProfile, stillActiveV1);
    }

    return {
      remappedProfileIds: [...new Set(remappable.flatMap((pair) => [pair.v1.id, pair.v2.id]))],
      remappedAssignmentCount: Array.isArray(insertedRows) ? insertedRows.length : 0,
    };
  }

  private ensureRoleAllowedForTenantProfiles(role: UserRole): void {
    if (isPlatformOnlyRole(role)) {
      throw new ForbiddenException({
        code: 'PLATFORM_ROLE_NOT_TENANT_ASSIGNABLE',
        message: 'No se pueden usar roles de plataforma en perfiles tenant.',
      });
    }
  }

  /**
   * Reglas del contenido de un rol de empresa: claves del catálogo activo, ni reservadas ni
   * `ADMIN_ONLY` (RF-ACC-24), y finalidad si alguna expone datos personales (RF-ACC-29). La
   * matriz por categoría ya no restringe ningún perfil: es fuente de plantillas (ADR-120 D2).
   */
  private async validatePermissionKeys(
    manager: EntityManager,
    tenantId: string,
    input: {
      permissionKeys: AccessPermissionKey[];
      baseRoleConstraint: UserRole | null;
      purpose: string | null;
    },
  ): Promise<void> {
    const { permissionKeys, baseRoleConstraint } = input;
    if (baseRoleConstraint) this.ensureRoleAllowedForTenantProfiles(baseRoleConstraint);

    const permissions = permissionKeys.length
      ? await manager.find(AccessPermissionCatalog, {
          where: { tenantId, permissionKey: In(permissionKeys), isActive: true },
        })
      : [];
    const permissionsByKey = new Map(permissions.map((entry) => [entry.permissionKey, entry]));

    permissionKeys.forEach((permissionKey) => {
      const permission = permissionsByKey.get(permissionKey);
      if (!permission) {
        throw new BadRequestException({
          code: 'UNKNOWN_PERMISSION',
          message: `El permiso ${permissionKey} no existe en el catálogo activo.`,
        });
      }

      if (permission.availability === AccessPermissionAvailability.RESERVED) {
        throw new BadRequestException({
          code: 'PERMISSION_NOT_ASSIGNABLE_IN_PHASE',
          message: `El permiso ${permissionKey} está reservado para una fase futura.`,
        });
      }

      if (
        permission.availability === AccessPermissionAvailability.ADMIN_ONLY ||
        isAdminOnlyPermissionKey(permissionKey)
      ) {
        throw new BadRequestException({
          code: ACCESS_CONTROL_ERROR_CODES.PERMISSION_ADMIN_ONLY,
          message: `El permiso ${permissionKey} solo lo tiene la categoría Administrador y no se asigna a roles de empresa.`,
        });
      }
    });

    if (permissions.some((entry) => entry.personalData) && !input.purpose?.trim()) {
      throw new BadRequestException({
        code: ACCESS_CONTROL_ERROR_CODES.PROFILE_PURPOSE_REQUIRED,
        message:
          'El rol de empresa incluye permisos con datos personales: escribe para qué los usará.',
      });
    }
  }

  /**
   * B-13/F-22: las claves de `COMPANY_WIDE_ONLY_PERMISSION_KEYS` no se conceden con alcance de
   * sede; el rol de sede que las trae se rechaza en vez de ignorarlas en silencio.
   */
  private assertCompanyWideKeys(
    scopeSiteId: string | null | undefined,
    permissionKeys: readonly string[],
  ): void {
    if (!scopeSiteId) return;
    const offending = permissionKeys.filter(isCompanyWideOnlyPermissionKey);
    if (offending.length === 0) return;
    throw new BadRequestException({
      code: ACCESS_CONTROL_ERROR_CODES.PERMISSION_COMPANY_WIDE_ONLY,
      message: `Los permisos ${offending.join(', ')} solo se asignan a nivel de empresa, no a una sede.`,
    });
  }

  private async replaceProfilePermissionsInternal(
    manager: EntityManager,
    tenantId: string,
    profileId: string,
    permissionKeys: AccessPermissionKey[],
  ): Promise<void> {
    await manager.delete(AccessProfilePermission, { tenantId, profileId });

    if (permissionKeys.length === 0) {
      return;
    }

    await manager.save(
      AccessProfilePermission,
      permissionKeys.map((permissionKey) =>
        manager.create(AccessProfilePermission, {
          tenantId,
          profileId,
          permissionKey,
        }),
      ),
    );
  }

  private async loadProfileView(
    manager: EntityManager,
    tenantId: string,
    id: string,
  ): Promise<AccessProfileView> {
    const profile = await this.findProfileEntity(manager, tenantId, id);
    const permissions = await this.loadProfilePermissionKeys(manager, tenantId, id);

    return {
      id: profile.id,
      name: profile.name,
      description: profile.description,
      baseRoleConstraint: profile.baseRoleConstraint,
      purpose: profile.purpose,
      standardTemplateRole: profile.standardTemplateRole ?? null,
      scopeSiteId: profile.scopeSiteId,
      isSystem: profile.isSystem,
      isActive: profile.isActive,
      permissions,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
    };
  }

  private async toProfileViews(
    manager: EntityManager,
    tenantId: string,
    profiles: AccessProfile[],
  ): Promise<AccessProfileView[]> {
    if (profiles.length === 0) {
      return [];
    }

    const profileIds = profiles.map((profile) => profile.id);
    const permissions = await manager.find(AccessProfilePermission, {
      where: { tenantId, profileId: In(profileIds) },
      order: { permissionKey: 'ASC' },
    });

    const groupedPermissions = new Map<string, AccessPermissionKey[]>();
    permissions.forEach((entry) => {
      const current = groupedPermissions.get(entry.profileId) ?? [];
      current.push(entry.permissionKey);
      groupedPermissions.set(entry.profileId, current);
    });

    return profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      description: profile.description,
      baseRoleConstraint: profile.baseRoleConstraint,
      purpose: profile.purpose,
      standardTemplateRole: profile.standardTemplateRole ?? null,
      scopeSiteId: profile.scopeSiteId,
      isSystem: profile.isSystem,
      isActive: profile.isActive,
      permissions: groupedPermissions.get(profile.id) ?? [],
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
    }));
  }

  private async loadProfilePermissionKeys(
    manager: EntityManager,
    tenantId: string,
    profileId: string,
  ): Promise<AccessPermissionKey[]> {
    const permissions = await manager.find(AccessProfilePermission, {
      where: { tenantId, profileId },
      order: { permissionKey: 'ASC' },
    });

    return permissions.map((permission) => permission.permissionKey);
  }

  private async loadEffectivePermissionSources(
    manager: EntityManager,
    tenantId: string,
    userId: string,
    userRole: UserRole,
  ): Promise<{ sources: EffectivePermissionSourceView[]; currentProfileIds: Set<string> }> {
    const none = { sources: [], currentProfileIds: new Set<string>() };
    const assignments = await manager.find(UserAccessProfile, {
      where: { tenantId, userId, isActive: true },
      order: { validFrom: 'ASC' },
    });

    if (assignments.length === 0) {
      return none;
    }

    const profiles = await manager.find(AccessProfile, {
      where: {
        tenantId,
        id: In(assignments.map((assignment) => assignment.profileId)),
        isActive: true,
      },
      order: { name: 'ASC' },
    });

    // Predicado único (RF-ACC-23): la categoría del perfil ya no decide si cuenta. Sin la
    // asignación, el predicado no mira su vigencia: la lista incluye las futuras (B6-3).
    const today = this.currentDate();
    const assignmentByProfile = new Map(assignments.map((entry) => [entry.profileId, entry]));
    const compatibleProfiles = profiles.filter((profile) =>
      isAccessProfileEffectiveForUser({ profile, user: { role: userRole } }),
    );
    if (compatibleProfiles.length === 0) {
      return none;
    }
    const currentProfileIds = new Set(
      compatibleProfiles
        .filter((profile) =>
          isAccessProfileEffectiveForUser({
            profile,
            user: { role: userRole },
            assignment: assignmentByProfile.get(profile.id) ?? null,
            asOf: today,
          }),
        )
        .map((profile) => profile.id),
    );

    const permissions = await manager.find(AccessProfilePermission, {
      where: { tenantId, profileId: In(compatibleProfiles.map((profile) => profile.id)) },
      order: { permissionKey: 'ASC' },
    });

    const groupedPermissions = new Map<string, AccessPermissionKey[]>();
    permissions.forEach((permission) => {
      // Una clave ADMIN_ONLY de un perfil no cuenta para quien no es ADMIN (RF-ACC-24).
      if (userRole !== UserRole.ADMIN && isAdminOnlyPermissionKey(permission.permissionKey)) return;
      const current = groupedPermissions.get(permission.profileId) ?? [];
      current.push(permission.permissionKey);
      groupedPermissions.set(permission.profileId, current);
    });

    return {
      sources: compatibleProfiles.map((profile) => ({
        profileId: profile.id,
        profileName: profile.name,
        permissions: groupedPermissions.get(profile.id) ?? [],
      })),
      currentProfileIds,
    };
  }

  private async findProfileEntity(
    manager: EntityManager,
    tenantId: string,
    id: string,
    forUpdate = false,
  ): Promise<AccessProfile> {
    const profile = await manager.findOne(AccessProfile, {
      where: { tenantId, id },
      ...(forUpdate ? { lock: { mode: 'for_no_key_update' as const } } : {}),
    });
    if (!profile) {
      throw new NotFoundException(`Perfil ${id} no encontrado.`);
    }
    return profile;
  }

  private sanitizeProfileForAudit(profile: AccessProfileView) {
    return {
      id: profile.id,
      name: profile.name,
      description: profile.description,
      baseRoleConstraint: profile.baseRoleConstraint,
      purpose: profile.purpose,
      scopeSiteId: profile.scopeSiteId,
      isSystem: profile.isSystem,
      isActive: profile.isActive,
      permissions: profile.permissions,
    };
  }

  private buildCollectionDelta<T extends string>(before: T[], after: T[]) {
    const beforeSet = new Set(before);
    const afterSet = new Set(after);

    return {
      added: after.filter((item) => !beforeSet.has(item)).sort(),
      removed: before.filter((item) => !afterSet.has(item)).sort(),
    };
  }

  /** Fecha civil de Bogotá: la misma del predicado y de su gemelo SQL (ADR-120 B8-4). */
  private currentDate(): string {
    return bogotaCivilDate();
  }

  private getRecoveryPermissions(role: UserRole): AccessPermissionKey[] {
    if (role !== UserRole.ADMIN) {
      return [];
    }

    return [...ADMIN_FULL_ACCESS_PERMISSIONS];
  }
}
