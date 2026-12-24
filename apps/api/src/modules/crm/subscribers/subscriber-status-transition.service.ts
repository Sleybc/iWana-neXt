import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull } from 'typeorm';
import { runInTenantSchema, TenantContext } from '@iwana/db';
import { AuditAction, PersonType, SubscriberStatus } from '@iwana/shared';
import { AuditService } from '../../audit/audit.service';
import { Subscriber } from './entities/subscriber.entity';
import { IPrivacyAuthorizationReadPort } from '../../privacy/ports/privacy-authorization-read.port';
import { assertTitularAuthorized } from './assert-titular-authorized';
import { hasRealContact } from './subscriber-contact.util';
import { SubscriberFiscalCompletenessService } from './subscriber-fiscal-completeness.service';
import { titularAnonymizedConflict } from './guards/titular-anonymized-conflict';
import { isCrmSystemActor } from '../expedientes/crm-system-actor';
import { EXPEDIENTE_ACTIVATED_EVENT } from '../expedientes/events/expediente-pipeline.events';

/**
 * Transiciones permitidas del ciclo de vida del suscriptor.
 *
 * LEAD → PROSPECT (requiere: documento, nombre y al menos un contacto)
 * PROSPECT → ACTIVE (requiere: evento de activación)
 * ACTIVE → SUSPENDED (requiere: motivo)
 * SUSPENDED → ACTIVE (requiere: motivo)
 * ACTIVE → CANCELLED (requiere: motivo)
 * Cualquier estado → CANCELLED (requiere: motivo)
 * CANCELLED es terminal (sin retorno)
 */
const ALLOWED_TRANSITIONS: Map<SubscriberStatus, Set<SubscriberStatus>> = new Map([
  [SubscriberStatus.LEAD, new Set([SubscriberStatus.PROSPECT, SubscriberStatus.CANCELLED])],
  [SubscriberStatus.PROSPECT, new Set([SubscriberStatus.ACTIVE, SubscriberStatus.CANCELLED])],
  [SubscriberStatus.ACTIVE, new Set([SubscriberStatus.SUSPENDED, SubscriberStatus.CANCELLED])],
  [SubscriberStatus.SUSPENDED, new Set([SubscriberStatus.ACTIVE, SubscriberStatus.CANCELLED])],
  [SubscriberStatus.CANCELLED, new Set()],
]);

/**
 * Campos mínimos requeridos para cada transición.
 */
const TRANSITION_REQUIREMENTS: Record<string, { fields: string[]; description: string }> = {
  [`${SubscriberStatus.LEAD}->${SubscriberStatus.PROSPECT}`]: {
    fields: ['documentType', 'documentNumberEncrypted', 'firstName', 'lastName'],
    description:
      'Documento, nombre completo y un contacto son obligatorios para calificar como prospecto',
  },
  [`${SubscriberStatus.PROSPECT}->${SubscriberStatus.ACTIVE}`]: {
    fields: [],
    description: 'Se requiere evento de activación (ej. expediente CLIENTE_ACTIVO)',
  },
  [`${SubscriberStatus.ACTIVE}->${SubscriberStatus.SUSPENDED}`]: {
    fields: [],
    description: 'Se requiere motivo de suspensión',
  },
  [`${SubscriberStatus.SUSPENDED}->${SubscriberStatus.ACTIVE}`]: {
    fields: [],
    description: 'Se requiere motivo de reactivación',
  },
  [`${SubscriberStatus.ACTIVE}->${SubscriberStatus.CANCELLED}`]: {
    fields: [],
    description: 'Se requiere motivo de cancelación',
  },
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export interface TransitionResult {
  fromStatus: SubscriberStatus;
  toStatus: SubscriberStatus;
  reason: string | null;
}

@Injectable()
export class SubscriberStatusTransitionService {
  private readonly logger = new Logger(SubscriberStatusTransitionService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
    private readonly fiscalCompletenessService: SubscriberFiscalCompletenessService,
    @Optional()
    @Inject(IPrivacyAuthorizationReadPort)
    private readonly privacyAuthorizationReadPort?: IPrivacyAuthorizationReadPort,
  ) {}

  /**
   * Valida si una transición es permitida según la máquina de estados.
   */
  canTransition(from: SubscriberStatus, to: SubscriberStatus): boolean {
    const allowed = ALLOWED_TRANSITIONS.get(from);
    if (!allowed) return false;
    return allowed.has(to);
  }

  /**
   * Valida que los campos mínimos estén presentes para la transición.
   * Retorna array de errores. Vacío = válido.
   */
  validateTransitionRequirements(subscriber: Subscriber, targetStatus: SubscriberStatus): string[] {
    const key = `${subscriber.status}->${targetStatus}`;
    const requirement = TRANSITION_REQUIREMENTS[key];

    if (!requirement) {
      // Transición sin requisitos explícitos de campos
      return [];
    }

    const errors: string[] = [];
    const fields =
      subscriber.status === SubscriberStatus.LEAD &&
      targetStatus === SubscriberStatus.PROSPECT &&
      subscriber.personType === PersonType.JURIDICA
        ? ['nit', 'businessName']
        : requirement.fields;
    for (const field of fields) {
      const value = (subscriber as unknown as Record<string, unknown>)[field];
      if (value === null || value === undefined || value === '') {
        errors.push(`Campo obligatorio faltante: ${field}`);
      }
    }

    if (
      subscriber.status === SubscriberStatus.LEAD &&
      targetStatus === SubscriberStatus.PROSPECT &&
      !hasRealContact(subscriber)
    ) {
      errors.push('Debe registrar al menos un teléfono o un correo');
    }

    return errors;
  }

  /**
   * Ejecuta una transición de estado con validación completa.
   * Persiste el cambio y retorna el resultado.
   */
  async transition(
    subscriberId: string,
    targetStatus: SubscriberStatus,
    reason: string | null,
    actorId: string,
  ): Promise<TransitionResult> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const transition = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const subscriber = await qr.manager.findOne(Subscriber, {
        where: { id: subscriberId, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!subscriber) throw new NotFoundException(`Suscriptor ${subscriberId} no encontrado`);
      if (subscriber.anonymizedAt != null) throw titularAnonymizedConflict();
      const fromStatus = subscriber.status;
      if (fromStatus === targetStatus) return { fromStatus, changed: false };
      if (!this.canTransition(fromStatus, targetStatus)) {
        throw new BadRequestException(
          `Transición no permitida: ${fromStatus} → ${targetStatus}. ` +
            `Estados permitidos desde ${fromStatus}: ${[...(ALLOWED_TRANSITIONS.get(fromStatus) || [])].join(', ')}`,
        );
      }
      if (targetStatus === SubscriberStatus.ACTIVE) {
        this.fiscalCompletenessService.assertComplete(subscriber);
      }
      if (targetStatus === SubscriberStatus.ACTIVE && !hasRealContact(subscriber)) {
        throw new UnprocessableEntityException({
          code: 'SUBSCRIBER_CONTACT_REQUIRED',
          message:
            'Para activar el servicio, registra al menos un teléfono o un correo del suscriptor.',
        });
      }
      const fieldErrors = this.validateTransitionRequirements(subscriber, targetStatus);
      if (fieldErrors.length > 0) {
        throw new BadRequestException({
          code: 'TRANSITION_REQUIREMENTS_NOT_MET',
          message: `No se puede transicionar a ${targetStatus}. ${fieldErrors.join('. ')}`,
          errors: fieldErrors,
        });
      }
      if (
        (targetStatus === SubscriberStatus.SUSPENDED ||
          targetStatus === SubscriberStatus.CANCELLED) &&
        !reason?.trim()
      ) {
        throw new BadRequestException(
          `Se requiere motivo para la transición ${fromStatus} → ${targetStatus}`,
        );
      }
      // Calificar desde una oportunidad convierte: exige al titular (ADR-094 §D2).
      if (
        fromStatus === SubscriberStatus.LEAD &&
        targetStatus === SubscriberStatus.PROSPECT &&
        subscriber.expedienteId
      ) {
        await assertTitularAuthorized(
          this.privacyAuthorizationReadPort,
          subscriber.partyId,
          qr.manager,
          'HOLDER_AUTHORIZATION_MISSING',
        );
      }
      await qr.manager.update(
        Subscriber,
        { id: subscriberId, tenantId },
        {
          status: targetStatus,
          ...(fromStatus === SubscriberStatus.LEAD &&
          targetStatus === SubscriberStatus.PROSPECT &&
          subscriber.expedienteId &&
          subscriber.convertedAt == null
            ? { convertedAt: new Date() }
            : {}),
          ...(fromStatus === SubscriberStatus.PROSPECT &&
          targetStatus === SubscriberStatus.ACTIVE &&
          subscriber.activatedAt == null
            ? { activatedAt: new Date() }
            : {}),
        },
      );
      // R2 (ADR-027): activado por cualquier vía, el fallo pendiente de su activación se resuelve.
      if (targetStatus === SubscriberStatus.ACTIVE && subscriber.expedienteId) {
        await qr.query(
          `UPDATE crm_conversion_failures
              SET resolved_at = now(), resolved_by = $3
            WHERE tenant_id = $1 AND expediente_id = $2
              AND event_name = $4 AND resolved_at IS NULL`,
          [
            tenantId,
            subscriber.expedienteId,
            UUID_PATTERN.test(actorId) ? actorId : null,
            EXPEDIENTE_ACTIVATED_EVENT,
          ],
        );
      }
      return { fromStatus, changed: true };
    });
    const { fromStatus } = transition;
    if (!transition.changed) return { fromStatus, toStatus: targetStatus, reason };
    const systemActor = isCrmSystemActor(actorId);

    // GSEC-01: audit manual mínimo (handler con @SkipAudit). Sin PII.
    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'Subscriber',
      entityId: subscriberId,
      userId: systemActor ? null : actorId,
      newValue: {
        fromStatus,
        toStatus: targetStatus,
        reasonProvided: Boolean(reason?.trim()),
        ...(systemActor ? { systemActor: actorId } : {}),
      },
    });

    this.logger.log(
      `Suscriptor ${subscriberId}: ${fromStatus} → ${targetStatus} [actor: ${actorId}]`,
    );

    return { fromStatus, toStatus: targetStatus, reason };
  }

  /**
   * Única excepción a CANCELLED terminal: restaurar un prospecto cancelado
   * por el descarte de su mismo expediente. No se expone como transición general.
   */
  async reactivateFromExpediente(
    subscriberId: string,
    expedienteId: string,
    actorId: string,
  ): Promise<TransitionResult> {
    const { schemaName, tenantId } = TenantContext.getOrThrow();
    const result = await runInTenantSchema(this.dataSource, schemaName, async (qr) => {
      const subscriber = await qr.manager.findOne(Subscriber, {
        where: { id: subscriberId, tenantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!subscriber) throw new NotFoundException(`Suscriptor ${subscriberId} no encontrado`);
      if (subscriber.anonymizedAt != null) throw titularAnonymizedConflict();
      if (subscriber.expedienteId !== expedienteId) {
        throw new BadRequestException('El suscriptor no pertenece al expediente reactivado.');
      }
      if (subscriber.activatedAt !== null && subscriber.activatedAt !== undefined) {
        throw new BadRequestException(
          'Un suscriptor previamente activado no puede restaurarse desde su expediente.',
        );
      }
      if (subscriber.status === SubscriberStatus.PROSPECT) return { changed: false };
      if (subscriber.status !== SubscriberStatus.CANCELLED) {
        throw new BadRequestException(
          'Solo un suscriptor cancelado puede restaurarse como prospecto.',
        );
      }
      await assertTitularAuthorized(
        this.privacyAuthorizationReadPort,
        subscriber.partyId,
        qr.manager,
        'REACTIVATION_AUTHORIZATION_MISSING',
      );
      const update = await qr.manager.update(
        Subscriber,
        {
          id: subscriberId,
          tenantId,
          expedienteId,
          status: SubscriberStatus.CANCELLED,
          activatedAt: IsNull(),
        },
        { status: SubscriberStatus.PROSPECT },
      );
      if (update.affected !== 1) {
        throw new BadRequestException('No se pudo restaurar el suscriptor del expediente.');
      }
      return { changed: true };
    });
    if (!result.changed) {
      return {
        fromStatus: SubscriberStatus.PROSPECT,
        toStatus: SubscriberStatus.PROSPECT,
        reason: 'EXPEDIENTE_REACTIVATED',
      };
    }

    const systemActor = isCrmSystemActor(actorId);
    await this.auditService.log({
      action: AuditAction.UPDATE,
      entityType: 'Subscriber',
      entityId: subscriberId,
      userId: systemActor ? null : actorId,
      newValue: {
        fromStatus: SubscriberStatus.CANCELLED,
        toStatus: SubscriberStatus.PROSPECT,
        reason: 'EXPEDIENTE_REACTIVATED',
        expedienteId,
        ...(systemActor ? { systemActor: actorId } : {}),
      },
    });
    this.logger.log(
      `Suscriptor ${subscriberId}: CANCELLED → PROSPECT por reactivación del expediente`,
    );

    return {
      fromStatus: SubscriberStatus.CANCELLED,
      toStatus: SubscriberStatus.PROSPECT,
      reason: 'EXPEDIENTE_REACTIVATED',
    };
  }

  /**
   * Retorna las transiciones permitidas desde un estado dado.
   */
  getAllowedTransitions(currentStatus: SubscriberStatus): SubscriberStatus[] {
    const allowed = ALLOWED_TRANSITIONS.get(currentStatus);
    return allowed ? [...allowed] : [];
  }
}
