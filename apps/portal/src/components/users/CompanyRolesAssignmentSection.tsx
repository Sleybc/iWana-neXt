'use client';

import Link from 'next/link';
import { isAccessProfileEffectiveForUser, UserRole, type AccessPermissionKey } from '@iwana/shared';
import type { AccessPermissionsCatalog, AccessProfileView } from '@/lib/api-client';
import { getAccessProfileDisplayName } from '@/lib/system-vocabulary';
import { ACCESS_SETTINGS_COPY } from '@/components/settings/mod00-settings-labels';
import { Alert, AlertDescription, AlertTitle, Button, SectionAccordion } from '@iwana/ui';
import { buildCompanyRolePreview } from './company-role-preview';
import { OptionCheckboxCard } from './OptionCheckboxCard';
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
          {assignableProfiles.map((profile) => (
            <OptionCheckboxCard
              key={profile.id}
              label={getAccessProfileDisplayName(profile)}
              description={profile.description}
              checked={selectedProfileIds.includes(profile.id)}
              onChange={() => onToggleProfile(profile.id)}
            />
          ))}
        </div>
      ) : (
        <Alert variant="primary">
          <AlertTitle>Sin perfiles de acceso activos</AlertTitle>
          <AlertDescription>
            No hay perfiles de acceso activos para asignar a esta persona.
          </AlertDescription>
        </Alert>
      )}

      {unmarkedTemplateName ? (
        <Alert variant="warning" live="polite">
          <AlertTitle>Sin el acceso estándar</AlertTitle>
          <AlertDescription>
            {`«${unmarkedTemplateName}» no está marcado. Al guardar, esta persona quedará sin el acceso estándar de su tipo y solo tendrá los accesos de los perfiles que dejes marcados.`}
          </AlertDescription>
        </Alert>
      ) : null}

      {showSuggestedHelp ? (
        <p className="text-xs leading-5 text-iwana-neutral-700 dark:text-iwana-neutral-400">
          {ACCESS_SETTINGS_COPY.usersSuggestedHelpPrefix}
          <Button asChild variant="link" inline>
            <Link href={ACCESS_SETTINGS_COPY.accessSettingsPath}>
              {ACCESS_SETTINGS_COPY.usersSuggestedHelpLinkLabel}
            </Link>
          </Button>
          {ACCESS_SETTINGS_COPY.usersSuggestedHelpSuffix}
        </p>
      ) : null}

      {assignableProfiles.length > 0 ? (
        <p className="text-xs leading-5 text-iwana-neutral-700 dark:text-iwana-neutral-400">
          <span className="font-medium text-iwana-neutral-800 dark:text-iwana-neutral-300">
            Accesos finales:{' '}
          </span>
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
      <Alert variant="primary">
        <AlertTitle>Selecciona una categoría base</AlertTitle>
        <AlertDescription>
          Primero elige la categoría base para ver los perfiles de acceso que puedes asignar.
        </AlertDescription>
      </Alert>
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

  // Administrador conserva acceso completo con o sin perfiles (como en el API): se avisa eso y
  // nunca que quedará sin el acceso estándar.
  const hasFullAccess = baseRole === UserRole.ADMIN;
  const standardTemplate = findStandardTemplate(assignableProfiles, baseRole);
  const unmarkedTemplateName =
    !hasFullAccess && standardTemplate && !selectedProfileIds.includes(standardTemplate.id)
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

  // Fuera del acordeón: no depende de que esté abierto.
  const fullAccessAlert = hasFullAccess ? (
    <Alert variant="warning" live="polite">
      <AlertTitle>Acceso completo</AlertTitle>
      <AlertDescription>
        Con la categoría Administrador, esta persona podrá ver y cambiar todo en la empresa, sin
        importar los perfiles que marques. Si no debe tener acceso completo, elige otra categoría.
      </AlertDescription>
    </Alert>
  ) : null;

  if (layout === 'flat') {
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium text-iwana-primary dark:text-white/90">
          Perfiles de acceso
        </p>
        {fullAccessAlert}
        {content}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {fullAccessAlert}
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
    </div>
  );
}
