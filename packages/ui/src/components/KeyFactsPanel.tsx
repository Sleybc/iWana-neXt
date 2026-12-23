'use client';

import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../lib/utils';
import { interactiveFocusClassName } from '../focus';
import { Card } from './Card';

/**
 * Datos clave de una ficha (contrato DS 2026-12-08 §3.14 «KeyFactsPanel»): la rejilla de la página
 * (contenido de la pestaña y panel lateral fijo) y el panel. El panel vive fuera de los paneles de
 * pestaña, así que no se desmonta al cambiar de pestaña.
 *
 * Orden en el DOM (v1.8, WCAG 2.4.3): el primer render, igual en servidor y cliente, es el de
 * escritorio (contenido y luego panel). Bajo `lg` un efecto mueve ese mismo nodo antes del contenido
 * y le devuelve el foco si lo tenía; nunca se renderiza en dos posiciones durante el render. Bajo
 * `lg` el panel arranca plegado y el título es un botón; desde `lg` el título es texto.
 * Riesgo abierto del contrato (Anexo A): en móvil el panel salta de abajo a arriba al hidratar.
 */
const DESKTOP_QUERY = '(min-width: 1024px)';

export interface KeyFactsPanelProps {
  /** Contenido de la pestaña activa (columna izquierda desde `lg`). */
  children: React.ReactNode;
  /** Cuerpo del panel: una o más `KeyFactsSection`. */
  facts: React.ReactNode;
  /**
   * Fila a todo el ancho sobre las dos columnas (la lista de pestañas): el panel empieza debajo.
   * Bajo `lg` queda entre el panel y el contenido.
   */
  header?: React.ReactNode;
  /**
   * Tarjetas bajo el panel, en su misma columna; bajo `lg`, después del contenido. Con ellas el
   * panel deja de quedar fijo al desplazar.
   */
  asideExtra?: React.ReactNode;
  /** Nombre accesible único del panel. */
  title?: string;
  /** Nivel del encabezado del panel; `3` por defecto. */
  headingLevel?: 2 | 3;
  className?: string;
}

export function KeyFactsPanel({
  children,
  facts,
  header,
  asideExtra,
  title = 'Datos clave',
  headingLevel = 3,
  className,
}: KeyFactsPanelProps) {
  const Heading = `h${headingLevel}` as 'h2' | 'h3';
  const titleId = React.useId();
  const bodyId = React.useId();
  const gridRef = React.useRef<HTMLDivElement>(null);
  const headerRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const [desktop, setDesktop] = React.useState(true);
  const [open, setOpen] = React.useState(false);
  const [scrollable, setScrollable] = React.useState(false);

  // Mueve el mismo nodo del panel según el ancho, después de hidratar.
  React.useEffect(() => {
    const query = window.matchMedia(DESKTOP_QUERY);
    const sync = () => {
      const grid = gridRef.current;
      const content = contentRef.current;
      const panel = panelRef.current;
      setDesktop(query.matches);
      if (!grid || !content || !panel) return;
      const after = panel.previousElementSibling === content;
      if (query.matches === after) return;
      const hadFocus = panel.contains(document.activeElement);
      const focused = document.activeElement as HTMLElement | null;
      if (query.matches) content.after(panel);
      else grid.insertBefore(panel, headerRef.current ?? content);
      if (hadFocus) focused?.focus();
    };
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  // `tabIndex={0}` solo cuando el contenido desborda la altura máxima (desplazable con teclado).
  React.useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !desktop || typeof ResizeObserver === 'undefined') {
      setScrollable(false);
      return;
    }
    const measure = () => setScrollable(panel.scrollHeight > panel.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [desktop]);

  const hasHeader = header != null;
  const hasExtra = asideExtra != null;

  return (
    <div
      ref={gridRef}
      className={cn(
        'grid gap-6 lg:grid-cols-[minmax(0,1fr)_16rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_20rem]',
        // La fila flexible absorbe el alto del contenido para que las tarjetas sigan al panel.
        hasExtra && (hasHeader ? 'lg:grid-rows-[auto_auto_1fr]' : 'lg:grid-rows-[auto_1fr]'),
        className,
      )}
    >
      {hasHeader ? (
        <div ref={headerRef} className="min-w-0 lg:col-span-2 lg:col-start-1 lg:row-start-1">
          {header}
        </div>
      ) : null}
      <div
        ref={contentRef}
        className={cn(
          'flex min-w-0 flex-col gap-6 lg:col-start-1',
          hasHeader ? 'lg:row-start-2' : 'lg:row-start-1',
          hasExtra && 'lg:row-span-2',
        )}
      >
        {children}
      </div>
      <Card
        ref={panelRef}
        role="complementary"
        aria-labelledby={titleId}
        tabIndex={scrollable ? 0 : undefined}
        className={cn(
          'min-w-0 lg:col-start-2',
          // Con tarjetas debajo, fijarlo las taparía al desplazar.
          !hasExtra &&
            'lg:sticky lg:top-[calc(var(--portal-sticky-offset)+1rem)] lg:max-h-[calc(100dvh-var(--portal-sticky-offset)-2rem)] lg:overflow-y-auto',
          hasHeader ? 'lg:row-start-2' : 'lg:row-start-1',
          scrollable && interactiveFocusClassName,
        )}
      >
        <Heading
          id={titleId}
          className="text-base font-semibold text-iwana-primary dark:text-white/90"
        >
          {desktop ? (
            <span className="block border-b border-line-subtle px-5 py-4">{title}</span>
          ) : (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => setOpen((value) => !value)}
              className={cn(
                'flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl px-5 py-4 text-left',
                interactiveFocusClassName,
              )}
            >
              {title}
              <ChevronDown
                aria-hidden="true"
                className={cn('size-4 shrink-0 transition-transform', open && 'rotate-180')}
              />
            </button>
          )}
        </Heading>
        <div
          id={bodyId}
          data-open={desktop ? undefined : open}
          className="grid gap-5 p-5 data-[open=false]:hidden max-lg:border-t max-lg:border-line-subtle sm:grid-cols-2 lg:grid-cols-1"
        >
          {facts}
        </div>
      </Card>
      {hasExtra ? (
        <div
          className={cn(
            'flex min-w-0 flex-col gap-4 lg:col-start-2',
            hasHeader ? 'lg:row-start-3' : 'lg:row-start-2',
          )}
        >
          {asideExtra}
        </div>
      ) : null}
    </div>
  );
}

export interface KeyFactsSectionProps {
  title: string;
  children: React.ReactNode;
  className?: string;
}

/** Sección del panel: `h4` y, normalmente, una `DescriptionList` `columns={1}`. */
export function KeyFactsSection({ title, children, className }: KeyFactsSectionProps) {
  return (
    <section
      className={cn(
        'lg:border-t lg:border-line-subtle lg:pt-5 lg:first:border-t-0 lg:first:pt-0',
        className,
      )}
    >
      <h4 className="mb-3 text-sm font-semibold text-iwana-primary dark:text-white/90">{title}</h4>
      {children}
    </section>
  );
}
