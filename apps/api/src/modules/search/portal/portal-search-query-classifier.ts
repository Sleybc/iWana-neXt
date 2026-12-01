import { isIP } from 'node:net';
import {
  PORTAL_SEARCH_MIN_TEXT_LENGTH,
  PORTAL_SEARCH_PERSONAL_IDENTIFIER_KINDS,
  type PortalSearchIdentifierKind,
  type PortalSearchQueryKind,
} from '@iwana/shared';
import type { PortalSearchClassifiedQuery } from '../ports/portal-search-provider.port';

/** Orden de prioridad para la clase principal de la consulta. */
const KIND_PRIORITY: readonly PortalSearchIdentifierKind[] = [
  'email',
  'ip',
  'mac',
  'cun',
  'ticket_number',
  'order_number',
  'invoice_number',
  'phone',
  'document',
  'serial',
];

/** Con estas formas la consulta es inequívoca y no se busca además como texto libre. */
const STRONG_KINDS: ReadonlySet<PortalSearchIdentifierKind> = new Set([
  'email',
  'ip',
  'mac',
  'cun',
  'ticket_number',
  'order_number',
  'invoice_number',
]);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const MAC_PATTERNS = [
  /^(?:[0-9A-F]{2}[:-]){5}[0-9A-F]{2}$/u,
  /^(?:[0-9A-F]{4}\.){2}[0-9A-F]{4}$/u,
  // Sin separadores exige una letra: 12 dígitos se leen como teléfono con 57 o documento.
  /^(?=.*[A-F])[0-9A-F]{12}$/u,
];
const TICKET_NUMBER = /^TK-\d{8}-\d{3,}$/u;
const ORDER_NUMBER = /^OTE-\d{8}-\d{3,}$/u;
const INVOICE_NUMBER = /^[A-Z0-9]{1,10}-\d{6,}$/u;
const SERIAL = /^(?=.*\d)[A-Z0-9][A-Z0-9._/-]{5,63}$/u;
const NUMERIC_WITH_SEPARATORS = /^\+?[\d\s().,-]+$/u;
const DOCUMENT = /^(\d{5,15})(?:-(\d))?$/u;

/**
 * D4: clasifica y normaliza la consulta. Los identificadores se buscan después por
 * igualdad; un documento incompleto no se convierte en búsqueda parcial.
 */
export function classifyPortalSearchQuery(raw: string): PortalSearchClassifiedQuery {
  const normalized = raw.trim().replace(/\s+/gu, ' ');
  const upper = normalized.toUpperCase();
  const identifiers = new Map<PortalSearchIdentifierKind, string>();

  if (EMAIL.test(normalized)) identifiers.set('email', normalized.toLowerCase());
  if (isIP(normalized) !== 0) identifiers.set('ip', normalized.toLowerCase());
  if (MAC_PATTERNS.some((pattern) => pattern.test(upper))) {
    const hex = upper.replace(/[:.-]/gu, '');
    identifiers.set('mac', hex.match(/.{2}/gu)!.join(':'));
  }
  if (TICKET_NUMBER.test(upper)) identifiers.set('ticket_number', upper);
  else if (ORDER_NUMBER.test(upper)) identifiers.set('order_number', upper);
  else if (INVOICE_NUMBER.test(upper)) identifiers.set('invoice_number', upper);

  // Una IP o una MAC de solo dígitos no se leen además como documento o teléfono.
  if (
    !identifiers.has('ip') &&
    !identifiers.has('mac') &&
    NUMERIC_WITH_SEPARATORS.test(normalized)
  ) {
    const digits = normalized.replace(/\D/gu, '');
    if (/^[\d\s-]+$/u.test(normalized) && digits.length === 16) identifiers.set('cun', digits);
    const local = digits.length === 12 && digits.startsWith('57') ? digits.slice(2) : digits;
    if (local.length === 10 && (local.startsWith('3') || local.startsWith('60'))) {
      identifiers.set('phone', local);
    }
    const document = DOCUMENT.exec(normalized.replace(/[\s.,]/gu, ''));
    if (document) {
      identifiers.set('document', document[2] ? `${document[1]}-${document[2]}` : document[1]!);
    }
  }
  if (!identifiers.has('ip') && !identifiers.has('email') && SERIAL.test(upper)) {
    identifiers.set('serial', upper);
  }

  const strong = [...identifiers.keys()].some((kind) => STRONG_KINDS.has(kind));
  const text =
    !strong && normalized.length >= PORTAL_SEARCH_MIN_TEXT_LENGTH && /\p{L}/u.test(normalized)
      ? normalized
      : null;
  const primary = KIND_PRIORITY.find((kind) => identifiers.has(kind));
  const kind: PortalSearchQueryKind = primary ?? (text ? 'text' : 'none');
  const personal = PORTAL_SEARCH_PERSONAL_IDENTIFIER_KINDS.some((personalKind) =>
    identifiers.has(personalKind),
  );

  return { normalized, text, identifiers, kind, personal };
}
