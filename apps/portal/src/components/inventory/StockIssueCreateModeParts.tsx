'use client';

import type { ReactNode } from 'react';
import { Button, Card, CardContent, CardDescription, CardTitle, cn } from '@iwana/ui';

// atajo: composición de transición del flujo «Salidas» en modo crear; se retira cuando ese flujo
// pase a `FormPage`/`FormActionBar` (ola 6b). Sin variante del DS para un encabezado de sección
// sin icono (eyebrow, título, descripción y acciones): caso para ds-owner.

interface StockIssueSectionHeaderProps {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}

export function StockIssueSectionHeader({
  eyebrow,
  title,
  description,
  actions,
}: StockIssueSectionHeaderProps) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
      <div className="min-w-0">
        {eyebrow && <p className="portal-eyebrow">{eyebrow}</p>}
        <CardTitle as="h2" className={cn(eyebrow && 'mt-1')}>
          {title}
        </CardTitle>
        {description && <CardDescription className="leading-6">{description}</CardDescription>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Pie fijo de los flujos en modo crear: queda sobre el contenido que se desplaza. */
function StickyFooter({ children }: { children: ReactNode }) {
  return (
    <Card density="compact" className="sticky bottom-0 z-(--z-sticky)">
      <CardContent className="py-3">{children}</CardContent>
    </Card>
  );
}

interface CreateModeSummaryFooterProps {
  title?: string;
  summary: string;
  secondaryAction?: ReactNode;
  primaryLabel: string;
  primaryLoadingLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  onPrimaryClick: () => void;
}

export function CreateModeSummaryFooter({
  title = 'Resumen previo al envío',
  summary,
  secondaryAction,
  primaryLabel,
  primaryLoadingLabel,
  loading = false,
  disabled = false,
  onPrimaryClick,
}: CreateModeSummaryFooterProps) {
  return (
    <StickyFooter>
      <div className="text-sm">
        <p className="font-medium text-iwana-primary dark:text-white/90">{title}</p>
        <p className="mt-1 tabular-nums text-iwana-neutral-800 dark:text-iwana-neutral-300">
          {summary}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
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
      </div>
    </StickyFooter>
  );
}

interface CreateModeMobileStepIndicatorProps {
  currentStep: number;
  totalSteps?: number;
}

export function CreateModeMobileStepIndicator({
  currentStep,
  totalSteps = 2,
}: CreateModeMobileStepIndicatorProps) {
  return (
    <Card variant="soft" density="compact">
      <CardContent className="py-3 text-sm font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
        Paso {currentStep} de {totalSteps}
      </CardContent>
    </Card>
  );
}

interface CreateModeMobileCaptureFooterProps {
  summary: string;
  reviewLabel?: string;
  disabled?: boolean;
  onReview: () => void;
}

export function CreateModeMobileCaptureFooter({
  summary,
  reviewLabel = 'Revisar selección',
  disabled = false,
  onReview,
}: CreateModeMobileCaptureFooterProps) {
  return (
    <StickyFooter>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">{summary}</p>
        <Button type="button" disabled={disabled} onClick={onReview}>
          {reviewLabel}
        </Button>
      </div>
    </StickyFooter>
  );
}
