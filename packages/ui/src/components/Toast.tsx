'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { CircleCheck, Info, Undo2, X } from 'lucide-react';
import { cn } from '../lib/utils';
import { useHasOpenLayer } from '../lib/layer-stack';
import { Button } from './Button';
import { toneIconClassName, type Tone } from './Tone';

/**
 * Toast con deshacer (contrato DS 2026-12-08 §3.4). El toast no tiene `role`: la región
 * `aria-live="polite"` de `ToastRegion` es la única fuente de anuncio. Solo `success` (defecto) y
 * `primary`: el error no es toast, va en `Alert` en línea.
 */
export type ToastTone = Extract<Tone, 'success' | 'primary'>;

const stripeClassName: Record<ToastTone, string> = {
  success: 'border-l-success-500',
  primary: 'border-l-iwana-primary',
};

export interface ToastProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title: React.ReactNode;
  description?: React.ReactNode;
  tone?: ToastTone;
  /** Si existe, pinta «Deshacer»; revertir es lógica de la pantalla. */
  onUndo?: () => void;
  undoLabel?: string;
  onClose?: () => void;
}

export const Toast = React.forwardRef<HTMLDivElement, ToastProps>(
  (
    {
      title,
      description,
      tone = 'success',
      onUndo,
      undoLabel = 'Deshacer',
      onClose,
      className,
      ...props
    },
    ref,
  ) => {
    const Icon = tone === 'success' ? CircleCheck : Info;
    return (
      <div
        ref={ref}
        className={cn(
          'pointer-events-auto flex w-full items-start gap-3 rounded-2xl border border-line bg-white p-4 text-sm shadow-iwana-overlay dark:border-iwana-neutral-600 dark:bg-dark-surface-3',
          'motion-safe:animate-[toast-in_150ms_ease-out]',
          stripeClassName[tone],
          className,
        )}
        {...props}
      >
        <Icon
          aria-hidden="true"
          className={cn('mt-0.5 size-5 shrink-0', toneIconClassName[tone])}
        />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-iwana-primary dark:text-white/90">{title}</p>
          {description ? (
            <p className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">{description}</p>
          ) : null}
          {onUndo ? (
            <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={onUndo}>
              <Undo2 aria-hidden="true" />
              {undoLabel}
            </Button>
          ) : null}
        </div>
        {onClose ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="-mr-2 -mt-2 shrink-0"
            aria-label="Cerrar aviso"
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    );
  },
);
Toast.displayName = 'Toast';

// --- Almacén y hook ---------------------------------------------------------------------------

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  onUndo?: () => void;
  undoLabel?: string;
}

interface ToastEntry extends ToastOptions {
  id: number;
  /** 6 s, o 10 s con «Deshacer» (§3.4). */
  duration: number;
  /** Elemento enfocado al crear el toast: el foco vuelve ahí al cerrarse con el foco dentro. */
  origin: HTMLElement | null;
}

const MAX_TOASTS = 3;
let entries: ToastEntry[] = [];
let nextToastId = 0;
const subscribers = new Set<() => void>();
const emit = () => subscribers.forEach((listener) => listener());

function showToast(options: ToastOptions): number {
  nextToastId += 1;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const entry: ToastEntry = {
    ...options,
    id: nextToastId,
    duration: options.onUndo ? 10_000 : 6_000,
    origin: active instanceof HTMLElement ? active : null,
  };
  // Al llegar el cuarto se cierra el más antiguo.
  entries = [...entries, entry].slice(-MAX_TOASTS);
  emit();
  return entry.id;
}

function dismissToast(id: number): void {
  entries = entries.filter((entry) => entry.id !== id);
  emit();
}

const subscribe = (listener: () => void) => {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
};
const getEntries = () => entries;
const getServerEntries = (): ToastEntry[] => [];

/** Emite y cierra toasts. No necesita proveedor: basta que el shell monte `ToastRegion`. */
export function useToast(): {
  toast: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
} {
  return React.useMemo(() => ({ toast: showToast, dismiss: dismissToast }), []);
}

// --- Región -----------------------------------------------------------------------------------

function ToastItem({ entry }: { entry: ToastEntry }) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const remainingRef = React.useRef(entry.duration);
  const [hovered, setHovered] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const layerOpen = useHasOpenLayer();
  const paused = hovered || focused || layerOpen;

  const close = React.useCallback(() => {
    const node = ref.current;
    const hadFocus = !!node && node.contains(document.activeElement);
    dismissToast(entry.id);
    if (!hadFocus) return;
    // Foco al cerrar: al elemento que lo tenía al crear el toast; si ya no existe, al `<main>`.
    const target = entry.origin?.isConnected ? entry.origin : document.querySelector('main');
    target?.focus({ preventScroll: true });
  }, [entry.id, entry.origin]);

  // Pausar congela el tiempo restante; al salir sigue con lo que quedaba (§3.4).
  React.useEffect(() => {
    if (paused) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(close, remainingRef.current);
    return () => {
      window.clearTimeout(timer);
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAt));
    };
  }, [close, paused]);

  return (
    <Toast
      ref={ref}
      title={entry.title}
      tone={entry.tone ?? 'success'}
      {...(entry.description ? { description: entry.description } : {})}
      {...(entry.undoLabel ? { undoLabel: entry.undoLabel } : {})}
      {...(entry.onUndo
        ? {
            onUndo: () => {
              entry.onUndo?.();
              close();
            },
          }
        : {})}
      onClose={close}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    />
  );
}

/**
 * Región de toasts: siempre en el árbol una vez montado el shell (portalada a `body`, vacía si no
 * hay avisos), `aria-live="polite"` y sin `role`. Sube sobre la `FormActionBar` fijada con
 * `--bar-h` y publica `--toast-h` (su alto + 16 px, 0 vacía) para `scroll-padding-bottom`.
 */
export function ToastRegion({ className }: { className?: string }) {
  const items = React.useSyncExternalStore(subscribe, getEntries, getServerEntries);
  const [mounted, setMounted] = React.useState(false);
  const regionRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => setMounted(true), []);

  React.useEffect(() => {
    const root = document.documentElement;
    const height = items.length > 0 ? (regionRef.current?.offsetHeight ?? 0) + 16 : 0;
    root.style.setProperty('--toast-h', `${height}px`);
    return () => root.style.setProperty('--toast-h', '0px');
  }, [items]);

  if (!mounted) return null;

  return createPortal(
    <div
      ref={regionRef}
      aria-live="polite"
      className={cn(
        'pointer-events-none fixed inset-x-4 bottom-[calc(var(--bar-h,0px)+1rem)] z-(--z-toast) flex flex-col gap-2 sm:inset-x-auto sm:right-4 sm:w-full sm:max-w-sm',
        className,
      )}
    >
      {items.map((entry) => (
        <ToastItem key={entry.id} entry={entry} />
      ))}
    </div>,
    document.body,
  );
}
