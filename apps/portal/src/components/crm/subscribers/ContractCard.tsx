'use client';

import {
  ContractStatusBadge,
  Button,
  Card,
  CardContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SkeletonBlock,
} from '@iwana/ui';
import { formatBillingMoney } from '@/components/billing/billing-copy';
import { useState } from 'react';
import { CalendarDays, ChevronRight, MapPin, MoreVertical, PlayCircle, Trash2 } from 'lucide-react';
import type { BillingCycleOption, Contract } from '@/lib/api-client';
import { useSubscriberFieldAccess } from './subscriber-field-access';
import { CONTRACT_ACTIONS_BY_STATUS, type TransitionAction } from './contract-actions';
import { formatContractAlias, formatRestrictableLocation } from './subscriber-ui';
import { useSubscriberActionAccess } from './subscriber-field-access';
import { PrivacyAnonymizedBadge } from '@/components/privacy/PrivacyAnonymizedBadge';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import { formatLifecycleDate, lifecycleReasonLabel } from './subscriber-lifecycle-ui';
import { CUTOFF_LABEL, findBillingCycle, formatBillingDate } from './billing-cycle-ui';
import { useContractPlan } from './use-contract-plan';
import { BillingCycleMissingNotice } from './contract-auto-creation-ui';

// ── Colores y labels por estado ───────────────────────────────────────────────

// ── Props ─────────────────────────────────────────────────────────────────────

interface ContractCardProps {
  contract: Contract;
  billingCycles?: BillingCycleOption[];
  billingCyclesLoading?: boolean;
  onTransition: (id: string, action: TransitionAction) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onViewDetail: (contract: Contract) => void;
  privacyRestricted?: boolean;
  anonymizedRequestId?: string | null;
  canReadPrivacy?: boolean;
}

// ── Componente ────────────────────────────────────────────────────────────────

export function ContractCard({
  contract,
  billingCycles = [],
  billingCyclesLoading = false,
  onTransition,
  onRemove,
  onViewDetail,
  privacyRestricted = false,
  anonymizedRequestId,
  canReadPrivacy = false,
}: ContractCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { address: addressAllowed } = useSubscriberFieldAccess();

  // «Activar» vive como botón visible en el pie del borrador; el menú no lo repite.
  const access = useSubscriberActionAccess();
  const canRunAction = (action: TransitionAction) =>
    action === 'activate'
      ? access.manageContracts
      : action === 'archive'
        ? access.overrideContracts
        : access.manageStatus;
  const actions = CONTRACT_ACTIONS_BY_STATUS[contract.status].filter(
    (item) => item.action !== 'activate' && canRunAction(item.action),
  );
  const canRemoveDraft = access.manageContracts && contract.status === 'DRAFT';

  const handleAction = async (action: TransitionAction) => {
    setMenuOpen(false);
    setBusy(true);
    try {
      await onTransition(contract.id, action);
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setMenuOpen(false);
    setBusy(true);
    try {
      await onRemove(contract.id);
    } finally {
      setBusy(false);
    }
  };

  const plan = useContractPlan(contract);
  const isArchived = contract.status === 'ARCHIVED';
  const serviceName =
    privacyRestricted || contract.titularAnonymizedAt
      ? 'servicio'
      : formatContractAlias(contract.alias) || plan.name;

  const actionServiceName =
    privacyRestricted || contract.titularAnonymizedAt
      ? null
      : formatContractAlias(contract.alias) ||
        (plan.loading || plan.name === 'Plan no disponible' ? null : plan.name);
  const actionsLabel = actionServiceName
    ? `Acciones de ${actionServiceName}`
    : 'Acciones de este servicio';

  const locationLine = [
    formatRestrictableLocation(contract.installationCity, {
      privacyRestricted,
      anonymizedAt: contract.titularAnonymizedAt,
      addressAllowed,
    }),
    privacyDisplayValue(contract.titularAnonymizedAt ? null : contract.installationAddress, {
      anonymizedAt: contract.titularAnonymizedAt,
      emptyValue: contract.titularAnonymizedAt ? 'Anonimizado' : '',
    }),
  ]
    .filter(Boolean)
    .join(' · ');

  const nextCutoff = findBillingCycle(billingCycles, contract.billingCycleDay);

  return (
    // Pozo dentro del panel «Servicios contratados»: sin sombra (nunca card sobre card).
    <Card
      variant="soft"
      density="compact"
      id={`subscriber-contract-${contract.id}`}
      tabIndex={-1}
      className="relative flex h-full flex-col"
    >
      <CardContent className="flex flex-1 flex-col">
        {/* Cabecera */}
        <div className="flex flex-wrap items-start gap-3">
          {/* Con menos de 10rem para el texto, el estado y el menú bajan de línea. */}
          <div className="min-w-0 flex-1 basis-40">
            {/* Alias */}
            <p className="break-words font-semibold text-iwana-primary dark:text-white/90">
              {privacyDisplayValue(
                privacyRestricted || contract.titularAnonymizedAt
                  ? null
                  : formatContractAlias(contract.alias) || null,
                {
                  privacyRestricted,
                  anonymizedAt: contract.titularAnonymizedAt,
                },
              )}
            </p>
            <PrivacyAnonymizedBadge
              anonymizedAt={contract.titularAnonymizedAt}
              anonymizedRequestId={anonymizedRequestId}
              canReadPrivacy={canReadPrivacy}
            />
            {/* Plan */}
            <p className="mt-0.5 break-words text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {plan.name}
            </p>
            {/* Mientras se resuelve el plan, skeleton con la forma del dato (no texto de espera). */}
            <div className="mt-1 text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {plan.downloadSpeedMbps !== undefined || plan.uploadSpeedMbps !== undefined ? (
                <>
                  {plan.downloadSpeedMbps !== undefined && `↓ ${plan.downloadSpeedMbps} Mbps`}
                  {plan.downloadSpeedMbps !== undefined &&
                    plan.uploadSpeedMbps !== undefined &&
                    ' · '}
                  {plan.uploadSpeedMbps !== undefined && `↑ ${plan.uploadSpeedMbps} Mbps`}
                </>
              ) : plan.loading ? (
                <>
                  <SkeletonBlock className="h-4 w-32 rounded-md" />
                  <span className="sr-only">Cargando velocidad</span>
                </>
              ) : (
                'Velocidad no disponible'
              )}
            </div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {plan.price !== undefined ? (
                `${formatBillingMoney(plan.price)}/mes`
              ) : plan.loading ? (
                <>
                  <SkeletonBlock className="h-5 w-24 rounded-md" />
                  <span className="sr-only">Cargando precio</span>
                </>
              ) : (
                'Precio no disponible'
              )}
            </div>
            {plan.priceFromCatalog ? (
              <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Precio actual del plan
              </p>
            ) : null}
          </div>

          <div className="ml-auto flex items-start gap-3">
            {/* Badge estado */}
            <ContractStatusBadge status={contract.status} />

            {/* Menú de acciones */}
            {!privacyRestricted && !isArchived && (actions.length > 0 || canRemoveDraft) && (
              <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-lg"
                    disabled={busy}
                    aria-label={actionsLabel}
                  >
                    <MoreVertical className="h-4 w-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={8} size="lg">
                  {actions.map((action) => (
                    <DropdownMenuItem
                      key={action.action}
                      {...(action.tone ? { variant: action.tone } : {})}
                      className="gap-2"
                      onClick={() => void handleAction(action.action)}
                    >
                      {action.icon}
                      {action.label}
                    </DropdownMenuItem>
                  ))}
                  {canRemoveDraft && (
                    <DropdownMenuItem
                      variant="danger"
                      className="gap-2"
                      onClick={() => void handleRemove()}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      Eliminar borrador
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>

        {/* Detalles */}
        {privacyRestricted ? (
          <p role="status" className="mt-3 text-sm text-warning-700 dark:text-warning-400">
            Datos bloqueados
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {contract.status === 'SUSPENDED' && (
              <div className="text-xs text-iwana-neutral-800 dark:text-iwana-neutral-300 sm:col-span-2">
                <p>Suspendido el {formatLifecycleDate(contract.statusChangedAt)}</p>
                <p>Motivo: {lifecycleReasonLabel(contract.statusReasonCode)}</p>
              </div>
            )}
            {locationLine && (
              <DetailLine icon={<MapPin className="h-3.5 w-3.5" />} text={locationLine} />
            )}
            {contract.status === 'ACTIVE' &&
              (contract.billingCycleDay == null ? (
                <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400 sm:col-span-2">
                  Sin ciclo de facturación
                </p>
              ) : (
                <>
                  <DetailLine
                    icon={<CalendarDays className="h-3.5 w-3.5" aria-hidden />}
                    text={`Ciclo: día ${contract.billingCycleDay}`}
                  />
                  {billingCyclesLoading ? (
                    <div role="status">
                      <SkeletonBlock className="h-4 w-40 rounded-md" />
                      <span className="sr-only">Cargando la fecha de corte</span>
                    </div>
                  ) : (
                    <DetailLine
                      icon={<CalendarDays className="h-3.5 w-3.5" aria-hidden />}
                      wide
                      text={`${CUTOFF_LABEL}: ${nextCutoff ? formatBillingDate(nextCutoff.nextCutoffDate) : 'no disponible'}`}
                    />
                  )}
                </>
              ))}
            {contract.status === 'DRAFT' && (
              <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400 sm:col-span-2">
                Pendiente de activar
              </p>
            )}
            {contract.billingCycleMissing && (
              <BillingCycleMissingNotice className="sm:col-span-2" />
            )}
          </div>
        )}

        {/* Acciones rápidas, al pie de la tarjeta */}
        <div className="mt-auto flex flex-wrap items-center justify-end gap-2 pt-3">
          {contract.status === 'DRAFT' && !privacyRestricted && access.manageContracts ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void handleAction('activate')}
            >
              <PlayCircle className="h-4 w-4" aria-hidden />
              Activar
            </Button>
          ) : null}
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={() => onViewDetail(contract)}
            aria-label={`Ver detalle de ${serviceName}`}
          >
            Ver detalle
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ── Subcomponente línea de detalle ────────────────────────────────────────────

function DetailLine({
  icon,
  text,
  wide = false,
}: {
  icon: React.ReactNode;
  text: string;
  /** Ocupa toda la fila y no recorta: para datos que deben leerse completos (fechas). */
  wide?: boolean;
}) {
  return (
    <div
      className={`flex items-center gap-1.5 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400${wide ? ' sm:col-span-2' : ''}`}
    >
      <span className="shrink-0 text-iwana-neutral-700 dark:text-iwana-neutral-400">{icon}</span>
      <span className={wide ? 'break-words' : 'truncate'}>{text}</span>
    </div>
  );
}
