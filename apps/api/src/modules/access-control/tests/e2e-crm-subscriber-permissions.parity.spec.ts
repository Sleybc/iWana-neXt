import {
  CRM_SUBSCRIBER_KEYS,
  crmSubscriberReadKeys,
  type CrmSubscriberRole,
} from '../../../../../../e2e/tests/helpers/crm-subscriber-permissions';
import {
  ADMIN_FULL_ACCESS_PERMISSIONS,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
} from '../access-control.constants';

/**
 * Paridad del helper de los mocks E2E con las plantillas (ADR-120 ola 1): los mocks de
 * `effectivePermissions` de `e2e/tests` leen `crm-subscriber-permissions.ts`; si una plantilla
 * cambia y el helper no, esta prueba falla en lugar de dejar un mock con acceso distinto al real.
 */

/**
 * Claves que el helper espeja: las de CRM Suscriptores, la agenda de ciclos y las de oportunidades,
 * contratos y cotizaciones (ola 5; el aviso de firma pendiente no). `document.read` es la excepción documentada del helper: los mocks anteriores no la
 * traían y el documento sigue enmascarado.
 */
const NOT_MIRRORED = new Set<string>(['crm.subscribers.document.read']);
const isMirrored = (key: string): boolean =>
  !NOT_MIRRORED.has(key) &&
  (key.startsWith('crm.subscribers.') ||
    key === 'crm.billing_cycles.read' ||
    /^crm\.(expedientes|contracts|quotes)\./u.test(key)) &&
  !key.startsWith('crm.contracts.pending_signature.');

/** Escritura por la acción de la clave, sin consultar el helper. */
const isWriteKey = (key: string): boolean =>
  /\.(create|delete|manage|annotate|override|retry_conversion|transition|close_exception|revoke|check|sign|accept)$/u.test(
    key,
  );

const mirrored = (keys: readonly string[]): string[] => keys.filter(isMirrored).sort();

const CATEGORIES = ['SUPPORT', 'SALES', 'ACCOUNTANT', 'AUDITOR'] as const;

function templateKeys(role: CrmSubscriberRole): string[] {
  const template = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
    (item) => String(item.baseRoleConstraint) === role,
  );
  if (!template) throw new Error(`Sin plantilla para ${role}`);
  return template.permissionKeys;
}

describe('Helper E2E de claves de CRM Suscriptores frente a las plantillas', () => {
  it.each(CATEGORIES)('%s: el helper trae exactamente las claves de su plantilla', (role) => {
    expect([...CRM_SUBSCRIBER_KEYS[role]].sort()).toEqual(mirrored(templateKeys(role)));
  });

  it('ADMIN: el helper trae todo el acceso completo de CRM Suscriptores', () => {
    expect([...CRM_SUBSCRIBER_KEYS.ADMIN].sort()).toEqual(mirrored(ADMIN_FULL_ACCESS_PERMISSIONS));
  });

  it('el helper no repite claves y solo trae categorías con plantilla', () => {
    expect(Object.keys(CRM_SUBSCRIBER_KEYS).sort()).toEqual(['ADMIN', ...CATEGORIES].sort());
    for (const keys of Object.values(CRM_SUBSCRIBER_KEYS)) {
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it.each(['ADMIN', ...CATEGORIES] as const)(
    '%s: las claves de lectura son exactamente las que no escriben',
    (role) => {
      const all = CRM_SUBSCRIBER_KEYS[role];
      expect(crmSubscriberReadKeys(role).sort()).toEqual(
        all.filter((key) => !isWriteKey(key)).sort(),
      );
    },
  );
});
