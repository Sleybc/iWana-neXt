import { randomUUID } from 'node:crypto';
import { type ExecutionContext, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom } from 'rxjs';
import { DataSource } from 'typeorm';
import { dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import { AccessPermissionKey, type SubscriberRecord } from '@iwana/shared';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';
import { encryptAes256Gcm, parseEncryptionKeyHex } from '../../../common/crypto/aes-gcm.util';
import { hashDocumentNumber } from '../../../common/crypto/hash-document.util';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { ExecutionOrderAssignmentReadAdapter } from '../../tasks/ports/execution-order-assignment-read.adapter';
import { WfmScheduleAssignmentReadAdapter } from '../../wfm/ports/wfm-schedule-assignment-read.adapter';
import { SubscriberAssignmentScopeService } from './access/subscriber-assignment-scope.service';
import {
  type AssignedSubscriberScopeOptions,
  SubscriberAssignedScopeInterceptor,
  type SubscriberScopedRequest,
  subscriberAccessFromRequest,
} from './access/subscriber-assigned-scope.interceptor';
import { Subscriber } from './entities/subscriber.entity';
import { SubscribersController } from './subscribers.controller';
import { subscriberNotFound, SubscribersService } from './subscribers.service';

/**
 * ADR-120 ola 1 B2 contra PostgreSQL real: alcance «asignados» por los puertos de tasks y wfm
 * (SR-03, SR-10) y búsqueda libre sin `lookup` (SR-02). Esquema efímero con toda la cadena de
 * migraciones; datos sintéticos.
 */
const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
if (dbAvailable && !/^(test|iwana_it_[a-z0-9_]+)$/u.test(process.env['DB_NAME'] ?? '')) {
  throw new Error('Alcance asignado: DB_NAME debe ser test o iwana_it_*.');
}
jest.setTimeout(900_000);

const schemaName = ephemeralSchemaName('tenant_adr120_scope_');
const tenantId = randomUUID();
const tenantSlug = `adr120-scope-${tenantId.slice(0, 8)}`;
const encryptionKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const hashKeyHex = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
const config = {
  getOrThrow: (key: string) => {
    if (key === 'MFA_ENCRYPTION_KEY') return encryptionKeyHex;
    if (key === 'PII_HASH_KEY') return hashKeyHex;
    throw new Error('Configuración de prueba no reconocida.');
  },
  get: () => undefined,
} as unknown as ConfigService;

const technician = randomUUID();
const otherTechnician = randomUUID();
const naturalId = randomUUID();
const juridicaId = randomUUID();
const expedienteId = randomUUID();
const NATURAL_NIT = '1234567890';
const JURIDICA_NIT = '9009876543';

describeWithDb('Alcance «asignados» y búsqueda sin lookup — PostgreSQL real', () => {
  let dataSource: DataSource;
  let service: SubscribersService;
  const inTenant = <T>(run: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId, schemaName, tenantSlug }, run);
  const sql = (query: string, params: unknown[] = []) =>
    runInTenantSchema(dataSource, schemaName, (qr) => qr.query(query, params));

  async function insertOrder(fields: {
    technicianId: string;
    subscriberRef: string;
    status: string;
    annulled?: boolean;
    updatedHoursAgo?: number;
  }): Promise<string> {
    const id = randomUUID();
    await sql(
      `INSERT INTO execution_orders
         (id, tenant_id, execution_order_number, origin_context, customer_display_label, work_type,
          work_summary, status, is_annulled, assigned_technician_id, subscriber_id, updated_at)
       VALUES ($1, $2, $3, 'CRM', 'Cliente sintético', 'SUPPORT', 'Orden sintética', $4, $5, $6,
               $7, now() - make_interval(hours => $8::int))`,
      [
        id,
        tenantId,
        `OTE-${id.slice(0, 12)}`,
        fields.status,
        fields.annulled ?? false,
        fields.technicianId,
        fields.subscriberRef,
        fields.updatedHoursAgo ?? 0,
      ],
    );
    return id;
  }

  async function insertEvent(fields: {
    userId: string;
    status: string;
    startsInHours: number;
    subscriberId?: string | null;
    expedienteId?: string | null;
  }): Promise<void> {
    await sql(
      `INSERT INTO schedule_events
         (tenant_id, type, status, title, scheduled_start_at, scheduled_end_at, assigned_user_id,
          subscriber_id, expediente_id, created_by)
       VALUES ($1, 'SUPPORT', $2, 'Visita sintética', now() + make_interval(hours => $3::int),
               now() + make_interval(hours => $3::int + 2), $4, $5, $6, $4)`,
      [
        tenantId,
        fields.status,
        fields.startsInHours,
        fields.userId,
        fields.subscriberId ?? null,
        fields.expedienteId ?? null,
      ],
    );
  }

  const scope = () =>
    new SubscriberAssignmentScopeService(
      dataSource,
      new ExecutionOrderAssignmentReadAdapter(dataSource),
      new WfmScheduleAssignmentReadAdapter(dataSource),
    );

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [Subscriber],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 3, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Alcance asignado sintético', $2, $3, 'ACTIVE', 'scope@example.invalid')`,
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

    const hashKey = parseEncryptionKeyHex(hashKeyHex);
    const encryptionKey = parseEncryptionKeyHex(encryptionKeyHex);
    await sql(
      `INSERT INTO expediente_records (id, tenant_id, full_name, created_by)
       VALUES ($1, $2, 'Expediente sintético', $3)`,
      [expedienteId, tenantId, technician],
    );
    await sql(
      `INSERT INTO subscribers
         (id, tenant_id, expediente_id, person_type, customer_segment, document_type,
          document_number_encrypted, document_number_hmac, nit, first_name, last_name, stratum,
          vat_treatment, vat_responsibility, address, status, activated_at, created_by)
       VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $4, $5, $6, 'Natural', 'Sintético', 3,
               'STANDARD', 'NO_RESPONSABLE', 'Dirección sintética', 'ACTIVE', now(), $7)`,
      [
        naturalId,
        tenantId,
        expedienteId,
        encryptAes256Gcm(NATURAL_NIT, encryptionKey),
        hashDocumentNumber(NATURAL_NIT, hashKey),
        NATURAL_NIT,
        technician,
      ],
    );
    const representativeId = randomUUID();
    await sql(
      `INSERT INTO party (id, party_type, document_type, document_number, display_name)
       VALUES ($1, 'NATURAL', 'CC', 'sintetico-representante', 'Representante sintético')`,
      [representativeId],
    );
    await sql(
      `INSERT INTO subscribers
         (id, tenant_id, person_type, customer_segment, nit, business_name, stratum,
          vat_treatment, vat_responsibility, legal_representative_party_id, address, status,
          activated_at, created_by)
       VALUES ($1, $2, 'JURIDICA', 'PYME', $3, 'Empresa sintética', 3, 'STANDARD',
               'RESPONSABLE', $4, 'Dirección sintética', 'ACTIVE', now(), $5)`,
      [juridicaId, tenantId, JURIDICA_NIT, representativeId, technician],
    );

    service = new SubscribersService(
      dataSource,
      config,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { getPlansByIds: async () => new Map() } as never,
      undefined,
      undefined,
      undefined,
      {
        activeMarks: async () => ({}),
        partyIdsWithActiveMark: async () => [],
      } as never,
      undefined,
      { getByIds: async () => [] } as never,
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  afterEach(async () => {
    await sql('DELETE FROM execution_orders WHERE tenant_id = $1', [tenantId]);
    await sql('DELETE FROM schedule_events WHERE tenant_id = $1', [tenantId]);
  });

  describe('SR-02: búsqueda libre sin lookup', () => {
    const search = (term: string, matchIdentifiers: boolean) =>
      inTenant(() => service.findAll({ search: term, matchIdentifiers }));

    it('un NIT parcial de persona natural sin lookup devuelve 0; con lookup lo encuentra', async () => {
      expect((await search('1234567', false)).total).toBe(0);
      expect((await search('1234567', true)).data.map(({ id }) => id)).toEqual([naturalId]);
    });

    it('sin lookup tampoco compara el documento exacto', async () => {
      expect((await search(NATURAL_NIT, false)).total).toBe(0);
      expect((await search(NATURAL_NIT, true)).data.map(({ id }) => id)).toEqual([naturalId]);
    });

    it('el NIT de persona jurídica sigue en la búsqueda libre sin lookup', async () => {
      expect((await search('900987', false)).data.map(({ id }) => id)).toEqual([juridicaId]);
    });

    it('el nombre sigue sin lookup', async () => {
      expect((await search('Natural Sint', false)).data.map(({ id }) => id)).toEqual([naturalId]);
    });
  });

  describe('SR-10: puertos de asignación', () => {
    it('OT de tasks: activa del técnico por uuid canónico; anulada, ajena o bloqueada vieja, no', async () => {
      const tasks = new ExecutionOrderAssignmentReadAdapter(dataSource);
      const ask = () =>
        inTenant(() =>
          tasks.hasActiveAssignment({
            userId: technician,
            subscriberId: naturalId,
            blockedMaxAgeHours: 72,
          }),
        );

      expect(await ask()).toBe(false);
      await insertOrder({
        technicianId: otherTechnician,
        subscriberRef: naturalId,
        status: 'ASSIGNED',
      });
      await insertOrder({
        technicianId: technician,
        subscriberRef: naturalId,
        status: 'CANCELLED',
        annulled: true,
      });
      await insertOrder({
        technicianId: technician,
        subscriberRef: naturalId,
        status: 'BLOCKED',
        updatedHoursAgo: 100,
      });
      await insertOrder({
        technicianId: technician,
        subscriberRef: naturalId,
        status: 'COMPLETED',
      });
      expect(await ask()).toBe(false);

      await insertOrder({
        technicianId: technician,
        subscriberRef: ` ${naturalId.toUpperCase()} `,
        status: 'EN_ROUTE',
      });
      expect(await ask()).toBe(true);
    });

    it('OT bloqueada cuenta dentro de la cota configurable', async () => {
      const tasks = new ExecutionOrderAssignmentReadAdapter(dataSource);
      await insertOrder({
        technicianId: technician,
        subscriberRef: naturalId,
        status: 'BLOCKED',
        updatedHoursAgo: 10,
      });
      const ask = (blockedMaxAgeHours: number) =>
        inTenant(() =>
          tasks.hasActiveAssignment({
            userId: technician,
            subscriberId: naturalId,
            blockedMaxAgeHours,
          }),
        );
      expect(await ask(72)).toBe(true);
      expect(await ask(5)).toBe(false);
    });

    it('agenda de wfm: evento activo por suscriptor o por su expediente, dentro de la ventana', async () => {
      const wfm = new WfmScheduleAssignmentReadAdapter(dataSource);
      const ask = (windowHours = 12) =>
        inTenant(() =>
          wfm.hasActiveEvent({
            userId: technician,
            subscriberId: naturalId,
            expedienteId,
            windowHours,
          }),
        );

      await insertEvent({
        userId: technician,
        status: 'SCHEDULED',
        startsInHours: 72,
        subscriberId: naturalId,
      });
      await insertEvent({
        userId: technician,
        status: 'COMPLETED',
        startsInHours: 1,
        subscriberId: naturalId,
      });
      await insertEvent({
        userId: otherTechnician,
        status: 'SCHEDULED',
        startsInHours: 1,
        subscriberId: naturalId,
      });
      expect(await ask()).toBe(false);
      expect(await ask(72)).toBe(true);

      await sql('DELETE FROM schedule_events WHERE tenant_id = $1', [tenantId]);
      await insertEvent({
        userId: technician,
        status: 'SCHEDULED',
        startsInHours: 2,
        expedienteId,
      });
      expect(await ask()).toBe(true);
    });
  });

  describe('SR-03: técnico con read_assigned', () => {
    const options: AssignedSubscriberScopeOptions = {
      param: 'id',
      notFound: subscriberNotFound,
      projectsGroups: true,
      resource: 'Subscriber',
    };
    const audit = { log: jest.fn().mockResolvedValue(undefined) };
    const user = {
      sub: technician,
      role: 'TECHNICIAN',
      type: 'tenant',
      tenantId,
      schemaName,
    } as unknown as JwtPayload;
    const templateKeys = [
      AccessPermissionKey.CRM_SUBSCRIBERS_READ_ASSIGNED,
      AccessPermissionKey.CRM_SUBSCRIBERS_CONTACT_READ_ASSIGNED,
      AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ_ASSIGNED,
      AccessPermissionKey.CRM_SUBSCRIBERS_PERSONAL_READ,
    ];

    /** Interceptor real con los puertos reales y, si deja pasar, el handler de la ficha. */
    async function readRecord(subscriberId: string): Promise<{ data: SubscriberRecord }> {
      const request: SubscriberScopedRequest = {
        user,
        params: { id: subscriberId },
        effectivePermissions: templateKeys,
        readAccessScope: 'ASSIGNED',
      };
      const interceptor = new SubscriberAssignedScopeInterceptor(
        { get: () => options } as unknown as Reflector,
        audit as never,
        scope(),
      );
      const controller = new SubscribersController(
        service,
        audit as never,
        {} as never,
        { activeMarks: async () => ({}) } as never,
        dataSource,
      );
      const context = {
        getHandler: () => ({}),
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext;
      return inTenant(
        async () =>
          (await lastValueFrom(
            await interceptor.intercept(context, {
              handle: () =>
                from(controller.findById(subscriberId, user, subscriberAccessFromRequest(request))),
            }),
          )) as { data: SubscriberRecord },
      );
    }

    it('200 con OT activa: ficha con contacto y dirección por «asignados»', async () => {
      await insertOrder({
        technicianId: technician,
        subscriberRef: naturalId,
        status: 'IN_PROGRESS',
      });

      const { data } = await readRecord(naturalId);

      expect(data).toMatchObject({
        id: naturalId,
        firstName: 'Natural',
        address: 'Dirección sintética',
        documentNumber: '••••••7890',
      });
    });

    it('404 sin OT ni visita, idéntico al de un id inexistente y auditado', async () => {
      audit.log.mockClear();
      const missingId = randomUUID();

      const denied = await readRecord(naturalId).catch((caught: unknown) => caught);
      const missing = await inTenant(() => service.findById(missingId)).catch(
        (caught: unknown) => caught,
      );

      expect(denied).toBeInstanceOf(NotFoundException);
      expect(missing).toBeInstanceOf(NotFoundException);
      expect((denied as NotFoundException).getResponse()).toEqual(
        subscriberNotFound(naturalId).getResponse(),
      );
      expect((missing as NotFoundException).getResponse()).toEqual(
        subscriberNotFound(missingId).getResponse(),
      );
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          entityId: naturalId,
          newValue: expect.objectContaining({ scope: 'ASSIGNED', outcome: 'NOT_ASSIGNED' }),
        }),
      );
    });
  });
});
