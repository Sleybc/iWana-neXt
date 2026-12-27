import {
  SLA_POLICY_MAX_MINUTES,
  SLA_POLICY_RESOLUTION_BEFORE_RESPONSE_MESSAGE,
  SLA_POLICY_TICKET_TYPES,
  TicketPriority,
  type SlaPolicy,
  type TicketType,
} from '@iwana/shared';
import {
  getAssuranceTicketPriorityLabel,
  getAssuranceTicketTypeLabel,
} from '@/components/assurance/assurance-labels';

/** Textos de «Tiempos de atención» (spec MOD00 §14.1 y §14.2). */
export const SERVICE_TIMES_COPY = {
  title: 'Tiempos de atención',
  description:
    'Cuánto tarda la empresa en responder y en resolver cada caso de soporte. Se cuentan horas corridas, incluidas noches, domingos y festivos.',
  listTitle: 'Reglas activas',
  precedence:
    'Si varias sirven para un caso, gana la primera de la lista: tipo y prioridad, solo tipo, solo prioridad y «Todos los demás casos».',
  add: 'Agregar regla',
  emptyTitle: 'Aún no hay tiempos de atención',
  emptyMessage: 'Los casos se registran sin plazo de respuesta ni de solución.',
  emptyAction: 'Crear la primera regla',
  scopeColumn: 'Se aplica a',
  firstResponse: 'Primera respuesta',
  resolution: 'Solución',
  change: 'Cambiar',
  otherCases: 'Todos los demás casos',
  anyType: 'Cualquier tipo',
  anyPriority: 'Cualquier prioridad',
  gapTitle: 'Hay casos sin plazo',
  pqrTitle: 'Peticiones, quejas y reclamos (PQR)',
  pqrBadge: 'Fijado por norma',
  pqrTerm: '15 días hábiles',
  pqrDetail:
    'Resolución CRC 5050 de 2016, artículo 2.1.24.3. Se cuenta desde el día hábil siguiente a la presentación. Las reglas de arriba no se aplican a las PQR: hoy no tienen un plazo propio de primera respuesta.',
  loadError: 'No pudimos cargar las reglas',
  loadErrorHint: 'Revisa la conexión e intenta de nuevo.',
  retry: 'Reintentar',
  newTitle: 'Nueva regla',
  editTitle: 'Cambiar regla',
  typeLabel: 'Tipo de caso',
  priorityLabel: 'Prioridad',
  firstResponseUnit: 'Unidad de primera respuesta',
  resolutionUnit: 'Unidad de la solución',
  noRule: 'Sin regla',
  effect:
    'Se aplica a los casos que se registren desde ahora. Un caso abierto conserva sus plazos, salvo que le cambien la prioridad: entonces se recalculan con la regla vigente, desde su registro.',
  create: 'Crear regla',
  save: 'Guardar cambios',
  cancel: 'Cancelar',
  saving: 'Guardando…',
  errorPositive: 'Escribe un número mayor que cero.',
  errorInteger: 'Escribe un número entero de minutos.',
  errorMaximum: 'El plazo no puede pasar de un año (8.760 horas).',
  errorOrder: SLA_POLICY_RESOLUTION_BEFORE_RESPONSE_MESSAGE,
  errorTaken: 'Ya hay una regla activa para esos casos. Cambia esa regla.',
  conflictTitle: 'Otra persona cambió esta regla',
  conflictMessage: 'No guardamos nada. Revisa la regla vigente.',
  goneTitle: 'Esta regla ya no está activa',
  goneMessage: 'No guardamos nada. Cierra y revisa las reglas activas.',
  saveError: 'No se pudo guardar la regla',
  saveErrorHint: 'Revisa la conexión e intenta de nuevo.',
  deactivate: 'Desactivar regla',
  deactivateTitle: '¿Desactivar esta regla?',
  deactivateDescription:
    'Los casos nuevos usarán la siguiente regla que les sirva; si no hay, quedarán sin plazo. Los casos ya registrados conservan sus plazos.',
  created: 'Regla creada',
  saved: 'Cambios guardados',
  deactivated: 'Regla desactivada',
} as const;

export type DurationUnit = 'minutes' | 'hours';

export interface DurationDraft {
  value: string;
  unit: DurationUnit;
}

export const DURATION_UNIT_OPTIONS = [
  { value: 'minutes', label: 'minutos' },
  { value: 'hours', label: 'horas' },
];

const numberFormat = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 4 });
const listFormat = new Intl.ListFormat('es', { type: 'conjunction' });

/** Horas solo si son exactas: 90 se muestra «90 minutos», nunca redondeado. */
export function formatDuration(minutes: number): string {
  const inHours = minutes % 60 === 0 && minutes !== 0;
  const amount = inHours ? minutes / 60 : minutes;
  const unit = inHours ? 'hora' : 'minuto';
  return `${numberFormat.format(amount)} ${unit}${amount === 1 ? '' : 's'}`;
}

/** Misma regla que `formatDuration`: lo que se ve es lo que se edita. */
export function toDurationDraft(minutes: number): DurationDraft {
  return minutes % 60 === 0
    ? { value: String(minutes / 60), unit: 'hours' }
    : { value: String(minutes), unit: 'minutes' };
}

/** Minutos escritos, sin redondear; `NaN` si no hay un número. */
export function draftMinutes({ value, unit }: DurationDraft): number {
  if (!value.trim()) return Number.NaN;

  const minutes = Number(value.replace(',', '.')) * (unit === 'hours' ? 60 : 1);
  // Solo absorbe el error binario (1,15 h = 68,999… min).
  return Math.abs(minutes - Math.round(minutes)) < 1e-6 ? Math.round(minutes) : minutes;
}

export function durationError(minutes: number): string | undefined {
  if (!(minutes > 0)) return SERVICE_TIMES_COPY.errorPositive;
  if (minutes > SLA_POLICY_MAX_MINUTES) return SERVICE_TIMES_COPY.errorMaximum;
  if (!Number.isInteger(minutes)) return SERVICE_TIMES_COPY.errorInteger;
  return undefined;
}

export interface SlaScope {
  appliesToType: TicketType | null;
  appliesToPriority: TicketPriority | null;
}

export function formatScope({ appliesToType, appliesToPriority }: SlaScope): string {
  const priority = appliesToPriority
    ? getAssuranceTicketPriorityLabel(appliesToPriority).toLowerCase()
    : null;

  if (appliesToType) {
    const type = getAssuranceTicketTypeLabel(appliesToType);
    return priority ? `${type}, prioridad ${priority}` : `${type}, cualquier prioridad`;
  }

  return priority ? `Prioridad ${priority}` : SERVICE_TIMES_COPY.otherCases;
}

export const sameScope = (left: SlaScope, right: SlaScope) =>
  left.appliesToType === right.appliesToType && left.appliesToPriority === right.appliesToPriority;

const PRIORITIES_BY_SEVERITY = [
  TicketPriority.CRITICAL,
  TicketPriority.URGENT,
  TicketPriority.HIGH,
  TicketPriority.NORMAL,
  TicketPriority.LOW,
];

/**
 * Prioridades con algún tipo de caso al que no le sirve ninguna regla activa. Una regla sirve si su
 * tipo y su prioridad coinciden o están en «cualquiera», como en la precedencia del servidor.
 */
export function uncoveredPriorities(policies: readonly SlaPolicy[]): TicketPriority[] {
  return PRIORITIES_BY_SEVERITY.filter((priority) =>
    SLA_POLICY_TICKET_TYPES.some(
      (type) =>
        !policies.some(
          (policy) =>
            (policy.appliesToType === null || policy.appliesToType === type) &&
            (policy.appliesToPriority === null || policy.appliesToPriority === priority),
        ),
    ),
  );
}

export function formatGapMessage(priorities: readonly TicketPriority[]): string {
  const list = listFormat.format(
    priorities.map((priority) => getAssuranceTicketPriorityLabel(priority).toLowerCase()),
  );
  return `Sin regla propia: prioridad ${list}. Agrega una regla para «${SERVICE_TIMES_COPY.otherCases}».`;
}
