'use client';

import * as React from 'react';
import { X } from 'lucide-react';
import { Button } from './Button';
import { ModalLayer } from './ModalLayer';
import { overlayEdgeClassName } from './ModalLayer';
import { cn } from '../lib/utils';
import { useLayerStack } from '../lib/layer-stack';
import { TouchedFieldsContext, useTouchedFields } from '../lib/touched-fields';
import { useShellContentInert } from './ShellLayout';
import { useDeferredInitialFocus } from '../hooks/use-deferred-initial-focus';

interface DialogContextValue {
  open: boolean;
  setOpen: (next: boolean) => void;
}

const DialogContext = React.createContext<DialogContextValue | null>(null);

/** Anchos del contrato DS 2026-12-08 §3.16: 28, 36 y 48 rem, siempre acotados al viewport. */
export type DialogSize = 'sm' | 'md' | 'lg';

const dialogSizeClassName: Record<DialogSize, string> = {
  sm: 'w-[min(28rem,calc(100vw-2rem))]',
  md: 'w-[min(36rem,calc(100vw-2rem))]',
  lg: 'w-[min(48rem,calc(100vw-2rem))]',
};

interface DialogContentContextValue {
  /** Con `size` el diálogo es estructurado (cabecera, cuerpo y pie); sin él, el modo heredado. */
  structured: boolean;
  /** Operación en curso: Escape, velo y × no cierran la capa (§3.16, requisito 7). */
  busy: boolean;
  close: () => void;
  titleId: string | undefined;
  descriptionId: string | undefined;
  registerTitleId: (id: string | undefined) => void;
  registerDescriptionId: (id: string | undefined) => void;
}

const DialogContentContext = React.createContext<DialogContentContextValue | null>(null);

function useDialogContext(componentName: string): DialogContextValue {
  const ctx = React.useContext(DialogContext);
  if (!ctx) {
    throw new Error(`${componentName} debe usarse dentro de <Dialog />`);
  }
  return ctx;
}

export interface DialogProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}

export function Dialog({ open, defaultOpen = false, onOpenChange, children }: DialogProps) {
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen);
  const isControlled = open !== undefined;
  const resolvedOpen = isControlled ? open : internalOpen;

  const setOpen = React.useCallback(
    (next: boolean) => {
      // Soporta modo controlado/no controlado para mantener API simple en el portal.
      if (!isControlled) {
        setInternalOpen(next);
      }
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const value = React.useMemo(() => ({ open: resolvedOpen, setOpen }), [resolvedOpen, setOpen]);

  return <DialogContext.Provider value={value}>{children}</DialogContext.Provider>;
}

export interface DialogTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  children: React.ReactNode;
}

export const DialogTrigger = React.forwardRef<HTMLButtonElement, DialogTriggerProps>(
  ({ asChild = false, onClick, children, ...props }, ref) => {
    const { setOpen } = useDialogContext('DialogTrigger');

    if (asChild && React.isValidElement(children)) {
      const child = children as React.ReactElement<React.HTMLAttributes<HTMLElement>>;
      return React.cloneElement(child, {
        onClick: (event: React.MouseEvent<HTMLElement>) => {
          child.props.onClick?.(event);
          onClick?.(event as unknown as React.MouseEvent<HTMLButtonElement>);
          if (!event.defaultPrevented) {
            setOpen(true);
          }
        },
      });
    }

    return (
      <button
        ref={ref}
        type="button"
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented) {
            setOpen(true);
          }
        }}
        {...props}
      >
        {children}
      </button>
    );
  },
);

DialogTrigger.displayName = 'DialogTrigger';

export interface DialogContentProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  onInteractOutside?: () => void;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  enableFocusTrap?: boolean;
  placement?: 'center' | 'end';
  /**
   * Con `size` el contenido es estructurado (`DialogHeader`, `DialogBody`, `DialogFooter`; sin
   * relleno propio y con el cuerpo como único bloque que desplaza). Sin `size` conserva el modo
   * heredado (`p-6`, `max-w-2xl`). // atajo: el modo heredado sostiene ~84 usos que aún no migran;
   * se retira cuando la ola 6 los pase a `size`.
   */
  size?: DialogSize;
  /**
   * Operación en curso (§3.16, requisito 7): Escape, velo y × no cierran la capa, el × queda
   * `disabled`, la superficie lleva `aria-busy` y el cuerpo `inert`.
   */
  busy?: boolean;
  /** Destino de retorno del foco si el control que abrió el diálogo ya no existe (§3.16, req. 4). */
  returnFocusFallbackRef?: React.RefObject<HTMLElement | null>;
}

export const DialogContent = React.forwardRef<HTMLDivElement, DialogContentProps>(
  (
    {
      className,
      children,
      onInteractOutside,
      initialFocusRef,
      enableFocusTrap = true,
      placement = 'center',
      size,
      busy = false,
      returnFocusFallbackRef,
      ...props
    },
    ref,
  ) => {
    const { open, setOpen } = useDialogContext('DialogContent');
    const { touchedRef, touchedProps, markTouched } = useTouchedFields(open);
    const contentRef = React.useRef<HTMLDivElement | null>(null);
    const [mounted, setMounted] = React.useState(false);
    const [titleId, setTitleId] = React.useState<string | undefined>(undefined);
    const [descriptionId, setDescriptionId] = React.useState<string | undefined>(undefined);
    const scheduleInitialFocus = useDeferredInitialFocus();

    const structured = size !== undefined;
    const isAlertDialog = props.role === 'alertdialog';
    // §3.16: el contenido del shell queda inert bajo la capa (antes del registro, para que el foco vuelva).
    useShellContentInert(open);
    const layer = useLayerStack(
      open,
      () => {
        if (!busy) setOpen(false);
      },
      returnFocusFallbackRef,
    );

    const contentContextValue = React.useMemo<DialogContentContextValue>(
      () => ({
        structured,
        busy,
        close: () => setOpen(false),
        titleId,
        descriptionId,
        registerTitleId: setTitleId,
        registerDescriptionId: setDescriptionId,
      }),
      [busy, descriptionId, setOpen, structured, titleId],
    );

    const getFocusableElements = React.useCallback(() => {
      const container = contentRef.current;

      if (!container) {
        return [] as HTMLElement[];
      }

      return Array.from(
        container.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => !element.hasAttribute('disabled') && element.tabIndex !== -1);
    }, []);

    React.useEffect(() => {
      setMounted(true);
      return () => setMounted(false);
    }, []);

    React.useEffect(() => {
      if (!open || !mounted) {
        return;
      }

      // Estructurado (§3.16): el foco inicial es el primer campo editable; en una lectura sin
      // campos, el primer enfocable (el × de la cabecera).
      const firstField = structured
        ? contentRef.current?.querySelector<HTMLElement>(
            'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])',
          )
        : null;
      const focusTarget =
        initialFocusRef?.current ?? firstField ?? getFocusableElements()[0] ?? contentRef.current;

      if (!focusTarget) {
        return;
      }

      return scheduleInitialFocus(focusTarget);
    }, [getFocusableElements, initialFocusRef, mounted, open, scheduleInitialFocus, structured]);

    React.useEffect(() => {
      if (!open) return;

      const handleKeyDown = (event: KeyboardEvent) => {
        // Escape lo resuelve el registro de capas (`useLayerStack`); aquí solo el atrapado de foco.
        if (event.defaultPrevented || !layer.isTop()) {
          return;
        }

        if (event.key !== 'Tab' || !enableFocusTrap) {
          return;
        }

        const container = contentRef.current;

        if (!container) {
          return;
        }

        const focusableElements = getFocusableElements();

        if (focusableElements.length === 0) {
          event.preventDefault();
          container.focus();
          return;
        }

        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];
        const activeElement =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;

        if (!firstElement || !lastElement) {
          return;
        }

        if (!activeElement || !container.contains(activeElement)) {
          event.preventDefault();
          firstElement.focus();
          return;
        }

        if (event.shiftKey && activeElement === firstElement) {
          event.preventDefault();
          lastElement.focus();
          return;
        }

        if (!event.shiftKey && activeElement === lastElement) {
          event.preventDefault();
          firstElement.focus();
        }
      };

      document.addEventListener('keydown', handleKeyDown);
      return () => document.removeEventListener('keydown', handleKeyDown);
    }, [enableFocusTrap, getFocusableElements, layer, open]);

    const sheet = size === 'md' || size === 'lg';

    if (!open || !mounted || typeof document === 'undefined') {
      return null;
    }

    // El velo vive en `ModalLayer`, no en esta capa. Antes el `backdrop-blur-sm`
    // se pintaba SOBRE el elemento `fixed inset-0`: ese `backdrop-filter`
    // convertía la capa en contexto de apilamiento y en bloque contenedor de
    // sus descendientes `fixed`, así que atrapaba exactamente a los
    // `--z-popover` que el comentario del panel (más abajo) se cuidaba de no
    // atrapar — el ancestro ya lo hacía (ADR-075 §2ter).
    //
    // El velo es hermano del panel y su `absolute inset-0` resuelve contra la
    // caja de relleno de la capa, así que sigue cubriendo el `px-4 py-6`: el
    // cierre por clic en el margen se conserva.
    return (
      <ModalLayer
        align={placement}
        {...(placement === 'center'
          ? { className: cn('max-h-dvh max-w-dvw px-4 py-6', sheet && 'max-sm:p-0') }
          : {})}
        onVeilClick={() => {
          if (!layer.isTop()) {
            return;
          }

          // Estructurado (§3.16, requisito 5): el velo es inerte con `busy`, en un `alertdialog`
          // o con campos tocados. // atajo: cierra al presionar (contrato de `ModalLayer`), no
          // exige que la pulsación empiece y termine en el velo; subir si un arrastre cierra.
          if (structured && (busy || isAlertDialog || touchedRef.current)) {
            return;
          }

          // Interacción sobre el velo equivale a interacción fuera del contenido.
          onInteractOutside?.();
          setOpen(false);
        }}
      >
        <DialogContentContext.Provider value={contentContextValue}>
          <div
            ref={(node) => {
              contentRef.current = node;
              if (typeof ref === 'function') {
                ref(node);
                return;
              }
              if (ref) {
                ref.current = node;
              }
            }}
            role="dialog"
            aria-modal="true"
            {...(titleId ? { 'aria-labelledby': titleId } : {})}
            {...(descriptionId ? { 'aria-describedby': descriptionId } : {})}
            tabIndex={-1}
            {...(structured && busy ? { 'aria-busy': true } : {})}
            // «Campo tocado» (§3.16, requisito 5): el velo deja de cerrar tras editar un campo.
            {...touchedProps}
            className={cn(
              // Sin z: el contenido es descendiente de la capa `--z-modal` y
              // pinta sobre el velo por orden de documento. Un z propio aquí
              // crearía un contexto de apilamiento que atraparía a los
              // descendientes en `--z-popover` que no se portalan (Popover).
              overlayEdgeClassName,
              'relative bg-white shadow-iwana-overlay dark:bg-dark-surface-3',
              placement === 'end'
                ? 'flex h-dvh w-full max-w-[560px] flex-col overflow-hidden border-l'
                : size
                  ? cn(
                      'flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-2xl border p-0',
                      dialogSizeClassName[size],
                      // Hoja desde abajo bajo 640 px (`md` y `lg`); `sm` queda centrado.
                      sheet &&
                        'max-sm:max-h-[90dvh] max-sm:w-full max-sm:max-w-none max-sm:self-end max-sm:rounded-b-none max-sm:rounded-t-2xl max-sm:border-b-0',
                    )
                  : 'max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border p-6',

              className,
            )}
            {...props}
          >
            {sheet ? (
              <div
                aria-hidden="true"
                className="mx-auto mt-2 -mb-1 h-1 w-10 shrink-0 rounded-full bg-iwana-neutral-300 sm:hidden dark:bg-iwana-neutral-600"
              />
            ) : null}
            <TouchedFieldsContext.Provider value={markTouched}>
              {children}
            </TouchedFieldsContext.Provider>
          </div>
        </DialogContentContext.Provider>
      </ModalLayer>
    );
  },
);

DialogContent.displayName = 'DialogContent';

export interface DialogHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Oculta el × (§3.16). Solo en estructurado; el modo heredado nunca lo pinta. */
  hideClose?: boolean;
  /**
   * Nombre accesible del × si el título es muy largo o no es texto (§3.16, v2.35 E1). Sin él, el
   * nombre es «Cerrar {título}».
   */
  closeLabel?: string;
}

export function DialogHeader({
  className,
  children,
  hideClose = false,
  closeLabel,
  ...props
}: DialogHeaderProps) {
  const context = React.useContext(DialogContentContext);
  const structured = context?.structured ?? false;
  const closeId = React.useId();
  const titleId = context?.titleId;

  if (!structured) {
    return (
      <div className={cn('mb-4 space-y-1', className)} {...props}>
        {children}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex shrink-0 items-start gap-3 border-b border-line-subtle px-5 py-4',
        className,
      )}
      {...props}
    >
      <div className="min-w-0 flex-1 space-y-1">{children}</div>
      {hideClose ? null : (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="-mr-2 -mt-1 shrink-0"
          id={closeId}
          aria-label={closeLabel ?? 'Cerrar'}
          // «Cerrar {título}» (2.5.3): la × se referencia a sí misma, que aporta su `aria-label`.
          {...(!closeLabel && titleId ? { 'aria-labelledby': `${closeId} ${titleId}` } : {})}
          disabled={context?.busy ?? false}
          onClick={context?.close}
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

/**
 * Único bloque que desplaza dentro de un diálogo con `size` (contrato DS 2026-12-08 §3.16). Si
 * desplaza y no contiene un control enfocable, se vuelve región enfocable para que el teclado
 * pueda desplazarlo. Con `busy` queda `inert`.
 */
export function DialogBody({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const context = React.useContext(DialogContentContext);
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [scrollable, setScrollable] = React.useState(false);

  React.useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const needsFocus =
        node.scrollHeight > node.clientHeight &&
        !node.querySelector(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
      setScrollable(needsFocus);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [children]);

  return (
    <div
      ref={ref}
      className={cn(
        'min-h-0 flex-1 overflow-y-auto overscroll-contain p-5',
        scrollable &&
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
        className,
      )}
      {...(scrollable && context?.titleId
        ? { tabIndex: 0, role: 'region', 'aria-labelledby': context.titleId }
        : {})}
      {...(context?.busy ? { inert: true } : {})}
      {...props}
    >
      {children}
    </div>
  );
}

/**
 * Pie de acciones: la primaria va a la derecha del todo y el pie no desplaza. Bajo 640 px los
 * botones se reparten el ancho y, en la hoja, respetan el área segura del borde inferior.
 */
export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  const structured = React.useContext(DialogContentContext)?.structured ?? false;
  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line-subtle px-5 py-3',
        structured && 'max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:[&>*]:flex-1',
        className,
      )}
      {...props}
    />
  );
}

export const DialogTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => {
  const dialogContentContext = React.useContext(DialogContentContext);
  const generatedId = React.useId();
  const resolvedId = props.id ?? generatedId;
  const structured = dialogContentContext?.structured ?? false;

  React.useEffect(() => {
    dialogContentContext?.registerTitleId(resolvedId);

    return () => {
      dialogContentContext?.registerTitleId(undefined);
    };
  }, [dialogContentContext, resolvedId]);

  return (
    <h2
      ref={ref}
      id={resolvedId}
      className={cn(
        structured ? 'text-base' : 'text-lg',
        'font-semibold text-iwana-primary dark:text-white/90',
        className,
      )}
      {...props}
    />
  );
});

DialogTitle.displayName = 'DialogTitle';

export function DialogDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  const dialogContentContext = React.useContext(DialogContentContext);
  const generatedId = React.useId();
  const resolvedId = props.id ?? generatedId;

  React.useEffect(() => {
    dialogContentContext?.registerDescriptionId(resolvedId);

    return () => {
      dialogContentContext?.registerDescriptionId(undefined);
    };
  }, [dialogContentContext, resolvedId]);

  return (
    <p
      id={resolvedId}
      className={cn('text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400', className)}
      {...props}
    />
  );
}

export interface DialogCloseProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  children: React.ReactNode;
}

export const DialogClose = React.forwardRef<HTMLButtonElement, DialogCloseProps>(
  ({ asChild = false, onClick, children, ...props }, ref) => {
    const { setOpen } = useDialogContext('DialogClose');

    if (asChild && React.isValidElement(children)) {
      const child = children as React.ReactElement<React.HTMLAttributes<HTMLElement>>;
      return React.cloneElement(child, {
        onClick: (event: React.MouseEvent<HTMLElement>) => {
          child.props.onClick?.(event);
          onClick?.(event as unknown as React.MouseEvent<HTMLButtonElement>);
          if (!event.defaultPrevented) {
            setOpen(false);
          }
        },
      });
    }

    return (
      <button
        ref={ref}
        type="button"
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented) {
            setOpen(false);
          }
        }}
        {...props}
      >
        {children}
      </button>
    );
  },
);

DialogClose.displayName = 'DialogClose';
