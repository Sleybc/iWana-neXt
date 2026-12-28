'use client';

import * as React from 'react';
import { Check, ChevronDown, ChevronLeft } from 'lucide-react';
import { Button } from './Button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './DropdownMenu';
import { TabsNav, TabsNavLink } from './Tabs';
import { cn } from '../lib/utils';

/**
 * `SettingsLayout` (contrato DS 2026-12-08 §3.18, v2.69; spec MOD00 2026-12-26 §16): el marco de las
 * subpáginas de Configuración. En todos los anchos, encima de la columna: retorno «‹ Configuración»,
 * selector de grupo y pestañas del grupo actual. La columna (768 px; sin tope con
 * `contentWidth="wide"`) es el contenedor `settings`: la maqueta de la pantalla responde a ella
 * (`@…/settings:`), no a la ventana. El `h1`, los permisos, los datos y la guarda de salida son de
 * la pantalla.
 */
export interface SettingsLayoutProps {
  /** Grupos en orden de lectura, ya filtrados; un ítem = una pestaña. Un grupo sin ítems no se ofrece. */
  areas: readonly {
    id: string;
    label: string;
    items: readonly { id: string; label: string; href: string }[];
  }[];
  /** Pestaña actual; de ella sale el grupo. Sin ella, o si no existe, solo se ve el retorno. */
  activeItemId?: string | undefined;
  homeHref: string;
  /** Rótulo del retorno y de la lista de grupos. */
  navLabel?: string;
  /** Enlace del router; recibe `href`, `className`, `ref`, `role`, `onClick` y `aria-*`. */
  linkComponent?: React.ElementType;
  /** `form` (defecto): 768 px. `wide`: todo el ancho, para pantallas de tablas y editores. */
  contentWidth?: 'form' | 'wide';
  children: React.ReactNode;
}

type Area = SettingsLayoutProps['areas'][number];

interface GroupSelectorProps {
  areas: readonly Area[];
  current: Area;
  navLabel: string;
  linkComponent: React.ElementType;
}

function GroupSelector({ areas, current, navLabel, linkComponent: Link }: GroupSelectorProps) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  /** Un enlace por grupo que sigue montado con la lista cerrada. */
  const routerLinksRef = React.useRef<HTMLDivElement>(null);

  // `useLeaveGuard` detiene el clic en la captura de `window`, antes de que llegue al ítem. El foco
  // vuelve al botón en esa misma fase: ahí lo devuelve «Seguir editando» y, al moverlo la
  // confirmación a su diálogo, la lista se cierra. Efecto de maqueta para quedar registrado antes
  // que la guarda, que escucha desde un efecto normal.
  React.useLayoutEffect(() => {
    const returnFocus = (event: MouseEvent) => {
      if (listRef.current?.contains(event.target as Node)) {
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('click', returnFocus, true);
    return () => window.removeEventListener('click', returnFocus, true);
  }, []);

  // Al cambiar de pantalla sin elegir en la lista («atrás») no se queda abierta.
  React.useEffect(() => setOpen(false), [current.id]);

  const closeWhenFocusLeaves = (event: React.FocusEvent) => {
    const next = event.relatedTarget;
    if (next && next !== triggerRef.current && !listRef.current?.contains(next)) setOpen(false);
  };

  // «Salir sin guardar» repite el clic sobre el ítem, que ya no está montado: se le pasa al enlace
  // que sí lo está, para que navegue el router y no haya recarga.
  const followWithRouter = React.useCallback((event: Event) => {
    const item = event.currentTarget as HTMLElement;
    if (item.isConnected) return;
    const twin = Array.from(routerLinksRef.current?.querySelectorAll('a') ?? []).find(
      (link) => link.getAttribute('href') === item.getAttribute('href'),
    );
    if (!twin) return;
    event.preventDefault();
    twin.click();
  }, []);
  const itemRef = React.useCallback(
    (node: HTMLElement | null) => {
      node?.addEventListener('click', followWithRouter);
    },
    [followWithRouter],
  );

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild ref={triggerRef} onBlur={closeWhenFocusLeaves}>
          <Button
            variant="secondary"
            aria-label={`Cambiar de grupo: ${current.label}`}
            className="min-w-0 max-w-full aria-expanded:border-iwana-primary dark:aria-expanded:border-iwana-primary-300 [&_svg]:transition-transform aria-expanded:[&_svg]:rotate-180 motion-reduce:[&_svg]:transition-none"
          >
            <span className="truncate">{current.label}</span>
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        {/* El alto máximo solo actúa con la ventana muy baja (ampliación al 400 %). */}
        <DropdownMenuContent
          ref={listRef}
          align="start"
          width="w-64 max-sm:w-auto"
          className="max-h-[calc(100dvh-1rem)] overflow-y-auto max-sm:left-4! max-sm:right-4!"
          aria-label={`Grupos de ${navLabel}`}
          onBlur={closeWhenFocusLeaves}
        >
          {areas.map((area) => {
            const selected = area.id === current.id;
            return (
              <DropdownMenuItem
                key={area.id}
                asChild
                ref={itemRef}
                className="h-10 pointer-coarse:h-11 aria-[current=true]:font-semibold aria-[current=true]:text-iwana-primary dark:aria-[current=true]:text-white"
              >
                <Link href={area.items[0]!.href} aria-current={selected ? 'true' : undefined}>
                  {area.label}
                  {selected ? (
                    <Check
                      aria-hidden="true"
                      className="ml-auto size-4 shrink-0 text-iwana-secondary-700 dark:text-iwana-secondary-400"
                    />
                  ) : null}
                </Link>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <div ref={routerLinksRef} hidden>
        {areas.map((area) => (
          <Link key={area.id} href={area.items[0]!.href} tabIndex={-1} />
        ))}
      </div>
    </>
  );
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
  const groups = areas.filter((area) => area.items.length > 0);
  const current = groups.find((area) => area.items.some((item) => item.id === activeItemId));

  return (
    <div>
      <div className="mb-6 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Button asChild variant="ghost" className="-ml-3 px-3">
            <Link href={homeHref}>
              <ChevronLeft aria-hidden="true" />
              <span>
                <span className="sr-only">Volver a </span>
                {navLabel}
              </span>
            </Link>
          </Button>
          {current && groups.length > 1 ? (
            <GroupSelector
              areas={groups}
              current={current}
              navLabel={navLabel}
              linkComponent={Link}
            />
          ) : null}
          {current && groups.length === 1 ? (
            <span className="inline-flex min-h-10 items-center px-2 text-sm font-semibold text-iwana-primary pointer-coarse:min-h-11 dark:text-white/90">
              {current.label}
            </span>
          ) : null}
        </div>
        {current && current.items.length > 1 ? (
          <TabsNav aria-label={`Secciones de ${current.label}`}>
            {current.items.map((item) => (
              <TabsNavLink key={item.id} asChild active={item.id === activeItemId}>
                <Link href={item.href}>{item.label}</Link>
              </TabsNavLink>
            ))}
          </TabsNav>
        ) : null}
      </div>
      <div
        data-settings-content=""
        className={cn('@container/settings w-full min-w-0', contentWidth === 'form' && 'max-w-3xl')}
      >
        <div className="flex flex-col gap-6">{children}</div>
      </div>
    </div>
  );
}
