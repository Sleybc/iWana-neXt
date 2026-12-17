import {
  CalendarClock,
  CircleCheck,
  CircleX,
  CirclePause,
  Clock,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@iwana/ui';
import { deriveValidity, type ValidityState } from '@/components/commercial/commercial-validity';

/** Mapa único `[tono, icono]` de la vigencia (contrato DS §3.40 «Ola 3»); el texto sale de `deriveValidity`. */
const VALIDITY_STYLE: Record<
  ValidityState,
  readonly [variant: 'neutral' | 'error' | 'primary' | 'warning' | 'success', Icon: LucideIcon]
> = {
  inactive: ['neutral', CirclePause],
  expired: ['error', CircleX],
  scheduled: ['primary', CalendarClock],
  expiring: ['warning', Clock],
  valid: ['success', CircleCheck],
};

interface ValidityBadgeProps {
  isActive: boolean;
  validFrom: string;
  validTo: string | null;
  /** Zona de la empresa; `null` mientras carga o si falló (el apoyo dice «Fecha no disponible»). */
  timeZone: string | null;
  /** Promoción (femenino); el combo es masculino. */
  feminine?: boolean;
  now?: Date;
}

/** Insignia de vigencia con su texto de apoyo debajo; el color nunca va solo. */
export function ValidityBadge({
  isActive,
  validFrom,
  validTo,
  timeZone,
  feminine = false,
  now,
}: ValidityBadgeProps) {
  const { state, label, support } = deriveValidity({
    isActive,
    validFrom,
    validTo,
    timeZone,
    feminine,
    ...(now ? { now } : {}),
  });
  const [variant, Icon] = VALIDITY_STYLE[state];

  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant={variant}>
        <Icon className="size-3" aria-hidden="true" />
        {label}
      </Badge>
      {support ? (
        <span className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {support}
        </span>
      ) : null}
    </div>
  );
}
