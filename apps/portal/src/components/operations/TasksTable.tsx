// apps/portal/src/components/operations/TasksTable.tsx
// Tabla operativa de la bandeja de tareas — contrato de componente
// docs/specs/2026-09-13-mod11-operaciones-tablas-operativas-contrato-componente.md
// v1.0 (AI-DS-OWNER, congelado): 7 columnas (§7.1) con «Vence» sustituyendo a
// «Creada», un solo pie elegido por el discriminador `pagination.randomAccess`
// (`OperationsTableFooter`, §5), skeleton con forma en carga inicial (§6.5),
// `aria-busy` en refresco, sin strip de conteo (§3.2) y sin panel ni toolbar
// propios (§3.1). Encabezados no ordenables mientras
// `meta.capabilities.sortableFields` esté vacío (§8.1 — prohibido
// `TableSortableHead`). Ola 4: sobre los primitives `Table*` del DS (§3.12).
//
// Gramática de la celda «Vence» (UX spec §7.3): vencida en escala error con
// texto + icono (nunca solo color, nunca lima); hoy en escala de atención;
// mañana/futura neutra; tarea resuelta o cancelada sin señal de vencimiento.
// La comparación temporal se evalúa tras montar (H4 §7.1) para no inducir
// mismatch de hidratación: antes del primer efecto se pinta la fecha neutra.
'use client';

import { useEffect, useState } from 'react';
import { AlarmClock } from 'lucide-react';
import {
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
} from '@iwana/ui';
import { addCivilDays, TaskStatus } from '@iwana/shared';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import {
  dayKeyOf,
  formatCivilDayRange,
  formatInstant,
  TIME_UNAVAILABLE_LABEL,
  todayKey,
} from '@/lib/agenda-time';
import type { OperationalTaskRecord } from '@/lib/api-client';
import { OperationsTableFooter } from './OperationsTableFooter';
import type { OperationsTablePagination } from './operations-table-pagination';
import { getTaskRecipientLabel } from './task-recipient-label';
import {
  formatTaskDateTime,
  getTaskPriorityLabel,
  getTaskStatusLabel,
  getTaskTypeLabel,
  TASK_STATUS_VARIANTS,
} from './operations-labels';

const TASKS_RESOURCE = { singular: 'tarea', plural: 'tareas' } as const;
const TASKS_COLUMN_COUNT = 7;
/** Tope de filas skeleton de la carga inicial (contrato §6.5). */
const SKELETON_ROW_LIMIT = 8;

const TERMINAL_TASK_STATUSES = new Set<TaskStatus>([TaskStatus.RESOLVED, TaskStatus.CANCELLED]);

const SHORT_TIME = { hour: 'numeric', minute: '2-digit', hour12: true } as const;

type DueCellTone = 'neutral' | 'attention' | 'overdue';

interface DueCell {
  text: string;
  tone: DueCellTone;
  withIcon: boolean;
  /** Fecha y hora completas para el texto accesible (UX spec §7.3). */
  fullLabel: string;
}

function buildDueCell(
  task: OperationalTaskRecord,
  now: Date | null,
  timeZone: string | null,
): DueCell {
  if (!task.dueAt) {
    return { text: '—', tone: 'neutral', withIcon: false, fullLabel: '' };
  }
  const due = new Date(task.dueAt);
  if (Number.isNaN(due.getTime())) {
    return { text: '—', tone: 'neutral', withIcon: false, fullLabel: '' };
  }
  // Sin la zona de la empresa no se pinta ni se compara con la hora del navegador.
  if (!timeZone) {
    return { text: TIME_UNAVAILABLE_LABEL, tone: 'neutral', withIcon: false, fullLabel: '' };
  }
  const dueDay = dayKeyOf(due, timeZone);
  const plainDate = formatCivilDayRange(dueDay);
  const fullLabel = formatTaskDateTime(task.dueAt, timeZone);
  // Resuelta o cancelada: la fecha, sin énfasis — ya no ordena trabajo.
  if (TERMINAL_TASK_STATUSES.has(task.status) || !now) {
    return { text: plainDate, tone: 'neutral', withIcon: false, fullLabel };
  }

  // «Hoy» y «Mañana» son los de la empresa, no los del navegador.
  const today = todayKey(timeZone, now);
  if (dueDay < today) {
    return { text: `Vencida · ${plainDate}`, tone: 'overdue', withIcon: true, fullLabel };
  }
  if (dueDay === today) {
    return {
      text: `Hoy · ${formatInstant(due, timeZone, SHORT_TIME)}`,
      tone: 'attention',
      withIcon: false,
      fullLabel,
    };
  }
  if (dueDay === addCivilDays(today, 1)) {
    return {
      text: `Mañana · ${formatInstant(due, timeZone, SHORT_TIME)}`,
      tone: 'neutral',
      withIcon: false,
      fullLabel,
    };
  }
  return { text: plainDate, tone: 'neutral', withIcon: false, fullLabel };
}

const DUE_TONE_CLASS_NAME: Record<DueCellTone, string> = {
  neutral: 'text-iwana-neutral-700 dark:text-iwana-neutral-400',
  attention: 'font-medium text-warning-700 dark:text-warning-400',
  overdue: 'font-medium text-error-700 dark:text-error-400',
};

export interface TasksTableProps {
  tasks: OperationalTaskRecord[];
  total: number;
  isLoading: boolean;
  /** Refresco con datos ya pintados: aria-busy + pie disabled, sin opacity. */
  refreshing?: boolean;
  /** Posición 1-based de las filas visibles (ambos pies la consumen). */
  from: number;
  to: number;
  /** Apertura del detalle (drawer por URL, spec de diseño §4.6). */
  onOpenRow: (task: OperationalTaskRecord) => void;
  /** Fila con el detalle abierto (deep link ?taskId=). */
  activeRowId?: string | null;
  /** Grupo exclusivo: exactamente una variante (contrato §4.1). */
  pagination: OperationsTablePagination;
}

export function TasksTable({
  tasks,
  total,
  isLoading,
  refreshing = false,
  from,
  to,
  onOpenRow,
  activeRowId,
  pagination,
}: TasksTableProps) {
  // Reloj de vencimiento tras montar (H4 §7.1): SSR y primer render pintan la
  // fecha neutra; el énfasis de vencida aparece con el efecto.
  const timeZone = useOptionalCompanyTimeZone();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
  }, []);

  const showPager = !isLoading && total > 0;

  return (
    <div>
      <Table
        caption="Bandeja de tareas operativas"
        wide
        busy={refreshing}
        busyLabel="Actualizando tareas…"
      >
        <TableHeader>
          <TableRow>
            <TableHead>Número</TableHead>
            <TableHead>Título</TableHead>
            <TableHead>Tipo</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead>Prioridad</TableHead>
            <TableHead>Destinatario</TableHead>
            <TableHead>Vence</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading && tasks.length === 0 ? (
            <TableSkeletonRows columns={TASKS_COLUMN_COUNT} rows={SKELETON_ROW_LIMIT} />
          ) : null}

          {!isLoading &&
            tasks.map((task) => {
              const dueCell = buildDueCell(task, now, timeZone);
              return (
                <TableRow key={task.id} selected={activeRowId === task.id}>
                  <TableCell>
                    <span className="font-mono text-xs">{task.taskNumber}</span>
                  </TableCell>
                  <TableCell>
                    <Button type="button" variant="link" onClick={() => onOpenRow(task)}>
                      {task.title}
                    </Button>
                  </TableCell>
                  <TableCell>{getTaskTypeLabel(task.type)}</TableCell>
                  <TableCell>
                    <Badge variant={TASK_STATUS_VARIANTS[task.status]}>
                      {getTaskStatusLabel(task.status)}
                    </Badge>
                  </TableCell>
                  <TableCell>{getTaskPriorityLabel(task.priority)}</TableCell>
                  <TableCell>{getTaskRecipientLabel(task)}</TableCell>
                  <TableCell {...(dueCell.fullLabel ? { title: dueCell.fullLabel } : {})}>
                    <span
                      className={`inline-flex items-center gap-1 font-mono text-xs ${DUE_TONE_CLASS_NAME[dueCell.tone]}`}
                    >
                      {dueCell.withIcon ? (
                        <AlarmClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : null}
                      {dueCell.text}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
        </TableBody>
      </Table>

      {/* Un solo pie: el discriminador `pagination.randomAccess` (contrato §5.2). */}
      {showPager ? (
        <OperationsTableFooter
          pagination={pagination}
          resource={TASKS_RESOURCE}
          from={from}
          to={to}
          total={total}
          refreshing={refreshing}
        />
      ) : null}
    </div>
  );
}
