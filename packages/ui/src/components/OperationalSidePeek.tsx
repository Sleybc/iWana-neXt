'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { Button } from './Button';
import { ModalLayer } from './ModalLayer';
import { overlayEdgeClassName } from './ModalLayer';
import { cn } from '../lib/utils';
import { useLayerStack } from '../lib/layer-stack';
import { TouchedFieldsContext, useTouchedFields } from '../lib/touched-fields';
import { useShellContentInert } from './ShellLayout';
import { useDeferredInitialFocus } from '../hooks/use-deferred-initial-focus';
import { tabbableIn } from '../lib/focus-trap';
import { PortalContainerProvider } from '../lib/portal-container';

export interface OperationalSidePeekProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  eyebrow?: string;
  /**
   * `lg` (v2.39): 48 rem, el ancho del detalle de solo lectura (§3.16); `xl` (v2.42, §3.41.12): 48 rem desde `md` y 56 rem desde
   * `lg`, el detalle con rieles laterales. Sin `size` conserva 32 rem.
   */
  size?: 'default' | 'wide' | 'lg' | 'xl';
  busy?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Expone el `h2` del título (v2.39, D) para `initialFocusRef`; solo con él el `h2` lleva `tabIndex={-1}`. */
  titleRef?: Ref<HTMLHeadingElement>;
  /** Destino alternativo de retorno cuando la vista se abrió sin un elemento de origen. */
  returnFocusFallbackRef?: RefObject<HTMLElement | null>;
  footer?: ReactNode;
  /** Nombre accesible del × si el título es muy largo; sin él es «Cerrar {título}» (§3.16, v2.35 E1). */
  closeLabel?: string;
  onBeforeClose?: () => boolean | Promise<boolean>;
  children: ReactNode;
  className?: string;
}

/** Superficie lateral accesible para coordinación y ejecución operativa. */
export function OperationalSidePeek({
  open,
  onOpenChange,
  title,
  description,
  eyebrow,
  size = 'default',
  busy = false,
  initialFocusRef,
  titleRef,
  returnFocusFallbackRef,
  footer,
  closeLabel,
  onBeforeClose,
  children,
  className,
}: OperationalSidePeekProps) {
  const titleId = useId();
  const closeId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  // En estado, no solo en ref: los desplegables hijos montan su portal aquí y deben re-renderizar.
  const [panelNode, setPanelNode] = useState<HTMLDivElement | null>(null);
  const setPanelRef = useCallback((node: HTMLDivElement | null) => {
    panelRef.current = node;
    setPanelNode(node);
  }, []);
  const [bodyNode, setBodyNode] = useState<HTMLDivElement | null>(null);
  const [bodyNeedsFocus, setBodyNeedsFocus] = useState(false);
  const onOpenChangeRef = useRef(onOpenChange);
  const onBeforeCloseRef = useRef(onBeforeClose);
  const scheduleInitialFocus = useDeferredInitialFocus();
  const { touchedRef, touchedProps, markTouched } = useTouchedFields(open);

  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
    onBeforeCloseRef.current = onBeforeClose;
  }, [onBeforeClose, onOpenChange]);

  // Solo lo que Tab alcanza de verdad: sin el `<select>` nativo oculto de `Select`.
  const focusables = useCallback(
    () => (panelRef.current ? tabbableIn(panelRef.current) : ([] as HTMLElement[])),
    [],
  );

  // WCAG 2.1.1: un cuerpo que desborda sin nada alcanzable con Tab se vuelve enfocable (patrón de
  // `DialogBody`). El contenido puede llegar sin re-renderizar el panel, de ahí el MutationObserver.
  // `tabbableIn` mira solo descendientes: el propio cuerpo no cuenta.
  useEffect(() => {
    if (!bodyNode) return;
    const measure = () =>
      setBodyNeedsFocus(
        bodyNode.scrollHeight > bodyNode.clientHeight && tabbableIn(bodyNode).length === 0,
      );
    measure();
    const mutations = new MutationObserver(measure);
    mutations.observe(bodyNode, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resize?.observe(bodyNode);
    return () => {
      mutations.disconnect();
      resize?.disconnect();
    };
  }, [bodyNode]);

  const requestClose = useCallback(async () => {
    if (busy) return;
    if (onBeforeCloseRef.current && !(await onBeforeCloseRef.current())) return;
    onOpenChangeRef.current(false);
  }, [busy]);

  useEffect(() => {
    if (!open) return;
    const explicitTarget = initialFocusRef?.current;
    const focusTarget = explicitTarget ?? focusables()[0] ?? panelRef.current;
    const cancelInitialFocus = scheduleInitialFocus(focusTarget);
    return () => {
      cancelInitialFocus();
    };
  }, [focusables, initialFocusRef, open, scheduleInitialFocus]);

  // Registro de capas compartido (§3.16): Escape cierra solo la capa superior y el candado de
  // scroll cuenta las capas apiladas.
  // §3.16: el contenido del shell queda inert bajo la capa (antes del registro, para que el foco vuelva).
  useShellContentInert(open);
  const layer = useLayerStack(open, () => void requestClose(), returnFocusFallbackRef);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !layer.isTop()) return;
      const items = focusables();
      const panel = panelRef.current;
      if (!panel || items.length === 0) {
        event.preventDefault();
        panel?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [focusables, layer, open]);

  if (!open) return null;

  // Portal, escalón, velo y alineación viven en `ModalLayer`: una sola capa en
  // `--z-modal` con el velo `absolute` dentro de ella y el panel como hermano
  // posterior. La guarda de `busy` no viaja a la capa —`requestClose` ya la
  // aplica—, así que el velo conserva exactamente el comportamiento de cierre
  // que tenía como botón.
  return (
    <ModalLayer
      align="end"
      onVeilClick={() => {
        // §3.16 req. 5: con campos tocados el velo es inerte (Esc y × sí cierran).
        if (touchedRef.current) return;
        void requestClose();
      }}
    >
      {/* `div` y no `aside`: axe `aria-allowed-role` rechaza `role="dialog"` sobre `aside`; `header` y
          `footer` también pasan a `div` para no convertirse en landmarks banner y contentinfo. */}
      <div
        ref={setPanelRef}
        role="dialog"
        aria-modal="true"
        aria-busy={busy}
        aria-labelledby={titleId}
        {...(description ? { 'aria-describedby': descriptionId } : {})}
        tabIndex={-1}
        {...touchedProps}
        // Sin z literal (ADR-075 §2): el panel pinta sobre el velo por orden de
        // documento — es hermano posterior y está posicionado.
        className={cn(
          overlayEdgeClassName,
          'relative flex h-full w-full flex-col border-l bg-white shadow-iwana-overlay dark:bg-dark-surface-2 md:max-w-[32rem]',
          (size === 'wide' || size === 'lg' || size === 'xl') && 'md:max-w-[48rem]',
          size === 'xl' && 'lg:max-w-[56rem]',
          className,
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-gray-100 px-5 py-4 dark:border-dark-border">
          <div className="min-w-0">
            {eyebrow ? <p className="portal-eyebrow">{eyebrow}</p> : null}
            <h2
              ref={titleRef}
              id={titleId}
              tabIndex={titleRef ? -1 : undefined}
              className="text-base font-semibold text-gray-900 dark:text-white"
            >
              {title}
            </h2>
            {description ? (
              <div
                id={descriptionId}
                className="mt-1 text-sm leading-6 text-gray-500 dark:text-gray-400"
              >
                {description}
              </div>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {busy ? (
              <span
                role="status"
                aria-live="polite"
                className="text-xs text-gray-600 dark:text-gray-300"
              >
                Procesando…
              </span>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11"
              id={closeId}
              aria-label={closeLabel ?? 'Cerrar'}
              // «Cerrar {título}» (2.5.3): la × se referencia a sí misma, que aporta su `aria-label`.
              {...(closeLabel ? {} : { 'aria-labelledby': `${closeId} ${titleId}` })}
              disabled={busy}
              onClick={() => void requestClose()}
            >
              <span aria-hidden="true" className="text-lg leading-none">
                ×
              </span>
            </Button>
          </div>
        </div>
        <div
          ref={setBodyNode}
          className={cn(
            'min-h-0 flex-1 overflow-y-auto px-5 py-4',
            bodyNeedsFocus &&
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
          )}
          {...(bodyNeedsFocus ? { tabIndex: 0, role: 'region', 'aria-labelledby': titleId } : {})}
        >
          <PortalContainerProvider value={panelNode}>
            <TouchedFieldsContext.Provider value={markTouched}>
              {children}
            </TouchedFieldsContext.Provider>
          </PortalContainerProvider>
        </div>
        {footer ? (
          <div className="shrink-0 border-t border-gray-100 px-5 py-4 dark:border-dark-border">
            {footer}
          </div>
        ) : null}
      </div>
    </ModalLayer>
  );
}
