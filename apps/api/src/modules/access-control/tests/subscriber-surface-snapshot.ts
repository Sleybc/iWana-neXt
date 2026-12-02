import { TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  CustomerSegment,
  DocumentType,
  PersonType,
  SubscriberStatus,
  TaxRegime,
  VatResponsibility,
  VatTreatment,
} from '@iwana/shared';
import { encryptAes256Gcm, loadPiiAesGcmKeyPair } from '../../../common/crypto/aes-gcm.util';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { SubscribersPortalSearchProvider } from '../../crm/portal-search/subscribers-portal-search.provider';
import {
  subscriberProjectionAccess,
  type SubscriberProjectionAccess,
} from '../../crm/subscribers/subscriber-projection';
import { SubscribersController } from '../../crm/subscribers/subscribers.controller';

/**
 * Foto de campos y modos de búsqueda del suscriptor por categoría (ADR-120 D7.3, ola 1 B1).
 * Ejecuta los handlers reales de ficha, 360, listado y búsqueda, y el proveedor de la búsqueda
 * del portal, con servicios de prueba que devuelven un titular de persona natural sin marcas,
 * con todos los campos llenos de valores ficticios. Cada campo de salida se anota como:
 * - `ruta`: sale el valor del registro;
 * - `ruta~masked`: sale enmascarado;
 * - `ruta=true|false`: bandera booleana;
 * - ausente: no sale, o sale nulo o vacío.
 *
 * Una superficie es `null` si la ruta no admite la categoría (lo decide la foto de rutas).
 *
 * Ola 1 B2: los handlers reciben el acceso que dejan el guard y el interceptor de alcance. Con
 * solo `read_assigned` la ficha y la 360° se calculan sobre un suscriptor asignado y llevan la
 * marca `scope=ASSIGNED`; sin asignación responden el 404 de un id inexistente.
 */

export interface SubscriberSurfaceSnapshot {
  list: string[] | null;
  searchText: string[] | null;
  searchExact: string[] | null;
  record: string[] | null;
  record360: string[] | null;
  portalSearch: string[] | null;
  /**
   * `list:text:name`, `list:text:identifier` (el listado compara identificadores),
   * `list:text:identifier:lookup` (coincidencias por identificador aparte, solo id y nombre),
   * `list:exact:<campo>`, `portal:text`, `portal:<tipo>`.
   */
  searchModes: string[];
}

/** Rutas que abren cada superficie, con su id en la foto de rutas. */
export const SUBSCRIBER_SURFACE_ROUTES = {
  list: 'GET /crm/subscribers',
  search: 'POST /crm/subscribers/search',
  record: 'GET /crm/subscribers/:id',
  record360: 'GET /crm/subscribers/:id/360',
} as const;

const SUBSCRIBER_ID = '00000000-0000-4000-a000-0000000000c1';
const PARTY_ID = '00000000-0000-4000-a000-0000000000c2';
const TENANT = { tenantId: '00000000-0000-4000-a000-0000000000c3', schemaName: 'tenant_snapshot' };
const DOCUMENT_SENTINEL = '1000000001';
const config = { getOrThrow: () => 'ab'.repeat(32), get: () => undefined };

/** Titular ficticio: cada campo personal lleva un valor propio para distinguirlo en la salida. */
function sentinelSubscriber(): Record<string, unknown> {
  const at = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: SUBSCRIBER_ID,
    tenantId: TENANT.tenantId,
    userId: null,
    partyId: PARTY_ID,
    personType: PersonType.NATURAL,
    customerSegment: CustomerSegment.RESIDENTIAL,
    documentType: DocumentType.CC,
    documentNumberEncrypted: 'enc:document',
    documentNumber: DOCUMENT_SENTINEL,
    email: 's.email@example.test',
    phone: 's:phone',
    altContactPhone: 's:altContactPhone',
    firstName: 's:firstName',
    lastName: 's:lastName',
    stratum: 3,
    birthDate: at,
    nit: '2000000002',
    nitVerificationDigit: '7',
    businessName: 's:businessName',
    commercialName: 's:commercialName',
    legalRepresentativeId: null,
    legalRepresentativePartyId: '00000000-0000-4000-a000-0000000000c4',
    legalRepresentativeDisplayName: 's:legalRepresentative',
    emailEncrypted: 'enc:email',
    phoneEncrypted: 'enc:phone',
    altContactName: 's:altContactName',
    altContactPhoneEncrypted: 'enc:altContactPhone',
    whatsapp: 's:whatsapp',
    vatTreatment: VatTreatment.STANDARD,
    vatResponsibility: VatResponsibility.NO_RESPONSABLE,
    rutResponsibilities: ['R-99-PN'],
    taxRegime: TaxRegime.SIMPLIFIED,
    address: 's:address',
    neighborhood: 's:neighborhood',
    city: 's:city',
    department: 's:department',
    postalCode: 's:postalCode',
    latitude: 4.1,
    longitude: -74.1,
    coverageNodeId: '00000000-0000-4000-a000-0000000000c5',
    expedienteId: '00000000-0000-4000-a000-0000000000c6',
    convertedAt: at,
    anonymizedAt: null,
    anonymizedRequestId: null,
    activatedAt: at,
    manualOverrideReason: 's:manualOverrideReason',
    status: SubscriberStatus.ACTIVE,
    externalId: 's:externalId',
    createdBy: '00000000-0000-4000-a000-0000000000c7',
    createdAt: at,
    updatedAt: at,
    deletedAt: null,
    hasLiveContracts: true,
    otherLiveServicesCount: 1,
    primaryService: {
      contractId: '00000000-0000-4000-a000-0000000000c8',
      city: 's:primaryService.city',
      alias: 's:primaryService.alias',
    },
  };
}

function sentinel360(): Record<string, unknown> {
  return {
    subscriber: sentinelSubscriber(),
    contacts: [],
    contracts: [
      {
        id: '00000000-0000-4000-a000-0000000000c9',
        installationAddress: 's:installationAddress',
        installationCity: 's:installationCity',
        installationDepartment: 's:installationDepartment',
        installationPostalCode: 's:installationPostalCode',
        installationNotes: 's:installationNotes',
        fiscalName: 's:fiscalName',
        fiscalDocument: '3000000003',
        fiscalAddress: 's:fiscalAddress',
        status: 'ACTIVE',
      },
    ],
    quotes: [{ id: '00000000-0000-4000-a000-0000000000ca', status: 'SENT', monthlyAmount: 1 }],
    habeasData: [{ id: '00000000-0000-4000-a000-0000000000cb' }],
    arcoRequests: [{ id: '00000000-0000-4000-a000-0000000000cc' }],
    privacyMarks: [],
    expedienteSummary: {
      id: '00000000-0000-4000-a000-0000000000c6',
      fullName: 's:expediente.fullName',
      status: 'CONVERTED',
      source: 's:source',
      createdAt: '2026-01-01T00:00:00.000Z',
      statusChangedAt: null,
      paymentMethod: 's:paymentMethod',
      billingCycle: 's:billingCycle',
      fiscalName: 's:expediente.fiscalName',
      interestedPlanId: null,
      additionalProductIds: null,
      additionalServiceIds: null,
      commercialNotes: 's:commercialNotes',
    },
    timelineSeed: [],
    provisioningReadiness: { status: 'APROVISIONADO' },
  };
}

/** Rutas `a.b[].c` de los valores no vacíos de la salida, anotadas según la cabecera. */
export function describeFields(value: unknown, prefix = ''): string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    return value.length === 0 ? [] : describeFields(value[0], `${prefix}[]`);
  }
  if (value instanceof Date) return [prefix];
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .flatMap(([key, nested]) => describeFields(nested, prefix ? `${prefix}.${key}` : key))
      .sort();
  }
  if (typeof value === 'boolean') return [`${prefix}=${value}`];
  if (typeof value === 'string' && value.includes('•')) return [`${prefix}~masked`];
  return [prefix];
}

interface SurfaceAccess {
  list: boolean;
  search: boolean;
  record: boolean;
  record360: boolean;
  portalSearch: boolean;
}

/** Acceso como lo deja el request: `assigned` solo si el alcance es «asignados» (SR-03). */
function accessFor(permissions: readonly AccessPermissionKey[]): SubscriberProjectionAccess {
  return subscriberProjectionAccess(permissions, {
    assigned: readScopeOf(permissions) === 'ASSIGNED' ? true : undefined,
  });
}

function readScopeOf(permissions: readonly AccessPermissionKey[]): 'ALL' | 'ASSIGNED' | null {
  if (permissions.includes(AccessPermissionKey.CRM_SUBSCRIBERS_READ)) return 'ALL';
  if (permissions.includes(AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED)) return 'ASSIGNED';
  return null;
}

interface Harness {
  controller: SubscribersController;
  access: SubscriberProjectionAccess;
  /** Opciones con que el handler llamó al servicio, por método. */
  calls: Array<{ method: 'findAll' | 'search'; options: Record<string, unknown> }>;
}

function harness(permissions: readonly AccessPermissionKey[]): Harness {
  const calls: Harness['calls'] = [];
  const service = {
    findAll: (options: Record<string, unknown>) => {
      calls.push({ method: 'findAll', options });
      return Promise.resolve({
        data: [sentinelSubscriber()],
        total: 1,
        meta: { page: 1, limit: 20, total: 1 },
      });
    },
    search: (options: Record<string, unknown>) => {
      calls.push({ method: 'search', options });
      return Promise.resolve([sentinelSubscriber()]);
    },
    findById: () => Promise.resolve(sentinelSubscriber()),
    get360View: () => Promise.resolve(sentinel360()),
  };
  // La auditoría obligatoria de la búsqueda por identificador va en su propia transacción.
  const queryRunner = {
    connect: () => Promise.resolve(),
    startTransaction: () => Promise.resolve(),
    commitTransaction: () => Promise.resolve(),
    rollbackTransaction: () => Promise.resolve(),
    release: () => Promise.resolve(),
    query: () => Promise.resolve([]),
    manager: {},
  };
  const controller = new SubscribersController(
    service as never,
    { log: () => Promise.resolve(undefined), logWithin: () => Promise.resolve(undefined) } as never,
    {} as never,
    { activeMarks: () => Promise.resolve({}) } as never,
    { createQueryRunner: () => queryRunner } as never,
    undefined,
    undefined,
    { consume: () => Promise.resolve({ allowed: true }) } as never,
  );
  return { controller, calls, access: accessFor(permissions) };
}

function actor(role: string): JwtPayload {
  return {
    sub: '00000000-0000-4000-a000-0000000000cd',
    email: 'hash',
    role,
    tenantId: TENANT.tenantId,
    schemaName: TENANT.schemaName,
    jti: 'snapshot',
    type: 'tenant',
  } as JwtPayload;
}

const EXACT_CRITERIA = ['documentNumber', 'email', 'nit', 'phone'] as const;

async function portalSearchItem(permissions: readonly AccessPermissionKey[]): Promise<string[]> {
  const encrypted = encryptAes256Gcm(DOCUMENT_SENTINEL, loadPiiAesGcmKeyPair(config).activeKey);
  const row = {
    id: SUBSCRIBER_ID,
    person_type: PersonType.NATURAL,
    status: SubscriberStatus.ACTIVE,
    first_name: 's:firstName',
    last_name: 's:lastName',
    business_name: null,
    nit: null,
    document_number_encrypted: encrypted,
    anonymized_at: null,
    blocked: false,
    municipality: 's:municipality',
    matched_by: 'document',
    total: '1',
  };
  const queryRunner = {
    connect: () => Promise.resolve(),
    startTransaction: () => Promise.resolve(),
    commitTransaction: () => Promise.resolve(),
    rollbackTransaction: () => Promise.resolve(),
    release: () => Promise.resolve(),
    query: (sql: string) => Promise.resolve(sql.includes('FROM subscribers') ? [row] : []),
    manager: {},
  };
  const provider = new SubscribersPortalSearchProvider(
    { createQueryRunner: () => queryRunner } as never,
    config as never,
    { partyIdsWithActiveMark: () => Promise.resolve([]) } as never,
    { logWithin: () => Promise.resolve(undefined) } as never,
  );
  const result = await provider.search({
    query: {
      normalized: DOCUMENT_SENTINEL,
      text: null,
      identifiers: new Map([['document', DOCUMENT_SENTINEL]]),
      kind: 'document',
      personal: true,
    } as never,
    actor: { userId: 'snapshot', role: 'ADMIN', permissions: new Set(permissions) } as never,
    limit: 10,
    budgetMs: 1_000,
  });
  return describeFields(result.items[0]);
}

export async function buildSubscriberSurface(
  role: string,
  permissions: readonly AccessPermissionKey[],
  access: SurfaceAccess,
): Promise<SubscriberSurfaceSnapshot> {
  return TenantContext.run({ ...TENANT, tenantSlug: 'snapshot' }, async () => {
    const user = actor(role);
    const modes: string[] = [];
    const surface: SubscriberSurfaceSnapshot = {
      list: null,
      searchText: null,
      searchExact: null,
      record: null,
      record360: null,
      portalSearch: null,
      searchModes: modes,
    };

    if (access.list) {
      const list = harness(permissions);
      surface.list = describeFields((await list.controller.findAll(user, list.access)).data);
    }
    if (access.search) {
      const text = harness(permissions);
      surface.searchText = describeFields(
        (await text.controller.search({ search: 's:firstName' }, user, text.access)).data,
      );
      const call = text.calls.find((entry) => entry.method === 'findAll');
      if (call?.options['search'] !== undefined) {
        modes.push('list:text:name');
        // Antes de la ola 1 el listado comparaba identificadores en la búsqueda libre; con
        // `matchIdentifiers: false` (SR-02, SEC-01) ya no.
        if (call.options['matchIdentifiers'] !== false) modes.push('list:text:identifier');
      }
      // Término libre con forma de identificador: con `lookup`, sus coincidencias van por el
      // camino de la búsqueda exacta (SEC-01).
      const identifierText = harness(permissions);
      await identifierText.controller.search(
        { search: DOCUMENT_SENTINEL },
        user,
        identifierText.access,
      );
      if (identifierText.calls.some((entry) => entry.method === 'search')) {
        modes.push('list:text:identifier:lookup');
      }
      for (const criterion of EXACT_CRITERIA) {
        const exact = harness(permissions);
        // Sin `lookup` la búsqueda exacta responde 403 y no consulta el servicio.
        const data = await exact.controller
          .search({ [criterion]: 's:value' } as never, user, exact.access)
          .then((result) => result.data)
          .catch(() => null);
        if (exact.calls.some((entry) => entry.method === 'search')) {
          modes.push(`list:exact:${criterion}`);
        }
        if (criterion === 'documentNumber') {
          surface.searchExact = data === null ? ['forbidden'] : describeFields(data);
        }
      }
    }
    const scopeMark = readScopeOf(permissions) === 'ASSIGNED' ? ['scope=ASSIGNED'] : [];
    if (access.record) {
      const record = harness(permissions);
      surface.record = [
        ...scopeMark,
        ...describeFields(
          (await record.controller.findById(SUBSCRIBER_ID, user, record.access)).data,
        ),
      ];
    }
    if (access.record360) {
      const record360 = harness(permissions);
      surface.record360 = [
        ...scopeMark,
        ...describeFields(
          (await record360.controller.get360View(SUBSCRIBER_ID, user, record360.access)).data,
        ),
      ];
    }
    if (access.portalSearch) {
      surface.portalSearch = await portalSearchItem(permissions);
      const provider = new SubscribersPortalSearchProvider(
        {} as never,
        config as never,
        {} as never,
      );
      if (provider.searchesText) modes.push('portal:text');
      modes.push(...provider.identifierKinds.map((kind) => `portal:${kind}`));
    }
    modes.sort();
    return surface;
  });
}
