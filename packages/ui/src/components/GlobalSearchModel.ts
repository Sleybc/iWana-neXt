import type { ReactNode } from 'react';

/**
 * Modelo de vista de `GlobalSearch` (contrato DS 2026-12-08 §3.38, «Piezas»): la app consulta, ordena
 * (spec del portal §6.1) y arma este objeto; `GlobalSearch` solo lo pinta. Todo texto del servidor
 * llega aquí como dato y se pinta como texto: no hay HTML crudo.
 */

/** Tope de caracteres del campo (§3.38). */
export const GLOBAL_SEARCH_MAX_CHARS = 80;
/** Filas visibles por grupo y en «Ir a» (§3.38 «Tope»). */
export const GLOBAL_SEARCH_ROWS_PER_GROUP = 5;
export const GLOBAL_SEARCH_GOTO_ROWS = 3;

export interface GlobalSearchRow {
  /** Única en todo el modelo. */
  id: string;
  /** Destino interno (`/ruta`); un `href` que no lo sea no se pinta (ver `isInternalSearchHref`). */
  href: string;
  /** Icono `lucide-react` de la pastilla; sin repetir uno entre tipos distintos. */
  icon: ReactNode;
  title: string;
  /** El mismo título con la coincidencia entre `<mark>`; solo el título se resalta, nunca el detalle. */
  titleSnippet?: string | undefined;
  /** Tipo del registro («Suscriptor»): va en el nombre accesible, no en la vista. */
  typeLabel: string;
  /** `Badge` con el mapa de estado de su módulo (la búsqueda no tiene mapa propio). */
  status?: ReactNode;
  /** Partes del detalle sin datos sensibles: nunca correo, documento completo, teléfono ni monto. */
  detail?: readonly string[] | undefined;
  /** Qué coincidió cuando no es el título («Coincide el documento»); nunca el valor. */
  matchLabel?: string | undefined;
}

/** `best`: «Mejor coincidencia» (una fila, ya activa); `goto`: «Ir a» (módulos); `records`: el resto. */
export type GlobalSearchGroupKind = 'best' | 'records' | 'goto';

export interface GlobalSearchGroup {
  key: string;
  kind: GlobalSearchGroupKind;
  /** Encabezado visible («Suscriptores»), sentence case. */
  label: string;
  /** Total en el servidor; con más que las filas mostradas se pinta «5 de 12» y «Hay N más». */
  total?: number | undefined;
  /** Falló solo este grupo: se pinta la opción «Reintentar» en su lugar. */
  failed?: boolean | undefined;
  /** Resultado de un texto anterior que el límite de uso conserva: se ve pero no se opera. */
  stale?: boolean | undefined;
  rows: readonly GlobalSearchRow[];
}

export interface GlobalSearchRateLimit {
  window: 'minute' | 'hour';
  /** Segundos que faltan para poder volver a buscar. */
  seconds: number;
}

/**
 * - `idle`: campo vacío (ayuda + «Ir a»). `short`: menos de 3 caracteres y sin identificador.
 * - `loading`: petición en curso, o el texto cambió y la espera de 250 ms aún corre.
 * - `ready`: respuesta del texto actual (resultados, mejor coincidencia, muchos, sin resultados,
 *   error de un grupo y límites de uso se derivan de `groups` y `rateLimit`).
 * - `failed`: fallan todos los grupos o la red. `session-expired`: 401; la búsqueda no pinta nada.
 */
export type GlobalSearchStatus =
  | 'idle'
  | 'short'
  | 'loading'
  | 'ready'
  | 'failed'
  | 'session-expired';

export interface GlobalSearchView {
  status: GlobalSearchStatus;
  /** Texto normalizado al que responden `groups`; cambia cuando llega una respuesta nueva. */
  query: string;
  /** En el orden de pantalla (spec §6.1): «Mejor coincidencia», grupos, «Ir a»; o «Ir a» primero. */
  groups: readonly GlobalSearchGroup[];
  rateLimit?: GlobalSearchRateLimit | null | undefined;
}

/** Textos por app (§3.38 «Resultados por app»); el resto del copy es de `@iwana/ui`. */
export interface GlobalSearchCopy {
  /** Nombre del campo y marcador: «Buscar en el portal» / «Buscar en la plataforma». */
  label: string;
  /** Ayuda con el campo vacío. */
  help: string;
  /** Sugerencia de «sin resultados» cuando el texto tiene letras. */
  emptyHint: string;
}

export const GLOBAL_SEARCH_SHORT_TEXT = 'Escribe al menos 3 caracteres.';
export const GLOBAL_SEARCH_PICK_HINT = 'Elige un resultado con las flechas.';
export const GLOBAL_SEARCH_FAILED_TEXT = 'No pudimos completar la búsqueda.';

/** Quita los caracteres de control (pegado) y recorta al tope del campo. */
export function sanitizeGlobalSearchInput(value: string): string {
  return value.replace(/\p{Cc}/gu, '').slice(0, GLOBAL_SEARCH_MAX_CHARS);
}

/** Solo rutas internas: empieza con una barra, no es `//host`, ni lleva `\` ni caracteres de control. */
export function isInternalSearchHref(href: string): boolean {
  return /^\/(?![/\\])/.test(href) && !/[\\\p{Cc}]/u.test(href);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function rateLimitCopy({ window, seconds }: GlobalSearchRateLimit): {
  title: string;
  description: string;
} {
  if (window === 'minute') {
    return {
      title: 'Hiciste muchas búsquedas seguidas.',
      description: `Podrás volver a buscar en ${plural(seconds, 'segundo', 'segundos')}.`,
    };
  }
  const minutes = Math.ceil(seconds / 60);
  return {
    title: 'Llegaste al límite de búsquedas por documento, teléfono o correo.',
    description: `Podrás volver a buscar en ${plural(minutes, 'minuto', 'minutos')}. Mientras tanto, «Ir a» sigue disponible.`,
  };
}

/** Sugerencia de «sin resultados» según el texto (§3.38). */
export function emptyResultsHint(text: string, lettersHint: string): string {
  if (text.includes('@')) return 'Los correos se buscan completos, por ejemplo nombre@ejemplo.com.';
  if (/^[\d\s.+-]+$/.test(text)) {
    return 'Los documentos y teléfonos se buscan con el número completo.';
  }
  return lettersHint;
}

/**
 * Filas visibles de un grupo según su tope. El de «Ir a» (3) rige solo con texto buscado: en «Vacío
 * inicial» y «Corto» (§3.38, «Los doce estados») muestra todas las secciones del menú que el rol ve.
 */
export function visibleRows(
  group: GlobalSearchGroup,
  status: GlobalSearchStatus,
): readonly GlobalSearchRow[] {
  const gotoUncapped = group.kind === 'goto' && (status === 'idle' || status === 'short');
  const cap = group.kind === 'goto' ? GLOBAL_SEARCH_GOTO_ROWS : GLOBAL_SEARCH_ROWS_PER_GROUP;
  const rows = group.rows.filter((row) => isInternalSearchHref(row.href));
  return gotoUncapped ? rows : rows.slice(0, cap);
}

const recordGroups = (view: GlobalSearchView) => view.groups.filter((g) => g.kind !== 'goto');

/** `true` si se buscó, no falló nada y no hay ningún registro (solo «Ir a», si acaso). */
export function isEmptyResults(view: GlobalSearchView): boolean {
  return (
    view.status === 'ready' &&
    !view.rateLimit &&
    recordGroups(view).every((g) => !g.failed && visibleRows(g, view.status).length === 0)
  );
}

/**
 * Texto de la región viva cuando la consulta se asienta (§3.38 «Región viva»). «Buscando» y el
 * retardo de 60 ms los pone el componente; aquí solo el contenido.
 */
export function describeGlobalSearchView(view: GlobalSearchView): string {
  switch (view.status) {
    case 'idle':
    case 'session-expired':
      return '';
    case 'short':
      return GLOBAL_SEARCH_SHORT_TEXT;
    case 'loading':
      return 'Buscando';
    case 'failed':
      return GLOBAL_SEARCH_FAILED_TEXT;
    case 'ready': {
      if (view.rateLimit) {
        const { title, description } = rateLimitCopy(view.rateLimit);
        return `${title} ${description}`;
      }
      if (isEmptyResults(view)) return 'Sin resultados';
      const groups = recordGroups(view).filter(
        (g) => !g.failed && visibleRows(g, view.status).length > 0,
      );
      const total = groups.reduce((sum, g) => sum + visibleRows(g, view.status).length, 0);
      return total === 1
        ? '1 resultado'
        : `${total} resultados en ${plural(groups.length, 'grupo', 'grupos')}`;
    }
  }
}
