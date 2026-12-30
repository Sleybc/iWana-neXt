import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ExpedienteStatus } from '@iwana/shared';
import type { EntityManager } from 'typeorm';
import { CrmInstallationSchedulingReadPort } from '../ports/crm-installation-scheduling-read.port';
import { DATA_AUTHORIZATION_CONSENT_FIELDS } from './data-authorization';
import { ConsentRecord } from './entities/consent-record-v2.entity';
import { ExpedienteRecord } from './entities/expediente-record.entity';
import type { MissingRequirement } from './expediente-section-completeness.types';
import { evaluateInstallationRequirements, formatMissingFields } from './installation-requirements';

const NOT_VIABLE_FIELD_KEY = 'feasibilityNotViable';

/** «Teléfono o correo» va en medio de la frase; una sigla conserva sus mayúsculas. */
function inSentence(label: string): string {
  return /^\p{Lu}\p{Ll}/u.test(label)
    ? label.charAt(0).toLocaleLowerCase('es-CO') + label.slice(1)
    : label;
}

function describeMissing(blockers: readonly MissingRequirement[], lead: string): string {
  const labels = blockers
    .filter((item) => item.fieldKey !== NOT_VIABLE_FIELD_KEY)
    .map((item) => inSentence(item.fieldLabel));
  const list = new Intl.ListFormat('es-CO', { type: 'conjunction' }).format(labels);
  if (!blockers.some((item) => item.fieldKey === NOT_VIABLE_FIELD_KEY)) return `${lead}: ${list}.`;
  const rest = labels.length > 0 ? ` Además falta: ${list}.` : '';
  return `La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad.${rest}`;
}

/** Los mismos textos que el aviso de Programación del portal (`getInstallationBlockedMessage`). */
function blockedMessage(hasStage: boolean, blockers: readonly MissingRequirement[]): string {
  if (hasStage) return describeMissing(blockers, 'Para coordinar la visita falta');
  const stage = 'Para coordinar la visita, la oportunidad debe pasar a Listo para instalación.';
  return blockers.length > 0 ? `${stage} ${describeMissing(blockers, 'Falta')}` : stage;
}

@Injectable()
export class InstallationSchedulingReadAdapter extends CrmInstallationSchedulingReadPort {
  async assertCanScheduleInstallation(
    manager: EntityManager,
    tenantId: string,
    expedienteId: string,
  ): Promise<void> {
    // La entidad tiene borrado lógico: `findOne` ya deja fuera las eliminadas.
    const expediente = await manager.findOne(ExpedienteRecord, {
      where: { id: expedienteId, tenantId },
    });
    if (!expediente) {
      throw new NotFoundException('La oportunidad no existe en esta empresa.');
    }
    // La venta ya cumplió el paso.
    if (expediente.status === ExpedienteStatus.CLIENTE_ACTIVO) return;

    const consents = await manager.find(ConsentRecord, {
      where: { expedienteId, tenantId },
      select: DATA_AUTHORIZATION_CONSENT_FIELDS,
    });
    const blockers = evaluateInstallationRequirements(expediente, consents);
    const hasStage =
      expediente.status === ExpedienteStatus.LISTO_PARA_INSTALACION ||
      expediente.status === ExpedienteStatus.INSTALACION_AGENDADA;
    if (hasStage && blockers.length === 0) return;

    throw new BadRequestException({
      code: 'INSTALLATION_REQUIREMENTS_NOT_MET',
      message: blockedMessage(hasStage, blockers),
      missingFields: formatMissingFields(blockers),
    });
  }
}
