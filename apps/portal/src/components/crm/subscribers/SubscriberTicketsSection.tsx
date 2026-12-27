'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { TicketPriority, TicketType } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  InfoHint,
  cn,
  EmptyState,
  FilterChip,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SkeletonBlock,
  formatInt,
} from '@iwana/ui';
import type { AssuranceTicket, InternalUser, SubscriberRecord } from '@/lib/api-client';
import { assuranceApi } from '@/lib/api-client';
import {
  ASSURANCE_TICKET_PRIORITY_LABELS,
  ASSURANCE_TICKET_TYPE_OPTIONS,
} from '@/components/assurance/assurance-labels';
import {
  compareTickets,
  getTicketAssigneeLabel,
  getTicketDeadline,
  getTicketDeadlineState,
  getTicketFieldWork,
  needsAttention,
} from '@/components/assurance/assurance-ticket-model';
import { TicketListItem } from '@/components/assurance/TicketListItem';

/** Id del panel: la pestaña devuelve el foco a su encabezado al cerrar el detalle (CA-11). */
export const SUBSCRIBER_TICKETS_PANEL_ID = 'subscriber-tickets-panel';

interface SubscriberTicketsSectionProps {
  subscriber: SubscriberRecord;
  canRead: boolean;
  refreshKey: number;
  onOpenTicket: (ticket: AssuranceTicket, opener: HTMLButtonElement) => void;
  /** Acción de la cabecera del panel (p. ej. «Crear ticket»). */
  actions?: ReactNode;
  /** Usuarios internos ya cargados por la pestaña: nombre del responsable en cada fila. */
  users?: readonly InternalUser[];
  /** La pestaña aún carga los usuarios: la lista espera para no pintar un responsable provisional (CA-4). */
  usersPending?: boolean;
  /** Sin políticas de plazo la cifra «Vencidos» no se muestra (D5). */
  slaPoliciesConfigured?: boolean;
  /** Visitas próximas propias; `null` sin permiso o sin dato: la cifra no se muestra. */
  upcomingVisits?: number | null;
  onShowVisits?: () => void;
  /** Aviso sobre la lista (éxito al crear), sin empujar la franja. */
  notice?: ReactNode;
  /** Se llama al cambiar un filtro: la pestaña descarta el aviso de éxito (§7). */
  onFiltersChange?: () => void;
  highlightTicketId?: string | null;
  /** Ticket abierto en la vista dividida: su fila se marca como actual (CA-7). */
  selectedTicketId?: string | null;
  /** Lista cargada (cada consulta): la pestaña resuelve el ticket de la URL y el de entrada. */
  onTicketsLoaded?: (tickets: readonly AssuranceTicket[]) => void;
  /** Vista dividida: fila de tres líneas como máximo (spec v1.2 bloque J). */
  dense?: boolean;
}

type TicketFilter = 'abiertos' | 'cerrados' | 'todos' | 'vencidos';

const TICKET_FILTERS = new Set<TicketFilter>(['abiertos', 'cerrados', 'todos', 'vencidos']);
const PRIORITIES = new Set<string>(Object.values(TicketPriority));
const TYPES = new Set<string>(Object.values(TicketType));
const LIST_LIMIT = 100;

const PRIORITY_OPTIONS = [
  { value: '', label: 'Todas' },
  ...[
    TicketPriority.CRITICAL,
    TicketPriority.URGENT,
    TicketPriority.HIGH,
    TicketPriority.NORMAL,
    TicketPriority.LOW,
  ].map((value) => ({ value, label: ASSURANCE_TICKET_PRIORITY_LABELS[value] })),
];
const TYPE_OPTIONS = [{ value: '', label: 'Todos' }, ...ASSURANCE_TICKET_TYPE_OPTIONS];
const SEARCH_FIELD_ID = 'subscriber-ticket-search';

interface UrlFilters {
  filter: TicketFilter | null;
  priority: string;
  type: string;
}

/** Lee chips, prioridad y tipo de la URL; la búsqueda nunca va en la URL (§5.3). */
function readUrlFilters(): UrlFilters {
  if (typeof window === 'undefined') return { filter: null, priority: '', type: '' };
  const params = new URLSearchParams(window.location.search);
  const filter = params.get('tickets');
  const priority = params.get('prioridad') ?? '';
  const type = params.get('tipo') ?? '';
  return {
    filter: filter && TICKET_FILTERS.has(filter as TicketFilter) ? (filter as TicketFilter) : null,
    priority: PRIORITIES.has(priority) ? priority : '',
    type: TYPES.has(type) ? type : '',
  };
}

function writeUrlFilters({ filter, priority, type }: UrlFilters): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  const entries: Array<[string, string | null]> = [
    ['tickets', filter],
    ['prioridad', priority || null],
    ['tipo', type || null],
  ];
  for (const [key, value] of entries) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.href !== window.location.href) {
    window.history.replaceState(window.history.state, '', url);
  }
}

/** Mismo criterio que la fila y el orden: `slaBreachStatus` vía el modelo (no el reloj). */
function isOverdue(ticket: AssuranceTicket): boolean {
  return getTicketDeadlineState(ticket) === 'overdue';
}

function matchesSearch(ticket: AssuranceTicket, query: string): boolean {
  if (!query) return true;
  return [ticket.ticketNumber, ticket.subject, ticket.description ?? ''].some((value) =>
    value.toLocaleLowerCase('es').includes(query),
  );
}

function SummaryFigure({
  label,
  value,
  accessibleName,
  tone = 'neutral',
  onClick,
}: {
  label: string;
  value: number;
  accessibleName: string;
  tone?: 'neutral' | 'error';
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      aria-label={accessibleName}
      onClick={onClick}
      // En 320 px el rótulo baja de línea en vez de recortarse.
      className="h-auto min-h-8 py-1 whitespace-normal pointer-coarse:h-auto pointer-coarse:min-h-11"
    >
      <span
        className={cn(
          'text-sm font-semibold tabular-nums',
          tone === 'error'
            ? 'text-error-700 dark:text-error-400'
            : 'text-iwana-primary dark:text-white/90',
        )}
      >
        {formatInt(value)}
      </span>
      <span className="min-w-0 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
        {label}
      </span>
    </Button>
  );
}

export function SubscriberTicketsSection({
  subscriber,
  canRead,
  refreshKey,
  onOpenTicket,
  actions,
  users,
  usersPending = false,
  slaPoliciesConfigured = false,
  upcomingVisits = null,
  onShowVisits,
  notice,
  onFiltersChange,
  highlightTicketId = null,
  selectedTicketId = null,
  onTicketsLoaded,
  dense = false,
}: SubscriberTicketsSectionProps) {
  const [tickets, setTickets] = useState<AssuranceTicket[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState<TicketFilter | null>(null);
  const [priority, setPriority] = useState('');
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [resultsAnnouncement, setResultsAnnouncement] = useState('');
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [error, setError] = useState(false);
  const listRef = useRef<HTMLUListElement | null>(null);
  const urlReadRef = useRef(false);

  const usersById = useMemo(() => new Map((users ?? []).map((user) => [user.id, user])), [users]);
  const now = Date.now();
  const openTickets = tickets.filter(needsAttention);
  const openCount = openTickets.length;
  const closedCount = tickets.length - openCount;
  const overdueCount = tickets.filter((ticket) => isOverdue(ticket)).length;
  // Las reglas pueden estar todas desactivadas y los casos abiertos conservar su plazo.
  const showOverdue =
    slaPoliciesConfigured || openTickets.some((ticket) => Boolean(ticket.slaResolveByAt));
  const noOpenDeadlines =
    openCount > 0 && openTickets.every((ticket) => getTicketDeadline(ticket) === null);
  // Por defecto los abiertos, que son los que requieren atención; si no hay, todos.
  const activeFilter: TicketFilter = filter ?? (openCount > 0 ? 'abiertos' : 'todos');
  const query = search.trim().toLocaleLowerCase('es');
  const hasRefinement = Boolean(priority || type || query);
  // Vista dividida: la búsqueda sigue abierta mientras tenga texto.
  const searchVisible = searchOpen || search !== '';
  const refinements = [
    priority
      ? {
          key: 'priority' as const,
          label: `Prioridad: ${PRIORITY_OPTIONS.find((option) => option.value === priority)?.label ?? priority}`,
        }
      : null,
    type
      ? {
          key: 'type' as const,
          label: `Tipo: ${TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type}`,
        }
      : null,
  ].filter((item): item is { key: 'priority' | 'type'; label: string } => item !== null);

  const visibleTickets = tickets.filter((ticket) => {
    const byChip =
      activeFilter === 'todos'
        ? true
        : activeFilter === 'abiertos'
          ? needsAttention(ticket)
          : activeFilter === 'vencidos'
            ? isOverdue(ticket)
            : !needsAttention(ticket);
    return (
      byChip &&
      (!priority || ticket.priority === priority) &&
      (!type || ticket.type === type) &&
      matchesSearch(ticket, query)
    );
  });

  useEffect(() => {
    if (urlReadRef.current) return;
    urlReadRef.current = true;
    const fromUrl = readUrlFilters();
    setFilter(fromUrl.filter);
    setPriority(fromUrl.priority);
    setType(fromUrl.type);
    if (fromUrl.priority || fromUrl.type) setFiltersOpen(true);
  }, []);

  const applyFilters = useCallback(
    (next: Partial<UrlFilters>) => {
      const merged: UrlFilters = {
        filter: next.filter !== undefined ? next.filter : filter,
        priority: next.priority ?? priority,
        type: next.type ?? type,
      };
      setFilter(merged.filter);
      setPriority(merged.priority);
      setType(merged.type);
      writeUrlFilters(merged);
      onFiltersChange?.();
    },
    [filter, onFiltersChange, priority, type],
  );

  const clearFilters = useCallback(() => {
    setSearch('');
    applyFilters({ filter: null, priority: '', type: '' });
  }, [applyFilters]);

  const showFromSummary = useCallback(
    (next: TicketFilter) => {
      applyFilters({ filter: next });
      // La franja sí lleva el foco a la lista (§3); los filtros no lo mueven (§10).
      window.requestAnimationFrame(() => listRef.current?.focus());
    },
    [applyFilters],
  );

  useEffect(() => {
    if (searchOpen) document.getElementById(SEARCH_FIELD_ID)?.focus();
  }, [searchOpen]);

  const loadTickets = useCallback(async () => {
    if (!canRead || subscriber.privacyRestricted) return;

    setError(false);
    try {
      const response = await assuranceApi.tickets.list({
        subscriberId: subscriber.id,
        limit: LIST_LIMIT,
        order: 'urgency',
      });
      // El servidor ya ordena por urgencia; el orden local se conserva (mismas claves, §5.1).
      const sorted = [...response.data].sort(compareTickets);
      setTickets(sorted);
      setTotal(response.meta?.total ?? response.total ?? null);
      setLoaded(true);
      onTicketsLoaded?.(sorted);
    } catch {
      setError(true);
    }
  }, [canRead, onTicketsLoaded, subscriber.id, subscriber.privacyRestricted]);

  // Una consulta al montar y una por cada `refreshKey`. La clave evita la segunda consulta
  // idéntica que StrictMode provoca al repetir el efecto en desarrollo (CA-SO-04).
  const requestedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const key = `${subscriber.id}:${refreshKey}:${canRead}:${subscriber.privacyRestricted}`;
    if (requestedKeyRef.current === key) return;
    requestedKeyRef.current = key;
    void loadTickets();
  }, [canRead, loadTickets, refreshKey, subscriber.id, subscriber.privacyRestricted]);

  // La fila seleccionada queda a la vista en la lista (CA-18): al entrar y con ticket por URL.
  useEffect(() => {
    if (!selectedTicketId) return;
    const row = listRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedTicketId, loaded, usersPending]);

  const initialLoading = canRead && !error && (!loaded || usersPending);

  useEffect(() => {
    if (!initialLoading) {
      setShowSkeleton(false);
      return;
    }
    const timeoutId = window.setTimeout(() => setShowSkeleton(true), 300);
    return () => window.clearTimeout(timeoutId);
  }, [initialLoading]);

  // El número de resultados se anuncia con retardo al filtrar (§10).
  const visibleCount = visibleTickets.length;
  const refined = hasRefinement || filter !== null;
  useEffect(() => {
    if (!loaded || !refined) {
      setResultsAnnouncement('');
      return;
    }
    const timeoutId = window.setTimeout(
      () =>
        setResultsAnnouncement(
          visibleCount === 1 ? '1 ticket coincide' : `${formatInt(visibleCount)} tickets coinciden`,
        ),
      500,
    );
    return () => window.clearTimeout(timeoutId);
  }, [loaded, refined, visibleCount]);

  let content: ReactNode;
  if (!canRead) {
    content = (
      <Alert variant="warning">
        <AlertTitle>No tienes acceso a los tickets</AlertTitle>
        <AlertDescription>
          Solicita el permiso de lectura de tickets para consultar esta información.
        </AlertDescription>
      </Alert>
    );
  } else if (error && !loaded) {
    content = (
      <Alert
        variant="error"
        action={
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadTickets()}>
            Reintentar
          </Button>
        }
      >
        <AlertTitle>No fue posible cargar los tickets</AlertTitle>
        <AlertDescription>Intenta de nuevo para consultar los tickets vinculados.</AlertDescription>
      </Alert>
    );
  } else if (initialLoading && showSkeleton) {
    content = (
      <div className="space-y-2" aria-label="Cargando tickets" aria-busy="true">
        {[0, 1, 2, 3].map((index) => (
          <SkeletonBlock key={index} className="h-16 rounded-xl" />
        ))}
      </div>
    );
  } else if (initialLoading) {
    content = (
      <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400" role="status">
        Cargando tickets…
      </p>
    );
  } else if (tickets.length === 0) {
    content = (
      <div className="space-y-3">
        {notice}
        <EmptyState
          variant="block"
          title="Este suscriptor no tiene tickets"
          message="Los tickets relacionados con este suscriptor aparecerán aquí."
        />
      </div>
    );
  } else {
    content = renderList();
  }

  const showSummary = canRead && loaded && tickets.length > 0;
  const showNoDeadlineNote = showSummary && noOpenDeadlines && activeFilter !== 'cerrados';
  const figures = showSummary
    ? [
        <SummaryFigure
          key="abiertos"
          label="Abiertos"
          value={openCount}
          accessibleName={`Ver ${formatInt(openCount)} tickets abiertos`}
          onClick={() => showFromSummary('abiertos')}
        />,
        showOverdue ? (
          <SummaryFigure
            key="vencidos"
            label="Vencidos"
            value={overdueCount}
            tone={overdueCount > 0 ? 'error' : 'neutral'}
            accessibleName={`Ver ${formatInt(overdueCount)} tickets vencidos`}
            onClick={() => showFromSummary('vencidos')}
          />
        ) : null,
        upcomingVisits !== null && onShowVisits ? (
          <SummaryFigure
            key="visitas"
            label="Visitas próximas"
            value={upcomingVisits}
            accessibleName={`Ver ${formatInt(upcomingVisits)} visitas próximas`}
            onClick={onShowVisits}
          />
        ) : null,
      ].filter(Boolean)
    : [];

  function renderList() {
    const chips: Array<{ id: TicketFilter; label: string; count: number }> = [
      { id: 'abiertos', label: 'Abiertos', count: openCount },
      { id: 'cerrados', label: 'Resueltos y cerrados', count: closedCount },
      { id: 'todos', label: 'Todos', count: tickets.length },
    ];
    const showOverdueChip = showOverdue && overdueCount > 0;

    // Vista dividida (spec v1.3 bloque K): el estado ocupa una fila de tres opciones iguales,
    // sin desplazamiento; debajo solo va lo que hay que decir (vencidos y filtros activos).
    const denseTools = (
      <div className="space-y-1.5">
        <div role="group" aria-label="Filtrar tickets" className="grid grid-cols-3 gap-1.5">
          {chips.map((item) => (
            <FilterChip
              key={item.id}
              pressed={activeFilter === item.id}
              onClick={() => applyFilters({ filter: item.id })}
              className="min-w-0 justify-center px-2"
            >
              <span aria-hidden="true" className="truncate">
                {item.id === 'cerrados' ? 'Cerrados' : item.label}{' '}
                <span className="tabular-nums">{formatInt(item.count)}</span>
              </span>
              <span className="sr-only">
                {item.label} ({formatInt(item.count)})
              </span>
            </FilterChip>
          ))}
        </div>
        {showOverdueChip || refinements.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {showOverdueChip ? (
              <FilterChip
                pressed={activeFilter === 'vencidos'}
                aria-label={
                  overdueCount === 1
                    ? 'Ver 1 ticket vencido'
                    : `Ver ${formatInt(overdueCount)} tickets vencidos`
                }
                onClick={() =>
                  activeFilter === 'vencidos'
                    ? applyFilters({ filter: null })
                    : showFromSummary('vencidos')
                }
              >
                {overdueCount === 1 ? '1 vencido' : `${formatInt(overdueCount)} vencidos`}
              </FilterChip>
            ) : null}
            {refinements.map((item) => (
              <FilterChip
                key={item.key}
                removable
                removeLabel={`Quitar el filtro ${item.label}`}
                onRemove={() => applyFilters({ [item.key]: '' })}
              >
                {item.label}
              </FilterChip>
            ))}
          </div>
        ) : null}
      </div>
    );

    return (
      <div className="@container space-y-2">
        {/* Herramientas según el ancho de la lista, no del viewport (vista dividida, D1 §3): en una
            fila desde `@3xl` (CA-2); estrecho, chips desplazables + «Filtros» (§9). */}
        {dense ? (
          denseTools
        ) : (
          <div className="flex flex-wrap items-center gap-2 @3xl:flex-nowrap">
            <div
              role="group"
              aria-label="Filtrar tickets"
              className="-mx-1 flex min-w-0 flex-1 gap-2 overflow-x-auto px-1 py-0.5 @lg:flex-none"
            >
              {chips.map((item) => (
                <FilterChip
                  key={item.id}
                  pressed={activeFilter === item.id}
                  onClick={() => applyFilters({ filter: item.id })}
                  className="shrink-0"
                >
                  {item.label} ({formatInt(item.count)})
                </FilterChip>
              ))}
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="shrink-0 gap-1.5 @lg:hidden"
              aria-expanded={filtersOpen}
              aria-controls="subscriber-ticket-filters"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              Filtros
            </Button>
            <div
              id="subscriber-ticket-filters"
              role="group"
              aria-label="Más filtros de tickets"
              className={cn(
                'min-w-0 basis-full flex-col gap-2 @lg:flex @lg:flex-1 @lg:basis-auto @lg:flex-row @lg:items-center',
                filtersOpen ? 'flex' : 'hidden',
              )}
            >
              <div className="@lg:w-40 @lg:shrink-0">
                <Select
                  aria-label="Prioridad"
                  value={priority}
                  options={PRIORITY_OPTIONS}
                  onChange={(event) => applyFilters({ priority: event.target.value })}
                />
              </div>
              <div className="@lg:w-48 @lg:shrink-0">
                <Select
                  aria-label="Tipo"
                  value={type}
                  options={TYPE_OPTIONS}
                  onChange={(event) => applyFilters({ type: event.target.value })}
                />
              </div>
              <Input
                type="search"
                id={SEARCH_FIELD_ID}
                aria-label="Buscar tickets por número o asunto"
                placeholder="Número o asunto"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  onFiltersChange?.();
                }}
                containerClassName="min-w-0 @lg:min-w-48 @lg:flex-1"
              />
            </div>
          </div>
        )}

        {notice}

        {visibleTickets.length === 0 ? (
          hasRefinement || activeFilter === 'vencidos' ? (
            <div className="flex flex-wrap items-center gap-3">
              <p
                className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400"
                role="status"
              >
                Ningún ticket coincide
              </p>
              <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                Limpiar filtros
              </Button>
            </div>
          ) : (
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400" role="status">
              {activeFilter === 'abiertos'
                ? 'No hay tickets abiertos.'
                : 'No hay tickets resueltos ni cerrados.'}
            </p>
          )
        ) : (
          <ul
            ref={listRef}
            tabIndex={-1}
            aria-label="Tickets vinculados"
            // Contenedor de la fila (D1 §3) y, en vista dividida, desplazamiento propio (§3 E, CA-8).
            className={cn(
              '@container divide-y divide-line-subtle focus:outline-none xl:max-h-[32rem] xl:overflow-y-auto',
              // Vista dividida: la línea entre tickets se marca más, para que cada uno se lea aparte.
            )}
          >
            {visibleTickets.map((ticket) => (
              <TicketListItem
                key={ticket.id}
                ticket={ticket}
                assigneeLabel={getTicketAssigneeLabel(
                  ticket,
                  ticket.assignedUserId ? usersById.get(ticket.assignedUserId) : null,
                )}
                slaDeadline={needsAttention(ticket) ? getTicketDeadline(ticket) : null}
                fieldWork={getTicketFieldWork(ticket)}
                highlighted={ticket.id === highlightTicketId}
                selected={ticket.id === selectedTicketId}
                dense={dense}
                now={now}
                onOpen={(opener) => onOpenTicket(ticket, opener)}
              />
            ))}
          </ul>
        )}

        {total !== null && total > tickets.length ? (
          // D4: el enlace a Mesa de ayuda espera a que acepte el filtro por suscriptor en la URL.
          <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Se muestran {formatInt(tickets.length)} de {formatInt(total)} tickets, los más urgentes
            primero.
          </p>
        ) : null}

        <p className="sr-only" role="status">
          {resultsAnnouncement}
        </p>
      </div>
    );
  }

  // Cabecera propia en una banda densa: título, franja de cifras, línea «sin plazo» y «Crear
  // ticket» (CA-2 ≤ 480 px a 1440; CA-10 ≤ 160 px desde el panel a 375, §9).
  return (
    <Card id={SUBSCRIBER_TICKETS_PANEL_ID} density="compact">
      <CardContent
        className={
          dense ? 'space-y-1.5 px-3 pb-2 pt-1.5 sm:px-4' : 'space-y-2 px-3 pb-3 pt-2 sm:px-4'
        }
      >
        {dense ? (
          // Vista dividida (CA-17): título y cifras en una línea; el aviso de orden queda como
          // texto accesible con un icono de ayuda, y «Crear ticket» va junto a las colas.
          <div className="flex min-w-0 items-center gap-1.5">
            {searchVisible ? (
              <>
                <h2 className="sr-only">Tickets</h2>
                <Input
                  type="search"
                  id={SEARCH_FIELD_ID}
                  aria-label="Buscar tickets por número o asunto"
                  placeholder="Número o asunto"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    onFiltersChange?.();
                  }}
                  containerClassName="min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-sm"
                  aria-label="Cerrar la búsqueda"
                  onClick={() => {
                    setSearch('');
                    setSearchOpen(false);
                    onFiltersChange?.();
                  }}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </>
            ) : (
              <>
                <h2 className="text-base font-semibold text-iwana-primary dark:text-white/90">
                  Tickets
                </h2>
                {showSummary ? (
                  <span className="text-xs tabular-nums text-iwana-neutral-700 dark:text-iwana-neutral-400">
                    <span aria-hidden="true">{formatInt(total ?? tickets.length)}</span>
                    <span className="sr-only">
                      {formatInt(total ?? tickets.length)} tickets en total
                    </span>
                  </span>
                ) : null}
                {showNoDeadlineNote ? (
                  <InfoHint label="Consultar el orden de los tickets sin plazo">
                    Estos tickets no tienen plazo de atención; se ordenan por prioridad.
                  </InfoHint>
                ) : null}
                <span className="flex-1" />
                {showSummary ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-sm"
                    aria-label="Buscar tickets"
                    onClick={() => setSearchOpen(true)}
                  >
                    <Search className="h-4 w-4" aria-hidden="true" />
                  </Button>
                ) : null}
              </>
            )}
            {showSummary ? (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-sm"
                    className="relative"
                    aria-label={
                      refinements.length === 0
                        ? 'Filtros'
                        : refinements.length === 1
                          ? 'Filtros, 1 activo'
                          : `Filtros, ${refinements.length} activos`
                    }
                  >
                    <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                    {refinements.length > 0 ? (
                      <span
                        aria-hidden="true"
                        className="absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-iwana-primary px-1 text-[11px] font-semibold text-white dark:bg-white dark:text-iwana-primary"
                      >
                        {refinements.length}
                      </span>
                    ) : null}
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  aria-label="Filtros de tickets"
                  className="w-64 space-y-3"
                >
                  <div className="space-y-1">
                    <label
                      htmlFor="subscriber-ticket-priority"
                      className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                    >
                      Prioridad
                    </label>
                    <Select
                      id="subscriber-ticket-priority"
                      aria-label="Prioridad"
                      value={priority}
                      options={PRIORITY_OPTIONS}
                      onChange={(event) => applyFilters({ priority: event.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="subscriber-ticket-type"
                      className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                    >
                      Tipo
                    </label>
                    <Select
                      id="subscriber-ticket-type"
                      aria-label="Tipo"
                      value={type}
                      options={TYPE_OPTIONS}
                      onChange={(event) => applyFilters({ type: event.target.value })}
                    />
                  </div>
                  <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                    Limpiar filtros
                  </Button>
                </PopoverContent>
              </Popover>
            ) : null}
            {actions ? <div className="flex shrink-0 items-center">{actions}</div> : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="order-1 text-base font-semibold text-iwana-primary dark:text-white/90">
              Tickets
            </h2>
            {figures.length > 0 ? (
              <div
                role="group"
                aria-label="Resumen de tickets"
                className="order-3 grid basis-full auto-cols-fr grid-flow-col gap-2 sm:order-2 sm:flex sm:basis-auto"
              >
                {figures}
              </div>
            ) : null}
            {showNoDeadlineNote ? (
              <p className="order-3 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Estos tickets no tienen plazo de atención; se ordenan por prioridad.
              </p>
            ) : null}
            {actions ? (
              <div className="order-2 ml-auto flex shrink-0 items-center gap-2 sm:order-4">
                {actions}
              </div>
            ) : null}
          </div>
        )}
        {content}
      </CardContent>
    </Card>
  );
}
