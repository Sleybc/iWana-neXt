import {
  AccessPermissionKey,
  MIGRATION_ERROR_CODES,
  MIGRATION_IMPORT_LIMITS,
  MIGRATION_PURGE_MAX_DAYS,
  MIGRATION_PURGE_POSTPONE_DAYS,
  MigrationRevertBlockerSchema,
  SUBSCRIBER_NOTE_BODY_MAX_LENGTH,
  TICKET_ATTACHMENTS_MAX_PER_COMMENT,
  type MigrationBatchReport,
  type MigrationBatchStatus,
  type MigrationBatchSummary,
  type MigrationCandidateWithheldReason,
  type MigrationEntity,
  type MigrationErrorCode,
  type MigrationFileRejectionReason,
  type MigrationMappingAction,
  type MigrationMappingKind,
  type MigrationObservation,
  type MigrationProcessingState,
  type MigrationPurgePostponeDays,
  type MigrationPurgePostponeReason,
  type MigrationRejectionReason,
  type MigrationRevertBlockReason,
  type MigrationRevertBlocker,
  type MigrationTicketAttachmentSkipReason,
} from '@iwana/shared';
import { ApiError } from '@/lib/api-client';

/**
 * Vocabulario visible de «Importaciones» (ADR-110; plan 2026-11-12 bloque F). Ningún código
 * interno llega a la pantalla: todo estado, motivo o tipo pasa por estas tablas.
 */
export const MIGRATION_SETTINGS_HREF = '/dashboard/settings/imports';

/** La página y su tarjeta de Ajustes se muestran con cualquiera de las tres claves (cada sección usa la suya). */
export const MIGRATION_PAGE_PERMISSIONS = [
  AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE,
  AccessPermissionKey.MIGRATION_USERS_IMPORT_MANAGE,
  AccessPermissionKey.MIGRATION_UISP_CONNECTION_MANAGE,
] as const;

export function migrationBatchHref(batchId: string): string {
  return `${MIGRATION_SETTINGS_HREF}/${encodeURIComponent(batchId)}`;
}

export const MIGRATION_COPY = {
  pageTitle: 'Importaciones',
  pageSubtitle:
    'Trae suscriptores, servicios, facturas, pagos, tickets y soportes desde UISP. Cada lote se simula primero; nada pasa a iWana hasta que lo promuevas.',
  forbiddenTitle: 'No tienes acceso a las importaciones',
  forbiddenDescription:
    'Tu usuario no tiene acceso a las importaciones. Si lo necesitas, pide a un administrador que te lo asigne.',
} as const;

type BadgeVariant = 'success' | 'warning' | 'error' | 'info' | 'neutral' | 'primary';

export const MIGRATION_BATCH_STATUS_LABELS: Record<
  MigrationBatchStatus,
  { label: string; variant: BadgeVariant }
> = {
  SIMULADO: { label: 'Simulado', variant: 'info' },
  CARGADO: { label: 'Promoviendo', variant: 'warning' },
  PROMOVIDO: { label: 'Promovido', variant: 'primary' },
  CONCILIADO: { label: 'Conciliado', variant: 'success' },
  REVERTIDO: { label: 'Revertido', variant: 'neutral' },
};

/**
 * Estado visible del lote: el procesamiento en curso o fallido de la simulación prevalece sobre
 * el estado persistido (`counts.procesamiento`).
 */
export function migrationBatchStatusPresentation(
  status: MigrationBatchStatus,
  processing: MigrationProcessingState,
  promotionProcessing?: MigrationProcessingState,
): { label: string; variant: BadgeVariant } {
  if (status === 'CARGADO' && promotionProcessing === 'FALLIDO') {
    return { label: 'Promoción fallida', variant: 'error' };
  }
  if (processing === 'PENDIENTE') return { label: 'Procesando', variant: 'warning' };
  if (processing === 'FALLIDO') return { label: 'Procesamiento fallido', variant: 'error' };
  return MIGRATION_BATCH_STATUS_LABELS[status];
}

/**
 * Se puede eliminar un lote simulado (con la simulación terminada) o revertido (ADR-110 v1.4
 * D16); los cargados, promovidos o conciliados se revierten primero.
 */
export function isBatchDeletable(
  batch: Pick<MigrationBatchSummary, 'status' | 'processing'>,
): boolean {
  return (
    (batch.status === 'SIMULADO' && batch.processing !== 'PENDIENTE') ||
    batch.status === 'REVERTIDO'
  );
}

/**
 * Texto visible del valor de UISP de un pendiente: su nombre si lo hay; el ciclo como «Día N
 * del mes»; el método de pago sin nombre con un código corto, no el UUID completo.
 */
export function migrationPendingValueLabel(value: {
  kind: MigrationMappingKind;
  externalValue: string;
  externalLabel: string | null;
}): string {
  if (value.externalLabel) return value.externalLabel;
  if (value.kind === 'CICLO' && /^\d{1,2}$/u.test(value.externalValue)) {
    return `Día ${Number(value.externalValue)} del mes`;
  }
  if (value.kind === 'METODO_PAGO' && value.externalValue.length > 12) {
    return `Método de UISP sin nombre (${value.externalValue.slice(0, 8)})`;
  }
  return value.externalValue;
}

export function isBatchInProgress(
  batch: Pick<MigrationBatchSummary, 'status' | 'processing' | 'promotionProcessing'>,
): boolean {
  return (
    batch.processing === 'PENDIENTE' ||
    (batch.status === 'CARGADO' && batch.promotionProcessing !== 'FALLIDO')
  );
}

export const MIGRATION_ENTITY_LABELS: Record<MigrationEntity, string> = {
  SUSCRIPTOR: 'Suscriptores',
  CONTRATO: 'Servicios',
  DOCUMENTO_COBRO: 'Facturas',
  PAGO: 'Pagos',
  TICKET: 'Tickets',
  SOPORTE_DOCUMENTAL: 'Soportes documentales',
  TAREA: 'Tareas',
};

export const MIGRATION_REJECTION_REASON_LABELS: Record<MigrationRejectionReason, string> = {
  DATOS_INVALIDOS: 'Datos con formato no válido',
  TITULAR_EXISTENTE: 'El suscriptor ya existe en iWana',
  TITULAR_ANONIMIZADO: 'Sus datos se suprimieron en iWana y no se vuelve a importar',
  DEPENDE_DE_TITULAR_RECHAZADO: 'Su suscriptor no se pudo importar',
  PLAN_SIN_EQUIVALENCIA: 'Plan sin equivalencia',
  METODO_PAGO_SIN_EQUIVALENCIA: 'Método de pago sin equivalencia',
  CICLO_SIN_EQUIVALENCIA: 'Ciclo de facturación sin equivalencia',
  ETIQUETA_SIN_EQUIVALENCIA: 'Etiqueta sin equivalencia',
  TITULAR_BLOQUEADO: 'Los datos del titular están bloqueados',
  EXTERNAL_ID_DUPLICADO: 'Registro repetido en el lote',
  DATOS_OBLIGATORIOS_AUSENTES: 'Faltan datos obligatorios del suscriptor',
  SIN_CONTRATO_ASOCIADO: 'Sin servicio al que asociarlo',
  MONTO_O_FECHA_INVALIDOS: 'Monto o fecha no admitidos',
  ARCHIVO_AUSENTE: 'El archivo ya no está en el lote',
  TITULAR_VINCULADO_A_OTRO_CLIENTE: 'El suscriptor ya está enlazado a otro cliente de UISP',
};

export const MIGRATION_FILE_REJECTION_LABELS: Record<MigrationFileRejectionReason, string> = {
  ZIP_INVALIDO: 'Archivo ZIP dañado o no válido',
  ZIP_DEMASIADO_GRANDE: 'Archivo demasiado grande al descomprimir',
  ZIP_DEMASIADAS_ENTRADAS: 'Archivo con demasiados elementos',
  ZIP_RUTA_NO_PERMITIDA: 'Archivo con rutas no permitidas',
  ZIP_COMPRESION_SOSPECHOSA: 'Archivo con compresión sospechosa',
  ZIP_ENLACE_SIMBOLICO: 'Archivo con enlaces no permitidos',
  CLIENTE_AUSENTE: 'El archivo no trae los datos del cliente',
  JSON_INVALIDO: 'Datos del cliente ilegibles',
  CLIENTE_REPETIDO: 'Cliente repetido en el lote',
};

export const MIGRATION_OBSERVATION_LABELS: Record<MigrationObservation, string> = {
  DATOS_FISCALES_INCOMPLETOS: 'Suscriptores con datos tributarios incompletos',
  COORDENADAS_FUERA_DE_COLOMBIA: 'Ubicaciones fuera de Colombia',
  ESTRATO_PENDIENTE_EVIDENCIA: 'Estrato pendiente de soporte',
  TAREAS_SIN_FUENTE: 'Tareas de UISP que no se importan',
  YA_IMPORTADO: 'Registros ya importados antes',
  FACTURA_SIN_PDF: 'Facturas sin PDF',
  CRUCE_CON_FACTURACION_IWANA: 'Facturas que se cruzan con la facturación de iWana',
  DATO_DISTINTO_EN_UISP: 'Datos distintos en UISP (se conservó el de iWana)',
  USUARIO_UISP_SIN_ENLAZAR: 'Usuarios de UISP sin enlazar',
  FACTURA_CON_IMPUESTO:
    'Facturas con impuesto (este lote necesita la importación completa de facturación)',
  FACTURA_CON_DESCUENTO:
    'Facturas con descuento (este lote necesita la importación completa de facturación)',
  COBERTURA_NOTA_CREDITO:
    'Pagos aplicados con nota crédito (este lote necesita la importación completa de facturación)',
  REEMBOLSO_SIN_IMPORTAR:
    'Reembolsos que no se importan (este lote necesita la importación completa de facturación)',
  FACTURA_PROFORMA:
    'Facturas proforma que se dejan fuera (este lote necesita la importación completa de facturación)',
  NOTA_UISP_RECORTADA: `Notas de UISP recortadas a ${SUBSCRIBER_NOTE_BODY_MAX_LENGTH} caracteres`,
  TAREAS_ABIERTAS_EN_UISP: 'Tareas abiertas en UISP: crear a mano',
  LECTURA_API_TRUNCADA: 'Lectura de UISP incompleta por tope',
  TAREAS_SIN_CLIENTE_EN_UISP: 'Tareas sin cliente en UISP, enlazadas por el ticket',
};

/**
 * Cifras de tareas del informe de un lote simulado con conexión a UISP (ola D). Vocabulario de
 * producto: «tareas» (no órdenes de trabajo) y «eventos del ticket» (la línea de tiempo).
 */
export const MIGRATION_TASK_FIGURE_LABELS = {
  importadas: 'Tareas importadas',
  abiertas: 'Tareas abiertas en UISP: crear a mano',
  sinFuente: 'Tareas sin fuente',
  actividad: 'Eventos del ticket leídos de UISP',
} as const;

/** Observaciones que el informe ya muestra como cifra de tareas (no se repiten en la lista). */
export const MIGRATION_TASK_OBSERVATIONS: readonly MigrationObservation[] = [
  'TAREAS_ABIERTAS_EN_UISP',
  'TAREAS_SIN_FUENTE',
];

export const MIGRATION_MAPPING_KIND_LABELS: Record<MigrationMappingKind, string> = {
  PLAN: 'Plan',
  METODO_PAGO: 'Método de pago',
  CICLO: 'Ciclo de facturación',
  ETIQUETA: 'Etiqueta',
  TITULAR: 'Titular',
  USUARIO: 'Usuario',
};

export const MIGRATION_MAPPING_ACTION_LABELS: Record<MigrationMappingAction, string> = {
  EQUIVALE: 'Asignar equivalente',
  DESCARTAR: 'Descartar',
  NOTA: 'Guardar como nota',
};

/** Solo las etiquetas admiten descartar o guardar como nota (CHECK de la 194). */
export function mappingActionsFor(kind: MigrationMappingKind): MigrationMappingAction[] {
  return kind === 'ETIQUETA' ? ['EQUIVALE', 'DESCARTAR', 'NOTA'] : ['EQUIVALE'];
}

export const MIGRATION_REVERT_BLOCK_LABELS: Record<MigrationRevertBlockReason, string> = {
  PAGO_POSTERIOR: 'Pagos registrados después de la importación',
  APLICACION_POSTERIOR: 'Pagos aplicados después de la importación',
  DOCUMENTO_POSTERIOR: 'Facturas emitidas después de la importación',
  CONTRATO_POSTERIOR: 'Servicios creados después de la importación',
  ORDEN_DE_TRABAJO: 'Órdenes de trabajo asociadas',
  // Cuenta tickets nuevos y adjuntos añadidos a mano en tickets importados (spec MOD09 §2.3).
  TICKET_POSTERIOR: 'Tickets o adjuntos añadidos después de la importación',
  SOPORTE_POSTERIOR: 'Soportes cargados después de la importación',
  ETIQUETA_POSTERIOR: 'Etiquetas asignadas después de la importación',
  DATO_COMPLETADO_MODIFICADO: 'Un dato que completó el lote se editó después',
  PRIVACIDAD_EN_TRAMITE: 'Clientes con un trámite de privacidad abierto o datos bloqueados',
};

/** Bloqueos de la reversión desde `details.blockers` del 409; vacío si no vienen o no validan. */
export function revertBlockersFromError(error: unknown): MigrationRevertBlocker[] {
  if (!(error instanceof ApiError) || error.code !== 'MIGRATION_REVERT_BLOCKED') return [];
  const details = error.details as { blockers?: unknown } | undefined;
  if (!details || !Array.isArray(details.blockers)) return [];
  return details.blockers.flatMap((item) => {
    const parsed = MigrationRevertBlockerSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Detalle del 409 cuando bloquea `TICKET_POSTERIOR`: la API explica en `message` si hay adjuntos
 * añadidos a mano que quitar (spec MOD09 2026-11-16 §2.3). Los demás bloqueos no lo usan.
 */
export function revertBlockedDetail(
  error: unknown,
  blockers: MigrationRevertBlocker[],
): string | null {
  if (!(error instanceof ApiError) || error.code !== 'MIGRATION_REVERT_BLOCKED') return null;
  if (!blockers.some((blocker) => blocker.motivo === 'TICKET_POSTERIOR')) return null;
  const message = error.message.trim();
  return message.length > 0 ? message : null;
}

/** Motivos por los que un adjunto de un comentario de ticket no se importó (spec MOD09 §2.3). */
export const MIGRATION_TICKET_ATTACHMENT_SKIP_LABELS: Record<
  MigrationTicketAttachmentSkipReason,
  string
> = {
  ARCHIVO_AUSENTE: 'El archivo no venía en el ZIP',
  TIPO_NO_PERMITIDO: 'Tipo de archivo no permitido',
  TAMANO_EXCEDIDO: 'Supera el tamaño máximo permitido',
  NOMBRE_INVALIDO: 'Nombre de archivo no válido',
  EXCEDE_MAXIMO_POR_COMENTARIO: `Más de ${TICKET_ATTACHMENTS_MAX_PER_COMMENT} archivos en un comentario`,
  COMENTARIO_NO_IMPORTADO: 'Su comentario no se importó',
};

/** Tamaño máximo por ZIP tomado del contrato (no un literal). */
export const MIGRATION_MAX_ZIP_LABEL = `${Math.round(MIGRATION_IMPORT_LIMITS.maxZipBytes / (1024 * 1024))} MB`;
export const MIGRATION_MAX_BATCH_LABEL = `${Math.round(MIGRATION_IMPORT_LIMITS.maxBatchBytes / (1024 * 1024))} MB`;

function isMigrationErrorCode(code: string): code is MigrationErrorCode {
  return (MIGRATION_ERROR_CODES as readonly string[]).includes(code);
}

const ERROR_MESSAGES: Record<MigrationErrorCode, string> = {
  MIGRATION_FILES_REQUIRED: 'Elige al menos un archivo ZIP.',
  MIGRATION_TOO_MANY_FILES: `Sube máximo ${MIGRATION_IMPORT_LIMITS.maxZipsPerBatch} archivos por lote.`,
  MIGRATION_FILE_TOO_LARGE: `Uno de los archivos supera ${MIGRATION_MAX_ZIP_LABEL}.`,
  MIGRATION_BATCH_TOO_LARGE: `Los archivos suman más de ${MIGRATION_MAX_BATCH_LABEL}: divídelos en varios lotes.`,
  MIGRATION_FILE_TYPE_NOT_ALLOWED: 'Solo se admiten archivos ZIP exportados de UISP.',
  MIGRATION_ZIP_REJECTED: 'Uno de los archivos no se pudo leer como ZIP de UISP.',
  MIGRATION_ENQUEUE_FAILED:
    'No pudimos iniciar el procesamiento. Intenta de nuevo en unos minutos.',
  MIGRATION_BATCH_NOT_FOUND: 'El lote ya no existe.',
  MIGRATION_MAPPING_NOT_FOUND: 'La equivalencia ya no existe.',
  MIGRATION_MAPPING_DUPLICATED: 'Ese valor ya tiene una equivalencia guardada.',
  MIGRATION_MAPPING_TARGET_INVALID: 'Elige un destino válido para esta equivalencia.',
  MIGRATION_BATCH_NOT_PROMOTABLE: 'Este lote ya no se puede promover.',
  MIGRATION_BATCH_PURGED: 'Los archivos de este lote ya se eliminaron.',
  MIGRATION_BATCH_NOT_RECONCILABLE: 'Este lote todavía no se puede conciliar.',
  MIGRATION_BATCH_NOT_REVERTIBLE: 'Este lote ya no se puede revertir.',
  MIGRATION_BATCH_NOT_DELETABLE: 'Revierte el lote antes de eliminarlo.',
  MIGRATION_BATCH_FILES_NOT_PURGEABLE:
    'No se pueden borrar los archivos de este lote. Si ya está promovido o conciliado, contacta a soporte.',
  // Texto de «Promover»; al aplazar se usa `ERASURE_POSTPONE_MESSAGE`.
  MIGRATION_BATCH_ERASURE_PENDING:
    'El lote incluye a una persona cuyos datos se suprimieron. No se puede promover.',
  MIGRATION_BATCH_POSTPONE_LIMIT: `No se puede aplazar tanto: el borrado no puede pasar de ${MIGRATION_PURGE_MAX_DAYS} días desde que se creó el lote.`,
  MIGRATION_BATCH_BUSY:
    'Hay otra operación en curso sobre este lote. Intenta de nuevo en un momento.',
  MIGRATION_REVERT_BLOCKED:
    'No se puede revertir: hay movimientos posteriores que dependen del lote.',
  MIGRATION_TITULAR_TARGET_INVALID: 'Ese suscriptor no corresponde a este cliente de UISP.',
  MIGRATION_SOURCE_UNREACHABLE: 'No pudimos conectar con UISP. Revisa la dirección.',
  MIGRATION_SOURCE_UNAUTHORIZED: 'UISP rechazó la clave de aplicación.',
  MIGRATION_SOURCE_NOT_CONFIGURED: 'Configura primero la conexión con UISP.',
  MIGRATION_USER_ROLE_NOT_ALLOWED: 'Ese rol no se puede asignar a un usuario importado.',
  MIGRATION_UISP_USER_NOT_FOUND: 'Ese usuario de UISP ya no está en la lista.',
  MIGRATION_UISP_USER_ALREADY_RESOLVED: 'Ese usuario de UISP ya se revisó.',
};

/** El mismo 409 al aplazar: también llega en lotes que sí se pueden promover. */
export const ERASURE_POSTPONE_MESSAGE =
  'El lote incluye a una persona cuyos datos se suprimieron. No se puede aplazar el borrado de sus archivos.';

/** Con ese rechazo, al simular o al promover, el API no deja aplazar el borrado del lote. */
export function hasSuppressedPerson(
  report: Pick<MigrationBatchReport, 'rejections' | 'promotion'>,
): boolean {
  return [report.rejections, report.promotion?.rechazados].some(
    (rejections) => (rejections?.SUSCRIPTOR?.TITULAR_ANONIMIZADO ?? 0) > 0,
  );
}

/** El título de siempre habla de movimientos posteriores: no vale si el bloqueo es de privacidad. */
function privacyBlockedTitle(error: unknown): string | null {
  const reasons = revertBlockersFromError(error).map((blocker) => blocker.motivo);
  if (!reasons.includes('PRIVACIDAD_EN_TRAMITE')) return null;
  return reasons.length === 1
    ? 'Hay clientes del lote con un trámite de privacidad abierto o con sus datos bloqueados.'
    : 'No se puede revertir este lote por los motivos que se indican.';
}

export function migrationErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const known = isMigrationErrorCode(error.code) ? ERROR_MESSAGES[error.code] : undefined;
    if (known) return privacyBlockedTitle(error) ?? known;
    if (error.status === 403) return 'No tienes permiso para esta acción.';
    if (error.status === 429) return LOOKUP_RATE_LIMITED_MESSAGE;
    // `RATE_LIMIT_STORE_UNAVAILABLE`: el contador de búsquedas no responde.
    if (error.status === 503) return LOOKUP_UNAVAILABLE_MESSAGE;
  }
  return fallback;
}

/** Sin la búsqueda por documento el servidor no revela qué suscriptor corresponde a un titular. */
export const TITULAR_LOOKUP_DENIED_MESSAGE =
  'Tu usuario no puede buscar suscriptores por documento, así que no ves a qué suscriptor corresponde este cliente ni puedes complementarlo. Pide acceso a un administrador.';
const LOOKUP_RATE_LIMITED_MESSAGE =
  'Hiciste muchas búsquedas por documento en la última hora. Espera un rato e intenta de nuevo.';

const LOOKUP_UNAVAILABLE_MESSAGE =
  'La búsqueda por documento no está disponible ahora. Intenta de nuevo más tarde.';

/** Por qué el servidor no reveló el suscriptor que corresponde a un titular (`candidateWithheld`). */
export const TITULAR_WITHHELD_MESSAGES: Record<MigrationCandidateWithheldReason, string> = {
  LOOKUP_REQUIRED: TITULAR_LOOKUP_DENIED_MESSAGE,
  RATE_LIMITED: LOOKUP_RATE_LIMITED_MESSAGE,
  UNAVAILABLE: LOOKUP_UNAVAILABLE_MESSAGE,
};

/** Error al complementar un titular: el 403 es la falta de la búsqueda por documento, no un error genérico. */
export function titularErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status === 403) return TITULAR_LOOKUP_DENIED_MESSAGE;
  return migrationErrorMessage(error, fallback);
}

/** Validación local antes de subir: tipo, tamaño y cantidad (los mismos límites del API). */
export function validateMigrationFiles(files: File[]): string | null {
  if (files.length === 0) return ERROR_MESSAGES.MIGRATION_FILES_REQUIRED;
  if (files.length > MIGRATION_IMPORT_LIMITS.maxZipsPerBatch) {
    return ERROR_MESSAGES.MIGRATION_TOO_MANY_FILES;
  }
  const notZip = files.find((file) => !file.name.toLowerCase().endsWith('.zip'));
  if (notZip) return `«${notZip.name}» no es un archivo ZIP.`;
  const tooLarge = files.find((file) => file.size > MIGRATION_IMPORT_LIMITS.maxZipBytes);
  if (tooLarge) return `«${tooLarge.name}» supera ${MIGRATION_MAX_ZIP_LABEL}.`;
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > MIGRATION_IMPORT_LIMITS.maxBatchBytes) {
    return `Los archivos suman más de ${MIGRATION_MAX_BATCH_LABEL}: divídelos en varios lotes.`;
  }
  return null;
}

/** `uisp:client:123` → «Cliente 123 de UISP»; nunca se muestra el prefijo interno. */
export function externalClientLabel(externalId: string): string {
  const id = externalId.split(':').pop() ?? externalId;
  return `Cliente ${id} de UISP`;
}

const dateTime = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
export function formatMigrationDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateTime.format(date);
}

/** La hora en es-CO ya termina en punto («a. m.»): no se le agrega otro. */
export function endWithPeriod(sentence: string): string {
  return sentence.endsWith('.') ? sentence : `${sentence}.`;
}

// ── Retención de los archivos del lote (spec 2026-11-10 §3.4) ──────────────────────────

/** El borrado se avisa desde esta cantidad de días antes, en Inicio, lista e informe. */
export const MIGRATION_PURGE_WARNING_DAYS = 7;

const DAY_MS = 24 * 60 * 60_000;

export const MIGRATION_PURGE_REASON_LABELS: Record<MigrationPurgePostponeReason, string> = {
  REVISION_PENDIENTE: 'Falta revisar lo importado',
  AUTORES_PENDIENTES: 'Falta actualizar autores',
  RECLAMO_EN_CURSO: 'Hay un reclamo en curso',
  OTRO: 'Otro motivo',
};

/** El lote conserva sus archivos y faltan `MIGRATION_PURGE_WARNING_DAYS` o menos (o ya venció). */
export function isPurgeSoon(
  batch: Pick<MigrationBatchSummary, 'purgeAfter' | 'purgedAt'>,
): boolean {
  const window = MIGRATION_PURGE_WARNING_DAYS * DAY_MS;
  return batch.purgedAt === null && Date.parse(batch.purgeAfter) - Date.now() <= window;
}

/** Fecha más lejana a la que puede llegar el borrado: el tope cuenta desde que se creó el lote. */
export function purgeLatestDate(createdAt: string): string {
  return new Date(Date.parse(createdAt) + MIGRATION_PURGE_MAX_DAYS * DAY_MS).toISOString();
}

/** Aplazamientos que caben sin pasar el tope: suman a la fecha vigente, o a hoy si ya venció. */
export function availablePostponeDays(
  batch: Pick<MigrationBatchSummary, 'createdAt' | 'purgeAfter'>,
): MigrationPurgePostponeDays[] {
  const base = Math.max(Date.parse(batch.purgeAfter), Date.now());
  const latest = Date.parse(purgeLatestDate(batch.createdAt));
  return MIGRATION_PURGE_POSTPONE_DAYS.filter((days) => base + days * DAY_MS <= latest);
}

export function isPurgeOverdue(purgeAfter: string): boolean {
  return Date.parse(purgeAfter) <= Date.now();
}

const bogotaDay = new Intl.DateTimeFormat('es-CO', {
  dateStyle: 'medium',
  timeZone: 'America/Bogota',
});

/**
 * Fecha de borrado, sin hora: `purgeAfter` no es el instante del borrado, que corre en la pasada
 * diaria de las 03:30 de Bogotá posterior a él.
 */
export function formatPurgeDay(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : bogotaDay.format(date);
}

export function purgeDeadlineSentence(purgeAfter: string): string {
  const day = formatPurgeDay(purgeAfter);
  return isPurgeOverdue(purgeAfter)
    ? `El plazo venció el ${day}. Los archivos se eliminan en el próximo borrado diario.`
    : `Los archivos se eliminan a partir del ${day}.`;
}

const PURGE_AUTHORS_LOSS = 'Después no podrás usar «Actualizar autores».';

/** Qué deja de poder hacerse sin los archivos, según el estado del lote. */
export function purgeLossSentence(status: MigrationBatchStatus): string {
  if (status === 'PROMOVIDO' || status === 'CONCILIADO') {
    return PURGE_AUTHORS_LOSS;
  }
  if (status === 'REVERTIDO') return 'El informe del lote se conserva.';
  return 'Después no podrás promover el lote ni usar «Actualizar autores».';
}
