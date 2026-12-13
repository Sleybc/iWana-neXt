'use client';

import * as React from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  type CardProps,
} from './Card';
import { cn } from '../lib/utils';

/**
 * `Panel` (contrato DS 2026-12-08 §3.3, v2.35 E4c): `Card` con título. Compone `Card`, `CardHeader`,
 * `CardTitle`, `CardDescription`, `CardContent` y `CardFooter` y resuelve una vez la región nombrada
 * por el título, el bloque de acciones y el título enfocable por programa. Sin valores visuales
 * nuevos. Sustituye a `ExpedientePanel`, `DashboardPanel`, `RemoteCard` y `TitledSection`.
 */
export interface PanelProps extends Omit<CardProps, 'title' | 'children'> {
  /** Texto del título (`CardTitle`). */
  title: string;
  description?: React.ReactNode;
  /** Bloque a la derecha de la cabecera (`flex-wrap`). */
  actions?: React.ReactNode;
  /** Nivel del encabezado: `2` (defecto) o `3` cuando el panel vive bajo otro título de la pantalla. */
  headingLevel?: 2 | 3;
  /** `true` (defecto): `role="region"` con `aria-labelledby` del título. */
  region?: boolean;
  /** Ref al título: lo vuelve enfocable por código (`tabIndex={-1}`) y la pieza gestiona su contorno. */
  titleRef?: React.Ref<HTMLHeadingElement>;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

const Panel = React.forwardRef<HTMLDivElement, PanelProps>(
  (
    {
      title,
      description,
      actions,
      headingLevel = 2,
      region = true,
      titleRef,
      footer,
      children,
      className,
      ...cardProps
    },
    ref,
  ) => {
    const titleId = React.useId();
    return (
      <Card
        ref={ref}
        {...(region ? { role: 'region', 'aria-labelledby': titleId } : {})}
        className={cn('flex flex-col', className)}
        {...cardProps}
      >
        <CardHeader className="flex-wrap">
          <div className="min-w-0">
            <CardTitle
              as={`h${headingLevel}`}
              id={titleId}
              {...(titleRef ? { ref: titleRef, tabIndex: -1, className: 'outline-none' } : {})}
            >
              {title}
            </CardTitle>
            {description ? <CardDescription>{description}</CardDescription> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </CardHeader>
        <CardContent className="flex-1">{children}</CardContent>
        {footer ? <CardFooter>{footer}</CardFooter> : null}
      </Card>
    );
  },
);
Panel.displayName = 'Panel';

export { Panel };
