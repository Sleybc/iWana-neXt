'use client';

import * as React from 'react';
import { Pencil } from 'lucide-react';
import { cn } from '../lib/utils';
import { Alert, AlertDescription, AlertTitle } from './Alert';
import { Button } from './Button';
import { Card, CardDescription, CardHeader, CardTitle } from './Card';
import { InlineEditForm } from './InlineEditForm';

/**
 * Tarjeta de ficha que alterna entre lectura y edición en el sitio, sin salir de la pestaña ni abrir
 * un diálogo (contrato DS 2026-12-08 §3.14 «EditableCard» y §3.13 «Botón en carga»). Es un
 * `@container`: sus `DescriptionList` pasan a dos columnas desde `@md`.
 *
 * Controlada: la pantalla es dueña de `editing`, `dirty`, `saving` y de la validación. Una sola
 * tarjeta edita a la vez (la pantalla pone `editDisabled` en las demás); una ficha sin permiso
 * pone `editable={false}` y el botón no se dibuja (se omite, no se deshabilita).
 * El primitive maneja el foco (al primer campo editable al abrir; a «Editar» al cerrar), `Escape`,
 * la confirmación de descarte en el pie y el aviso persistente de guardado.
 */
export interface EditableCardProps {
  title: string;
  description?: React.ReactNode;
  /** Contenido de lectura, normalmente una `DescriptionList`. */
  children: React.ReactNode;
  /** Campos de la edición (rejilla `@md:grid-cols-2`); los `readonly` se saltan al enfocar. */
  fields: React.ReactNode;
  editing: boolean;
  onEdit: () => void;
  /** Cierra la edición: sin cambios, o tras confirmar el descarte. La pantalla repone los valores. */
  onCancel: () => void;
  /** Envío del `<form>`: la pantalla valida todos los campos (el foco va al primer inválido). */
  onSave: (event: React.FormEvent<HTMLFormElement>) => void;
  /** Hay valores distintos de los guardados: muestra «Cambios sin guardar» y pide confirmar el descarte. */
  dirty?: boolean;
  /** Guardando: `Guardar` en carga, `<form>` ocupado, campos `inert` y `Cancelar` deshabilitado. */
  saving?: boolean;
  /** Otra tarjeta está en edición: «Editar» queda deshabilitado. */
  editDisabled?: boolean;
  /** Sin permiso de edición el botón se omite. */
  editable?: boolean;
  /** Error de servidor: `Alert error` al inicio del cuerpo; la tarjeta sigue en edición con lo escrito. */
  error?: { title: string; description?: React.ReactNode } | undefined;
  /** Guardado correcto: aviso en el sitio (no Toast) hasta que se cierre o se vuelva a editar. */
  saved?: boolean;
  onDismissSaved?: () => void;
  /** Texto del aviso de guardado; sin él, «Cambios guardados» con el nombre de la tarjeta. */
  savedMessage?: string;
  /** Mensaje del pie en lugar de «Cambios sin guardar», p. ej. «Corrige el campo marcado». */
  statusMessage?: string | undefined;
  /** `id` del control que recibe el foco al abrir; sin él, el primer campo editable. */
  initialFocusId?: string | undefined;
  /** Nivel del encabezado del título; `3` por defecto. */
  headingLevel?: 2 | 3;
  /** Icono decorativo delante del título. */
  icon?: React.ReactNode;
  /** Estado junto al título (p. ej. un `Badge`); envuelve a otra línea si no cabe. */
  status?: React.ReactNode;
  density?: 'default' | 'compact';
  /** La lectura ocupa el alto sobrante de la tarjeta, para igualar columnas. */
  fill?: boolean;
  className?: string;
  /**
   * Acción de cabecera con texto propio (p. ej. «Registrar contacto»): botón principal sin lápiz,
   * que se oculta mientras la tarjeta edita.
   */
  editLabel?: string;
  /** Texto del envío; «Guardar» por defecto. */
  saveLabel?: string;
  /** La lectura sigue visible sobre el formulario mientras se edita. */
  keepContent?: boolean;
}

// El `select` nativo de `Select` va oculto: el control que se enfoca es su botón `combobox`.
const FOCUSABLE_FIELD =
  'input:not([type=hidden]):not([disabled]):not([readonly]), select:not([hidden]):not([disabled]), textarea:not([disabled]):not([readonly]), button[role="combobox"]:not([disabled])';

export function EditableCard({
  title,
  description,
  children,
  fields,
  editing,
  onEdit,
  onCancel,
  onSave,
  dirty = false,
  saving = false,
  editDisabled = false,
  editable = true,
  error,
  saved = false,
  onDismissSaved,
  savedMessage,
  statusMessage,
  initialFocusId,
  headingLevel = 3,
  icon,
  status,
  density = 'default',
  fill = false,
  className,
  editLabel,
  saveLabel,
  keepContent = false,
}: EditableCardProps) {
  const titleId = React.useId();
  const formRef = React.useRef<HTMLFormElement>(null);
  const editButtonRef = React.useRef<HTMLButtonElement>(null);
  const wasEditingRef = React.useRef(editing);

  // Foco al abrir (el campo pedido o el primero editable) y al cerrar (de vuelta a «Editar»).
  React.useEffect(() => {
    if (editing && !wasEditingRef.current) {
      const requested = initialFocusId ? document.getElementById(initialFocusId) : null;
      const target =
        requested && formRef.current?.contains(requested)
          ? requested
          : formRef.current?.querySelector<HTMLElement>(FOCUSABLE_FIELD);
      target?.focus();
    } else if (!editing && wasEditingRef.current) {
      editButtonRef.current?.focus();
    }
    wasEditingRef.current = editing;
  }, [editing, initialFocusId]);

  const dismissSaved = () => {
    onDismissSaved?.();
    editButtonRef.current?.focus();
  };

  const bodyClassName = density === 'compact' ? 'p-4' : 'p-5';

  return (
    <Card
      variant={editing ? 'active' : 'default'}
      density={density}
      className={cn('@container', fill && 'flex flex-col', className)}
    >
      <CardHeader className={cn('items-center gap-3', editLabel ? 'flex-wrap' : 'flex-nowrap')}>
        {icon ? (
          <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-xl bg-iwana-secondary-100 text-iwana-secondary-700 dark:bg-iwana-secondary-900/30 dark:text-iwana-secondary-300 [&_svg]:size-4"
          >
            {icon}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <CardTitle as={`h${headingLevel}`} id={titleId}>
              {title}
            </CardTitle>
            {status}
          </div>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
        {editable && editLabel ? (
          // Acción con nombre propio: oculta mientras edita y a todo el ancho en tarjetas angostas.
          <Button
            ref={editButtonRef}
            type="button"
            size="sm"
            disabled={editDisabled}
            hidden={editing}
            onClick={onEdit}
            className="shrink-0 @max-sm:w-full"
          >
            {editLabel}
          </Button>
        ) : editable ? (
          <Button
            ref={editButtonRef}
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Editar ${title}`}
            disabled={editing || editDisabled}
            onClick={onEdit}
            className="shrink-0 @max-2xs:w-8 @max-2xs:px-0 @max-2xs:pointer-coarse:w-11"
          >
            <Pencil aria-hidden="true" />
            <span className="@max-2xs:sr-only">Editar</span>
          </Button>
        ) : null}
      </CardHeader>

      {/* Región persistente: un `status` que aparece ya con texto no se anuncia de forma fiable. */}
      <div role="status" aria-atomic="true" className="empty:hidden">
        {saved && !editing ? (
          <div className={density === 'compact' ? 'px-4 pt-4' : 'px-5 pt-5'}>
            <Alert variant="success" live="off" onClose={dismissSaved}>
              {savedMessage ? (
                <AlertDescription>{savedMessage}</AlertDescription>
              ) : (
                <>
                  <AlertTitle>Cambios guardados</AlertTitle>
                  <AlertDescription>{title}</AlertDescription>
                </>
              )}
            </Alert>
          </div>
        ) : null}
      </div>

      <div
        hidden={editing && !keepContent}
        className={cn(bodyClassName, fill && 'flex flex-1 flex-col')}
      >
        {children}
      </div>

      <InlineEditForm
        ref={formRef}
        hidden={!editing}
        aria-labelledby={titleId}
        onCancel={onCancel}
        onSave={onSave}
        dirty={dirty}
        saving={saving}
        error={error}
        statusMessage={statusMessage}
        saveLabel={saveLabel}
        {...(keepContent ? { className: 'border-t border-line-subtle' } : {})}
        bodyClassName={bodyClassName}
      >
        <div className="grid gap-x-6 gap-y-5 @md:grid-cols-2">{fields}</div>
      </InlineEditForm>
    </Card>
  );
}
