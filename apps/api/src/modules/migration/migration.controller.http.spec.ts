import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { NextFunction, Request as ExpressRequest, Response } from 'express';
import JSZip from 'jszip';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { STORAGE_PORT } from '@iwana/storage';
import {
  AccessPermissionKey,
  MIGRATION_IMPORT_LIMITS,
  MIGRATION_IMPORT_QUEUE,
  MIGRATION_PURGE_POSTPONE_REASONS,
  MigrationAuthorsRefreshResultSchema,
  TenantStatus,
  UserRole,
} from '@iwana/shared';
import { REDIS_CLIENT } from '../redis/redis.module';
import { AuditService } from '../audit/audit.service';
import { EffectivePermissionsService } from '../access-control/services/effective-permissions.service';
import { PermissionsGuard } from '../access-control/guards/permissions.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { JWT_CLAIMS_BY_TOKEN_TYPE } from '../auth/auth.constants';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { TenantMiddleware } from '../tenant/tenant.middleware';
import { TenantService } from '../tenant/tenant.service';
import { MigrationBatchesController, MigrationMappingsController } from './migration.controller';
import { MigrationBatchesService } from './migration-batches.service';
import { MigrationCrypto } from './migration-crypto';
import { MigrationMappingsService } from './migration-mappings.service';
import { MigrationPromotionService } from './migration-promotion.service';
import { MigrationPurgeService } from './migration-purge.service';
import { MigrationRevertService } from './migration-revert.service';
import { MigrationTitularDisclosure } from './migration-titular-disclosure';
import { buildSyntheticUispZip } from './test/uisp-zip.fixture';
import { AudienceGuard } from '../auth/guards/audience.guard';

const keyPair = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const tenantId = '68000000-0000-4000-8000-000000000001';
const schemaName = 'tenant_migration_guard_test';
const adminId = '68000000-0000-4000-8000-000000000010';
const adminWithoutPermissionId = '68000000-0000-4000-8000-000000000011';
/** NOC con la clave de importación, sin `crm.subscribers.delete` ni `lookup` (D-3, SR2-07/08). */
const nocId = '68000000-0000-4000-8000-000000000012';
const tenant = { id: tenantId, schemaName, slug: 'migration-guard', status: TenantStatus.ACTIVE };

/**
 * Seguridad HTTP de la importación (ADR-110 D9; ADR-120 ola 2): `migration.clients.import.manage`
 * en cualquier rol; revertir exige además `crm.subscribers.delete` y revelar titulares, `lookup`;
 * tipo, tamaño, cantidad y ZIP malicioso se rechazan antes de tocar storage o la base.
 */
describe('Importación UISP — seguridad HTTP', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  const storage = { putObject: jest.fn(), deleteObject: jest.fn() };
  const queue = { add: jest.fn() };
  const audit = { log: jest.fn(), logWithin: jest.fn() };
  const promotion = {
    requestPromotion: jest.fn(async (_scope: unknown, id: string) => ({ id, status: 'CARGADO' })),
    reconcile: jest.fn(),
    refreshAuthors: jest.fn(),
  };
  const reversion = { revert: jest.fn() };
  const purge = { purgeFiles: jest.fn(), postponePurge: jest.fn() };
  const mappings = {
    list: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({}),
    update: jest.fn().mockResolvedValue({}),
  };
  let batchesService: MigrationBatchesService;
  const queries: string[] = [];
  const fakeQueryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {},
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      queries.push(sql);
      if (sql.includes('INSERT INTO migration_batches')) {
        return [
          {
            id: params[0],
            source: 'UISP_ZIP',
            status: 'SIMULADO',
            counts: JSON.parse(params[2] as string),
            rejections: {},
            created_by: params[4],
            created_at: new Date('2026-11-12T10:00:00Z'),
            purge_after: new Date('2026-12-12T10:00:00Z'),
            purged_at: null,
          },
        ];
      }
      return [];
    }),
  };
  const dataSource = { createQueryRunner: () => fakeQueryRunner };
  const effectivePermissions = {
    getEffectivePermissionsForUser: jest.fn(async (userId: string) => {
      if (userId === adminWithoutPermissionId) return [];
      if (userId === nocId) return [AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE];
      return [
        AccessPermissionKey.MIGRATION_CLIENTS_IMPORT_MANAGE,
        AccessPermissionKey.CRM_SUBSCRIBERS_DELETE,
        AccessPermissionKey.CRM_SUBSCRIBERS_LOOKUP,
      ];
    }),
  };
  const config = new ConfigService({
    PII_ENCRYPTION_KEY: '34'.repeat(32),
    MFA_ENCRYPTION_KEY: '56'.repeat(32),
    PII_HASH_KEY: '78'.repeat(32),
    NODE_ENV: 'test',
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({
          privateKey: keyPair.privateKey,
          publicKey: keyPair.publicKey,
          signOptions: { algorithm: 'RS256' },
          verifyOptions: { algorithms: ['RS256'] },
        }),
      ],
      controllers: [MigrationBatchesController, MigrationMappingsController],
      providers: [
        JwtAuthGuard,
        JwtStrategy,
        PermissionsGuard,
        TenantMiddleware,
        MigrationBatchesService,
        { provide: MigrationCrypto, useValue: new MigrationCrypto(config) },
        { provide: ConfigService, useValue: { getOrThrow: () => keyPair.publicKey } },
        { provide: REDIS_CLIENT, useValue: { get: jest.fn().mockResolvedValue(null) } },
        {
          provide: TenantService,
          useValue: {
            findById: jest.fn().mockResolvedValue(tenant),
            findBySlug: jest.fn().mockResolvedValue(tenant),
          },
        },
        { provide: EffectivePermissionsService, useValue: effectivePermissions },
        { provide: AuditService, useValue: audit },
        { provide: STORAGE_PORT, useValue: storage },
        { provide: getQueueToken(MIGRATION_IMPORT_QUEUE), useValue: queue },
        { provide: getDataSourceToken(), useValue: dataSource },
        { provide: MigrationMappingsService, useValue: mappings },
        { provide: MigrationTitularDisclosure, useValue: {} },
        { provide: MigrationPromotionService, useValue: promotion },
        { provide: MigrationRevertService, useValue: reversion },
        { provide: MigrationPurgeService, useValue: purge },
      ],
    }).compile();

    jwtService = moduleRef.get(JwtService);
    batchesService = moduleRef.get(MigrationBatchesService);
    app = moduleRef.createNestApplication();
    const tenantMiddleware = moduleRef.get(TenantMiddleware);
    app.use((req: ExpressRequest, res: Response, next: NextFunction) => {
      void tenantMiddleware.use(req, res, next).catch(next);
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    queries.length = 0;
  });

  function token(role: string, sub: string): string {
    const claims = JWT_CLAIMS_BY_TOKEN_TYPE.tenant;
    return jwtService.sign(
      {
        sub,
        email: 'a'.repeat(64),
        role,
        tenantId,
        schemaName,
        jti: `migration-${randomUUID()}`,
        type: 'tenant',
      },
      { issuer: claims.issuer, audience: claims.audience },
    );
  }

  function upload(sub: string, role: string = UserRole.ADMIN) {
    return request(app.getHttpServer())
      .post('/migration/batches')
      .set('Authorization', `Bearer ${token(role, sub)}`)
      .set('X-Tenant-Slug', tenant.slug);
  }

  it('monta JwtAuthGuard y PermissionsGuard, sin RolesGuard, en ambos controladores (D-3)', () => {
    for (const controller of [MigrationBatchesController, MigrationMappingsController]) {
      expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toEqual([
        JwtAuthGuard,
        AudienceGuard,
        PermissionsGuard,
      ]);
    }
  });

  it('sin token responde 401', async () => {
    await request(app.getHttpServer()).get('/migration/batches').expect(401);
  });

  it('un rol distinto de ADMIN con migration.clients.import.manage importa (D-3)', async () => {
    await upload(nocId, UserRole.NOC)
      .attach('files', await buildSyntheticUispZip(), 'cliente.zip')
      .expect(202);
    expect(storage.putObject).toHaveBeenCalledTimes(1);
  });

  it('ADMIN sin migration.clients.import.manage recibe 403', async () => {
    await upload(adminWithoutPermissionId)
      .attach('files', await buildSyntheticUispZip(), 'cliente.zip')
      .expect(403);
    await request(app.getHttpServer())
      .get('/migration/mappings')
      .set('Authorization', `Bearer ${token(UserRole.ADMIN, adminWithoutPermissionId)}`)
      .set('X-Tenant-Slug', tenant.slug)
      .expect(403);
    expect(storage.putObject).not.toHaveBeenCalled();
  });

  it('ADMIN con permiso crea el lote: ZIP cifrado, auditoría y job sin PII', async () => {
    const zip = await buildSyntheticUispZip();
    const response = await upload(adminId)
      .attach('files', zip, 'cliente-a.zip')
      .attach('files', await buildSyntheticUispZip({ clientId: 9002 }), 'cliente-b.zip')
      .expect(202);
    expect(response.body.data).toMatchObject({
      status: 'SIMULADO',
      processing: 'PENDIENTE',
      filesReceived: 2,
      createdBy: adminId,
    });
    const batchId = response.body.data.id as string;
    expect(storage.putObject).toHaveBeenCalledTimes(2);
    const [key, body] = storage.putObject.mock.calls[0] as [string, Buffer];
    expect(key).toBe(`${schemaName}/migration/${batchId}/0.zip.enc`);
    expect(body.subarray(0, 4).toString('ascii')).toBe('IWE1');
    expect(body.includes(zip.subarray(0, 64))).toBe(false);
    expect(audit.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CREATE',
        entityType: 'MigrationBatch',
        entityId: batchId,
      }),
      fakeQueryRunner.manager,
    );
    expect(queue.add).toHaveBeenCalledWith(
      'simulate-batch',
      { version: 1, tenantId, batchId },
      expect.objectContaining({ jobId: `migration-simulate-${batchId}` }),
    );
    expect(fakeQueryRunner.commitTransaction).toHaveBeenCalled();
    expect(queries.some((sql) => sql.includes('SET LOCAL search_path'))).toBe(true);
  });

  it('si no se puede encolar, revierte la transacción y borra los objetos (503)', async () => {
    queue.add.mockRejectedValueOnce(new Error('redis caído'));
    const response = await upload(adminId)
      .attach('files', await buildSyntheticUispZip(), 'cliente.zip')
      .expect(503);
    expect(response.body.code ?? response.body.message?.code).toBeDefined();
    expect(fakeQueryRunner.rollbackTransaction).toHaveBeenCalled();
    expect(storage.deleteObject).toHaveBeenCalledTimes(1);
  });

  it('sin archivos responde 400 MIGRATION_FILES_REQUIRED', async () => {
    const response = await upload(adminId).expect(400);
    expect(JSON.stringify(response.body)).toContain('MIGRATION_FILES_REQUIRED');
  });

  it('un archivo que no es ZIP responde 400 sin tocar storage', async () => {
    const response = await upload(adminId)
      .attach('files', Buffer.from('%PDF-1.4 falso'), 'cliente.zip')
      .expect(400);
    expect(JSON.stringify(response.body)).toContain('MIGRATION_FILE_TYPE_NOT_ALLOWED');
    expect(storage.putObject).not.toHaveBeenCalled();
  });

  it('un ZIP con extensión distinta responde 400', async () => {
    const response = await upload(adminId)
      .attach('files', await buildSyntheticUispZip(), 'cliente.exe')
      .expect(400);
    expect(JSON.stringify(response.body)).toContain('MIGRATION_FILE_TYPE_NOT_ALLOWED');
  });

  it('un ZIP con path traversal responde 400 MIGRATION_ZIP_REJECTED', async () => {
    const zip = new JSZip();
    zip.file('client.json', '{"id":1}');
    zip.file('../../etc/cron.d/x', 'malicioso');
    const response = await upload(adminId)
      .attach('files', await zip.generateAsync({ type: 'nodebuffer' }), 'cliente.zip')
      .expect(400);
    expect(JSON.stringify(response.body)).toContain('ZIP_RUTA_NO_PERMITIDA');
    expect(storage.putObject).not.toHaveBeenCalled();
  });

  it('una bomba de compresión responde 400 sin descomprimirla', async () => {
    const zip = new JSZip();
    zip.file('client.json', '{"id":1}');
    zip.file('relleno.bin', Buffer.alloc(30 * 1024 * 1024));
    const bomb = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    expect(bomb.length).toBeLessThan(MIGRATION_IMPORT_LIMITS.maxZipBytes);
    const response = await upload(adminId).attach('files', bomb, 'cliente.zip').expect(400);
    expect(JSON.stringify(response.body)).toContain('ZIP_COMPRESION_SOSPECHOSA');
  });

  it('más ZIP de los permitidos por lote se rechaza', async () => {
    const zip = await buildSyntheticUispZip();
    let req = upload(adminId);
    for (let index = 0; index <= MIGRATION_IMPORT_LIMITS.maxZipsPerBatch; index += 1) {
      req = req.attach('files', zip, `cliente-${index}.zip`);
    }
    const response = await req;
    expect([400, 413]).toContain(response.status);
    expect(storage.putObject).not.toHaveBeenCalled();
  });

  function post(path: string, sub: string, role: string = UserRole.ADMIN) {
    return request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token(role, sub)}`)
      .set('X-Tenant-Slug', tenant.slug);
  }

  it('promover, conciliar y revertir exigen migration.clients.import.manage', async () => {
    const id = randomUUID();
    for (const action of ['promote', 'reconcile', 'revert']) {
      await post(`/migration/batches/${id}/${action}`, adminWithoutPermissionId).expect(403);
      await request(app.getHttpServer()).post(`/migration/batches/${id}/${action}`).expect(401);
    }
    expect(promotion.requestPromotion).not.toHaveBeenCalled();
    expect(promotion.reconcile).not.toHaveBeenCalled();
    expect(reversion.revert).not.toHaveBeenCalled();
  });

  it('revertir exige además crm.subscribers.delete (SR2-08)', async () => {
    const id = randomUUID();
    await post(`/migration/batches/${id}/revert`, nocId, UserRole.NOC).expect(403);
    expect(reversion.revert).not.toHaveBeenCalled();
    await post(`/migration/batches/${id}/promote`, nocId, UserRole.NOC).expect(202);
    expect(promotion.requestPromotion).toHaveBeenCalledWith({ tenantId, schemaName }, id, nocId);
  });

  it('pasa crm.subscribers.lookup a pendientes y equivalencias de titular (SR2-07)', async () => {
    const id = randomUUID();
    const pending = jest.spyOn(batchesService, 'pendingMappings').mockResolvedValue([]);
    const get = (path: string, sub: string, role: string = UserRole.ADMIN) =>
      request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${token(role, sub)}`)
        .set('X-Tenant-Slug', tenant.slug);
    await get(`/migration/batches/${id}/pending-mappings`, adminId).expect(200);
    await get(`/migration/batches/${id}/pending-mappings`, nocId, UserRole.NOC).expect(200);
    expect(pending.mock.calls).toEqual([
      [{ tenantId, schemaName }, id, { id: adminId, role: UserRole.ADMIN }, true],
      [{ tenantId, schemaName }, id, { id: nocId, role: UserRole.NOC }, false],
    ]);

    const body = { kind: 'TITULAR', externalValue: '9001', action: 'EQUIVALE', targetRef: id };
    await post('/migration/mappings', nocId, UserRole.NOC).send(body).expect(201);
    await request(app.getHttpServer())
      .patch(`/migration/mappings/${id}`)
      .set('Authorization', `Bearer ${token(UserRole.ADMIN, adminId)}`)
      .set('X-Tenant-Slug', tenant.slug)
      .send({ action: 'EQUIVALE', targetRef: id })
      .expect(200);
    expect(mappings.create).toHaveBeenCalledWith(
      { tenantId, schemaName },
      expect.objectContaining({ kind: 'TITULAR' }),
      { id: nocId, role: UserRole.NOC },
      false,
    );
    expect(mappings.update).toHaveBeenCalledWith(
      { tenantId, schemaName },
      id,
      expect.objectContaining({ targetRef: id }),
      { id: adminId, role: UserRole.ADMIN },
      true,
    );
    pending.mockRestore();
  });

  it('listar equivalencias pasa crm.subscribers.lookup para ocultar el destino de TITULAR (SR2-07, C3)', async () => {
    const list = (sub: string, role: string) =>
      request(app.getHttpServer())
        .get('/migration/mappings?kind=TITULAR')
        .set('Authorization', `Bearer ${token(role, sub)}`)
        .set('X-Tenant-Slug', tenant.slug)
        .expect(200);
    await list(adminId, UserRole.ADMIN);
    await list(nocId, UserRole.NOC);
    expect(mappings.list.mock.calls).toEqual([
      [{ tenantId, schemaName }, true, 'TITULAR'],
      [{ tenantId, schemaName }, false, 'TITULAR'],
    ]);
  });

  it('OpenAPI documenta los errores de TITULAR y lo condicional de pendientes y equivalencias (SR2-07)', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const responses = (path: string, method: 'get' | 'post' | 'patch') =>
      (document.paths[path]?.[method]?.responses ?? {}) as Record<string, { description: string }>;
    for (const [path, method] of [
      ['/migration/mappings', 'post'],
      ['/migration/mappings/{id}', 'patch'],
    ] as const) {
      const byStatus = responses(path, method);
      expect(byStatus['403']?.description).toMatch(/crm\.subscribers\.lookup/u);
      expect(byStatus['429']?.description).toMatch(/SUBSCRIBER_LOOKUP_RATE_LIMITED/u);
      expect(byStatus['503']?.description).toMatch(/RATE_LIMIT_STORE_UNAVAILABLE/u);
    }
    expect(
      responses('/migration/batches/{id}/pending-mappings', 'get')['200']?.description,
    ).toMatch(/candidateWithheld/u);
    expect(responses('/migration/mappings', 'get')['200']?.description).toMatch(/targetRef/u);
    expect(responses('/migration/batches/{id}/pending-mappings', 'get')['403']?.description).toBe(
      'Se requiere migration.clients.import.manage.',
    );
  });

  it('promover responde 202 con el tenant del JWT y el actor', async () => {
    const id = randomUUID();
    const response = await post(`/migration/batches/${id}/promote`, adminId).expect(202);
    expect(response.body.data).toEqual({ id, status: 'CARGADO' });
    expect(promotion.requestPromotion).toHaveBeenCalledWith({ tenantId, schemaName }, id, adminId);
  });

  it('conciliar y revertir delegan con el tenant del JWT; un id no UUID responde 400', async () => {
    const id = randomUUID();
    promotion.reconcile.mockResolvedValueOnce({ resultado: 'CONCILIADO' });
    reversion.revert.mockResolvedValueOnce({ id, status: 'REVERTIDO' });
    await post(`/migration/batches/${id}/reconcile`, adminId).expect(200);
    await post(`/migration/batches/${id}/revert`, adminId).expect(200);
    expect(promotion.reconcile).toHaveBeenCalledWith({ tenantId, schemaName }, id, adminId);
    expect(reversion.revert).toHaveBeenCalledWith({ tenantId, schemaName }, id, adminId);
    await post('/migration/batches/no-es-uuid/revert', adminId).expect(400);
  });

  it('actualizar autores exige el permiso y delega con el tenant del JWT', async () => {
    const id = randomUUID();
    const path = `/migration/batches/${id}/refresh-authors`;
    await post(path, adminWithoutPermissionId).expect(403);
    await request(app.getHttpServer()).post(path).expect(401);
    expect(promotion.refreshAuthors).not.toHaveBeenCalled();

    const result = { tickets: 2, comentarios: 3, pagos: 1, respetados: 1, sinEnlazar: 4 };
    promotion.refreshAuthors.mockResolvedValueOnce(result);
    const response = await post(path, adminId).expect(200);
    expect(MigrationAuthorsRefreshResultSchema.parse(response.body.data)).toEqual(result);
    expect(promotion.refreshAuthors).toHaveBeenCalledWith({ tenantId, schemaName }, id, adminId);
    await post('/migration/batches/no-es-uuid/refresh-authors', adminId).expect(400);
  });

  it('borrar archivos y aplazar exigen el permiso y delegan con el tenant del JWT', async () => {
    const id = randomUUID();
    const body = { days: 15, reason: 'REVISION_PENDIENTE' };
    for (const action of ['purge-files', 'postpone-purge']) {
      const path = `/migration/batches/${id}/${action}`;
      await post(path, adminWithoutPermissionId).send(body).expect(403);
      await request(app.getHttpServer()).post(path).send(body).expect(401);
      await post(`/migration/batches/no-es-uuid/${action}`, adminId).send(body).expect(400);
    }
    expect(purge.purgeFiles).not.toHaveBeenCalled();
    expect(purge.postponePurge).not.toHaveBeenCalled();

    purge.purgeFiles.mockResolvedValueOnce({ id });
    purge.postponePurge.mockResolvedValueOnce({ id });
    const purged = await post(`/migration/batches/${id}/purge-files`, nocId, UserRole.NOC).expect(
      200,
    );
    expect(purged.body).toEqual({ data: { id } });
    await post(`/migration/batches/${id}/postpone-purge`, adminId).send(body).expect(200);
    expect(purge.purgeFiles).toHaveBeenCalledWith({ tenantId, schemaName }, id, nocId);
    expect(purge.postponePurge).toHaveBeenCalledWith({ tenantId, schemaName }, id, body, adminId);
  });

  it.each([{}, { days: 8, reason: 'OTRO' }, { days: 7, reason: 'texto libre' }])(
    'aplazar con %j responde 400',
    async (body) => {
      await post(`/migration/batches/${randomUUID()}/postpone-purge`, adminId)
        .send(body)
        .expect(400);
      expect(purge.postponePurge).not.toHaveBeenCalled();
    },
  );

  it('la lista valida purgeWithinDays y lo pasa al servicio', async () => {
    const list = jest.spyOn(batchesService, 'list').mockResolvedValue({ data: [], total: 0 });
    const get = (query: string) =>
      request(app.getHttpServer())
        .get(`/migration/batches${query}`)
        .set('Authorization', `Bearer ${token(UserRole.ADMIN, adminId)}`)
        .set('X-Tenant-Slug', tenant.slug);
    await get('?purgeWithinDays=7').expect(200);
    await get('').expect(200);
    await get('?purgeWithinDays=31').expect(400);
    expect(list.mock.calls).toEqual([
      [{ tenantId, schemaName }, 1, 20, 7],
      [{ tenantId, schemaName }, 1, 20, undefined],
    ]);
    list.mockRestore();
  });

  it('OpenAPI documenta la retención: filtro, cuerpo cerrado y errores', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const list = document.paths['/migration/batches']?.get;
    expect(list?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'purgeWithinDays',
          required: false,
          schema: { type: 'integer', minimum: 1, maximum: 30 },
        }),
      ]),
    );
    const postpone = document.paths['/migration/batches/{id}/postpone-purge']?.post;
    expect(JSON.stringify(postpone?.requestBody)).toContain(
      JSON.stringify([...MIGRATION_PURGE_POSTPONE_REASONS]),
    );
    expect(JSON.stringify(postpone?.responses['409'])).toContain('MIGRATION_BATCH_ERASURE_PENDING');
    expect(
      JSON.stringify(document.paths['/migration/batches/{id}/purge-files']?.post?.responses['409']),
    ).toContain('MIGRATION_BATCH_FILES_NOT_PURGEABLE');
  });

  it('el id de lote no UUID responde 400', async () => {
    await request(app.getHttpServer())
      .get('/migration/batches/no-es-uuid')
      .set('Authorization', `Bearer ${token(UserRole.ADMIN, adminId)}`)
      .set('X-Tenant-Slug', tenant.slug)
      .expect(400);
  });
});
