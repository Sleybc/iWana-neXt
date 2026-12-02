'use client';

import Link from 'next/link';
import {
  isAccessProfileEffectiveForUser,
  type AccessPermissionKey,
  type UserRole,
} from '@iwana/shared';
import type { AccessPermissionsCatalog, AccessProfileView } from '@/lib/api-client';
import { getAccessProfileDisplayName } from '@/lib/system-vocabulary';
import { interactiveFocusClassName, PortalAlert } from '@/components/shared/portal-ui';
import { ACCESS_SETTINGS_COPY } from '@/components/settings/mod00-settings-labels';
import { SectionAccordion, cn } from '@iwana/ui';
import { buildCompanyRolePreview } from './company-role-preview';
import { findStandardTemplate } from './standard-template';

interface CompanyRolesAssignmentSectionProps {
  baseRole: UserRole | null | undefined;
  availableProfiles: AccessProfileView[];
  selectedProfileIds: string[];
  compatibilityMatrix: Record<UserRole, AccessPermissionKey[]>;
  catalog: AccessPermissionsCatalog | null;
  onToggleProfile: (profileId: string) => void;
  /**
   * `accordion` (default): bloque colapsable — útil en alta.
   * `flat`: lista directa sin acordeón anidado — preferible en side peek de edición.
   */
  layout?: 'accordion' | 'flat';
}

function formatPermissionFallback(permissionKey: string): string {
  const normalized = permissionKey.replace(/_/g, ' ').toLocaleLowerCase('es-CO');
  return normalized.charAt(0).toLocaleUpperCase('es-CO') + normalized.slice(1);
}

function resolvePermissionLabel(
  permissionKey: AccessPermissionKey,
  catalog: AccessPermissionsCatalog | null,
): string {
  return (
    catalog?.permissions.find((permission) => permission.permissionKey === permissionKey)
      ?.description ?? formatPermissionFallback(permissionKey)
  );
}

const PERMISSION_PREVIEW_LIMIT = 6;

function formatPermissionPreview(
  permissionKeys: AccessPermissionKey[],
  catalog: AccessPermissionsCatalog | null,
): string {
  if (permissionKeys.length === 0) {
    return 'No hay accesos finales calculados todavía.';
  }

  const labels = permissionKeys
    .slice(0, PERMISSION_PREVIEW_LIMIT)
    .map((permissionKey) => resolvePermissionLabel(permissionKey, catalog));
  const remaining = permissionKeys.length - labels.length;
  if (remaining > 0) {
    labels.push(`${remaining} más`);
  }
  return labels.join(' · ');
}

function ProfilesContent({
  assignableProfiles,
  selectedProfileIds,
  onToggleProfile,
  previewDescription,
  showSuggestedHelp,
  unmarkedTemplateName,
}: {
  assignableProfiles: AccessProfileView[];
  selectedProfileIds: string[];
  onToggleProfile: (profileId: string) => void;
  previewDescription: string;
  showSuggestedHelp: boolean;
  /** Nombre del acceso estándar de la categoría cuando está desmarcado; `null` si está marcado o no existe. */
  unmarkedTemplateName: string | null;
}) {
  return (
    <div className="space-y-3">
      {assignableProfiles.length > 0 ? (
        <div className="grid gap-2">
          {assignableProfiles.map((profile) => {
            const profileName = getAccessProfileDisplayName(profile);

            return (
              <label
                key={profile.id}
                className="flex items-start gap-3 rounded-xl border border-gray-200 bg-iwana-surface-soft/60 px-3 py-2.5 text-sm text-gray-700 dark:border-dark-border dark:bg-dark-surface-3 dark:text-gray-200"
              >
                <input
                  type="checkbox"
                  checked={selectedProfileIds.includes(profile.id)}
                  onChange={() => onToggleProfile(profile.id)}
                  className="mt-0.5 h-4 w-4 rounded border-gray-300 text-iwana-primary"
                  aria-label={profileName}
                />
                <span className="min-w-0">
                  <span className="block font-medium text-gray-900 dark:text-white">
                    {profileName}
                  </span>
                  {profile.description ? (
                    <span className="mt-0.5 block text-xs leading-5 text-gray-500 dark:text-gray-400">
                      {profile.description}
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
      ) : (
        <PortalAlert
          variant="info"
          title="Sin perfiles de acceso activos"
          description="No hay perfiles de acceso activos para asignar a esta persona."
        />
      )}

      {unmarkedTemplateName ? (
        <PortalAlert
          variant="warning"
          live="polite"
          title="Sin el acceso estándar"
          description={`«${unmarkedTemplateName}» no está marcado. Al guardar, esta persona quedará sin el acceso estándar de su tipo y solo tendrá los accesos de los perfiles que dejes marcados.`}
        />
      ) : null}

      {showSuggestedHelp ? (
        <p className="text-xs leading-5 text-gray-500 dark:text-gray-400">
          {ACCESS_SETTINGS_COPY.usersSuggestedHelpPrefix}
          <Link
            href={ACCESS_SETTINGS_COPY.accessSettingsPath}
            className={cn(
              'font-medium text-iwana-primary underline underline-offset-2 dark:text-iwana-primary-300',
              interactiveFocusClassName,
            )}
          >
            {ACCESS_SETTINGS_COPY.usersSuggestedHelpLinkLabel}
          </Link>
          {ACCESS_SETTINGS_COPY.usersSuggestedHelpSuffix}
        </p>
      ) : null}

      {assignableProfiles.length > 0 ? (
        <p className="text-xs leading-5 text-gray-500 dark:text-gray-400">
          <span className="font-medium text-gray-700 dark:text-gray-300">Accesos finales: </span>
          {previewDescription}
        </p>
      ) : null}
    </div>
  );
}

export function CompanyRolesAssignmentSection({
  baseRole,
  availableProfiles,
  selectedProfileIds,
  compatibilityMatrix,
  catalog,
  onToggleProfile,
  layout = 'accordion',
}: CompanyRolesAssignmentSectionProps) {
  if (!baseRole) {
    return (
      <PortalAlert
        variant="info"
        title="Selecciona una categoría base"
        description="Primero elige la categoría base para ver los perfiles de acceso que puedes asignar."
      />
    );
  }

  const assignableProfiles = availableProfiles.filter((profile) =>
    isAccessProfileEffectiveForUser({ profile, user: { role: baseRole } }),
  );

  const preview = buildCompanyRolePreview({
    baseRole,
    selectedProfileIds,
    profiles: assignableProfiles,
    compatibilityMatrix,
  });
  const previewDescription = formatPermissionPreview(preview.permissionKeys, catalog);
  const showSuggestedHelp = assignableProfiles.some(
    (profile) => profile.isSystem && selectedProfileIds.includes(profile.id),
  );

  const standardTemplate = findStandardTemplate(assignableProfiles, baseRole);
  const unmarkedTemplateName =
    standardTemplate && !selectedProfileIds.includes(standardTemplate.id)
      ? getAccessProfileDisplayName(standardTemplate)
      : null;

  const content = (
    <ProfilesContent
      assignableProfiles={assignableProfiles}
      selectedProfileIds={selectedProfileIds}
      onToggleProfile={onToggleProfile}
      previewDescription={previewDescription}
      showSuggestedHelp={showSuggestedHelp}
      unmarkedTemplateName={unmarkedTemplateName}
    />
  );

  if (layout === 'flat') {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium text-gray-800 dark:text-gray-100">Perfiles de acceso</p>
        {content}
      </div>
    );
  }

  return (
    <SectionAccordion
      variant="default"
      {...(assignableProfiles.length > 0 ? { defaultOpen: 'access-profiles' } : {})}
      items={[
        {
          id: 'access-profiles',
          label: 'Perfiles de acceso',
          description: 'Acceso operativo',
          children: content,
        },
      ]}
    />
  );
}
