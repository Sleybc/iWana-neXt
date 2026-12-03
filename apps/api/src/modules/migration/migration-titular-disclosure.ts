import { ForbiddenException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  AuditAction,
  type MigrationCandidateWithheldReason,
  type SubscriberLookupIdentifierKind,
  type SubscriberLookupSurface,
} from '@iwana/shared';
import { PersonalIdentifierLookupLimiter } from '../../common/personal-identifier-lookup-limiter';
import { AuditService } from '../audit/audit.service';
import type { MigrationTenantScope } from './migration-batches.service';
import { MigrationTitularLookupPort } from './ports/migration-titular-lookup.port';

/** Quien revela: id y categoría del JWT, como la búsqueda por identificador del CRM. */
export interface MigrationLookupActor {
  id: string;
  role: string;
}

/** Superficies de la importación que revelan qué suscriptor coincide por documento (SR2-07). */
export type MigrationTitularLookupSurface = Extract<
  SubscriberLookupSurface,
  'migration.pending-mappings' | 'migration.mappings'
>;

/**
 * Revelar el suscriptor que coincide con el documento de un cliente de UISP es una búsqueda por
 * identificador (ADR-120 ola 2, SR2-07): exige `crm.subscribers.lookup`, consume el contador
 * horario de SR-12 por candidato y se audita como `lookup`, sin documento ni HMAC.
 */
@Injectable()
export class MigrationTitularDisclosure {
  constructor(
    private readonly limiter: PersonalIdentifierLookupLimiter,
    private readonly auditService: AuditService,
    private readonly titularLookup: MigrationTitularLookupPort,
  ) {}

  requireLookup(canLookup: boolean): void {
    if (!canLookup) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'No tienes autorización para buscar por documento, teléfono o correo.',
      });
    }
  }

  /** Consume una búsqueda; con el contador agotado responde 429 como la búsqueda del CRM. */
  async consumeOrThrow(scope: MigrationTenantScope, actorId: string): Promise<void> {
    const decision = await this.limiter.consume(scope.tenantId, actorId);
    if (decision.allowed) return;
    throw new HttpException(
      {
        code: 'SUBSCRIBER_LOOKUP_RATE_LIMITED',
        message: 'Hiciste muchas búsquedas por documento, teléfono o correo en la última hora.',
        retryAfterSeconds: decision.retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /**
   * Consume una búsqueda sin lanzar: `null` si se puede revelar; si no, el motivo de la omisión
   * (contador agotado o limitador sin respuesta).
   */
  async tryConsume(
    scope: MigrationTenantScope,
    actorId: string,
  ): Promise<Exclude<MigrationCandidateWithheldReason, 'LOOKUP_REQUIRED'> | null> {
    try {
      return (await this.limiter.consume(scope.tenantId, actorId)).allowed ? null : 'RATE_LIMITED';
    } catch {
      return 'UNAVAILABLE';
    }
  }

  /**
   * Audita la revelación como la búsqueda por identificador del CRM (`subscribers.controller`):
   * misma entrada, con la categoría del actor, y suma al aviso de SR-13 por el puerto de CRM.
   */
  async audit(
    manager: EntityManager,
    scope: MigrationTenantScope,
    actor: MigrationLookupActor,
    surface: MigrationTitularLookupSurface,
    subscriberIds: readonly string[],
  ): Promise<void> {
    await this.auditService.logWithin(
      {
        action: AuditAction.LIST_ACCESS,
        entityType: 'SubscriberLookup',
        entityId: 'N/A',
        userId: actor.id,
        tenantId: scope.tenantId,
        schemaName: scope.schemaName,
        newValue: {
          role: actor.role,
          surface: surface satisfies SubscriberLookupSurface,
          identifierKinds: ['documentNumber'] satisfies SubscriberLookupIdentifierKind[],
          resultCount: subscriberIds.length,
          subscriberIds: [...subscriberIds],
        },
      },
      manager,
    );
    await this.titularLookup.recordLookup(actor.id);
  }
}
