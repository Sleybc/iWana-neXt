import { SUBSCRIBER_NOTE_BODY_MAX_LENGTH } from '@iwana/shared';
import type {
  ImportedBillingLine,
  ImportedContractInput,
  ImportedSuspensionPeriod,
  ImportedTicketComment,
  ImportedTicketInput,
} from '../ports/migration-import.ports';

/**
 * Traducción pura de los registros de UISP (carga útil descifrada de las intermedias) a los
 * insumos de los puertos de promoción (ADR-110 D3, D5; spec §3.2). Sin I/O ni PII en logs.
 */
type Raw = Record<string, unknown> | null | undefined;

const CIVIL_DATE = /^(\d{4})-(\d{2})-(\d{2})/u;

/** Fecha civil `YYYY-MM-DD` de un valor de UISP (`2023-01-01T00:00:00-0500`) o `null`. */
export function civilDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = CIVIL_DATE.exec(value.trim());
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() !== Number(m) - 1 ||
    date.getUTCDate() !== Number(d)
  ) {
    return null;
  }
  return `${y}-${m}-${d}`;
}

/** Instante ISO de un valor de UISP o `null`. */
export function instant(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** Monto finito redondeado a centavos, o `null`. */
export function amount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round(number * 100) / 100;
}

export function cents(value: number): number {
  return Math.round(value * 100);
}

export function centsToMoney(value: number): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function capped(value: unknown, max: number): string | null {
  return text(value)?.slice(0, max) ?? null;
}

export interface UispSubscriberContacts {
  email: string | null;
  phone: string | null;
  altContactName: string | null;
  altContactPhone: string | null;
  /** El contacto principal está marcado en UISP para recibir avisos de facturación. */
  primaryReceivesBillingNotices: boolean;
  /** `receivesBillingNotices` solo aparece cuando es `true`. */
  additionalContacts: Array<{
    type: 'EMAIL' | 'PHONE';
    value: string;
    receivesBillingNotices?: true;
  }>;
}

/**
 * Contactos del cliente de UISP. El principal (`isContact` o el primero) da el correo y el
 * teléfono del titular; el primer secundario con teléfono, el contacto alternativo de la
 * ficha; y todos los correos y teléfonos secundarios distintos del principal viajan como
 * contactos no principales del party, para no perder ninguno. `isBilling` se traslada como
 * aviso de facturación; ningún otro nombre de contacto sale de aquí (spec ola C D-C2).
 */
export function subscriberContacts(raw: Raw): UispSubscriberContacts {
  const list = Array.isArray(raw?.['contacts'])
    ? (raw['contacts'] as unknown[]).filter(
        (item): item is Record<string, unknown> => !!item && typeof item === 'object',
      )
    : [];
  const principal = list.find((item) => item['isContact'] === true) ?? list[0];
  const email = capped(principal?.['email'], 254);
  const phone = capped(principal?.['phone'], 30);
  const others = list.filter((item) => item !== principal);
  const alternate = others.find((item) => {
    const value = capped(item['phone'], 30);
    return value !== null && value !== phone;
  });
  const seen = new Set<string>([`EMAIL:${email?.toLowerCase()}`, `PHONE:${phone}`]);
  const entries = new Map<string, UispSubscriberContacts['additionalContacts'][number]>();
  for (const item of others) {
    const billing = item['isBilling'] === true;
    const candidates: Array<['EMAIL' | 'PHONE', string | null]> = [
      ['EMAIL', capped(item['email'], 254)],
      ['PHONE', capped(item['phone'], 30)],
    ];
    for (const [type, value] of candidates) {
      if (value === null) continue;
      const key = `${type}:${type === 'EMAIL' ? value.toLowerCase() : value}`;
      if (seen.has(key)) {
        const existing = entries.get(key);
        if (existing && billing) existing.receivesBillingNotices = true;
        continue;
      }
      seen.add(key);
      entries.set(key, billing ? { type, value, receivesBillingNotices: true } : { type, value });
    }
  }
  return {
    email,
    phone,
    altContactName: alternate ? capped(alternate['name'], 160) : null,
    altContactPhone: alternate ? capped(alternate['phone'], 30) : null,
    primaryReceivesBillingNotices: principal?.['isBilling'] === true,
    additionalContacts: [...entries.values()],
  };
}

/** Primera línea de la nota interna que reúne la nota y los atributos importados de UISP. */
export const UISP_IMPORTED_NOTE_HEADER = 'Importada de UISP';

/** Forma segura de un id de UISP dentro de un `external_id`. */
export const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/u;
/** Atributo que la importación usa como documento del titular. */
export const DOCUMENT_KEY = /c[eé]dula|documento|identificaci[oó]n|^nit$|\bnit\b/iu;
/**
 * Otros rótulos de documento de identidad que solo la nota excluye (la simulación no los toma
 * como documento): palabra completa, para no atrapar «Acceso», «Recepción» ni «Cerca de».
 */
export const NOTE_EXTRA_DOCUMENT_LABEL =
  /(?<![\p{L}\p{N}])(?:c\.?\s?c\.?|pasaporte|nuip|tarjeta de identidad|t\.?\s?i\.?|rut|c[eé]dula de extranjer[ií]a|ce)(?![\p{L}\p{N}])/iu;
/** Atributo que la importación usa como estrato. */
export const STRATUM_KEY = /estrato/iu;

function attributeText(value: unknown): string | null {
  if (typeof value === 'string') return text(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  return null;
}

/**
 * Nota interna importada del cliente: encabezado, la nota (`client.json` → `note`) y, tras una
 * línea en blanco, cada atributo restante como «Nombre: valor» (spec ola C §13). Sin nota ni
 * atributos útiles, o sin id del cliente, devuelve `null`. El cuerpo se corta al tope de una
 * nota de suscriptor y `truncated` lo señala para la simulación.
 */
export function importedClientNote(
  raw: Raw,
): { externalId: string; body: string; truncated: boolean } | null {
  const rawId = raw?.['id'];
  const id = rawId === null || rawId === undefined ? null : String(rawId);
  if (id === null || !SAFE_ID.test(id)) return null;
  const note = text(raw?.['note']);
  const attributes = Array.isArray(raw?.['attributes']) ? (raw['attributes'] as unknown[]) : [];
  const lines: Array<{ name: string; value: string }> = [];
  for (const attribute of attributes) {
    if (!attribute || typeof attribute !== 'object') continue;
    const item = attribute as Record<string, unknown>;
    // Documento y estrato (misma prueba que la simulación) y otros rótulos de identidad: no se copian.
    const label = `${typeof item['key'] === 'string' ? item['key'] : ''} ${
      typeof item['name'] === 'string' ? item['name'] : ''
    }`.trim();
    if (
      DOCUMENT_KEY.test(label) ||
      STRATUM_KEY.test(label) ||
      NOTE_EXTRA_DOCUMENT_LABEL.test(label)
    ) {
      continue;
    }
    const name = text(item['name']);
    const value = attributeText(item['value']);
    if (name === null || value === null) continue;
    lines.push({ name, value });
  }
  if (note === null && lines.length === 0) return null;
  lines.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const parts = [UISP_IMPORTED_NOTE_HEADER];
  if (note !== null) parts.push(note);
  const head = parts.join('\n');
  const attributeBlock = lines.map(({ name, value }) => `${name}: ${value}`).join('\n');
  const full =
    attributeBlock === '' ? head : `${head}${note !== null ? '\n\n' : '\n'}${attributeBlock}`;
  const truncated = full.length > SUBSCRIBER_NOTE_BODY_MAX_LENGTH;
  return {
    externalId: `uisp:client_note:${id}`,
    body: truncated ? full.slice(0, SUBSCRIBER_NOTE_BODY_MAX_LENGTH) : full,
    truncated,
  };
}

/** `status` del servicio de UISP → estado del contrato (spec §3.2: 1 → ACTIVE). */
export function contractStatus(value: unknown): ImportedContractInput['status'] {
  switch (Number(value)) {
    case 1:
      return 'ACTIVE';
    case 3:
      return 'SUSPENDED';
    case 2:
    case 5:
    case 8:
      return 'TERMINATED';
    default:
      return 'DRAFT';
  }
}

export function suspensionPeriods(raw: Raw): ImportedSuspensionPeriod[] {
  const periods = Array.isArray(raw?.['suspensionPeriods']) ? raw['suspensionPeriods'] : [];
  const result: ImportedSuspensionPeriod[] = [];
  for (const period of periods as Raw[]) {
    const startDate = civilDate(period?.['startDate']);
    if (!startDate) continue;
    const endDate = civilDate(period?.['endDate']);
    result.push({ startDate, endDate: endDate && endDate >= startDate ? endDate : null });
  }
  return result;
}

export function contractDates(raw: Raw): { startDate: string | null; endDate: string | null } {
  return {
    startDate: civilDate(raw?.['activeFrom']) ?? civilDate(raw?.['invoicingStart']),
    endDate: civilDate(raw?.['activeTo']),
  };
}

export function individualPrice(raw: Raw): number | null {
  const value = amount(raw?.['individualPrice']);
  return value !== null && value >= 0 ? value : null;
}

export function serviceAddress(raw: Raw): string | null {
  return text(raw?.['fullAddress']) ?? text(raw?.['street1']);
}

export function serviceAlias(raw: Raw): string | null {
  return text(raw?.['name']);
}

/** Renglones de la factura; sin renglones válidos, uno solo por el total. */
export function invoiceLines(raw: Raw, total: number): ImportedBillingLine[] {
  const items = Array.isArray(raw?.['items']) ? (raw['items'] as Raw[]) : [];
  const lines: ImportedBillingLine[] = [];
  for (const item of items) {
    const lineTotal = amount(item?.['total']);
    if (lineTotal === null || lineTotal < 0) continue;
    const quantity = amount(item?.['quantity']);
    const unit = amount(item?.['price']);
    lines.push({
      description: text(item?.['label']) ?? 'Concepto importado',
      quantity: quantity !== null && quantity > 0 ? quantity : 1,
      unitPrice: unit !== null && unit >= 0 ? unit : lineTotal,
      total: lineTotal,
    });
  }
  if (lines.length === 0) {
    lines.push({ description: 'Factura importada', quantity: 1, unitPrice: total, total });
  }
  return lines;
}

/** Servicio de UISP al que apunta la factura (primer renglón con `serviceId`). */
export function invoiceServiceId(raw: Raw): string | null {
  const items = Array.isArray(raw?.['items']) ? (raw['items'] as Raw[]) : [];
  for (const item of items) {
    const id = item?.['serviceId'];
    if (id !== null && id !== undefined && /^[A-Za-z0-9._-]{1,64}$/u.test(String(id))) {
      return String(id);
    }
  }
  return null;
}

/**
 * Coberturas de un pago: `invoiceId` → monto. Ignora montos inválidos y toda cobertura con
 * `creditNoteId` o `refundId` no nulos, aunque traiga `invoiceId`: esa cobertura aplica una
 * nota crédito o un reembolso, no dinero del pago a la factura (spec 2026-11-28 §13, CA-A4).
 */
export function paymentCovers(raw: Raw): Array<{ invoiceId: string; amount: number }> {
  const covers = Array.isArray(raw?.['paymentCovers']) ? (raw['paymentCovers'] as Raw[]) : [];
  const result: Array<{ invoiceId: string; amount: number }> = [];
  for (const cover of covers) {
    const invoiceId = cover?.['invoiceId'];
    const value = amount(cover?.['amount']);
    const creditNoteId = cover?.['creditNoteId'];
    const refundId = cover?.['refundId'];
    if (creditNoteId !== null && creditNoteId !== undefined) continue;
    if (refundId !== null && refundId !== undefined) continue;
    if (invoiceId === null || invoiceId === undefined || value === null || value <= 0) continue;
    result.push({ invoiceId: String(invoiceId), amount: value });
  }
  return result;
}

/** `status` del ticket de UISP: 0/1 abierto, 2 pendiente del cliente, 3 resuelto. */
export function ticketStatus(value: unknown): ImportedTicketInput['status'] {
  switch (Number(value)) {
    case 2:
      return 'PENDING_CUSTOMER';
    case 3:
      return 'CLOSED';
    default:
      return 'OPEN';
  }
}

/**
 * Comentarios del ticket con el número de UISP de su autor (`activity[].userId`, sin validar),
 * en el orden de `activity`. Uno privado de UISP —o de un ticket no público— queda interno.
 */
export function ticketCommentEntries(
  raw: Raw,
): Array<{ comment: ImportedTicketComment; userId: unknown; attachments: unknown }> {
  const ticketPublic = raw?.['public'] === true;
  const activity = Array.isArray(raw?.['activity']) ? (raw['activity'] as Raw[]) : [];
  const result: Array<{ comment: ImportedTicketComment; userId: unknown; attachments: unknown }> =
    [];
  for (const entry of activity) {
    const comment = entry?.['comment'] as Raw;
    const body = text(comment?.['body']);
    const attachments = comment?.['attachments'];
    // Un comentario solo con adjuntos se importa con el texto vacío (D4, decisión del usuario
    // 2026-11-16): en UISP es común subir el acta o la foto sin escribir nada.
    if (!body && !(Array.isArray(attachments) && attachments.length > 0)) continue;
    result.push({
      comment: {
        body: (body ?? '').slice(0, 10_000),
        internal: !(ticketPublic && entry?.['public'] === true),
        createdAt: instant(entry?.['createdAt']),
        authorKind:
          entry?.['userId'] === undefined || entry?.['userId'] === null ? 'CUSTOMER' : 'STAFF',
      },
      userId: entry?.['userId'],
      // `comment.attachments[]` sin validar (spec MOD09 adjuntos §2.3; lo lee la promoción).
      attachments: comment?.['attachments'],
    });
  }
  return result;
}

/**
 * `userId` de la primera actividad de comentario en el orden de UISP, aunque el comentario esté
 * vacío (el que abre el ticket suele venir con `body: null` y sin adjuntos, y no se importa).
 * `null` si no hay ninguna o si es del cliente (`userId` nulo).
 */
export function firstCommentActivityUserId(raw: Raw): unknown {
  const activity = Array.isArray(raw?.['activity']) ? (raw['activity'] as Raw[]) : [];
  const first = activity.find((entry) => {
    const comment = entry?.['comment'];
    return typeof comment === 'object' && comment !== null && !Array.isArray(comment);
  });
  return first?.['userId'] ?? null;
}

type TicketStatusValue = ImportedTicketInput['status'];

/** Entrada de historial de `activity[]` con números de UISP sin resolver (spec ola B §3.1). */
export type UispTicketHistoryEntry =
  | {
      kind: 'STATUS';
      type: 'STATUS_CHANGED' | 'CLOSED';
      occurredAt: string;
      userId: unknown;
      from: TicketStatusValue | null;
      to: TicketStatusValue;
    }
  | {
      kind: 'ASSIGNMENT';
      type: 'ASSIGNED' | 'REASSIGNED';
      occurredAt: string;
      userId: unknown;
      /** `undefined`: sin asignado conocido antes en `activity[]`. */
      previousAssignee: unknown;
      assignee: unknown;
    };

/**
 * Tipo de actividad en snake_case minúscula: la API de UISP los entrega así (`status_change`,
 * `assignment_job`), pero se aceptan también camelCase (`statusChange`, `assignmentJob`).
 */
export function activityTypeKey(type: unknown): string | null {
  if (typeof type !== 'string' || type.trim() === '') return null;
  return type
    .trim()
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .toLowerCase();
}

const CHANGE_KEYS = ['statusChange', 'assignment', 'jobAssignment'] as const;

function activityKey(entry: Record<string, unknown>): string {
  const id = entry['id'];
  if ((typeof id === 'string' || typeof id === 'number') && String(id) !== '') return `id:${id}`;
  return `at:${instant(entry['createdAt']) ?? ''}|${activityTypeKey(entry['type']) ?? ''}|${String(entry['userId'] ?? '')}`;
}

/**
 * Actividad del ticket: la del ZIP (`raw.activity`, sin tocar) más la leída por API
 * (`derived.apiActivity`, ola D) sin repetir. Una entrada de la API ya presente en el ZIP (mismo
 * `id` o, sin id, misma fecha, tipo y usuario) no se duplica; si la del ZIP trae un cambio nulo
 * y la de la API lo trae con valor, se completa con el de la API.
 */
export function mergedActivity(raw: Raw, apiActivity: unknown): Array<Record<string, unknown>> {
  const isEntry = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const zip = (Array.isArray(raw?.['activity']) ? (raw['activity'] as unknown[]) : []).filter(
    isEntry,
  );
  if (!Array.isArray(apiActivity)) return zip;
  const merged = [...zip];
  const positions = new Map<string, number>();
  zip.forEach((entry, index) => {
    if (!positions.has(activityKey(entry))) positions.set(activityKey(entry), index);
  });
  for (const entry of apiActivity.filter(isEntry)) {
    const key = activityKey(entry);
    const at = positions.get(key);
    if (at === undefined) {
      positions.set(key, merged.length);
      merged.push(entry);
      continue;
    }
    const existing = merged[at]!;
    const missing = CHANGE_KEYS.filter(
      (name) => (existing[name] ?? null) === null && (entry[name] ?? null) !== null,
    );
    if (missing.length > 0) {
      merged[at] = {
        ...existing,
        ...Object.fromEntries(missing.map((name) => [name, entry[name]])),
      };
    }
  }
  return merged;
}

/**
 * Cambios de estado y reasignaciones de `activity[]` en orden (spec ola B §3.1, supuestos U1–U5
 * sin confirmar contra el ZIP real): campo ausente = entrada omitida, nunca inventada. Con
 * `apiActivity` (ola D) se une la actividad leída por API a la del ZIP (`mergedActivity`).
 */
export function ticketHistoryEntries(raw: Raw, apiActivity?: unknown): UispTicketHistoryEntry[] {
  const rawActivity: Raw[] = mergedActivity(raw, apiActivity);
  const activity = rawActivity
    .flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return [];
      const occurredAt = instant(entry['createdAt']);
      return occurredAt ? [{ entry, occurredAt }] : [];
    })
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  const result: UispTicketHistoryEntry[] = [];
  let lastStatus: TicketStatusValue | null = null;
  let lastAssignee: unknown = undefined;
  for (const { entry, occurredAt } of activity) {
    const change = entry['statusChange'] as Raw;
    const code = change?.['status'];
    if (typeof code === 'number' || (typeof code === 'string' && /^\d+$/.test(code))) {
      const to = ticketStatus(code);
      if (to !== lastStatus) {
        result.push({
          kind: 'STATUS',
          type: to === 'CLOSED' ? 'CLOSED' : 'STATUS_CHANGED',
          occurredAt,
          userId: entry['userId'],
          from: lastStatus,
          to,
        });
      }
      lastStatus = to;
    }
    const assignment = entry['assignment'] as Raw;
    // Decisión de ejecución (anexo ola 0 §9): una asignación con `type` distinto de `add` (p. ej. un
    // retiro) no asigna a nadie: no emite evento, pero limpia al asignado previo para que un `add`
    // posterior salga `ASSIGNED` y no `REASSIGNED` con un previo desfasado. Sin `type` (ZIP) es `add`.
    const assignmentType = assignment?.['type'];
    if (assignment && typeof assignment === 'object' && 'assignedUserId' in assignment) {
      if (typeof assignmentType === 'string' && assignmentType !== 'add') {
        lastAssignee = undefined;
        continue;
      }
      const assignee = assignment['assignedUserId'] ?? null;
      const known = lastAssignee !== undefined && lastAssignee !== null;
      result.push({
        kind: 'ASSIGNMENT',
        type: known ? 'REASSIGNED' : 'ASSIGNED',
        occurredAt,
        userId: entry['userId'],
        previousAssignee: lastAssignee,
        assignee,
      });
      lastAssignee = assignee;
    }
  }
  return result;
}

/** Vinculación de una tarea al ticket (`jobAssignment`), con números de UISP sin resolver. */
export interface UispJobLinkEntry {
  occurredAt: string;
  userId: unknown;
  jobId: string;
}

const JOB_LINK_TYPES = new Set(['assignment_job', 'job_assignment']);

/**
 * Datos del futuro evento `WORK_ORDER_LINKED` (ola D, spec §14): fecha, autor y tarea de cada
 * `assignment_job` del ticket, de la actividad del ZIP y de la leída por API. Solo una vez por
 * tarea (la primera). `ticketPayload` es la carga descifrada del `TICKET` (`{ raw, derived }`).
 * Se apoya en el subobjeto `jobAssignment` no nulo; si el tipo viene, debe ser de vinculación
 * (snake_case o camelCase). Una entrada sin fecha, con id de tarea no numérico o de tipo
 * distinto de `add` se omite.
 */
export function jobLinkEntries(
  ticketPayload: { raw?: Raw; derived?: Record<string, unknown> | null } | null | undefined,
): UispJobLinkEntry[] {
  const entries = mergedActivity(ticketPayload?.raw, ticketPayload?.derived?.['apiActivity'])
    .flatMap((entry) => {
      const link = entry['jobAssignment'];
      if (!link || typeof link !== 'object' || Array.isArray(link)) return [];
      const typeKey = activityTypeKey(entry['type']);
      if (typeKey !== null && !JOB_LINK_TYPES.has(typeKey)) return [];
      const linkType = (link as Record<string, unknown>)['type'];
      if (typeof linkType === 'string' && linkType !== 'add') return [];
      const rawJobId = (link as Record<string, unknown>)['assignedJobId'];
      const jobId =
        typeof rawJobId === 'string' || typeof rawJobId === 'number' ? String(rawJobId) : '';
      const occurredAt = instant(entry['createdAt']);
      if (!/^[0-9]{1,18}$/u.test(jobId) || occurredAt === null) return [];
      return [{ occurredAt, userId: entry['userId'], jobId }];
    })
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
  const seen = new Set<string>();
  return entries.filter((entry) => !seen.has(entry.jobId) && seen.add(entry.jobId) !== undefined);
}

/** Comentarios del ticket. Uno privado de UISP —o de un ticket no público— queda interno. */
export function ticketComments(raw: Raw): ImportedTicketComment[] {
  return ticketCommentEntries(raw).map((entry) => entry.comment);
}

const EXTENSIONS: Record<string, { kind: 'PDF' | 'IMAGEN' | 'OTRO'; contentType: string }> = {
  pdf: { kind: 'PDF', contentType: 'application/pdf' },
  jpg: { kind: 'IMAGEN', contentType: 'image/jpeg' },
  jpeg: { kind: 'IMAGEN', contentType: 'image/jpeg' },
  png: { kind: 'IMAGEN', contentType: 'image/png' },
  webp: { kind: 'IMAGEN', contentType: 'image/webp' },
};

/**
 * Tipo del soporte por su contenido (firma), no por el nombre: un nombre no confiable nunca
 * decide el `Content-Type` servido. Lo que no se reconoce va como binario genérico.
 */
export function documentKind(content: Buffer): {
  kind: 'PDF' | 'IMAGEN' | 'OTRO';
  contentType: string;
  extension: string;
} {
  if (content.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { ...EXTENSIONS['pdf']!, extension: 'pdf' };
  }
  if (content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) {
    return { ...EXTENSIONS['jpg']!, extension: 'jpg' };
  }
  if (
    content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { ...EXTENSIONS['png']!, extension: 'png' };
  }
  if (
    content.subarray(0, 4).toString('latin1') === 'RIFF' &&
    content.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return { ...EXTENSIONS['webp']!, extension: 'webp' };
  }
  return { kind: 'OTRO', contentType: 'application/octet-stream', extension: 'bin' };
}

export function isPdf(content: Buffer): boolean {
  return content.subarray(0, 5).toString('latin1') === '%PDF-';
}
