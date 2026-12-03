import type { AccessPermissionKey, PortalSearchGroupType } from '@iwana/shared';
import {
  buildAreaGroups,
  GLOBAL_SEARCH_GROUP_LABELS,
  remoteTypesFor,
  type GlobalSearchItem,
  type GlobalSearchNavLink,
  type GlobalSearchRateLimit,
  type GlobalSearchSnapshot,
} from './search-model';

export type SearchOptionModel =
  | { kind: 'item'; key: string; item: GlobalSearchItem; stale: boolean }
  | { kind: 'retry'; key: string; group: PortalSearchGroupType | null; text: string };

export interface SearchSection {
  key: string;
  /** Nombre accesible del grupo. */
  name: string;
  /** Encabezado visible; `null` si el grupo solo se nombra para lectores de pantalla. */
  heading: string | null;
  /** «5 de 12» cuando hay más de lo mostrado. */
  counter: string | null;
  /** Cuántos resultados más hay sin mostrar. */
  extra: number;
  options: SearchOptionModel[];
}

export type SearchNotice = 'help' | 'min-chars' | 'empty' | 'error' | 'rate-limit';

export interface SearchView {
  notice: SearchNotice | null;
  /** Ventana superada y espera, cuando `notice` es `rate-limit`. */
  rateLimit: GlobalSearchRateLimit | null;
  helpText: string;
  sections: SearchSection[];
  /** Todas las opciones en orden de lectura: es lo que recorren las flechas. */
  options: SearchOptionModel[];
}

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

/** Mensaje del límite de uso con la espera restante (spec §7). */
export function rateLimitMessage({ window, seconds }: GlobalSearchRateLimit): string {
  if (window === 'minute') {
    return `Hiciste muchas búsquedas seguidas. Podrás volver a buscar en ${seconds} ${seconds === 1 ? 'segundo' : 'segundos'}.`;
  }

  const minutes = Math.ceil(seconds / 60);
  return `Llegaste al límite de búsquedas por documento, teléfono o correo. Podrás volver a buscar en ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}. Mientras tanto, «Ir a» sigue disponible.`;
}

function itemOption(item: GlobalSearchItem, stale = false): SearchOptionModel {
  return { kind: 'item', key: item.id, item, stale };
}

function moduleSections(links: ReadonlyArray<GlobalSearchNavLink>): SearchSection[] {
  return buildAreaGroups(links).map(({ area, items }) => ({
    key: `goto:${area ?? 'inicio'}`,
    name: area ? `${GLOBAL_SEARCH_GROUP_LABELS.goto}, ${area}` : GLOBAL_SEARCH_GROUP_LABELS.goto,
    heading: area ?? GLOBAL_SEARCH_GROUP_LABELS.goto,
    counter: null,
    extra: 0,
    options: items.map((item) => itemOption(item)),
  }));
}

function snapshotSections(snapshot: GlobalSearchSnapshot): SearchSection[] {
  const sections: SearchSection[] = [];

  for (const group of snapshot.groups) {
    if (group.state === 'error') {
      // Cuando fallan todos se pinta un solo «Reintentar», no una fila por grupo.
      if (!snapshot.allFailed) {
        sections.push({
          key: group.key,
          name: group.label,
          heading: group.label,
          counter: null,
          extra: 0,
          options: [
            {
              kind: 'retry',
              key: `retry:${group.key}`,
              group: group.key as PortalSearchGroupType,
              text: `No pudimos buscar en ${group.label}.`,
            },
          ],
        });
      }
      continue;
    }

    const shown = group.items.length;
    const hasMore = group.total > shown;
    sections.push({
      key: group.key,
      name: group.label,
      heading: group.label,
      counter: hasMore ? `${shown} de ${group.total}` : null,
      extra: hasMore ? group.total - shown : 0,
      options: group.items.map((item) => itemOption(item, group.stale)),
    });
  }

  if (snapshot.allFailed) {
    sections.push({
      key: 'retry-all',
      name: 'Reintentar búsqueda',
      heading: null,
      counter: null,
      extra: 0,
      options: [{ kind: 'retry', key: 'retry:all', group: null, text: '' }],
    });
  }

  return sections;
}

export function buildSearchView(params: {
  text: string;
  searchable: boolean;
  snapshot: GlobalSearchSnapshot | null;
  links: ReadonlyArray<GlobalSearchNavLink>;
  /** Rol de la sesión: algunos tipos solo los busca un rol (p. ej. usuarios). */
  role?: string | null | undefined;
  /** Permisos de la sesión: las órdenes de trabajo exigen su lectura aunque el menú las muestre. */
  hasPermission?: ((permission: AccessPermissionKey) => boolean) | undefined;
}): SearchView {
  const { text, searchable, snapshot, links, role, hasPermission } = params;
  const helpText = buildHelpText(remoteTypesFor(links, role, hasPermission));

  if (!searchable) {
    const sections = moduleSections(links);
    return {
      notice: text.length > 0 ? 'min-chars' : 'help',
      rateLimit: null,
      helpText,
      sections,
      options: sections.flatMap((section) => section.options),
    };
  }

  const sections = snapshot ? snapshotSections(snapshot) : [];
  let notice: SearchNotice | null = null;

  if (snapshot && !snapshot.sessionExpired) {
    const hasErrors = snapshot.groups.some((group) => group.state === 'error');
    const hasRemoteItems = snapshot.groups.some(
      (group) => group.key !== 'goto' && group.items.length > 0,
    );
    const hasGoto = snapshot.groups.some((group) => group.key === 'goto');

    if (snapshot.rateLimit) {
      notice = 'rate-limit';
    } else if (snapshot.allFailed) {
      notice = 'error';
    } else if (!hasErrors && !hasRemoteItems && (snapshot.searchedRemote || !hasGoto)) {
      notice = 'empty';
    }
  }

  return {
    notice,
    rateLimit: snapshot?.rateLimit ?? null,
    helpText,
    sections,
    options: sections.flatMap((section) => section.options),
  };
}

/** Sugerencia del estado «sin resultados» según lo que se escribió (spec §7). */
export function emptySuggestion(text: string): string {
  if (text.includes('@')) {
    return 'Los correos se buscan completos, por ejemplo nombre@ejemplo.com.';
  }

  if (/^[\d\s.+-]+$/.test(text)) {
    return 'Los documentos y teléfonos se buscan con el número completo.';
  }

  return 'Revisa la ortografía o prueba con el apellido o la razón social.';
}
