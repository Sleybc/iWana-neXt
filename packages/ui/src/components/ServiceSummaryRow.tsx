import * as React from 'react';
import { Wifi } from 'lucide-react';
import { cn } from '../lib/utils';
import { interactiveFocusClassName } from '../focus';
import { Money } from './Money';

/**
 * `ServiceSummaryRow` (contrato DS 2026-12-08 §3.32, v2.35 E4d): fila de un servicio contratado en la
 * ficha del suscriptor. Alias (enlace al detalle si hay ruta), «{plan} · {Money} al mes» y el estado
 * (`ContractStatusBadge`) en un `flex-wrap`: el estado cae debajo si falta ancho y nada se corta a
 * 320 px. Solo presenta: el estado, el ciclo y las acciones los resuelve quien la usa.
 * Va dentro de una lista con filete (`divide-y divide-line-subtle`); el archivado atenúa por escalón
 * de token (`neutral-700` / `neutral-400`), nunca con opacidad.
 */
export interface ServiceSummaryRowProps extends Omit<
  React.LiHTMLAttributes<HTMLLIElement>,
  'children'
> {
  alias: string;
  /** Ruta al detalle: con ella el alias es un enlace; sin ella, texto. */
  href?: string | undefined;
  /** Componente de enlace de la app (`next/link`); por defecto `<a>`. */
  linkComponent?: React.ElementType | undefined;
  plan: string;
  /** Tarifa mensual; sin ella no se escribe «al mes». */
  monthlyPrice?: number | undefined;
  /** Normalmente un `ContractStatusBadge`. */
  status: React.ReactNode;
  /** Contrato archivado: texto atenuado por token. */
  archived?: boolean | undefined;
  /** Línea de apoyo (ciclo de facturación, «Pendiente de activar»…). */
  detail?: React.ReactNode;
}

const mutedClassName = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';

export function ServiceSummaryRow({
  alias,
  href,
  linkComponent: LinkComponent = 'a',
  plan,
  monthlyPrice,
  status,
  archived = false,
  detail,
  className,
  ...props
}: ServiceSummaryRowProps) {
  const aliasClassName = cn(
    'text-sm font-medium break-words',
    archived ? mutedClassName : 'text-iwana-primary dark:text-white/90',
  );
  return (
    <li
      className={cn('flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-3', className)}
      {...props}
    >
      <div className="flex min-w-0 flex-1 basis-48 items-start gap-3">
        <Wifi aria-hidden="true" className={cn('mt-0.5 size-5 shrink-0', mutedClassName)} />
        <div className="min-w-0">
          {href ? (
            <LinkComponent
              href={href}
              className={cn(
                'rounded-sm hover:underline',
                aliasClassName,
                interactiveFocusClassName,
              )}
            >
              {alias}
            </LinkComponent>
          ) : (
            <p className={aliasClassName}>{alias}</p>
          )}
          <p className={cn('text-sm', mutedClassName)}>
            {plan}
            {monthlyPrice !== undefined ? (
              <>
                {' · '}
                <Money value={monthlyPrice} /> al mes
              </>
            ) : null}
          </p>
          {detail != null ? <p className={cn('text-sm', mutedClassName)}>{detail}</p> : null}
        </div>
      </div>
      <div className="shrink-0">{status}</div>
    </li>
  );
}
