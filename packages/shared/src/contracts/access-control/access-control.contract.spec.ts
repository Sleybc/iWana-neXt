import { AccessPermissionAvailability } from '../../enums/access-control/access-permission-availability.enum';
import { AccessPermissionKey } from '../../enums/access-control/access-permission-key.enum';
import { PlatformRole } from '../../enums/platform-role.enum';
import { UserRole } from '../../enums/user-role.enum';
import {
  ACCESS_CONTROL_CONTRACT_VERSION,
  ACCESS_CONTROL_ERROR_CODES,
  ADMIN_ONLY_PERMISSION_KEYS,
  COMPANY_WIDE_ONLY_PERMISSION_KEYS,
  accessPermissionAvailabilitySchema,
  accessProfileViewSchema,
  accessProfileRequiresPurpose,
  createAccessProfileRequestSchema,
  isAccessProfileEffectiveForUser,
  isAdminOnlyPermissionKey,
  isCompanyWideOnlyPermissionKey,
  isInternalUserRole,
  updateAccessProfileRequestSchema,
} from './access-control.contract';

const PURPOSE = 'Atender solicitudes de clientes asignados';
const activeProfile = { isActive: true, deletedAt: null };
const currentAssignment = { isActive: true, validFrom: '2026-11-01', validTo: null };

describe('contrato v1.0 de autoridad por permiso', () => {
  it('publica la versión congelada y los códigos de error nuevos', () => {
    expect(ACCESS_CONTROL_CONTRACT_VERSION).toBe('1.6');
    expect(Object.values(ACCESS_CONTROL_ERROR_CODES).sort()).toEqual([
      'ACCESS_PERMISSION_ADMIN_ONLY',
      'ACCESS_PERMISSION_COMPANY_WIDE_ONLY',
      'ACCESS_PROFILE_PURPOSE_REQUIRED',
      'USER_GOVERNANCE_FIELD_FORBIDDEN',
      'USER_ROLE_ADMIN_WRITE_FORBIDDEN',
    ]);
  });

  it('las claves solo de empresa son wfm.dispatch.read y wfm.dispatch.manage (B-13/F-22)', () => {
    expect([...COMPANY_WIDE_ONLY_PERMISSION_KEYS].sort()).toEqual([
      'wfm.dispatch.manage',
      'wfm.dispatch.read',
    ]);
    expect(isCompanyWideOnlyPermissionKey(AccessPermissionKey.WFM_DISPATCH_READ)).toBe(true);
    expect(isCompanyWideOnlyPermissionKey(AccessPermissionKey.WFM_VISIT_REQUESTS_READ)).toBe(false);
  });

  it('la disponibilidad admite ASSIGNABLE, RESERVED y ADMIN_ONLY', () => {
    expect(Object.values(AccessPermissionAvailability).sort()).toEqual([
      'ADMIN_ONLY',
      'ASSIGNABLE',
      'RESERVED',
    ]);
    expect(accessPermissionAvailabilitySchema.safeParse('ADMIN_ONLY').success).toBe(true);
    expect(accessPermissionAvailabilitySchema.safeParse('OTRA').success).toBe(false);
  });

  it('las claves ADMIN_ONLY son exactamente las siete de gobierno (v1.2: la importación de clientes es asignable; v1.3: ajustes de la empresa)', () => {
    expect([...ADMIN_ONLY_PERMISSION_KEYS].sort()).toEqual([
      'access.assignments.manage',
      'access.profiles.manage',
      'migration.uisp_connection.manage',
      'migration.users.import.manage',
      'organization.assignments.manage',
      'tenant.settings.manage',
      'users.manage',
    ]);
    expect(isAdminOnlyPermissionKey(AccessPermissionKey.USERS_MANAGE)).toBe(true);
    expect(isAdminOnlyPermissionKey(AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE)).toBe(
      false,
    );
    expect(isAdminOnlyPermissionKey(AccessPermissionKey.USERS_READ)).toBe(false);
    expect(isAdminOnlyPermissionKey(AccessPermissionKey.ACCESS_PROFILES_READ)).toBe(false);
  });

  it('son internas las categorías de tenant salvo las externas, y nunca un rol de plataforma', () => {
    expect(isInternalUserRole(UserRole.TECHNICIAN)).toBe(true);
    expect(isInternalUserRole(UserRole.CONTRACTOR)).toBe(true);
    expect(isInternalUserRole(UserRole.ADMIN)).toBe(true);
    for (const role of [UserRole.SUBSCRIBER, UserRole.PARTNER, UserRole.INVESTOR]) {
      expect(isInternalUserRole(role)).toBe(false);
    }
    expect(isInternalUserRole(PlatformRole.SYSTEM_ADMIN)).toBe(false);
    expect(isInternalUserRole('DESCONOCIDO')).toBe(false);
  });
});

describe('isAccessProfileEffectiveForUser', () => {
  const asOf = '2026-12-01';

  it('cuenta un perfil activo y vigente para un usuario interno, sin mirar su categoría', () => {
    expect(
      isAccessProfileEffectiveForUser({
        profile: activeProfile,
        user: { role: UserRole.TECHNICIAN },
        assignment: currentAssignment,
        asOf,
      }),
    ).toBe(true);
  });

  it('no cuenta para SUBSCRIBER, PARTNER ni INVESTOR', () => {
    for (const role of [UserRole.SUBSCRIBER, UserRole.PARTNER, UserRole.INVESTOR]) {
      expect(
        isAccessProfileEffectiveForUser({
          profile: activeProfile,
          user: { role },
          assignment: currentAssignment,
          asOf,
        }),
      ).toBe(false);
    }
  });

  it('no cuenta si el perfil está inactivo o borrado', () => {
    const user = { role: UserRole.SUPPORT };
    expect(isAccessProfileEffectiveForUser({ profile: { isActive: false }, user, asOf })).toBe(
      false,
    );
    expect(
      isAccessProfileEffectiveForUser({
        profile: { isActive: true, deletedAt: '2026-11-30T10:00:00Z' },
        user,
        asOf,
      }),
    ).toBe(false);
  });

  it('respeta la asignación: inactiva, futura o vencida no cuenta; los bordes sí', () => {
    const check = (assignment: {
      isActive: boolean;
      validFrom: string | Date;
      validTo: string | Date | null;
    }) =>
      isAccessProfileEffectiveForUser({
        profile: activeProfile,
        user: { role: UserRole.NOC },
        assignment,
        asOf,
      });

    expect(check({ ...currentAssignment, isActive: false })).toBe(false);
    expect(check({ isActive: true, validFrom: '2026-12-02', validTo: null })).toBe(false);
    expect(check({ isActive: true, validFrom: '2026-01-01', validTo: '2026-11-30' })).toBe(false);
    expect(check({ isActive: true, validFrom: asOf, validTo: asOf })).toBe(true);
    expect(
      check({ isActive: true, validFrom: new Date('2026-11-01T00:00:00Z'), validTo: null }),
    ).toBe(true);
  });

  it('un asOf instantáneo se evalúa con la fecha civil de Bogotá (B8-4)', () => {
    const assignment = { isActive: true, validFrom: '2026-12-02', validTo: null };
    // 03:30 UTC del 2 es todavía el 1 en Bogotá: la asignación aún no está vigente.
    expect(
      isAccessProfileEffectiveForUser({
        profile: activeProfile,
        user: { role: UserRole.NOC },
        assignment,
        asOf: new Date('2026-12-02T03:30:00Z'),
      }),
    ).toBe(false);
    expect(
      isAccessProfileEffectiveForUser({
        profile: activeProfile,
        user: { role: UserRole.NOC },
        assignment,
        asOf: new Date('2026-12-02T06:00:00Z'),
      }),
    ).toBe(true);
  });

  it('sin asignación evalúa solo perfil y usuario (vista previa del portal)', () => {
    expect(
      isAccessProfileEffectiveForUser({ profile: activeProfile, user: { role: UserRole.HR } }),
    ).toBe(true);
  });
});

describe('esquemas de rol de empresa', () => {
  it('acepta un rol de empresa sin categoría y con finalidad', () => {
    const parsed = createAccessProfileRequestSchema.parse({
      name: '  Consulta de suscriptores ',
      permissionKeys: [AccessPermissionKey.CRM_SUBSCRIBERS_READ],
      purpose: `  ${PURPOSE}  `,
    });
    expect(parsed.name).toBe('Consulta de suscriptores');
    expect(parsed.purpose).toBe(PURPOSE);
    expect(parsed.baseRoleConstraint).toBeUndefined();
  });

  it('la finalidad tiene entre 20 y 500 caracteres', () => {
    const base = { name: 'Rol' };
    expect(createAccessProfileRequestSchema.safeParse({ ...base, purpose: 'corta' }).success).toBe(
      false,
    );
    expect(
      createAccessProfileRequestSchema.safeParse({ ...base, purpose: 'x'.repeat(501) }).success,
    ).toBe(false);
    expect(
      createAccessProfileRequestSchema.safeParse({ ...base, purpose: 'x'.repeat(500) }).success,
    ).toBe(true);
    expect(createAccessProfileRequestSchema.safeParse({ ...base, purpose: null }).success).toBe(
      true,
    );
  });

  it('rechaza permisos duplicados, claves desconocidas y campos fuera del contrato', () => {
    const key = AccessPermissionKey.CRM_SUBSCRIBERS_READ;
    expect(
      createAccessProfileRequestSchema.safeParse({ name: 'Rol', permissionKeys: [key, key] })
        .success,
    ).toBe(false);
    expect(
      createAccessProfileRequestSchema.safeParse({ name: 'Rol', permissionKeys: ['no.existe'] })
        .success,
    ).toBe(false);
    expect(
      createAccessProfileRequestSchema.safeParse({ name: 'Rol', isSystem: true }).success,
    ).toBe(false);
  });

  it('la edición es parcial y admite activar o desactivar', () => {
    expect(updateAccessProfileRequestSchema.parse({ isActive: false })).toEqual({
      isActive: false,
    });
    expect(updateAccessProfileRequestSchema.safeParse({ baseRoleConstraint: null }).success).toBe(
      true,
    );
  });

  it.each([
    ['vacía', {}],
    ['solo con expected', { expected: { name: 'Rol' } }],
    ['con permisos, que van por su propia ruta', { name: 'Rol', permissionKeys: [] }],
  ])('la edición rechaza un cuerpo %s', (_case, body) => {
    expect(updateAccessProfileRequestSchema.safeParse(body).success).toBe(false);
  });

  it('exige finalidad solo si alguna clave del rol tiene dato personal', () => {
    const catalog = [
      { permissionKey: AccessPermissionKey.CRM_SUBSCRIBERS_READ, personalData: true },
      { permissionKey: AccessPermissionKey.SETTINGS_READ, personalData: false },
    ];
    expect(accessProfileRequiresPurpose([AccessPermissionKey.SETTINGS_READ], catalog)).toBe(false);
    expect(
      accessProfileRequiresPurpose(
        [AccessPermissionKey.SETTINGS_READ, AccessPermissionKey.CRM_SUBSCRIBERS_READ],
        catalog,
      ),
    ).toBe(true);
    expect(accessProfileRequiresPurpose([], catalog)).toBe(false);
  });
});

describe('vista del rol de empresa (v1.1)', () => {
  const view = {
    id: '6b6f3df2-c329-41fa-8d21-e4408787f565',
    name: 'Acceso estándar Técnico',
    description: null,
    baseRoleConstraint: UserRole.TECHNICIAN,
    purpose: 'Ejecutar el trabajo de campo en el domicilio de los clientes.',
    standardTemplateRole: UserRole.TECHNICIAN,
    scopeSiteId: null,
    isSystem: true,
    isActive: true,
    permissions: [AccessPermissionKey.SETTINGS_READ],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  it('expone standardTemplateRole, nulo si el perfil no es plantilla estándar', () => {
    expect(accessProfileViewSchema.parse(view).standardTemplateRole).toBe(UserRole.TECHNICIAN);
    expect(accessProfileViewSchema.safeParse({ ...view, standardTemplateRole: null }).success).toBe(
      true,
    );
    const { standardTemplateRole: _omitted, ...withoutKey } = view;
    expect(accessProfileViewSchema.safeParse(withoutKey).success).toBe(false);
  });

  it('es de solo lectura: el alta y la edición la rechazan', () => {
    expect(
      createAccessProfileRequestSchema.safeParse({
        name: 'Rol',
        standardTemplateRole: UserRole.TECHNICIAN,
      }).success,
    ).toBe(false);
    expect(
      updateAccessProfileRequestSchema.safeParse({ standardTemplateRole: UserRole.TECHNICIAN })
        .success,
    ).toBe(false);
  });
});
