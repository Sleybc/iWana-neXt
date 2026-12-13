'use client';

import * as React from 'react';
import { cn } from '../lib/utils';

/**
 * Canal entre las capas modales (cajón de `SidebarNav`, `Dialog`, `OperationalSidePeek`) y el marco: con una abierta, la columna del contenido
 * (cabecera, franja, avisos y `<main>`) queda `inert`. Es imperativo y no estado de React para que el
 * atributo se retire ANTES de que el registro de capas devuelva el foco al botón de menú, que vive allí.
 */
const ShellContentInertContext = React.createContext<(inert: boolean) => void>(() => undefined);

/** Mientras `active`, el contenido del `ShellLayout` que contiene al llamador queda `inert`. */
export function useShellContentInert(active: boolean): void {
  const setInert = React.useContext(ShellContentInertContext);
  React.useEffect(() => {
    if (!active) return undefined;
    setInert(true);
    return () => setInert(false);
  }, [active, setInert]);
}

/**
 * Host de los avisos de shell (contrato DS 2026-12-08 §3.4 «Banner global de shell»): la única
 * región viva de la franja. Existe siempre, vacío si no hay avisos; los `Alert placement="shell"`
 * entran y salen de dentro sin `role` propio y sin recrear los nodos que quedan.
 */
function ShellNoticeRegion({ children }: { children?: React.ReactNode }) {
  return (
    <div role="region" aria-label="Avisos del sistema" aria-live="polite">
      {children}
    </div>
  );
}

export interface ShellLayoutProps {
  /** `SidebarNav`: bajo `lg` es el cajón fijo; desde `lg` es la columna de la rejilla. */
  sidebar: React.ReactNode;
  /** `ShellHeader`. */
  header: React.ReactNode;
  /** Franja de marca de 4 px bajo la cabecera (§3.37: la consola). Decorativa. */
  stripe?: boolean;
  /** `Alert placement="shell"`; van dentro del host de avisos. */
  notices?: React.ReactNode;
  /** Lienzo de la pantalla. */
  children: React.ReactNode;
}

/**
 * Marco del shell (§3.6 «Geometría», §3.7, §3.34, §3.37, §2.12). Desde `lg`, rejilla de dos columnas
 * `18rem` ↔ `5.5rem` según `data-nav` de `<html>` con una sola transición de 200 ms; la columna del
 * contenido apila cabecera → franja → avisos → `<main>`. Un solo modelo de desplazamiento: el del
 * documento (cabecera y menú son sticky), así que ningún ancestro lleva `overflow` que cree contenedor de scroll;
 * la columna del contenido solo recorta el desborde horizontal con `overflow-x: clip` (no crea contenedor);
 * es `relative` para ser el bloque contenedor de los descendientes `absolute` (p. ej. `sr-only`), que de otro modo escapan del recorte.
 */
function ShellLayout({ sidebar, header, stripe = false, notices, children }: ShellLayoutProps) {
  const contentRef = React.useRef<HTMLDivElement>(null);
  // Contador: con capas apiladas (cajón + diálogo, diálogo sobre side peek) cerrar la superior no
  // devuelve la interactividad mientras otra siga abierta.
  const inertCount = React.useRef(0);
  const setContentInert = React.useCallback((inert: boolean) => {
    inertCount.current = Math.max(0, inertCount.current + (inert ? 1 : -1));
    contentRef.current?.toggleAttribute('inert', inertCount.current > 0);
  }, []);
  return (
    <ShellContentInertContext.Provider value={setContentInert}>
      <div
        className={cn(
          'min-h-dvh bg-white dark:bg-dark-surface-2',
          'lg:grid lg:grid-cols-[18rem_1fr] lg:transition-[grid-template-columns] lg:duration-200 lg:ease-linear motion-reduce:lg:transition-none lg:in-data-[nav=collapsed]:grid-cols-[5.5rem_1fr]',
        )}
      >
        {sidebar}
        <div ref={contentRef} className="relative flex min-h-dvh min-w-0 flex-col overflow-x-clip">
          {header}
          {stripe ? (
            <div
              aria-hidden="true"
              className="h-1 w-full shrink-0 bg-iwana-primary dark:bg-iwana-primary-300"
            />
          ) : null}
          <ShellNoticeRegion>{notices}</ShellNoticeRegion>
          <main
            id="main"
            tabIndex={-1}
            className="isolate flex-1 bg-iwana-neutral-50 outline-none dark:bg-dark-surface"
          >
            {children}
          </main>
        </div>
      </div>
    </ShellContentInertContext.Provider>
  );
}

export { ShellLayout, ShellNoticeRegion };
