'use client';

import { useMemo, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Combobox, ComboboxMulti, type ComboboxLabels, type ComboboxResult } from '@iwana/ui';

/**
 * Envoltura delgada de `Combobox` y `ComboboxMulti` de `@iwana/ui` (contrato DS §3.41.1): conserva la
 * API de `SearchablePicker` (ítem con `id`, `label` y `sublabel`, sustantivo del recurso y `total`)
 * para los wrappers por recurso. El comportamiento (umbral, debounce, cancelación, S1-S6, teclado)
 * es el del primitive.
 */

/** Ítem canónico del listbox — alineado al contrato lookup UX §3.3. */
export interface SearchablePickerItem {
  id: string;
  label: string;
  /** Detalle corto; si existe, la fila muestra `label — sublabel`. */
  sublabel?: string | null | undefined;
  /** Con motivo, la fila se ve y se anuncia, pero no se puede elegir. */
  disabledReason?: string | null | undefined;
}

export interface SearchablePickerSearchResult {
  /** Página de resultados de esta query (máx. dominio, tip. ≤20). */
  items: SearchablePickerItem[];
  /**
   * Conteo del universo filtrado por `q` (no del tenant completo).
   * Si `total > items.length` → estado S6.
   */
  total: number;
}

/**
 * Sustantivo del recurso — mismo criterio que PortalResourceNoun del pager.
 * Obligatorio: alimenta copy S1–S6 y aria-labels (CA-PICK-15).
 */
export interface SearchablePickerResourceNoun {
  singular: string;
  plural: string;
}

export type SearchablePickerLabels = {
  /** Default: `Buscar {singular}…` */
  placeholder: (resource: SearchablePickerResourceNoun) => string;
  /** Default: `Escribe al menos {minChars} caracteres` */
  threshold: string;
  /** Default: `Buscando…` (solo live region) */
  searching: string;
  /** Default: `No hay {plural} que coincidan` */
  empty: (resource: SearchablePickerResourceNoun) => string;
  /** Default: `No fue posible cargar {plural}.` */
  error: (resource: SearchablePickerResourceNoun) => string;
  /** Default: `Reintentar` */
  retry: string;
  /** Default: `Mostrando los {n} más relevantes. Afina la búsqueda.` */
  truncated: (n: number) => string;
  /** Default aria-label: `Limpiar selección` */
  clear: string;
  /** Default: `Resultados de {plural}` */
  listbox: (resource: SearchablePickerResourceNoun) => string;
  /**
   * Anuncio SR tras estabilizar.
   * Default: `{n} {singular|plural}` · truncado: `{n} de {total} {plural}. Afina la búsqueda.`
   */
  countAnnouncement: (args: {
    n: number;
    total: number;
    truncated: boolean;
    resource: SearchablePickerResourceNoun;
  }) => string;
};

export interface SearchablePickerBaseProps {
  /** REQUERIDO. Sustantivo para copy y a11y. */
  resource: SearchablePickerResourceNoun;
  /**
   * REQUERIDO. Lookup async. El consumidor cierra filtros de contexto
   * (`status`, `isActive`, …) dentro del callback — el primitive no los modela.
   * Debe respetar `signal` (AbortController) para cancelar respuestas obsoletas.
   */
  onSearch: (query: string, signal: AbortSignal) => Promise<SearchablePickerSearchResult>;
  /** Default 2 (CA-PICK-01). Contados sobre trim(). */
  minChars?: number | undefined;
  /** Default 300 (CA-PICK-02). */
  debounceMs?: number | undefined;
  placeholder?: string | undefined;
  label?: ReactNode | undefined;
  disabled?: boolean | undefined;
  id?: string | undefined;
  className?: string | undefined;
  /** Sobrescritura parcial de copy. Solo string / fn→string — nunca ReactNode. */
  labels?: Partial<SearchablePickerLabels> | undefined;
  /**
   * Slot opcional de fila. Default canónico: dos líneas / `label — sublabel`.
   * No puede omitir role=option ni el target ≥44×44.
   */
  renderItem?:
    | ((args: { item: SearchablePickerItem; active: boolean; selected: boolean }) => ReactNode)
    | undefined;
}

export interface SearchablePickerProps extends SearchablePickerBaseProps {
  /** id seleccionado o null. Controlado puro. */
  value: string | null;
  /**
   * Label (y sublabel opcional) del valor actual para S0 cuando el ítem
   * ya no está en `items` de la última query.
   */
  selectedItem?: Pick<SearchablePickerItem, 'label' | 'sublabel'> | null | undefined;
  /** null = limpiar. */
  onChange: (next: SearchablePickerItem | null) => void;
  /**
   * Estado de error del campo (opcional): borde de error, `aria-invalid` y `aria-describedby` al
   * mensaje que pinta el consumidor (p. ej. dentro de `FormField`). Sin estas props no cambia nada.
   */
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: boolean | 'true' | 'false' | undefined;
}

export interface SearchableMultiPickerProps extends SearchablePickerBaseProps {
  /** Selección actual (orden de inserción del operador). Controlado puro. */
  value: SearchablePickerItem[];
  onChange: (next: SearchablePickerItem[]) => void;
  /**
   * Quitar último chip con Backspace si el campo de búsqueda está vacío.
   * Default true (CA-PICK-16 / UX §5.3).
   */
  backspaceRemovesLast?: boolean | undefined;
}

const DEFAULT_MIN_CHARS = 2;

function buildLabels(
  partial: Partial<SearchablePickerLabels> | undefined,
  minChars: number,
): SearchablePickerLabels {
  return {
    placeholder: (resource) => `Buscar ${resource.singular}…`,
    threshold: `Escribe al menos ${minChars} caracteres`,
    searching: 'Buscando…',
    empty: (resource) => `No hay ${resource.plural} que coincidan`,
    error: (resource) => `No fue posible cargar ${resource.plural}.`,
    retry: 'Reintentar',
    truncated: (n) => `Mostrando los ${n} más relevantes. Afina la búsqueda.`,
    clear: 'Limpiar selección',
    listbox: (resource) => `Resultados de ${resource.plural}`,
    countAnnouncement: ({ n, total, truncated, resource }) =>
      truncated
        ? `${n} de ${total} ${resource.plural}. Afina la búsqueda.`
        : `${n} ${n === 1 ? resource.singular : resource.plural}`,
    ...partial,
  };
}

function DefaultItemContent({ item }: { item: SearchablePickerItem }) {
  const sub = item.sublabel?.trim();
  if (!sub && !item.disabledReason) {
    return <span className="block truncate font-medium">{item.label}</span>;
  }
  return (
    <span className={item.disabledReason ? 'block min-w-0 cursor-not-allowed' : 'block min-w-0'}>
      <span className="block truncate font-medium">{item.label}</span>
      {/* La raya larga es parte del nombre accesible «label — sublabel» (CA-PICK-04). */}
      {sub ? (
        <>
          <span className="sr-only"> — </span>
          <span className="block truncate text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {sub}
          </span>
        </>
      ) : null}
      {item.disabledReason ? (
        <>
          <span className="sr-only"> — </span>
          {/* atajo: `Combobox` no tiene opción deshabilitada; se marca desde aquí, subir a @iwana/ui. */}
          <span
            ref={markOptionDisabled}
            data-disabled-reason=""
            className="block text-xs font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300"
          >
            {item.disabledReason}
          </span>
        </>
      ) : null}
    </span>
  );
}

function markOptionDisabled(node: HTMLElement | null) {
  node?.closest('[role="option"]')?.setAttribute('aria-disabled', 'true');
}

function isBlockedOption(option: Element | null | undefined): boolean {
  return Boolean(option?.querySelector('[data-disabled-reason]'));
}

/**
 * Frena clic y Enter sobre una opción con motivo antes de que el primitive la elija. Lo pone en un
 * contenedor el selector que ofrece filas con `disabledReason`.
 */
export const blockDisabledOptions = {
  onClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (isBlockedOption((event.target as Element).closest('[role="option"]'))) {
      event.stopPropagation();
    }
  },
  onKeyDownCapture(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Enter') return;
    const activeId = (event.target as Element).getAttribute('aria-activedescendant');
    if (activeId && isBlockedOption(document.getElementById(activeId))) {
      event.preventDefault();
      event.stopPropagation();
    }
  },
};

/**
 * Lo que `Combobox` necesita de la API de `SearchablePicker`: los textos del recurso y la búsqueda
 * con `hasMore` en lugar de `total`. El `total` se guarda por resultado para el anuncio «{n} de {total}».
 */
function useComboboxAdapter(
  props: Pick<
    SearchablePickerBaseProps,
    'resource' | 'onSearch' | 'labels' | 'minChars' | 'placeholder' | 'renderItem'
  >,
) {
  const { resource, onSearch, labels: labelsPartial, minChars = DEFAULT_MIN_CHARS } = props;
  const totals = useRef(new WeakMap<readonly SearchablePickerItem[], number>());
  const labels = useMemo(() => {
    const merged = buildLabels(labelsPartial, minChars);
    const combobox: Partial<ComboboxLabels<SearchablePickerItem>> = {
      searching: merged.searching,
      empty: merged.empty(resource),
      error: merged.error(resource),
      retry: merged.retry,
      minChars: merged.threshold,
      count: ({ items, hasMore }) =>
        merged.countAnnouncement({
          n: items.length,
          total: totals.current.get(items) ?? items.length,
          truncated: hasMore,
          resource,
        }),
      truncated: merged.truncated,
      clear: merged.clear,
      listbox: merged.listbox(resource),
    };
    return { combobox, placeholder: merged.placeholder(resource) };
  }, [labelsPartial, minChars, resource]);

  async function search(
    query: string,
    signal: AbortSignal,
  ): Promise<ComboboxResult<SearchablePickerItem>> {
    const result = await onSearch(query, signal);
    totals.current.set(result.items, result.total);
    return { items: result.items, hasMore: result.total > result.items.length };
  }

  const { renderItem } = props;
  return {
    labels: labels.combobox,
    placeholder: props.placeholder ?? labels.placeholder,
    search,
    getKey: (item: SearchablePickerItem) => item.id,
    getLabel: (item: SearchablePickerItem) => item.label,
    renderOption: (args: { item: SearchablePickerItem; active: boolean; selected: boolean }) =>
      renderItem ? renderItem(args) : <DefaultItemContent item={args.item} />,
  };
}

export function SearchablePicker({
  value,
  selectedItem = null,
  onChange,
  minChars,
  debounceMs,
  label,
  disabled,
  id,
  className,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  ...rest
}: SearchablePickerProps) {
  const adapter = useComboboxAdapter({ ...rest, minChars });
  const invalid = ariaInvalid === true || ariaInvalid === 'true';
  const current: SearchablePickerItem | null =
    value === null
      ? null
      : { id: value, label: selectedItem?.label ?? '', sublabel: selectedItem?.sublabel };

  return (
    <Combobox<SearchablePickerItem>
      value={current}
      onValueChange={onChange}
      getKey={adapter.getKey}
      getLabel={adapter.getLabel}
      renderOption={adapter.renderOption}
      onSearch={adapter.search}
      minChars={minChars}
      debounceMs={debounceMs}
      placeholder={adapter.placeholder}
      label={label}
      disabled={disabled}
      id={id}
      className={className}
      labels={adapter.labels}
      invalid={invalid}
      aria-describedby={ariaDescribedBy}
    />
  );
}

export function SearchableMultiPicker({
  value,
  onChange,
  minChars,
  debounceMs,
  label,
  disabled,
  id,
  className,
  backspaceRemovesLast,
  ...rest
}: SearchableMultiPickerProps) {
  const adapter = useComboboxAdapter({ ...rest, minChars });

  return (
    <ComboboxMulti<SearchablePickerItem>
      value={value}
      onValueChange={onChange}
      getKey={adapter.getKey}
      getLabel={adapter.getLabel}
      renderOption={adapter.renderOption}
      onSearch={adapter.search}
      minChars={minChars}
      debounceMs={debounceMs}
      placeholder={adapter.placeholder}
      label={label}
      disabled={disabled}
      id={id}
      className={className}
      labels={adapter.labels}
      backspaceRemovesLast={backspaceRemovesLast}
    />
  );
}
