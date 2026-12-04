/**
 * ADR-119 §B4 — búsqueda del portal contra PostgreSQL real: orquestador, proveedores de CRM y
 * usuarios, exclusión Habeas Data en el SQL, presupuesto con `statement_timeout` y auditoría D9.
 * Los permisos efectivos, las marcas de privacidad y el límite de uso son dobles: aquí se prueba
 * el corte por rol del listado canónico y la exclusión en SQL, no esos servicios.
 */
import { randomUUID } from 'node:crypto';
import { ForbiddenException, HttpException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { DiscoveryService } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AuditLog, dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  findPortalSearchForbiddenKeys,
  PortalSearchResponseSchema,
  UserRole,
  type PortalSearchResult,
} from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { encryptAes256Gcm, parseEncryptionKeyHex } from '../../../common/crypto/aes-gcm.util';
import { hashDocumentNumber } from '../../../common/crypto/hash-document.util';
import { hashEmail } from '../../../common/crypto/hash-email.util';
import { hmacPii } from '../../../common/crypto/pii-hash-key.util';
import { AuditService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ContractsPortalSearchProvider } from '../../crm/portal-search/contracts-portal-search.provider';
import { OpportunitiesPortalSearchProvider } from '../../crm/portal-search/opportunities-portal-search.provider';
import { SubscribersPortalSearchProvider } from '../../crm/portal-search/subscribers-portal-search.provider';
import { UsersPortalSearchProvider } from '../../users/users-portal-search.provider';
import {
  applyPortalSearchStatementTimeout,
  type PortalSearchExecution,
  type PortalSearchProvider,
} from '../ports/portal-search-provider.port';
import { PortalSearchProviderRegistry } from './portal-search-provider.registry';
import type { PortalSearchRateDecision } from './portal-search-rate-limiter.service';
import { PortalSearchService } from './portal-search.service';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('Búsqueda del portal: DB_NAME debe ser test o iwana_it_*.');
}
jest.setTimeout(900_000);

const tenantId = randomUUID();
const tenantSlug = `portal-search-${tenantId.slice(0, 8)}`;
const schemaName = ephemeralSchemaName('tenant_portal_search_');
const encryptionKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const hashKeyHex = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
const hashKey = Buffer.from(hashKeyHex, 'hex');
const config = {
  getOrThrow: (key: string) => {
    if (key === 'MFA_ENCRYPTION_KEY') return encryptionKeyHex;
    if (key === 'PII_HASH_KEY') return hashKeyHex;
    throw new Error('Configuración de prueba no reconocida.');
  },
  get: () => undefined,
} as unknown as ConfigService;

// Datos sintéticos: ningún documento, teléfono ni correo real.
const blockedPartyId = randomUUID();
const visible = { id: randomUUID(), document: '10.000.001', phone: '3000000001' };
const blocked = { id: randomUUID(), document: '20000002', phone: '+573000000001' };
const anonymized = { id: randomUUID(), document: '30000003' };
const literal = { id: randomUUID() };
const visibleEmail = 'titular.visible@example.invalid';
const operatorEmail = 'operadora.sintetica@example.invalid';
const openExpediente = { id: randomUUID(), document: '40000004' };
const blockedExpediente = { id: randomUUID() };
// Oportunidad de la misma persona que el suscriptor visible: comparten documento (B7 H4).
const sharedExpediente = { id: randomUUID() };
const operatorUserId = randomUUID();

const ids = {
  support: randomUUID(),
  supportPrivacy: randomUUID(),
  technician: randomUUID(),
  auditor: randomUUID(),
  admin: randomUUID(),
  sales: randomUUID(),
  supportNoLookup: randomUUID(),
};
const permissionsByUser = new Map<string, AccessPermissionKey[]>([
  // SUPPORT busca por identificador con `lookup`, como su plantilla (ADR-120 ola 1).
  [
    ids.support,
    [
      AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
      AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
      AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      AccessPermissionKey.CRM_CONTRACTS_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST,
    ],
  ],
  [
    ids.supportPrivacy,
    [
      AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
      AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
      AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      AccessPermissionKey.CRM_CONTRACTS_READ,
      AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_LIST,
      AccessPermissionKey.PRIVACY_READ,
    ],
  ],
  // El perfil del técnico y del auditor incluye la lectura de suscriptores; sin techo de roles (ADR-120
  // ola 1) la clave decide, y ambos reciben el grupo.
  [
    ids.technician,
    [AccessPermissionKey.CRM_SUBSCRIBERS_LIST, AccessPermissionKey.CRM_EXPEDIENTES_READ],
  ],
  [
    ids.auditor,
    [
      AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
      AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      AccessPermissionKey.CRM_CONTRACTS_READ,
    ],
  ],
  [ids.admin, [AccessPermissionKey.USERS_READ]],
  // Rol de empresa con el listado y sin `lookup` (ADR-120 SR-02).
  [
    ids.supportNoLookup,
    [
      AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
      AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      AccessPermissionKey.CRM_CONTRACTS_READ,
    ],
  ],
  [
    ids.sales,
    [
      AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
      AccessPermissionKey.CRM_EXPEDIENTES_READ,
      AccessPermissionKey.CRM_EXPEDIENTES_LIST,
      AccessPermissionKey.CRM_CONTRACTS_READ,
    ],
  ],
]);

function tenantActor(id: string, role: UserRole): JwtPayload {
  return { sub: id, email: 'hash', role, tenantId, schemaName, jti: randomUUID(), type: 'tenant' };
}

/** Proveedor de prueba que agota el presupuesto dentro de su transacción (D7). */
const slowProvider: PortalSearchProvider = {
  group: 'ticket',
  requiredRoles: [UserRole.SUPPORT],
  requiredPermission: AccessPermissionKey.CRM_SUBSCRIBERS_LIST,
  identifierKinds: [],
  searchesText: true,
  async search({ budgetMs }: PortalSearchExecution) {
    await runInTenantSchema(dataSource, schemaName, async (queryRunner) => {
      await applyPortalSearchStatementTimeout(queryRunner, budgetMs);
      await queryRunner.query('SELECT pg_sleep(5)');
    });
    return { items: [], total: 0, blockedServed: 0 };
  },
};

let dataSource: DataSource;
let service: PortalSearchService;
let decision: PortalSearchRateDecision = { allowed: true };
let includeSlowProvider = false;
// Simula que el puerto de privacidad no responde (falla cerrado, B-F).
let privacyDown = false;

const withTenant = <T>(callback: () => Promise<T>): Promise<T> =>
  TenantContext.run({ tenantId, schemaName, tenantSlug }, callback);

async function search(actor: JwtPayload, q: string, limit = 5): Promise<PortalSearchResult> {
  const result = await withTenant(() => service.search(actor, { q, limit }));
  // Toda respuesta cumple el contrato congelado y la lista cerrada de D6.
  expect(PortalSearchResponseSchema.parse({ data: result })).toEqual({ data: result });
  expect(findPortalSearchForbiddenKeys(result)).toEqual([]);
  return result;
}

const group = (result: PortalSearchResult, type: string) =>
  result.groups.find((entry) => entry.type === type);

async function insertSubscriber(row: {
  id: string;
  partyId?: string | null;
  firstName: string;
  lastName: string;
  document?: string;
  phone?: string;
  email?: string;
  anonymized?: boolean;
  expedienteId?: string | null;
}): Promise<void> {
  const encryptionKey = parseEncryptionKeyHex(encryptionKeyHex);
  await dataSource.query(
    `INSERT INTO "${schemaName}".subscribers (
       id, tenant_id, party_id, person_type, customer_segment, document_type,
       document_number_encrypted, document_number_hmac, phone_hmac, email_hmac,
       first_name, last_name, stratum, vat_treatment, tax_regime, address, created_by, status,
       vat_responsibility, rut_responsibilities, activated_at, anonymized_at, anonymized_request_id,
       expediente_id
     ) VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $4, $5, $6, $7, $8, $9, 2, 'EXCLUDED',
       'SIMPLIFIED', 'Dirección sintética', $10, 'ACTIVE', 'RESPONSABLE', ARRAY['O-13']::text[],
       now(), $11, $12, $13)`,
    [
      row.id,
      tenantId,
      row.partyId ?? null,
      row.document ? encryptAes256Gcm(row.document, encryptionKey) : null,
      row.document ? hashDocumentNumber(row.document, hashKey) : null,
      row.phone ? hmacPii(row.phone, hashKey) : null,
      row.email ? hashEmail(row.email, hashKey) : null,
      row.firstName,
      row.lastName,
      ids.admin,
      row.anonymized ? new Date() : null,
      row.anonymized ? randomUUID() : null,
      row.expedienteId ?? null,
    ],
  );
}

async function insertContract(subscriberId: string, alias: string, city: string): Promise<void> {
  await dataSource.query(
    `INSERT INTO "${schemaName}".contracts (
       id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status, alias,
       installation_address, installation_city, start_date, created_at
     ) VALUES ($1, $2, $3, $4, '{"name":"Plan sintético 50"}'::jsonb, 'ACTIVE', $5,
       'Calle sintética 1', $6, CURRENT_DATE, now())`,
    [randomUUID(), tenantId, subscriberId, randomUUID(), alias, city],
  );
}

async function auditRows(): Promise<Array<{ new_value: Record<string, unknown> }>> {
  return (await dataSource.query(
    `SELECT new_value FROM "${schemaName}".audit_logs
      WHERE entity_type = 'PortalGlobalSearch' ORDER BY created_at DESC`,
  )) as Array<{ new_value: Record<string, unknown> }>;
}

describeWithDb('Búsqueda global del portal — PostgreSQL real (ADR-119 B4)', () => {
  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [AuditLog],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 8, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Búsqueda del portal sintética', $2, $3, 'ACTIVE', 'busqueda@example.invalid')`,
      [tenantId, tenantSlug, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }

    await dataSource.query(
      `INSERT INTO "${schemaName}".expediente_records (id, tenant_id, full_name, created_by,
         document_number_hmac, municipality)
       VALUES ($1, $2, 'Titular Sintético Prospecto', $3, $4, 'Municipio Uno'),
              ($5, $2, 'Titular Sintético Expediente', $3, NULL, 'Municipio Dos'),
              ($6, $2, 'Prospecto Compartido', $3, $7, 'Municipio Uno')`,
      [
        openExpediente.id,
        tenantId,
        ids.admin,
        hashDocumentNumber(openExpediente.document, hashKey),
        blockedExpediente.id,
        sharedExpediente.id,
        hashDocumentNumber(visible.document, hashKey),
      ],
    );
    await insertSubscriber({
      id: visible.id,
      firstName: 'Titular',
      lastName: 'Sintético Visible',
      document: visible.document,
      phone: visible.phone,
      email: visibleEmail,
    });
    await insertSubscriber({
      id: blocked.id,
      partyId: blockedPartyId,
      firstName: 'Titular',
      lastName: 'Sintético Bloqueado',
      document: blocked.document,
      phone: blocked.phone,
      expedienteId: blockedExpediente.id,
    });
    await insertSubscriber({
      id: anonymized.id,
      firstName: 'Titular',
      lastName: 'Sintético Anonimizado',
      document: anonymized.document,
      anonymized: true,
    });
    await insertSubscriber({
      id: literal.id,
      firstName: 'Ana',
      lastName: '100% Pérez',
      document: '50000005',
    });
    await insertContract(visible.id, 'Sede Titular Sintético', 'Municipio Uno');
    await insertContract(blocked.id, 'Sede Titular Sintético bloqueada', 'Municipio Dos');
    await dataSource.query(
      `INSERT INTO "${schemaName}".users
         (id, email, email_hmac, password_hash, role, status, tenant_id, first_name, last_name)
       VALUES ($1, $2, $3, 'test-only-hash', 'SUPPORT', 'ACTIVE', $4, 'Operadora', 'Sintética')`,
      [operatorUserId, operatorEmail, hashEmail(operatorEmail, hashKey), tenantId],
    );

    const privacyMarks = {
      partyIdsWithActiveMark: jest.fn(async () => {
        if (privacyDown) throw new Error('Privacidad no disponible');
        return [blockedPartyId];
      }),
      activeMarks: jest.fn(),
    };
    const providers = (): PortalSearchProvider[] => [
      new SubscribersPortalSearchProvider(
        dataSource,
        config,
        privacyMarks as never,
        new AuditService(dataSource, {} as never),
      ),
      new ContractsPortalSearchProvider(dataSource, privacyMarks as never),
      new OpportunitiesPortalSearchProvider(
        dataSource,
        config,
        privacyMarks as never,
        new AuditService(dataSource, {} as never),
      ),
      new UsersPortalSearchProvider(dataSource, config),
      ...(includeSlowProvider ? [slowProvider] : []),
    ];
    const registry = {
      providers: () =>
        new PortalSearchProviderRegistry({} as DiscoveryService).register(providers()),
    };
    service = new PortalSearchService(
      registry as unknown as PortalSearchProviderRegistry,
      { consume: jest.fn(async () => decision) } as never,
      {
        getEffectivePermissionsForUser: jest.fn(
          async (userId: string) => permissionsByUser.get(userId) ?? [],
        ),
      } as never,
      new AuditService(dataSource, {} as never),
      dataSource,
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  beforeEach(() => {
    decision = { allowed: true };
    includeSlowProvider = false;
    privacyDown = false;
  });

  it('un token de plataforma recibe 403 y no consulta nada', async () => {
    const platform: JwtPayload = {
      sub: randomUUID(),
      email: 'hash',
      role: 'SYSTEM_ADMIN',
      tenantId: null,
      schemaName: null,
      jti: randomUUID(),
      type: 'platform',
    };
    const before = (await auditRows()).length;
    await expect(
      withTenant(() => service.search(platform, { q: 'Titular', limit: 5 })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect((await auditRows()).length).toBe(before);
  });

  it('TECHNICIAN y AUDITOR con crm.subscribers.list en el perfil reciben el grupo: el permiso decide, no la categoría', async () => {
    const technician = await search(tenantActor(ids.technician, UserRole.TECHNICIAN), 'Titular');
    expect(technician.groups.map((entry) => entry.type)).toEqual(['subscriber']);
    expect(group(technician, 'subscriber')).toMatchObject({ status: 'ok', total: 1 });

    const auditor = await search(tenantActor(ids.auditor, UserRole.AUDITOR), 'Titular');
    expect(auditor.groups.map((entry) => entry.type)).toEqual([
      'subscriber',
      'contract',
      'opportunity',
    ]);
  });

  it('sin canSeeBlocked, bloqueados y anonimizados no aparecen ni cuentan', async () => {
    const result = await search(tenantActor(ids.support, UserRole.SUPPORT), 'Titular Sintético');

    expect(group(result, 'subscriber')).toMatchObject({
      status: 'ok',
      total: 1,
      items: [{ id: visible.id, privacy: 'none', municipality: 'Municipio Uno' }],
    });
    expect(group(result, 'contract')).toMatchObject({
      total: 1,
      items: [{ title: 'Sede Titular Sintético', municipality: 'Municipio Uno' }],
    });
    expect(group(result, 'opportunity')).toMatchObject({
      total: 1,
      items: [{ id: openExpediente.id }],
    });
    const served = JSON.stringify(result);
    for (const hidden of [blocked.id, anonymized.id, blockedExpediente.id, 'Bloqueado']) {
      expect(served).not.toContain(hidden);
    }
  });

  it('con canSeeBlocked el bloqueado llega marcado, sin municipio ni alias, y se audita', async () => {
    const result = await search(
      tenantActor(ids.supportPrivacy, UserRole.SUPPORT),
      'Titular Sintético',
    );
    const subscribers = group(result, 'subscriber')!;
    expect(subscribers.total).toBe(3);
    expect(subscribers.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: blocked.id, privacy: 'blocked', municipality: null }),
        expect.objectContaining({ id: anonymized.id, privacy: 'anonymized', title: null }),
      ]),
    );
    expect(group(result, 'contract')!.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ privacy: 'blocked', title: null, municipality: null }),
      ]),
    );
    const [entry] = await auditRows();
    expect(entry!.new_value['blockedServed']).toBe(4);
  });

  it('ninguna respuesta lleva documento, teléfono ni correo; el documento sale enmascarado', async () => {
    const actor = tenantActor(ids.support, UserRole.SUPPORT);
    const results = [
      await search(actor, '10.000.001'),
      await search(actor, '300 000 0001'),
      await search(actor, visibleEmail),
      await search(actor, 'Titular Sintético Visible'),
    ];
    for (const result of results) {
      const json = JSON.stringify(result.groups);
      for (const pii of ['10.000.001', '10000001', '3000000001', visibleEmail, 'Dirección']) {
        expect(json).not.toContain(pii);
      }
    }
    expect(group(results[3]!, 'subscriber')!.items[0]).toMatchObject({
      maskedDocument: '••••0001',
    });
  });

  it('un proveedor que vence en PostgreSQL devuelve timeout y los demás grupos llegan', async () => {
    includeSlowProvider = true;
    const startedAt = Date.now();
    const result = await search(tenantActor(ids.support, UserRole.SUPPORT), 'Titular Sintético');

    expect(group(result, 'ticket')).toEqual({
      type: 'ticket',
      status: 'timeout',
      total: null,
      items: [],
    });
    expect(group(result, 'subscriber')).toMatchObject({ status: 'ok', total: 1 });
    expect(Date.now() - startedAt).toBeLessThan(4_000);
  });

  it('% y _ no actúan como comodín', async () => {
    const actor = tenantActor(ids.support, UserRole.SUPPORT);
    expect(group(await search(actor, '%Sintético'), 'subscriber')).toMatchObject({ total: 0 });
    expect(group(await search(actor, 'Titular_Sint'), 'subscriber')).toMatchObject({ total: 0 });
    expect(group(await search(actor, 'Ana 100%'), 'subscriber')).toMatchObject({
      total: 1,
      items: [{ id: literal.id }],
    });
  });

  it('identificador exacto único → exactMatch; un carácter distinto → sin coincidencia', async () => {
    const support = tenantActor(ids.support, UserRole.SUPPORT);
    for (const q of ['10.000.001', '10000001', '10 000 001']) {
      const result = await search(support, q);
      expect(result.exactMatch).toEqual({
        type: 'subscriber',
        id: visible.id,
        matchedBy: 'document',
      });
      expect(result.queryKind).toBe('document');
    }
    const miss = await search(support, '10000002');
    expect(miss.exactMatch).toBeNull();
    expect(group(miss, 'subscriber')).toMatchObject({ total: 0, items: [] });

    // CA-47: el teléfono lo comparte un titular bloqueado; sin canSeeBlocked solo cuenta el visible.
    const phone = await search(support, '300-000-0001');
    expect(phone.exactMatch).toEqual({ type: 'subscriber', id: visible.id, matchedBy: 'phone' });
    expect(group(phone, 'subscriber')).toMatchObject({ total: 1 });
    // ADR-120 SR-12: por identificador, el titular bloqueado responde como inexistente también
    // con canSeeBlocked; solo coincide el visible y hay salto directo (antes, CA-22: dos y sin salto).
    const shared = await search(
      tenantActor(ids.supportPrivacy, UserRole.SUPPORT),
      '+57 300 000 0001',
    );
    expect(shared.exactMatch).toEqual({ type: 'subscriber', id: visible.id, matchedBy: 'phone' });
    expect(group(shared, 'subscriber')!.items.map((item) => item.id)).toEqual([visible.id]);

    const opportunity = await search(tenantActor(ids.sales, UserRole.SALES), '40000004');
    expect(opportunity.exactMatch).toEqual({
      type: 'opportunity',
      id: openExpediente.id,
      matchedBy: 'document',
    });
    const user = await search(tenantActor(ids.admin, UserRole.ADMIN), operatorEmail.toUpperCase());
    expect(user.exactMatch).toEqual({ type: 'user', id: operatorUserId, matchedBy: 'email' });
    expect(group(user, 'user')!.items[0]).toMatchObject({ title: 'Operadora Sintética' });
  });

  it('con documento, el suscriptor y la oportunidad de la misma persona saltan al suscriptor (D4)', async () => {
    const result = await search(tenantActor(ids.support, UserRole.SUPPORT), '10.000.001');

    expect(group(result, 'subscriber')).toMatchObject({ total: 1 });
    expect(group(result, 'opportunity')).toMatchObject({
      total: 1,
      items: [{ id: sharedExpediente.id, matchedBy: 'document' }],
    });
    expect(result.exactMatch).toEqual({
      type: 'subscriber',
      id: visible.id,
      matchedBy: 'document',
    });
  });

  it('si el puerto de privacidad no responde, los grupos de CRM quedan en error sin ids ni salto', async () => {
    privacyDown = true;
    const result = await search(tenantActor(ids.support, UserRole.SUPPORT), '10.000.001');

    expect(result.exactMatch).toBeNull();
    expect(result.groups).toEqual([
      { type: 'subscriber', status: 'error', total: null, items: [] },
      { type: 'opportunity', status: 'error', total: null, items: [] },
    ]);
    expect(JSON.stringify(result)).not.toContain(visible.id);
  });

  it('el contrato sirve el suscriptor titular y el campo por el que coincidió', async () => {
    const result = await search(tenantActor(ids.support, UserRole.SUPPORT), 'Sede Titular');
    const contract = group(result, 'contract')!;

    expect(contract.items[0]).toMatchObject({
      subscriberId: visible.id,
      status: 'ACTIVE',
      matchedField: 'alias',
    });
    const byAddress = await search(tenantActor(ids.support, UserRole.SUPPORT), 'Calle sintética');
    expect(group(byAddress, 'contract')!.items[0]).toMatchObject({ matchedField: 'address' });
  });

  it('ADR-120 D-3 (SR5-08): sin address.list el contrato no se encuentra por dirección ni muestra municipio', async () => {
    const byAddress = await search(tenantActor(ids.sales, UserRole.SALES), 'Calle sintética');
    expect(group(byAddress, 'contract')!.items).toEqual([]);
    const byAlias = await search(tenantActor(ids.sales, UserRole.SALES), 'Sede Titular');
    const [item] = group(byAlias, 'contract')!.items;
    expect(item).toMatchObject({ matchedField: 'alias', municipality: null });
  });

  it('ADR-120 SR-02/SR-12: sin lookup no compara identificadores; con lookup responde id y nombre, auditado', async () => {
    const lookupRows = async () =>
      (await dataSource.query(
        `SELECT new_value FROM "${schemaName}".audit_logs
          WHERE entity_type = 'SubscriberLookup' AND new_value ? 'subscriberIds'
          ORDER BY created_at DESC`,
      )) as Array<{ new_value: Record<string, unknown> }>;
    // D-8bis: la coincidencia por documento de la oportunidad se audita aparte, con `expedienteIds`.
    const opportunityRows = async () =>
      (await dataSource.query(
        `SELECT new_value FROM "${schemaName}".audit_logs
          WHERE entity_type = 'SubscriberLookup' AND new_value ? 'expedienteIds'
          ORDER BY created_at DESC`,
      )) as Array<{ new_value: Record<string, unknown> }>;
    const before = (await lookupRows()).length;
    const beforeOpportunity = (await opportunityRows()).length;

    const blind = await search(tenantActor(ids.supportNoLookup, UserRole.SUPPORT), '10000001');
    expect(group(blind, 'subscriber')).toMatchObject({ total: 0, items: [] });
    // D-8bis: sin lookup tampoco se compara el documento de la oportunidad, y nada se audita.
    expect(group(blind, 'opportunity')?.items ?? []).toEqual([]);
    expect(blind.exactMatch).toBeNull();
    expect(await lookupRows()).toHaveLength(before);
    expect(await opportunityRows()).toHaveLength(beforeOpportunity);

    const found = await search(tenantActor(ids.support, UserRole.SUPPORT), '10000001');
    expect(group(found, 'subscriber')!.items).toEqual([
      expect.objectContaining({
        id: visible.id,
        matchedBy: 'document',
        municipality: null,
        maskedDocument: null,
      }),
    ]);
    const missing = await search(tenantActor(ids.support, UserRole.SUPPORT), '10000002');
    expect(group(missing, 'subscriber')).toMatchObject({ total: 0 });
    const opportunityLookup = await search(tenantActor(ids.sales, UserRole.SALES), '40000004');
    expect(group(opportunityLookup, 'opportunity')!.items).toHaveLength(1);
    const [opportunityAudit] = await opportunityRows();
    expect(opportunityAudit!.new_value).toMatchObject({
      surface: 'portal.search',
      identifierKinds: ['documentNumber'],
      resultCount: 1,
      expedienteIds: [openExpediente.id],
    });
    expect(JSON.stringify(opportunityAudit)).not.toContain('40000004');
    const [last, previous] = await lookupRows();
    expect(previous!.new_value).toMatchObject({
      surface: 'portal.search',
      // Vocabulario único de `SubscriberLookup` (CRM y portal): el documento compara también el NIT.
      identifierKinds: ['documentNumber', 'nit'],
      resultCount: 1,
      subscriberIds: [visible.id],
    });
    expect(last!.new_value).toMatchObject({ resultCount: 0, subscriberIds: [] });
    expect(JSON.stringify([last, previous])).not.toContain('10000001');
  });

  it('la auditoría no guarda el término, su hash ni su longitud', async () => {
    const term = '10.000.001';
    await search(tenantActor(ids.support, UserRole.SUPPORT), term);
    const [entry] = await auditRows();
    const stored = JSON.stringify(entry!.new_value);

    expect(Object.keys(entry!.new_value).sort()).toEqual(
      [
        'blockedServed',
        'documentNumberAccess',
        'exactMatch',
        'groups',
        'identifierKind',
        'role',
        'tookMs',
      ].sort(),
    );
    expect(entry!.new_value).toMatchObject({
      role: UserRole.SUPPORT,
      identifierKind: 'document',
      exactMatch: true,
      documentNumberAccess: 'MASKED',
      blockedServed: 0,
    });
    for (const leaked of [
      term,
      '10000001',
      hashDocumentNumber(term, hashKey),
      hashDocumentNumber('10000001', hashKey),
    ]) {
      expect(stored).not.toContain(leaked);
    }
    expect(stored).not.toMatch(/"(?:q|term|length|termLength)"/u);
  });

  it('si la auditoría no se escribe, la consulta falla', async () => {
    const failing = new PortalSearchService(
      { providers: () => [] } as unknown as PortalSearchProviderRegistry,
      { consume: jest.fn(async () => ({ allowed: true })) } as never,
      { getEffectivePermissionsForUser: jest.fn(async () => []) } as never,
      { logWithin: jest.fn().mockRejectedValue(new Error('sin auditoría')) } as never,
      dataSource,
    );
    await expect(
      withTenant(() =>
        failing.search(tenantActor(ids.support, UserRole.SUPPORT), { q: 'Titular', limit: 5 }),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('límite superado → 429 con ventana y segundos, sin el término', async () => {
    decision = { allowed: false, window: 'hour', retryAfterSeconds: 120 };
    const term = '10.000.001';
    const error = await withTenant(() =>
      service.search(tenantActor(ids.support, UserRole.SUPPORT), { q: term, limit: 5 }),
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    const body = (error as HttpException).getResponse();
    expect(body).toMatchObject({ window: 'hour', retryAfterSeconds: 120 });
    expect(JSON.stringify(body)).not.toContain(term);
    expect(JSON.stringify(body)).not.toContain('10000001');
  });
});
