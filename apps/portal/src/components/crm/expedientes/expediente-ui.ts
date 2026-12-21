import type { ExpedienteStatus } from '@/lib/api-client';
import { CustomerSegment } from '@iwana/shared';
import { getStageDisplay } from '@iwana/ui';
import { portalActiveBadgeVariant } from '@/lib/portal-status-badge-rules';

export type StatusBadgeVariant =
  | 'success'
  | 'warning'
  | 'error'
  | 'info'
  | 'neutral'
  | 'primary'
  | 'lime';

/**
 * Mapeo de estados legacy (eliminados en ADR-026) a sus equivalentes consolidados.
 * CONTACTADO → PRECALIFICADO
 * PENDIENTE_DATOS → PRECALIFICADO
 * VIABLE_COMERCIALMENTE → VALIDANDO_COBERTURA
 * PENDIENTE_DECISION → EN_COTIZACION
 */
const LEGACY_STATUS_MAP: Record<string, ExpedienteStatus> = {
  CONTACTADO: 'PRECALIFICADO',
  PENDIENTE_DATOS: 'PRECALIFICADO',
  VIABLE_COMERCIALMENTE: 'VALIDANDO_COBERTURA',
  PENDIENTE_DECISION: 'EN_COTIZACION',
};

// atajo: el texto de cada etapa sale de `StageBadge` (única fuente, §3.24) pero los tonos siguen aquí
// porque la ficha aún los usa; migran a `StageBadge` al revisar la ficha (P5).
const EXPEDIENTE_STATUS_VARIANT: Record<ExpedienteStatus, StatusBadgeVariant> = {
  NUEVO_POTENCIAL: 'info',
  PRECALIFICADO: 'primary',
  VALIDANDO_COBERTURA: 'primary',
  EN_COTIZACION: 'info',
  LISTO_PARA_INSTALACION: 'success',
  INSTALACION_AGENDADA: 'success',
  CLIENTE_ACTIVO: portalActiveBadgeVariant,
  DESCARTADO: 'neutral',
};

export const EXPEDIENTE_STATUS_META = Object.fromEntries(
  (Object.keys(EXPEDIENTE_STATUS_VARIANT) as ExpedienteStatus[]).map((status) => [
    status,
    { label: getStageDisplay(status).label, variant: EXPEDIENTE_STATUS_VARIANT[status] },
  ]),
) as Record<ExpedienteStatus, { label: string; variant: StatusBadgeVariant }>;

/**
 * Normaliza un estado (incluyendo legacy) a su equivalente consolidado.
 * Si el estado no existe en el mapa actual ni en el mapa legacy,
 * lo retorna tal cual para que el fallback lo maneje.
 */
/** Etapas con la instalación por delante: aquí el cierre a «Cliente activo» ocurre solo al terminar. */
export const INSTALLATION_STATUSES: ExpedienteStatus[] = [
  'LISTO_PARA_INSTALACION',
  'INSTALACION_AGENDADA',
];

export function normalizeStatus(status: string): string {
  return LEGACY_STATUS_MAP[status] ?? status;
}

export function getStatusBadgeVariant(status: string): StatusBadgeVariant {
  const normalized = normalizeStatus(status);
  return EXPEDIENTE_STATUS_META[normalized as ExpedienteStatus]?.variant ?? 'neutral';
}

export function formatExpedienteStatus(status: string): string {
  const normalized = normalizeStatus(status);
  return EXPEDIENTE_STATUS_META[normalized as ExpedienteStatus]?.label ?? 'Sin etapa';
}

/**
 * Obtiene los metadatos de estado de forma segura, normalizando estados legacy.
 * Retorna siempre un objeto válido con label y variant.
 */
export function getStatusMeta(status: string): { label: string; variant: StatusBadgeVariant } {
  const normalized = normalizeStatus(status);
  return (
    EXPEDIENTE_STATUS_META[normalized as ExpedienteStatus] ?? {
      label: 'Sin etapa',
      variant: 'neutral' as StatusBadgeVariant,
    }
  );
}

const DATE_UNAVAILABLE_LABEL = 'Fecha no disponible';

export function formatCrmDate(value: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
  }).format(new Date(value));
}

/**
 * «19 dic 2026»: fecha corta de la lámina y de la spec §9.3, en la zona de la empresa. Se arma por
 * partes porque el `short` de `es-CO` varía entre motores («19 de dic de 2026»). Sin zona
 * (cargando o con error) no se pinta con la del navegador: dice «Fecha no disponible», como el resto del portal.
 */
export function formatCrmShortDate(value: string, timeZone: string | null): string {
  if (!timeZone) return DATE_UNAVAILABLE_LABEL;
  const parts = new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('day')} ${part('month').replace('.', '')} ${part('year')}`;
}

export function formatCrmDateTime(value: string): string {
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

export const ACQUISITION_CHANNEL_OPTIONS = [
  { value: 'OFICINA', label: 'Visita a oficina' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'LLAMADA_ENTRANTE', label: 'Llamada entrante' },
  { value: 'LLAMADA_SALIENTE', label: 'Llamada saliente' },
  { value: 'REDES_SOCIALES', label: 'Redes sociales' },
  { value: 'REFERIDO_CLIENTE', label: 'Referido por cliente' },
  { value: 'REFERIDO_VENDEDOR', label: 'Referido por vendedor' },
  { value: 'REFERIDO_TECNICO', label: 'Referido por técnico' },
  { value: 'PUERTA_A_PUERTA', label: 'Puerta a puerta' },
  { value: 'EVENTO', label: 'Evento / feria' },
  { value: 'WEB', label: 'Formulario web' },
  { value: 'OTRO', label: 'Otro' },
] as const;

/** «Origen» es el nombre único del dato (P2); un origen no reconocido es «Otro», nunca el valor técnico. */
export function formatAcquisitionChannel(value: string | null | undefined): string {
  if (!value) {
    return 'Sin origen';
  }

  return ACQUISITION_CHANNEL_OPTIONS.find((option) => option.value === value)?.label ?? 'Otro';
}

export function getContactResultBadgeVariant(result: string): StatusBadgeVariant {
  const successResults = ['EXITOSO', 'SUCCESSFUL'];
  const warningResults = [
    'NO_CONTESTA',
    'NO_ANSWER',
    'BUZON',
    'VOICEMAIL',
    'OCUPADO',
    'BUSY',
    'REPROGRAMADO',
    'RESCHEDULED',
  ];
  const errorResults = ['NUMERO_INVALIDO', 'INVALID_NUMBER', 'RECHAZADO', 'REJECTED'];

  const normalized = result.toUpperCase();
  if (successResults.includes(normalized)) return 'success';
  if (warningResults.includes(normalized)) return 'warning';
  if (errorResults.includes(normalized)) return 'error';
  return 'neutral';
}

export function getContactChannelBadgeVariant(channel: string): StatusBadgeVariant {
  const primaryChannels = ['TELEFONO', 'PHONE', 'WHATSAPP', 'EMAIL', 'PRESENCIAL', 'IN_PERSON'];
  const normalized = channel.toUpperCase();
  return primaryChannels.includes(normalized) ? 'primary' : 'neutral';
}

export type ExpedienteTimelineKind =
  | 'contact'
  | 'responsibility'
  | 'attribution'
  | 'pipeline'
  | 'system';

export function getExpedienteTimelineKindMeta(kind: ExpedienteTimelineKind): { label: string } {
  switch (kind) {
    case 'contact':
      return { label: 'Intento de contacto' };
    case 'responsibility':
      return { label: 'Cambio de responsable' };
    case 'attribution':
      return { label: 'Atribución comercial' };
    case 'pipeline':
      return { label: 'Cambio de estado' };
    case 'system':
    default:
      return { label: 'Actividad del sistema' };
  }
}

export const PERSON_TYPE_OPTIONS = [
  { value: 'PERSONA_NATURAL', label: 'Persona natural' },
  { value: 'PERSONA_JURIDICA', label: 'Persona jurídica' },
] as const;

export const DOCUMENT_TYPE_OPTIONS = [
  { value: 'CC', label: 'Cédula de ciudadanía' },
  { value: 'CE', label: 'Cédula de extranjería' },
  { value: 'TI', label: 'Tarjeta de identidad' },
  { value: 'NIT', label: 'NIT' },
  { value: 'PASAPORTE', label: 'Pasaporte' },
  { value: 'PEP', label: 'PEP' },
  { value: 'PPT', label: 'PPT' },
  { value: 'OTRO', label: 'Otro' },
] as const;

export function formatPersonType(value: string): string {
  return PERSON_TYPE_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

export function formatDocumentType(value: string): string {
  return DOCUMENT_TYPE_OPTIONS.find((o) => o.value === value)?.label ?? value;
}

export const CUSTOMER_SEGMENT_OPTIONS: { value: CustomerSegment; label: string }[] = [
  { value: CustomerSegment.RESIDENTIAL, label: 'Residencial' },
  { value: CustomerSegment.SOHO, label: 'Micronegocio' },
  { value: CustomerSegment.PYME, label: 'PyME' },
  { value: CustomerSegment.CORPORATE, label: 'Corporativo' },
  { value: CustomerSegment.GOVERNMENT, label: 'Gobierno' },
  { value: CustomerSegment.WHOLESALE, label: 'Mayorista' },
];

export const TECHNICAL_VIABILITY_RESULT_OPTIONS = [
  { value: 'VIABLE', label: 'Viable' },
  { value: 'VALIDATION_REQUIRED', label: 'Validación técnica requerida' },
  { value: 'NOT_VIABLE', label: 'No viable' },
] as const;

export const TECHNOLOGY_OPTION_OPTIONS = [
  { value: 'FIBER', label: 'Fibra óptica' },
  { value: 'RADIO', label: 'Radio enlace' },
  { value: 'SATELLITE', label: 'Satelital' },
  { value: 'NETWORK_EXPANSION', label: 'Requiere expansión de red' },
  { value: 'COVERAGE_REINFORCEMENT', label: 'Refuerzo de cobertura' },
] as const;

export const TECHNICAL_CONFIDENCE_OPTIONS = [
  { value: 'HIGH', label: 'Alta' },
  { value: 'MEDIUM', label: 'Media' },
  { value: 'LOW', label: 'Baja' },
] as const;

export const EVALUATION_SOURCE_OPTIONS = [
  { value: 'MAP', label: 'Mapa' },
  { value: 'COMMERCIAL_REFERENCE', label: 'Referencia comercial' },
  { value: 'CUSTOMER_CALL', label: 'Llamada con cliente' },
  { value: 'TECHNICAL_SITE_VISIT', label: 'Visita técnica' },
] as const;

export const DEPARTAMENTOS = [
  {
    value: 'CUNDINAMARCA',
    label: 'Cundinamarca',
    municipios: [
      { value: 'EL_COLEGIO', label: 'El Colegio' },
      { value: 'SAN_ANTONIO_DEL_TEQUENDAMA', label: 'San Antonio del Tequendama' },
      { value: 'LA_MESA', label: 'La Mesa' },
      { value: 'TENA', label: 'Tena' },
      { value: 'ANAPOIMA', label: 'Anapoima' },
      { value: 'VIOTA', label: 'Viotá' },
    ],
  },
] as const;

export type DepartamentoCode = (typeof DEPARTAMENTOS)[number]['value'];
export type MunicipioCode = (typeof DEPARTAMENTOS)[number]['municipios'][number]['value'];

export const DEPARTAMENTO_DEFAULT: DepartamentoCode = 'CUNDINAMARCA';

export function getMunicipiosByDepartamento(departamento: string) {
  const depto = DEPARTAMENTOS.find((d) => d.value === departamento);
  return depto?.municipios ?? [];
}

export function getLabelByValue<T extends { value: string; label: string }>(
  options: readonly T[],
  value: string,
): string {
  return options.find((o) => o.value === value)?.label ?? value;
}

export function formatMunicipio(value: string): string {
  for (const depto of DEPARTAMENTOS) {
    const muni = depto.municipios.find((m) => m.value === value);
    if (muni) return muni.label;
  }
  return value;
}

export function formatDepartamento(value: string): string {
  return getLabelByValue(DEPARTAMENTOS, value);
}
