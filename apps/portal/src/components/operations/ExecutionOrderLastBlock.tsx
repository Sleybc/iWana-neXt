'use client';

import type { ExecutionOrderBlockActor, ExecutionOrderLastBlock as LastBlock } from '@iwana/shared';
import { Card, CardContent, DescriptionItem, DescriptionList } from '@iwana/ui';

import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import {
  EXECUTION_ORDER_BLOCK_REASONS,
  EXECUTION_ORDER_BLOCK_RESOLUTIONS,
} from './execution-order-command-copy';
import { formatTaskDateTime } from './operations-labels';

// Último bloqueo de la orden (spec 2027-01-01 §3 B, CA-15). Solo lectura: si la
// orden sigue bloqueada lo dice `status`, nunca `resolution === null`, que
// también es nula en una anulada mientras estaba bloqueada.

/** Los códigos son nulos en registros anteriores a la lista cerrada. */
function labelOf(
  options: ReadonlyArray<{ value: string; label: string }>,
  code: string | null,
  fallback: string,
): string {
  return options.find((option) => option.value === code)?.label ?? fallback;
}

export function ExecutionOrderLastBlock({ block }: { block: LastBlock }) {
  const timeZone = useOptionalCompanyTimeZone();
  const who = (person: ExecutionOrderBlockActor | null) =>
    person?.displayLabel?.trim() || 'Sin nombre disponible';
  const when = (at: string, person: ExecutionOrderBlockActor | null) =>
    `${formatTaskDateTime(at, timeZone)} · ${who(person)}`;
  const { resolution } = block;

  const entries: Array<{ term: string; value: string }> = [
    {
      term: 'Motivo',
      value: labelOf(EXECUTION_ORDER_BLOCK_REASONS, block.reasonCode, 'Sin motivo registrado'),
    },
    ...(block.note ? [{ term: 'Nota', value: block.note }] : []),
    { term: 'Bloqueada', value: when(block.blockedAt, block.blockedBy) },
    ...(resolution
      ? [
          {
            term: 'Solución',
            value: labelOf(
              EXECUTION_ORDER_BLOCK_RESOLUTIONS,
              resolution.resolutionCode,
              'Sin solución registrada',
            ),
          },
          ...(resolution.note ? [{ term: 'Nota de la solución', value: resolution.note }] : []),
          { term: 'Desbloqueada', value: when(resolution.resolvedAt, resolution.resolvedBy) },
        ]
      : []),
  ];

  return (
    <section aria-labelledby="eo-last-block-heading">
      <Card density="compact" className="@container">
        <CardContent>
          <h3
            id="eo-last-block-heading"
            className="mb-2 text-sm font-semibold text-iwana-primary dark:text-white/90"
          >
            Último bloqueo
          </h3>
          <DescriptionList className="gap-x-4 gap-y-2">
            {entries.map(({ term, value }) => (
              <DescriptionItem
                key={term}
                label={term}
                wide={term === 'Nota' || term === 'Nota de la solución'}
                className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]"
              >
                {value}
              </DescriptionItem>
            ))}
          </DescriptionList>
        </CardContent>
      </Card>
    </section>
  );
}
