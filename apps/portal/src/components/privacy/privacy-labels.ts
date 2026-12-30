import {
  addColombiaBusinessDays,
  isColombiaBusinessDay,
  type DataPurpose,
  type ErasureBlocker,
  type ErasureCategory,
  type LegalTextType,
  type PrivacyMark,
  type RequestKind,
  type RequestLegalBasis,
  type RequestRight,
  type RequestStatus,
  type RequesterKind,
  type ResponseChannel,
  type RetentionCaseErrorCode,
  type RetentionCaseType,
  type RetentionDecisionReason,
  type RetentionExpiryReason,
  type RequestSummary,
  DocumentTypeParty,
} from '@iwana/shared';

export const PRIVACY_REQUEST_KINDS: ReadonlyArray<{ value: RequestKind; label: string }> = [
  { value: 'CONSULTA', label: 'Consulta' },
  { value: 'RECLAMO', label: 'Reclamo' },
  { value: 'SUPLANTACION', label: 'Reporte de suplantación' },
];

export const PRIVACY_REQUEST_RIGHTS: ReadonlyArray<{ value: RequestRight; label: string }> = [
  { value: 'CONOCER', label: 'Conocer los datos' },
  { value: 'ACTUALIZAR', label: 'Actualizar los datos' },
  { value: 'RECTIFICAR', label: 'Corregir los datos' },
  { value: 'SUPRIMIR', label: 'Eliminar los datos' },
  { value: 'REVOCAR', label: 'Retirar una autorización' },
  { value: 'PRUEBA_AUTORIZACION', label: 'Solicitar copia de una autorización' },
  { value: 'INCUMPLIMIENTO', label: 'Reportar un incumplimiento' },
];

export const PRIVACY_REQUEST_STATUSES: ReadonlyArray<{ value: RequestStatus; label: string }> = [
  { value: 'RADICADA', label: 'Recibida' },
  { value: 'INCOMPLETA', label: 'Necesita información' },
  { value: 'DESISTIDA', label: 'Cerrada por falta de respuesta' },
  { value: 'EN_TRAMITE', label: 'En trámite' },
  { value: 'PRORROGADA', label: 'Con plazo ampliado' },
  { value: 'RESUELTA', label: 'Respondida' },
  { value: 'NO_PROCEDENTE', label: 'No procede' },
  { value: 'TRASLADADA', label: 'Trasladada' },
];

export const REQUESTER_KIND_OPTIONS: ReadonlyArray<{ value: RequesterKind; label: string }> = [
  { value: 'TITULAR', label: 'Titular de los datos' },
  { value: 'CAUSAHABIENTE', label: 'Causahabiente' },
  { value: 'REPRESENTANTE', label: 'Representante' },
  { value: 'APODERADO', label: 'Apoderado' },
];

export const RESPONSE_CHANNEL_OPTIONS: ReadonlyArray<{ value: ResponseChannel; label: string }> = [
  { value: 'EMAIL', label: 'Correo electrónico' },
  { value: 'CORREO_FISICO', label: 'Correo físico' },
  { value: 'PRESENCIAL', label: 'Entrega presencial' },
  { value: 'PORTAL_ISP', label: 'Portal de la empresa' },
];

export const ERASURE_CATEGORY_OPTIONS: ReadonlyArray<{ value: ErasureCategory; label: string }> = [
  { value: 'IDENTIFICACION', label: 'Identificación' },
  { value: 'CONTACTO', label: 'Contacto' },
  { value: 'UBICACION', label: 'Ubicación' },
  { value: 'FISCAL', label: 'Información fiscal' },
  { value: 'COMERCIAL', label: 'Información comercial' },
  { value: 'EVIDENCIA_CONSENTIMIENTO', label: 'Evidencia de autorización' },
  { value: 'CUENTA_USUARIO', label: 'Cuenta de usuario' },
  { value: 'EVIDENCIA_DOCUMENTAL', label: 'Documentos adjuntos' },
  { value: 'OPERACION_CAMPO', label: 'Operación y soporte' },
];

export const ERASURE_BLOCKER_LABELS: Record<ErasureBlocker, string> = {
  IDENTITY_NOT_VERIFIED: 'La identidad de quien solicita aún no está verificada.',
  TITULAR_NOT_ASSIGNED: 'Falta asignar la ficha del titular.',
  TITULAR_DOCUMENT_REVIEW:
    'Hay datos que pueden ser de esta persona, pero su documento no basta para confirmarlo.',
  INVALID_STATUS: 'La solicitud no está en un estado que permita resolverla.',
  CONSERVATION_DUTY: 'Existe un deber de conservación vigente para estos datos.',
  UNRECONCILED_TITULAR: 'No fue posible conciliar los datos con una única persona titular.',
  SUPPLIER_PROFILE_LINKED: 'La persona titular también es proveedor; requiere resolución manual.',
  ACTIVE_USER_ACCOUNT: 'La persona titular tiene una cuenta de usuario activa.',
  TOO_MANY_CANDIDATES:
    'Hay demasiados expedientes para resolver desde la pantalla. Usa el procedimiento de emergencia del Oficial de protección de datos',
};

export const IDENTITY_METHOD_OPTIONS = [
  { value: 'DOCUMENTO_PRESENCIAL', label: 'Validación presencial del documento' },
  { value: 'COPIA_DOCUMENTO', label: 'Copia del documento' },
  { value: 'PODER_O_REPRESENTACION', label: 'Poder o documento de representación' },
  { value: 'DECLARACION_CAUSAHABIENTE', label: 'Declaración de causahabiente' },
] as const;

export const LEGAL_BASIS_OPTIONS: ReadonlyArray<{ value: RequestLegalBasis; label: string }> = [
  { value: 'DEBER_LEGAL_CONSERVACION', label: 'Deber legal de conservar la información' },
  { value: 'DEBER_CONTRACTUAL', label: 'Obligación contractual vigente' },
  {
    value: 'SOLICITANTE_NO_LEGITIMADO',
    label: 'La persona solicitante no está autorizada para este trámite',
  },
  { value: 'OTRO', label: 'Otro motivo (requiere explicación)' },
];

export const DATA_PURPOSE_LABELS: Record<DataPurpose, string> = {
  TRATAMIENTO_CONTRACTUAL: 'Prestación del servicio, facturación y soporte',
  CONTACTO_COMERCIAL: 'Ofertas y novedades',
  REPORTE_CENTRALES_RIESGO: 'Reporte a centrales de riesgo',
  DATOS_BIOMETRICOS: 'Datos biométricos',
};

export const DOCUMENT_TYPE_LABELS: Record<DocumentTypeParty, string> = {
  [DocumentTypeParty.CC]: 'Cédula de ciudadanía',
  [DocumentTypeParty.CE]: 'Cédula de extranjería',
  [DocumentTypeParty.NIT]: 'NIT',
  [DocumentTypeParty.PASAPORTE]: 'Pasaporte',
  [DocumentTypeParty.TI]: 'Tarjeta de identidad',
  [DocumentTypeParty.RUT]: 'RUT',
  [DocumentTypeParty.OTHER]: 'Otro documento',
};

export const DOCUMENT_TYPE_OPTIONS = (
  Object.entries(DOCUMENT_TYPE_LABELS) as Array<[DocumentTypeParty, string]>
).map(([value, label]) => ({ value, label }));

export const RESPONSE_CHANNEL_LABELS: Record<ResponseChannel, string> = {
  EMAIL: 'Correo electrónico',
  CORREO_FISICO: 'Correo físico',
  PRESENCIAL: 'Entrega presencial',
  PORTAL_ISP: 'Portal de la empresa',
};

export function getPurposeLabel(purpose: DataPurpose | null | undefined): string {
  return purpose ? DATA_PURPOSE_LABELS[purpose] : '—';
}

export const MARK_LABELS: Record<PrivacyMark, string> = {
  RECLAMO_EN_TRAMITE: 'Reclamo en trámite',
  VICTIMA_FALSEDAD_PERSONAL: 'Reporte de suplantación activo',
  DATOS_BLOQUEADOS: 'Datos restringidos por conservación',
};

export const LEGAL_TEXT_TYPE_LABELS: Record<LegalTextType, string> = {
  POLITICA_TRATAMIENTO: 'Política de tratamiento de datos',
  AVISO_PRIVACIDAD: 'Aviso de privacidad',
  AUTORIZACION: 'Autorización para el uso de datos',
  CONTRATO_SERVICIO: 'Contrato de servicio',
};

export const RETENTION_CASE_TYPE_LABELS: Record<RetentionCaseType, string> = {
  TITULAR: 'Titular',
  PROSPECT: 'Oportunidad descartada',
  REQUEST: 'Solicitud cerrada',
};

export const RETENTION_DECISION_REASON_LABELS: Record<RetentionDecisionReason, string> = {
  RETENTION_PERIOD_ENDED: 'Se cumplió el plazo y no hay otra razón para conservarlos',
  DEFERRED_ERASURE: 'Completa una eliminación que se había aplazado',
};

export const RETENTION_REVIEW_REASON_LABELS: Record<RetentionExpiryReason, string> = {
  OPEN_CONTRACT: 'Tiene un contrato abierto',
  CONTRACT_RETENTION: 'El contrato aún está en plazo de conservación',
  FISCAL_RETENTION: 'Hay documentos contables en plazo de conservación',
  PQR_RETENTION: 'Tiene una PQR pendiente o en plazo de conservación',
  PROSPECT_UNRECONCILED: 'La oportunidad no tiene una fecha de descarte verificable',
  REQUEST_ACTIVE_HOLD: 'Hay otra solicitud o una tarea sin cerrar',
  REQUEST_CHANGED: 'La solicitud cambió desde la revisión',
  MARK_NOT_ACTIVE: 'Los datos ya no están restringidos',
  MISSING_REQUEST_CLOSURE: 'La solicitud no tiene fecha de cierre',
  MISSING_POLICY: 'Falta definir un periodo de conservación',
  PORT_UNAVAILABLE: 'No se pudo consultar otra parte del sistema',
  UNRECONCILED_SCOPE: 'No se pudo confirmar que todos los datos sean de la misma persona',
  ACTIVE_ACCOUNT: 'La persona tiene una cuenta de usuario activa',
  SUPPLIER_LINKED: 'La persona también es proveedor',
  TOO_MANY_CANDIDATES: 'Hay demasiadas oportunidades relacionadas',
  PARTICIPANT_ERROR: 'Ocurrió un error al revisar el caso',
  RESIDUAL_MISMATCH: 'La comprobación encontró datos sin eliminar; no se aplicaron cambios',
  CLASSIFICATION_INVALID: 'La clasificación del traslado no es válida',
  SCHEMA_INCOMPATIBLE: 'Hay una actualización del sistema pendiente',
  CONTRACT_UNRECONCILED: 'Un contrato terminado no tiene fecha de terminación válida',
  FISCAL_UNRECONCILED: 'Un documento contable no tiene fecha de emisión válida',
};

export function getRetentionReviewReasonLabel(reason: string | null | undefined): string {
  return (
    (reason && RETENTION_REVIEW_REASON_LABELS[reason as RetentionExpiryReason]) ||
    'Motivo por identificar'
  );
}

/** Texto por código: el mensaje del servidor nunca se pinta. */
const RETENTION_ERROR_MESSAGES: Record<
  Exclude<RetentionCaseErrorCode, 'RETENTION_REVIEW_REQUIRED'>,
  string
> = {
  RETENTION_REASON_NOT_ALLOWED: 'Ese motivo no aplica a este caso. Elige otro.',
  RETENTION_CASE_NOT_FOUND: 'Este caso ya no está en la lista. No se cambió ningún dato.',
  RETENTION_ALREADY_DONE: 'Otra persona ya resolvió este caso.',
  RETENTION_DUTY_APPEARED:
    'Ahora hay un deber de conservación vigente. No se borró nada. El caso salió de la lista.',
  RETENTION_NOT_DUE: 'El caso cambió y ya no cumple el plazo. No se borró nada.',
  RETENTION_CASE_IN_USE: 'Otra persona está usando estos registros. Inténtalo en unos minutos.',
  RETENTION_REVIEW_RUNNING: 'La revisión diaria está en ejecución. Inténtalo en unos minutos.',
  RETENTION_ATTEMPT_FAILED:
    'No se completó la operación y el caso quedó en «En revisión». Es posible que algún archivo adjunto ya se haya eliminado. Vuelve a intentarlo.',
  RETENTION_AUDIT_UNAVAILABLE:
    'No fue posible dejar constancia de la acción, así que no se ejecutó.',
};

export function getRetentionErrorMessage(
  status: number | undefined,
  code: string | undefined,
  reviewReason?: string | null,
): string {
  if (code === 'RETENTION_REVIEW_REQUIRED')
    return `Apareció una duda. No se borró nada. El caso pasó a «En revisión»: ${getRetentionReviewReasonLabel(reviewReason)}.`;
  const known = RETENTION_ERROR_MESSAGES[code as keyof typeof RETENTION_ERROR_MESSAGES];
  if (known) return known;
  if (status === 403) return 'No tienes permiso para realizar esta acción.';
  if (status === 400) return 'Revisa el motivo y la confirmación.';
  return 'No fue posible completar la acción. Inténtalo de nuevo.';
}

export function getLabel<T extends string>(
  items: ReadonlyArray<{ value: T; label: string }>,
  value: T | null | undefined,
): string {
  return items.find((item) => item.value === value)?.label ?? 'Otro';
}

export function getTodayInBogota(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '00';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function formatCivilDate(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(`${value.slice(0, 10)}T12:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf())) return '—';
  return new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Bogota',
  }).format(parsed);
}

export function formatLocalDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return '—';
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Bogota',
  }).format(parsed);
}

function addCivilDays(value: string, days: number): string {
  const date = new Date(`${value}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function businessDaysBetween(start: string, end: string): number {
  if (end <= start) return 0;
  let current = start;
  let count = 0;
  while (current < end && count < 3660) {
    current = addCivilDays(current, 1);
    if (isColombiaBusinessDay(current)) count += 1;
  }
  return count;
}

export function getDueLabel(
  request: Pick<RequestSummary, 'dueAt' | 'extendedUntil' | 'isOverdue' | 'status'>,
  today = getTodayInBogota(),
): { label: string; tone: 'error' | 'warning' | 'neutral' } {
  const isClosed = ['DESISTIDA', 'RESUELTA', 'NO_PROCEDENTE', 'TRASLADADA'].includes(
    request.status,
  );
  if (isClosed)
    return { label: getLabel(PRIVACY_REQUEST_STATUSES, request.status), tone: 'neutral' };
  if (request.isOverdue) return { label: 'Vencida', tone: 'error' };

  const dueDate = request.extendedUntil ?? request.dueAt;
  if (dueDate <= today) return { label: 'Vence hoy', tone: 'warning' };
  const days = businessDaysBetween(today, dueDate);
  if (days <= 2) {
    return {
      label: days === 0 ? 'Vence hoy' : `Vence en ${days} ${days === 1 ? 'día' : 'días'} hábiles`,
      tone: 'warning',
    };
  }
  return { label: 'En plazo', tone: 'neutral' };
}

export function calculateBusinessDeadline(start: string, days: number): string {
  return addColombiaBusinessDays(start, days);
}

export function maskDocument(value: string): string {
  if (value.length < 5) return '••••';
  return `${'•'.repeat(Math.max(4, value.length - 4))}${value.slice(-4)}`;
}
