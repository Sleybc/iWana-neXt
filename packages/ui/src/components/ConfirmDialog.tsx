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
import { Textarea } from './Textarea';

/** Motivo obligatorio (§3.16, v2.37): mínimo y máximo de caracteres, fijos para todo el sistema. */
export const CONFIRM_REASON_MIN_LENGTH = 10;
export const CONFIRM_REASON_MAX_LENGTH = 500;

/** Campo de motivo de `ConfirmDialog`: recibe el foco inicial y `onConfirm` lo entrega recortado. */
export interface ConfirmDialogReason {
  /** Defecto «Motivo». */
  label?: string;
  /** Texto de la pantalla; va ANTES de «Entre 10 y 500 caracteres. Llevas N.» en la misma ayuda (§3.16). */
  helperText?: string;
}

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
  /** Con `reason`, recibe el motivo recortado; sin él, una cadena vacía. */
  onConfirm: (reason: string) => void;
  /** `destructive` si destruye o corta un servicio; `softDestructive` para descartar cambios. */
  tone?: 'primary' | 'destructive' | 'softDestructive';
  /** Acción en curso: confirmar `aria-busy`, cancelar `disabled`, Escape ignorado. */
  loading?: boolean;
  confirmation?: ConfirmDialogConfirmation;
  /**
   * Motivo obligatorio (mínimo 10, máximo 500, contador visible). Con él el foco inicial va al
   * campo; un motivo corto no confirma y deja el error en el campo (el botón no se apaga).
   */
  reason?: ConfirmDialogReason;
  /** Aclaración bajo la consecuencia, p. ej. «Solo cambia el registro del sistema.»; forma parte de la descripción. */
  note?: React.ReactNode;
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
  reason,
  note,
  children,
  className,
  returnFocusFallbackRef,
}: ConfirmDialogProps) {
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const fieldRef = React.useRef<HTMLInputElement>(null);
  const reasonRef = React.useRef<HTMLTextAreaElement>(null);
  const [typed, setTyped] = React.useState('');
  const [reasonText, setReasonText] = React.useState('');
  const [reasonError, setReasonError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setTyped('');
      setReasonText('');
      setReasonError(null);
    }
  }, [open]);

  const handleConfirm = () => {
    // R3: con una acción en curso el segundo envío se ignora.
    if (loading) return;
    const trimmed = reasonText.trim();
    // El tope también se valida: `maxLength` no frena un valor puesto por código ni uno que ya llegó largo.
    if (
      reason &&
      (trimmed.length < CONFIRM_REASON_MIN_LENGTH || trimmed.length > CONFIRM_REASON_MAX_LENGTH)
    ) {
      setReasonError(
        `Escribe un motivo de ${CONFIRM_REASON_MIN_LENGTH} a ${CONFIRM_REASON_MAX_LENGTH} caracteres.`,
      );
      reasonRef.current?.focus();
      return;
    }
    onConfirm(reason ? trimmed : '');
  };

  const matches = confirmation ? typed.trim() === confirmation.text : true;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="sm"
        role="alertdialog"
        busy={loading}
        initialFocusRef={reason ? reasonRef : confirmation ? fieldRef : cancelRef}
        {...(className ? { className } : {})}
        {...(returnFocusFallbackRef ? { returnFocusFallbackRef } : {})}
      >
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="mt-1 text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {description}
            {note ? <span className="mt-2 block">{note}</span> : null}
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
          {reason ? (
            <div className="mt-4">
              <Textarea
                ref={reasonRef}
                label={reason.label ?? 'Motivo'}
                requiredIndicator
                // Sin `aria-live`: el conteo no se reanuncia en cada pulsación (spec 2026-12-13 CA-RG-06).
                helperText={[
                  reason.helperText,
                  `Entre ${CONFIRM_REASON_MIN_LENGTH} y ${CONFIRM_REASON_MAX_LENGTH} caracteres. Llevas ${reasonText.length}.`,
                ]
                  .filter(Boolean)
                  .join(' ')}
                value={reasonText}
                maxLength={CONFIRM_REASON_MAX_LENGTH}
                rows={3}
                error={reasonError ?? undefined}
                errorOrigin="submit"
                onChange={(event) => {
                  setReasonText(event.target.value);
                  if (reasonError) setReasonError(null);
                }}
              />
            </div>
          ) : null}
          {children ? <div className="mt-4">{children}</div> : null}
        </DialogBody>
        <DialogFooter>
          <Button
            ref={cancelRef}
            type="button"
            variant="secondary"
            size="lg"
            disabled={loading}
            onClick={() => onOpenChange(false)}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone}
            size="lg"
            loading={loading}
            // Condición previa, no carga: aquí sí `disabled` (el foco está en el campo).
            disabled={!matches}
            onClick={handleConfirm}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
