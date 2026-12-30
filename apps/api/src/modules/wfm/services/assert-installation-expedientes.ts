import type { EntityManager } from 'typeorm';
import type { CrmInstallationSchedulingReadPort } from '../../crm/ports/crm-installation-scheduling-read.port';

/**
 * Pregunta a CRM por cada oportunidad que la visita de instalación nombra (spec MOD05 §5.1): el
 * vínculo directo y el origen comercial, sin repetir. `checked` evita preguntar dos veces.
 */
export async function assertInstallationExpedientes(
  port: CrmInstallationSchedulingReadPort,
  manager: EntityManager,
  tenantId: string,
  expedienteIds: ReadonlyArray<string | null | undefined>,
  checked = new Set<string>(),
): Promise<Set<string>> {
  for (const expedienteId of expedienteIds) {
    const id = expedienteId?.toLowerCase();
    if (!id || checked.has(id)) continue;
    checked.add(id);
    await port.assertCanScheduleInstallation(manager, tenantId, id);
  }
  return checked;
}
