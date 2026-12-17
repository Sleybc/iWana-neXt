import * as React from 'react';
import { CircleCheck, CircleX, Clock, Minus, Pencil, ShieldCheck, Undo2 } from 'lucide-react';
import { Badge, type BadgeProps } from './Badge';

/**
 * Estado del servicio técnico de una orden (contrato DS 2026-12-08 §3.29, «API cerrada de las dos
 * piezas», v2.47): un solo mapa `[texto, tono, icono]` y un `Badge` que lo presenta. **El tono
 * nunca va solo: siempre icono y texto.** La clave es un literal de la pieza (no importa
 * `@iwana/shared`). «Regularizado» no es un estado: es el origen del servicio y se pinta aparte
 * (`RegularizedBadge`), al lado de «Activo».
 */
export type ProvisioningStatusKey = 'RESERVED' | 'CERTIFIED' | 'ACTIVE' | 'FAILED' | 'RELEASED';

type ProvisioningStatusTone = 'warning' | 'primary' | 'success' | 'error' | 'neutral';

export interface ProvisioningStatusDisplay {
  label: string;
  tone: ProvisioningStatusTone;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
}

export const PROVISIONING_STATUS_DISPLAY: Readonly<
  Record<ProvisioningStatusKey, ProvisioningStatusDisplay>
> = {
  RESERVED: { label: 'Reservado', tone: 'warning', icon: Clock },
  CERTIFIED: { label: 'Certificado', tone: 'primary', icon: ShieldCheck },
  ACTIVE: { label: 'Activo', tone: 'success', icon: CircleCheck },
  FAILED: { label: 'Cerrada sin certificar', tone: 'error', icon: CircleX },
  RELEASED: { label: 'Liberado', tone: 'neutral', icon: Undo2 },
};

/** Ausencia de servicio: se pasa `status={null}`, no se oculta la insignia. */
export const PROVISIONING_NO_SERVICE_DISPLAY: ProvisioningStatusDisplay = {
  label: 'Sin reserva',
  tone: 'neutral',
  icon: Minus,
};

export interface ProvisioningStatusBadgeProps extends Omit<
  BadgeProps,
  'variant' | 'dataColor' | 'children'
> {
  status: ProvisioningStatusKey | null;
}

/** `md` en la cabecera de «Servicio técnico»; el tamaño estándar en tabla y tarjeta. */
export function ProvisioningStatusBadge({ status, ...props }: ProvisioningStatusBadgeProps) {
  const {
    label,
    tone,
    icon: Icon,
  } = status === null ? PROVISIONING_NO_SERVICE_DISPLAY : PROVISIONING_STATUS_DISPLAY[status];
  return (
    <Badge variant={tone} {...props}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {label}
    </Badge>
  );
}

export type RegularizedBadgeProps = Omit<BadgeProps, 'variant' | 'dataColor' | 'children'>;

/** Origen «Regularizado»: va junto a `ProvisioningStatusBadge status="ACTIVE"`, nunca en su lugar. */
export function RegularizedBadge(props: RegularizedBadgeProps) {
  return (
    <Badge variant="lime" {...props}>
      <Pencil aria-hidden="true" className="size-3.5 shrink-0" />
      Regularizado
    </Badge>
  );
}
