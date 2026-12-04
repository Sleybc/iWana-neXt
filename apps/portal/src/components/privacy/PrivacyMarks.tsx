import { badgeVariants, cn, interactiveFocusClassName } from '@iwana/ui';
import { ShieldAlert, ShieldCheck, ShieldX } from 'lucide-react';
import type { PrivacyMark } from '@iwana/shared';
import { PortalInfoHint } from '@/components/shared/PortalInfoHint';
import { MARK_LABELS } from './privacy-labels';

const MARK_ICONS: Record<PrivacyMark, typeof ShieldCheck> = {
  RECLAMO_EN_TRAMITE: ShieldAlert,
  VICTIMA_FALSEDAD_PERSONAL: ShieldX,
  DATOS_BLOQUEADOS: ShieldCheck,
};

const MARK_DESCRIPTIONS: Record<PrivacyMark, string> = {
  RECLAMO_EN_TRAMITE: 'Hay un reclamo de datos personales en curso.',
  VICTIMA_FALSEDAD_PERSONAL: 'Existe un reporte activo de suplantación.',
  DATOS_BLOQUEADOS: 'Algunos datos están restringidos por un deber de conservación.',
};

export function PrivacyMarks({
  marks = [],
  compact = false,
}: {
  marks?: PrivacyMark[];
  compact?: boolean;
}) {
  if (marks.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Marcas de privacidad">
      {marks.map((mark) => {
        const Icon = MARK_ICONS[mark];
        return (
          <li key={mark}>
            <PortalInfoHint
              label={`Consultar marca: ${MARK_LABELS[mark]}`}
              trigger={
                <button
                  type="button"
                  className={cn(
                    badgeVariants({ variant: 'warning' }),
                    interactiveFocusClassName,
                    'min-h-11 min-w-11 cursor-pointer gap-1.5 text-left',
                    compact && 'justify-center',
                  )}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {!compact && MARK_LABELS[mark]}
                </button>
              }
            >
              <p className="font-semibold">{MARK_LABELS[mark]}</p>
              <p className="mt-1">{MARK_DESCRIPTIONS[mark]}</p>
            </PortalInfoHint>
          </li>
        );
      })}
    </ul>
  );
}
