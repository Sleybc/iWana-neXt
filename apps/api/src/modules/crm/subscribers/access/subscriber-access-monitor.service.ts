import { Inject, Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { TenantContext } from '@iwana/db';
import { AuditAction } from '@iwana/shared';
import { AuditService } from '../../../audit/audit.service';
import { PlatformAuditService } from '../../../audit/platform-audit.service';
import { REDIS_CLIENT } from '../../../redis/redis.module';
import {
  resolveSubscriberAccessSetting,
  SUBSCRIBER_ACCESS_SETTINGS,
  type SubscriberAccessSetting,
} from './subscriber-access.config';

const HOUR_MS = 3_600_000;
const REDIS_TIMEOUT_MS = 200;
const KEY_PREFIX = 'crm-access-alert';
const CONFIG_KEY = `${KEY_PREFIX}:config`;

/** Qué se cuenta: suscriptores distintos de la ficha, filas del listado o búsquedas por identificador. */
export type SubscriberAccessAlertKind = 'RECORD_ACCESS' | 'LIST_ROWS' | 'LOOKUP';

const SETTING_BY_KIND: Record<SubscriberAccessAlertKind, SubscriberAccessSetting> = {
  RECORD_ACCESS: 'recordAccessPerHour',
  LIST_ROWS: 'listRowsPerHour',
  LOOKUP: 'lookupPerHour',
};

/**
 * Suma a la ventana y devuelve el conteo solo la primera vez que supera el umbral (un aviso por
 * ventana). KEYS: contador, marca de aviso. ARGV: valor, ventana en ms, umbral, 1 = conjunto.
 */
const TRACK = `
local count
if ARGV[4] == '1' then
  redis.call('SADD', KEYS[1], ARGV[1])
  count = redis.call('SCARD', KEYS[1])
else
  count = redis.call('INCRBY', KEYS[1], ARGV[1])
end
redis.call('PEXPIRE', KEYS[1], ARGV[2])
if count > tonumber(ARGV[3]) and redis.call('SET', KEYS[2], '1', 'NX', 'PX', ARGV[2]) then
  return count
end
return 0
`;

/**
 * Control detectivo de lectura del suscriptor (ADR-120 D5, RF-ACC-34, SR-13). Cuenta en Redis
 * por tenant, actor y hora: suscriptores distintos leídos en ficha, 360° o notas, filas servidas
 * del listado y búsquedas por identificador. Al superar el umbral avisa una vez por ventana con
 * `logger.warn` y una entrada de auditoría, sin datos personales ni correo del actor. Nunca
 * bloquea: si Redis falla, la lectura sigue.
 */
@Injectable()
export class SubscriberAccessMonitor implements OnModuleInit {
  private readonly logger = new Logger(SubscriberAccessMonitor.name);

  constructor(
    private readonly auditService: AuditService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly platformAudit?: PlatformAuditService,
  ) {}

  /** Umbral efectivo de cada tipo, acotado a su mínimo y máximo. */
  thresholds(): Record<SubscriberAccessAlertKind, number> {
    const value = (kind: SubscriberAccessAlertKind) => {
      const setting = SETTING_BY_KIND[kind];
      return resolveSubscriberAccessSetting(
        setting,
        this.config?.get<string | number>(SUBSCRIBER_ACCESS_SETTINGS[setting].env),
      );
    };
    return {
      RECORD_ACCESS: value('RECORD_ACCESS'),
      LIST_ROWS: value('LIST_ROWS'),
      LOOKUP: value('LOOKUP'),
    };
  }

  /**
   * SR-13: cada cambio de umbral queda auditado. Se compara al arrancar con el último registrado
   * en Redis y, si cambió, se anota en la auditoría de plataforma (el valor es de despliegue).
   */
  async onModuleInit(): Promise<void> {
    const current = this.thresholds();
    // SR-13: los umbrales efectivos quedan en el log de arranque (solo números, sin datos personales).
    this.logger.log(
      `Umbrales de aviso de acceso a suscriptores por actor y hora: fichas=${current.RECORD_ACCESS} filas=${current.LIST_ROWS} búsquedas por identificador=${current.LOOKUP}`,
    );
    if (!this.redis) return;
    try {
      const previous = await this.withTimeout(this.redis.get(CONFIG_KEY));
      const serialized = JSON.stringify(current);
      if (previous === serialized) return;
      await this.platformAudit?.log({
        action: AuditAction.UPDATE,
        entityType: 'SubscriberAccessAlertThresholds',
        entityId: 'GLOBAL',
        userId: null,
        oldValue: previous ? (JSON.parse(previous) as Record<string, unknown>) : null,
        newValue: current,
      });
      await this.withTimeout(this.redis.set(CONFIG_KEY, serialized));
    } catch {
      this.logger.warn('No se pudo registrar el cambio de umbrales de acceso a suscriptores.');
    }
  }

  /** Lectura de ficha, 360° o notas: cuenta el suscriptor una vez por ventana. */
  recordAccess(actorId: string, subscriberId: string): Promise<void> {
    return this.track('RECORD_ACCESS', actorId, subscriberId, true);
  }

  /** Filas servidas por el listado o la búsqueda por texto. */
  listRows(actorId: string, rows: number): Promise<void> {
    return rows > 0 ? this.track('LIST_ROWS', actorId, String(rows), false) : Promise.resolve();
  }

  /** Una búsqueda por identificador (CRM o portal). */
  lookup(actorId: string): Promise<void> {
    return this.track('LOOKUP', actorId, '1', false);
  }

  private async track(
    kind: SubscriberAccessAlertKind,
    actorId: string,
    value: string,
    distinct: boolean,
  ): Promise<void> {
    const context = TenantContext.get();
    if (!this.redis || !context) return;
    const threshold = this.thresholds()[kind];
    const windowStart = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
    const key = `${KEY_PREFIX}:${kind}:${context.tenantId}:${actorId}:${windowStart}`;
    let count: number;
    try {
      count = Number(
        await this.withTimeout(
          this.redis.eval(
            TRACK,
            2,
            key,
            `${key}:alerted`,
            value,
            String(HOUR_MS),
            String(threshold),
            distinct ? '1' : '0',
          ),
        ),
      );
    } catch {
      // Falla abierto (SR-13): el aviso es detectivo y no debe frenar la lectura.
      return;
    }
    if (!Number.isFinite(count) || count <= 0) return;
    this.logger.warn(
      `Umbral de acceso a suscriptores superado: tipo=${kind} tenant=${context.tenantId} actor=${actorId} conteo=${count} umbral=${threshold}`,
    );
    await this.auditService.log({
      action: kind === 'RECORD_ACCESS' ? AuditAction.RECORD_ACCESS : AuditAction.LIST_ACCESS,
      entityType: 'SubscriberAccessAlert',
      entityId: actorId,
      userId: actorId,
      newValue: {
        kind,
        count,
        threshold,
        windowStart: new Date(windowStart).toISOString(),
      },
    });
  }

  private async withTimeout<T>(operation: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Redis sin respuesta')), REDIS_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
