'use client';

import { cn } from '@iwana/ui';
import type { PortalSearchGroupType } from '@iwana/shared';
import { GlobalSearchResultItem, GlobalSearchRetryRow } from './GlobalSearchResultItem';
import { emptySuggestion, rateLimitMessage, type SearchView } from './search-view';

export type GlobalSearchOverlayProps = {
  /** Prefijo de ids: el listbox y cada opción cuelgan de él. */
  baseId: string;
  variant: 'popover' | 'sheet';
  view: SearchView;
  /** Texto buscado (normalizado): resalta el título y se repite en «sin resultados». */
  text: string;
  /** Hay una consulta pendiente para el texto actual. */
  isPending: boolean;
  /** Primera carga pasados 300 ms: esqueleto con la forma de la fila. */
  showSkeleton: boolean;
  activeKey: string | null;
  onNavigate: () => void;
  onActivate: (key: string) => void;
  onRetry: (group: PortalSearchGroupType | null) => void;
};

export function optionDomId(baseId: string, index: number): string {
  return `${baseId}-option-${index}`;
}

function SkeletonRows() {
  return (
    <div aria-hidden="true" className="space-y-2 px-2 py-2">
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex min-h-11 items-center gap-3">
          <span className="h-9 w-9 shrink-0 rounded-xl bg-gray-100 motion-safe:animate-pulse dark:bg-dark-surface-3" />
          <span className="flex-1 space-y-1.5">
            <span className="block h-3 w-2/5 rounded bg-gray-100 motion-safe:animate-pulse dark:bg-dark-surface-3" />
            <span className="block h-2.5 w-1/4 rounded bg-gray-100 motion-safe:animate-pulse dark:bg-dark-surface-3" />
          </span>
        </div>
      ))}
    </div>
  );
}

function Notice({ view, text }: { view: SearchView; text: string }) {
  const className = 'px-2 py-3 text-sm text-gray-600 dark:text-gray-300';

  switch (view.notice) {
    case 'help':
      return <p className={className}>{view.helpText}</p>;
    case 'min-chars':
      return <p className={className}>Escribe al menos 3 caracteres.</p>;
    case 'empty':
      return (
        <div className={className}>
          <p className="font-medium text-gray-800 dark:text-gray-100">
            No encontramos resultados para “{text}”.
          </p>
          <p className="mt-1">{emptySuggestion(text)}</p>
        </div>
      );
    case 'rate-limit':
      return view.rateLimit ? (
        <p className={className}>{rateLimitMessage(view.rateLimit)}</p>
      ) : null;
    case 'error':
      return (
        <p role="alert" className={className}>
          No pudimos completar la búsqueda. Revisa tu conexión e inténtalo de nuevo.
        </p>
      );
    default:
      return null;
  }
}

export function GlobalSearchOverlay({
  baseId,
  variant,
  view,
  text,
  isPending,
  showSkeleton,
  activeKey,
  onNavigate,
  onActivate,
  onRetry,
}: GlobalSearchOverlayProps) {
  const isPopover = variant === 'popover';

  return (
    <div
      className={cn(isPopover ? 'absolute top-full right-0 left-0 z-(--z-popover) mt-2' : 'mt-3')}
    >
      <div
        // Sin el clic en blanco robando el foco del campo: el foco DOM nunca sale del combobox.
        onMouseDown={(event) => event.preventDefault()}
        className={cn(
          'relative overflow-hidden border border-gray-200 bg-white dark:border-dark-border-2 dark:bg-dark-surface-2',
          isPopover ? 'rounded-[28px] shadow-[0_24px_80px_rgba(15,23,42,0.18)]' : 'rounded-2xl',
        )}
      >
        {isPending && view.options.length > 0 ? (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-0.5 bg-iwana-secondary motion-safe:animate-pulse dark:bg-iwana-secondary-400"
          />
        ) : null}

        <div className={cn('px-3 py-3', isPopover && 'max-h-[min(70vh,480px)] overflow-y-auto')}>
          <Notice view={view} text={text} />

          {showSkeleton ? <SkeletonRows /> : null}

          <div
            id={`${baseId}-listbox`}
            role="listbox"
            aria-label="Resultados de búsqueda"
            aria-busy={isPending}
            className="space-y-3"
          >
            {view.sections.map((section) => (
              <div
                key={section.key}
                role="group"
                aria-labelledby={
                  section.heading === section.name ? `${baseId}-heading-${section.key}` : undefined
                }
                aria-label={section.heading === section.name ? undefined : section.name}
                className="space-y-1"
              >
                {section.heading ? (
                  <div
                    id={`${baseId}-heading-${section.key}`}
                    className="flex items-baseline justify-between px-2 text-xs font-semibold text-gray-600 dark:text-gray-300"
                  >
                    <span>{section.heading}</span>
                    {section.counter ? (
                      <>
                        <span className="sr-only">, </span>
                        <span className="font-normal">{section.counter}</span>
                      </>
                    ) : null}
                  </div>
                ) : null}

                {section.options.map((option) => {
                  const id = optionDomId(baseId, view.options.indexOf(option));
                  const isActive = activeKey === option.key;

                  return option.kind === 'item' ? (
                    <GlobalSearchResultItem
                      key={option.key}
                      id={id}
                      item={option.item}
                      query={text}
                      isActive={isActive}
                      onNavigate={onNavigate}
                      onActivate={() => onActivate(option.key)}
                    />
                  ) : (
                    <GlobalSearchRetryRow
                      key={option.key}
                      id={id}
                      text={option.text}
                      isActive={isActive}
                      onRetry={() => onRetry(option.group)}
                      onActivate={() => onActivate(option.key)}
                    />
                  );
                })}

                {section.extra > 0 ? (
                  <p className="px-2 py-1 text-xs text-gray-600 dark:text-gray-300">
                    Hay {section.extra} más. Afina la búsqueda para verlos.
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </div>

        {isPopover ? (
          <p
            id={`${baseId}-help`}
            className="border-t border-gray-100 px-4 py-2 text-xs text-gray-600 dark:border-dark-border-2 dark:text-gray-300"
          >
            ↑ ↓ para moverte · Enter para abrir · Esc para cerrar
          </p>
        ) : null}
      </div>
    </div>
  );
}
