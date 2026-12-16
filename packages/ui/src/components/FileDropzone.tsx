'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { buttonVariants } from './Button';

/**
 * Zona única de carga de archivos (contrato DS §3.35, API y CA en §3.41.10): `label` con el
 * `<input type="file">` real dentro (`sr-only`, no `hidden`: recibe Tab y Enter o Espacio), «Seleccionar
 * archivo», «o arrástralo aquí» y la ayuda con formato y tope, que salen de `accept` y `maxBytes`.
 * `disabled`, `id` y `aria-label` (v2.42, §3.41.10) son aditivas: sin ellas nada cambia.
 */
export interface FileDropzoneProps {
  accept?: string;
  multiple?: boolean;
  /** Recibe solo los archivos que pasan `accept` y `maxBytes`; nunca se llama con una lista vacía. */
  onFiles: (files: File[]) => void;
  maxBytes?: number;
  /** Id del texto de error o ayuda de la pantalla; se suma al `aria-describedby` del `input`. */
  describedBy?: string;
  /** Error de la pantalla: `aria-invalid` y borde de error. */
  invalid?: boolean;
  /** Zona atenuada: el `input` no recibe Tab, no abre el selector y arrastrar no entrega nada. */
  disabled?: boolean;
  /** Va al `input` real (no a la `label` envolvente): la etiqueta de un `FormField` lo nombra. */
  id?: string;
  /**
   * Solo el sustantivo del campo (p. ej. «evidencia»), para uso sin `FormField`: el nombre del
   * `input` queda «Seleccionar archivo: {aria-label}». Con `FormField` se pasa `id`, nunca ambos.
   */
  'aria-label'?: string;
}

const FORMAT_NAMES: Record<string, string> = {
  jpeg: 'JPG',
  'svg+xml': 'SVG',
  plain: 'TXT',
  'x-zip-compressed': 'ZIP',
};

const WILDCARD_NAMES: Record<string, string> = {
  image: 'imágenes',
  video: 'videos',
  audio: 'audios',
};

function acceptTokens(accept: string | undefined): string[] {
  return (accept ?? '')
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
}

function formatNames(accept: string | undefined): string[] {
  const names = acceptTokens(accept).flatMap((token) => {
    if (token.startsWith('.')) return [token.slice(1).toUpperCase()];
    const [kind = '', subtype = ''] = token.split('/');
    if (subtype === '*') return WILDCARD_NAMES[kind] ? [WILDCARD_NAMES[kind]] : [];
    return subtype ? [FORMAT_NAMES[subtype] ?? subtype.toUpperCase()] : [];
  });
  return Array.from(new Set(names));
}

function formatLimit(bytes: number): string {
  const mb = 1024 * 1024;
  const [value, unit] = bytes >= mb ? [bytes / mb, 'MB'] : [bytes / 1024, 'KB'];
  return `${new Intl.NumberFormat('es', { maximumFractionDigits: 1 }).format(value)} ${unit}`;
}

function helpText(accept: string | undefined, maxBytes: number | undefined): string {
  const names = formatNames(accept);
  const formats = names.length
    ? new Intl.ListFormat('es', { style: 'long', type: 'disjunction' }).format(names)
    : null;
  return [formats, maxBytes ? `hasta ${formatLimit(maxBytes)}` : null].filter(Boolean).join(' · ');
}

/** Lo mismo que hace el selector del navegador con `accept`, para los archivos que se sueltan. */
function matchesAccept(file: File, accept: string | undefined): boolean {
  const tokens = acceptTokens(accept);
  if (tokens.length === 0) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return tokens.some((token) => {
    if (token.startsWith('.')) return name.endsWith(token);
    if (token.endsWith('/*')) return type.startsWith(token.slice(0, -1));
    return type === token;
  });
}

export function FileDropzone({
  accept,
  multiple = false,
  onFiles,
  maxBytes,
  describedBy,
  invalid = false,
  disabled = false,
  id,
  'aria-label': ariaLabel,
}: FileDropzoneProps) {
  const uid = React.useId();
  const helpId = `${uid}-ayuda`;
  const errorId = `${uid}-error`;
  const [dragging, setDragging] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const help = helpText(accept, maxBytes);

  function receive(list: File[]) {
    const candidates = multiple ? list : list.slice(0, 1);
    const tooBig = candidates.filter((file) => maxBytes !== undefined && file.size > maxBytes);
    const wrongType = candidates.filter(
      (file) => !tooBig.includes(file) && !matchesAccept(file, accept),
    );
    const delivered = candidates.filter(
      (file) => !tooBig.includes(file) && !wrongType.includes(file),
    );

    if (tooBig.length > 0 && maxBytes !== undefined) {
      const limit = formatLimit(maxBytes);
      setError(
        tooBig.length === 1
          ? `«${tooBig[0]?.name}» supera el tope de ${limit}.`
          : `${tooBig.length} archivos superan el tope de ${limit}.`,
      );
    } else if (wrongType.length > 0) {
      setError(
        wrongType.length === 1
          ? `«${wrongType[0]?.name}» no es un formato admitido.`
          : `${wrongType.length} archivos no son de un formato admitido.`,
      );
    } else {
      setError(null);
    }
    if (delivered.length > 0) onFiles(delivered);
  }

  const hasFiles = (event: React.DragEvent) => event.dataTransfer.types.includes('Files');

  return (
    <div className="flex flex-col gap-2">
      <label
        data-drag={dragging || undefined}
        data-invalid={invalid || error !== null || undefined}
        data-disabled={disabled || undefined}
        onDragEnter={(event) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          if (disabled) return;
          setDragging(true);
        }}
        onDragOver={(event) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          // Sin esto el navegador abriría el archivo soltado en la pestaña.
          if (disabled) {
            event.dataTransfer.dropEffect = 'none';
            return;
          }
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDragging(false);
        }}
        onDrop={(event) => {
          if (!hasFiles(event)) return;
          event.preventDefault();
          setDragging(false);
          if (disabled) return;
          receive(Array.from(event.dataTransfer.files));
        }}
        className={cn(
          'group/dz flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-line-control bg-iwana-surface-soft px-4 py-6 text-center transition-colors dark:bg-dark-surface-2',
          disabled
            ? 'cursor-not-allowed opacity-50'
            : 'cursor-pointer hover:border-iwana-primary dark:hover:border-iwana-primary-300',
          'data-[invalid=true]:border-error-600 dark:data-[invalid=true]:border-error-400',
          'data-[drag=true]:border-iwana-primary data-[drag=true]:bg-iwana-primary-50 dark:data-[drag=true]:border-iwana-primary-300 dark:data-[drag=true]:bg-iwana-primary-800/50',
        )}
      >
        <input
          type="file"
          className="sr-only"
          {...(id ? { id } : {})}
          {...(ariaLabel ? { 'aria-label': `Seleccionar archivo: ${ariaLabel}` } : {})}
          disabled={disabled}
          {...(accept ? { accept } : {})}
          multiple={multiple}
          aria-invalid={invalid || error !== null || undefined}
          aria-describedby={
            [error ? errorId : null, help ? helpId : null, describedBy].filter(Boolean).join(' ') ||
            undefined
          }
          onChange={(event) => {
            const input = event.currentTarget;
            receive(Array.from(input.files ?? []));
            // El archivo ya salió por `onFiles`: se vacía para poder elegir el mismo otra vez.
            input.value = '';
          }}
        />
        {/* El nombre del campo es «Seleccionar archivo»; la invitación y la ayuda no lo alargan (la ayuda llega como descripción). */}
        <span
          className={cn(
            buttonVariants({ variant: 'secondary' }),
            disabled && 'pointer-events-none',
            'group-has-[:focus-visible]/dz:ring-2 group-has-[:focus-visible]/dz:ring-focus group-has-[:focus-visible]/dz:ring-offset-2 group-has-[:focus-visible]/dz:ring-offset-iwana-surface-soft dark:group-has-[:focus-visible]/dz:ring-offset-dark-surface-2',
          )}
        >
          Seleccionar archivo
        </span>
        <span
          aria-hidden="true"
          className="text-sm pointer-coarse:hidden text-iwana-neutral-800 dark:text-iwana-neutral-300"
        >
          o arrástralo aquí
        </span>
        {help ? (
          <span
            id={helpId}
            aria-hidden="true"
            className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300"
          >
            {help}
          </span>
        ) : null}
      </label>
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-error-700 dark:text-error-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
