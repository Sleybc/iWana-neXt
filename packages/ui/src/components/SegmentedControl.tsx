// packages/ui/src/components/SegmentedControl.tsx
'use client';

import * as React from 'react';
import { cn } from '../lib/utils';
import { useMarkTouched } from '../lib/touched-fields';

/**
 * Control segmentado del sistema iWana neXt (contrato DS 2026-12-08 §3.9): `radiogroup` con
 * flechas que mueven y seleccionan (también Inicio y Fin), tabulación en un solo ítem y nombre del
 * grupo por `aria-label` o `aria-labelledby` (en un formulario, el del campo, más
 * `aria-describedby` para su ayuda). Con 2 a 5 opciones; más → `Select`. Bajo `sm` se apila
 * (`wrap="stack"`) o queda en una fila desplazable (`wrap="scroll"`, §3.9): ahí la opción elegida se
 * trae a la vista al montar y al cambiar el valor, moviendo solo el desplazamiento del grupo.
 */
export interface SegmentedControlOption {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'onChange' | 'role' | 'children'
> {
  options: readonly SegmentedControlOption[];
  value: string;
  onValueChange: (value: string) => void;
  /** `md` 36 px de ítem (pista 40) · `sm` 28 px (pista 32); 40 px (pista 44) con puntero grueso. */
  size?: 'sm' | 'md';
  /** `pill`: radio `full` en pista e ítems (selectores de la `ChartCard` y densidad del listado). */
  shape?: 'default' | 'pill';
  /** Bajo `sm`: `stack` apila los ítems; `scroll` los deja en una fila con desplazamiento horizontal. */
  wrap?: 'stack' | 'scroll';
  disabled?: boolean;
}

function SegmentedControl({
  options,
  value,
  onValueChange: onValueChangeProp,
  size = 'md',
  shape = 'default',
  wrap = 'stack',
  disabled = false,
  className,
  onKeyDown,
  ...props
}: SegmentedControlProps) {
  const markTouched = useMarkTouched();
  const onValueChange = (next: string) => {
    markTouched();
    onValueChangeProp(next);
  };
  const pill = shape === 'pill';
  const scroll = wrap === 'scroll';
  const enabled = options.filter((option) => !(disabled || option.disabled));
  const selectedEnabled = enabled.some((option) => option.value === value);
  // Sin valor válido, la tabulación entra por el primer ítem operable.
  const tabStop = selectedEnabled ? value : enabled[0]?.value;
  const groupRef = React.useRef<HTMLDivElement>(null);

  // v2.42 §3.9 CA 2: con la fila desplazable, la elegida queda visible. Se mueve `scrollLeft` del grupo
  // y no `scrollIntoView`, que también desplazaría la página.
  React.useEffect(() => {
    const group = groupRef.current;
    if (!scroll || !group || group.scrollWidth <= group.clientWidth) return;
    const checked = group.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
    if (!checked) return;
    const box = group.getBoundingClientRect();
    const item = checked.getBoundingClientRect();
    if (item.left < box.left) group.scrollLeft += item.left - box.left;
    else if (item.right > box.right) group.scrollLeft += item.right - box.right;
  }, [scroll, value]);

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      className={cn(
        'inline-flex bg-iwana-neutral-100 p-0.5 dark:bg-dark-surface-3',
        scroll ? 'max-sm:max-w-full max-sm:overflow-x-auto' : 'max-sm:flex-col',
        pill ? 'rounded-full' : 'rounded-xl',
        className,
      )}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        const keys = ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Home', 'End'];
        if (!keys.includes(event.key) || enabled.length === 0) return;
        const current = enabled.findIndex(
          (option) => option.value === (event.target as HTMLElement).dataset.value,
        );
        if (current < 0) return;
        event.preventDefault();
        const last = enabled.length - 1;
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                ? (current + last) % enabled.length
                : (current + 1) % enabled.length;
        const destination = enabled[next];
        if (!destination) return;
        onValueChange(destination.value);
        Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
          .find((item) => item.dataset.value === destination.value)
          ?.focus();
      }}
      {...props}
    >
      {options.map((option) => {
        const checked = option.value === value;
        const itemDisabled = disabled || option.disabled;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            data-value={option.value}
            disabled={itemDisabled}
            tabIndex={option.value === tabStop ? 0 : -1}
            onClick={() => onValueChange(option.value)}
            onFocus={
              scroll
                ? (event) =>
                    event.currentTarget.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
                : undefined
            }
            className={cn(
              'inline-flex items-center gap-2 whitespace-nowrap border border-transparent px-3 text-sm font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
              'disabled:cursor-not-allowed disabled:opacity-50',
              size === 'sm' ? 'h-7' : 'h-9',
              'pointer-coarse:h-10',
              scroll && 'shrink-0',
              pill ? 'rounded-full' : 'rounded-lg',
              checked
                ? 'border-iwana-neutral-300 bg-white font-semibold text-iwana-primary shadow-iwana-rest dark:border-iwana-neutral-600 dark:bg-dark-surface-4 dark:text-white'
                : 'text-iwana-neutral-800 hover:text-iwana-primary dark:text-iwana-neutral-300 dark:hover:text-white',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
SegmentedControl.displayName = 'SegmentedControl';

export { SegmentedControl };
