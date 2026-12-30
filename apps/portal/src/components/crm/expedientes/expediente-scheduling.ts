import type { CompletenessMissingRequirement, ExpedienteStatus } from '@/lib/api-client';

const INSTALLATION_REQUIRED_OPERATIONAL_REFS = new Set([
  'ticket vinculado',
  'orden de trabajo vinculada',
]);

interface ScheduleInstallationEligibilityInput {
  status: ExpedienteStatus;
  canTransition: boolean;
}

export function canScheduleInstallation({
  status,
  canTransition,
}: ScheduleInstallationEligibilityInput): boolean {
  return status === 'LISTO_PARA_INSTALACION' && canTransition;
}

// «Teléfono primario» va en medio de la frase; una sigla como «NIT» conserva sus mayúsculas.
export function inSentence(label: string): string {
  return /^\p{Lu}\p{Ll}/u.test(label)
    ? label.charAt(0).toLocaleLowerCase('es-CO') + label.slice(1)
    : label;
}

/** «No viable» bloquea, pero no es un dato que falte: no lleva «falta» delante. */
export const NOT_VIABLE_FIELD_KEY = 'feasibilityNotViable';

/** «Falta: a, b y c.», con el texto propio de «No viable» (spec MOD05 2026-12-29, §2 y §4). */
function describeMissing(blockers: readonly CompletenessMissingRequirement[], lead = 'Falta') {
  const notViable = blockers.some((item) => item.fieldKey === NOT_VIABLE_FIELD_KEY);
  const labels = blockers
    .filter((item) => item.fieldKey !== NOT_VIABLE_FIELD_KEY)
    .map((item) => inSentence(item.fieldLabel));
  const list = new Intl.ListFormat('es-CO', { type: 'conjunction' }).format(labels);
  if (!notViable) return `${lead}: ${list}.`;
  const rest = labels.length > 0 ? ` Además falta: ${list}.` : '';
  return `La viabilidad técnica es «No viable». Corrige la evaluación o descarta la oportunidad.${rest}`;
}

/** «Para … falta: a, b y c.» */
export function describeInstallationBlock(
  purpose: string,
  blockers: readonly CompletenessMissingRequirement[],
): string {
  return describeMissing(blockers, `Para ${purpose} falta`);
}

/** Aviso de Programación cuando la oportunidad no admite coordinar la visita. */
export function getInstallationBlockedMessage(
  status: ExpedienteStatus,
  blockers: readonly CompletenessMissingRequirement[] = [],
): string {
  const purpose = 'coordinar la visita';
  if (status === 'LISTO_PARA_INSTALACION') {
    return blockers.length > 0
      ? describeInstallationBlock(purpose, blockers)
      : 'No se puede coordinar la visita. Revisa los datos en la ficha de la oportunidad.';
  }
  const stage = `Para ${purpose}, la oportunidad debe pasar a Listo para instalación.`;
  // La primera frase ya dice para qué: el detalle no la repite.
  return blockers.length > 0 ? `${stage} ${describeMissing(blockers)}` : stage;
}

function normalizeRequirementLabel(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLocaleLowerCase('es-CO');
}

export function hasMissingOperationalRefsForInstallation(missingFields: string[]): boolean {
  const normalized = new Set(missingFields.map((field) => normalizeRequirementLabel(field)));

  return Array.from(INSTALLATION_REQUIRED_OPERATIONAL_REFS).some((requiredField) =>
    normalized.has(requiredField),
  );
}
