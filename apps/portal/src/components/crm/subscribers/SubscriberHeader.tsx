'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EntityHeader,
} from '@iwana/ui';
import {
  AlertTriangle,
  ChevronDown,
  MoreHorizontal,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { PersonType, SubscriberStatus } from '@iwana/shared';
import type { LifecycleAction } from '@iwana/shared';
import type { Contract, SubscriberRecord } from '@/lib/api-client';
import type { PrivacyMark } from '@iwana/shared';
import { PrivacyMarks } from '@/components/privacy/PrivacyMarks';
import { PrivacyAnonymizedBadge } from '@/components/privacy/PrivacyAnonymizedBadge';
import { filterRutResponsibilities } from './subscriber-fiscal';
import {
  CUSTOMER_SEGMENT_META,
  PERSON_TYPE_META,
  SUBSCRIBER_STATUS_META,
  formatSubscriberDisplayName,
} from './subscriber-ui';
import { FiscalDataIncompleteAlert } from './FiscalDataIncompleteAlert';
import { VatTreatmentBanner } from './VatTreatmentBanner';
import { isEligibleLifecycleContract } from './subscriber-lifecycle-ui';
import { SubscriberTagChips } from './tags/SubscriberTagChips';

/** Opción de «Registrar ▾»: ya filtrada por el permiso del módulo dueño (CA-3). */
export interface SubscriberRegisterAction {
  id: 'pago' | 'ticket' | 'visita' | 'documento' | 'servicio';
  label: string;
  onSelect: () => void;
}

interface SubscriberHeaderProps {
  subscriber: SubscriberRecord;
  contracts?: Contract[];
  marks?: PrivacyMark[];
  canReadPrivacy?: boolean;
  onChangeStatus: () => void;
  onOpenLifecycle?: (action: LifecycleAction) => void;
  onCancelSubscriber?: () => void;
  onAddContact: () => void;
  onCompleteFiscalData?: () => void;
  /** Sin opciones permitidas, el botón «Registrar» no se muestra. */
  registerActions?: SubscriberRegisterAction[];
  /** Editor «Asignar etiqueta» (ADR-110 D8); solo lo pasa quien puede gestionar. */
  tagEditor?: ReactNode;
  /** Estado, suspender, reactivar y cancelar (`crm.subscribers.status.manage`). */
  canChangeStatus?: boolean;
  /** Completar o agregar datos del suscriptor (`crm.subscribers.create`). */
  canEditData?: boolean;
}

export function SubscriberHeader({
  subscriber,
  contracts = [],
  marks = [],
  canReadPrivacy = false,
  onChangeStatus,
  onOpenLifecycle = () => undefined,
  onCancelSubscriber = () => undefined,
  onAddContact,
  onCompleteFiscalData,
  registerActions = [],
  tagEditor,
  canChangeStatus = true,
  canEditData = true,
}: SubscriberHeaderProps) {
  const name = formatSubscriberDisplayName(subscriber);
  const statusMeta = SUBSCRIBER_STATUS_META[subscriber.status as SubscriberStatus];
  const personMeta = PERSON_TYPE_META[subscriber.personType as PersonType];
  const canEditSubscriber = !subscriber.privacyRestricted && !subscriber.anonymizedAt;
  // CD-04: la API mantiene IVA, RUT y completitud en la lista blanca del detalle restringido;
  // el aviso de faltantes se muestra en solo lectura, sin el botón de completar.
  const fiscalIncomplete =
    !subscriber.anonymizedAt &&
    subscriber.status !== SubscriberStatus.CANCELLED &&
    subscriber.fiscalCompleteness?.complete === false;
  // La franja ya pide IVA o RUT: el aviso de IVA del encabezado lo repetiría.
  const fiscalStripCoversVat =
    fiscalIncomplete &&
    subscriber.fiscalCompleteness.missing.some(
      (field) => field === 'VAT_RESPONSIBILITY' || field === 'RUT_RESPONSIBILITIES',
    );
  const hasActiveServices = contracts.some((contract) =>
    isEligibleLifecycleContract(contract, 'SUSPEND'),
  );
  const hasSuspendedServices = contracts.some((contract) =>
    isEligibleLifecycleContract(contract, 'REACTIVATE'),
  );
  const cancellationDisabledCopy =
    'Termina primero todos los servicios vigentes para cancelar al suscriptor.';

  return (
    <div className="space-y-3">
      <EntityHeader
        name={name}
        breadcrumbs={[{ label: 'Suscriptores', href: '/dashboard/crm/subscribers' }]}
        linkComponent={Link}
        status={
          <>
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            <PrivacyAnonymizedBadge
              anonymizedAt={subscriber.anonymizedAt}
              anonymizedRequestId={subscriber.anonymizedRequestId}
              canReadPrivacy={canReadPrivacy}
            />
            {subscriber.contactPending && (
              <Badge variant="warning">
                <AlertTriangle className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Contacto pendiente
              </Badge>
            )}
          </>
        }
        subtitle={`${personMeta.label} · ${CUSTOMER_SEGMENT_META[subscriber.customerSegment].label}`}
        meta={
          <>
            {/* Etiquetas en la fila de avisos existente: no agregan una línea al encabezado. */}
            {(subscriber.tags?.length ?? 0) > 0 || tagEditor ? (
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
                {/* En la ficha las etiquetas se leen completas, aunque pasen a varias líneas. */}
                <SubscriberTagChips
                  tags={subscriber.tags}
                  className="flex-wrap overflow-visible [&>li>span]:max-w-full"
                />
                {tagEditor}
              </div>
            ) : null}
            {fiscalStripCoversVat ? null : (
              <VatTreatmentBanner
                variant="inline"
                personType={subscriber.personType}
                vatResponsibility={subscriber.vatResponsibility}
                rutResponsibilities={filterRutResponsibilities(subscriber.rutResponsibilities)}
              />
            )}
            <PrivacyMarks marks={marks} />
          </>
        }
        actions={
          <>
            {canEditSubscriber && canEditData && subscriber.contactPending && (
              <Button type="button" variant="secondary" onClick={onAddContact}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Agregar contacto
              </Button>
            )}
            {canEditSubscriber &&
              canChangeStatus &&
              subscriber.status === SubscriberStatus.LEAD && (
                <Button type="button" variant="secondary" onClick={onChangeStatus}>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Cambiar estado
                </Button>
              )}
            {canEditSubscriber &&
              canChangeStatus &&
              subscriber.status === SubscriberStatus.ACTIVE && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {/* Suspender corta el servicio: tono de peligro suave, no la acción principal. */}
                  <Button
                    type="button"
                    variant="softDestructive"
                    disabled={!hasActiveServices}
                    aria-describedby={
                      !hasActiveServices ? 'subscriber-suspend-disabled' : undefined
                    }
                    onClick={() => onOpenLifecycle('SUSPEND')}
                  >
                    <PauseCircle className="h-4 w-4" aria-hidden="true" />
                    Suspender servicios
                  </Button>
                  {!hasActiveServices && (
                    <p
                      id="subscriber-suspend-disabled"
                      className="max-w-[16rem] text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                      role="status"
                    >
                      No hay servicios activos para suspender.
                    </p>
                  )}
                </div>
              )}
            {canEditSubscriber &&
              canChangeStatus &&
              subscriber.status === SubscriberStatus.SUSPENDED && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {/* «Registrar» es la única acción principal del encabezado. */}
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!hasSuspendedServices}
                    aria-describedby={
                      !hasSuspendedServices ? 'subscriber-reactivate-disabled' : undefined
                    }
                    onClick={() => onOpenLifecycle('REACTIVATE')}
                  >
                    <PlayCircle className="h-4 w-4" aria-hidden="true" />
                    Reactivar servicios
                  </Button>
                  {!hasSuspendedServices && (
                    <p
                      id="subscriber-reactivate-disabled"
                      className="max-w-[16rem] text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                      role="status"
                    >
                      No hay servicios suspendidos para reactivar.
                    </p>
                  )}
                </div>
              )}
            {registerActions.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild aria-controls="subscriber-register-menu">
                  <Button type="button" variant="primary">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Registrar
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  id="subscriber-register-menu"
                  width="w-56"
                  align="end"
                  sideOffset={8}
                  size="lg"
                >
                  {registerActions.map((action) => (
                    <DropdownMenuItem key={action.id} onClick={action.onSelect}>
                      {action.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {canEditSubscriber &&
              canChangeStatus &&
              subscriber.status !== SubscriberStatus.CANCELLED && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild aria-controls="subscriber-action-menu">
                    <Button type="button" variant="secondary">
                      <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                      Más acciones
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    id="subscriber-action-menu"
                    width="w-72"
                    align="end"
                    sideOffset={8}
                    size="lg"
                  >
                    {subscriber.hasLiveContracts && (
                      <DropdownMenuItem
                        id="subscriber-cancellation-disabled"
                        className="cursor-default whitespace-normal text-xs font-normal text-iwana-neutral-700 dark:text-iwana-neutral-400"
                        onClick={(event) => event.preventDefault()}
                      >
                        {cancellationDisabledCopy}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      variant="danger"
                      disabled={subscriber.hasLiveContracts}
                      aria-describedby={
                        subscriber.hasLiveContracts ? 'subscriber-cancellation-disabled' : undefined
                      }
                      className="whitespace-normal"
                      onClick={onCancelSubscriber}
                    >
                      Cancelar suscriptor
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
          </>
        }
      />

      {fiscalIncomplete && (
        <FiscalDataIncompleteAlert
          density="compact"
          missing={subscriber.fiscalCompleteness.missing}
          onComplete={canEditSubscriber && canEditData ? onCompleteFiscalData : undefined}
        />
      )}
    </div>
  );
}
