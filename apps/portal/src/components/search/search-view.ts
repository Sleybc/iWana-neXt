import type { GlobalSearchRemoteType } from '@/lib/api-client';
import {
  buildAreaGroups,
  GLOBAL_SEARCH_GROUP_LABELS,
  remoteTypesFor,
  type GlobalSearchItem,
  type GlobalSearchNavLink,
  type GlobalSearchSnapshot,
} from './search-model';

export type SearchOptionModel =
  | { kind: 'item'; key: string; item: GlobalSearchItem }
  | { kind: 'retry'; key: string; group: GlobalSearchRemoteType | null; text: string };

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

export type SearchNotice = 'help' | 'min-chars' | 'empty' | 'error';

export interface SearchView {
  notice: SearchNotice | null;
  helpText: string;
  sections: SearchSection[];
  /** Todas las opciones en orden de lectura: es lo que recorren las flechas. */
  options: SearchOptionModel[];
}

/** La ayuda solo nombra lo que el rol puede buscar: sin pistas de grupos ocultos (spec §2.4). */
export function buildHelpText(types: ReadonlyArray<GlobalSearchRemoteType>): string {
  const labels = types.map((type) => GLOBAL_SEARCH_GROUP_LABELS[type].toLowerCase());
  return labels.length > 0
    ? `Busca ${labels.join(' y ')}, o ve directo a un módulo.`
    : 'Ve directo a un módulo.';
}

function itemOption(item: GlobalSearchItem): SearchOptionModel {
  return { kind: 'item', key: item.id, item };
}

function moduleSections(links: ReadonlyArray<GlobalSearchNavLink>): SearchSection[] {
  return buildAreaGroups(links).map(({ area, items }) => ({
    key: `goto:${area ?? 'inicio'}`,
    name: area ? `${GLOBAL_SEARCH_GROUP_LABELS.goto}, ${area}` : GLOBAL_SEARCH_GROUP_LABELS.goto,
    heading: area ?? GLOBAL_SEARCH_GROUP_LABELS.goto,
    counter: null,
    extra: 0,
    options: items.map(itemOption),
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
              group: group.key as GlobalSearchRemoteType,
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
      options: group.items.map(itemOption),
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
}): SearchView {
  const { text, searchable, snapshot, links } = params;
  const helpText = buildHelpText(remoteTypesFor(links));

  if (!searchable) {
    const sections = moduleSections(links);
    return {
      notice: text.length > 0 ? 'min-chars' : 'help',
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

    if (snapshot.allFailed) {
      notice = 'error';
    } else if (!hasErrors && !hasRemoteItems && (snapshot.searchedRemote || !hasGoto)) {
      notice = 'empty';
    }
  }

  return {
    notice,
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
