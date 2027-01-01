// apps/portal/src/components/operations/TasksToolbar.tsx
// Colas y filtros de la bandeja de tareas (spec 2027-01-01 §3, paso 1): colas sin conteo, «Más
// filtros» en panel lateral con aplicar, «Actualizar» y la franja de filtros activos. El estado vive
// en la URL (ADR-065 §9) y lo escribe el contenedor. El enlace `?ticketId=` se ve como chip del
// caso: no hay campo que pida un identificador.
'use client';

import { useRef, useState } from 'react';
import {
  Button,
  FilterChip,
  ListToolbar,
  OperationalSidePeek,
  Radio,
  RadioGroup,
  TableResultsStrip,
  type TableActiveFilter,
} from '@iwana/ui';
import { AccessPermissionKey, TaskStatus, TaskType } from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { OperationsUserPicker } from './OperationsUserPicker';
import { getTaskStatusLabel, getTaskTypeLabel } from './operations-labels';
import { resolveTaskQueue, taskQueueFilters, type TaskQueue } from './tasks-query';
import { useTaskCaseNumber } from './use-task-case';

export interface TasksToolbarFilters {
  status: TaskStatus | '';
  type: TaskType | '';
  responsibleRefId: string;
  ticketId: string;
}

export interface TasksToolbarProps {
  filters: TasksToolbarFilters;
  /** Usuario de la sesión: define la cola «Mías». */
  userId: string | null;
  onFilterChange: (patch: Partial<TasksToolbarFilters>) => void;
  onClearFilters: () => void;
  onRefresh: () => void;
  isRefreshing?: boolean;
  /** Etiqueta del responsable filtrado, resuelta de las filas cargadas. */
  responsibleLabel: string | null;
  /** Hay filas: la franja se pinta aunque no haya filtros. */
  hasResults: boolean;
}

const QUEUES: ReadonlyArray<{ value: TaskQueue; label: string }> = [
  { value: 'ALL', label: 'Todas' },
  { value: 'MINE', label: 'Mías' },
  { value: 'IN_PROGRESS', label: 'En progreso' },
  { value: 'BLOCKED', label: 'Bloqueadas' },
];

/** Paso 1: el listado no ofrece ordenar; este es el orden con que responde. */
const SORT_LABEL = 'Más recientes primero';

type PanelDraft = Pick<TasksToolbarFilters, 'status' | 'type' | 'responsibleRefId'>;

export function TasksToolbar({
  filters,
  userId,
  onFilterChange,
  onClearFilters,
  onRefresh,
  isRefreshing = false,
  responsibleLabel,
  hasResults,
}: TasksToolbarProps) {
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const canSearchUsers =
    permissionsStatus === 'ready' && hasPermission(AccessPermissionKey.USERS_READ);
  const caseNumber = useTaskCaseNumber(filters.ticketId);
  const moreFiltersRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // `null` = sin tocar: el panel muestra los filtros vigentes. Cerrar descarta lo no aplicado.
  const [edits, setEdits] = useState<PanelDraft | null>(null);
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null);

  const draft: PanelDraft = edits ?? {
    status: filters.status,
    type: filters.type,
    responsibleRefId: filters.responsibleRefId,
  };
  const activeQueue = resolveTaskQueue(
    {
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.responsibleRefId ? { responsibleRefId: filters.responsibleRefId } : {}),
    },
    userId,
  );
  const nameOf = (id: string) =>
    (id === filters.responsibleRefId ? responsibleLabel : null) ??
    (picked?.id === id ? picked.label : null);

  // Lo que ya dice la cola pulsada no se repite como chip.
  const chips: TableActiveFilter[] = [];
  if (activeQueue === 'ALL' && filters.status) {
    chips.push({
      key: 'status',
      label: `Estado: ${getTaskStatusLabel(filters.status)}`,
      onRemove: () => onFilterChange({ status: '' }),
    });
  }
  if (filters.type) {
    chips.push({
      key: 'type',
      label: `Tipo: ${getTaskTypeLabel(filters.type)}`,
      onRemove: () => onFilterChange({ type: '' }),
    });
  }
  if (activeQueue === 'ALL' && filters.responsibleRefId) {
    chips.push({
      key: 'responsibleRefId',
      label: `Responsable: ${nameOf(filters.responsibleRefId) ?? 'Responsable asignado'}`,
      onRemove: () => onFilterChange({ responsibleRefId: '' }),
    });
  }
  const panelCount = chips.length;
  if (filters.ticketId) {
    chips.push({
      key: 'ticketId',
      // «Caso {número}» solo si se puede leer.
      label: caseNumber ? `Caso ${caseNumber}` : 'Caso vinculado',
      onRemove: () => onFilterChange({ ticketId: '' }),
    });
  }

  function close() {
    setEdits(null);
    setOpen(false);
  }

  const draftName = draft.responsibleRefId ? nameOf(draft.responsibleRefId) : null;

  return (
    <div>
      {/* Una sola fila cuando caben; si no, los botones bajan y las colas se desplazan. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pt-3 pb-2 md:px-5">
        <div className="max-w-full min-w-0 overflow-x-auto overscroll-x-contain py-1">
          <div role="group" aria-label="Colas de tareas" className="flex w-max flex-nowrap gap-2">
            {QUEUES.filter((queue) => queue.value !== 'MINE' || userId).map((queue) => (
              <FilterChip
                key={queue.value}
                className="shrink-0"
                pressed={activeQueue === queue.value}
                onClick={() => onFilterChange(taskQueueFilters(queue.value, userId))}
              >
                {queue.label}
              </FilterChip>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 md:ml-auto">
          <ListToolbar
            className="p-0 md:px-0"
            moreFilters={{
              activeCount: panelCount,
              onOpen: () => setOpen(true),
              buttonRef: moreFiltersRef,
            }}
          />
          <Button type="button" variant="secondary" onClick={onRefresh} disabled={isRefreshing}>
            {isRefreshing ? 'Actualizando…' : 'Actualizar'}
          </Button>
        </div>
      </div>

      {hasResults || chips.length > 0 ? (
        <TableResultsStrip
          activeFilters={chips}
          onClearFilters={onClearFilters}
          sortLabel={SORT_LABEL}
          focusAfterClear={moreFiltersRef}
          focusAfterLastRemove={moreFiltersRef}
        />
      ) : null}

      <OperationalSidePeek
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title="Más filtros"
        closeLabel="Cerrar filtros"
        className="md:max-w-sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEdits({ status: '', type: '', responsibleRefId: '' })}
            >
              Limpiar
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                onFilterChange(draft);
                close();
              }}
            >
              Aplicar
            </Button>
          </div>
        }
      >
        <div className="flex min-w-0 flex-col gap-5">
          <RadioGroup
            legend="Estado"
            appearance="chip"
            value={draft.status}
            onValueChange={(value) =>
              setEdits({ ...draft, status: value as TasksToolbarFilters['status'] })
            }
          >
            <Radio value="" label="Todos los estados" />
            {Object.values(TaskStatus).map((value) => (
              <Radio key={value} value={value} label={getTaskStatusLabel(value)} />
            ))}
          </RadioGroup>
          <RadioGroup
            legend="Tipo"
            appearance="chip"
            value={draft.type}
            onValueChange={(value) =>
              setEdits({ ...draft, type: value as TasksToolbarFilters['type'] })
            }
          >
            <Radio value="" label="Todos los tipos" />
            {Object.values(TaskType).map((value) => (
              <Radio key={value} value={value} label={getTaskTypeLabel(value)} />
            ))}
          </RadioGroup>
          {canSearchUsers ? (
            <OperationsUserPicker
              id="task-responsible-filter"
              label="Responsable"
              value={draft.responsibleRefId || null}
              selectedItem={
                draft.responsibleRefId ? { label: draftName ?? 'Responsable asignado' } : null
              }
              onChange={(item) => {
                setPicked(item ? { id: item.id, label: item.label } : null);
                setEdits({ ...draft, responsibleRefId: item?.id ?? '' });
              }}
              placeholder="Escribe para buscar"
              unavailableTitle="No puedes buscar personas"
              unavailableDescription="Tu perfil no tiene acceso al buscador de personas. La bandeja funciona igual sin este filtro: el responsable aparece en cada tarea."
            />
          ) : null}
        </div>
      </OperationalSidePeek>
    </div>
  );
}
