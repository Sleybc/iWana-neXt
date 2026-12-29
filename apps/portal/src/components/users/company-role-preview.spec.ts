import { AccessPermissionKey, UserRole } from '@iwana/shared';
import type { AccessProfileView } from '@/lib/api-client';
import { buildCompanyRolePreview } from './company-role-preview';

describe('buildCompanyRolePreview', () => {
  it('should combine only the selected company roles for a non-admin category', () => {
    const result = buildCompanyRolePreview({
      baseRole: UserRole.TECHNICIAN,
      selectedProfileIds: ['template-tech'],
      profiles: [
        {
          id: 'template-tech',
          name: 'Técnico de campo',
          description: 'Plantilla base de campo',
          baseRoleConstraint: UserRole.TECHNICIAN,
          purpose: null,
          standardTemplateRole: UserRole.TECHNICIAN,
          scopeSiteId: null,
          isSystem: true,
          isActive: true,
          permissions: [
            AccessPermissionKey.WFM_SCHEDULE_READ,
            AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
          ],
          createdAt: '2026-05-25T00:00:00.000Z',
          updatedAt: '2026-05-25T00:00:00.000Z',
        },
        {
          id: 'profile-noc',
          name: 'Monitoreo operativo',
          description: 'Otra categoría base',
          baseRoleConstraint: UserRole.NOC,
          purpose: null,
          standardTemplateRole: UserRole.NOC,
          scopeSiteId: null,
          isSystem: true,
          isActive: true,
          permissions: [AccessPermissionKey.SETTINGS_READ],
          createdAt: '2026-05-25T00:00:00.000Z',
          updatedAt: '2026-05-25T00:00:00.000Z',
        },
      ],
      compatibilityMatrix: {
        [UserRole.ADMIN]: [],
        [UserRole.NOC]: [],
        [UserRole.SUPPORT]: [],
        [UserRole.SALES]: [],
        [UserRole.TECHNICIAN]: [AccessPermissionKey.SETTINGS_READ],
        [UserRole.ACCOUNTANT]: [],
        [UserRole.HR]: [],
        [UserRole.SUBSCRIBER]: [],
        [UserRole.CONTRACTOR]: [],
        [UserRole.PARTNER]: [],
        [UserRole.AUDITOR]: [],
        [UserRole.INVESTOR]: [],
        [UserRole.WAREHOUSE]: [],
      },
    });

    expect(result.selectedProfiles).toHaveLength(1);
    expect(result.selectedProfiles[0]?.id).toBe('template-tech');
    // La matriz de TECHNICIAN (SETTINGS_READ) no se suma: no hay base fuera de ADMIN.
    expect(result.permissionKeys).toEqual([
      AccessPermissionKey.WFM_SCHEDULE_READ,
      AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE,
    ]);
  });

  it('con la plantilla estándar desmarcada la vista previa no muestra sus accesos', () => {
    const template: AccessProfileView = {
      id: 'tpl-tech',
      name: 'Técnico de campo',
      description: null,
      baseRoleConstraint: UserRole.TECHNICIAN,
      purpose: null,
      standardTemplateRole: UserRole.TECHNICIAN,
      scopeSiteId: null,
      isSystem: true,
      isActive: true,
      permissions: [AccessPermissionKey.WFM_SCHEDULE_READ],
      createdAt: '2026-05-25T00:00:00.000Z',
      updatedAt: '2026-05-25T00:00:00.000Z',
    };
    const compatibilityMatrix = Object.fromEntries(
      Object.values(UserRole).map((role) => [role, [AccessPermissionKey.SETTINGS_READ]]),
    ) as Record<UserRole, AccessPermissionKey[]>;

    const result = buildCompanyRolePreview({
      baseRole: UserRole.TECHNICIAN,
      selectedProfileIds: [],
      profiles: [template],
      compatibilityMatrix,
    });

    expect(result.selectedProfiles).toEqual([]);
    expect(result.permissionKeys).toEqual([]);
  });

  it('ADMIN conserva su acceso completo como base', () => {
    const compatibilityMatrix = Object.fromEntries(
      Object.values(UserRole).map((role) => [role, [] as AccessPermissionKey[]]),
    ) as Record<UserRole, AccessPermissionKey[]>;
    compatibilityMatrix[UserRole.ADMIN] = [AccessPermissionKey.SETTINGS_READ];

    const result = buildCompanyRolePreview({
      baseRole: UserRole.ADMIN,
      selectedProfileIds: [],
      profiles: [],
      compatibilityMatrix,
    });

    expect(result.permissionKeys).toEqual([AccessPermissionKey.SETTINGS_READ]);
  });

  it('RF-ACC-22: cuenta los accesos de un rol de empresa de otra categoría base, sin categoría o inactivo no', () => {
    const buildProfile = (
      id: string,
      overrides: Partial<AccessProfileView>,
    ): AccessProfileView => ({
      id,
      name: id,
      description: null,
      baseRoleConstraint: UserRole.NOC,
      purpose: null,
      standardTemplateRole: null,
      scopeSiteId: null,
      isSystem: false,
      isActive: true,
      permissions: [],
      createdAt: '2026-05-25T00:00:00.000Z',
      updatedAt: '2026-05-25T00:00:00.000Z',
      ...overrides,
    });
    const compatibilityMatrix = Object.fromEntries(
      Object.values(UserRole).map((role) => [role, [] as AccessPermissionKey[]]),
    ) as Record<UserRole, AccessPermissionKey[]>;

    const result = buildCompanyRolePreview({
      baseRole: UserRole.TECHNICIAN,
      selectedProfileIds: ['otra', 'libre', 'inactivo'],
      profiles: [
        buildProfile('otra', { permissions: [AccessPermissionKey.SETTINGS_READ] }),
        buildProfile('libre', {
          baseRoleConstraint: null,
          permissions: [AccessPermissionKey.WFM_SCHEDULE_READ],
        }),
        buildProfile('inactivo', {
          isActive: false,
          permissions: [AccessPermissionKey.WFM_WORK_ORDERS_EXECUTE],
        }),
      ],
      compatibilityMatrix,
    });

    expect(result.selectedProfiles.map((profile) => profile.id)).toEqual(['otra', 'libre']);
    expect(result.permissionKeys).toEqual([
      AccessPermissionKey.SETTINGS_READ,
      AccessPermissionKey.WFM_SCHEDULE_READ,
    ]);
  });
});
