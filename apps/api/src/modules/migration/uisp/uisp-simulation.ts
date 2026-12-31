import {
  DocumentTypeParty,
  MIGRATION_EXTERNAL_ID_PREFIX,
  normalizeDocumentNumber,
  type MigrationBatchCounts,
  type MigrationBatchRejections,
  type MigrationEntity,
  type MigrationFileRejectionReason,
  type MigrationMappingAction,
  type MigrationMappingKind,
  type MigrationObservation,
  type MigrationPendingValue,
  type MigrationRejectionReason,
} from '@iwana/shared';
import type { UispApiReads, UispJobRead } from '../uisp-api/uisp-client-reads';
import { OPEN_TASK_REASON, taskFacts } from './uisp-job-mapping';
import type { ParseUispResult, ParsedUispPackage, UispClient } from './uisp-parser';
import {
  amount,
  civilDate,
  DOCUMENT_KEY,
  importedClientNote,
  SAFE_ID,
  STRATUM_KEY,
} from './uisp-promotion-mapping';
import { titularPersonFields } from './uisp-titular-required';

/**
 * Validación y armado de la simulación (ADR-110 D2, D4, D11; spec §3.2).
 *
 * Función pura: recibe los paquetes leídos y los hechos ya consultados (equivalencias,
 * titulares existentes por HMAC, `external_id` anonimizados o ya importados) y devuelve los
 * registros para las intermedias más el informe por entidad y motivo, sin PII.
 *
 * Reglas:
 * - Sin equivalencia (plan, método de pago, ciclo, etiqueta) → rechazo con motivo; nunca se
 *   inventa (D4). Los valores faltantes salen en `pendientesEquivalencia`.
 * - Documento ausente o con formato inválido → observación `DATOS_FISCALES_INCOMPLETOS`.
 * - Titular sin los datos que CRM exige (`chk_subscriber_person_fields`; regla compartida con
 *   la promoción) → `DATOS_OBLIGATORIOS_AUSENTES`, salvo que ya esté importado.
 * - Ciclo con equivalencia cuyo día no está activo en CRM → `CICLO_SIN_EQUIVALENCIA`.
 * - Coordenadas fuera de Colombia → se descartan; observación y cola de datos incompletos.
 * - HMAC del documento ya presente → `TITULAR_EXISTENTE` (conflicto, nunca fusión, D11), con
 *   un pendiente `TITULAR` cuyo `candidateRef` es el suscriptor que coincide. Con equivalencia
 *   `TITULAR` hacia ese mismo suscriptor (no restringido ni enlazado a otro cliente) el titular
 *   queda `VALIDO` en modo complemento (`derived.complementSubscriberId`); si el suscriptor ya
 *   está enlazado a otro cliente → `TITULAR_VINCULADO_A_OTRO_CLIENTE` (spec 2026-11-15 §2.2).
 * - En complemento, facturas con fecha civil ≥ la primera factura propia del suscriptor →
 *   observación `CRUCE_CON_FACTURACION_IWANA`.
 * - `external_id` de un titular anonimizado, o documento de quien pidió la supresión y esta se
 *   cumplió → `TITULAR_ANONIMIZADO`, antes que cualquier otro motivo. Sus intermedias van sin
 *   datos y no generan pendientes, observaciones ni colas (ADR-110 D11 v1.8).
 * - Estrato → entra pendiente de evidencia; no fija IVA (ADR-093).
 * - Tickets: tareas referenciadas que no viajan en `jobs.json` se cuentan.
 * - Los registros de un titular rechazado se rechazan con `DEPENDE_DE_TITULAR_RECHAZADO`
 *   salvo que tengan un motivo propio.
 */
export type MappingIndex = Map<MigrationMappingKind, Map<string, MigrationMappingAction>>;

export interface TitularLookupFacts {
  existingHmacs: ReadonlySet<string>;
  anonymizedExternalIds: ReadonlySet<string>;
  importedExternalIds: ReadonlySet<string>;
  /** HMAC de titulares con una supresión cumplida. */
  suppressedHmacs: ReadonlySet<string>;
  /** HMAC → id del suscriptor vigente que coincide (no expedientes). */
  subscriberIdByHmac?: ReadonlyMap<string, string>;
  /** Suscriptores con datos bloqueados por privacidad (`DATOS_BLOQUEADOS`). */
  restrictedSubscriberIds?: ReadonlySet<string>;
  /** `external_id` actual de cada candidato (`null` si no está enlazado). */
  externalIdBySubscriber?: ReadonlyMap<string, string | null>;
}

export interface SimulationContext extends TitularLookupFacts {
  mappings: MappingIndex;
  hmacOf: (normalizedDocument: string) => string;
  /**
   * Ciclos de facturación: día destino de cada equivalencia `CICLO` (`target_ref`) y días
   * activos en CRM. Si se omiten, solo se valida que la equivalencia exista.
   */
  cycles?: {
    targetDayOf: ReadonlyMap<string, number | null>;
    activeDays: ReadonlySet<number>;
  };
  /** Equivalencias `TITULAR` `EQUIVALE`: id de cliente UISP → id del suscriptor de iWana. */
  titularLinks?: ReadonlyMap<string, string>;
  /** Primera fecha civil (`YYYY-MM-DD`) de emisión de un cobro propio de iWana, por suscriptor. */
  firstOwnIssueDates?: ReadonlyMap<string, string>;
  /** Nombres de los métodos de pago de UISP por `methodId` (ADR-110 v1.4 D17). */
  paymentMethodNames?: ReadonlyMap<string, string>;
  /**
   * Tareas y actividad de tickets leídas por API (ola D, ADR-110 v1.5 D18) o conservadas de la
   * simulación al revalidar. Ausente = sin conexión: la simulación es exactamente la de antes.
   */
  apiReads?: UispApiReads;
}

export interface StagedRecord {
  entity: MigrationEntity;
  externalId: string;
  status: 'VALIDO' | 'RECHAZADO';
  /**
   * `TAREA_ABIERTA_EN_UISP`: tarea abierta que no se importa. Se guarda como `RECHAZADO` (el
   * CHECK de la intermedia no admite otro estado) pero no es un rechazo del informe: no entra a
   * `rejections` ni a los conteos por entidad, solo a `tareasAbiertas`.
   */
  reason: MigrationRejectionReason | typeof OPEN_TASK_REASON | null;
  /** Carga útil para la promoción; se cifra antes de persistir. */
  payload: Record<string, unknown>;
}

export interface SimulationResult {
  records: StagedRecord[];
  counts: MigrationBatchCounts;
  rejections: MigrationBatchRejections;
}

export interface TitularFacts {
  documentType: 'CC' | 'NIT';
  documentNumber: string | null;
  stratum: number | null;
}

const COLOMBIA_BOUNDS = { minLat: -4.3, maxLat: 13.6, minLon: -82.0, maxLon: -66.8 };

export function externalIdOf(entity: MigrationEntity, id: string): string {
  return `uisp:${MIGRATION_EXTERNAL_ID_PREFIX[entity]}:${id}`;
}

function safeId(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return SAFE_ID.test(text) ? text : null;
}

function attributeValue(client: UispClient, key: RegExp): string | null {
  for (const attribute of client.attributes ?? []) {
    const label = `${attribute.key ?? ''} ${attribute.name ?? ''}`.trim();
    if (key.test(label) && attribute.value !== null && attribute.value !== undefined) {
      const text = String(attribute.value).trim();
      if (text) return text;
    }
  }
  return null;
}

/** Documento normalizado y válido para el tipo, o `null` si `raw` no tiene forma de documento. */
function parseDocument(raw: string | null, documentType: 'CC' | 'NIT'): string | null {
  if (!raw) return null;
  // NIT con dígito de verificación: «900123456-7» → base de 9 dígitos.
  const withDv = /^\s*([\d.\s]+)-\s*\d\s*$/u.exec(raw);
  const base = documentType === 'NIT' && withDv ? withDv[1]! : raw;
  if (/[^\d.\s-]/u.test(base)) return null;
  const normalized = normalizeDocumentNumber(
    documentType === 'NIT' ? DocumentTypeParty.NIT : DocumentTypeParty.CC,
    base,
  );
  const valid =
    documentType === 'NIT'
      ? /^\d{9,10}$/u.test(normalized)
      : /^\d{5,10}$/u.test(normalized) && !/^0+$/u.test(normalized);
  return valid ? normalized : null;
}

/**
 * Documento y estrato del titular desde los atributos de UISP (spec §3.2). Si el atributo de
 * cédula/NIT está vacío o no es un documento, se usa de respaldo el «ID de Cliente» de UISP
 * (`userIdent`), que en este ISP guarda la cédula o el NIT (usuario, 2026-11-15); solo si
 * tiene forma de documento.
 */
export function extractTitularFacts(client: UispClient): TitularFacts {
  const documentType = client.clientType === 2 ? 'NIT' : 'CC';
  const userIdent = (client as Record<string, unknown>)['userIdent'];
  const documentNumber =
    parseDocument(attributeValue(client, DOCUMENT_KEY), documentType) ??
    parseDocument(
      typeof userIdent === 'string' || typeof userIdent === 'number'
        ? String(userIdent).trim()
        : null,
      documentType,
    );
  const stratumRaw = attributeValue(client, STRATUM_KEY);
  const stratum = stratumRaw && /^[1-6]$/u.test(stratumRaw) ? Number(stratumRaw) : null;
  return { documentType, documentNumber, stratum };
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

/** `null` si no hay coordenadas; `true`/`false` según caigan dentro de Colombia. */
export function coordinatesInColombia(lat: unknown, lon: unknown): boolean | null {
  const latitude = toNumber(lat);
  const longitude = toNumber(lon);
  if (latitude === null || longitude === null) return null;
  return (
    latitude >= COLOMBIA_BOUNDS.minLat &&
    latitude <= COLOMBIA_BOUNDS.maxLat &&
    longitude >= COLOMBIA_BOUNDS.minLon &&
    longitude <= COLOMBIA_BOUNDS.maxLon
  );
}

/** Documentos normalizados de los titulares con documento válido (para calcular HMAC). */
export function collectTitularKeys(results: ParseUispResult[]): {
  documents: string[];
  externalIds: string[];
} {
  const documents = new Set<string>();
  const externalIds = new Set<string>();
  for (const result of results) {
    if (!result.ok) continue;
    const id = safeId(result.value.client.id);
    if (id) externalIds.add(externalIdOf('SUSCRIPTOR', id));
    const facts = extractTitularFacts(result.value.client);
    if (facts.documentNumber) documents.add(facts.documentNumber);
  }
  return { documents: [...documents], externalIds: [...externalIds] };
}

const positive = (value: unknown): boolean => (amount(value) ?? 0) > 0;
const present = (value: unknown): boolean => value !== null && value !== undefined;

/**
 * Impuesto y descuento de una factura (spec 2026-11-28 §13): una observación por factura, sin
 * cambiar su estado. Los montos pueden venir como número o texto.
 */
function observeInvoiceBilling(acc: SimulationAccumulator, record: Record<string, unknown>): void {
  if (positive(record['totalTaxAmount'])) acc.observe('FACTURA_CON_IMPUESTO');
  const items = Array.isArray(record['items']) ? (record['items'] as unknown[]) : [];
  const lineDiscount = items.some(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      positive((item as Record<string, unknown>)['discountTotal']),
  );
  if (positive(record['totalDiscount']) || lineDiscount) acc.observe('FACTURA_CON_DESCUENTO');
}

/**
 * Coberturas de un pago con nota crédito o reembolso: una observación por cobertura. Solo se
 * cuentan las de `payments[].paymentCovers`; la misma cobertura aparece también en
 * `invoices[].paymentCovers` y contarla ahí la duplicaría.
 */
function observePaymentCovers(acc: SimulationAccumulator, record: Record<string, unknown>): void {
  const covers = Array.isArray(record['paymentCovers'])
    ? (record['paymentCovers'] as unknown[])
    : [];
  for (const cover of covers) {
    if (typeof cover !== 'object' || cover === null) continue;
    const { creditNoteId, refundId } = cover as Record<string, unknown>;
    if (present(creditNoteId)) acc.observe('COBERTURA_NOTA_CREDITO');
    if (present(refundId)) acc.observe('REEMBOLSO_SIN_IMPORTAR');
  }
}

/** Carga de un suprimido: solo lo que la promoción necesita para agrupar, sin datos suyos. */
export function redactedPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const source = payload['source'] as { fileIndex?: number } | undefined;
  const derived = payload['derived'] as { clientExternalId?: unknown } | null | undefined;
  const owner = derived?.clientExternalId;
  return {
    source: { fileIndex: source?.fileIndex },
    raw: null,
    derived: owner === undefined ? {} : { clientExternalId: owner },
  };
}

class SimulationAccumulator {
  readonly records: StagedRecord[] = [];
  readonly counts: MigrationBatchCounts;
  readonly rejections: MigrationBatchRejections = {};
  private readonly seen = new Set<string>();
  private readonly pending = new Map<string, MigrationPendingValue>();
  /** Ola D: tareas abiertas y entradas de actividad por API (solo con lecturas por API). */
  private openTasks = 0;
  private activityEntries = 0;
  /** El paquete en curso es de un suprimido: nada suyo se guarda ni pide una acción. */
  suppressed = false;

  constructor(
    filesReceived: number,
    private readonly withApiReads = false,
  ) {
    this.counts = {
      procesamiento: 'COMPLETADO',
      archivos: { recibidos: filesReceived, leidos: 0, rechazados: {} },
      entidades: {},
      observaciones: {},
      tareasSinFuente: 0,
      pendientesEquivalencia: [],
      titulares: { complementados: 0 },
      procesadoEn: new Date().toISOString(),
    };
  }

  rejectFile(reason: MigrationFileRejectionReason): void {
    const rejected = this.counts.archivos.rechazados;
    rejected[reason] = (rejected[reason] ?? 0) + 1;
  }

  observe(observation: MigrationObservation, amount = 1): void {
    if (this.suppressed) return;
    this.counts.observaciones[observation] = (this.counts.observaciones[observation] ?? 0) + amount;
  }

  pendingValue(
    kind: MigrationMappingKind,
    value: string,
    label: string | null,
    candidateRef?: string,
    titularSummary?: MigrationPendingValue['titularSummary'],
  ): void {
    if (this.suppressed) return;
    const key = `${kind}\u0000${value}`;
    const current = this.pending.get(key);
    if (current) {
      current.occurrences += 1;
      if (!current.externalLabel && label) current.externalLabel = label;
    } else {
      this.pending.set(key, {
        kind,
        externalValue: value.slice(0, 120),
        externalLabel: label ? label.slice(0, 120) : null,
        occurrences: 1,
        ...(candidateRef ? { candidateRef } : {}),
        ...(titularSummary ? { titularSummary } : {}),
      });
    }
  }

  /**
   * Tarea abierta en UISP: no se importa (se crea a mano en iWana). Queda como intermedia
   * `RECHAZADO` con su motivo para que la revalidación la conserve, pero no cuenta como
   * rechazo (`rejections`) ni en `entidades`: solo en `tareasAbiertas` y su observación.
   */
  addOpenTask(externalId: string, payload: Record<string, unknown>): void {
    const key = `TAREA\u0000${externalId}`;
    if (this.seen.has(key)) {
      this.add('TAREA', externalId, null, payload);
      return;
    }
    this.seen.add(key);
    this.openTasks += 1;
    this.observe('TAREAS_ABIERTAS_EN_UISP');
    this.records.push({
      entity: 'TAREA',
      externalId,
      status: 'RECHAZADO',
      reason: OPEN_TASK_REASON,
      payload,
    });
  }

  addApiActivity(count: number): void {
    this.activityEntries += count;
  }

  hasExternalId(entity: MigrationEntity, externalId: string): boolean {
    return this.seen.has(`${entity}\u0000${externalId}`);
  }

  add(
    entity: MigrationEntity,
    externalId: string,
    reason: MigrationRejectionReason | null,
    payload: Record<string, unknown>,
  ): void {
    const counts = (this.counts.entidades[entity] ??= { leidos: 0, validos: 0, rechazados: 0 });
    counts.leidos += 1;
    const key = `${entity}\u0000${externalId}`;
    if (this.seen.has(key)) {
      // La restricción única del lote impide guardar el duplicado: solo cuenta.
      counts.rechazados += 1;
      this.bumpRejection(entity, 'EXTERNAL_ID_DUPLICADO');
      return;
    }
    this.seen.add(key);
    if (this.suppressed) {
      // Un motivo propio (plan, método…) pediría asignar una equivalencia que no sirve.
      if (entity !== 'SUSCRIPTOR') reason = 'DEPENDE_DE_TITULAR_RECHAZADO';
      payload = redactedPayload(payload);
    }
    if (reason) {
      counts.rechazados += 1;
      this.bumpRejection(entity, reason);
    } else {
      counts.validos += 1;
    }
    this.records.push({
      entity,
      externalId,
      status: reason ? 'RECHAZADO' : 'VALIDO',
      reason,
      payload,
    });
  }

  private bumpRejection(entity: MigrationEntity, reason: MigrationRejectionReason): void {
    const byReason = (this.rejections[entity] ??= {});
    byReason[reason] = (byReason[reason] ?? 0) + 1;
  }

  finish(): SimulationResult {
    this.counts.pendientesEquivalencia = [...this.pending.values()].sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.externalValue.localeCompare(b.externalValue),
    );
    if (this.withApiReads) {
      this.counts.tareasImportables = this.counts.entidades.TAREA?.validos ?? 0;
      this.counts.tareasAbiertas = this.openTasks;
      this.counts.actividadImportada = this.activityEntries;
    }
    return { records: this.records, counts: this.counts, rejections: this.rejections };
  }
}

function hasMapping(ctx: SimulationContext, kind: MigrationMappingKind, value: string): boolean {
  return ctx.mappings.get(kind)?.has(value) ?? false;
}

interface ExistingTitularResolution {
  reason: MigrationRejectionReason | null;
  complementSubscriberId: string | null;
  /** Candidato a ofrecer como pendiente `TITULAR` (solo si podría equivaler). */
  pendingCandidate: string | null;
}

/**
 * Titular cuyo documento ya existe en iWana (spec 2026-11-15 §2.2). Solo un suscriptor vigente,
 * sin datos bloqueados y sin enlace a otro cliente de UISP puede complementarse; la
 * coincidencia solo en expedientes sigue siendo conflicto sin pendiente.
 */
function resolveExistingTitular(
  ctx: SimulationContext,
  clientId: string,
  clientExternalId: string,
  documentHmac: string,
): ExistingTitularResolution {
  const conflict = { reason: 'TITULAR_EXISTENTE' as const, complementSubscriberId: null };
  const candidate = ctx.subscriberIdByHmac?.get(documentHmac) ?? null;
  if (!candidate || ctx.restrictedSubscriberIds?.has(candidate)) {
    return { ...conflict, pendingCandidate: null };
  }
  const linked = ctx.externalIdBySubscriber?.get(candidate) ?? null;
  const linkable = linked === null || linked === clientExternalId;
  if (ctx.titularLinks?.get(clientId) !== candidate) {
    return { ...conflict, pendingCandidate: linkable ? candidate : null };
  }
  if (!linkable) {
    return {
      reason: 'TITULAR_VINCULADO_A_OTRO_CLIENTE',
      complementSubscriberId: null,
      pendingCandidate: null,
    };
  }
  return { reason: null, complementSubscriberId: candidate, pendingCandidate: null };
}

function simulatePackage(
  pkg: ParsedUispPackage,
  fileIndex: number,
  ctx: SimulationContext,
  acc: SimulationAccumulator,
): void {
  const clientId = safeId(pkg.client.id);
  if (!clientId) {
    acc.rejectFile('CLIENTE_AUSENTE');
    return;
  }
  const clientExternalId = externalIdOf('SUSCRIPTOR', clientId);
  if (acc.hasExternalId('SUSCRIPTOR', clientExternalId)) {
    acc.rejectFile('CLIENTE_REPETIDO');
    return;
  }
  acc.counts.archivos.leidos += 1;
  acc.suppressed = false;
  const source = { fileIndex };

  // ── Titular ──
  const facts = extractTitularFacts(pkg.client);
  const queues: string[] = [];
  let titularReason: MigrationRejectionReason | null = null;
  let complementSubscriberId: string | null = null;
  const alreadyImported = ctx.importedExternalIds.has(clientExternalId);
  const documentHmac = facts.documentNumber ? ctx.hmacOf(facts.documentNumber) : null;
  if (
    ctx.anonymizedExternalIds.has(clientExternalId) ||
    (documentHmac && ctx.suppressedHmacs.has(documentHmac))
  ) {
    titularReason = 'TITULAR_ANONIMIZADO';
    acc.suppressed = true;
  } else if (documentHmac && ctx.existingHmacs.has(documentHmac) && !alreadyImported) {
    const resolution = resolveExistingTitular(ctx, clientId, clientExternalId, documentHmac);
    titularReason = resolution.reason;
    complementSubscriberId = resolution.complementSubscriberId;
    if (resolution.pendingCandidate) {
      // Resumen para el diálogo de confirmación (spec 2026-11-15 §2.7): conteos sin PII.
      // Las proformas se omiten de la importación (spec 2026-11-28 §13): tampoco se cuentan aquí.
      const importable = pkg.invoices.filter(({ record }) => record?.['proforma'] !== true);
      const ownFrom = ctx.firstOwnIssueDates?.get(resolution.pendingCandidate) ?? null;
      const cruces = ownFrom
        ? importable.filter(({ record }) => {
            const issued = record ? civilDate(record.createdDate) : null;
            return issued !== null && issued >= ownFrom;
          }).length
        : 0;
      acc.pendingValue('TITULAR', clientId, null, resolution.pendingCandidate, {
        servicios: pkg.services.length,
        facturas: importable.length,
        pagos: pkg.payments.length,
        tickets: pkg.tickets.length,
        cruces,
      });
    }
  }
  if (alreadyImported) acc.observe('YA_IMPORTADO');
  if (complementSubscriberId) acc.counts.titulares.complementados += 1;
  if (
    !alreadyImported &&
    !complementSubscriberId &&
    !titularPersonFields(pkg.client as unknown as Record<string, unknown>, facts).complete
  ) {
    titularReason ??= 'DATOS_OBLIGATORIOS_AUSENTES';
  }
  if (!facts.documentNumber) {
    acc.observe('DATOS_FISCALES_INCOMPLETOS');
    queues.push('DATOS_FISCALES_INCOMPLETOS');
  }
  const clientInColombia = coordinatesInColombia(
    pkg.client.addressGpsLat,
    pkg.client.addressGpsLon,
  );
  if (clientInColombia === false) {
    acc.observe('COORDENADAS_FUERA_DE_COLOMBIA');
    queues.push('DATOS_INCOMPLETOS');
  }
  if (facts.stratum !== null) acc.observe('ESTRATO_PENDIENTE_EVIDENCIA');
  const tagRefs: string[] = [];
  for (const tag of pkg.client.tags ?? []) {
    const tagId = String(tag.id);
    tagRefs.push(tagId);
    if (!hasMapping(ctx, 'ETIQUETA', tagId)) {
      acc.pendingValue('ETIQUETA', tagId, tag.name ?? null);
      titularReason ??= 'ETIQUETA_SIN_EQUIVALENCIA';
    }
  }
  // Ola C: la nota importada se recorta al tope de una nota interna; solo cuenta si el titular entra.
  if (!alreadyImported && titularReason === null && importedClientNote(pkg.client)?.truncated) {
    acc.observe('NOTA_UISP_RECORTADA');
  }
  acc.add('SUSCRIPTOR', clientExternalId, titularReason, {
    source,
    raw: pkg.client,
    derived: {
      documentType: facts.documentType,
      documentNumber: facts.documentNumber,
      stratum: facts.stratum === null ? null : { value: facts.stratum, evidence: 'PENDIENTE' },
      coordinatesDiscarded: clientInColombia === false,
      queues,
      tagRefs,
      ...(complementSubscriberId ? { complementSubscriberId } : {}),
    },
  });
  const dependency: MigrationRejectionReason | null = titularReason
    ? 'DEPENDE_DE_TITULAR_RECHAZADO'
    : null;

  const belongs = (value: unknown): boolean =>
    value === null || value === undefined || String(value) === clientId;

  // ── Servicios → contratos ──
  for (const { record, index } of pkg.services) {
    const id = safeId(record?.id) ?? `sin-id-${fileIndex}-${index}`;
    let reason: MigrationRejectionReason | null = null;
    if (!record || !safeId(record.id) || !belongs(record.clientId)) reason = 'DATOS_INVALIDOS';
    let coordinatesDiscarded = false;
    if (record) {
      const plan = record.servicePlanId;
      if (plan === null || plan === undefined) {
        reason ??= 'DATOS_INVALIDOS';
      } else if (!hasMapping(ctx, 'PLAN', String(plan))) {
        acc.pendingValue('PLAN', String(plan), record.servicePlanName ?? record.name ?? null);
        reason ??= 'PLAN_SIN_EQUIVALENCIA';
      }
      const day = record.invoicingPeriodStartDay;
      if (day !== null && day !== undefined) {
        if (!hasMapping(ctx, 'CICLO', String(day))) {
          acc.pendingValue('CICLO', String(day), null);
          reason ??= 'CICLO_SIN_EQUIVALENCIA';
        } else if (ctx.cycles) {
          // Misma condición que la promoción: destino presente y ciclo activo en CRM.
          const target = ctx.cycles.targetDayOf.get(String(day)) ?? null;
          if (target === null || !ctx.cycles.activeDays.has(target)) {
            reason ??= 'CICLO_SIN_EQUIVALENCIA';
          }
        }
      }
      if (coordinatesInColombia(record.addressGpsLat, record.addressGpsLon) === false) {
        coordinatesDiscarded = true;
        acc.observe('COORDENADAS_FUERA_DE_COLOMBIA');
      }
    }
    acc.add('CONTRATO', externalIdOf('CONTRATO', id), reason ?? dependency, {
      source: { ...source, index },
      raw: record,
      derived: { clientExternalId, coordinatesDiscarded },
    });
  }

  // ── Facturas → documentos de cobro históricos ──
  const firstOwnIssueDate = complementSubscriberId
    ? (ctx.firstOwnIssueDates?.get(complementSubscriberId) ?? null)
    : null;
  for (const { record, index, pdfPath } of pkg.invoices) {
    // Proforma: no es cartera ni un dato inválido. Se cuenta y se omite (spec 2026-11-28 §13):
    // sin intermedia, sin `leidos` y sin rechazo; tampoco se observan sus impuestos ni descuentos.
    if (record && record['proforma'] === true) {
      acc.observe('FACTURA_PROFORMA');
      continue;
    }
    if (record) observeInvoiceBilling(acc, record);
    const id = safeId(record?.id) ?? `sin-id-${fileIndex}-${index}`;
    const invalid = !record || !safeId(record.id) || !belongs(record.clientId);
    if (record && !pdfPath) acc.observe('FACTURA_SIN_PDF');
    if (record && firstOwnIssueDate) {
      const issued = civilDate(record.createdDate);
      if (issued && issued >= firstOwnIssueDate) acc.observe('CRUCE_CON_FACTURACION_IWANA');
    }
    acc.add(
      'DOCUMENTO_COBRO',
      externalIdOf('DOCUMENTO_COBRO', id),
      invalid ? 'DATOS_INVALIDOS' : dependency,
      {
        source: { ...source, index, pdfPath },
        raw: record,
        derived: { clientExternalId },
      },
    );
  }

  // ── Reembolsos: `refunds.json` solo se cuenta; su forma no está confirmada ──
  if (pkg.refundsCount > 0) acc.observe('REEMBOLSO_SIN_IMPORTAR', pkg.refundsCount);

  // ── Pagos ──
  for (const { record, index } of pkg.payments) {
    if (record) observePaymentCovers(acc, record);
    const id = safeId(record?.id) ?? `sin-id-${fileIndex}-${index}`;
    let reason: MigrationRejectionReason | null = null;
    if (!record || !safeId(record.id) || !belongs(record.clientId)) reason = 'DATOS_INVALIDOS';
    if (record) {
      const method = record.methodId;
      if (!method) {
        reason ??= 'DATOS_INVALIDOS';
      } else if (!hasMapping(ctx, 'METODO_PAGO', method)) {
        acc.pendingValue('METODO_PAGO', method, ctx.paymentMethodNames?.get(method) ?? null);
        reason ??= 'METODO_PAGO_SIN_EQUIVALENCIA';
      }
    }
    acc.add('PAGO', externalIdOf('PAGO', id), reason ?? dependency, {
      source: { ...source, index },
      raw: record,
      derived: { clientExternalId },
    });
  }

  // ── Tickets ──
  for (const { record, index, attachmentPaths } of pkg.tickets) {
    const id = safeId(record?.id) ?? `sin-id-${fileIndex}-${index}`;
    const invalid = !record || !safeId(record.id) || !belongs(record.clientId);
    const ticketReason: MigrationRejectionReason | null = invalid ? 'DATOS_INVALIDOS' : dependency;
    const ticketExternalId = externalIdOf('TICKET', id);
    const apiReads = ctx.apiReads;
    // Tareas que no viajan en `jobs.json`: las leídas por API se importan; el resto, sin fuente.
    const jobs: Array<{ id: string; read: UispJobRead | undefined }> = [];
    let missingJobs = 0;
    for (const jobId of record?.assignedJobIds ?? []) {
      if (pkg.jobIds.has(String(jobId))) continue;
      const read = apiReads?.jobs.get(String(jobId));
      if (read) jobs.push({ id: String(jobId), read });
      else missingJobs += 1;
    }
    if (missingJobs > 0 && !acc.suppressed) {
      acc.observe('TAREAS_SIN_FUENTE');
      acc.counts.tareasSinFuente += missingJobs;
    }
    const apiActivity = apiReads && !invalid ? (apiReads.activity.get(id) ?? []) : [];
    acc.add('TICKET', ticketExternalId, ticketReason, {
      source: { ...source, index, attachmentPaths },
      raw: record,
      derived: {
        clientExternalId,
        tasksWithoutSource: missingJobs,
        ...(apiActivity.length > 0 ? { apiActivity } : {}),
      },
    });
    if (ticketReason === null) acc.addApiActivity(apiActivity.length);
    for (const { id: jobId, read } of jobs) {
      const facts = taskFacts(read!, ticketExternalId, clientExternalId);
      const payload = {
        source: { ...source },
        raw: read,
        derived: { ...facts },
      };
      const taskExternalId = externalIdOf('TAREA', jobId);
      const firstSeen = !acc.hasExternalId('TAREA', taskExternalId);
      // No se importa la tarea de otro cliente; una sin cliente en UISP se acepta por el ticket.
      const sameClient = belongs(read!.clientId);
      // Aceptada sin `clientId` en UISP: solo la ata el ticket; se cuenta aparte (una vez por tarea).
      if (firstSeen && ticketReason === null && sameClient && read!.clientId === null) {
        acc.observe('TAREAS_SIN_CLIENTE_EN_UISP');
      }
      if (ticketReason !== null || !sameClient) {
        acc.add('TAREA', taskExternalId, ticketReason ?? 'DATOS_INVALIDOS', payload);
      } else if (!facts.closed) {
        acc.addOpenTask(taskExternalId, payload);
      } else {
        acc.add('TAREA', taskExternalId, facts.startedAt ? null : 'DATOS_INVALIDOS', payload);
      }
    }
  }

  // ── Documentos: código estable por contenido, nunca el nombre del archivo ──
  for (const document of pkg.documents) {
    const code = `${clientId}-${document.sha256.slice(0, 24)}`.slice(0, 64);
    acc.add('SOPORTE_DOCUMENTAL', externalIdOf('SOPORTE_DOCUMENTAL', code), dependency, {
      source: { ...source, path: document.path },
      raw: null,
      derived: {
        clientExternalId,
        sha256: document.sha256,
        sizeBytes: document.sizeBytes,
        origin: 'IMPORTADO',
      },
    });
  }
}

/**
 * Simula el lote completo. `results[i]` corresponde al ZIP `i` (posición de subida); un
 * resultado fallido cuenta como archivo rechazado con su motivo.
 */
export function simulateBatch(
  results: Array<ParseUispResult>,
  ctx: SimulationContext,
): SimulationResult {
  const acc = new SimulationAccumulator(results.length, ctx.apiReads !== undefined);
  if (ctx.apiReads && ctx.apiReads.truncated > 0) {
    // La lectura llegó al tope por lote: lo no leído ya cuenta como tarea sin fuente.
    acc.observe('LECTURA_API_TRUNCADA', ctx.apiReads.truncated);
  }
  results.forEach((result, fileIndex) => {
    if (!result.ok) {
      acc.rejectFile(result.reason);
      return;
    }
    simulatePackage(result.value, fileIndex, ctx, acc);
  });
  return acc.finish();
}

/** Índice de equivalencias por tipo y valor externo. */
export function buildMappingIndex(
  rows: Array<{
    kind: MigrationMappingKind;
    externalValue: string;
    action: MigrationMappingAction;
  }>,
): MappingIndex {
  const index: MappingIndex = new Map();
  for (const row of rows) {
    const byKind = index.get(row.kind) ?? new Map<string, MigrationMappingAction>();
    byKind.set(row.externalValue, row.action);
    index.set(row.kind, byKind);
  }
  return index;
}
