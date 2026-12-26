'use client';

import * as React from 'react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { Calendar as CalendarIcon } from 'lucide-react';

import {
  fieldBoxClassName,
  fieldErrorClassName,
  fieldSizeClassName,
  type FieldSize,
} from '../lib/field';
import {
  FieldError,
  FieldHint,
  FieldLabel,
  fieldContainerClassName,
  type FieldErrorOrigin,
} from '../lib/field-parts';
import { cn } from '../lib/utils';
import { useMarkTouched } from '../lib/touched-fields';
import { Calendar } from './Calendar';
import { Popover, PopoverContent, PopoverTrigger } from './Popover';

export interface DatePickerProps {
  id?: string;
  name?: string;
  value?: Date | undefined;
  onChange?: (date: Date | undefined) => void;
  onBlur?: React.FocusEventHandler<HTMLButtonElement>;
  label?: string;
  error?: string | undefined;
  helperText?: string | undefined;
  placeholder?: string;
  requiredIndicator?: boolean;
  preserveSelectionOnReselect?: boolean;
  formatLabel?: (date: Date) => string;
  className?: string;
  buttonClassName?: string;
  disabled?: boolean;
  /** Alto del campo: `md` 40 px (defecto), `sm` 32 px para tablas y filtros (contrato DS §2.5). */
  size?: FieldSize;
  /** Origen del error (§3.2): `blur` anuncia con `role="alert"`; `submit` no lleva `role`. */
  errorOrigin?: FieldErrorOrigin;
}

export function DatePicker({
  id,
  name,
  value,
  onChange,
  onBlur,
  label,
  error,
  helperText,
  placeholder = 'Seleccionar fecha',
  requiredIndicator = false,
  preserveSelectionOnReselect = false,
  formatLabel,
  className,
  buttonClassName,
  disabled = false,
  size = 'md',
  errorOrigin,
}: DatePickerProps) {
  const markTouched = useMarkTouched();
  const [open, setOpen] = React.useState(false);
  const generatedId = React.useId();
  const triggerId = id ?? generatedId;
  const labelId = `${triggerId}-label`;
  const helperId = `${triggerId}-helper`;
  const errorId = `${triggerId}-error`;
  const valueId = `${triggerId}-value`;
  // El nombre es el campo; la fecha elegida va en la descripción, para que no lo reemplace.
  const describedBy = [value ? valueId : null, error ? errorId : helperText ? helperId : null]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cn(fieldContainerClassName, className)}>
      {label && (
        <FieldLabel id={labelId} htmlFor={triggerId} required={requiredIndicator}>
          {label}
        </FieldLabel>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={triggerId}
            name={name}
            disabled={disabled}
            className={cn(
              fieldBoxClassName,
              fieldSizeClassName[size],
              'flex items-center justify-start gap-2 text-left',
              !value && 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
              error && fieldErrorClassName,
              buttonClassName,
            )}
            onBlur={onBlur}
            aria-labelledby={label ? labelId : undefined}
            aria-label={!label && value ? placeholder : undefined}
            aria-describedby={describedBy || undefined}
            {...(error ? { 'aria-invalid': 'true' } : {})}
          >
            <CalendarIcon className="size-4 shrink-0" aria-hidden="true" />
            {value ? (
              <span id={valueId} className="min-w-0 truncate">
                {formatLabel ? formatLabel(value) : format(value, 'dd/MM/yyyy', { locale: es })}
              </span>
            ) : (
              <span className="min-w-0 truncate">{placeholder}</span>
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={label ? `Calendario de ${label.toLowerCase()}` : 'Calendario'}
          className="w-auto p-0"
          align="start"
          sideOffset={6}
        >
          <Calendar
            mode="single"
            required={preserveSelectionOnReselect}
            selected={value}
            // DayPicker no deriva el mes de `selected`: sin esto abría siempre en el mes actual.
            {...(value ? { defaultMonth: value } : {})}
            onSelect={(date: Date | undefined) => {
              markTouched();
              onChange?.(date);
              setOpen(false);
            }}
            autoFocus
          />
        </PopoverContent>
      </Popover>

      {error && (
        <FieldError id={errorId} origin={errorOrigin}>
          {error}
        </FieldError>
      )}
      {helperText && !error && <FieldHint id={helperId}>{helperText}</FieldHint>}
    </div>
  );
}
