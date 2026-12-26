'use client';

import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import { useMediaQuery } from '../hooks/use-media-query';
import { useOverflowFade } from '../hooks/use-overflow-fade';
import { cn } from '../lib/utils';
import { Button } from './Button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from './Dialog';

export interface ModuleSubnavItem {
  id: string;
  label: string;
  icon?: LucideIcon;
}

export interface ModuleSubnavGroup {
  id: string;
  label: string;
  items: ModuleSubnavItem[];
  /**
   * v1.3 — aditivo (default false). Oculta el eyebrow del grupo en pantalla.
   * `label` sigue siendo obligatorio: es el nombre accesible del grupo.
   */
  hideLabel?: boolean;
}

export interface ModuleSubnavProps {
  groups: ModuleSubnavGroup[];
  value: string;
  onValueChange: (id: string) => void;
  ariaLabel: string;
}

const LG_QUERY = '(min-width: 1024px)';

function ModuleSubnavList({
  groups,
  value,
  labelledByPrefix,
  onSelect,
  orientation,
}: {
  groups: ModuleSubnavGroup[];
  value: string;
  labelledByPrefix: string;
  onSelect: (id: string) => void;
  orientation: 'horizontal' | 'vertical';
}) {
  const isHorizontal = orientation === 'horizontal';

  return (
    <div
      className={
        isHorizontal ? 'flex min-w-max flex-row items-stretch gap-4' : 'flex flex-col gap-4'
      }
    >
      {groups.map((group, index) => {
        const headingId = `${labelledByPrefix}-${group.id}`;
        // v1.3 (hideLabel): sin eyebrow, la lista pasa a aria-label para no
        // dejar un aria-labelledby apuntando a un heading inexistente; el
        // wrapper recibe la compensación de alineación documentada en tokens.
        const hideLabel = group.hideLabel === true;
        return (
          <Fragment key={group.id}>
            {isHorizontal && index > 0 ? (
              <div
                role="separator"
                aria-hidden="true"
                className="w-px shrink-0 self-stretch bg-line"
              />
            ) : null}
            <div className={cn('space-y-1', hideLabel && 'portal-subnav-group-sans-label')}>
              {hideLabel ? null : (
                <p className="portal-eyebrow px-1" id={headingId}>
                  {group.label}
                </p>
              )}
              <ul
                aria-label={hideLabel ? group.label : undefined}
                aria-labelledby={hideLabel ? undefined : headingId}
                className={isHorizontal ? 'flex flex-row gap-1' : 'flex flex-col gap-1'}
              >
                {group.items.map((item) => {
                  const isActive = item.id === value;
                  const ItemIcon = item.icon;
                  return (
                    <li key={item.id}>
                      <Button
                        type="button"
                        variant="bare"
                        size="lg"
                        className={cn(
                          'relative gap-2 rounded-lg px-3 py-2 transition-colors duration-150',
                          isHorizontal ? 'whitespace-nowrap' : 'w-full',
                          isActive
                            ? 'bg-iwana-surface-soft font-medium text-iwana-primary dark:bg-dark-surface-3 dark:text-iwana-primary-200'
                            : 'text-iwana-neutral-700 hover:bg-iwana-surface-soft dark:text-iwana-neutral-400 dark:hover:bg-dark-surface-3',
                        )}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => onSelect(item.id)}
                      >
                        {isActive ? (
                          <span
                            aria-hidden="true"
                            className={
                              isHorizontal
                                ? 'absolute bottom-0 left-3 right-3 h-0.5 rounded-full bg-iwana-secondary'
                                : 'absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-iwana-secondary'
                            }
                          />
                        ) : null}
                        {ItemIcon ? (
                          <ItemIcon
                            className={
                              isActive
                                ? 'h-4 w-4 shrink-0 text-iwana-secondary-700 dark:text-iwana-secondary'
                                : 'h-4 w-4 shrink-0 text-iwana-neutral-600 dark:text-iwana-neutral-400'
                            }
                            aria-hidden="true"
                          />
                        ) : null}
                        {item.label}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

function resolveSubnavItem(
  groups: ModuleSubnavGroup[],
  value: string,
): ModuleSubnavItem | undefined {
  for (const group of groups) {
    const item = group.items.find((entry) => entry.id === value);
    if (item) {
      return item;
    }
  }

  return groups[0]?.items[0];
}

/** Margen igual al degradado de `.iwana-tabs-fade`: la sección no queda bajo la zona atenuada. */
const FADE_WIDTH = 24;

/** Mueve solo el eje horizontal del raíl: `scrollIntoView` también desplazaría la página. */
function revealHorizontally(scroller: HTMLElement, target: Element) {
  const view = scroller.getBoundingClientRect();
  const item = target.getBoundingClientRect();
  if (item.left < view.left + FADE_WIDTH) {
    scroller.scrollLeft -= view.left + FADE_WIDTH - item.left;
  } else if (item.right > view.right - FADE_WIDTH) {
    scroller.scrollLeft += item.right - (view.right - FADE_WIDTH);
  }
}

/**
 * Subnavegación interna de módulo (contrato DS §3.41.9): barra horizontal con grupos desde `lg`;
 * bajo `lg`, un botón «Sección: …» que abre un `Dialog`. El `Dialog`/`OperationalSidePeek` que se
 * abra sobre la pantalla vuelve inerte el contenido del shell (donde vive este raíl), así que no
 * necesita estado propio.
 */
export function ModuleSubnav({ groups, value, onValueChange, ariaLabel }: ModuleSubnavProps) {
  // El servidor asume escritorio para no pintar el selector en el primer render.
  const isLgUp = useMediaQuery(LG_QUERY, true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const listId = useId();
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  useOverflowFade(scrollerRef, isLgUp);

  // La sección activa queda a la vista al cargar, al cambiar y cuando el ancho cambia.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const reveal = () => {
      const active = scroller.querySelector('[aria-current="page"]');
      if (active) revealHorizontally(scroller, active);
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(scroller);
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    return () => observer.disconnect();
  }, [value, isLgUp]);

  const currentItem = resolveSubnavItem(groups, value);
  const currentLabel = currentItem?.label ?? 'Sección';
  const CurrentIcon = currentItem?.icon;

  const handleSelect = useCallback(
    (id: string) => {
      onValueChange(id);
      setDialogOpen(false);
    },
    [onValueChange],
  );

  if (isLgUp) {
    return (
      <nav
        aria-label={ariaLabel}
        className="rounded-2xl border border-line bg-white p-2 shadow-iwana-soft dark:bg-dark-surface-2 lg:sticky lg:top-(--portal-sticky-offset) lg:z-(--z-sticky)"
      >
        {/* La máscara va en el desplazador y no en el `nav`: atenuaría su borde y su sombra. */}
        <div
          ref={scrollerRef}
          className="iwana-tabs-fade iwana-scroll-inset scroll-px-6 overflow-x-auto p-1"
          onFocus={(event) => revealHorizontally(event.currentTarget, event.target)}
        >
          <ModuleSubnavList
            groups={groups}
            value={value}
            labelledByPrefix={listId}
            onSelect={handleSelect}
            orientation="horizontal"
          />
        </div>
      </nav>
    );
  }

  return (
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="bare"
          size="lg"
          aria-haspopup="dialog"
          aria-expanded={dialogOpen}
          className="w-full justify-between gap-3 rounded-xl border border-line bg-white px-4 font-medium text-iwana-neutral-800 shadow-iwana-soft dark:bg-dark-surface-2 dark:text-iwana-neutral-300"
        >
          <span className="flex min-w-0 items-center gap-2">
            {CurrentIcon ? (
              <CurrentIcon
                className="h-4 w-4 shrink-0 text-iwana-secondary-700 dark:text-iwana-secondary"
                aria-hidden="true"
              />
            ) : null}
            <span>
              Sección: <span className="text-iwana-primary dark:text-white/90">{currentLabel}</span>
            </span>
          </span>
          <ChevronDown
            className="h-4 w-4 shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400"
            aria-hidden="true"
          />
        </Button>
      </DialogTrigger>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Elegir sección</DialogTitle>
        </DialogHeader>
        <nav aria-label={ariaLabel}>
          <ModuleSubnavList
            groups={groups}
            value={value}
            labelledByPrefix={`${listId}-sheet`}
            onSelect={handleSelect}
            orientation="vertical"
          />
        </nav>
      </DialogContent>
    </Dialog>
  );
}
