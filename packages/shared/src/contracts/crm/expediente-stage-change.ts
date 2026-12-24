import { ExpedienteStatus } from '../../enums/crm/expediente-status.enum';

/**
 * Cambios de etapa que puede pedir una persona (ADR-026): «Descartado» solo se deja con
 * «Reactivar oportunidad» y «Cliente activo» solo pasa a «Descartado». `from === to` no es un cambio.
 */
export function isManualStageChangeAllowed(from: ExpedienteStatus, to: ExpedienteStatus): boolean {
  if (from === to) return true;
  if (from === ExpedienteStatus.DESCARTADO) return false;
  if (from === ExpedienteStatus.CLIENTE_ACTIVO) return to === ExpedienteStatus.DESCARTADO;
  return true;
}
