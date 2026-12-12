import { AccessPermissionKey } from '@iwana/shared';
import type {
  PortalSearchGroup,
  PortalSearchGroupType,
  PortalSearchItem,
  PortalSearchResult,
} from '@iwana/shared';
import type { BadgeProps } from '@iwana/ui';
import {
  getAssuranceTicketStatusLabel,
  getAssuranceTicketStatusVariant,
  getAssuranceTicketTypeLabel,
  formatAssuranceDateTime,
} from '@/components/assurance/assurance-labels';
import {
  EXECUTION_ORDERS_READ_PERMISSIONS,
  hasAnyOf,
} from '@/components/access-control/permission-groups';
import { DOCUMENT_RESTRICTED_LABEL } from '@/components/crm/subscribers/subscriber-document-access';
import { navGroups } from '@/components/layout/portal-nav';
import {
  formatAcquisitionChannel,
  formatExpedienteStatus,
  getStatusBadgeVariant,
} from '@/components/crm/expedientes/expediente-ui';
import {
  CONTRACT_STATUS_META,
  formatContractAlias,
  formatLocationLabel,
  PERSON_TYPE_META,
  SUBSCRIBER_STATUS_META,
} from '@/components/crm/subscribers/subscriber-ui';
import { PORTAL_USER_ROLE_LABELS, PORTAL_USER_STATUS_LABELS } from '@/lib/user-labels';
import {
  getSerializedAssetStatusBadgeVariant,
  getSerializedAssetStatusLabel,
} from '@/components/inventory/inventory-labels';
import {
  EXECUTION_ORDER_STATUS_LABELS,
  EXECUTION_ORDER_WORK_TYPE_LABELS,
} from '@/components/operations/operations-labels';

/** Spec 2026-11-30 §4.2 y §8: mínimo de caracteres, espera y tope del campo. */
export const SEARCH_MIN_CHARS = 3;
export const SEARCH_DEBOUNCE_MS = 250;
export const SEARCH_MAX_CHARS = 80;
/** Máximo de filas por grupo de registros (§6.1); «Ir a» en reposo las muestra todas (§3.38). */
export const SEARCH_ROWS_PER_GROUP = 5;
export const SEARCH_GOTO_ROWS = 3;

/**
 * Tipos del servidor que el portal sabe abrir por id (spec §4.4 y CA-30). Un tipo que falta aquí no
 * se pinta: ni sus filas, ni su error, ni su «Mejor coincidencia».
 * Factura espera un destino por id (DEC-2); equipo, orden y usuario abren su ficha con `?abrir=`,
 * `?executionOrderId=` y `?abrir=` respectivamente (DEC-4). Se ordenan como en §6.1.
 */
const SEARCHABLE_TYPES = [
  'subscriber',
  'ticket',
  'contract',
  'opportunity',
  'execution_order',
  'equipment',
  'user',
] as const satisfies readonly PortalSearchGroupType[];
type SearchableType = (typeof SEARCHABLE_TYPES)[number];

export type GlobalSearchGroupKey = 'best' | 'goto' | PortalSearchGroupType;
export type GlobalSearchItemType = 'module' | SearchableType;

/** Fila de resultado: solo datos aprobados para mostrarse (spec §4.4), nunca PII. */
export interface GlobalSearchItem {
  /** Única dentro de la lista. */
  id: string;
  type: GlobalSearchItemType;
  title: string;
  typeLabel: string;
  detail: string;
  /** Etiqueta de estado en español (`Badge` a la derecha). */
  status: string | null;
  /** Variante del `Badge` según el mapa de estados del módulo del registro (§3.38); sin mapa, neutral. */
  statusVariant: NonNullable<BadgeProps['variant']>;
  /** «Coincide el teléfono»: solo cuando lo que coincidió no es el título (spec §4.3). */
  matchChip: string | null;
  /** Ruta por id: sin texto de búsqueda ni PII. */
  route: string;
}

export interface GlobalSearchGroup {
  key: GlobalSearchGroupKey;
  label: string;
  total: number;
  state: 'ok' | 'error';
  /** Resultado de un texto anterior que se conserva bajo el límite de uso: no se opera con teclado. */
  stale?: boolean;
  items: GlobalSearchItem[];
}

export interface GlobalSearchRateLimit {
  window: 'minute' | 'hour';
  /** Segundos que faltan para poder volver a buscar. */
  seconds: number;
}

export interface GlobalSearchSnapshot {
  /** Texto normalizado al que responde esta captura. */
  query: string;
  groups: GlobalSearchGroup[];
  /** ¿Se consultó al servidor? Distingue «sin resultados» de «solo navegación». */
  searchedRemote: boolean;
  /** Todos los grupos consultados fallaron o la consulta entera falló. */
  allFailed: boolean;
  /** Sesión vencida: la resuelve el shell; la búsqueda no pinta nada propio (spec §6). */
  sessionExpired?: boolean;
  /** «Mejor coincidencia»: el único registro visible que coincide por identificador (DEC-1). */
  exact: GlobalSearchItem | null;
  rateLimit?: GlobalSearchRateLimit;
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

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const NUMERIC_SHAPE = /^\+?[\d\s().,-]+$/u;

/**
 * ¿Parece documento, teléfono o correo? Solo decide si un límite por hora retiene la consulta (ADR-119 D1).
 * // atajo: aproxima la forma del clasificador del servidor, que es quien decide; ajustar si divergen.
 */
export function looksLikePersonalIdentifier(text: string): boolean {
  if (EMAIL_SHAPE.test(text)) {
    return true;
  }

  const digits = text.replace(/\D/gu, '').length;
  return NUMERIC_SHAPE.test(text) && digits >= 5 && digits <= 15;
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

/** Módulo del menú que da acceso a cada tipo: sin él, el rol no tiene nada que buscar ahí. */
const NAV_HREF_BY_TYPE: Partial<Record<SearchableType, string>> = {
  subscriber: '/dashboard/crm/subscribers',
  ticket: '/dashboard/assurance',
  // `contract` no figura: su grupo lo decide `crm.contracts.read`, que ningún ítem del menú implica.
  opportunity: '/dashboard/crm/expedientes',
  execution_order: '/dashboard/operations',
  equipment: '/dashboard/inventory',
  user: '/dashboard/users',
};

/**
 * Tipos que el menú deja buscar y que el servidor sirve a quien consulta. El menú muestra módulos
 * que el servidor no busca para ese rol (ventas ve Operaciones): sin este filtro la ayuda los
 * nombraría y la consulta saldría sin nada que buscar.
 * Suscriptores, equipos y tickets no pasan por el techo de rol (ADR-120 D6, D-7 y ola 4 D-9), y
 * oportunidades tampoco (ola 5 D-5: su ítem del menú exige `crm.expedientes.list`); contratos
 * exige `crm.contracts.read` y no tiene ítem propio. Su grupo sale del permiso, porque el ítem del
 * menú solo existe con él. Las órdenes de trabajo también salen del permiso, pero «Operaciones» se ve con solo leer tareas: si se pasa
 * `hasPermission`, además exigen la lectura de órdenes (todas o asignadas).
 * Solo decide si se consulta y qué nombra la ayuda; el permiso real lo aplica el servidor y manda su
 * lista de grupos (spec §2.4). Usuarios sale de `users.read` y no se ofrece sin permisos conocidos.
 * `_role` se conserva por compatibilidad de firma: ya ningún grupo tiene techo de rol.
 */
export function remoteTypesFor(
  links: ReadonlyArray<GlobalSearchNavLink>,
  _role?: string | null,
  hasPermission?: (permission: AccessPermissionKey) => boolean,
): SearchableType[] {
  const hrefs = new Set(links.map((link) => link.href));
  return SEARCHABLE_TYPES.filter((type) => {
    const href = NAV_HREF_BY_TYPE[type];
    if (href && !hrefs.has(href)) {
      return false;
    }
    if (type === 'execution_order') {
      return !hasPermission || hasAnyOf(hasPermission, EXECUTION_ORDERS_READ_PERMISSIONS);
    }
    // Contratos no cuelga de ningún ítem del menú: sin permisos conocidos no se ofrece.
    if (type === 'contract') {
      return Boolean(hasPermission?.(AccessPermissionKey.CRM_CONTRACTS_READ));
    }
    return (
      type === 'subscriber' ||
      type === 'opportunity' ||
      type === 'equipment' ||
      type === 'ticket' ||
      // Usuarios sale de `users.read` (ADR-120 ola 7, D-8): sin permisos conocidos no se ofrece.
      Boolean(hasPermission?.(AccessPermissionKey.USERS_READ))
    );
  });
}

export const GLOBAL_SEARCH_GROUP_LABELS: Record<GlobalSearchGroupKey, string> = {
  best: 'Mejor coincidencia',
  goto: 'Ir a',
  subscriber: 'Suscriptores',
  ticket: 'Casos',
  contract: 'Contratos',
  invoice: 'Facturas',
  opportunity: 'Oportunidades',
  execution_order: 'Órdenes de trabajo',
  equipment: 'Equipos',
  ip_assignment: 'Direcciones IP',
  user: 'Usuarios',
};

const TYPE_LABELS: Record<SearchableType, string> = {
  subscriber: 'Suscriptor',
  ticket: 'Caso',
  contract: 'Contrato',
  opportunity: 'Oportunidad',
  execution_order: 'Orden de trabajo',
  equipment: 'Equipo',
  user: 'Usuario',
};

/** Área de Inicio, que no pertenece a ningún grupo del menú (§3.38 «Ir a»). */
const HOME_AREA_LABEL = 'Página principal';

function moduleItem(link: GlobalSearchNavLink): GlobalSearchItem {
  return {
    id: `module:${link.href}`,
    type: 'module',
    title: link.label,
    typeLabel: 'Módulo',
    detail: link.area ?? HOME_AREA_LABEL,
    status: null,
    statusVariant: 'neutral',
    matchChip: null,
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

/** Campo vacío o texto corto: «Ir a» con todos los módulos que el rol ve, en el orden del menú (§3.38). */
export function buildAllModulesGroup(
  links: ReadonlyArray<GlobalSearchNavLink>,
): GlobalSearchGroup | null {
  if (links.length === 0) {
    return null;
  }

  return {
    key: 'goto',
    label: GLOBAL_SEARCH_GROUP_LABELS.goto,
    total: links.length,
    state: 'ok',
    items: links.map(moduleItem),
  };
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

const NO_LOCATION_LABEL = 'Sin ubicación';

/** Municipio con respaldo; un titular bloqueado o anonimizado no lleva ni el respaldo (P-7). */
function locationOf(
  municipality: string | null,
  protectedHolder = false,
  addressRestricted = false,
): string {
  if (protectedHolder) return '';
  // ADR-120 D-3: sin `address.list` la API no entrega el municipio; no es «Sin ubicación».
  if (addressRestricted) return DOCUMENT_RESTRICTED_LABEL;
  return formatLocationLabel(municipality) || NO_LOCATION_LABEL;
}

/** «Doc. ···1234»: solo los últimos dígitos y siempre tres puntos, sin revelar el largo (CA-45). */
function maskedDocumentLabel(masked: string | null): string {
  const tail = masked?.replace(/^•+/u, '') ?? '';
  return tail ? `Doc. ···${tail}` : 'Doc. no disponible';
}

const CONTACT_CHIPS: Partial<Record<NonNullable<PortalSearchItem['matchedBy']>, string>> = {
  document: 'Coincide el documento',
  phone: 'Coincide el teléfono',
  email: 'Coincide el correo',
};

function matchChipOf(item: PortalSearchItem): string | null {
  if (item.type === 'contract') {
    return item.matchedField === 'address' ? 'Coincide la dirección' : null;
  }

  if (item.type !== 'subscriber' && item.type !== 'opportunity') {
    return null;
  }

  if (
    item.type === 'subscriber' &&
    item.matchedBy === 'document' &&
    item.personType === 'JURIDICA'
  ) {
    return 'Coincide el NIT';
  }

  return item.matchedBy ? (CONTACT_CHIPS[item.matchedBy] ?? null) : null;
}

function joinDetail(parts: ReadonlyArray<string>): string {
  return parts.filter(Boolean).join(' · ');
}

interface ItemView {
  title: string;
  detail: string;
  status: string;
  statusVariant?: GlobalSearchItem['statusVariant'];
  route: string;
}

/** Lo que el usuario no puede ver; lo decide el permiso, no el rol (ADR-120). */
export interface SearchViewAccess {
  /** Sin `address.list` la API no entrega el municipio (D-3). */
  addressRestricted: boolean;
  /** Sin `crm.expedientes.read` la ficha de la oportunidad no abre: el resultado lleva al listado. */
  canOpenExpediente: boolean;
}

const OPEN_ACCESS: SearchViewAccess = { addressRestricted: false, canOpenExpediente: true };

function itemView(item: PortalSearchItem, access: SearchViewAccess): ItemView | null {
  const { addressRestricted } = access;
  switch (item.type) {
    case 'subscriber': {
      const protectedHolder = item.privacy !== 'none';
      // La fila por identificador (v3) no entrega municipio ni documento: se omiten, porque «Sin
      // ubicación» y «Doc. no disponible» harían pensar que el dato no existe. Se distingue por
      // `matchedBy`, no por los nulos: una fila de texto legítima también los trae y conserva
      // sus respaldos (CA-45).
      const identifierLookupRow = item.matchedBy != null;
      return {
        title:
          item.privacy === 'anonymized'
            ? 'Suscriptor anonimizado'
            : item.title?.trim() || 'Suscriptor sin nombre',
        detail: joinDetail([
          PERSON_TYPE_META[item.personType]?.label ?? '',
          ...(identifierLookupRow
            ? []
            : [
                locationOf(item.municipality, protectedHolder),
                maskedDocumentLabel(item.maskedDocument),
              ]),
        ]),
        // En la fila por identificador el estado llega en null (v3): sin chip.
        status: item.status ? (SUBSCRIBER_STATUS_META[item.status]?.label ?? '') : '',
        ...(item.status ? { statusVariant: SUBSCRIBER_STATUS_META[item.status]?.variant } : {}),
        route: `/dashboard/crm/subscribers/${item.id}`,
      };
    }
    case 'opportunity':
      return {
        title:
          item.privacy === 'anonymized'
            ? 'Oportunidad anonimizada'
            : item.title?.trim() || 'Oportunidad sin nombre',
        detail: joinDetail([
          formatAcquisitionChannel(item.channel),
          locationOf(item.municipality, item.privacy !== 'none', addressRestricted),
          formatAssuranceDateTime(item.createdAt),
        ]),
        status: formatExpedienteStatus(item.status),
        statusVariant: getStatusBadgeVariant(item.status),
        route: access.canOpenExpediente
          ? `/dashboard/crm/expedientes/${item.id}`
          : '/dashboard/crm/expedientes',
      };
    case 'ticket':
      return {
        title: item.title,
        detail: joinDetail([
          getAssuranceTicketTypeLabel(item.category),
          formatAssuranceDateTime(item.filedAt),
        ]),
        status: getAssuranceTicketStatusLabel(item.status),
        statusVariant: getAssuranceTicketStatusVariant(item.status),
        route: `/dashboard/assurance/tickets/${item.id}`,
      };
    case 'contract':
      return {
        title: formatContractAlias(item.title) || 'Contrato sin alias',
        detail: joinDetail([
          item.planName?.trim() || 'Sin plan',
          locationOf(item.municipality, item.privacy !== 'none', addressRestricted),
        ]),
        status: CONTRACT_STATUS_META[item.status]?.label ?? '',
        statusVariant: CONTRACT_STATUS_META[item.status]?.variant,
        route: `/dashboard/crm/subscribers/${item.subscriberId}/services/${item.id}`,
      };
    case 'execution_order':
      return {
        title: item.title,
        detail: joinDetail([
          EXECUTION_ORDER_WORK_TYPE_LABELS[item.orderType] ?? '',
          item.scheduledAt ? formatAssuranceDateTime(item.scheduledAt) : 'Sin programar',
          locationOf(item.municipality),
        ]),
        status: EXECUTION_ORDER_STATUS_LABELS[item.status] ?? '',
        route: `/dashboard/operations/execution-orders?executionOrderId=${item.id}`,
      };
    case 'equipment':
      return {
        title: item.title,
        detail: joinDetail([
          [item.brand, item.model].filter(Boolean).join(' '),
          item.warehouse ?? '',
        ]),
        status: getSerializedAssetStatusLabel(item.status),
        statusVariant: getSerializedAssetStatusBadgeVariant(item.status),
        route: `/dashboard/inventory?abrir=${item.id}`,
      };
    case 'user':
      // Nunca el correo: el contrato ni lo trae. Sin sede: el servidor no la envía (spec §4.4).
      return {
        title: item.title?.trim() || 'Usuario sin nombre',
        detail: (item.role && PORTAL_USER_ROLE_LABELS[item.role]) || '',
        status: PORTAL_USER_STATUS_LABELS[item.status] ?? '',
        route: `/dashboard/users?abrir=${item.id}`,
      };
    default:
      return null;
  }
}

/** Fila de un resultado del servidor; `null` si su tipo aún no tiene destino por id (CA-30). */
export function toGlobalSearchItem(
  item: PortalSearchItem,
  access: SearchViewAccess = OPEN_ACCESS,
): GlobalSearchItem | null {
  const view = itemView(item, access);
  if (!view || !isSearchableType(item.type)) {
    return null;
  }

  return {
    id: `${item.type}:${item.id}`,
    type: item.type,
    title: view.title,
    typeLabel: TYPE_LABELS[item.type],
    detail: view.detail,
    status: view.status || null,
    statusVariant: view.statusVariant ?? 'neutral',
    matchChip: matchChipOf(item),
    route: view.route,
  };
}

export function isSearchableType(type: string): type is SearchableType {
  return (SEARCHABLE_TYPES as readonly string[]).includes(type);
}

interface BuiltGroup {
  group: GlobalSearchGroup | null;
  best: GlobalSearchItem | null;
}

/**
 * Un grupo del servidor. El registro de «Mejor coincidencia» sale de su grupo y de su total, así no
 * se repite ni cambia el «Hay N más» (CA-29).
 */
function remoteGroup(
  group: PortalSearchGroup,
  exactId: string | null,
  access: SearchViewAccess,
): BuiltGroup {
  const key = group.type;
  const label = GLOBAL_SEARCH_GROUP_LABELS[key];

  // `timeout` se trata como `error`: en ambos casos solo se puede reintentar.
  if (group.status !== 'ok') {
    return { group: { key, label, total: 0, state: 'error', items: [] }, best: null };
  }

  const mapped = group.items.flatMap((item) => toGlobalSearchItem(item, access) ?? []);
  const best = exactId ? (mapped.find((item) => item.id === `${key}:${exactId}`) ?? null) : null;
  const rest = mapped.filter((item) => item !== best);

  if (rest.length === 0) {
    return { group: null, best };
  }

  return {
    group: {
      key,
      label,
      total: Math.max(group.total ?? 0, mapped.length) - (best ? 1 : 0),
      state: 'ok',
      items: rest.slice(0, SEARCH_ROWS_PER_GROUP),
    },
    best,
  };
}

/** Captura vacía para un texto cuya consulta terminó con 401: cierra el estado pendiente sin pintar. */
export function buildSessionExpiredSnapshot(query: string): GlobalSearchSnapshot {
  return {
    query,
    groups: [],
    searchedRemote: false,
    allFailed: false,
    exact: null,
    sessionExpired: true,
  };
}

/** La consulta entera falló (red, 5xx, tiempo o respuesta fuera de contrato): error total. */
export function buildFailedSnapshot(
  query: string,
  links: ReadonlyArray<GlobalSearchNavLink>,
  access: SearchViewAccess = OPEN_ACCESS,
): GlobalSearchSnapshot {
  const goto = buildModuleGroup(links, query);
  return {
    query,
    groups: goto ? [goto] : [],
    searchedRemote: true,
    allFailed: true,
    exact: null,
  };
}

/**
 * Límite de uso: se conservan los resultados del texto anterior (sin «Mejor coincidencia» y sin
 * teclado) y «Ir a» sigue disponible para el texto actual (spec §6, CA-46).
 */
export function buildRateLimitedSnapshot(
  query: string,
  previous: GlobalSearchSnapshot | null,
  links: ReadonlyArray<GlobalSearchNavLink>,
  rateLimit: GlobalSearchRateLimit,
): GlobalSearchSnapshot {
  const goto = buildModuleGroup(links, query);
  const kept = (previous?.groups ?? [])
    .filter((group) => group.key !== 'goto' && group.state === 'ok')
    .map((group): GlobalSearchGroup => ({ ...group, stale: true }));

  return {
    query,
    groups: [...(goto ? [goto] : []), ...kept],
    searchedRemote: false,
    allFailed: false,
    exact: null,
    rateLimit,
  };
}

/** Orden fijo de §6.1: Mejor coincidencia, grupos del servidor y «Ir a» (que sube si el texto abre un módulo). */
export function buildSnapshot(
  query: string,
  result: PortalSearchResult | null,
  links: ReadonlyArray<GlobalSearchNavLink>,
  access: SearchViewAccess = OPEN_ACCESS,
): GlobalSearchSnapshot {
  const goto = buildModuleGroup(links, query);
  const served = (result?.groups ?? []).filter((group) => isSearchableType(group.type));
  const built = served.map((group) =>
    remoteGroup(
      group,
      result?.exactMatch?.type === group.type ? result.exactMatch.id : null,
      access,
    ),
  );
  const exact = built.find((entry) => entry.best)?.best ?? null;
  const remoteGroups = built.flatMap((entry) => entry.group ?? []);
  const bestGroup: GlobalSearchGroup[] = exact
    ? [
        {
          key: 'best',
          label: GLOBAL_SEARCH_GROUP_LABELS.best,
          total: 1,
          state: 'ok',
          items: [exact],
        },
      ]
    : [];
  const middle = [...bestGroup, ...remoteGroups];

  return {
    query,
    groups: goto ? (gotoLeads(links, query) ? [goto, ...middle] : [...middle, goto]) : middle,
    searchedRemote: result !== null,
    allFailed: served.length > 0 && served.every((group) => group.status !== 'ok'),
    exact,
  };
}

/** Reemplaza un grupo reintentado. Un grupo nuevo con registros deja de ser «único»: sin «Mejor coincidencia». */
export function mergeGroupRetry(
  base: PortalSearchResult,
  retried: PortalSearchResult,
  type: PortalSearchGroupType,
): PortalSearchResult {
  const replacement = retried.groups.find((group) => group.type === type);
  const groups = base.groups.flatMap((group) =>
    group.type !== type ? [group] : replacement ? [replacement] : [],
  );
  const addsRecords = replacement?.status === 'ok' && replacement.items.length > 0;

  return { ...base, groups, exactMatch: addsRecords ? null : base.exactMatch };
}
