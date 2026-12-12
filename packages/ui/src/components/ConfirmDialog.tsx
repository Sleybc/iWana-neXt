'use client';

import * as React from 'react';
import { Button } from './Button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from './Dialog';
import { Input } from './Input';

/** Confirmación tipada: solo para lo irreversible o masivo (§3.16). */
export interface ConfirmDialogConfirmation {
  /** Texto exacto que se debe escribir (comparación sensible a mayúsculas, tras `trim`). */
  text: string;
  /** Anuncio `role="status"` al coincidir, p. ej. «El nombre coincide. Ya puedes eliminar la zona.». */
  matchAnnouncement: string;
  helperText?: string;
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Redactado como pregunta («¿Suspender a Suscriptor 1042?»). */
  title: string;
  /** Consecuencia; si afecta a otras personas, dice a cuántas. Obligatoria (`aria-describedby`). */
  description: React.ReactNode;
  /** Rótulo con verbo («Suspender», «Eliminar zona»), nunca «Aceptar». */
  confirmLabel: string;
  /** «Seguir editando» cuando lo que se cancela es el descarte. */
  cancelLabel?: string;
  onConfirm: () => void;
  /** `destructive` si destruye o corta un servicio; `softDestructive` para descartar cambios. */
  tone?: 'primary' | 'destructive' | 'softDestructive';
  /** Acción en curso: confirmar `aria-busy`, cancelar `disabled`, Escape ignorado. */
  loading?: boolean;
  confirmation?: ConfirmDialogConfirmation;
  /** Error de servidor: `Alert error` con `live="off"` dentro de la región persistente. */
  children?: React.ReactNode;
  className?: string;
  /** Destino de retorno del foco si el control que abrió la confirmación ya no existe. */
  returnFocusFallbackRef?: React.RefObject<HTMLElement | null>;
}

/**
 * `alertdialog` de `size="sm"` sin cabecera ni × (contrato DS 2026-12-08 §3.16). El foco inicial va
 * a «Cancelar» (al campo si la confirmación es tipada); Escape cancela y el velo no cierra.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancelar',
  onConfirm,
  tone = 'primary',
  loading = false,
  confirmation,
  children,
  className,
  returnFocusFallbackRef,
}: ConfirmDialogProps) {
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const fieldRef = React.useRef<HTMLInputElement>(null);
  const [typed, setTyped] = React.useState('');

  React.useEffect(() => {
    if (!open) setTyped('');
  }, [open]);

  const matches = confirmation ? typed.trim() === confirmation.text : true;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="sm"
        role="alertdialog"
        busy={loading}
        initialFocusRef={confirmation ? fieldRef : cancelRef}
        {...(className ? { className } : {})}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      >
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {description}
          </DialogDescription>
          {confirmation ? (
            <div className="mt-4">
              <Input
                ref={fieldRef}
                label={
                  <>
                    Para confirmar, escribe{' '}
                    <strong className="font-semibold">{confirmation.text}</strong>
                  </>
                }
                helperText={
                  confirmation.helperText ?? 'Escríbelo igual, respetando las mayúsculas.'
                }
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          ) : null}
          {/* Siempre en el árbol: un `role` que aparece con el texto puesto no se anuncia. */}
          {confirmation ? (
            <p role="status" className="sr-only">
              {matches ? confirmation.matchAnnouncement : ''}
            </p>
          ) : null}
          {children ? <div className="mt-4">{children}</div> : null}
        </DialogBody>
        <DialogFooter>
          <Button
            ref={cancelRef}
            type="button"
            variant="secondary"
            disabled={loading}
            onClick={() => onOpenChange(false)}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone}
            loading={loading}
            // Condición previa, no carga: aquí sí `disabled` (el foco está en el campo).
            disabled={!matches}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
