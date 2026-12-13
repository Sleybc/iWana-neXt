'use client';

import { Alert, AlertDescription, AlertTitle, SkeletonBlock } from '@iwana/ui';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AccessPermissionKey, PersonType } from '@iwana/shared';
import type { LifecycleAction, TransitionStatusPayload } from '@iwana/shared';
import type { CreateSubscriberPayload, UpdateSubscriberPayload } from '@iwana/shared';
import { ApiError, Subscriber360Response, subscribersApi } from '@/lib/api-client';
import { PageHeader } from '@/components/layout/PageHeader';
import { usePermissions } from '@/components/access-control/permissions-context';
import { SubscriberBillingTab } from '@/components/billing/SubscriberBillingTab';
import {
  AnonymizedStatementNotice,
  SubscriberStatementSummary,
} from '@/components/billing/SubscriberStatementSummary';
import { useSubscriberStatement } from '@/components/billing/use-subscriber-statement';
import { CompliancePanel } from '@/components/privacy/CompliancePanel';
import { SubscriberForm } from './SubscriberForm';
import { SubscriberHeader, type SubscriberRegisterAction } from './SubscriberHeader';
import { SubscriberTagEditor } from './tags/SubscriberTagEditor';
import { SubscriberSections } from './SubscriberSections';
import { SubscriberFiscalSection } from './SubscriberFiscalSection';
import { SubscriberStatusTransitionDialog } from './SubscriberStatusTransitionDialog';
import { SubscriberTabsContainer } from './SubscriberTabsContainer';
import { TaxProfileBlock } from './TaxProfileBlock';
import { ServiciosTab } from './ServiciosTab';
import { SubscriberLifecycleDialog } from './SubscriberLifecycleDialog';
import { SubscriberOverviewTab } from './SubscriberOverviewTab';
import { SubscriberInstalledEquipmentCard } from './SubscriberOverviewCards';
import { SubscriberEquipmentTab } from './SubscriberEquipmentTab';
import { useSubscriberEquipment } from './use-subscriber-equipment';
import { SubscriberDocumentsPanel } from './SubscriberDocumentsPanel';
import { SubscriberSupportTab } from './SubscriberSupportTab';
import { isDocumentNumberRestricted } from './subscriber-document-access';
import { useSubscriberActionAccess } from './subscriber-field-access';
import { SubscriberTechnicalServiceSection } from './SubscriberTechnicalServiceSection';
import {
  ContractAutoCreationIssueNotice,
  contractAutoCreationCompletionTab,
} from './contract-auto-creation-ui';
import { newContractHref } from './use-subscriber-360';

interface SubscriberDetailClientProps {
  mode: 'create' | 'detail';
}

function mapError(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }

  return 'No fue posible completar la operación del suscriptor.';
}

const SUBSCRIBER_TAB_IDS = [
  'vista-general',
  'servicios',
  'equipos',
  'facturacion',
  'soporte',
  'documentos',
  'datos',
  'tributario',
  'cumplimiento',
];
const INITIAL_LOADING_SKELETON_DELAY_MS = 300;

export function SubscriberDetailClient({ mode }: SubscriberDetailClientProps) {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryString = searchParams?.toString() ?? '';
  const requestedTab = searchParams?.get('tab') ?? 'vista-general';
  const urlTab = SUBSCRIBER_TAB_IDS.includes(requestedTab) ? requestedTab : 'vista-general';
  const { hasPermission } = usePermissions();
  const actionAccess = useSubscriberActionAccess();
  const canReadBilling = hasPermission(AccessPermissionKey.BILLING_INVOICES_READ);
  // Equipos (spec 2026-11-16 D4): pestaña y tarjeta solo con la lectura de inventario.
  const canReadEquipment = hasPermission(AccessPermissionKey.INVENTORY_STOCK_READ);
  const canReadPrivacy = hasPermission(AccessPermissionKey.PRIVACY_READ);
  const canManagePrivacy = hasPermission(AccessPermissionKey.PRIVACY_MANAGE);
  const canReadNetworkProvisioning = hasPermission(AccessPermissionKey.NETWORK_PROVISIONING_READ);
  const canRegisterPayment = hasPermission(AccessPermissionKey.BILLING_PAYMENTS_REGISTER);
  const canManageExpedientes = hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE);
  const canManageContracts = hasPermission(AccessPermissionKey.CRM_CONTRACTS_MANAGE);
  const canManageTickets = hasPermission(AccessPermissionKey.ASSURANCE_TICKETS_MANAGE);
  const canManageVisits = hasPermission(AccessPermissionKey.WFM_SCHEDULE_MANAGE);
  // Etiquetas de la ficha: asignar y retirar es `annotate` (ADR-120 ola 1).
  const canAnnotateSubscribers = hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_ANNOTATE);
  const subscriberId = typeof params?.id === 'string' ? params.id : '';
  const [subscriber360, setSubscriber360] = useState<Subscriber360Response | null>(null);
  const anonymized = Boolean(subscriber360?.subscriber.anonymizedAt);
  // Se espera a la 360: con el titular anonimizado la API responde 404 a propósito.
  const statement = useSubscriberStatement(
    subscriberId,
    mode === 'detail' && canReadBilling && subscriber360 !== null && !anonymized,
  );
  // Una sola lectura compartida por la tarjeta de la Vista general y la pestaña (CA-3).
  const equipment = useSubscriberEquipment(subscriberId, mode === 'detail' && canReadEquipment);
  const [loading, setLoading] = useState(mode === 'detail');
  const [showLoadingSkeleton, setShowLoadingSkeleton] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [statusDialogMode, setStatusDialogMode] = useState<'advance' | 'cancel'>('advance');
  const [lifecycleAction, setLifecycleAction] = useState<LifecycleAction | null>(null);
  const [lifecycleContractId, setLifecycleContractId] = useState<string | null>(null);
  const [lifecycleSuccess, setLifecycleSuccess] = useState<{
    title: string;
    description: string;
  } | null>(null);
  const [activeSubscriberTab, setActiveSubscriberTab] = useState(urlTab);
  const [fiscalDirty, setFiscalDirty] = useState(false);
  // «Registrar ▾ → Documento» abre la pestaña Documentos y lleva el foco a su título (§3 F).
  const [documentsFocusRequest, setDocumentsFocusRequest] = useState(0);
  const selectSubscriberTab = useCallback(
    (tabId: string) => {
      setActiveSubscriberTab(tabId);
      // Parte de la URL vigente: conserva parámetros escritos por las pestañas (p. ej. ?estado=).
      const next = new URLSearchParams(
        typeof window === 'undefined' ? queryString : window.location.search,
      );
      next.set('tab', tabId);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [pathname, queryString, router],
  );
  // «Ver facturación» y «Ver los N documentos pendientes» de la Vista general llevan a
  // Facturación → Facturas (spec MOD05↔MOD14 2026-11-13 R1; inventario W0, obligación 5).
  const openBillingInvoices = useCallback(() => {
    setActiveSubscriberTab('facturacion');
    const next = new URLSearchParams(
      typeof window === 'undefined' ? queryString : window.location.search,
    );
    next.set('tab', 'facturacion');
    next.set('sub', 'facturas');
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }, [pathname, queryString, router]);

  useEffect(() => {
    setActiveSubscriberTab(urlTab);
  }, [urlTab]);

  useEffect(() => {
    if (requestedTab !== urlTab) {
      const next = new URLSearchParams(queryString);
      next.set('tab', urlTab);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    }
  }, [urlTab, requestedTab, pathname, queryString, router]);

  useEffect(() => {
    if (!loading) {
      setShowLoadingSkeleton(false);
      return;
    }

    const timeoutId = window.setTimeout(
      () => setShowLoadingSkeleton(true),
      INITIAL_LOADING_SKELETON_DELAY_MS,
    );
    return () => window.clearTimeout(timeoutId);
  }, [loading]);

  const loadSubscriber = useCallback(
    async (preserveContent = false) => {
      if (mode !== 'detail' || !subscriberId) {
        return;
      }

      if (!preserveContent) setLoading(true);
      setError(null);
      try {
        const response = await subscribersApi.get360(subscriberId);
        setSubscriber360(response);
      } catch (loadError) {
        setError(mapError(loadError));
      } finally {
        setLoading(false);
      }
    },
    [mode, subscriberId],
  );

  useEffect(() => {
    void loadSubscriber();
  }, [loadSubscriber]);

  const subscriber = subscriber360?.subscriber ?? null;

  // IVA y RUT se completan en Tributario; el dígito del NIT y el representante legal, en Datos.
  const openFiscalCompletion = useCallback(() => {
    const missing = subscriber?.fiscalCompleteness?.missing ?? [];
    selectSubscriberTab(
      missing.some((field) => field === 'VAT_RESPONSIBILITY' || field === 'RUT_RESPONSIBILITIES')
        ? 'tributario'
        : 'datos',
    );
  }, [subscriber, selectSubscriberTab]);

  // «Registrar ▾» (spec §3 B): cada opción exige el permiso del módulo dueño y lleva a la
  // pestaña que ya tiene su flujo. Pago vive en Facturación, que exige su lectura; Documento
  // vive en la pestaña Documentos y exige el permiso que habilita subir soportes.
  const registerActions = useMemo<SubscriberRegisterAction[]>(() => {
    if (!subscriber || subscriber.privacyRestricted || subscriber.anonymizedAt) return [];
    const options: Array<SubscriberRegisterAction & { allowed: boolean }> = [
      {
        id: 'pago',
        label: 'Pago',
        allowed: canReadBilling && canRegisterPayment,
        onSelect: () => selectSubscriberTab('facturacion'),
      },
      {
        id: 'ticket',
        label: 'Ticket',
        allowed: canManageTickets,
        onSelect: () => selectSubscriberTab('soporte'),
      },
      {
        id: 'visita',
        label: 'Visita',
        allowed: canManageVisits,
        onSelect: () => selectSubscriberTab('soporte'),
      },
      {
        id: 'documento',
        label: 'Documento',
        allowed: canManageExpedientes,
        onSelect: () => {
          selectSubscriberTab('documentos');
          setDocumentsFocusRequest((value) => value + 1);
        },
      },
      {
        id: 'servicio',
        label: 'Servicio',
        // Alta de contrato: la API la exige con `crm.contracts.manage`, no con claves del suscriptor.
        allowed: canManageContracts,
        onSelect: () => selectSubscriberTab('servicios'),
      },
    ];
    return options
      .filter((option) => option.allowed)
      .map(({ allowed: _allowed, ...option }) => option);
  }, [
    subscriber,
    canReadBilling,
    canRegisterPayment,
    canManageTickets,
    canManageVisits,
    canManageExpedientes,
    canManageContracts,
    selectSubscriberTab,
  ]);

  const tabs = useMemo(() => {
    if (!subscriber) {
      return [];
    }

    // Datos y Tributario guardan por la misma vía y recargan la ficha.
    const saveSubscriber = async (partial: Partial<UpdateSubscriberPayload>) => {
      await subscribersApi.update(subscriber.id, partial as UpdateSubscriberPayload);
      await loadSubscriber();
    };

    return [
      {
        id: 'vista-general',
        label: 'Vista general',
        content: subscriber360 ? (
          <SubscriberOverviewTab
            subscriber360={subscriber360}
            canReadPrivacy={canReadPrivacy}
            onNavigate={selectSubscriberTab}
            statement={statement.data}
            accountSummary={
              canReadBilling ? (
                <SubscriberStatementSummary
                  statement={statement}
                  contracts={subscriber360.contracts}
                  anonymized={anonymized}
                  onOpenBilling={openBillingInvoices}
                />
              ) : undefined
            }
            equipmentCard={
              canReadEquipment ? (
                <SubscriberInstalledEquipmentCard
                  equipment={equipment}
                  onOpenEquipment={() => selectSubscriberTab('equipos')}
                />
              ) : undefined
            }
          />
        ) : null,
      },
      {
        id: 'servicios',
        label: 'Servicios',
        content: subscriber360 ? (
          <div className="space-y-4">
            <ServiciosTab
              subscriber360={subscriber360}
              onReload={async () => {
                // Refresca sin desmontar la pestaña: un skeleton perdería el
                // drawer abierto y su estado tras cambiar el plan o activar.
                await loadSubscriber(true);
              }}
              onOpenLifecycle={(action, contractId) => {
                setLifecycleAction(action);
                setLifecycleContractId(contractId ?? null);
                setLifecycleSuccess(null);
              }}
            />
            {canReadNetworkProvisioning ? (
              <SubscriberTechnicalServiceSection subscriberId={subscriber.id} />
            ) : null}
          </div>
        ) : null,
      },
      ...(canReadEquipment
        ? [
            {
              id: 'equipos',
              label: 'Equipos',
              content: <SubscriberEquipmentTab equipment={equipment} anonymized={anonymized} />,
            },
          ]
        : []),
      ...(canReadBilling
        ? [
            {
              id: 'facturacion',
              label: 'Facturación',
              content: anonymized ? (
                <AnonymizedStatementNotice />
              ) : (
                <SubscriberBillingTab
                  key={subscriber.id}
                  subscriberId={subscriber.id}
                  contracts={subscriber360?.contracts ?? []}
                  statement={statement}
                />
              ),
            },
          ]
        : []),
      {
        id: 'soporte',
        label: 'Soporte',
        content: (
          <SubscriberSupportTab
            subscriber={subscriber}
            contracts={subscriber360?.contracts ?? []}
          />
        ),
      },
      {
        // Pestaña propia como en UISP (decisión del usuario, 2026-11-10). La ficha ya exige
        // CRM_SUBSCRIBERS_READ en el layout; los PDF de cobro solo llegan con la lectura de
        // facturación, y sin ella el estado de cuenta ni siquiera se consulta.
        id: 'documentos',
        label: 'Documentos',
        content: (
          <SubscriberDocumentsPanel
            subscriberId={subscriber.id}
            expedienteId={subscriber360?.expedienteSummary?.id ?? null}
            contracts={subscriber360?.contracts ?? []}
            anonymized={anonymized}
            restricted={subscriber.privacyRestricted}
            focusRequest={documentsFocusRequest}
          />
        ),
      },
      {
        id: 'datos',
        label: 'Datos',
        content: <SubscriberSections subscriber={subscriber} onSave={saveSubscriber} />,
      },
      {
        id: 'tributario',
        label: 'Tributario',
        pending: fiscalDirty,
        content: (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
            <SubscriberFiscalSection
              subscriber={subscriber}
              onSave={saveSubscriber}
              onDirtyChange={setFiscalDirty}
            />
            <TaxProfileBlock
              subscriberId={subscriber.id}
              onNavigateToServices={() => selectSubscriberTab('servicios')}
            />
          </div>
        ),
      },
      {
        id: 'cumplimiento',
        label: 'Cumplimiento',
        content:
          canReadPrivacy && !subscriber360?.privacyDetailsRestricted ? (
            <CompliancePanel
              partyId={subscriber.partyId}
              authorizations={subscriber360?.habeasData ?? []}
              requests={subscriber360?.arcoRequests ?? []}
              canManage={canManagePrivacy}
              contracts={subscriber360?.contracts ?? []}
              requesterDefaults={{
                name:
                  subscriber.personType === PersonType.JURIDICA
                    ? subscriber.businessName
                    : `${subscriber.firstName ?? ''} ${subscriber.lastName ?? ''}`.trim(),
                // Enmascarado por falta de permiso no sirve como documento del solicitante.
                ...(subscriber.documentNumber !== undefined &&
                !isDocumentNumberRestricted(subscriber)
                  ? { document: subscriber.documentNumber }
                  : {}),
                ...((subscriber.email ?? subscriber.phone) !== undefined
                  ? { contact: subscriber.email ?? subscriber.phone ?? null }
                  : {}),
              }}
              onChanged={() => void loadSubscriber(true)}
            />
          ) : (
            <Alert variant="warning">
              <AlertTitle>No tienes acceso a datos de privacidad</AlertTitle>
              <AlertDescription>
                Solicita el permiso de lectura para consultar autorizaciones y solicitudes
                vinculadas.
              </AlertDescription>
            </Alert>
          ),
      },
    ];
  }, [
    subscriber,
    subscriber360,
    selectSubscriberTab,
    openBillingInvoices,
    loadSubscriber,
    canManagePrivacy,
    canReadPrivacy,
    canReadBilling,
    canReadEquipment,
    equipment,
    canReadNetworkProvisioning,
    fiscalDirty,
    statement,
    anonymized,
    documentsFocusRequest,
  ]);

  if (mode === 'create') {
    return (
      <div className="space-y-6 pb-6">
        <PageHeader
          title="Nuevo suscriptor"
          subtitle="Registra un nuevo suscriptor para la empresa autenticada."
        />
        <SubscriberForm
          onCancel={() => router.push('/dashboard/crm/subscribers')}
          onSave={async (payload) => {
            const created = await subscribersApi.create(payload as CreateSubscriberPayload);
            router.push(`/dashboard/crm/subscribers/${created.id}`);
          }}
        />
      </div>
    );
  }

  if (!loading && subscriber?.privacyRestricted) {
    return (
      <div className="space-y-6 pb-6">
        <SubscriberHeader
          subscriber={subscriber}
          marks={subscriber360?.privacyMarks ?? []}
          canReadPrivacy={canReadPrivacy}
          onChangeStatus={() => setDialogOpen(true)}
          onOpenLifecycle={() => undefined}
          onCancelSubscriber={() => undefined}
          onAddContact={() => selectSubscriberTab('datos')}
        />
        <Alert variant="warning">
          <AlertTitle>Datos bloqueados</AlertTitle>
          <AlertDescription>
            La información personal está bloqueada y no se puede editar desde este perfil.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-6">
      {loading && showLoadingSkeleton && (
        <div className="space-y-4" aria-busy="true">
          <SkeletonBlock className="h-24 rounded-2xl" />
          <section className="space-y-3" aria-label="Servicios">
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400" role="status">
              Cargando servicios…
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <SkeletonBlock className="h-28 rounded-xl" />
              <SkeletonBlock className="h-28 rounded-xl" />
            </div>
          </section>
          <SkeletonBlock className="h-64 rounded-2xl" />
        </div>
      )}

      {error && (
        <Alert variant="error">
          <AlertTitle>No fue posible cargar el suscriptor</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {!loading && subscriber && (
        <>
          <div>
            <SubscriberHeader
              subscriber={subscriber}
              contracts={subscriber360?.contracts ?? []}
              marks={subscriber360?.privacyMarks ?? []}
              canReadPrivacy={canReadPrivacy}
              onChangeStatus={() => {
                setStatusDialogMode('advance');
                setDialogOpen(true);
              }}
              onOpenLifecycle={(action) => {
                setLifecycleAction(action);
                setLifecycleContractId(null);
                setLifecycleSuccess(null);
              }}
              onCancelSubscriber={() => {
                setStatusDialogMode('cancel');
                setDialogOpen(true);
              }}
              onAddContact={() => selectSubscriberTab('datos')}
              onCompleteFiscalData={openFiscalCompletion}
              registerActions={registerActions}
              canChangeStatus={actionAccess.manageStatus}
              canEditData={actionAccess.edit}
              tagEditor={
                canAnnotateSubscribers && !anonymized ? (
                  <SubscriberTagEditor
                    subscriberId={subscriber.id}
                    tags={subscriber.tags ?? []}
                    onTagsChange={(tags) =>
                      setSubscriber360((current) =>
                        current
                          ? { ...current, subscriber: { ...current.subscriber, tags } }
                          : current,
                      )
                    }
                  />
                ) : undefined
              }
            />
            {subscriber.contractAutoCreationIssue ? (
              <ContractAutoCreationIssueNotice
                className="mt-2"
                issue={subscriber.contractAutoCreationIssue}
                onCompleteData={() =>
                  selectSubscriberTab(
                    contractAutoCreationCompletionTab(
                      subscriber.contractAutoCreationIssue?.missing ?? [],
                    ),
                  )
                }
                createContractHref={
                  canManageContracts && !anonymized ? newContractHref(subscriber.id) : null
                }
              />
            ) : null}
          </div>

          <div>
            <SubscriberTabsContainer
              tabs={tabs}
              activeTab={activeSubscriberTab}
              onActiveTabChange={selectSubscriberTab}
            />
          </div>

          <SubscriberStatusTransitionDialog
            currentStatus={subscriber.status}
            mode={statusDialogMode}
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            onGoToServices={() => selectSubscriberTab('servicios')}
            onAddContact={() => {
              setDialogOpen(false);
              selectSubscriberTab('datos');
            }}
            onCompleteFiscalData={openFiscalCompletion}
            onTransition={async (payload: TransitionStatusPayload) => {
              await subscribersApi.transitionStatus(subscriber.id, payload);
              await loadSubscriber(true);
            }}
          />
          {lifecycleAction && subscriber360 && (
            <SubscriberLifecycleDialog
              open={Boolean(lifecycleAction)}
              onOpenChange={(open) => {
                if (!open) {
                  setLifecycleAction(null);
                  setLifecycleContractId(null);
                }
              }}
              subscriberId={subscriber.id}
              contracts={subscriber360.contracts}
              action={lifecycleAction}
              contractId={lifecycleContractId}
              onGoToServices={() => selectSubscriberTab('servicios')}
              onSuccess={async (action, affectedCount) => {
                await loadSubscriber(true);
                const subject = affectedCount === 1 ? 'servicio' : 'servicios';
                const verb = affectedCount === 1 ? 'suspendió' : 'suspendieron';
                const title =
                  action === 'SUSPEND'
                    ? 'Servicios suspendidos'
                    : action === 'REACTIVATE'
                      ? 'Servicios reactivados'
                      : affectedCount === 1
                        ? 'Servicio terminado'
                        : 'Servicios terminados';
                const description =
                  action === 'SUSPEND'
                    ? `Se ${verb} ${affectedCount} ${subject}.`
                    : action === 'REACTIVATE'
                      ? affectedCount === 1
                        ? 'Se reactivó 1 servicio.'
                        : `Se reactivaron ${affectedCount} servicios.`
                      : affectedCount === 1
                        ? 'Se terminó 1 servicio.'
                        : `Se terminaron ${affectedCount} servicios.`;
                setLifecycleSuccess({ title, description });
              }}
            />
          )}
          {lifecycleSuccess && (
            <Alert variant="success">
              <AlertTitle>{lifecycleSuccess.title}</AlertTitle>
              <AlertDescription>{lifecycleSuccess.description}</AlertDescription>
            </Alert>
          )}
        </>
      )}
    </div>
  );
}
