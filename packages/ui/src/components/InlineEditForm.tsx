'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { Alert, AlertDescription, AlertTitle } from './Alert';
import { Button } from './Button';
import { CardFooter } from './Card';

/**
 * Formulario de edición en el sitio: cuerpo con error de servidor y campos, y pie con «Cambios sin
 * guardar», Cancelar/Guardar y la confirmación de descarte en línea (`Escape` incluido). Es el
 * cuerpo de edición de `EditableCard` (contrato DS 2026-12-08 §3.14); sirve suelto para editar un
 * dato dentro de un panel. El foco de entrada y de vuelta lo maneja quien lo monta.
 */
export interface InlineEditFormProps {
  children: React.ReactNode;
  onCancel: () => void;
  onSave: (event: React.FormEvent<HTMLFormElement>) => void;
  dirty?: boolean | undefined;
  saving?: boolean | undefined;
  error?: { title: string; description?: React.ReactNode } | undefined;
  statusMessage?: string | undefined;
  saveLabel?: string | undefined;
  /** Se conserva montado y oculto (lo usa `EditableCard`). */
  hidden?: boolean | undefined;
  /** Clases del cuerpo y del pie. */
  bodyClassName?: string | undefined;
  footerClassName?: string | undefined;
  /** Tamaño de los botones del pie. */
  buttonSize?: 'sm' | 'md' | undefined;
  'aria-label'?: string | undefined;
  'aria-labelledby'?: string | undefined;
  className?: string | undefined;
}

export const InlineEditForm = React.forwardRef<HTMLFormElement, InlineEditFormProps>(
  function InlineEditForm(
    {
      children,
      onCancel,
      onSave,
      dirty = false,
      saving = false,
      error,
      statusMessage,
      saveLabel = 'Guardar',
      hidden = false,
      bodyClassName,
      footerClassName,
      buttonSize = 'md',
      'aria-label': ariaLabel,
      'aria-labelledby': ariaLabelledBy,
      className,
    },
    ref,
  ) {
    const confirmTextId = React.useId();
    const formRef = React.useRef<HTMLFormElement>(null);
    React.useImperativeHandle(ref, () => formRef.current!, []);
    const saveButtonRef = React.useRef<HTMLButtonElement>(null);
    const cancelButtonRef = React.useRef<HTMLButtonElement>(null);
    const keepEditingRef = React.useRef<HTMLButtonElement>(null);
    const returnToCancelRef = React.useRef(false);
    const [confirming, setConfirming] = React.useState(false);

    React.useEffect(() => {
      if (hidden) setConfirming(false);
    }, [hidden]);

    // La confirmación en línea recibe el foco al abrirse; al seguir editando vuelve a «Cancelar».
    React.useEffect(() => {
      if (confirming) {
        keepEditingRef.current?.focus();
      } else if (returnToCancelRef.current) {
        returnToCancelRef.current = false;
        cancelButtonRef.current?.focus();
      }
    }, [confirming]);

    const requestCancel = () => {
      if (saving) return;
      if (dirty) setConfirming(true);
      else onCancel();
    };

    const keepEditing = () => {
      setConfirming(false);
      returnToCancelRef.current = true;
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLFormElement>) => {
      if (event.key !== 'Escape' || saving || event.defaultPrevented) return;
      event.preventDefault();
      if (confirming) keepEditing();
      else requestCancel();
    };

    const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (saving) return;
      // El foco pasa al botón antes de que el cuerpo vuelva `inert`: un `inert` sobre el nodo
      // enfocado lo perdería.
      if (
        formRef.current?.contains(document.activeElement) &&
        document.activeElement !== saveButtonRef.current
      ) {
        saveButtonRef.current?.focus();
      }
      onSave(event);
    };

    return (
      <form
        ref={formRef}
        hidden={hidden}
        noValidate
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-busy={saving || undefined}
        onSubmit={handleSubmit}
        onKeyDown={handleKeyDown}
        className={className}
      >
        <div inert={saving || undefined} className={bodyClassName}>
          {error ? (
            <Alert variant="error" className="mb-5">
              <AlertTitle>{error.title}</AlertTitle>
              {error.description ? <AlertDescription>{error.description}</AlertDescription> : null}
            </Alert>
          ) : null}
          {children}
        </div>
        <CardFooter className={cn('flex-wrap', footerClassName)}>
          {/* Siempre en el árbol y solo se reescribe si cambia; `empty:` lo deja sr-only vacío. */}
          <p
            role="status"
            className={cn(
              'mr-auto text-sm font-medium empty:sr-only',
              statusMessage
                ? 'text-error-700 dark:text-error-400'
                : 'text-iwana-neutral-800 dark:text-iwana-neutral-300',
            )}
          >
            {confirming ? '' : (statusMessage ?? (dirty ? 'Cambios sin guardar' : ''))}
          </p>
          {confirming ? (
            <div
              role="group"
              aria-labelledby={confirmTextId}
              className="flex w-full flex-wrap items-center justify-end gap-2"
            >
              <p
                id={confirmTextId}
                className="mr-auto text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300"
              >
                ¿Descartar los cambios?
              </p>
              <Button
                ref={keepEditingRef}
                type="button"
                variant="secondary"
                size={buttonSize}
                onClick={keepEditing}
              >
                Seguir editando
              </Button>
              <Button type="button" variant="softDestructive" size={buttonSize} onClick={onCancel}>
                Descartar cambios
              </Button>
            </div>
          ) : (
            // Los dos botones bajan juntos cuando el mensaje no cabe al lado.
            <div className="ml-auto flex gap-2">
              <Button
                ref={cancelButtonRef}
                type="button"
                variant="secondary"
                size={buttonSize}
                disabled={saving}
                onClick={requestCancel}
              >
                Cancelar
              </Button>
              <Button ref={saveButtonRef} type="submit" size={buttonSize} loading={saving}>
                {saveLabel}
              </Button>
            </div>
          )}
        </CardFooter>
      </form>
    );
  },
);
