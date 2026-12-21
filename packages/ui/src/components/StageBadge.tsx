import * as React from 'react';
import {
  CalendarDays,
  CircleCheck,
  CircleDashed,
  CircleX,
  Plus,
  Receipt,
  Signal,
  User,
} from 'lucide-react';
import { ExpedienteStatus } from '@iwana/shared';
import { Badge, type BadgeProps } from './Badge';

/**
 * Etapa de una oportunidad (contrato DS 2026-12-08 §3.24 «Etapa y tono», v2.53): un solo mapa
 * `[texto, tono, icono]` de las ocho etapas y un `Badge` que lo presenta. **El tono nunca va solo:
 * siempre icono y texto**; las cuatro etapas de venta comparten tono y se distinguen por icono y
 * texto. El grupo de pestaña (Abiertas, En instalación, Cerradas) no se repite aquí: lo da
 * `resolveExpedienteViewForStatus` de `@iwana/shared`. Solo presenta: no decide transiciones.
 */
type StageTone = 'primary' | 'lime' | 'success' | 'neutral';

export interface StageDisplay {
  label: string;
  tone: StageTone;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;
}

export const STAGE_DISPLAY: Readonly<Record<ExpedienteStatus, StageDisplay>> = {
  [ExpedienteStatus.NUEVO_POTENCIAL]: { label: 'Nuevo', tone: 'primary', icon: Plus },
  [ExpedienteStatus.PRECALIFICADO]: { label: 'Precalificado', tone: 'primary', icon: User },
  [ExpedienteStatus.VALIDANDO_COBERTURA]: {
    label: 'Validando cobertura',
    tone: 'primary',
    icon: Signal,
  },
  [ExpedienteStatus.EN_COTIZACION]: { label: 'En cotización', tone: 'primary', icon: Receipt },
  [ExpedienteStatus.LISTO_PARA_INSTALACION]: {
    label: 'Listo para instalación',
    tone: 'lime',
    icon: CircleCheck,
  },
  [ExpedienteStatus.INSTALACION_AGENDADA]: {
    label: 'Instalación agendada',
    tone: 'lime',
    icon: CalendarDays,
  },
  [ExpedienteStatus.CLIENTE_ACTIVO]: { label: 'Activo', tone: 'success', icon: CircleCheck },
  [ExpedienteStatus.DESCARTADO]: { label: 'Descartado', tone: 'neutral', icon: CircleX },
};

/** Etapa que el sistema no reconoce: nunca el valor técnico (spec CRM 2026-05-11 §9.3). */
export const STAGE_UNKNOWN_DISPLAY: StageDisplay = {
  label: 'Sin etapa',
  tone: 'neutral',
  icon: CircleDashed,
};

export function getStageDisplay(status: string | null | undefined): StageDisplay {
  return (status ? STAGE_DISPLAY[status as ExpedienteStatus] : undefined) ?? STAGE_UNKNOWN_DISPLAY;
}

export interface StageBadgeProps extends Omit<BadgeProps, 'variant' | 'dataColor' | 'children'> {
  /** Valor de `ExpedienteStatus`; cualquier otro valor se muestra como «Sin etapa». */
  status: string | null | undefined;
}

/** `md` en la cabecera de la ficha; el tamaño estándar en tabla y tarjeta. */
export function StageBadge({ status, ...props }: StageBadgeProps) {
  const { label, tone, icon: Icon } = getStageDisplay(status);
  return (
    <Badge variant={tone} {...props}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {label}
    </Badge>
  );
}
