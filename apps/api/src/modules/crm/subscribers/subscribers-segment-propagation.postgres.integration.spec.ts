import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AuditLog, dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import { CustomerSegment } from '@iwana/shared';
import { AuditService } from '../../audit/audit.service';
import { PlatformAuditService } from '../../audit/platform-audit.service';
import { PlanCatalogReadPort } from '../../commercial/ports/plan-catalog-read.port';
import { IPartyWritePort } from '../../parties/ports/party-write.port';
import { IPrivacyMarksReadPort } from '../../privacy/ports/privacy-marks-read.port';
import { InstallationContractReadAdapter } from '../contracts/installation-contract-read.adapter';
import { ContractPermanenceService } from '../contracts/contract-permanence.service';
import { Contract } from '../contracts/entities/contract.entity';
import { ContractPermanenceRecord } from '../contracts/entities/contract-permanence.entity';
import { PlanPermanenceOfferReadPort } from '../../commercial/ports/plan-permanence-offer-read.port';
import { Subscriber } from './entities/subscriber.entity';
import { SubscriberLifecycleService } from './subscriber-lifecycle.service';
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

describeWithDb('Suscriptores: el segmento del titular se propaga a sus contratos', () => {
  let dataSource: DataSource;
  let service: SubscribersService;
  let permanence: ContractPermanenceService;
  let installationRead: InstallationContractReadAdapter;
  const getOffer = jest.fn().mockResolvedValue(null);
  const tenantId = randomUUID();
  const tenantSlug = `seg-sync-${tenantId.slice(0, 8)}`;
  const testSchemaName = ephemeralSchemaName('tenant_seg_sync_');
  const actorId = '00000000-0000-4000-8000-000000000051';
  const tenantContext = () => ({ tenantId, schemaName: testSchemaName, tenantSlug });
  const planId = randomUUID();
  const snapshot = { id: planId, monthlyPrice: 90000, snapshotAt: '2026-01-01T00:00:00.000Z' };

  const sql = <T>(query: string, params: unknown[] = []) =>
    runInTenantSchema(dataSource, testSchemaName, (qr) => qr.query(query, params)) as Promise<T>;

  async function insertSubscriber(): Promise<string> {
    const id = randomUUID();
    const tag = id.slice(0, 8);
    await sql(
      `INSERT INTO subscribers (id, tenant_id, party_id, person_type, customer_segment,
         document_type, document_number_encrypted, first_name, last_name, stratum, nit, business_name,
         email_encrypted, phone_encrypted, vat_treatment, tax_regime, vat_responsibility,
         rut_responsibilities, address, created_by)
       VALUES ($1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', $4, 'Fixture', 'Segmento', 2, $5,
         'Fixture SAS', $4, $4, 'STANDARD', 'SIMPLIFIED', 'RESPONSABLE', ARRAY['O-13']::text[],
         'Dirección sintética', $6)`,
      [id, tenantId, randomUUID(), `cifrado-${tag}`, `900000000-${tag}`, actorId],
    );
    return id;
  }

  async function insertContract(subscriberId: string, status: string): Promise<string> {
    const id = randomUUID();
    await sql(
      `INSERT INTO contracts (id, tenant_id, subscriber_id, plan_id, plan_snapshot_json, status,
         customer_segment, additional_product_ids, additional_service_ids, terminated_at)
       VALUES ($1, $2, $3, $6, $4::jsonb, $5::contract_status_enum, 'RESIDENTIAL', '{}', '{}',
         CASE WHEN $5 IN ('TERMINATED', 'ARCHIVED') THEN now() END)`,
      [id, tenantId, subscriberId, JSON.stringify(snapshot), status, planId],
    );
    return id;
  }

  const readContract = async (id: string) =>
    (
      await sql<Array<{ customer_segment: string; plan_snapshot_json: unknown }>>(
        'SELECT customer_segment, plan_snapshot_json FROM contracts WHERE id = $1',
        [id],
      )
    )[0]!;

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [Subscriber, Contract, ContractPermanenceRecord, AuditLog],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 3, min: 1 },
    });
    await dataSource.initialize();
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Segmento sintético', $2, $3, 'ACTIVE', 'seg-sync@example.invalid')`,
      [tenantId, tenantSlug, testSchemaName],
    );
    await dataSource.query(`CREATE SCHEMA "${testSchemaName}"`);
    const tenantDataSource = createTenantDataSource(dataSource, testSchemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    const moduleRef = await Test.createTestingModule({
      providers: [
        SubscribersService,
        AuditService,
        VatTreatmentService,
        ContractPermanenceService,
        InstallationContractReadAdapter,
        { provide: DataSource, useValue: dataSource },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: (key: string) =>
              key === 'MFA_ENCRYPTION_KEY'
                ? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
                : 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
            get: () => undefined,
          },
        },
        { provide: SubscriberStatusTransitionService, useValue: {} },
        { provide: SubscriberLifecycleService, useValue: {} },
        { provide: IPrivacyMarksReadPort, useValue: { activeMarks: jest.fn() } },
        { provide: IPartyWritePort, useValue: { ensurePartyWithRole: jest.fn() } },
        { provide: PlanCatalogReadPort, useValue: {} },
        { provide: PlanPermanenceOfferReadPort, useValue: { getOffer } },
        { provide: PlatformAuditService, useValue: { log: jest.fn() } },
      ],
    }).compile();
    service = moduleRef.get(SubscribersService);
    permanence = moduleRef.get(ContractPermanenceService);
    installationRead = moduleRef.get(InstallationContractReadAdapter);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`DROP SCHEMA IF EXISTS "${testSchemaName}" CASCADE`);
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      await dataSource.destroy();
    }
  });

  it('alinea los contratos no terminados, deja intactos los terminados y no toca la copia del plan', async () => {
    const subscriberId = await insertSubscriber();
    const draft = await insertContract(subscriberId, 'DRAFT');
    const active = await insertContract(subscriberId, 'ACTIVE');
    const suspended = await insertContract(subscriberId, 'SUSPENDED');
    const terminated = await insertContract(subscriberId, 'TERMINATED');
    const archived = await insertContract(subscriberId, 'ARCHIVED');
    const other = await insertContract(await insertSubscriber(), 'ACTIVE');

    await TenantContext.run(tenantContext(), () =>
      service.update(subscriberId, { customerSegment: CustomerSegment.PYME }, actorId, {
        canWriteDocument: true,
        canManageContracts: true,
      }),
    );

    for (const id of [draft, active, suspended]) {
      const row = await readContract(id);
      expect(row.customer_segment).toBe('PYME');
      expect(row.plan_snapshot_json).toEqual(snapshot);
    }
    for (const id of [terminated, archived, other]) {
      const row = await readContract(id);
      expect(row.customer_segment).toBe('RESIDENTIAL');
      expect(row.plan_snapshot_json).toEqual(snapshot);
    }
    const audits = await sql<Array<{ entity_id: string; old_value: unknown; new_value: unknown }>>(
      `SELECT entity_id, old_value, new_value FROM audit_logs
        WHERE entity_type = 'ContractSegmentSync' ORDER BY entity_id`,
    );
    expect(audits.map((row) => row.entity_id).sort()).toEqual([draft, active, suspended].sort());
    expect(audits[0]!.old_value).toEqual({ customerSegment: 'RESIDENTIAL' });
    expect(audits[0]!.new_value).toMatchObject({ customerSegment: 'PYME' });

    // Los consumidores leen la columna del contrato: permanencia y desglose de instalación.
    await TenantContext.run(tenantContext(), () => permanence.get(active));
    expect(getOffer).toHaveBeenLastCalledWith(
      planId,
      expect.objectContaining({ segment: CustomerSegment.PYME }),
    );
    const orderId = randomUUID();
    await sql(
      `INSERT INTO contract_document_generations (tenant_id, contract_id, execution_order_id, status, failure_reason, completed_at, requested_by)
       VALUES ($1, $2, $3, 'FAILED', 'RENDER_FAILED', now(), $4)`,
      [tenantId, active, orderId, actorId],
    );
    const ref = await TenantContext.run(tenantContext(), () =>
      installationRead.findByExecutionOrder(orderId, subscriberId),
    );
    expect(ref?.customerSegment).toBe('PYME');
  });

  it('un cambio que no toca el segmento no modifica ni audita contratos', async () => {
    const subscriberId = await insertSubscriber();
    const contract = await insertContract(subscriberId, 'ACTIVE');
    await TenantContext.run(tenantContext(), () =>
      service.update(subscriberId, { customerSegment: CustomerSegment.RESIDENTIAL }, actorId, {
        canWriteDocument: true,
      }),
    );
    expect((await readContract(contract)).customer_segment).toBe('RESIDENTIAL');
    const audits = await sql<unknown[]>(
      `SELECT 1 FROM audit_logs WHERE entity_type = 'ContractSegmentSync' AND entity_id = $1`,
      [contract],
    );
    expect(audits).toHaveLength(0);
  });

  describe('sin crm.contracts.manage (N-1)', () => {
    const change = (subscriberId: string, canManageContracts: boolean) =>
      TenantContext.run(tenantContext(), () =>
        service.update(subscriberId, { customerSegment: CustomerSegment.PYME }, actorId, {
          canWriteDocument: true,
          canManageContracts,
        }),
      );
    const readSegment = async (subscriberId: string) =>
      (
        await sql<Array<{ customer_segment: string }>>(
          'SELECT customer_segment FROM subscribers WHERE id = $1',
          [subscriberId],
        )
      )[0]!.customer_segment;

    it('con un contrato abierto responde 403 y no cambia ni el suscriptor ni los contratos', async () => {
      const subscriberId = await insertSubscriber();
      const open = await insertContract(subscriberId, 'ACTIVE');
      const terminated = await insertContract(subscriberId, 'TERMINATED');

      const error = await change(subscriberId, false).catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'SUBSCRIBER_SEGMENT_REQUIRES_CONTRACTS_MANAGE',
      });
      expect(await readSegment(subscriberId)).toBe('RESIDENTIAL');
      expect((await readContract(open)).customer_segment).toBe('RESIDENTIAL');
      expect((await readContract(terminated)).customer_segment).toBe('RESIDENTIAL');
      const audits = await sql<unknown[]>(
        `SELECT 1 FROM audit_logs WHERE entity_type = 'ContractSegmentSync' AND entity_id = $1`,
        [open],
      );
      expect(audits).toHaveLength(0);
    });

    it('con el permiso propaga a los contratos abiertos', async () => {
      const subscriberId = await insertSubscriber();
      const open = await insertContract(subscriberId, 'DRAFT');
      await change(subscriberId, true);
      expect(await readSegment(subscriberId)).toBe('PYME');
      expect((await readContract(open)).customer_segment).toBe('PYME');
    });

    it('sin contratos abiertos responde 200 sin el permiso', async () => {
      const subscriberId = await insertSubscriber();
      await change(subscriberId, false);
      expect(await readSegment(subscriberId)).toBe('PYME');
    });

    it('con solo un contrato terminado responde 200 sin el permiso y no lo toca', async () => {
      const subscriberId = await insertSubscriber();
      const terminated = await insertContract(subscriberId, 'TERMINATED');
      await change(subscriberId, false);
      expect(await readSegment(subscriberId)).toBe('PYME');
      expect((await readContract(terminated)).customer_segment).toBe('RESIDENTIAL');
    });
  });
});
