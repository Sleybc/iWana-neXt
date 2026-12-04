import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  BadRequestException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { User, runInTenantSchema, summarizeErrorForLog } from '@iwana/db';
import { AuditAction, UserRole, UserStatus } from '@iwana/shared';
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
} as const;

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
      outcome = await this.execute(tenant.id, tenant.schemaName, input, reason);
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

    await this.afterCommit(tenant.id, outcome);

    return {
      outcome: outcome.outcome,
      adminEmail: outcome.adminEmail,
      temporaryPassword: outcome.temporaryPassword,
      expiresAt: outcome.expiresAt,
      message:
        outcome.outcome === 'CREATED'
          ? 'Administrador creado y designado principal. Debe cambiar la contraseña y configurar el MFA al ingresar.'
          : 'Acceso del administrador principal restablecido. Debe cambiar la contraseña y configurar el MFA al ingresar.',
    };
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
          'Esta clave de idempotencia ya se usó. La contraseña solo se muestra una vez y no se ' +
          'conserva: si se perdió, repite la recuperación con una clave nueva.',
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

      if (principal && principal.role === UserRole.ADMIN) {
        kind = 'REACTIVATED';
        user = principal;
        notify.add(principal.email);
        keysBefore = await this.accessControlService.effectiveByUser(manager, tenantId, [
          principal.id,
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

      // Quien tuviera una sesión abierta no la renueva; el access token en curso vence solo.
      await this.authService.revokeUserRefreshTokensWithin(manager, user.id, 'ADMIN');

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
        newValue: {
          actorType: 'platform',
          outcome: kind,
          // El motivo solo va a las dos auditorías (SR7-06).
          reason,
          expiresAt: expiresAt.toISOString(),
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
      };
    });
  }

  /** Tras el commit; ninguna falla de aquí deshace la recuperación ni muestra datos. */
  private async afterCommit(tenantId: string, outcome: ExecutedRecovery): Promise<void> {
    try {
      if (outcome.outcome === 'CREATED') {
        await this.tenantService.setPrincipalAdminUserId(tenantId, outcome.userId);
      }
      await this.effectivePermissionsService.invalidateUserPermissions(tenantId, outcome.userId);
    } catch (error: unknown) {
      // atajo: si la designación del principal falla tras el commit, el ADMIN creado queda sin
      // principal (la repetición responde 409); un administrador de la empresa lo designa.
      this.logger.error(
        `Recuperación de administrador: fallo posterior al commit tenant=${tenantId}: ${summarizeErrorForLog(error)}`,
      );
    }
    const notice = adminRecoveryNoticeTemplate({ occurredAt: new Date().toISOString() });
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
  temporaryPassword: string;
  expiresAt: string;
  notify: string[];
}
