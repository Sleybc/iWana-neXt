// apps/portal/src/components/operations/TasksToolbar.tsx
// Colas, buscador, orden y filtros de la bandeja de tareas (spec 2027-01-01 §3): colas del servidor
// con conteo, «Más filtros» en panel lateral con aplicar, «Actualizar» y la franja de filtros
// activos. Bajo `md` el orden vive en el panel. El estado está en la URL (ADR-065 §9), salvo el texto
// buscado, y lo escribe el contenedor. El enlace `?ticketId=` se ve como chip del caso.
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
  useMediaQuery,
  type TableActiveFilter,
} from '@iwana/ui';
import {
  AccessPermissionKey,
  TASK_DUE_FILTERS,
  TASK_QUEUES,
  TASK_SEARCH_MAX_LENGTH,
  TaskPriority,
  TaskStatus,
  TaskType,
  type TaskDueFilter,
  type TaskQueue,
  type TaskQueueCounts,
} from '@iwana/shared';
import { usePermissions } from '@/components/access-control/permissions-context';
import { OperationsUserPicker } from './OperationsUserPicker';
import {
  getTaskPriorityLabel,
  getTaskStatusLabel,
  getTaskTypeLabel,
  TASK_DUE_FILTER_LABELS,
  TASK_QUEUE_LABELS,
} from './operations-labels';
import type { TaskSort } from './tasks-query';
import { useTaskCaseNumber } from './use-task-case';

export interface TasksToolbarFilters {
  status: TaskStatus | '';
  type: TaskType | '';
  responsibleRefId: string;
  ticketId: string;
  priority: TaskPriority | '';
  due: TaskDueFilter | '';
}

export interface TasksToolbarProps {
  filters: TasksToolbarFilters;
  queue: TaskQueue;
  /** `null`: el servidor no los dio; no se pinta ningún número. */
  queueCounts: TaskQueueCounts | null;
  sort: TaskSort;
  /** Texto tecleado; vive solo en memoria. */
  search: string;
  onQueueChange: (queue: TaskQueue) => void;
  onSearchChange: (search: string) => void;
  onFilterChange: (patch: Partial<TasksToolbarFilters> & { sortBy?: TaskSort }) => void;
  onClearFilters: () => void;
  onRefresh: () => void;
  isRefreshing?: boolean;
  /** Etiqueta del responsable filtrado, resuelta de las filas cargadas. */
  responsibleLabel: string | null;
  /** Hay filas: la franja se pinta aunque no haya filtros. */
  hasResults: boolean;
}

const SORT_OPTIONS: ReadonlyArray<{ value: TaskSort; label: string }> = [
  { value: 'dueAt', label: 'Vencen primero' },
  { value: 'createdAt', label: 'Más recientes primero' },
];

type PanelDraft = Omit<TasksToolbarFilters, 'ticketId'> & { sortBy: TaskSort };

const EMPTY_PANEL_FILTERS = {
  status: '',
  type: '',
  responsibleRefId: '',
  priority: '',
  due: '',
} as const;

export function TasksToolbar({
  filters,
  queue,
  queueCounts,
  sort,
  search,
  onQueueChange,
  onSearchChange,
  onFilterChange,
  onClearFilters,
  onRefresh,
  isRefreshing = false,
  responsibleLabel,
  hasResults,
}: TasksToolbarProps) {
  const isDesktop = useMediaQuery('(min-width: 768px)', true);
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const canSearchUsers =
    permissionsStatus === 'ready' && hasPermission(AccessPermissionKey.USERS_READ);
  const caseNumber = useTaskCaseNumber(filters.ticketId);
  const moreFiltersRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // `null` = sin tocar: el panel muestra los filtros vigentes. Cerrar descarta lo no aplicado.
  const [edits, setEdits] = useState<PanelDraft | null>(null);
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null);

  const current: PanelDraft = {
    status: filters.status,
    type: filters.type,
    responsibleRefId: filters.responsibleRefId,
    priority: filters.priority,
    due: filters.due,
    sortBy: sort,
  };
  const draft = edits ?? current;
  const nameOf = (id: string) =>
    (id === filters.responsibleRefId ? responsibleLabel : null) ??
    (picked?.id === id ? picked.label : null);

  const chips: TableActiveFilter[] = [];
  if (filters.status) {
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
  if (filters.responsibleRefId) {
    chips.push({
      key: 'responsibleRefId',
      label: `Responsable: ${nameOf(filters.responsibleRefId) ?? 'Responsable asignado'}`,
      onRemove: () => onFilterChange({ responsibleRefId: '' }),
    });
  }
  if (filters.priority) {
    chips.push({
      key: 'priority',
      label: `Prioridad: ${getTaskPriorityLabel(filters.priority)}`,
      onRemove: () => onFilterChange({ priority: '' }),
    });
  }
  if (filters.due) {
    chips.push({
      key: 'due',
      label: `Vence: ${TASK_DUE_FILTER_LABELS[filters.due]}`,
      onRemove: () => onFilterChange({ due: '' }),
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

  // `aria-disabled` y no `disabled`: quien acaba de pulsarlo conserva el foco.
  const refreshButton = (
    <Button
      type="button"
      variant="secondary"
      aria-disabled={isRefreshing || undefined}
      className="aria-disabled:pointer-events-none aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      onClick={() => {
        if (!isRefreshing) onRefresh();
      }}
    >
      {isRefreshing ? 'Actualizando…' : 'Actualizar'}
    </Button>
  );
  const moreFilters = {
    activeCount: panelCount,
    onOpen: () => setOpen(true),
    buttonRef: moreFiltersRef,
  };

  return (
    <div>
      <div className="flex flex-col gap-2 px-4 pt-3 pb-2 md:px-5">
        <div className="max-w-full min-w-0 overflow-x-auto overscroll-x-contain py-1">
          <div role="group" aria-label="Colas de tareas" className="flex w-max flex-nowrap gap-2">
            {TASK_QUEUES.map((value) => (
              <FilterChip
                key={value}
                className="shrink-0"
                pressed={queue === value}
                count={queueCounts?.[value]}
                onClick={() => onQueueChange(value)}
              >
                {TASK_QUEUE_LABELS[value]}
              </FilterChip>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ListToolbar
            className="min-w-0 basis-full p-0 md:flex-1 md:basis-0 md:px-0"
            search={{
              value: search,
              onSearchChange,
              label: 'Buscar tarea',
              placeholder: 'Número, título o destinatario',
              maxLength: TASK_SEARCH_MAX_LENGTH,
            }}
            {...(isDesktop
              ? {
                  moreFilters,
                  sort: {
                    options: SORT_OPTIONS,
                    value: sort,
                    onValueChange: (value: string) => onFilterChange({ sortBy: value as TaskSort }),
                  },
                }
              : {})}
          />
          {isDesktop ? null : <ListToolbar className="p-0 md:px-0" moreFilters={moreFilters} />}
          {refreshButton}
        </div>
      </div>

      {hasResults || chips.length > 0 ? (
        <TableResultsStrip
          activeFilters={chips}
          onClearFilters={onClearFilters}
          sortLabel={SORT_OPTIONS.find((option) => option.value === sort)!.label}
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
              onClick={() => setEdits({ ...EMPTY_PANEL_FILTERS, sortBy: sort })}
            >
              Limpiar
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                // El orden solo viaja si se cambió: si no, manda el de la cola.
                const { sortBy, ...applied } = draft;
                onFilterChange(sortBy === sort ? applied : { ...applied, sortBy });
                close();
              }}
            >
              Aplicar
            </Button>
          </div>
        }
      >
        <div className="flex min-w-0 flex-col gap-5">
          {isDesktop ? null : (
            <RadioGroup
              legend="Ordenar"
              appearance="chip"
              value={draft.sortBy}
              onValueChange={(value) => setEdits({ ...draft, sortBy: value as TaskSort })}
            >
              {SORT_OPTIONS.map((option) => (
                <Radio key={option.value} value={option.value} label={option.label} />
              ))}
            </RadioGroup>
          )}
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
          <RadioGroup
            legend="Prioridad"
            appearance="chip"
            value={draft.priority}
            onValueChange={(value) =>
              setEdits({ ...draft, priority: value as TasksToolbarFilters['priority'] })
            }
          >
            <Radio value="" label="Todas las prioridades" />
            {Object.values(TaskPriority).map((value) => (
              <Radio key={value} value={value} label={getTaskPriorityLabel(value)} />
            ))}
          </RadioGroup>
          <RadioGroup
            legend="Vence"
            appearance="chip"
            value={draft.due}
            onValueChange={(value) =>
              setEdits({ ...draft, due: value as TasksToolbarFilters['due'] })
            }
          >
            <Radio value="" label="Cualquier fecha" />
            {TASK_DUE_FILTERS.map((value) => (
              <Radio key={value} value={value} label={TASK_DUE_FILTER_LABELS[value]} />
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
