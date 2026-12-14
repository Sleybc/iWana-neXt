import { Badge, Button } from '@iwana/ui';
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
                <Button size="lg" type="button" variant="bare">
                  <Badge variant="warning" size="md">
                    <Icon aria-hidden="true" />
                    {!compact && MARK_LABELS[mark]}
                  </Badge>
                </Button>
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
