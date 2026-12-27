'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, Info } from 'lucide-react';
import { BusinessHoursWeekday } from '@iwana/shared';
import { Alert, AlertTitle, Card, CardContent, FormSectionTitle, Panel } from '@iwana/ui';
import { organizationApi, type OrganizationCompanyBusinessHoursDay } from '@/lib/api-client';
import { CALENDAR_SETTINGS_COPY, SECTION_CHANGED_COPY } from './mod00-settings-labels';
import { SectionChangedAlert, useSectionConflict } from './section-conflict';
import {
  BusinessHoursWeekEditor,
  areBusinessHoursEqual,
  buildBusinessHoursDraft,
  getBusinessHoursFieldId,
  validateBusinessHours,
  keepEditedDays,
  toExpectedBusinessHours,
  type BusinessHoursValidationErrors,
  type BusinessHourDay,
} from './BusinessHoursWeekEditor';
import { BusinessHoursSaveBar } from './BusinessHoursSaveBar';
import { invalidateSettingsSource } from './settings-cache';

interface Props {
  companyHours: OrganizationCompanyBusinessHoursDay[];
  canEdit: boolean;
  onUpdated: (hours: OrganizationCompanyBusinessHoursDay[]) => void;
  onDirtyChange?: (isDirty: boolean) => void;
  className?: string | undefined;
}

export function CalendarOrganizationHoursPanel({
  companyHours,
  canEdit,
  onUpdated,
  onDirtyChange,
  className,
}: Props) {
  const [draft, setDraft] = useState<BusinessHourDay[]>(() =>
    buildBusinessHoursDraft(companyHours),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<BusinessHoursValidationErrors>({});
  // Lo cargado: es la precondición del guardado y la base de «Cargar la versión actual».
  const loadedRef = useRef(companyHours);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const conflict = useSectionConflict();
  const clearConflict = conflict.clear;

  useEffect(() => {
    onDirtyChange?.(!areBusinessHoursEqual(draft, companyHours));
  }, [companyHours, draft, onDirtyChange]);

  useEffect(() => {
    // Lo guardado o recargado aquí ya es la base; solo una lectura ajena rehace el borrador.
    if (companyHours === loadedRef.current) return;
    loadedRef.current = companyHours;
    setDraft(buildBusinessHoursDraft(companyHours));
    setError(null);
    setFeedback(null);
    clearConflict();
  }, [clearConflict, companyHours]);

  async function loadCurrentVersion() {
    const latest = await organizationApi.getCompanyHours();
    const base = buildBusinessHoursDraft(loadedRef.current);
    loadedRef.current = latest;
    setDraft((current) => keepEditedDays(base, current, buildBusinessHoursDraft(latest)));
    onUpdated(latest);
    titleRef.current?.focus();
  }

  function handleDraftChange(nextDraft: BusinessHourDay[]) {
    setDraft(nextDraft);
    setValidationErrors({});
    setFeedback(null);
    setError(null);
  }

  async function handleSave() {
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
            getBusinessHoursFieldId(
              'organization',
              firstErrorDay as BusinessHoursWeekday,
              firstField,
            ),
          )
          ?.focus(),
      );
      return;
    }

    setValidationErrors({});
    setIsSaving(true);
    setError(null);
    setFeedback(null);

    try {
      const updated = await organizationApi.replaceCompanyHours({
        expectedBusinessHours: toExpectedBusinessHours(loadedRef.current),
        businessHours: draft.map((entry) => ({
          weekday: entry.weekday,
          isOpen: entry.isOpen,
          opensAt: entry.isOpen ? (entry.opensAt ?? null) : null,
          closesAt: entry.isOpen ? (entry.closesAt ?? null) : null,
        })),
      });
      invalidateSettingsSource('hours');
      setDraft(buildBusinessHoursDraft(updated));
      loadedRef.current = updated;
      onUpdated(updated);
      onDirtyChange?.(false);
      setFeedback(CALENDAR_SETTINGS_COPY.organizationSaveSuccess);
    } catch (saveError) {
      if (!conflict.report(saveError)) setError(CALENDAR_SETTINGS_COPY.organizationSaveError);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Panel
      {...(className ? { className } : {})}
      titleRef={titleRef}
      title={CALENDAR_SETTINGS_COPY.organizationTitle}
      description={CALENDAR_SETTINGS_COPY.organizationDescription}
    >
      <div className="space-y-4">
        <FormSectionTitle>{CALENDAR_SETTINGS_COPY.organizationEyebrow}</FormSectionTitle>
        {feedback ? (
          <Alert variant="success" icon={<CheckCircle2 />}>
            <AlertTitle>{feedback}</AlertTitle>
          </Alert>
        ) : null}
        {error ? (
          <Alert variant="error" live="polite" icon={<CircleAlert />}>
            <AlertTitle>{error}</AlertTitle>
          </Alert>
        ) : null}
        {conflict.hasConflict ? (
          <SectionChangedAlert
            {...conflict.alert}
            title={SECTION_CHANGED_COPY.companyHoursTitle}
            onReload={() => void conflict.reload(loadCurrentVersion)}
          />
        ) : null}
        {!canEdit ? (
          <Alert variant="primary" icon={<Info />}>
            <AlertTitle>{CALENDAR_SETTINGS_COPY.calendarReadOnlyHint}</AlertTitle>
          </Alert>
        ) : null}

        <Card variant="soft" density="compact">
          <CardContent>
            <FormSectionTitle>{CALENDAR_SETTINGS_COPY.organizationStatusTitle}</FormSectionTitle>
            <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
              {CALENDAR_SETTINGS_COPY.organizationStatusDescription}
            </p>
          </CardContent>
        </Card>

        <BusinessHoursWeekEditor
          days={draft}
          canEdit={canEdit && !isSaving}
          validationErrors={validationErrors}
          idPrefix="organization"
          onChange={handleDraftChange}
        />

        {canEdit || isSaving ? (
          <BusinessHoursSaveBar
            baseline={companyHours}
            draft={draft}
            actionLabel={CALENDAR_SETTINGS_COPY.organizationSaveAction}
            saving={isSaving}
            validationError={
              Object.keys(validationErrors).length > 0
                ? CALENDAR_SETTINGS_COPY.organizationHoursValidationError
                : undefined
            }
            warnSaturday
            blockedReason={conflict.blockedReason}
            unchangedReason={
              companyHours.some((day) => day.isOpen)
                ? undefined
                : CALENDAR_SETTINGS_COPY.hoursNeverDefinedReason
            }
            onSave={() => void handleSave()}
          />
        ) : null}
      </div>
    </Panel>
  );
}
