'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  Panel,
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DescriptionList,
  EmptyState,
  FieldList,
  FieldRow,
  SkeletonBlock,
} from '@iwana/ui';
import { CalendarClock, LifeBuoy, ReceiptText, Router } from 'lucide-react';
import type { BillingPolicyPreview } from '@iwana/shared';
import type { AssuranceTicket, Contract } from '@/lib/api-client';
import { assuranceApi, billingApi } from '@/lib/api-client';
import {
  formatAssuranceDateTime,
  getAssuranceTicketStatusLabel,
  getAssuranceTicketStatusVariant,
} from '@/components/assurance/assurance-labels';
import { useOptionalAgendaTimeZone } from '@/components/scheduling/agenda-zone';
import { formatWfmDateTimeOrUnavailable } from '@/components/scheduling/scheduling-ui';
import { formatBillingMoney } from '@/components/billing/billing-copy';
import {
  getSerializedAssetStatusBadgeVariant,
  getSerializedAssetStatusLabel,
} from '@/components/inventory/inventory-labels';
import { compareTickets, needsAttention } from '@/components/assurance/assurance-ticket-model';
import {
  isOpenVisitEntry,
  loadSubscriberVisitEntries,
  type VisitEntry,
} from './SubscriberVisitsSection';
import { formatBillingDate } from './billing-cycle-ui';
import { useContractPlan } from './use-contract-plan';
import type { SubscriberEquipmentLoad } from './use-subscriber-equipment';

const MAX_ROWS = 3;

/**
 * Comparte la lectura en curso entre tarjetas de la misma ficha (Tickets activos y
 * Actividad piden lo mismo al montar): una sola llamada y el mismo resultado o error.
 * Al resolverse se olvida, así «Reintentar» siempre vuelve a consultar.
 */
function shareInFlight<T>(load: (subscriberId: string) => Promise<T>) {
  const inFlight = new Map<string, Promise<T>>();
  return (subscriberId: string): Promise<T> => {
    const current = inFlight.get(subscriberId);
    if (current) return current;
    const request = load(subscriberId).finally(() => inFlight.delete(subscriberId));
    inFlight.set(subscriberId, request);
    return request;
  };
}

/** Tickets del suscriptor (hasta 100), compartidos entre tarjetas. */
export const loadSubscriberTickets = shareInFlight(
  async (subscriberId: string): Promise<AssuranceTicket[]> =>
    (await assuranceApi.tickets.list({ subscriberId, limit: 100, order: 'urgency' })).data,
);

/** Visitas del suscriptor, compartidas entre tarjetas. */
export const loadSubscriberVisits = shareInFlight(loadSubscriberVisitEntries);

export type LoadState<T> = { data: T | null; error: boolean; loading: boolean; reload: () => void };

/** Lectura de una tarjeta de la Vista general; `enabled=false` no llama a la API. */
export function useCardLoad<T>(load: () => Promise<T>, enabled: boolean): LoadState<T> {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ data: T | null; error: boolean; loading: boolean }>({
    data: null,
    error: false,
    loading: enabled,
  });
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setState((prev) => ({ ...prev, error: false, loading: true }));
    load().then(
      (data) => {
        if (active) setState({ data, error: false, loading: false });
      },
      () => {
        if (active) setState({ data: null, error: true, loading: false });
      },
    );
    return () => {
      active = false;
    };
  }, [load, enabled, revision]);
  return { ...state, reload };
}

/** Cabecera visible en todos los estados; el foco vuelve al título tras reintentar (§8.3). */
export function RemoteCard<T>({
  title,
  titleAddon,
  actions,
  load,
  errorTitle,
  errorDescription,
  lead,
  titleRef: externalTitleRef,
  children,
}: {
  title: string;
  titleAddon?: ReactNode;
  actions?: ReactNode;
  load: LoadState<T>;
  errorTitle: string;
  errorDescription?: string;
  /** Contenido fijo antes del cuerpo remoto (p. ej. un formulario); se ve en todos los estados. */
  lead?: ReactNode;
  /** Permite que la ficha lleve el foco al título desde otra acción. */
  titleRef?: RefObject<HTMLHeadingElement | null>;
  children: (data: T) => ReactNode;
}) {
  const ownTitleRef = useRef<HTMLHeadingElement>(null);
  const titleRef = externalTitleRef ?? ownTitleRef;
  const retried = useRef(false);
  useEffect(() => {
    if (retried.current && !load.loading) {
      retried.current = false;
      titleRef.current?.focus();
    }
  }, [load.loading, titleRef]);
  return (
    <Panel
      title={title}
      titleRef={titleRef}
      density="compact"
      busy={load.loading}
      actions={
        titleAddon || actions ? (
          <>
            {titleAddon}
            {actions}
          </>
        ) : undefined
      }
    >
      {lead}
      {load.loading ? (
        <DescriptionList loading columns={1} skeletonPairs={3} />
      ) : load.error ? (
        <Alert
          variant="error"
          action={
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                retried.current = true;
                load.reload();
              }}
            >
              Reintentar
            </Button>
          }
        >
          <AlertTitle>{errorTitle}</AlertTitle>
          <AlertDescription>{errorDescription}</AlertDescription>
        </Alert>
      ) : load.data !== null ? (
        children(load.data)
      ) : null}
    </Panel>
  );
}

function GoToLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" onClick={onClick}>
      {label}
    </Button>
  );
}

// ── Siguiente cobro (D5): fechas de MOD14 + precio mensual del contrato ──────

function NextChargeBody({
  preview,
  contract,
}: {
  preview: BillingPolicyPreview;
  contract: Contract;
}) {
  const plan = useContractPlan(contract);
  const next = preview.cycles[0]?.items[0];
  if (!next) {
    return (
      <EmptyState
        variant="block"
        icon={<ReceiptText />}
        title="Aún no hay una fecha de cobro estimada"
        message="La fecha aparece cuando la política de facturación la calcule."
      />
    );
  }
  return (
    <FieldList>
      <FieldRow label="Periodo">
        {`${formatBillingDate(next.periodStart)} a ${formatBillingDate(next.periodEnd)}`}
      </FieldRow>
      <FieldRow label="Generación">{formatBillingDate(next.generationDate)}</FieldRow>
      <FieldRow label="Vencimiento">{formatBillingDate(next.dueDate)}</FieldRow>
      <FieldRow label="Valor mensual" mono empty={plan.price === undefined && !plan.loading}>
        {plan.price !== undefined
          ? formatBillingMoney(plan.price)
          : plan.loading
            ? 'Consultando plan…'
            : null}
      </FieldRow>
    </FieldList>
  );
}

export function SubscriberNextChargeCard({
  contract,
  onOpenBilling,
}: {
  /** Primer contrato activo; sin él no hay cobro que estimar. */
  contract: Contract | null;
  onOpenBilling: () => void;
}) {
  const contractId = contract?.id ?? null;
  const loadPreview = useCallback(
    () => billingApi.preview({ contractId: contractId ?? undefined }),
    [contractId],
  );
  const load = useCardLoad(loadPreview, contractId !== null);
  const titleAddon = <Badge variant="neutral">Estimado</Badge>;
  if (!contract) {
    return (
      <Panel title="Siguiente cobro">
        <EmptyState
          variant="block"
          icon={<ReceiptText />}
          title="Sin servicio activo para estimar el cobro"
          message="El estimado se calcula con el primer servicio activo."
        />
      </Panel>
    );
  }
  return (
    <RemoteCard
      title="Siguiente cobro"
      titleAddon={titleAddon}
      actions={<GoToLink label="Ver facturación" onClick={onOpenBilling} />}
      load={load}
      errorTitle="No pudimos estimar el siguiente cobro"
    >
      {(preview) => <NextChargeBody preview={preview} contract={contract} />}
    </RemoteCard>
  );
}

// ── Tickets activos ───────────────────────────────────────────────────────────

export function SubscriberActiveTicketsCard({
  subscriberId,
  onOpenSupport,
}: {
  subscriberId: string;
  onOpenSupport: () => void;
}) {
  const loadTickets = useCallback(async (): Promise<AssuranceTicket[]> => {
    return (await loadSubscriberTickets(subscriberId)).filter(needsAttention).sort(compareTickets);
  }, [subscriberId]);
  const load = useCardLoad(loadTickets, true);
  return (
    <RemoteCard
      title="Tickets activos"
      actions={<GoToLink label="Ver soporte" onClick={onOpenSupport} />}
      load={load}
      errorTitle="No pudimos cargar los tickets activos"
    >
      {(tickets) =>
        tickets.length === 0 ? (
          <EmptyState
            variant="block"
            icon={<LifeBuoy />}
            title="Sin tickets activos"
            message="Los tickets abiertos del suscriptor aparecerán aquí."
          />
        ) : (
          <OverviewList
            total={tickets.length}
            rows={tickets.slice(0, MAX_ROWS).map((ticket) => ({
              key: ticket.id,
              title: ticket.subject,
              detail: `Abierto ${formatAssuranceDateTime(ticket.createdAt)}`,
              badge: (
                <Badge variant={getAssuranceTicketStatusVariant(ticket.status)}>
                  {getAssuranceTicketStatusLabel(ticket.status)}
                </Badge>
              ),
            }))}
            moreLabel={(count) =>
              `Y ${count} ${count === 1 ? 'ticket activo más' : 'tickets activos más'}.`
            }
          />
        )
      }
    </RemoteCard>
  );
}

// ── Visitas abiertas ──────────────────────────────────────────────────────────

export function SubscriberOpenVisitsCard({
  subscriberId,
  onOpenSupport,
}: {
  subscriberId: string;
  onOpenSupport: () => void;
}) {
  const loadVisits = useCallback(
    async (): Promise<VisitEntry[]> =>
      (await loadSubscriberVisits(subscriberId)).filter(isOpenVisitEntry),
    [subscriberId],
  );
  const load = useCardLoad(loadVisits, true);
  const timeZone = useOptionalAgendaTimeZone();
  return (
    <RemoteCard
      title="Visitas abiertas"
      actions={<GoToLink label="Ver soporte" onClick={onOpenSupport} />}
      load={load}
      errorTitle="No pudimos cargar las visitas abiertas"
    >
      {(visits) =>
        visits.length === 0 ? (
          <EmptyState
            variant="block"
            icon={<CalendarClock />}
            title="Sin visitas abiertas"
            message="Las visitas pendientes o agendadas aparecerán aquí."
          />
        ) : (
          <OverviewList
            total={visits.length}
            rows={visits.slice(0, MAX_ROWS).map((visit) => ({
              key: visit.key,
              title: visit.workType,
              detail: visit.date
                ? formatWfmDateTimeOrUnavailable(visit.date, timeZone)
                : 'Sin fecha agendada',
              badge: <Badge variant={visit.statusVariant}>{visit.statusLabel}</Badge>,
            }))}
            moreLabel={(count) =>
              `Y ${count} ${count === 1 ? 'visita abierta más' : 'visitas abiertas más'}.`
            }
          />
        )
      }
    </RemoteCard>
  );
}

// ── Equipos instalados (spec 2026-11-16 equipos del suscriptor D1, §2.2) ───────

/** Mensaje del vacío de equipos, compartido con la pestaña Equipos (§2.3). */
export const SUBSCRIBER_EQUIPMENT_EMPTY_TITLE = 'Este suscriptor no tiene equipos registrados';
export const SUBSCRIBER_EQUIPMENT_EMPTY_DESCRIPTION =
  'Los equipos se registran con la orden de trabajo de instalación.';

/**
 * Hasta 3 equipos con comodato abierto. Lee la misma respuesta que la pestaña Equipos: la
 * ficha hace una sola llamada y la comparte (CA-1, CA-3).
 */
export function SubscriberInstalledEquipmentCard({
  equipment,
  onOpenEquipment,
}: {
  equipment: SubscriberEquipmentLoad;
  onOpenEquipment: () => void;
}) {
  const load: LoadState<SubscriberEquipmentLoad['equipment']> = {
    data: equipment.equipment,
    error: equipment.error !== null,
    loading: equipment.loading,
    reload: equipment.reload,
  };
  return (
    <RemoteCard
      title="Equipos instalados"
      actions={<GoToLink label="Ver todo" onClick={onOpenEquipment} />}
      load={load}
      errorTitle="No pudimos cargar los equipos instalados"
    >
      {(items) => {
        const installed = (items ?? []).filter((item) => item.removedAt === null);
        if (!items || items.length === 0) {
          return (
            <EmptyState
              variant="block"
              icon={<Router />}
              title={SUBSCRIBER_EQUIPMENT_EMPTY_TITLE}
              message={SUBSCRIBER_EQUIPMENT_EMPTY_DESCRIPTION}
            />
          );
        }
        if (installed.length === 0) {
          return (
            <EmptyState
              variant="block"
              icon={<Router />}
              title="Sin equipos instalados"
              message="Los equipos retirados están en la pestaña Equipos."
            />
          );
        }
        return (
          <OverviewList
            total={installed.length}
            rows={installed.slice(0, MAX_ROWS).map((item) => ({
              key: item.loanId,
              title: item.model ?? item.itemName,
              detail: item.serialNumber ? `Serial ${item.serialNumber}` : 'Sin serial',
              badge: (
                <Badge variant={getSerializedAssetStatusBadgeVariant(item.status)}>
                  {getSerializedAssetStatusLabel(item.status)}
                </Badge>
              ),
            }))}
            moreLabel={(count) =>
              `Y ${count} ${count === 1 ? 'equipo instalado más' : 'equipos instalados más'}.`
            }
          />
        );
      }}
    </RemoteCard>
  );
}

function OverviewList({
  rows,
  total,
  moreLabel,
}: {
  rows: Array<{ key: string; title: string; detail: string; badge: ReactNode }>;
  total: number;
  moreLabel: (count: number) => string;
}) {
  const hidden = total - rows.length;
  return (
    <>
      <ul className="divide-y divide-line-subtle">
        {rows.map((row) => (
          <li key={row.key} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-iwana-primary dark:text-white/90">
                {row.title}
              </p>
              <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                {row.detail}
              </p>
            </div>
            <span className="shrink-0">{row.badge}</span>
          </li>
        ))}
      </ul>
      {hidden > 0 ? (
        <p className="pt-2 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {moreLabel(hidden)}
        </p>
      ) : null}
    </>
  );
}
