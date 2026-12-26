'use client';

import { Badge, Button } from '@iwana/ui';
import { useCreateModeTitleFocus } from './use-create-mode-focus';

interface StockIssueCreateModeHeaderProps {
  draftLineCount: number;
  eyebrow?: string;
  title?: string;
  description?: string;
  statusLabel?: string;
  referenceLabel?: string;
  onBack: () => void;
}

export function StockIssueCreateModeHeader({
  draftLineCount,
  eyebrow = 'Creación',
  title = 'Nueva salida',
  description = 'Arma la salida sin salir del flujo de creación.',
  statusLabel,
  referenceLabel,
  onBack,
}: StockIssueCreateModeHeaderProps) {
  const { headerRef, titleRef } = useCreateModeTitleFocus();

  return (
    <div
      ref={headerRef}
      className="flex scroll-mt-24 flex-col gap-3 border-b border-line pb-4 md:flex-row md:items-start md:justify-between"
    >
      <div className="min-w-0">
        <p className="portal-eyebrow">{eyebrow}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1
            ref={titleRef}
            tabIndex={-1}
            className="text-lg font-semibold text-iwana-primary outline-none dark:text-white/90"
          >
            {title}
          </h1>
          {referenceLabel ? (
            <span className="font-mono text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {referenceLabel}
            </span>
          ) : null}
          {statusLabel ? <Badge variant="info">{statusLabel}</Badge> : null}
        </div>
        <p className="mt-1 text-sm leading-6 text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {description}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="neutral">
          {draftLineCount} línea{draftLineCount === 1 ? '' : 's'}
        </Badge>
        <Button type="button" variant="secondary" onClick={onBack}>
          Volver al listado
        </Button>
      </div>
    </div>
  );
}
