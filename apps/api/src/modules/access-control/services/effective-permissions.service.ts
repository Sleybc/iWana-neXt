import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  AccessProfile,
  AccessProfilePermission,
  TenantContext,
  User,
  UserAccessProfile,
  runInTenantSchema,
  summarizeErrorForLog,
} from '@iwana/db';
import {
  AccessPermissionKey,
  bogotaCivilDate,
  isAccessProfileEffectiveForUser,
  isAdminOnlyPermissionKey,
  UserRole,
} from '@iwana/shared';
import { DataSource, EntityManager, In, LessThanOrEqual, MoreThanOrEqual, IsNull } from 'typeorm';
import Redis from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module';
import {
  ADMIN_FULL_ACCESS_PERMISSIONS,
  SUSPENDABLE_PERMISSION_KEYS,
} from '../access-control.constants';

/** Acceso completo de ADMIN: `ASSIGNABLE ∪ ADMIN_ONLY` (ADR-120 D3.1). */
const ADMIN_BASELINE_PERMISSIONS: AccessPermissionKey[] = [...ADMIN_FULL_ACCESS_PERMISSIONS];

const CACHE_TTL_SECONDS = 60;
const CACHE_PREFIX = 'access:perms';
/** Intentos de borrar la clave de caché; si todos fallan, el TTL de 60 s es el tope (RF-ACC-26). */
const INVALIDATION_ATTEMPTS = 3;
const SUSPENDABLE_KEY_SET: ReadonlySet<string> = new Set(SUSPENDABLE_PERMISSION_KEYS);
/** Claves por lote del `SCAN` del vaciado al arrancar. */
const FLUSH_SCAN_COUNT = 500;

@Injectable()
export class EffectivePermissionsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EffectivePermissionsService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @Inject(REDIS_CLIENT)
    private readonly redis: Redis,
  ) {}

  /**
   * ADR-120 D8 y SR2-05: el API arranca tras migrar, así que vacía la caché de permisos de todos
   * los tenants (`SCAN` + `DEL`) para que ninguna entrada previa a una migración de claves o de
   * suspensiones (230) siga viva durante su TTL. Nunca lanza: si Redis falla, avisa y el TTL de
   * 60 s es el tope.
   */
  async onApplicationBootstrap(): Promise<void> {
    try {
      let cursor = '0';
      let removed = 0;
      do {
        const [next, keys] = await this.redis.scan(
          cursor,
          'MATCH',
          `${CACHE_PREFIX}:*`,
          'COUNT',
          FLUSH_SCAN_COUNT,
        );
        if (keys.length > 0) removed += await this.redis.del(...keys);
        cursor = next;
      } while (cursor !== '0');
      this.logger.log(`Caché de permisos vaciada al arrancar: ${removed} claves.`);
    } catch (error) {
      this.logger.warn(`ACCESS_CACHE_BOOT_FLUSH_FAILED: ${summarizeErrorForLog(error)}`);
    }
  }

  private buildCacheKey(tenantId: string, userId: string): string {
    return `${CACHE_PREFIX}:${tenantId}:${userId}`;
  }

  async getEffectivePermissionsForUser(
    userId: string,
    scopedSiteId?: string,
  ): Promise<AccessPermissionKey[]> {
    const ctx = TenantContext.getOrThrow();

    // Scoped queries bypass cache (site-specific filtering)
    if (scopedSiteId) {
      return this.computeEffectivePermissions(ctx.tenantId, ctx.schemaName, userId, scopedSiteId);
    }

    const cacheKey = this.buildCacheKey(ctx.tenantId, userId);

    try {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as AccessPermissionKey[];
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch (error) {
      this.logger.warn(`Cache get fallo para ${cacheKey}: ${summarizeErrorForLog(error)}`);
    }

    const result = await this.computeEffectivePermissions(
      ctx.tenantId,
      ctx.schemaName,
      userId,
      undefined,
    );

    try {
      await this.redis.set(cacheKey, JSON.stringify(result), 'EX', CACHE_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(`Cache set fallo para ${cacheKey}: ${summarizeErrorForLog(error)}`);
    }

    return result;
  }

  /**
   * Nombres de los roles de empresa asignados a cada usuario, para lecturas
   * masivas (exportación del directorio de usuarios).
   *
   * Mismo criterio que la ficha de edición (`getEffectivePermissionsSummary`): el predicado
   * único `isAccessProfileEffectiveForUser` (RF-ACC-23) sobre toda asignación activa, también
   * la de vigencia futura (B6-3). Dos consultas para todo el lote.
   */
  async listAssignedProfileNamesByUser(
    users: ReadonlyArray<{ id: string; role: string }>,
  ): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    if (users.length === 0) return result;

    const ctx = TenantContext.getOrThrow();
    const roleByUser = new Map(users.map((user) => [user.id, user.role]));

    return runInTenantSchema(this.dataSource, ctx.schemaName, async (qr) => {
      const assignments = await qr.manager.find(UserAccessProfile, {
        where: { tenantId: ctx.tenantId, userId: In([...roleByUser.keys()]), isActive: true },
        order: { validFrom: 'ASC' },
      });
      if (assignments.length === 0) return result;

      const profiles = await qr.manager.find(AccessProfile, {
        where: {
          tenantId: ctx.tenantId,
          id: In([...new Set(assignments.map((assignment) => assignment.profileId))]),
          isActive: true,
        },
      });
      const profileById = new Map(profiles.map((profile) => [profile.id, profile]));

      for (const assignment of assignments) {
        const profile = profileById.get(assignment.profileId);
        const role = roleByUser.get(assignment.userId);
        // Toda asignación activa, también la de vigencia futura (B6-3), como la ficha de edición.
        if (
          !profile ||
          role === undefined ||
          !isAccessProfileEffectiveForUser({ profile, user: { role } })
        ) {
          continue;
        }
        const names = result.get(assignment.userId) ?? [];
        if (!names.includes(profile.name)) names.push(profile.name);
        result.set(assignment.userId, names);
      }
      for (const names of result.values()) names.sort((a, b) => a.localeCompare(b, 'es'));
      return result;
    });
  }

  private async computeEffectivePermissions(
    tenantId: string,
    schemaName: string,
    userId: string,
    scopedSiteId?: string,
  ): Promise<AccessPermissionKey[]> {
    return runInTenantSchema(this.dataSource, schemaName, (qr) =>
      this.computeForUserWithin(qr.manager, tenantId, userId, scopedSiteId),
    );
  }

  /**
   * Permisos efectivos leídos dentro de una transacción ajena, sin caché: lo usan el cálculo
   * normal y quien necesita el antes y el después de un cambio en la misma transacción
   * (delta de RF-ACC-30, anti escalada de RF-ACC-27).
   */
  async computeForUserWithin(
    manager: EntityManager,
    tenantId: string,
    userId: string,
    scopedSiteId?: string,
  ): Promise<AccessPermissionKey[]> {
    const today = this.currentDate();
    const user = await manager.findOne(User, { where: { tenantId, id: userId } });
    if (!user) {
      throw new NotFoundException(`Usuario ${userId} no encontrado.`);
    }

    const effectivePermissions = new Set<AccessPermissionKey>(
      this.getBaselinePermissions(user.role),
    );

    const assignments = await manager.find(UserAccessProfile, {
      where: [
        {
          tenantId,
          userId,
          isActive: true,
          validFrom: LessThanOrEqual(today),
          validTo: IsNull(),
        },
        {
          tenantId,
          userId,
          isActive: true,
          validFrom: LessThanOrEqual(today),
          validTo: MoreThanOrEqual(today),
        },
      ],
    });

    if (assignments.length === 0) {
      return [...effectivePermissions].sort();
    }

    const profiles = await manager.find(AccessProfile, {
      where: {
        tenantId,
        id: In(assignments.map((assignment) => assignment.profileId)),
        isActive: true,
      },
    });

    // Predicado único (RF-ACC-23): la categoría del perfil ya no decide si cuenta.
    const assignmentByProfile = new Map(assignments.map((entry) => [entry.profileId, entry]));
    const effectiveProfileIds = profiles
      .filter(
        (profile) =>
          isAccessProfileEffectiveForUser({
            profile,
            user,
            assignment: assignmentByProfile.get(profile.id) ?? null,
            asOf: today,
          }) &&
          (profile.scopeSiteId === null ||
            profile.scopeSiteId === undefined ||
            profile.scopeSiteId === scopedSiteId),
      )
      .map((profile) => profile.id);

    if (effectiveProfileIds.length === 0) {
      return [...effectivePermissions].sort();
    }

    const permissions = await manager.find(AccessProfilePermission, {
      where: { tenantId, profileId: In(effectiveProfileIds) },
    });

    const suspended =
      user.role !== UserRole.ADMIN &&
      permissions.some((permission) => SUSPENDABLE_KEY_SET.has(permission.permissionKey))
        ? await this.suspendedKeys(manager, tenantId, userId)
        : new Set<string>();

    permissions.forEach((permission) => {
      // Las claves ADMIN_ONLY solo las da el acceso completo de ADMIN: un perfil no las
      // concede a nadie más, y se descartan antes de que el resultado llegue a la caché.
      if (user.role !== UserRole.ADMIN && isAdminOnlyPermissionKey(permission.permissionKey)) {
        return;
      }
      // D7.4 (SR2-05): suspendida para este usuario hasta que el administrador la confirme.
      if (suspended.has(permission.permissionKey)) return;
      effectivePermissions.add(permission.permissionKey);
    });

    return [...effectivePermissions].sort();
  }

  private async suspendedKeys(
    manager: EntityManager,
    tenantId: string,
    userId: string,
  ): Promise<Set<string>> {
    const rows = (await manager.query(
      `SELECT permission_key AS "permissionKey" FROM access_permission_suspensions
        WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, userId],
    )) as Array<{ permissionKey: string }>;
    return new Set(rows.map((row) => row.permissionKey));
  }

  /**
   * Borra la caché del usuario. Nunca lanza: si Redis falla, avisa (solo ids) y reintenta; tras
   * el último intento el TTL de 60 s es el tope (RF-ACC-26). Se llama después del commit.
   */
  async invalidateUserPermissions(tenantId: string, userId: string): Promise<void> {
    const key = this.buildCacheKey(tenantId, userId);
    await this.withRetry(key, async () => {
      await this.redis.del(key);
    });
  }

  /** Igual que la individual: aviso y reintento, nunca lanza (SEC-4). */
  async invalidateUsersPermissions(tenantId: string, userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;
    const keys = userIds.map((id) => this.buildCacheKey(tenantId, id));
    await this.withRetry(`fan-out tenant=${tenantId} claves=${keys.length}`, async () => {
      await this.redis.del(...keys);
    });
  }

  /**
   * Invalidación por abanico para mutaciones de perfil (crear/editar/reemplazar/borrar).
   * Busca usuarios con asignación activa al perfil y elimina sus cachés.
   */
  async invalidateByProfile(
    tenantId: string,
    schemaName: string,
    profileId: string,
  ): Promise<void> {
    await this.invalidateByProfiles(tenantId, schemaName, [profileId]);
  }

  async invalidateByProfiles(
    tenantId: string,
    schemaName: string,
    profileIds: string[],
  ): Promise<void> {
    if (profileIds.length === 0) return;
    // La lectura de los usuarios afectados y el borrado se reintentan juntos (SEC-4).
    await this.withRetry(`fan-out por perfiles tenant=${tenantId}`, async () => {
      const userIds = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
        const rows = await qr.manager.find(UserAccessProfile, {
          where: { tenantId, profileId: In(profileIds), isActive: true },
        });
        return [...new Set(rows.map((r) => r.userId))];
      });
      if (userIds.length === 0) return;
      await this.redis.del(...userIds.map((id) => this.buildCacheKey(tenantId, id)));
    });
  }

  /** Reintenta una invalidación; cada fallo deja un aviso con ids, nunca PII, y no lanza. */
  private async withRetry(target: string, operation: () => Promise<void>): Promise<void> {
    for (let attempt = 1; attempt <= INVALIDATION_ATTEMPTS; attempt++) {
      try {
        await operation();
        return;
      } catch (error) {
        this.logger.warn(
          `ACCESS_CACHE_INVALIDATION_FAILED intento ${attempt}/${INVALIDATION_ATTEMPTS} para ${target}: ${summarizeErrorForLog(error)}`,
        );
      }
    }
  }

  private getBaselinePermissions(role: UserRole): AccessPermissionKey[] {
    if (role === UserRole.ADMIN) {
      return ADMIN_BASELINE_PERMISSIONS;
    }

    return [];
  }

  /** Fecha civil de Bogotá: la misma del predicado y de su gemelo SQL (ADR-120 B8-4). */
  private currentDate(): string {
    return bogotaCivilDate();
  }
}
