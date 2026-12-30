import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { TenantContext } from '@iwana/db';
import { AccessPermissionKey, listRetentionCasesQuerySchema } from '@iwana/shared';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import * as tenantQuery from '../ports/privacy-tenant-query';
import { RetentionExpiryCasesController } from './retention-expiry-cases.controller';
import { RetentionExpiryCasesService } from './retention-expiry-cases.service';

const caseId = '61000000-0000-4000-8000-000000000001';
const actorId = '61000000-0000-4000-8000-000000000002';
const tenantId = '61000000-0000-4000-8000-000000000003';
const url = `/privacy/retention-expiry/${caseId}/anonymize`;
const body = { reason: 'RETENTION_PERIOD_ENDED', confirm: true };

describe('Datos vencidos: contrato HTTP', () => {
  let app: INestApplication;
  let granted: AccessPermissionKey[] = [];
  let tokenType = 'tenant';
  const casesService = { list: jest.fn(), anonymize: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [RetentionExpiryCasesController],
      providers: [
        PermissionsGuard,
        { provide: RetentionExpiryCasesService, useValue: casesService },
        {
          provide: EffectivePermissionsService,
          useValue: { getEffectivePermissionsForUser: jest.fn(async () => granted) },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = {
            sub: actorId,
            type: tokenType,
            role: 'AUDITOR',
            tenantId,
          };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    casesService.list.mockReset().mockResolvedValue({ items: [] });
    casesService.anonymize.mockReset().mockResolvedValue({ id: caseId });
    granted = [];
    tokenType = 'tenant';
  });

  afterAll(() => app.close());

  it('CA-03: cada ruta exige su permiso y la audiencia de empresa', async () => {
    const server = app.getHttpServer();
    await request(server).get('/privacy/retention-expiry').expect(403);
    granted = [AccessPermissionKey.PRIVACY_READ];
    await request(server).get('/privacy/retention-expiry').expect(200);
    await request(server).post(url).send(body).expect(403);
    granted = [AccessPermissionKey.PRIVACY_MANAGE];
    await request(server).post(url).send(body).expect(200);
    expect(casesService.anonymize).toHaveBeenCalledWith(caseId, body, actorId);
    tokenType = 'platform';
    await request(server).get('/privacy/retention-expiry').expect(403);
    await request(server).post(url).send(body).expect(403);
  });

  it.each([
    ['sin confirmación', { reason: 'RETENTION_PERIOD_ENDED' }],
    ['confirmación negada', { ...body, confirm: false }],
    ['motivo libre', { ...body, reason: 'otro' }],
    ['campo de más', { ...body, note: 'x' }],
  ])('rechaza el cuerpo %s', async (_name, payload) => {
    granted = [AccessPermissionKey.PRIVACY_MANAGE];
    const response = await request(app.getHttpServer()).post(url).send(payload).expect(400);
    expect(response.body.code).toBe('VALIDATION_ERROR');
    expect(casesService.anonymize).not.toHaveBeenCalled();
  });

  it('el cuerpo del 409 lleva el código y el motivo de la revisión', async () => {
    jest
      .spyOn(tenantQuery, 'withPrivacyTenant')
      .mockImplementation(async (_source, operation) => operation({} as never));
    const decision = {
      ok: false,
      code: 'RETENTION_REVIEW_REQUIRED',
      reviewReason: 'UNRECONCILED_SCOPE',
    };
    const real = new RetentionExpiryCasesService(
      {} as never,
      {} as never,
      { decideCase: async () => decision } as never,
      {} as never,
    );
    casesService.anonymize.mockImplementation((...args: Parameters<typeof real.anonymize>) =>
      real.anonymize(...args),
    );
    granted = [AccessPermissionKey.PRIVACY_MANAGE];
    const response = await request(app.getHttpServer()).post(url).send(body).expect(409);
    expect(response.body).toMatchObject({
      code: decision.code,
      reviewReason: decision.reviewReason,
    });
    jest.restoreAllMocks();
  });

  it('rechaza una consulta o un identificador inválidos', async () => {
    granted = [AccessPermissionKey.PRIVACY_READ, AccessPermissionKey.PRIVACY_MANAGE];
    const server = app.getHttpServer();
    await request(server).get('/privacy/retention-expiry?limit=51').expect(400);
    await request(server).get('/privacy/retention-expiry?section=done').expect(400);
    await request(server).post('/privacy/retention-expiry/x/anonymize').send(body).expect(400);
  });

  it('publica las dos rutas en OpenAPI', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining([
        '/privacy/retention-expiry',
        '/privacy/retention-expiry/{id}/anonymize',
      ]),
    );
  });
});

describe('Datos vencidos: estado de la revisión diaria', () => {
  const manager = { query: jest.fn(async () => []) };
  const job = (finishedOn?: number, name = 'privacy-retention-expiry-tenant', own = tenantId) => ({
    name,
    finishedOn,
    data: { tenantId: own },
    failedReason: 'no se expone',
  });
  const review = async (getJobs: (states: string[]) => Promise<unknown[]>) => {
    const service = new RetentionExpiryCasesService(
      {} as never,
      { getJobs } as never,
      {} as never,
      { findSubscriberIds: async () => new Map() },
    );
    const result = await service.list(listRetentionCasesQuerySchema.parse({}));
    return result.dailyReview;
  };
  const queue =
    (byState: Record<string, unknown[]>) =>
    async ([first]: string[]) =>
      byState[first!] ?? [];

  beforeAll(() => {
    jest
      .spyOn(tenantQuery, 'withPrivacyTenant')
      .mockImplementation(async (_source, operation) => operation(manager as never));
    jest.spyOn(TenantContext, 'getOrThrow').mockReturnValue({ tenantId } as never);
  });

  afterAll(() => jest.restoreAllMocks());

  it.each<[string, Record<string, unknown[]>, string, number | null]>([
    ['sin registro', {}, 'UNKNOWN', null],
    ['terminada', { completed: [job(2_000)], failed: [job(1_000)] }, 'IDLE', 2_000],
    ['fallida', { completed: [job(1_000)], failed: [job(2_000)] }, 'FAILED', 2_000],
    ['en curso', { active: [job()], completed: [job(1_000)] }, 'RUNNING', 1_000],
    [
      'de otra empresa o del barrido',
      {
        active: [job(undefined, 'privacy-retention-expiry-sweep'), job(undefined, undefined, 'x')],
      },
      'UNKNOWN',
      null,
    ],
  ])('%s', async (_name, byState, state, at) => {
    await expect(review(queue(byState))).resolves.toEqual({
      state,
      lastRunAt: at === null ? null : new Date(at).toISOString(),
    });
  });

  it('una cola caída o sin respuesta no detiene la lista', async () => {
    const unknown = { state: 'UNKNOWN', lastRunAt: null };
    await expect(review(async () => Promise.reject(new Error('sin cola')))).resolves.toEqual(
      unknown,
    );
    await expect(review(() => new Promise<unknown[]>(() => undefined))).resolves.toEqual(unknown);
  });
});
