'use client';

import type { SupplierSummaryRecord } from '@/lib/api-client';
import { Alert, AlertDescription, AlertTitle, Panel, SkeletonBlock } from '@iwana/ui';
import { getPartyStatusLabel } from './inventory-labels';

interface SupplierSummaryCardProps {
  summary: SupplierSummaryRecord | null;
  isLoading?: boolean;
  error?: string | null;
}

export function SupplierSummaryCard({ summary, isLoading, error }: SupplierSummaryCardProps) {
  if (isLoading) {
    return <SkeletonBlock className="h-32 rounded-2xl" />;
  }

  if (error) {
    return (
      <Alert variant="error">
        <AlertTitle>No fue posible cargar el proveedor</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }

  // Sin ficha: no mostrar empty ruidoso; el preview solo aparece tras seleccionar proveedor.
  if (!summary) {
    return null;
  }

  if (summary.privacyRestricted) {
    return (
      <Panel title={summary.displayName} description="Resumen de la ficha del proveedor.">
        <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          La información de este proveedor está bloqueada. Estado:{' '}
          {getPartyStatusLabel(summary.status)}.
        </p>
      </Panel>
    );
  }

  return (
    <Panel title={summary.displayName} description="Resumen de la ficha del proveedor.">
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Contacto principal
          </dt>
          <dd className="mt-1 text-iwana-primary dark:text-white/90">
            {summary.primaryContact ?? 'Sin contacto'}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Teléfono
          </dt>
          <dd className="mt-1 text-iwana-primary dark:text-white/90">
            {summary.phone ?? 'Sin teléfono'}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Correo
          </dt>
          <dd className="mt-1 text-iwana-primary dark:text-white/90">
            {summary.email ?? 'Sin correo'}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Ciudad
          </dt>
          <dd className="mt-1 text-iwana-primary dark:text-white/90">
            {summary.city ?? 'Sin ciudad'}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Estado
          </dt>
          <dd className="mt-1 text-iwana-primary dark:text-white/90">
            {getPartyStatusLabel(summary.status)}
          </dd>
        </div>
      </dl>
    </Panel>
  );
}
