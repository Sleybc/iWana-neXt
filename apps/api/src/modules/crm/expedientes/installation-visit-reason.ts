import type { InstallationVisitOutcome } from '../../wfm/ports/wfm-installation-visit-read.port';

/** Motivos fijos del cambio de etapa que sigue a la visita (spec MOD05 2026-12-21, R6). */
export const INSTALLATION_VISIT_SCHEDULED_REASON = 'Visita de instalación agendada.';

/** `causeLabel` es la etiqueta del catálogo de causas; el texto libre de la visita nunca llega. */
export function installationVisitReturnReason({
  result,
  causeLabel,
}: InstallationVisitOutcome): string {
  if (causeLabel) return `Instalación no realizada: ${causeLabel}.`;
  return result === 'NOT_PERFORMED' ? 'Instalación no realizada.' : 'Visita cancelada.';
}
