// apps/portal/src/components/operations/ExecutionOrdersToolbar.tsx
// Filtros de la bandeja de órdenes (spec 2027-01-01 §5): desde `md`, número, Estado, Asignado a,
// «Más filtros» y «Actualizar»; bajo `md`, Estado y Asignado a pasan al panel. Cada filtro activo
// salvo el número sale como chip. La composición y el estado en la URL viven en
// `ExecutionOrdersClient` (ADR-065 §9).
'use client';

import { useCallback, useEffect, useState, type RefObject } from 'react';
import {
  Button,
  Checkbox,
  Input,
  DatePicker,
  ListToolbar,
  OperationalSidePeek,
  Radio,
  RadioGroup,
  Select,
  TableResultsStrip,
  useMediaQuery,
  type TableActiveFilter,
  type TableLoadMoreCount,
} from '@iwana/ui';
import {
  AccessPermissionKey,
  ExecutionOrderNumberSearchSchema,
  ExecutionOrderResult,
  ExecutionOrderStatus,
  WfmWorkType,
} from '@iwana/shared';
import { Search } from 'lucide-react';
import type { ListExecutionOrdersQuery, OrganizationSiteSummary } from '@/lib/api-client';
import { organizationApi } from '@/lib/api-client';
import { formatDateOnlyEsCo } from '@/lib/format-date';
import { usePermissions } from '@/components/access-control/permissions-context';
import { toDateFromLocalDateValue, toLocalDateValue } from '@/components/inventory/inventory-date';
import { OperationsUserPicker } from './OperationsUserPicker';
import {
  loadExecutionOrderAssignees,
  type ExecutionOrderAssignee,
} from './execution-order-assignees';
import { getExecutionOrderStateLabel } from './execution-order-state-label';
import type { ExecutionOrdersQueryPatch } from './execution-orders-query';
import {
  EXECUTION_ORDER_RESULT_LABELS,
  EXECUTION_ORDER_WORK_TYPE_LABELS,
} from './operations-labels';
import { useTaskCaseNumber } from './use-task-case';

/** J · Espera antes de llevar la búsqueda por número a la URL. */
export const EXECUTION_ORDER_NUMBER_SEARCH_DEBOUNCE_MS = 350;

export type ExecutionOrdersFilterPatch = ExecutionOrdersQueryPatch;

export interface ExecutionOrdersToolbarProps {
  filters: ListExecutionOrdersQuery;
  onFilterChange: (patch: ExecutionOrdersFilterPatch) => void;
  onClearFilters: () => void;
  onRefresh: () => void;
  isRefreshing?: boolean;
  /** Etiqueta del asignado filtrado, resuelta de las filas cargadas. */
  assigneeLabel: string | null;
  /** Botón «Más filtros»: recibe el foco al quitar filtros, también desde el vacío. */
  moreFiltersRef: RefObject<HTMLButtonElement | null>;
  /** Solo en modo «Cargar más»: el conteo va en la franja. */
  loadMoreCount?: TableLoadMoreCount;
}

const STATUS_OPTIONS = Object.values(ExecutionOrderStatus).map((status) => ({
  value: status,
  label: getExecutionOrderStateLabel({ status }).label,
}));

const RESULT_OPTIONS = Object.values(ExecutionOrderResult).map((value) => ({
  value,
  label: EXECUTION_ORDER_RESULT_LABELS[value],
}));

const WORK_TYPE_OPTIONS = Object.values(WfmWorkType).map((value) => ({
  value,
  label: EXECUTION_ORDER_WORK_TYPE_LABELS[value],
}));

/** Formato fecha-only del rango en la URL (la conversión a ISO 8601 es del
 * cliente en el momento de consultar — el backend exige datetime). */
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const WINDOW_HELP_ID = 'execution-orders-window-help';
const ASSIGNEE_FIELD_ID = 'execution-orders-assignee-filter';
const HISTORY_HELP_ID = 'execution-orders-history-help';

type PanelDraft = Record<
  | 'status'
  | 'result'
  | 'workType'
  | 'assigneeId'
  | 'organizationSiteId'
  | 'windowFrom'
  | 'windowTo'
  | 'historyRetention',
  string
>;

const EMPTY_DRAFT: PanelDraft = {
  status: '',
  result: '',
  workType: '',
  assigneeId: '',
  organizationSiteId: '',
  windowFrom: '',
  windowTo: '',
  historyRetention: '',
};

interface AssigneeList {
  status: 'idle' | 'loading' | 'error' | 'ready';
  items: ExecutionOrderAssignee[];
}

/** Lista de la agenda: la usa «Asignado a» cuando el perfil no puede buscar personas. */
function useAgendaAssignees(enabled: boolean): AssigneeList & { retry: () => void } {
  const [list, setList] = useState<AssigneeList>({ status: 'idle', items: [] });
  const load = useCallback(() => {
    setList({ status: 'loading', items: [] });
    loadExecutionOrderAssignees()
      .then((items) => setList({ status: 'ready', items }))
      .catch(() => setList({ status: 'error', items: [] }));
  }, []);
  useEffect(() => {
    if (enabled) load();
  }, [enabled, load]);
  return { ...list, retry: load };
}

interface AssigneeFieldProps {
  /** `true`: el perfil no busca personas y elige de la lista de la agenda. */
  fromAgenda: boolean;
  agenda: ReturnType<typeof useAgendaAssignees>;
  value: string;
  valueName: string | null;
  onChange: (next: { id: string; label: string } | null) => void;
  /** Primer uso del campo: la lista de la agenda se pide solo entonces. */
  onUse: () => void;
  /** En la fila el rótulo es solo para lectores; en el panel se ve. */
  compact?: boolean;
}

function AssigneeField({
  fromAgenda,
  agenda,
  value,
  valueName,
  onChange,
  onUse,
  compact = false,
}: AssigneeFieldProps) {
  if (!fromAgenda) {
    return (
      <div className={compact ? '[&_label]:sr-only' : undefined}>
        <OperationsUserPicker
          id={ASSIGNEE_FIELD_ID}
          label="Asignado a"
          value={value || null}
          selectedItem={value ? { label: valueName ?? 'Persona asignada' } : null}
          onChange={onChange}
          placeholder={compact ? 'Asignado a' : 'Busca por nombre de técnico'}
          unavailableTitle="No puedes buscar personas"
          unavailableDescription="Tu perfil no tiene acceso al buscador de personas. La bandeja funciona igual sin este filtro: la persona asignada aparece en cada orden."
        />
      </div>
    );
  }

  // En el filtro, solo el nombre: con el cargo, el valor elegido sale cortado (CA-10).
  const options = agenda.items.map((person) => ({ value: person.id, label: person.name }));
  // Un enlace puede traer a alguien que ya no está en la lista.
  if (value && !options.some((option) => option.value === value)) {
    options.push({ value, label: valueName ?? 'Persona asignada' });
  }

  const notice =
    agenda.status === 'loading'
      ? 'Cargando personas…'
      : agenda.status === 'ready' && agenda.items.length === 0
        ? 'No hay personas que puedan recibir visitas.'
        : null;

  return (
    <div className="space-y-1" onFocus={onUse} onPointerEnter={onUse}>
      <Select
        id={ASSIGNEE_FIELD_ID}
        {...(compact ? { 'aria-label': 'Asignado a' } : { label: 'Asignado a' })}
        value={value}
        options={[{ value: '', label: 'Todas las personas' }, ...options]}
        {...(notice ? { helperText: notice } : {})}
        onChange={(event) => {
          const person = options.find((option) => option.value === event.target.value);
          onChange(person ? { id: person.value, label: person.label } : null);
        }}
        {...(agenda.status === 'error' ? { error: 'No pudimos cargar las personas.' } : {})}
      />
      {agenda.status === 'error' ? (
        <Button type="button" variant="secondary" size="sm" onClick={agenda.retry}>
          Reintentar
        </Button>
      ) : null}
    </div>
  );
}

export function ExecutionOrdersToolbar({
  filters,
  onFilterChange,
  onClearFilters,
  onRefresh,
  isRefreshing = false,
  assigneeLabel,
  moreFiltersRef,
  loadMoreCount,
}: ExecutionOrdersToolbarProps) {
  // Estado y Asignado a viven en un solo sitio: la fila desde `md`, el panel por debajo.
  const isDesktop = useMediaQuery('(min-width: 768px)', true);
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const fromAgenda =
    permissionsStatus === 'ready' &&
    !hasPermission(AccessPermissionKey.USERS_READ) &&
    hasPermission(AccessPermissionKey.WFM_PLANNING_READ);
  // «Historial por vencer» sirve a quien puede ampliar el plazo.
  const canSupervise = hasPermission(AccessPermissionKey.OPERATIONS_EXECUTION_ORDERS_SUPERVISE);
  const caseNumber = useTaskCaseNumber(filters.ticketId ?? null);
  const [sites, setSites] = useState<OrganizationSiteSummary[]>([]);
  const [open, setOpen] = useState(false);
  const [assigneeUsed, setAssigneeUsed] = useState(false);
  // La lista se pide al usar el campo, o para nombrar a quien ya viene en la URL.
  const agenda = useAgendaAssignees(fromAgenda && (assigneeUsed || Boolean(filters.assigneeId)));
  const markAssigneeUsed = () => setAssigneeUsed(true);
  // `null` = sin tocar: el panel muestra los filtros vigentes. Cerrar descarta lo no aplicado.
  const [edits, setEdits] = useState<PanelDraft | null>(null);
  const [picked, setPicked] = useState<{ id: string; label: string } | null>(null);

  // Sede: catálogo acotado del tenant (patrón CalendarSettingsClient:
  // una página con el tope estándar); el fallo deja el selector sin sedes en
  // vez de bloquear la bandeja (deuda registrada en el informe).
  useEffect(() => {
    let cancelled = false;
    organizationApi
      .list({ page: 1, limit: 100 })
      .then((response) => {
        if (!cancelled) {
          setSites(response.data);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSites([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // J · Búsqueda por número (spec 2026-11-19 §3 J): borrador local con espera;
  // solo un valor que el contrato acepta llega a la URL. Nunca busca por cliente.
  const urlNumber = filters.number ?? '';
  const [numberDraft, setNumberDraft] = useState(urlNumber);
  useEffect(() => {
    setNumberDraft(urlNumber);
  }, [urlNumber]);
  const trimmedDraft = numberDraft.trim();
  const numberIsValid =
    trimmedDraft === '' || ExecutionOrderNumberSearchSchema.safeParse(trimmedDraft).success;
  useEffect(() => {
    if (!numberIsValid || trimmedDraft === urlNumber) return undefined;
    const timeout = window.setTimeout(() => {
      onFilterChange({ number: trimmedDraft || undefined });
    }, EXECUTION_ORDER_NUMBER_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timeout);
    // El efecto solo reacciona al borrador; `onFilterChange` cambia en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmedDraft, numberIsValid, urlNumber]);

  const current: PanelDraft = {
    status: filters.status ?? '',
    result: filters.result ?? '',
    workType: filters.workType ?? '',
    assigneeId: filters.assigneeId ?? '',
    organizationSiteId: filters.organizationSiteId ?? '',
    windowFrom: filters.windowFrom ?? '',
    windowTo: filters.windowTo ?? '',
    historyRetention: filters.historyRetention ?? '',
  };
  const draft = edits ?? current;
  const updateDraft = (patch: Partial<PanelDraft>) => setEdits({ ...draft, ...patch });

  const nameOf = (id: string) =>
    (id === filters.assigneeId ? assigneeLabel : null) ??
    // El nombre sin cargo de la lista antes que el rótulo elegido.
    agenda.items.find((person) => person.id === id)?.name ??
    (picked?.id === id ? picked.label : null);

  // Un chip por filtro activo; el número ya se ve en su campo.
  const chips: TableActiveFilter[] = [];
  let panelCount = 0;
  const addChip = (
    key: keyof ExecutionOrdersFilterPatch,
    label: string,
    inPanel: boolean = false,
  ) => {
    chips.push({ key, label, onRemove: () => onFilterChange({ [key]: undefined }) });
    if (inPanel) panelCount += 1;
  };
  const optionLabel = (options: ReadonlyArray<{ value: string; label: string }>, value: string) =>
    options.find((option) => option.value === value)?.label;

  if (filters.status) {
    addChip('status', `Estado: ${optionLabel(STATUS_OPTIONS, filters.status)}`, !isDesktop);
  }
  if (filters.result) {
    addChip('result', `Resultado: ${optionLabel(RESULT_OPTIONS, filters.result)}`, true);
  }
  if (filters.workType) {
    addChip('workType', `Tipo: ${optionLabel(WORK_TYPE_OPTIONS, filters.workType)}`, true);
  }
  if (filters.assigneeId) {
    addChip(
      'assigneeId',
      `Asignado a: ${nameOf(filters.assigneeId) ?? 'Persona asignada'}`,
      !isDesktop,
    );
  }
  if (filters.organizationSiteId) {
    const site = sites.find((entry) => entry.id === filters.organizationSiteId);
    addChip('organizationSiteId', `Sede: ${site?.name ?? 'Sede seleccionada'}`, true);
  }
  if (filters.windowFrom) {
    addChip('windowFrom', `Ventana desde: ${formatDateOnlyEsCo(filters.windowFrom)}`, true);
  }
  if (filters.windowTo) {
    addChip('windowTo', `Ventana hasta: ${formatDateOnlyEsCo(filters.windowTo)}`, true);
  }
  // El chip sale aunque el perfil no vea el campo: así se puede quitar si llegó por enlace.
  if (filters.historyRetention) addChip('historyRetention', 'Historial por vencer', true);
  // Los que llegan por enlace no tienen campo: nunca se muestra su identificador.
  if (filters.ticketId) {
    addChip('ticketId', caseNumber ? `Caso ${caseNumber}` : 'Caso vinculado');
  }
  if (filters.taskId) addChip('taskId', 'Tarea vinculada');
  if (filters.visitRequestId) addChip('visitRequestId', 'Visita vinculada');

  function close() {
    setEdits(null);
    setOpen(false);
  }

  function apply() {
    const dateOnly = (value: string) => (DATE_ONLY_PATTERN.test(value) ? value : undefined);
    onFilterChange({
      ...(isDesktop
        ? {}
        : {
            status: (draft.status || undefined) as ExecutionOrdersFilterPatch['status'],
            assigneeId: draft.assigneeId || undefined,
          }),
      result: (draft.result || undefined) as ExecutionOrdersFilterPatch['result'],
      workType: (draft.workType || undefined) as ExecutionOrdersFilterPatch['workType'],
      organizationSiteId: draft.organizationSiteId || undefined,
      windowFrom: dateOnly(draft.windowFrom),
      windowTo: dateOnly(draft.windowTo),
      ...(canSupervise
        ? {
            historyRetention: (draft.historyRetention ||
              undefined) as ExecutionOrdersFilterPatch['historyRetention'],
          }
        : {}),
    });
    close();
  }

  const statusOptions = [{ value: '', label: 'Todos los estados' }, ...STATUS_OPTIONS];

  return (
    <div>
      {/* `items-start`: el error del número crece hacia abajo sin mover los demás controles. */}
      <div className="flex flex-wrap items-start gap-2 px-4 py-2 md:px-5">
        <Input
          id="execution-orders-number-search"
          type="search"
          aria-label="Número de orden"
          placeholder="Número de orden"
          startIcon={<Search className="size-4" />}
          autoComplete="off"
          containerClassName="min-w-0 basis-full md:flex-1 md:basis-40"
          value={numberDraft}
          error={
            numberIsValid ? undefined : 'Usa solo letras, números y . _ / - (hasta 40 caracteres).'
          }
          onChange={(event) => setNumberDraft(event.target.value)}
        />
        {isDesktop ? (
          <>
            <div className="min-w-0 flex-1 basis-60 max-md:hidden">
              <Select
                id="execution-orders-status-filter"
                aria-label="Estado"
                value={current.status}
                options={statusOptions}
                onChange={(event) =>
                  onFilterChange({
                    status: (event.target.value ||
                      undefined) as ExecutionOrdersFilterPatch['status'],
                  })
                }
              />
            </div>
            <div className="min-w-0 flex-1 basis-48 max-md:hidden">
              <AssigneeField
                compact
                onUse={markAssigneeUsed}
                fromAgenda={fromAgenda}
                agenda={agenda}
                value={current.assigneeId}
                valueName={nameOf(current.assigneeId)}
                onChange={(item) => {
                  setPicked(item);
                  onFilterChange({ assigneeId: item?.id });
                }}
              />
            </div>
          </>
        ) : null}
        {/* Solo el botón «Más filtros» de `ListToolbar`: su buscador no muestra errores. */}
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

      {/* Siempre montada: al quitar el último chip devuelve el foco a «Más filtros». */}
      <TableResultsStrip
        className={chips.length > 0 || loadMoreCount ? '' : 'border-t-0 p-0 md:px-0'}
        {...(loadMoreCount ? { loadMoreCount } : {})}
        activeFilters={chips}
        onClearFilters={onClearFilters}
        focusAfterClear={moreFiltersRef}
        focusAfterLastRemove={moreFiltersRef}
      />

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
            <Button type="button" variant="secondary" onClick={() => setEdits(EMPTY_DRAFT)}>
              Limpiar
            </Button>
            <Button type="button" variant="primary" onClick={apply}>
              Aplicar
            </Button>
          </div>
        }
      >
        <div className="flex min-w-0 flex-col gap-4">
          {isDesktop ? null : (
            <RadioGroup
              legend="Estado"
              appearance="chip"
              value={draft.status}
              onValueChange={(value) => updateDraft({ status: value })}
            >
              <Radio value="" label="Todos los estados" />
              {STATUS_OPTIONS.map((option) => (
                <Radio key={option.value} value={option.value} label={option.label} />
              ))}
            </RadioGroup>
          )}
          <RadioGroup
            legend="Resultado"
            appearance="chip"
            value={draft.result}
            onValueChange={(value) => updateDraft({ result: value })}
          >
            <Radio value="" label="Todos los resultados" />
            {RESULT_OPTIONS.map((option) => (
              <Radio key={option.value} value={option.value} label={option.label} />
            ))}
          </RadioGroup>
          <RadioGroup
            legend="Tipo de trabajo"
            appearance="chip"
            value={draft.workType}
            onValueChange={(value) => updateDraft({ workType: value })}
          >
            <Radio value="" label="Todos los tipos" />
            {WORK_TYPE_OPTIONS.map((option) => (
              <Radio key={option.value} value={option.value} label={option.label} />
            ))}
          </RadioGroup>
          {isDesktop ? null : (
            <AssigneeField
              onUse={markAssigneeUsed}
              fromAgenda={fromAgenda}
              agenda={agenda}
              value={draft.assigneeId}
              valueName={nameOf(draft.assigneeId)}
              onChange={(item) => {
                setPicked(item);
                updateDraft({ assigneeId: item?.id ?? '' });
              }}
            />
          )}
          <Select
            id="execution-orders-site-filter"
            label="Sede"
            value={draft.organizationSiteId}
            options={[
              { value: '', label: 'Todas las sedes' },
              ...sites.map((site) => ({ value: site.id, label: site.name })),
            ]}
            onChange={(event) => updateDraft({ organizationSiteId: event.target.value })}
          />
          <div
            role="group"
            aria-labelledby="execution-orders-window-label"
            aria-describedby={WINDOW_HELP_ID}
          >
            <span
              id="execution-orders-window-label"
              className="mb-1 block text-sm font-medium text-iwana-primary dark:text-white/90"
            >
              Ventana planificada
            </span>
            <div className="flex flex-col gap-3">
              <DatePicker
                id="execution-orders-window-from"
                label="Desde"
                value={toDateFromLocalDateValue(draft.windowFrom)}
                onChange={(date) => updateDraft({ windowFrom: toLocalDateValue(date) })}
              />
              <DatePicker
                id="execution-orders-window-to"
                label="Hasta"
                value={toDateFromLocalDateValue(draft.windowTo)}
                onChange={(date) => updateDraft({ windowTo: toLocalDateValue(date) })}
              />
            </div>
            {/* P-4: ayuda visible de §7.2 y descripción de ambos campos. */}
            <p
              id={WINDOW_HELP_ID}
              className="mt-1 text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300"
            >
              Filtra por la fecha de inicio planificada.
            </p>
          </div>
          {canSupervise ? (
            <div>
              <Checkbox
                id="execution-orders-history-filter"
                label="Historial por vencer"
                aria-describedby={HISTORY_HELP_ID}
                checked={draft.historyRetention !== ''}
                onChange={(event) =>
                  updateDraft({
                    historyRetention: event.target.checked ? 'EXPIRING_30_DAYS' : '',
                  })
                }
              />
              <p
                id={HISTORY_HELP_ID}
                className="mt-1 text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300"
              >
                Órdenes terminadas cuyo historial vence en los próximos 30 días. Se muestran en la
                cola «Todas».
              </p>
            </div>
          ) : null}
        </div>
      </OperationalSidePeek>
    </div>
  );
}
