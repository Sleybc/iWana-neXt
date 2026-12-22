'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
import { useSubscriberFieldAccess } from '@/components/crm/subscribers/subscriber-field-access';
import {
  ACQUISITION_CHANNEL_OPTIONS,
  applyIdentificationDerivedDefaults,
  getIdentificationValidationMessage,
  hasPersistedIdentificationData,
  getSectionPayloadFields,
  getStratumPayloadValue,
  isExpedienteStratumRequired,
  STRATUM_COMMERCIAL_CONFLICT_MESSAGE,
  STRATUM_COMMERCIAL_VALUE,
  buildDraftValues,
  getDirtySections,
  getSectionEditableFields,
  getCandidateTechnologiesFromDraft,
  getTechnicalFeasibilityMissingFields,
  getTechnicalFeasibilityMissingMessage,
  getMunicipiosByDepartamento,
} from '@/components/crm/expedientes/sections/constants';
import {
  canScheduleInstallation,
  hasMissingOperationalRefsForInstallation,
} from '@/components/crm/expedientes/expediente-scheduling';
import { InstallationVisitNotice } from '@/components/crm/expedientes/InstallationVisitNotice';
import {
  ChangeStageDialog,
  type StageChangeFailure,
} from '@/components/crm/expedientes/ChangeStageDialog';
import { CaseFacts } from '@/components/crm/expedientes/CaseFacts';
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
import type { SectionId, DraftValues } from '@/components/crm/expedientes/sections/types';

// `visibilitychange` y `focus` llegan juntos al volver a la pestaña.
const RETURN_REFRESH_MIN_INTERVAL_MS = 5_000;

export default function ExpedienteDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { user } = useAuth();
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const canReadPrivacy = hasPermission(AccessPermissionKey.PRIVACY_READ);
  // D-3 / SEC5-04: lo que el usuario no ve no se reenvía; un nulo borraría el dato guardado.
  const { contact: canReadContact, address: canReadAddress } = useSubscriberFieldAccess();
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
  const [authorizationsOpen, setAuthorizationsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('vista-general');
  const [focusSection, setFocusSection] = useState<ExpedienteSectionTarget | null>(null);
  const [isRetryingConversion, setIsRetryingConversion] = useState(false);
  const [conversionRetryError, setConversionRetryError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draftValues, setDraftValues] = useState<DraftValues>({});
  // Lo que trajo el servidor en la última carga: define qué secciones tienen cambios sin guardar.
  const [savedDraft, setSavedDraft] = useState<DraftValues>({});
  const [savingSection, setSavingSection] = useState<SectionId | null>(null);
  const [operationalMetadata, setOperationalMetadata] =
    useState<ExpedienteOperationalMetadata | null>(null);
  const [technicalInvalidFields, setTechnicalInvalidFields] = useState<string[]>([]);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionMessageTone, setActionMessageTone] = useState<'success' | 'error' | 'info'>('info');
  // Cambio de etapa, reactivación o recarga fallida: visible desde cualquier pestaña. Los mensajes
  // de guardado de secciones (`actionMessage`) se quedan en «Gestión».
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
  const [lockedSections, setLockedSections] = useState<Set<SectionId>>(new Set());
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

  const effectivePersonType = draftValues.personType || null;
  const departmentValue = draftValues['department'];
  const municipalityValue = draftValues['municipality'];

  useEffect(() => {
    if (departmentValue) {
      const currentDept = departmentValue;
      const validMunicipios = getMunicipiosByDepartamento(currentDept);
      if (municipalityValue && !validMunicipios.some((m) => m.value === municipalityValue)) {
        setDraftValues((prev) => ({ ...prev, municipality: '' }));
      }
    }
  }, [departmentValue, municipalityValue]);

  const canRetryConversion =
    permissionsStatus === 'ready' &&
    hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION);
  const canOpenSubscriber =
    permissionsStatus === 'ready' && hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
  const overallProgress = completeness?.overall ?? 0;
  const installationReadiness = completeness?.installationReadiness ?? null;
  const canCoordinateInstallationVisit = Boolean(
    expediente &&
    canScheduleInstallation({
      status: expediente.status,
      overallProgress,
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
    setResponsibility(bootstrap.responsibility);
    setSubscriberSummary(bootstrap.subscriberSummary);
    setConversionFailure(bootstrap.conversionFailure);
    setCanCloseByException(bootstrap.canCloseByException ?? false);
    setInstallationVisitNotice(bootstrap.installationVisitNotice ?? null);
  }, []);

  const applyDetailExpediente = useCallback((detail: ExpedienteRecord, refreshDraft = true) => {
    const safeDetail: ExpedienteRecord = {
      ...detail,
      dataConsentRevoked: detail.dataConsentRevoked ?? bootstrapDataConsentRevokedRef.current,
    };
    detailExpedienteRef.current = safeDetail;
    setDetailExpediente(safeDetail);
    if (refreshDraft) {
      setDraftValues((current) => {
        const nextDraft = buildDraftValues(safeDetail, current);
        setSavedDraft(nextDraft);
        setLockedSections((currentLocks) => {
          const nextLocks = new Set(currentLocks);
          if (hasPersistedIdentificationData(nextDraft)) {
            nextLocks.add('identification');
          } else {
            nextLocks.delete('identification');
          }
          return nextLocks;
        });
        return nextDraft;
      });
    }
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
    async (options?: {
      refreshDraft?: boolean;
      clearActionMessage?: boolean;
    }): Promise<boolean> => {
      const refreshDraft = options?.refreshDraft ?? true;
      const clearActionMessage = options?.clearActionMessage ?? true;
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
          applyDetailExpediente(detailResult.value, refreshDraft);
        }

        setError(null);
        if (clearActionMessage) {
          setActionMessage(null);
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
      setDraftValues({});
      setSavedDraft({});
      setLockedSections(new Set());
      setSavingSection(null);
      setStageDialogOpen(false);
      setAuthorizationsOpen(false);
      setActiveTab('vista-general');
      setFocusSection(null);
      setStageMessage(null);
      setActionMessage(null);
      setActionMessageTone('info');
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
  // No toca el borrador de datos ni sube la generación, así no cancela ni pisa una acción en curso.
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
        if (detail) applyDetailExpediente(detail, false);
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

  const dirtySections = useMemo(
    () => getDirtySections(draftValues, savedDraft),
    [draftValues, savedDraft],
  );

  const handleDiscardSection = (section: SectionId) => {
    const fields = getSectionEditableFields(section);
    setDraftValues((current) => {
      const next = { ...current };
      for (const field of fields) {
        if (field in savedDraft) next[field] = savedDraft[field] ?? '';
        else delete next[field];
      }
      return next;
    });
  };

  const handleDraftChange = (field: string, value: string) => {
    setDraftValues((current) => {
      const nextValues = { ...current, [field]: value };

      if (field === 'personType') {
        return applyIdentificationDerivedDefaults(nextValues);
      }

      return nextValues;
    });
  };

  const handleCandidateTechnologyToggle = (technology: string, checked: boolean) => {
    setDraftValues((current) => {
      const currentValues = getCandidateTechnologiesFromDraft(current);
      const nextValues = checked
        ? Array.from(new Set([...currentValues, technology]))
        : currentValues.filter((value) => value !== technology);
      const currentRecommended = current.availableTechnology?.trim() ?? '';

      let nextRecommended = currentRecommended;
      if (!nextValues.includes(nextRecommended)) {
        nextRecommended = nextValues[0] ?? '';
      }

      if (checked && nextValues.length === 1) {
        nextRecommended = technology;
      }

      return {
        ...current,
        candidateTechnologies: nextValues.join(','),
        availableTechnology: nextRecommended,
      };
    });
  };

  const handleSaveSection = async (section: SectionId) => {
    if (section === 'technical_feasibility') {
      const technicalPayload = {
        // Coordenadas se capturan en UI de viabilidad técnica, pero el backend las persiste en sección location.
        ...(canReadAddress
          ? {
              latitude: draftValues.latitude?.trim() || null,
              longitude: draftValues.longitude?.trim() || null,
            }
          : {}),
        coverageResult: draftValues.coverageResult?.trim() || null,
        feasibility: draftValues.feasibility?.trim() || null,
        candidateTechnologies: getCandidateTechnologiesFromDraft(draftValues),
        availableTechnology: draftValues.availableTechnology?.trim() || null,
        technicalConfidence: draftValues.technicalConfidence?.trim() || null,
        evaluationSource: draftValues.evaluationSource?.trim() || null,
        technicalObservations: draftValues.technicalObservations?.trim() || null,
      };

      const recommendationIsCandidate =
        !technicalPayload.availableTechnology ||
        technicalPayload.candidateTechnologies.includes(technicalPayload.availableTechnology);

      if (!recommendationIsCandidate) {
        setActionMessageTone('error');
        setActionMessage(
          'La opción principal recomendada debe pertenecer a las alternativas técnicamente viables.',
        );
        return;
      }

      const missingMessage = getTechnicalFeasibilityMissingMessage(draftValues);
      if (missingMessage) {
        setTechnicalInvalidFields(getTechnicalFeasibilityMissingFields(draftValues));
        setActionMessageTone('error');
        setActionMessage(missingMessage);
        return;
      }
      setTechnicalInvalidFields([]);

      try {
        setSavingSection(section);
        setActionMessageTone('info');
        setActionMessage(null);

        // Persistimos en ambos endpoints para mantener coherencia UI/API sin perder coordenadas.
        await crmApi.updateExpedienteSection(id, section, technicalPayload);
        if (canReadAddress) {
          await crmApi.updateExpedienteSection(id, 'location', {
            latitude: draftValues.latitude?.trim() || null,
            longitude: draftValues.longitude?.trim() || null,
          });
        }
        markTimelineMutation();

        if (!(await loadExpediente())) {
          return;
        }
        setLockedSections((current) => new Set(current).add(section));
        setActionMessageTone('success');
        setActionMessage('Sección actualizada correctamente.');
      } catch (err) {
        setActionMessageTone('error');
        setActionMessage(getSafeCrmErrorMessage(err, 'No fue posible guardar la sección.'));
      } finally {
        setSavingSection(null);
      }

      return;
    }

    if (section === 'identification') {
      const validationMessage = getIdentificationValidationMessage(draftValues);

      if (validationMessage) {
        setActionMessageTone('error');
        setActionMessage(validationMessage);
        return;
      }
    }

    // La API evalúa el uso con el tipo de persona y de cliente ya guardados, no con el borrador.
    const stratumPersonType = savedDraft.personType ?? null;
    const stratumSegment = savedDraft.customerSegment ?? null;

    if (
      section === 'location' &&
      draftValues.stratum === STRATUM_COMMERCIAL_VALUE &&
      isExpedienteStratumRequired(stratumPersonType, stratumSegment)
    ) {
      setActionMessageTone('error');
      setActionMessage(STRATUM_COMMERCIAL_CONFLICT_MESSAGE);
      return;
    }

    const fieldsToSend = getSectionPayloadFields(section, effectivePersonType);

    const payload = fieldsToSend.reduce<Record<string, unknown>>((accumulator, field) => {
      const value = draftValues[field]?.trim();

      if (field === 'additionalProductIds' || field === 'additionalServiceIds') {
        try {
          const parsed = JSON.parse(value || '[]');
          accumulator[field] = Array.isArray(parsed) ? parsed : [];
        } catch {
          accumulator[field] = [];
        }
        return accumulator;
      }

      if (field === 'altContactName' || field === 'altContactPhone') {
        if (canReadContact) accumulator[field] = value || null;
        return accumulator;
      }

      if (field === 'stratum') {
        const stratum = getStratumPayloadValue(value, stratumPersonType, stratumSegment);
        if (stratum !== undefined) accumulator[field] = stratum;
        return accumulator;
      }

      if (field === 'interestedPlanId') {
        accumulator[field] = value || null;
        return accumulator;
      }

      if (value) {
        accumulator[field] = value;
      }

      return accumulator;
    }, {});

    // Sin acceso al documento llega enmascarado: nunca se reenvía y el API conserva el guardado.
    if (section === 'identification' && detailExpediente?.documentNumberRestricted === true) {
      delete payload.documentNumber;
    }

    try {
      setSavingSection(section);
      setActionMessageTone('info');
      setActionMessage(null);
      await crmApi.updateExpedienteSection(id, section, payload);
      markTimelineMutation();
      if (!(await loadExpediente())) {
        return;
      }
      setLockedSections((current) => new Set(current).add(section));
      setActionMessageTone('success');
      setActionMessage('Sección actualizada correctamente.');
    } catch (err) {
      setActionMessageTone('error');
      setActionMessage(getSafeCrmErrorMessage(err, 'No fue posible guardar la sección.'));
    } finally {
      setSavingSection(null);
    }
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
      if (!(await loadExpediente({ clearActionMessage: false }))) {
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
          if (visit.activeHref) {
            router.push(visit.activeHref);
            return null;
          }
          // Sin poder coordinar no se cierra en silencio: se dice lo que falta.
          if (!visit.hasActiveWork && canCoordinateInstallationVisit) {
            const failure = await scheduleVisit('schedule-now');
            return failure ? error(failure) : null;
          }
        }
        if (missing.length > 0) return error(formatMissingFieldsMessage(missing));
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
    if (!(await loadExpediente({ clearActionMessage: false }))) {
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

    const refreshed = await loadExpediente({ clearActionMessage: false });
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

  const canTransitionStage = canTransition && !expediente.anonymizedAt && !isPrivacyRestricted;
  const stage = normalizeStatus(expediente.status) as ExpedienteStatus;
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
        const target = pendingRows[0]?.target;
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
      draftValues={draftValues}
      onDraftChange={handleDraftChange}
      onSaveSection={handleSaveSection}
      dirtySections={dirtySections}
      onDiscardSection={handleDiscardSection}
      onCandidateTechnologyToggle={handleCandidateTechnologyToggle}
      technicalInvalidFields={technicalInvalidFields}
      lockedSections={lockedSections}
      onUnlockIdentification={() => {
        setLockedSections((prev) => {
          const next = new Set(prev);
          next.delete('identification');
          return next;
        });
      }}
      savingSection={savingSection}
      actionMessage={actionMessage}
      actionMessageTone={actionMessageTone}
      focusSection={focusSection}
      onSectionFocused={clearFocusSection}
      onDocumentSupportSaved={async () => {
        markTimelineMutation();
        await loadExpediente();
      }}
    />
  ) : null;

  const tabSeguimiento = bootstrapExpediente ? (
    <SeguimientoTab
      expedienteId={bootstrapExpediente.id}
      tenantScope={tenantScope}
      timelineRevision={timelineRevision}
      expediente={bootstrapExpediente}
      canManageAttribution={canManageAttribution}
      canManageResponsibility={canManageResponsibility}
      canManageExpediente={canManageExpediente}
      originCreator={operationalMetadata?.createdBy ?? null}
      responsibility={responsibility}
      currentAttribution={currentAttribution}
      onSaved={async () => {
        await loadExpediente();
      }}
    />
  ) : null;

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
          <StageProgress status={stage} previousStatus={expediente.previousStatus} />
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
          <KeyFactsPanel
            title="Datos del caso"
            headingLevel={2}
            facts={
              <CaseFacts
                responsibility={responsibility}
                attribution={currentAttribution}
                acquisitionChannel={expediente.acquisitionChannel}
                subscriber={subscriberSummary}
                canOpenSubscriber={canReadSubscribers}
                authorizations={authorizations}
                onOpenAuthorizations={() => setAuthorizationsOpen(true)}
              />
            }
          >
            <ExpedienteTabsContainer
              key={id}
              value={activeTab}
              onTabChange={(tabId) => {
                setActiveTab(tabId);
                handleTabChange(tabId);
              }}
              loadingTabId={loadingTabId}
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
          </KeyFactsPanel>
          <ChangeStageDialog
            open={stageDialogOpen}
            onOpenChange={setStageDialogOpen}
            currentStatus={stage}
            canCloseByException={canCloseByException}
            readiness={installationReadiness}
            onApply={applyStage}
            onCloseByException={() => setCloseDialogOpen(true)}
            returnFocusFallbackRef={stageButtonRef}
          />
          <CloseAsActiveClientDialog
            open={closeDialogOpen}
            onOpenChange={setCloseDialogOpen}
            onConfirm={handleCloseByException}
            onForbidden={() => void loadExpediente({ clearActionMessage: false })}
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
