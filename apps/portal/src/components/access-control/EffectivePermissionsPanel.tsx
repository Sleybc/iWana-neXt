// apps/portal/src/components/access-control/EffectivePermissionsPanel.tsx
'use client';

import { ChevronDown, ShieldCheck } from 'lucide-react';
import { Badge, Button, Card, CardContent, EmptyState, SkeletonBlock } from '@iwana/ui';
import type {
  AccessPermissionsCatalog,
  EffectivePermissionsSummary,
  AccessProfileView,
} from '@/lib/api-client';
import { getAccessProfileDisplayName, getSystemBaseRoleLabel } from '@/lib/system-vocabulary';

/**
 * Panel «Accesos efectivos» del side peek de edición de usuarios
 * (spec MOD00 §4). Refleja el estado GUARDADO (GET
 * /access-control/users/{userId}/effective-permissions, contrato existente);
 * la proyección de la edición en curso sigue en la línea «Accesos finales»
 * del formulario. Colapsado por defecto (progressive disclosure).
 */

const PANEL_COPY = {
  title: 'Accesos efectivos',
  note: 'Refleja los accesos guardados. Los cambios de esta edición se aplican al guardar.',
  assignedTitle: 'Accesos asignados',
  sourcesTitle: 'Cómo obtuvo estos accesos',
  recoveryTitle: 'Accesos incluidos en la categoría base',
  emptySummaryTitle: 'Sin resumen disponible',
  emptySourcesText: 'Sin accesos adicionales.',
  perSourceEmptyText: 'Sin accesos adicionales.',
  errorText: 'No pudimos cargar los accesos efectivos. Intenta nuevamente.',
  retryAction: 'Reintentar',
  sourceLabelSuggested: 'Perfil sugerido',
  sourceLabelCustom: 'Perfil personalizado',
  sourceLabelFallback: 'Perfil de acceso',
  permissionFallback: 'Acceso no descrito',
  restricted: 'Restringido por tu rol',
} as const;

interface EffectivePermissionsPanelProps {
  summary: EffectivePermissionsSummary | null;
  catalog: AccessPermissionsCatalog | null;
  /** Perfiles disponibles para el cross-reference de `isSystem` (spec §4.2). */
  availableProfiles: AccessProfileView[];
  isLoading: boolean;
  hasError: boolean;
  onRetry: () => void;
}

function resolvePermissionLabel(
  permissionKey: string,
  catalog: AccessPermissionsCatalog | null,
): string {
  return (
    catalog?.permissions.find((permission) => permission.permissionKey === permissionKey)
      ?.description ?? PANEL_COPY.permissionFallback
  );
}

interface ProfileSourcePresentation {
  label: string;
  name: string;
}

/**
 * Cross-reference del origen por `profileId` contra `availableProfiles`
 * (spec §4.2). Si la fuente desapareció (perfil eliminado, inactivo o
 * filtrado) o aún no cargó, cae a la etiqueta genérica con el nombre del
 * summary; nunca se muestra el id interno ni un hueco vacío.
 */
export function resolveProfileSourcePresentation(
  profileId: string,
  profileName: string,
  availableProfiles: AccessProfileView[],
): ProfileSourcePresentation {
  const profile = availableProfiles.find((entry) => entry.id === profileId);

  if (!profile) {
    return { label: PANEL_COPY.sourceLabelFallback, name: profileName };
  }

  return {
    label: profile.isSystem ? PANEL_COPY.sourceLabelSuggested : PANEL_COPY.sourceLabelCustom,
    name: getAccessProfileDisplayName(profile),
  };
}

export function EffectivePermissionsPanel({
  summary,
  catalog,
  availableProfiles,
  isLoading,
  hasError,
  onRetry,
}: EffectivePermissionsPanelProps) {
  const hasSourcesSection = Boolean(
    summary &&
    (summary.recoveryPermissions.length > 0 || (summary.profileSources?.length ?? 0) > 0),
  );

  return (
    <details className="group border-t border-line-subtle pt-5">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
            {PANEL_COPY.title}
          </p>
          <p className="mt-1 text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
            {PANEL_COPY.note}
          </p>
        </div>
        <ChevronDown
          className="h-4 w-4 shrink-0 text-iwana-primary transition-transform group-open:rotate-180 dark:text-iwana-primary-300"
          aria-hidden="true"
        />
      </summary>

      <div className="mt-4">
        {isLoading ? (
          <div className="space-y-3" aria-busy="true">
            <SkeletonBlock className="h-28" />
            <div className="flex flex-wrap gap-2">
              {[0, 1, 2].map((index) => (
                <SkeletonBlock key={`pill-skeleton-${index}`} className="h-6 w-24 rounded-full" />
              ))}
            </div>
          </div>
        ) : null}

        {!isLoading && hasError ? (
          <EmptyState
            variant="embedded"
            title={PANEL_COPY.emptySummaryTitle}
            message={PANEL_COPY.errorText}
            icon={<ShieldCheck />}
            action={
              <Button type="button" variant="link" onClick={onRetry}>
                {PANEL_COPY.retryAction}
              </Button>
            }
          />
        ) : null}

        {!isLoading && !hasError && !summary ? (
          <EmptyState
            variant="embedded"
            title={PANEL_COPY.emptySummaryTitle}
            message={PANEL_COPY.emptySourcesText}
            icon={<ShieldCheck />}
          />
        ) : null}

        {!isLoading && !hasError && summary ? (
          <div className="space-y-4">
            <Card variant="soft" density="compact">
              <CardContent>
                <p className="text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  Categoría base
                </p>
                <p className="mt-1 text-sm font-medium text-iwana-primary dark:text-white/90">
                  {summary.role ? getSystemBaseRoleLabel(summary.role) : PANEL_COPY.restricted}
                </p>
              </CardContent>
            </Card>

            <div className="space-y-2">
              <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                {PANEL_COPY.assignedTitle}
              </p>
              {summary.effectivePermissions.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {summary.effectivePermissions.map((permissionKey) => (
                    <Badge
                      key={permissionKey}
                      variant="neutral"
                      className="h-auto max-w-full whitespace-normal break-words py-0.5"
                    >
                      {resolvePermissionLabel(permissionKey, catalog)}
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {PANEL_COPY.emptySourcesText}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                {PANEL_COPY.sourcesTitle}
              </p>
              {hasSourcesSection ? (
                <>
                  {summary.recoveryPermissions.length > 0 ? (
                    <Card variant="soft" density="compact">
                      <CardContent>
                        <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                          {PANEL_COPY.recoveryTitle}
                        </p>
                        <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                          {summary.recoveryPermissions
                            .map((permissionKey) => resolvePermissionLabel(permissionKey, catalog))
                            .join(' · ')}
                        </p>
                      </CardContent>
                    </Card>
                  ) : null}

                  {(summary.profileSources ?? []).map((source) => {
                    const presentation = resolveProfileSourcePresentation(
                      source.profileId,
                      source.profileName,
                      availableProfiles,
                    );

                    return (
                      <Card key={source.profileId} variant="outline" density="compact">
                        <CardContent>
                          <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
                            {presentation.name}
                          </p>
                          <p className="mt-0.5 text-xs font-medium text-iwana-neutral-700 dark:text-iwana-neutral-400">
                            {presentation.label}
                          </p>
                          <p className="mt-1 text-sm text-iwana-neutral-800 dark:text-iwana-neutral-300">
                            {source.permissions.length > 0
                              ? source.permissions
                                  .map((permissionKey) =>
                                    resolvePermissionLabel(permissionKey, catalog),
                                  )
                                  .join(' · ')
                              : PANEL_COPY.perSourceEmptyText}
                          </p>
                        </CardContent>
                      </Card>
                    );
                  })}
                </>
              ) : (
                <p className="text-sm text-iwana-neutral-700 dark:text-iwana-neutral-400">
                  {summary.profileSources ? PANEL_COPY.emptySourcesText : PANEL_COPY.restricted}
                </p>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </details>
  );
}
