'use client';

import * as React from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { fieldBoxClassName, fieldErrorClassName } from '../lib/field';
import {
  FieldError,
  FieldLabel,
  fieldContainerClassName,
  type FieldErrorOrigin,
} from '../lib/field-parts';
import { cn } from '../lib/utils';
import { useMarkTouched } from '../lib/touched-fields';
import { usePortalContainer } from '../lib/portal-container';
import { overlayEdgeClassName } from './ModalLayer';

export interface MultiSelectOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
}

export interface MultiSelectProps {
  options: MultiSelectOption[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  label?: string;
  error?: string | undefined;
  disabled?: boolean;
  className?: string;
  /** Origen del error (§3.2). Por defecto `submit` (sin `role`), como era antes. */
  errorOrigin?: FieldErrorOrigin;
}

/**
 * Multi-select combobox del design system iWana neXt.
 * Dropdown filtrable con chips removibles y agrupación por categoría.
 */
export function MultiSelect({
  options,
  value,
  onChange: onChangeProp,
  placeholder = 'Seleccionar...',
  searchPlaceholder = 'Buscar...',
  label,
  error,
  disabled = false,
  className,
  errorOrigin = 'submit',
}: MultiSelectProps) {
  const markTouched = useMarkTouched();
  const onChange = (next: string[]) => {
    markTouched();
    onChangeProp(next);
  };
  const portalContainer = usePortalContainer();
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const searchRef = React.useRef<HTMLInputElement>(null);

  // Ids estables para asociar label, error y trigger (patrón de Select/Input del DS)
  const generatedId = React.useId();
  const triggerId = `${generatedId}-trigger`;
  const labelId = `${generatedId}-label`;
  const errorId = `${generatedId}-error`;

  // Limpiar búsqueda al cerrar
  React.useEffect(() => {
    if (!open) setSearch('');
    else setTimeout(() => searchRef.current?.focus(), 50);
  }, [open]);

  const toggle = (optValue: string) => {
    const next = value.includes(optValue)
      ? value.filter((v) => v !== optValue)
      : [...value, optValue];
    onChange(next);
  };

  const remove = (e: React.MouseEvent, optValue: string) => {
    e.stopPropagation();
    onChange(value.filter((v) => v !== optValue));
  };

  // Filtrar por búsqueda y agrupar
  const filtered = React.useMemo(() => {
    const term = search.toLowerCase().trim();
    const matched = term ? options.filter((o) => o.label.toLowerCase().includes(term)) : options;

    // Agrupar
    const groups: Map<string, MultiSelectOption[]> = new Map();
    for (const opt of matched) {
      const g = opt.group ?? '';
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g)!.push(opt);
    }
    return groups;
  }, [options, search]);

  const selectedLabels = React.useMemo(
    () => value.map((v) => options.find((o) => o.value === v)?.label ?? v).filter(Boolean),
    [value, options],
  );

  const hasOptions = Array.from(filtered.values()).some((g) => g.length > 0);

  return (
    <div className={cn(fieldContainerClassName, className)}>
      {label && (
        <FieldLabel id={labelId} htmlFor={triggerId}>
          {label}
        </FieldLabel>
      )}

      <PopoverPrimitive.Root
        open={open}
        onOpenChange={(v) => {
          if (!disabled) setOpen(v);
        }}
      >
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            id={triggerId}
            role="combobox"
            aria-expanded={open}
            aria-labelledby={label ? labelId : undefined}
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            disabled={disabled}
            className={cn(
              fieldBoxClassName,
              'flex min-h-10 flex-wrap items-center gap-1 py-1 text-left pointer-coarse:min-h-11 pointer-coarse:text-base',
              error && fieldErrorClassName,
            )}
          >
            {/* Chips de seleccionados */}
            {selectedLabels.length > 0 ? (
              selectedLabels.map((lbl, i) => {
                const optValue = value[i];
                if (!optValue) return null;
                return (
                  <span
                    key={optValue}
                    className="inline-flex h-6 items-center gap-1 rounded-full bg-iwana-primary-100 px-2 text-xs font-medium text-iwana-primary dark:bg-iwana-primary-800/50 dark:text-iwana-primary-200"
                  >
                    {lbl}
                    {!disabled && (
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label={`Quitar ${lbl}`}
                        className="rounded-full hover:text-error-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:hover:text-error-400"
                        onClick={(e) => remove(e, optValue)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ')
                            remove(e as unknown as React.MouseEvent, optValue);
                        }}
                      >
                        <X className="size-4" aria-hidden="true" />
                      </span>
                    )}
                  </span>
                );
              })
            ) : (
              <span className="text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {placeholder}
              </span>
            )}

            {/* Ícono de apertura */}
            <ChevronDown
              className={cn(
                'ml-auto size-4 shrink-0 text-iwana-neutral-700 transition-transform duration-150 dark:text-iwana-neutral-400',
                open && 'rotate-180',
              )}
              aria-hidden="true"
            />
          </button>
        </PopoverPrimitive.Trigger>

        <PopoverPrimitive.Portal container={portalContainer}>
          <PopoverPrimitive.Content
            align="start"
            sideOffset={4}
            className={cn(
              overlayEdgeClassName,
              'z-(--z-popover) w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-2xl border bg-white shadow-iwana-overlay outline-none',
              'dark:bg-dark-surface-3',
              'data-[state=open]:animate-in data-[state=closed]:animate-out',
              'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
              'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
              'data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2',
            )}
          >
            {/* Buscador */}
            <div className="flex items-center gap-2 border-b border-line-subtle px-3 py-2">
              <Search
                className="size-4 shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400"
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-sm text-iwana-primary placeholder:text-iwana-neutral-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:text-white/90 dark:placeholder:text-iwana-neutral-400"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Limpiar búsqueda"
                  className="rounded-full text-iwana-neutral-700 hover:text-iwana-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:text-iwana-neutral-400 dark:hover:text-white"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Lista de opciones agrupadas */}
            <div className="max-h-60 overflow-y-auto p-1">
              {!hasOptions && (
                <p className="px-3 py-2 text-center text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Sin resultados.
                </p>
              )}

              {Array.from(filtered.entries()).map(([group, groupOptions]) => {
                if (groupOptions.length === 0) return null;

                return (
                  <div key={group}>
                    {group && (
                      <p className="px-3 pb-1 pt-2 text-xs font-semibold text-iwana-neutral-700 dark:text-iwana-neutral-400">
                        {group}
                      </p>
                    )}
                    {groupOptions.map((opt) => {
                      const selected = value.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          disabled={opt.disabled}
                          onClick={() => toggle(opt.value)}
                          className={cn(
                            'flex min-h-8 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-medium transition-colors pointer-coarse:min-h-11',
                            'text-iwana-neutral-800 hover:bg-iwana-neutral-100 hover:text-iwana-primary dark:text-iwana-neutral-300 dark:hover:bg-dark-surface-4 dark:hover:text-white',
                            selected && 'text-iwana-primary dark:text-white',
                            opt.disabled && 'cursor-not-allowed opacity-50',
                          )}
                        >
                          {/* Checkbox visual */}
                          <span
                            className={cn(
                              'flex size-4 shrink-0 items-center justify-center rounded-sm border',
                              selected
                                ? 'border-iwana-primary bg-iwana-primary text-white dark:border-iwana-primary-500 dark:bg-iwana-primary-500'
                                : 'border-line-control bg-white dark:bg-transparent',
                            )}
                          >
                            {selected && <Check className="size-3" aria-hidden="true" />}
                          </span>
                          <span className="truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            {/* Footer con contador */}
            {value.length > 0 && (
              <div className="flex items-center justify-between border-t border-line-subtle px-3 py-2">
                <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {value.length} seleccionado{value.length !== 1 ? 's' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="rounded-sm text-xs font-medium text-error-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:text-error-400"
                >
                  Limpiar
                </button>
              </div>
            )}
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>

      {error && (
        <FieldError id={errorId} origin={errorOrigin}>
          {error}
        </FieldError>
      )}
    </div>
  );
}
