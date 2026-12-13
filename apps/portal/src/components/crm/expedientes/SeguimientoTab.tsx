'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import {
  Panel,
  Alert,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardTitle,
  DescriptionItem,
  DescriptionList,
  Input,
  Select,
  Textarea,
} from '@iwana/ui';
import { PhoneOutgoing, TrendingUp, UserCheck } from 'lucide-react';
import {
  commercialApi,
  crmApi,
  usersApi,
  mapPickerSearchResponse,
  type CreateContactAttemptDto,
  type CreateAttributionDto,
  type ExpedienteDetailAttributionSummary,
  type ExpedienteDetailSummary,
  type ExpedienteOperationalMetadata,
  type ResponsibilitySnapshot,
} from '@/lib/api-client';
import { SearchablePicker, type SearchablePickerItem } from '@/components/shared/SearchablePicker';
import { getPortalUserRoleLabel } from '@/lib/user-labels';
import {
  getCachedExpedienteResource,
  getCachedExpedienteTimelinePage,
  invalidateExpedienteTimelineCache,
  resolveExpedienteCacheScope,
} from './expediente-detail-cache';
import { getSafeCrmErrorMessage } from './crm-error-message';
import {
  ACQUISITION_CHANNEL_OPTIONS,
  EXPEDIENTE_STATUS_META,
  formatAcquisitionChannel,
  formatCrmDateTime,
} from './expediente-ui';
import {
  ExpedienteTimelinePanel,
  TIMELINE_DEFAULT_PAGE_SIZE,
  TIMELINE_MAX_EVENTS,
  dedupeTimelineEvents,
  type TimelineEntry,
  type TimelineFilter,
  type TimelinePageSize,
  toTimelineEntry,
} from './ExpedienteTimelinePanel';

// ─── Types ────────────────────────────────────────────────────────────────────

type ActivePanel = 'contact' | 'responsibility' | 'attribution' | null;

const CATALOG_LABEL_LOADING = 'Cargando…';
const CATALOG_PLAN_UNAVAILABLE = 'Plan no disponible';
const CATALOG_ITEM_UNAVAILABLE = 'No disponible';

function normalizeCatalogIds(ids: string[] | null | undefined): string[] {
  return (ids ?? []).map((id) => id.trim()).filter(Boolean);
}

function catalogLabelFromMap(
  id: string,
  labels: Record<string, string>,
  loading: boolean,
  fallback: string,
): string {
  return labels[id] ?? (loading ? CATALOG_LABEL_LOADING : fallback);
}

// ─── Props ────────────────────────────────────────────────────────────────────

interface SeguimientoTabProps {
  expedienteId: string;
  tenantScope?: string;
  timelineRevision?: number;
  expediente: Pick<
    ExpedienteDetailSummary,
    'interestedPlanId' | 'additionalProductIds' | 'additionalServiceIds' | 'acquisitionChannel'
  >;
  /** `crm.expedientes.attribution.manage`: atribución. */
  canManageAttribution: boolean;
  /** `crm.expedientes.responsibility.manage`: reasignar responsable. */
  canManageResponsibility: boolean;
  /** `crm.expedientes.manage`: registrar intentos de contacto. */
  canManageExpediente: boolean;
  originCreator: ExpedienteOperationalMetadata['createdBy'] | null;
  responsibility: ResponsibilitySnapshot | null;
  currentAttribution: ExpedienteDetailAttributionSummary | null;
  /** @deprecated El historial se obtiene desde el endpoint unificado paginado. */
  responsibilityHistory?: unknown[];
  /** @deprecated El historial se obtiene desde el endpoint unificado paginado. */
  attributionHistory?: unknown[];
  /** @deprecated El timeline se obtiene desde el endpoint unificado paginado. */
  recentActivity?: unknown[];
  /** @deprecated El timeline se obtiene desde el endpoint unificado paginado. */
  pipelineChanges?: unknown[];
  onSaved: () => Promise<void>;
}

// ─── Opciones ────────────────────────────────────────────────────────────────

const CHANNEL_OPTS = [
  { value: 'TELEFONO', label: 'Teléfono' },
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'EMAIL', label: 'Email' },
  { value: 'PRESENCIAL', label: 'Presencial' },
  { value: 'SMS', label: 'SMS' },
  { value: 'OTRO', label: 'Otro' },
] as const;

const RESULT_OPTS = [
  { value: 'EXITOSO', label: 'Exitoso' },
  { value: 'NO_CONTESTA', label: 'No contesta' },
  { value: 'BUZON', label: 'Buzón de voz' },
  { value: 'OCUPADO', label: 'Ocupado' },
  { value: 'NUMERO_INVALIDO', label: 'Número inválido' },
  { value: 'RECHAZADO', label: 'Rechazado' },
  { value: 'REPROGRAMADO', label: 'Reprogramado' },
] as const;

// ─── Componente principal ─────────────────────────────────────────────────────

export function SeguimientoTab({
  expedienteId,
  tenantScope,
  timelineRevision = 0,
  expediente,
  canManageAttribution,
  canManageResponsibility,
  canManageExpediente,
  originCreator,
  responsibility,
  currentAttribution,
  onSaved,
}: SeguimientoTabProps) {
  const resolvedTenantScope = tenantScope ?? resolveExpedienteCacheScope();
  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const [isHistoryExpanded, setIsHistoryExpanded] = useState(true);
  const [activeFilter, setActiveFilter] = useState<TimelineFilter>('all');
  const [timelinePageSize, setTimelinePageSize] = useState<TimelinePageSize>(
    TIMELINE_DEFAULT_PAGE_SIZE,
  );
  const [timelinePage, setTimelinePage] = useState(1);
  const [planNameById, setPlanNameById] = useState<Record<string, string>>({});
  const [productNameById, setProductNameById] = useState<Record<string, string>>({});
  const [serviceNameById, setServiceNameById] = useState<Record<string, string>>({});
  const [catalogLabelsLoading, setCatalogLabelsLoading] = useState(() => {
    const hasPlan = Boolean(expediente.interestedPlanId?.trim());
    const hasProducts = (expediente.additionalProductIds?.length ?? 0) > 0;
    const hasServices = (expediente.additionalServiceIds?.length ?? 0) > 0;
    return hasPlan || hasProducts || hasServices;
  });

  const interestedPlanId = expediente.interestedPlanId?.trim() || null;
  const additionalProductIds = normalizeCatalogIds(expediente.additionalProductIds);
  const additionalServiceIds = normalizeCatalogIds(expediente.additionalServiceIds);
  const additionalProductIdsKey = additionalProductIds.join(',');
  const additionalServiceIdsKey = additionalServiceIds.join(',');

  const [responsibleSelectedItem, setResponsibleSelectedItem] = useState<Pick<
    SearchablePickerItem,
    'label' | 'sublabel'
  > | null>(null);
  const [actorSelectedItem, setActorSelectedItem] = useState<Pick<
    SearchablePickerItem,
    'label' | 'sublabel'
  > | null>(null);

  const [timelineEntries, setTimelineEntries] = useState<TimelineEntry[]>([]);
  const [timelineTotal, setTimelineTotal] = useState(0);
  const [timelineTotalPages, setTimelineTotalPages] = useState(1);
  const [loadingTimeline, setLoadingTimeline] = useState(true);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const timelineRequestGenerationRef = useRef(0);
  const lastTimelineRevisionRef = useRef(timelineRevision);

  const [contactForm, setContactForm] = useState<CreateContactAttemptDto>({
    channel: 'TELEFONO',
    result: 'EXITOSO',
    durationMinutes: undefined,
    notes: undefined,
  });
  const [submittingContact, setSubmittingContact] = useState(false);

  const [responsibilityForm, setResponsibilityForm] = useState({
    responsibleUserId: '',
    notes: '',
  });
  const [savingResponsibility, setSavingResponsibility] = useState(false);

  const [attributionForm, setAttributionForm] = useState<CreateAttributionDto>({
    actorId: '',
    acquisitionChannel:
      (expediente.acquisitionChannel as CreateAttributionDto['acquisitionChannel']) ?? 'OTRO',
    notes: '',
    reattributionReason: '',
  });
  const [revokeReason, setRevokeReason] = useState('');
  const [savingAttribution, setSavingAttribution] = useState(false);

  const [msg, setMsg] = useState<{ text: string; tone: 'success' | 'error'; id: number } | null>(
    null,
  );

  const activePanelMeta: Record<
    Exclude<ActivePanel, null>,
    { title: string; description: string }
  > = {
    contact: {
      title: 'Registro de contacto activo',
      description: 'Documenta el resultado del intento para mantener trazabilidad comercial.',
    },
    responsibility: {
      title: 'Reasignación de responsable activa',
      description: 'Define quién continúa la gestión de esta oportunidad y agrega contexto.',
    },
    attribution: {
      title: 'Gestión de originador activa',
      description: 'Actualiza la atribución comercial y el canal de captación del caso.',
    },
  };

  // ─── Effects ──────────────────────────────────────────────────────────────

  useEffect(() => {
    if (
      !interestedPlanId &&
      additionalProductIds.length === 0 &&
      additionalServiceIds.length === 0
    ) {
      setPlanNameById({});
      setProductNameById({});
      setServiceNameById({});
      setCatalogLabelsLoading(false);
      return;
    }

    let cancelled = false;
    setCatalogLabelsLoading(true);

    void (async () => {
      const resolveName = async (id: string, load: () => Promise<{ name: string }>) => {
        try {
          const item = await load();
          const name = item.name?.trim();
          return name ? ([id, name] as const) : null;
        } catch {
          return null;
        }
      };

      const planEntry = interestedPlanId
        ? await resolveName(interestedPlanId, () =>
            getCachedExpedienteResource(
              resolvedTenantScope,
              `catalog:plan:${interestedPlanId}`,
              () => commercialApi.getPlanById(interestedPlanId),
            ),
          )
        : null;

      const productEntries = (
        await Promise.all(
          additionalProductIds.map((id) =>
            resolveName(id, () =>
              getCachedExpedienteResource(resolvedTenantScope, `catalog:item:${id}`, () =>
                commercialApi.getCatalogItemById(id),
              ),
            ),
          ),
        )
      ).filter((entry): entry is readonly [string, string] => entry !== null);

      const serviceEntries = (
        await Promise.all(
          additionalServiceIds.map((id) =>
            resolveName(id, () =>
              getCachedExpedienteResource(resolvedTenantScope, `catalog:item:${id}`, () =>
                commercialApi.getCatalogItemById(id),
              ),
            ),
          ),
        )
      ).filter((entry): entry is readonly [string, string] => entry !== null);

      if (cancelled) {
        return;
      }

      setPlanNameById(planEntry ? Object.fromEntries([planEntry]) : {});
      setProductNameById(Object.fromEntries(productEntries));
      setServiceNameById(Object.fromEntries(serviceEntries));
      setCatalogLabelsLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // IDs normalizados vía keys estables; evita re-fetch por nuevas refs de array.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- product/service ids derivados
  }, [interestedPlanId, additionalProductIdsKey, additionalServiceIdsKey, resolvedTenantScope]);

  // ─── Helpers ──────────────────────────────────────────────────────────────

  const showMsg = (text: string, tone: 'success' | 'error') => {
    setMsg((current) => ({ text, tone, id: (current?.id ?? 0) + 1 }));
  };

  const searchActiveUsers = useCallback(async (query: string, signal: AbortSignal) => {
    const response = await usersApi.searchForPicker({ q: query, status: 'ACTIVE' }, { signal });
    return mapPickerSearchResponse(response);
  }, []);

  const togglePanel = (panel: Exclude<ActivePanel, null>) => {
    setMsg(null);
    setActivePanel((current) => (current === panel ? null : panel));
  };

  const loadTimelinePage = useCallback(
    async (force = false, reportError = true): Promise<boolean> => {
      const requestGeneration = ++timelineRequestGenerationRef.current;
      const isCurrentRequest = () => requestGeneration === timelineRequestGenerationRef.current;

      try {
        setLoadingTimeline(true);
        setTimelineError(null);
        const response = await getCachedExpedienteTimelinePage(
          resolvedTenantScope,
          expedienteId,
          timelinePage,
          timelinePageSize,
          activeFilter,
          async () =>
            crmApi.getExpedienteTimelinePage(expedienteId, {
              page: timelinePage,
              limit: timelinePageSize,
              filter: activeFilter,
            }),
          force,
        );

        if (!isCurrentRequest()) return false;

        const entries = dedupeTimelineEvents(response.data.events).map(toTimelineEntry);

        setTimelineEntries(entries);
        const maxPage = Math.max(1, Math.floor(TIMELINE_MAX_EVENTS / response.meta.limit));
        const safeTotalPages = Math.min(Math.max(1, response.meta.totalPages), maxPage);
        const safePage = Math.min(Math.max(1, response.meta.page), safeTotalPages);
        setTimelineTotal(Math.min(response.meta.total, TIMELINE_MAX_EVENTS));
        setTimelineTotalPages(safeTotalPages);
        if (safePage !== timelinePage) {
          setTimelinePage(safePage);
        }
        return true;
      } catch {
        if (isCurrentRequest() && reportError) {
          setTimelineError('Intenta de nuevo para consultar la actividad de esta oportunidad.');
        }
        return false;
      } finally {
        if (isCurrentRequest()) {
          setLoadingTimeline(false);
        }
      }
    },
    [activeFilter, expedienteId, resolvedTenantScope, timelinePage, timelinePageSize],
  );

  useEffect(() => {
    void loadTimelinePage();
  }, [loadTimelinePage]);

  const handleTimelineFilterChange = useCallback((filter: TimelineFilter) => {
    setActiveFilter(filter);
    setTimelinePage(1);
  }, []);

  const handleTimelinePageSizeChange = useCallback((size: TimelinePageSize) => {
    setTimelinePageSize(size);
    setTimelinePage(1);
  }, []);

  const resetTimelineView = useCallback(() => {
    timelineRequestGenerationRef.current += 1;
    setTimelineEntries([]);
    setTimelineTotal(0);
    setTimelineTotalPages(1);
    setTimelineError(null);
  }, []);

  useEffect(() => {
    if (lastTimelineRevisionRef.current === timelineRevision) {
      return;
    }

    lastTimelineRevisionRef.current = timelineRevision;
    invalidateExpedienteTimelineCache(resolvedTenantScope, expedienteId);
    resetTimelineView();
    void loadTimelinePage(true);
  }, [expedienteId, loadTimelinePage, resetTimelineView, resolvedTenantScope, timelineRevision]);

  const refreshTimelineAfterMutation = useCallback(async () => {
    invalidateExpedienteTimelineCache(resolvedTenantScope, expedienteId);
    timelineRequestGenerationRef.current += 1;
    setTimelineError(null);
    return loadTimelinePage(true, false);
  }, [expedienteId, loadTimelinePage, resolvedTenantScope]);

  // ─── Handlers ─────────────────────────────────────────────────────────────

  const handleContactSubmit = async () => {
    try {
      setSubmittingContact(true);
      await crmApi.createContactAttempt(expedienteId, contactForm);
      const timelineRefreshed = await refreshTimelineAfterMutation();
      setActivePanel(null);
      setContactForm({
        channel: 'TELEFONO',
        result: 'EXITOSO',
        durationMinutes: undefined,
        notes: undefined,
      });
      showMsg(
        timelineRefreshed
          ? 'Intento de contacto registrado correctamente.'
          : 'Intento de contacto guardado. No fue posible actualizar la bitácora; puedes reintentar.',
        'success',
      );
    } catch (err) {
      showMsg('No fue posible registrar el intento.', 'error');
    } finally {
      setSubmittingContact(false);
    }
  };

  const handleResponsibilitySubmit = async () => {
    if (!responsibilityForm.responsibleUserId.trim()) {
      showMsg('Debes seleccionar un usuario responsable.', 'error');
      return;
    }
    try {
      setSavingResponsibility(true);
      await crmApi.updateResponsibility(expedienteId, {
        responsibleUserId: responsibilityForm.responsibleUserId.trim(),
        ...(responsibilityForm.notes.trim() ? { notes: responsibilityForm.notes.trim() } : {}),
      });
      setResponsibilityForm({ responsibleUserId: '', notes: '' });
      setActivePanel(null);
      const timelineRefreshed = await refreshTimelineAfterMutation();
      showMsg(
        timelineRefreshed
          ? 'Responsable actualizado correctamente.'
          : 'Responsable actualizado. No fue posible actualizar la bitácora; puedes reintentar.',
        'success',
      );
      await onSaved();
    } catch (err) {
      showMsg(getSafeCrmErrorMessage(err, 'No fue posible actualizar el responsable.'), 'error');
    } finally {
      setSavingResponsibility(false);
    }
  };

  const handleAttributionSubmit = async () => {
    if (!attributionForm.actorId.trim()) {
      showMsg('Debes seleccionar el actor originador.', 'error');
      return;
    }
    if (currentAttribution && !attributionForm.reattributionReason?.trim()) {
      showMsg('La reatribución exige motivo.', 'error');
      return;
    }
    try {
      setSavingAttribution(true);
      const payload: CreateAttributionDto = {
        actorId: attributionForm.actorId.trim(),
        acquisitionChannel: attributionForm.acquisitionChannel,
      };
      if (attributionForm.notes?.trim()) payload.notes = attributionForm.notes.trim();
      if (attributionForm.reattributionReason?.trim())
        payload.reattributionReason = attributionForm.reattributionReason.trim();

      await crmApi.createAttribution(expedienteId, payload);
      setAttributionForm((curr) => ({ ...curr, notes: '', reattributionReason: '' }));
      setActivePanel(null);
      const timelineRefreshed = await refreshTimelineAfterMutation();
      showMsg(
        timelineRefreshed
          ? 'Atribución comercial actualizada correctamente.'
          : 'Atribución comercial actualizada. No fue posible actualizar la bitácora; puedes reintentar.',
        'success',
      );
      await onSaved();
    } catch (err) {
      showMsg(getSafeCrmErrorMessage(err, 'No fue posible guardar la atribución.'), 'error');
    } finally {
      setSavingAttribution(false);
    }
  };

  const handleRevokeSubmit = async () => {
    if (!revokeReason.trim()) {
      showMsg('La revocación exige motivo.', 'error');
      return;
    }
    try {
      setSavingAttribution(true);
      await crmApi.revokeAttribution(expedienteId, revokeReason.trim());
      setRevokeReason('');
      const timelineRefreshed = await refreshTimelineAfterMutation();
      showMsg(
        timelineRefreshed
          ? 'Atribución revocada correctamente.'
          : 'Atribución revocada. No fue posible actualizar la bitácora; puedes reintentar.',
        'success',
      );
      await onSaved();
    } catch (err) {
      showMsg(getSafeCrmErrorMessage(err, 'No fue posible revocar la atribución.'), 'error');
    } finally {
      setSavingAttribution(false);
    }
  };

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <div>
      <div className={msg ? 'mb-5' : undefined}>
        <div role="alert" aria-atomic="true">
          {msg?.tone === 'error' && (
            <Alert key={msg.id} variant="error" live="off">
              <AlertTitle>{msg.text}</AlertTitle>
            </Alert>
          )}
        </div>
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {msg?.tone === 'success' ? msg.text : ''}
        </div>
        {msg?.tone === 'success' && (
          <div aria-hidden="true">
            <Alert variant="success" live="off">
              <AlertTitle>{msg.text}</AlertTitle>
            </Alert>
          </div>
        )}
      </div>

      {/* Layout dos columnas */}
      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        {/* ── Columna izquierda: Actividad ──────────────────────── */}
        <div className="min-w-0 space-y-5">
          {/* Barra de acciones */}
          <div className="flex flex-wrap gap-2">
            {canManageExpediente && (
              <Button
                type="button"
                size="sm"
                variant={activePanel === 'contact' ? 'secondary' : 'primary'}
                onClick={() => togglePanel('contact')}
              >
                <PhoneOutgoing aria-hidden="true" />
                {activePanel === 'contact' ? 'Cancelar' : 'Registrar contacto'}
              </Button>
            )}
            {canManageResponsibility && (
              <Button
                type="button"
                size="sm"
                variant={activePanel === 'responsibility' ? 'secondary' : 'ghost'}
                onClick={() => togglePanel('responsibility')}
              >
                <UserCheck aria-hidden="true" />
                {activePanel === 'responsibility' ? 'Cancelar' : 'Reasignar responsable'}
              </Button>
            )}
            {canManageAttribution && (
              <Button
                type="button"
                size="sm"
                variant={activePanel === 'attribution' ? 'secondary' : 'ghost'}
                onClick={() => togglePanel('attribution')}
              >
                <TrendingUp aria-hidden="true" />
                {activePanel === 'attribution' ? 'Cancelar' : 'Gestionar originador'}
              </Button>
            )}
          </div>

          <Alert variant="neutral" density="compact" live="off">
            {activePanel ? (
              <>
                <AlertTitle>{activePanelMeta[activePanel].title}</AlertTitle>
                <p>{activePanelMeta[activePanel].description}</p>
              </>
            ) : (
              <p>
                Selecciona una acción rápida para iniciar una gestión operativa en esta oportunidad.
              </p>
            )}
          </Alert>

          {/* Panel intento de contacto */}
          {activePanel === 'contact' && (
            <Panel title="Nuevo intento de contacto" headingLevel={3}>
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Select
                    id="ct-channel"
                    label="Canal"
                    value={contactForm.channel}
                    options={[...CHANNEL_OPTS]}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setContactForm({ ...contactForm, channel: e.target.value })
                    }
                  />
                  <Select
                    id="ct-result"
                    label="Resultado"
                    value={contactForm.result}
                    options={[...RESULT_OPTS]}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setContactForm({ ...contactForm, result: e.target.value })
                    }
                  />
                </div>
                <Input
                  id="ct-duration"
                  type="number"
                  label="Duración (minutos)"
                  value={contactForm.durationMinutes ?? ''}
                  onChange={(e) =>
                    setContactForm({
                      ...contactForm,
                      durationMinutes: e.target.value ? Number(e.target.value) : undefined,
                    })
                  }
                  placeholder="Duración de la llamada"
                />
                <Textarea
                  id="ct-notes"
                  label="Notas"
                  value={contactForm.notes ?? ''}
                  onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                    setContactForm({ ...contactForm, notes: e.target.value || undefined })
                  }
                  rows={3}
                  placeholder="Observaciones del contacto..."
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => togglePanel('contact')}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    loading={submittingContact}
                    disabled={!contactForm.channel || !contactForm.result}
                    onClick={handleContactSubmit}
                  >
                    Registrar contacto
                  </Button>
                </div>
              </div>
            </Panel>
          )}

          {/* Panel reasignar responsable */}
          {activePanel === 'responsibility' && (
            <Panel title="Reasignar responsable" headingLevel={3}>
              <div className="space-y-4">
                <SearchablePicker
                  id="rs-user"
                  label="Nuevo responsable"
                  resource={{ singular: 'usuario', plural: 'usuarios' }}
                  value={responsibilityForm.responsibleUserId || null}
                  selectedItem={responsibleSelectedItem}
                  onChange={(item) => {
                    setResponsibilityForm((curr) => ({
                      ...curr,
                      responsibleUserId: item?.id ?? '',
                    }));
                    setResponsibleSelectedItem(
                      item ? { label: item.label, sublabel: item.sublabel } : null,
                    );
                  }}
                  onSearch={searchActiveUsers}
                  placeholder="Buscar usuario…"
                />
                <Input
                  id="rs-notes"
                  label="Notas (opcional)"
                  value={responsibilityForm.notes}
                  onChange={(e) =>
                    setResponsibilityForm((curr) => ({ ...curr, notes: e.target.value }))
                  }
                  placeholder="Motivo de la reasignación"
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      togglePanel('responsibility');
                      setResponsibilityForm({ responsibleUserId: '', notes: '' });
                      setResponsibleSelectedItem(null);
                    }}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    loading={savingResponsibility}
                    onClick={handleResponsibilitySubmit}
                  >
                    Guardar responsable
                  </Button>
                </div>
              </div>
            </Panel>
          )}

          {/* Panel gestionar originador */}
          {activePanel === 'attribution' && (
            <Panel title="Gestionar originador comercial" headingLevel={3}>
              <div className="space-y-4">
                <SearchablePicker
                  id="at-actor"
                  label="Actor originador"
                  resource={{ singular: 'usuario', plural: 'usuarios' }}
                  value={attributionForm.actorId || null}
                  selectedItem={actorSelectedItem}
                  onChange={(item) => {
                    setAttributionForm((curr) => ({
                      ...curr,
                      actorId: item?.id ?? '',
                    }));
                    setActorSelectedItem(
                      item ? { label: item.label, sublabel: item.sublabel } : null,
                    );
                  }}
                  onSearch={searchActiveUsers}
                  placeholder="Buscar usuario…"
                />
                <Select
                  id="at-channel"
                  label="Canal de captación"
                  value={attributionForm.acquisitionChannel}
                  options={ACQUISITION_CHANNEL_OPTIONS.map(({ value, label }) => ({
                    value,
                    label,
                  }))}
                  onChange={(e) =>
                    setAttributionForm((curr) => ({
                      ...curr,
                      acquisitionChannel: e.target
                        .value as CreateAttributionDto['acquisitionChannel'],
                    }))
                  }
                />
                <Input
                  id="at-notes"
                  label="Notas (opcional)"
                  value={attributionForm.notes ?? ''}
                  onChange={(e) =>
                    setAttributionForm((curr) => ({ ...curr, notes: e.target.value }))
                  }
                  placeholder="Contexto de la atribución"
                />
                <Input
                  id="at-reason"
                  label="Motivo de reatribución"
                  value={attributionForm.reattributionReason ?? ''}
                  onChange={(e) =>
                    setAttributionForm((curr) => ({
                      ...curr,
                      reattributionReason: e.target.value,
                    }))
                  }
                  placeholder="Obligatorio cuando ya existe atribución activa"
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      togglePanel('attribution');
                      setAttributionForm((curr) => ({
                        ...curr,
                        notes: '',
                        reattributionReason: '',
                      }));
                    }}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    loading={savingAttribution}
                    onClick={handleAttributionSubmit}
                  >
                    Guardar atribución
                  </Button>
                </div>

                {/* Revocar atribución — dentro del mismo panel */}
                {currentAttribution && (
                  <Card variant="danger">
                    <CardContent className="space-y-3">
                      <CardTitle as="h4">Revocar atribución actual</CardTitle>
                      <Input
                        id="at-revoke"
                        label="Motivo de revocación"
                        value={revokeReason}
                        onChange={(e) => setRevokeReason(e.target.value)}
                        placeholder="Motivo obligatorio"
                      />
                      <Button
                        type="button"
                        variant="softDestructive"
                        size="sm"
                        loading={savingAttribution}
                        onClick={handleRevokeSubmit}
                      >
                        Revocar atribución
                      </Button>
                    </CardContent>
                  </Card>
                )}
              </div>
            </Panel>
          )}

          {/* ── Timeline unificado ─────────────────────────────── */}
          <ExpedienteTimelinePanel
            loadingTimeline={loadingTimeline}
            timelineError={timelineError}
            onRetryTimeline={() => void loadTimelinePage(true)}
            timelineEntries={timelineEntries}
            timelineTotal={timelineTotal}
            activeFilter={activeFilter}
            onActiveFilterChange={handleTimelineFilterChange}
            timelinePageSize={timelinePageSize}
            onTimelinePageSizeChange={handleTimelinePageSizeChange}
            isHistoryExpanded={isHistoryExpanded}
            onHistoryExpandedChange={setIsHistoryExpanded}
            timelinePage={timelinePage}
            timelineTotalPages={timelineTotalPages}
            onTimelinePageChange={setTimelinePage}
          />
        </div>

        {/* ── Columna derecha: datos de la gestión ─────────────── */}
        <Card role="complementary" aria-label="Datos de la gestión" className="self-start">
          <CardContent className="space-y-4">
            <DescriptionList columns={1}>
              <DescriptionItem
                label="Responsable"
                empty={!responsibility?.currentResponsibleUserId}
                emptyLabel="Sin responsable asignado"
                secondary={
                  responsibility?.currentResponsibleUserId ? (
                    <>
                      <span className="block">
                        {responsibility.currentResponsible?.role
                          ? getPortalUserRoleLabel(responsibility.currentResponsible.role)
                          : 'Rol no disponible'}
                      </span>
                      {responsibility.currentResponsibleAssignedAt && (
                        <span className="block">
                          Desde {formatCrmDateTime(responsibility.currentResponsibleAssignedAt)}
                        </span>
                      )}
                    </>
                  ) : undefined
                }
              >
                {responsibility?.currentResponsible?.name || 'Usuario asignado'}
              </DescriptionItem>

              <DescriptionItem
                label="Asesor de origen"
                empty={!currentAttribution && !originCreator?.name?.trim()}
                emptyLabel="Sin atribución activa"
                secondary={
                  currentAttribution ? (
                    <>
                      <span className="block">
                        {getPortalUserRoleLabel(currentAttribution.actorRole)}
                      </span>
                      <span className="block">
                        Desde {formatCrmDateTime(currentAttribution.attributedAt)}
                      </span>
                    </>
                  ) : originCreator?.name?.trim() ? (
                    'Creado por'
                  ) : undefined
                }
              >
                {currentAttribution ? (
                  <>
                    {currentAttribution.actorName}
                    <span className="mt-1 flex">
                      <Badge variant="neutral">
                        {formatAcquisitionChannel(currentAttribution.acquisitionChannel)}
                      </Badge>
                    </span>
                  </>
                ) : (
                  originCreator?.name?.trim()
                )}
              </DescriptionItem>

              <DescriptionItem label="Interés del cliente">
                {interestedPlanId
                  ? catalogLabelFromMap(
                      interestedPlanId,
                      planNameById,
                      catalogLabelsLoading,
                      CATALOG_PLAN_UNAVAILABLE,
                    )
                  : 'Plan no registrado'}
              </DescriptionItem>
              {additionalProductIds.length > 0 && (
                <DescriptionItem label="Productos adicionales">
                  <span className="flex flex-wrap gap-1.5">
                    {additionalProductIds.map((id) => (
                      <Badge key={id} variant="neutral">
                        {catalogLabelFromMap(
                          id,
                          productNameById,
                          catalogLabelsLoading,
                          CATALOG_ITEM_UNAVAILABLE,
                        )}
                      </Badge>
                    ))}
                  </span>
                </DescriptionItem>
              )}
              {additionalServiceIds.length > 0 && (
                <DescriptionItem label="Servicios adicionales">
                  <span className="flex flex-wrap gap-1.5">
                    {additionalServiceIds.map((id) => (
                      <Badge key={id} variant="neutral">
                        {catalogLabelFromMap(
                          id,
                          serviceNameById,
                          catalogLabelsLoading,
                          CATALOG_ITEM_UNAVAILABLE,
                        )}
                      </Badge>
                    ))}
                  </span>
                </DescriptionItem>
              )}

              <DescriptionItem label="Origen">
                {formatAcquisitionChannel(
                  currentAttribution?.acquisitionChannel ?? expediente.acquisitionChannel,
                )}
              </DescriptionItem>
            </DescriptionList>
            {!canManageAttribution && (
              <p className="text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                Tu perfil no permite editar el origen.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
