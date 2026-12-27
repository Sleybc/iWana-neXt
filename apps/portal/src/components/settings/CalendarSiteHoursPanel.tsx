'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, CircleAlert, Info } from 'lucide-react';
import { BusinessHoursWeekday } from '@iwana/shared';
import {
  Alert,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  FormSectionTitle,
  Panel,
  Select,
  SkeletonBlock,
  type SelectOption,
} from '@iwana/ui';
import {
  organizationApi,
  type OrganizationSiteBusinessHourSnapshot,
  type OrganizationHoursSiteDetail,
  type OrganizationSiteSummary,
} from '@/lib/api-client';
import {
  BusinessHoursWeekEditor,
  areBusinessHoursEqual,
  buildBusinessHoursDraft,
  getBusinessHoursFieldId,
  validateBusinessHours,
  toExpectedBusinessHours,
  type BusinessHoursValidationErrors,
  type BusinessHourDay,
} from './BusinessHoursWeekEditor';
import { BusinessHoursSaveBar } from './BusinessHoursSaveBar';
import { CALENDAR_SETTINGS_COPY, SECTION_CHANGED_COPY } from './mod00-settings-labels';
import { SectionChangedAlert, useSectionConflict } from './section-conflict';

/** Sede del selector: con `hours.manage` sola el API manda solo id, nombre y estado (F-23). */
export type CalendarSiteOption = Pick<OrganizationSiteSummary, 'id' | 'name'> & {
  code?: string | undefined;
};

/**
 * Detalle del horario de una sede; `code` y `businessHoursResolved` faltan cuando viene de la ruta
 * de `hours.manage`, y ahí lo heredado es el horario de la empresa.
 */
type CalendarSiteDetail = OrganizationHoursSiteDetail & {
  code?: string | undefined;
  businessHoursResolved?: BusinessHourDay[] | undefined;
};

interface Props {
  sites: CalendarSiteOption[];
  /** Sin `organization.sites.read`: el detalle se pide por la ruta de horarios (F-23). */
  hoursRouteOnly?: boolean | undefined;
  canEdit: boolean;
  /** Horario de la empresa, lo que hereda una sede sin horario propio; ausente si no cargó. */
  companyHours?: BusinessHourDay[] | undefined;
  onDirtyChange?: (isDirty: boolean) => void;
  className?: string | undefined;
}

export function CalendarSiteHoursPanel({
  sites,
  hoursRouteOnly = false,
  canEdit,
  companyHours,
  onDirtyChange,
  className,
}: Props) {
  const siteOptions: SelectOption[] = sites.map((site) => ({
    value: site.id,
    label: site.code ? `${site.name} (${site.code})` : site.name,
  }));
  const [selectedSiteId, setSelectedSiteId] = useState<string>(sites[0]?.id ?? '');
  const [siteDetail, setSiteDetail] = useState<CalendarSiteDetail | null>(null);
  // Solo los días que la persona cambió; el resto sigue a lo guardado o a lo heredado.
  const [edits, setEdits] = useState<BusinessHourDay[]>([]);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<BusinessHoursValidationErrors>({});
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [siteChangePendingId, setSiteChangePendingId] = useState<string | null>(null);
  // Ancla del foco: «Volver al horario base» desaparece al aplicarse.
  const panelTitleRef = useRef<HTMLHeadingElement>(null);
  const siteSelectorId = 'calendar-site-selector';
  const siteSelectorHintId = 'calendar-site-selector-hint';
  const siteSelectorStatusId = 'calendar-site-selector-status';
  const selectedSiteIdRef = useRef(selectedSiteId);
  const loadRequestIdRef = useRef(0);
  const mutationRequestIdRef = useRef(0);
  const conflict = useSectionConflict();
  const clearConflict = conflict.clear;
  const hasSelectedSite = Boolean(
    selectedSiteId && sites.some((site) => site.id === selectedSiteId),
  );
  // En una sede sin horario propio el API manda `businessHours` vacío: rige lo que hereda. Lo que
  // se ve, lo que se envía como esperado y la base de la mezcla salen de este mismo dato.
  const savedHours =
    siteDetail?.businessHoursMode === 'BASE'
      ? (siteDetail.businessHoursResolved ?? companyHours)
      : siteDetail?.businessHours;
  const baseline = buildBusinessHoursDraft(savedHours ?? []);
  const draft = baseline.map((day) => edits.find((edit) => edit.weekday === day.weekday) ?? day);
  const isDraftDirty = !areBusinessHoursEqual(draft, baseline);

  // El horario de la empresa guardado o recargado en esta pantalla llega a la sede que hereda.
  const companyHoursRef = useRef(companyHours);
  useEffect(() => {
    if (companyHours === companyHoursRef.current) return;
    companyHoursRef.current = companyHours;
    if (!companyHours) return;
    setSiteDetail((detail) =>
      detail?.businessHoursMode === 'BASE'
        ? { ...detail, businessHoursResolved: companyHours }
        : detail,
    );
  }, [companyHours]);

  function handleDraftChange(next: BusinessHourDay[]) {
    setEdits(
      next.filter((day) =>
        baseline.some(
          (saved) => saved.weekday === day.weekday && !areBusinessHoursEqual([saved], [day]),
        ),
      ),
    );
    setValidationErrors({});
    setError(null);
    setFeedback(null);
  }

  useEffect(() => {
    onDirtyChange?.(isDraftDirty);
  }, [isDraftDirty, onDirtyChange]);

  function syncSelectedSiteId(nextSiteId: string) {
    selectedSiteIdRef.current = nextSiteId;
    setSelectedSiteId(nextSiteId);
  }

  function handleSiteSelectionChange(nextSiteId: string) {
    if (nextSiteId === selectedSiteId) return;
    if (isDraftDirty) {
      setSiteChangePendingId(nextSiteId);
      return;
    }

    applySiteSelection(nextSiteId);
  }

  function applySiteSelection(nextSiteId: string) {
    setSiteChangePendingId(null);
    syncSelectedSiteId(nextSiteId);
    setSiteDetail(null);
    setEdits([]);
    setValidationErrors({});
    setFeedback(null);
    setError(null);
    clearConflict();
  }

  function isActiveRequest(siteId: string, requestId: number) {
    return loadRequestIdRef.current === requestId && selectedSiteIdRef.current === siteId;
  }

  function isActiveMutation(siteId: string, requestId: number) {
    return mutationRequestIdRef.current === requestId && selectedSiteIdRef.current === siteId;
  }

  const loadDetail = useCallback(
    async (siteId: string) => {
      if (!siteId) return;

      const requestId = loadRequestIdRef.current + 1;
      loadRequestIdRef.current = requestId;

      setIsLoadingDetail(true);
      setError(null);
      setFeedback(null);
      clearConflict();

      try {
        const detail = hoursRouteOnly
          ? await organizationApi.getHoursSite(siteId)
          : await organizationApi.get(siteId);
        if (!isActiveRequest(siteId, requestId)) {
          return;
        }

        setSiteDetail(detail);
        setEdits([]);
      } catch {
        if (!isActiveRequest(siteId, requestId)) {
          return;
        }

        setError(CALENDAR_SETTINGS_COPY.siteDetailLoadError);
        setSiteDetail(null);
        setEdits([]);
      } finally {
        if (isActiveRequest(siteId, requestId)) {
          setIsLoadingDetail(false);
        }
      }
    },
    [clearConflict, hoursRouteOnly],
  );

  useEffect(() => {
    if (sites.length === 0) {
      syncSelectedSiteId('');
      setSiteDetail(null);
      setEdits([]);
      setIsLoadingDetail(false);
      setFeedback(null);
      setError(null);
      setValidationErrors({});
      clearConflict();
      return;
    }

    if (!sites.some((site) => site.id === selectedSiteId)) {
      const [firstSite] = sites;

      if (!firstSite) {
        return;
      }

      syncSelectedSiteId(firstSite.id);
      setSiteDetail(null);
      setEdits([]);
      setFeedback(null);
      setError(null);
      setValidationErrors({});
      clearConflict();
    }
  }, [clearConflict, selectedSiteId, sites]);

  useEffect(() => {
    if (selectedSiteId && hasSelectedSite) {
      void loadDetail(selectedSiteId);
    }
  }, [hasSelectedSite, selectedSiteId, loadDetail]);

  async function handleSaveOverride() {
    if (!siteDetail) return;
    const nextValidationErrors = validateBusinessHours(draft);
    if (Object.keys(nextValidationErrors).length > 0) {
      setValidationErrors(nextValidationErrors);
      setError(null);
      const firstErrorDay = Object.keys(nextValidationErrors)[0];
      const firstField = nextValidationErrors[firstErrorDay as keyof BusinessHoursValidationErrors]
        ?.opensAt
        ? 'opens'
        : 'closes';
      requestAnimationFrame(() =>
        document
          .getElementById(
            getBusinessHoursFieldId('site', firstErrorDay as BusinessHoursWeekday, firstField),
          )
          ?.focus(),
      );
      return;
    }

    setValidationErrors({});
    const siteId = siteDetail.id;
    const requestId = mutationRequestIdRef.current + 1;
    mutationRequestIdRef.current = requestId;

    setIsSaving(true);
    setError(null);
    setFeedback(null);

    try {
      const updated = await organizationApi.replaceBusinessHours(siteId, {
        expectedBusinessHours: toExpectedBusinessHours(savedHours ?? []),
        businessHours: draft.map((entry) => ({
          weekday: entry.weekday,
          isOpen: entry.isOpen,
          opensAt: entry.isOpen ? (entry.opensAt ?? null) : null,
          closesAt: entry.isOpen ? (entry.closesAt ?? null) : null,
        })),
      });

      if (!isActiveMutation(siteId, requestId)) {
        return;
      }

      setSiteDetail(updated);
      setEdits([]);
      onDirtyChange?.(false);
      setFeedback(CALENDAR_SETTINGS_COPY.siteSaveSuccess);
    } catch (saveError) {
      if (!isActiveMutation(siteId, requestId)) {
        return;
      }

      if (!conflict.report(saveError)) setError(CALENDAR_SETTINGS_COPY.siteSaveError);
    } finally {
      setIsSaving(false);
    }
  }

  async function handleClearOverride() {
    if (!siteDetail) return;

    const siteId = siteDetail.id;
    const requestId = mutationRequestIdRef.current + 1;
    mutationRequestIdRef.current = requestId;

    setIsSaving(true);
    setError(null);
    setFeedback(null);

    try {
      const updated = await organizationApi.clearSiteOverride(siteId);

      if (!isActiveMutation(siteId, requestId)) {
        return;
      }

      setSiteDetail(updated);
      setEdits([]);
      setValidationErrors({});
      clearConflict();
      onDirtyChange?.(false);
      setFeedback(CALENDAR_SETTINGS_COPY.siteClearSuccess);
      requestAnimationFrame(() => panelTitleRef.current?.focus());
    } catch {
      if (!isActiveMutation(siteId, requestId)) {
        return;
      }

      setError(CALENDAR_SETTINGS_COPY.siteClearError);
    } finally {
      setIsSaving(false);
    }
  }

  async function loadCurrentVersion() {
    if (!siteDetail) return;

    const siteId = siteDetail.id;
    let detail: CalendarSiteDetail = hoursRouteOnly
      ? await organizationApi.getHoursSite(siteId)
      : await organizationApi.get(siteId);
    // La ruta de horarios no resuelve la herencia: se lee la empresa en el mismo momento.
    if (detail.businessHoursMode === 'BASE' && !detail.businessHoursResolved) {
      detail = { ...detail, businessHoursResolved: await organizationApi.getCompanyHours() };
    }
    if (selectedSiteIdRef.current !== siteId) return;

    const nextBaseline = buildBusinessHoursDraft(
      (detail.businessHoursMode === 'BASE' ? detail.businessHoursResolved : detail.businessHours) ??
        [],
    );
    // Un día editado que ya coincide con lo vigente deja de ser un cambio.
    setEdits((current) =>
      current.filter((edit) =>
        nextBaseline.some(
          (saved) => saved.weekday === edit.weekday && !areBusinessHoursEqual([saved], [edit]),
        ),
      ),
    );
    setSiteDetail(detail);
    panelTitleRef.current?.focus();
  }

  function handleRetryDetail() {
    if (!selectedSiteId) return;

    void loadDetail(selectedSiteId);
  }

  if (sites.length === 0) {
    return (
      <Panel
        {...(className ? { className } : {})}
        title={CALENDAR_SETTINGS_COPY.sitePanelTitle}
        description={CALENDAR_SETTINGS_COPY.sitePanelDescription}
      >
        <FormSectionTitle className="mb-3">{CALENDAR_SETTINGS_COPY.siteEyebrow}</FormSectionTitle>
        <EmptyState
          variant="block"
          title={CALENDAR_SETTINGS_COPY.siteEmptyTitle}
          message={
            canEdit
              ? CALENDAR_SETTINGS_COPY.siteEmptyDescription
              : CALENDAR_SETTINGS_COPY.siteEmptyReadOnlyDescription
          }
          action={
            canEdit ? (
              <Button asChild variant="secondary" size="sm">
                <Link href="/dashboard/settings/organization">
                  {CALENDAR_SETTINGS_COPY.createSiteAction}
                </Link>
              </Button>
            ) : undefined
          }
        />
      </Panel>
    );
  }

  return (
    <>
      <Panel
        {...(className ? { className } : {})}
        titleRef={panelTitleRef}
        title={CALENDAR_SETTINGS_COPY.sitePanelTitle}
        description={CALENDAR_SETTINGS_COPY.sitePanelDescription}
      >
        <div className="space-y-4">
          <FormSectionTitle>{CALENDAR_SETTINGS_COPY.siteEyebrow}</FormSectionTitle>
          <Card variant="soft" density="compact">
            <CardContent>
              <div className="w-full @xl/settings:max-w-sm">
                <Select
                  id={siteSelectorId}
                  name={siteSelectorId}
                  label={CALENDAR_SETTINGS_COPY.siteSelectorLabel}
                  helperText={CALENDAR_SETTINGS_COPY.siteSelectorHint}
                  {...(isLoadingDetail ? { 'aria-describedby': siteSelectorStatusId } : {})}
                  value={selectedSiteId}
                  onChange={(e) => handleSiteSelectionChange(e.target.value)}
                  disabled={isSaving}
                  options={siteOptions}
                />
                {isLoadingDetail ? (
                  <p
                    id={siteSelectorStatusId}
                    role="status"
                    aria-live="polite"
                    className="mt-2 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400"
                  >
                    {CALENDAR_SETTINGS_COPY.siteLoadingStatus}
                  </p>
                ) : null}
              </div>
            </CardContent>
          </Card>

          {feedback ? (
            <Alert variant="success" icon={<CheckCircle2 />}>
              <AlertTitle>{feedback}</AlertTitle>
            </Alert>
          ) : null}
          {error ? (
            <Alert
              variant="error"
              live="assertive"
              icon={<CircleAlert />}
              action={
                !siteDetail && selectedSiteId ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleRetryDetail}
                    disabled={isLoadingDetail}
                  >
                    {CALENDAR_SETTINGS_COPY.siteDetailRetryAction}
                  </Button>
                ) : undefined
              }
            >
              <AlertTitle>{error}</AlertTitle>
            </Alert>
          ) : null}

          {conflict.hasConflict ? (
            <SectionChangedAlert
              {...conflict.alert}
              title={SECTION_CHANGED_COPY.siteHoursTitle}
              onReload={() =>
                void conflict.reload(loadCurrentVersion, SECTION_CHANGED_COPY.siteGone)
              }
            />
          ) : null}

          {!canEdit ? (
            <Alert variant="primary" icon={<Info />}>
              <AlertTitle>{CALENDAR_SETTINGS_COPY.calendarReadOnlyHint}</AlertTitle>
            </Alert>
          ) : null}

          {isLoadingDetail ? (
            <SkeletonBlock className="h-48" />
          ) : siteDetail && siteDetail.id === selectedSiteId && !savedHours ? (
            <Alert variant="warning">
              <AlertTitle>{CALENDAR_SETTINGS_COPY.siteInheritedUnavailable}</AlertTitle>
            </Alert>
          ) : siteDetail && siteDetail.id === selectedSiteId ? (
            <>
              <Card variant="soft" density="compact">
                <CardContent className="flex flex-col gap-3 @xl/settings:flex-row @xl/settings:items-start @xl/settings:justify-between">
                  <div className="min-w-0 space-y-3">
                    <div className="space-y-1">
                      <FormSectionTitle>
                        {CALENDAR_SETTINGS_COPY.siteSelectedEyebrow}
                      </FormSectionTitle>
                      <CardTitle as="h3">
                        {siteDetail.code
                          ? CALENDAR_SETTINGS_COPY.siteSelectedTitle(
                              siteDetail.name,
                              siteDetail.code,
                            )
                          : siteDetail.name}
                      </CardTitle>
                    </div>

                    <div className="space-y-2">
                      <Badge
                        variant={
                          siteDetail.businessHoursMode === 'OVERRIDE' ? 'warning' : 'neutral'
                        }
                      >
                        {siteDetail.businessHoursMode === 'OVERRIDE'
                          ? CALENDAR_SETTINGS_COPY.siteOverrideAlertTitle
                          : CALENDAR_SETTINGS_COPY.siteBaseAlertTitle}
                      </Badge>
                      <p className="text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                        {siteDetail.businessHoursMode === 'OVERRIDE'
                          ? CALENDAR_SETTINGS_COPY.siteOverrideAlertDescription
                          : CALENDAR_SETTINGS_COPY.siteBaseAlertDescription}
                      </p>
                    </div>
                  </div>

                  {canEdit && siteDetail.businessHoursMode === 'OVERRIDE' ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setClearDialogOpen(true)}
                      disabled={isSaving}
                    >
                      {CALENDAR_SETTINGS_COPY.siteClearAction}
                    </Button>
                  ) : null}
                </CardContent>
              </Card>

              <BusinessHoursWeekEditor
                days={draft}
                canEdit={canEdit && !isSaving}
                validationErrors={validationErrors}
                idPrefix="site"
                onChange={handleDraftChange}
              />

              {canEdit || isSaving ? (
                <BusinessHoursSaveBar
                  baseline={baseline}
                  draft={draft}
                  actionLabel={CALENDAR_SETTINGS_COPY.siteSaveAction}
                  saving={isSaving}
                  validationError={
                    Object.keys(validationErrors).length > 0
                      ? CALENDAR_SETTINGS_COPY.siteHoursValidationError
                      : undefined
                  }
                  blockedReason={conflict.blockedReason}
                  onSave={() => void handleSaveOverride()}
                />
              ) : null}
            </>
          ) : null}
        </div>
      </Panel>

      <ConfirmDialog
        open={siteChangePendingId !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setSiteChangePendingId(null);
        }}
        title={CALENDAR_SETTINGS_COPY.siteChangeDialogTitle}
        description={CALENDAR_SETTINGS_COPY.siteChangeDialogDescription}
        confirmLabel={CALENDAR_SETTINGS_COPY.siteChangeDialogConfirm}
        tone="destructive"
        onConfirm={() => {
          if (siteChangePendingId) applySiteSelection(siteChangePendingId);
        }}
      />

      <ConfirmDialog
        open={clearDialogOpen}
        onOpenChange={setClearDialogOpen}
        title={CALENDAR_SETTINGS_COPY.siteClearDialogTitle}
        description={CALENDAR_SETTINGS_COPY.siteClearDialogDescription}
        confirmLabel={CALENDAR_SETTINGS_COPY.siteClearAction}
        onConfirm={() => {
          setClearDialogOpen(false);
          void handleClearOverride();
        }}
      />
    </>
  );
}
