'use client';

import * as React from 'react';
import { ChevronLeft } from 'lucide-react';
import { interactiveFocusClassName } from '../focus';
import { cn } from '../lib/utils';
import { Button } from './Button';
import { Card } from './Card';

/**
 * `SettingsLayout` (contrato DS 2026-12-08 §3.18, enmendado por la spec MOD00 2026-12-26 §13): el
 * marco de las subpáginas de Configuración. Desde `xl`, raíl de secciones y columna (768 px; sin
 * tope con `contentWidth="wide"`); bajo `xl`, sin raíl y con el retorno «‹ Configuración». La columna
 * es el contenedor `settings`: la maqueta de la pantalla responde a ella (`@…/settings:`), no a la
 * ventana. El `h1`, los permisos, los datos y la guarda de salida son de la pantalla.
 */
export interface SettingsLayoutProps {
  /** Áreas en orden de lectura; un área sin ítems no se pinta. */
  areas: readonly {
    id: string;
    label: string;
    items: readonly { id: string; label: string; href: string }[];
  }[];
  /** Sección actual; sin él, ningún `aria-current`. */
  activeItemId?: string | undefined;
  /** Destino de «‹ Configuración», solo bajo `xl`. */
  homeHref: string;
  /** Nombre accesible y título del raíl. */
  navLabel?: string;
  /** Enlace del router (p. ej. `next/link`); recibe `href`, `className` y `aria-current`. */
  linkComponent?: React.ElementType;
  /** `form` (defecto): 768 px. `wide`: todo el ancho, para pantallas de tablas y editores. */
  contentWidth?: 'form' | 'wide';
  children: React.ReactNode;
}

/** Aire que queda entre el ítem activo y el borde del raíl al desplazarlo. */
const REVEAL_MARGIN = 12;

/** Desplaza solo el raíl (`scrollIntoView` movería también la página). */
function revealInRail(rail: HTMLElement) {
  const item = rail.querySelector<HTMLElement>('[aria-current="page"]');
  if (!item) return;
  const box = rail.getBoundingClientRect();
  const target = item.getBoundingClientRect();
  if (target.top < box.top) rail.scrollTop -= box.top - target.top + REVEAL_MARGIN;
  else if (target.bottom > box.bottom) rail.scrollTop += target.bottom - box.bottom + REVEAL_MARGIN;
}

export function SettingsLayout({
  areas,
  activeItemId,
  homeHref,
  navLabel = 'Configuración',
  linkComponent: Link = 'a',
  contentWidth = 'form',
  children,
}: SettingsLayoutProps) {
  const id = React.useId();
  const railRef = React.useRef<HTMLDivElement>(null);
  const visibleAreas = areas.filter((area) => area.items.length > 0);
  // Clave estable: un `areas` nuevo en cada render no debe pisar el desplazamiento de la persona.
  const itemsKey = visibleAreas.flatMap((area) => area.items.map((item) => item.id)).join();

  React.useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    revealInRail(rail);
    // Bajo `xl` el raíl no tiene caja: se revela cuando la ventana vuelve a mostrarlo.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => revealInRail(rail));
    observer.observe(rail);
    return () => observer.disconnect();
  }, [activeItemId, itemsKey]);

  return (
    <div className="grid gap-8 xl:grid-cols-[15rem_minmax(0,1fr)] xl:items-start">
      <nav aria-label={navLabel} className="max-xl:hidden xl:sticky xl:top-22">
        {/* Se desplaza la tarjeta y no el `nav`: así conserva borde y esquinas cuando no cabe. */}
        <Card
          ref={railRef}
          className="flex flex-col gap-3 p-3 xl:max-h-[calc(100vh-7rem)] xl:overflow-y-auto"
        >
          <p className="px-3 text-lg font-semibold text-iwana-primary dark:text-white/90">
            {navLabel}
          </p>
          {visibleAreas.map((area) => {
            const labelId = `${id}-${area.id}`;
            return (
              <div key={area.id} role="group" aria-labelledby={labelId}>
                <p
                  id={labelId}
                  className="flex h-8 items-center px-3 text-xs font-semibold text-iwana-neutral-700 dark:text-iwana-neutral-400"
                >
                  {area.label}
                </p>
                <ul className="flex flex-col gap-1">
                  {area.items.map((item) => {
                    const active = item.id === activeItemId;
                    return (
                      <li key={item.id}>
                        <Link
                          href={item.href}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'relative flex min-h-10 items-center rounded-xl px-3 py-2 text-sm transition-colors duration-150 pointer-coarse:min-h-11',
                            interactiveFocusClassName,
                            active
                              ? 'bg-iwana-surface-soft font-semibold text-iwana-primary dark:bg-dark-surface-3 dark:text-white'
                              : 'font-medium text-iwana-neutral-800 hover:bg-iwana-surface-soft hover:text-iwana-primary dark:text-iwana-neutral-300 dark:hover:bg-dark-surface-3 dark:hover:text-white',
                          )}
                        >
                          {active ? (
                            <span
                              aria-hidden="true"
                              className="absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-iwana-secondary dark:bg-iwana-secondary-400"
                            />
                          ) : null}
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </Card>
      </nav>
      <div
        data-settings-content=""
        className={cn('@container/settings w-full min-w-0', contentWidth === 'form' && 'max-w-3xl')}
      >
        <Button asChild variant="ghost" size="sm" className="-ml-3 mb-1 xl:hidden">
          <Link href={homeHref}>
            <ChevronLeft aria-hidden="true" />
            <span>
              <span className="sr-only">Volver a </span>
              {navLabel}
            </span>
          </Link>
        </Button>
        <div className="flex flex-col gap-6">{children}</div>
      </div>
    </div>
  );
}
