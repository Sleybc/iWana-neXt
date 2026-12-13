'use client';

import { Alert, AlertTitle, Button, Select } from '@iwana/ui';
import type { BillingCycleOption } from '@/lib/api-client';
import { CUTOFF_LABEL, formatBillingDate } from './billing-cycle-ui';

interface BillingCycleFieldProps {
  cycles: BillingCycleOption[];
  value: string;
  onChange: (value: string) => void;
  loading?: boolean;
  catalogError?: boolean;
  onRetry?: (() => void) | undefined;
  disabled?: boolean | undefined;
  allowUnassigned?: boolean | undefined;
  error?: string | undefined;
  helperText?: string | undefined;
  showNextCutoff?: boolean | undefined;
  placeholder?: string | undefined;
  id?: string | undefined;
}

export function BillingCycleField({
  cycles,
  value,
  onChange,
  loading = false,
  catalogError = false,
  onRetry,
  disabled = false,
  allowUnassigned = true,
  error,
  helperText,
  showNextCutoff = false,
  placeholder,
  id = 'billing-cycle-day',
}: BillingCycleFieldProps) {
  const selected = cycles.find((cycle) => String(cycle.cycleDay) === value);

  return (
    <div className="space-y-2">
      <Select
        id={id}
        label="Ciclo de facturación"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled || loading || catalogError || cycles.length === 0}
        {...(error !== undefined ? { error } : {})}
        {...(helperText !== undefined ? { helperText } : {})}
        placeholder={placeholder ?? (loading ? 'Cargando ciclos…' : 'Sin asignar')}
      >
        {allowUnassigned ? <option value="">Sin asignar</option> : null}
        {cycles.map((cycle) => (
          <option key={cycle.cycleDay} value={String(cycle.cycleDay)}>
            Día {cycle.cycleDay}
          </option>
        ))}
      </Select>

      {loading ? (
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400" role="status">
          Cargando ciclos de facturación…
        </p>
      ) : null}

      {catalogError ? (
        <Alert
          variant="error"
          action={
            onRetry ? (
              <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
                Reintentar
              </Button>
            ) : undefined
          }
        >
          <AlertTitle>No pudimos cargar los ciclos de facturación</AlertTitle>
        </Alert>
      ) : null}

      {!loading && !catalogError && cycles.length === 0 ? (
        <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400" role="status">
          No hay ciclos de facturación disponibles.
        </p>
      ) : null}

      {showNextCutoff && selected ? (
        <p
          className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300"
          aria-live="polite"
        >
          {CUTOFF_LABEL}: {formatBillingDate(selected.nextCutoffDate)}
        </p>
      ) : null}
    </div>
  );
}
