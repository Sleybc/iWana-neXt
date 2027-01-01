'use client';

import type { ExecutionOrderBlockActor, ExecutionOrderLastBlock as LastBlock } from '@iwana/shared';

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
    <section
      aria-labelledby="eo-last-block-heading"
      className="rounded-2xl border border-line bg-white p-3 dark:bg-dark-surface-2"
    >
      <h3
        id="eo-last-block-heading"
        className="text-sm font-semibold text-iwana-primary dark:text-white/90"
      >
        Último bloqueo
      </h3>
      <dl className="mt-2 space-y-1 text-sm">
        {entries.map(({ term, value }) => (
          <div key={term} className="flex min-w-0 flex-wrap gap-x-2">
            <dt className="shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400">{term}</dt>
            <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-iwana-primary dark:text-white/90">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
