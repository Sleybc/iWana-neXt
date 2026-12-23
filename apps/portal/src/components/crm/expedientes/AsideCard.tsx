'use client';

import type { ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@iwana/ui';
import type { LucideIcon } from 'lucide-react';
import type { ExpedienteSectionTarget } from './expediente-overview';

/** Tarjeta de la tercera columna de «Gestión»: la misma cabecera que las de datos, sin edición. */
export function AsideCard({
  section,
  title,
  icon: Icon,
  status,
  children,
}: {
  /** Destino de los enlaces de «Pendientes». */
  section: ExpedienteSectionTarget;
  title: string;
  icon: LucideIcon;
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div data-expediente-section={section} className="scroll-mt-24">
      <Card density="compact">
        <CardHeader className="items-center gap-3">
          <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-xl bg-iwana-secondary-100 text-iwana-secondary-700 dark:bg-iwana-secondary-900/30 dark:text-iwana-secondary-300"
          >
            <Icon className="size-4" />
          </span>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <CardTitle as="h2">{title}</CardTitle>
            {status}
          </div>
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
    </div>
  );
}
