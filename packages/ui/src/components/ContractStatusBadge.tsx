import * as React from 'react';
import { Box, CircleCheck, CirclePause, CircleX, Pencil } from 'lucide-react';
import { Badge, type BadgeProps } from './Badge';

/**
 * Estado de un contrato (contrato DS 2026-12-08 §3.32, «Estados del contrato», v2.35 E4d): un solo
 * mapa `[texto, tono, icono]` y un `Badge` que lo presenta. **El tono nunca va solo: siempre icono y
 * texto.** Borrador y Archivado comparten tono neutro y se distinguen por icono y texto. Solo
 * presenta: no decide nada de facturación ni de acciones por estado.
 *
 * El mapa vive en `@iwana/ui` (no en `@iwana/shared`): E4d lo permite en cualquiera de los dos y
 * el icono es de presentación.
 */
export type ContractStatusKey = 'DRAFT' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED' | 'ARCHIVED';

type ContractStatusTone = 'neutral' | 'success' | 'warning' | 'error';

export interface ContractStatusDisplay {
  /** «Terminado», nunca «Cancelado». */
  label: string;
  tone: ContractStatusTone;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
}

export const CONTRACT_STATUS_DISPLAY: Readonly<Record<ContractStatusKey, ContractStatusDisplay>> = {
  DRAFT: { label: 'Borrador', tone: 'neutral', icon: Pencil },
  ACTIVE: { label: 'Activo', tone: 'success', icon: CircleCheck },
  SUSPENDED: { label: 'Suspendido', tone: 'warning', icon: CirclePause },
  TERMINATED: { label: 'Terminado', tone: 'error', icon: CircleX },
  // Icono provisional: falta `archive` (riesgo 171 del contrato).
  ARCHIVED: { label: 'Archivado', tone: 'neutral', icon: Box },
};

export interface ContractStatusBadgeProps extends Omit<
  BadgeProps,
  'variant' | 'dataColor' | 'children'
> {
  status: ContractStatusKey;
}

/** `md` en la cabecera del detalle; el tamaño estándar en tabla, tarjeta, ficha y «Datos del contrato». */
export function ContractStatusBadge({ status, ...props }: ContractStatusBadgeProps) {
  const { label, tone, icon: Icon } = CONTRACT_STATUS_DISPLAY[status];
  return (
    <Badge variant={tone} {...props}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {label}
    </Badge>
  );
}
