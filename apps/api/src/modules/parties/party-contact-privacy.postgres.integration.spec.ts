import { randomUUID } from 'node:crypto';
import { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { getDataSourceToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource, type QueryRunner } from 'typeorm';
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
import type { PartyWriteContext } from './ports/party-write.port';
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
const METADATA = 'metadato-sintetico';
/** Clave sintética de la huella: la suite no depende del `.env`, que en CI no existe. */
const PII_KEY = '5a'.repeat(32);

/** Contactos de un tercero frente a bloqueo y supresión, y lo que sale por la API y la auditoría. */
describeWithDb('Contactos de Parties: privacidad — PostgreSQL real', () => {
  const tenant = {
    tenantId: randomUUID(),
    schemaName: ephemeralSchemaName('tenant_party_priv_'),
    tenantSlug: `party-priv-${randomUUID().slice(0, 8)}`,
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
    metadata: { nota: METADATA },
  };
  const expectNoCipher = (payload: unknown) => {
    expect(JSON.stringify(payload)).not.toMatch(/valueEncrypted|valueHmac/u);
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
       VALUES ($1, 'Parties privacidad', $2, $3, 'ACTIVE', 'integration@example.invalid')`,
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

  it('las respuestas no llevan el valor cifrado ni la huella, y el asiento no lleva el dato', async () => {
    const partyId = await importParty();
    const created = await http().post(contactsUrl(partyId)).send(body).expect(201);
    const listed = await http().get(contactsUrl(partyId)).expect(200);
    const party = await http().get(`/parties/${partyId}`).expect(200);
    for (const response of [created, listed, party]) expectNoCipher(response.body);
    expect(created.body.data).toMatchObject({ value: VALUE, type: 'EMAIL' });
    expect(listed.body.data.map((item: { value: string }) => item.value)).toContain(VALUE);
    expect(party.body.data.contacts).toHaveLength(2);

    await new Promise((resolve) => setTimeout(resolve, 300));
    const audit = await query<Array<{ new_value: unknown; ip_address: string | null }>>(
      `SELECT new_value, ip_address FROM audit_logs WHERE entity_id = $1 AND action = 'CREATE'`,
      [partyId],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.ip_address).toBeTruthy();
    expect(audit[0]!.new_value).toMatchObject({ type: 'EMAIL', partyId });
    expect(JSON.stringify(audit)).not.toMatch(
      new RegExp(`${VALUE}|${METADATA}|valueEncrypted|valueHmac|"value"|metadata`, 'u'),
    );
  });

  it('bloqueado: no se escribe, y solo privacy.read lee, dejando constancia', async () => {
    const partyId = await importParty();
    await block(partyId);
    const before = await contactRows(partyId);

    for (const call of [
      http().post(contactsUrl(partyId)).send(body),
      http().delete(`${contactsUrl(partyId)}/${before[0]!.id}`),
    ]) {
      const response = await call;
      expect([response.status, response.body.code]).toEqual([409, 'PRIVACY_DATA_BLOCKED']);
    }
    expect(await contactRows(partyId)).toEqual(before);

    const denied = await http().get(contactsUrl(partyId));
    expect([denied.status, denied.body.code]).toEqual([403, 'PRIVACY_DATA_BLOCKED']);

    permissions.push(AccessPermissionKey.PRIVACY_READ);
    expectNoCipher((await http().get(contactsUrl(partyId)).expect(200)).body);
    const trail = await query<Array<{ new_value: unknown }>>(
      `SELECT new_value FROM audit_logs WHERE entity_id = $1 AND action = 'LIST_ACCESS'`,
      [partyId],
    );
    expect(trail).toEqual([
      { new_value: expect.objectContaining({ grantedBy: 'PRIVACY_READ', blockedServed: 1 }) },
    ]);
  });

  it('ficha del tercero: la misma política que sus contactos', async () => {
    const partyId = await importParty();
    await http().post(contactsUrl(partyId)).send(body).expect(201);
    await block(partyId);

    const denied = await http().get(`/parties/${partyId}`);
    expect([denied.status, denied.body.code]).toEqual([403, 'PRIVACY_DATA_BLOCKED']);
    expect(JSON.stringify(denied.body)).not.toContain(VALUE);

    permissions.push(AccessPermissionKey.PRIVACY_READ);
    const served = await http().get(`/parties/${partyId}`).expect(200);
    expect(JSON.stringify(served.body)).toContain(VALUE);
    expect(served.body.data).not.toHaveProperty('documentNumberHmac');
    const trail = await query<Array<{ new_value: unknown }>>(
      `SELECT new_value FROM audit_logs WHERE entity_id = $1 AND action = 'LIST_ACCESS'`,
      [partyId],
    );
    expect(trail).toEqual([
      { new_value: expect.objectContaining({ resource: 'Party', grantedBy: 'PRIVACY_READ' }) },
    ]);
  });

  it('alta, listado y edición tampoco entregan la huella', async () => {
    const created = await http()
      .post('/parties')
      .send({
        partyType: PartyType.NATURAL,
        documentType: DocumentTypeParty.CC,
        documentNumber: '1000000001',
        displayName: 'Persona sintética listada',
      })
      .expect(201);
    const listed = await http().get('/parties').expect(200);
    const updated = await http()
      .patch(`/parties/${created.body.data.id}`)
      .send({ displayName: 'Persona sintética editada' })
      .expect(200);
    for (const response of [created, listed, updated]) {
      expect(JSON.stringify(response.body)).not.toContain('documentNumberHmac');
    }
    const [row] = await query<Array<{ document_number_hmac: string | null }>>(
      'SELECT document_number_hmac FROM party WHERE id = $1',
      [created.body.data.id],
    );
    expect(row!.document_number_hmac).toBeTruthy();
  });

  it('suprimido por el participante real: la supresión sigue limpiando y ya no se reescribe', async () => {
    const partyId = await importParty();
    await http().post(contactsUrl(partyId)).send(body).expect(201);
    await inTenant((qr) => erase(partyId, qr));

    const erased = await contactRows(partyId);
    expect(erased).toHaveLength(2);
    expect(erased.every((row) => !row.value_encrypted && !row.value_hmac)).toBe(true);
    const sheet = await http().get(`/parties/${partyId}`).expect(200);
    expect(JSON.stringify(sheet.body)).not.toMatch(
      new RegExp(`${VALUE}|${METADATA}|Persona sintética|3000000000`, 'u'),
    );

    for (const call of [
      http().post(contactsUrl(partyId)).send(body),
      http().delete(`${contactsUrl(partyId)}/${erased[0]!.id}`),
    ]) {
      const response = await call;
      expect([response.status, response.body.code]).toEqual([409, 'PRIVACY_TITULAR_ANONYMIZED']);
    }
    expect(await contactRows(partyId)).toEqual(erased);
  });

  it('una escritura que llega durante la supresión espera y se rechaza', async () => {
    const partyId = await importParty();
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    let pending: Promise<request.Response>;
    try {
      await runner.query(`SET LOCAL search_path TO "${tenant.schemaName}", public`);
      await erase(partyId, runner);
      pending = Promise.resolve(http().post(contactsUrl(partyId)).send(body));
      await new Promise((resolve) => setTimeout(resolve, 500));
      await runner.commitTransaction();
    } finally {
      await runner.release();
    }
    const response = await pending;
    expect([response.status, response.body.code]).toEqual([409, 'PRIVACY_TITULAR_ANONYMIZED']);
    expect((await contactRows(partyId)).every((row) => !row.value_encrypted)).toBe(true);
  });

  it('inexistente: 404 al leer, crear y borrar', async () => {
    const missing = randomUUID();
    await http().get(`/parties/${missing}`).expect(404);
    const url = contactsUrl(missing);
    await http().get(url).expect(404);
    await http().post(url).send(body).expect(404);
    await http().delete(`${url}/${randomUUID()}`).expect(404);
  });

  it('la importación omite al bloqueado y su reversión sí retira contactos', async () => {
    const partyId = await importParty();
    await block(partyId);
    await TenantContext.run(tenant, () =>
      inTenant(async (qr) => {
        const [id] = await writer.addContactsIfAbsent(
          partyId,
          [{ type: PartyContactType.EMAIL, value: VALUE }],
          { manager: qr.manager },
        );
        expect(id).toBeUndefined();
        const [contact] = await contactRows(partyId);
        expect(await writer.removeContacts(partyId, [contact!.id], { manager: qr.manager })).toBe(
          1,
        );
      }),
    );
  });

  const createNamed = async (displayName: string, extra: Record<string, unknown> = {}) => {
    const response = await http()
      .post('/parties')
      .send({
        partyType: PartyType.NATURAL,
        documentType: DocumentTypeParty.CC,
        documentNumber: String(Math.floor(Math.random() * 1e10)),
        displayName,
        ...extra,
      })
      .expect(201);
    return response.body.data.id as string;
  };
  const partyRow = async (partyId: string) =>
    (
      await query<Array<Record<string, unknown>>>(
        `SELECT p.*, (SELECT json_agg(r ORDER BY r.role) FROM party_role r WHERE r.party_id = p.id) AS roles
           FROM party p WHERE p.id = $1`,
        [partyId],
      )
    )[0];

  it('listado: un bloqueado sale restringido y no se deduce por nombre ni por el total', async () => {
    const token = randomUUID().slice(0, 8);
    const open = await createNamed(`Abierta ${token}`);
    const blocked = await createNamed(`Reservada ${token}`);
    await block(blocked);

    const all = await http().get('/parties').expect(200);
    const restricted = all.body.data.find((item: { id: string }) => item.id === blocked);
    expect(Object.keys(restricted).sort()).toEqual([
      'createdAt',
      'id',
      'partyType',
      'privacyRestricted',
      'status',
      'updatedAt',
    ]);
    expect(restricted.privacyRestricted).toBe(true);

    for (const filter of [`search=${token}`, `search=Reservada`, 'documentType=CC']) {
      const found = await http().get(`/parties?${filter}`).expect(200);
      expect(JSON.stringify(found.body.data)).not.toContain(blocked);
    }
    const byName = await http().get(`/parties?search=${token}`).expect(200);
    expect(byName.body.total).toBe(1);
    expect(byName.body.data[0].id).toBe(open);

    permissions.push(AccessPermissionKey.PRIVACY_READ);
    const served = await http().get(`/parties?search=${token}`).expect(200);
    expect(served.body.total).toBe(2);
    expect(JSON.stringify(served.body)).toContain(`Reservada ${token}`);
    const trail = await query<Array<{ new_value: { resource: string; blockedServed: number } }>>(
      `SELECT new_value FROM audit_logs
        WHERE action = 'LIST_ACCESS' AND new_value->>'resource' = 'PartyList'`,
    );
    expect(trail.map((row) => row.new_value.blockedServed)).toEqual([1]);
  });

  it.each(['bloqueado', 'suprimido'])(
    'titular %s: no se edita, no se da de baja ni cambian sus roles',
    async (state) => {
      const partyId = await importParty();
      const [role] = await query<Array<{ id: string }>>(
        'SELECT id FROM party_role WHERE party_id = $1',
        [partyId],
      );
      if (state === 'bloqueado') await block(partyId);
      else await inTenant((qr) => erase(partyId, qr));
      const before = await partyRow(partyId);
      const code = state === 'bloqueado' ? 'PRIVACY_DATA_BLOCKED' : 'PRIVACY_TITULAR_ANONYMIZED';

      for (const call of [
        http().patch(`/parties/${partyId}`).send({ displayName: 'Persona reescrita' }),
        http().delete(`/parties/${partyId}`),
        http().post(`/parties/${partyId}/roles`).send({ role: PartyRoleType.SUPPLIER }),
        http().patch(`/parties/${partyId}/roles/${role!.id}`),
      ]) {
        const response = await call;
        expect([response.status, response.body.code]).toEqual([409, code]);
      }
      expect(await partyRow(partyId)).toEqual(before);
    },
  );

  it('roles de un tercero inexistente: 404', async () => {
    const missing = randomUUID();
    await http()
      .post(`/parties/${missing}/roles`)
      .send({ role: PartyRoleType.SUPPLIER })
      .expect(404);
    await http().patch(`/parties/${missing}/roles/${randomUUID()}`).expect(404);
  });

  const insertRole = async (partyId: string, role: PartyRoleType) =>
    (
      await query<Array<{ id: string }>>(
        `INSERT INTO party_role (party_id, role, status) VALUES ($1, $2, 'ACTIVE') RETURNING id`,
        [partyId, role],
      )
    )[0]!.id;
  const rolesOf = (partyId: string) =>
    query<Array<{ role: string; status: string; ended: boolean }>>(
      `SELECT role, status, valid_to IS NOT NULL AS ended FROM party_role
        WHERE party_id = $1 ORDER BY role`,
      [partyId],
    );
  const roleTrail = async (partyId: string) => {
    // El interceptor escribe sin esperar: si duplicara el asiento, ya estaría.
    await new Promise((resolve) => setTimeout(resolve, 300));
    return query(
      `SELECT action, entity_type, user_id::text, ip_address IS NOT NULL AS from_ip, new_value
         FROM audit_logs WHERE entity_id = $1 AND action = 'UPDATE'`,
      [partyId],
    );
  };

  it('bloqueado: solo se quita el rol de proveedor vigente, con una constancia sin datos', async () => {
    const partyId = await importParty();
    const supplierId = await insertRole(partyId, PartyRoleType.SUPPLIER);
    const [customer] = await query<Array<{ id: string }>>(
      `SELECT id FROM party_role WHERE party_id = $1 AND role = 'CUSTOMER'`,
      [partyId],
    );
    const foreignRoleId = await insertRole(await importParty(), PartyRoleType.SUPPLIER);
    await block(partyId);
    const rolesUrl = `/parties/${partyId}/roles`;
    const before = await rolesOf(partyId);

    const refused = async () => {
      for (const call of [
        http().patch(`${rolesUrl}/${customer!.id}`),
        http().patch(`/parties/${partyId.toUpperCase()}/roles/${customer!.id.toUpperCase()}`),
        http().patch(`${rolesUrl}/${foreignRoleId}`),
        http().patch(`${rolesUrl}/${randomUUID()}`),
        http().post(rolesUrl).send({ role: PartyRoleType.SUPPLIER }),
        http().post(rolesUrl).send({ role: PartyRoleType.EMPLOYEE }),
        http().patch(`/parties/${partyId}`).send({ displayName: 'Otra sintética' }),
      ]) {
        const response = await call;
        expect([response.status, response.body.code]).toEqual([409, 'PRIVACY_DATA_BLOCKED']);
      }
    };
    await refused();
    permissions = [AccessPermissionKey.PARTIES_READ, AccessPermissionKey.PRIVACY_READ];
    await http().patch(`${rolesUrl}/${supplierId}`).expect(403);
    permissions = [AccessPermissionKey.PARTIES_MANAGE];
    expect(await rolesOf(partyId)).toEqual(before);
    expect(await roleTrail(partyId)).toEqual([]);

    const removed = await http().patch(`${rolesUrl}/${supplierId}`).expect(200);

    expect(Object.keys(removed.body.data).sort()).toEqual([
      'createdAt',
      'createdBy',
      'id',
      'partyId',
      'role',
      'status',
      'updatedAt',
      'validFrom',
      'validTo',
    ]);
    expect(await rolesOf(partyId)).toEqual([
      { role: 'CUSTOMER', status: 'ACTIVE', ended: false },
      { role: 'SUPPLIER', status: 'INACTIVE', ended: true },
    ]);
    expect(await roleTrail(partyId)).toEqual([
      {
        action: 'UPDATE',
        entity_type: 'Parties',
        user_id: actorId,
        from_ip: true,
        new_value: expect.objectContaining({
          roleId: supplierId,
          role: 'SUPPLIER',
          status: 'INACTIVE',
          privacyMark: 'DATOS_BLOQUEADOS',
        }),
      },
    ]);

    // Ya terminado no hay nada que quitar, y tampoco se reactiva.
    await refused();
    const again = await http().patch(`${rolesUrl}/${supplierId}`);
    expect([again.status, again.body.code]).toEqual([409, 'PRIVACY_DATA_BLOCKED']);
  });

  it('bloqueado: sin constancia no se quita el rol', async () => {
    const partyId = await importParty();
    const roleId = await insertRole(partyId, PartyRoleType.SUPPLIER);
    await block(partyId);
    const before = await rolesOf(partyId);
    const logWithin = jest
      .spyOn(app.get(AuditService), 'logWithin')
      .mockRejectedValueOnce(new Error('fallo sintético'));

    const response = await http().patch(`/parties/${partyId}/roles/${roleId}`);

    logWithin.mockRestore();
    expect([response.status, response.body.code]).toEqual([503, 'PRIVACY_AUDIT_UNAVAILABLE']);
    expect(await rolesOf(partyId)).toEqual(before);
  });

  it('suprimido: el rol de proveedor tampoco se quita', async () => {
    const partyId = await importParty();
    const roleId = await insertRole(partyId, PartyRoleType.SUPPLIER);
    await block(partyId);
    await inTenant((qr) => erase(partyId, qr));

    const response = await http().patch(`/parties/${partyId}/roles/${roleId}`);

    expect([response.status, response.body.code]).toEqual([409, 'PRIVACY_TITULAR_ANONYMIZED']);
  });

  it('sin bloqueo se quita cualquier rol, con una sola constancia', async () => {
    const partyId = await importParty();
    const roleId = await insertRole(partyId, PartyRoleType.EMPLOYEE);

    await http().patch(`/parties/${partyId}/roles/${roleId.toUpperCase()}`).expect(200);

    expect(await roleTrail(partyId)).toEqual([
      expect.objectContaining({
        entity_type: 'Parties',
        user_id: actorId,
        new_value: {
          roleId,
          role: 'EMPLOYEE',
          status: 'INACTIVE',
          _auditChangedFields: ['status', 'validTo'],
        },
      }),
    ]);
  });

  it('alta y edición: notas, fechas y ubicación no llegan a la auditoría', async () => {
    const personal = {
      notes: 'nota-sintetica',
      birthDate: '1990-05-17T00:00:00Z',
      incorporationDate: '2001-03-09T00:00:00Z',
      verificationDigit: '7',
    };
    const partyId = await createNamed('Persona sintética auditada', personal);
    await query(
      `UPDATE party SET address = 'direccion-sintetica', city = 'ciudad-sintetica',
              department = 'departamento-sintetico', latitude = 4.1234567, longitude = -74.7654321
        WHERE id = $1`,
      [partyId],
    );
    await http().patch(`/parties/${partyId}`).send({ notes: 'nota-editada' }).expect(200);

    await new Promise((resolve) => setTimeout(resolve, 300));
    const audit = await query<Array<{ new_value: unknown }>>(
      'SELECT new_value FROM audit_logs WHERE entity_id = $1',
      [partyId],
    );
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toMatch(
      /nota-|1990|2001-03|verificationDigit|sintetic[ao]"|ciudad|departamento|4\.123|74\.765/u,
    );
  });

  it.each(['bloqueado', 'suprimido'])(
    'importación y puerto de lectura con un titular %s',
    async (state) => {
      const partyId = await importParty();
      if (state === 'bloqueado') await block(partyId);
      else await inTenant((qr) => erase(partyId, qr));
      const before = await contactRows(partyId);

      const created = await TenantContext.run(tenant, () =>
        inTenant((qr) =>
          writer.addContactsIfAbsent(partyId, [{ type: PartyContactType.EMAIL, value: VALUE }], {
            manager: qr.manager,
          }),
        ),
      );
      expect(created).toEqual([]);
      expect(await contactRows(partyId)).toEqual(before);

      const open = await importParty();
      await TenantContext.run(tenant, async () => {
        await expect(reader.listContacts(partyId)).resolves.toEqual([]);
        await expect(reader.listContacts(open)).resolves.toHaveLength(1);
        const batch = await reader.listContactsForIds([partyId, open]);
        expect([...batch.keys()]).toEqual([open]);
      });
    },
  );

  it.each([
    [
      'removeContacts',
      (id: string, ids: string[], ctx: PartyWriteContext) => writer.removeContacts(id, ids, ctx),
    ],
    [
      'removeOrphanImportedParties',
      (id: string, _ids: string[], ctx: PartyWriteContext) =>
        writer.removeOrphanImportedParties([id], PartyRoleType.CUSTOMER, ctx),
    ],
  ])('%s espera al tercero antes de tocar sus contactos', async (_name, remove) => {
    const partyId = await importParty();
    const ids = (await contactRows(partyId)).map((row) => row.id);
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    let pending: Promise<unknown>;
    try {
      await runner.query(`SET LOCAL search_path TO "${tenant.schemaName}", public`);
      await runner.query('SELECT 1 FROM party WHERE id = $1 FOR UPDATE', [partyId]);
      pending = TenantContext.run(tenant, () =>
        inTenant(async (qr) => remove(partyId, ids, { manager: qr.manager })),
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      // Los contactos siguen ahí y libres: el borrado no empezó por ellos.
      const held = await runner.query(
        'SELECT id FROM party_contact WHERE party_id = $1 FOR UPDATE NOWAIT',
        [partyId],
      );
      expect(held).toHaveLength(ids.length);
      await runner.commitTransaction();
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
    await pending;
    expect(await contactRows(partyId)).toEqual([]);
  });

  /** Transacción aparte con el `search_path` del tenant, para sostener bloqueos a mano. */
  const holding = async (work: (runner: QueryRunner) => Promise<void>) => {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`SET LOCAL search_path TO "${tenant.schemaName}", public`);
      await work(runner);
      if (runner.isTransactionActive) await runner.commitTransaction();
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  };
  const pause = () => new Promise((resolve) => setTimeout(resolve, 500));

  it('cambiar el documento toma el advisory lock antes que la fila, como el alta', async () => {
    const partyId = await createNamed('Orden de bloqueos');
    const documentNumber = String(Math.floor(Math.random() * 1e10));
    const key = `party:CC:${createPartyPiiCrypto(config).documentHmac(
      DocumentTypeParty.CC,
      documentNumber,
    )}`;
    let pending!: Promise<{ status: number }>;

    await holding(async (runner) => {
      await runner.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
      pending = http()
        .patch(`/parties/${partyId}`)
        .send({ documentNumber })
        .then((response) => response);
      await pause();
      // El PATCH espera el advisory lock sin haber tomado todavía la fila.
      await expect(
        runner.query('SELECT id FROM party WHERE id = $1 FOR UPDATE NOWAIT', [partyId]),
      ).resolves.toHaveLength(1);
    });

    expect((await pending).status).toBe(200);
  });

  it('la limpieza de huérfanos no borra al tercero que un alta simultánea acaba de usar', async () => {
    const partyId = await importParty();
    const [row] = await query<Array<{ document_number: string }>>(
      'SELECT document_number FROM party WHERE id = $1',
      [partyId],
    );
    const documentNumber = createPartyPiiCrypto(config).decrypt(row!.document_number);
    let pending!: Promise<string[]>;

    await holding(async (runner) => {
      await writer.ensurePartyWithRole(
        {
          partyType: PartyType.NATURAL,
          documentType: DocumentTypeParty.CC,
          documentNumber,
          displayName: 'Persona sintética',
        },
        PartyRoleType.SUPPLIER,
        { manager: runner.manager },
      );
      pending = TenantContext.run(tenant, () =>
        inTenant(async (qr) =>
          writer.removeOrphanImportedParties([partyId], PartyRoleType.CUSTOMER, {
            manager: qr.manager,
          }),
        ),
      );
      await pause();
    });

    await expect(pending).resolves.toEqual([]);
    expect((await partyRow(partyId))!['roles']).toHaveLength(2);
    expect(await contactRows(partyId)).toHaveLength(1);
  });
});
