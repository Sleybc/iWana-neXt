'use client';

import { forwardRef, useId, type ComponentPropsWithoutRef } from 'react';
import { Card, CardContent, Checkbox } from '@iwana/ui';

type OptionCheckboxCardProps = Omit<
  ComponentPropsWithoutRef<typeof Checkbox>,
  'label' | 'aria-describedby'
> & {
  label: string;
  description?: string | null | undefined;
};

// atajo: composición de Card soft + Checkbox con la descripción fuera de la etiqueta, para que el
// nombre accesible sea solo el rótulo (WCAG 2.5.3); `CheckboxCard` la mete dentro y conserva grises.
// Subir a @iwana/ui cuando el DS defina la casilla con descripción (§3.13).
export const OptionCheckboxCard = forwardRef<HTMLInputElement, OptionCheckboxCardProps>(
  ({ label, description, ...props }, ref) => {
    const descriptionId = useId();

    return (
      <Card variant="soft" density="compact">
        <CardContent>
          <Checkbox
            ref={ref}
            label={label}
            {...(description ? { 'aria-describedby': descriptionId } : {})}
            {...props}
          />
          {description ? (
            <p
              id={descriptionId}
              className="pl-8 text-xs leading-5 text-iwana-neutral-700 dark:text-iwana-neutral-400"
            >
              {description}
            </p>
          ) : null}
        </CardContent>
      </Card>
    );
  },
);
OptionCheckboxCard.displayName = 'OptionCheckboxCard';
