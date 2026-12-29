import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  countUsageSubscribers,
  dataSourceOptions,
  runInTenantSchema,
  TenantContext,
} from '@iwana/db';
import {
  CustomerSegment,
  ExpedienteStatus,
  PersonType,
  SubscriberStatus,
  VatResponsibility,
  VatTreatment,
} from '@iwana/shared';
import { encryptAes256Gcm, parseEncryptionKeyHex } from '../../../common/crypto/aes-gcm.util';
import { AuditService } from '../../audit/audit.service';
import { PlatformAuditService } from '../../audit/platform-audit.service';
import { CommercialCatalogReadAdapter } from '../../commercial/ports/commercial-catalog-read.adapter';
import { CatalogItem } from '../../commercial/entities/catalog-item.entity';
import { PartyReadAdapter } from '../../parties/adapters/party-read.adapter';
import { PartyWriteAdapter } from '../../parties/adapters/party-write.adapter';
import { Party } from '../../parties/entities/party.entity';
import { PartyContact } from '../../parties/entities/party-contact.entity';
import { PartyRole } from '../../parties/entities/party-role.entity';
import { PrivacyAuthorizationAdapter } from '../../privacy/authorizations/privacy-authorization.adapter';
import { DataAuthorizationEntity } from '../../privacy/entities/data-authorization.entity';
import { LegalTextEntity } from '../../privacy/entities/legal-text.entity';
import { PartyPrivacyMarkEntity } from '../../privacy/entities/party-privacy-mark.entity';
import { LegalTextsService } from '../../privacy/legal-texts/legal-texts.service';
import { PrivacyMarksAdapter } from '../../privacy/marks/privacy-marks.adapter';
import { Contract } from '../contracts/entities/contract.entity';
import { ConsentRecord } from '../expedientes/entities/consent-record-v2.entity';
import { ContactAttempt } from '../expedientes/entities/contact-attempt.entity';
import { CoverageCheck } from '../expedientes/entities/coverage-check.entity';
import { CrmConversionFailure } from '../expedientes/entities/crm-conversion-failure.entity';
import { ExpedienteRecord } from '../expedientes/entities/expediente-record.entity';
import { StatusChange } from '../expedientes/entities/status-change.entity';
import { SalesAttribution } from '../attributions/entities/sales-attribution.entity';
import { Subscriber } from './entities/subscriber.entity';
import { SubscriberFiscalCompletenessService } from './subscriber-fiscal-completeness.service';
import { SubscriberStatusTransitionService } from './subscriber-status-transition.service';
import { SubscribersService } from './subscribers.service';
import { VatTreatmentService } from './vat-treatment.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const schemaName = ephemeralSchemaName('tenant_mod05_2a_');
const tenantId = randomUUID();
const tenantSlug = `mod05-2a-${randomUUID().slice(0, 8)}`;
const actorId = '00000000-0000-4000-8000-0000000000a2';
const otherTenantId = randomUUID();
const encryptionKey = parseEncryptionKeyHex(
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
);
const testConfig = {
  getOrThrow: (key: string) => {
    if (key === 'MFA_ENCRYPTION_KEY') {
      return '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    }
    if (key === 'PII_HASH_KEY') {
      return 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
    }
    throw new Error('Configuración de prueba no reconocida.');
  },
  get: () => undefined,
} as unknown as ConfigService;

describeWithDb('Bandeja «Por activar» — PostgreSQL real', () => {
  let dataSource: DataSource;
  let tenantDataSource: DataSource | undefined;
  let service: SubscribersService;

  const context = () => ({ tenantId, schemaName, tenantSlug });

  /** Suscriptor sintético (sin PII) con su oportunidad; `null` en `expediente` = sin oportunidad. */
  async function seed(input: {
    status: SubscriberStatus;
    activated?: boolean;
    anonymized?: boolean;
    expediente: ExpedienteStatus | null;
    failure?: 'OPEN' | 'RESOLVED';
    firstName?: string;
    /** Con teléfono cifrado sintético; sin él, el suscriptor queda con contacto pendiente. */
    contact?: boolean;
    deleted?: boolean;
    /** Fila de otra empresa en el mismo schema: ninguna consulta debe verla. */
    otherTenant?: boolean;
    /** Contrato vigente: lo deja dentro del alcance general de la lista. */
    liveContract?: boolean;
  }): Promise<string> {
    const rowTenantId = input.otherTenant ? otherTenantId : tenantId;
    const subscriberId = randomUUID();
    const expedienteId = input.expediente ? randomUUID() : null;
    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      if (expedienteId && input.expediente) {
        await qr.manager.save(
          ExpedienteRecord,
          Object.assign(new ExpedienteRecord(), {
            id: expedienteId,
            tenantId: rowTenantId,
            status: input.expediente,
            previousStatus: null,
            statusChangedAt: new Date(),
            fullName: 'Persona sintética 2A',
            firstName: 'Persona',
            lastName: 'Sintética 2A',
            personType: 'PERSONA_NATURAL',
            address: 'Dirección sintética',
            municipality: 'Municipio sintético',
            source: 'PENDING_ACTIVATION_INTEGRATION',
            createdBy: actorId,
          }),
        );
        if (input.failure) {
          await qr.manager.save(
            CrmConversionFailure,
            Object.assign(new CrmConversionFailure(), {
              tenantId: rowTenantId,
              expedienteId,
              eventName: 'crm.expediente.activation',
              errorCode: 'SYNTHETIC',
              resolvedAt: input.failure === 'RESOLVED' ? new Date() : null,
            }),
          );
        }
      }
      await qr.manager.save(
        Subscriber,
        Object.assign(new Subscriber(), {
          id: subscriberId,
          tenantId: rowTenantId,
          personType: PersonType.NATURAL,
          customerSegment: CustomerSegment.RESIDENTIAL,
          vatTreatment: VatTreatment.STANDARD,
          vatResponsibility: input.activated ? VatResponsibility.RESPONSABLE : null,
          rutResponsibilities: input.activated ? ['O-13'] : [],
          documentType: 'CC',
          documentNumberEncrypted: 'sintetico',
          firstName: input.firstName ?? 'Persona',
          lastName: 'Sintética 2A',
          phoneEncrypted: input.contact ? encryptAes256Gcm('3000000001', encryptionKey) : null,
          stratum: 3,
          address: 'Dirección sintética',
          status: input.status,
          expedienteId,
          activatedAt: input.activated ? new Date() : null,
          anonymizedAt: input.anonymized ? new Date() : null,
          anonymizedRequestId: input.anonymized ? randomUUID() : null,
          deletedAt: input.deleted ? new Date() : null,
          createdBy: actorId,
        }),
      );
      if (input.liveContract) {
        await qr.query(
          `INSERT INTO contracts (
             id, tenant_id, subscriber_id, plan_id, plan_snapshot_json,
             status, alias, installation_city, start_date, created_at
           ) VALUES ($1, $2, $3, $4, '{}'::jsonb, 'ACTIVE', 'Servicio sintético',
                     'Ciudad sintética', CURRENT_DATE, now())`,
          [randomUUID(), tenantId, subscriberId, randomUUID()],
        );
      }
    });
    return subscriberId;
  }

  const inScope = async () =>
    (
      await TenantContext.run(context(), () =>
        service.findAll({ pendingActivation: true, limit: 100 }),
      )
    ).data.map(({ id }) => id);

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AuditLog,
        Party,
        PartyContact,
        PartyRole,
        Subscriber,
        ExpedienteRecord,
        ContactAttempt,
        ConsentRecord,
        CoverageCheck,
        StatusChange,
        SalesAttribution,
        CrmConversionFailure,
        Contract,
        CatalogItem,
        DataAuthorizationEntity,
        LegalTextEntity,
        PartyPrivacyMarkEntity,
      ],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 8, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [tenantId, 'MOD05 2A integration', tenantSlug, schemaName, 'integration@example.invalid'],
    );
    tenantDataSource = createTenantDataSource(dataSource, schemaName, `mod05-2a-${schemaName}`);
    await tenantDataSource.initialize();
    await applyTenantMigrationsInOrder(tenantDataSource);
    await tenantDataSource.destroy();
    tenantDataSource = undefined;

    const auditService = new AuditService(dataSource, {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as PlatformAuditService);
    const privacyAuthorizationAdapter = new PrivacyAuthorizationAdapter(dataSource);
    service = new SubscribersService(
      dataSource,
      testConfig,
      new VatTreatmentService(),
      new SubscriberStatusTransitionService(
        dataSource,
        auditService,
        new SubscriberFiscalCompletenessService(),
      ),
      auditService,
      new PartyWriteAdapter(testConfig, new PrivacyMarksAdapter(dataSource)),
      new CommercialCatalogReadAdapter(dataSource),
      privacyAuthorizationAdapter,
      privacyAuthorizationAdapter,
      new LegalTextsService(dataSource, auditService),
      new PrivacyMarksAdapter(dataSource),
      undefined,
      new PartyReadAdapter(dataSource, testConfig),
    );
  }, 180_000);

  afterAll(async () => {
    if (tenantDataSource?.isInitialized) await tenantDataSource.destroy();
    if (!dataSource?.isInitialized) return;
    await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await dataSource.query(`DELETE FROM public.tenants WHERE id = $1`, [tenantId]);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    // Cada caso parte de un schema vacío: nada depende del orden de ejecución.
    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      // El trigger del titular anonimizado rechaza DELETE fila a fila; el schema es desechable.
      await qr.query(
        'TRUNCATE contracts, subscribers, crm_conversion_failures, expediente_records CASCADE',
      );
    });
  });

  const counts = () => TenantContext.run(context(), () => service.getQueueCounts());
  const listIds = async (filters: Parameters<SubscribersService['findAll']>[0]) =>
    (await TenantContext.run(context(), () => service.findAll({ limit: 100, ...filters }))).data
      .map(({ id }) => id)
      .sort();

  it('lista solo prospectos con oportunidad en instalación o pendiente, sin tocar la lista general ni el cupo', async () => {
    const prospect = SubscriberStatus.PROSPECT;
    const ready = await seed({
      status: prospect,
      expediente: ExpedienteStatus.LISTO_PARA_INSTALACION,
    });
    const scheduled = await seed({
      status: prospect,
      expediente: ExpedienteStatus.INSTALACION_AGENDADA,
    });
    const closed = await seed({ status: prospect, expediente: ExpedienteStatus.CLIENTE_ACTIVO });
    const openFailure = await seed({
      status: prospect,
      expediente: ExpedienteStatus.EN_COTIZACION,
      failure: 'OPEN',
    });
    const resolvedFailure = await seed({
      status: prospect,
      expediente: ExpedienteStatus.EN_COTIZACION,
      failure: 'RESOLVED',
    });
    const quoting = await seed({ status: prospect, expediente: ExpedienteStatus.EN_COTIZACION });
    const discarded = await seed({ status: prospect, expediente: ExpedienteStatus.DESCARTADO });
    const discardedWithFailure = await seed({
      status: prospect,
      expediente: ExpedienteStatus.DESCARTADO,
      failure: 'OPEN',
    });
    const withoutOpportunity = await seed({ status: prospect, expediente: null });
    const anonymized = await seed({
      status: prospect,
      anonymized: true,
      expediente: ExpedienteStatus.LISTO_PARA_INSTALACION,
    });
    const active = await seed({
      status: SubscriberStatus.ACTIVE,
      activated: true,
      expediente: ExpedienteStatus.CLIENTE_ACTIVO,
    });

    const pending = await inScope();
    expect(new Set(pending)).toEqual(new Set([ready, scheduled, closed, openFailure]));
    for (const id of [
      resolvedFailure,
      quoting,
      discarded,
      discardedWithFailure,
      withoutOpportunity,
      anonymized,
      active,
    ]) {
      expect(pending).not.toContain(id);
    }

    // La lista general, los conteos existentes y el cupo siguen viendo solo al activo.
    const general = await TenantContext.run(context(), () => service.findAll({ limit: 100 }));
    expect(general.data.map(({ id }) => id)).toEqual([active]);
    const counts = await TenantContext.run(context(), () => service.getQueueCounts());
    expect(counts).toEqual({
      active: 1,
      suspended: 0,
      contactPending: 1,
      fiscalIncomplete: 0,
      withoutLiveServices: 1,
      pendingActivation: 4,
    });
    const usage = await runInTenantSchema(dataSource, schemaName, (qr) =>
      countUsageSubscribers(qr, tenantId),
    );
    expect(usage).toBe(1);
  });
  it('«Por activar» se combina con la búsqueda de texto y con otros filtros sin salir de su alcance', async () => {
    const prospect = SubscriberStatus.PROSPECT;
    const ana = await seed({
      status: prospect,
      firstName: 'Ana',
      contact: true,
      expediente: ExpedienteStatus.LISTO_PARA_INSTALACION,
    });
    const anabel = await seed({
      status: prospect,
      firstName: 'Anabel',
      expediente: ExpedienteStatus.INSTALACION_AGENDADA,
    });
    const beto = await seed({
      status: prospect,
      firstName: 'Beto',
      contact: true,
      expediente: ExpedienteStatus.LISTO_PARA_INSTALACION,
    });
    // Mismo nombre que una pendiente, pero ya activo: pertenece a la lista general, no a la bandeja.
    const anaActive = await seed({
      status: SubscriberStatus.ACTIVE,
      activated: true,
      firstName: 'Ana',
      contact: true,
      expediente: ExpedienteStatus.CLIENTE_ACTIVO,
    });
    const pending = { pendingActivation: true } as const;

    expect(await listIds({ ...pending, search: 'Ana' })).toEqual([ana, anabel].sort());
    expect(await listIds({ ...pending, search: 'Ana', contactPending: true })).toEqual([anabel]);
    expect(await listIds({ ...pending, search: 'Ana', contactPending: false })).toEqual([ana]);
    expect(await listIds({ ...pending, search: 'Beto' })).toEqual([beto]);
    expect(await listIds({ ...pending, search: 'Beto', contactPending: true })).toEqual([]);
    expect(await listIds({ ...pending, search: 'Beto', contactPending: false })).toEqual([beto]);
    expect(await listIds({ ...pending, personType: PersonType.JURIDICA })).toEqual([]);
    expect(await listIds({ ...pending, personType: PersonType.NATURAL })).toEqual(
      [ana, anabel, beto].sort(),
    );
    // Sin texto que lo distinga, el activo no entra; con la lista general sí.
    expect(await listIds({ ...pending, status: SubscriberStatus.ACTIVE })).toEqual([]);
    expect(await listIds({ search: 'Ana' })).toEqual([anaActive]);
    // El total de la página con texto es el de las filas devueltas.
    const withText = await TenantContext.run(context(), () =>
      service.findAll({ ...pending, search: 'Ana', limit: 1 }),
    );
    expect(withText.total).toBe(2);
    expect(withText.data).toHaveLength(1);
  });

  it('el conteo del chip coincide con el total de la lista, sin borrados, anonimizados, descartados ni otra empresa', async () => {
    const prospect = SubscriberStatus.PROSPECT;
    const included = [
      await seed({ status: prospect, expediente: ExpedienteStatus.LISTO_PARA_INSTALACION }),
      await seed({ status: prospect, expediente: ExpedienteStatus.CLIENTE_ACTIVO }),
      await seed({
        status: SubscriberStatus.LEAD,
        expediente: ExpedienteStatus.EN_COTIZACION,
        failure: 'OPEN',
      }),
    ];
    await seed({
      status: prospect,
      deleted: true,
      expediente: ExpedienteStatus.LISTO_PARA_INSTALACION,
    });
    await seed({
      status: prospect,
      anonymized: true,
      expediente: ExpedienteStatus.LISTO_PARA_INSTALACION,
    });
    await seed({ status: prospect, expediente: ExpedienteStatus.DESCARTADO, failure: 'OPEN' });
    await seed({
      status: prospect,
      otherTenant: true,
      expediente: ExpedienteStatus.LISTO_PARA_INSTALACION,
    });

    const list = await TenantContext.run(context(), () =>
      service.findAll({ pendingActivation: true, limit: 100 }),
    );

    expect(list.data.map(({ id }) => id).sort()).toEqual([...included].sort());
    expect(list.total).toBe(included.length);
    expect((await counts()).pendingActivation).toBe(list.total);
  });

  it('un prospecto con servicio vigente sigue en la lista general y no entra en «Por activar»', async () => {
    const withContract = await seed({
      status: SubscriberStatus.PROSPECT,
      liveContract: true,
      expediente: ExpedienteStatus.INSTALACION_AGENDADA,
    });
    const withoutContract = await seed({
      status: SubscriberStatus.PROSPECT,
      expediente: ExpedienteStatus.INSTALACION_AGENDADA,
    });

    expect(await listIds({})).toEqual([withContract]);
    expect(await listIds({ pendingActivation: true })).toEqual([withoutContract]);
    expect(await counts()).toMatchObject({ pendingActivation: 1 });
  });

  it('agregar prospectos por activar no cambia el conteo de uso por empresa ni la lista general', async () => {
    const active = await seed({
      status: SubscriberStatus.ACTIVE,
      activated: true,
      expediente: ExpedienteStatus.CLIENTE_ACTIVO,
    });
    const usage = () =>
      runInTenantSchema(dataSource, schemaName, (qr) => countUsageSubscribers(qr, tenantId));
    const before = { usage: await usage(), general: await listIds({}), counts: await counts() };
    expect(before).toMatchObject({ usage: 1, general: [active] });
    expect(before.counts.pendingActivation).toBe(0);

    for (const expediente of [
      ExpedienteStatus.LISTO_PARA_INSTALACION,
      ExpedienteStatus.INSTALACION_AGENDADA,
      ExpedienteStatus.CLIENTE_ACTIVO,
    ]) {
      await seed({ status: SubscriberStatus.PROSPECT, expediente });
    }

    const after = await counts();
    expect(after.pendingActivation).toBe(3);
    expect(await usage()).toBe(before.usage);
    expect(await listIds({})).toEqual(before.general);
    const { pendingActivation: _pending, ...otherCounts } = after;
    const { pendingActivation: _before, ...otherBefore } = before.counts;
    expect(otherCounts).toEqual(otherBefore);
  });
});
