'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Panel,
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  DescriptionItem,
  DescriptionList,
  FormStatus,
  Input,
  KeyFactsPanel,
  KeyFactsSection,
  ProgressMeter,
  Select,
  SkeletonBlock,
  cn,
  toneTextVariants,
} from '@iwana/ui';
import { AccessPermissionKey, formatFullName } from '@iwana/shared';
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
import {
  ArrowLeft,
  CalendarCheck2,
  FileText,
  LayoutDashboard,
  Phone,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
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
import {
  EXPEDIENTE_STATUS_META,
  INSTALLATION_STATUSES,
  getStatusMeta,
  formatAcquisitionChannel,
} from '@/components/crm/expedientes/expediente-ui';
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
import { DiscardBlockedAlert } from '@/components/crm/expedientes/DiscardBlockedAlert';
import { InstallationVisitNotice } from '@/components/crm/expedientes/InstallationVisitNotice';
import { ExpedienteSchedulingActions } from '@/components/crm/expedientes/ExpedienteSchedulingActions';
import { useCrmInstallationFieldWork } from '@/components/crm/expedientes/useCrmInstallationFieldWork';
import { useCrmVisitRequestAction } from '@/components/crm/expedientes/useCrmVisitRequestAction';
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
import { getPortalUserRoleLabel } from '@/lib/user-labels';

// `visibilitychange` y `focus` llegan juntos al volver a la pestaña.
const RETURN_REFRESH_MIN_INTERVAL_MS = 5_000;

function getInstallationFieldWorkCtaLabel(
  kind: 'scheduled' | 'in_progress' | 'pending_inbox' | 'none',
): string {
  switch (kind) {
    case 'scheduled':
      return 'Ver la visita agendada';
    case 'in_progress':
      return 'Ver la visita en curso';
    case 'pending_inbox':
      return 'Abrir en pendientes';
    default:
      return 'Coordinar visita de instalación';
  }
}

function getActorLabel(name: string | null | undefined): string {
  return name?.trim() || 'Usuario no disponible';
}

function getCurrentUserDisplayName(
  user:
    | {
        displayName: string;
        firstName: string | null;
        lastName: string | null;
      }
    | null
    | undefined,
): string | null {
  if (!user) {
    return null;
  }

  const fullName = formatFullName(user.firstName, user.lastName).trim();
  return fullName || user.displayName || null;
}

const PIPELINE_STATUS_OPTIONS: Array<{
  value: ExpedienteStatus;
  label: string;
}> = [
  {
    value: 'NUEVO_POTENCIAL',
    label: 'Nuevo',
  },
  {
    value: 'PRECALIFICADO',
    label: 'Precalificado',
  },
  {
    value: 'VALIDANDO_COBERTURA',
    label: 'Validando cobertura',
  },
  {
    value: 'EN_COTIZACION',
    label: 'En cotización',
  },
  {
    value: 'LISTO_PARA_INSTALACION',
    label: 'Listo para instalación',
  },
  {
    value: 'INSTALACION_AGENDADA',
    label: 'Instalación agendada',
  },
  {
    value: 'CLIENTE_ACTIVO',
    label: 'Cliente activo',
  },
  {
    value: 'DESCARTADO',
    label: 'Descartado',
  },
];

const PIPELINE_PROGRESS_ORDER: ExpedienteStatus[] = [
  'NUEVO_POTENCIAL',
  'PRECALIFICADO',
  'VALIDANDO_COBERTURA',
  'EN_COTIZACION',
  'LISTO_PARA_INSTALACION',
  'INSTALACION_AGENDADA',
  'CLIENTE_ACTIVO',
  'DESCARTADO',
];

function getSuggestedTransitionTarget(currentStatus: ExpedienteStatus): ExpedienteStatus {
  const currentIndex = PIPELINE_PROGRESS_ORDER.indexOf(currentStatus);
  if (currentIndex === -1 || currentIndex === PIPELINE_PROGRESS_ORDER.length - 1) {
    return currentStatus;
  }

  return PIPELINE_PROGRESS_ORDER[currentIndex + 1]!;
}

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
  const applyTransitionButtonRef = useRef<HTMLButtonElement>(null);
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
  const [transitionTarget, setTransitionTarget] = useState<ExpedienteStatus | ''>('');
  const [transitionReason, setTransitionReason] = useState('');
  const [technicalInvalidFields, setTechnicalInvalidFields] = useState<string[]>([]);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionMessageTone, setActionMessageTone] = useState<'success' | 'error' | 'info'>('info');
  // Aviso que acompaña a un mensaje de éxito; solo se muestra mientras ese mensaje siga vigente.
  const [actionNote, setActionNote] = useState<{ forMessage: string; text: string } | null>(null);
  const [discardBlocked, setDiscardBlocked] = useState(false);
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
  const [isPreparingInstallation, setIsPreparingInstallation] = useState(false);
  const {
    error: coordinationError,
    isSubmitting: isCoordinatingInstallation,
    submit: submitVisitRequest,
  } = useCrmVisitRequestAction();
  const {
    fieldWork: installationFieldWork,
    isLoading: isInstallationFieldWorkLoading,
    load: loadInstallationFieldWork,
  } = useCrmInstallationFieldWork(id, false, tenantScope);
  const hasActiveInstallationFieldWork = installationFieldWork.kind !== 'none';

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

  const currentUserDisplayName = getCurrentUserDisplayName(user);
  const canRetryConversion =
    permissionsStatus === 'ready' &&
    hasPermission(AccessPermissionKey.CRM_EXPEDIENTES_RETRY_CONVERSION);
  const canOpenSubscriber =
    permissionsStatus === 'ready' && hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
  // R3: sin el permiso de cierre excepcional, «Cliente activo» no se ofrece ni se sugiere.
  const selectedTarget: ExpedienteStatus | '' =
    transitionTarget === 'CLIENTE_ACTIVO' && !canCloseByException ? '' : transitionTarget;
  const lastEditedByLabel =
    operationalMetadata?.lastEditedBy.name?.trim() ||
    currentUserDisplayName ||
    'Usuario no disponible';
  const createdByLabel =
    operationalMetadata?.createdBy.name?.trim() ||
    operationalMetadata?.lastEditedBy.name?.trim() ||
    currentUserDisplayName ||
    'Usuario no disponible';
  const sectionCompleteness = completeness?.sectionCompleteness ?? [];
  const overallProgress = completeness?.overall ?? 0;
  const completedSections = sectionCompleteness.filter(
    (section) => section.percentage >= 100,
  ).length;
  const installationReadiness = completeness?.installationReadiness ?? null;
  const missingRequirements = completeness?.missingRequirements ?? [];
  const canCoordinateInstallationVisit =
    expediente &&
    canScheduleInstallation({
      status: expediente.status,
      overallProgress,
      canTransition: installationReadiness?.canTransition ?? false,
    });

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
    setTransitionTarget((current) =>
      current && current !== bootstrap.expediente.status
        ? current
        : getSuggestedTransitionTarget(bootstrap.expediente.status),
    );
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
    setTransitionTarget((current) =>
      current && current !== safeDetail.status
        ? current
        : getSuggestedTransitionTarget(safeDetail.status),
    );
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
        }
        return true;
      } catch (err) {
        if (!isCurrentRequest()) {
          return false;
        }
        if (isInitial) {
          setError('No fue posible cargar la oportunidad solicitada.');
        } else {
          setActionMessageTone('error');
          setActionMessage('No fue posible actualizar la información de la oportunidad.');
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
      setTransitionTarget('');
      setTransitionReason('');
      setActionMessage(null);
      setActionMessageTone('info');
      setTabStatus({ gestion: 'idle', seguimiento: 'idle' });
      setTabErrors({ gestion: null, seguimiento: null });
    }

    void loadExpediente();
  }, [id, loadExpediente, tenantScope]);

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
      const generation = requestGenerationRef.current;

      try {
        const [bootstrap, detail] = await Promise.all([
          loadBootstrapRequest(true),
          detailExpedienteRef.current ? loadDetailRequest(true) : null,
        ]);
        if (requestGenerationRef.current !== generation) return;
        if (statusRef.current !== bootstrap.expediente.status) {
          markTimelineMutation();
          // El destino preseleccionado era de la etapa anterior: se recalcula como al cargar.
          setTransitionTarget('');
          setTransitionReason('');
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

  useEffect(() => {
    if (!id || !canCoordinateInstallationVisit || detailExpediente) {
      return;
    }

    const requestGeneration = requestGenerationRef.current;
    void loadDetailRequest()
      .then((detail) => {
        if (
          activeExpedienteIdRef.current !== id ||
          requestGenerationRef.current !== requestGeneration
        ) {
          return;
        }
        applyDetailExpediente(detail, false);
      })
      .catch(() => undefined);
  }, [
    applyDetailExpediente,
    canCoordinateInstallationVisit,
    detailExpediente,
    id,
    loadDetailRequest,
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

  const handleCoordinateInstallation = async () => {
    if (
      !expediente ||
      isCoordinatingInstallation ||
      isInstallationFieldWorkLoading ||
      isPreparingInstallation
    ) {
      return;
    }

    if (hasActiveInstallationFieldWork) {
      if (installationFieldWork.href) {
        router.push(installationFieldWork.href);
      }
      return;
    }

    if (!canCoordinateInstallationVisit) {
      return;
    }

    setIsPreparingInstallation(true);
    try {
      const detail = detailExpedienteRef.current ?? (await loadDetailRequest());
      const resolvedFieldWork = await loadInstallationFieldWork();

      if (resolvedFieldWork.kind !== 'none') {
        if (resolvedFieldWork.href) {
          router.push(resolvedFieldWork.href);
        }
        return;
      }

      await submitVisitRequest(
        {
          expedienteId: detail.id,
          customerLabel: detail.fullName,
          municipality: detail.municipality,
          address: detail.address,
          latitude: detail.latitude ?? null,
          longitude: detail.longitude ?? null,
        },
        'schedule-now',
      );
    } catch (err) {
      setActionMessageTone('error');
      setActionMessage(
        getSafeCrmErrorMessage(
          err,
          'No fue posible preparar la información para coordinar la visita.',
        ),
      );
    } finally {
      setIsPreparingInstallation(false);
    }
  };

  const handleTransition = async (targetStatus = selectedTarget) => {
    if (!targetStatus) {
      setActionMessageTone('error');
      setActionMessage('Selecciona un estado destino antes de aplicar la transición.');
      return;
    }

    if (expediente && targetStatus === expediente.status) {
      setActionMessageTone('info');
      setActionMessage('Selecciona un estado diferente al actual para avanzar.');
      return;
    }

    // R3: el cierre manual pide un motivo y un permiso propios; se resuelve en su diálogo.
    if (targetStatus === 'CLIENTE_ACTIVO') {
      setActionMessage(null);
      setCloseDialogOpen(true);
      return;
    }

    try {
      setActionMessage(null);
      setDiscardBlocked(false);

      // No hay secciones con campos requeridos pre-transición que deban auto-persistirse.
      // Billing e instalación ya no son secciones del expediente.

      const response = await crmApi.transitionExpedienteStatus(id, {
        targetStatus,
        ...(transitionReason.trim() ? { reason: transitionReason.trim() } : {}),
      });
      markTimelineMutation();
      if (!(await loadExpediente({ clearActionMessage: false }))) {
        return;
      }
      setTransitionReason('');
      if (response.transitionWarning) {
        setActionMessageTone('info');
        setActionMessage(
          `${response.transitionWarning.title}. ${response.transitionWarning.message}`,
        );
      } else {
        setActionMessageTone('success');
        setActionMessage('Transición aplicada correctamente.');
      }
    } catch (err) {
      if (targetStatus === 'DESCARTADO' && isDiscardVisitActiveError(err)) {
        setDiscardBlocked(true);
        return;
      }
      setActionMessageTone('error');
      if (
        targetStatus === 'LISTO_PARA_INSTALACION' &&
        err instanceof ApiError &&
        err.status === 422 &&
        err.code === 'EXPEDIENTE_DATA_AUTHORIZATION_REQUIRED'
      ) {
        setActionMessage(
          'Para pasar a Listo para instalación, registra la autorización de tratamiento de datos en Consentimientos.',
        );
        return;
      }
      if (err instanceof ApiError) {
        const missing = readMissingFields(err);

        if (
          targetStatus === 'INSTALACION_AGENDADA' &&
          hasMissingOperationalRefsForInstallation(missing)
        ) {
          void handleCoordinateInstallation();
          return;
        }

        if (missing.length > 0) {
          setActionMessage(formatMissingFieldsMessage(missing));
        } else {
          setActionMessage(getSafeCrmErrorMessage(err, 'No fue posible cambiar el estado.'));
        }
      } else {
        setActionMessage(getSafeCrmErrorMessage(err, 'No fue posible cambiar el estado.'));
      }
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
    setTransitionReason('');
    const message = 'La oportunidad quedó como cliente activo.';
    setActionMessageTone('success');
    setActionMessage(message);
    setActionNote(
      response.transitionWarning
        ? {
            forMessage: message,
            text: `${response.transitionWarning.title}. ${response.transitionWarning.message}`,
          }
        : null,
    );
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
      setActionMessage(null);
      setReactivateBlocked(null);
      await crmApi.reactivateExpediente(id);
      markTimelineMutation();
      if (!(await loadExpediente())) {
        return;
      }
      setActionMessage('Oportunidad reactivada correctamente.');
    } catch (err) {
      const blocked = classifyReactivateError(err);
      if (blocked) {
        setReactivateBlocked(blocked);
        return;
      }
      setActionMessageTone('error');
      setActionMessage(getSafeCrmErrorMessage(err, 'No fue posible reactivar la oportunidad.'));
    }
  };

  const canManageAttribution = hasPermission(
    AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_MANAGE,
  );

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <SkeletonBlock className="h-24 rounded-2xl" />
        <SkeletonBlock className="h-40 rounded-2xl" />
        <SkeletonBlock className="h-96 rounded-2xl" />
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

  const tabVistaGeneral = (
    <div className="space-y-6">
      {actionMessage && (
        <Alert variant={actionMessageTone}>
          <AlertTitle>
            {actionMessageTone === 'error'
              ? 'No fue posible completar la acción'
              : actionMessageTone === 'success'
                ? 'Acción completada'
                : 'Información de la oportunidad'}
          </AlertTitle>
          <AlertDescription>{actionMessage}</AlertDescription>
          {actionNote?.forMessage === actionMessage ? (
            <AlertDescription>{actionNote.text}</AlertDescription>
          ) : null}
        </Alert>
      )}
      {discardBlocked ? <DiscardBlockedAlert /> : null}
      {installationVisitNotice && expediente.status === 'LISTO_PARA_INSTALACION' ? (
        <InstallationVisitNotice notice={installationVisitNotice} />
      ) : null}
      {coordinationError && (
        <Alert variant="error">
          <AlertTitle>No fue posible coordinar la visita</AlertTitle>
          <AlertDescription>{coordinationError}</AlertDescription>
        </Alert>
      )}
      <FormStatus
        status={expediente.dataConsentRevoked ? 'error' : 'idle'}
        message={
          expediente.dataConsentRevoked
            ? 'El consentimiento de tratamiento de datos fue revocado.'
            : undefined
        }
      />
      {/*
        Vista general: lo que hay que hacer (siguiente paso, avance por sección, cambio de estado)
        y las autorizaciones. Lo que hay que saber del caso vive en el panel de datos clave de la
        ficha. El texto legal completo vive en el registro de la autorización, no aquí.
      */}
      <Panel
        id="programacion"
        title="Acción recomendada ahora"
        description={
          canCoordinateInstallationVisit || hasActiveInstallationFieldWork
            ? hasActiveInstallationFieldWork
              ? 'Revisa el trabajo de instalación activo.'
              : 'Coordina la visita de instalación para continuar.'
            : pipelineRecommendation?.suggestedStatus
              ? `Avanzar a ${getStatusMeta(pipelineRecommendation.suggestedStatus).label}`
              : 'Revisa el estado comercial para continuar la oportunidad.'
        }
        actions={
          canTransition &&
          pipelineRecommendation?.suggestedStatus &&
          (pipelineRecommendation.suggestedStatus !== 'CLIENTE_ACTIVO' || canCloseByException) ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                handleTransition(pipelineRecommendation.suggestedStatus as ExpedienteStatus)
              }
              disabled={
                pipelineRecommendation.suggestedStatus === 'LISTO_PARA_INSTALACION' &&
                installationReadiness?.canTransition === false
              }
            >
              <Sparkles aria-hidden="true" />
              Aplicar sugerencia
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {canCoordinateInstallationVisit && !hasActiveInstallationFieldWork
              ? 'Crea la solicitud de visita y elige si deseas agendar de una vez o dejarla en pendientes.'
              : (pipelineRecommendation?.recommendationReason ??
                'Prioriza la siguiente acción operativa antes de continuar con ajustes secundarios.')}
          </p>
          {installationReadiness ? (
            <Alert
              variant={
                installationReadiness.status === 'NOT_READY'
                  ? 'warning'
                  : installationReadiness.status === 'READY_WITH_PENDING'
                    ? 'info'
                    : 'success'
              }
            >
              <AlertTitle>{installationReadiness.title}</AlertTitle>
              <AlertDescription>{installationReadiness.message}</AlertDescription>
            </Alert>
          ) : null}
          {pipelineRecommendation?.blockingRequirements.length ? (
            <div className="space-y-1">
              <p className={cn('text-sm font-semibold', toneTextVariants({ tone: 'error' }))}>
                Bloqueantes para avanzar: {pipelineRecommendation.blockingRequirements.length}
              </p>
              <ul className="space-y-0.5">
                {pipelineRecommendation.blockingRequirements.map((requirement) => (
                  <li
                    key={`${requirement.sectionKey}-${requirement.fieldKey}`}
                    className={cn('text-sm', toneTextVariants({ tone: 'error' }))}
                  >
                    • {requirement.sectionLabel}: {requirement.fieldLabel}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {missingRequirements.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Pendientes principales
              </p>
              <div className="flex flex-wrap gap-2">
                {missingRequirements.slice(0, 6).map((requirement) => (
                  <Badge
                    key={`${requirement.sectionKey}-${requirement.fieldKey}`}
                    variant="neutral"
                  >
                    {requirement.sectionLabel}: {requirement.fieldLabel}
                  </Badge>
                ))}
              </div>
            </div>
          ) : null}
          {pipelineRecommendation?.informationalRequirements.length ? (
            <p className={cn('text-sm', toneTextVariants({ tone: 'warning' }))}>
              Recomendado para cerrar mejor:{' '}
              {pipelineRecommendation.informationalRequirements.length} pendiente(s):{' '}
              {pipelineRecommendation.informationalRequirements
                .map((requirement) => `${requirement.sectionLabel}: ${requirement.fieldLabel}`)
                .join(' · ')}
              .
            </p>
          ) : null}
          {(canCoordinateInstallationVisit || hasActiveInstallationFieldWork) &&
          detailExpediente ? (
            <ExpedienteSchedulingActions
              expedienteId={detailExpediente.id}
              tenantScope={tenantScope}
              customerLabel={detailExpediente.fullName}
              municipality={detailExpediente.municipality}
              address={detailExpediente.address}
              sector={detailExpediente.neighborhood ?? null}
              latitude={detailExpediente.latitude ?? null}
              longitude={detailExpediente.longitude ?? null}
            />
          ) : null}
        </div>
      </Panel>

      <Panel
        title="Resumen de la oportunidad"
        description={`${completedSections}/${sectionCompleteness.length || 7} secciones completas`}
      >
        <ProgressMeter
          value={overallProgress}
          dimensions={sectionCompleteness.map((section) => ({
            label: section.label,
            value: section.percentage,
          }))}
        />
      </Panel>

      <Panel
        title="Acciones de estado"
        description="Cambia el estado comercial de forma controlada y registra un motivo cuando aplique."
      >
        <div className="grid gap-4 md:grid-cols-2 md:items-end">
          {canTransition ? (
            <>
              <Select
                id="transition-target"
                label="Nuevo estado"
                value={selectedTarget}
                options={PIPELINE_STATUS_OPTIONS.filter(
                  (option) =>
                    option.value !== expediente.status &&
                    (option.value !== 'CLIENTE_ACTIVO' || canCloseByException),
                ).map(({ value, label }) => ({ value, label }))}
                onChange={(event) => setTransitionTarget(event.target.value as ExpedienteStatus)}
                {...(!canCloseByException && INSTALLATION_STATUSES.includes(expediente.status)
                  ? {
                      helperText:
                        'El cierre como cliente activo ocurre solo al terminar la instalación.',
                    }
                  : {})}
              />
              {/* Con «Cliente activo» el motivo se pide en el diálogo de cierre. */}
              {selectedTarget === 'CLIENTE_ACTIVO' ? null : (
                <Input
                  id="transition-reason"
                  label="Motivo (opcional)"
                  value={transitionReason}
                  onChange={(event) => setTransitionReason(event.target.value)}
                  placeholder="Registra contexto de la transición"
                />
              )}
            </>
          ) : (
            <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400 md:col-span-2">
              Tu perfil no permite cambiar el estado comercial de la oportunidad.
            </p>
          )}
          {/* Las acciones van en su propia fila: junto a los campos no caben. */}
          <div className="flex flex-wrap justify-end gap-2 md:col-span-2">
            {canTransition ? (
              <Button
                ref={applyTransitionButtonRef}
                type="button"
                onClick={() => handleTransition()}
                disabled={
                  selectedTarget === 'LISTO_PARA_INSTALACION' &&
                  installationReadiness?.canTransition === false
                }
              >
                Aplicar transición
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleCoordinateInstallation()}
              disabled={
                isCoordinatingInstallation ||
                isInstallationFieldWorkLoading ||
                isPreparingInstallation ||
                (!hasActiveInstallationFieldWork && !canCoordinateInstallationVisit) ||
                (hasActiveInstallationFieldWork && !installationFieldWork.href)
              }
              loading={
                isCoordinatingInstallation ||
                isInstallationFieldWorkLoading ||
                isPreparingInstallation
              }
            >
              <CalendarCheck2 aria-hidden="true" />
              {getInstallationFieldWorkCtaLabel(installationFieldWork.kind)}
            </Button>
          </div>
        </div>
        {selectedTarget === 'LISTO_PARA_INSTALACION' && installationReadiness && (
          <Alert variant="neutral" live="off" className="mt-4">
            <AlertTitle>{installationReadiness.title}</AlertTitle>
            <AlertDescription>{installationReadiness.message}</AlertDescription>
          </Alert>
        )}

        {canTransition && expediente.status === 'DESCARTADO' && (
          <div className="mt-4 flex justify-start">
            <Button type="button" variant="ghost" onClick={handleReactivate}>
              <RefreshCw aria-hidden="true" />
              Reactivar oportunidad
            </Button>
          </div>
        )}
        {reactivateBlocked && expediente.status === 'DESCARTADO' ? (
          <ReactivateBlockedAlert
            blocked={reactivateBlocked}
            subscriberId={canOpenSubscriber ? (subscriberSummary?.id ?? null) : null}
          />
        ) : null}
      </Panel>

      <CloseAsActiveClientDialog
        open={closeDialogOpen}
        onOpenChange={setCloseDialogOpen}
        onConfirm={handleCloseByException}
        onForbidden={() => void loadExpediente({ clearActionMessage: false })}
        subscriberId={canOpenSubscriber ? (subscriberSummary?.id ?? null) : null}
        returnFocusFallbackRef={applyTransitionButtonRef}
      />

      <ConsentsPanel
        expedienteId={expediente.id}
        subscriberId={subscriberSummary?.id ?? null}
        canReadSubscriberAuthorizations={
          canReadPrivacy && hasPermission(AccessPermissionKey.CRM_SUBSCRIBERS_READ)
        }
      />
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
    <div className="space-y-6 pb-6">
      <ExpedienteHeader
        fullName={expediente.anonymizedAt ? '' : expediente.fullName}
        privacyRestricted={isPrivacyRestricted}
        anonymizedAt={expediente.anonymizedAt}
        anonymizedRequestId={expediente.anonymizedRequestId}
        canReadPrivacy={canReadPrivacy}
        status={expediente.status}
        overallProgress={overallProgress}
        subtitle="Gestión progresiva comercial y operativa."
        createdAt={expediente.createdAt}
        createdBy={createdByLabel !== 'Usuario no disponible' ? createdByLabel : null}
        acquisitionChannel={formatAcquisitionChannel(
          currentAttribution?.acquisitionChannel ?? expediente.acquisitionChannel,
        )}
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
          <KeyFactsPanel
            title="Datos del caso"
            facts={
              <KeyFactsSection title="Resumen">
                <DescriptionList columns={1}>
                  <DescriptionItem label="Estado actual">
                    <Badge variant={getStatusMeta(expediente.status).variant}>
                      {getStatusMeta(expediente.status).label}
                    </Badge>
                  </DescriptionItem>
                  <DescriptionItem
                    label="Fuente"
                    secondary={
                      currentAttribution?.actorRole || currentAttribution?.acquisitionChannel ? (
                        <>
                          {currentAttribution.actorRole ? (
                            <span className="block">
                              {getPortalUserRoleLabel(currentAttribution.actorRole)}
                            </span>
                          ) : null}
                          {currentAttribution.acquisitionChannel ? (
                            <span className="block">
                              {formatAcquisitionChannel(currentAttribution.acquisitionChannel)}
                            </span>
                          ) : null}
                        </>
                      ) : undefined
                    }
                  >
                    {currentAttribution?.actorName?.trim()
                      ? currentAttribution.actorName
                      : formatAcquisitionChannel(expediente.acquisitionChannel)}
                  </DescriptionItem>
                  <DescriptionItem
                    label="Asesor responsable"
                    secondary={
                      responsibility?.currentResponsible?.role
                        ? getPortalUserRoleLabel(responsibility.currentResponsible.role)
                        : undefined
                    }
                  >
                    {responsibility?.currentResponsibleUserId
                      ? (responsibility.currentResponsible?.name ?? 'Usuario asignado')
                      : 'Sin asesor asignado'}
                  </DescriptionItem>
                  <DescriptionItem
                    label="Ubicación"
                    secondary="La dirección exacta se consulta en Gestión."
                  >
                    {bootstrapExpediente?.hasLocation
                      ? 'Ubicación registrada'
                      : 'Sin ubicación registrada'}
                  </DescriptionItem>
                </DescriptionList>
              </KeyFactsSection>
            }
          >
            <ExpedienteTabsContainer
              key={id}
              defaultTab="vista-general"
              onTabChange={handleTabChange}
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
        </>
      )}
    </div>
  );
}
