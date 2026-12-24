import { randomUUID } from 'node:crypto';
import { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common';
import { APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { getDataSourceToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import { AccessPermissionKey, AcquisitionChannel, UserRole } from '@iwana/shared';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { AudienceGuard } from '../../auth/guards/audience.guard';
import { PermissionsGuard } from '../../access-control/guards/permissions.guard';
import { EffectivePermissionsService } from '../../access-control/services/effective-permissions.service';
import { AuditInterceptor } from '../../audit/audit.interceptor';
import { AuditService } from '../../audit/audit.service';
import { PlatformAuditService } from '../../audit/platform-audit.service';
import { AuditActorResolver } from '../../audit/audit-actor.resolver';
import { AttributionsController } from '../attributions/attributions.controller';
import { AttributionsService } from '../attributions/attributions.service';
import { ResponsibilitiesController } from '../responsibilities/responsibilities.controller';
import { ResponsibilitiesService } from '../responsibilities/responsibilities.service';
import { ExpedienteService } from '../expedientes/expediente.service';
import { ExpedienteSubresourceAccess } from '../expedientes/expediente-subresource-access';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;

const NOTE = 'Nota sintética que no debe auditarse';

/** Origen y responsable frente a titular bloqueado o anonimizado, y lo que queda en auditoría. */
describeWithDb('Origen y responsable: privacidad — PostgreSQL real', () => {
  const tenant = {
    tenantId: randomUUID(),
    schemaName: ephemeralSchemaName('tenant_mod05_priv_'),
    tenantSlug: `mod05-priv-${randomUUID().slice(0, 8)}`,
  };
  const actorId = randomUUID();
  const blocked = new Set<string>();
  let dataSource: DataSource;
  let app: INestApplication;
  let attributions: AttributionsService;
  let responsibilities: ResponsibilitiesService;

  const query = <T>(sql: string, params: unknown[] = []) =>
    runInTenantSchema(dataSource, tenant.schemaName, (qr) => qr.query(sql, params)) as Promise<T>;

  async function arrange(anonymized = false): Promise<string> {
    const id = randomUUID();
    await query(
      `INSERT INTO expediente_records
         (id, tenant_id, status, status_changed_at, full_name, source, created_by, anonymized_at,
          anonymized_request_id, document_number_encrypted)
       VALUES ($1, $2, 'PRECALIFICADO', now(), 'Persona sintética', 'PRIV', $3, $4, $5, 'cifrado-sintetico')`,
      [
        id,
        tenant.tenantId,
        actorId,
        anonymized ? new Date() : null,
        anonymized ? randomUUID() : null,
      ],
    );
    return id;
  }

  const stored = async (id: string) => {
    const [row] = await query<
      Array<{ origins: number; revoked: number; history: number; responsible: string | null }>
    >(
      `SELECT (SELECT count(*)::int FROM sales_attributions WHERE expediente_id = $1) AS origins,
              (SELECT count(*)::int FROM sales_attributions
                WHERE expediente_id = $1 AND revoked_at IS NOT NULL) AS revoked,
              (SELECT count(*)::int FROM operational_responsibility_history
                WHERE expediente_id = $1) AS history,
              (SELECT current_responsible_user_id::text FROM expediente_records WHERE id = $1)
                AS responsible`,
      [id],
    );
    return row!;
  };
  const audits = (id: string) =>
    query<Array<{ action: string; entity_type: string; old_value: unknown; new_value: unknown }>>(
      `SELECT action::text, entity_type, old_value, new_value FROM audit_logs
        WHERE entity_id = $1 ORDER BY created_at, id`,
      [id],
    );

  const originBody = {
    actorId,
    actorRole: UserRole.SALES,
    acquisitionChannel: AcquisitionChannel.WEB,
    notes: NOTE,
  };
  const http = () => request(app.getHttpServer());
  const url = (id: string, path: string) => `/crm/expedientes/${id}/${path}`;

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        `${__dirname}/../../../../../../packages/database/src/entities/*.entity.ts`,
        `${__dirname}/../**/*.entity.ts`,
      ],
      migrations: [],
      logging: false,
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA "${tenant.schemaName}"`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'MOD05 privacidad', $2, $3, 'ACTIVE', 'integration@example.invalid')`,
      [tenant.tenantId, tenant.tenantSlug, tenant.schemaName],
    );
    const migrations = createTenantDataSource(dataSource, tenant.schemaName, tenant.tenantSlug);
    await migrations.initialize();
    await applyTenantMigrationsInOrder(migrations);
    await migrations.destroy();
    await query(
      `INSERT INTO users (id, tenant_id, email, email_hmac, password_hash, role, first_name)
       VALUES ($1, $2, 'sintetico@example.invalid', 'hmac', 'x', 'SALES', 'Asesora')`,
      [actorId, tenant.tenantId],
    );

    const moduleRef = await Test.createTestingModule({
      controllers: [AttributionsController, ResponsibilitiesController],
      providers: [
        Reflector,
        AttributionsService,
        ResponsibilitiesService,
        AuditService,
        ExpedienteSubresourceAccess,
        { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
        { provide: getDataSourceToken(), useValue: dataSource },
        PlatformAuditService,
        { provide: AuditActorResolver, useValue: {} },
        {
          // Servicio real para las lecturas del expediente: si el guard o el control de acceso
          // volvieran a `findById`, aparecería su asiento de acceso al documento.
          provide: ExpedienteService,
          inject: [AuditService],
          useFactory: (auditService: AuditService) =>
            Object.assign(Object.create(ExpedienteService.prototype) as ExpedienteService, {
              dataSource,
              auditService,
              decryptValue: () => 'documento-sintetico',
              getPrivacyMarksForExpediente: async (id: string) =>
                blocked.has(id) ? ['DATOS_BLOQUEADOS'] : [],
            }),
        },
        {
          provide: EffectivePermissionsService,
          useValue: {
            getEffectivePermissionsForUser: async () => [
              AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_MANAGE,
              AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_MANAGE,
              AccessPermissionKey.CRM_EXPEDIENTES_ATTRIBUTION_READ,
              AccessPermissionKey.CRM_EXPEDIENTES_RESPONSIBILITY_READ,
            ],
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.user = { sub: actorId, role: 'ADMIN', type: req.headers['x-test-type'] ?? 'tenant' };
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
    attributions = moduleRef.get(AttributionsService);
    responsibilities = moduleRef.get(ResponsibilitiesService);
  }, 300_000);

  afterAll(async () => {
    await app?.close();
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.tenantId]);
      await dataSource.destroy();
    }
  });

  it.each([
    ['bloqueado', false, 'PRIVACY_DATA_BLOCKED'],
    ['anonimizado', true, 'PRIVACY_TITULAR_ANONYMIZED'],
  ])('titular %s: origen y responsable responden 409 sin guardar nada', async (_n, anon, code) => {
    const id = await arrange(anon);
    if (!anon) blocked.add(id);
    const calls = [
      http().post(url(id, 'attribution')).send(originBody),
      http().delete(url(id, 'attribution')).send({ reason: NOTE }),
      http().patch(url(id, 'responsibility')).send({ responsibleUserId: actorId, notes: NOTE }),
    ];
    for (const call of calls) {
      const response = await call;
      expect([response.status, response.body.code]).toEqual([409, code]);
    }
    expect(await stored(id)).toEqual({ origins: 0, revoked: 0, history: 0, responsible: null });
    expect(await audits(id)).toEqual([]);
  });

  it('anonimizado: los servicios rechazan aunque no pase por el guard', async () => {
    const id = await arrange(true);
    for (const call of [
      () => attributions.createAttribution(id, originBody as never, actorId),
      () => attributions.revokeAttribution(id, NOTE, actorId),
      () => responsibilities.updateResponsibility(id, { responsibleUserId: actorId }, actorId),
    ]) {
      await expect(TenantContext.run(tenant, call as () => Promise<unknown>)).rejects.toMatchObject(
        {
          response: { code: 'PRIVACY_TITULAR_ANONYMIZED' },
        },
      );
    }
    expect(await stored(id)).toEqual({ origins: 0, revoked: 0, history: 0, responsible: null });
  });

  const auditRows = <T>(table: string, id: string) =>
    query<T[]>(
      `SELECT action::text, entity_type, new_value, ip_address FROM ${table}
        WHERE entity_id = $1 ORDER BY created_at, id`,
      [id],
    );
  interface AuditRow {
    action: string;
    entity_type: string;
    new_value: Record<string, unknown> | null;
    ip_address: string | null;
  }
  // El interceptor escribe sin esperar a la respuesta.
  const flushAudit = () => new Promise((resolve) => setTimeout(resolve, 300));

  it('el asiento del interceptor conserva IP, a quién y canal, sin la nota ni el motivo', async () => {
    const id = await arrange();
    await http().post(url(id, 'attribution')).send(originBody).expect(201);
    await http()
      .post(url(id, 'attribution'))
      .send({ ...originBody, reattributionReason: NOTE })
      .expect(201);
    await http().delete(url(id, 'attribution')).send({ reason: NOTE }).expect(200);
    await http()
      .patch(url(id, 'responsibility'))
      .send({ responsibleUserId: actorId, notes: NOTE })
      .expect(200);
    await flushAudit();

    const rows = await auditRows<AuditRow>('audit_logs', id);
    expect(JSON.stringify(rows)).not.toContain(NOTE);
    expect(rows.map((row) => [row.action, row.entity_type])).toEqual([
      ['CREATE', 'Attributions'],
      ['CREATE', 'Attributions'],
      ['DELETE', 'Attributions'],
      ['UPDATE', 'Responsibilities'],
    ]);
    expect(rows.every((row) => row.ip_address)).toBe(true);
    expect(rows[0]!.new_value).toMatchObject({ actorId, acquisitionChannel: 'WEB' });
    expect(rows[0]!.new_value).not.toHaveProperty('notes');
    // Lo anterior queda en las tablas de historial.
    expect(await stored(id)).toMatchObject({ origins: 2, revoked: 2, history: 1 });
  });

  it('un usuario de plataforma se audita en la tabla de plataforma, sin la nota', async () => {
    const id = await arrange();
    await http()
      .post(url(id, 'attribution'))
      .set('x-test-type', 'platform')
      .send(originBody)
      .expect(201);
    await flushAudit();

    const rows = await auditRows<AuditRow>('public.platform_audit_logs', id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.ip_address).toBeTruthy();
    expect(JSON.stringify(rows)).not.toContain(NOTE);
    expect(await auditRows('audit_logs', id)).toEqual([]);
  });

  it('el guard y las lecturas no dejan asientos de acceso al documento, ni en 403 ni en 409', async () => {
    const id = await arrange();
    const paths = [
      'attribution',
      'attribution/history',
      'responsibility',
      'responsibility/history',
    ];
    for (const path of paths) await http().get(url(id, path)).expect(200);
    await http().post(url(id, 'attribution')).send(originBody).expect(201);
    blocked.add(id);
    for (const path of paths) await http().get(url(id, path)).expect(403);
    await http().delete(url(id, 'attribution')).send({ reason: NOTE }).expect(409);
    await flushAudit();

    expect(JSON.stringify(await audits(id))).not.toContain('piiaAccess');
    await http().get(url(randomUUID(), 'attribution')).expect(404);
  });
});
