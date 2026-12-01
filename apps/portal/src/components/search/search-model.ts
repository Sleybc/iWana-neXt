import { navGroups } from '@/components/layout/portal-nav';
import { formatExpedienteStatus } from '@/components/crm/expedientes/expediente-ui';
import {
  formatLocationLabel,
  SUBSCRIBER_STATUS_META,
} from '@/components/crm/subscribers/subscriber-ui';
import type { SubscriberListItem } from '@iwana/shared';
import type {
  ExpedienteRecord,
  GlobalSearchRemote,
  GlobalSearchRemoteResponse,
  GlobalSearchRemoteType,
} from '@/lib/api-client';

/** Spec 2026-11-30 §4.2 y §8: mínimo de caracteres, espera y tope del campo. */
export const SEARCH_MIN_CHARS = 3;
export const SEARCH_DEBOUNCE_MS = 250;
export const SEARCH_MAX_CHARS = 80;
/** Máximo de filas por grupo (§6.1); «Ir a» muestra 3. */
export const SEARCH_ROWS_PER_GROUP = 5;
export const SEARCH_GOTO_ROWS = 3;

const SUBSCRIBERS_HREF = '/dashboard/crm/subscribers';
const EXPEDIENTES_HREF = '/dashboard/crm/expedientes';

export type GlobalSearchGroupKey = 'goto' | GlobalSearchRemoteType;
export type GlobalSearchItemType = 'module' | 'subscriber' | 'expediente';

/** Fila de resultado: solo datos aprobados para mostrarse (spec §4.4), nunca PII. */
export interface GlobalSearchItem {
  /** Única dentro de la lista. */
  id: string;
  type: GlobalSearchItemType;
  title: string;
  typeLabel: string;
  detail: string;
  /** Etiqueta de estado en español (chip a la derecha). */
  status: string | null;
  /** Ruta por id: sin texto de búsqueda ni PII. */
  route: string;
}

export interface GlobalSearchGroup {
  key: GlobalSearchGroupKey;
  label: string;
  total: number;
  state: 'ok' | 'error';
  items: GlobalSearchItem[];
}

export interface GlobalSearchSnapshot {
  /** Texto normalizado al que responde esta captura. */
  query: string;
  groups: GlobalSearchGroup[];
  /** ¿Se consultó algún listado remoto? Distingue «sin resultados» de «solo navegación». */
  searchedRemote: boolean;
  /** Todos los listados consultados fallaron. */
  allFailed: boolean;
  /** Sesión vencida: la resuelve el shell; la búsqueda no pinta nada propio (spec §6). */
  sessionExpired?: boolean;
}

export interface GlobalSearchNavLink {
  href: string;
  label: string;
  /** Área del menú; `null` para Inicio. */
  area: string | null;
}

/** Quita caracteres de control (pegado) y recorta al tope del campo. */
export function sanitizeSearchInput(value: string): string {
  return value.replace(/\p{Cc}/gu, '').slice(0, SEARCH_MAX_CHARS);
}

export function normalizeSearchText(value: string): string {
  return sanitizeSearchInput(value).trim();
}

function foldChar(char: string): string {
  return (char.normalize('NFD')[0] ?? char).toLowerCase();
}

/** Minúsculas sin tildes, un carácter por carácter para conservar posiciones. */
export function foldText(value: string): string {
  return value.split('').map(foldChar).join('');
}

export interface TitleSegment {
  text: string;
  isMatch: boolean;
}

/**
 * Parte el título en segmentos con la coincidencia marcada. El título es dato del tenant: no se
 * arma ni se parsea HTML con él, así un `<mark>` literal en el nombre nunca pasa por resaltado.
 */
export function splitTitleMatch(title: string, query: string): TitleSegment[] {
  const needle = foldText(query.trim());
  const index = needle ? foldText(title).indexOf(needle) : -1;

  if (index < 0) {
    return [{ text: title, isMatch: false }];
  }

  const end = index + needle.length;
  return [
    { text: title.slice(0, index), isMatch: false },
    { text: title.slice(index, end), isMatch: true },
    { text: title.slice(end), isMatch: false },
  ].filter((segment) => segment.text !== '');
}

/** Ítems del menú que el rol ve, con el área a la que pertenecen. */
export function withNavAreas(links: ReadonlyArray<{ href: string; label: string }>) {
  const areaByHref = new Map<string, string | null>();
  for (const navGroup of navGroups) {
    for (const item of navGroup.items) {
      areaByHref.set(item.href, navGroup.group ?? null);
    }
  }

  return links.map(
    (link): GlobalSearchNavLink => ({ ...link, area: areaByHref.get(link.href) ?? null }),
  );
}

/** Listados remotos que el rol puede abrir: los mismos que el menú le muestra. */
export function remoteTypesFor(
  links: ReadonlyArray<GlobalSearchNavLink>,
): GlobalSearchRemoteType[] {
  const hrefs = new Set(links.map((link) => link.href));
  const types: GlobalSearchRemoteType[] = [];
  if (hrefs.has(SUBSCRIBERS_HREF)) types.push('subscribers');
  if (hrefs.has(EXPEDIENTES_HREF)) types.push('expedientes');
  return types;
}

export const GLOBAL_SEARCH_GROUP_LABELS: Record<GlobalSearchGroupKey, string> = {
  goto: 'Ir a',
  subscribers: 'Suscriptores',
  expedientes: 'Oportunidades',
};

function moduleItem(link: GlobalSearchNavLink): GlobalSearchItem {
  return {
    id: `module:${link.href}`,
    type: 'module',
    title: link.label,
    typeLabel: 'Módulo',
    detail: link.area ?? '',
    status: null,
    route: link.href,
  };
}

/** Módulos que coinciden con el texto, en el orden del menú. */
export function buildModuleGroup(
  links: ReadonlyArray<GlobalSearchNavLink>,
  query: string,
): GlobalSearchGroup | null {
  const needle = foldText(query.trim());
  const matches = links.filter(
    (link) =>
      foldText(link.label).includes(needle) || (link.area && foldText(link.area).includes(needle)),
  );

  if (matches.length === 0) {
    return null;
  }

  return {
    key: 'goto',
    label: GLOBAL_SEARCH_GROUP_LABELS.goto,
    total: matches.length,
    state: 'ok',
    items: matches.slice(0, SEARCH_GOTO_ROWS).map(moduleItem),
  };
}

/** Estado vacío: todos los módulos visibles, agrupados por área como el menú. */
export function buildAreaGroups(links: ReadonlyArray<GlobalSearchNavLink>) {
  const areas: Array<{ area: string | null; items: GlobalSearchItem[] }> = [];
  for (const link of links) {
    const last = areas[areas.length - 1];
    if (last && last.area === link.area) {
      last.items.push(moduleItem({ ...link, area: null }));
    } else {
      areas.push({ area: link.area, items: [moduleItem({ ...link, area: null })] });
    }
  }
  return areas;
}

/** «Ir a» sube al primer lugar si el texto abre una etiqueta del menú o de un área. */
function gotoLeads(links: ReadonlyArray<GlobalSearchNavLink>, query: string): boolean {
  const needle = foldText(query.trim());
  return (
    needle.length >= SEARCH_MIN_CHARS &&
    links.some(
      (link) =>
        foldText(link.label).startsWith(needle) ||
        (link.area !== null && foldText(link.area).startsWith(needle)),
    )
  );
}

const SUBSCRIBER_FALLBACK_TITLE = 'Suscriptor sin nombre';

function subscriberItem(subscriber: SubscriberListItem): GlobalSearchItem {
  const anonymized = Boolean(subscriber.anonymizedAt);
  const name =
    subscriber.commercialName?.trim() ||
    subscriber.businessName?.trim() ||
    [subscriber.firstName, subscriber.lastName].filter(Boolean).join(' ').trim() ||
    SUBSCRIBER_FALLBACK_TITLE;
  // Titular bloqueado o anonimizado: sin municipio (spec §4.4, P-7).
  const hidesLocation = anonymized || subscriber.privacyRestricted;
  const location = hidesLocation ? '' : formatLocationLabel(subscriber.city);

  return {
    id: `subscriber:${subscriber.id}`,
    type: 'subscriber',
    title: anonymized ? 'Suscriptor anonimizado' : name,
    typeLabel: 'Suscriptor',
    detail: location,
    status: SUBSCRIBER_STATUS_META[subscriber.status]?.label ?? null,
    route: `/dashboard/crm/subscribers/${subscriber.id}`,
  };
}

function expedienteItem(expediente: ExpedienteRecord): GlobalSearchItem {
  const anonymized = Boolean(expediente.anonymizedAt);
  const hidesLocation = anonymized || expediente.privacyRestricted;

  return {
    id: `expediente:${expediente.id}`,
    type: 'expediente',
    title: anonymized
      ? 'Oportunidad anonimizada'
      : expediente.fullName?.trim() || 'Oportunidad sin nombre',
    typeLabel: 'Oportunidad',
    detail:
      hidesLocation || !expediente.municipality ? '' : formatLocationLabel(expediente.municipality),
    status: formatExpedienteStatus(expediente.status),
    route: `/dashboard/crm/expedientes/${expediente.id}`,
  };
}

function remoteGroup<TRecord>(
  key: GlobalSearchRemoteType,
  remote: GlobalSearchRemote<TRecord> | undefined,
  toItem: (record: TRecord) => GlobalSearchItem,
): GlobalSearchGroup | null {
  if (!remote) {
    return null;
  }

  const label = GLOBAL_SEARCH_GROUP_LABELS[key];

  if (remote.status === 'error') {
    return { key, label, total: 0, state: 'error', items: [] };
  }

  if (remote.data.length === 0) {
    return null;
  }

  return {
    key,
    label,
    total: Math.max(remote.total, remote.data.length),
    state: 'ok',
    items: remote.data.slice(0, SEARCH_ROWS_PER_GROUP).map(toItem),
  };
}

/** Captura vacía para un texto cuya consulta terminó con 401: cierra el estado pendiente sin pintar. */
export function buildSessionExpiredSnapshot(query: string): GlobalSearchSnapshot {
  return { query, groups: [], searchedRemote: false, allFailed: false, sessionExpired: true };
}

/** Orden fijo de §6.1: Suscriptores, Oportunidades, Ir a (que sube si el texto abre un módulo). */
export function buildSnapshot(
  query: string,
  remote: GlobalSearchRemoteResponse | null,
  links: ReadonlyArray<GlobalSearchNavLink>,
): GlobalSearchSnapshot {
  const goto = buildModuleGroup(links, query);
  const remoteGroups = [
    remoteGroup('subscribers', remote?.subscribers, subscriberItem),
    remoteGroup('expedientes', remote?.expedientes, expedienteItem),
  ].filter((group): group is GlobalSearchGroup => group !== null);
  const requested = [remote?.subscribers, remote?.expedientes].filter(
    (entry): entry is NonNullable<typeof entry> => entry !== undefined,
  );

  const groups = goto
    ? gotoLeads(links, query)
      ? [goto, ...remoteGroups]
      : [...remoteGroups, goto]
    : remoteGroups;

  return {
    query,
    groups,
    searchedRemote: requested.length > 0,
    allFailed: requested.length > 0 && requested.every((entry) => entry.status === 'error'),
  };
}
