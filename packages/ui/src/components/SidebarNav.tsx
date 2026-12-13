'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { Button } from './Button';
import { Tooltip, TooltipProvider } from './Tooltip';
import { SkeletonBlock } from '../skeleton';
import { interactiveFocusClassName } from '../focus';
import { trapTab } from '../lib/focus-trap';
import { useLayerStack, useModalLayerCount } from '../lib/layer-stack';
import { useShellContentInert } from './ShellLayout';
import { cn } from '../lib/utils';

/**
 * Menú lateral (contrato DS 2026-12-08 §3.6, v2.34): `SidebarNav` (aside y cajón), `SidebarGroup`,
 * `SidebarItem` y `SidebarSubmenu`. Son presentacionales (§4.1): rutas, permisos, contadores y
 * plegado guardado los resuelve la app; aquí solo viven la receta, el teclado y las capas.
 *
 * El estado contraído (`w-22`) es el atributo `data-nav` de `<html>`, fuente única: el CSS lo lee con
 * `lg:in-data-[nav=collapsed]:`; solo el comportamiento (tooltip, flyout) lo lee en JS.
 */

// --- Estado contraído -------------------------------------------------------------------------

/** Preferencia de interfaz, no un token (ADR-081). Es la clave que ya usa el portal. */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'iwana-portal-sidebar-collapsed';

/**
 * Script en línea para el `<head>` (mismo patrón que `THEME_BOOTSTRAP_SCRIPT`): fija `data-nav` antes
 * del primer pintado. Solo escribe `data-nav`; el `<html>` lleva `suppressHydrationWarning`.
 */
export const SIDEBAR_NAV_BOOTSTRAP_SCRIPT = `(function(){var d=document.documentElement;try{d.setAttribute('data-nav',localStorage.getItem('${SIDEBAR_COLLAPSED_STORAGE_KEY}')==='true'?'collapsed':'expanded')}catch(e){d.setAttribute('data-nav','expanded')}})();`;

const DESKTOP_QUERY = '(min-width: 1024px)';
const DRAWER_QUERY = '(max-width: 1023px)';

/** Fija el estado en `<html>` y lo guarda; sin almacenamiento, la preferencia dura la sesión. */
export function setSidebarCollapsed(collapsed: boolean): void {
  document.documentElement.setAttribute('data-nav', collapsed ? 'collapsed' : 'expanded');
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(collapsed));
  } catch {
    // Sin almacenamiento la preferencia vive solo en esta sesión.
  }
}

export function toggleSidebarCollapsed(): void {
  setSidebarCollapsed(document.documentElement.getAttribute('data-nav') !== 'collapsed');
}

function subscribeDataNav(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-nav'] });
  return () => observer.disconnect();
}

/** `true` si la preferencia es «contraído» (aplique o no a este ancho). */
export function useSidebarCollapsed(): boolean {
  return React.useSyncExternalStore(
    subscribeDataNav,
    () => document.documentElement.getAttribute('data-nav') === 'collapsed',
    () => false,
  );
}

function useMediaQuery(query: string): boolean {
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return React.useSyncExternalStore(
    subscribe,
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    () => false,
  );
}

/** Contraído **y** desde `lg`: lo único que cambia el comportamiento (tooltip, flyout). */
function useCollapsedDesktop(): boolean {
  const collapsed = useSidebarCollapsed();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  return collapsed && desktop;
}

function isMacPlatform(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /mac|iphone|ipad/i.test(nav.userAgentData?.platform ?? nav.platform ?? '');
}

/** Teclas del atajo para el `kbd` del tooltip del botón de contraer: «Ctrl B» o «⌘ B». */
export function getSidebarShortcutKeys(): readonly [string, string] {
  return [isMacPlatform() ? '⌘' : 'Ctrl', 'B'];
}

/**
 * Submenú cuyo foco hay que recuperar tras alternar `data-nav`: contraer o expandir cambia el padre
 * entre enlace y `button` (y quita subítems y chevron), así que el elemento enfocado desaparece del
 * DOM y el foco caería a `body`. Lo fija el atajo y lo consume el submenú al renderizar.
 */
let refocusSubmenuId: string | null = null;

const TEXT_CONTROL = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/** Ctrl/⌘ + B con las exclusiones del contrato (§3.6 «Atajo»). Un solo oyente: lo monta `SidebarNav`. */
function handleShortcut(event: KeyboardEvent): void {
  if (event.key.toLowerCase() !== 'b' || event.defaultPrevented) return;
  if (event.altKey || event.shiftKey || event.repeat || event.isComposing) return;
  // En macOS solo ⌘ actúa; en el resto solo Ctrl.
  const modifier = isMacPlatform()
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
  if (!modifier) return;
  if (typeof window.matchMedia !== 'function' || !window.matchMedia(DESKTOP_QUERY).matches) return;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest(TEXT_CONTROL)))
    return;
  event.preventDefault();
  const active = document.activeElement;
  refocusSubmenuId =
    (active instanceof HTMLElement
      ? active.closest('[data-sidebar-submenu]')?.getAttribute('data-sidebar-submenu')
      : null) ?? null;
  toggleSidebarCollapsed();
}

// --- Contexto ---------------------------------------------------------------------------------

type SidebarLinkComponent = React.ElementType;
export type SidebarIcon = React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;

interface SidebarContextValue {
  Link: SidebarLinkComponent;
  /** Navegar cierra el cajón bajo `lg`. */
  onNavigate: () => void;
}

const SidebarContext = React.createContext<SidebarContextValue>({
  Link: 'a',
  onNavigate: () => undefined,
});

/** Rótulo del grupo: el flyout lo muestra en su cabecera (§3.6, «Grupo» contraído). */
const GroupLabelContext = React.createContext<string | undefined>(undefined);

// --- Recetas ----------------------------------------------------------------------------------
// Constantes con la clase completa: Tailwind solo detecta clases escritas enteras.

const ITEM_BASE = cn(
  'group relative flex h-10 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium pointer-coarse:h-11',
  interactiveFocusClassName,
  // Contraído: cuadrado de 40 px (44 táctil) con el icono centrado; el rótulo pasa a `sr-only`.
  'lg:in-data-[nav=collapsed]:mx-auto lg:in-data-[nav=collapsed]:size-10 lg:in-data-[nav=collapsed]:justify-center lg:in-data-[nav=collapsed]:gap-0 lg:in-data-[nav=collapsed]:px-0 pointer-coarse:lg:in-data-[nav=collapsed]:size-11',
);
const ITEM_REST =
  'text-iwana-neutral-800 hover:bg-iwana-surface-soft hover:text-iwana-primary dark:text-iwana-neutral-300 dark:hover:bg-dark-surface-3 dark:hover:text-white';
const ITEM_ACTIVE =
  'bg-iwana-surface-soft font-semibold text-iwana-primary dark:bg-dark-surface-3 dark:text-white';
const ICON_REST =
  'text-iwana-neutral-700 group-hover:text-iwana-primary dark:text-iwana-neutral-400 dark:group-hover:text-white';
const ICON_ACTIVE = 'text-iwana-secondary-700 dark:text-iwana-secondary-400';
// Derivado: 88 px − 1 px de borde − `p-3` del `nav` (12 px) − 40 px de ítem centrado ≈ 1,5 rem hasta
// el borde de la barra (44 px: 1,375 rem). Si cambian `w-22`, el padding del `nav` o el ítem, se recalcula.
const BAR_BASE =
  'absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-iwana-secondary dark:bg-iwana-secondary-400 lg:in-data-[nav=collapsed]:-left-6 pointer-coarse:lg:in-data-[nav=collapsed]:-left-5.5';
const LABEL = 'truncate lg:in-data-[nav=collapsed]:sr-only';
const COLLAPSED_ONLY_BLOCK = 'hidden lg:in-data-[nav=collapsed]:block';

// --- Contador ---------------------------------------------------------------------------------

export interface SidebarItemCounter {
  count: number;
  /** Solo `error` y `warning` tienen receta contraída (§3.6 «Contador contraído»). */
  tone: 'error' | 'warning';
  /** El conteo con su significado, para el nombre accesible: «12 casos vencidos». */
  description: string;
}

const COUNTER_SOLID_TONE = {
  error: 'bg-error-700 text-white dark:bg-error-400 dark:text-dark-surface',
  warning: 'bg-warning-700 text-white dark:bg-warning-400 dark:text-dark-surface',
} as const;

const COUNTER_TONAL_TONE = {
  error: 'bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-400',
  warning: 'bg-warning-50 text-warning-700 dark:bg-warning-500/15 dark:text-warning-400',
} as const;

const counterText = (count: number) => (count >= 100 ? '99+' : String(count));

/**
 * Expandido: insignia tonal al final de la fila. La cifra es decorativa; el conteo con su significado
 * va en un `sr-only` tras el rótulo, así que forma parte del nombre del ítem (rótulo + conteo).
 */
function CounterTonal({ counter }: { counter: SidebarItemCounter }) {
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          'ml-auto inline-flex h-5 items-center rounded-full px-2 text-xs font-medium tabular-nums lg:in-data-[nav=collapsed]:hidden',
          COUNTER_TONAL_TONE[counter.tone],
        )}
      >
        {counterText(counter.count)}
      </span>
      <span className="sr-only">, {counter.description}</span>
    </>
  );
}

/** Contraído: insignia sólida con anillo del color de la barra, sobre el icono. */
function CounterSolid({ counter }: { counter: SidebarItemCounter }) {
  return (
    <span
      aria-hidden="true"
      data-sidebar-counter=""
      className={cn(
        'absolute -right-1 top-0 ml-0 hidden h-4 min-w-4 items-center justify-center rounded-full px-1 text-xs leading-none tabular-nums ring-2 ring-white lg:in-data-[nav=collapsed]:inline-flex dark:ring-dark-surface-2',
        COUNTER_SOLID_TONE[counter.tone],
      )}
    >
      {counterText(counter.count)}
    </span>
  );
}

// --- Tooltip del rótulo -----------------------------------------------------------------------

/** `true` si el foco viene del teclado: un ítem con flyout no muestra tooltip al pasar el puntero. */
function isFocusVisible(el: HTMLElement | null): boolean {
  try {
    return !!el?.matches(':focus-visible');
  } catch {
    return true;
  }
}

/** Separación hasta el borde derecho de la barra + 8 px: el tooltip y el flyout se anclan a la barra. */
function offsetToBar(el: HTMLElement | null): number {
  const bar = el?.closest('aside');
  if (!el || !bar) return 8;
  return Math.round(bar.getBoundingClientRect().right - el.getBoundingClientRect().right + 8);
}

/**
 * Tooltip del rótulo con la barra contraída. El `Tooltip` envuelve siempre al ítem y solo se fuerza su
 * `open` a `false` cuando no aplica: cambiar el árbol al contraer remontaría el enlace y perdería el foco.
 */
function useCollapsedTooltip(
  ref: React.RefObject<HTMLElement | null>,
  { enabled, keyboardOnly }: { enabled: boolean; keyboardOnly: boolean },
) {
  const [open, setOpen] = React.useState(false);
  const [offset, setOffset] = React.useState(8);
  const visible = enabled && open;

  // Al cambiar el estado de la barra se cierra el tooltip abierto (§3.6 «Estado y persistencia»).
  React.useEffect(() => setOpen(false), [enabled]);

  React.useEffect(() => {
    if (!visible) return;
    const close = () => setOpen(false);
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [visible]);

  const onOpenChange = (next: boolean) => {
    if (next && keyboardOnly && !isFocusVisible(ref.current)) return;
    if (next) setOffset(offsetToBar(ref.current));
    setOpen(next);
  };
  return { open: visible, onOpenChange, sideOffset: offset };
}

// --- SidebarItem ------------------------------------------------------------------------------

export interface SidebarItemProps {
  href: string;
  /** Rótulo visible; contraído pasa a `sr-only` y sigue siendo el nombre accesible. */
  label: string;
  icon: SidebarIcon;
  /** Ruta activa: `aria-current="page"`, tinte, icono lima y barra. */
  current?: boolean;
  /** `aria-disabled`: conserva su tooltip contraído y no navega. */
  disabled?: boolean;
  counter?: SidebarItemCounter;
  onClick?: React.MouseEventHandler<HTMLElement>;
}

function SidebarItem({
  href,
  label,
  icon: Icon,
  current = false,
  disabled = false,
  counter,
  onClick,
}: SidebarItemProps) {
  const { Link, onNavigate } = React.useContext(SidebarContext);
  const collapsedDesktop = useCollapsedDesktop();
  const ref = React.useRef<HTMLElement | null>(null);
  const tooltip = useCollapsedTooltip(ref, { enabled: collapsedDesktop, keyboardOnly: false });

  return (
    <li>
      <Tooltip label={label} {...tooltip}>
        <Link
          ref={ref}
          href={href}
          aria-current={current ? 'page' : undefined}
          aria-disabled={disabled || undefined}
          onClick={(event: React.MouseEvent<HTMLElement>) => {
            if (disabled) {
              event.preventDefault();
              return;
            }
            onClick?.(event);
            onNavigate();
          }}
          className={cn(
            ITEM_BASE,
            current ? ITEM_ACTIVE : ITEM_REST,
            disabled && 'cursor-not-allowed opacity-50',
          )}
        >
          {current ? <span aria-hidden="true" className={BAR_BASE} /> : null}
          <span className="relative shrink-0">
            <Icon aria-hidden className={cn('size-5', current ? ICON_ACTIVE : ICON_REST)} />
            {counter ? <CounterSolid counter={counter} /> : null}
          </span>
          <span className={LABEL}>{label}</span>
          {counter ? <CounterTonal counter={counter} /> : null}
        </Link>
      </Tooltip>
    </li>
  );
}

/** Marcador de carga de un ítem: `h-10 rounded-xl` y una línea `h-3 w-24`. */
function SidebarItemSkeleton() {
  return (
    <li aria-hidden="true">
      <span className="flex h-10 items-center gap-3 px-3 lg:in-data-[nav=collapsed]:justify-center lg:in-data-[nav=collapsed]:px-0">
        <SkeletonBlock className="size-5 shrink-0 rounded-xl" />
        <SkeletonBlock className="h-3 w-24 lg:in-data-[nav=collapsed]:hidden" />
      </span>
    </li>
  );
}

// --- SidebarGroup -----------------------------------------------------------------------------

export interface SidebarGroupProps {
  /** Identifica la lista para `aria-controls`. */
  id: string;
  /** Sin rótulo (p. ej. «Inicio») el grupo no se pliega ni pinta encabezado. */
  label?: string;
  /** Controlado: la app guarda el plegado. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Hay pendientes dentro de un grupo plegado: lo añade al nombre del encabezado. */
  pending?: boolean;
  children: React.ReactNode;
}

function SidebarGroup({
  id,
  label,
  open: openProp,
  defaultOpen = true,
  onOpenChange,
  pending = false,
  children,
}: SidebarGroupProps) {
  const [inner, setInner] = React.useState(defaultOpen);
  const open = !label || (openProp ?? inner);
  const listId = `sidebar-group-${id}`;
  const toggle = () => {
    if (openProp === undefined) setInner(!open);
    onOpenChange?.(!open);
  };

  return (
    <GroupLabelContext.Provider value={label}>
      <section className="group/nav-group flex flex-col gap-1">
        {/* Contraído no hay encabezado: un separador marca el cambio de grupo (no antes del primero). */}
        <div
          aria-hidden="true"
          className="mx-2 my-2 hidden h-px bg-line group-first-of-type/nav-group:hidden! lg:in-data-[nav=collapsed]:block"
        />
        {label ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={toggle}
            className={cn(
              'flex h-8 w-full items-center gap-2 rounded-lg px-3 text-left text-xs font-semibold text-iwana-neutral-700 pointer-coarse:h-11 dark:text-iwana-neutral-400 lg:in-data-[nav=collapsed]:hidden',
              interactiveFocusClassName,
            )}
          >
            {label}
            {pending && !open ? <span className="sr-only">, con pendientes</span> : null}
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'ml-auto size-4 shrink-0 transition-transform motion-reduce:transition-none',
                !open && '-rotate-90',
              )}
            />
          </button>
        ) : null}
        {/* Plegado solo aplica expandido: contraído todos los ítems se ven. */}
        <ul
          id={listId}
          className={cn('flex-col gap-1', open ? 'flex' : 'hidden lg:in-data-[nav=collapsed]:flex')}
        >
          {children}
        </ul>
      </section>
    </GroupLabelContext.Provider>
  );
}

// --- SidebarSubmenu ---------------------------------------------------------------------------

export interface SidebarSubmenuItem {
  href: string;
  label: string;
  current?: boolean;
}

export interface SidebarSubmenuProps {
  /** Rótulo de la sección: nombre del padre y, contraído, del flyout. */
  label: string;
  /** Destino de la sección: el padre navega y despliega a la vez. */
  href: string;
  icon: SidebarIcon;
  /** Subsecciones ya filtradas por permisos; sin ninguna, el padre es un ítem simple. */
  items: readonly SidebarSubmenuItem[];
  /** Es la ruta de la sección misma (ningún hijo activo). */
  current?: boolean;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  counter?: SidebarItemCounter;
}

const FLYOUT_HOVER_OPEN_MS = 120;
const FLYOUT_HOVER_CLOSE_MS = 250;
// Un solo flyout abierto a la vez: pasar de uno a otro no espera (§3.6 «Apertura»).
let activeFlyout: { id: string; close: () => void } | null = null;

const MENU_ITEM =
  'relative flex h-8 w-full items-center gap-2 rounded-xl px-3 text-sm font-medium pointer-coarse:h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus';
const MENU_REST =
  'text-iwana-neutral-800 hover:bg-iwana-surface-soft hover:text-iwana-primary dark:text-iwana-neutral-300 dark:hover:bg-dark-surface-4 dark:hover:text-white';
const MENU_ACTIVE =
  'bg-iwana-surface-soft font-semibold text-iwana-primary dark:bg-dark-surface-4 dark:text-white';
const NEXT_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function SidebarSubmenu(props: SidebarSubmenuProps) {
  if (props.items.length === 0) {
    const { label, href, icon, current, counter } = props;
    return (
      <SidebarItem
        label={label}
        href={href}
        icon={icon}
        {...(current !== undefined ? { current } : {})}
        {...(counter ? { counter } : {})}
      />
    );
  }
  return <SidebarSubmenuWithItems {...props} />;
}

function SidebarSubmenuWithItems({
  label,
  href,
  icon: Icon,
  items,
  current = false,
  open: openProp,
  defaultOpen,
  onOpenChange,
  counter,
}: SidebarSubmenuProps) {
  const { Link, onNavigate } = React.useContext(SidebarContext);
  const groupLabel = React.useContext(GroupLabelContext);
  const collapsedDesktop = useCollapsedDesktop();
  const uid = React.useId();
  const listId = `sidebar-sub-${uid}`;
  const flyoutId = `sidebar-flyout-${uid}`;
  const childCurrent = items.some((item) => item.current);

  // --- Lista guía (expandido) ---
  const [innerOpen, setInnerOpen] = React.useState(defaultOpen ?? (current || childCurrent));
  const open = openProp ?? innerOpen;
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setInnerOpen(next);
    onOpenChange?.(next);
  };
  // La ruta activa nunca queda oculta tras navegar.
  const wasChildCurrent = React.useRef(childCurrent);
  React.useEffect(() => {
    if (childCurrent && !wasChildCurrent.current && !open) setOpen(true);
    wasChildCurrent.current = childCurrent;
    // `setOpen` cambia en cada render; solo importa la transición del hijo activo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [childCurrent]);

  // --- Flyout (contraído) ---
  const [flyout, setFlyout] = React.useState<'closed' | 'hover' | 'pinned'>('closed');
  const flyoutState = React.useRef(flyout);
  flyoutState.current = flyout;
  const flyoutOpen = collapsedDesktop && flyout !== 'closed';
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const flyoutRef = React.useRef<HTMLDivElement | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clearTimer = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };
  const closeFlyout = React.useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (activeFlyout?.id === uid) activeFlyout = null;
    setFlyout('closed');
  }, [uid]);
  const openFlyout = (pinned: boolean) => {
    clearTimer();
    if (activeFlyout && activeFlyout.id !== uid) activeFlyout.close();
    activeFlyout = { id: uid, close: closeFlyout };
    setFlyout((previous) => (pinned || previous === 'pinned' ? 'pinned' : 'hover'));
  };
  const scheduleOpen = () => {
    if (flyoutState.current !== 'closed') return clearTimer();
    clearTimer();
    if (activeFlyout && activeFlyout.id !== uid) return openFlyout(false);
    timer.current = setTimeout(() => openFlyout(false), FLYOUT_HOVER_OPEN_MS);
  };
  const scheduleClose = () => {
    clearTimer();
    if (flyoutState.current === 'pinned') return;
    timer.current = setTimeout(closeFlyout, FLYOUT_HOVER_CLOSE_MS);
  };
  const flyoutLinks = () =>
    Array.from(flyoutRef.current?.querySelectorAll<HTMLElement>('a[href]') ?? []);
  const focusTrigger = () => triggerRef.current?.focus();
  // Tras el atajo, el foco vuelve al padre de este submenú (ya enlace o `button`) y no se pierde.
  React.useEffect(() => {
    if (refocusSubmenuId !== uid) return;
    refocusSubmenuId = null;
    triggerRef.current?.focus();
  }, [collapsedDesktop, uid]);
  // El foco entra al primer enlace cuando el panel ya está en el DOM.
  const pendingFocus = React.useRef(false);
  React.useEffect(() => {
    if (!flyoutOpen || !pendingFocus.current) return;
    pendingFocus.current = false;
    flyoutLinks()[0]?.focus();
  }, [flyoutOpen]);

  // Salir de la barra contraída o desmontar libera el flyout.
  React.useEffect(() => {
    if (!collapsedDesktop) closeFlyout();
  }, [collapsedDesktop, closeFlyout]);
  React.useEffect(() => closeFlyout, [closeFlyout]);

  // Escape cierra solo la capa superior; el foco vuelve al icono del padre si estaba en el flyout.
  useLayerStack(
    flyoutOpen,
    () => {
      const active = document.activeElement;
      const hadFocus = active === triggerRef.current || !!flyoutRef.current?.contains(active);
      closeFlyout();
      if (hadFocus) focusTrigger();
    },
    undefined,
    { modal: false },
  );

  // Posición: a la derecha de la barra (+ 8 px), arriba = ítem − 4 px, a 8 px del viewport.
  React.useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const panel = flyoutRef.current;
    if (!flyoutOpen || !trigger || !panel) return;
    const item = trigger.getBoundingClientRect();
    const bar = (trigger.closest('aside') ?? trigger).getBoundingClientRect();
    const maxTop = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
    panel.style.left = `${bar.right + 8}px`;
    panel.style.top = `${Math.min(Math.max(item.top - 4, 8), maxTop)}px`;
  }, [flyoutOpen]);

  React.useEffect(() => {
    if (!flyoutOpen) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || triggerRef.current?.contains(target) || flyoutRef.current?.contains(target))
        return;
      closeFlyout();
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', closeFlyout);
    window.addEventListener('scroll', closeFlyout, { capture: true, passive: true });
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', closeFlyout);
      window.removeEventListener('scroll', closeFlyout, { capture: true });
    };
  }, [flyoutOpen, closeFlyout]);

  const tooltip = useCollapsedTooltip(triggerRef, {
    enabled: collapsedDesktop && !flyoutOpen,
    keyboardOnly: true,
  });

  const focusAfterTrigger = () => {
    const nav = triggerRef.current?.closest('aside');
    const trigger = triggerRef.current;
    const tabbable = Array.from(nav?.querySelectorAll<HTMLElement>(NEXT_FOCUSABLE) ?? []).filter(
      (el) => !el.closest('[inert], [data-sidebar-sublist]'),
    );
    const index = trigger ? tabbable.indexOf(trigger) : -1;
    (tabbable[index + 1] ?? trigger)?.focus();
  };

  const onFlyoutKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const links = flyoutLinks();
    const index = links.indexOf(document.activeElement as HTMLElement);
    const go = (target: number) => {
      event.preventDefault();
      links[(target + links.length) % links.length]?.focus();
    };
    switch (event.key) {
      case 'ArrowDown':
        return go(index + 1);
      case 'ArrowUp':
        return go(index - 1);
      case 'Home':
        return go(0);
      case 'End':
        return go(links.length - 1);
      case 'ArrowLeft':
        event.preventDefault();
        closeFlyout();
        return focusTrigger();
      case 'Tab':
        // Sin trampa de foco: el flyout está en el `body`, así que el orden lo resolvemos aquí.
        event.preventDefault();
        closeFlyout();
        return event.shiftKey ? focusTrigger() : focusAfterTrigger();
      default:
    }
  };

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!collapsedDesktop) return;
    const opens = ['Enter', ' ', 'ArrowRight'].includes(event.key);
    if (opens || (event.key === 'ArrowDown' && flyoutOpen)) {
      event.preventDefault();
      openFlyout(true);
      if (flyoutOpen) flyoutLinks()[0]?.focus();
      else pendingFocus.current = true;
    }
  };

  const full = current || (childCurrent && (!open || collapsedDesktop));
  const partial = childCurrent && open && !collapsedDesktop;
  const itemClass = cn(
    ITEM_BASE,
    'pr-10 lg:in-data-[nav=collapsed]:pr-0',
    full ? ITEM_ACTIVE : ITEM_REST,
    // Padre desplegado con hijo activo: solo peso y color; la barra va en el hijo (una sola por ruta).
    partial &&
      'font-semibold text-iwana-primary lg:in-data-[nav=collapsed]:bg-iwana-surface-soft dark:text-white dark:lg:in-data-[nav=collapsed]:bg-dark-surface-3',
  );
  const content = (
    <>
      {full ? <span aria-hidden="true" className={BAR_BASE} /> : null}
      {partial ? <span aria-hidden="true" className={cn(BAR_BASE, COLLAPSED_ONLY_BLOCK)} /> : null}
      <span className="relative shrink-0">
        <Icon aria-hidden className={cn('size-5', full || partial ? ICON_ACTIVE : ICON_REST)} />
        {counter ? <CounterSolid counter={counter} /> : null}
      </span>
      <span className={LABEL}>{label}</span>
      {counter ? <CounterTonal counter={counter} /> : null}
    </>
  );

  return (
    <li className="relative" data-sidebar-submenu={uid}>
      <div className="relative">
        <Tooltip label={label} {...tooltip}>
          {collapsedDesktop ? (
            <button
              ref={triggerRef as React.RefObject<HTMLButtonElement>}
              type="button"
              aria-expanded={flyoutOpen}
              aria-controls={flyoutId}
              onClick={() => (flyoutState.current === 'pinned' ? closeFlyout() : openFlyout(true))}
              onKeyDown={onTriggerKeyDown}
              onKeyUp={(event) => event.key === ' ' && event.preventDefault()}
              onPointerEnter={(event) => event.pointerType === 'mouse' && scheduleOpen()}
              onPointerLeave={(event) => event.pointerType === 'mouse' && scheduleClose()}
              className={itemClass}
            >
              {content}
            </button>
          ) : (
            <Link
              ref={triggerRef}
              href={href}
              aria-current={current ? 'page' : undefined}
              onClick={() => {
                if (!open) setOpen(true);
                onNavigate();
              }}
              className={itemClass}
            >
              {content}
            </Link>
          )}
        </Tooltip>
        {collapsedDesktop ? null : (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            aria-label={`Mostrar subsecciones de ${label}`}
            onClick={() => setOpen(!open)}
            className={cn(
              'absolute right-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-iwana-neutral-700 hover:bg-iwana-neutral-100 pointer-coarse:size-11 dark:text-iwana-neutral-400 dark:hover:bg-dark-surface-4 lg:in-data-[nav=collapsed]:hidden',
              interactiveFocusClassName,
            )}
          >
            <ChevronDown
              aria-hidden="true"
              className={cn(
                'size-4 transition-transform motion-reduce:transition-none',
                !open && '-rotate-90',
              )}
            />
          </button>
        )}
      </div>

      {/* Despliegue ≤ 200 ms solo con altura y opacidad; cerrado queda inerte. */}
      <div
        id={listId}
        data-sidebar-sublist=""
        inert={!open || undefined}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-200 ease-linear motion-reduce:transition-none lg:in-data-[nav=collapsed]:hidden',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="-m-1 min-h-0 overflow-hidden p-1">
          <ul className="ml-5 mt-1 flex flex-col gap-1 border-l border-line-subtle pl-3">
            {items.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={item.current ? 'page' : undefined}
                  onClick={onNavigate}
                  className={cn(
                    'relative flex h-8 items-center rounded-xl px-3 text-sm font-medium pointer-coarse:h-11',
                    interactiveFocusClassName,
                    item.current ? ITEM_ACTIVE : ITEM_REST,
                  )}
                >
                  {item.current ? (
                    <span
                      aria-hidden="true"
                      className="absolute -left-3.25 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-iwana-secondary dark:bg-iwana-secondary-400"
                    />
                  ) : null}
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {flyoutOpen
        ? createPortal(
            <div
              ref={flyoutRef}
              id={flyoutId}
              data-sidebar-submenu={uid}
              role="group"
              aria-label={`Subsecciones de ${label}`}
              onKeyDown={onFlyoutKeyDown}
              onPointerEnter={clearTimer}
              onPointerLeave={scheduleClose}
              className="fixed z-(--z-popover) w-56 overflow-visible rounded-2xl border border-line bg-white p-1 shadow-iwana-overlay before:absolute before:inset-y-0 before:-left-2 before:w-2 before:content-[''] dark:border-iwana-neutral-600 dark:bg-dark-surface-3"
            >
              {groupLabel ? (
                <p className="px-3 pb-1 pt-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {groupLabel}
                </p>
              ) : null}
              <Link
                href={href}
                onClick={() => {
                  closeFlyout();
                  onNavigate();
                }}
                className={cn(MENU_ITEM, MENU_REST, 'justify-between font-semibold')}
              >
                {label}
                <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
              </Link>
              <div aria-hidden="true" className="my-1 h-px bg-line-subtle" />
              <ul>
                {items.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={item.current ? 'page' : undefined}
                      onClick={() => {
                        closeFlyout();
                        onNavigate();
                      }}
                      className={cn(MENU_ITEM, item.current ? MENU_ACTIVE : MENU_REST)}
                    >
                      {item.current ? (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full bg-iwana-secondary dark:bg-iwana-secondary-400"
                        />
                      ) : null}
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>,
            document.body,
          )
        : null}
    </li>
  );
}

// --- SidebarNav -------------------------------------------------------------------------------

export interface SidebarNavProps {
  /** Cajón bajo `lg`: lo abre el botón de menú del header (`aria-controls="sidebar"`). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Enlace a una ruta de la app (`next/link`); por defecto `<a>`. */
  linkComponent?: SidebarLinkComponent;
  /** Logo de la cabecera; el rótulo de marca y la insignia se ocultan contraído. */
  logo: React.ReactNode;
  /** Rótulo de marca (nombre del producto o de la empresa). Sin él, `homeLabel` nombra el enlace. */
  brandName?: React.ReactNode;
  homeHref: string;
  homeLabel: string;
  /** Ranura opcional de insignia al final de la cabecera: «Plataforma» en la consola (§3.37). */
  badge?: React.ReactNode;
  /** Pie del aside (versión del sistema, etc.). */
  footer?: React.ReactNode;
  /** Un drawer modal de la app está abierto: el menú queda inerte aunque siga visible. */
  inert?: boolean;
  label?: string;
  menuLabel?: string;
  closeLabel?: string;
  /** Grupos (`SidebarGroup`) y avisos propios del menú (carga, error parcial). */
  children: React.ReactNode;
}

function SidebarNav({
  open,
  onOpenChange,
  linkComponent = 'a',
  logo,
  brandName,
  homeHref,
  homeLabel,
  badge,
  footer,
  inert = false,
  label = 'Navegación principal',
  menuLabel = 'Menú principal',
  closeLabel = 'Cerrar menú de navegación',
  children,
}: SidebarNavProps) {
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const belowLg = useMediaQuery(DRAWER_QUERY);
  const drawerOpen = open && belowLg;
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const asideRef = React.useRef<HTMLElement>(null);
  const Link = linkComponent;

  // Orden de los efectos: el registro de capas guarda el control pulsado ANTES de que el foco entre al
  // cajón; si fuera al revés tomaría el botón de cerrar como disparador y el foco no volvería al menú.
  // El `inert` del contenido va antes del registro: al cerrar su limpieza corre primero y el botón de
  // menú ya es enfocable cuando la capa le devuelve el foco.
  useShellContentInert(drawerOpen);
  const layer = useLayerStack(drawerOpen, () => onOpenChange(false));
  React.useEffect(() => {
    if (drawerOpen) closeRef.current?.focus({ preventScroll: true });
  }, [drawerOpen]);
  // Foco atrapado en el cajón (modal bajo `lg`); con otra capa encima (un diálogo), esa lo atrapa.
  React.useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !layer.isTop() || !asideRef.current) return;
      trapTab(event, asideRef.current);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, layer]);
  // Cruzar `lg` cierra el cajón.
  React.useEffect(() => {
    if (desktop && open) onOpenChange(false);
  }, [desktop, open, onOpenChange]);
  React.useEffect(() => {
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, []);

  const context = React.useMemo<SidebarContextValue>(
    () => ({ Link, onNavigate: () => drawerOpen && onOpenChange(false) }),
    [Link, drawerOpen, onOpenChange],
  );
  // §3.16 req. 4 y §3.6: una capa modal ajena (Dialog, side peek) vuelve inerte el menú también en
  // escritorio; el cajón abierto cuenta como una capa propia y no se aísla a sí mismo.
  const otherModalLayer = useModalLayerCount() > (drawerOpen ? 1 : 0);
  const asideInert = (belowLg && !open) || inert || otherModalLayer;

  return (
    <TooltipProvider delayDuration={300} skipDelayDuration={300}>
      <SidebarContext.Provider value={context}>
        {drawerOpen ? (
          <div
            aria-hidden="true"
            data-sidebar-veil=""
            onClick={() => onOpenChange(false)}
            className="fixed inset-0 z-(--z-shell-raised) bg-(--color-veil) lg:hidden"
          />
        ) : null}
        <aside
          ref={asideRef}
          id="sidebar"
          aria-label={label}
          // Modal solo abierto y bajo `lg`; en escritorio sigue siendo la columna de navegación.
          role={drawerOpen ? 'dialog' : undefined}
          aria-modal={drawerOpen || undefined}
          data-open={open}
          inert={asideInert || undefined}
          aria-hidden={asideInert || undefined}
          className="fixed inset-y-0 left-0 z-(--z-shell-panel) flex w-72 max-w-[85vw] -translate-x-full flex-col overflow-y-auto overflow-x-hidden rounded-r-2xl border-r border-line bg-white transition-transform duration-200 ease-linear motion-reduce:transition-none data-[open=true]:translate-x-0 data-[open=true]:shadow-iwana-overlay dark:bg-dark-surface-2 lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:w-auto lg:max-w-none lg:translate-x-0 lg:self-start lg:rounded-none lg:shadow-none"
        >
          <div className="flex min-h-16 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line-subtle px-5 py-2 lg:h-16 lg:flex-nowrap lg:py-0 lg:in-data-[nav=collapsed]:justify-center lg:in-data-[nav=collapsed]:px-0">
            <Link
              href={homeHref}
              {...(brandName ? {} : { 'aria-label': homeLabel })}
              className={cn(
                'flex min-w-0 items-center gap-3 rounded-lg pointer-coarse:min-h-11 pointer-coarse:min-w-11',
                interactiveFocusClassName,
              )}
            >
              {logo}
              {brandName ? (
                <span className="truncate text-lg font-bold tracking-tight text-iwana-primary lg:in-data-[nav=collapsed]:sr-only dark:text-white">
                  {brandName}
                </span>
              ) : null}
            </Link>
            {badge ? (
              // En el cajón (< lg) la etiqueta baja a su propia línea para que el nombre de marca no se trunque.
              <span className="order-last ml-auto shrink-0 basis-full lg:order-none lg:basis-auto lg:in-data-[nav=collapsed]:hidden">
                {badge}
              </span>
            ) : null}
            <Button
              ref={closeRef}
              type="button"
              variant="ghost"
              size="icon"
              aria-label={closeLabel}
              onClick={() => onOpenChange(false)}
              className="ml-auto shrink-0 lg:hidden"
            >
              <X aria-hidden="true" className="size-5" />
            </Button>
          </div>
          <nav aria-label={menuLabel} className="flex flex-1 flex-col gap-1 p-3">
            {children}
          </nav>
          {footer ? <div className="shrink-0 p-3">{footer}</div> : null}
        </aside>
      </SidebarContext.Provider>
    </TooltipProvider>
  );
}

export { SidebarNav, SidebarGroup, SidebarItem, SidebarItemSkeleton, SidebarSubmenu };
