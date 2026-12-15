'use client';

import * as React from 'react';
import { ChevronDown, Clock3 } from 'lucide-react';
import { flushSync } from 'react-dom';
import { fieldBoxClassName, fieldErrorClassName, fieldSizeClassName } from '../lib/field';
import { cn } from '../lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from './Popover';

/**
 * `TimePicker` (contrato DS 2026-12-08 §3.41.2): hora «HH:mm» con una sola lista, una opción cada
 * `step` minutos entre `min` y `max`. `max` siempre se puede elegir aunque no caiga en paso, y un
 * valor fuera de paso se muestra y se conserva como opción hasta que se elige otra.
 */

export interface TimePickerProps {
  /** «HH:mm» o vacío. */
  value: string;
  onValueChange: (next: string) => void;
  /** Minutos entre opciones: 15 en la Agenda, 5 en Ajustes. */
  step?: number | undefined;
  /** «HH:mm»; defecto 00:00. */
  min?: string | undefined;
  /** «HH:mm»; defecto 23:59. Siempre elegible. */
  max?: string | undefined;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  readOnly?: boolean | undefined;
  invalid?: boolean | undefined;
  id?: string | undefined;
  'aria-label'?: string | undefined;
  'aria-labelledby'?: string | undefined;
  'aria-describedby'?: string | undefined;
  /** Sin icono de reloj, chevron pequeño y marcador corto «--:--» (filas densas de Ajustes). */
  compact?: boolean | undefined;
  'data-testid'?: string | undefined;
}

const PAGE_SIZE = 8;
const DEFAULT_MIN = '00:00';
const DEFAULT_MAX = '23:59';
const TIME_PATTERN = /^(\d{2}):(\d{2})$/;

function toMinutes(time: string): number | null {
  const match = TIME_PATTERN.exec(time);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours > 23 || minutes > 59 ? null : hours * 60 + minutes;
}

function fromMinutes(total: number): string {
  const hours = String(Math.floor(total / 60)).padStart(2, '0');
  const minutes = String(total % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/** Opciones ordenadas: cada `step` desde `min`, más `max` y el valor guardado si no caen en paso. */
function buildOptions(value: string, step: number, min: string, max: string): string[] {
  const from = toMinutes(min) ?? 0;
  const to = toMinutes(max) ?? 23 * 60 + 59;
  const options = new Set<number>();
  for (let minute = from; minute <= to; minute += Math.max(1, step)) options.add(minute);
  options.add(to);
  const current = toMinutes(value);
  if (current !== null) options.add(current);
  return Array.from(options)
    .sort((a, b) => a - b)
    .map(fromMinutes);
}

export function TimePicker({
  value,
  onValueChange,
  step = 15,
  min = DEFAULT_MIN,
  max = DEFAULT_MAX,
  placeholder,
  disabled = false,
  readOnly = false,
  invalid = false,
  id,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  compact = false,
  'data-testid': dataTestId,
}: TimePickerProps) {
  const [open, setOpen] = React.useState(false);
  const generatedId = React.useId();
  const triggerId = id ?? generatedId;
  const listboxId = `${triggerId}-listbox`;
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const options = React.useMemo(() => buildOptions(value, step, min, max), [value, step, min, max]);
  const shownPlaceholder = placeholder ?? (compact ? '--:--' : 'Selecciona una hora');

  function choose(next: string) {
    onValueChange(next);
    // Síncrono: si no, la opción enfocada se desmonta después y el foco cae en `body`.
    flushSync(() => setOpen(false));
    triggerRef.current?.focus();
  }

  return (
    <Popover open={open && !disabled && !readOnly} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          id={triggerId}
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={ariaDescribedBy}
          aria-invalid={invalid || undefined}
          aria-readonly={readOnly || undefined}
          data-testid={dataTestId}
          disabled={disabled}
          className={cn(
            fieldBoxClassName,
            compact ? fieldSizeClassName.sm : fieldSizeClassName.md,
            'flex items-center gap-2 text-left',
            compact ? 'w-22 justify-center gap-1 px-1.5 text-xs' : 'justify-start',
            !value && 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
            readOnly && 'bg-iwana-neutral-50 dark:bg-dark-surface-2',
            invalid && fieldErrorClassName,
          )}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && !open && !readOnly) {
              event.preventDefault();
              setOpen(true);
            }
          }}
        >
          {compact ? null : <Clock3 className="size-4 shrink-0" aria-hidden="true" />}
          <span className="font-mono tabular-nums">{value || shownPlaceholder}</span>
          <ChevronDown
            className={cn(
              'shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400',
              compact ? 'size-3' : 'ml-auto size-4',
            )}
            aria-hidden="true"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="w-36 p-1"
        // El contrato no fija nombre; se conserva el de `TimeFieldSelect` (axe `aria-dialog-name`).
        aria-label="Selecciona una hora"
        // El foco entra a la opción elegida (más abajo), no al contenedor.
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <TimeListbox
          id={listboxId}
          options={options}
          value={value}
          label={ariaLabel}
          labelledBy={ariaLabelledBy ?? triggerId}
          onChoose={choose}
          onTab={() => {
            flushSync(() => setOpen(false));
            triggerRef.current?.focus();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

interface TimeListboxProps {
  id: string;
  options: string[];
  value: string;
  label: string | undefined;
  labelledBy: string;
  onChoose: (next: string) => void;
  onTab: () => void;
}

function TimeListbox({ id, options, value, label, labelledBy, onChoose, onTab }: TimeListboxProps) {
  const refs = React.useRef<Array<HTMLDivElement | null>>([]);
  const initial = Math.max(0, options.indexOf(value));
  const [active, setActive] = React.useState(initial);

  const focusAt = React.useCallback((index: number) => {
    const option = refs.current[index];
    option?.focus();
    option?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  // Al montarse (el contenido solo existe abierto), el foco va a la opción elegida o a la primera.
  React.useEffect(() => {
    const option = refs.current[initial];
    option?.focus();
    option?.scrollIntoView?.({ block: 'center' });
  }, [initial]);

  function move(next: number) {
    const clamped = Math.min(options.length - 1, Math.max(0, next));
    setActive(clamped);
    focusAt(clamped);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        return move(active + 1);
      case 'ArrowUp':
        event.preventDefault();
        return move(active - 1);
      case 'PageDown':
        event.preventDefault();
        return move(active + PAGE_SIZE);
      case 'PageUp':
        event.preventDefault();
        return move(active - PAGE_SIZE);
      case 'Home':
        event.preventDefault();
        return move(0);
      case 'End':
        event.preventDefault();
        return move(options.length - 1);
      case 'Enter':
      case ' ': {
        event.preventDefault();
        const chosen = options[active];
        if (chosen) onChoose(chosen);
        return;
      }
      case 'Tab':
        // Sin preventDefault: tras devolver el foco al disparador, Tab sigue desde ahí.
        return onTab();
      default:
    }
  }

  return (
    <div
      id={id}
      role="listbox"
      aria-label={label}
      aria-labelledby={label ? undefined : labelledBy}
      // 176 px de lista + p-1 y borde del popover = 186 px: el selector compacto no pasa de 200 px.
      className="max-h-44 overflow-y-auto overscroll-contain"
      onKeyDown={handleKeyDown}
    >
      {options.map((option, index) => {
        const selected = option === value;
        return (
          <div
            key={option}
            ref={(node) => {
              refs.current[index] = node;
            }}
            role="option"
            aria-selected={selected}
            tabIndex={index === active ? 0 : -1}
            className={cn(
              'flex h-8 w-full cursor-pointer items-center justify-center rounded-lg font-mono text-sm tabular-nums outline-none transition-colors pointer-coarse:h-11',
              'text-iwana-neutral-800 hover:bg-iwana-neutral-100 focus-visible:bg-iwana-neutral-100 focus-visible:ring-2 focus-visible:ring-focus dark:text-iwana-neutral-300 dark:hover:bg-dark-surface-4 dark:focus-visible:bg-dark-surface-4',
              selected &&
                'bg-iwana-primary-100 font-semibold text-iwana-primary hover:bg-iwana-primary-100 focus-visible:bg-iwana-primary-100 dark:bg-iwana-primary-800/50 dark:text-white dark:hover:bg-iwana-primary-800/50 dark:focus-visible:bg-iwana-primary-800/50',
            )}
            // El foco ya está en la lista: pulsar no lo roba al popover.
            onMouseDown={(event) => event.preventDefault()}
            onFocus={() => setActive(index)}
            onClick={() => onChoose(option)}
          >
            {option}
          </div>
        );
      })}
    </div>
  );
}
