import { AccessPermissionKey, UserRole } from '@iwana/shared';
import {
  CRM_SUBSCRIBERS_228_CATALOG,
  CRM_SUBSCRIBERS_228_TEMPLATE_KEYS,
} from '../../../../../packages/database/src/migrations/tenant/228_access_subscriber_keys_split';
import { ACCESS_OLA7_235_TEMPLATE_ADDED } from '../../../../../packages/database/src/migrations/tenant/235_access_governance_keys';
import {
  ADMIN_FULL_ACCESS_PERMISSIONS,
  CRM_SUBSCRIBERS_TEMPLATE_KEYS,
  MOD00_ACCESS_V2_CATALOG,
  MOD00_ACCESS_V2_DEPRECATED_KEYS,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
  PERSONAL_DATA_PERMISSION_PURPOSES,
} from './access-control.constants';

/**
 * Claves congeladas v1.1 de CRM Suscriptores (ADR-120 ola 1, B1): la constante y la migración
 * tenant 228 dicen lo mismo, como exige D7.2 (mismo commit, mismas listas).
 */
describe('Claves de CRM Suscriptores: constante = migración 228', () => {
  const templateKeys = (role: UserRole): string[] =>
    (
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((t) => t.baseRoleConstraint === role)
        ?.permissionKeys ?? []
    )
      .filter((key) => CRM_SUBSCRIBERS_228_CATALOG.some(([candidate]) => candidate === key))
      // La 235 añade `lookup` a AUDITOR para la búsqueda por documento de expedientes (D-8bis):
      // no es de la 228 ni de la lista de suscriptores.
      .filter(
        (key) => role === UserRole.ADMIN || !ACCESS_OLA7_235_TEMPLATE_ADDED[role]?.includes(key),
      )
      .sort();

  it('el catálogo, la descripción y la finalidad coinciden con la migración', () => {
    for (const [key, action, description, purpose] of CRM_SUBSCRIBERS_228_CATALOG) {
      const entry = MOD00_ACCESS_V2_CATALOG.find((candidate) => candidate.permissionKey === key);
      expect({ key, action: entry?.action, description: entry?.description }).toEqual({
        key,
        action,
        description,
      });
      expect(PERSONAL_DATA_PERMISSION_PURPOSES[key as AccessPermissionKey] ?? null).toBe(purpose);
    }
    expect(MOD00_ACCESS_V2_DEPRECATED_KEYS).toContain(AccessPermissionKey.CRM_SUBSCRIBERS_MANAGE);
    expect(
      MOD00_ACCESS_V2_CATALOG.some(
        (entry) => entry.permissionKey === AccessPermissionKey.CRM_SUBSCRIBERS_MANAGE,
      ),
    ).toBe(false);
  });

  it('cada plantilla recibe exactamente las claves de la 228', () => {
    for (const role of Object.keys(CRM_SUBSCRIBERS_TEMPLATE_KEYS) as Array<
      keyof typeof CRM_SUBSCRIBERS_TEMPLATE_KEYS
    >) {
      expect(templateKeys(role as UserRole)).toEqual(
        [...(CRM_SUBSCRIBERS_228_TEMPLATE_KEYS[role] ?? [])].sort(),
      );
    }
    expect(templateKeys(UserRole.ADMIN)).toEqual(
      CRM_SUBSCRIBERS_228_CATALOG.map(([key]) => key).sort(),
    );
  });

  it('P-1 y P-2: CONTRACTOR y HR sin claves; el técnico solo con alcance «asignados» en ficha y notas', () => {
    expect(templateKeys(UserRole.CONTRACTOR)).toEqual([]);
    expect(templateKeys(UserRole.HR)).toEqual([]);
    const technician = templateKeys(UserRole.TECHNICIAN);
    expect(technician).toContain(AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED);
    expect(technician).not.toContain(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
    expect(technician).not.toContain(AccessPermissionKey.CRM_SUBSCRIBERS_NOTES_READ);
  });

  it('el correo del listado solo lo recibe ADMIN, por su acceso completo (v1.1)', () => {
    const email = AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST;
    expect(ADMIN_FULL_ACCESS_PERMISSIONS).toContain(email);
    for (const role of Object.keys(CRM_SUBSCRIBERS_TEMPLATE_KEYS) as UserRole[]) {
      expect(templateKeys(role)).not.toContain(email);
    }
  });
});

describe('Descripción visible de las claves de lectura con datos personales (SEC-05, SR-14)', () => {
  const K = AccessPermissionKey;
  const description = (key: AccessPermissionKey): string =>
    MOD00_ACCESS_V2_CATALOG.find((entry) => entry.permissionKey === key)?.description ?? '';

  it('list declara el municipio, el alias y los últimos 4 dígitos del documento de la búsqueda global', () => {
    expect(description(K.CRM_SUBSCRIBERS_LIST)).toMatch(/municipio/u);
    expect(description(K.CRM_SUBSCRIBERS_LIST)).toMatch(/alias/u);
    expect(description(K.CRM_SUBSCRIBERS_LIST)).toMatch(/búsqueda global, los últimos 4 dígitos/u);
  });

  it.each([
    K.CRM_SUBSCRIBERS_LIST,
    K.CRM_SUBSCRIBERS_READ,
    K.CRM_SUBSCRIBERS_READ_ASSIGNED,
    K.CRM_SUBSCRIBERS_CONTACT_READ,
    K.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED,
    K.CRM_SUBSCRIBERS_CONTACT_LIST,
    K.CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST,
    K.CRM_SUBSCRIBERS_ADDRESS_READ,
    K.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED,
    K.CRM_SUBSCRIBERS_ADDRESS_LIST,
    K.CRM_SUBSCRIBERS_DOCUMENT_LIST,
    K.CRM_SUBSCRIBERS_PERSONAL_READ,
  ])('%s avisa que OT, tickets, contratos y oportunidades aún no se rigen por la clave', (key) => {
    expect(PERSONAL_DATA_PERMISSION_PURPOSES[key]).toBeDefined();
    expect(description(key)).toMatch(
      /Aún no limita lo que muestran órdenes de trabajo, tickets, contratos y oportunidades\.$/u,
    );
    // La columna admite 240 caracteres.
    expect(description(key).length).toBeLessThanOrEqual(240);
  });
});
