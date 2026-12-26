// packages/ui/src/components/Alert.tsx
import * as React from 'react';
import { X } from 'lucide-react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../lib/utils';
import { Button } from './Button';
import { toneIconClassName, toneSurfaceVariants, toneTextVariants, type Tone } from './Tone';

/**
 * Alert en línea y banner de página (contrato DS 2026-12-08 §3.4). Consume los pares de `Tone.ts`:
 * `info` es alias de `primary` durante un ciclo y `warning` ya no usa `amber`. Sin sombra y sin chip
 * de icono; el acento es la franja izquierda. El éxito en el sitio y el error en línea viven aquí
 * (región persistente de la pantalla, `live="off"`); el toast es un primitive aparte (ola 1).
 */
const alertBaseVariants = cva('flex items-start gap-3 rounded-2xl border border-l-4 text-sm', {
  variants: {
    variant: {
      neutral: '',
      // `info` se retira con la ola 6; mientras tanto renderiza `primary`.
      info: '',
      primary: '',
      success: '',
      warning: '',
      error: '',
    },
    density: {
      default: 'px-4 py-3',
      compact: 'px-3 py-2',
    },
    // `page`: bloque a ancho completo al inicio del contenido, bajo el TopHeader y sobre el título.
    // `shell` (§3.4): franja entre el TopHeader y el `<main>`; sin radio, franja lateral ni sombra.
    placement: {
      inline: '',
      page: 'mb-4 w-full',
      shell: 'items-center gap-x-3 gap-y-2 rounded-none border-x-0 border-t-0 px-4 py-2.5 md:px-6',
    },
  },
  defaultVariants: {
    variant: 'neutral',
    density: 'default',
    placement: 'inline',
  },
});

type AlertVariant = NonNullable<VariantProps<typeof alertBaseVariants>['variant']>;

// La franja va al final de `cn`: `twMerge` descarta un `border-l-*` anterior si le sigue un `border-*`.
const stripeClassName: Record<AlertVariant, string> = {
  neutral: 'border-l-iwana-neutral-400',
  info: 'border-l-iwana-primary',
  primary: 'border-l-iwana-primary',
  success: 'border-l-success-500',
  warning: 'border-l-warning-500',
  error: 'border-l-error-500',
};

const variantTone: Record<AlertVariant, Tone> = {
  neutral: 'neutral',
  info: 'primary',
  primary: 'primary',
  success: 'success',
  warning: 'warning',
  error: 'error',
};

/** Clases completas del aviso (franja, superficie y texto del tono); `FormStatus` las reutiliza. */
function alertVariants(opts: VariantProps<typeof alertBaseVariants> = {}): string {
  const tone = variantTone[opts.variant ?? 'neutral'];
  return cn(
    alertBaseVariants(opts),
    toneSurfaceVariants({ tone }),
    toneTextVariants({ tone }),
    (opts.placement === 'page' || opts.placement === 'shell') && 'flex-wrap',
    opts.placement !== 'shell' && stripeClassName[opts.variant ?? 'neutral'],
  );
}

export interface AlertProps
  extends
    Omit<React.HTMLAttributes<HTMLDivElement>, 'role'>,
    Omit<VariantProps<typeof alertVariants>, 'density' | 'placement'> {
  icon?: React.ReactNode;
  /** Para dar el foco al aviso (p. ej. `FormErrorSummary`). */
  ref?: React.Ref<HTMLDivElement> | undefined;
  role?: React.AriaRole;
  density?: 'default' | 'compact';
  placement?: 'inline' | 'page' | 'shell';
  /**
   * Anuncio: `assertive` = `role="alert"` (por defecto en `error`), `polite` = `role="status"` (el
   * resto) y `off` = sin `role`, para el aviso que entra en una región viva persistente (§3.4).
   */
  live?: 'polite' | 'assertive' | 'off';
  /** Acción del aviso: bajo el cuerpo, o a la derecha en `compact` y `placement="page"`. */
  action?: React.ReactNode;
  /** Muestra el cierre «Cerrar aviso». Un banner de página sin salida no se persiste: exige cierre o acción. */
  onClose?: () => void;
}

function Alert({
  className,
  variant,
  density = 'default',
  placement = 'inline',
  icon,
  live,
  action,
  onClose,
  children,
  role,
  ...props
}: AlertProps) {
  const tone = variantTone[variant ?? 'neutral'];
  const isShell = placement === 'shell';
  // El host del shell es la única región viva: el aviso entra sin `role` propio (§3.4).
  const resolvedRole =
    role ??
    (live === 'off' || (isShell && live === undefined)
      ? undefined
      : live === 'assertive' || (live === undefined && variant === 'error')
        ? 'alert'
        : 'status');
  const actionBeside = density === 'compact' || placement !== 'inline';

  const closeButton = onClose ? (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className={cn('shrink-0', !isShell && '-mr-2 -mt-1')}
      aria-label="Cerrar aviso"
      onClick={onClose}
    >
      <X aria-hidden="true" />
    </Button>
  ) : null;

  return (
    <div
      // Sobre un fondo de color, `Button variant="link"` sube a secondary-800 (AA).
      data-tinted={tone === 'neutral' ? undefined : true}
      className={cn('group/alert', alertVariants({ variant, density, placement }), className)}
      {...(resolvedRole ? { role: resolvedRole } : {})}
      {...props}
    >
      {icon && (
        <span
          className={cn(
            isShell ? 'shrink-0' : 'mt-0.5 shrink-0',
            density === 'compact' ? '[&_svg]:size-4' : '[&_svg]:size-5',
            toneIconClassName[tone],
          )}
          aria-hidden="true"
        >
          {icon}
        </span>
      )}
      <div className={cn('min-w-0 flex-1', isShell && 'basis-64')}>
        {children}
        {action && !actionBeside ? <div className="mt-3">{action}</div> : null}
      </div>
      {isShell && (action || onClose) ? (
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {action}
          {closeButton}
        </div>
      ) : (
        <>
          {action && actionBeside ? (
            <div className="ml-auto flex flex-wrap items-center gap-2">{action}</div>
          ) : null}
          {closeButton}
        </>
      )}
    </div>
  );
}

export interface AlertTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  /** Elemento del título (v2.39, D): `p` cuando el aviso no estructura la página (axe `heading-order`). */
  as?: 'h2' | 'h3' | 'h4' | 'p';
}

function AlertTitle({ as: Tag = 'h3', className, ...props }: AlertTitleProps) {
  return <Tag className={cn('text-sm font-semibold', className)} {...props} />;
}

function AlertDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn('mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-200', className)}
      {...props}
    />
  );
}

export { Alert, AlertTitle, AlertDescription, alertVariants };
