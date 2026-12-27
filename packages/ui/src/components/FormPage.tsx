'use client';

import * as React from 'react';
import { useLeaveGuard } from '../hooks/use-leave-guard';
import { useMediaQuery } from '../hooks/use-media-query';
import { cn } from '../lib/utils';
import { Button, type ButtonProps } from './Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './Card';

/**
 * Formulario de página (contrato DS 2026-12-08 §3.13): `FormPage` (la columna), `FormPageSection`
 * (una `Card` por decisión de negocio) y `FormActionBar` (el pie). Los campos son los de §3.2 y
 * `FormField`; `FormErrorSummary` va como primer hijo de la columna. Un formulario que necesite más
 * de 768 px (`max-w-3xl`) no es `FormPage`: pide veredicto del DS-OWNER. Dentro de `SettingsLayout`
 * no se limita aquí: el ancho lo pone el layout.
 */
interface FormPageContextValue {
  formRef: React.RefObject<HTMLFormElement | null>;
  sentinelRef: React.RefObject<HTMLDivElement | null>;
}

const FormPageContext = React.createContext<FormPageContextValue | null>(null);

export interface FormPageProps extends Omit<
  React.FormHTMLAttributes<HTMLFormElement>,
  'aria-labelledby' | 'noValidate'
> {
  /** `id` del título de la página (`h1`). */
  labelledBy: string;
  /**
   * Hay cambios sin guardar (§3.41.6): activa la guardia de salida de `useLeaveGuard` (aviso nativo,
   * enlaces internos y «atrás») y pinta su confirmación. «Cancelar» por código usa `guardLeave`.
   */
  dirty?: boolean;
  /** Guardando: `aria-busy`, columna `inert` y reenvíos ignorados (§3.13 «Botón en carga»). */
  busy?: boolean;
  /** Secciones, precedidas por `FormErrorSummary` y el error de servidor si aplican. */
  children: React.ReactNode;
  /** El `FormActionBar`; va después del centinela que decide cuándo se fija. */
  actions: React.ReactNode;
}

export function FormPage({
  labelledBy,
  dirty = false,
  busy = false,
  children,
  actions,
  onSubmit,
  className,
  ...props
}: FormPageProps) {
  const formRef = React.useRef<HTMLFormElement>(null);
  const sentinelRef = React.useRef<HTMLDivElement>(null);
  const columnRef = React.useRef<HTMLDivElement>(null);
  const context = React.useMemo(() => ({ formRef, sentinelRef }), []);
  const { dialog } = useLeaveGuard(dirty);

  const handleSubmit: NonNullable<React.ComponentProps<'form'>['onSubmit']> = (event) => {
    if (busy) {
      event.preventDefault();
      return;
    }
    // `requestSubmit` no pasa por el clic que la barra bloquea.
    if (formRef.current?.querySelector('[data-form-action-bar][data-blocked]')) {
      event.preventDefault();
      return;
    }
    // Enter en un campo: el foco pasa al botón antes de que la columna vuelva `inert`.
    if (columnRef.current?.contains(document.activeElement)) {
      formRef.current
        ?.querySelector<HTMLElement>('[data-form-action-bar] [type="submit"]')
        ?.focus();
    }
    onSubmit?.(event);
  };

  return (
    <FormPageContext.Provider value={context}>
      <form
        ref={formRef}
        noValidate
        aria-labelledby={labelledBy}
        aria-busy={busy || undefined}
        onSubmit={handleSubmit}
        className={className}
        {...props}
      >
        <div
          ref={columnRef}
          inert={busy || undefined}
          className={cn('flex flex-col gap-6 pb-6', PAGE_WIDTH)}
        >
          {children}
        </div>
        <div ref={sentinelRef} aria-hidden="true" className="h-px" />
        {actions}
      </form>
      {dialog}
    </FormPageContext.Provider>
  );
}

export interface FormPageSectionProps {
  title: string;
  /** Nivel del título según la página; por defecto `h3`. Bajo un `h1` sin `h2` intermedio, `h2`. */
  titleAs?: 'h2' | 'h3' | 'h4';
  description?: React.ReactNode;
  /** Campos: rejilla de dos columnas desde `md`; un campo ancho lleva `md:col-span-2`. */
  children: React.ReactNode;
  className?: string;
}

export function FormPageSection({
  title,
  titleAs,
  description,
  children,
  className,
}: FormPageSectionProps) {
  const titleId = React.useId();
  return (
    <Card role="group" aria-labelledby={titleId} className={className}>
      <CardHeader className="flex-col gap-0">
        <CardTitle id={titleId} {...(titleAs ? { as: titleAs } : {})}>
          {title}
        </CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="grid gap-x-6 gap-y-5 md:grid-cols-2">{children}</CardContent>
    </Card>
  );
}

export interface FormActionBarProps {
  /** «Cambios sin guardar» o vacío: el `status` siempre está en el árbol. */
  message?: string;
  /** Acción destructiva a la izquierda, separada; bajo `sm` se reduce a un icono de 44 px. */
  destructive?: Omit<ButtonProps, 'children' | 'variant' | 'size' | 'aria-label'> & {
    label: string;
    icon?: React.ReactNode;
  };
  /** `Button variant="secondary"`: «Guardar borrador», «Cancelar». */
  secondary?: React.ReactNode;
  /** **Una** `Button variant="primary"` con `type="submit"`. */
  primary: React.ReactNode;
  /** Encima de los botones (p. ej. `ChangeSummary`); entra en `--bar-h`. */
  summary?: React.ReactNode;
  /** `false`: la barra va en el flujo y no se fija. Por defecto `true`. */
  pinned?: boolean | undefined;
  /**
   * La acción principal no se puede usar: queda `aria-disabled` y se bloquean clic, Enter y envío,
   * sin perder el foco. Un texto es el motivo, visible sobre los botones; `true`, para cuando el
   * motivo ya está a la vista (la primaria lo enlaza con su `aria-describedby`).
   */
  blocked?: boolean | string | undefined;
  className?: string;
}

const IN_FLOW = 'shadow-iwana-rest';
const SHORT_QUERY = '(max-height: 479.98px)';
/** Dentro de `SettingsLayout`, desde `xl`, la barra es una tarjeta que no sangra (§3.18). */
const IN_SETTINGS =
  'xl:in-data-settings-content:mx-0 xl:in-data-settings-content:rounded-2xl xl:in-data-settings-content:border xl:in-data-settings-content:px-4';

/** 768 px; dentro de `SettingsLayout` el ancho lo pone su columna (`contentWidth`). */
const PAGE_WIDTH = 'max-w-3xl in-data-settings-content:max-w-none';

function blockClick(event: React.MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
}

/**
 * Pie de acciones de página (§3.13 «FormActionBar»). Se fija (`data-stuck="true"`, sombra
 * `stuck`) solo cuando el formulario está en pantalla y su final queda bajo el borde de la
 * ventana; mientras está fijada publica su alto en `--bar-h` (`scroll-padding-bottom` y `Toast`
 * lo usan). Los márgenes negativos igualan el padding del lienzo del shell. Sin `FormPage` nunca se
 * fija. Quien pasa `summary` o `pinned` tampoco la fija con menos de 480 px de alto.
 */
export function FormActionBar({
  message = '',
  destructive,
  secondary,
  primary,
  summary,
  pinned,
  blocked,
  className,
}: FormActionBarProps) {
  const context = React.useContext(FormPageContext);
  const barRef = React.useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = React.useState(false);
  const reasonId = React.useId();
  const short = useMediaQuery(SHORT_QUERY, false);
  const inFlow = pinned === false || (short && (pinned !== undefined || summary !== undefined));
  const isStuck = !inFlow && stuck;
  const reason = typeof blocked === 'string' ? blocked : '';
  const primaryNode =
    blocked && React.isValidElement<React.AriaAttributes>(primary)
      ? React.cloneElement(primary, {
          'aria-disabled': true,
          'aria-describedby':
            [primary.props['aria-describedby'], reason && reasonId].filter(Boolean).join(' ') ||
            undefined,
        })
      : primary;

  // Dos observadores: el formulario en pantalla y el centinela bajo el borde inferior.
  React.useEffect(() => {
    const form = context?.formRef.current;
    const sentinel = context?.sentinelRef.current;
    if (inFlow || !form || !sentinel || typeof IntersectionObserver === 'undefined') return;
    let visible = false;
    let below = false;
    const update = () => setStuck(visible && below);
    const formObserver = new IntersectionObserver((entries) => {
      visible = entries[entries.length - 1]?.isIntersecting ?? false;
      update();
    });
    const sentinelObserver = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      below = !!entry && !entry.isIntersecting && entry.boundingClientRect.top > 0;
      update();
    });
    formObserver.observe(form);
    sentinelObserver.observe(sentinel);
    return () => {
      formObserver.disconnect();
      sentinelObserver.disconnect();
    };
  }, [context, inFlow]);

  // `--bar-h` solo mientras está fijada; `0px` si no.
  React.useEffect(() => {
    const bar = barRef.current;
    const root = document.documentElement;
    if (!bar || !isStuck) {
      root.style.setProperty('--bar-h', '0px');
      return;
    }
    const publish = () => root.style.setProperty('--bar-h', `${bar.offsetHeight}px`);
    publish();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      root.style.setProperty('--bar-h', '0px');
    };
  }, [isStuck]);

  const {
    label,
    icon,
    className: destructiveClassName,
    ...destructiveProps
  } = destructive ?? {
    label: '',
  };

  return (
    <div
      ref={barRef}
      data-form-action-bar=""
      data-stuck={isStuck}
      data-blocked={blocked ? '' : undefined}
      className={cn(
        inFlow ? 'static' : 'sticky bottom-0 z-(--z-sticky)',
        '-mx-4 border-t border-line bg-white px-4 py-3 md:-mx-6 md:px-6 dark:bg-dark-surface-2',
        IN_FLOW,
        'data-[stuck=true]:shadow-iwana-stuck dark:data-[stuck=true]:border-iwana-neutral-600',
        IN_SETTINGS,
        className,
      )}
    >
      {summary ? <div className={PAGE_WIDTH}>{summary}</div> : null}
      {reason ? (
        <p
          id={reasonId}
          className={cn(
            'mb-2 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400',
            PAGE_WIDTH,
          )}
        >
          {reason}
        </p>
      ) : null}
      <div
        className={cn(
          'flex flex-wrap items-center gap-2 max-sm:[&_[data-slot=action]>*]:flex-1',
          PAGE_WIDTH,
        )}
      >
        {destructive ? (
          <Button
            type="button"
            variant="softDestructive"
            aria-label={label}
            className={cn('sm:mr-auto max-sm:w-11 max-sm:px-0', destructiveClassName)}
            {...destructiveProps}
          >
            {icon}
            <span className="max-sm:sr-only">{label}</span>
          </Button>
        ) : null}
        {/* Siempre en el árbol; `empty:` lo deja sr-only vacío. */}
        <p
          role="status"
          className={cn(
            'text-sm font-medium text-iwana-neutral-800 empty:sr-only max-sm:order-first max-sm:w-full dark:text-iwana-neutral-300',
            !destructive && 'sm:mr-auto',
          )}
        >
          {message}
        </p>
        <div data-slot="action" className="contents">
          {secondary}
        </div>
        <div
          data-slot="action"
          className={cn('contents', blocked && '*:cursor-not-allowed *:opacity-50')}
          onClickCapture={blocked ? blockClick : undefined}
        >
          {primaryNode}
        </div>
      </div>
    </div>
  );
}
