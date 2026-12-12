import { createElement } from 'react';
import { Building2, UserRound } from 'lucide-react';
import {
  Badge,
  type GlobalSearchCopy,
  type GlobalSearchGroup,
  type GlobalSearchRow,
  type GlobalSearchView,
} from '@iwana/ui';
import type { GlobalSearchGroup as ServerGroup, GlobalSearchItem } from '@/lib/api-client';
import type { PlatformNavItem } from '@/components/layout/platform-nav';
import {
  isTenantStatus,
  labelForTenantStatus,
  variantForTenantStatus,
} from '@/lib/tenant-status-label';
import { getWebUserRoleLabel } from '@/lib/user-labels';
import type { SearchSnapshot } from './useGlobalSearch';

/** Textos propios de la consola (§3.38 «Resultados por app»); el resto del copy es de `@iwana/ui`. */
export const PLATFORM_SEARCH_COPY: GlobalSearchCopy = {
  label: 'Buscar en la plataforma',
  help: 'Busca una empresa, una persona de una empresa o una sección de la consola.',
  emptyHint: 'Revisa la ortografía o prueba con el nombre de la empresa.',
};

const MIN_CHARS = 3;
const GROUP_LABELS = { tenants: 'Empresas', users: 'Usuarios de empresa', goto: 'Ir a' } as const;
/** Orden fijo de los grupos de registros (§3.38). */
const RECORD_GROUPS = ['tenants', 'users'] as const;

export type SearchLink = Pick<PlatformNavItem, 'href' | 'label' | 'icon' | 'area'>;

/** Minúsculas sin tildes, un carácter por carácter para conservar posiciones. */
const foldText = (value: string) =>
  value
    .split('')
    .map((char) => (char.normalize('NFD')[0] ?? char).toLowerCase())
    .join('');

/** Marcas de resaltado literales: si el título las trae, no se resalta (el título es dato del tenant). */
const LITERAL_MARK = /<\/?mark>/i;

/** Título con la coincidencia entre `<mark>` para `SearchHighlight`; sin coincidencia, `undefined`. */
function titleSnippetOf(title: string, query: string): string | undefined {
  const needle = foldText(query.trim());
  const index = needle && !LITERAL_MARK.test(title) ? foldText(title).indexOf(needle) : -1;
  if (index < 0) return undefined;
  const end = index + needle.length;
  return `${title.slice(0, index)}<mark>${title.slice(index, end)}</mark>${title.slice(end)}`;
}

/** Quita del subtítulo del servidor toda parte con correo: la fila nunca lo muestra (§3.38). */
const subtitleParts = (subtitle: string) =>
  subtitle.split(' · ').filter((part) => part.trim() !== '' && !part.includes('@'));

const iconOf = (Icon: PlatformNavItem['icon']) => createElement(Icon, { 'aria-hidden': true });

function tenantRow(item: GlobalSearchItem, query: string): GlobalSearchRow {
  // El estado viaja como texto del servidor («Active»): se mapea a su `Badge` y no se repite en el detalle.
  const status = item.meta?.trim().toUpperCase().replace(/\s+/g, '_') ?? '';
  const detail = item.subtitle.startsWith('Estado ') ? [] : subtitleParts(item.subtitle);
  const titleSnippet = titleSnippetOf(item.title, query);
  const detailMatches = detail.some((part) => foldText(part).includes(foldText(query.trim())));
  return {
    id: `tenants:${item.id}`,
    href: item.route,
    icon: iconOf(Building2),
    title: item.title,
    titleSnippet,
    typeLabel: 'Empresa',
    status: isTenantStatus(status)
      ? createElement(
          Badge,
          { variant: variantForTenantStatus(status) },
          labelForTenantStatus(status, { form: 'singular' }),
        )
      : undefined,
    detail,
    matchLabel: titleSnippet || detailMatches ? undefined : 'Coincide el identificador',
  };
}

function userRow(item: GlobalSearchItem, query: string): GlobalSearchRow {
  // Sin nombre el servidor pone el correo de título: nunca se pinta (§3.38).
  const title = item.title.includes('@') ? 'Usuario sin nombre' : item.title;
  const role = item.meta?.split(' · ')[0]?.trim() ?? '';
  // Un rol sin traducir llega en mayúsculas («ACCOUNTANT»): se pasa por el catálogo de la consola.
  const roleLabel = /^[A-Z][A-Z0-9 ]*$/.test(role)
    ? getWebUserRoleLabel(role.replace(/\s+/g, '_'))
    : role;
  const titleSnippet = titleSnippetOf(title, query);
  const emailMatched = item.highlights.some((h) => h.replace(/<\/?mark>/gi, '').includes('@'));
  return {
    id: `users:${item.id}`,
    href: item.route,
    icon: iconOf(UserRound),
    title,
    titleSnippet,
    typeLabel: 'Usuario de empresa',
    detail: [...subtitleParts(item.subtitle), ...(roleLabel ? [roleLabel] : [])],
    matchLabel: !titleSnippet && emailMatched ? 'Coincide el correo' : undefined,
  };
}

function recordGroup(
  key: (typeof RECORD_GROUPS)[number],
  group: ServerGroup,
  query: string,
): GlobalSearchGroup {
  const toRow = key === 'tenants' ? tenantRow : userRow;
  return {
    key,
    kind: 'records',
    label: GROUP_LABELS[key],
    total: group.total,
    rows: group.items.map((item) => toRow(item, query)),
  };
}

const gotoRow = (link: SearchLink): GlobalSearchRow => ({
  id: `goto:${link.href}`,
  href: link.href,
  icon: iconOf(link.icon),
  title: link.label,
  typeLabel: 'Sección',
  detail: [link.area],
});

/** «Ir a»: todo el menú que el rol ve (campo vacío o corto) o lo que coincide con el texto (§3.38). */
function gotoGroup(links: ReadonlyArray<SearchLink>, query: string): GlobalSearchGroup | null {
  const needle = foldText(query.trim());
  const matches = needle
    ? links.filter(
        (link) => foldText(link.label).includes(needle) || foldText(link.area).includes(needle),
      )
    : links;
  return matches.length === 0
    ? null
    : {
        key: 'goto',
        kind: 'goto',
        label: GROUP_LABELS.goto,
        total: matches.length,
        rows: matches.map(gotoRow),
      };
}

/** «Ir a» sube al primer lugar si el texto abre una etiqueta del menú o de un área (spec del portal §6.1). */
function gotoLeads(links: ReadonlyArray<SearchLink>, query: string): boolean {
  const needle = foldText(query.trim());
  return (
    needle.length >= MIN_CHARS &&
    links.some(
      (link) => foldText(link.label).startsWith(needle) || foldText(link.area).startsWith(needle),
    )
  );
}

/**
 * Modelo de vista de `GlobalSearch` (§3.38) a partir de la última captura. La captura puede ser de
 * un texto anterior mientras se escribe: con `pending` el estado es `loading` y las filas previas se
 * conservan. Orden: grupos de registros y «Ir a» (que sube si el texto abre un módulo).
 */
export function buildGlobalSearchView(params: {
  text: string;
  searchable: boolean;
  snapshot: SearchSnapshot | null;
  /** Hay una consulta pendiente o en curso para el texto actual. */
  pending: boolean;
  links: ReadonlyArray<SearchLink>;
}): GlobalSearchView {
  const { text, searchable, snapshot, pending, links } = params;

  if (!searchable) {
    const goto = gotoGroup(links, '');
    return { status: text.length > 0 ? 'short' : 'idle', query: text, groups: goto ? [goto] : [] };
  }

  const query = snapshot?.query ?? text;
  const goto = gotoGroup(links, query);
  const records =
    snapshot?.outcome === 'ok'
      ? RECORD_GROUPS.flatMap((key) => {
          const group = snapshot.response.groups.find((candidate) => candidate.type === key);
          return group && group.items.length > 0 ? [recordGroup(key, group, query)] : [];
        })
      : [];
  const groups = goto
    ? gotoLeads(links, query)
      ? [goto, ...records]
      : [...records, goto]
    : records;

  if (pending) return { status: 'loading', query, groups };
  if (snapshot?.outcome === 'session-expired')
    return { status: 'session-expired', query, groups: [] };
  if (snapshot?.outcome === 'failed') {
    return { status: 'failed', query, groups: goto ? [goto] : [] };
  }
  return { status: 'ready', query, groups };
}
