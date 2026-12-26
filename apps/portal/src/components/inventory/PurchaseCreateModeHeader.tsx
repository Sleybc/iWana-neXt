'use client';

import { Badge, Button } from '@iwana/ui';
import { useCreateModeTitleFocus } from './use-create-mode-focus';

interface PurchaseCreateModeHeaderProps {
  draftLineCount: number;
  onBack: () => void;
  eyebrow?: string;
  title?: string;
  description?: string;
}

export function PurchaseCreateModeHeader({
  draftLineCount,
  onBack,
  eyebrow = 'Creación',
  title = 'Nueva solicitud de compra',
  description = 'Arma la solicitud sin salir del flujo de creación.',
}: PurchaseCreateModeHeaderProps) {
  const { headerRef, titleRef } = useCreateModeTitleFocus();

  return (
    <div
      ref={headerRef}
      className="flex scroll-mt-24 flex-col gap-3 border-b border-line pb-4 md:flex-row md:items-start md:justify-between"
    >
      <div className="min-w-0">
        <p className="portal-eyebrow">{eyebrow}</p>
        <h1
          ref={titleRef}
          tabIndex={-1}
          className="mt-1 text-lg font-semibold text-iwana-primary outline-none dark:text-white/90"
        >
          {title}
        </h1>
        <p className="mt-1 text-sm leading-6 text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {description}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="info">
          {draftLineCount} línea{draftLineCount === 1 ? '' : 's'}
        </Badge>
        <Button type="button" variant="secondary" onClick={onBack}>
          Volver al listado
        </Button>
      </div>
    </div>
  );
}
