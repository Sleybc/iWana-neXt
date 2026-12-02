import { isAccessProfileEffectiveForUser, UserRole, type AccessPermissionKey } from '@iwana/shared';
import type { AccessProfileView } from '@/lib/api-client';

interface BuildCompanyRolePreviewInput {
  baseRole: UserRole | null | undefined;
  selectedProfileIds: string[];
  profiles: AccessProfileView[];
  compatibilityMatrix: Record<UserRole, AccessPermissionKey[]>;
}

interface CompanyRolePreviewResult {
  selectedProfiles: AccessProfileView[];
  permissionKeys: AccessPermissionKey[];
}

export function buildCompanyRolePreview({
  baseRole,
  selectedProfileIds,
  profiles,
  compatibilityMatrix,
}: BuildCompanyRolePreviewInput): CompanyRolePreviewResult {
  if (!baseRole) {
    return {
      selectedProfiles: [],
      permissionKeys: [],
    };
  }

  const selectedProfiles = profiles.filter(
    (profile) =>
      isAccessProfileEffectiveForUser({ profile, user: { role: baseRole } }) &&
      selectedProfileIds.includes(profile.id),
  );

  // Solo ADMIN tiene base de accesos (acceso completo); las demás categorías reciben
  // únicamente los de los perfiles marcados, plantilla estándar incluida, como en el API.
  const permissionKeys = [
    ...(baseRole === UserRole.ADMIN ? (compatibilityMatrix[baseRole] ?? []) : []),
    ...selectedProfiles.flatMap((profile) => profile.permissions),
  ].reduce<AccessPermissionKey[]>((accumulator, permissionKey) => {
    if (!accumulator.includes(permissionKey)) {
      accumulator.push(permissionKey);
    }

    return accumulator;
  }, []);

  return {
    selectedProfiles,
    permissionKeys,
  };
}
