import { createElement } from 'react';
import type { PortalSearchGroupType } from '@iwana/shared';
import {
  ClipboardList,
  FileSignature,
  FileText,
  LayoutDashboard,
  LifeBuoy,
  Package,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import {
  Badge,
  type GlobalSearchCopy,
  type GlobalSearchGroup as ViewGroup,
  type GlobalSearchRow,
  type GlobalSearchView,
} from '@iwana/ui';
import { navGroups } from '@/components/layout/portal-nav';
import {
  buildAllModulesGroup,
  GLOBAL_SEARCH_GROUP_LABELS,
  remoteTypesFor,
  splitTitleMatch,
  type GlobalSearchGroup,
  type GlobalSearchItem,
  type GlobalSearchNavLink,
  type GlobalSearchSnapshot,
} from './search-model';

/** Textos propios del portal (§3.38 «Resultados por app»); el resto del copy es de `@iwana/ui`. */
export const PORTAL_SEARCH_LABEL = 'Buscar en el portal';
export const PORTAL_SEARCH_EMPTY_HINT =
  'Revisa la ortografía o prueba con el apellido o la razón social.';

/** La ayuda solo nombra lo que el rol puede buscar: sin pistas de grupos ocultos (spec §2.4). */
export function buildHelpText(types: ReadonlyArray<PortalSearchGroupType>): string {
  // Los contratos viajan con los suscriptores y no se nombran aparte, salvo que el rol busque
  // contratos y no suscriptores (auditor): entonces la ayuda los dice.
  const labels = types
    .filter((type) => type !== 'contract' || !types.includes('subscriber'))
    .map((type) => GLOBAL_SEARCH_GROUP_LABELS[type].toLowerCase());
  return labels.length > 0
    ? `Busca ${new Intl.ListFormat('es', { type: 'conjunction' }).format(labels)}, o ve directo a un módulo.`
    : 'Ve directo a un módulo.';
}

export function buildSearchCopy(
  links: ReadonlyArray<GlobalSearchNavLink>,
  role?: string | null,
  hasPermission?: Parameters<typeof remoteTypesFor>[2],
): GlobalSearchCopy {
  return {
    label: PORTAL_SEARCH_LABEL,
    help: buildHelpText(remoteTypesFor(links, role, hasPermission)),
    emptyHint: PORTAL_SEARCH_EMPTY_HINT,
  };
}

/** Icono por tipo: los módulos usan el mismo del menú; cada tipo de registro, uno propio sin repetirse. */
const moduleIconByHref = new Map(
  navGroups.flatMap((navGroup) => navGroup.items).map((item) => [item.href, item.icon] as const),
);

const recordIconByType: Record<Exclude<GlobalSearchItem['type'], 'module'>, LucideIcon> = {
  subscriber: Users,
  ticket: LifeBuoy,
  contract: FileSignature,
  opportunity: FileText,
  execution_order: ClipboardList,
  equipment: Package,
  user: UserRound,
};

function resolveIcon(item: GlobalSearchItem) {
  return item.type === 'module'
    ? (moduleIconByHref.get(item.route) ?? LayoutDashboard)
    : recordIconByType[item.type];
}

/** Marcas de resaltado literales: si el título las trae, no se resalta (el título es dato del tenant). */
const LITERAL_MARK = /<\/?mark>/i;

/**
 * Título con la coincidencia entre `<mark>` para `SearchHighlight`, que lo parte en segmentos y pinta
 * todo como texto. Sin coincidencia, o con un `<mark>` literal en el título, no hay fragmento.
 */
function titleSnippetOf(title: string, query: string): string | undefined {
  if (LITERAL_MARK.test(title)) return undefined;
  const segments = splitTitleMatch(title, query);
  if (!segments.some((segment) => segment.isMatch)) return undefined;
  return segments
    .map((segment) => (segment.isMatch ? `<mark>${segment.text}</mark>` : segment.text))
    .join('');
}

function toRow(item: GlobalSearchItem, query: string): GlobalSearchRow {
  const Icon = resolveIcon(item);
  return {
    id: item.id,
    href: item.route,
    icon: createElement(Icon, { 'aria-hidden': true }),
    title: item.title,
    titleSnippet: item.type === 'module' ? undefined : titleSnippetOf(item.title, query),
    typeLabel: item.typeLabel,
    status: item.status
      ? createElement(Badge, { variant: item.statusVariant }, item.status)
      : undefined,
    detail: item.detail ? item.detail.split(' · ') : undefined,
    matchLabel: item.matchChip ?? undefined,
  };
}

function toViewGroup(group: GlobalSearchGroup, query: string): ViewGroup {
  return {
    key: group.key,
    kind: group.key === 'best' ? 'best' : group.key === 'goto' ? 'goto' : 'records',
    label: group.label,
    total: group.total,
    failed: group.state === 'error',
    stale: group.stale,
    rows: group.items.map((item) => toRow(item, query)),
  };
}

/**
 * Modelo de vista de `GlobalSearch` (§3.38) a partir de la última captura. La captura puede ser de
 * un texto anterior mientras se escribe: con `pending` el estado es `loading` y las filas previas se
 * conservan sin operar. Los doce estados salen de `status`, `groups` y `rateLimit`.
 */
export function buildGlobalSearchView(params: {
  text: string;
  searchable: boolean;
  snapshot: GlobalSearchSnapshot | null;
  /** Hay una consulta pendiente o en curso para el texto actual. */
  pending: boolean;
  links: ReadonlyArray<GlobalSearchNavLink>;
}): GlobalSearchView {
  const { text, searchable, snapshot, pending, links } = params;

  if (!searchable) {
    const goto = buildAllModulesGroup(links);
    return {
      status: text.length > 0 ? 'short' : 'idle',
      query: text,
      groups: goto ? [toViewGroup(goto, text)] : [],
    };
  }

  const query = snapshot?.query ?? text;
  const groups = (snapshot?.groups ?? []).map((group) => toViewGroup(group, query));

  if (pending) return { status: 'loading', query, groups };
  if (snapshot?.sessionExpired) return { status: 'session-expired', query, groups: [] };
  if (snapshot?.allFailed) {
    // Cuando fallan todos se pinta un solo «Reintentar», no una fila por grupo.
    return { status: 'failed', query, groups: groups.filter((group) => !group.failed) };
  }

  if (snapshot && !snapshot.searchedRemote && !snapshot.rateLimit) {
    // Sin consulta al servidor (403 del servidor o rol sin nada que buscar): solo «Ir a». `ready` pintaría
    // «No encontramos resultados» junto a módulos que sí se ofrecen, así que se queda en `idle` (spec §6, CA-4).
    return { status: 'idle', query, groups };
  }

  return { status: 'ready', query, groups, rateLimit: snapshot?.rateLimit ?? null };
}
