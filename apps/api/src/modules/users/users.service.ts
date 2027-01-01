import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import Redis from 'ioredis';
import {
  DataSource,
  EntityManager,
  FindOptionsWhere,
  In,
  IsNull,
  MoreThan,
  type QueryRunner,
} from 'typeorm';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  RefreshToken,
  User,
  runInTenantSchema,
  summarizeErrorForLog,
  TenantContext,
} from '@iwana/db';
import {
  ACCESS_CONTROL_ERROR_CODES,
  AccessPermissionKey,
  AuditAction,
  type CompanyContactSyncResult,
  DocumentType,
  isInternalUserRole,
  isPlatformOnlyRole,
  isTenantAssignableRole,
  USERS_BULK_CREATE_JOB,
  USERS_BULK_CREATE_QUEUE,
  UserRole,
  UserStatus,
  type ListResponse,
  type SignedUsersBulkCreateJob,
  type UsersBulkCreateAcceptedResponse,
  type UsersBulkCreateFailedItem,
  type UsersBulkCreateJobPayload,
  type UsersBulkCreateJobUserItem,
  type UsersBulkCreateSucceededItem,
  type UsersBulkJobResultResponse,
  type UsersBulkJobStatusResponse,
} from '@iwana/shared';
import { AccessControlService } from '../access-control/access-control.service';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { resolvePortalUrl } from '../../common/portal-url';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import type { AuditEntryInput } from '../audit/interfaces/audit-entry.interface';
import { hashEmail } from '../../common/crypto/hash-email.util';
import {
  buildCursorMeta,
  buildPageMeta,
  clampPickerSearchLimit,
  type PickerSearchResult,
} from '../../common/pagination';
import { REDIS_CLIENT } from '../redis/redis.module';
import { resolveAccessTokenTtlSeconds } from '../auth/token-ttl.constants';
import { markUserSessionsRevoked, revokeUserSessionsWithin } from '../auth/session-revocation';
import { MailerService } from '../mailer/mailer.service';
import { emailVerificationTemplate } from '../mailer/templates/email-verification.template';
import { loginEmailChangedTemplate } from '../mailer/templates/login-email-changed.template';
import {
  isAccountLocked,
  nextFailedAttemptUpdate,
  remainingLockoutMinutes,
} from '../../common/account-lockout.policy';
import { SearchQueueService } from '../search/search-queue.service';
import { TenantService } from '../tenant/tenant.service';
import {
  AdminChangeUserLoginEmailDto,
  type ChangeLoginEmailResponseDto,
  ChangeUserLoginEmailDto,
  CreateUserDto,
  type FullUserDto,
  type ResetUserPasswordResultDto,
  UpdateProfileDto,
  UpdateUserDto,
  USERS_EXPORT_MAX_ROWS,
  UserResponseDto,
  type UsersExportResult,
} from './dto/user.dto';
import type { BulkCreateUserItem } from './dto/bulk-create-users.dto';
import { readerHas, type UsersReader } from './users-reader';
import { signUsersBulkCreateJob } from './users-bulk-create-signature';
import { USER_PROFILE_DATA_FIELDS, type UserProfileData } from './dto/user-profile-data';
import {
  assertMayWriteAdminCategory,
  assertNotOwnCategoryChange,
  type UserWriteActorType,
} from './user-category-write';
import {
  USER_PASSWORD_BCRYPT_ROUNDS,
  defaultOperationalResourceForRole,
} from './user-account-defaults';
import { changedFieldsBetween, declareAuditChanges } from '../audit/audit-changed-fields';

/** Campos de `PATCH /users/:id/profile` que se guardan sin espacios sobrantes. */
const USER_PROFILE_TRIMMED_FIELDS: ReadonlySet<string> = new Set([
  'firstName',
  'lastName',
  'documentNumber',
]);

/** Iteraciones bcrypt para hashes de password de usuarios creados por admin */
const BCRYPT_ROUNDS = USER_PASSWORD_BCRYPT_ROUNDS;

/** Longitud del password temporal en bytes (16 bytes → 32 chars hex) */
const TEMP_PASSWORD_BYTES = 16;

/** TTL de rastros de Idempotency-Key en Redis (24 h), alineado a auth. */
const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

/** TTL del resultado one-time de bulk (credenciales temporales). */
const BULK_RESULT_TTL_SECONDS = 24 * 60 * 60;
type BulkJobRequester = { actorType?: UserWriteActorType; ipAddress?: string };

/**
 * `entity_id` (100 caracteres, «CODIGO» en D-BT-10) del lote. El jobId llega a 176 y en estado
 * y reclamo viene de la ruta sin validar: lo largo o fuera de `[A-Za-z0-9_-]` va por su huella.
 */
function bulkJobAuditEntityId(jobId: string): string {
  return jobId.length <= 100 && /^[A-Za-z0-9_-]+$/.test(jobId)
    ? jobId
    : `sha256:${crypto.createHash('sha256').update(jobId).digest('hex')}`;
}

const IDEMPOTENCY_KEY_REUSED_MESSAGE =
  'La Idempotency-Key ya se uso con un payload distinto. Use una clave nueva.';

/** Umbral de similitud trigram (typos leves; p. ej. lilina↔liliana). */
const TRGM_SIMILARITY_THRESHOLD = 0.35;

// Mismo orden alfabético que las etiquetas de rol del directorio en español.
const USER_ROLES_BY_LABEL = [
  UserRole.ADMIN,
  UserRole.PARTNER,
  UserRole.AUDITOR,
  UserRole.WAREHOUSE,
  UserRole.ACCOUNTANT,
  UserRole.CONTRACTOR,
  UserRole.INVESTOR,
  UserRole.NOC,
  UserRole.SUPPORT,
  UserRole.SUBSCRIBER,
  UserRole.HR,
  UserRole.TECHNICIAN,
  UserRole.SALES,
];

const USER_SORT_EXPRESSIONS = {
  user: "lower(coalesce(nullif(btrim(concat_ws(' ', first_name, last_name)), ''), email))",
  role: `array_position(ARRAY[${USER_ROLES_BY_LABEL.map((role) => `'${role}'`).join(', ')}]::text[], role::text)`,
  created: 'created_at',
  status: 'status::text',
  mfa: 'NOT mfa_enabled',
  reset: 'password_reset_required',
  lastLogin: 'last_login_at',
} as const;
/** Columnas de orden que revelan campos de seguridad (D-3). */
const USER_SECURITY_SORT_FIELDS: ReadonlySet<string> = new Set([
  'role',
  'mfa',
  'reset',
  'lastLogin',
]);
export const USER_SORT_FIELDS = Object.keys(USER_SORT_EXPRESSIONS);
type UserSortField = keyof typeof USER_SORT_EXPRESSIONS;

interface IdempotencyRecord {
  fingerprint: string;
  userId?: string;
  issued?: boolean;
  jobId?: string;
}

interface BulkResultStore {
  summary: { total: number; succeeded: number; failed: number };
  succeeded: UsersBulkCreateSucceededItem[];
  failed: UsersBulkCreateFailedItem[];
  credentialsClaimed: boolean;
}

/** Filtros, página y orden del listado de usuarios. */
export interface UsersListParams {
  cursor?: string;
  page?: number;
  limit?: number;
  status?: UserStatus;
  role?: UserRole;
  search?: string;
  sort?: { by: string; dir: 'asc' | 'desc' };
}

/** Opciones internas de alta; el alta individual (POST /users) no las expone. */
export interface CreateUserOptions {
  /** Solo la creación masiva la usa (spec 2026-11-28 §2.2). */
  initialStatus?: UserStatus.PENDING_VERIFICATION | UserStatus.INACTIVE;
  /** Tipo del token del actor (RF-ACC-25, SR-4); ausente = actor del tenant. */
  actorType?: UserWriteActorType;
  /** Quien lee la respuesta (D-3); ausente = llamador interno, sin proyección. */
  reader?: UsersReader;
}

export interface SearchIndexUserRecord {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  jobTitle: string | null;
  role: UserRole;
  status: UserStatus;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  route: string;
  updatedAt: number;
}

/**
 * Servicio de gestion de usuarios por tenant.
 *
 * Opera siempre dentro del schema del tenant via TenantContext + runInTenantSchema.
 * El email se persiste en texto plano y mantiene emailHash como derivado HMAC-SHA-256
 * (SEC-P1 / PII_HASH_KEY; búsqueda determinista sin exponer el email en índices SHA crudos).
 * para compatibilidad transversal con autenticacion y bootstrap.
 *
 * Operaciones disponibles:
 * - findAll: listado cursor-based con filtros por status y rol
 * - findOne: obtener usuario por ID
 * - create: crear usuario (opcionalmente con password temporal)
 * - update: actualizar status y/o rol (ADMIN o propio usuario)
 * - remove: soft delete (solo ADMIN, no puede borrar a otro ADMIN del mismo tenant)
 *
 * SEGURIDAD:
 * - Email en texto plano con unique constraint; emailHash HMAC-SHA-256 (SEC-P1)
 * - Password temporal generado con crypto.randomBytes (nunca predecible)
 * - Audit trail en CREATE, UPDATE, DELETE via AuditService
 * - RBAC: ADMIN no puede eliminar a otro ADMIN (RF-RBAC-04)
 *
 * HLD-MOD01-ARQUITECTURA-v1.0 Seccion 4 (endpoints 11-15)
 */
@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
    private readonly platformAuditService: PlatformAuditService,
    private readonly tenantService: TenantService,
    private readonly searchQueueService: SearchQueueService,
    private readonly effectivePermissionsService: EffectivePermissionsService,
    private readonly mailerService: MailerService,
    private readonly configService: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectQueue(USERS_BULK_CREATE_QUEUE)
    private readonly usersBulkCreateQueue: Queue<SignedUsersBulkCreateJob>,
    // Spec 2026-11-28 §3.3: la creación masiva asigna roles de empresa con el mismo
    // servicio y las mismas validaciones que la pantalla de edición.
    private readonly accessControlService: AccessControlService,
  ) {}

  /**
   * D-1 (ADR-120 ola 7): la ficha ajena se lee con `users.read` o `users.data.manage`; sin ellas,
   * solo la propia. La plataforma conserva la lectura completa por el tipo de su token (SR7-01).
   */
  private assertCanReadUser(id: string, reader: UsersReader): void {
    if (
      !readerHas(reader, AccessPermissionKey.USERS_READ) &&
      !readerHas(reader, AccessPermissionKey.USERS_DATA_MANAGE) &&
      reader.userId !== id
    ) {
      throw new ForbiddenException('No tienes permisos para ver este usuario.');
    }
  }

  /** Filtrar u ordenar por un campo de seguridad lo revela por inferencia: exige la misma clave. */
  private assertSecurityFilterAllowed(
    withSecurity: boolean,
    role: UserRole | undefined,
    sortBy?: string,
  ): void {
    if (withSecurity) return;
    if (role !== undefined || (sortBy !== undefined && USER_SECURITY_SORT_FIELDS.has(sortBy))) {
      throw new ForbiddenException(
        'Filtrar u ordenar por campos de seguridad exige el permiso de lectura de seguridad.',
      );
    }
  }

  /** D-3: los campos de seguridad de cualquier superficie de usuarios salen solo con esta clave. */
  private canReadSecurity(reader: UsersReader | undefined): boolean {
    return reader === undefined || readerHas(reader, AccessPermissionKey.USERS_SECURITY_READ);
  }

  /**
   * Auditoría simétrica (ADR-120 D-7.5): toda escritura va a la auditoría del tenant y, si la hizo
   * la plataforma, también a la de plataforma. El controlador lleva `@SkipAudit`, así que el
   * interceptor no duplica ninguna. La de plataforma no lanza (best effort, como el interceptor).
   */
  private async auditUserWrite(
    entry: AuditEntryInput,
    actorType: UserWriteActorType | undefined,
  ): Promise<void> {
    await this.auditService.log(entry);
    if (actorType === 'platform') await this.platformAuditService.log(entry);
  }

  private fingerprintPayload(payload: unknown): string {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  private buildIdempotencyCacheKey(
    scope: string,
    tenantId: string,
    idempotencyKey: string,
  ): string {
    return `users:${scope}:${tenantId}:${idempotencyKey}`;
  }

  private async readIdempotencyRecord(
    scope: string,
    idempotencyKey: string,
  ): Promise<{ cacheKey: string; record: IdempotencyRecord | null }> {
    const { tenantId } = TenantContext.getOrThrow();
    const cacheKey = this.buildIdempotencyCacheKey(scope, tenantId, idempotencyKey.trim());
    const raw = await this.redis.get(cacheKey);
    if (!raw) {
      return { cacheKey, record: null };
    }

    return { cacheKey, record: JSON.parse(raw) as IdempotencyRecord };
  }

  private async writeIdempotencyRecord(cacheKey: string, record: IdempotencyRecord): Promise<void> {
    await this.redis.set(cacheKey, JSON.stringify(record), 'EX', IDEMPOTENCY_TTL_SECONDS);
  }

  private assertSameIdempotencyFingerprint(record: IdempotencyRecord, fingerprint: string): void {
    if (record.fingerprint !== fingerprint) {
      throw new ConflictException(IDEMPOTENCY_KEY_REUSED_MESSAGE);
    }
  }

  private getDefaultOperationalResource(role: UserRole): boolean {
    return defaultOperationalResourceForRole(role);
  }

  /**
   * Ningun usuario cuyo rol PERSISTIDO sea de plataforma es administrable desde
   * el CRUD del tenant, salvo por un actor de plataforma.
   *
   * Tras ADR-061 §4 ese estado ya no deberia existir: `UserRole` no contiene los
   * roles de plataforma y la migracion tenant 085 anade el CHECK equivalente en
   * la columna. La comprobacion se conserva —y se unifica aqui— porque opera
   * sobre el literal leido de la base, no sobre el tipo: un schema creado fuera
   * del runner de migraciones no tiene el CHECK.
   *
   * Sustituye a tres comprobaciones que solo miraban `SYSTEM_ADMIN` y dejaban
   * `IWANA_SUPPORT` sin cubrir.
   */
  private assertTargetIsNotPlatformUser(
    targetRole: string,
    actorType: UserWriteActorType | undefined,
  ): void {
    if (isPlatformOnlyRole(targetRole) && actorType !== 'platform') {
      throw new ForbiddenException(
        'No tienes permisos para administrar a un usuario con rol de plataforma.',
      );
    }
  }

  /**
   * Frontera de asignacion de roles del CRUD de tenant (H-01 / ADR-061 §4).
   *
   * Tras sacar los roles de plataforma de `UserRole`, el tipo ya impide el
   * estado invalido en el camino tipado. La validacion se conserva —y no solo
   * en el DTO— porque `bulkCreate` entra por un schema Zod distinto, porque un
   * servicio no debe confiar en que su unico llamador sea el controlador, y
   * porque `isTenantAssignableRole` comprueba pertenencia positiva: rechaza
   * cualquier literal desconocido, no solo los dos roles de plataforma de hoy.
   */
  private assertTenantAssignableRole(role: UserRole): void {
    if (!isTenantAssignableRole(role)) {
      throw new ForbiddenException(
        'El rol indicado no puede asignarse a un usuario de la empresa.',
      );
    }
  }

  /**
   * Estado inicial completo de un usuario recien dado de alta.
   *
   * FUENTE UNICA para las dos ramas de `create()`: alta nueva y resurreccion de
   * un usuario soft-deleted. Antes eran dos bloques copiados a mano y la rama de
   * resurreccion olvidaba `passwordResetToken`, `passwordResetTokenExpiresAt` y
   * `passwordResetExpiresAt` (H-04): un token de reset emitido en la vida
   * anterior del registro seguia siendo canjeable tras recrear la cuenta, y el
   * `passwordResetExpiresAt` heredado —ya vencido— dejaba al usuario resucitado
   * sin poder iniciar sesion con su contrasena temporal.
   *
   * El objeto cubre TODAS las columnas de `User` salvo las gestionadas por
   * TypeORM. Lo que sobrevive a una resurreccion es, por tanto, una lista
   * explicita y corta: `id`, `createdAt`, `updatedAt` y `deletedAt` (que la
   * propia rama limpia). Cualquier columna nueva de `User` que no se anada aqui
   * rompera el typecheck en vez de filtrarse en silencio.
   */
  private buildInitialUserState(params: {
    dto: CreateUserDto;
    normalizedEmail: string;
    emailHash: string;
    passwordHash: string;
    tenantId: string;
    isOperationalResource: boolean;
    initialStatus: UserStatus;
  }): Omit<User, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'> {
    const {
      dto,
      normalizedEmail,
      emailHash,
      passwordHash,
      tenantId,
      isOperationalResource,
      initialStatus,
    } = params;

    return {
      email: normalizedEmail,
      emailHash,
      passwordHash,
      role: dto.role,
      status: initialStatus,
      tenantId,
      mfaEnabled: false,
      mfaSecret: null,
      mfaLastUsedStep: null,
      mfaRequired: dto.mfaRequired ?? false,
      isOperationalResource,
      passwordResetRequired: !dto.password,
      // Credenciales de recuperacion: siempre en blanco en un alta.
      passwordResetToken: null,
      passwordResetTokenExpiresAt: null,
      passwordResetExpiresAt: null,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      emailVerified: false,
      emailVerificationToken: null,
      firstName: dto.firstName?.trim() ?? null,
      lastName: dto.lastName?.trim() ?? null,
      phone: dto.phone ?? null,
      jobTitle: dto.jobTitle ?? null,
      documentType: dto.documentType ?? null,
      documentNumber: dto.documentNumber?.trim() ?? null,
      avatarUrl: dto.avatarUrl ?? null,
    };
  }

  /**
   * Lista usuarios del tenant con paginación cursor-based.
   *
   * Semántica estable (FE-01 / H-05):
   * - `total` = tamaño del conjunto filtrado (status/role/search), sin cursor.
   * - `nextCursor` = id del último ítem de la página si hay más tras el filtro.
   * - El cursor se aplica **después** del filtro (nunca antes).
   *
   * Con `search`, la coincidencia ocurre en PostgreSQL (`pg_trgm` + ILIKE),
   * no en memoria Node (ADR-062).
   */
  async findAll(
    params: UsersListParams,
    reader: UsersReader,
  ): Promise<ListResponse<UserResponseDto>>;
  /** Llamador interno del Modulith: sin lector no hay proyección. */
  async findAll(params: UsersListParams): Promise<ListResponse<FullUserDto>>;
  async findAll(
    params: UsersListParams,
    reader?: UsersReader,
  ): Promise<ListResponse<UserResponseDto>> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const withSecurity = this.canReadSecurity(reader);
    this.assertSecurityFilterAllowed(withSecurity, params.role, params.sort?.by);
    const requested = params.limit ?? 50;
    const limit =
      Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), 100) : 50;

    const normalizedSearch = this.normalizeSearchValue(params.search ?? '');
    const sort =
      params.page !== undefined && params.sort && USER_SORT_FIELDS.includes(params.sort.by)
        ? params.sort
        : null;
    const pageMeta = (total: number) =>
      params.page === undefined
        ? null
        : buildPageMeta({
            total,
            page: Math.min(params.page, Math.max(1, Math.ceil(total / limit))),
            limit,
            sortableFields: USER_SORT_FIELDS,
            sortBy: sort?.by,
            sortDir: sort?.dir,
          });

    // Designacion de admin principal (ADR-063): una sola lectura para toda la
    // pagina. Vive en `public.tenants`, fuera del schema del tenant, asi que se
    // resuelve antes de entrar en `runInTenantSchema`.
    const principalAdminUserId = await this.tenantService.getPrincipalAdminUserId(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      if (!normalizedSearch && !sort) {
        const where: FindOptionsWhere<User> = {};
        if (params.cursor) where.id = MoreThan(params.cursor);
        if (params.status) where.status = params.status;
        if (params.role) where.role = params.role;

        const totalWhere: FindOptionsWhere<User> = {};
        if (params.status) totalWhere.status = params.status;
        if (params.role) totalWhere.role = params.role;
        const total = await qr.manager.count(User, { where: totalWhere });
        const numbered = pageMeta(total);
        const users = await qr.manager.find(User, {
          where,
          order: { id: 'ASC' },
          ...(numbered ? { skip: ((numbered.page ?? 1) - 1) * limit } : {}),
          take: numbered ? limit : limit + 1,
        });

        const hasNext = users.length > limit;
        const items = hasNext ? users.slice(0, limit) : users;

        return {
          data: items.map((u) => this.toDto(u, principalAdminUserId, withSecurity)),
          meta:
            numbered ??
            buildCursorMeta({
              nextCursor: hasNext ? (items[items.length - 1]?.id ?? null) : null,
              total,
              limit,
            }),
        };
      }

      const { filterSql, filterParams } = await this.buildUserFilterSql(qr, {
        ...(params.status ? { status: params.status } : {}),
        ...(params.role ? { role: params.role } : {}),
        search: normalizedSearch,
      });

      const countRows = (await qr.query(
        `SELECT COUNT(*)::int AS total FROM users WHERE ${filterSql}`,
        filterParams,
      )) as Array<{ total: number }>;
      const total = countRows[0]?.total ?? 0;
      const numbered = pageMeta(total);

      const pageParams = [...filterParams];
      let pageSql = `SELECT * FROM users WHERE ${filterSql}`;
      if (params.cursor) {
        pageParams.push(params.cursor);
        pageSql += ` AND id > $${pageParams.length}`;
      }
      pageParams.push(numbered ? limit : limit + 1);
      const nullsOrder = sort?.by === 'lastLogin' ? ' NULLS LAST' : '';
      const order = sort
        ? `${USER_SORT_EXPRESSIONS[sort.by as UserSortField]} ${sort.dir === 'desc' ? 'DESC' : 'ASC'}${nullsOrder}, id ASC`
        : 'id ASC';
      pageSql += ` ORDER BY ${order} LIMIT $${pageParams.length}`;
      if (numbered) {
        pageParams.push(((numbered.page ?? 1) - 1) * limit);
        pageSql += ` OFFSET $${pageParams.length}`;
      }

      const rows = (await qr.query(pageSql, pageParams)) as Array<Record<string, unknown>>;
      const users = rows.map((row) => this.mapUserRow(row));
      const hasNext = users.length > limit;
      const items = hasNext ? users.slice(0, limit) : users;

      return {
        data: items.map((u) => this.toDto(u, principalAdminUserId, withSecurity)),
        meta:
          numbered ??
          buildCursorMeta({
            nextCursor: hasNext ? (items[items.length - 1]?.id ?? null) : null,
            total,
            limit,
          }),
      };
    });
  }

  /**
   * Exportación del directorio de usuarios con todos sus datos y sus roles de
   * empresa. Mismos filtros que el listado (estado, rol, búsqueda), sin paginar,
   * acotada a `USERS_EXPORT_MAX_ROWS`.
   *
   * Es una lectura masiva de datos personales (correo, teléfono, documento):
   * deja una entrada `LIST_ACCESS` con el conteo servido, nunca con los datos
   * (ADR-067 §5). Las lecturas GET no pasan por el interceptor de auditoría.
   */
  async exportUsers(
    params: { status?: UserStatus; role?: UserRole; search?: string },
    actorUserId: string | null,
    reader: UsersReader,
  ): Promise<UsersExportResult> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const withSecurity = this.canReadSecurity(reader);
    this.assertSecurityFilterAllowed(withSecurity, params.role);
    const normalizedSearch = this.normalizeSearchValue(params.search ?? '');
    const principalAdminUserId = await this.tenantService.getPrincipalAdminUserId(tenantId);

    const { users, total } = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const { filterSql, filterParams } = await this.buildUserFilterSql(qr, {
        ...(params.status ? { status: params.status } : {}),
        ...(params.role ? { role: params.role } : {}),
        search: normalizedSearch,
      });
      const countRows = (await qr.query(
        `SELECT COUNT(*)::int AS total FROM users WHERE ${filterSql}`,
        filterParams,
      )) as Array<{ total: number }>;
      const rows = (await qr.query(
        `SELECT * FROM users WHERE ${filterSql} ORDER BY ${USER_SORT_EXPRESSIONS.user} ASC, id ASC LIMIT $${filterParams.length + 1}`,
        [...filterParams, USERS_EXPORT_MAX_ROWS],
      )) as Array<Record<string, unknown>>;
      const exported = rows.map((row) => this.mapUserRow(row));
      const available = countRows[0]?.total ?? 0;
      // Falla cerrada: sin auditoría no sale la lectura masiva (`logWithin` propaga el error).
      // Estado y rol sí; el texto de búsqueda no, porque puede contener datos personales.
      await this.auditService.logWithin(
        {
          action: AuditAction.LIST_ACCESS,
          entityType: 'UserExport',
          entityId: 'N/A',
          userId: actorUserId,
          tenantId,
          schemaName,
          newValue: {
            totalServed: exported.length,
            totalAvailable: available,
            truncated: available > exported.length,
            statusFilter: params.status ?? null,
            roleFilter: params.role ?? null,
            searchApplied: Boolean(normalizedSearch),
            securityFieldsServed: withSecurity,
          },
        },
        qr.manager,
      );
      return { users: exported, total: available };
    });

    const profileNames = withSecurity
      ? await this.effectivePermissionsService.listAssignedProfileNamesByUser(
          users.map((user) => ({ id: user.id, role: user.role })),
        )
      : null;
    const truncated = total > users.length;

    return {
      data: users.map((user) => {
        // El CSV no usa `tenantId` ni `deletedAt` (D-3).
        const {
          tenantId: _tenantId,
          deletedAt: _deletedAt,
          ...row
        } = this.toDto(user, principalAdminUserId, withSecurity);
        return profileNames ? { ...row, companyRoles: profileNames.get(user.id) ?? [] } : row;
      }),
      meta: { total, exported: users.length, truncated, maxRows: USERS_EXPORT_MAX_ROWS },
    };
  }

  /**
   * Filtro SQL compartido por el listado y la exportación: excluye eliminados y
   * aplica estado, rol y búsqueda (`pg_trgm` + ILIKE, ADR-062). `search` llega
   * ya normalizado.
   */
  private async buildUserFilterSql(
    qr: QueryRunner,
    params: { status?: UserStatus; role?: UserRole; search: string },
  ): Promise<{ filterSql: string; filterParams: unknown[] }> {
    const filterClauses: string[] = ['deleted_at IS NULL'];
    const filterParams: unknown[] = [];

    if (params.status) {
      filterParams.push(params.status);
      filterClauses.push(`status = $${filterParams.length}`);
    }
    if (params.role) {
      filterParams.push(params.role);
      filterClauses.push(`role = $${filterParams.length}`);
    }

    if (params.search) {
      await qr.query(`SELECT set_config('pg_trgm.similarity_threshold', $1, true)`, [
        String(TRGM_SIMILARITY_THRESHOLD),
      ]);
      filterParams.push(params.search);
      const qIdx = filterParams.length;
      filterParams.push(`%${this.escapeLikePattern(params.search)}%`);
      const likeIdx = filterParams.length;

      filterClauses.push(`(
        email ILIKE $${likeIdx} ESCAPE '\\'
        OR coalesce(first_name, '') ILIKE $${likeIdx} ESCAPE '\\'
        OR coalesce(last_name, '') ILIKE $${likeIdx} ESCAPE '\\'
        OR coalesce(job_title, '') ILIKE $${likeIdx} ESCAPE '\\'
        OR email OPERATOR(public.%) $${qIdx}
        OR coalesce(first_name, '') OPERATOR(public.%) $${qIdx}
        OR coalesce(last_name, '') OPERATOR(public.%) $${qIdx}
        OR coalesce(job_title, '') OPERATOR(public.%) $${qIdx}
        OR (coalesce(first_name, '') || ' ' || coalesce(last_name, '')) OPERATOR(public.%) $${qIdx}
      )`);
    }

    return { filterSql: filterClauses.join(' AND '), filterParams };
  }

  /**
   * Lookup typeahead E-4 para pickers (atribución de usuarios, etc.).
   * Respuesta `{ data: { id, label, sublabel }[], total }` — máx. 20.
   * Label: nombre completo o email (precedente portal `buildInternalUserLabel`).
   * Sublabel: email si hay nombre; sin PII extra (documento/teléfono fuera).
   */
  async searchForPicker(params: {
    q?: string | undefined;
    status?: UserStatus | undefined;
    limit?: number | undefined;
  }): Promise<PickerSearchResult> {
    const { schemaName } = TenantContext.getOrThrow();
    const limit = clampPickerSearchLimit(params.limit);
    const normalizedSearch = this.normalizeSearchValue(params.q ?? '');

    if (!normalizedSearch) {
      return { data: [], total: 0 };
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      await qr.query(`SELECT set_config('pg_trgm.similarity_threshold', $1, true)`, [
        String(TRGM_SIMILARITY_THRESHOLD),
      ]);

      const filterClauses: string[] = ['deleted_at IS NULL'];
      const filterParams: unknown[] = [];

      if (params.status) {
        filterParams.push(params.status);
        filterClauses.push(`status = $${filterParams.length}`);
      }

      filterParams.push(normalizedSearch);
      const qIdx = filterParams.length;
      filterParams.push(`%${this.escapeLikePattern(normalizedSearch)}%`);
      const likeIdx = filterParams.length;

      filterClauses.push(`(
        email ILIKE $${likeIdx} ESCAPE '\\'
        OR coalesce(first_name, '') ILIKE $${likeIdx} ESCAPE '\\'
        OR coalesce(last_name, '') ILIKE $${likeIdx} ESCAPE '\\'
        OR coalesce(job_title, '') ILIKE $${likeIdx} ESCAPE '\\'
        OR email OPERATOR(public.%) $${qIdx}
        OR coalesce(first_name, '') OPERATOR(public.%) $${qIdx}
        OR coalesce(last_name, '') OPERATOR(public.%) $${qIdx}
        OR coalesce(job_title, '') OPERATOR(public.%) $${qIdx}
        OR (coalesce(first_name, '') || ' ' || coalesce(last_name, '')) OPERATOR(public.%) $${qIdx}
      )`);

      const filterSql = filterClauses.join(' AND ');

      const countRows = (await qr.query(
        `SELECT COUNT(*)::int AS total FROM users WHERE ${filterSql}`,
        filterParams,
      )) as Array<{ total: number }>;
      const total = countRows[0]?.total ?? 0;

      const pageParams = [...filterParams, limit];
      const pageSql = `
        SELECT id, email, first_name, last_name, job_title
        FROM users
        WHERE ${filterSql}
        ORDER BY
          GREATEST(
            public.similarity(email, $${qIdx}),
            public.similarity(coalesce(first_name, ''), $${qIdx}),
            public.similarity(coalesce(last_name, ''), $${qIdx}),
            public.similarity(coalesce(first_name, '') || ' ' || coalesce(last_name, ''), $${qIdx})
          ) DESC,
          id ASC
        LIMIT $${pageParams.length}
      `;

      const rows = (await qr.query(pageSql, pageParams)) as Array<{
        id: string;
        email: string;
        first_name: string | null;
        last_name: string | null;
        job_title: string | null;
      }>;

      return {
        data: rows.map((row) => this.toPickerItem(row)),
        total,
      };
    });
  }

  private toPickerItem(row: {
    id: string;
    email: string;
    first_name: string | null;
    last_name: string | null;
    job_title?: string | null;
  }): { id: string; label: string; sublabel?: string | null } {
    const fullName = [row.first_name, row.last_name].filter(Boolean).join(' ').trim();
    if (fullName) {
      return { id: row.id, label: fullName, sublabel: row.email };
    }
    return {
      id: row.id,
      label: row.email,
      sublabel: row.job_title?.trim() || null,
    };
  }

  /**
   * Obtiene un usuario del tenant por UUID.
   * Lanza NotFoundException si no existe o fue eliminado (soft delete).
   * Cuando se proveen actorUserId/actorRole (ruta HTTP), aplica autorizacion de
   * negocio (H-08, D-1): `users.read` o `users.data.manage`, o el propio usuario; la plataforma
   * lee todo. Sin `users.security.read` la ficha sale sin campos de seguridad (D-3). Callers
   * internos del modulith pueden omitir el lector.
   */
  async findOne(id: string, reader: UsersReader): Promise<UserResponseDto>;
  async findOne(id: string): Promise<FullUserDto>;
  async findOne(id: string, reader?: UsersReader): Promise<UserResponseDto> {
    if (reader) this.assertCanReadUser(id, reader);
    return this.findUserDtoById(id, reader);
  }

  /**
   * Resuelve etiquetas legibles (nombre completo o email) para un lote de IDs
   * de usuario del tenant. Llamada interna del modulith (MOD11 F1,
   * `responsibleLabel` en `TasksService.list()`): una sola query por página,
   * no por fila.
   *
   * - Solo acepta UUIDs: `responsible_ref_id` es varchar(160) y puede traer
   *   valores legacy no-UUID; filtrarlos evita `invalid input syntax for uuid`.
   * - Sin actor (caller interno del tenant ya autenticado). No expone PII de
   *   suscriptor: nombre o email del usuario interno (finalidad ADR-067
   *   declarada en spec §4.7.4).
   * - IDs sin usuario (eliminados por soft-delete o inexistentes) quedan
   *   ausentes del mapa; el caller proyecta null.
   */
  async findDisplayLabelsByIds(ids: string[]): Promise<Map<string, string>> {
    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const distinct = [...new Set(ids.filter((id) => uuidPattern.test(id)))];
    if (distinct.length === 0) {
      return new Map();
    }
    const { schemaName } = TenantContext.getOrThrow();
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const users = await qr.manager.find(User, {
        where: { id: In(distinct) },
        select: ['id', 'firstName', 'lastName', 'email'],
      });
      const labels = new Map<string, string>();
      for (const user of users) {
        const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
        labels.set(user.id, fullName || user.email);
      }
      return labels;
    });
  }

  /**
   * Como `findDisplayLabelsByIds`, pero solo nombre y apellido (MOD11, C8-1): sin nombre, la
   * cuenta queda fuera del mapa; nunca el correo. Las eliminadas tampoco salen.
   */
  async findDisplayNamesByIds(ids: string[]): Promise<Map<string, string>> {
    const distinct = [...new Set(ids.filter((id) => isUUID(id)))];
    if (distinct.length === 0) {
      return new Map();
    }
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const users = await runInTenantSchema(this.dataSource, schemaName, (qr) =>
      qr.manager.find(User, {
        where: { id: In(distinct), tenantId },
        select: ['id', 'firstName', 'lastName'],
      }),
    );
    const names = new Map<string, string>();
    for (const user of users) {
      const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
      if (name) names.set(user.id, name);
    }
    return names;
  }

  /**
   * Estado, rol y baja de una cuenta, leídos con el `manager` del llamante: no abre otra conexión.
   * Para módulos que validan a una persona dentro de su propia transacción (agenda de WFM).
   */
  async findAccountStateWithManager(
    manager: EntityManager,
    id: string,
  ): Promise<Pick<User, 'status' | 'role' | 'deletedAt'> | null> {
    return manager.findOne(User, {
      where: { id },
      select: ['id', 'status', 'role', 'deletedAt'],
    });
  }

  /**
   * Crea un usuario en el tenant.
   *
   * - El email se almacena en texto plano y se indexa por unique + emailHash derivado.
   * - Si no se provee password, se genera uno temporal y se activa passwordResetRequired.
   * - Lanza ConflictException si ya existe un usuario con ese email en el tenant.
   * - Idempotente por Idempotency-Key (Redis): mismo key + mismo payload no duplica;
   *   el password temporal solo se devuelve en la primera respuesta (no se cachea).
   * - `options.initialStatus` (solo creación masiva, spec 2026-11-28 §2.2): con
   *   `INACTIVE` la cuenta nace inactiva, fuera del despacho salvo que el DTO lo
   *   pida, y sin contraseña temporal en la respuesta (§2.6).
   */
  async create(
    dto: CreateUserDto,
    actorUserId: string,
    ipAddress: string = 'unknown',
    idempotencyKey?: string,
    options: CreateUserOptions = {},
  ): Promise<UserResponseDto & { temporaryPassword?: string }> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const initialStatus = options.initialStatus ?? UserStatus.PENDING_VERIFICATION;

    // Frontera de roles: ningun rol de plataforma puede entrar por aqui (H-01).
    this.assertTenantAssignableRole(dto.role);

    const fingerprint = this.fingerprintPayload({
      email: dto.email.toLowerCase().trim(),
      role: dto.role,
      firstName: dto.firstName ?? null,
      lastName: dto.lastName ?? null,
      phone: dto.phone ?? null,
      jobTitle: dto.jobTitle ?? null,
      documentType: dto.documentType ?? null,
      documentNumber: dto.documentNumber ?? null,
      mfaRequired: dto.mfaRequired ?? null,
      isOperationalResource: dto.isOperationalResource ?? null,
      hasPassword: Boolean(dto.password),
      // Solo cuando no es el estado de siempre: así la huella de un alta normal no cambia y
      // un reintento que cruce el despliegue sigue reconociendo su clave.
      ...(initialStatus === UserStatus.INACTIVE ? { initialStatus } : {}),
    });

    let cacheKey: string | null = null;
    if (idempotencyKey?.trim()) {
      const lookup = await this.readIdempotencyRecord('create', idempotencyKey);
      cacheKey = lookup.cacheKey;
      if (lookup.record) {
        this.assertSameIdempotencyFingerprint(lookup.record, fingerprint);
        if (lookup.record.userId) {
          // Reintento: misma clave, mismo payload — devolver el usuario ya creado.
          return this.findUserDtoById(lookup.record.userId, options.reader);
        }
      }
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      if (dto.role === UserRole.ADMIN) {
        await assertMayWriteAdminCategory(qr.manager, tenantId, actorUserId, options.actorType);
      }
      const emailHash = hashEmail(dto.email);

      const normalizedEmail = dto.email.toLowerCase().trim();
      const existing = await qr.manager.findOne(User, {
        where: { email: normalizedEmail },
        withDeleted: true,
      });
      if (existing && !existing.deletedAt) {
        // Usuario activo con ese email — conflicto real
        throw new ConflictException('Ya existe un usuario con ese email en esta empresa.');
      }

      // Generar o usar el password provisto
      let temporaryPassword: string | undefined;
      let passwordHash: string;

      if (dto.password) {
        passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
      } else {
        temporaryPassword = crypto.randomBytes(TEMP_PASSWORD_BYTES).toString('hex');
        passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_ROUNDS);
      }

      let user: User;
      const isOperationalResource =
        dto.isOperationalResource ??
        // Spec 2026-11-28 §2.2: una cuenta inactiva no entra al despacho salvo que la fila lo pida,
        // igual que la importación de UISP (users-migration-provisioning.adapter.ts).
        (initialStatus === UserStatus.INACTIVE
          ? false
          : this.getDefaultOperationalResource(dto.role));

      // Fuente unica del estado inicial — comun a alta nueva y a resurreccion (H-04).
      const initialState = this.buildInitialUserState({
        dto,
        normalizedEmail,
        emailHash,
        passwordHash,
        tenantId,
        isOperationalResource,
        initialStatus,
      });

      if (existing?.deletedAt) {
        /**
         * El usuario fue eliminado (soft delete) pero el email_hmac tiene unique constraint
         * a nivel de columna PostgreSQL — no se puede insertar una fila nueva con el mismo hash.
         * Solución: restaurar el registro eliminado y reinicializar todos sus campos con los
         * nuevos datos, como si fuera un usuario completamente nuevo.
         */
        await qr.manager.restore(User, { id: existing.id });
        Object.assign(existing, initialState);
        /**
         * CRÍTICO: limpiar deletedAt en el objeto en memoria ANTES de save().
         * restore() limpia deleted_at en la BD, pero el objeto TypeScript todavía
         * tiene deletedAt = Date. Si se omite esta línea, save() re-escribe el valor
         * antiguo a la BD y el usuario queda soft-deleted inmediatamente otra vez.
         */
        existing.deletedAt = null;
        await qr.manager.save(User, existing);
        user = existing;
      } else {
        // Usuario nuevo — insertar registro fresco
        user = qr.manager.create(User, initialState);
        await qr.manager.save(User, user);
      }

      // RF-ACC-26: la plantilla «Acceso estándar {Categoría}» nace con el usuario.
      const standardTemplateId = await this.accessControlService.assignStandardTemplateWithin(
        qr.manager,
        tenantId,
        user.id,
        user.role,
      );

      // Audit trail — actor real (H-02); sin PII en newValue.
      await this.auditUserWrite(
        {
          action: AuditAction.CREATE,
          entityType: 'User',
          entityId: user.id,
          userId: actorUserId,
          newValue: {
            role: user.role,
            status: user.status,
            tenantId: user.tenantId,
            isOperationalResource: user.isOperationalResource,
            standardTemplateId,
            actorType: options.actorType ?? 'tenant',
          },
          ipAddress: ipAddress || null,
        },
        options.actorType,
      );

      if (cacheKey) {
        await this.writeIdempotencyRecord(cacheKey, {
          fingerprint,
          userId: user.id,
        });
      }

      const dto_result = this.toDto(user, undefined, this.canReadSecurity(options.reader));
      this.fireAndForget(
        this.searchQueueService.enqueueUserUpsert(user.tenantId, user.id),
        'cola de busqueda upsert usuario',
      );
      // Spec 2026-11-28 §2.6: una cuenta inactiva no expone contraseña; se activa con
      // «Restablecer contraseña».
      return temporaryPassword && initialStatus !== UserStatus.INACTIVE
        ? { ...dto_result, temporaryPassword }
        : dto_result;
    });
  }

  /**
   * Encola alta masiva de usuarios (D-3=A / H-06).
   *
   * Devuelve de inmediato el identificador de trabajo. El worker procesa con
   * tenant explícito en el payload (ALS no propaga). Las contraseñas temporales
   * solo se entregan vía `claimBulkJobResult` (one-time).
   */
  async bulkCreate(
    users: BulkCreateUserItem[],
    actor: { sub: string; role: string; type?: UserWriteActorType },
    ipAddress: string = 'unknown',
    idempotencyKey?: string,
  ): Promise<UsersBulkCreateAcceptedResponse> {
    const actorUserId = actor.sub;
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException('El header Idempotency-Key es obligatorio.');
    }

    // Spec 2026-11-28 §3.2: asignar roles de empresa exige lo mismo que
    // PUT /access-control/users/:userId/profiles (rol ADMIN del tenant y
    // ACCESS_ASSIGNMENTS_MANAGE). Se decide antes de encolar nada; sin filas
    // con roles no se consultan permisos.
    if (users.some((u) => (u.accessProfileIds?.length ?? 0) > 0)) {
      const permitido =
        actor.type !== 'platform' &&
        actor.role === UserRole.ADMIN &&
        (await this.effectivePermissionsService.getEffectivePermissionsForUser(actor.sub)).includes(
          AccessPermissionKey.ACCESS_ASSIGNMENTS_MANAGE,
        );
      if (!permitido) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'No tienes autorización para asignar roles de empresa.',
        });
      }
    }

    const { schemaName, tenantId, tenantSlug } = TenantContext.getOrThrow();
    const key = idempotencyKey.trim();
    const fingerprint = this.fingerprintPayload({
      users: users.map((u) => ({
        email: u.email.toLowerCase().trim(),
        role: u.role,
        firstName: u.firstName ?? null,
        lastName: u.lastName ?? null,
        phone: u.phone ?? null,
        jobTitle: u.jobTitle ?? null,
        documentType: u.documentType ?? null,
        documentNumber: u.documentNumber ?? null,
        isOperationalResource: u.isOperationalResource ?? null,
        // Los campos de spec 2026-11-28 solo entran cuando vienen: un lote que no
        // los trae conserva la huella previa y su reintento no choca tras un despliegue.
        ...(u.status !== undefined ? { status: u.status } : {}),
        ...(u.accessProfileIds !== undefined
          ? { accessProfileIds: [...u.accessProfileIds].sort() }
          : {}),
      })),
    });

    const lookup = await this.readIdempotencyRecord('bulk-create', key);
    if (lookup.record) {
      this.assertSameIdempotencyFingerprint(lookup.record, fingerprint);
      if (lookup.record.jobId) {
        const existing = await this.usersBulkCreateQueue.getJob(lookup.record.jobId);
        if (existing) {
          // La clave es de la empresa: otro usuario que la repite no recibe el job ajeno ni su estado.
          if (existing.data.payload?.actorUserId !== actorUserId) {
            throw new ConflictException(IDEMPOTENCY_KEY_REUSED_MESSAGE);
          }
          const state = await existing.getState();
          return {
            jobId: lookup.record.jobId,
            status: this.mapAcceptedJobStatus(state),
          };
        }
      }
    }

    const payload: UsersBulkCreateJobPayload = {
      tenantId,
      schemaName,
      tenantSlug: tenantSlug ?? schemaName.replace(/^tenant_/, ''),
      actorUserId,
      // RF-ACC-25: viaja el tipo del actor; su categoría se vuelve a comprobar al procesar.
      actorType: actor.type ?? 'tenant',
      ipAddress: ipAddress || 'unknown',
      idempotencyKey: key,
      users: users.map((u) => {
        const item: UsersBulkCreateJobPayload['users'][number] = {
          email: u.email,
          role: u.role,
        };
        if (u.firstName !== undefined) item.firstName = u.firstName;
        if (u.lastName !== undefined) item.lastName = u.lastName;
        if (u.phone !== undefined) item.phone = u.phone;
        if (u.jobTitle !== undefined) item.jobTitle = u.jobTitle;
        if (u.documentType !== undefined) item.documentType = u.documentType;
        if (u.documentNumber !== undefined) item.documentNumber = u.documentNumber;
        if (u.isOperationalResource !== undefined) {
          item.isOperationalResource = u.isOperationalResource;
        }
        if (u.status !== undefined) item.status = u.status;
        if (u.accessProfileIds !== undefined) item.accessProfileIds = [...u.accessProfileIds];
        return item;
      }),
    };

    // SEC-1: el payload completo viaja firmado; sin clave válida el lote no se encola.
    const job = await this.usersBulkCreateQueue.add(
      USERS_BULK_CREATE_JOB,
      signUsersBulkCreateJob(payload, this.configService),
      {
        jobId: `users-bulk-${tenantId}-${key}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: BULK_RESULT_TTL_SECONDS },
        // Fuera de las familias de B(b), a propósito: el resultado lleva datos de los usuarios
        // creados y debe expirar en 24 h; un fallido no se conserva más que el resultado.
        removeOnFail: { age: BULK_RESULT_TTL_SECONDS },
      },
    );

    const jobId = String(job.id);
    // Con el rastro ya expirado, BullMQ no duplica el jobId y `add` devuelve los datos de quien
    // llama, no los guardados: el dueño real se relee de la cola.
    const stored = await this.usersBulkCreateQueue.getJob(jobId);
    if (stored && stored.data.payload?.actorUserId !== actorUserId) {
      throw new ConflictException(IDEMPOTENCY_KEY_REUSED_MESSAGE);
    }
    await this.writeIdempotencyRecord(lookup.cacheKey, { fingerprint, jobId });

    return { jobId, status: 'queued' };
  }

  /**
   * Estado del job de bulk sin secretos (UX: progreso / resumen).
   */
  async getBulkJobStatus(
    jobId: string,
    requesterUserId: string,
    requester: BulkJobRequester = {},
  ): Promise<UsersBulkJobStatusResponse> {
    const { tenantId } = TenantContext.getOrThrow();
    const job = await this.findOwnBulkJob(jobId, tenantId, requesterUserId, requester, 'STATUS');

    const state = await job.getState();
    const store = await this.readBulkResultStore(tenantId, jobId);

    let status: UsersBulkJobStatusResponse['status'] = 'unknown';
    if (state === 'completed') status = 'completed';
    else if (state === 'failed') status = 'failed';
    else if (state === 'active') status = 'active';
    else if (state === 'waiting' || state === 'delayed') status = 'queued';

    // La marca atomica es la autoridad: sobrevive a una reescritura del store
    // (p. ej. un reintento del job), que antes des-reclamaba credenciales ya
    // entregadas al devolver el flag a `false`.
    const reclamado =
      (store?.credentialsClaimed ?? false) ||
      (await this.isBulkCredentialsClaimed(tenantId, jobId));

    const response: UsersBulkJobStatusResponse = {
      jobId,
      status,
      summary: store?.summary ?? null,
      failed: store?.failed ?? [],
      credentialsClaimed: reclamado,
    };
    if (state === 'failed') {
      response.errorMessage = 'Error en la importación';
    }
    return response;
  }

  /**
   * Reclama el resultado one-time con contraseñas temporales (UX §2).
   * Una sola revelación; reintentos posteriores omiten `temporaryPassword`.
   */
  async claimBulkJobResult(
    jobId: string,
    requesterUserId: string,
    requester: BulkJobRequester = {},
  ): Promise<UsersBulkJobResultResponse> {
    const { tenantId } = TenantContext.getOrThrow();
    const job = await this.findOwnBulkJob(jobId, tenantId, requesterUserId, requester, 'CLAIM');

    const state = await job.getState();
    if (state !== 'completed') {
      throw new BadRequestException('La importación aún no ha terminado.');
    }

    const store = await this.readBulkResultStore(tenantId, jobId);
    if (!store) {
      throw new NotFoundException('Resultado de importación no disponible.');
    }

    // D-1: quien revela lo decide `SET NX`, no el flag del store. El
    // read-modify-write anterior dejaba pasar dos peticiones concurrentes —
    // ambas leian `credentialsClaimed: false` y ambas devolvian los secretos.
    const revelar = await this.tryMarkBulkCredentialsClaimed(tenantId, jobId);

    // El handler lleva @SkipAudit porque su respuesta trae contraseñas y correos: aquí se
    // registra el reclamo solo con conteos. Mejor esfuerzo, como el interceptor: tras el
    // `SET NX` un fallo de auditoría no puede hacer perder las credenciales.
    await this.auditUserWrite(
      {
        action: AuditAction.RECORD_ACCESS,
        entityType: 'UserBulkImportCredentials',
        entityId: bulkJobAuditEntityId(jobId),
        userId: requesterUserId,
        tenantId,
        ipAddress: requester.ipAddress ?? null,
        newValue: {
          credentialsDelivered: revelar
            ? store.succeeded.filter((fila) => Boolean(fila.temporaryPassword)).length
            : 0,
          alreadyClaimed: !revelar,
          succeeded: store.summary.succeeded,
          failed: store.summary.failed,
        },
      },
      requester.actorType,
    );

    if (!revelar) {
      return {
        jobId,
        status: 'completed',
        summary: store.summary,
        succeeded: store.succeeded.map(({ temporaryPassword: _tp, ...rest }) => rest),
        failed: store.failed,
        credentialsClaimed: true,
      };
    }

    store.credentialsClaimed = true;
    await this.writeBulkResultStore(tenantId, jobId, store);

    return {
      jobId,
      status: 'completed',
      summary: store.summary,
      succeeded: store.succeeded,
      failed: store.failed,
      credentialsClaimed: true,
    };
  }

  /**
   * Job del lote solo si es de este tenant y lo lanzó quien consulta. Lo ajeno responde
   * igual que lo inexistente (sin oráculo); un job sin `actorUserId` tampoco se entrega.
   */
  private async findOwnBulkJob(
    jobId: string,
    tenantId: string,
    requesterUserId: string,
    requester: BulkJobRequester,
    operation: 'STATUS' | 'CLAIM',
  ) {
    const job = await this.usersBulkCreateQueue.getJob(jobId);
    const payload = job?.data.payload;
    if (
      !job ||
      !payload?.actorUserId ||
      payload.tenantId !== tenantId ||
      payload.actorUserId !== requesterUserId
    ) {
      // Patrón SR-03: el rechazo se audita y responde lo mismo que lo inexistente. Un solo
      // `outcome` para ajeno e inexistente: quien lee la auditoría tampoco distingue cuál fue.
      await this.auditUserWrite(
        {
          action: AuditAction.RECORD_ACCESS,
          entityType: 'UserBulkImportCredentials',
          entityId: bulkJobAuditEntityId(jobId),
          userId: requesterUserId,
          tenantId,
          ipAddress: requester.ipAddress ?? null,
          newValue: { operation, outcome: 'DENIED' },
        },
        requester.actorType,
      );
      throw new NotFoundException('Importación no encontrada.');
    }
    return job;
  }

  /**
   * Ejecuta el lote (invocado por el worker con tenant explícito).
   * `createdAt` se lee del registro persistido.
   */
  async executeBulkCreateJob(payload: UsersBulkCreateJobPayload, jobId: string): Promise<void> {
    // D-5: unico camino de escritura del modulo que no pasa por TenantMiddleware,
    // asi que valida por si mismo el contexto que recibe ANTES de tocar nada.
    const contexto = await this.resolveBulkJobContext(payload);
    if (!contexto) {
      await this.writeBulkResultStore(payload.tenantId, jobId, {
        summary: { total: payload.users.length, succeeded: 0, failed: payload.users.length },
        succeeded: [],
        failed: payload.users.map((item, index) => ({
          rowIndex: index + 1,
          email: item.email,
          // Motivo generico a proposito: el detalle del schema no viaja al cliente.
          reason: 'No fue posible validar el contexto del tenant para esta importacion.',
        })),
        credentialsClaimed: false,
      });
      return;
    }

    // D-2: el reintento parte del resultado del intento anterior — las filas ya
    // creadas se reconocen por idempotencia y conservan su contrasena temporal,
    // que no es recuperable de la base (solo se persiste el hash).
    const previo = await this.readBulkResultStore(payload.tenantId, jobId);
    const passwordsPrevias = new Map(
      (previo?.succeeded ?? [])
        .filter((fila) => Boolean(fila.temporaryPassword))
        .map((fila) => [fila.email, fila.temporaryPassword]),
    );

    return TenantContext.run(contexto, async () => {
      {
        const succeeded: UsersBulkCreateSucceededItem[] = [];
        const failed: UsersBulkCreateFailedItem[] = [];

        for (let i = 0; i < payload.users.length; i++) {
          const item = payload.users[i]!;
          const rowIndex = i + 1;

          try {
            const dto = new CreateUserDto();
            dto.email = item.email;
            dto.role = item.role as UserRole;
            if (item.firstName !== undefined) dto.firstName = item.firstName;
            if (item.lastName !== undefined) dto.lastName = item.lastName;
            if (item.phone !== undefined) dto.phone = item.phone;
            if (item.jobTitle !== undefined) dto.jobTitle = item.jobTitle;
            if (item.documentType !== undefined) {
              dto.documentType = item.documentType as DocumentType;
            }
            if (item.documentNumber !== undefined) dto.documentNumber = item.documentNumber;
            if (item.isOperationalResource !== undefined) {
              dto.isOperationalResource = item.isOperationalResource;
            }

            // Spec 2026-11-28 §2.2: la fila puede nacer inactiva; ausente = pendiente.
            const initialStatus =
              item.status === 'INACTIVE' ? UserStatus.INACTIVE : UserStatus.PENDING_VERIFICATION;

            const result = await this.create(
              dto,
              payload.actorUserId,
              payload.ipAddress,
              // D-2: idempotencia POR FILA. Sin ella, un reintento reportaba como
              // duplicadas las filas que el intento anterior si creo — y sus
              // contrasenas temporales quedaban irrecuperables.
              this.buildBulkRowIdempotencyKey(payload.idempotencyKey, rowIndex),
              { initialStatus, actorType: payload.actorType ?? 'tenant' },
            );

            // §3.3: en un replay `create` devuelve el usuario ya creado (con su id) y la
            // asignacion se repite; replaceUserProfiles reemplaza el conjunto, no duplica.
            const warning = await this.assignBulkRowProfiles(
              result.id,
              item,
              payload,
              jobId,
              rowIndex,
            );

            // §2.6: una cuenta inactiva nunca expone contrasena, tampoco la de un intento
            // previo. En un replay idempotente `create` no reemite contrasena: se arrastra
            // la del intento previo.
            const temporaryPassword =
              initialStatus === UserStatus.INACTIVE
                ? undefined
                : (result.temporaryPassword ?? passwordsPrevias.get(item.email) ?? '');

            succeeded.push({
              email: item.email,
              firstName: item.firstName ?? null,
              lastName: item.lastName ?? null,
              role: item.role,
              status: initialStatus === UserStatus.INACTIVE ? 'INACTIVE' : 'PENDING_VERIFICATION',
              ...(temporaryPassword !== undefined ? { temporaryPassword } : {}),
              ...(warning ? { warning } : {}),
              createdAt:
                result.createdAt instanceof Date
                  ? result.createdAt.toISOString()
                  : String(result.createdAt),
            });
          } catch (error: unknown) {
            const code = this.businessErrorCode(error);
            failed.push({
              rowIndex,
              email: item.email,
              reason: this.describeBulkRowFailure(error),
              ...(code ? { code } : {}),
            });
          }
        }

        const store: BulkResultStore = {
          summary: {
            total: payload.users.length,
            succeeded: succeeded.length,
            failed: failed.length,
          },
          succeeded,
          failed,
          // Un reintento reescribe el store; no puede des-reclamar credenciales
          // que ya se entregaron.
          credentialsClaimed: previo?.credentialsClaimed ?? false,
        };

        await this.writeBulkResultStore(payload.tenantId, jobId, store);
      }
    });
  }

  /**
   * Actualiza status y/o rol del usuario.
   * Registra oldValue/newValue en el audit trail.
   * Idempotente por Idempotency-Key cuando se provee.
   */
  async update(
    id: string,
    dto: UpdateUserDto,
    actorUserId: string,
    actorRole: string,
    idempotencyKey?: string,
    actorType?: UserWriteActorType,
    reader?: UsersReader,
  ): Promise<UserResponseDto> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();

    // Frontera de roles: la escalada empezaba en un PATCH con role SYSTEM_ADMIN (H-01).
    if (dto.role !== undefined) {
      this.assertTenantAssignableRole(dto.role);
    }

    const fingerprint = this.fingerprintPayload({ id, ...dto });
    let cacheKey: string | null = null;
    if (idempotencyKey?.trim()) {
      const lookup = await this.readIdempotencyRecord('update', idempotencyKey);
      cacheKey = lookup.cacheKey;
      if (lookup.record) {
        this.assertSameIdempotencyFingerprint(lookup.record, fingerprint);
        if (lookup.record.userId) {
          return this.findUserDtoById(lookup.record.userId, reader);
        }
      }
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // SEC7-04: mismo orden que la recuperación del administrador (bloqueo por empresa y luego
      // la fila); al revés, un cambio de rol o estado y la recuperación se bloquearían entre sí.
      if (dto.role !== undefined || dto.status !== undefined) {
        await this.accessControlService.lockAdminGovernanceWithin(qr.manager, tenantId);
      }
      const user = await qr.manager.findOne(User, {
        where: { id },
        // `save` reescribe lo leído: sin bloqueo restauraría una contraseña cambiada en paralelo.
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) throw new NotFoundException(`Usuario ${id} no encontrado.`);

      // D-1: editar a otro exige `users.manage` (o plataforma); sin ella, solo la propia fila.
      // atajo: sin lector (llamador interno) rige la categoría ADMIN del actor; la plataforma se
      // reconoce por el tipo del token (SR-4), no por la cadena del rol.
      const mayEditOthers = reader
        ? readerHas(reader, AccessPermissionKey.USERS_MANAGE)
        : actorType === 'platform' || actorRole === UserRole.ADMIN;
      if (!mayEditOthers && actorUserId !== id) {
        throw new ForbiddenException('No tienes permisos para actualizar este usuario.');
      }

      // E-01: ADMIN peer barrier — mismo modelo que remove().
      // R-01: exime self-edit (un ADMIN sí puede editar su propia fila). La plataforma no es esa
      // fila: tampoco tiene salto (P-5 opción A, ola 7).
      if (user.id !== actorUserId && user.role === UserRole.ADMIN) {
        throw new ForbiddenException('No es posible modificar a otro administrador de la empresa.');
      }

      // E-01: barrera del principal solo ante cambio real de status/role
      // (el FE suele reenviar role+status aunque no cambien).
      const principalAdminUserId = await this.tenantService.getPrincipalAdminUserId(user.tenantId);
      const isPrincipal = principalAdminUserId !== null && principalAdminUserId === user.id;
      if (isPrincipal) {
        const roleChanging = dto.role !== undefined && dto.role !== user.role;
        const statusChanging = dto.status !== undefined && dto.status !== user.status;
        if (roleChanging || statusChanging) {
          throw new ConflictException(
            'No es posible modificar al administrador principal de la empresa. ' +
              'Designa primero a otro administrador principal.',
          );
        }
      }

      const previousRole = user.role;
      const roleChanging = dto.role !== undefined && dto.role !== previousRole;
      const statusChanging = dto.status !== undefined && dto.status !== user.status;
      const actor = { id: actorUserId, type: actorType ?? ('tenant' as const) };
      if (roleChanging) {
        assertNotOwnCategoryChange(actorUserId, id);
        if (dto.role === UserRole.ADMIN) {
          await assertMayWriteAdminCategory(qr.manager, tenantId, actorUserId, actorType);
        }
      }
      // RF-ACC-27: reactivar a quien tiene más permisos que el actor es escalada.
      if (statusChanging && dto.status === UserStatus.ACTIVE) {
        await this.accessControlService.assertTargetWithinActor(qr.manager, tenantId, actor, id);
      }
      // RF-ACC-28: el último administrador activo no se degrada ni se desactiva, para cualquier actor.
      if (roleChanging || statusChanging) {
        await this.accessControlService.assertAdminRemainsWithin(qr.manager, tenantId, {
          userId: id,
          ...(dto.role !== undefined ? { nextRole: dto.role } : {}),
          ...(dto.status !== undefined ? { nextStatus: dto.status } : {}),
        });
      }
      const keysBefore = roleChanging
        ? await this.accessControlService.effectiveByUser(qr.manager, tenantId, [id])
        : null;

      const oldValue = {
        status: user.status,
        role: user.role,
        isOperationalResource: user.isOperationalResource,
        mfaRequired: user.mfaRequired,
      };
      const before = { ...user };
      // SEC-02: pasa a exigirse MFA a quien no lo tiene configurado.
      const mfaNowRequired = dto.mfaRequired === true && !user.mfaRequired && !user.mfaEnabled;

      if (dto.status !== undefined) user.status = dto.status;
      if (dto.role !== undefined) user.role = dto.role;
      // Perfil personal — texto plano, manteniendo compatibilidad de lectura legacy.
      if (dto.firstName !== undefined) user.firstName = dto.firstName?.trim() ?? null;
      if (dto.lastName !== undefined) user.lastName = dto.lastName?.trim() ?? null;
      if (dto.phone !== undefined) user.phone = dto.phone ?? null;
      if (dto.jobTitle !== undefined) user.jobTitle = dto.jobTitle ?? null;
      if (dto.documentType !== undefined) user.documentType = dto.documentType ?? null;
      if (dto.documentNumber !== undefined)
        user.documentNumber = dto.documentNumber?.trim() ?? null;
      if (dto.avatarUrl !== undefined) user.avatarUrl = dto.avatarUrl ?? null;
      if (dto.mfaRequired !== undefined) user.mfaRequired = dto.mfaRequired;
      if (dto.isOperationalResource !== undefined)
        user.isOperationalResource = dto.isOperationalResource;

      await qr.manager.save(User, user);
      // SEC7A1-01: el cambio de categoría o de estado no espera a que venza el access token.
      if (roleChanging || statusChanging) {
        await this.markSessionsRevoked(tenantId, id);
      }
      // SEC-02 (DA-MOD02-03): su sesión abierta no sigue sin MFA; el próximo login lo inscribe.
      if (mfaNowRequired) {
        await revokeUserSessionsWithin(qr.manager, this.redis, {
          tenantId,
          userId: id,
          reason: 'ADMIN',
          accessTokenTtlSeconds: this.accessTokenTtlSeconds(),
        });
      }

      // RF-ACC-26: al cambiar de categoría se sustituye la plantilla estándar en esta misma
      // transacción y se conservan los roles de empresa propios; la auditoría lleva el delta.
      let categoryChange: Record<string, unknown> = {};
      if (roleChanging && keysBefore) {
        // B6-1: una categoría externa no conserva roles de empresa (RF-ACC-22); una interna
        // sustituye solo su plantilla estándar.
        const template = isInternalUserRole(user.role)
          ? await this.accessControlService.replaceStandardTemplateWithin(
              qr.manager,
              tenantId,
              id,
              previousRole,
              user.role,
            )
          : {
              deactivatedProfileIds: await this.accessControlService.deactivateUserProfilesWithin(
                qr.manager,
                tenantId,
                id,
              ),
            };
        const keysAfter = await this.accessControlService.effectiveByUser(qr.manager, tenantId, [
          id,
        ]);
        categoryChange = {
          standardTemplate: template,
          permissionDelta: this.accessControlService.permissionDelta(keysBefore, keysAfter),
          actorType: actor.type,
        };
      }

      await this.auditUserWrite(
        {
          action: AuditAction.UPDATE,
          entityType: 'User',
          entityId: id,
          userId: actorUserId,
          oldValue,
          changedFields: changedFieldsBetween(before, user),
          newValue: {
            status: user.status,
            role: user.role,
            isOperationalResource: user.isOperationalResource,
            mfaRequired: user.mfaRequired,
            ...categoryChange,
          },
        },
        actorType,
      );

      if (cacheKey) {
        await this.writeIdempotencyRecord(cacheKey, { fingerprint, userId: user.id });
      }

      this.fireAndForget(
        this.searchQueueService.enqueueUserUpsert(user.tenantId, user.id),
        'cola de busqueda upsert usuario',
      );
      // Conservar isPrincipalAdmin en la respuesta de escritura (misma semántica que findOne).
      return this.toDto(user, principalAdminUserId, this.canReadSecurity(reader));
    }).then(async (result) => {
      // Tras el commit (RF-ACC-26): si Redis falla, el servicio avisa y reintenta; no deshace.
      if (dto.role !== undefined || dto.status !== undefined) {
        await this.effectivePermissionsService.invalidateUserPermissions(tenantId, id);
      }
      return result;
    });
  }

  /**
   * `PATCH /users/:id/profile` (ADR-120 D-2): corrige los datos de la persona con
   * `users.data.manage`, sin tocar categoría, estado ni seguridad.
   *
   * - El destino se autoriza dentro de la transacción y ANTES de leer la repetición idempotente
   *   (SR7-03): no puede ser otro ADMIN (E-01) y sus permisos efectivos son un subconjunto de
   *   los del actor (D3.5, `assertTargetWithinActor`). Corregir la propia ficha no se bloquea.
   * - La clave de idempotencia se ata al actor: otro usuario no la reutiliza.
   * - La auditoría registra los nombres de los campos cambiados, nunca sus valores (PII).
   */
  async updateProfileData(
    id: string,
    data: UserProfileData,
    actor: { id: string; type: 'tenant' | 'platform' },
    reader: UsersReader,
    idempotencyKey: string,
  ): Promise<UserResponseDto> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const fingerprint = this.fingerprintPayload({ actor: actor.id, id, ...data });
    const lookup = await this.readIdempotencyRecord(`profile:${actor.id}`, idempotencyKey);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const user = await qr.manager.findOne(User, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) throw new NotFoundException(`Usuario ${id} no encontrado.`);

      if (isPlatformOnlyRole(user.role) && actor.type !== 'platform') {
        throw new ForbiddenException(
          'No tienes permisos para administrar a un usuario con rol de plataforma.',
        );
      }
      if (user.id !== actor.id && user.role === UserRole.ADMIN) {
        throw new ForbiddenException('No es posible modificar a otro administrador de la empresa.');
      }
      await this.accessControlService.assertTargetWithinActor(qr.manager, tenantId, actor, id);

      const principalAdminUserId = await this.tenantService.getPrincipalAdminUserId(user.tenantId);
      const withSecurity = this.canReadSecurity(reader);
      if (lookup.record) {
        this.assertSameIdempotencyFingerprint(lookup.record, fingerprint);
        return this.toDto(user, principalAdminUserId, withSecurity);
      }

      const changedFields: string[] = [];
      for (const field of USER_PROFILE_DATA_FIELDS) {
        const raw = data[field];
        if (raw === undefined) continue;
        const next = raw !== null && USER_PROFILE_TRIMMED_FIELDS.has(field) ? raw.trim() : raw;
        if ((user[field] ?? null) !== next) changedFields.push(field);
        Object.assign(user, { [field]: next });
      }
      await qr.manager.save(User, user);

      await this.auditUserWrite(
        {
          action: AuditAction.UPDATE,
          entityType: 'UserProfile',
          entityId: id,
          userId: actor.id,
          oldValue: null,
          newValue: { changedFields, actorType: actor.type },
          changedFields,
        },
        actor.type,
      );

      await this.writeIdempotencyRecord(lookup.cacheKey, { fingerprint, userId: id });
      this.fireAndForget(
        this.searchQueueService.enqueueUserUpsert(user.tenantId, user.id),
        'cola de busqueda upsert usuario',
      );
      return this.toDto(user, principalAdminUserId, withSecurity);
    });
  }

  /**
   * Cambia el email de acceso del propio usuario.
   *
   * P-02 (Ola 2): el cambio reapunta el canal de recuperacion, asi que lleva
   * tres controles — aviso no bloqueante a la direccion anterior (sin el email
   * nuevo ni PII adicional), `emailVerified = false` + re-verificacion del
   * email nuevo reutilizando el flujo existente, y decision de sincronizacion
   * del contacto de la empresa solo en el servidor.
   *
   * Acceso tras el cambio: NO queda condicionado a verificar (decision
   * documentada — degradaria el login por un cambio legitimo); la UI muestra
   * el estado no verificado via `emailVerified`.
   *
   * `syncCompanyContactEmail` del DTO esta deprecado y se ignora: el servidor
   * decide segun si el actor es el admin principal (RF-USR-04 del PRD v1.2).
   * El cliente no impone efectos sobre `public.tenants` ([CONSULTA C-2] a
   * AI-FE-PLATFORM para retirar el booleano).
   *
   * Ese contacto se escribe por otra conexion, asi que va tras el commit: con la
   * fila del usuario retenida, la contencion del administrador cierra un ciclo
   * que PostgreSQL no detecta. Si falla, el correo de acceso ya cambio: la
   * respuesta lo dice (`companyContactSync`) y queda un aviso en el log; lo que
   * si se escribio tiene su asiento `TenantProfile`.
   */
  async changeLoginEmail(
    id: string,
    dto: ChangeUserLoginEmailDto,
    actorUserId: string,
  ): Promise<ChangeLoginEmailResponseDto> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();

    // El intento fallido se confirma con la transacción; el rechazo se lanza después del commit.
    // Lanzarlo dentro desharía el contador y la cuenta no se bloquearía nunca.
    let failed: { failedLoginAttempts: number; lockedUntil: Date | null } | null = null;

    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const user = await qr.manager.findOne(User, {
        where: { id },
        // `save` reescribe lo leído: sin bloqueo restauraría una contraseña cambiada en paralelo.
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) {
        throw new NotFoundException(`Usuario ${id} no encontrado.`);
      }

      if (actorUserId !== id) {
        throw new ForbiddenException('No tienes permisos para cambiar este email de acceso.');
      }

      // P-09: contador de fallos por cuenta — el oraculo de `currentPassword`
      // comparte umbrales con el login (5 intentos / lockout 15 min).
      if (isAccountLocked(user)) {
        throw new UnauthorizedException(
          `Cuenta bloqueada temporalmente. Intenta en ${remainingLockoutMinutes(user)} minuto(s).`,
        );
      }

      const passwordValid = await bcrypt.compare(dto.currentPassword, user.passwordHash);
      if (!passwordValid) {
        failed = nextFailedAttemptUpdate(user);
        await qr.manager.update(User, user.id, failed);
        return null;
      }

      const normalizedEmail = dto.email.toLowerCase().trim();
      const previousEmailHash = user.emailHash;
      const nextEmailHash = hashEmail(normalizedEmail);
      const loginEmailChanged = nextEmailHash !== previousEmailHash;

      // Direccion anterior en memoria para el aviso — nunca se loguea ni persiste.
      const previousEmail = loginEmailChanged ? user.email : null;

      if (loginEmailChanged) {
        const existingUser = await qr.manager.findOne(User, {
          where: { email: normalizedEmail },
          withDeleted: false,
        });

        if (existingUser && existingUser.id !== user.id) {
          throw new ConflictException('Ya existe un usuario con ese email en esta empresa.');
        }

        user.email = normalizedEmail;
        user.emailHash = nextEmailHash;
        // El nuevo canal de recuperacion aun no esta verificado: se resetea y
        // se emite token para el flujo existente de re-verificacion.
        user.emailVerified = false;
        user.emailVerificationToken = crypto.randomBytes(32).toString('hex');
        user.failedLoginAttempts = 0;
        user.lockedUntil = null;
        await qr.manager.save(User, user);
      }

      // En la misma transaccion y antes de los avisos: sin asiento no hay cambio de correo.
      await this.auditService.logWithin(
        {
          action: AuditAction.UPDATE,
          entityType: 'UserLoginEmail',
          entityId: user.id,
          userId: actorUserId,
          oldValue: {
            previousEmailHash,
          },
          changedFields: loginEmailChanged ? ['email'] : [],
          newValue: {
            nextEmailHash,
            loginEmailChanged,
            emailVerifiedReset: loginEmailChanged,
            previousAddressNotified: loginEmailChanged,
          },
        },
        qr.manager,
      );

      if (loginEmailChanged && previousEmail) {
        // Aviso a la direccion anterior: no bloqueante, sin el email nuevo.
        this.fireAndForget(
          this.mailerService.sendMail({
            to: previousEmail,
            ...loginEmailChangedTemplate({ changedAt: new Date().toISOString() }),
          }),
          'aviso de cambio de email a direccion anterior',
        );

        // Re-verificacion del email nuevo: mismo enlace y template del flujo
        // existente (`resendVerificationEmail`), emitido aqui porque ya se
        // posee el token dentro de la transaccion.
        const portalUrl = resolvePortalUrl(this.configService);
        this.fireAndForget(
          this.mailerService.sendMail({
            to: normalizedEmail,
            ...emailVerificationTemplate({
              verifyLink: `${portalUrl}/auth/verify-email?token=${user.emailVerificationToken}`,
            }),
          }),
          'correo de re-verificacion de email nuevo',
        );
      }

      this.fireAndForget(
        this.searchQueueService.enqueueUserUpsert(user.tenantId, user.id),
        'cola de busqueda upsert usuario',
      );
      return { user: this.toDto(user), loginEmailChanged };
    });

    if (!result) {
      await this.auditFailedPassword(id, failed);
      throw new BadRequestException('La contraseña actual no es válida.');
    }

    const companyContactSync = result.loginEmailChanged
      ? await this.syncCompanyContactEmail(tenantId, schemaName, result.user, actorUserId)
      : 'NOT_APPLICABLE';
    return { ...result.user, companyContactSync };
  }

  /**
   * Lleva el correo de acceso ya confirmado al contacto de la empresa. El
   * servidor decide: solo el admin principal lo sincroniza. El flag del cliente
   * se ignora (deprecado, se conserva en el DTO para no romper el contrato).
   *
   * Sin la fila bloqueada, dos cambios simultaneos pueden escribir en orden
   * inverso al de sus commits: tras escribir se relee el correo confirmado y se
   * repite mientras difiera. Un fallo se registra, se devuelve `FAILED` y no
   * se propaga.
   */
  private async syncCompanyContactEmail(
    tenantId: string,
    schemaName: string,
    { id, email }: Pick<UserResponseDto, 'id' | 'email'>,
    actorUserId: string,
  ): Promise<CompanyContactSyncResult> {
    try {
      let written: string | undefined;
      let confirmed: string | undefined = email;
      while (
        confirmed &&
        confirmed !== written &&
        (await this.isPrincipalAdminUser(tenantId, id))
      ) {
        await this.tenantService.updateTenantSelfProfile(
          tenantId,
          { contactEmail: confirmed },
          actorUserId,
        );
        written = confirmed;
        const current = await runInTenantSchema(this.dataSource, schemaName, (qr) =>
          qr.manager.findOne(User, { where: { id } }),
        );
        confirmed = current?.email;
      }
      return written ? 'SYNCED' : 'NOT_APPLICABLE';
    } catch (error: unknown) {
      this.logger.warn(
        `Correo de acceso cambiado sin completar la sincronización del contacto de la empresa tenant=${tenantId}: ${summarizeErrorForLog(error)}`,
      );
      return 'FAILED';
    }
  }

  /** Audita el bloqueo ya confirmado por contraseña errónea. */
  private async auditFailedPassword(
    userId: string,
    failed: { failedLoginAttempts: number; lockedUntil: Date | null } | null,
  ): Promise<void> {
    if (!failed?.lockedUntil) return;
    await this.auditService.log({
      action: AuditAction.ACCOUNT_LOCKED,
      entityType: 'User',
      entityId: userId,
      userId,
      newValue: {
        lockedUntil: failed.lockedUntil,
        failedLoginAttempts: failed.failedLoginAttempts,
      },
    });
  }

  /**
   * Cambia el email de acceso de un usuario por acción administrativa.
   * No requiere contraseña actual, pero mantiene controles RBAC y auditoría.
   * Idempotente por Idempotency-Key cuando se provee.
   */
  async changeLoginEmailAsAdmin(
    id: string,
    dto: AdminChangeUserLoginEmailDto,
    actorUserId: string,
    actorRole: string,
    idempotencyKey?: string,
    actorType?: UserWriteActorType,
  ): Promise<UserResponseDto> {
    const { schemaName, tenantId: contextTenantId } = TenantContext.getOrThrow();

    const fingerprint = this.fingerprintPayload({
      id,
      email: dto.email.toLowerCase().trim(),
      syncCompanyContactEmail: dto.syncCompanyContactEmail ?? true,
    });
    let cacheKey: string | null = null;
    if (idempotencyKey?.trim()) {
      const lookup = await this.readIdempotencyRecord('login-email-admin', idempotencyKey);
      cacheKey = lookup.cacheKey;
      if (lookup.record) {
        this.assertSameIdempotencyFingerprint(lookup.record, fingerprint);
        if (lookup.record.userId) {
          return this.findUserDtoById(lookup.record.userId);
        }
      }
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const user = await qr.manager.findOne(User, {
        where: { id },
        // `save` reescribe lo leído: sin bloqueo restauraría una contraseña cambiada en paralelo.
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) {
        throw new NotFoundException(`Usuario ${id} no encontrado.`);
      }

      // Defensa en profundidad tras ADR-061 §4: el dominio de `users.role` ya no
      // admite roles de plataforma (enum + CHECK de la migracion tenant 085),
      // pero la comprobacion se hace sobre el literal persistido para cubrir un
      // schema que no haya pasado por el runner.
      this.assertTargetIsNotPlatformUser(user.role, actorType);

      // E-01: ADMIN peer barrier — mismo modelo que remove(). Sin salto de plataforma (P-5).
      if (user.role === UserRole.ADMIN) {
        throw new ForbiddenException(
          'No es posible modificar el email de otro administrador de la empresa.',
        );
      }
      // RF-ACC-27: el correo de acceso de quien tiene más permisos que el actor no se toca.
      await this.accessControlService.assertTargetWithinActor(
        qr.manager,
        contextTenantId,
        { id: actorUserId, type: actorType ?? 'tenant' },
        id,
      );

      if (await this.isPrincipalAdminUser(user.tenantId, user.id)) {
        throw new ConflictException(
          'No es posible modificar el email del administrador principal de la empresa. ' +
            'Designa primero a otro administrador principal.',
        );
      }

      const normalizedEmail = dto.email.toLowerCase().trim();
      const previousEmailHash = user.emailHash;
      const nextEmailHash = hashEmail(normalizedEmail);
      const emailChanged = nextEmailHash !== previousEmailHash;

      if (emailChanged) {
        const existingUser = await qr.manager.findOne(User, {
          where: { email: normalizedEmail },
          withDeleted: false,
        });

        if (existingUser && existingUser.id !== user.id) {
          throw new ConflictException('Ya existe un usuario con ese email en esta empresa.');
        }

        user.email = normalizedEmail;
        user.emailHash = nextEmailHash;
        await qr.manager.save(User, user);
      }

      await this.auditUserWrite(
        {
          action: AuditAction.UPDATE,
          entityType: 'UserLoginEmailAdmin',
          entityId: user.id,
          userId: actorUserId,
          oldValue: {
            previousEmailHash,
          },
          changedFields: emailChanged ? ['email'] : [],
          newValue: {
            nextEmailHash,
            loginEmailChanged: emailChanged,
            // El contacto de la empresa es el del principal, que esta via ya rechazo arriba.
            companyContactEmailSynced: false,
          },
        },
        actorType,
      );

      if (cacheKey) {
        await this.writeIdempotencyRecord(cacheKey, { fingerprint, userId: user.id });
      }

      this.fireAndForget(
        this.searchQueueService.enqueueUserUpsert(user.tenantId, user.id),
        'cola de busqueda upsert usuario',
      );
      return this.toDto(user);
    });
  }

  /**
   * Soft delete de usuario.
   *
   * RF-RBAC-04: un ADMIN de tenant no puede eliminar a otro ADMIN del mismo
   * tenant; la plataforma tampoco (P-5 opción A, ola 7): solo la recuperación toca a un ADMIN.
   *
   * ADR-063: el administrador principal designado NO puede eliminarse mientras
   * lo sea — ni siquiera por un SYSTEM_ADMIN. Hay que transferir la designación
   * primero (`transferPrincipalAdmin`). El modo de fallo que motivó el ADR es
   * exactamente que el borrado moviera el principal en silencio; permitir el
   * borrado y reasignar aquí lo reintroduciría por otra vía.
   */
  async remove(
    id: string,
    actorUserId: string,
    _actorRole: string,
    actorType?: UserWriteActorType,
  ): Promise<void> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();

    await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const user = await qr.manager.findOne(User, { where: { id } });
      if (!user) throw new NotFoundException(`Usuario ${id} no encontrado.`);

      if (user.id === actorUserId) {
        throw new BadRequestException('No puedes eliminar tu propio usuario.');
      }

      // Defensa en profundidad tras ADR-061 §4 — ver `assertTargetIsNotPlatformUser`.
      // Antes esta regla solo miraba `role === ADMIN`, asi que un objetivo con
      // rol de plataforma persistido no quedaba protegido en absoluto.
      this.assertTargetIsNotPlatformUser(user.role, actorType);

      // SEC-3 (SR7-10): el último ADMIN activo no se borra, sea cual sea el actor. Va antes que
      // E-01 para que la respuesta sea la misma (409) para cualquiera; el bloqueo por tenant
      // serializa los borrados y desactivaciones simultáneos.
      if (user.role === UserRole.ADMIN) {
        await this.accessControlService.assertAdminRemainsWithin(qr.manager, tenantId, {
          userId: id,
          nextStatus: UserStatus.INACTIVE,
        });
      }

      // RF-RBAC-04: nadie borra a otro ADMIN; la plataforma tampoco (P-5 opción A, ola 7).
      if (user.role === UserRole.ADMIN) {
        throw new ForbiddenException('No es posible eliminar a otro administrador de la empresa.');
      }

      if (await this.isPrincipalAdminUser(user.tenantId, user.id)) {
        throw new ConflictException(
          'No es posible eliminar al administrador principal de la empresa. ' +
            'Designa primero a otro administrador principal.',
        );
      }

      // Soft delete via softRemove — establece deletedAt
      await qr.manager.softRemove(User, user);
      await this.markSessionsRevoked(tenantId, id);

      await this.auditUserWrite(
        {
          action: AuditAction.DELETE,
          entityType: 'User',
          entityId: id,
          userId: actorUserId,
        },
        actorType,
      );

      this.fireAndForget(
        this.searchQueueService.enqueueUserDelete(id),
        'cola de busqueda delete usuario',
      );
    });
    try {
      await this.effectivePermissionsService.invalidateUserPermissions(tenantId, id);
    } catch {
      // degrade silencioso
    }
  }

  /** Vida máxima del access token: TTL de la marca `revoked-after` (SEC7A1-01). */
  private accessTokenTtlSeconds(): number {
    return resolveAccessTokenTtlSeconds(this.configService);
  }

  /** Corta los access tokens ya emitidos del usuario; dentro de la transacción del cambio. */
  private markSessionsRevoked(tenantId: string, userId: string): Promise<void> {
    return markUserSessionsRevoked(this.redis, tenantId, userId, this.accessTokenTtlSeconds());
  }

  /**
   * Transfiere la designación de administrador principal del tenant (ADR-063).
   *
   * Es la ÚNICA vía por la que el principal cambia. Deliberadamente explícita y
   * auditada: la alternativa —dejar que un borrado la moviera— es el modo de
   * fallo que el ADR corrige.
   *
   * Validaciones que pertenecen a este módulo (dueño de `users`): el sucesor
   * existe en el schema del tenant, está activo, no tiene soft-delete y es
   * `UserRole.ADMIN`. La persistencia y el asiento de auditoría los hace
   * `TenantService`, dueño de `public.tenants`.
   */
  async transferPrincipalAdmin(
    newPrincipalUserId: string,
    actorUserId: string,
    actorType?: UserWriteActorType,
  ): Promise<UserResponseDto> {
    // P-5 opción A (ola 7): la plataforma no designa al principal; lo repone la recuperación.
    if (actorType === 'platform') {
      throw new ForbiddenException({
        code: ACCESS_CONTROL_ERROR_CODES.USER_ROLE_ADMIN_WRITE_FORBIDDEN,
        message: 'La plataforma no designa al administrador principal: usa la recuperación.',
      });
    }
    const { schemaName, tenantId } = TenantContext.getOrThrow();

    let previousPrincipalId: string | null = null;
    const successor = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      // SEC7A1-03: mismo bloqueo por empresa que degradar, desactivar o borrar un ADMIN; el estado
      // del sucesor se comprueba bajo él, así que no se suspende entre la lectura y la designación.
      await this.accessControlService.lockAdminGovernanceWithin(qr.manager, tenantId);
      const user = await qr.manager.findOne(User, {
        where: { id: newPrincipalUserId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) {
        throw new NotFoundException(`Usuario ${newPrincipalUserId} no encontrado.`);
      }

      if (user.deletedAt !== null || user.status !== UserStatus.ACTIVE) {
        throw new BadRequestException(
          'El administrador principal debe ser un usuario activo de la empresa.',
        );
      }

      if (user.role !== UserRole.ADMIN) {
        throw new BadRequestException(
          'Solo un usuario con rol de administrador puede ser administrador principal.',
        );
      }

      // Bajo el mismo bloqueo: desactivar o degradar al sucesor espera a que la designación quede
      // confirmada. No hay escritura pendiente en esta transacción que pueda fallar al confirmar.
      previousPrincipalId = await this.tenantService.getPrincipalAdminUserId(tenantId);
      await this.tenantService.setPrincipalAdminUserId(tenantId, user.id, actorUserId);
      return user;
    });

    // La ruta no lleva cuerpo: cambiar de principal cuenta como cambio de categoría.
    return declareAuditChanges(
      this.toDto(successor),
      { role: previousPrincipalId },
      { role: successor.id },
    );
  }

  /**
   * Reinicia el password de un usuario por acción administrativa.
   *
   * Además de rotar el hash, reinicia TODO el estado de credencial heredado:
   * sin esta limpieza, el primer ingreso con la clave temporal fallaba en las
   * compuertas del login aunque la contraseña fuera correcta:
   * - `lockedUntil` / `failedLoginAttempts`: la cuenta bloqueada por intentos
   *   fallidos rechaza el login antes de comparar la contraseña.
   * - `passwordResetExpiresAt`: se limpia la expiración heredada (la clave temporal de 24 h es
   *   exclusiva de la recuperación del administrador).
   * - `passwordResetToken` / `passwordResetTokenExpiresAt`: un token de
   *   recuperación previo no debe seguir canjeable tras un reset administrativo.
   * Mismo contrato que `buildInitialUserState` (H-04) y que la recuperación del administrador
   * (`TenantAdminRecoveryService`).
   */
  async resetPassword(
    id: string,
    actorId: string,
    _actorRole: string,
    ipAddress: string,
    password?: string,
    idempotencyKey?: string,
    actorType?: UserWriteActorType,
  ): Promise<ResetUserPasswordResultDto> {
    const { schemaName, tenantId: contextTenantId } = TenantContext.getOrThrow();

    const fingerprint = this.fingerprintPayload({
      id,
      hasPassword: Boolean(password),
    });

    if (idempotencyKey?.trim()) {
      const lookup = await this.readIdempotencyRecord('reset-password', idempotencyKey);
      if (lookup.record) {
        this.assertSameIdempotencyFingerprint(lookup.record, fingerprint);
        // Misma clave que auth: no se re-sirve la contraseña temporal.
        throw new ConflictException(
          'Ya se emitio una contraseña temporal con esta clave de idempotencia. ' +
            'La contraseña solo se muestra una vez. Si se perdio, use una clave nueva.',
        );
      }
    }

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const user = await qr.manager.findOne(User, {
        where: { id },
        // `save` omite columnas que ve iguales: sin bloqueo, un cambio simultáneo del titular
        // dejaría la contraseña temporal como definitiva.
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) {
        throw new NotFoundException(`Usuario ${id} no encontrado.`);
      }

      // Defensa en profundidad tras ADR-061 §4 — ver `assertTargetIsNotPlatformUser`.
      this.assertTargetIsNotPlatformUser(user.role, actorType);

      // E-01: ADMIN peer barrier — mismo modelo que remove(). La plataforma ya no reinicia la
      // clave de un ADMIN (P-5 opción A, ola 7): usa la recuperación del administrador.
      if (user.role === UserRole.ADMIN) {
        throw new ForbiddenException(
          'No es posible reiniciar la contraseña de otro administrador de la empresa.',
        );
      }
      // RF-ACC-27: no se reinicia la clave de quien tiene más permisos que el actor.
      await this.accessControlService.assertTargetWithinActor(
        qr.manager,
        contextTenantId,
        { id: actorId, type: actorType ?? 'tenant' },
        id,
      );

      const temporaryPassword = password ?? crypto.randomBytes(TEMP_PASSWORD_BYTES).toString('hex');
      user.passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_ROUNDS);
      user.passwordResetRequired = true;
      // Estado heredado que bloquearía el primer ingreso con la clave nueva.
      user.passwordResetToken = null;
      user.passwordResetTokenExpiresAt = null;
      user.passwordResetExpiresAt = null;
      user.failedLoginAttempts = 0;
      user.lockedUntil = null;
      await qr.manager.save(User, user);
      // Quien tuviera una sesión abierta no la renueva y su access token en curso deja de valer.
      await revokeUserSessionsWithin(qr.manager, this.redis, {
        tenantId: contextTenantId,
        userId: user.id,
        reason: 'ADMIN',
        accessTokenTtlSeconds: this.accessTokenTtlSeconds(),
      });

      await this.auditUserWrite(
        {
          action: AuditAction.PASSWORD_CHANGED,
          entityType: 'UserPasswordReset',
          entityId: user.id,
          userId: actorId,
          ipAddress,
        },
        actorType,
      );

      if (idempotencyKey?.trim()) {
        const { tenantId } = TenantContext.getOrThrow();
        const cacheKey = this.buildIdempotencyCacheKey(
          'reset-password',
          tenantId,
          idempotencyKey.trim(),
        );
        await this.writeIdempotencyRecord(cacheKey, {
          fingerprint,
          userId: user.id,
          issued: true,
        });
      }

      return { temporaryPassword };
    });
  }

  /** Retorna el perfil del usuario autenticado. */
  async findMe(actorId: string): Promise<UserResponseDto> {
    return this.findUserDtoById(actorId);
  }

  /**
   * Expone un read-model mínimo para indexación cross-tenant en búsqueda global.
   * Mantiene el boundary de UsersModule: SearchModule no toca la tabla directamente.
   */
  async listForSearchIndex(params: {
    schemaName: string;
    tenantId: string;
    tenantSlug: string;
    tenantName: string;
  }): Promise<SearchIndexUserRecord[]> {
    return runInTenantSchema(this.dataSource, params.schemaName, async (qr) => {
      const users = await qr.manager.find(User, {
        where: { tenantId: params.tenantId },
        order: { updatedAt: 'DESC' },
      });

      return users.map((user) => {
        const dto = this.toDto(user);
        const routeParams = new URLSearchParams({
          tenant: params.tenantSlug,
          search: dto.id,
          openUser: dto.id,
        });

        return {
          id: dto.id,
          email: dto.email,
          firstName: dto.firstName ?? null,
          lastName: dto.lastName ?? null,
          jobTitle: dto.jobTitle ?? null,
          role: dto.role,
          status: dto.status,
          tenantId: params.tenantId,
          tenantSlug: params.tenantSlug,
          tenantName: params.tenantName,
          route: `/users?${routeParams.toString()}`,
          updatedAt: dto.updatedAt.getTime(),
        } satisfies SearchIndexUserRecord;
      });
    });
  }

  /**
   * Actualiza solo los campos de perfil del usuario autenticado.
   *
   * P-07 (Ola 2, condicion ADR-086 §5): la auditoria va con `await` dentro de
   * `runInTenantSchema` — igual que create/update/remove/resetPassword — y
   * registra QUE cambio. Como la denylist (`audit-sanitize.policy.ts`) redacta
   * cualquier valor o marcador bajo claves PII (incluso `{campo: 'changed'}`),
   * se persiste la lista de campos bajo la clave no-PII `changedFields`: es lo
   * unico que sobrevive a `sanitizeAuditPayload` (fijado en test).
   */
  async updateMe(
    actorId: string,
    dto: UpdateProfileDto,
    ipAddress: string,
  ): Promise<UserResponseDto> {
    const { schemaName } = TenantContext.getOrThrow();

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const user = await qr.manager.findOne(User, {
        where: { id: actorId },
        // `save` reescribe lo leído: sin bloqueo restauraría una contraseña cambiada en paralelo.
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) {
        throw new NotFoundException(`Usuario ${actorId} no encontrado.`);
      }

      const changedFields: string[] = [];
      const trackChange = (field: string, before: unknown, after: unknown): void => {
        if (before !== after) changedFields.push(field);
      };

      if (dto.firstName !== undefined) {
        const next = dto.firstName?.trim() ?? null;
        trackChange('firstName', user.firstName ?? null, next);
        user.firstName = next;
      }
      if (dto.lastName !== undefined) {
        const next = dto.lastName?.trim() ?? null;
        trackChange('lastName', user.lastName ?? null, next);
        user.lastName = next;
      }
      if (dto.phone !== undefined) {
        const next = dto.phone ?? null;
        trackChange('phone', user.phone ?? null, next);
        user.phone = next;
      }
      if (dto.jobTitle !== undefined) {
        const next = dto.jobTitle ?? null;
        trackChange('jobTitle', user.jobTitle ?? null, next);
        user.jobTitle = next;
      }
      if (dto.documentType !== undefined) {
        const next = dto.documentType ?? null;
        trackChange('documentType', user.documentType ?? null, next);
        user.documentType = next;
      }
      if (dto.documentNumber !== undefined) {
        const next = dto.documentNumber?.trim() ?? null;
        trackChange('documentNumber', user.documentNumber ?? null, next);
        user.documentNumber = next;
      }
      if (dto.avatarUrl !== undefined) {
        const next = dto.avatarUrl ?? null;
        trackChange('avatarUrl', user.avatarUrl ?? null, next);
        user.avatarUrl = next;
      }

      await qr.manager.save(User, user);

      await this.auditService.log({
        action: AuditAction.UPDATE,
        entityType: 'UserProfile',
        entityId: user.id,
        userId: actorId,
        oldValue: null,
        newValue: { changedFields },
        changedFields,
        ipAddress,
      });

      return this.toDto(user);
    });
  }

  // ---------------------------------------------------------------------------
  // Helpers privados
  // ---------------------------------------------------------------------------

  /** Carga un usuario por id sin re-evaluar autorizacion (uso interno / findMe). */
  private async findUserDtoById(id: string, reader?: UsersReader): Promise<UserResponseDto> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();

    const principalAdminUserId = await this.tenantService.getPrincipalAdminUserId(tenantId);

    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const user = await qr.manager.findOne(User, { where: { id } });
      if (!user) throw new NotFoundException(`Usuario ${id} no encontrado.`);
      return this.toDto(user, principalAdminUserId, this.canReadSecurity(reader));
    });
  }

  /**
   * Convierte entidad User a DTO publico.
   * Perfil en texto plano (H-14: sin ruta de descifrado legacy).
   * documentNumber se devuelve para edicion en portal interno autenticado.
   */
  private toDto(user: User, principalAdminUserId?: string | null, withSecurity?: true): FullUserDto;
  private toDto(
    user: User,
    principalAdminUserId: string | null | undefined,
    withSecurity: boolean,
  ): UserResponseDto;
  private toDto(
    user: User,
    principalAdminUserId?: string | null,
    withSecurity = true,
  ): UserResponseDto {
    return {
      // D-3: sin `users.security.read` estos campos no salen, ni como `null`.
      ...(withSecurity
        ? {
            ...(principalAdminUserId !== undefined
              ? { isPrincipalAdmin: principalAdminUserId === user.id }
              : {}),
            role: user.role as UserRole,
            mfaEnabled: user.mfaEnabled,
            mfaRequired: user.mfaRequired,
            emailVerified: user.emailVerified,
            passwordResetRequired: user.passwordResetRequired,
            lastLoginAt: user.lastLoginAt,
          }
        : {}),
      id: user.id,
      email: user.email,
      status: user.status as UserStatus,
      tenantId: user.tenantId,
      isOperationalResource: user.isOperationalResource,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      deletedAt: user.deletedAt ?? null,
      firstName: user.firstName ?? null,
      lastName: user.lastName ?? null,
      phone: user.phone ?? null,
      jobTitle: user.jobTitle ?? null,
      documentType: (user.documentType as DocumentType) ?? null,
      avatarUrl: user.avatarUrl ?? null,
      documentNumber: user.documentNumber ?? null,
    };
  }

  /**
   * Fire-and-forget con registro visible de fallo (H-13).
   * No interrumpe la petición; solo deja de silenciar el rechazo.
   * Promise.resolve tolera callers/mocks que no retornan una Promise.
   */
  private fireAndForget(task: PromiseLike<unknown> | unknown, context: string): void {
    void Promise.resolve(task).catch((err: unknown) => {
      this.logger.warn(`Fallo en ${context}: ${summarizeErrorForLog(err)}`);
    });
  }

  private normalizeSearchValue(value: string | null | undefined): string {
    return (value ?? '')
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      .trim()
      .replace(/\s+/g, ' ');
  }

  private escapeLikePattern(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
  }

  private mapUserRow(row: Record<string, unknown>): User {
    return {
      id: String(row['id']),
      email: String(row['email']),
      emailHash: String(row['email_hmac'] ?? row['emailHash'] ?? ''),
      passwordHash: String(row['password_hash'] ?? row['passwordHash'] ?? ''),
      role: row['role'] as UserRole,
      status: row['status'] as UserStatus,
      tenantId: String(row['tenant_id'] ?? row['tenantId'] ?? ''),
      mfaEnabled: Boolean(row['mfa_enabled'] ?? row['mfaEnabled']),
      mfaSecret: (row['mfa_secret'] ?? row['mfaSecret'] ?? null) as string | null,
      mfaRequired: Boolean(row['mfa_required'] ?? row['mfaRequired']),
      isOperationalResource: Boolean(
        row['is_operational_resource'] ?? row['isOperationalResource'],
      ),
      passwordResetRequired: Boolean(
        row['password_reset_required'] ?? row['passwordResetRequired'],
      ),
      passwordResetToken: (row['password_reset_token'] ?? row['passwordResetToken'] ?? null) as
        | string
        | null,
      passwordResetTokenExpiresAt: (row['password_reset_token_expires_at'] ??
        row['passwordResetTokenExpiresAt'] ??
        null) as Date | null,
      passwordResetExpiresAt: (row['password_reset_expires_at'] ??
        row['passwordResetExpiresAt'] ??
        null) as Date | null,
      failedLoginAttempts: Number(row['failed_login_attempts'] ?? row['failedLoginAttempts'] ?? 0),
      lockedUntil: (row['locked_until'] ?? row['lockedUntil'] ?? null) as Date | null,
      lastLoginAt: (row['last_login_at'] ?? row['lastLoginAt'] ?? null) as Date | null,
      emailVerified: Boolean(row['email_verified'] ?? row['emailVerified']),
      emailVerificationToken: (row['email_verification_token'] ??
        row['emailVerificationToken'] ??
        null) as string | null,
      firstName: (row['first_name'] ?? row['firstName'] ?? null) as string | null,
      lastName: (row['last_name'] ?? row['lastName'] ?? null) as string | null,
      phone: (row['phone'] ?? null) as string | null,
      jobTitle: (row['job_title'] ?? row['jobTitle'] ?? null) as string | null,
      documentType: (row['document_type'] ?? row['documentType'] ?? null) as DocumentType | null,
      documentNumber: (row['document_number'] ?? row['documentNumber'] ?? null) as string | null,
      avatarUrl: (row['avatar_url'] ?? row['avatarUrl'] ?? null) as string | null,
      createdAt: new Date(String(row['created_at'] ?? row['createdAt'])),
      updatedAt: new Date(String(row['updated_at'] ?? row['updatedAt'])),
      deletedAt: (row['deleted_at'] ?? row['deletedAt'] ?? null) as Date | null,
    } as User;
  }

  /**
   * Estado que se anuncia al aceptar (o reconocer) un lote.
   *
   * D-3: el mapeo anterior colapsaba en `queued` todo lo que no fuera
   * `completed`/`active`, asi que un lote que agoto sus reintentos se anunciaba
   * como encolado. Como el jobId es determinista, BullMQ deduplicaba y no habia
   * nada que esperar: el cliente polleaba para siempre un job en `failed`.
   */
  private mapAcceptedJobStatus(state: string): UsersBulkCreateAcceptedResponse['status'] {
    if (state === 'completed') return 'completed';
    if (state === 'failed') return 'failed';
    if (state === 'active') return 'active';
    return 'queued';
  }

  /** Clave de idempotencia por fila del lote (D-2). Estable entre reintentos. */
  private buildBulkRowIdempotencyKey(batchKey: string, rowIndex: number): string {
    return `bulk:${batchKey}:${rowIndex}`;
  }

  /**
   * Spec 2026-11-28 §3.3: asigna los roles de empresa de una fila ya creada, en nombre
   * de quien importa, para que apliquen las validaciones y la auditoria de
   * AccessControlService. Un fallo no deshace el alta: la fila queda con aviso.
   * replaceUserProfiles reemplaza el conjunto, asi que un reintento del job no duplica.
   */
  private async assignBulkRowProfiles(
    userId: string,
    item: UsersBulkCreateJobUserItem,
    payload: UsersBulkCreateJobPayload,
    jobId: string,
    rowIndex: number,
  ): Promise<string | undefined> {
    if (!item.accessProfileIds?.length) return undefined;
    try {
      // Se suman a la plantilla estándar del alta (RF-ACC-26), no la sustituyen.
      await this.accessControlService.addUserProfiles(userId, item.accessProfileIds, {
        userId: payload.actorUserId,
        actorType: payload.actorType ?? 'tenant',
        ipAddress: payload.ipAddress,
      });
      return undefined;
    } catch (error: unknown) {
      // Sin PII: job y numero de fila para rastrear el fallo, nunca email ni nombres.
      this.logger.warn(
        `Roles de empresa no asignados en lote job=${jobId} fila=${rowIndex}: ${summarizeErrorForLog(error)}`,
      );
      return this.describeBulkProfilesFailure(error);
    }
  }

  /**
   * Aviso de la fila cuando sus roles de empresa no se asignaron.
   *
   * Solo se afirma que "alguno ya no existe o está inactivo" cuando replaceUserProfiles
   * lo dice de verdad (NotFoundException). Desde ADR-120 la categoría del perfil no
   * restringe a quién se asigna. Cualquier otra causa recibe un aviso neutro.
   */
  private describeBulkProfilesFailure(error: unknown): string {
    if (error instanceof NotFoundException) {
      return 'Creado sin sus roles de empresa: alguno ya no existe o está inactivo.';
    }
    return 'Creado sin sus roles de empresa: no se pudieron asignar; asígnalos al editar el usuario.';
  }

  /**
   * Motivo accionable para el operador (D-4).
   *
   * Los errores de negocio ya vienen redactados y se conservan. Cualquier otro
   * se resume: antes se propagaba `error.message` literal al cliente, y un
   * schema invalido devolvia por HTTP el nombre del schema y la regla interna
   * de aislamiento.
   */
  /** Código de negocio de un rechazo HTTP, p. ej. `USER_ROLE_ADMIN_WRITE_FORBIDDEN`. */
  private businessErrorCode(error: unknown): string | undefined {
    if (!(error instanceof HttpException)) return undefined;
    const response = error.getResponse();
    const code =
      typeof response === 'object' && response !== null
        ? (response as { code?: unknown }).code
        : undefined;
    return typeof code === 'string' ? code : undefined;
  }

  private describeBulkRowFailure(error: unknown): string {
    if (error instanceof ConflictException) {
      return 'El email ya existe en este tenant.';
    }

    if (
      error instanceof BadRequestException ||
      error instanceof ForbiddenException ||
      error instanceof NotFoundException
    ) {
      return error.message;
    }

    if (error instanceof Error) {
      this.logger.error(
        `Fallo inesperado al crear usuario en lote: ${summarizeErrorForLog(error)}`,
      );
    }

    return 'Error desconocido al crear el usuario.';
  }

  /**
   * Contexto autoritativo del job (D-5).
   *
   * El payload llega de la cola, no de `TenantMiddleware`. `isValidSchemaName`
   * solo exige el prefijo `tenant_`, asi que no verificaba que el schema fuese
   * de verdad el del tenant: un payload con el tenantId de A y el schema de B
   * habria escrito los usuarios en B guardando el resultado —con credenciales—
   * bajo la clave de A. El slug tambien se toma del registro, no del payload.
   *
   * Fail-closed: si el registro no confirma el par, no se escribe nada.
   */
  private async resolveBulkJobContext(
    payload: UsersBulkCreateJobPayload,
  ): Promise<{ tenantId: string; schemaName: string; tenantSlug: string } | null> {
    try {
      const tenant = await this.tenantService.findById(payload.tenantId);
      if (!tenant || tenant.schemaName !== payload.schemaName) {
        this.logger.error(
          `Contexto de job bulk incoherente para tenant ${payload.tenantId}: el schema del payload no corresponde al registro.`,
        );
        return null;
      }

      return {
        tenantId: tenant.id,
        schemaName: tenant.schemaName,
        tenantSlug: tenant.slug,
      };
    } catch (error: unknown) {
      this.logger.error(
        `No fue posible resolver el contexto del job bulk: ${summarizeErrorForLog(error)}`,
      );
      return null;
    }
  }

  private bulkResultCacheKey(tenantId: string, jobId: string): string {
    return `users:bulk-result:${tenantId}:${jobId}`;
  }

  /** Clave dedicada de la marca de reclamo one-time, independiente del store. */
  private bulkClaimCacheKey(tenantId: string, jobId: string): string {
    return `users:bulk-claim:${tenantId}:${jobId}`;
  }

  /**
   * Marca el reclamo de forma atomica (D-1).
   *
   * `SET NX` resuelve en un solo viaje quien revela las credenciales: devuelve
   * `false` a cualquier llamada posterior o concurrente. Vive en su propia clave
   * para que reescribir el store —un reintento del job— no la borre.
   */
  private async tryMarkBulkCredentialsClaimed(tenantId: string, jobId: string): Promise<boolean> {
    const result = await this.redis.set(
      this.bulkClaimCacheKey(tenantId, jobId),
      '1',
      'EX',
      BULK_RESULT_TTL_SECONDS,
      'NX',
    );
    return result === 'OK';
  }

  private async isBulkCredentialsClaimed(tenantId: string, jobId: string): Promise<boolean> {
    return (await this.redis.get(this.bulkClaimCacheKey(tenantId, jobId))) !== null;
  }

  private async readBulkResultStore(
    tenantId: string,
    jobId: string,
  ): Promise<BulkResultStore | null> {
    const raw = await this.redis.get(this.bulkResultCacheKey(tenantId, jobId));
    if (!raw) return null;
    return JSON.parse(raw) as BulkResultStore;
  }

  private async writeBulkResultStore(
    tenantId: string,
    jobId: string,
    store: BulkResultStore,
  ): Promise<void> {
    await this.redis.set(
      this.bulkResultCacheKey(tenantId, jobId),
      JSON.stringify(store),
      'EX',
      BULK_RESULT_TTL_SECONDS,
    );
  }

  /**
   * ¿Es este usuario el administrador principal del tenant? (ADR-063)
   *
   * Lee el atributo explícito `public.tenants.principal_admin_user_id` a través
   * de `TenantService` — la tabla es del boundary del módulo de tenant, no de
   * este. Antes la regla se **derivaba** («el ADMIN activo más antiguo por
   * `createdAt`»), y por eso el principal cambiaba en silencio cuando se
   * eliminaba a ese usuario. Ese modo de fallo es el que motivó el ADR.
   *
   * Un tenant sin designación devuelve `false` para todos: la regla derivada
   * tampoco señalaba a nadie cuando no había ADMIN activo.
   */
  private async isPrincipalAdminUser(tenantId: string, userId: string): Promise<boolean> {
    const principalAdminUserId = await this.tenantService.getPrincipalAdminUserId(tenantId);

    return principalAdminUserId !== null && principalAdminUserId === userId;
  }
}
