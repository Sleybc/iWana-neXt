'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, FileText, Plus, Wifi } from 'lucide-react';
import {
  Panel,
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  EmptyState,
  FieldList,
  FieldRow,
  FilterChip,
} from '@iwana/ui';
import { AccessPermissionKey } from '@iwana/shared';
import type { LifecycleAction } from '@iwana/shared';
import type { Contract, ContractStatus, Subscriber360Response } from '@/lib/api-client';
import { ApiError, commercialApi, contractsApi } from '@/lib/api-client';
import { ContractCard } from './ContractCard';
import { ConvertExpedienteToContractDialog } from './ConvertExpedienteToContractDialog';
import {
  RestrictedByRole,
  useSubscriberActionAccess,
  useSubscriberFieldAccess,
} from './subscriber-field-access';
import { ActivateServiceDialog } from './ActivateServiceDialog';
import { useBillingCycles } from './use-billing-cycles';
import { contractDetailHref, newContractHref, useOptionalRouter } from './use-subscriber-360';
import { usePermissions } from '@/components/access-control/permissions-context';

// ── Tipos y constantes ────────────────────────────────────────────────────────

type ServiceFilter =
  | 'todos'
  | 'activos'
  | 'borradores'
  | 'suspendidos'
  | 'terminados'
  | 'archivados';

const CHIP_LABELS: Record<ServiceFilter, string> = {
  todos: 'Todos',
  activos: 'Activos',
  borradores: 'Borradores',
  suspendidos: 'Suspendidos',
  terminados: 'Terminados',
  archivados: 'Archivados',
};

const CHIP_STATUSES: Record<ServiceFilter, ContractStatus[] | null> = {
  todos: null, // null = todos excepto ARCHIVED (default)
  activos: ['ACTIVE'],
  borradores: ['DRAFT'],
  suspendidos: ['SUSPENDED'],
  terminados: ['TERMINATED'],
  archivados: ['ARCHIVED'],
};

/** Parámetro de URL del filtro: recargar o compartir el enlace conserva el estado elegido. */
const FILTER_PARAM = 'estado';

function isFilterChip(value: string | null): value is ServiceFilter {
  return value !== null && Object.prototype.hasOwnProperty.call(CHIP_LABELS, value);
}

function readFilterFromUrl(): ServiceFilter {
  if (typeof window === 'undefined') return 'todos';
  const value = new URLSearchParams(window.location.search).get(FILTER_PARAM);
  return isFilterChip(value) ? value : 'todos';
}

// ── Props ─────────────────────────────────────────────────────────────────────

interface ServiciosTabProps {
  subscriber360: Subscriber360Response;
  onReload: () => Promise<void>;
  onOpenLifecycle: (action: LifecycleAction, contractId?: string) => void;
}

// ── Componente principal ──────────────────────────────────────────────────────

export function ServiciosTab({ subscriber360, onReload, onOpenLifecycle }: ServiciosTabProps) {
  const { subscriber, contracts, expedienteSummary } = subscriber360;
  const { hasPermission } = usePermissions();
  const fieldAccess = useSubscriberFieldAccess();
  const { manageContracts: canManageContracts } = useSubscriberActionAccess();
  const canReadPrivacy = hasPermission(AccessPermissionKey.PRIVACY_READ);
  const privacyRestricted = subscriber.privacyRestricted;

  const [activeChip, setActiveChipState] = useState<ServiceFilter>(readFilterFromUrl);
  // replaceState mantiene el historial limpio; Next.js lo sincroniza con useSearchParams, así
  // que cambiar de pestaña en la ficha conserva el filtro.
  const setActiveChip = (chip: ServiceFilter) => {
    setActiveChipState(chip);
    const url = new URL(window.location.href);
    if (chip === 'todos') url.searchParams.delete(FILTER_PARAM);
    else url.searchParams.set(FILTER_PARAM, chip);
    window.history.replaceState(window.history.state, '', url);
  };
  const [showExpedientePanel, setShowExpedientePanel] = useState(false);
  const [showConvertDialog, setShowConvertDialog] = useState(false);
  // Detalle y alta de servicio viven en página propia (spec MOD05 UISP §3 E, CA-5).
  const router = useOptionalRouter();
  const [activatingContract, setActivatingContract] = useState<Contract | null>(null);
  const [activationFocusId, setActivationFocusId] = useState<string | null>(null);
  useEffect(() => {
    if (
      !activationFocusId ||
      !contracts.some(
        (contract) => contract.id === activationFocusId && contract.status === 'ACTIVE',
      )
    )
      return;
    const card = document.getElementById(`subscriber-contract-${activationFocusId}`);
    if (card) {
      card.focus();
      setActivationFocusId(null);
    }
  }, [contracts, activationFocusId]);
  const billingCycles = useBillingCycles();
  const [transitionError, setTransitionError] = useState<{
    title: string;
    description: string;
    action?: 'dismiss';
  } | null>(null);

  // Resolución puntual por ID (sin soft-cap / prefetch de catálogo).
  const [planNameById, setPlanNameById] = useState<Record<string, string>>({});
  const [productNameById, setProductNameById] = useState<Record<string, string>>({});
  const [serviceNameById, setServiceNameById] = useState<Record<string, string>>({});

  useEffect(() => {
    const planIds = new Set<string>();
    const productIds = new Set<string>();
    const serviceIds = new Set<string>();

    if (expedienteSummary?.interestedPlanId) {
      planIds.add(expedienteSummary.interestedPlanId);
    }
    for (const id of expedienteSummary?.additionalProductIds ?? []) {
      productIds.add(id);
    }
    for (const id of expedienteSummary?.additionalServiceIds ?? []) {
      serviceIds.add(id);
    }

    if (planIds.size === 0 && productIds.size === 0 && serviceIds.size === 0) {
      return;
    }

    let cancelled = false;

    void (async () => {
      const planEntries = await Promise.all(
        [...planIds].map(async (id) => {
          try {
            const plan = await commercialApi.getPlanById(id);
            return [
              id,
              `${plan.name} (${plan.technology} · ${plan.downloadSpeedMbps}/${plan.uploadSpeedMbps} Mbps)`,
            ] as const;
          } catch {
            return [id, id] as const;
          }
        }),
      );

      const productEntries = await Promise.all(
        [...productIds].map(async (id) => {
          try {
            const item = await commercialApi.getCatalogItemById(id);
            return [id, item.name] as const;
          } catch {
            return [id, id] as const;
          }
        }),
      );

      const serviceEntries = await Promise.all(
        [...serviceIds].map(async (id) => {
          try {
            const item = await commercialApi.getCatalogItemById(id);
            return [id, item.name] as const;
          } catch {
            return [id, id] as const;
          }
        }),
      );

      if (cancelled) {
        return;
      }

      setPlanNameById(Object.fromEntries(planEntries));
      setProductNameById(Object.fromEntries(productEntries));
      setServiceNameById(Object.fromEntries(serviceEntries));
    })();

    return () => {
      cancelled = true;
    };
  }, [expedienteSummary]);

  /** Resuelve un ID de plan a su nombre legible. */
  const resolvePlanName = (id: string | null): string => {
    if (!id) return '—';
    return planNameById[id] ?? id;
  };

  /** Resuelve una lista de IDs de productos a nombres legibles. */
  const resolveProductNames = (ids: string[]): string => {
    if (!ids.length) return '—';
    const names = ids.map((id) => productNameById[id]).filter(Boolean);
    return names.length ? names.join(', ') : '—';
  };

  /** Resuelve una lista de IDs de servicios a nombres legibles. */
  const resolveServiceNames = (ids: string[]): string => {
    if (!ids.length) return '—';
    const names = ids.map((id) => serviceNameById[id]).filter(Boolean);
    return names.length ? names.join(', ') : '—';
  };

  // ── Filtrado de contratos ─────────────────────────────────────────────────
  const filteredContracts = contracts.filter((c) => {
    const allowed = CHIP_STATUSES[activeChip];
    if (allowed === null) {
      // "Todos" excluye ARCHIVED por defecto
      return c.status !== 'ARCHIVED';
    }
    return allowed.includes(c.status);
  });

  // ── Acciones de transición ────────────────────────────────────────────────
  const handleTransition = async (
    id: string,
    action: 'activate' | 'suspend' | 'reactivate' | 'terminate' | 'archive',
  ) => {
    setTransitionError(null);
    if (action === 'activate') {
      const contract = contracts.find((item) => item.id === id);
      if (contract) setActivatingContract(contract);
      return;
    }
    if (action === 'suspend' || action === 'reactivate' || action === 'terminate') {
      onOpenLifecycle(
        action === 'suspend' ? 'SUSPEND' : action === 'reactivate' ? 'REACTIVATE' : 'TERMINATE',
        id,
      );
      return;
    }

    try {
      await contractsApi[action](id);
      await onReload();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === 'SUBSCRIBER_CANCELLED') {
        setTransitionError({
          title: 'No puedes crear ni activar servicios',
          description: 'No puedes crear ni activar servicios para un suscriptor cancelado.',
          action: 'dismiss',
        });
        return;
      }
      const message = err instanceof ApiError ? err.message : 'Error al cambiar estado.';
      setTransitionError({
        title: 'No fue posible cambiar el servicio',
        description: message,
      });
    }
  };

  const handleRemove = async (id: string) => {
    setTransitionError(null);
    try {
      await contractsApi.remove(id);
      await onReload();
    } catch (err) {
      setTransitionError({
        title: 'No fue posible eliminar el borrador',
        description: err instanceof ApiError ? err.message : 'Error al eliminar el servicio.',
      });
    }
  };

  // ── Caso: sin contratos y con expediente con plan de interés ─────────────
  const canConvertFromExpediente =
    contracts.length === 0 && (expedienteSummary?.interestedPlanId ?? null) !== null;

  // ── Conteos por estado: solo se ofrecen los chips con servicios ──────────
  const chipCounts = Object.fromEntries(
    (Object.keys(CHIP_LABELS) as ServiceFilter[]).map((chip) => {
      const allowed = CHIP_STATUSES[chip];
      return [
        chip,
        contracts.filter((c) =>
          allowed === null ? c.status !== 'ARCHIVED' : allowed.includes(c.status),
        ).length,
      ];
    }),
  ) as Record<ServiceFilter, number>;
  const stateChips = (Object.keys(CHIP_LABELS) as ServiceFilter[]).filter(
    (chip) => chip !== 'todos' && chipCounts[chip] > 0,
  );
  // Con un solo estado el filtro no aporta nada: la fila se oculta.
  const showChips = stateChips.length > 1;

  const addServiceButton = (variant: 'primary' | 'secondary') => (
    <Button asChild variant={variant}>
      <Link href={newContractHref(subscriber.id)}>
        <Plus className="h-4 w-4" aria-hidden />
        Agregar servicio
      </Link>
    </Button>
  );

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      <Panel
        title="Servicios contratados"
        description="Estado, plan y precio de cada servicio del suscriptor."
        actions={
          contracts.length > 0 && !privacyRestricted && canManageContracts
            ? addServiceButton('secondary')
            : undefined
        }
      >
        <div className="space-y-4">
          {/* Hay servicios, pero ninguno vigente (el vacío ya lo dice cuando no hay ninguno). */}
          {contracts.length > 0 && subscriber.hasLiveContracts === false && (
            <Alert variant="neutral" live="off">
              <AlertTitle>Sin servicios vigentes</AlertTitle>
              <AlertDescription>Ningún servicio está activo ni suspendido.</AlertDescription>
            </Alert>
          )}
          {transitionError && (
            <Alert
              variant="error"
              live="assertive"
              action={
                transitionError.action ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setTransitionError(null)}
                  >
                    Cerrar
                  </Button>
                ) : undefined
              }
            >
              <AlertTitle>{transitionError.title}</AlertTitle>
              <AlertDescription>{transitionError.description}</AlertDescription>
            </Alert>
          )}
          {billingCycles.error ? (
            <Alert
              variant="error"
              action={
                <Button type="button" variant="secondary" onClick={billingCycles.retry}>
                  Reintentar
                </Button>
              }
            >
              <AlertTitle>No pudimos cargar los ciclos de facturación</AlertTitle>
            </Alert>
          ) : null}

          {/* Sin servicios: oportunidad con plan → crear con ese plan; si no, primer servicio. */}
          {contracts.length === 0 && privacyRestricted && (
            <EmptyState
              variant="embedded"
              icon={<Wifi />}
              title="Los servicios de este suscriptor no se pueden consultar"
              message="Sus datos están bloqueados por una solicitud de privacidad."
            />
          )}
          {canConvertFromExpediente && !privacyRestricted && (
            <EmptyState
              variant="embedded"
              icon={<FileText />}
              title="Hay un plan de interés listo para contratar"
              message={`${resolvePlanName(expedienteSummary?.interestedPlanId ?? null)} quedó registrado en la oportunidad. Crea el servicio con ese plan.`}
              action={
                canManageContracts ? (
                  <Button type="button" onClick={() => setShowConvertDialog(true)}>
                    Crear servicio con este plan
                  </Button>
                ) : undefined
              }
            />
          )}
          {contracts.length === 0 && !canConvertFromExpediente && !privacyRestricted && (
            <EmptyState
              variant="embedded"
              icon={<Wifi />}
              title="Este suscriptor aún no tiene servicios"
              message="Agrega el primer servicio para empezar a prestarle internet y facturarle."
              action={canManageContracts ? addServiceButton('primary') : undefined}
            />
          )}

          {/* Interés de la oportunidad (solo lectura), solo antes del primer servicio. */}
          {expedienteSummary && !privacyRestricted && contracts.length === 0 && (
            <Card variant="soft" density="compact">
              <CardContent>
                <Button
                  type="button"
                  variant="ghost"
                  aria-expanded={showExpedientePanel}
                  onClick={() => setShowExpedientePanel((prev) => !prev)}
                  className="w-full justify-start"
                >
                  <FileText className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="flex-1 text-left">Interés comercial de la oportunidad</span>
                  {showExpedientePanel ? (
                    <ChevronUp className="h-4 w-4" aria-hidden />
                  ) : (
                    <ChevronDown className="h-4 w-4" aria-hidden />
                  )}
                </Button>

                {showExpedientePanel && (
                  <FieldList columns={2}>
                    <FieldRow label="Plan de interés">
                      {resolvePlanName(expedienteSummary.interestedPlanId)}
                    </FieldRow>
                    {(expedienteSummary.additionalProductIds?.length ?? 0) > 0 && (
                      <FieldRow label="Productos adicionales">
                        {resolveProductNames(expedienteSummary.additionalProductIds ?? [])}
                      </FieldRow>
                    )}
                    {(expedienteSummary.additionalServiceIds?.length ?? 0) > 0 && (
                      <FieldRow label="Servicios adicionales">
                        {resolveServiceNames(expedienteSummary.additionalServiceIds ?? [])}
                      </FieldRow>
                    )}
                    {!fieldAccess.personal ? (
                      <FieldRow label="Notas comerciales">
                        <RestrictedByRole />
                      </FieldRow>
                    ) : expedienteSummary.commercialNotes ? (
                      <FieldRow label="Notas comerciales">
                        {expedienteSummary.commercialNotes}
                      </FieldRow>
                    ) : null}
                  </FieldList>
                )}
              </CardContent>
            </Card>
          )}

          {/* Lista de servicios */}
          {contracts.length > 0 && (
            <>
              {showChips && (
                <div
                  role="group"
                  aria-label="Filtrar servicios por estado"
                  className="flex flex-wrap gap-2"
                >
                  {(['todos', ...stateChips] as ServiceFilter[]).map((chip) => (
                    <FilterChip
                      key={chip}
                      pressed={activeChip === chip}
                      onClick={() => setActiveChip(chip)}
                      count={chipCounts[chip]}
                    >
                      {CHIP_LABELS[chip]}
                    </FilterChip>
                  ))}
                </div>
              )}

              {filteredContracts.length === 0 ? (
                <EmptyState
                  variant="embedded"
                  title="No hay servicios en este estado"
                  message={
                    activeChip === 'todos'
                      ? 'Todos los servicios de este suscriptor están archivados.'
                      : 'Cambia el filtro para ver los demás servicios.'
                  }
                  action={
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setActiveChip(activeChip === 'todos' ? 'archivados' : 'todos')}
                    >
                      {activeChip === 'todos' ? 'Ver archivados' : 'Ver todos'}
                    </Button>
                  }
                />
              ) : (
                // Dos columnas desde xl: con el sidebar, en lg cada tarjeta quedaría muy angosta.
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  {filteredContracts.map((contract) => (
                    <ContractCard
                      key={contract.id}
                      contract={contract}
                      billingCycles={billingCycles.cycles}
                      billingCyclesLoading={billingCycles.loading}
                      onTransition={handleTransition}
                      onRemove={handleRemove}
                      onViewDetail={(contract) =>
                        router?.push(contractDetailHref(subscriber.id, contract.id))
                      }
                      privacyRestricted={privacyRestricted}
                      anonymizedRequestId={subscriber.anonymizedRequestId}
                      canReadPrivacy={canReadPrivacy}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </Panel>

      {activatingContract ? (
        <ActivateServiceDialog
          contract={activatingContract}
          onClose={() => setActivatingContract(null)}
          onSuccess={async () => {
            setActivationFocusId(activatingContract.id);
            setActiveChip('todos');
            setActivatingContract(null);
            await onReload();
          }}
        />
      ) : null}

      {/* Diálogo convertir expediente a contrato */}
      {showConvertDialog && expedienteSummary && !privacyRestricted && (
        <ConvertExpedienteToContractDialog
          subscriberId={subscriber.id}
          personType={subscriber.personType}
          expedienteSummary={expedienteSummary}
          onClose={() => setShowConvertDialog(false)}
          onSuccess={async () => {
            setShowConvertDialog(false);
            await onReload();
          }}
        />
      )}
    </div>
  );
}
