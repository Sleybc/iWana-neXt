import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  CustomerSegment,
  DocumentType,
  PersonType,
  PlatformRole,
  SubscriberStatus,
  UserRole,
  VatTreatment,
} from '@iwana/shared';
import { MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES } from '../../../access-control/access-control.constants';
import { describeFields } from '../../../access-control/tests/subscriber-surface-snapshot';
import type { JwtPayload } from '../../../auth/interfaces/jwt-payload.interface';
import {
  SUBSCRIBER_360_CONTRACT_FIELD_GROUPS,
  SUBSCRIBER_360_EXPEDIENTE_FIELD_GROUPS,
  SUBSCRIBER_LIST_FIELD_GROUPS,
  SUBSCRIBER_PORTAL_SEARCH_FIELD_GROUPS,
  SUBSCRIBER_RECORD_FIELD_GROUPS,
  subscriberProjectionAccess,
  type SubscriberProjectionAccess,
} from '../subscriber-projection';
import { SubscribersController } from '../subscribers.controller';

/**
 * ADR-120 ola 1 B2: proyección del suscriptor por permiso (D4, SR-04, SR-08, SR-09), búsqueda
 * por identificador (RF-ACC-33, SR-02, SR-12) y alta fuera de flujo por clave (SR-15). Las
 * llamadas son directas al handler con el acceso que el request le entrega.
 */
const K = AccessPermissionKey;
const SUBSCRIBER_ID = '00000000-0000-4000-a000-0000000000e1';
const TENANT = { tenantId: '00000000-0000-4000-a000-0000000000e2', schemaName: 'tenant_b2' };

function titular(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const at = new Date('2026-01-01T00:00:00.000Z');
  return {
    id: SUBSCRIBER_ID,
    tenantId: TENANT.tenantId,
    partyId: null,
    userId: null,
    personType: PersonType.NATURAL,
    customerSegment: CustomerSegment.RESIDENTIAL,
    vatTreatment: VatTreatment.STANDARD,
    documentType: DocumentType.CC,
    documentNumber: '1000000001',
    nit: '1000000001',
    nitVerificationDigit: '7',
    firstName: 'Titular',
    lastName: 'Ficticio',
    stratum: 3,
    birthDate: at,
    email: 'titular@example.invalid',
    emailEncrypted: 'cifrado',
    phone: '3000000001',
    phoneEncrypted: 'cifrado',
    altContactName: 'Contacto ficticio',
    altContactPhone: '3000000002',
    whatsapp: '3000000003',
    address: 'Dirección ficticia',
    neighborhood: 'Barrio ficticio',
    city: 'Ciudad ficticia',
    department: 'Departamento ficticio',
    postalCode: '000000',
    latitude: 4.1,
    longitude: -74.1,
    coverageNodeId: '00000000-0000-4000-a000-0000000000e3',
    manualOverrideReason: 'Motivo ficticio',
    externalId: 'ext-ficticio',
    rutResponsibilities: [],
    status: SubscriberStatus.ACTIVE,
    anonymizedAt: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

function view360(): Record<string, unknown> {
  return {
    subscriber: titular(),
    contacts: [],
    contracts: [
      {
        id: '00000000-0000-4000-a000-0000000000e4',
        status: 'ACTIVE',
        alias: 'Servicio ficticio',
        installationAddress: 'Instalación ficticia',
        installationCity: 'Ciudad ficticia',
        installationDepartment: 'Departamento ficticio',
        installationPostalCode: '000000',
        installationNotes: 'Nota de instalación ficticia',
        fiscalName: 'Nombre fiscal ficticio',
        fiscalDocument: '1000000001',
        fiscalAddress: 'Dirección fiscal ficticia',
      },
    ],
    quotes: [],
    habeasData: [],
    arcoRequests: [],
    privacyMarks: [],
    expedienteSummary: {
      id: '00000000-0000-4000-a000-0000000000e5',
      fullName: 'Titular Ficticio',
      status: 'CONVERTED',
      source: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      statusChangedAt: null,
      paymentMethod: null,
      billingCycle: null,
      fiscalName: 'Nombre fiscal ficticio',
      interestedPlanId: null,
      additionalProductIds: null,
      additionalServiceIds: null,
      commercialNotes: 'Nota comercial ficticia',
    },
    timelineSeed: [],
    provisioningReadiness: { status: 'APROVISIONADO' },
  };
}

function templateOf(role: UserRole): AccessPermissionKey[] {
  return [
    ...(MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES.find((t) => t.baseRoleConstraint === role)
      ?.permissionKeys ?? []),
  ];
}

const user = (role: string = UserRole.ADMIN, type: 'tenant' | 'platform' = 'tenant') =>
  ({ sub: '00000000-0000-4000-a000-0000000000e6', role, type, ...TENANT }) as unknown as JwtPayload;

function build() {
  const service = {
    findAll: jest.fn(async () => ({ data: [titular()], total: 1, meta: { page: 1, limit: 20 } })),
    search: jest.fn(async (_criteria: Record<string, unknown>) => [titular()]),
    findById: jest.fn(async () => titular()),
    get360View: jest.fn(async () => view360()),
    create: jest.fn(async () => titular()),
    updateSection: jest.fn(async () => titular()),
  };
  const audit = {
    log: jest.fn().mockResolvedValue(undefined),
    logWithin: jest.fn().mockResolvedValue(undefined),
  };
  // Transacción propia de la auditoría obligatoria (SEC-03).
  const queryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    query: jest.fn(),
    manager: {},
  };
  const limiter = { consume: jest.fn().mockResolvedValue({ allowed: true }) };
  const monitor = {
    recordAccess: jest.fn().mockResolvedValue(undefined),
    listRows: jest.fn().mockResolvedValue(undefined),
    lookup: jest.fn().mockResolvedValue(undefined),
  };
  const controller = new SubscribersController(
    service as never,
    audit as never,
    {} as never,
    { activeMarks: jest.fn().mockResolvedValue({}) } as never,
    { createQueryRunner: () => queryRunner } as never,
    undefined,
    undefined,
    limiter as never,
    monitor as never,
  );
  return { controller, service, audit, limiter, monitor };
}

const inTenant = <T>(run: () => Promise<T>) =>
  TenantContext.run({ ...TENANT, tenantSlug: 'b2' }, run);
const access = (keys: readonly AccessPermissionKey[], options = {}): SubscriberProjectionAccess =>
  subscriberProjectionAccess(keys, options);
/** Entradas `SubscriberLookup` escritas en la transacción propia de la auditoría. */
function lookupEntries(audit: ReturnType<typeof build>['audit']): Array<Record<string, unknown>> {
  return audit.logWithin.mock.calls
    .map(([entry]) => entry as { entityType: string; newValue: Record<string, unknown> })
    .filter((entry) => entry.entityType === 'SubscriberLookup')
    .map((entry) => entry.newValue);
}

const FULL_RECORD = [
  K.CRM_SUBSCRIBERS_READ,
  K.CRM_SUBSCRIBERS_CONTACT_READ,
  K.CRM_SUBSCRIBERS_ADDRESS_READ,
  K.CRM_SUBSCRIBERS_PERSONAL_READ,
  K.CRM_SUBSCRIBERS_DOCUMENT_READ,
];

describe('Proyección por permiso (ADR-120 D4)', () => {
  it('rol de empresa con list sin contact.list: el listado no trae el contacto; con contact.read la ficha sí', async () => {
    const { controller } = build();
    const custom = access([
      K.CRM_SUBSCRIBERS_LIST,
      K.CRM_SUBSCRIBERS_READ,
      K.CRM_SUBSCRIBERS_CONTACT_READ,
    ]);

    const list = await inTenant(() => controller.findAll(user(), custom));
    const record = await inTenant(() => controller.findById(SUBSCRIBER_ID, user(), custom));

    for (const field of ['phone', 'altContactPhone', 'whatsapp', 'email']) {
      expect(list.data[0]).not.toHaveProperty(field);
    }
    expect(list.data[0]).toMatchObject({ firstName: 'Titular' });
    expect(record.data).toMatchObject({
      email: 'titular@example.invalid',
      phone: '3000000001',
      whatsapp: '3000000003',
      altContactName: 'Contacto ficticio',
      altContactPhone: '3000000002',
      // Sin address.read ni personal.read esos grupos quedan en null.
      address: null,
      latitude: null,
      birthDate: null,
      manualOverrideReason: null,
    });
  });

  it('SALES (plantilla estándar) no ve el documento en el listado y sí en la ficha', async () => {
    const { controller } = build();
    const sales = access(templateOf(UserRole.SALES));

    const list = await inTenant(() => controller.findAll(user(UserRole.SALES), sales));
    const record = await inTenant(() =>
      controller.findById(SUBSCRIBER_ID, user(UserRole.SALES), sales),
    );

    expect(list.data[0]).not.toHaveProperty('documentNumber');
    expect(list.data[0]).not.toHaveProperty('nit');
    expect(record.data.documentNumber).toBe('1000000001');
  });

  it('SR-09: sin permisos efectivos en el request la ficha es la mínima', async () => {
    const { controller } = build();
    const { data } = await inTenant(() => controller.findById(SUBSCRIBER_ID, user(), access([])));
    expect(data).toMatchObject({
      id: SUBSCRIBER_ID,
      status: SubscriberStatus.ACTIVE,
      firstName: null,
      lastName: null,
      documentNumber: null,
      email: null,
      address: null,
      birthDate: null,
      stratum: null,
    });
    expect(JSON.stringify(data)).not.toContain('ficticio');
  });

  it('SR-09: la plataforma es la única excepción y ve todos los grupos, como hoy en el alta', async () => {
    const { controller } = build();
    const { data } = await inTenant(() =>
      controller.create(
        { personType: PersonType.NATURAL, documentNumber: '1000000001' } as never,
        user(PlatformRole.SYSTEM_ADMIN, 'platform'),
        access([], { platform: true }),
        { ip: null, headers: {} } as never,
      ),
    );
    expect(data).toMatchObject({
      documentNumber: '1000000001',
      email: 'titular@example.invalid',
      address: 'Dirección ficticia',
      birthDate: '2026-01-01',
    });
  });

  it('SR-08: la 360° aplica los grupos a los contratos y al resumen del expediente', async () => {
    const { controller } = build();
    const { data } = await inTenant(() =>
      controller.get360View(SUBSCRIBER_ID, user(), access([K.CRM_SUBSCRIBERS_READ])),
    );
    expect(data.contracts[0]).toMatchObject({
      alias: 'Servicio ficticio',
      fiscalName: 'Nombre fiscal ficticio',
      fiscalDocument: '••••••0001',
      installationAddress: null,
      installationCity: null,
      installationNotes: null,
      fiscalAddress: null,
    });
    expect(data.expedienteSummary).toMatchObject({
      fullName: 'Titular Ficticio',
      commercialNotes: null,
    });
  });

  it('SR-08: ningún campo de la ficha, la 360°, el listado o el portal queda sin grupo', async () => {
    const { controller } = build();
    const all = access([
      ...FULL_RECORD,
      K.CRM_SUBSCRIBERS_LIST,
      K.CRM_SUBSCRIBERS_LOOKUP,
      K.CRM_SUBSCRIBERS_CONTACT_LIST,
      K.CRM_SUBSCRIBERS_CONTACT_EMAIL_LIST,
      K.CRM_SUBSCRIBERS_ADDRESS_LIST,
      K.CRM_SUBSCRIBERS_DOCUMENT_LIST,
    ]);
    const roots = (value: unknown): string[] => [
      ...new Set(describeFields(value).map((path) => path.split(/[.=~[]/u)[0] ?? path)),
    ];

    const record = (await inTenant(() => controller.findById(SUBSCRIBER_ID, user(), all))).data;
    const full360 = (await inTenant(() => controller.get360View(SUBSCRIBER_ID, user(), all))).data;
    const list = (await inTenant(() => controller.findAll(user(), all))).data;

    const unclassified = [
      ...roots(record).filter((field) => !(field in SUBSCRIBER_RECORD_FIELD_GROUPS)),
      ...roots(full360.contracts[0]).filter((f) => !(f in SUBSCRIBER_360_CONTRACT_FIELD_GROUPS)),
      ...roots(full360.expedienteSummary).filter(
        (f) => !(f in SUBSCRIBER_360_EXPEDIENTE_FIELD_GROUPS),
      ),
      ...roots(list[0]).filter((field) => !(field in SUBSCRIBER_LIST_FIELD_GROUPS)),
    ];
    expect(unclassified).toEqual([]);
    // El ítem del portal se clasifica entero (el tipo lo obliga) y `municipality` y
    // `maskedDocument` tienen grupo (SR-08).
    expect(SUBSCRIBER_PORTAL_SEARCH_FIELD_GROUPS).toMatchObject({
      municipality: 'SURFACE',
      maskedDocument: 'SURFACE',
    });
    expect(SUBSCRIBER_LIST_FIELD_GROUPS.primaryService).toBe('SURFACE');
  });
});

describe('Búsqueda por identificador (RF-ACC-33, SR-02, SR-12)', () => {
  it('sin lookup, la búsqueda exacta responde 403 y no consulta ni consume el contador', async () => {
    const { controller, service, limiter } = build();
    await expect(
      inTenant(() =>
        controller.search(
          { documentNumber: '1000000001' },
          user(),
          access([K.CRM_SUBSCRIBERS_LIST]),
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.search).not.toHaveBeenCalled();
    expect(limiter.consume).not.toHaveBeenCalled();
  });

  it('sin lookup, la búsqueda libre no compara identificadores (matchIdentifiers: false)', async () => {
    const { controller, service, limiter } = build();
    await inTenant(() =>
      controller.search({ search: '10000000' }, user(), access([K.CRM_SUBSCRIBERS_LIST])),
    );
    expect(service.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ search: '10000000', matchIdentifiers: false }),
    );
    expect(limiter.consume).not.toHaveBeenCalled();
  });

  it('SEC-01: con lookup y término con forma de identificador, las coincidencias van por el camino exacto', async () => {
    const { controller, service, limiter, monitor, audit } = build();
    const result = await inTenant(() =>
      controller.search(
        { search: '1000000001' },
        user(),
        access([K.CRM_SUBSCRIBERS_LIST, K.CRM_SUBSCRIBERS_LOOKUP, K.PRIVACY_READ]),
      ),
    );

    // El listado no compara identificadores; las coincidencias salen aparte, solo id y nombre.
    expect(service.findAll).toHaveBeenCalledWith(
      expect.objectContaining({ search: '1000000001', matchIdentifiers: false }),
    );
    expect(result.identifierMatches).toEqual([
      { id: SUBSCRIBER_ID, displayName: 'Titular Ficticio' },
    ]);
    // Documento, NIT y teléfono por separado, sin bloqueados ni para quien puede verlos.
    expect(service.search.mock.calls.map(([criteria]) => criteria)).toEqual([
      { documentNumber: '1000000001', excludeBlocked: true, canSeeBlocked: false },
      { nit: '1000000001', excludeBlocked: true, canSeeBlocked: false },
      { phone: '1000000001', excludeBlocked: true, canSeeBlocked: false },
    ]);
    // Mismo contador por hora que la búsqueda exacta y el portal, una vez por búsqueda.
    expect(limiter.consume).toHaveBeenCalledTimes(1);
    expect(limiter.consume).toHaveBeenCalledWith(TENANT.tenantId, user().sub);
    expect(monitor.lookup).toHaveBeenCalledWith(user().sub);
    expect(lookupEntries(audit)).toEqual([
      {
        role: UserRole.ADMIN,
        surface: 'crm.subscribers.search.text',
        identifierKinds: ['documentNumber', 'nit', 'phone'],
        resultCount: 1,
        subscriberIds: [SUBSCRIBER_ID],
      },
    ]);
    expect(JSON.stringify(audit.logWithin.mock.calls)).not.toContain('1000000001');
  });

  it('SEC-01: un correo en la búsqueda libre busca por correo; como máximo 5 y sin anonimizados', async () => {
    const { controller, service, audit } = build();
    service.search.mockResolvedValueOnce([
      titular({ anonymizedAt: new Date() }),
      ...Array.from({ length: 6 }, (_, index) =>
        titular({ id: `00000000-0000-4000-a000-00000000010${index}` }),
      ),
    ]);
    const result = await inTenant(() =>
      controller.search(
        { search: 'titular@example.invalid' },
        user(),
        access([K.CRM_SUBSCRIBERS_LIST, K.CRM_SUBSCRIBERS_LOOKUP]),
      ),
    );

    expect(service.search).toHaveBeenCalledTimes(1);
    expect(service.search).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'titular@example.invalid' }),
    );
    expect(result.identifierMatches).toHaveLength(5);
    expect(result.identifierMatches?.map((item) => item.id)).not.toContain(SUBSCRIBER_ID);
    expect(result.identifierMatches?.every((item) => Object.keys(item).length === 2)).toBe(true);
    expect(lookupEntries(audit)).toEqual([
      expect.objectContaining({
        surface: 'crm.subscribers.search.text',
        identifierKinds: ['email'],
        resultCount: 5,
      }),
    ]);
  });

  it('SEC-01: con lookup y término de nombre no busca por identificador ni consume el contador', async () => {
    const { controller, service, limiter } = build();
    const result = await inTenant(() =>
      controller.search(
        { search: 'Titular' },
        user(),
        access([K.CRM_SUBSCRIBERS_LIST, K.CRM_SUBSCRIBERS_LOOKUP]),
      ),
    );
    expect(result.identifierMatches).toBeUndefined();
    expect(service.search).not.toHaveBeenCalled();
    expect(limiter.consume).not.toHaveBeenCalled();
  });

  it('SEC-03: si la auditoría de la búsqueda por identificador falla, 503 y no responde resultados', async () => {
    const { controller, audit } = build();
    audit.logWithin.mockRejectedValueOnce(new Error('auditoría caída'));
    await expect(
      inTenant(() =>
        controller.search(
          { documentNumber: '1000000001' },
          user(),
          access([K.CRM_SUBSCRIBERS_LIST, K.CRM_SUBSCRIBERS_LOOKUP]),
        ),
      ),
    ).rejects.toMatchObject({ response: { code: 'PRIVACY_AUDIT_UNAVAILABLE' } });
  });

  it('con lookup responde solo id y nombre, y audita también sin resultados y sin el término', async () => {
    const { controller, service, audit } = build();
    const lookup = access([K.CRM_SUBSCRIBERS_LIST, K.CRM_SUBSCRIBERS_LOOKUP]);

    const found = await inTenant(() => controller.search({ phone: '3000000001' }, user(), lookup));
    service.search.mockResolvedValueOnce([]);
    const empty = await inTenant(() =>
      controller.search({ email: 'nadie@example.invalid' }, user(), lookup),
    );

    expect(found.data).toEqual([{ id: SUBSCRIBER_ID, displayName: 'Titular Ficticio' }]);
    expect(empty.data).toEqual([]);
    expect(lookupEntries(audit)).toEqual([
      expect.objectContaining({
        surface: 'crm.subscribers.search',
        identifierKinds: ['phone'],
        resultCount: 1,
        subscriberIds: [SUBSCRIBER_ID],
      }),
      expect.objectContaining({ identifierKinds: ['email'], resultCount: 0, subscriberIds: [] }),
    ]);
    const serialized = JSON.stringify(audit.logWithin.mock.calls);
    expect(serialized).not.toContain('3000000001');
    expect(serialized).not.toContain('nadie@example.invalid');
  });

  it('un titular anonimizado o bloqueado responde igual que uno inexistente, para cualquier lector', async () => {
    const { controller, service } = build();
    service.search.mockResolvedValueOnce([titular({ anonymizedAt: new Date() })]);
    const result = await inTenant(() =>
      controller.search(
        { documentNumber: '1000000001' },
        user(),
        access([K.CRM_SUBSCRIBERS_LIST, K.CRM_SUBSCRIBERS_LOOKUP, K.PRIVACY_READ]),
      ),
    );
    expect(result.data).toEqual([]);
    expect(service.search).toHaveBeenCalledWith(
      expect.objectContaining({ excludeBlocked: true, canSeeBlocked: false }),
    );
  });

  it('pasado el contador por hora responde 429 sin consultar', async () => {
    const { controller, service, limiter } = build();
    limiter.consume.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 60 });
    const error = await inTenant(() =>
      controller.search(
        { nit: '1000000001' },
        user(),
        access([K.CRM_SUBSCRIBERS_LIST, K.CRM_SUBSCRIBERS_LOOKUP]),
      ),
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'SUBSCRIBER_LOOKUP_RATE_LIMITED',
    });
    expect(service.search).not.toHaveBeenCalled();
  });
});

describe('Guardado por sección con token de plataforma (SEC-02)', () => {
  const platform = (role: PlatformRole) => user(role, 'platform');
  const platformAccess = () => subscriberProjectionAccess([], { platform: true });
  const recordAccessEntries = (audit: ReturnType<typeof build>['audit']) =>
    audit.log.mock.calls
      .map(([entry]) => entry as { action: string; newValue: Record<string, unknown> })
      .filter((entry) => entry.action === 'RECORD_ACCESS')
      .map((entry) => entry.newValue);

  it.each([PlatformRole.SYSTEM_ADMIN, PlatformRole.IWANA_SUPPORT])(
    '%s ve el documento completo solo si lo escribió en esta petición, y queda registrado',
    async (role) => {
      const { controller, audit } = build();
      const written = await inTenant(() =>
        controller.updateSection(
          SUBSCRIBER_ID,
          'identification',
          { documentNumber: '1000000001' },
          platform(role),
          platformAccess(),
        ),
      );
      const other = await inTenant(() =>
        controller.updateSection(
          SUBSCRIBER_ID,
          'contact',
          { firstName: 'Otro' },
          platform(role),
          platformAccess(),
        ),
      );

      expect(written.data).toMatchObject({
        documentNumber: '1000000001',
        documentNumberRestricted: false,
      });
      expect(other.data).toMatchObject({ documentNumberRestricted: true });
      expect(JSON.stringify(other.data)).not.toContain('1000000001');
      expect(recordAccessEntries(audit)).toEqual([
        expect.objectContaining({ role, documentNumberAccess: 'FULL' }),
        expect.objectContaining({ role, documentNumberAccess: 'MASKED' }),
      ]);
    },
  );

  it('payload vacío: 400 sin guardar ni registrar', async () => {
    const { controller, service, audit } = build();
    await expect(
      inTenant(() =>
        controller.updateSection(
          SUBSCRIBER_ID,
          'contact',
          {},
          platform(PlatformRole.SYSTEM_ADMIN),
          platformAccess(),
        ),
      ),
    ).rejects.toMatchObject({ response: { code: 'VALIDATION_ERROR' } });
    expect(service.updateSection).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('un usuario de empresa no deja registro de lectura y su documento sigue su permiso', async () => {
    const { controller, audit } = build();
    const result = await inTenant(() =>
      controller.updateSection(
        SUBSCRIBER_ID,
        'contact',
        { firstName: 'Otro' },
        user(),
        access([K.CRM_SUBSCRIBERS_CREATE, ...FULL_RECORD]),
      ),
    );
    expect(result.data).toMatchObject({ documentNumber: '1000000001' });
    expect(recordAccessEntries(audit)).toEqual([]);
  });
});

describe('Alta fuera de flujo por clave (SR-15)', () => {
  const dto = { personType: PersonType.JURIDICA, manualOverrideReason: 'Motivo suficiente' };

  it('con create y sin override responde 403 aunque el rol sea ADMIN', async () => {
    const { controller, service } = build();
    await expect(
      inTenant(() =>
        controller.create(dto as never, user(), access([K.CRM_SUBSCRIBERS_CREATE]), {
          headers: {},
        } as never),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('con override la decide la clave, sea cual sea el rol', async () => {
    const { controller, service } = build();
    await inTenant(() =>
      controller.create(
        dto as never,
        user(UserRole.SALES),
        access([K.CRM_SUBSCRIBERS_CREATE, K.CRM_SUBSCRIBERS_OVERRIDE]),
        { headers: {} } as never,
      ),
    );
    expect(service.create).toHaveBeenCalled();
  });

  it('en plataforma conserva lo de hoy: SYSTEM_ADMIN sí, IWANA_SUPPORT no', async () => {
    const { controller } = build();
    const platform = access([], { platform: true });
    await expect(
      inTenant(() =>
        controller.create(dto as never, user(PlatformRole.IWANA_SUPPORT, 'platform'), platform, {
          headers: {},
        } as never),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      inTenant(() =>
        controller.create(dto as never, user(PlatformRole.SYSTEM_ADMIN, 'platform'), platform, {
          headers: {},
        } as never),
      ),
    ).resolves.toBeDefined();
  });
});

describe('Avisos de lectura (SR-13)', () => {
  it('la ficha cuenta el suscriptor y el listado sus filas', async () => {
    const { controller, monitor } = build();
    await inTenant(() => controller.findById(SUBSCRIBER_ID, user(), access(FULL_RECORD)));
    await inTenant(() => controller.findAll(user(), access([K.CRM_SUBSCRIBERS_LIST])));
    expect(monitor.recordAccess).toHaveBeenCalledWith(user().sub, SUBSCRIBER_ID);
    expect(monitor.listRows).toHaveBeenCalledWith(user().sub, 1);
  });
});
