'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  KeyFactsPanel,
  OperationalSidePeek,
  SkeletonBlock,
  StageProgress,
  guardLeave,
  useLeaveGuard,
} from '@iwana/ui';
import { AccessPermissionKey } from '@iwana/shared';
const ExpedienteSections = dynamic(
  () =>
    import('@/components/crm/expedientes/sections/ExpedienteSections').then(
      (module) => module.ExpedienteSections,
    ),
  {
    ssr: false,
    loading: () => (
      <p
        role="status"
        aria-live="polite"
        className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400"
      >
        Cargando la gestión…
      </p>
    ),
  },
);
const SeguimientoTab = dynamic(
  () =>
    import('@/components/crm/expedientes/SeguimientoTab').then((module) => module.SeguimientoTab),
  {
    ssr: false,
    loading: () => (
      <p
        role="status"
        aria-live="polite"
        className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400"
      >
        Cargando el seguimiento…
      </p>
    ),
  },
);
import { ArrowLeft, FileText, LayoutDashboard, Phone } from 'lucide-react';
import {
  ApiError,
  CompletenessResult,
  crmApi,
  ExpedienteDetailAttributionSummary,
  ExpedienteDetailBootstrap,
  ExpedienteDetailSummary,
  ExpedienteOperationalMetadata,
  ExpedienteRecord,
  PipelineRecommendation,
  ResponsibilitySnapshot,
  ExpedienteStatus,
} from '@/lib/api-client';
import { ExpedienteHeader } from '@/components/crm/expedientes/ExpedienteHeader';
import { ExpedienteConversionBanner } from '@/components/crm/expedientes/ExpedienteConversionBanner';
import { CloseAsActiveClientDialog } from '@/components/crm/expedientes/CloseAsActiveClientDialog';
import {
  classifyReactivateError,
  ReactivateBlockedAlert,
  type ReactivateBlocked,
} from '@/components/crm/expedientes/ReactivateBlockedAlert';
import { ConsentsPanel } from '@/components/crm/expedientes/ConsentsPanel';
import { getStatusMeta, normalizeStatus } from '@/components/crm/expedientes/expediente-ui';
import { ExpedienteTabsContainer } from '@/components/crm/expedientes/ExpedienteTabsContainer';
import { useAuth } from '@/components/auth/AuthProvider';
import { usePermissions } from '@/components/access-control/permissions-context';
import { canonicalizeExpedientePersonType } from '@/components/crm/expedientes/sections/constants';
import type { SectionSaveResult } from '@/components/crm/expedientes/sections/ExpedienteSections';
import { DocumentSupportSection } from '@/components/crm/expedientes/sections/DocumentSupportSection';
import { AuthorizationsCard } from '@/components/crm/expedientes/AuthorizationsCard';
import { SectionStatusBadge } from '@/components/crm/expedientes/SectionStatusBadge';
import {
  canScheduleInstallation,
  hasMissingOperationalRefsForInstallation,
} from '@/components/crm/expedientes/expediente-scheduling';
import { InstallationVisitNotice } from '@/components/crm/expedientes/InstallationVisitNotice';
import {
  ChangeStageDialog,
  getStageChangeTargets,
  type StageChangeFailure,
} from '@/components/crm/expedientes/ChangeStageDialog';
import { CaseFacts } from '@/components/crm/expedientes/CaseFacts';
import type { CaseAssignment } from '@/components/crm/expedientes/CaseAssignmentEditor';
import type { ContactCardSaved, ContactEditor } from '@/components/crm/expedientes/ContactCard';
import { formatDayMonth } from '@/components/crm/expedientes/follow-up';
import { useCompanyZone } from '@/components/shared/company-zone';
import { NextStepPanel } from '@/components/crm/expedientes/NextStepPanel';
import { PendingPanel } from '@/components/crm/expedientes/PendingPanel';
import { SectionProgressPanel } from '@/components/crm/expedientes/SectionProgressPanel';
import {
  getNextStep,
  getPendingRows,
  type ExpedienteSectionTarget,
  type NextStepAction,
  type PendingInput,
} from '@/components/crm/expedientes/expediente-overview';
import { useExpedienteAuthorizations } from '@/components/crm/expedientes/useExpedienteAuthorizations';
import { useExpedienteVisit } from '@/components/crm/expedientes/useExpedienteVisit';
import {
  formatMissingFieldsMessage,
  isDiscardVisitActiveError,
  getSafeCrmErrorMessage,
  readMissingFields,
} from '@/components/crm/expedientes/crm-error-message';
import {
  invalidateExpedienteTimelineCache,
  resolveExpedienteCacheScope,
} from '@/components/crm/expedientes/expediente-detail-cache';
import type { SectionId } from '@/components/crm/expedientes/sections/types';

// `visibilitychange` y `focus` llegan juntos al volver a la pestaña.
const RETURN_REFRESH_MIN_INTERVAL_MS = 5_000;

export default function ExpedienteDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { user } = useAuth();
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const canReadPrivacy = hasPermission(AccessPermissionKey.PRIVACY_READ);
  const canTransition = hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_TRANSITION);
  const canManageExpediente = hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_MANAGE);
  const canManageResponsibility = hasPermission(
    AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_MANAGE,
  );
  const id = params?.id as string;
  const tenantScope = resolveExpedienteCacheScope(user?.tenantId);
  const [timelineRevision, setTimelineRevision] = useState(0);

  const invalidateTimelineCache = useCallback(() => {
    invalidateExpedienteTimelineCache(tenantScope, id);
  }, [id, tenantScope]);

  const markTimelineMutation = useCallback(() => {
    invalidateTimelineCache();
    setTimelineRevision((current) => current + 1);
  }, [invalidateTimelineCache]);

  const [bootstrapExpediente, setBootstrapExpediente] = useState<ExpedienteDetailSummary | null>(
    null,
  );
  const [detailExpediente, setDetailExpediente] = useState<ExpedienteRecord | null>(null);
  const [completeness, setCompleteness] = useState<CompletenessResult | null>(null);
  const [pipelineRecommendation, setPipelineRecommendation] =
    useState<PipelineRecommendation | null>(null);
  const [subscriberSummary, setSubscriberSummary] =
    useState<ExpedienteDetailBootstrap['subscriberSummary']>(null);
  const [conversionFailure, setConversionFailure] =
    useState<ExpedienteDetailBootstrap['conversionFailure']>(null);
  const [canCloseByException, setCanCloseByException] = useState(false);
  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  const [stageDialogOpen, setStageDialogOpen] = useState(false);
  const stageButtonRef = useRef<HTMLButtonElement>(null);
  // Destino del foco cuando al descartar desaparece «Cambiar etapa».
  const stageProgressRef = useRef<HTMLDivElement>(null);
  const [authorizationsOpen, setAuthorizationsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('vista-general');
  const [focusSection, setFocusSection] = useState<ExpedienteSectionTarget | null>(null);
  const [isRetryingConversion, setIsRetryingConversion] = useState(false);
  const [conversionRetryError, setConversionRetryError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [operationalMetadata, setOperationalMetadata] =
    useState<ExpedienteOperationalMetadata | null>(null);
  // Cambio de etapa, reactivación o recarga fallida: visible desde cualquier pestaña. Los mensajes
  // de guardado viven en cada tarjeta de «Gestión».
  const [stageMessage, setStageMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
    note?: string;
  } | null>(null);
  const [stageBusy, setStageBusy] = useState(false);
  const stageBusyRef = useRef(false);
  const [installationVisitNotice, setInstallationVisitNotice] =
    useState<ExpedienteDetailBootstrap['installationVisitNotice']>(null);
  const [reactivateBlocked, setReactivateBlocked] = useState<ReactivateBlocked | null>(null);
  // Una tarjeta de «Gestión» con cambios: salir de la pestaña o de la página pide confirmación.
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const { guarded, dialog: leaveDialog } = useLeaveGuard(hasUnsavedChanges);
  // «Seguimiento»: una sola edición abierta entre la tarjeta de contacto y «Datos del caso».
  const [followUpEdit, setFollowUpEdit] = useState<ContactEditor | CaseAssignment | null>(null);
  const [followUpNotice, setFollowUpNotice] = useState<string | null>(null);
  const [contactSummary, setContactSummary] =
    useState<ExpedienteDetailBootstrap['contactSummary']>(null);
  const companyZone = useCompanyZone(activeTab === 'seguimiento');
  const [currentAttribution, setCurrentAttribution] =
    useState<ExpedienteDetailAttributionSummary | null>(null);
  const [responsibility, setResponsibility] = useState<ResponsibilitySnapshot | null>(null);
  const [tabStatus, setTabStatus] = useState<
    Record<'gestion' | 'seguimiento', 'idle' | 'loading' | 'loaded' | 'error'>
  >({ gestion: 'idle', seguimiento: 'idle' });
  const [tabErrors, setTabErrors] = useState<Record<'gestion' | 'seguimiento', string | null>>({
    gestion: null,
    seguimiento: null,
  });
  // Controla que el spinner de carga full-page solo se muestre en la carga inicial.
  // Las recargas posteriores (después de guardar) son silenciosas para no resetear el tab activo.
  const initialLoadDone = useRef(false);
  const bootstrapRequestRef = useRef<Promise<ExpedienteDetailBootstrap> | null>(null);
  const detailRequestRef = useRef<Promise<ExpedienteRecord> | null>(null);
  const detailExpedienteRef = useRef<ExpedienteRecord | null>(null);
  const activeExpedienteIdRef = useRef<string | null>(null);
  const activeExpedienteScopeRef = useRef<string | null>(null);
  const bootstrapDataConsentRevokedRef = useRef(false);
  const requestGenerationRef = useRef(0);
  const tabRequestGenerationRef = useRef<Record<'gestion' | 'seguimiento', number>>({
    gestion: 0,
    seguimiento: 0,
  });

  const expediente = detailExpediente ?? bootstrapExpediente;
  const isPrivacyRestricted = expediente?.privacyRestricted !== false;

  const canRetryConversion =
    permissionsStatus === 'ready' &&
    hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION);
  const canOpenSubscriber =
    permissionsStatus === 'ready' && hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
  const installationReadiness = completeness?.installationReadiness ?? null;
  const canCoordinateInstallationVisit = Boolean(
    expediente &&
    canScheduleInstallation({
      status: expediente.status,
      canTransition: installationReadiness?.canTransition ?? false,
    }),
  );

  const applyBootstrap = useCallback((bootstrap: ExpedienteDetailBootstrap) => {
    bootstrapDataConsentRevokedRef.current = bootstrap.expediente.dataConsentRevoked;
    setBootstrapExpediente(bootstrap.expediente);
    setCompleteness(bootstrap.completeness);
    setPipelineRecommendation(bootstrap.pipelineRecommendation ?? null);
    setOperationalMetadata(bootstrap.operationalMetadata);
    setCurrentAttribution(bootstrap.currentAttribution);
    setContactSummary(bootstrap.contactSummary ?? null);
    setResponsibility(bootstrap.responsibility);
    setSubscriberSummary(bootstrap.subscriberSummary);
    setConversionFailure(bootstrap.conversionFailure);
    setCanCloseByException(bootstrap.canCloseByException ?? false);
    setInstallationVisitNotice(bootstrap.installationVisitNotice ?? null);
  }, []);

  const applyDetailExpediente = useCallback((detail: ExpedienteRecord) => {
    const safeDetail: ExpedienteRecord = {
      ...detail,
      dataConsentRevoked: detail.dataConsentRevoked ?? bootstrapDataConsentRevokedRef.current,
    };
    detailExpedienteRef.current = safeDetail;
    setDetailExpediente(safeDetail);
  }, []);

  const loadBootstrapRequest = useCallback(
    (force = false): Promise<ExpedienteDetailBootstrap> => {
      if (!force && bootstrapRequestRef.current) {
        return bootstrapRequestRef.current;
      }

      let request: Promise<ExpedienteDetailBootstrap>;
      request = crmApi
        .getExpedienteBootstrap(id)
        .then((response) => response.data)
        .catch((requestError: unknown) => {
          if (bootstrapRequestRef.current === request) {
            bootstrapRequestRef.current = null;
          }
          throw requestError;
        });
      bootstrapRequestRef.current = request;
      return request;
    },
    [id],
  );

  const loadDetailRequest = useCallback(
    (force = false): Promise<ExpedienteRecord> => {
      if (!force && detailExpedienteRef.current) {
        return Promise.resolve(detailExpedienteRef.current);
      }
      if (!force && detailRequestRef.current) {
        return detailRequestRef.current;
      }

      let request: Promise<ExpedienteRecord>;
      request = crmApi
        .getExpediente(id)
        .then((response) => response.data)
        .finally(() => {
          if (detailRequestRef.current === request) {
            detailRequestRef.current = null;
          }
        });
      detailRequestRef.current = request;
      return request;
    },
    [id],
  );

  const invalidateStaleTabState = useCallback((preserveTab?: 'gestion' | 'seguimiento') => {
    setTabStatus((current) => {
      const next = { ...current };
      let changed = false;
      for (const tab of ['gestion', 'seguimiento'] as const) {
        if (tab !== preserveTab && current[tab] === 'loading') {
          next[tab] = 'idle';
          changed = true;
        }
      }
      return changed ? next : current;
    });
    setTabErrors((current) => {
      const next = { ...current };
      if (preserveTab !== 'gestion') next.gestion = null;
      if (preserveTab !== 'seguimiento') next.seguimiento = null;
      return next;
    });
  }, []);

  const loadExpediente = useCallback(
    async (options?: { clearStageMessage?: boolean }): Promise<boolean> => {
      const clearStageMessage = options?.clearStageMessage ?? true;
      const requestGeneration = ++requestGenerationRef.current;
      invalidateStaleTabState();
      const isCurrentRequest = () =>
        activeExpedienteIdRef.current === id &&
        activeExpedienteScopeRef.current === tenantScope &&
        requestGenerationRef.current === requestGeneration;
      const isInitial = !initialLoadDone.current;
      const hasLoadedDetail = Boolean(detailExpedienteRef.current);

      try {
        if (isInitial) setLoading(true);

        const bootstrapPromise = loadBootstrapRequest(!isInitial);
        const detailPromise = hasLoadedDetail ? loadDetailRequest(true) : null;
        const [bootstrapResult, detailResult] = await Promise.allSettled([
          bootstrapPromise,
          detailPromise ?? Promise.resolve<ExpedienteRecord | null>(null),
        ]);

        if (!isCurrentRequest()) {
          return false;
        }
        if (bootstrapResult.status === 'rejected') {
          throw bootstrapResult.reason;
        }
        if (detailResult.status === 'rejected') {
          throw detailResult.reason;
        }
        applyBootstrap(bootstrapResult.value);
        if (detailPromise && detailResult.value) {
          applyDetailExpediente(detailResult.value);
        }

        setError(null);
        if (clearStageMessage) {
          setStageMessage(null);
        }
        return true;
      } catch (err) {
        if (!isCurrentRequest()) {
          return false;
        }
        if (isInitial) {
          setError('No fue posible cargar la oportunidad solicitada.');
        } else {
          setStageMessage({
            tone: 'error',
            text: 'No fue posible actualizar la información de la oportunidad.',
          });
        }
        return false;
      } finally {
        if (isInitial && isCurrentRequest()) {
          setLoading(false);
          initialLoadDone.current = true;
        }
      }
    },
    [
      applyBootstrap,
      applyDetailExpediente,
      id,
      loadBootstrapRequest,
      loadDetailRequest,
      invalidateStaleTabState,
      tenantScope,
    ],
  );

  const clearFocusSection = useCallback(() => setFocusSection(null), []);

  const handleTabChange = useCallback(
    (tabId: string) => {
      if (tabId !== 'gestion' && tabId !== 'seguimiento') {
        return;
      }

      const lazyTab = tabId as 'gestion' | 'seguimiento';
      if (tabStatus[lazyTab] === 'loaded' || tabStatus[lazyTab] === 'loading') {
        return;
      }
      setTabErrors((current) => ({ ...current, [lazyTab]: null }));
      setTabStatus((current) => ({ ...current, [lazyTab]: 'loading' }));
      const requestGeneration = ++requestGenerationRef.current;
      invalidateStaleTabState(lazyTab);
      tabRequestGenerationRef.current[lazyTab] = requestGeneration;
      const isCurrentTabRequest = () =>
        activeExpedienteIdRef.current === id &&
        activeExpedienteScopeRef.current === tenantScope &&
        requestGenerationRef.current === requestGeneration &&
        tabRequestGenerationRef.current[lazyTab] === requestGeneration;

      if (lazyTab === 'seguimiento') {
        setTabStatus((current) => ({ ...current, seguimiento: 'loaded' }));
        return;
      }

      const request = loadDetailRequest().then((detail) => {
        if (isCurrentTabRequest()) {
          applyDetailExpediente(detail);
        }
      });
      void request
        .then(() => {
          if (!isCurrentTabRequest()) return;
          setTabStatus((current) => ({ ...current, [lazyTab]: 'loaded' }));
        })
        .catch(() => {
          if (!isCurrentTabRequest()) return;
          setTabStatus((current) => ({ ...current, [lazyTab]: 'error' }));
          setTabErrors((current) => ({
            ...current,
            [lazyTab]: 'No fue posible cargar esta sección. Intenta de nuevo.',
          }));
        });
    },
    [applyDetailExpediente, id, invalidateStaleTabState, loadDetailRequest, tabStatus, tenantScope],
  );

  useEffect(() => {
    if (!id) return;

    if (activeExpedienteIdRef.current !== id || activeExpedienteScopeRef.current !== tenantScope) {
      requestGenerationRef.current += 1;
      activeExpedienteIdRef.current = id;
      activeExpedienteScopeRef.current = tenantScope;
      initialLoadDone.current = false;
      bootstrapRequestRef.current = null;
      detailRequestRef.current = null;
      detailExpedienteRef.current = null;
      setBootstrapExpediente(null);
      setDetailExpediente(null);
      setCompleteness(null);
      setPipelineRecommendation(null);
      setSubscriberSummary(null);
      setConversionFailure(null);
      setIsRetryingConversion(false);
      setConversionRetryError(null);
      setOperationalMetadata(null);
      setCurrentAttribution(null);
      setResponsibility(null);
      setContactSummary(null);
      setFollowUpEdit(null);
      setFollowUpNotice(null);
      setStageDialogOpen(false);
      setAuthorizationsOpen(false);
      setActiveTab('vista-general');
      setFocusSection(null);
      setStageMessage(null);
      setTabStatus({ gestion: 'idle', seguimiento: 'idle' });
      setTabErrors({ gestion: null, seguimiento: null });
    }

    void loadExpediente();
  }, [id, loadExpediente, tenantScope]);

  const visit = useExpedienteVisit({
    expedienteId: id,
    tenantScope,
    status: expediente?.status,
    active: !loading && !isPrivacyRestricted && !expediente?.anonymizedAt,
    loadDetail: loadDetailRequest,
  });
  const refreshVisitRef = useRef(visit.refresh);
  refreshVisitRef.current = visit.refresh;

  const canReadSubscribers =
    permissionsStatus === 'ready' && hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
  const authorizations = useExpedienteAuthorizations({
    expedienteId: id,
    subscriberId: subscriberSummary?.id ?? null,
    canReadSubscriberAuthorizations: canReadPrivacy && canReadSubscribers,
    enabled: !loading && !isPrivacyRestricted,
  });

  const statusRef = useRef(expediente?.status);
  statusRef.current = expediente?.status;
  const lastReturnRefreshRef = useRef(0);

  // La etapa puede cambiar desde otra pestaña (agendar o cerrar la visita): se relee al volver.
  // No sube la generación (no cancela una acción en curso); el borrador abierto vive en su tarjeta.
  useEffect(() => {
    const refreshOnReturn = async () => {
      if (document.visibilityState !== 'visible' || !initialLoadDone.current) return;
      if (Date.now() - lastReturnRefreshRef.current < RETURN_REFRESH_MIN_INTERVAL_MS) return;
      lastReturnRefreshRef.current = Date.now();
      refreshVisitRef.current();
      const generation = requestGenerationRef.current;

      try {
        const [bootstrap, detail] = await Promise.all([
          loadBootstrapRequest(true),
          detailExpedienteRef.current ? loadDetailRequest(true) : null,
        ]);
        if (requestGenerationRef.current !== generation) return;
        if (statusRef.current !== bootstrap.expediente.status) {
          markTimelineMutation();
        }
        applyBootstrap(bootstrap);
        if (detail) applyDetailExpediente(detail);
      } catch {
        // Relectura en segundo plano: se conserva lo que ya está en pantalla.
      }
    };
    const handleReturn = () => void refreshOnReturn();

    document.addEventListener('visibilitychange', handleReturn);
    window.addEventListener('focus', handleReturn);
    return () => {
      document.removeEventListener('visibilitychange', handleReturn);
      window.removeEventListener('focus', handleReturn);
    };
  }, [
    applyBootstrap,
    applyDetailExpediente,
    loadBootstrapRequest,
    loadDetailRequest,
    markTimelineMutation,
  ]);

  // Registrar o revocar en el panel cambia el avance y los avisos: se relee la ficha.
  const authorizationSignature =
    authorizations.state === 'ready'
      ? authorizations.items.map((item) => item.status).join(',')
      : null;
  const authorizationScope = `${id}|${subscriberSummary?.id ?? ''}`;
  const seenAuthorizationsRef = useRef<{ scope: string; signature: string } | null>(null);
  useEffect(() => {
    if (authorizationSignature === null) return;
    const seen = seenAuthorizationsRef.current;
    seenAuthorizationsRef.current = {
      scope: authorizationScope,
      signature: authorizationSignature,
    };
    if (seen?.scope === authorizationScope && seen.signature !== authorizationSignature) {
      markTimelineMutation();
      void loadExpediente({ clearStageMessage: false });
    }
  }, [authorizationScope, authorizationSignature, loadExpediente, markTimelineMutation]);

  const handleSaveSection = async (
    section: SectionId,
    payload: Record<string, unknown>,
  ): Promise<SectionSaveResult> => {
    try {
      await crmApi.updateExpedienteSection(id, section, payload);
      markTimelineMutation();
      return { ok: true, refreshed: await loadExpediente() };
    } catch (err) {
      return {
        ok: false,
        message: getSafeCrmErrorMessage(err, 'No fue posible guardar la sección.'),
      };
    }
  };

  const closeFollowUpEdit = useCallback(() => setFollowUpEdit(null), []);
  const dismissFollowUpNotice = useCallback(() => setFollowUpNotice(null), []);

  // Guardado en «Seguimiento»: historial a la página 1 y relectura silenciosa de la ficha.
  const refreshAfterFollowUp = (message: string) => {
    setFollowUpNotice(message);
    markTimelineMutation();
    void loadExpediente({ clearStageMessage: false });
  };

  const handleContactSaved = ({ message, summary }: ContactCardSaved) => {
    setContactSummary((current) => (current ? { ...current, ...summary } : current));
    refreshAfterFollowUp(message);
  };

  const scheduleVisit = (
    nextAction: 'schedule-now' | 'send-to-pending',
    additionalReason?: string,
  ) =>
    visit.coordinate(nextAction, {
      canCoordinate: canCoordinateInstallationVisit,
      ...(additionalReason ? { additionalReason } : {}),
    });

  const applyStage = async (
    targetStatus: ExpedienteStatus,
    reason: string,
  ): Promise<StageChangeFailure | null> => {
    try {
      setStageMessage(null);
      const response = await crmApi.transitionExpedienteStatus(id, {
        targetStatus,
        ...(reason ? { reason } : {}),
      });
      markTimelineMutation();
      if (!(await loadExpediente({ clearStageMessage: false }))) {
        return null;
      }
      const warning = response.transitionWarning;
      setStageMessage({
        tone: 'success',
        text: `La etapa cambió a ${getStatusMeta(targetStatus).label}.`,
        ...(warning ? { note: `${warning.title}. ${warning.message}` } : {}),
      });
      return null;
    } catch (err) {
      if (targetStatus === 'DESCARTADO' && isDiscardVisitActiveError(err)) {
        return { kind: 'discard-blocked' };
      }
      const error = (message: string): StageChangeFailure => ({ kind: 'error', message });
      if (
        targetStatus === 'LISTO_PARA_INSTALACION' &&
        err instanceof ApiError &&
        err.status === 422 &&
        err.code === 'EXPEDIENTE_DATA_AUTHORIZATION_REQUIRED'
      ) {
        return error(
          'Para pasar a Listo para instalación, registra la autorización de tratamiento de datos en Autorizaciones.',
        );
      }
      if (err instanceof ApiError) {
        const missing = readMissingFields(err);
        if (
          targetStatus === 'INSTALACION_AGENDADA' &&
          hasMissingOperationalRefsForInstallation(missing)
        ) {
          // La etapa la pone la visita: se coordina sin duplicar la que ya exista.
          const { activeHref } = visit;
          if (activeHref) {
            guardLeave(() => router.push(activeHref));
            return null;
          }
          // Sin poder coordinar no se cierra en silencio: se dice lo que falta.
          if (!visit.hasActiveWork && canCoordinateInstallationVisit) {
            const failure = await scheduleVisit('schedule-now');
            return failure ? error(failure) : null;
          }
        }
        // El paso a «Listo» nombra todos sus requisitos, sin recortar la lista.
        if (missing.length > 0) {
          return error(
            formatMissingFieldsMessage(
              missing,
              targetStatus === 'LISTO_PARA_INSTALACION' ? missing.length : undefined,
            ),
          );
        }
      }
      return error(getSafeCrmErrorMessage(err, 'No fue posible cambiar la etapa.'));
    }
  };

  const handleCloseByException = async (reason: string) => {
    const response = await crmApi.transitionExpedienteStatus(id, {
      targetStatus: 'CLIENTE_ACTIVO',
      reason,
    });
    markTimelineMutation();
    setCloseDialogOpen(false);
    if (!(await loadExpediente({ clearStageMessage: false }))) {
      return;
    }
    const warning = response.transitionWarning;
    setStageMessage({
      tone: 'success',
      text: 'La oportunidad quedó como cliente activo.',
      ...(warning ? { note: `${warning.title}. ${warning.message}` } : {}),
    });
  };

  const handleRetryConversion = async () => {
    if (!canRetryConversion || isRetryingConversion) {
      return;
    }

    setIsRetryingConversion(true);
    setConversionRetryError(null);
    let retryFailed = false;
    try {
      await crmApi.retryExpedienteConversion(id);
      markTimelineMutation();
    } catch {
      retryFailed = true;
    }

    const refreshed = await loadExpediente({ clearStageMessage: false });
    if (!refreshed) {
      setConversionRetryError('No fue posible actualizar la información de la oportunidad.');
    } else if (retryFailed) {
      setConversionRetryError('No fue posible reintentar la conversión. Intenta de nuevo.');
    }
    setIsRetryingConversion(false);
  };

  const handleReactivate = async () => {
    try {
      setStageMessage(null);
      setReactivateBlocked(null);
      await crmApi.reactivateExpediente(id);
      markTimelineMutation();
      if (!(await loadExpediente())) {
        return;
      }
      setStageMessage({ tone: 'success', text: 'Oportunidad reactivada correctamente.' });
    } catch (err) {
      const blocked = classifyReactivateError(err);
      if (blocked) {
        setReactivateBlocked(blocked);
        return;
      }
      setStageMessage({
        tone: 'error',
        text: getSafeCrmErrorMessage(err, 'No fue posible reactivar la oportunidad.'),
      });
    }
  };

  // Acción directa de «Siguiente paso»: una a la vez.
  const runStageAction = async (action: () => Promise<void>) => {
    if (stageBusyRef.current) return;
    stageBusyRef.current = true;
    setStageBusy(true);
    try {
      await action();
    } finally {
      stageBusyRef.current = false;
      setStageBusy(false);
    }
  };

  const openSection = (section: ExpedienteSectionTarget | null) => {
    setActiveTab('gestion');
    handleTabChange('gestion');
    setFocusSection(section);
  };

  const canManageAttribution = hasPermission(
    AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_MANAGE,
  );

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <span role="status" className="sr-only">
          Cargando la oportunidad…
        </span>
        <SkeletonBlock className="h-16 w-2/3 rounded-2xl" />
        <SkeletonBlock className="h-8 rounded-full" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="space-y-4">
            <SkeletonBlock className="h-28 rounded-2xl" />
            <SkeletonBlock className="h-64 rounded-2xl" />
          </div>
          <SkeletonBlock className="h-80 rounded-2xl" />
        </div>
      </div>
    );
  }

  if (error || !expediente) {
    return (
      <div className="space-y-4">
        <Alert
          variant="error"
          action={
            <Button type="button" variant="secondary" size="sm" onClick={() => router.back()}>
              <ArrowLeft aria-hidden="true" />
              Volver
            </Button>
          }
        >
          <AlertTitle>No fue posible cargar la oportunidad</AlertTitle>
          <AlertDescription>{error || 'Oportunidad no encontrada.'}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const stage = normalizeStatus(expediente.status) as ExpedienteStatus;
  const canTransitionStage =
    canTransition &&
    !expediente.anonymizedAt &&
    !isPrivacyRestricted &&
    getStageChangeTargets(stage, canCloseByException).length > 0;
  const pendingInput: PendingInput = {
    status: stage,
    anonymized: Boolean(expediente.anonymizedAt),
    suggestedStatus: (pipelineRecommendation?.suggestedStatus ?? null) as ExpedienteStatus | null,
    blockingRequirements: pipelineRecommendation?.blockingRequirements ?? [],
    informationalRequirements: pipelineRecommendation?.informationalRequirements ?? [],
    missingRequirements: completeness?.missingRequirements ?? [],
    readiness: installationReadiness,
    authorizations,
    dataConsentRevoked: Boolean(expediente.dataConsentRevoked),
    subscriber: subscriberSummary,
    canOpenSubscriber: canReadSubscribers,
    canReadSupports: hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_SUPPORTS_READ),
  };
  const pendingRows = getPendingRows(pendingInput);
  const canManageConsents = hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_CONSENTS_MANAGE);
  const nextStep = getNextStep({
    ...pendingInput,
    feasibility: expediente.feasibility ?? null,
    pendingRows,
    visit: visit.state,
    canCoordinate: canCoordinateInstallationVisit,
    canTransition,
    canManage: canManageExpediente,
    canManageConsents,
    canOpenPendingVisits: visit.canOpenPendingVisits,
  });

  const handleNextStep = (action: NextStepAction) => {
    switch (action.kind) {
      case 'complete-data': {
        const target = action.section
          ? { kind: 'section' as const, section: action.section }
          : pendingRows[0]?.target;
        if (target?.kind === 'authorizations') setAuthorizationsOpen(true);
        else if (target?.kind === 'subscriber') router.push(target.href);
        else openSection(target?.kind === 'section' ? target.section : null);
        break;
      }
      case 'authorizations':
        setAuthorizationsOpen(true);
        break;
      case 'transition':
        void runStageAction(async () => {
          const failure = await applyStage(action.target, '');
          if (failure?.kind === 'error') {
            setStageMessage({ tone: 'error', text: failure.message });
          }
        });
        break;
      case 'schedule-now':
      case 'send-to-pending':
        void scheduleVisit(action.kind);
        break;
      case 'reactivate':
        void runStageAction(handleReactivate);
        break;
      case 'retry-visit':
        visit.refresh();
        break;
      default:
        break;
    }
  };

  const tabVistaGeneral = (
    <div className="space-y-4">
      {nextStep ? (
        <NextStepPanel
          key={stage}
          step={nextStep}
          busy={stageBusy || visit.isBusy}
          coordinationError={visit.coordinationError}
          onAction={handleNextStep}
          onAdditionalVisit={(reason) => void scheduleVisit('schedule-now', reason)}
        />
      ) : null}
      {stage === 'DESCARTADO' || expediente.anonymizedAt ? null : (
        <PendingPanel
          rows={pendingRows}
          authorizations={authorizations}
          canManage={canManageExpediente}
          canOpenSubscriber={canReadSubscribers}
          onOpenSection={openSection}
          onOpenAuthorizations={() => setAuthorizationsOpen(true)}
        />
      )}
      <SectionProgressPanel completeness={completeness} />
    </div>
  );

  const renderLazyTab = (tabId: 'gestion' | 'seguimiento', content: ReactNode): ReactNode => {
    if (tabStatus[tabId] === 'loading') {
      return (
        <div className="space-y-3" aria-busy="true" role="status" aria-live="polite">
          <SkeletonBlock className="h-10 rounded-xl" />
          <SkeletonBlock className="h-48 rounded-2xl" />
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            Cargando información operativa…
          </p>
        </div>
      );
    }

    if (tabStatus[tabId] === 'error') {
      return (
        <Alert
          variant="error"
          action={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => handleTabChange(tabId)}
            >
              Reintentar
            </Button>
          }
        >
          <AlertTitle>No fue posible cargar esta sección</AlertTitle>
          <AlertDescription>
            {tabErrors[tabId] ?? 'Intenta de nuevo para continuar.'}
          </AlertDescription>
        </Alert>
      );
    }

    return content;
  };

  const tabSecciones = detailExpediente ? (
    <ExpedienteSections
      tenantScope={tenantScope}
      expediente={detailExpediente}
      completeness={completeness}
      pendingRows={pendingRows}
      onSaveSection={handleSaveSection}
      onDirtyChange={setHasUnsavedChanges}
      focusSection={focusSection}
      onSectionFocused={clearFocusSection}
    />
  ) : null;

  // Suprimida o bloqueada por conservación: «Seguimiento» solo se lee (la API responde 409).
  const followUpReadOnly =
    Boolean(expediente.anonymizedAt) ||
    Boolean(expediente.privacyMarks?.includes('DATOS_BLOQUEADOS'));

  const followUpStageClosed = stage === 'DESCARTADO' || stage === 'CLIENTE_ACTIVO';
  const editingContact = followUpEdit === 'contact' || followUpEdit === 'next';
  const editingAssignment = followUpEdit === 'responsible' || followUpEdit === 'origin';
  const openFollowUpEdit = (editor: ContactEditor | CaseAssignment) => {
    setFollowUpNotice(null);
    setFollowUpEdit(editor);
  };

  const tabSeguimiento = bootstrapExpediente ? (
    <SeguimientoTab
      expedienteId={bootstrapExpediente.id}
      tenantScope={tenantScope}
      timelineRevision={timelineRevision}
      contactSummary={contactSummary}
      loadDetail={loadDetailRequest}
      zone={companyZone}
      stageClosed={followUpStageClosed}
      canManageExpediente={canManageExpediente}
      readOnly={followUpReadOnly}
      editing={editingContact ? followUpEdit : null}
      editDisabled={editingAssignment}
      onEdit={openFollowUpEdit}
      onClose={closeFollowUpEdit}
      onDirtyChange={setHasUnsavedChanges}
      notice={followUpNotice}
      onDismissNotice={dismissFollowUpNotice}
      onSaved={handleContactSaved}
    />
  ) : null;

  const caseFollowUp =
    activeTab === 'seguimiento'
      ? {
          expedienteId: id,
          tenantScope,
          interest: expediente,
          responsibleSince:
            responsibility?.currentResponsibleAssignedAt && companyZone.status === 'ready'
              ? formatDayMonth(responsibility.currentResponsibleAssignedAt, companyZone.timeZone)
              : null,
          canManageResponsibility: canManageResponsibility && !followUpReadOnly,
          canManageAttribution: canManageAttribution && !followUpReadOnly,
          editing: editingAssignment ? followUpEdit : null,
          editDisabled: editingContact,
          onEdit: openFollowUpEdit,
          onClose: closeFollowUpEdit,
          onDirtyChange: setHasUnsavedChanges,
          onSaved: refreshAfterFollowUp,
        }
      : undefined;

  const showCardStatus = completeness !== null && stage !== 'DESCARTADO';
  const supportsPersonType = canonicalizeExpedientePersonType(detailExpediente?.personType) || null;
  const asideCards =
    activeTab === 'gestion' &&
    tabStatus.gestion === 'loaded' &&
    detailExpediente &&
    !expediente.anonymizedAt ? (
      <>
        <AuthorizationsCard
          authorizations={authorizations}
          pendingRows={pendingRows}
          showStatus={showCardStatus}
          canRegister={canManageConsents && !subscriberSummary}
          onOpen={() => setAuthorizationsOpen(true)}
        />
        {/* Los soportes incluyen escaneos de identidad: solo con `crm.expedientes.supports.read`. */}
        {pendingInput.canReadSupports ? (
          <DocumentSupportSection
            key={detailExpediente.id}
            expedienteId={detailExpediente.id}
            personType={supportsPersonType}
            status={
              showCardStatus ? (
                <SectionStatusBadge
                  rows={[]}
                  missing={
                    (completeness?.missingRequirements ?? []).filter(
                      (item) => item.sectionKey === 'documentSupport',
                    ).length
                  }
                  missingLabel="Recomendado"
                />
              ) : null
            }
            onSaved={async () => {
              markTimelineMutation();
              await loadExpediente();
            }}
          />
        ) : null}
      </>
    ) : undefined;

  const loadingTabId =
    tabStatus.gestion === 'loading'
      ? 'gestion'
      : tabStatus.seguimiento === 'loading'
        ? 'seguimiento'
        : null;

  return (
    <div className="space-y-4 pb-6">
      <ExpedienteHeader
        fullName={expediente.anonymizedAt ? '' : expediente.fullName}
        privacyRestricted={isPrivacyRestricted}
        anonymizedAt={expediente.anonymizedAt}
        anonymizedRequestId={expediente.anonymizedRequestId}
        canReadPrivacy={canReadPrivacy}
        status={expediente.status}
        createdAt={expediente.createdAt}
        createdBy={operationalMetadata?.createdBy.name?.trim() || null}
        actions={
          canTransitionStage ? (
            <Button
              ref={stageButtonRef}
              type="button"
              variant="secondary"
              onClick={() => setStageDialogOpen(true)}
            >
              Cambiar etapa
            </Button>
          ) : undefined
        }
      />
      {isPrivacyRestricted ? (
        <Alert variant="warning">
          <AlertTitle>Datos bloqueados</AlertTitle>
          <AlertDescription>
            La información personal está bloqueada y no se puede consultar ni editar desde esta
            oportunidad.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <div
            ref={stageProgressRef}
            role="group"
            aria-label="Estado de la oportunidad"
            tabIndex={-1}
            className="rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-iwana-primary dark:focus-visible:ring-iwana-primary-300"
          >
            <StageProgress status={stage} previousStatus={expediente.previousStatus} />
          </div>
          {stageMessage ? (
            <Alert variant={stageMessage.tone}>
              <AlertTitle as="p">
                {stageMessage.tone === 'error'
                  ? 'No fue posible completar la acción'
                  : 'Acción completada'}
              </AlertTitle>
              <AlertDescription>{stageMessage.text}</AlertDescription>
              {stageMessage.note ? <AlertDescription>{stageMessage.note}</AlertDescription> : null}
            </Alert>
          ) : null}
          <ExpedienteConversionBanner
            status={expediente.status}
            subscriberSummary={subscriberSummary}
            conversionFailure={conversionFailure}
            canRetryConversion={canRetryConversion}
            canOpenSubscriber={canOpenSubscriber}
            isRetrying={isRetryingConversion}
            retryError={conversionRetryError}
            onRetryConversion={() => void handleRetryConversion()}
          />
          {installationVisitNotice && stage === 'LISTO_PARA_INSTALACION' ? (
            <InstallationVisitNotice notice={installationVisitNotice} />
          ) : null}
          {reactivateBlocked && stage === 'DESCARTADO' ? (
            <ReactivateBlockedAlert
              blocked={reactivateBlocked}
              subscriberId={canOpenSubscriber ? (subscriberSummary?.id ?? null) : null}
            />
          ) : null}
          <ExpedienteTabsContainer
            key={id}
            value={activeTab}
            onTabChange={(tabId) =>
              guarded(() => {
                setFollowUpEdit(null);
                setFollowUpNotice(null);
                setActiveTab(tabId);
                handleTabChange(tabId);
              })
            }
            loadingTabId={loadingTabId}
            frame={(list, panels) => (
              <KeyFactsPanel
                title="Datos del caso"
                headingLevel={2}
                className="gap-4"
                header={list}
                asideExtra={asideCards}
                facts={
                  <CaseFacts
                    responsibility={responsibility}
                    attribution={currentAttribution}
                    acquisitionChannel={expediente.acquisitionChannel}
                    subscriber={subscriberSummary}
                    canOpenSubscriber={canReadSubscribers}
                    authorizations={authorizations}
                    onOpenAuthorizations={() => setAuthorizationsOpen(true)}
                    showAuthorizations={activeTab !== 'gestion'}
                    followUp={caseFollowUp}
                  />
                }
              >
                {panels}
              </KeyFactsPanel>
            )}
            tabs={[
              {
                id: 'vista-general',
                label: 'Vista general',
                icon: <LayoutDashboard aria-hidden="true" />,
                content: tabVistaGeneral,
              },
              {
                id: 'gestion',
                label: 'Gestión',
                icon: <FileText aria-hidden="true" />,
                content: renderLazyTab('gestion', tabSecciones),
              },
              {
                id: 'seguimiento',
                label: 'Seguimiento',
                icon: <Phone aria-hidden="true" />,
                content: renderLazyTab('seguimiento', tabSeguimiento),
              },
            ]}
          />
          {leaveDialog}
          <ChangeStageDialog
            open={stageDialogOpen}
            onOpenChange={setStageDialogOpen}
            currentStatus={stage}
            canCloseByException={canCloseByException}
            readiness={installationReadiness}
            onApply={applyStage}
            onCloseByException={() => setCloseDialogOpen(true)}
            returnFocusFallbackRef={canTransitionStage ? stageButtonRef : stageProgressRef}
          />
          <CloseAsActiveClientDialog
            open={closeDialogOpen}
            onOpenChange={setCloseDialogOpen}
            onConfirm={handleCloseByException}
            onForbidden={() => void loadExpediente({ clearStageMessage: false })}
            subscriberId={canOpenSubscriber ? (subscriberSummary?.id ?? null) : null}
            returnFocusFallbackRef={stageButtonRef}
          />
          <OperationalSidePeek
            open={authorizationsOpen}
            onOpenChange={setAuthorizationsOpen}
            title="Autorizaciones"
            description="Autorizaciones de tratamiento de datos y contacto (Ley 1581)."
            size="lg"
          >
            <ConsentsPanel
              expedienteId={expediente.id}
              subscriberId={subscriberSummary?.id ?? null}
              canReadSubscriberAuthorizations={canReadPrivacy && canReadSubscribers}
              authorizations={authorizations}
              embedded
            />
          </OperationalSidePeek>
        </>
      )}
    </div>
  );
}
