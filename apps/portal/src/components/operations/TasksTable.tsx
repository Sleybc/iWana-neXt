// apps/portal/src/components/operations/TasksTable.tsx
// Tabla operativa de la bandeja de tareas — contrato de componente
// docs/specs/2026-09-13-mod11-operaciones-tablas-operativas-contrato-componente.md
// v1.0 (AI-DS-OWNER, congelado), enmendado por la spec 2027-01-01 de la bandeja
// (§4-§5: 6 columnas desde `md`, tarjetas `DataList` por debajo), un solo pie elegido por el discriminador `pagination.randomAccess`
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
  Button,
  DataList,
  DataListItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
} from '@iwana/ui';
import { useOptionalCompanyTimeZone } from '@/components/shared/company-zone';
import type { OperationalTaskRecord } from '@/lib/api-client';
import { OperationsTableFooter } from './OperationsTableFooter';
import type { OperationsTablePagination } from './operations-table-pagination';
import { getTaskRecipientLabel } from './task-recipient-label';
import { getTaskTypeLabel, TASK_RECIPIENT_TYPE_LABELS } from './operations-labels';
import { TaskPriorityText, TaskStatusBadge } from './TaskBadges';
import { isTerminalTaskStatus } from './task-detail-actions';
import { buildTaskDue, type TaskDueTone } from './task-due';

const TASKS_RESOURCE = { singular: 'tarea', plural: 'tareas' } as const;
const TASKS_COLUMN_COUNT = 6;
/**
 * Con la tabla a menos de 1000 px, Prioridad (3.ª) y Destinatario (5.ª) se ocultan y reaparecen
 * bajo Estado y Tarea; `display: none` evita que se lean dos veces.
 */
const NARROW_TABLE_CLASS_NAME =
  'max-md:hidden @max-[62.5rem]:[&_tr>*:nth-child(3)]:hidden @max-[62.5rem]:[&_tr>*:nth-child(5)]:hidden';
/** Con la tabla ancha, un nombre de unos 20 caracteres cabe en una línea. */
const PERSON_CLASS_NAME = 'block min-w-24 @min-[62.5rem]:min-w-40';
const MUTED_TEXT_CLASS_NAME = 'block text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400';
/** Tope de filas skeleton de la carga inicial (contrato §6.5). */
const SKELETON_ROW_LIMIT = 8;
/** `row-link` del contrato DS §3.12: el nombre de la fila en las bandejas de Operaciones. */
export const ROW_LINK_CLASS_NAME =
  'text-sm font-semibold text-iwana-primary underline-offset-4 group-hover/row:underline hover:underline dark:text-white/90';

const DUE_TONE_CLASS_NAME: Record<TaskDueTone, string> = {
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
  const showRows = !isLoading && tasks.length > 0;

  return (
    <div>
      <div className="@container">
        <Table
          caption="Tareas"
          className={NARROW_TABLE_CLASS_NAME}
          busy={refreshing}
          busyLabel="Actualizando tareas…"
        >
          <TableHeader>
            <TableRow>
              <TableHead className="w-full">Tarea</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Prioridad</TableHead>
              <TableHead>Responsable</TableHead>
              <TableHead>Destinatario</TableHead>
              <TableHead>Vence</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && tasks.length === 0 ? (
              <TableSkeletonRows columns={TASKS_COLUMN_COUNT} rows={SKELETON_ROW_LIMIT} />
            ) : null}

            {showRows
              ? tasks.map((task) => (
                  // La fila entera abre el detalle; el título sigue siendo el control de teclado y
                  // recibe el foco para devolvérselo al cerrar.
                  <TableRow
                    key={task.id}
                    selected={activeRowId === task.id}
                    inactive={isTerminalTaskStatus(task.status)}
                    onActivate={() => {
                      document.getElementById(`task-row-${task.id}`)?.focus();
                      onOpenRow(task);
                    }}
                  >
                    <TableCell className="py-2">
                      <div className="min-w-44">
                        <TaskTitle id={`task-row-${task.id}`} task={task} onOpenRow={onOpenRow} />
                        <TaskReference task={task} />
                        <span className="mt-1 hidden @max-[62.5rem]:block">
                          <span className={MUTED_TEXT_CLASS_NAME}>
                            <span className="sr-only">Destinatario: </span>
                            <RecipientInline task={task} />
                          </span>
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <TaskStatusBadge status={task.status} />
                      <span className="mt-1 hidden text-xs @max-[62.5rem]:block">
                        <span className="sr-only">Prioridad: </span>
                        <TaskPriorityText priority={task.priority} />
                      </span>
                    </TableCell>
                    <TableCell>
                      <TaskPriorityText priority={task.priority} />
                    </TableCell>
                    <TableCell className="wrap-anywhere">
                      <span className={PERSON_CLASS_NAME}>{responsibleName(task)}</span>
                    </TableCell>
                    <TableCell className="wrap-anywhere">
                      <span className={PERSON_CLASS_NAME}>
                        <RecipientValue task={task} />
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <DueValue task={task} now={now} timeZone={timeZone} />
                    </TableCell>
                  </TableRow>
                ))
              : null}
          </TableBody>
        </Table>
      </div>

      <DataList
        label="Tareas"
        loading={isLoading && tasks.length === 0}
        loadingLabel="Cargando tareas…"
      >
        {showRows
          ? tasks.map((task) => (
              <DataListItem
                key={task.id}
                selected={activeRowId === task.id}
                onActivate={() => {
                  document.getElementById(`task-card-${task.id}`)?.focus();
                  onOpenRow(task);
                }}
                title={<TaskTitle id={`task-card-${task.id}`} task={task} onOpenRow={onOpenRow} />}
                subtitle={<TaskReference task={task} />}
                meta={
                  <>
                    <TaskStatusBadge status={task.status} />
                    <TaskPriorityText priority={task.priority} />
                  </>
                }
                fields={[
                  { label: 'Responsable', value: responsibleName(task) },
                  { label: 'Destinatario', value: <RecipientValue task={task} /> },
                  {
                    label: 'Vence',
                    value: <DueValue task={task} now={now} timeZone={timeZone} />,
                  },
                ]}
              />
            ))
          : null}
      </DataList>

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

/** Título completo en el nombre accesible; a la vista, dos líneas como máximo. */
function TaskTitle({
  id,
  task,
  onOpenRow,
}: {
  id: string;
  task: OperationalTaskRecord;
  onOpenRow: (task: OperationalTaskRecord) => void;
}) {
  return (
    <Button
      id={id}
      type="button"
      variant="bare"
      className="max-w-full"
      onClick={() => onOpenRow(task)}
    >
      <span className={`${ROW_LINK_CLASS_NAME} line-clamp-2 min-w-0 wrap-anywhere`}>
        {task.title}
      </span>
    </Button>
  );
}

function TaskReference({ task }: { task: OperationalTaskRecord }) {
  return (
    <span className={MUTED_TEXT_CLASS_NAME}>
      <span className="font-mono whitespace-nowrap">{task.taskNumber}</span>
      {' · '}
      <span>{getTaskTypeLabel(task.type)}</span>
    </span>
  );
}

/** Nunca un identificador: sin nombre proyectado se dice que hay responsable. */
function responsibleName(task: OperationalTaskRecord): string {
  return task.responsibleLabel?.trim() || 'Responsable asignado';
}

function RecipientValue({ task }: { task: OperationalTaskRecord }) {
  const label = getTaskRecipientLabel(task);
  return (
    <>
      <span className="block">{label}</span>
      {label === '—' ? null : (
        <span className={MUTED_TEXT_CLASS_NAME}>
          {TASK_RECIPIENT_TYPE_LABELS[task.recipientType]}
        </span>
      )}
    </>
  );
}

function RecipientInline({ task }: { task: OperationalTaskRecord }) {
  const label = getTaskRecipientLabel(task);
  return (
    <span className="wrap-anywhere">
      {label === '—' ? label : `${label} · ${TASK_RECIPIENT_TYPE_LABELS[task.recipientType]}`}
    </span>
  );
}

function DueValue({
  task,
  now,
  timeZone,
}: {
  task: OperationalTaskRecord;
  now: Date | null;
  timeZone: string | null;
}) {
  const dueCell = buildTaskDue(task, now, timeZone);
  return (
    <span
      className={`inline-flex items-center gap-1 font-mono text-xs ${DUE_TONE_CLASS_NAME[dueCell.tone]}`}
      {...(dueCell.fullLabel ? { title: dueCell.fullLabel } : {})}
    >
      {dueCell.withIcon ? <AlarmClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
      {dueCell.text}
    </span>
  );
}
