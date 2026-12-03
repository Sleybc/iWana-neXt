import {
  AccessPermissionKey,
  PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP,
  UserRole,
} from '@iwana/shared';
import { PERMISSIONS_KEY } from '../../access-control/decorators/permissions.decorator';
import { AssuranceController } from '../../assurance/assurance.controller';
import { TicketsPortalSearchProvider } from '../../assurance/tickets-portal-search.provider';
import { categoriesHoldingAny } from '../../access-control/tests/category-keys';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator';
import { BillingDocumentsPortalSearchProvider } from '../../billing/billing-documents-portal-search.provider';
import { BillingDocumentsController } from '../../billing/documents/billing-documents.controller';
import { ContractsController } from '../../crm/contracts/contracts.controller';
import { ExpedientesController } from '../../crm/expedientes/expedientes.controller';
import { ContractsPortalSearchProvider } from '../../crm/portal-search/contracts-portal-search.provider';
import { OpportunitiesPortalSearchProvider } from '../../crm/portal-search/opportunities-portal-search.provider';
import { SubscribersPortalSearchProvider } from '../../crm/portal-search/subscribers-portal-search.provider';
import { SubscribersController } from '../../crm/subscribers/subscribers.controller';
import { InventoryController } from '../../inventory/inventory.controller';
import { SerializedAssetsPortalSearchProvider } from '../../inventory/portal-search/serialized-assets-portal-search.provider';
import { ExecutionOrdersPortalSearchProvider } from '../../tasks/execution-orders-portal-search.provider';
import { ExecutionOrdersController } from '../../tasks/execution-orders.controller';
import { UsersController } from '../../users/users.controller';
import { UsersPortalSearchProvider } from '../../users/users-portal-search.provider';
import {
  portalSearchPermissionKeys,
  type PortalSearchProvider,
} from '../ports/portal-search-provider.port';
import { PORTAL_SEARCH_ROLES } from './portal-search.controller';

const config = {
  getOrThrow: (key: string) => {
    if (key === 'MFA_ENCRYPTION_KEY' || key === 'PII_HASH_KEY') return 'ab'.repeat(32);
    throw new Error(`Configuración de prueba no reconocida: ${key}`);
  },
  get: () => undefined,
};

/**
 * ADR-119 D5: cada proveedor declara los mismos roles de tenant y permiso que el listado
 * canónico de su módulo. Si alguien cambia el decorador del listado, esta prueba falla.
 */
const cases: Array<[string, PortalSearchProvider, object, string]> = [
  [
    'user ← GET /users',
    new UsersPortalSearchProvider({} as never, config as never),
    UsersController.prototype,
    'findAll',
  ],
];

/**
 * ADR-120 ola 3 (D-7) y ola 4 (D-9): sin techo de roles; los gobierna el permiso, igual que su
 * listado canónico. Tickets y órdenes lo aceptan «cualquiera de» `read` o `read_assigned`.
 */
const permissionOnlyCases: Array<[string, PortalSearchProvider, object, string]> = [
  [
    'contract ← GET /crm/contracts',
    new ContractsPortalSearchProvider({} as never, {} as never),
    ContractsController.prototype,
    'findAll',
  ],
  [
    'opportunity ← GET /crm/expedientes',
    new OpportunitiesPortalSearchProvider({} as never, config as never, {} as never),
    ExpedientesController.prototype,
    'findAll',
  ],
  [
    'ticket ← GET /assurance/tickets',
    new TicketsPortalSearchProvider({} as never, {} as never),
    AssuranceController.prototype,
    'listTickets',
  ],
  [
    'execution_order ← GET /tasks/execution-orders',
    new ExecutionOrdersPortalSearchProvider({} as never, {} as never, {} as never, {} as never),
    ExecutionOrdersController.prototype,
    'list',
  ],
  [
    'invoice ← GET /billing/documents',
    new BillingDocumentsPortalSearchProvider({} as never, {} as never, {} as never),
    BillingDocumentsController.prototype,
    'list',
  ],
  [
    'equipment ← GET /inventory/assets',
    new SerializedAssetsPortalSearchProvider({} as never, {} as never),
    InventoryController.prototype,
    'listAssets',
  ],
];

const tenantRoles = new Set<string>(Object.values(UserRole));
const subscribers: PortalSearchProvider = new SubscribersPortalSearchProvider(
  {} as never,
  config as never,
  {} as never,
);

describe('Proveedores de búsqueda del portal ↔ listado canónico (ADR-119 D5)', () => {
  it.each(cases)('%s', (_label, provider, prototype, method) => {
    const handler = (prototype as Record<string, object>)[method]!;
    const roles = Reflect.getMetadata(ROLES_KEY, handler) as string[];
    const permissions = Reflect.getMetadata(PERMISSIONS_KEY, handler) as string[];

    // El endpoint del portal solo admite tenant: los roles de plataforma del listado no aplican.
    expect([...(provider.requiredRoles ?? [])].sort()).toEqual(
      roles.filter((role) => tenantRoles.has(role)).sort(),
    );
    expect(permissions).toEqual([...portalSearchPermissionKeys(provider)]);
  });

  it.each(permissionOnlyCases)(
    '%s: sin roles en ninguno de los dos y con el mismo permiso',
    (_l, provider, prototype, method) => {
      const handler = (prototype as Record<string, object>)[method]!;
      expect(provider.requiredRoles).toBeUndefined();
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toBeUndefined();
      expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
        ...portalSearchPermissionKeys(provider),
      ]);
    },
  );

  it('el contrato compartido ya no trae los grupos de contratos, oportunidades, facturas, equipos, tickets ni órdenes', () => {
    for (const group of [
      'contract',
      'opportunity',
      'invoice',
      'equipment',
      'ticket',
      'execution_order',
    ])
      expect(Object.keys(PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP)).not.toContain(group);
  });

  it.each(cases)('%s: requiredRoles es el contrato compartido', (_label, provider) => {
    const shared = PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP as Record<string, readonly UserRole[]>;
    expect(provider.requiredRoles).toBe(shared[provider.group]);
  });

  // ADR-120 ola 1: suscriptores sale del techo de roles; lo gobiernan `crm.subscribers.list` y
  // `lookup`, igual que el listado canónico `GET /crm/subscribers`, que ya no declara @Roles.
  it('subscriber ← GET /crm/subscribers: sin roles en ninguno de los dos y con el mismo permiso', () => {
    const handler = (SubscribersController.prototype as unknown as Record<string, object>)[
      'findAll'
    ]!;
    expect(subscribers.requiredRoles).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toBeUndefined();
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
      ...portalSearchPermissionKeys(subscribers),
    ]);
    expect(subscribers.requiredPermission).toBe(AccessPermissionKey.CRM_SUBSCRIBERS_LIST);
  });

  it('el contrato compartido ya no trae el grupo de suscriptores', () => {
    expect(Object.keys(PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP)).not.toContain('subscriber');
  });

  it('TECHNICIAN y AUDITOR no tienen el grupo de suscriptores: su plantilla no trae crm.subscribers.list', () => {
    const holders = categoriesHoldingAny(...portalSearchPermissionKeys(subscribers));
    expect(holders).not.toContain(UserRole.TECHNICIAN);
    expect(holders).not.toContain(UserRole.AUDITOR);
    expect(holders).toEqual([
      UserRole.ACCOUNTANT,
      UserRole.ADMIN,
      UserRole.NOC,
      UserRole.SALES,
      UserRole.SUPPORT,
    ]);
  });

  it('@Roles del endpoint conserva su techo hasta la ola 8: la unión de los proveedores con roles más los de facturas y equipos de 5a93937f (I-1)', () => {
    const union = new Set(cases.flatMap(([, provider]) => provider.requiredRoles ?? []));
    // D-7 y D-9: `invoice`, `equipment`, `ticket` y `execution_order` salen del contrato; su techo
    // anterior sigue en el endpoint como audiencia.
    // Ola 5 (D-5): `contract` y `opportunity` salen también; AUDITOR y SUPPORT quedan en la audiencia.
    for (const role of [
      UserRole.ACCOUNTANT,
      UserRole.SALES,
      UserRole.NOC,
      UserRole.TECHNICIAN,
      UserRole.CONTRACTOR,
      UserRole.AUDITOR,
      UserRole.SUPPORT,
    ])
      union.add(role);
    expect([...PORTAL_SEARCH_ROLES].sort()).toEqual([...union].sort());
    // Ningún rol que ningún listado canónico admite llega al servicio.
    expect(PORTAL_SEARCH_ROLES).not.toContain(UserRole.SUBSCRIBER);
    expect(PORTAL_SEARCH_ROLES).not.toContain(UserRole.HR);
  });

  it('los proveedores de B5 solo buscan identificadores, no texto libre', () => {
    for (const [label, provider] of [...cases, ...permissionOnlyCases]) {
      if (!/^(ticket|execution_order|invoice|equipment) /u.test(label)) continue;
      expect(provider.searchesText).toBe(false);
      expect(provider.identifierKinds.length).toBeGreaterThan(0);
    }
  });
});
