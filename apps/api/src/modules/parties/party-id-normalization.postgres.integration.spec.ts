import { randomUUID } from 'node:crypto';
import { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { getDataSourceToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  AccessPermissionKey,
  DocumentTypeParty,
  PartyContactType,
  PartyRoleType,
  PartyType,
} from '@iwana/shared';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AudienceGuard } from '../auth/guards/audience.guard';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { AuditActorResolver } from '../audit/audit-actor.resolver';
import { AuditInterceptor } from '../audit/audit.interceptor';
import { AuditService } from '../audit/audit.service';
import { PlatformAuditService } from '../audit/platform-audit.service';
import { IPrivacyMarksReadPort } from '../privacy/ports/privacy-marks-read.port';
import { PrivacyMarksAdapter } from '../privacy/marks/privacy-marks.adapter';
import { PartyTitularAccessService } from './services/party-titular-access.service';
import { PartyReadAdapter } from './adapters/party-read.adapter';
import { PartiesController } from './parties.controller';
import { PartyService } from './services/party.service';
import { PartyRoleService } from './services/party-role.service';
import { PartyContactService } from './services/party-contact.service';
import { PartyWriteAdapter } from './adapters/party-write.adapter';
import { PartyTitularErasureParticipant } from './privacy/party-titular-erasure.participant';
import { createPartyPiiCrypto } from './party-pii.util';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;

const VALUE = 'contacto.sintetico@example.invalid';
/** Clave sintética de la huella: la suite no depende del `.env`, que en CI no existe. */
const PII_KEY = '5a'.repeat(32);

/** Los identificadores se comparan normalizados en Parties, Privacidad y Auditoría. */
describeWithDb('Parties: identificadores normalizados — PostgreSQL real', () => {
  const tenant = {
    tenantId: randomUUID(),
    schemaName: ephemeralSchemaName('tenant_party_idnorm_'),
    tenantSlug: `party-idnorm-${randomUUID().slice(0, 8)}`,
  };
  const actorId = randomUUID();
  let permissions: AccessPermissionKey[] = [];
  let dataSource: DataSource;
  let app: INestApplication;
  let writer: PartyWriteAdapter;
  let reader: PartyReadAdapter;
  const config = new ConfigService();
  const previousHashKey = process.env['PII_HASH_KEY'];

  const inTenant = <T>(work: Parameters<typeof runInTenantSchema<T>>[2]) =>
    runInTenantSchema(dataSource, tenant.schemaName, work);
  const query = <T>(sql: string, params: unknown[] = []) =>
    inTenant((qr) => qr.query(sql, params)) as Promise<T>;

  const importParty = () =>
    TenantContext.run(tenant, () =>
      inTenant(async (qr) => {
        const result = await writer.ensurePartyWithRole(
          {
            partyType: PartyType.NATURAL,
            documentType: DocumentTypeParty.CC,
            documentNumber: String(Math.floor(Math.random() * 1e10)),
            displayName: 'Persona sintética',
          },
          PartyRoleType.CUSTOMER,
          { manager: qr.manager },
        );
        await writer.addContactsIfAbsent(
          result.partyId,
          [{ type: PartyContactType.PHONE, value: '3000000000' }],
          { manager: qr.manager },
        );
        return result.partyId;
      }),
    );
  const block = (partyId: string) =>
    query(
      `INSERT INTO party_privacy_marks (party_id, mark, event) VALUES ($1, 'DATOS_BLOQUEADOS', 'OPEN')`,
      [partyId],
    );
  const erase = (partyId: string, qr: Parameters<PartyTitularErasureParticipant['apply']>[1]) =>
    new PartyTitularErasureParticipant(config).apply(
      { partyId, requestId: randomUUID(), subscriberIds: [], expedienteIds: [], userIds: [] },
      qr,
      'apply',
    );
  const contactRows = (partyId: string) =>
    query<Array<{ id: string; value_encrypted: string | null; value_hmac: string | null }>>(
      'SELECT id, value_encrypted, value_hmac FROM party_contact WHERE party_id = $1 ORDER BY type',
      [partyId],
    );

  const http = () => request(app.getHttpServer());
  const contactsUrl = (partyId: string) => `/parties/${partyId}/contacts`;
  const body = {
    type: PartyContactType.EMAIL,
    value: VALUE,
    isPrimary: false,
  };

  beforeAll(async () => {
    process.env['PII_HASH_KEY'] = PII_KEY;
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        `${__dirname}/../../../../../packages/database/src/entities/*.entity.ts`,
        `${__dirname}/entities/*.entity.ts`,
        `${__dirname}/../privacy/entities/party-privacy-mark.entity.ts`,
      ],
      migrations: [],
      logging: false,
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA "${tenant.schemaName}"`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Parties identificadores', $2, $3, 'ACTIVE', 'integration@example.invalid')`,
      [tenant.tenantId, tenant.tenantSlug, tenant.schemaName],
    );
    const migrations = createTenantDataSource(dataSource, tenant.schemaName, tenant.tenantSlug);
    await migrations.initialize();
    await applyTenantMigrationsInOrder(migrations);
    await migrations.destroy();

    const moduleRef = await Test.createTestingModule({
      controllers: [PartiesController],
      providers: [
        Reflector,
        PartyService,
        PartyRoleService,
        PartyContactService,
        PartyTitularAccessService,
        PartyReadAdapter,
        PartyWriteAdapter,
        PrivacyMarksAdapter,
        { provide: IPrivacyMarksReadPort, useExisting: PrivacyMarksAdapter },
        AuditService,
        PlatformAuditService,
        { provide: AuditActorResolver, useValue: {} },
        { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
        { provide: ConfigService, useValue: config },
        { provide: getDataSourceToken(), useValue: dataSource },
        {
          provide: EffectivePermissionsService,
          useValue: { getEffectivePermissionsForUser: async () => permissions },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = {
            sub: actorId,
            role: 'ADMIN',
            type: 'tenant',
          };
          return true;
        },
      } satisfies CanActivate)
      .overrideGuard(AudienceGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useClass(PermissionsGuard)
      .compile();
    app = moduleRef.createNestApplication();
    app.use((_req: unknown, _res: unknown, next: () => void) => {
      TenantContext.run(tenant, next);
    });
    await app.listen(0);
    writer = moduleRef.get(PartyWriteAdapter);
    reader = moduleRef.get(PartyReadAdapter);
  }, 300_000);

  afterAll(async () => {
    if (previousHashKey === undefined) delete process.env['PII_HASH_KEY'];
    else process.env['PII_HASH_KEY'] = previousHashKey;
    await app?.close();
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.tenantId]);
      await dataSource.destroy();
    }
  });

  beforeEach(() => {
    permissions = [AccessPermissionKey.PARTIES_READ, AccessPermissionKey.PARTIES_MANAGE];
  });

  const stored = (partyId: string) =>
    query(
      `SELECT p.*, (SELECT json_agg(c ORDER BY c.id) FROM party_contact c WHERE c.party_id = p.id) AS contacts,
              (SELECT json_agg(r ORDER BY r.id) FROM party_role r WHERE r.party_id = p.id) AS roles
         FROM party p WHERE p.id = $1`,
      [partyId],
    );
  const writes = async (partyId: string) => {
    const id = partyId.toUpperCase();
    const [contact] = await contactRows(partyId);
    const [role] = await query<Array<{ id: string }>>(
      'SELECT id FROM party_role WHERE party_id = $1',
      [partyId],
    );
    return [
      () => http().patch(`/parties/${id}`).send({ displayName: 'Persona sintética editada' }),
      () => http().post(contactsUrl(id)).send(body),
      () => http().delete(`${contactsUrl(id)}/${contact!.id}`),
      () => http().post(`/parties/${id}/roles`).send({ role: PartyRoleType.SUPPLIER }),
      () => http().patch(`/parties/${id}/roles/${role!.id}`),
      () => http().delete(`/parties/${id}`),
    ];
  };
  const audited = (partyId: string) =>
    query<Array<{ entity_id: string; action: string }>>(
      'SELECT entity_id, action FROM audit_logs WHERE lower(entity_id) = $1 ORDER BY created_at',
      [partyId],
    );

  it('lectura de una ficha bloqueada: exige privacy.read y deja constancia', async () => {
    const partyId = await importParty();
    await block(partyId);

    for (const url of [`/parties/${partyId.toUpperCase()}`, contactsUrl(partyId.toUpperCase())]) {
      const denied = await http().get(url);
      expect([denied.status, denied.body.code]).toEqual([403, 'PRIVACY_DATA_BLOCKED']);
    }

    permissions.push(AccessPermissionKey.PRIVACY_READ);
    await http().get(`/parties/${partyId.toUpperCase()}`).expect(200);
    expect(await audited(partyId)).toEqual([{ entity_id: partyId, action: 'LIST_ACCESS' }]);
  });

  it.each([
    ['bloqueada', 'PRIVACY_DATA_BLOCKED', (partyId: string) => block(partyId)],
    [
      'suprimida',
      'PRIVACY_TITULAR_ANONYMIZED',
      (partyId: string) => inTenant((qr) => erase(partyId, qr)),
    ],
  ])('ficha %s: responde 409 y conserva sus datos', async (_state, code, protect) => {
    const partyId = await importParty();
    await protect(partyId);
    const before = await stored(partyId);

    for (const write of await writes(partyId)) {
      const response = await write();
      expect([response.status, response.body.code]).toEqual([409, code]);
    }
    expect(await stored(partyId)).toEqual(before);
  });

  it('auditoría: guarda el id normalizado de la ficha', async () => {
    const partyId = await importParty();
    const [patch, contact] = await writes(partyId);
    await patch!().expect(200);
    await contact!().expect(201);
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(await audited(partyId)).toEqual([
      { entity_id: partyId, action: 'UPDATE' },
      { entity_id: partyId, action: 'CREATE' },
    ]);
  });

  it('puertos de Parties: responden con el id recibido', async () => {
    const open = (await importParty()).toUpperCase();
    const blocked = await importParty();
    const erased = await importParty();
    await block(blocked);
    await block(erased);
    await inTenant((qr) => erase(erased, qr));
    const asked = [open, blocked.toUpperCase(), erased.toUpperCase()];

    await TenantContext.run(tenant, async () => {
      expect(await reader.listPrivacyRestrictedIds(asked)).toEqual(new Set([asked[1]]));
      expect(
        await inTenant((qr) => reader.listProtectedIds(asked, { manager: qr.manager })),
      ).toEqual(new Set([asked[1], asked[2]]));
      expect(await reader.listContacts(asked[1]!)).toEqual([]);
      expect([...(await reader.listContactsForIds(asked)).keys()]).toEqual([open.toLowerCase()]);
      const added = await inTenant((qr) =>
        writer.addContactsIfAbsent(asked[1]!, [{ type: PartyContactType.EMAIL, value: VALUE }], {
          manager: qr.manager,
        }),
      );
      expect(added).toEqual([]);
    });
  });
});
