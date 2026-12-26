import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import Redis from 'ioredis';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { User, runInTenantSchema, summarizeErrorForLog } from '@iwana/db';
import { AuditAction, isInternalUserRole, UserRole, UserStatus } from '@iwana/shared';
import { AccessControlService } from '../../access-control/access-control.service';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { AuthService } from '../../auth/auth.service';
import { AuditService } from '../../audit/audit.service';
import { PlatformAuditService } from '../../audit/platform-audit.service';
import type { AuditEntryInput } from '../../audit/interfaces/audit-entry.interface';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import {
  buildTemporaryPasswordExpiry,
  TEMPORARY_PASSWORD_TTL_SECONDS,
} from '../../../common/temporary-password-expiry.policy';
import { MailerService } from '../../mailer/mailer.service';
import { adminRecoveryNoticeTemplate } from '../../mailer/templates/admin-recovery-notice.template';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { SearchQueueService } from '../../search/search-queue.service';
import { TenantService } from '../../tenant/tenant.service';
import { USER_PASSWORD_BCRYPT_ROUNDS } from '../user-account-defaults';
import {
  ADMIN_RECOVERY_REASON_MIN,
  type TenantAdminRecoveryDto,
  type TenantAdminRecoveryOutcome,
  type TenantAdminRecoveryResultDto,
} from './tenant-admin-recovery.dto';

/** Intentos por operador y empresa en la ventana (SR7-05). Cuentan los fallidos. */
export const ADMIN_RECOVERY_RATE_LIMIT = 3;
export const ADMIN_RECOVERY_RATE_WINDOW_SECONDS = 10 * 60;

/** Máximo de caracteres de `Idempotency-Key` (SEC7-03); la clave entra en la llave de Redis. */
export const ADMIN_RECOVERY_IDEMPOTENCY_KEY_MAX = 128;

const RATE_LIMIT_SCRIPT =
  "local n = redis.call('INCR', KEYS[1]) if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end return n";

export const ADMIN_RECOVERY_ERROR_CODES = {
  TOTP_REQUIRED: 'PLATFORM_TOTP_REQUIRED',
  NOT_APPLICABLE: 'TENANT_ADMIN_RECOVERY_NOT_APPLICABLE',
  ADMIN_EMAIL_REQUIRED: 'TENANT_ADMIN_RECOVERY_EMAIL_REQUIRED',
  EMAIL_IN_USE: 'TENANT_ADMIN_RECOVERY_EMAIL_IN_USE',
  IDEMPOTENCY_REPLAY: 'TENANT_ADMIN_RECOVERY_REPLAY',
  TARGET_REQUIRED: 'TENANT_ADMIN_CONTAINMENT_TARGET_REQUIRED',
  TARGET_NOT_ADMIN: 'TENANT_ADMIN_CONTAINMENT_TARGET_NOT_ADMIN',
  TARGET_NOT_ACTIVE: 'TENANT_ADMIN_CONTAINMENT_TARGET_NOT_ACTIVE',
  TARGET_IS_PRINCIPAL: 'TENANT_ADMIN_CONTAINMENT_TARGET_IS_PRINCIPAL',
  CATEGORY_INVALID: 'TENANT_ADMIN_CONTAINMENT_CATEGORY_INVALID',
} as const;

const ADMIN_RECOVERY_MESSAGES: Record<TenantAdminRecoveryOutcome, string> = {
  CREATED:
    'Administrador creado y designado principal. Debe cambiar la contraseña y configurar el MFA al ingresar.',
  REACTIVATED:
    'Acceso del administrador principal restablecido. Debe cambiar la contraseña y configurar el MFA al ingresar.',
  SUSPENDED: 'Administrador desactivado y sesiones revocadas.',
  DEMOTED: 'Administrador degradado a la categoría indicada y sesiones revocadas.',
};

export interface TenantAdminRecoveryInput {
  /** Siempre el `:id` de la ruta; nunca el contexto ni `X-Tenant-Slug`. */
  tenantId: string;
  actorId: string;
  dto: TenantAdminRecoveryDto;
  idempotencyKey: string;
  ipAddress: string | null;
  userAgent: string | null;
}

/**
 * Recuperación del administrador de una empresa por la plataforma (ADR-120 D-7.4, P-5 opción A).
 *
 * Es la única vía por la que la plataforma toca a un ADMIN. Con el principal presente lo
 * reactiva, le pone una clave temporal de 24 h y le reinicia el MFA; si la empresa no tiene
 * ningún ADMIN activo ni principal, crea uno con su plantilla y lo designa principal.
 *
 * - El operador acredita un TOTP que se consume (SR7-05) y un motivo de 20 a 500 caracteres.
 * - Tope de 3 intentos por 10 min por operador y empresa; idempotencia con `SET NX` antes de
 *   escribir (un reintento recibe 409 y nunca se re-sirve la clave).
 * - `lockAdminGovernance` serializa contra las desactivaciones y borrados de ADMIN; se vuelve a
 *   comprobar el estado dentro del bloqueo.
 * - La clave temporal viaja solo en la respuesta: no va a Redis, logs, auditoría ni correo.
 *   El motivo solo va a las dos auditorías, escritas en la misma transacción.
 * - El aviso por correo (sin credencial ni motivo) sale tras el commit al principal y a los ADMIN
 *   activos.
 */
@Injectable()
export class TenantAdminRecoveryService {
  private readonly logger = new Logger(TenantAdminRecoveryService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly tenantService: TenantService,
    private readonly authService: AuthService,
    private readonly accessControlService: AccessControlService,
    private readonly effectivePermissionsService: EffectivePermissionsService,
    private readonly auditService: AuditService,
    private readonly platformAuditService: PlatformAuditService,
    private readonly mailerService: MailerService,
    private readonly searchQueueService: SearchQueueService,
  ) {}

  async recover(input: TenantAdminRecoveryInput): Promise<TenantAdminRecoveryResultDto> {
    const tenant = await this.tenantService.findOne(input.tenantId);
    const reason = input.dto.reason.trim();
    if (reason.length < ADMIN_RECOVERY_REASON_MIN) {
      throw new BadRequestException(
        `El motivo debe tener al menos ${ADMIN_RECOVERY_REASON_MIN} caracteres.`,
      );
    }

    const action = input.dto.action ?? 'RECOVER';
    if (action !== 'RECOVER') this.assertContainmentTarget(input.dto, action);

    await this.consumeRateLimit(tenant.id, input.actorId);
    const totpCode = input.dto.totpCode?.trim();
    if (!totpCode) {
      throw new ForbiddenException({
        code: ADMIN_RECOVERY_ERROR_CODES.TOTP_REQUIRED,
        message: 'La recuperación exige el código de verificación en dos pasos del operador.',
      });
    }
    await this.authService.assertPlatformOperatorTotp(input.actorId, totpCode);

    const claimKey = `tenant-admin-recovery:${tenant.id}:${input.actorId}:${input.idempotencyKey}`;
    await this.claimIdempotency(claimKey);

    let outcome: ExecutedRecovery;
    try {
      outcome =
        action === 'RECOVER'
          ? await this.execute(tenant.id, tenant.schemaName, input, reason)
          : await this.executeContainment(tenant.id, tenant.schemaName, input, reason, action);
    } catch (error: unknown) {
      // Sin escritura confirmada no hay nada que proteger: se libera la clave para reintentar.
      await this.redis.del(claimKey).catch(() => undefined);
      throw error;
    }

    // Solo el rastro no secreto: basta para detectar el reintento.
    await this.redis
      .set(
        claimKey,
        JSON.stringify({ state: 'done', outcome: outcome.outcome, expiresAt: outcome.expiresAt }),
        'EX',
        TEMPORARY_PASSWORD_TTL_SECONDS,
      )
      .catch(() => undefined);

    await this.afterCommit(tenant.id, outcome, input.actorId);

    return {
      outcome: outcome.outcome,
      adminEmail: outcome.adminEmail,
      ...(outcome.temporaryPassword
        ? { temporaryPassword: outcome.temporaryPassword, expiresAt: outcome.expiresAt }
        : {}),
      message: ADMIN_RECOVERY_MESSAGES[outcome.outcome],
    };
  }

  /** Las acciones de contención exigen el objetivo (y la categoría en `DEMOTE`) antes de gastar un intento. */
  private assertContainmentTarget(dto: TenantAdminRecoveryDto, action: 'SUSPEND' | 'DEMOTE'): void {
    if (!dto.targetUserId) {
      throw new BadRequestException({
        code: ADMIN_RECOVERY_ERROR_CODES.TARGET_REQUIRED,
        message: 'Indica el administrador sobre el que se actúa.',
      });
    }
    if (action === 'DEMOTE' && !dto.targetCategory) {
      throw new BadRequestException({
        code: ADMIN_RECOVERY_ERROR_CODES.CATEGORY_INVALID,
        message: 'Indica la categoría a la que se degrada al administrador.',
      });
    }
  }

  private async consumeRateLimit(tenantId: string, actorId: string): Promise<void> {
    const key = `tenant-admin-recovery:rate:${tenantId}:${actorId}`;
    // SEC7-03: INCR y EXPIRE atómicos (Lua); un corte entre ambos dejaría el contador sin vencimiento.
    const attempts = Number(
      await this.redis.eval(RATE_LIMIT_SCRIPT, 1, key, ADMIN_RECOVERY_RATE_WINDOW_SECONDS),
    );
    if (attempts > ADMIN_RECOVERY_RATE_LIMIT) {
      throw new HttpException(
        'Demasiados intentos de recuperación para esta empresa. Espera unos minutos.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async claimIdempotency(claimKey: string): Promise<void> {
    const claimed = await this.redis.set(
      claimKey,
      JSON.stringify({ state: 'in_progress' }),
      'EX',
      TEMPORARY_PASSWORD_TTL_SECONDS,
      'NX',
    );
    if (claimed !== 'OK') {
      throw new ConflictException({
        code: ADMIN_RECOVERY_ERROR_CODES.IDEMPOTENCY_REPLAY,
        message:
          'Esta clave de idempotencia ya se usó: la operación ya se aplicó o está en curso. ' +
          'Para repetirla, usa una clave nueva.',
      });
    }
  }

  private async execute(
    tenantId: string,
    schemaName: string,
    input: TenantAdminRecoveryInput,
    reason: string,
  ): Promise<ExecutedRecovery> {
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const manager = qr.manager;
      // Serializa contra desactivar, degradar o borrar ADMIN y contra otra recuperación.
      await this.accessControlService.lockAdminGovernanceWithin(manager, tenantId);

      // Se lee bajo el bloqueo y en esta transacción: una recuperación anterior pudo designar al
      // principal. La tabla va calificada: el search_path de la transacción es solo el del tenant.
      const principalRows: Array<{ principal_admin_user_id: string | null }> = await manager.query(
        'SELECT principal_admin_user_id FROM public.tenants WHERE id = $1',
        [tenantId],
      );
      const principalAdminUserId = principalRows[0]?.principal_admin_user_id ?? null;
      const principal = principalAdminUserId
        ? await manager.findOne(User, {
            where: { id: principalAdminUserId },
            lock: { mode: 'pessimistic_write' },
          })
        : null;
      const activeAdmins = await manager.find(User, {
        where: { tenantId, role: UserRole.ADMIN, status: UserStatus.ACTIVE },
        select: ['id', 'email'],
      });

      // Destinatarios del aviso: el principal y los ADMIN activos, en memoria y sin repetir.
      const notify = new Set<string>(activeAdmins.map((admin) => admin.email));
      const temporaryPassword = `IwN!a9-${crypto.randomBytes(16).toString('hex')}`;
      const passwordHash = await bcrypt.hash(temporaryPassword, USER_PASSWORD_BCRYPT_ROUNDS);
      const expiresAt = buildTemporaryPasswordExpiry();

      let user: User;
      let kind: TenantAdminRecoveryOutcome;
      let keysBefore: Awaited<ReturnType<AccessControlService['effectiveByUser']>>;

      // B-30: si la designación del principal falló tras crear al ADMIN, el reintento con el mismo
      // correo retoma ESA cuenta. Solo vale el estado de un CREATED fallido (SECD1-02): el
      // candidato es el único ADMIN activo, nunca ingresó, tiene clave temporal pendiente y su
      // creación consta en la auditoría de recuperación. Cualquier otro caso es NOT_APPLICABLE.
      const retryEmail = input.dto.adminEmail?.toLowerCase().trim();
      const candidate =
        !principalAdminUserId && retryEmail && activeAdmins.length === 1
          ? await manager.findOne(User, {
              where: {
                tenantId,
                email: retryEmail,
                role: UserRole.ADMIN,
                status: UserStatus.ACTIVE,
                lastLoginAt: IsNull(),
                passwordResetRequired: true,
              },
              lock: { mode: 'pessimistic_write' },
            })
          : null;
      const unfinishedCreation =
        candidate &&
        activeAdmins[0]?.id === candidate.id &&
        (await this.wasCreatedByRecovery(manager, candidate.id))
          ? candidate
          : null;
      const reused = principal?.role === UserRole.ADMIN ? principal : unfinishedCreation;

      if (reused) {
        kind = 'REACTIVATED';
        user = reused;
        notify.add(reused.email);
        keysBefore = await this.accessControlService.effectiveByUser(manager, tenantId, [
          reused.id,
        ]);
        Object.assign(user, {
          status: UserStatus.ACTIVE,
          passwordHash,
          passwordResetRequired: true,
          passwordResetExpiresAt: expiresAt,
          passwordResetToken: null,
          passwordResetTokenExpiresAt: null,
          // El MFA se reinicia: el próximo ingreso lo inscribe de nuevo.
          mfaEnabled: false,
          mfaSecret: null,
          mfaLastUsedStep: null,
          mfaRequired: true,
          failedLoginAttempts: 0,
          lockedUntil: null,
        });
        await manager.save(User, user);
      } else {
        // Sin principal utilizable solo se crea si no queda ningún ADMIN activo (se relee bajo el
        // bloqueo: otra recuperación o una alta pudo llegar antes).
        if (activeAdmins.length > 0) {
          throw new ConflictException({
            code: ADMIN_RECOVERY_ERROR_CODES.NOT_APPLICABLE,
            message:
              'La empresa ya tiene un administrador activo pero ningún principal designado: un administrador de la empresa debe designarlo.',
          });
        }
        const adminEmail = input.dto.adminEmail?.toLowerCase().trim();
        if (!adminEmail) {
          throw new BadRequestException({
            code: ADMIN_RECOVERY_ERROR_CODES.ADMIN_EMAIL_REQUIRED,
            message: 'La empresa no tiene administrador: indica el correo del administrador nuevo.',
          });
        }
        const existing = await manager.findOne(User, {
          where: { email: adminEmail },
          withDeleted: true,
        });
        if (existing) {
          throw new ConflictException({
            code: ADMIN_RECOVERY_ERROR_CODES.EMAIL_IN_USE,
            message: 'Ya existe un usuario con ese correo en esta empresa.',
          });
        }
        kind = 'CREATED';
        keysBefore = new Map();
        user = manager.create(User, {
          email: adminEmail,
          emailHash: hashEmail(adminEmail),
          passwordHash,
          role: UserRole.ADMIN,
          status: UserStatus.ACTIVE,
          tenantId,
          mfaEnabled: false,
          mfaSecret: null,
          mfaRequired: true,
          passwordResetRequired: true,
          passwordResetExpiresAt: expiresAt,
          failedLoginAttempts: 0,
          lockedUntil: null,
          emailVerified: false,
        });
        await manager.save(User, user);
        await this.accessControlService.assignStandardTemplateWithin(
          manager,
          tenantId,
          user.id,
          UserRole.ADMIN,
        );
      }

      // Quien tuviera una sesión abierta no la renueva y su access token en curso deja de valer.
      await this.authService.revokeUserRefreshTokensWithin(manager, user.id, 'ADMIN', tenantId);

      const keysAfter = await this.accessControlService.effectiveByUser(manager, tenantId, [
        user.id,
      ]);
      const entry: AuditEntryInput = {
        action: AuditAction.UPDATE,
        entityType: 'TenantAdminRecovery',
        entityId: user.id,
        userId: input.actorId,
        ipAddress: input.ipAddress?.slice(0, 45) ?? null,
        userAgent: input.userAgent?.slice(0, 512) ?? null,
        // Emite una credencial nueva: cuenta como cambio de contraseña.
        changedFields: ['password'],
        newValue: {
          actorType: 'platform',
          outcome: kind,
          // El motivo solo va a las dos auditorías (SR7-06).
          reason,
          expiresAt: expiresAt.toISOString(),
          // SECD1-03: deja constancia de que la recuperación retomó una creación sin principal.
          designatePrincipal: unfinishedCreation !== null && reused === unfinishedCreation,
          permissionDelta: this.accessControlService.permissionDelta(keysBefore, keysAfter),
        },
      };
      // En la misma transacción: sin rastro en las dos bases no hay credencial.
      await this.auditService.logWithin({ ...entry, tenantId, schemaName }, manager);
      await this.platformAuditService.logWithin(
        { ...entry, newValue: { ...entry.newValue, tenantId } },
        manager,
      );

      return {
        outcome: kind,
        userId: user.id,
        adminEmail: user.email,
        temporaryPassword,
        expiresAt: expiresAt.toISOString(),
        notify: [...notify],
        designatePrincipal: unfinishedCreation !== null && reused === unfinishedCreation,
      };
    });
  }

  /**
   * Contención de un ADMIN comprometido (ADR-120 D-7.4bis, opción A1): suspenderlo o degradarlo.
   * Mismo bloqueo por tenant y misma auditoría doble que la recuperación. Bajo el bloqueo se
   * comprueba: el objetivo es ADMIN de esta empresa, no es el principal y el tenant conserva otro
   * ADMIN activo. En `DEMOTE` la categoría es interna y no ADMIN; se desactivan TODAS sus
   * asignaciones (plantilla ADMIN y roles propios) y solo queda la plantilla de la categoría destino,
   * sin levantar suspensiones D7.4. Esa plantilla es `ASSIGNABLE` por construcción, así que no hay techo
   * que comprobar. Sin contraseña temporal ni cambio de clave o MFA: la cuenta se contiene, no se
   * restablece. Las sesiones del objetivo se revocan, incluido el access token en curso (SEC7A1-01).
   */
  private async executeContainment(
    tenantId: string,
    schemaName: string,
    input: TenantAdminRecoveryInput,
    reason: string,
    action: 'SUSPEND' | 'DEMOTE',
  ): Promise<ExecutedRecovery> {
    const targetUserId = input.dto.targetUserId as string;
    const targetCategory = input.dto.targetCategory;
    return runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const manager = qr.manager;
      await this.accessControlService.lockAdminGovernanceWithin(manager, tenantId);

      const principalRows: Array<{ principal_admin_user_id: string | null }> = await manager.query(
        // FOR UPDATE: el principal no cambia entre esta lectura y el commit.
        'SELECT principal_admin_user_id FROM public.tenants WHERE id = $1 FOR UPDATE',
        [tenantId],
      );
      const principalAdminUserId = principalRows[0]?.principal_admin_user_id ?? null;

      // El schema es el del tenant de `:id`: un usuario de otra empresa no aparece (404).
      const target = await manager.findOne(User, {
        where: { id: targetUserId, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!target) throw new NotFoundException('Usuario no encontrado en esta empresa.');
      if (target.role !== UserRole.ADMIN) {
        throw new ConflictException({
          code: ADMIN_RECOVERY_ERROR_CODES.TARGET_NOT_ADMIN,
          message: 'El usuario no es administrador de la empresa.',
        });
      }
      if (principalAdminUserId !== null && principalAdminUserId === target.id) {
        throw new ConflictException({
          code: ADMIN_RECOVERY_ERROR_CODES.TARGET_IS_PRINCIPAL,
          message:
            'El administrador principal no se suspende ni se degrada por esta vía: designa primero a otro principal.',
        });
      }
      if (action === 'SUSPEND' && target.status !== UserStatus.ACTIVE) {
        throw new ConflictException({
          code: ADMIN_RECOVERY_ERROR_CODES.TARGET_NOT_ACTIVE,
          message: 'El administrador ya está desactivado.',
        });
      }
      if (
        action === 'DEMOTE' &&
        (!targetCategory ||
          targetCategory === UserRole.ADMIN ||
          !isInternalUserRole(targetCategory))
      ) {
        throw new BadRequestException({
          code: ADMIN_RECOVERY_ERROR_CODES.CATEGORY_INVALID,
          message: 'La categoría destino debe ser una categoría interna distinta de Administrador.',
        });
      }

      // El tenant nunca se queda sin ADMIN activo (409 LAST_ADMIN_ACCESS_LOCKOUT).
      await this.accessControlService.assertAdminRemainsWithin(manager, tenantId, {
        userId: target.id,
        ...(action === 'SUSPEND'
          ? { nextStatus: UserStatus.INACTIVE }
          : { nextRole: targetCategory as UserRole }),
      });

      const activeAdmins = await manager.find(User, {
        where: { tenantId, role: UserRole.ADMIN, status: UserStatus.ACTIVE },
        select: ['id', 'email'],
      });
      // Avisa a los ADMIN que siguen activos; la cuenta contenida no recibe el aviso.
      const notify = activeAdmins.filter((a) => a.id !== target.id).map((a) => a.email);

      const keysBefore = await this.accessControlService.effectiveByUser(manager, tenantId, [
        target.id,
      ]);
      const previous = { role: target.role, status: target.status };

      if (action === 'SUSPEND') {
        target.status = UserStatus.INACTIVE;
        await manager.save(User, target);
      } else {
        target.role = targetCategory as UserRole;
        await manager.save(User, target);
        // No `replaceStandardTemplateWithin`: conserva los roles propios y levanta suspensiones.
        await this.accessControlService.deactivateUserProfilesWithin(manager, tenantId, target.id);
        await this.accessControlService.assignStandardTemplateWithin(
          manager,
          tenantId,
          target.id,
          target.role,
        );
      }
      await this.authService.revokeUserRefreshTokensWithin(manager, target.id, 'ADMIN', tenantId);

      const keysAfter = await this.accessControlService.effectiveByUser(manager, tenantId, [
        target.id,
      ]);
      const kind: TenantAdminRecoveryOutcome = action === 'SUSPEND' ? 'SUSPENDED' : 'DEMOTED';
      const entry: AuditEntryInput = {
        action: AuditAction.UPDATE,
        entityType: 'TenantAdminRecovery',
        entityId: target.id,
        userId: input.actorId,
        ipAddress: input.ipAddress?.slice(0, 45) ?? null,
        userAgent: input.userAgent?.slice(0, 512) ?? null,
        oldValue: previous,
        newValue: {
          actorType: 'platform',
          outcome: kind,
          action,
          reason,
          role: target.role,
          status: target.status,
          permissionDelta: this.accessControlService.permissionDelta(keysBefore, keysAfter),
        },
      };
      await this.auditService.logWithin({ ...entry, tenantId, schemaName }, manager);
      await this.platformAuditService.logWithin(
        { ...entry, newValue: { ...entry.newValue, tenantId } },
        manager,
      );

      return {
        outcome: kind,
        userId: target.id,
        adminEmail: target.email,
        notify,
      };
    });
  }

  /** La cuenta nació de una recuperación `CREATED` (rastro en la auditoría de la empresa). */
  private async wasCreatedByRecovery(manager: EntityManager, userId: string): Promise<boolean> {
    const rows: unknown[] = await manager.query(
      `SELECT 1 FROM audit_logs
       WHERE entity_type = 'TenantAdminRecovery' AND entity_id = $1
         AND new_value ->> 'outcome' = 'CREATED' LIMIT 1`,
      [userId],
    );
    return rows.length > 0;
  }

  /** Tras el commit; ninguna falla de aquí deshace la recuperación ni muestra datos. */
  private async afterCommit(
    tenantId: string,
    outcome: ExecutedRecovery,
    actorId: string,
  ): Promise<void> {
    try {
      if (outcome.outcome === 'CREATED') {
        await this.tenantService.setPrincipalAdminUserId(tenantId, outcome.userId, actorId);
      } else if (outcome.designatePrincipal) {
        // Solo si sigue sin principal: otro administrador pudo designarlo entre tanto.
        if ((await this.tenantService.getPrincipalAdminUserId(tenantId)) === null) {
          await this.tenantService.setPrincipalAdminUserId(tenantId, outcome.userId, actorId);
        }
      }
      await this.effectivePermissionsService.invalidateUserPermissions(tenantId, outcome.userId);
    } catch (error: unknown) {
      // Si la designación del principal falla tras el commit, repetir la recuperación con el
      // mismo correo y otra clave de idempotencia la completa (B-30).
      this.logger.error(
        `Recuperación de administrador: fallo posterior al commit tenant=${tenantId}: ${summarizeErrorForLog(error)}`,
      );
    }
    const notice = adminRecoveryNoticeTemplate({
      occurredAt: new Date().toISOString(),
      kind:
        outcome.outcome === 'SUSPENDED'
          ? 'SUSPEND'
          : outcome.outcome === 'DEMOTED'
            ? 'DEMOTE'
            : 'RECOVERY',
    });
    for (const to of outcome.notify) {
      void this.mailerService.sendMail({ to, ...notice }).catch((error: unknown) => {
        this.logger.warn(`Aviso de recuperación no enviado: ${summarizeErrorForLog(error)}`);
      });
    }
    void this.searchQueueService.enqueueUserUpsert(tenantId, outcome.userId).catch(() => undefined);
  }
}

interface ExecutedRecovery {
  outcome: TenantAdminRecoveryOutcome;
  userId: string;
  adminEmail: string;
  /** Solo en la recuperación; la contención no restablece la cuenta. */
  temporaryPassword?: string;
  expiresAt?: string;
  notify: string[];
  /** Retoma una creación sin principal designado: la designación va tras el commit. */
  designatePrincipal?: boolean;
}
