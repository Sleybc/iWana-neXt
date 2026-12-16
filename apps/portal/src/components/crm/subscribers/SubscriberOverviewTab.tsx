'use client';

import { useId, useMemo, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Panel,
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  ContractStatusBadge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  FieldList,
  FieldRow,
  SkeletonBlock,
  ServiceSummaryRow,
} from '@iwana/ui';
import { ChevronRight, FileText, Plus, Wifi } from 'lucide-react';
import { AccessPermissionKey, type BillingAccountStatement } from '@iwana/shared';
import type { Contract, ContractStatus, Subscriber360Response } from '@/lib/api-client';
import { TICKETS_READ_PERMISSIONS, hasAnyOf } from '@/components/access-control/permission-groups';
import { usePermissions } from '@/components/access-control/permissions-context';
import { PAYMENT_METHODS } from '@/components/billing/billing-copy';
import { formatBillingDate } from './billing-cycle-ui';
import {
  formatExpedienteStatus,
  getStatusBadgeVariant,
} from '@/components/crm/expedientes/expediente-ui';
import { privacyDisplayValue } from '@/components/privacy/privacy-display';
import {
  formatContractAlias,
  formatSubscriberDate,
  formatSubscriberLocation,
  formatSubscriberName,
} from './subscriber-ui';
import { deriveSubscriberBadges } from './subscriber-badges';
import { OptionalAgendaZoneProvider } from '@/components/scheduling/agenda-zone';
import { SubscriberActivityCard } from './SubscriberActivityCard';
import { SubscriberIdentityCard } from './SubscriberIdentityCard';
import { useSubscriberFieldAccess } from './subscriber-field-access';
import {
  SubscriberActiveTicketsCard,
  SubscriberNextChargeCard,
  SubscriberOpenVisitsCard,
} from './SubscriberOverviewCards';
import { useContractPlan } from './use-contract-plan';

const LocationPreviewMap = dynamic(() => import('./LocationPreviewMap'), {
  ssr: false,
  loading: () => <SkeletonBlock className="h-full w-full" />,
});

type OverviewTabId = 'servicios' | 'datos' | 'cumplimiento' | 'facturacion' | 'soporte';

interface SubscriberOverviewTabProps {
  subscriber360: Subscriber360Response;
  canReadPrivacy: boolean;
  onNavigate: (tabId: OverviewTabId) => void;
  /** Panel de estado de cuenta; lo arma la ficha solo si existe la pestaña Facturación. */
  accountSummary?: ReactNode;
  /** Estado de cuenta ya leído por la ficha; alimenta la insignia de deuda vencida. */
  statement?: BillingAccountStatement | null;
  /** Tarjeta «Equipos instalados»; la arma la ficha solo con la lectura de inventario (D4). */
  equipmentCard?: ReactNode;
}

const EMPTY_VALUE_TONE = 'text-iwana-neutral-700 dark:text-iwana-neutral-400';

// Orden de lectura del resumen: lo vigente primero.
const SUMMARY_STATUSES: ContractStatus[] = ['ACTIVE', 'SUSPENDED', 'DRAFT', 'TERMINATED'];
const STATUS_COUNT_LABELS: Record<ContractStatus, [string, string]> = {
  ACTIVE: ['activo', 'activos'],
  SUSPENDED: ['suspendido', 'suspendidos'],
  DRAFT: ['borrador', 'borradores'],
  TERMINATED: ['terminado', 'terminados'],
  ARCHIVED: ['archivado', 'archivados'],
};
const MAX_SERVICE_ROWS = 3;
// Solicitudes de privacidad que aún esperan respuesta.
const OPEN_REQUEST_STATUSES = new Set(['RADICADA', 'INCOMPLETA', 'EN_TRAMITE', 'PRORROGADA']);

/** Días de corte de los servicios activos: «Día 1 de cada mes» o «Días 1 y 15 de cada mes». */
export function activeBillingCycleLabel(contracts: readonly Contract[]): string | null {
  const days = [
    ...new Set(
      contracts
        .filter((contract) => contract.status === 'ACTIVE' && contract.billingCycleDay != null)
        .map((contract) => contract.billingCycleDay as number),
    ),
  ].sort((a, b) => a - b);
  if (!days.length) return null;
  if (days.length === 1) return `Día ${days[0]} de cada mes`;
  return `Días ${days.slice(0, -1).join(', ')} y ${days[days.length - 1]} de cada mes`;
}

/** Medio y fecha del pago vigente más reciente del estado de cuenta. */
export function lastPaymentLabel(statement: BillingAccountStatement): string | null {
  const latest = statement.payments
    .filter((payment) => payment.status === 'REGISTRADO')
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt))[0];
  return latest ? `${PAYMENT_METHODS[latest.method]} · ${formatBillingDate(latest.paidAt)}` : null;
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function GoToTab({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="flex justify-end">
      <Button type="button" variant="link" size="sm" onClick={onClick}>
        {label}
        <ChevronRight className="h-4 w-4" aria-hidden />
      </Button>
    </div>
  );
}

function ServiceRow({ contract, anonymized }: { contract: Contract; anonymized: boolean }) {
  const plan = useContractPlan(contract);
  const name = anonymized
    ? 'Servicio'
    : formatContractAlias(contract.alias) || 'Servicio sin nombre';
  return (
    <ServiceSummaryRow
      alias={name}
      plan={plan.name}
      monthlyPrice={plan.price}
      status={<ContractStatusBadge status={contract.status} />}
      detail={
        contract.status === 'ACTIVE' && contract.billingCycleDay != null
          ? `Ciclo día ${contract.billingCycleDay}`
          : contract.status === 'DRAFT'
            ? 'Pendiente de activar'
            : `Desde ${formatSubscriberDate(contract.statusChangedAt ?? contract.createdAt)}`
      }
    />
  );
}

export function SubscriberOverviewTab({
  subscriber360,
  canReadPrivacy,
  onNavigate,
  accountSummary,
  statement = null,
  equipmentCard,
}: SubscriberOverviewTabProps) {
  const { subscriber, contracts, expedienteSummary } = subscriber360;
  const anonymizedAt = subscriber.anonymizedAt;
  const { hasPermission } = usePermissions();
  const fieldAccess = useSubscriberFieldAccess();
  const canReadBilling = hasPermission(AccessPermissionKey.BILLING_INVOICES_READ);
  const canReadTickets = hasAnyOf(hasPermission, TICKETS_READ_PERMISSIONS);
  // El historial de visitas lee solicitudes (`dispatch.read`) y eventos (`schedule.read`): exige ambas.
  const canReadVisits =
    hasPermission(AccessPermissionKey.WFM_DISPATCH_READ) &&
    hasPermission(AccessPermissionKey.WFM_SCHEDULE_READ);
  // Mapa y documento con el mismo criterio con que hoy los muestra la pestaña Datos (CA-4).
  const personalVisible = !anonymizedAt && !subscriber.privacyRestricted;
  // Sin el grupo Dirección el mapa no se muestra (coordenadas son parte del grupo).
  const mapCoordinates =
    personalVisible &&
    fieldAccess.address &&
    subscriber.latitude != null &&
    subscriber.longitude != null
      ? { latitude: Number(subscriber.latitude), longitude: Number(subscriber.longitude) }
      : null;
  const activeContract = contracts.find((contract) => contract.status === 'ACTIVE') ?? null;
  const badges = useMemo(
    () =>
      deriveSubscriberBadges({
        status: subscriber.status,
        vatTreatment: subscriber.vatTreatment,
        contactPending: subscriber.contactPending,
        pendingSignature: subscriber.pendingSignature,
        anonymizedAt,
        fiscalCompleteness: subscriber.fiscalCompleteness,
        serviceStatuses: contracts.map((contract) => contract.status),
        documentPaymentStates: statement?.documents.map((document) => document.paymentState),
      }),
    [subscriber, anonymizedAt, contracts, statement],
  );
  // ── Servicios: conteo por estado y los primeros servicios vigentes ────────
  const visibleContracts = contracts.filter((contract) => contract.status !== 'ARCHIVED');
  const statusCounts = SUMMARY_STATUSES.map((status) => ({
    status,
    count: visibleContracts.filter((contract) => contract.status === status).length,
  })).filter(({ count }) => count > 0);
  const serviceRows = [...visibleContracts]
    .sort((a, b) => SUMMARY_STATUSES.indexOf(a.status) - SUMMARY_STATUSES.indexOf(b.status))
    .slice(0, MAX_SERVICE_ROWS);
  const hiddenServices = visibleContracts.length - serviceRows.length;

  // ── Privacidad: última autorización de tratamiento y solicitudes abiertas ─
  const treatmentAuthorization = subscriber360.habeasData
    .filter((authorization) => authorization.purpose === 'TRATAMIENTO_CONTRACTUAL')
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))[0];
  const openRequests = subscriber360.arcoRequests.filter((request) =>
    OPEN_REQUEST_STATUSES.has(request.status),
  );
  const overdueRequests = openRequests.filter((request) => request.isOverdue).length;

  const originTitleId = useId();
  const privacyTitleId = useId();

  const servicesPanel = (
    <Panel
      title="Servicios"
      actions={
        personalVisible ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Agregar servicio"
            onClick={() => onNavigate('servicios')}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Agregar
          </Button>
        ) : undefined
      }
    >
      {serviceRows.length === 0 ? (
        <EmptyState
          variant="block"
          icon={<Wifi />}
          title="Aún no tiene servicios"
          message="Los servicios contratados aparecerán aquí con su estado y su ciclo."
          action={
            <Button type="button" variant="secondary" onClick={() => onNavigate('servicios')}>
              Ir a Servicios
            </Button>
          }
        />
      ) : (
        <div className="space-y-2">
          {statusCounts.length > 0 ? (
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              {statusCounts
                .map(({ status, count }) => pluralize(count, ...STATUS_COUNT_LABELS[status]))
                .join(' · ')}
            </p>
          ) : null}
          <ul className="divide-y divide-line-subtle">
            {serviceRows.map((contract) => (
              <ServiceRow
                key={contract.id}
                contract={contract}
                anonymized={Boolean(anonymizedAt)}
              />
            ))}
          </ul>
          {hiddenServices > 0 ? (
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
              Y {pluralize(hiddenServices, 'servicio más', 'servicios más')}.
            </p>
          ) : null}
          {mapCoordinates ? (
            <figure aria-label="Mapa del punto de servicio" className="space-y-1">
              <div className="h-44 overflow-hidden rounded-lg border border-line-subtle">
                <LocationPreviewMap
                  latitude={mapCoordinates.latitude}
                  longitude={mapCoordinates.longitude}
                />
              </div>
              <figcaption className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                © Colaboradores de OpenStreetMap
              </figcaption>
            </figure>
          ) : null}
          <GoToTab label="Ver servicios" onClick={() => onNavigate('servicios')} />
        </div>
      )}
    </Panel>
  );

  const cycleLabel = activeBillingCycleLabel(contracts);
  const paymentLabel = statement ? lastPaymentLabel(statement) : null;
  // Lo que rige la facturación hoy: ciclo de los servicios, nombre del cliente y último pago.
  const billingPanel = (
    <Panel title="Facturación">
      <FieldList>
        <FieldRow label="Ciclo de facturación">
          {cycleLabel ?? <span className={EMPTY_VALUE_TONE}>Sin servicio activo</span>}
        </FieldRow>
        <FieldRow label="Nombre fiscal">
          {anonymizedAt
            ? privacyDisplayValue(null, { anonymizedAt })
            : formatSubscriberName(subscriber)}
        </FieldRow>
        {statement ? (
          <FieldRow label="Último pago">
            {paymentLabel ?? <span className={EMPTY_VALUE_TONE}>Sin pagos registrados</span>}
          </FieldRow>
        ) : null}
      </FieldList>
    </Panel>
  );
  const originPanel = (
    <Card role="region" aria-labelledby={originTitleId} density="compact">
      <CardHeader className="flex-wrap">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle as="h2" id={originTitleId}>
            Oportunidad de origen
          </CardTitle>
          {expedienteSummary ? (
            <Badge variant={getStatusBadgeVariant(expedienteSummary.status)}>
              {formatExpedienteStatus(expedienteSummary.status)}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        {expedienteSummary ? (
          <div className="space-y-2">
            <FieldList>
              <FieldRow label="Creada">
                {expedienteSummary.createdAt ? (
                  formatSubscriberDate(expedienteSummary.createdAt)
                ) : (
                  <span className={EMPTY_VALUE_TONE}>Sin fecha</span>
                )}
              </FieldRow>
              <FieldRow label="Último cambio de estado">
                {expedienteSummary.statusChangedAt ? (
                  formatSubscriberDate(expedienteSummary.statusChangedAt)
                ) : (
                  <span className={EMPTY_VALUE_TONE}>Sin cambios</span>
                )}
              </FieldRow>
            </FieldList>
            <div className="flex justify-end">
              <Button asChild variant="link" size="sm">
                <Link href={`/dashboard/crm/expedientes/${expedienteSummary.id}`}>
                  Abrir oportunidad de origen
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              </Button>
            </div>
          </div>
        ) : (
          <EmptyState
            variant="block"
            icon={<FileText />}
            title="Sin oportunidad vinculada"
            message="Este suscriptor se registró sin pasar por una oportunidad comercial."
          />
        )}
      </CardContent>
    </Card>
  );

  const privacyPanel = subscriber360.privacyDetailsRestricted ? (
    <Panel title="Privacidad">
      <Alert variant="warning">
        <AlertTitle>No tienes acceso al detalle de privacidad</AlertTitle>
        <AlertDescription>
          Tu perfil no permite consultar autorizaciones y solicitudes vinculadas.
        </AlertDescription>
      </Alert>
    </Panel>
  ) : canReadPrivacy ? (
    <Card role="region" aria-labelledby={privacyTitleId} density="compact">
      <CardHeader className="flex-wrap">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle as="h2" id={privacyTitleId}>
            Privacidad
          </CardTitle>
          {overdueRequests > 0 ? (
            <Badge variant="error">{pluralize(overdueRequests, 'vencida', 'vencidas')}</Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          <FieldList>
            <FieldRow label="Tratamiento de datos">
              {treatmentAuthorization?.granted ? (
                `Autorizado el ${formatSubscriberDate(treatmentAuthorization.capturedAt)}`
              ) : treatmentAuthorization ? (
                `Revocado el ${formatSubscriberDate(treatmentAuthorization.capturedAt)}`
              ) : (
                <span className={EMPTY_VALUE_TONE}>Sin autorización registrada</span>
              )}
            </FieldRow>
            <FieldRow label="Solicitudes abiertas">
              {openRequests.length > 0 ? (
                pluralize(openRequests.length, 'solicitud', 'solicitudes')
              ) : (
                <span className={EMPTY_VALUE_TONE}>Ninguna</span>
              )}
            </FieldRow>
          </FieldList>
          <GoToTab label="Ver cumplimiento" onClick={() => onNavigate('cumplimiento')} />
        </div>
      </CardContent>
    </Card>
  ) : null;

  // Dos columnas (spec §3 A). En móvil se apilan en el mismo orden: izquierda y luego derecha.
  // Actividad (bloque D) cierra la columna izquierda.
  return (
    // Una sola lectura de la zona de la empresa para las visitas abiertas y la Actividad.
    <OptionalAgendaZoneProvider enabled>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {accountSummary}
          {servicesPanel}
          {equipmentCard}
          <SubscriberActivityCard
            subscriberId={subscriber.id}
            contracts={contracts}
            anonymized={Boolean(anonymizedAt)}
            restricted={subscriber.privacyRestricted}
            statement={statement}
            canReadBilling={canReadBilling}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <SubscriberIdentityCard
            subscriber={subscriber}
            badges={badges}
            hasOrigin={Boolean(expedienteSummary)}
            onOpenData={() => onNavigate('datos')}
          />
          {canReadBilling && !anonymizedAt ? (
            <SubscriberNextChargeCard
              contract={activeContract}
              onOpenBilling={() => onNavigate('facturacion')}
            />
          ) : null}
          {canReadVisits ? (
            <SubscriberOpenVisitsCard
              subscriberId={subscriber.id}
              onOpenSupport={() => onNavigate('soporte')}
            />
          ) : null}
          {canReadTickets ? (
            <SubscriberActiveTicketsCard
              subscriberId={subscriber.id}
              onOpenSupport={() => onNavigate('soporte')}
            />
          ) : null}
          {privacyPanel}
          {billingPanel}
          {originPanel}
        </div>
      </div>
    </OptionalAgendaZoneProvider>
  );
}
