'use client';

import type { ReactNode } from 'react';

import { Button, Card, CardContent } from '@iwana/ui';

/**
 * Piezas de composición de las pantallas de Compras que el DS aún no tiene:
 * encabezado de sección con acciones y pie fijo de resumen (con acción principal).
 * Solo componen primitives del DS, sin receta propia. // atajo: se suben a `@iwana/ui`
 * cuando ds-owner las acepte (ver [BLOQUEO-DS] del informe de la ola 5).
 */

interface PurchaseSectionHeaderProps {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}

export function PurchaseSectionHeader({
  eyebrow,
  title,
  description,
  actions,
}: PurchaseSectionHeaderProps) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        {eyebrow ? <p className="portal-eyebrow">{eyebrow}</p> : null}
        <h3 className="text-base font-semibold text-iwana-primary dark:text-white/90">{title}</h3>
        {description ? (
          <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {description}
          </p>
        ) : null}
      </div>
      {actions}
    </div>
  );
}

interface PurchaseSummaryFooterProps {
  title?: string;
  summary: string;
  secondaryAction?: ReactNode;
  primaryLabel: string;
  primaryLoadingLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  onPrimaryClick: () => void;
}

export function PurchaseSummaryFooter({
  title = 'Resumen previo al envío',
  summary,
  secondaryAction,
  primaryLabel,
  primaryLoadingLabel,
  loading = false,
  disabled = false,
  onPrimaryClick,
}: PurchaseSummaryFooterProps) {
  return (
    <Card variant="soft" density="compact" className="sticky bottom-0 z-(--z-sticky)">
      <CardContent className="space-y-3">
        <div className="text-sm">
          <p className="font-medium text-iwana-primary dark:text-white/90">{title}</p>
          <p className="mt-1 tabular-nums text-iwana-neutral-800 dark:text-iwana-neutral-300">
            {summary}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {secondaryAction}
          <Button
            type="button"
            loading={loading}
            disabled={disabled || loading}
            onClick={onPrimaryClick}
          >
            {loading && primaryLoadingLabel ? primaryLoadingLabel : primaryLabel}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function PurchaseStepIndicator({
  currentStep,
  totalSteps = 2,
}: {
  currentStep: number;
  totalSteps?: number;
}) {
  return (
    <Card variant="soft" density="compact">
      <CardContent>
        <p className="text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
          Paso {currentStep} de {totalSteps}
        </p>
      </CardContent>
    </Card>
  );
}

interface PurchaseCaptureFooterProps {
  summary: string;
  reviewLabel?: string;
  disabled?: boolean;
  onReview: () => void;
}

export function PurchaseCaptureFooter({
  summary,
  reviewLabel = 'Revisar selección',
  disabled = false,
  onReview,
}: PurchaseCaptureFooterProps) {
  return (
    <Card variant="soft" density="compact" className="sticky bottom-0 z-(--z-sticky)">
      <CardContent className="flex items-center justify-between gap-3">
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">{summary}</p>
        <Button type="button" disabled={disabled} onClick={onReview}>
          {reviewLabel}
        </Button>
      </CardContent>
    </Card>
  );
}
