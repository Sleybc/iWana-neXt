'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, Info } from 'lucide-react';
import { BusinessHoursWeekday } from '@iwana/shared';
import { Alert, AlertTitle, Card, CardContent, FormSectionTitle, Panel } from '@iwana/ui';
import { organizationApi, type OrganizationCompanyBusinessHoursDay } from '@/lib/api-client';
import { CALENDAR_SETTINGS_COPY } from './mod00-settings-labels';
import {
  BusinessHoursWeekEditor,
  areBusinessHoursEqual,
  buildBusinessHoursDraft,
  getBusinessHoursFieldId,
  validateBusinessHours,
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
  const preserveFeedbackOnNextSyncRef = useRef(false);

  useEffect(() => {
    onDirtyChange?.(!areBusinessHoursEqual(draft, companyHours));
  }, [companyHours, draft, onDirtyChange]);

  useEffect(() => {
    setDraft(buildBusinessHoursDraft(companyHours));
    setError(null);

    if (preserveFeedbackOnNextSyncRef.current) {
      preserveFeedbackOnNextSyncRef.current = false;
      return;
    }

    setFeedback(null);
  }, [companyHours]);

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
        businessHours: draft.map((entry) => ({
          weekday: entry.weekday,
          isOpen: entry.isOpen,
          opensAt: entry.isOpen ? (entry.opensAt ?? null) : null,
          closesAt: entry.isOpen ? (entry.closesAt ?? null) : null,
        })),
      });
      invalidateSettingsSource('hours');
      setDraft(buildBusinessHoursDraft(updated));
      preserveFeedbackOnNextSyncRef.current = true;
      onUpdated(updated);
      onDirtyChange?.(false);
      setFeedback(CALENDAR_SETTINGS_COPY.organizationSaveSuccess);
    } catch {
      setError(CALENDAR_SETTINGS_COPY.organizationSaveError);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Panel
      {...(className ? { className } : {})}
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
