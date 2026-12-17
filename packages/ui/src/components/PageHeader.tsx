import * as React from 'react';

/**
 * Cabecera de página (contrato DS 2026-12-08 §3.5ter, v2.35 E9): el `h1`, su apoyo y las acciones
 * de la pantalla, **sin tarjeta** (el título va sobre el lienzo, como el Inicio y los tableros de
 * §3.33). Es la cabecera que `ModuleDashboard` pinta por dentro. `description` va en un `<p>`:
 * pasa solo contenido en línea (texto, `span`, `strong`, `time`, `Badge`). Una pantalla = un
 * `PageHeader` = un `h1`.
 */
export interface PageHeaderProps {
  /** `h1` de la página. */
  title: string;
  /** Apoyo bajo el título («{qué} · Última lectura a las {hora}»). Vacío no se dibuja. */
  description?: React.ReactNode;
  /** Botones y controles de la pantalla; la pantalla omite los que no tiene permiso para ver. */
  actions?: React.ReactNode;
  /**
   * Foco de llegada tras una navegación (R6): da `tabIndex={-1}` al `h1` y expone su nodo para que
   * la pantalla lo enfoque. Sin él, el `h1` no es enfocable.
   */
  headingRef?: React.Ref<HTMLHeadingElement>;
  /** `id` del `h1`, p. ej. para `aria-labelledby` del formulario de la página. */
  headingId?: string;
}

export function PageHeader({
  title,
  description,
  actions,
  headingRef,
  headingId,
}: PageHeaderProps) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1
          id={headingId}
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
          className="text-2xl font-semibold text-iwana-primary dark:text-white/90"
        >
          {title}
        </h1>
        {description ? (
          <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        // `min-w-0 max-w-full`: el bloque cede al ancho del encabezado y sus controles se ajustan
        // dentro (con texto ampliado un `SegmentedControl wrap="scroll"` desplaza en vez de recortarse).
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}
