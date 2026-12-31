import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ADMIN_ONLY_PERMISSION_KEYS,
  AccessPermissionAvailability,
  AccessPermissionCatalogVersion,
  AccessPermissionKey,
  UserRole,
} from '@iwana/shared';
import {
  ADMIN_FULL_ACCESS_PERMISSIONS,
  CRM_SUBSCRIBERS_TEMPLATE_KEYS,
  MOD00_ACCESS_V1_CATALOG,
  MOD00_ACCESS_V2_CATALOG,
  MOD00_ACCESS_V2_DEPRECATED_KEYS,
  MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES,
  PERSONAL_DATA_PERMISSION_PURPOSES,
  ROLE_ASSIGNABLE_PERMISSION_MATRIX,
  ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2,
  SUSPENDABLE_PERMISSION_KEYS,
  SUSPENSION_CEILINGS,
} from './access-control.constants';
import { CRM_SUBSCRIBERS_228_CATALOG } from '../../../../../packages/database/src/migrations/tenant/228_access_subscriber_keys_split';
import {
  OLA2_230_CATALOG,
  OLA2_230_CEILINGS,
  OLA2_230_TEMPLATE_KEYS,
} from '../../../../../packages/database/src/migrations/tenant/230_access_ola2_keys_suspensions';
import { INVENTORY_COSTS_249_CEILINGS } from '../../../../../packages/database/src/migrations/tenant/249_seed_inventory_costs_permission';
import {
  MOBILE_UNITS_255_CATALOG,
  MOBILE_UNITS_255_CEILINGS,
  MOBILE_UNITS_255_TEMPLATE_ADDED,
} from '../../../../../packages/database/src/migrations/tenant/255_mobile_units';
import { OLA3_231_CEILINGS } from '../../../../../packages/database/src/migrations/tenant/231_access_inventory_billing_org_keys';
import {
  ACCESS_OLA4_232_CATALOG,
  OLA4_232_CEILINGS,
} from '../../../../../packages/database/src/migrations/tenant/232_access_tasks_assurance_keys';
import {
  ACCESS_OLA5_233_CATALOG,
  OLA5_233_CEILINGS,
} from '../../../../../packages/database/src/migrations/tenant/233_access_crm_keys';
import {
  ACCESS_OLA6_234_CATALOG,
  ACCESS_OLA6_234_TEMPLATE_ADDED,
  ACCESS_OLA6_234_TEMPLATE_REMOVED,
  OLA6_234_CEILINGS,
} from '../../../../../packages/database/src/migrations/tenant/234_access_commercial_keys';
import {
  ACCESS_OLA7_235_CATALOG,
  ACCESS_OLA7_235_TEMPLATE_ADDED,
  ACCESS_OLA7_235_TEMPLATE_REMOVED,
  OLA7_235_CEILINGS,
} from '../../../../../packages/database/src/migrations/tenant/235_access_governance_keys';
import {
  ACCESS_OLA8_236_CATALOG,
  ACCESS_OLA8_236_REDEFINED_PREVIOUS,
  ACCESS_OLA8_236_TEMPLATE_ADDED,
  OLA8_236_CEILINGS,
} from '../../../../../packages/database/src/migrations/tenant/236_access_wfm_search_keys';
import {
  WAREHOUSE_253_CEILINGS,
  WAREHOUSE_253_TEMPLATE,
} from '../../../../../packages/database/src/migrations/tenant/253_add_warehouse_user_role';

const MODULES_ROOT = join(__dirname, '..');

/** Las plantillas de las olas de ADR-120; «Compras y almacén» es posterior (migración 253). */
const ADR120_TEMPLATES = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.filter(
  (template) => template.baseRoleConstraint !== UserRole.WAREHOUSE,
);

describe('matriz de permisos de Facturación de HLD §7', () => {
  const readPermissions = [
    AccessPermissionKey.BILLING_INVOICES_READ,
    AccessPermissionKey.BILLING_PAYMENTS_READ,
  ];
  const expected: Partial<Record<UserRole, AccessPermissionKey[]>> = {
    [UserRole.ADMIN]: [
      ...readPermissions,
      AccessPermissionKey.BILLING_INVOICES_MANAGE,
      AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
      AccessPermissionKey.BILLING_POLICY_MANAGE,
      AccessPermissionKey.BILLING_COURTESIES_MANAGE,
      AccessPermissionKey.BILLING_DASHBOARD_READ,
    ],
    [UserRole.ACCOUNTANT]: [
      ...readPermissions,
      AccessPermissionKey.BILLING_INVOICES_MANAGE,
      AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
      AccessPermissionKey.BILLING_COURTESIES_MANAGE,
      AccessPermissionKey.BILLING_DASHBOARD_READ,
    ],
    [UserRole.SUPPORT]: readPermissions,
    [UserRole.SALES]: [...readPermissions, AccessPermissionKey.BILLING_DASHBOARD_READ],
    [UserRole.AUDITOR]: readPermissions,
  };

  // Las cortesías (spec MOD14 2026-11-12 D5) solo existen en el catálogo V2, como la importación.
  const onlyV2 = new Set<AccessPermissionKey>([
    AccessPermissionKey.BILLING_COURTESIES_MANAGE,
    AccessPermissionKey.BILLING_DASHBOARD_READ,
  ]);

  function expectBillingPermissions(
    matrix: Record<UserRole, AccessPermissionKey[]>,
    version: 'V1' | 'V2' = 'V2',
  ): void {
    for (const role of Object.values(UserRole)) {
      const actual = matrix[role].filter((key) => key.startsWith('billing.')).sort();
      expect({ role, permissions: actual }).toEqual({
        role,
        permissions: [...(expected[role] ?? [])]
          .filter((key) => version === 'V2' || !onlyV2.has(key))
          .sort(),
      });
    }
  }

  describe.each([
    ['V1', ROLE_ASSIGNABLE_PERMISSION_MATRIX],
    ['V2', ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2],
  ] as const)('%s', (version, matrix) => {
    it('asigna exactamente los permisos de Facturación previstos para cada rol', () => {
      expectBillingPermissions(matrix, version);
    });

    it('detecta si una copia de la matriz concede registrar pagos a Soporte', () => {
      const modifiedMatrix = {
        ...matrix,
        [UserRole.SUPPORT]: [
          ...matrix[UserRole.SUPPORT],
          AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
        ],
      };

      expect(() => expectBillingPermissions(modifiedMatrix, version)).toThrow(
        AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
      );
    });
  });
});

interface HandlerContract {
  file: string;
  roles: UserRole[];
  permissions: AccessPermissionKey[];
}

function listControllerFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      return listControllerFiles(fullPath);
    }
    return entry.name.endsWith('.controller.ts') ? [fullPath] : [];
  });
}

function resolvePermissionKey(member: string): AccessPermissionKey {
  const value = AccessPermissionKey[member as keyof typeof AccessPermissionKey];
  if (!value) {
    throw new Error(`AccessPermissionKey.${member} no existe en el enum`);
  }
  return value;
}

function resolveUserRole(member: string): UserRole | undefined {
  return UserRole[member as keyof typeof UserRole];
}

function extractEnumMembers(inner: string, enumName: string): string[] {
  return [...inner.matchAll(new RegExp(`${enumName}\\.([A-Z0-9_]+)`, 'g'))].map(
    (match) => match[1] ?? '',
  );
}

function extractHandlerContracts(file: string, source: string): HandlerContract[] {
  const contracts: HandlerContract[] = [];
  const permissionRegex = /@(?:Permissions|ReadScopePermissions)\(([\s\S]*?)\)/g;

  for (const match of source.matchAll(permissionRegex)) {
    const inner = match[1] ?? '';
    const permissions = extractEnumMembers(inner, 'AccessPermissionKey').map(resolvePermissionKey);
    const prefix = source.slice(0, match.index ?? 0);
    const rolesMatches = [...prefix.matchAll(/@Roles\(([\s\S]*?)\)/g)];
    // Find the closest @Roles before this @Permissions within the same handler block (between previous @Permissions or start)
    // For handler isolation we look backwards until the previous method decorator @Get/@Post/@Patch/@Delete etc.
    const lastHandlerStart = Math.max(
      prefix.lastIndexOf('@Get('),
      prefix.lastIndexOf('@Post('),
      prefix.lastIndexOf('@Patch('),
      prefix.lastIndexOf('@Delete('),
      prefix.lastIndexOf('@Put('),
    );
    const relevantRoles = rolesMatches.filter((rm) => (rm.index ?? 0) > lastHandlerStart);
    // Los decoradores del mismo handler no tienen un orden semántico obligatorio.
    const following = source.slice((match.index ?? 0) + match[0].length);
    const nextHandlerStart = following.search(/@(?:Get|Post|Patch|Delete|Put)\(/);
    const remainingHandler =
      nextHandlerStart < 0 ? following : following.slice(0, nextHandlerStart);
    const rolesMatch = relevantRoles.at(-1) ?? remainingHandler.match(/@Roles\(([\s\S]*?)\)/);
    // Ola 6: ningún handler con @Permissions usa ya constantes de roles con spread.
    const roles: UserRole[] = rolesMatch
      ? extractEnumMembers(rolesMatch[1] ?? '', 'UserRole')
          .map(resolveUserRole)
          .filter((role): role is UserRole => role !== undefined)
      : [];

    contracts.push({ file, roles, permissions });
  }

  return contracts;
}

describe('invariante catálogo MOD00_ACCESS_V1 vs @Permissions()', () => {
  const v1Keys = new Set(MOD00_ACCESS_V1_CATALOG.map((entry) => entry.permissionKey));
  const v2Keys = new Set(MOD00_ACCESS_V2_CATALOG.map((entry) => entry.permissionKey));
  const catalogKeys = new Set([...v1Keys, ...v2Keys]);
  const assignableKeys = new Set(
    MOD00_ACCESS_V1_CATALOG.filter(
      (entry) => entry.availability === AccessPermissionAvailability.ASSIGNABLE,
    ).map((entry) => entry.permissionKey),
  );
  const controllerFiles = listControllerFiles(MODULES_ROOT);
  const handlers = controllerFiles.flatMap((file) =>
    extractHandlerContracts(file, readFileSync(file, 'utf8')),
  );
  const usedPermissionKeys = [...new Set(handlers.flatMap((handler) => handler.permissions))];

  it('escanea controladores de apps/api con @Permissions()', () => {
    expect(controllerFiles.length).toBeGreaterThan(0);
    expect(handlers.length).toBeGreaterThan(0);
    expect(usedPermissionKeys).toEqual(
      expect.arrayContaining([
        AccessPermissionKey.OPERATIONS_TASKS_READ,
        AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
      ]),
    );
  });

  it('toda clave usada en @Permissions() existe en catálogo V1 o V2', () => {
    const missing = usedPermissionKeys.filter((key) => !catalogKeys.has(key));
    expect(missing).toEqual([]);
  });

  it('toda clave ASSIGNABLE de un @Permissions() está en la matriz de al menos un rol del handler', () => {
    const orphans = handlers.flatMap((handler) =>
      handler.permissions
        .filter((permission) => assignableKeys.has(permission))
        .filter((permission) => {
          if (handler.roles.length === 0) {
            // Sin techo (olas 1 y 3): lo gobierna el permiso, no la matriz por rol.
            return !withoutRolesCeiling(handler.file);
          }
          return !handler.roles.some((role) =>
            (ROLE_ASSIGNABLE_PERMISSION_MATRIX[role] ?? []).includes(permission),
          );
        })
        .map((permission) => ({ file: handler.file, permission, roles: handler.roles })),
    );

    expect(orphans).toEqual([]);
  });

  it('el baseline ADMIN incluye operations.tasks.read y operations.tasks.manage', () => {
    const adminBaseline = ROLE_ASSIGNABLE_PERMISSION_MATRIX[UserRole.ADMIN] ?? [];
    expect(adminBaseline).toEqual(
      expect.arrayContaining([
        AccessPermissionKey.OPERATIONS_TASKS_READ,
        AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
      ]),
    );
  });

  it('la matriz asignable cubre tareas según roles del controlador vigente', () => {
    const readAndManage = [
      AccessPermissionKey.OPERATIONS_TASKS_READ,
      AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
    ];
    const operationalRoles = [UserRole.NOC, UserRole.SUPPORT, UserRole.SALES, UserRole.TECHNICIAN];

    for (const role of operationalRoles) {
      expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX[role]).toEqual(
        expect.arrayContaining(readAndManage),
      );
    }

    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX[UserRole.CONTRACTOR]).toEqual(
      expect.arrayContaining([AccessPermissionKey.OPERATIONS_TASKS_READ]),
    );
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX[UserRole.CONTRACTOR]).not.toContain(
      AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
    );

    for (const role of [UserRole.ACCOUNTANT, UserRole.HR, UserRole.AUDITOR]) {
      expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX[role]).not.toContain(
        AccessPermissionKey.OPERATIONS_TASKS_READ,
      );
      expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX[role]).not.toContain(
        AccessPermissionKey.OPERATIONS_TASKS_MANAGE,
      );
    }
  });
});

describe('invariante catálogo MOD00_ACCESS_V2', () => {
  const v2Assignable = new Set(
    MOD00_ACCESS_V2_CATALOG.filter(
      (e) => e.availability === AccessPermissionAvailability.ASSIGNABLE,
    ).map((e) => e.permissionKey),
  );
  const deprecatedSet = new Set(MOD00_ACCESS_V2_DEPRECATED_KEYS);

  it('toda clave de la matriz V2 es ASSIGNABLE, salvo las ADMIN_ONLY del acceso completo de ADMIN', () => {
    const adminOnly = new Set<AccessPermissionKey>(ADMIN_ONLY_PERMISSION_KEYS);
    const matrixKeys = new Set(Object.values(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2).flat());
    const orphans = [...matrixKeys].filter((k) => !v2Assignable.has(k) && !adminOnly.has(k));
    expect(orphans).toEqual([]);
    for (const role of Object.values(UserRole)) {
      if (role === UserRole.ADMIN) continue;
      expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[role].filter((k) => adminOnly.has(k))).toEqual(
        [],
      );
    }
  });

  it('claves deprecadas no aparecen en matriz V2 ni en plantillas V2', () => {
    const matrixKeys = new Set(Object.values(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2).flat());
    const templateKeys = new Set(
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.flatMap((t) => t.permissionKeys),
    );
    for (const dep of deprecatedSet) {
      expect(matrixKeys.has(dep)).toBe(false);
      expect(templateKeys.has(dep as AccessPermissionKey)).toBe(false);
      expect(v2Assignable.has(dep as AccessPermissionKey)).toBe(false);
    }
  });

  it('cada plantilla estándar V2 ⊆ matriz de su categoría', () => {
    for (const tpl of MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES) {
      const allowed = new Set(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[tpl.baseRoleConstraint] ?? []);
      const outliers = tpl.permissionKeys.filter((k) => !allowed.has(k));
      expect(outliers).toEqual([]);
    }
  });

  it('canon de plantillas V2 = 10 plantillas exactas con nombres canónicos', () => {
    expect(MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES).toHaveLength(10);
    const names = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        'Acceso estándar Auditoría',
        'Acceso estándar Comercial',
        'Acceso estándar Compras y almacén',
        'Acceso estándar Contable',
        'Acceso estándar Contratista',
        'Acceso estándar NOC',
        'Acceso estándar RRHH',
        'Acceso estándar Soporte',
        'Acceso estándar Técnico',
        'Administrador general',
      ].sort(),
    );
    const roles = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.map((t) => t.baseRoleConstraint).sort();
    expect(roles).toEqual(
      [
        UserRole.ADMIN,
        UserRole.AUDITOR,
        UserRole.ACCOUNTANT,
        UserRole.CONTRACTOR,
        UserRole.HR,
        UserRole.NOC,
        UserRole.SALES,
        UserRole.SUPPORT,
        UserRole.TECHNICIAN,
        UserRole.WAREHOUSE,
      ].sort(),
    );
    // SUBSCRIBER/PARTNER/INVESTOR sin plantilla
    expect(roles).not.toContain(UserRole.SUBSCRIBER);
    expect(roles).not.toContain(UserRole.PARTNER);
    expect(roles).not.toContain(UserRole.INVESTOR);
  });

  it('ADMIN V2 contiene 145 claves y descripciones promovidas sin "en fase futura"', () => {
    // 52: +billing.courtesies.manage (spec MOD14 2026-11-12 D5).
    // 80: ADR-120 ola 1 suma 29 claves de CRM Suscriptores y retira crm.subscribers.manage.
    // +4: la ola 2 divide migration.import.manage en tres y suma dos de privacidad (D-3, D-4).
    // +2: la ola 3 suma inventory.stock.adjust y billing.dashboard.read.
    // +17: la ola 4 suma 17 claves de tareas, órdenes y soporte (ADR-120, migración 232).
    // +18: la ola 5 suma 18 claves de oportunidades, contratos y cotizaciones (migración 233).
    // +8: la ola 6 suma 8 claves de comercial e impuestos (migración 234).
    // +16: la ola 7 suma 16 claves de gobierno y transversales, una de ellas ADMIN_ONLY (migración 235).
    // +7: la ola 8 suma 6 claves de WFM y `portal.search.use` (migración 236).
    // +1: `crm.expedientes.close_exception`, cierre excepcional (ADR-027, migración 242).
    // +1: `inventory.costs.read`, costos de inventario (PRD MOD12, migración 249).
    // +2: las dos claves de unidades móviles (ADR-123 D8, migración 255).
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.ADMIN]).toHaveLength(156);
    const promoted = [
      AccessPermissionKey.COMMERCIAL_CATALOG_READ,
      AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE,
      AccessPermissionKey.ASSURANCE_TICKETS_READ,
      AccessPermissionKey.ASSURANCE_TICKETS_MANAGE,
      AccessPermissionKey.INVENTORY_STOCK_READ,
      AccessPermissionKey.INVENTORY_STOCK_MANAGE,
    ];
    for (const key of promoted) {
      const entry = MOD00_ACCESS_V2_CATALOG.find((e) => e.permissionKey === key);
      expect(entry?.availability).toBe(AccessPermissionAvailability.ASSIGNABLE);
      expect(entry?.description).not.toMatch(/en fase futura/i);
      expect(entry?.description).not.toMatch(/futuro/i);
    }
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.ADMIN]).toEqual(
      expect.arrayContaining(promoted),
    );
  });

  it('ampliaciones deliberadas de matriz V2 contienen los 3 casos †', () => {
    // ADR-120 ola 1 (P-2): la plantilla del técnico pasa al alcance «asignados»; la matriz
    // asignable conserva además «todos», que el administrador puede habilitar en el rol.
    const scopedKeys = [
      AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
      AccessPermissionKey.CRM_SUBSCRIBERS_NOTES_READ_ASSIGNED,
      AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED,
      AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED,
    ];
    const allScopeKeys = [
      AccessPermissionKey.CRM_SUBSCRIBERS_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_NOTES_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ,
    ];
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.TECHNICIAN]).toEqual(
      expect.arrayContaining([
        ...scopedKeys,
        ...allScopeKeys,
        AccessPermissionKey.INVENTORY_STOCK_READ,
      ]),
    );
    const technicianTemplate = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
      (template) => template.baseRoleConstraint === UserRole.TECHNICIAN,
    );
    expect(technicianTemplate?.permissionKeys).toEqual(expect.arrayContaining(scopedKeys));
    for (const key of allScopeKeys) {
      expect(technicianTemplate?.permissionKeys).not.toContain(key);
    }
    // Fuera de esas cuatro, plantilla y matriz asignable del técnico coinciden.
    expect(
      ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.TECHNICIAN].filter(
        (key) => !allScopeKeys.includes(key),
      ),
    ).toEqual(technicianTemplate?.permissionKeys);
    // Ola 4: el técnico lee los tickets asignados; `assurance.tickets.read` queda fuera de su techo.
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.TECHNICIAN]).toEqual(
      expect.arrayContaining([AccessPermissionKey.ASSURANCE_TICKETS_READ_ASSIGNED]),
    );
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.TECHNICIAN]).not.toContain(
      AccessPermissionKey.ASSURANCE_TICKETS_READ,
    );
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.AUDITOR]).toEqual(
      expect.arrayContaining([
        AccessPermissionKey.CRM_SUBSCRIBERS_READ,
        AccessPermissionKey.CRM_EXPEDIENTES_READ,
        AccessPermissionKey.ASSURANCE_TICKETS_READ,
        AccessPermissionKey.INVENTORY_STOCK_READ,
        AccessPermissionKey.INVENTORY_PURCHASING_READ,
        AccessPermissionKey.COMMERCIAL_CATALOG_READ,
        AccessPermissionKey.PRIVACY_READ,
        AccessPermissionKey.PRIVACY_MANAGE,
      ]),
    );
    const auditorTemplate = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
      (template) => template.name === 'Acceso estándar Auditoría',
    );
    expect(auditorTemplate?.permissionKeys).not.toContain(AccessPermissionKey.PRIVACY_MANAGE);
  });
});

describe('permisos del catálogo de red MOD13', () => {
  const networkPermissions = [
    AccessPermissionKey.NETWORK_CATALOG_READ,
    AccessPermissionKey.NETWORK_CATALOG_MANAGE,
    AccessPermissionKey.NETWORK_PROVISIONING_READ,
    AccessPermissionKey.NETWORK_PROVISIONING_EXECUTE,
    AccessPermissionKey.NETWORK_PROVISIONING_CERTIFY,
    AccessPermissionKey.NETWORK_PROVISIONING_REGULARIZE,
  ];

  it('publica las seis claves como asignables y solo las asigna a ADMIN y NOC', () => {
    const assignable = new Set(
      MOD00_ACCESS_V2_CATALOG.filter(
        (entry) => entry.availability === AccessPermissionAvailability.ASSIGNABLE,
      ).map((entry) => entry.permissionKey),
    );
    const nocTemplate = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
      (template) => template.name === 'Acceso estándar NOC',
    );
    const entries = MOD00_ACCESS_V2_CATALOG.filter((entry) =>
      networkPermissions.includes(entry.permissionKey),
    );

    expect(entries).toHaveLength(networkPermissions.length);
    expect(
      entries.every(
        (entry) => entry.catalogVersion === AccessPermissionCatalogVersion.MOD13_NETWORK_V1,
      ),
    ).toBe(true);
    expect([...assignable]).toEqual(expect.arrayContaining(networkPermissions));
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.ADMIN]).toEqual(
      expect.arrayContaining(networkPermissions),
    );
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.NOC]).toEqual(
      expect.arrayContaining(networkPermissions),
    );
    expect(nocTemplate?.permissionKeys).toEqual(expect.arrayContaining(networkPermissions));
    for (const role of Object.values(UserRole)) {
      if (role === UserRole.ADMIN || role === UserRole.NOC) continue;
      expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[role]).not.toEqual(
        expect.arrayContaining(networkPermissions),
      );
    }
  });
});

/**
 * Controladores sin techo de roles: los decide el permiso. Ola 1 (B3): CRM Suscriptores. Ola 2
 * (B3): red, importación de clientes y privacidad. Lista cerrada; el techo de contratos,
 * expedientes, ciclos, OT, visitas y tickets sigue hasta sus olas.
 */
const CONTROLLERS_WITHOUT_ROLES_CEILING = [
  'crm/subscribers/subscribers.controller.ts',
  'crm/subscribers/dashboard/subscribers-dashboard.controller.ts',
  'crm/subscribers/notes/subscriber-notes.controller.ts',
  'crm/subscribers/tags/subscriber-tags.controller.ts',
  'crm/subscribers/subscriber-tax.controller.ts',
  'crm/contracts/documents/subscriber-documents.controller.ts',
  'crm/contracts/documents/signed-contract-documents.controller.ts',
  'network/network-catalog.controller.ts',
  'network/network-provisioning.controller.ts',
  'migration/migration.controller.ts',
  'privacy/authorizations/authorizations.controller.ts',
  'privacy/evidence/privacy-evidence.controller.ts',
  'privacy/incidents/incidents.controller.ts',
  'privacy/inventory/inventory.controller.ts',
  'privacy/legal-texts/legal-texts.controller.ts',
  'privacy/marks/marks.controller.ts',
  'privacy/purposes/purposes.controller.ts',
  'privacy/requests/requests.controller.ts',
  'privacy/retention/retention.controller.ts',
  'privacy/retention/retention-expiry-cases.controller.ts',
  // Ola 3 (ADR-120): inventario, compras, facturación y contrato del operador.
  'inventory/inventory.controller.ts',
  'inventory/purchasing.controller.ts',
  'inventory/mobile-unit-changes.controller.ts',
  'inventory/mobile-units.controller.ts',
  'inventory/my-unit.controller.ts',
  'billing/dashboard/billing-dashboard.controller.ts',
  'billing/courtesies/billing-courtesies.controller.ts',
  'billing/emails/billing-emails.controller.ts',
  'billing/statement/billing-statement-ledger.controller.ts',
  'billing/payments/billing-payments.controller.ts',
  'billing/payments/billing-withholdings.controller.ts',
  'billing/policy/billing-policy.controller.ts',
  'billing/documents/billing-documents.controller.ts',
  'organization/operator-contract-profile.controller.ts',
  // Ola 4 (ADR-120): tareas, órdenes de ejecución, plantillas y soporte.
  'tasks/tasks.controller.ts',
  'tasks/execution-orders.controller.ts',
  'tasks/execution-order-templates.controller.ts',
  'assurance/assurance.controller.ts',
  'assurance/dashboard/assurance-dashboard-series.controller.ts',
  // Ola 5 (ADR-120): oportunidades, contratos, cotizaciones, atribución y responsabilidad.
  'crm/expedientes/expedientes.controller.ts',
  'crm/contracts/contracts.controller.ts',
  'crm/contracts/contract-permanence.controller.ts',
  'crm/contracts/billing-cycles.controller.ts',
  'crm/contracts/documents/contract-documents.controller.ts',
  'crm/contracts/documents/contract-signature.controller.ts',
  'crm/quotes/quotes.controller.ts',
  'crm/attributions/attributions.controller.ts',
  'crm/responsibilities/responsibilities.controller.ts',
  'crm/habeas-data/habeas-data.controller.ts',
  // Ola 6 (ADR-120): comercial e impuestos, con el alias `commercial/tax-*`.
  'commercial/controllers/catalog.controller.ts',
  'commercial/controllers/bundle.controller.ts',
  'commercial/controllers/promotion.controller.ts',
  'commercial/controllers/compatibility.controller.ts',
  'commercial/controllers/commercial-picker-search.controller.ts',
  'commercial/controllers/commercial-dashboard.controller.ts',
  'taxation/taxation.controller.ts',
  'taxation/tax-rules.controller.ts',
  'taxation/commercial-tax-alias.controller.ts',
  // Ola 7 (ADR-120): auditoría, configuración, media y terceros. `tenants/me` y usuarios, abajo.
  'audit/audit.controller.ts',
  'configuration/configuration.controller.ts',
  'media/media.controller.ts',
  'parties/parties.controller.ts',
  // Ola 8 (ADR-120): agenda, órdenes y solicitudes de visita, y la búsqueda global del portal.
  'wfm/wfm.controller.ts',
  'wfm/wfm-subscriber-visits.controller.ts',
  'search/portal/portal-search.controller.ts',
];
/**
 * Organización conserva `@Roles(ADMIN)` solo en las dos rutas `ADMIN_ONLY` de asignaciones
 * (regla 3 de `permission-authority.arch.spec.ts`); el resto de sus handlers no tiene techo.
 * Ola 7: usuarios, access-control y `tenants` también (gobierno `ADMIN_ONLY` y, en `tenants`,
 * las rutas de plataforma); sus lecturas y `tenants/me` por permiso no tienen techo.
 */
const CONTROLLERS_WITHOUT_ROLES_CEILING_EXCEPT_ADMIN_ONLY = [
  'organization/organization.controller.ts',
  'users/users.controller.ts',
  'users/users-bulk.controller.ts',
  'access-control/access-control.controller.ts',
  'tenant/tenant.controller.ts',
];
const withoutRolesCeiling = (file: string): boolean =>
  [
    ...CONTROLLERS_WITHOUT_ROLES_CEILING,
    ...CONTROLLERS_WITHOUT_ROLES_CEILING_EXCEPT_ADMIN_ONLY,
  ].some((suffix) => file.endsWith(suffix));

describe('invariante Fase 2 — doble guard y excepciones D7', () => {
  const controllerFiles = listControllerFiles(MODULES_ROOT);
  const handlers = controllerFiles.flatMap((file) =>
    extractHandlerContracts(file, readFileSync(file, 'utf8')),
  );
  const v2Assignable = new Set(
    MOD00_ACCESS_V2_CATALOG.filter(
      (e) => e.availability === AccessPermissionAvailability.ASSIGNABLE,
    ).map((e) => e.permissionKey),
  );
  const billingKeys = [
    AccessPermissionKey.BILLING_PAYMENTS_READ,
    AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
    AccessPermissionKey.BILLING_INVOICES_READ,
    AccessPermissionKey.BILLING_INVOICES_MANAGE,
    AccessPermissionKey.BILLING_POLICY_MANAGE,
    AccessPermissionKey.BILLING_COURTESIES_MANAGE,
    AccessPermissionKey.BILLING_DASHBOARD_READ,
  ];

  it('todo handler con @Permissions declara también @Roles, salvo los controladores sin techo (olas 1 a 8)', () => {
    const violators = handlers.filter(
      (h) => h.permissions.length > 0 && h.roles.length === 0 && !withoutRolesCeiling(h.file),
    );
    expect(violators).toEqual([]);
  });

  it('los controladores sin techo existen, no declaran @Roles y sí un permiso por handler', () => {
    for (const suffix of CONTROLLERS_WITHOUT_ROLES_CEILING) {
      const file = controllerFiles.find((candidate) => candidate.endsWith(suffix));
      expect(file).toBeDefined();
      const source = readFileSync(file!, 'utf8');
      expect(source).not.toMatch(/@Roles\(/u);
      expect(source).not.toMatch(/\bANY_TENANT_ROLE\b|\bDOCUMENT_TAB_ROLES\b/u);
      expect(source).toMatch(
        /@(?:Permissions|ReadScopePermissions|ServiceAuthorizedPermissions)\(/u,
      );
    }
  });

  it('toda clave usada en @Permissions() existe en MOD00_ACCESS_V2_CATALOG', () => {
    const v2Keys = new Set(MOD00_ACCESS_V2_CATALOG.map((e) => e.permissionKey));
    const used = [...new Set(handlers.flatMap((h) => h.permissions))];
    const missing = used.filter((k) => !v2Keys.has(k));
    // Se permite que claves V1 (operations.*) sigan existiendo pero deben estar en V2 también o en V1; aquí verificamos V2 como fuente vigente
    // Para Fase 2, todas las claves cableadas (crm.*, commercial.*, etc.) están en V2
    const v1Only = new Set(MOD00_ACCESS_V1_CATALOG.map((e) => e.permissionKey));
    const trulyMissing = missing.filter((k) => !v1Only.has(k));
    expect(trulyMissing).toEqual([]);
  });

  it('toda clave ASSIGNABLE usada está en la matriz V2 de al menos un rol del handler', () => {
    const orphans = handlers.flatMap((handler) => {
      // Sin techo de roles (ola 1): basta que alguna categoría pueda recibir la clave.
      const candidateRoles = handler.roles.length === 0 ? Object.values(UserRole) : handler.roles;
      return handler.permissions
        .filter((p) => v2Assignable.has(p))
        .filter(
          (p) =>
            !candidateRoles.some((role) =>
              (ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[role] ?? []).includes(p),
            ),
        )
        .map((permission) => ({ file: handler.file, permission, roles: handler.roles }));
    });
    expect(orphans).toEqual([]);
  });

  it('Billing usa los permisos de documentos, pagos y política de HLD §6.5', () => {
    const used = [...new Set(handlers.flatMap((h) => h.permissions))];
    const billingUsed = used.filter((k) => billingKeys.includes(k)).sort();
    expect(billingUsed).toEqual(
      [
        AccessPermissionKey.BILLING_INVOICES_READ,
        AccessPermissionKey.BILLING_INVOICES_MANAGE,
        AccessPermissionKey.BILLING_POLICY_MANAGE,
        AccessPermissionKey.BILLING_PAYMENTS_READ,
        AccessPermissionKey.BILLING_PAYMENTS_REGISTER,
        AccessPermissionKey.BILLING_COURTESIES_MANAGE,
        AccessPermissionKey.BILLING_DASHBOARD_READ,
      ].sort(),
    );
  });

  it('K3a: subscriber-tax.controller no declara roles y exige la matriz exacta de permisos', () => {
    const taxFiles = controllerFiles.filter((f) => f.includes('subscriber-tax.controller.ts'));
    expect(taxFiles).toHaveLength(1);
    const source = readFileSync(taxFiles[0]!, 'utf8');
    const routes = [
      ...source.matchAll(/@(Get|Put|Patch|Post)\(([^)]*)\)([\s\S]*?)async\s+(\w+)\(/g),
    ].map(([, verb, path, decorators, method]) => ({
      route: `${verb} ${path}`,
      method,
      permissions: extractEnumMembers(decorators!, 'AccessPermissionKey'),
      roles: [...decorators!.matchAll(/(?:UserRole|PlatformRole)\.([A-Z0-9_]+)/g)].map(
        (match) => match[1],
      ),
    }));
    // Sin techo de roles (ola 1): SYSTEM_ADMIN entra por `@TenantAudience` de la clase.
    const roles: string[] = [];
    expect(routes).toEqual([
      // ADR-120 ola 1: claves propias del perfil tributario.
      { route: 'Get ', method: 'getProfile', permissions: ['CRM_SUBSCRIBERS_TAX_READ'], roles },
      {
        route: "Put 'assignments'",
        method: 'saveAssignments',
        permissions: ['CRM_SUBSCRIBERS_TAX_MANAGE'],
        roles,
      },
      {
        route: "Patch 'assignments/:assignmentId'",
        method: 'updateAssignment',
        permissions: ['CRM_SUBSCRIBERS_TAX_MANAGE'],
        roles,
      },
      {
        route: "Post 'suggest-vat'",
        method: 'suggestVat',
        permissions: ['CRM_SUBSCRIBERS_TAX_MANAGE'],
        roles,
      },
      {
        route: "Post 'confirm'",
        method: 'confirmProfile',
        permissions: ['CRM_SUBSCRIBERS_TAX_MANAGE'],
        roles,
      },
    ]);
  });

  it('ola 5: los 2 endpoints de cobertura declaran su clave y ningún @Roles (retira el D7 de TECHNICIAN)', () => {
    const expFile = controllerFiles.find((f) =>
      f.endsWith('crm/expedientes/expedientes.controller.ts'),
    );
    expect(expFile).toBeDefined();
    const source = readFileSync(expFile!, 'utf8');
    const coverageBlocks = [
      ...source.matchAll(/@(Post|Get)\(':id\/coverage-checks'\)([\s\S]*?)@ApiOperation/g),
    ];
    expect(
      coverageBlocks.map(([, verb, block]) => [
        verb,
        block!.match(/AccessPermissionKey\.(\w+)/)?.[1],
      ]),
    ).toEqual([
      ['Post', 'CRM_EXPEDIENTES_COVERAGE_CHECK'],
      ['Get', 'CRM_EXPEDIENTES_COVERAGE_READ'],
    ]);
  });

  it('GETs cableados incluyen AUDITOR/TECHNICIAN según ampliaciones deliberadas', () => {
    // Suscriptores salió del techo (ola 1): su AUDITOR y su TECHNICIAN los dan las plantillas.
    // Comercial salió del techo (ola 6): su AUDITOR lee catálogo, ofertas, precios y compatibilidad por plantilla.
    expect(
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((t) => t.baseRoleConstraint === UserRole.AUDITOR)
        ?.permissionKeys,
    ).toEqual(
      expect.arrayContaining([
        AccessPermissionKey.COMMERCIAL_CATALOG_READ,
        AccessPermissionKey.COMMERCIAL_OFFERS_READ,
        AccessPermissionKey.COMMERCIAL_PRICES_READ,
        AccessPermissionKey.COMMERCIAL_COMPATIBILITY_READ,
      ]),
    );
    // Expedientes salió del techo (ola 5): su AUDITOR lista y lee con `list` y `read` por plantilla.
    const auditor = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
      (t) => t.baseRoleConstraint === UserRole.AUDITOR,
    )?.permissionKeys;
    expect(auditor).toEqual(
      expect.arrayContaining([
        AccessPermissionKey.CRM_EXPEDIENTES_LIST,
        AccessPermissionKey.CRM_EXPEDIENTES_READ,
        AccessPermissionKey.CRM_CONTRACTS_READ,
      ]),
    );
    // Soporte salió del techo (ola 4): su AUDITOR lee con `assurance.tickets.read` por plantilla.
    expect(
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((t) => t.baseRoleConstraint === UserRole.AUDITOR)
        ?.permissionKeys,
    ).toContain(AccessPermissionKey.ASSURANCE_TICKETS_READ);
    // Inventario salió del techo (ola 3): su AUDITOR y su TECHNICIAN los dan las plantillas.
    const templateOf = (role: UserRole): readonly AccessPermissionKey[] =>
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((t) => t.baseRoleConstraint === role)
        ?.permissionKeys ?? [];
    expect(templateOf(UserRole.AUDITOR)).toContain(AccessPermissionKey.INVENTORY_STOCK_READ);
    expect(templateOf(UserRole.TECHNICIAN)).toContain(AccessPermissionKey.INVENTORY_STOCK_READ);
    const inventory = controllerFiles.find((cf) =>
      cf.endsWith('inventory/inventory.controller.ts'),
    );
    expect(readFileSync(inventory!, 'utf8')).not.toMatch(/\b(?:AUDITOR|TECHNICIAN)\b/u);
  });

  it('suscriptores: AUDITOR lee la ficha con `read` y TECHNICIAN con `read_assigned`, por plantilla', () => {
    const templateOf = (role: UserRole): readonly AccessPermissionKey[] =>
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((t) => t.baseRoleConstraint === role)
        ?.permissionKeys ?? [];
    expect(templateOf(UserRole.AUDITOR)).toContain(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
    expect(templateOf(UserRole.TECHNICIAN)).toContain(
      AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
    );
    expect(templateOf(UserRole.TECHNICIAN)).not.toContain(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
    const file = controllerFiles.find((cf) =>
      cf.endsWith('crm/subscribers/subscribers.controller.ts'),
    );
    expect(readFileSync(file!, 'utf8')).not.toMatch(/\b(?:AUDITOR|TECHNICIAN)\b/u);
  });
});

describe('permiso del número de documento del suscriptor (decisión 2026-11-10)', () => {
  const key = AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ;
  const granted = [UserRole.ADMIN, UserRole.ACCOUNTANT, UserRole.SALES, UserRole.SUPPORT];

  it('es ASSIGNABLE en el catálogo V2 del módulo crm', () => {
    expect(MOD00_ACCESS_V2_CATALOG.find((entry) => entry.permissionKey === key)).toMatchObject({
      moduleKey: 'crm',
      action: 'document.read',
      availability: AccessPermissionAvailability.ASSIGNABLE,
      catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V2,
    });
  });

  it('solo Administración, Contable, Comercial y Soporte lo pueden recibir', () => {
    const holders = Object.values(UserRole)
      .filter((role) => ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[role].includes(key))
      .sort();
    expect(holders).toEqual([...granted].sort());
  });

  it('las plantillas estándar de esos cuatro roles lo traen por defecto', () => {
    const templates = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.filter((template) =>
      template.permissionKeys.includes(key),
    )
      .map((template) => template.baseRoleConstraint)
      .sort();
    expect(templates).toEqual([...granted].sort());
  });
});

describe('permisos de importación desde UISP (ADR-110 D9; ADR-120 ola 2, D-3 y SR2-08)', () => {
  const entry = (key: AccessPermissionKey) =>
    MOD00_ACCESS_V2_CATALOG.find((item) => item.permissionKey === key);

  it('clientes es asignable; usuarios y conexión son ADMIN_ONLY; la clave anterior queda deprecada', () => {
    expect(entry(AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE)?.availability).toBe(
      AccessPermissionAvailability.ASSIGNABLE,
    );
    expect(entry(AccessPermissionKey.MIGRATION_USERS_IMPORT_MANAGE)?.availability).toBe(
      AccessPermissionAvailability.ADMIN_ONLY,
    );
    expect(entry(AccessPermissionKey.MIGRATION_UISP_CONNECTION_MANAGE)?.availability).toBe(
      AccessPermissionAvailability.ADMIN_ONLY,
    );
    expect(entry(AccessPermissionKey.MIGRATION_IMPORT_MANAGE)).toBeUndefined();
    expect(MOD00_ACCESS_V2_DEPRECATED_KEYS).toContain(AccessPermissionKey.MIGRATION_IMPORT_MANAGE);
  });

  it('la descripción de clientes declara lo que escribe y que complementa titulares (SR2-08)', () => {
    expect(entry(AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE)?.description).toMatch(
      /CRM, facturación, soporte y órdenes de trabajo, y complementa a los titulares/u,
    );
  });

  it('solo Administración tiene las tres por su acceso completo; ninguna plantilla de otra categoría', () => {
    for (const key of [
      AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE,
      AccessPermissionKey.MIGRATION_USERS_IMPORT_MANAGE,
      AccessPermissionKey.MIGRATION_UISP_CONNECTION_MANAGE,
    ]) {
      expect(
        Object.values(UserRole).filter((role) =>
          ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[role].includes(key),
        ),
      ).toEqual([UserRole.ADMIN]);
      expect(
        MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.filter(
          (template) =>
            template.baseRoleConstraint !== UserRole.ADMIN && template.permissionKeys.includes(key),
        ),
      ).toEqual([]);
    }
  });
});

describe('migración 230 frente a la constante (ADR-120 ola 2)', () => {
  it('siembra las mismas claves, acción, descripción, disponibilidad y finalidad', () => {
    for (const [key, module, action, description, availability, purpose] of OLA2_230_CATALOG) {
      expect(MOD00_ACCESS_V2_CATALOG.find((entry) => entry.permissionKey === key)).toMatchObject({
        moduleKey: module,
        action,
        description,
        availability,
      });
      expect(PERSONAL_DATA_PERMISSION_PURPOSES[key as AccessPermissionKey] ?? null).toBe(purpose);
    }
  });

  it('cada plantilla recibe en la 230 las claves nuevas que le da la constante', () => {
    const newKeys = new Set(OLA2_230_CATALOG.map(([key]) => key));
    for (const template of MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES) {
      expect({
        role: template.baseRoleConstraint,
        keys: template.permissionKeys.filter((key) => newKeys.has(key)).sort(),
      }).toEqual({
        role: template.baseRoleConstraint,
        keys: [...(OLA2_230_TEMPLATE_KEYS[template.baseRoleConstraint] ?? [])].sort(),
      });
    }
  });

  it('las claves que el API filtra por suspensión son las que la 230 puede suspender', () => {
    expect([...SUSPENDABLE_PERMISSION_KEYS].sort()).toEqual(
      [
        ...Object.keys(OLA2_230_CEILINGS),
        ...Object.keys(OLA3_231_CEILINGS),
        ...Object.keys(OLA4_232_CEILINGS),
        ...Object.keys(OLA5_233_CEILINGS),
        ...Object.keys(OLA6_234_CEILINGS),
        ...Object.keys(OLA7_235_CEILINGS),
        ...Object.keys(OLA8_236_CEILINGS),
        ...Object.keys(INVENTORY_COSTS_249_CEILINGS),
        ...Object.keys(MOBILE_UNITS_255_CEILINGS),
      ].sort(),
    );
  });

  it('el techo con el que el API levanta suspensiones es el de la 230 a la 236, la 249, la 253 y la 255 (C4)', () => {
    const sorted = (map: Record<string, readonly string[]>) =>
      Object.fromEntries(Object.entries(map).map(([key, roles]) => [key, [...roles].sort()]));
    const migrated: Record<string, readonly string[]> = {
      ...OLA2_230_CEILINGS,
      ...OLA3_231_CEILINGS,
      ...OLA4_232_CEILINGS,
      ...OLA5_233_CEILINGS,
      ...OLA6_234_CEILINGS,
      ...OLA7_235_CEILINGS,
      ...OLA8_236_CEILINGS,
      ...INVENTORY_COSTS_249_CEILINGS,
      ...MOBILE_UNITS_255_CEILINGS,
    };
    // La 253 suma su categoría a claves que ya tenían techo.
    for (const [key, roles] of Object.entries(WAREHOUSE_253_CEILINGS)) {
      migrated[key] = [...(migrated[key] ?? []), ...roles];
    }
    expect(sorted(SUSPENSION_CEILINGS)).toEqual(sorted(migrated));
  });

  it('privacy.reference.read va en las plantillas de las olas y no se suspende nunca (D-4)', () => {
    // «Compras y almacén» tiene sus claves cerradas y ninguna pantalla suya pide finalidades.
    for (const template of ADR120_TEMPLATES) {
      expect(template.permissionKeys).toContain(AccessPermissionKey.PRIVACY_REFERENCE_READ);
    }
    expect(SUSPENDABLE_PERMISSION_KEYS).not.toContain(AccessPermissionKey.PRIVACY_REFERENCE_READ);
  });
});

describe('migración 234 frente a la constante (ADR-120 ola 6, SR6-03)', () => {
  const olaKeys = new Set(ACCESS_OLA6_234_CATALOG.map(([key]) => key));

  it('siembra las mismas claves, módulo, acción y descripción, sin datos personales', () => {
    for (const [key, moduleKey, action, description] of ACCESS_OLA6_234_CATALOG) {
      expect(MOD00_ACCESS_V2_CATALOG.find((entry) => entry.permissionKey === key)).toMatchObject({
        moduleKey,
        action,
        description,
        availability: AccessPermissionAvailability.ASSIGNABLE,
      });
      expect(PERSONAL_DATA_PERMISSION_PURPOSES[key as AccessPermissionKey]).toBeUndefined();
    }
  });

  it('cada una de las 9 plantillas queda en la constante como la deja la 234', () => {
    const read = AccessPermissionKey.COMMERCIAL_CATALOG_READ;
    const manage = AccessPermissionKey.COMMERCIAL_CATALOG_MANAGE;
    // Lo que cada plantilla tenía de comercial antes de la 234.
    const before: Partial<Record<UserRole, string[]>> = {
      [UserRole.ADMIN]: [read, manage],
      [UserRole.NOC]: [read],
      [UserRole.SUPPORT]: [read],
      [UserRole.SALES]: [read],
      [UserRole.ACCOUNTANT]: [read, manage],
      [UserRole.AUDITOR]: [read],
    };
    expect(ADR120_TEMPLATES).toHaveLength(9);
    for (const template of ADR120_TEMPLATES) {
      const role = template.baseRoleConstraint;
      const removed = ACCESS_OLA6_234_TEMPLATE_REMOVED[role] ?? [];
      expect({
        role,
        keys: template.permissionKeys.filter((key) => olaKeys.has(key)).sort(),
      }).toEqual({
        role,
        keys: [
          ...(before[role] ?? []).filter((key) => !removed.includes(key)),
          ...(ACCESS_OLA6_234_TEMPLATE_ADDED[role] ?? []),
        ].sort(),
      });
    }
  });

  it('ninguna plantilla excede el techo de hoy de cada clave de la ola', () => {
    for (const template of ADR120_TEMPLATES) {
      if (template.baseRoleConstraint === UserRole.ADMIN) continue;
      for (const key of template.permissionKeys.filter((candidate) => olaKeys.has(candidate))) {
        expect({ role: template.baseRoleConstraint, key, inCeiling: true }).toEqual({
          role: template.baseRoleConstraint,
          key,
          inCeiling: (OLA6_234_CEILINGS[key] ?? []).includes(template.baseRoleConstraint),
        });
      }
    }
  });
});

describe('migración 235 frente a la constante (ADR-120 ola 7)', () => {
  const olaKeys = new Set(ACCESS_OLA7_235_CATALOG.map(([key]) => key));

  it('siembra las mismas claves, módulo, acción, descripción, disponibilidad y finalidad', () => {
    expect(ACCESS_OLA7_235_CATALOG).toHaveLength(17);
    for (const [
      key,
      moduleKey,
      action,
      description,
      purpose,
      availability,
    ] of ACCESS_OLA7_235_CATALOG) {
      expect(MOD00_ACCESS_V2_CATALOG.find((entry) => entry.permissionKey === key)).toMatchObject({
        moduleKey,
        action,
        description,
        availability,
      });
      expect(PERSONAL_DATA_PERMISSION_PURPOSES[key as AccessPermissionKey] ?? null).toBe(purpose);
      expect(description.length).toBeLessThanOrEqual(240);
    }
  });

  it('cada una de las 9 plantillas queda en la constante como la deja la 235', () => {
    // Lo que cada plantilla tenía de la ola antes de la 235 (la matriz V2 de la ola 6).
    const reads = [
      AccessPermissionKey.USERS_READ,
      AccessPermissionKey.ACCESS_PERMISSIONS_READ,
      AccessPermissionKey.ACCESS_PROFILES_READ,
    ];
    const before: Partial<Record<UserRole, string[]>> = {
      [UserRole.ADMIN]: reads,
      [UserRole.SUPPORT]: [AccessPermissionKey.USERS_READ],
      [UserRole.HR]: [AccessPermissionKey.USERS_READ],
      [UserRole.AUDITOR]: reads,
    };
    const touched = new Set<string>([...olaKeys, ...reads]);
    expect(ADR120_TEMPLATES).toHaveLength(9);
    for (const template of ADR120_TEMPLATES) {
      const role = template.baseRoleConstraint;
      const removed = ACCESS_OLA7_235_TEMPLATE_REMOVED[role] ?? [];
      expect({
        role,
        keys: template.permissionKeys.filter((key) => touched.has(key)).sort(),
      }).toEqual({
        role,
        keys: [
          ...(before[role] ?? []).filter((key) => !removed.includes(key)),
          // `lookup` (D-8bis) tiene su propia prueba: no es una clave de la ola.
          ...(ACCESS_OLA7_235_TEMPLATE_ADDED[role] ?? []).filter((key) => touched.has(key)),
        ].sort(),
      });
    }
  });

  it('ninguna plantilla excede el techo de hoy de cada clave de la ola, y la ADMIN_ONLY no va en ninguna', () => {
    for (const template of MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES) {
      expect(template.permissionKeys).not.toContain(AccessPermissionKey.TENANT_SETTINGS_MANAGE);
    }
    for (const template of ADR120_TEMPLATES) {
      if (template.baseRoleConstraint === UserRole.ADMIN) continue;
      for (const key of template.permissionKeys.filter((candidate) => olaKeys.has(candidate))) {
        expect({ role: template.baseRoleConstraint, key, inCeiling: true }).toEqual({
          role: template.baseRoleConstraint,
          key,
          inCeiling: (OLA7_235_CEILINGS[key] ?? []).includes(template.baseRoleConstraint),
        });
      }
    }
  });

  it('SUPPORT, HR y AUDITOR ya no traen users.read, y AUDITOR tampoco las lecturas de access-control (D7.2)', () => {
    const keysOf = (role: UserRole): readonly AccessPermissionKey[] =>
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((template) => template.baseRoleConstraint === role)
        ?.permissionKeys ?? [];
    for (const role of [UserRole.SUPPORT, UserRole.HR, UserRole.AUDITOR]) {
      expect(keysOf(role)).not.toContain(AccessPermissionKey.USERS_READ);
    }
    expect(keysOf(UserRole.AUDITOR)).not.toContain(AccessPermissionKey.ACCESS_PERMISSIONS_READ);
    expect(keysOf(UserRole.AUDITOR)).not.toContain(AccessPermissionKey.ACCESS_PROFILES_READ);
    expect(keysOf(UserRole.ADMIN)).toContain(AccessPermissionKey.USERS_READ);
  });

  it('D-8bis: toda plantilla con `crm.expedientes.list` lleva `lookup`, y AUDITOR lo recibe sin `crm.subscribers.list`', () => {
    for (const template of ADR120_TEMPLATES) {
      if (!template.permissionKeys.includes(AccessPermissionKey.CRM_EXPEDIENTES_LIST)) continue;
      expect({
        role: template.baseRoleConstraint,
        lookup: template.permissionKeys.includes(AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP),
      }).toEqual({ role: template.baseRoleConstraint, lookup: true });
    }
    const auditor = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
      (template) => template.baseRoleConstraint === UserRole.AUDITOR,
    )?.permissionKeys;
    expect(auditor).not.toContain(AccessPermissionKey.CRM_SUBSCRIBERS_LIST);
    // La 235 añade la clave a la plantilla; la 228 no cambia (sigue sin `lookup` en suscriptores).
    expect(ACCESS_OLA7_235_TEMPLATE_ADDED['AUDITOR']).toContain(
      AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
    );
    expect(CRM_SUBSCRIBERS_TEMPLATE_KEYS[UserRole.AUDITOR]).not.toContain(
      AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
    );
  });
});

describe('claves de WFM y búsqueda global (ADR-120 ola 8, B1)', () => {
  const K8 = AccessPermissionKey;
  const ola8New = [
    K8.WFM_DISPATCH_READ,
    K8.WFM_DISPATCH_MANAGE,
    K8.WFM_VISIT_REQUESTS_READ,
    K8.WFM_VISIT_REQUESTS_MANAGE,
    K8.WFM_PLANNING_READ,
    K8.WFM_EVENTUALITIES_MANAGE,
    K8.PORTAL_SEARCH_USE,
  ];
  const wfmKeys = [K8.WFM_SCHEDULE_READ, K8.WFM_SCHEDULE_MANAGE, K8.WFM_WORK_ORDERS_EXECUTE];
  const touched = new Set<AccessPermissionKey>([...ola8New, ...wfmKeys]);
  const template = (role: UserRole) =>
    MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((entry) => entry.baseRoleConstraint === role);

  it('las 7 claves nuevas son ASSIGNABLE, de wfm salvo la búsqueda, con finalidad y descripción ≤ 240', () => {
    for (const key of ola8New) {
      const entry = MOD00_ACCESS_V2_CATALOG.find((candidate) => candidate.permissionKey === key);
      expect({ key, availability: entry?.availability }).toEqual({
        key,
        availability: AccessPermissionAvailability.ASSIGNABLE,
      });
      expect(entry?.moduleKey).toBe(key === K8.PORTAL_SEARCH_USE ? 'search' : 'wfm');
      expect(entry?.description.length ?? 0).toBeLessThanOrEqual(240);
    }
    // SR8-07: todas, y también `schedule.manage` y `work_orders.execute`, devuelven datos personales.
    for (const key of touched) {
      expect({ key, purpose: (PERSONAL_DATA_PERMISSION_PURPOSES[key]?.length ?? 0) > 20 }).toEqual({
        key,
        purpose: true,
      });
    }
    const execute = MOD00_ACCESS_V2_CATALOG.find(
      (entry) => entry.permissionKey === K8.WFM_WORK_ORDERS_EXECUTE,
    );
    expect(execute?.description).not.toMatch(/asignadas$/u);
    expect(execute?.description).toContain('wfm.dispatch.manage');
  });

  it('cada plantilla lleva exactamente las claves WFM y de búsqueda de la tabla congelada', () => {
    const expected: Partial<Record<UserRole, AccessPermissionKey[]>> = {
      [UserRole.NOC]: [...touched].filter(
        (key) => key !== K8.WFM_SCHEDULE_MANAGE && key !== K8.WFM_EVENTUALITIES_MANAGE,
      ),
      [UserRole.SUPPORT]: [...touched].filter(
        (key) => key !== K8.WFM_SCHEDULE_MANAGE && key !== K8.WFM_EVENTUALITIES_MANAGE,
      ),
      [UserRole.SALES]: [
        K8.WFM_VISIT_REQUESTS_READ,
        K8.WFM_VISIT_REQUESTS_MANAGE,
        K8.WFM_PLANNING_READ,
        K8.PORTAL_SEARCH_USE,
      ],
      [UserRole.TECHNICIAN]: [
        K8.WFM_SCHEDULE_READ,
        K8.WFM_WORK_ORDERS_EXECUTE,
        K8.WFM_PLANNING_READ,
        K8.PORTAL_SEARCH_USE,
      ],
      [UserRole.CONTRACTOR]: [
        K8.WFM_SCHEDULE_READ,
        K8.WFM_WORK_ORDERS_EXECUTE,
        K8.WFM_PLANNING_READ,
        K8.PORTAL_SEARCH_USE,
      ],
      [UserRole.ACCOUNTANT]: [K8.PORTAL_SEARCH_USE],
      [UserRole.AUDITOR]: [K8.PORTAL_SEARCH_USE],
      [UserRole.HR]: [],
      [UserRole.ADMIN]: [...touched],
    };
    for (const [role, keys] of Object.entries(expected) as Array<
      [UserRole, AccessPermissionKey[]]
    >) {
      expect({
        role,
        keys: (template(role)?.permissionKeys ?? []).filter((key) => touched.has(key)).sort(),
      }).toEqual({ role, keys: [...keys].sort() });
    }
  });

  it('los techos de suspensión son los de SR8-04 y ninguna plantilla los excede', () => {
    expect(
      Object.fromEntries(
        [...touched].sort().map((key) => [key, [...(SUSPENSION_CEILINGS[key] ?? [])].sort()]),
      ),
    ).toEqual({
      [K8.PORTAL_SEARCH_USE]: [
        UserRole.ACCOUNTANT,
        UserRole.AUDITOR,
        UserRole.CONTRACTOR,
        UserRole.NOC,
        UserRole.SALES,
        UserRole.SUPPORT,
        UserRole.TECHNICIAN,
      ],
      [K8.WFM_DISPATCH_MANAGE]: [UserRole.NOC, UserRole.SUPPORT],
      [K8.WFM_DISPATCH_READ]: [UserRole.NOC, UserRole.SUPPORT],
      [K8.WFM_EVENTUALITIES_MANAGE]: [],
      [K8.WFM_PLANNING_READ]: [
        UserRole.CONTRACTOR,
        UserRole.NOC,
        UserRole.SALES,
        UserRole.SUPPORT,
        UserRole.TECHNICIAN,
      ],
      [K8.WFM_SCHEDULE_MANAGE]: [UserRole.NOC, UserRole.SALES, UserRole.SUPPORT],
      [K8.WFM_SCHEDULE_READ]: [
        UserRole.CONTRACTOR,
        UserRole.NOC,
        UserRole.SUPPORT,
        UserRole.TECHNICIAN,
      ],
      [K8.WFM_VISIT_REQUESTS_MANAGE]: [UserRole.NOC, UserRole.SALES, UserRole.SUPPORT],
      [K8.WFM_VISIT_REQUESTS_READ]: [UserRole.NOC, UserRole.SALES, UserRole.SUPPORT],
      [K8.WFM_WORK_ORDERS_EXECUTE]: [
        UserRole.CONTRACTOR,
        UserRole.NOC,
        UserRole.SUPPORT,
        UserRole.TECHNICIAN,
      ],
    });
    for (const entry of ADR120_TEMPLATES) {
      if (entry.baseRoleConstraint === UserRole.ADMIN) continue;
      for (const key of entry.permissionKeys.filter((candidate) => touched.has(candidate))) {
        expect({ role: entry.baseRoleConstraint, key, inCeiling: true }).toEqual({
          role: entry.baseRoleConstraint,
          key,
          inCeiling: (SUSPENSION_CEILINGS[key] ?? []).includes(entry.baseRoleConstraint),
        });
      }
    }
  });
});

describe('migración 236 frente a la constante (ADR-120 ola 8)', () => {
  const olaKeys = new Set<string>(ACCESS_OLA8_236_CATALOG.map(([key]) => key));

  it('siembra las mismas claves, módulo, acción, descripción y finalidad', () => {
    expect(ACCESS_OLA8_236_CATALOG).toHaveLength(9);
    for (const [key, moduleKey, action, description, purpose] of ACCESS_OLA8_236_CATALOG) {
      expect(MOD00_ACCESS_V2_CATALOG.find((entry) => entry.permissionKey === key)).toMatchObject({
        moduleKey,
        action,
        description,
        availability: AccessPermissionAvailability.ASSIGNABLE,
      });
      expect(PERSONAL_DATA_PERMISSION_PURPOSES[key as AccessPermissionKey]).toBe(purpose);
    }
    // `down()` restaura lo que tenían en la V1 del catálogo las dos que ya existían.
    for (const [
      key,
      description,
      purpose,
      moduleKey,
      action,
    ] of ACCESS_OLA8_236_REDEFINED_PREVIOUS) {
      expect(MOD00_ACCESS_V1_CATALOG.find((entry) => entry.permissionKey === key)).toMatchObject({
        moduleKey,
        action,
        description,
      });
      expect(purpose).toBeNull();
    }
  });

  it('cada una de las 9 plantillas queda en la constante como la deja la 236', () => {
    // Lo que cada plantilla tenía de la ola antes de la 236 (la matriz V2 de la ola 7).
    const K = AccessPermissionKey;
    const before: Partial<Record<UserRole, string[]>> = {
      [UserRole.ADMIN]: [K.WFM_SCHEDULE_READ, K.WFM_SCHEDULE_MANAGE, K.WFM_WORK_ORDERS_EXECUTE],
      [UserRole.NOC]: [K.WFM_SCHEDULE_READ],
      [UserRole.SUPPORT]: [K.WFM_SCHEDULE_READ],
      [UserRole.TECHNICIAN]: [K.WFM_SCHEDULE_READ, K.WFM_WORK_ORDERS_EXECUTE],
      [UserRole.CONTRACTOR]: [K.WFM_SCHEDULE_READ, K.WFM_WORK_ORDERS_EXECUTE],
    };
    const touched = new Set<string>([...olaKeys, K.WFM_SCHEDULE_READ]);
    expect(ADR120_TEMPLATES).toHaveLength(9);
    for (const template of ADR120_TEMPLATES) {
      const role = template.baseRoleConstraint;
      expect({
        role,
        keys: template.permissionKeys.filter((key) => touched.has(key)).sort(),
      }).toEqual({
        role,
        keys: [
          ...new Set([...(before[role] ?? []), ...(ACCESS_OLA8_236_TEMPLATE_ADDED[role] ?? [])]),
        ].sort(),
      });
    }
  });
});

describe('permiso de cortesías (spec MOD14 2026-11-12 D5)', () => {
  const key = AccessPermissionKey.BILLING_COURTESIES_MANAGE;
  const granted = [UserRole.ADMIN, UserRole.ACCOUNTANT];

  it('no existe en el catálogo V1, como migration.import.manage', () => {
    expect(MOD00_ACCESS_V1_CATALOG.some((entry) => entry.permissionKey === key)).toBe(false);
    expect(
      MOD00_ACCESS_V1_CATALOG.some(
        (entry) => entry.permissionKey === AccessPermissionKey.MIGRATION_IMPORT_MANAGE,
      ),
    ).toBe(false);
    expect(Object.values(ROLE_ASSIGNABLE_PERMISSION_MATRIX).flat()).not.toContain(key);
  });

  it('es ASSIGNABLE en el catálogo V2 del módulo billing', () => {
    expect(MOD00_ACCESS_V2_CATALOG.find((entry) => entry.permissionKey === key)).toMatchObject({
      moduleKey: 'billing',
      action: 'courtesies.manage',
      availability: AccessPermissionAvailability.ASSIGNABLE,
      catalogVersion: AccessPermissionCatalogVersion.MOD00_ACCESS_V2,
    });
  });

  it('solo Administración y Contable lo pueden recibir y lo traen por defecto', () => {
    const holders = Object.values(UserRole)
      .filter((role) => ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[role].includes(key))
      .sort();
    expect(holders).toEqual([...granted].sort());
    const templates = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.filter((template) =>
      template.permissionKeys.includes(key),
    )
      .map((template) => template.baseRoleConstraint)
      .sort();
    expect(templates).toEqual([...granted].sort());
  });
});

describe('autoridad por permiso: ADMIN_ONLY y datos personales (ADR-120, PRD-MOD00 §4.3.5)', () => {
  const tenantMigration = (file: string): string =>
    readFileSync(
      join(__dirname, '../../../../../packages/database/src/migrations/tenant', file),
      'utf8',
    ).replace(/\s+/gu, ' ');

  it('el catálogo V2 marca ADMIN_ONLY exactamente las siete claves del contrato', () => {
    const adminOnly = MOD00_ACCESS_V2_CATALOG.filter(
      (entry) => entry.availability === AccessPermissionAvailability.ADMIN_ONLY,
    ).map((entry) => entry.permissionKey);
    expect(adminOnly.sort()).toEqual([...ADMIN_ONLY_PERMISSION_KEYS].sort());
  });

  it('el acceso completo de ADMIN es ASSIGNABLE ∪ ADMIN_ONLY y es su fila de la matriz', () => {
    const expected = MOD00_ACCESS_V2_CATALOG.filter(
      (entry) => entry.availability !== AccessPermissionAvailability.RESERVED,
    ).map((entry) => entry.permissionKey);
    expect([...ADMIN_FULL_ACCESS_PERMISSIONS].sort()).toEqual(expected.sort());
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.ADMIN]).toEqual([
      ...ADMIN_FULL_ACCESS_PERMISSIONS,
    ]);
    expect(ADMIN_FULL_ACCESS_PERMISSIONS).toEqual(
      expect.arrayContaining([...ADMIN_ONLY_PERMISSION_KEYS]),
    );
  });

  it('ninguna plantilla de sistema, «Administrador general» incluida, lleva claves ADMIN_ONLY', () => {
    for (const template of MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES) {
      expect(
        template.permissionKeys.filter((key) =>
          (ADMIN_ONLY_PERMISSION_KEYS as readonly string[]).includes(key),
        ),
      ).toEqual([]);
    }
  });

  it('cada plantilla de sistema tiene una finalidad sembrada de 20 a 500 caracteres', () => {
    for (const template of MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES) {
      expect(template.purpose?.trim().length ?? 0).toBeGreaterThanOrEqual(20);
      expect(template.purpose?.length ?? 0).toBeLessThanOrEqual(500);
    }
  });

  it('marca con dato personal las claves verificadas del addendum, y no el aviso de contratos', () => {
    const marked = Object.keys(PERSONAL_DATA_PERMISSION_PURPOSES);
    // 56: las 31 de la ola 0, menos crm.subscribers.manage y más 26 de la ola 1 (ADR-120).
    // 58: la ola 2 cambia migration.import.manage por clientes y usuarios, y suma la lectura
    // sensible de privacidad.
    // 68: la ola 4 suma 10 claves de tareas, órdenes y soporte (migración 232).
    // 79: la ola 5 suma 11 claves de oportunidades, contratos y cotizaciones (migración 233).
    // 86: la ola 7 suma 7 claves de usuarios, auditoría y terceros (migración 235).
    // 95: la ola 8 suma las 7 nuevas, `wfm.schedule.manage` y `wfm.work_orders.execute` (SR8-07).
    // 97: las dos de unidades móviles (migración 255): muestran quién integra cada una.
    expect(marked).toHaveLength(97);
    expect(marked).not.toContain(AccessPermissionKey.CRM_SUBSCRIBERS_MANAGE);
    expect(marked).not.toContain(AccessPermissionKey.CRM_CONTRACTS_PENDING_SIGNATURE_NOTIFY);
    const catalogKeys = new Set<string>(
      MOD00_ACCESS_V2_CATALOG.map((entry) => entry.permissionKey),
    );
    // crm.blocked_data.read vive en el catálogo por la migración 151, no por la constante.
    expect(marked.filter((key) => !catalogKeys.has(key))).toEqual([
      AccessPermissionKey.CRM_BLOCKED_DATA_READ,
    ]);
    for (const text of Object.values(PERSONAL_DATA_PERMISSION_PURPOSES)) {
      expect(text.length).toBeLessThanOrEqual(500);
    }
  });

  it('la migración 225 siembra las mismas finalidades que la constante', () => {
    const source = tenantMigration('225_access_personal_data_purpose.ts');
    // Las claves de la ola 1 las siembra la 228: `access-control.subscriber-keys.spec.ts`.
    // Las de la ola 2 las siembra la 230 (bloque «migración 230 frente a la constante»).
    const seededBy228 = new Set([
      ...CRM_SUBSCRIBERS_228_CATALOG.map(([key]) => key),
      ...OLA2_230_CATALOG.map(([key]) => key),
      ...ACCESS_OLA4_232_CATALOG.map(([key]) => key),
      ...ACCESS_OLA5_233_CATALOG.map(([key]) => key),
      ...ACCESS_OLA7_235_CATALOG.map(([key]) => key),
      ...ACCESS_OLA8_236_CATALOG.map(([key]) => key),
      ...MOBILE_UNITS_255_CATALOG.map(([key]) => key),
    ]);
    seededBy228.delete(AccessPermissionKey.CRM_SUBSCRIBERS_READ);
    // `users.read` ya lo sembraba la 225: la 235 solo cambia su descripción.
    seededBy228.delete(AccessPermissionKey.USERS_READ);
    for (const [key, text] of Object.entries(PERSONAL_DATA_PERMISSION_PURPOSES)) {
      if (seededBy228.has(key)) continue;
      expect(source).toContain(`'${key}', '${text}'`);
    }
    for (const template of ADR120_TEMPLATES) {
      expect(source).toContain(
        `'${template.name}', '${template.baseRoleConstraint}', '${template.purpose}'`,
      );
    }
  });

  it('la 226 pasa a ADMIN_ONLY las de gobierno y la 230, las dos de migración que la sustituyen', () => {
    const source = tenantMigration('226_access_admin_only_permissions.ts');
    const by230 = new Set(
      OLA2_230_CATALOG.filter(([, , , , availability]) => availability === 'ADMIN_ONLY').map(
        ([key]) => key,
      ),
    );
    const by235 = new Set(
      ACCESS_OLA7_235_CATALOG.filter(
        ([, , , , , availability]) => availability === 'ADMIN_ONLY',
      ).map(([key]) => key),
    );
    for (const key of ADMIN_ONLY_PERMISSION_KEYS) {
      if (by230.has(key) || by235.has(key)) continue;
      expect(source).toContain(`'${key}'`);
    }
    expect([...by230].sort()).toEqual(
      ADMIN_ONLY_PERMISSION_KEYS.filter((key) => key.startsWith('migration.')).sort(),
    );
    // La ola 7 añade `tenant.settings.manage` (D-5): la siembra la 235 como `ADMIN_ONLY`.
    expect([...by235]).toEqual([AccessPermissionKey.TENANT_SETTINGS_MANAGE]);
    expect(source).toContain(`'${AccessPermissionKey.MIGRATION_IMPORT_MANAGE}'`);
  });
});

describe('migración 249 frente a la constante (costos de inventario)', () => {
  it('las plantillas con la clave son ADMIN y las que ya ven compras; técnico no', () => {
    const templatesWith = (key: AccessPermissionKey) =>
      MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.filter((template) =>
        template.permissionKeys.includes(key),
      )
        .map((template) => template.baseRoleConstraint)
        .sort();
    const withCosts = templatesWith(AccessPermissionKey.INVENTORY_COSTS_READ);
    expect(withCosts).toEqual(templatesWith(AccessPermissionKey.INVENTORY_PURCHASING_READ));
    expect(withCosts).toEqual([
      UserRole.ADMIN,
      UserRole.AUDITOR,
      UserRole.NOC,
      UserRole.SUPPORT,
      UserRole.WAREHOUSE,
    ]);
  });
});

describe('migración 253 frente a la constante (categoría Compras y almacén)', () => {
  it('la plantilla y la matriz son las que siembra la migración, más la clave de la 255', () => {
    const template = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find(
      (entry) => entry.baseRoleConstraint === UserRole.WAREHOUSE,
    );
    expect(template).toEqual({
      name: WAREHOUSE_253_TEMPLATE.name,
      description: WAREHOUSE_253_TEMPLATE.description,
      purpose: WAREHOUSE_253_TEMPLATE.purpose,
      baseRoleConstraint: UserRole.WAREHOUSE,
      permissionKeys: [
        ...WAREHOUSE_253_TEMPLATE.keys,
        ...MOBILE_UNITS_255_TEMPLATE_ADDED[UserRole.WAREHOUSE]!,
      ],
    });
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2[UserRole.WAREHOUSE]).toEqual(
      template?.permissionKeys,
    );
    expect(ROLE_ASSIGNABLE_PERMISSION_MATRIX[UserRole.WAREHOUSE]).toEqual([]);
  });
});

describe('migración 255 frente a la constante (unidades móviles, ADR-123 D8)', () => {
  it('siembra las mismas claves, textos y finalidades', () => {
    for (const [key, moduleKey, action, description, purpose] of MOBILE_UNITS_255_CATALOG) {
      expect(MOD00_ACCESS_V2_CATALOG.find((entry) => entry.permissionKey === key)).toMatchObject({
        moduleKey,
        action,
        description,
      });
      expect(PERSONAL_DATA_PERMISSION_PURPOSES[key as AccessPermissionKey]).toBe(purpose);
    }
  });

  it('las plantillas con cada clave son las que añade la migración, y ninguna otra', () => {
    const templates = MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.flatMap((template) => {
      const keys = MOBILE_UNITS_255_CATALOG.map(([key]) => key as AccessPermissionKey).filter(
        (key) => template.permissionKeys.includes(key),
      );
      return keys.length > 0 ? [[template.baseRoleConstraint, keys]] : [];
    });
    expect(Object.fromEntries(templates)).toEqual(MOBILE_UNITS_255_TEMPLATE_ADDED);
  });
});
