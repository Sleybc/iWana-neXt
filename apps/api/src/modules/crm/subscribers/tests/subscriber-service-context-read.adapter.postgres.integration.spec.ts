import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import {
  AuditLog,
  NetworkPlanProfile,
  ServiceProvisioning,
  TenantContext,
  dataSourceOptions,
  runInTenantSchema,
} from '@iwana/db';
import { NetworkType, VatConcept } from '@iwana/shared';
import { AuditService } from '../../../audit/audit.service';
import { PlatformAuditService } from '../../../audit/platform-audit.service';
import { CommercialCatalogReadPort } from '../../../commercial/ports/commercial-catalog-read.port';
import { PlanCatalogReadPort } from '../../../commercial/ports/plan-catalog-read.port';
import { MediaService } from '../../../media/media.service';
import { IPrivacyMarksReadPort } from '../../../privacy/ports/privacy-marks-read.port';
import { InternetVatResolverAdapter } from '../../../taxation/ports/internet-vat-resolver.adapter';
import { ContractsService } from '../../contracts/contracts.service';
import { ContractPermanenceRecord } from '../../contracts/entities/contract-permanence.entity';
import { Contract } from '../../contracts/entities/contract.entity';
import { ContractStatus } from '../../enums/contract-status.enum';
import { ExpedienteRecord } from '../../expedientes/entities/expediente-record.entity';
import { ContactAttempt } from '../../expedientes/entities/contact-attempt.entity';
import { ConsentRecord } from '../../expedientes/entities/consent-record-v2.entity';
import { CoverageCheck } from '../../expedientes/entities/coverage-check.entity';
import { StatusChange } from '../../expedientes/entities/status-change.entity';
import { Quote } from '../../quotes/entities/quote.entity';
import { SalesAttribution } from '../../attributions/entities/sales-attribution.entity';
import { Subscriber } from '../entities/subscriber.entity';
import { SubscriberFiscalCompletenessService } from '../subscriber-fiscal-completeness.service';
import { SubscriberLifecycleService } from '../subscriber-lifecycle.service';
import { SubscriberServiceContextReadAdapter } from '../subscriber-service-context-read.adapter';
import { ServiceProvisioningService } from '../../../network/service-provisioning.service';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../../packages/database/src/migrations/tenant/runner';
import { ephemeralSchemaName } from '../../../../../../../packages/database/test/ephemeral-schema';

// Ids de plan sintéticos.
const PLAN_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PLAN_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const describeWithDb =
  process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true' ? describe : describe.skip;

describeWithDb('Contexto de servicio tras un cambio de plan (PostgreSQL)', () => {
  let dataSource: DataSource;
  const tenantId = randomUUID();
  const schemaName = ephemeralSchemaName('tenant_service_ctx_');
  const context = { tenantId, schemaName, tenantSlug: 'service-ctx-synthetic' };
  const speeds: Record<string, [number, number]> = { [PLAN_A]: [100, 50], [PLAN_B]: [500, 200] };
  // Como el catálogo real: un plan que no conoce es `null`.
  const readPlan = async (_tenant: string, _schema: string, id: string) => {
    const speed = speeds[id];
    return speed
      ? { id, isActive: true, downloadSpeedMbps: speed[0], uploadSpeedMbps: speed[1] }
      : null;
  };

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        Contract,
        ContractPermanenceRecord,
        Subscriber,
        AuditLog,
        NetworkPlanProfile,
        ServiceProvisioning,
        ExpedienteRecord,
        ContactAttempt,
        ConsentRecord,
        CoverageCheck,
        StatusChange,
        Quote,
        SalesAttribution,
      ],
      migrations: [],
      logging: false,
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Service context synthetic', $2, $3, 'ACTIVE', 'ctx@example.invalid')`,
      [tenantId, `service-ctx-${tenantId.slice(0, 8)}`, schemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${schemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, schemaName, context.tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    // La limpieza solo puede apuntar al schema aleatorio creado por esta suite.
    if (!/^tenant_service_ctx_itx[0-9a-z]{8}[a-f0-9]{8}$/.test(schemaName))
      throw new Error('Schema de limpieza inválido.');
    await dataSource.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
    await dataSource.destroy();
  });

  /** Titular sintético con expediente cuyo plan de interés es `PLAN_A`. */
  async function seedSubscriber() {
    const expedienteId = randomUUID();
    const subscriberId = randomUUID();
    const actorId = randomUUID();
    await runInTenantSchema(dataSource, schemaName, async (qr) => {
      await qr.query(
        `INSERT INTO expediente_records (id, tenant_id, full_name, interested_plan_id, created_by)
         VALUES ($1, $2, 'Fixture Plan', $3, $4)`,
        [expedienteId, tenantId, PLAN_A, actorId],
      );
      await qr.query(
        `INSERT INTO subscribers (id, tenant_id, party_id, expediente_id, person_type,
           customer_segment, document_type, document_number_encrypted, first_name, last_name,
           stratum, email_encrypted, phone_encrypted, vat_treatment, tax_regime,
           vat_responsibility, rut_responsibilities, address, created_by)
         VALUES ($1, $2, $3, $4, 'NATURAL', 'SOHO', 'CC', 'synthetic-cipher', 'Fixture', 'Plan',
           4, 'synthetic-cipher', 'synthetic-cipher', 'STANDARD', 'SIMPLIFIED', 'RESPONSABLE',
           ARRAY['O-13']::text[], 'Dirección sintética', $5)`,
        [subscriberId, tenantId, randomUUID(), expedienteId, actorId],
      );
    });
    return { expedienteId, subscriberId, actorId };
  }

  function buildAdapter() {
    return new SubscriberServiceContextReadAdapter(dataSource, {
      getPlanById: readPlan,
      getPlanForExistingContract: readPlan,
    } as unknown as PlanCatalogReadPort);
  }

  function saveContract(
    subscriberId: string,
    overrides: Partial<Contract> & Pick<Contract, 'id' | 'createdAt'>,
  ) {
    return runInTenantSchema(dataSource, schemaName, (qr) =>
      qr.manager.save(
        Contract,
        Object.assign(new Contract(), {
          tenantId,
          subscriberId,
          planId: PLAN_A,
          planSnapshotJson: { name: 'Plan A', monthlyPrice: 60000 },
          status: ContractStatus.ACTIVE,
          alias: 'Servicio sintético',
          serviceUsage: 'RESIDENTIAL',
          installationStratum: 4,
          billingCycleDay: 1,
          additionalProductIds: [],
          additionalServiceIds: [],
          updatedAt: overrides.createdAt,
          ...overrides,
        }),
      ),
    );
  }

  const [lowId, highId] = [randomUUID(), randomUUID()].sort() as [string, string];
  it.each([
    ['fechas distintas', highId, '2026-10-01', lowId, '2026-10-02', lowId],
    ['la misma fecha, por id', lowId, '2026-10-01', highId, '2026-10-01', highId],
  ])(
    'sin ACTIVE entrega el contrato más reciente (%s)',
    async (_case, firstId, firstDate, secondId, secondDate, expectedId) => {
      const { subscriberId } = await seedSubscriber();
      // Los ids cambian por caso para no chocar con la clave primaria.
      const unique = (id: string) => id.slice(0, -1) + (firstDate === secondDate ? '1' : '0');
      await saveContract(subscriberId, {
        id: unique(firstId),
        createdAt: new Date(firstDate),
        status: ContractStatus.SUSPENDED,
      });
      await saveContract(subscriberId, {
        id: unique(secondId),
        createdAt: new Date(secondDate),
        status: ContractStatus.DRAFT,
      });

      await expect(
        TenantContext.run(context, () => buildAdapter().getForSubscriber(subscriberId)),
      ).resolves.toMatchObject({ contractId: unique(expectedId) });
    },
  );

  it('tras changePlan de A a B entrega B aunque el plan de interés siga en A', async () => {
    const { expedienteId, subscriberId, actorId } = await seedSubscriber();
    const contractId = randomUUID();
    const updatedAt = new Date('2026-10-29T12:00:00.000Z');
    await saveContract(subscriberId, { id: contractId, createdAt: updatedAt });
    const catalog = {
      getPlanById: jest.fn().mockResolvedValue({ id: PLAN_B, isActive: true }),
      createSnapshot: jest.fn().mockResolvedValue({
        planId: PLAN_B,
        name: 'Plan B',
        downloadSpeed: 500,
        uploadSpeed: 200,
        technology: 'FIBER',
        monthlyPrice: 80000,
        installationFee: 0,
        vatConcept: VatConcept.INTERNET_ACCESS,
        networkType: NetworkType.FIXED,
        snapshotAt: new Date(),
      }),
      getItemVatTreatments: jest.fn().mockResolvedValue([]),
    };
    const contracts = new ContractsService(
      dataSource,
      catalog as unknown as CommercialCatalogReadPort,
      new InternetVatResolverAdapter(),
      new AuditService(dataSource, {} as PlatformAuditService),
      {} as MediaService,
      new ConfigService({ PII_ENCRYPTION_KEY: '0123456789abcdef'.repeat(4) }),
      {} as SubscriberFiscalCompletenessService,
      {} as SubscriberLifecycleService,
      undefined,
      { activeMarks: jest.fn().mockResolvedValue({}) } as unknown as IPrivacyMarksReadPort,
    );
    const adapter = buildAdapter();

    await TenantContext.run(context, () =>
      contracts.changePlan(
        contractId,
        {
          planId: PLAN_B,
          expectedUpdatedAt: updatedAt.toISOString(),
          expectedMonthlyPrice: 80000,
        },
        actorId,
      ),
    );

    const [expediente] = await dataSource.query(
      `SELECT interested_plan_id FROM "${schemaName}".expediente_records WHERE id = $1`,
      [expedienteId],
    );
    expect(expediente.interested_plan_id).toBe(PLAN_A);
    await expect(
      TenantContext.run(context, () => adapter.getForSubscriber(subscriberId)),
    ).resolves.toMatchObject({
      contractId,
      planId: PLAN_B,
      downloadMbps: 500,
      uploadMbps: 200,
      contracts: [expect.objectContaining({ planId: PLAN_B, status: 'ACTIVE' })],
    });
  });

  /** Contexto de una orden sin aprovisionamiento, con el adaptador y el schema reales. */
  function readOrderContext(subscriberId: string, actorId: string) {
    const executionOrderId = randomUUID();
    const provisioning = new ServiceProvisioningService(
      dataSource,
      {} as never,
      {} as never,
      {
        getExecutionReference: async () => ({ id: executionOrderId }),
        getExecutionSnapshot: async () => ({
          id: executionOrderId,
          executionOrderNumber: 'OT-SINTETICA',
          subscriberId,
        }),
        listProvisioningEvidence: async () => [],
      } as never,
      buildAdapter(),
      { getFirstInstalledAtCustomer: async () => null } as never,
      { findByIds: async () => [] } as never,
      {
        orderContextAccess: async () => ({ provisioningRead: true }),
        hasSiteOrTenantWideAction: async () => false,
      } as never,
      {} as never,
      {} as never,
    );
    return TenantContext.run(context, () =>
      provisioning.getOrderContext(executionOrderId, { sub: actorId } as never),
    );
  }

  it('plan de contrato heredado: el contexto de la orden responde sin plan', async () => {
    const { subscriberId, actorId } = await seedSubscriber();
    const contractId = randomUUID();
    await saveContract(subscriberId, {
      id: contractId,
      createdAt: new Date(),
      planId: 'plan-heredado',
    });

    await expect(readOrderContext(subscriberId, actorId)).resolves.toMatchObject({
      plan: null,
      contracts: [{ id: contractId, plan: null }],
    });
  });

  it('cada contrato lleva su plan y su lista, con UUID en mayúsculas y heredado', async () => {
    const { subscriberId, actorId } = await seedSubscriber();
    await runInTenantSchema(dataSource, schemaName, (qr) =>
      qr.manager.insert(NetworkPlanProfile, [
        { tenantId, planId: PLAN_A, pcqAddressList: 'lista-a', createdBy: actorId },
        { tenantId, planId: PLAN_B, pcqAddressList: 'lista-b', createdBy: actorId },
      ]),
    );
    const [active, terminated, legacy] = [randomUUID(), randomUUID(), randomUUID()];
    await saveContract(subscriberId, { id: active, createdAt: new Date('2026-10-03') });
    await saveContract(subscriberId, {
      id: terminated,
      createdAt: new Date('2026-10-02'),
      status: ContractStatus.TERMINATED,
      terminatedAt: new Date('2026-10-03'),
      planId: PLAN_B.toUpperCase(),
    });
    await saveContract(subscriberId, {
      id: legacy,
      createdAt: new Date('2026-10-01'),
      status: ContractStatus.TERMINATED,
      terminatedAt: new Date('2026-10-03'),
      planId: 'plan-heredado',
    });
    // El catálogo real compara por uuid: acepta el id en mayúsculas.
    speeds[PLAN_B.toUpperCase()] = speeds[PLAN_B]!;

    const response = await readOrderContext(subscriberId, actorId);

    expect(response).toMatchObject({
      plan: { planId: PLAN_A, downloadMbps: 100, pcqAddressList: 'lista-a' },
      contracts: [
        { id: active, plan: { planId: PLAN_A, pcqAddressList: 'lista-a' } },
        {
          id: terminated,
          plan: {
            planId: PLAN_B.toUpperCase(),
            downloadMbps: 500,
            uploadMbps: 200,
            pcqAddressList: 'lista-b',
          },
        },
        { id: legacy, plan: null },
      ],
    });
  });
});
