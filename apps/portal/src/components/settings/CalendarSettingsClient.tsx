'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleAlert, Info, RefreshCcw, TriangleAlert } from 'lucide-react';
import { AccessPermissionKey } from '@iwana/shared';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  FormSectionTitle,
  Panel,
  SkeletonBlock,
  PageHeader,
  useLeaveGuard,
} from '@iwana/ui';
import { useAuth } from '@/components/auth/AuthProvider';
import { useSessionUser } from '@/components/auth/use-session-user';
import { usePermissions } from '@/components/access-control/permissions-context';
import {
  organizationApi,
  type OrganizationBusinessHoursExceptionSnapshot,
  type OrganizationCompanyBusinessHoursDay,
} from '@/lib/api-client';
import { CALENDAR_SETTINGS_COPY } from './mod00-settings-labels';
import { CalendarOrganizationHoursPanel } from './CalendarOrganizationHoursPanel';
import { CalendarSiteHoursPanel, type CalendarSiteOption } from './CalendarSiteHoursPanel';
import { CalendarExceptionsPanel } from './CalendarExceptionsPanel';
import { OperationalEventualitiesPanel } from './OperationalEventualitiesPanel';

interface CalendarResourceErrors {
  companyHours: string | null;
  sites: string | null;
  exceptions: string | null;
}

interface CalendarResourceLoaded {
  companyHours: boolean;
  sites: boolean;
  exceptions: boolean;
}

const emptyResourceErrors: CalendarResourceErrors = {
  companyHours: null,
  sites: null,
  exceptions: null,
};

export function CalendarSettingsClient() {
  const { user, isLoading: authLoading } = useAuth();
  const { status: permissionsStatus, hasPermission } = usePermissions();
  const [companyHours, setCompanyHours] = useState<OrganizationCompanyBusinessHoursDay[]>([]);
  const [sites, setSites] = useState<CalendarSiteOption[]>([]);
  const [exceptions, setExceptions] = useState<OrganizationBusinessHoursExceptionSnapshot[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resourceErrors, setResourceErrors] = useState<CalendarResourceErrors>(emptyResourceErrors);
  const [loadedResources, setLoadedResources] = useState<CalendarResourceLoaded>({
    companyHours: false,
    sites: false,
    exceptions: false,
  });
  const [pendingChanges, setPendingChanges] = useState({ organization: false, site: false });
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  const loadRequestSequenceRef = useRef(0);
  const { dialog: leaveDialog } = useLeaveGuard(pendingChanges.organization || pendingChanges.site);

  const handleOrganizationDirtyChange = useCallback((isDirty: boolean) => {
    setPendingChanges((current) =>
      current.organization === isDirty ? current : { ...current, organization: isDirty },
    );
  }, []);
  const handleSiteDirtyChange = useCallback((isDirty: boolean) => {
    setPendingChanges((current) =>
      current.site === isDirty ? current : { ...current, site: isDirty },
    );
  }, []);

  // ADR-120 D-8: las rutas de horarios de Organización deciden solo por `organization.hours.manage`
  // (lectura y escritura). Sin permisos confirmados (degradado) se intenta cargar y el API decide.
  const permissionsResolved = permissionsStatus !== 'loading';
  const canManageHours = hasPermission(AccessPermissionKey.ORGANIZATION_HOURS_MANAGE);
  const canRead = permissionsStatus === 'degraded' || canManageHours;
  const canEdit = canManageHours;
  // F-23: con `organization.sites.read` se usa el listado completo; sin ella, el de horarios
  // (`hours.manage`, proyección mínima: id, nombre y estado). En degradado decide el API.
  const canListAllSites =
    permissionsStatus === 'degraded' || hasPermission(AccessPermissionKey.ORGANIZATION_SITES_READ);
  // Eventualidades operativas (WFM): listar con `dispatch.read`; crear, cambiar estado y borrar
  // con `eventualities.manage`.
  const canReadEventualities = hasPermission(AccessPermissionKey.WFM_DISPATCH_READ);
  const canEditEventualities = hasPermission(AccessPermissionKey.WFM_EVENTUALITIES_MANAGE);
  const loadData = useCallback(
    async (options?: { initial?: boolean }) => {
      const requestSequence = loadRequestSequenceRef.current + 1;
      loadRequestSequenceRef.current = requestSequence;
      const initial = options?.initial === true;

      if (initial) setIsLoading(true);
      else setIsRefreshing(true);
      setError(null);
      setResourceErrors(emptyResourceErrors);
      setRefreshNotice(null);

      try {
        // Carga los tres recursos en paralelo para minimizar latencia
        const [hoursResult, sitesResult, exceptionsResult] = await Promise.allSettled([
          organizationApi.getCompanyHours(),
          canListAllSites
            ? organizationApi.list({ page: 1, limit: 100 })
            : organizationApi.listHoursSites({ page: 1, limit: 100 }),
          organizationApi.getExceptions(),
        ]);

        if (loadRequestSequenceRef.current !== requestSequence) return;

        if (hoursResult.status === 'fulfilled') {
          setCompanyHours(hoursResult.value);
          setLoadedResources((current) => ({ ...current, companyHours: true }));
        }

        if (sitesResult.status === 'fulfilled') {
          setSites(sitesResult.value.data);
          setLoadedResources((current) => ({ ...current, sites: true }));
        }

        if (exceptionsResult.status === 'fulfilled') {
          setExceptions(exceptionsResult.value);
          setLoadedResources((current) => ({ ...current, exceptions: true }));
        }

        setResourceErrors({
          companyHours:
            hoursResult.status === 'rejected' ? CALENDAR_SETTINGS_COPY.organizationLoadError : null,
          sites: sitesResult.status === 'rejected' ? CALENDAR_SETTINGS_COPY.siteLoadError : null,
          exceptions:
            exceptionsResult.status === 'rejected'
              ? CALENDAR_SETTINGS_COPY.exceptionsLoadError
              : null,
        });

        // Si los tres fallan, muestra error global
        if (
          hoursResult.status === 'rejected' &&
          sitesResult.status === 'rejected' &&
          exceptionsResult.status === 'rejected'
        ) {
          setError(CALENDAR_SETTINGS_COPY.calendarLoadError);
        }
      } catch {
        setError(CALENDAR_SETTINGS_COPY.calendarLoadError);
      } finally {
        if (loadRequestSequenceRef.current === requestSequence) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [canListAllSites],
  );

  // Con cambios sin guardar no se recarga sola, igual que «Actualizar».
  const readFailed = error !== null || Object.values(resourceErrors).some(Boolean);
  const sessionUser = useSessionUser(
    user,
    readFailed && !pendingChanges.organization && !pendingChanges.site,
  );

  useEffect(() => {
    if (authLoading || !permissionsResolved) return;

    if (!sessionUser || !canRead) {
      setIsLoading(false);
      return;
    }

    void loadData({ initial: true });
  }, [authLoading, canRead, loadData, permissionsResolved, sessionUser]);

  function handleRefresh() {
    if (pendingChanges.organization || pendingChanges.site) {
      setRefreshNotice(CALENDAR_SETTINGS_COPY.refreshPendingChangesWarning);
      return;
    }

    void loadData();
  }

  if (authLoading || isLoading) {
    return (
      <div className="space-y-6" aria-busy={true}>
        <p className="sr-only" role="status">
          {CALENDAR_SETTINGS_COPY.calendarLoadingAnnouncement}
        </p>
        <PageHeader
          title={CALENDAR_SETTINGS_COPY.pageTitle}
          description={CALENDAR_SETTINGS_COPY.loadingSubtitle}
        />
        <SkeletonBlock className="h-36" />
        <SkeletonBlock className="h-80" />
        <SkeletonBlock className="h-48" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={CALENDAR_SETTINGS_COPY.pageTitle}
          description={CALENDAR_SETTINGS_COPY.sessionUnavailableSubtitle}
        />
        <Alert variant="error" live="polite" icon={<CircleAlert />}>
          <AlertTitle as="p">{CALENDAR_SETTINGS_COPY.sessionUnavailableTitle}</AlertTitle>
          <AlertDescription>
            {CALENDAR_SETTINGS_COPY.sessionUnavailableDescription}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!canRead) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={CALENDAR_SETTINGS_COPY.pageTitle}
          description={CALENDAR_SETTINGS_COPY.restrictedSubtitle}
        />
        <Alert variant="primary" icon={<Info />}>
          <AlertTitle as="p">{CALENDAR_SETTINGS_COPY.restrictedTitle}</AlertTitle>
          <AlertDescription>{CALENDAR_SETTINGS_COPY.restrictedDescription}</AlertDescription>
        </Alert>
      </div>
    );
  }

  function renderUnavailablePanel({
    eyebrow,
    title,
    description,
    unavailableDescription,
    className,
  }: {
    eyebrow: string;
    title: string;
    description: string;
    unavailableDescription: string;
    className?: string | undefined;
  }) {
    return (
      <Panel {...(className ? { className } : {})} title={title} description={description}>
        <FormSectionTitle className="mb-3">{eyebrow}</FormSectionTitle>
        <Alert
          variant="warning"
          icon={<TriangleAlert />}
          action={
            <Button type="button" variant="secondary" size="sm" onClick={handleRefresh}>
              <RefreshCcw aria-hidden={true} />
              {CALENDAR_SETTINGS_COPY.calendarRetryAction}
            </Button>
          }
        >
          <AlertTitle>{CALENDAR_SETTINGS_COPY.calendarBlockUnavailableTitle}</AlertTitle>
          <AlertDescription>{unavailableDescription}</AlertDescription>
        </Alert>
      </Panel>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title={CALENDAR_SETTINGS_COPY.pageTitle}
        description={CALENDAR_SETTINGS_COPY.pageSubtitle}
      />
      {leaveDialog}

      {refreshNotice ? (
        <Alert variant="warning" icon={<TriangleAlert />}>
          <AlertTitle as="p">{refreshNotice}</AlertTitle>
        </Alert>
      ) : null}

      {error ? (
        <Alert
          variant="error"
          live="assertive"
          icon={<CircleAlert />}
          action={
            <Button type="button" variant="secondary" size="sm" onClick={handleRefresh}>
              <RefreshCcw aria-hidden={true} />
              {CALENDAR_SETTINGS_COPY.calendarRetryAction}
            </Button>
          }
        >
          <AlertTitle as="p">{CALENDAR_SETTINGS_COPY.calendarLoadFailedTitle}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <section
        data-testid="calendar-shell-grid"
        className="grid gap-8 @6xl/settings:grid-cols-2 @6xl/settings:items-start @6xl/settings:gap-6"
        aria-label="Distribución del calendario operativo"
        aria-busy={isRefreshing}
      >
        <div
          data-testid="calendar-column-left"
          className="contents @6xl/settings:col-start-1 @6xl/settings:flex @6xl/settings:flex-col @6xl/settings:gap-6"
        >
          <div
            id="horario-base"
            data-testid="calendar-step-1"
            role="group"
            aria-label={CALENDAR_SETTINGS_COPY.organizationTitle}
            className="order-1 min-w-0 scroll-mt-20"
          >
            {resourceErrors.companyHours && !loadedResources.companyHours ? (
              renderUnavailablePanel({
                eyebrow: CALENDAR_SETTINGS_COPY.organizationEyebrow,
                title: CALENDAR_SETTINGS_COPY.organizationTitle,
                description: CALENDAR_SETTINGS_COPY.organizationDescription,
                unavailableDescription: resourceErrors.companyHours,
              })
            ) : (
              <CalendarOrganizationHoursPanel
                companyHours={companyHours}
                canEdit={canEdit && !isRefreshing}
                onUpdated={setCompanyHours}
                onDirtyChange={handleOrganizationDirtyChange}
              />
            )}
            {resourceErrors.companyHours && loadedResources.companyHours ? (
              <Alert variant="warning" icon={<TriangleAlert />}>
                <AlertTitle>{resourceErrors.companyHours}</AlertTitle>
              </Alert>
            ) : null}
          </div>

          <div
            data-testid="calendar-step-3"
            role="group"
            aria-label={CALENDAR_SETTINGS_COPY.exceptionsTitle}
            className="order-3 min-w-0"
          >
            {resourceErrors.exceptions && !loadedResources.exceptions ? (
              renderUnavailablePanel({
                eyebrow: CALENDAR_SETTINGS_COPY.exceptionsEyebrow,
                title: CALENDAR_SETTINGS_COPY.exceptionsTitle,
                description: CALENDAR_SETTINGS_COPY.exceptionsDescription,
                unavailableDescription: resourceErrors.exceptions,
              })
            ) : (
              <CalendarExceptionsPanel
                exceptions={exceptions}
                sites={sites}
                canEdit={canEdit && !isRefreshing}
                onCreated={(exc) => setExceptions((current) => [...current, exc])}
                onDeleted={(id) => setExceptions((current) => current.filter((e) => e.id !== id))}
              />
            )}
            {resourceErrors.exceptions && loadedResources.exceptions ? (
              <Alert variant="warning" icon={<TriangleAlert />}>
                <AlertTitle>{resourceErrors.exceptions}</AlertTitle>
              </Alert>
            ) : null}
          </div>
        </div>

        <div
          data-testid="calendar-column-right"
          className="contents @6xl/settings:col-start-2 @6xl/settings:flex @6xl/settings:flex-col @6xl/settings:gap-6"
        >
          <div
            data-testid="calendar-step-2"
            role="group"
            aria-label={CALENDAR_SETTINGS_COPY.sitePanelTitle}
            className="order-2 min-w-0"
          >
            {resourceErrors.sites && !loadedResources.sites ? (
              renderUnavailablePanel({
                eyebrow: CALENDAR_SETTINGS_COPY.siteEyebrow,
                title: CALENDAR_SETTINGS_COPY.sitePanelTitle,
                description: CALENDAR_SETTINGS_COPY.sitePanelDescription,
                unavailableDescription: resourceErrors.sites,
              })
            ) : (
              <CalendarSiteHoursPanel
                sites={sites}
                hoursRouteOnly={!canListAllSites}
                companyHours={loadedResources.companyHours ? companyHours : undefined}
                canEdit={canEdit && !isRefreshing}
                onDirtyChange={handleSiteDirtyChange}
              />
            )}
            {resourceErrors.sites && loadedResources.sites ? (
              <Alert variant="warning" icon={<TriangleAlert />}>
                <AlertTitle>{resourceErrors.sites}</AlertTitle>
              </Alert>
            ) : null}
          </div>

          <div
            data-testid="calendar-step-4"
            role="group"
            aria-label={CALENDAR_SETTINGS_COPY.eventualitiesTitle}
            className="order-4 min-w-0"
          >
            <OperationalEventualitiesPanel
              canRead={canReadEventualities}
              canEdit={canEditEventualities && !isRefreshing}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
