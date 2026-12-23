'use client';

import { Badge } from '@iwana/ui';
import { CircleCheck } from 'lucide-react';
import { PENDING_LEVEL_META, type PendingRow } from './expediente-overview';

/**
 * Aviso de la cabecera de una tarjeta de «Gestión» (spec MOD05 ficha gestión §4). El nivel sale de
 * las filas de «Pendientes»; sin pendientes que frenen, cuenta lo que falta.
 */
export function SectionStatusBadge({
  rows,
  missing = 0,
  missingLabel,
}: {
  rows: readonly PendingRow[];
  missing?: number;
  /** Texto cuando falta algo; sin él, «Falta 1» / «Faltan N». */
  missingLabel?: string;
}) {
  const level = (['blocks', 'activation'] as const).find((candidate) =>
    rows.some((row) => row.level === candidate),
  );
  if (level) {
    return (
      <Badge variant={PENDING_LEVEL_META[level].variant}>{PENDING_LEVEL_META[level].label}</Badge>
    );
  }
  if (missing > 0) {
    return (
      <Badge variant="neutral">
        {missingLabel ?? (missing === 1 ? 'Falta 1' : `Faltan ${missing}`)}
      </Badge>
    );
  }
  return (
    <span title="Completa" className="inline-flex text-success-700 dark:text-success-400">
      <CircleCheck aria-hidden="true" className="size-4" />
      <span className="sr-only">Completa</span>
    </span>
  );
}
