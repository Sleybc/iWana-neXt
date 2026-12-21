// packages/ui/src/components/Tabs.tsx
'use client';

import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../lib/utils';

export type TabsVariant = 'default' | 'underline';
export type TabsSize = 'md' | 'lg';

interface TabsContextValue {
  value: string;
  setValue: (next: string) => void;
  baseId: string;
  variant: TabsVariant;
  size: TabsSize;
}

const TabsContext = React.createContext<TabsContextValue | null>(null);

function useTabsContext(componentName: string): TabsContextValue {
  const context = React.useContext(TabsContext);
  if (!context) {
    throw new Error(`${componentName} debe usarse dentro de <Tabs />`);
  }
  return context;
}

export interface TabsProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * `underline`: secciones de módulo y de ficha, con subrayado lima de 2 px (contrato DS 2026-12-08
   * §3.8). `default`: pestañas en pista, para alternar vistas dentro de un panel; el
   * `SegmentedControl` de la ola 1 las reemplaza.
   */
  variant?: TabsVariant;
  /** `lg` (v2.39): los triggers miden 44 px con cualquier puntero, solo si un CA lo exige. */
  size?: TabsSize;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

function Tabs({
  variant = 'default',
  size = 'md',
  value,
  defaultValue,
  onValueChange,
  className,
  children,
  ...props
}: TabsProps) {
  const generatedId = React.useId();
  const [internalValue, setInternalValue] = React.useState(defaultValue ?? '');
  const isControlled = value !== undefined;
  const resolvedValue = isControlled ? value : internalValue;

  const setValue = React.useCallback(
    (next: string) => {
      if (!isControlled) {
        setInternalValue(next);
      }
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  const contextValue = React.useMemo(
    () => ({ value: resolvedValue ?? '', setValue, baseId: generatedId, variant, size }),
    [generatedId, resolvedValue, setValue, variant, size],
  );

  return (
    <TabsContext.Provider value={contextValue}>
      <div className={cn('w-full', className)} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

/**
 * Desborde (§3.8): con más pestañas que ancho, `data-fade-start` / `data-fade-end` atenúan solo
 * el lado con contenido oculto; el CSS (`.iwana-tabs-fade`, globals.css) compone la máscara.
 */
function useOverflowFade(ref: React.RefObject<HTMLElement | null>, enabled: boolean) {
  React.useEffect(() => {
    const list = ref.current;
    if (!enabled || !list) return;
    const update = () => {
      const start = list.scrollLeft > 1;
      const end = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
      list.toggleAttribute('data-fade-start', start);
      list.toggleAttribute('data-fade-end', end);
    };
    list.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    // Cada pestaña se observa también: un conteo o una fuente que llegan tarde ensanchan la fila
    // sin cambiar el tamaño de la lista, y sin esto el atenuado quedaba desactualizado.
    const observeTabs = () => {
      observer?.observe(list);
      for (const child of Array.from(list.children)) observer?.observe(child);
      update();
    };
    observeTabs();
    const mutations =
      typeof MutationObserver === 'undefined' ? null : new MutationObserver(observeTabs);
    mutations?.observe(list, { childList: true });
    return () => {
      list.removeEventListener('scroll', update);
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, [ref, enabled]);
}

function TabsList({ className, onKeyDown, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  const { variant } = useTabsContext('TabsList');
  const listRef = React.useRef<HTMLDivElement | null>(null);
  useOverflowFade(listRef, variant === 'underline');

  // Patrón de `tablist`: con una pestaña seleccionada solo ella es tabulable; sin ninguna (p. ej. una
  // vista que no es pestaña), la primera, para que el teclado alcance la lista.
  React.useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('button[role="tab"]')).filter(
      (tab) => tab.closest('[role="tablist"]') === list,
    );
    const selected = tabs.some((tab) => tab.getAttribute('aria-selected') === 'true');
    const fallback = selected ? undefined : tabs.find((tab) => !tab.disabled);
    for (const tab of tabs) {
      tab.tabIndex = tab.getAttribute('aria-selected') === 'true' || tab === fallback ? 0 : -1;
    }
  });

  return (
    <div
      ref={listRef}
      role="tablist"
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || !(event.target instanceof HTMLButtonElement)) return;
        const vertical = props['aria-orientation'] === 'vertical';
        const previous = vertical ? 'ArrowUp' : 'ArrowLeft';
        const next = vertical ? 'ArrowDown' : 'ArrowRight';
        if (![previous, next, 'Home', 'End'].includes(event.key)) return;
        const tabs = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            'button[role="tab"]:not(:disabled)',
          ),
        ).filter((tab) => tab.closest('[role="tablist"]') === event.currentTarget);
        const index = tabs.indexOf(event.target);
        if (index < 0) return;
        event.preventDefault();
        const destination =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : (index + (event.key === previous ? -1 : 1) + tabs.length) % tabs.length;
        // Activación manual (WAI-ARIA): las flechas solo mueven el foco; Enter o Espacio activan.
        tabs[destination]?.focus();
      }}
      className={cn(
        variant === 'underline'
          ? 'iwana-tabs-fade no-scrollbar flex scroll-px-6 items-end gap-1 overflow-x-auto border-b border-line'
          : 'flex gap-1 rounded-xl bg-iwana-neutral-100 p-1 dark:bg-dark-surface-3',
        className,
      )}
      {...props}
    />
  );
}

const tabsTriggerVariants = cva(
  'relative inline-flex items-center justify-center whitespace-nowrap text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
  {
    variants: {
      variant: {
        default: cn(
          'rounded-lg px-4 py-2 text-iwana-neutral-800 hover:text-iwana-primary dark:text-iwana-neutral-300 dark:hover:text-white',
          'data-[state=active]:bg-white data-[state=active]:text-iwana-primary data-[state=active]:shadow-iwana-rest dark:data-[state=active]:bg-dark-surface-4 dark:data-[state=active]:text-white',
        ),
        danger: 'rounded-lg px-4 py-2 text-error-700 hover:text-error-700 dark:text-error-400',
      },
      // Subrayado lima (§3.8): el foco va dentro (`ring-inset`) porque la lista recorta con `overflow`.
      layout: {
        pill: '',
        underline: cn(
          '-mb-px h-10 gap-2 border-b-2 border-transparent px-3 pointer-coarse:h-11 focus-visible:ring-inset',
          'text-iwana-neutral-700 hover:border-iwana-neutral-300 hover:text-iwana-primary dark:text-iwana-neutral-400 dark:hover:border-iwana-neutral-600 dark:hover:text-white',
          'data-[state=active]:border-iwana-secondary data-[state=active]:font-semibold data-[state=active]:text-iwana-primary data-[state=active]:hover:border-iwana-secondary dark:data-[state=active]:border-iwana-secondary-400 dark:data-[state=active]:text-white dark:data-[state=active]:hover:border-iwana-secondary-400',
          '[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-iwana-neutral-600 data-[state=active]:[&_svg]:text-iwana-secondary-700 dark:data-[state=active]:[&_svg]:text-iwana-secondary-400',
        ),
      },
      // `lg` (v2.39): 44 px con cualquier puntero; va después de `layout` para sustituir el alto de `layout` (`h-10` o el del `py-2`).
      size: {
        md: '',
        lg: 'h-11',
      },
    },
    defaultVariants: {
      variant: 'default',
      layout: 'pill',
      size: 'md',
    },
  },
);

/**
 * Reserva del semibold (§3.8): la pestaña activa pasa a `font-semibold` y ensancha; una copia
 * invisible en semibold, apilada en la misma celda, fija el ancho y evita que la fila salte.
 * La copia es `aria-hidden` y de alto 0: no suma al nombre accesible ni al tabulador.
 */
function SemiboldReserve({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-grid">
      <span className="col-start-1 row-start-1 inline-flex items-center gap-2">{children}</span>
      <span
        aria-hidden="true"
        className="invisible col-start-1 row-start-1 inline-flex h-0 items-center gap-2 overflow-hidden font-semibold"
      >
        {children}
      </span>
    </span>
  );
}

export interface TabsTriggerProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    Pick<VariantProps<typeof tabsTriggerVariants>, 'variant'> {
  value: string;
  hasIndicator?: boolean;
  indicatorLabel?: string;
}

const TabsTrigger = React.forwardRef<HTMLButtonElement, TabsTriggerProps>(
  (
    {
      className,
      value,
      variant,
      hasIndicator = false,
      indicatorLabel = 'Tiene errores',
      children,
      onClick,
      onFocus,
      ...props
    },
    ref,
  ) => {
    const {
      value: activeValue,
      setValue,
      baseId,
      variant: tabsVariant,
      size,
    } = useTabsContext('TabsTrigger');
    const underline = tabsVariant === 'underline';
    const selected = activeValue === value;
    const triggerId = `${baseId}-trigger-${value}`;
    const contentId = `${baseId}-content-${value}`;

    return (
      <button
        ref={ref}
        id={triggerId}
        role="tab"
        type="button"
        tabIndex={selected ? 0 : -1}
        aria-selected={selected}
        aria-controls={contentId}
        data-state={selected ? 'active' : 'inactive'}
        className={cn(
          tabsTriggerVariants({
            variant: underline ? null : variant,
            layout: underline ? 'underline' : 'pill',
            size,
          }),
          className,
        )}
        onFocus={(event) => {
          onFocus?.(event);
          // `focus()` no desplaza una pestaña a medio ver; `scrollIntoView` sí respeta `scroll-px-6`.
          if (underline)
            event.currentTarget.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
        }}
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented) {
            setValue(value);
          }
        }}
        {...props}
      >
        {underline ? <SemiboldReserve>{children}</SemiboldReserve> : children}
        {hasIndicator && (
          <span className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-error-600 text-[10px] font-bold text-white">
            <span className="sr-only">{indicatorLabel}</span>!
          </span>
        )}
      </button>
    );
  },
);
TabsTrigger.displayName = 'TabsTrigger';

export interface TabsContentProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
  forceMount?: boolean;
}

const TabsContent = React.forwardRef<HTMLDivElement, TabsContentProps>(
  ({ className, value, forceMount = false, children, ...props }, ref) => {
    const { value: activeValue, baseId } = useTabsContext('TabsContent');
    const selected = activeValue === value;

    if (!selected && !forceMount) {
      return null;
    }

    return (
      <div
        ref={ref}
        id={`${baseId}-content-${value}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-trigger-${value}`}
        hidden={!selected}
        className={cn('mt-4 focus-visible:outline-none', className)}
        {...props}
      >
        {children}
      </div>
    );
  },
);
TabsContent.displayName = 'TabsContent';

export interface TabsNavProps extends React.HTMLAttributes<HTMLElement> {
  /** Nombre de la región («Secciones de Operaciones»): obligatorio, una página puede tener varias. */
  'aria-label': string;
}

/**
 * Secciones por ruta (§3.8): `nav` con enlaces y `aria-current="page"` en el activo, sin
 * `role=tablist`. Misma receta subrayada y mismo aviso de desborde que `Tabs variant="underline"`.
 */
function TabsNav({ className, children, ...props }: TabsNavProps) {
  const listRef = React.useRef<HTMLElement | null>(null);
  useOverflowFade(listRef, true);
  return (
    <nav
      ref={listRef}
      className={cn(
        'iwana-tabs-fade no-scrollbar flex scroll-px-6 items-end gap-1 overflow-x-auto border-b border-line',
        className,
      )}
      {...props}
    >
      {children}
    </nav>
  );
}

export interface TabsNavLinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  /** Es la ruta actual: pone `aria-current="page"` y la receta de «Activa». */
  active?: boolean;
  /** Con `asChild` el hijo (p. ej. `next/link`) recibe la receta y los atributos. */
  asChild?: boolean;
}

const TabsNavLink = React.forwardRef<HTMLAnchorElement, TabsNavLinkProps>(
  ({ className, active = false, asChild = false, onFocus, ...props }, ref) => {
    const Comp = asChild ? Slot : 'a';
    const { children, ...rest } = props;
    // Con `asChild` la reserva envuelve el contenido del hijo, que es quien pinta el texto.
    const content =
      asChild && React.isValidElement<{ children?: React.ReactNode }>(children) ? (
        React.cloneElement(
          children,
          undefined,
          <SemiboldReserve>{children.props.children}</SemiboldReserve>,
        )
      ) : children !== undefined ? (
        <SemiboldReserve>{children}</SemiboldReserve>
      ) : undefined;
    return (
      <Comp
        ref={ref}
        aria-current={active ? 'page' : undefined}
        data-state={active ? 'active' : 'inactive'}
        className={cn(tabsTriggerVariants({ variant: null, layout: 'underline' }), className)}
        onFocus={(event: React.FocusEvent<HTMLAnchorElement>) => {
          onFocus?.(event);
          event.currentTarget.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
        }}
        {...rest}
      >
        {content}
      </Comp>
    );
  },
);
TabsNavLink.displayName = 'TabsNavLink';

export { Tabs, TabsList, TabsTrigger, TabsContent, TabsNav, TabsNavLink, tabsTriggerVariants };
