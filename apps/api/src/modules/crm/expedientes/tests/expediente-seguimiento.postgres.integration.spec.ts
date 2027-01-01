import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  ExecutionOrderActivity,
  ExecutionOrderOutboxEvent,
  ExecutionOrderStatusTransition,
  NonRealizationCause,
  PlatformUser,
  runInTenantSchema,
  ScheduleEvent,
  ScheduleRescheduleLog,
  TenantContext,
  User,
  VisitRequest,
  WorkOrder,
  WorkOrderTask,
} from '@iwana/db';
import { ContactChannel, ContactResult, ExpedienteStatus, WfmWorkType } from '@iwana/shared';
import { AuditService } from '../../../audit/audit.service';
import { PlatformAuditService } from '../../../audit/platform-audit.service';
import { WfmInstallationVisitReadModule } from '../../../wfm/wfm-installation-visit-read.module';
import { WfmInstallationVisitReadPort } from '../../../wfm/ports/wfm-installation-visit-read.port';
import { ScheduleConflictService } from '../../../wfm/services/schedule-conflict.service';
import { InstallationSchedulingReadAdapter } from '../installation-scheduling-read.adapter';
import { ScheduleEventsService } from '../../../wfm/services/schedule-events.service';
import { WorkOrdersService } from '../../../wfm/services/work-orders.service';
import { EXECUTION_ORDER_SCHEDULING_PORT } from '../../../tasks/ports/execution-order-scheduling.port';
import type { JwtPayload } from '../../../auth/interfaces/jwt-payload.interface';
import { SalesAttribution } from '../../attributions/entities/sales-attribution.entity';
import { OperationalResponsibilityHistory } from '../../responsibilities/entities/operational-responsibility-history.entity';
import { ExpedienteRecord } from '../entities/expediente-record.entity';
import { ContactAttempt } from '../entities/contact-attempt.entity';
import { ConsentRecord } from '../entities/consent-record-v2.entity';
import { CoverageCheck } from '../entities/coverage-check.entity';
import { StatusChange } from '../entities/status-change.entity';
import { CrmConversionFailure } from '../entities/crm-conversion-failure.entity';
import { CrmActorReadAdapter } from '../crm-actor-read.adapter';
import { ExpedienteService } from '../expediente.service';
import { ExpedienteDetailBootstrapService } from '../expediente-detail-bootstrap.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../../packages/database/src/migrations/tenant/runner';
import { AddExpedienteNextContactAt2430000000243 } from '../../../../../../../packages/database/src/migrations/tenant/243_add_expediente_next_contact_at';
import { ephemeralSchemaName } from '../../../../../../../packages/database/test/ephemeral-schema';
import { permissionsFor } from '../../../access-control/tests/role-permissions';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const actorId = '00000000-0000-4000-8000-0000000000e1';
const keyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const testConfig = { getOrThrow: () => keyHex, get: () => undefined } as unknown as ConfigService;

const newTenant = (suffix: string) => ({
  tenantId: randomUUID(),
  schemaName: ephemeralSchemaName(`tenant_mod05_seg_${suffix}_`),
  tenantSlug: `mod05-seg-${suffix}-${randomUUID().slice(0, 8)}`,
});
type Tenant = ReturnType<typeof newTenant>;

/** Ficha de oportunidad, pestaña Seguimiento (§7 y CA-05, 06, 07, 08, 10 y 12). */
describeWithDb('Seguimiento de la oportunidad — PostgreSQL real', () => {
  const tenantA = newTenant('a');
  const tenantB = newTenant('b');
  let moduleRef: TestingModule | undefined;
  let dataSource: DataSource;
  let service: ExpedienteService;
  let bootstrap: ExpedienteDetailBootstrapService;
  let scheduleEvents: ScheduleEventsService;

  const inTenant = <T>(fn: () => Promise<T>, tenant: Tenant = tenantA) =>
    TenantContext.run(tenant, fn);
  const query = <T>(sql: string, params: unknown[] = [], tenant: Tenant = tenantA) =>
    runInTenantSchema(dataSource, tenant.schemaName, (qr) => qr.query(sql, params)) as Promise<T>;

  async function arrange(status = ExpedienteStatus.PRECALIFICADO): Promise<string> {
    const id = randomUUID();
    await runInTenantSchema(dataSource, tenantA.schemaName, (qr) =>
      qr.manager.save(
        ExpedienteRecord,
        Object.assign(new ExpedienteRecord(), {
          id,
          tenantId: tenantA.tenantId,
          status,
          statusChangedAt: new Date(),
          fullName: 'Persona sintética seguimiento',
          source: 'SEGUIMIENTO_INTEGRATION',
          createdBy: actorId,
        }),
      ),
    );
    return id;
  }

  const storedNextContact = async (id: string) => {
    const [row] = await query<Array<{ value: Date | null }>>(
      'SELECT next_contact_at AS value FROM expediente_records WHERE id = $1',
      [id],
    );
    return row!.value;
  };
  const attemptCount = async (id: string) => {
    const [row] = await query<Array<{ total: number }>>(
      'SELECT count(*)::int AS total FROM contact_attempts WHERE expediente_id = $1',
      [id],
    );
    return row!.total;
  };
  const attempt = (id: string, extra: Record<string, unknown>, tenant: Tenant = tenantA) =>
    inTenant(
      () =>
        service.createContactAttempt(
          id,
          {
            channel: ContactChannel.TELEFONO,
            result: ContactResult.REPROGRAMADO,
            ...extra,
          } as never,
          actorId,
        ),
      tenant,
    );
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          ...dataSourceOptions,
          entities: [
            ScheduleEvent,
            ScheduleRescheduleLog,
            VisitRequest,
            WorkOrder,
            WorkOrderTask,
            NonRealizationCause,
            ExecutionOrderActivity,
            ExecutionOrderOutboxEvent,
            ExecutionOrderStatusTransition,
            AuditLog,
            User,
            PlatformUser,
            ExpedienteRecord,
            ContactAttempt,
            ConsentRecord,
            CoverageCheck,
            StatusChange,
            CrmConversionFailure,
            SalesAttribution,
            OperationalResponsibilityHistory,
          ],
          autoLoadEntities: true,
          migrations: [],
          logging: false,
          extra: { ...dataSourceOptions.extra, max: 8, min: 1 },
        }),
        WfmInstallationVisitReadModule,
      ],
    }).compile();
    dataSource = moduleRef.get(DataSource);
    for (const tenant of [tenantA, tenantB]) {
      await dataSource.query(`CREATE SCHEMA "${tenant.schemaName}"`);
      await dataSource.query(
        `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
         VALUES ($1, 'MOD05 seguimiento integration', $2, $3, 'ACTIVE', 'integration@example.invalid')`,
        [tenant.tenantId, tenant.tenantSlug, tenant.schemaName],
      );
      const migrations = createTenantDataSource(
        dataSource,
        tenant.schemaName,
        `mod05-seg-${tenant.schemaName}`,
      );
      await migrations.initialize();
      await applyTenantMigrationsInOrder(migrations);
      await migrations.destroy();
    }

    const audit = new AuditService(dataSource, {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as PlatformAuditService);
    const actorRead = new CrmActorReadAdapter(dataSource);
    service = new ExpedienteService(
      dataSource,
      testConfig,
      audit,
      { calculate: jest.fn().mockResolvedValue({ overall: 100 }) } as never,
      actorRead,
      { emit: jest.fn() } as never,
      { findByExpedienteId: jest.fn().mockResolvedValue(null) } as never,
      undefined,
      undefined,
      undefined,
      moduleRef.get(WfmInstallationVisitReadPort, { strict: false }),
      { getSnapshot: async () => ({ timezone: 'America/Bogota' }) } as never,
    );
    bootstrap = new ExpedienteDetailBootstrapService(
      dataSource,
      {
        loadRelatedContext: jest.fn().mockResolvedValue({}),
        calculateFromContext: jest.fn().mockResolvedValue({}),
      } as never,
      { getRecommendationFromContext: jest.fn().mockResolvedValue(null) } as never,
      { getCurrentAttribution: jest.fn().mockResolvedValue(null) } as never,
      { getResponsibility: jest.fn().mockResolvedValue(null) } as never,
      { findSummaryByExpedienteId: jest.fn().mockResolvedValue(null) } as never,
      actorRead,
      audit,
    );
    scheduleEvents = new ScheduleEventsService(
      dataSource,
      { getTimezone: async () => 'UTC' } as never,
      {
        resolve: async () => ({ status: 'OPEN', startTime: '00:00', endTime: '23:59' }),
        resolveWithManager: async () => ({ status: 'OPEN', startTime: '00:00', endTime: '23:59' }),
      } as never,
      new ScheduleConflictService(dataSource),
      new WorkOrdersService(dataSource),
      { findExpedienteId: async () => null } as never,
      audit,
      moduleRef.get(EXECUTION_ORDER_SCHEDULING_PORT, { strict: false }),
      {
        findAccountStateWithManager: async () => ({
          status: 'ACTIVE',
          role: 'TECHNICIAN',
          deletedAt: null,
        }),
      } as never,
      new InstallationSchedulingReadAdapter(),
    );
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      for (const tenant of [tenantA, tenantB]) {
        await dataSource.query(`DROP SCHEMA IF EXISTS "${tenant.schemaName}" CASCADE`);
        await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenant.tenantId]);
      }
    }
    await moduleRef?.close();
  });

  it('CA-12: la migración 243 sube, baja y vuelve a subir', async () => {
    const column = () =>
      query<Array<{ type: string; nullable: string }>>(
        `SELECT data_type AS type, is_nullable AS nullable FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'expediente_records'
            AND column_name = 'next_contact_at'`,
      );
    const migration = new AddExpedienteNextContactAt2430000000243();
    const expected = [{ type: 'timestamp with time zone', nullable: 'YES' }];
    await expect(column()).resolves.toEqual(expected);
    await runInTenantSchema(dataSource, tenantA.schemaName, (qr) => migration.down(qr));
    await expect(column()).resolves.toEqual([]);
    await runInTenantSchema(dataSource, tenantA.schemaName, (qr) => migration.up(qr));
    await expect(column()).resolves.toEqual(expected);
  });

  it('CA-05: el intento y la fecha se guardan juntos o no se guarda ninguno', async () => {
    const id = await arrange();
    const at = inDays(2);
    await attempt(id, { nextContactAt: at });
    expect((await storedNextContact(id))!.toISOString()).toBe(at);
    expect(await attemptCount(id)).toBe(1);

    // El canal no cabe en la columna: falla el intento después de haber escrito la fecha.
    await expect(
      attempt(id, { nextContactAt: inDays(5), channel: 'X'.repeat(400) }),
    ).rejects.toThrow();
    expect((await storedNextContact(id))!.toISOString()).toBe(at);
    expect(await attemptCount(id)).toBe(1);

    await expect(attempt(id, {})).rejects.toMatchObject({
      response: { code: 'NEXT_CONTACT_REQUIRED' },
    });
    expect(await attemptCount(id)).toBe(1);
  });

  it('CA-06 y CA-10: se lee en el bootstrap, no en la ficha, y en etapa cerrada es null', async () => {
    const id = await arrange();
    const at = inDays(1);
    await inTenant(() => service.updateNextContact(id, at, actorId));
    await attempt(id, { result: ContactResult.EXITOSO, notes: 'Nota sintética' });

    const open = await inTenant(() => bootstrap.getDetailBootstrap(id, actorId));
    expect(open.contactSummary.nextContactAt!.toISOString()).toBe(at);
    expect(open.contactSummary.lastContact).toEqual({
      attemptedAt: expect.any(Date),
      channel: 'TELEFONO',
      result: 'EXITOSO',
    });
    expect((await inTenant(() => service.findById(id))).nextContactAt).toBeUndefined();

    // Guardar la entidad leída (como al editar una sección) no pisa la fecha.
    await runInTenantSchema(dataSource, tenantA.schemaName, async (qr) => {
      const record = await qr.manager.findOneByOrFail(ExpedienteRecord, { id });
      record.status = ExpedienteStatus.DESCARTADO;
      await qr.manager.save(ExpedienteRecord, record);
    });
    expect((await storedNextContact(id))!.toISOString()).toBe(at);
    const closed = await inTenant(() => bootstrap.getDetailBootstrap(id, actorId));
    expect(closed.contactSummary.nextContactAt).toBeNull();
    await expect(
      inTenant(() => service.updateNextContact(id, inDays(3), actorId)),
    ).rejects.toMatchObject({ response: { code: 'EXPEDIENTE_STAGE_CLOSED' } });

    await query(`UPDATE expediente_records SET status = 'PRECALIFICADO' WHERE id = $1`, [id]);
    const reopened = await inTenant(() => bootstrap.getDetailBootstrap(id, actorId));
    expect(reopened.contactSummary.nextContactAt!.toISOString()).toBe(at);
  });

  it('CA-12: otra empresa no puede leer ni cambiar el dato', async () => {
    const id = await arrange();
    const at = inDays(4);
    await inTenant(() => service.updateNextContact(id, at, actorId));

    for (const call of [
      () => service.updateNextContact(id, null, actorId),
      () => bootstrap.getDetailBootstrap(id, actorId),
      () => service.getTimelinePage(id, 1, 8, 'all'),
    ]) {
      await expect(inTenant<unknown>(call, tenantB)).rejects.toThrow(NotFoundException);
    }
    await expect(attempt(id, { nextContactAt: inDays(9) }, tenantB)).rejects.toThrow(
      NotFoundException,
    );
    expect((await storedNextContact(id))!.toISOString()).toBe(at);
  });

  it('audita el valor anterior al cambiar y al registrar un contacto', async () => {
    const id = await arrange();
    const first = inDays(2);
    const second = inDays(3);
    await inTenant(() => service.updateNextContact(id, first, actorId));
    await inTenant(() => service.updateNextContact(id, second, actorId));
    await attempt(id, { nextContactAt: inDays(4) });
    const rows = await query<Array<{ previous: string | null }>>(
      `SELECT old_value->>'nextContactAt' AS previous FROM audit_logs
        WHERE (entity_id = $1 OR new_value->>'expedienteId' = $1::text)
          AND new_value ? 'nextContactAt'
        ORDER BY created_at, id`,
      [id],
    );
    expect(rows.map((row) => row.previous)).toEqual([null, first, second]);
  });

  it('CA-07: agrupa antes de paginar, corta por día de Bogotá y no repite ni pierde líneas', async () => {
    const id = await arrange();
    const audit = (createdAt: string, section: string) =>
      query<Array<{ id: string }>>(
        `INSERT INTO audit_logs
           (tenant_id, user_id, action, entity_type, entity_id, new_value, created_at)
         VALUES ($1, $2, 'UPDATE', 'ExpedienteRecord', $3, jsonb_build_object('section', $4::text), $5)
         RETURNING id::text AS id`,
        [tenantA.tenantId, actorId, id, section, createdAt],
      );
    // 20 contactos, uno por día, cada uno con la misma fecha de dos en dos para forzar desempates.
    for (let day = 1; day <= 10; day += 1) {
      for (let copy = 0; copy < 2; copy += 1) {
        await query(
          `INSERT INTO contact_attempts
             (tenant_id, expediente_id, attempted_at, channel, result, advisor_id, actor_name)
           VALUES ($1, $2, $3, 'TELEFONO', 'EXITOSO', $4, 'Asesora sintética')`,
          [tenantA.tenantId, id, `2026-07-${String(day).padStart(2, '0')}T12:00:00Z`, actorId],
        );
      }
    }
    // Tres ediciones del 8 de agosto en Bogotá (la última ya es 9 en UTC) y una del día siguiente.
    await audit('2026-08-08T14:00:00Z', 'contact');
    await audit('2026-08-08T16:00:00Z', 'location');
    const [head] = await audit('2026-08-09T04:30:00Z', 'commercial_interest');
    await audit('2026-08-09T05:30:00Z', 'location');

    const pages = [];
    for (let page = 1; page <= 3; page += 1) {
      pages.push(await inTenant(() => service.getTimelinePage(id, page, 8, 'all')));
    }
    expect(pages.map((page) => page.data.events.length)).toEqual([8, 8, 6]);
    expect(pages[0]!.meta).toMatchObject({ total: 22, totalPages: 3, truncated: false });
    const lines = pages.flatMap((page) => page.data.events);
    expect(new Set(lines.map((line) => line.id)).size).toBe(22);
    expect(lines[1]).toMatchObject({
      id: head!.id,
      sectionLabel: 'Interés del cliente',
      sectionLabels: ['Interés del cliente', 'Dirección', 'Contacto'],
    });
    expect(lines[0]).toMatchObject({ sectionLabels: ['Dirección'] });
  });

  it('CA-08: autorizaciones y visitas con fecha y autor, también reprogramada y cancelada', async () => {
    const id = await arrange();
    const dispatcher = {
      sub: actorId,
      tenantId: tenantA.tenantId,
      role: 'ADMIN',
      type: 'tenant',
    } as unknown as JwtPayload;
    // Mediodía UTC: la visita de una hora no cruza la medianoche, sea cual sea la hora de la corrida.
    const window = (days: number) => {
      const start = new Date(inDays(days));
      start.setUTCHours(12, 0, 0, 0);
      return {
        scheduledStartAt: start.toISOString(),
        scheduledEndAt: new Date(start.getTime() + 3_600_000).toISOString(),
      };
    };
    const first = window(3);
    // Coordinar la instalación exige etapa y requisitos (MOD05 §5.1). La autorización de apoyo se
    // retira después de crear la visita: el historial de autorizaciones de abajo es otro.
    await query(
      `UPDATE expediente_records
          SET status = 'LISTO_PARA_INSTALACION', person_type = 'NATURAL', document_type = 'CC',
              document_number_encrypted = 'valor-sintetico',
              phone_primary_encrypted = 'valor-sintetico', address = 'Dirección sintética',
              municipality = 'Municipio sintético', stratum = 3, interested_plan_id = $2,
              feasibility = 'VIABLE'
        WHERE id = $1`,
      [id, randomUUID()],
    );
    const [readiness] = await query<Array<{ id: string }>>(
      `INSERT INTO consent_records
         (tenant_id, expediente_id, prospect_id, consent_type, status, accepted, channel,
          obtained_at, legal_text_version)
       VALUES ($1, $2, $2, 'TRATAMIENTO_DATOS', 'ACEPTADO', true, 'WEB', now(), 'privacy-v1')
       RETURNING id::text AS id`,
      [tenantA.tenantId, id],
    );
    const event = await inTenant(() =>
      scheduleEvents.create(
        {
          type: WfmWorkType.INSTALLATION,
          title: 'Visita sintética',
          ...first,
          assignedUserId: actorId,
          expedienteId: id,
        } as never,
        dispatcher,
        [...permissionsFor(dispatcher)],
      ),
    );
    await query('DELETE FROM consent_records WHERE id = $1', [readiness!.id]);
    const second = window(6);
    await inTenant(async () => {
      const current = await scheduleEvents.getById(event.id, dispatcher, []);
      await scheduleEvents.reschedule(
        event.id,
        {
          ...second,
          reason: 'Cambio sintético',
          expectedUpdatedAt: current.updatedAt.toISOString(),
        } as never,
        dispatcher,
      );
    });
    await inTenant(() => scheduleEvents.cancel(event.id, dispatcher));

    // Orden sin cita cerrada en campo como no ejecutada, con causa del catálogo.
    const [cause] = await query<Array<{ id: string }>>(
      `INSERT INTO non_realization_causes (tenant_id, code, label, category)
       VALUES ($1, 'CAUSA-SEG', 'Cliente ausente', 'CUSTOMER') RETURNING id::text AS id`,
      [tenantA.tenantId],
    );
    const [order] = await query<Array<{ id: string }>>(
      `INSERT INTO execution_orders
         (tenant_id, execution_order_number, origin_context, origin_ref_id, customer_display_label,
          work_type, work_summary, status)
       VALUES ($1, 'OTE-SEG-1', 'CRM', $2, 'Cliente sintético', 'INSTALLATION', 'Orden', 'NOT_EXECUTED')
       RETURNING id::text AS id`,
      [tenantA.tenantId, id],
    );
    await query(
      `INSERT INTO execution_order_status_transitions
         (tenant_id, execution_order_id, from_status, to_status, changed_by, changed_at, reason)
       VALUES ($1, $2, 'IN_PROGRESS', 'NOT_EXECUTED', $3, now(), $4)`,
      [tenantA.tenantId, order!.id, actorId, cause!.id],
    );
    await query(
      `INSERT INTO consent_records
         (tenant_id, expediente_id, prospect_id, consent_type, status, accepted, channel,
          obtained_at, legal_text_version, revoked_at, revoked_by)
       VALUES ($1, $2, $2, 'TRATAMIENTO_DATOS', 'RECHAZADO', false, 'WEB',
               '2026-08-01T10:00:00Z', 'privacy-v1', '2026-08-02T10:00:00Z', $3)`,
      [tenantA.tenantId, id, actorId],
    );

    const pipeline = await inTenant(() => service.getTimelinePage(id, 1, 8, 'pipeline'));
    const visits = pipeline.data.events.flatMap((entry) => (entry.kind === 'visit' ? [entry] : []));
    expect(visits.map((visit) => visit.type)).toEqual([
      'NOT_PERFORMED',
      'CANCELLED',
      'RESCHEDULED',
      'SCHEDULED',
    ]);
    expect(visits[0]).toMatchObject({
      causeLabel: 'Cliente ausente',
      actor: { userId: actorId },
    });
    expect(visits[2]!.scheduledStartAt!.toISOString()).toBe(second.scheduledStartAt);
    expect(visits[3]!.scheduledStartAt!.toISOString()).toBe(first.scheduledStartAt);

    // Otra visita: pasa a pendientes y se rechaza la solicitud; la fecha sale de la solicitud.
    const parkedEventId = randomUUID();
    await query(
      `INSERT INTO schedule_events
         (id, tenant_id, type, status, title, scheduled_start_at, scheduled_end_at,
          assigned_user_id, expediente_id, created_by, created_at, updated_at, deleted_at)
       VALUES ($1, $2, 'INSTALLATION', 'CANCELLED', 'Visita en pendientes',
               '2026-09-02T10:00:00Z', '2026-09-02T11:00:00Z', $3, $4, $3,
               '2026-09-01T10:00:00Z', '2026-09-01T12:00:00Z', '2026-09-01T11:00:00Z')`,
      [parkedEventId, tenantA.tenantId, actorId, id],
    );
    await query(
      `INSERT INTO visit_requests
         (tenant_id, status, origin_context, work_type, priority, title, expediente_id,
          schedule_event_id, requested_by_user_id, cancelled_at, cancelled_by_user_id)
       VALUES ($1, 'REJECTED', 'CRM', 'INSTALLATION', 'NORMAL', 'Solicitud', $2, $3, $4,
               '2026-09-01T12:00:00Z', $4)`,
      [tenantA.tenantId, id, parkedEventId, actorId],
    );
    const withParked = await inTenant(() => service.getTimelinePage(id, 1, 50, 'pipeline'));
    expect(
      withParked.data.events.filter((entry) => entry.id === `${parkedEventId}:CANCELLED`),
    ).toMatchObject([{ occurredAt: new Date('2026-09-01T12:00:00Z'), actor: { userId: actorId } }]);

    // Una corrección del cierre no crea otro suceso.
    await query(
      `INSERT INTO execution_order_status_transitions
         (tenant_id, execution_order_id, from_status, to_status, changed_by, changed_at, reason,
          correction_of_id)
       SELECT tenant_id, execution_order_id, to_status, to_status, changed_by, now(),
              'Enmienda sintética', id
         FROM execution_order_status_transitions WHERE execution_order_id = $1`,
      [order!.id],
    );
    const corrected = await inTenant(() => service.getTimelinePage(id, 1, 50, 'pipeline'));
    expect(corrected.data.events).toHaveLength(withParked.data.events.length);

    const system = await inTenant(() => service.getTimelinePage(id, 1, 8, 'system'));
    expect(system.data.events.filter((entry) => entry.kind === 'consent')).toMatchObject([
      { type: 'REVOKED', status: 'RECHAZADO', actor: { userId: actorId } },
      // Sin asiento de creación y ya revocada: no consta el estado con que se registró.
      { type: 'REGISTERED', consentType: 'TRATAMIENTO_DATOS', status: null },
    ]);
  });
});
