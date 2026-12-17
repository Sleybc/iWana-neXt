import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource, EntityManager } from 'typeorm';
import {
  AuditLog,
  dataSourceOptions,
  MediaAsset,
  MediaUsage,
  runInTenantSchema,
  TenantContext,
} from '@iwana/db';
import { STORAGE_PORT } from '@iwana/storage';
import {
  AuditAction,
  AccessPermissionKey,
  CatalogItemType,
  CustomerSegment,
  DocumentTypeParty,
  NetworkType,
  PersonType,
  ServiceUsage,
  TaxRegime,
  UserRole,
  VatConcept,
  VatLegalBasis,
  VatTreatment,
  normalizeDocumentNumber,
} from '@iwana/shared';
import { hmacPiiValue } from '@iwana/db';
import { decryptAes256Gcm } from '../../../../common/crypto/aes-gcm.util';
import { createGlobalValidationPipe } from '../../../../common/pipes/global-validation.pipe';
import { ContractsController } from '../contracts.controller';
import { BillingCyclesController } from '../billing-cycles.controller';
import { MediaController } from '../../../media/media.controller';
import { ContractsService } from '../contracts.service';
import { BillingContractFirstChargeAdapter } from '../billing-contract-first-charge.adapter';
import { SubscriberFiscalCompletenessService } from '../../subscribers/subscriber-fiscal-completeness.service';
import { SubscriberLifecycleService } from '../../subscribers/subscriber-lifecycle.service';
import { Contract } from '../entities/contract.entity';
import { ContractPermanenceRecord } from '../entities/contract-permanence.entity';
import { ContractStatus } from '../../enums/contract-status.enum';
import { Subscriber } from '../../subscribers/entities/subscriber.entity';
import { CommercialCatalogReadPort } from '../../../commercial/ports/commercial-catalog-read.port';
import { CommercialCatalogReadAdapter } from '../../../commercial/ports/commercial-catalog-read.adapter';
import { CatalogItem } from '../../../commercial/entities/catalog-item.entity';
import { CatalogService } from '../../../commercial/services/catalog.service';
import { PriceHistoryService } from '../../../commercial/services/price-history.service';
import { CatalogPriceHistory } from '../../../commercial/entities/catalog-price-history.entity';
import { PlanDetail } from '../../../commercial/entities/plan-detail.entity';
import { IInternetVatResolverPort } from '../../../taxation/ports/internet-vat-resolver.port';
import { InternetVatResolverAdapter } from '../../../taxation/ports/internet-vat-resolver.adapter';
import { AuditService } from '../../../audit/audit.service';
import { AuditInterceptor } from '../../../audit/audit.interceptor';
import { PlatformAuditService } from '../../../audit/platform-audit.service';
import { MediaService } from '../../../media/media.service';
import { IPrivacyAuthorizationReadPort } from '../../../privacy/ports/privacy-authorization-read.port';
import { IPrivacyMarksReadPort } from '../../../privacy/ports/privacy-marks-read.port';
import { EffectivePermissionsService } from '../../../access-control/services/effective-permissions.service';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../auth/guards/roles.guard';
import { AbacGuard } from '../../../auth/guards/abac.guard';
import { PermissionsGuard } from '../../../access-control/guards/permissions.guard';
import { JwtPayload } from '../../../auth/interfaces/jwt-payload.interface';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../../packages/database/src/migrations/tenant/runner';
import { isBillablePriceText } from '../../../billing/generation/billing-generation.math';
import { ephemeralSchemaName } from '../../../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const describeWithDb = dbAvailable ? describe : describe.skip;
const integrationCryptoKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describeWithDb('Contratos: IVA por punto de servicio con PostgreSQL real', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  const tenantId = randomUUID();
  const tenantSlug = `contracts-iva-${tenantId.slice(0, 8)}`;
  const testSchemaName = ephemeralSchemaName('tenant_iva_contract_');
  let vatConcept: VatConcept | null = VatConcept.INTERNET_ACCESS;
  let uploadedMediaAssetIds: string[] = [];
  const realPlanIds = new Set<string>();

  const storagePort = {
    putObject: jest.fn().mockResolvedValue(undefined),
    getPublicUrl: jest.fn((objectKey: string) => `https://media.test/${objectKey}`),
    getSignedUrl: jest.fn().mockResolvedValue('https://media.test/signed-support'),
  };
  const integrationPng = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
  ]);
  const integrationPdf = Buffer.from('%PDF-1.7\n%integration fixture\n');

  const actor: JwtPayload = {
    sub: '00000000-0000-4000-8000-000000000041',
    email: 'integration-user-hash',
    role: UserRole.ADMIN,
    tenantId: null,
    schemaName: null,
    jti: '00000000-0000-4000-8000-000000000042',
    type: 'tenant',
  };

  const tenantContext = () => ({
    tenantId,
    schemaName: testSchemaName,
    tenantSlug,
  });

  // R7: el alta de contrato exige autorización contractual vigente del titular
  // (A18, `requireContractualAuthorization`). El 422 sin autorización ya lo
  // cubre B5; aquí el puerto devuelve activa para aislar el IVA del spec.
  const privacyAuthorizationReadPort = {
    hasActive: jest.fn().mockResolvedValue({
      active: true,
      authorizationId: 'fixture-authorization-1',
      legalTextVersion: 'fixture-legal-v1',
      legacyUnverified: false,
    }),
  };

  const quoteIdentifier = (value: string) => '"' + value.replace(/"/g, '""') + '"';

  // R7: inserta el suscriptor mínimo que la tabla real exige (NOT NULL sin
  // default + `chk_subscriber_person_fields`): satisface ambas ramas del CHECK
  // con valores sintéticos, sin PII. Devuelve el `party_id` que `create`
  // lee desde `ee5e494d`.
  async function insertSubscriber(
    input: {
      personType?: PersonType | undefined;
    } = {},
  ): Promise<{ id: string; partyId: string }> {
    const subscriberId = randomUUID();
    const partyId = randomUUID();
    const tag = subscriberId.slice(0, 8);
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        [
          'INSERT INTO subscribers (',
          'id, tenant_id, party_id, person_type, customer_segment,',
          'document_type, document_number_encrypted, first_name, last_name, stratum,',
          'nit, business_name, email_encrypted, phone_encrypted,',
          'vat_treatment, tax_regime, vat_responsibility, rut_responsibilities, address, created_by',
          ') VALUES (',
          '$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,',
          "'RESPONSABLE', ARRAY['O-13']::text[], $17, $18",
          ')',
        ].join('\n'),
        [
          subscriberId,
          tenantId,
          partyId,
          input.personType ?? PersonType.NATURAL,
          CustomerSegment.RESIDENTIAL,
          'CC',
          'cifrado-' + tag,
          'Fixture',
          'Contratos',
          2,
          '900000000-' + tag,
          'Fixture Contratos SAS',
          'cifrado-' + tag,
          'cifrado-' + tag,
          VatTreatment.STANDARD,
          TaxRegime.SIMPLIFIED,
          'Dirección sintética de fixture',
          actor.sub,
        ],
      ),
    );
    return { id: subscriberId, partyId };
  }

  async function createContract(input: {
    usage: ServiceUsage | null;
    stratum: number | null;
    support?: string | null;
    personType?: PersonType;
    status?: ContractStatus;
    billingCycleDay?: number | null;
    planId?: string;
    planSnapshot?: Record<string, unknown>;
  }): Promise<string> {
    const { id: subscriberId } = await insertSubscriber({ personType: input.personType });
    const contractId = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      const contract = Object.assign(new Contract(), {
        id: contractId,
        tenantId,
        quoteId: null,
        subscriberId,
        planId: input.planId ?? 'plan-integration-fixed',
        planSnapshotJson: input.planSnapshot ?? { id: 'plan-integration-fixed' },
        status: input.status ?? ContractStatus.DRAFT,
        alias: 'Servicio de integración',
        installationAddress: null,
        installationCity: null,
        installationDepartment: null,
        installationPostalCode: null,
        installationNotes: null,
        customerSegment: null,
        serviceUsage: input.usage,
        installationStratum: input.stratum,
        stratumEvidenceMediaId: input.support ?? null,
        vatSnapshot: null,
        additionalProductIds: [],
        additionalServiceIds: [],
        paymentMethod: null,
        billingCycle: null,
        billingCycleDay: input.billingCycleDay === undefined ? 1 : input.billingCycleDay,
        fiscalName: null,
        fiscalDocument: null,
        fiscalAddress: null,
        startDate: null,
        endDate: null,
        deletedAt: null,
      });
      await qr.manager.save(Contract, contract);
    });
    return contractId;
  }

  async function activate(id: string) {
    return TenantContext.run(tenantContext(), () => app.get(ContractsService).activate(id));
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        Contract,
        ContractPermanenceRecord,
        Subscriber,
        AuditLog,
        MediaAsset,
        CatalogItem,
        CatalogPriceHistory,
        PlanDetail,
      ],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 5, min: 1 },
    });
    await dataSource.initialize();

    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [
        tenantId,
        'Contracts IVA synthetic',
        tenantSlug,
        testSchemaName,
        'contracts-iva@example.invalid',
      ],
    );
    await dataSource.query('CREATE SCHEMA ' + quoteIdentifier(testSchemaName));
    const tenantDataSource = createTenantDataSource(dataSource, testSchemaName, tenantSlug);
    await tenantDataSource.initialize();
    try {
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
    }
    actor.tenantId = tenantId;
    actor.schemaName = testSchemaName;

    // createSnapshot real (MOD06) para congelar installation_fee de planes UUID (fase 2, D1).
    const realCatalog = new CommercialCatalogReadAdapter(dataSource);
    // Planes creados por el catálogo real en este spec: se leen con el adaptador real, no con el doble.
    const real = (planId: string) => realPlanIds.has(planId);
    const syntheticPlan = (planId: string) => ({
      id: planId,
      name: 'Plan de integración',
      technology: 'FIBER',
      downloadSpeedMbps: 300,
      uploadSpeedMbps: 100,
      basePrice: 100,
      installationFee: 0,
      vatConcept,
      networkType: NetworkType.FIXED,
      isActive: true,
    });
    const planPort = {
      createSnapshot: realCatalog.createSnapshot.bind(realCatalog),
      // MOD14 R2: el IVA de la instalación y de los adicionales sale del catálogo real.
      getItemVatTreatments: realCatalog.getItemVatTreatments.bind(realCatalog),
      getPlanById: async (
        tenantId: string,
        schemaName: string,
        planId: string,
        ctx?: { manager: EntityManager },
      ) =>
        real(planId)
          ? realCatalog.getPlanById(tenantId, schemaName, planId, ctx)
          : syntheticPlan(planId),
      getPlanForExistingContract: async (
        tenantId: string,
        schemaName: string,
        planId: string,
        ctx?: { manager: EntityManager },
      ) =>
        real(planId)
          ? realCatalog.getPlanForExistingContract(tenantId, schemaName, planId, ctx)
          : syntheticPlan(planId),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ContractsController, BillingCyclesController, MediaController],
      providers: [
        ContractsService,
        {
          provide: SubscriberLifecycleService,
          useValue: {
            transitionContract: jest.fn(),
            preview: jest.fn(),
            suspend: jest.fn(),
            reactivate: jest.fn(),
            terminate: jest.fn(),
            cancelSubscriber: jest.fn(),
            listHistory: jest.fn(),
          },
        },
        SubscriberFiscalCompletenessService,
        AuditService,
        // Mismo interceptor global que AppModule: la prueba debe cubrir la ruta de auditoría
        // automática, que es por donde se filtró la PII (S-T7-01).
        { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
        { provide: DataSource, useValue: dataSource },
        { provide: getRepositoryToken(MediaAsset), useValue: dataSource.getRepository(MediaAsset) },
        { provide: STORAGE_PORT, useValue: storagePort },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, fallback?: unknown) =>
              key === 'STORAGE_DRIVER'
                ? 'minio'
                : key === 'PII_ENCRYPTION_KEY'
                  ? integrationCryptoKeyHex
                  : fallback,
            getOrThrow: () => integrationCryptoKeyHex,
          },
        },
        MediaService,
        { provide: CommercialCatalogReadPort, useValue: planPort },
        { provide: IInternetVatResolverPort, useClass: InternetVatResolverAdapter },
        { provide: IPrivacyAuthorizationReadPort, useValue: privacyAuthorizationReadPort },
        {
          provide: EffectivePermissionsService,
          // La suite escribe documentos del titular: el actor necesita el permiso (S-13).
          useValue: {
            getEffectivePermissionsForUser: jest
              .fn()
              .mockResolvedValue([AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ]),
          },
        },
        {
          provide: IPrivacyMarksReadPort,
          useValue: {
            activeMarks: jest.fn().mockResolvedValue({}),
            partyIdsWithActiveMark: jest.fn().mockResolvedValue([]),
          },
        },
        {
          provide: PlatformAuditService,
          useValue: { log: jest.fn().mockResolvedValue(undefined) },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: {
          switchToHttp: () => { getRequest: () => { user?: JwtPayload } };
        }) => {
          context.switchToHttp().getRequest().user = actor;
          return true;
        },
      })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AbacGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      // Como el guard real (ADR-120 H-4): deja en el request los permisos con que decidió, que
      // el interceptor del documento fiscal usa sin releerlos.
      .useValue({
        canActivate: (context: {
          switchToHttp: () => {
            getRequest: () => { effectivePermissions?: readonly AccessPermissionKey[] };
          };
        }) => {
          context.switchToHttp().getRequest().effectivePermissions = [
            AccessPermissionKey.CRM_SUBSCRIBERS_DOCUMENT_READ,
            // SECD3-02: sin `address.read` el id del soporte sale en null.
            AccessPermissionKey.CRM_SUBSCRIBERS_ADDRESS_READ,
          ];
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    if (dataSource?.isInitialized) {
      if (testSchemaName) {
        await dataSource.query(
          'DROP SCHEMA IF EXISTS ' + quoteIdentifier(testSchemaName) + ' CASCADE',
        );
      }
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      if (uploadedMediaAssetIds.length > 0) {
        await dataSource.query('DELETE FROM public.media_assets WHERE id = ANY($1::uuid[])', [
          uploadedMediaAssetIds,
        ]);
      }
      await dataSource.destroy();
    }
  });

  async function uploadEvidence(
    contractId: string,
    file = {
      buffer: integrationPng,
      filename: 'support.png',
      contentType: 'image/png',
    },
  ) {
    return TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .post(`/api/v1/crm/contracts/${contractId}/stratum-evidence`)
        .attach('file', file.buffer, { filename: file.filename, contentType: file.contentType }),
    );
  }

  it('resuelve EXEMPT para estrato 2 con soporte contra PostgreSQL', async () => {
    actor.role = UserRole.SALES;
    const id = await createContract({ usage: ServiceUsage.RESIDENTIAL, stratum: 2 });
    const upload = await uploadEvidence(id);
    expect(upload.status).toBe(201);
    uploadedMediaAssetIds.push(upload.body.data.stratumEvidenceMediaId as string);

    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).post(`/api/v1/crm/contracts/${id}/activate`),
    );
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe(ContractStatus.ACTIVE);
    expect(response.body.data.vatSnapshot).toMatchObject({
      treatment: VatTreatment.EXEMPT,
      legalBasis: VatLegalBasis.ET_481_H,
      ratePercent: 0,
    });
  });

  it('resuelve EXCLUDED para estrato 3 con soporte contra PostgreSQL', async () => {
    const id = await createContract({ usage: ServiceUsage.RESIDENTIAL, stratum: 3 });
    const upload = await uploadEvidence(id);
    expect(upload.status).toBe(201);
    uploadedMediaAssetIds.push(upload.body.data.stratumEvidenceMediaId as string);
    const result = await activate(id);
    expect(result.vatSnapshot).toMatchObject({
      treatment: VatTreatment.EXCLUDED,
      legalBasis: VatLegalBasis.ET_476_7,
      ratePercent: 0,
    });
  });

  it('resuelve STANDARD para estrato 2 sin soporte contra PostgreSQL', async () => {
    const id = await createContract({
      usage: ServiceUsage.RESIDENTIAL,
      stratum: 2,
      support: null,
    });
    const result = await activate(id);
    expect(result.vatSnapshot).toMatchObject({
      treatment: VatTreatment.STANDARD,
      legalBasis: VatLegalBasis.ET_468,
      ratePercent: 19,
    });
  });

  it('falla con 422 si el plan no tiene concepto fiscal', async () => {
    vatConcept = null;
    const id = await createContract({ usage: ServiceUsage.NON_RESIDENTIAL, stratum: null });
    await expect(activate(id)).rejects.toMatchObject({ status: 422 });
    vatConcept = VatConcept.INTERNET_ACCESS;
  });

  it('plan eliminado del catálogo real: el borrador se activa con su precio pactado y un contrato nuevo se rechaza', async () => {
    const emitter = new EventEmitter2();
    const catalog = new CatalogService(dataSource, emitter, {
      countActiveByPlanIds: async (ids) => new Map(ids.map((id) => [id, 0])),
    });
    const prices = new PriceHistoryService(dataSource, emitter);
    const inContext = <T>(fn: () => Promise<T>) => TenantContext.run(tenantContext(), fn);

    const plan = await inContext(() =>
      catalog.create({
        type: CatalogItemType.PLAN,
        name: 'Plan que se elimina',
        vatConcept: VatConcept.INTERNET_ACCESS,
        downloadSpeedMbps: 200,
        uploadSpeedMbps: 100,
        technology: 'FTTH',
      } as never),
    );
    realPlanIds.add(plan.id);
    const price = (basePrice: string) =>
      inContext(() =>
        prices.createPrice(
          plan.id,
          { customerSegment: CustomerSegment.RESIDENTIAL, basePrice, installationFee: '0.00' },
          actor.sub,
        ),
      );
    await price('80000.00');

    // Borrador con la copia del precio pactado (80.000).
    const agreed = { id: plan.id, monthlyPrice: 80000, installationFee: 0 };
    const draftId = await createContract({
      usage: ServiceUsage.RESIDENTIAL,
      stratum: 2,
      planId: plan.id,
      planSnapshot: agreed,
    });

    // El precio vigente cambia y el plan se elimina (deletedAt + isActive = false).
    await price('95000.00');
    await inContext(() => catalog.remove(plan.id));
    const stored = await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT deleted_at, is_active FROM catalog_items WHERE id = $1', [plan.id]),
    );
    expect(stored[0].deleted_at).not.toBeNull();
    expect(stored[0].is_active).toBe(false);

    const result = await activate(draftId);

    expect(result.status).toBe(ContractStatus.ACTIVE);
    expect(result.planSnapshotJson).toEqual(agreed);
    expect(result.vatSnapshot).toMatchObject({
      treatment: VatTreatment.STANDARD,
      legalBasis: VatLegalBasis.ET_468,
      ratePercent: 19,
    });

    // Un contrato nuevo con ese plan se rechaza.
    const { id: subscriberId } = await insertSubscriber();
    await expect(
      inContext(() =>
        app
          .get(ContractsService)
          .create(
            { subscriberId, planId: plan.id, expectedMonthlyPrice: 95000, billingCycleDay: 1 },
            actor.sub,
          ),
      ),
    ).rejects.toMatchObject({ status: 422, response: { code: 'PLAN_UNAVAILABLE' } });
  });

  it('falla con 422 si el contrato no tiene uso', async () => {
    const id = await createContract({ usage: null, stratum: null });
    await expect(activate(id)).rejects.toMatchObject({ status: 422 });
  });

  it('CA-CF-02: no activa un contrato sin ciclo y conserva DRAFT', async () => {
    const id = await createContract({
      usage: ServiceUsage.NON_RESIDENTIAL,
      stratum: null,
      billingCycleDay: null,
    });
    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).post(`/api/v1/crm/contracts/${id}/activate`),
    );
    expect(response.status).toBe(422);
    expect(response.body.code).toBe('BILLING_CYCLE_REQUIRED');
    const rows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT status::text AS status, billing_cycle_day FROM contracts WHERE id = $1', [
        id,
      ]),
    )) as Array<{ status: string; billing_cycle_day: number | null }>;
    expect(rows[0]).toEqual({ status: ContractStatus.DRAFT, billing_cycle_day: null });
  });

  it('D-RER-3: relee bajo pessimistic_write y rechaza uso real invalido aunque la entidad previa sea valida', async () => {
    const id = await createContract({ usage: ServiceUsage.NON_RESIDENTIAL, stratum: null });
    const service = app.get(ContractsService);
    const contract = await TenantContext.run(tenantContext(), () => service.findOne(id));
    const staleContract = Object.assign(new Contract(), contract, {
      updatedAt: new Date(contract.updatedAt.getTime() - 1_000),
    });
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('UPDATE contracts SET service_usage = NULL WHERE id = $1', [id]),
    );
    const findOne = jest.spyOn(service, 'findOne').mockResolvedValueOnce(staleContract);

    try {
      await expect(activate(id)).rejects.toMatchObject({
        status: 422,
      });
    } finally {
      findOne.mockRestore();
    }

    const [persisted] = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        'SELECT status::text AS status, updated_at AS "updatedAt" FROM contracts WHERE id = $1',
        [id],
      ),
    )) as Array<{ status: ContractStatus; updatedAt: Date }>;
    const auditRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT id FROM audit_logs WHERE entity_id = $1 AND entity_type = $2', [
        id,
        'Contract',
      ]),
    )) as Array<{ id: string }>;
    expect(persisted).toEqual({ status: ContractStatus.DRAFT, updatedAt: contract.updatedAt });
    expect(auditRows).toEqual([]);
  });

  it('CA-CF-03: guarda y audita el ciclo al activar en la misma operación', async () => {
    const id = await createContract({
      usage: ServiceUsage.NON_RESIDENTIAL,
      stratum: null,
      billingCycleDay: null,
    });
    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .post(`/api/v1/crm/contracts/${id}/activate`)
        .send({ billingCycleDay: 15 }),
    );
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      status: ContractStatus.ACTIVE,
      billingCycleDay: 15,
    });
    const rows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT billing_cycle_day FROM contracts WHERE id = $1', [id]),
    )) as Array<{ billing_cycle_day: number }>;
    const auditRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        'SELECT old_value, new_value FROM audit_logs WHERE entity_id = $1 AND entity_type = $2',
        [id, 'Contract'],
      ),
    )) as Array<{ old_value: unknown; new_value: unknown }>;
    expect(rows[0]?.billing_cycle_day).toBe(15);
    expect(JSON.stringify(auditRows[0]?.new_value)).toContain('"billingCycleDay":15');
  });

  it('CA-CF-04: rechaza ciclo inexistente o inactivo al activar', async () => {
    const nonexistentId = await createContract({
      usage: ServiceUsage.NON_RESIDENTIAL,
      stratum: null,
      billingCycleDay: null,
    });
    const invalidResponse = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .post(`/api/v1/crm/contracts/${nonexistentId}/activate`)
        .send({ billingCycleDay: 7 }),
    );
    expect(invalidResponse.status).toBe(422);
    expect(invalidResponse.body.code).toBe('BILLING_CYCLE_INVALID');

    const inactiveId = await createContract({
      usage: ServiceUsage.NON_RESIDENTIAL,
      stratum: null,
      billingCycleDay: null,
    });
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('UPDATE crm_billing_cycles SET active = false WHERE cycle_day = $1', [15]),
    );
    const inactiveResponse = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .post(`/api/v1/crm/contracts/${inactiveId}/activate`)
        .send({ billingCycleDay: 15 }),
    );
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('UPDATE crm_billing_cycles SET active = true WHERE cycle_day = $1', [15]),
    );
    expect(inactiveResponse.status).toBe(422);
    expect(inactiveResponse.body.code).toBe('BILLING_CYCLE_INVALID');
  });

  it('D-RER-3: crear con suscriptor inexistente devuelve 404 antes de validar el ciclo', async () => {
    const service = app.get(ContractsService);
    await expect(
      TenantContext.run(tenantContext(), () =>
        service.create(
          {
            subscriberId: randomUUID(),
            planId: 'plan-integration-fixed',
            expectedMonthlyPrice: 90000,
            billingCycleDay: 7,
          },
          actor.sub,
        ),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('valida el catálogo activo al crear, editar y convertir un contrato', async () => {
    const service = app.get(ContractsService);
    const { id: healthySubscriberId } = await insertSubscriber({});
    const invalidCreate = TenantContext.run(tenantContext(), () =>
      service.create(
        {
          subscriberId: healthySubscriberId,
          planId: 'plan-integration-fixed',
          expectedMonthlyPrice: 90000,
          billingCycleDay: 7,
        },
        actor.sub,
      ),
    );
    await expect(invalidCreate).rejects.toMatchObject({
      status: 422,
      response: { code: 'BILLING_CYCLE_INVALID' },
    });

    const id = await createContract({
      usage: ServiceUsage.NON_RESIDENTIAL,
      stratum: null,
    });
    await expect(
      TenantContext.run(tenantContext(), () =>
        service.update(id, { billingCycleDay: 7 }, actor.sub),
      ),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'BILLING_CYCLE_INVALID' },
    });
    const healthyExpedienteId = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(
        `INSERT INTO expediente_records (id, tenant_id, full_name, interested_plan_id, created_by)
        VALUES ($1, $2, 'Expediente sintetico', 'plan-integration-fixed', $3)`,
        [healthyExpedienteId, tenantId, actor.sub],
      );
      await qr.query('UPDATE subscribers SET expediente_id = $2 WHERE id = $1', [
        healthySubscriberId,
        healthyExpedienteId,
      ]);
    });
    await expect(
      TenantContext.run(tenantContext(), () =>
        service.createFromExpediente(healthySubscriberId, { billingCycleDay: 7 }, actor.sub),
      ),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'BILLING_CYCLE_INVALID' },
    });
  });

  it('D-RER-3: convertir desde un suscriptor inexistente responde 404 antes del ciclo inv�lido', async () => {
    await expect(
      TenantContext.run(tenantContext(), () =>
        app
          .get(ContractsService)
          .createFromExpediente(randomUUID(), { billingCycleDay: 7 }, actor.sub),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('GET /crm/billing-cycles devuelve el catálogo activo ordenado', async () => {
    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).get('/api/v1/crm/billing-cycles'),
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        cycleDay: 1,
        cutoffDay: 15,
        active: true,
        nextCutoffDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u),
      },
      {
        cycleDay: 15,
        cutoffDay: 30,
        active: true,
        nextCutoffDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u),
      },
    ]);
  });

  it('CA-CF-07: la agenda pagina por fecha y cuenta activos sin ciclo', async () => {
    const cycleOne = await createContract({
      usage: ServiceUsage.NON_RESIDENTIAL,
      stratum: null,
      status: ContractStatus.ACTIVE,
      billingCycleDay: 1,
    });
    const cycleFifteen = await createContract({
      usage: ServiceUsage.NON_RESIDENTIAL,
      stratum: null,
      status: ContractStatus.ACTIVE,
      billingCycleDay: 15,
    });
    const noCycle = await createContract({
      usage: ServiceUsage.NON_RESIDENTIAL,
      stratum: null,
      status: ContractStatus.ACTIVE,
      billingCycleDay: null,
    });
    const draftWithoutCycle = await createContract({
      usage: ServiceUsage.NON_RESIDENTIAL,
      stratum: null,
      status: ContractStatus.DRAFT,
      billingCycleDay: null,
    });
    const suspendedCycleOne = await createContract({
      usage: ServiceUsage.NON_RESIDENTIAL,
      stratum: null,
      status: ContractStatus.SUSPENDED,
      billingCycleDay: 1,
    });

    const fifteenth = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).get('/api/v1/crm/billing-cycles/cutoff-agenda?date=2026-11-15'),
    );
    const thirtieth = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).get('/api/v1/crm/billing-cycles/cutoff-agenda?date=2026-11-30'),
    );
    const february = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).get('/api/v1/crm/billing-cycles/cutoff-agenda?date=2027-02-28'),
    );
    expect(fifteenth.status).toBe(200);
    expect(fifteenth.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          contractId: cycleOne,
          billingCycleDay: 1,
          cutoffDate: '2026-11-15',
        }),
      ]),
    );
    expect(
      fifteenth.body.items.every((item: { billingCycleDay: number }) => item.billingCycleDay === 1),
    ).toBe(true);
    expect(fifteenth.body.withoutCycleCount).toBe(1);
    expect(
      fifteenth.body.items.some((item: { contractId: string }) => item.contractId === noCycle),
    ).toBe(false);
    expect(
      fifteenth.body.items.some((item: { contractId: string }) =>
        [draftWithoutCycle, suspendedCycleOne, cycleFifteen].includes(item.contractId),
      ),
    ).toBe(false);
    expect(thirtieth.status).toBe(200);
    expect(thirtieth.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          contractId: cycleFifteen,
          billingCycleDay: 15,
          cutoffDate: '2026-11-30',
        }),
      ]),
    );
    expect(
      thirtieth.body.items.every(
        (item: { billingCycleDay: number }) => item.billingCycleDay === 15,
      ),
    ).toBe(true);
    expect(february.status).toBe(200);
    expect(february.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          billingCycleDay: 15,
          cutoffDate: '2027-02-28',
        }),
      ]),
    );
    expect(
      february.body.items.every((item: { billingCycleDay: number }) => item.billingCycleDay === 15),
    ).toBe(true);
  });

  it('falla con 422 si una persona jurídica usa RESIDENTIAL', async () => {
    const id = await createContract({
      usage: ServiceUsage.RESIDENTIAL,
      stratum: 2,
      personType: PersonType.JURIDICA,
    });
    await expect(activate(id)).rejects.toMatchObject({ status: 422 });
  });

  it('PATCH /service-point recalcula el IVA activo y persiste auditoría sin datos personales', async () => {
    const id = await createContract({
      usage: ServiceUsage.RESIDENTIAL,
      stratum: 3,
      status: ContractStatus.ACTIVE,
    });
    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .patch('/api/v1/crm/contracts/' + id + '/service-point')
        .send({
          serviceUsage: ServiceUsage.RESIDENTIAL,
          installationStratum: 2,
        }),
    );

    expect(response.status).toBe(200);
    expect(response.body.data.vatSnapshot).toMatchObject({
      treatment: VatTreatment.STANDARD,
      legalBasis: VatLegalBasis.ET_468,
      ratePercent: 19,
    });

    const auditRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        'SELECT action::text AS action, old_value, new_value ' +
          'FROM audit_logs WHERE entity_id = $1 AND entity_type = $2',
        [id, 'ContractServicePoint'],
      ),
    )) as Array<{ action: string; old_value: unknown; new_value: unknown }>;
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.action).toBe(AuditAction.UPDATE);
    const serialized = JSON.stringify(auditRows[0]);
    expect(serialized).toContain('changedFields');
    expect(serialized).toContain('STANDARD');
    expect(serialized).not.toContain('"installationStratum":2');
    expect(serialized).not.toContain('00000000-0000-4000-8000-000000000');
  });

  it('fase 2 D1/CA-6: el contrato congela installation_fee vigente al crearse y lo expone', async () => {
    const { id: subscriberId } = await insertSubscriber();
    const planId = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(
        `INSERT INTO catalog_items (id, tenant_id, type, name, is_active)
         VALUES ($1, $2, 'PLAN', 'Plan instalación congelada', true)`,
        [planId, tenantId],
      );
      await qr.query(
        `INSERT INTO catalog_price_history
           (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
         VALUES ($1, $2, 'RESIDENTIAL', 90000, 150000, $3), ($1, $2, 'PYME', 90000, 250000, $3)`,
        [planId, tenantId, actor.sub],
      );
    });
    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .post('/api/v1/crm/contracts')
        .send({ subscriberId, planId, expectedMonthlyPrice: 90000, billingCycleDay: 1 }),
    );
    expect(response.status).toBe(201);
    expect(response.body.data.installationFee).toBe(150000);
    const contractId = response.body.data.id as string;

    // Un precio nuevo no cambia el valor congelado del contrato.
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(
        `UPDATE catalog_price_history SET is_current = false, valid_to = now()
          WHERE item_id = $1 AND customer_segment = 'RESIDENTIAL'`,
        [planId],
      );
      await qr.query(
        `INSERT INTO catalog_price_history
           (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
         VALUES ($1, $2, 'RESIDENTIAL', 90000, 175000, $3)`,
        [planId, tenantId, actor.sub],
      );
    });
    const detail = await TenantContext.run(tenantContext(), () =>
      app.get(ContractsService).findOne(contractId),
    );
    expect(detail.installationFee).toBe(150000);
    const [row] = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(`SELECT installation_fee FROM contracts WHERE id = $1`, [contractId]),
    )) as Array<{ installation_fee: string }>;
    expect(row?.installation_fee).toBe('150000.00');

    // Riesgos 297 y 298: tras subir también la tarifa mensual del catálogo, la copia del
    // contrato (que leen el PDF y facturación) conserva lo pactado, y un primer cobro sin
    // `installation_fee` toma la instalación de esa copia, no la del catálogo (175.000).
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(
        `UPDATE catalog_price_history SET is_current = false, valid_to = now()
          WHERE item_id = $1 AND customer_segment = 'RESIDENTIAL' AND is_current`,
        [planId],
      );
      await qr.query(
        `INSERT INTO catalog_price_history
           (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
         VALUES ($1, $2, 'RESIDENTIAL', 95000, 180000, $3)`,
        [planId, tenantId, actor.sub],
      );
      await qr.query(`UPDATE contracts SET installation_fee = NULL WHERE id = $1`, [contractId]);
    });
    const [copy] = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(`SELECT plan_snapshot_json AS copy FROM contracts WHERE id = $1`, [contractId]),
    )) as Array<{ copy: { monthlyPrice: number; installationFee: number } }>;
    expect(copy?.copy).toMatchObject({ monthlyPrice: 90000, installationFee: 150000 });
    const firstCharge = new BillingContractFirstChargeAdapter(
      dataSource,
      {} as never,
      app.get(CommercialCatalogReadPort),
      app.get(AuditService),
      new ConfigService({
        PII_ENCRYPTION_KEY: '56'.repeat(32),
        MFA_ENCRYPTION_KEY: '56'.repeat(32),
        PII_HASH_KEY: '57'.repeat(32),
      }),
    );
    const frozen = await TenantContext.run(tenantContext(), () =>
      firstCharge.freezeInstallationFeeIfMissing(contractId, actor.sub),
    );
    expect(frozen).toEqual({ outcome: 'FROZEN', amount: '150000.00' });

    // El segmento del contrato es el del titular: un titular PYME recibe la instalación PYME.
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(`UPDATE subscribers SET customer_segment = 'PYME' WHERE id = $1`, [subscriberId]),
    );
    const pyme = await TenantContext.run(tenantContext(), () =>
      app.get(ContractsService).create(
        {
          subscriberId,
          planId,
          expectedMonthlyPrice: 90000,
          billingCycleDay: 1,
        },
        actor.sub,
      ),
    );
    expect(pyme.installationFee).toBe(250000);

    // Un identificador heredado ya no se acepta: la copia sale del catálogo.
    await expect(
      TenantContext.run(tenantContext(), () =>
        app.get(ContractsService).create(
          {
            subscriberId,
            planId: 'plan-integration-fixed',
            expectedMonthlyPrice: 90000,
            billingCycleDay: 1,
          },
          actor.sub,
        ),
      ),
    ).rejects.toMatchObject({ status: 422, response: { code: 'PLAN_UNAVAILABLE' } });
  });

  it('MOD14 R2: el contrato congela el IVA de la instalación y de cada adicional del catálogo', async () => {
    const { id: subscriberId } = await insertSubscriber();
    const planId = randomUUID();
    const productId = randomUUID();
    const serviceId = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(
        `INSERT INTO catalog_items (id, tenant_id, type, name, is_active, vat_treatment, vat_legal_basis)
         VALUES ($1, $2, 'PLAN', 'Plan IVA por ítem', true, NULL, NULL),
                ($3, $2, 'PRODUCT', 'Router sintético', true, 'STANDARD', 'ET_468'),
                ($4, $2, 'SERVICE', 'Servicio exento sintético', true, 'EXEMPT', 'ET_476_7')`,
        [planId, tenantId, productId, serviceId],
      );
      await qr.query(
        `INSERT INTO plan_details
           (item_id, download_speed_mbps, upload_speed_mbps, technology,
            installation_vat_treatment, installation_vat_legal_basis)
         VALUES ($1, 300, 100, 'FTTH', 'EXCLUDED', 'ET_476_7')`,
        [planId],
      );
      await qr.query(
        `INSERT INTO catalog_price_history
           (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
         VALUES ($1, $2, 'RESIDENTIAL', 90000, 50000, $3)`,
        [planId, tenantId, actor.sub],
      );
    });

    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .post('/api/v1/crm/contracts')
        .send({
          subscriberId,
          planId,
          expectedMonthlyPrice: 90000,
          billingCycleDay: 1,
          additionalProductIds: [productId],
          additionalServiceIds: [serviceId],
        }),
    );
    expect(response.status).toBe(201);
    const contractId = response.body.data.id as string;
    expect(response.body.data.installationVatSnapshot).toMatchObject({
      treatment: 'EXCLUDED',
      legalBasis: 'ET_476_7',
      ratePercent: 0,
      source: 'CATALOG',
    });
    expect(response.body.data.additionalVatSnapshot).toEqual([
      expect.objectContaining({ itemId: productId, itemType: 'PRODUCT', treatment: 'STANDARD' }),
      expect.objectContaining({
        itemId: serviceId,
        itemType: 'SERVICE',
        treatment: 'EXEMPT',
        ratePercent: 0,
      }),
    ]);

    // El catálogo cambia después: el contrato conserva lo congelado.
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(
        `UPDATE plan_details SET installation_vat_treatment = 'STANDARD',
                installation_vat_legal_basis = 'ET_468' WHERE item_id = $1`,
        [planId],
      );
      await qr.query(
        `UPDATE catalog_items SET vat_treatment = 'STANDARD', vat_legal_basis = 'ET_468'
          WHERE id = $1`,
        [serviceId],
      );
    });

    // Agregar un adicional nuevo congela solo el nuevo; el existente conserva su IVA.
    const secondProduct = randomUUID();
    const updated = await TenantContext.run(tenantContext(), () =>
      app
        .get(ContractsService)
        .update(
          contractId,
          { additionalProductIds: [productId, secondProduct], additionalServiceIds: [serviceId] },
          actor.sub,
        ),
    );
    expect(updated.installationVatSnapshot).toMatchObject({ treatment: 'EXCLUDED' });
    expect(updated.additionalVatSnapshot).toEqual([
      expect.objectContaining({ itemId: productId, source: 'CATALOG' }),
      expect.objectContaining({ itemId: secondProduct, treatment: 'STANDARD', source: 'DEFAULT' }),
      expect.objectContaining({ itemId: serviceId, treatment: 'EXEMPT' }),
    ]);

    const [row] = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        `SELECT installation_vat_snapshot, additional_vat_snapshot FROM contracts WHERE id = $1`,
        [contractId],
      ),
    )) as Array<{
      installation_vat_snapshot: { treatment: string };
      additional_vat_snapshot: Array<{ itemId: string; treatment: string }>;
    }>;
    expect(row?.installation_vat_snapshot.treatment).toBe('EXCLUDED');
    expect(row?.additional_vat_snapshot.map((entry) => entry.treatment)).toEqual([
      'STANDARD',
      'STANDARD',
      'EXEMPT',
    ]);
  });

  it('riesgo 299: la copia sale del catálogo con el segmento del suscriptor y el cliente no la envía', async () => {
    const { id: subscriberId } = await insertSubscriber();
    const planId = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(`UPDATE subscribers SET customer_segment = 'PYME' WHERE id = $1`, [
        subscriberId,
      ]);
      await qr.query(
        `INSERT INTO catalog_items (id, tenant_id, type, name, is_active)
         VALUES ($1, $2, 'PLAN', 'Plan segmentado sintético', true)`,
        [planId, tenantId],
      );
      await qr.query(
        `INSERT INTO catalog_price_history
           (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
         VALUES ($1, $2, 'RESIDENTIAL', 90000, 0, $3), ($1, $2, 'PYME', 150000, 0, $3)`,
        [planId, tenantId, actor.sub],
      );
    });
    const post = (body: Record<string, unknown>) =>
      TenantContext.run(tenantContext(), () =>
        request(app.getHttpServer())
          .post('/api/v1/crm/contracts')
          .send({ subscriberId, planId, billingCycleDay: 1, ...body }),
      );

    // La tarifa residencial que mostró el portal no vale para un suscriptor PYME.
    const stale = await post({ expectedMonthlyPrice: 90000 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('PLAN_PRICE_CHANGED');
    // El cliente no puede fijar la copia: el arnés usa la config global (forbidNonWhitelisted).
    const forged = await post({
      expectedMonthlyPrice: 150000,
      planSnapshotJson: { monthlyPrice: 1 },
    });
    expect(forged.status).toBe(400);
    // M-1: el segmento no se elige, ni siquiera el del propio suscriptor.
    const withSegment = await post({ expectedMonthlyPrice: 90000, customerSegment: 'RESIDENTIAL' });
    expect(withSegment.status).toBe(400);

    const created = await post({ expectedMonthlyPrice: 150000 });
    expect(created.status).toBe(201);
    expect(created.body.data.customerSegment).toBe('PYME');
    // El PATCH tampoco acepta la copia del plan.
    const forgedPatch = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .patch(`/api/v1/crm/contracts/${created.body.data.id}`)
        .send({ planSnapshotJson: { monthlyPrice: 1 } }),
    );
    expect(forgedPatch.status).toBe(400);
    const segmentPatch = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .patch(`/api/v1/crm/contracts/${created.body.data.id}`)
        .send({ customerSegment: 'RESIDENTIAL' }),
    );
    expect(segmentPatch.status).toBe(400);
    // Con la conversión implícita global, el precio como texto numérico se acepta.
    const asString = await post({ expectedMonthlyPrice: '150000' });
    expect(asString.status).toBe(201);
    expect(created.body.data.planSnapshotJson).toMatchObject({ monthlyPrice: 150000 });
    const [row] = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(`SELECT plan_snapshot_json->>'monthlyPrice' AS price FROM contracts WHERE id = $1`, [
        created.body.data.id,
      ]),
    )) as Array<{ price: string }>;
    expect(row?.price).toBe('150000');
  });

  it('H5: un plan de precio 0 se da de alta, la copia queda con 0 y facturación lo cobra a $0', async () => {
    const { id: subscriberId } = await insertSubscriber();
    const planId = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(
        `INSERT INTO catalog_items (id, tenant_id, type, name, is_active)
         VALUES ($1, $2, 'PLAN', 'Plan cortesía sintético', true)`,
        [planId, tenantId],
      );
      await qr.query(
        `INSERT INTO catalog_price_history
           (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
         VALUES ($1, $2, 'RESIDENTIAL', 0, 0, $3)`,
        [planId, tenantId, actor.sub],
      );
    });

    const created = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .post('/api/v1/crm/contracts')
        .send({ subscriberId, planId, billingCycleDay: 1, expectedMonthlyPrice: 0 }),
    );
    expect(created.status).toBe(201);
    // Misma expresión con la que el adaptador de facturación lee el precio de la copia.
    const [row] = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        `SELECT COALESCE(plan_snapshot_json->>'monthlyPrice', plan_snapshot_json->>'basePrice') AS price
           FROM contracts WHERE id = $1`,
        [created.body.data.id],
      ),
    )) as Array<{ price: string }>;
    expect(row?.price).toBe('0');
    expect(isBillablePriceText(row?.price)).toBe(true);
  });

  it('riesgo 299: plan-price devuelve la tarifa que el alta acepta como expectedMonthlyPrice', async () => {
    const { id: subscriberId } = await insertSubscriber();
    const planId = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(`UPDATE subscribers SET customer_segment = 'PYME' WHERE id = $1`, [
        subscriberId,
      ]);
      await qr.query(
        `INSERT INTO catalog_items (id, tenant_id, type, name, is_active)
         VALUES ($1, $2, 'PLAN', 'Plan tarifa sintético', true)`,
        [planId, tenantId],
      );
      await qr.query(
        `INSERT INTO catalog_price_history
           (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
         VALUES ($1, $2, 'RESIDENTIAL', 90000, 0, $3), ($1, $2, 'PYME', 150000, 0, $3)`,
        [planId, tenantId, actor.sub],
      );
    });
    const quote = (query: string, id = subscriberId) =>
      TenantContext.run(tenantContext(), () =>
        request(app.getHttpServer()).get(
          `/api/v1/crm/subscribers/${id}/contracts/plan-price?${query}`,
        ),
      );

    const bySubscriber = await quote(`planId=${planId}`);
    expect(bySubscriber.status).toBe(200);
    expect(bySubscriber.body.data).toEqual({
      planId,
      customerSegment: 'PYME',
      monthlyPrice: 150000,
    });
    // M-1: el segmento no se puede pedir en la consulta.
    expect((await quote(`planId=${planId}&customerSegment=RESIDENTIAL`)).status).toBe(400);
    // Lo cotizado es exactamente lo que el alta acepta.
    const created = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).post('/api/v1/crm/contracts').send({
        subscriberId,
        planId,
        billingCycleDay: 1,
        expectedMonthlyPrice: bySubscriber.body.data.monthlyPrice,
      }),
    );
    expect(created.status).toBe(201);

    expect((await quote(`planId=${planId}`, randomUUID())).status).toBe(404);
    // Un identificador heredado no UUID no está en el catálogo.
    const unavailable = await quote('planId=plan-heredado');
    expect(unavailable.status).toBe(422);
    expect(unavailable.body.code).toBe('PLAN_UNAVAILABLE');
  });

  it('riesgo 299: plan-price del cambio devuelve la tarifa que changePlan acepta, con el segmento del suscriptor', async () => {
    const { id: subscriberId } = await insertSubscriber();
    const planA = randomUUID();
    const planB = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(`UPDATE subscribers SET customer_segment = 'PYME' WHERE id = $1`, [
        subscriberId,
      ]);
      for (const [id, name, residential, pyme] of [
        [planA, 'Plan cambio A', 90000, 150000],
        [planB, 'Plan cambio B', 110000, 200000],
      ] as const) {
        await qr.query(
          `INSERT INTO catalog_items (id, tenant_id, type, name, is_active)
           VALUES ($1, $2, 'PLAN', $3, true)`,
          [id, tenantId, name],
        );
        await qr.query(
          `INSERT INTO catalog_price_history
             (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
           VALUES ($1, $2, 'RESIDENTIAL', $3, 0, $5), ($1, $2, 'PYME', $4, 0, $5)`,
          [id, tenantId, residential, pyme, actor.sub],
        );
      }
    });
    const created = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .post('/api/v1/crm/contracts')
        .send({ subscriberId, planId: planA, billingCycleDay: 1, expectedMonthlyPrice: 150000 }),
    );
    expect(created.status).toBe(201);
    const contractId = created.body.data.id as string;
    const quote = (id: string, planId: string) =>
      TenantContext.run(tenantContext(), () =>
        request(app.getHttpServer()).get(`/api/v1/crm/contracts/${id}/plan-price?planId=${planId}`),
      );
    const changePlan = async (planId: string, expectedMonthlyPrice: number) => {
      const [row] = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.query(`SELECT updated_at FROM contracts WHERE id = $1`, [contractId]),
      )) as { updated_at: Date }[];
      return TenantContext.run(tenantContext(), () =>
        request(app.getHttpServer()).post(`/api/v1/crm/contracts/${contractId}/plan-change`).send({
          planId,
          expectedUpdatedAt: row?.updated_at.toISOString(),
          expectedMonthlyPrice,
        }),
      );
    };

    const bySubscriber = await quote(contractId, planB);
    expect(bySubscriber.status).toBe(200);
    expect(bySubscriber.body.data).toEqual({
      planId: planB,
      customerSegment: 'PYME',
      monthlyPrice: 200000,
    });
    expect((await changePlan(planB, 199999)).status).toBe(409);
    const accepted = await changePlan(planB, bySubscriber.body.data.monthlyPrice);
    expect(accepted.status).toBe(200);

    // Un segmento del contrato desfasado no cuenta: manda el del suscriptor, y el cambio lo corrige.
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(`UPDATE contracts SET customer_segment = 'RESIDENTIAL' WHERE id = $1`, [contractId]),
    );
    const byContract = await quote(contractId, planA);
    expect(byContract.body.data).toEqual({
      planId: planA,
      customerSegment: 'PYME',
      monthlyPrice: 150000,
    });
    expect((await changePlan(planA, byContract.body.data.monthlyPrice)).status).toBe(200);
    const [synced] = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(`SELECT customer_segment FROM contracts WHERE id = $1`, [contractId]),
    )) as Array<{ customer_segment: string }>;
    expect(synced?.customer_segment).toBe('PYME');

    expect((await quote(randomUUID(), planA)).status).toBe(404);
    // Un plan que no es UUID responde PLAN_UNAVAILABLE solo con el adaptador real de getPlanById
    // (22P02); el arnés lo sustituye, así que aquí solo se prueba el plan sin tarifa.
    const noPrice = await quote(contractId, randomUUID());
    expect(noPrice.status).toBe(422);
    expect(noPrice.body.code).toBe('PLAN_PRICE_REQUIRED');
  });

  it('riesgo 299: plan-price del cambio responde 404 igual para un contrato de otro tenant y uno inexistente', async () => {
    const otherTenantId = randomUUID();
    const otherSchema = ephemeralSchemaName('tenant_iva_other_');
    const otherSubscriberId = randomUUID();
    const otherContractId = randomUUID();
    const { id: ownSubscriberId } = await insertSubscriber();
    const ownPlanId = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(
        `INSERT INTO catalog_items (id, tenant_id, type, name, is_active)
         VALUES ($1, $2, 'PLAN', 'Plan propio cambio aislamiento', true)`,
        [ownPlanId, tenantId],
      );
      await qr.query(
        `INSERT INTO catalog_price_history
           (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
         VALUES ($1, $2, 'RESIDENTIAL', 90000, 0, $3)`,
        [ownPlanId, tenantId, actor.sub],
      );
    });
    const created = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).post('/api/v1/crm/contracts').send({
        subscriberId: ownSubscriberId,
        planId: ownPlanId,
        billingCycleDay: 1,
        expectedMonthlyPrice: 90000,
      }),
    );
    expect(created.status).toBe(201);
    const quote = (id: string) =>
      TenantContext.run(tenantContext(), () =>
        request(app.getHttpServer()).get(
          `/api/v1/crm/contracts/${id}/plan-price?planId=${ownPlanId}`,
        ),
      );

    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Otro tenant sintético', $2, $3, 'ACTIVE', 'otro-tenant@example.invalid')`,
      [otherTenantId, `otro-${otherTenantId.slice(0, 8)}`, otherSchema],
    );
    await dataSource.query('CREATE SCHEMA ' + quoteIdentifier(otherSchema));
    try {
      const otherDataSource = createTenantDataSource(dataSource, otherSchema, 'otro-tenant');
      await otherDataSource.initialize();
      try {
        await applyTenantMigrationsInOrder(otherDataSource);
      } finally {
        await otherDataSource.destroy();
      }
      await runInTenantSchema(dataSource, otherSchema, async (qr) => {
        await qr.query(
          [
            'INSERT INTO subscribers (',
            'id, tenant_id, party_id, person_type, customer_segment,',
            'document_type, document_number_encrypted, first_name, last_name, stratum,',
            'nit, business_name, email_encrypted, phone_encrypted,',
            'vat_treatment, tax_regime, vat_responsibility, rut_responsibilities, address, created_by',
            ') VALUES (',
            "$1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', 'cifrado-x', 'Fixture', 'Otro', 2,",
            "'900000001-x', 'Otro SAS', 'cifrado-x', 'cifrado-x', 'STANDARD', 'SIMPLIFIED',",
            "'RESPONSABLE', ARRAY['O-13']::text[], 'Dirección sintética de fixture', $4",
            ')',
          ].join('\n'),
          [otherSubscriberId, otherTenantId, randomUUID(), actor.sub],
        );
        await qr.manager.save(
          Contract,
          Object.assign(new Contract(), {
            id: otherContractId,
            tenantId: otherTenantId,
            subscriberId: otherSubscriberId,
            planId: 'plan-otro',
            planSnapshotJson: { name: 'Plan otro', monthlyPrice: 1 },
            status: ContractStatus.DRAFT,
            billingCycleDay: 1,
            additionalProductIds: [],
            additionalServiceIds: [],
          }),
        );
      });

      const missing = await quote(randomUUID());
      expect(missing.status).toBe(404);
      const foreign = await quote(otherContractId);
      expect(foreign.status).toBe(404);
      // El mensaje del guard nombra el id consultado; salvo ese id, es el mismo.
      const withoutId = (body: { message: string }, id: string) => body.message.replace(id, '<id>');
      expect(withoutId(foreign.body, otherContractId)).toBe(
        withoutId(missing.body, missing.request.url.match(/contracts\/([^/]+)\//u)?.[1] ?? ''),
      );
      // Control: el contrato propio con el mismo plan responde 200.
      expect((await quote(created.body.data.id as string)).status).toBe(200);
    } finally {
      await dataSource.query('DROP SCHEMA IF EXISTS ' + quoteIdentifier(otherSchema) + ' CASCADE');
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [otherTenantId]);
    }
  });

  it('riesgo 299 (sec-eng B-1): plan-price y alta no ven suscriptores ni planes de otro tenant', async () => {
    const otherTenantId = randomUUID();
    const otherSchema = ephemeralSchemaName('tenant_iva_other_');
    const otherSubscriberId = randomUUID();
    const otherPlanId = randomUUID();
    const quote = (subscriberId: string, planId: string) =>
      TenantContext.run(tenantContext(), () =>
        request(app.getHttpServer()).get(
          `/api/v1/crm/subscribers/${subscriberId}/contracts/plan-price?planId=${planId}`,
        ),
      );
    const createFor = (subscriberId: string, planId: string) =>
      TenantContext.run(tenantContext(), () =>
        request(app.getHttpServer())
          .post('/api/v1/crm/contracts')
          .send({ subscriberId, planId, billingCycleDay: 1, expectedMonthlyPrice: 90000 }),
      );

    // Plan propio válido: aísla que el 404 sale del suscriptor y no del plan.
    const { id: ownSubscriberId } = await insertSubscriber();
    const ownPlanId = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(
        `INSERT INTO catalog_items (id, tenant_id, type, name, is_active)
         VALUES ($1, $2, 'PLAN', 'Plan propio aislamiento', true)`,
        [ownPlanId, tenantId],
      );
      await qr.query(
        `INSERT INTO catalog_price_history
           (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
         VALUES ($1, $2, 'RESIDENTIAL', 90000, 0, $3)`,
        [ownPlanId, tenantId, actor.sub],
      );
    });

    // Otro tenant = otro schema: suscriptor y plan viven solo allí.
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'Otro tenant sintético', $2, $3, 'ACTIVE', 'otro-tenant@example.invalid')`,
      [otherTenantId, `otro-${otherTenantId.slice(0, 8)}`, otherSchema],
    );
    await dataSource.query('CREATE SCHEMA ' + quoteIdentifier(otherSchema));
    try {
      const otherDataSource = createTenantDataSource(dataSource, otherSchema, 'otro-tenant');
      await otherDataSource.initialize();
      try {
        await applyTenantMigrationsInOrder(otherDataSource);
      } finally {
        await otherDataSource.destroy();
      }
      await runInTenantSchema(dataSource, otherSchema, async (qr) => {
        await qr.query(
          [
            'INSERT INTO subscribers (',
            'id, tenant_id, party_id, person_type, customer_segment,',
            'document_type, document_number_encrypted, first_name, last_name, stratum,',
            'nit, business_name, email_encrypted, phone_encrypted,',
            'vat_treatment, tax_regime, vat_responsibility, rut_responsibilities, address, created_by',
            ') VALUES (',
            "$1, $2, $3, 'NATURAL', 'RESIDENTIAL', 'CC', 'cifrado-x', 'Fixture', 'Otro', 2,",
            "'900000001-x', 'Otro SAS', 'cifrado-x', 'cifrado-x', 'STANDARD', 'SIMPLIFIED',",
            "'RESPONSABLE', ARRAY['O-13']::text[], 'Dirección sintética de fixture', $4",
            ')',
          ].join('\n'),
          [otherSubscriberId, otherTenantId, randomUUID(), actor.sub],
        );
        await qr.query(
          `INSERT INTO catalog_items (id, tenant_id, type, name, is_active)
           VALUES ($1, $2, 'PLAN', 'Plan de otro tenant', true)`,
          [otherPlanId, otherTenantId],
        );
        await qr.query(
          `INSERT INTO catalog_price_history
             (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
           VALUES ($1, $2, 'RESIDENTIAL', 90000, 0, $3)`,
          [otherPlanId, otherTenantId, actor.sub],
        );
      });

      // Suscriptor de otro tenant: mismo 404 que uno inexistente.
      const missing = await quote(randomUUID(), ownPlanId);
      expect(missing.status).toBe(404);
      const foreign = await quote(otherSubscriberId, ownPlanId);
      expect(foreign.status).toBe(404);
      expect(foreign.body.message).toBe(missing.body.message);

      // Alta con suscriptor de otro tenant: también 404 y no crea contrato.
      const foreignCreate = await createFor(otherSubscriberId, ownPlanId);
      expect(foreignCreate.status).toBe(404);

      // Plan de otro tenant con suscriptor propio: indistinguible de un UUID inexistente
      // (el catálogo del tenant no lo ve; hoy responde 422 PLAN_PRICE_REQUIRED, no PLAN_UNAVAILABLE).
      const missingPlan = await quote(ownSubscriberId, randomUUID());
      expect(missingPlan.status).toBe(422);
      const foreignPlan = await quote(ownSubscriberId, otherPlanId);
      expect(foreignPlan.status).toBe(422);
      expect(foreignPlan.body.code).toBe(missingPlan.body.code);
      const foreignPlanCreate = await createFor(ownSubscriberId, otherPlanId);
      expect(foreignPlanCreate.status).toBe(422);
      expect(foreignPlanCreate.body.code).toBe(missingPlan.body.code);

      const contracts = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.query(`SELECT id FROM contracts WHERE subscriber_id = ANY($1::uuid[])`, [
          [otherSubscriberId, ownSubscriberId],
        ]),
      )) as unknown[];
      expect(contracts).toHaveLength(0);

      // Control: con lo propio la misma cotización responde 200.
      const own = await quote(ownSubscriberId, ownPlanId);
      expect(own.status).toBe(200);
    } finally {
      await dataSource.query('DROP SCHEMA IF EXISTS ' + quoteIdentifier(otherSchema) + ' CASCADE');
      await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [otherTenantId]);
    }
  });

  it('audita crear, activar y /service-point sin persistir nombre ni documento fiscales', async () => {
    const { id: subscriberId } = await insertSubscriber();
    const planId = randomUUID();
    await runInTenantSchema(dataSource, testSchemaName, async (qr) => {
      await qr.query(
        `INSERT INTO catalog_items (id, tenant_id, type, name, is_active)
         VALUES ($1, $2, 'PLAN', 'Plan auditoría sintético', true)`,
        [planId, tenantId],
      );
      await qr.query(
        `INSERT INTO catalog_price_history
           (item_id, tenant_id, customer_segment, base_price, installation_fee, created_by)
         VALUES ($1, $2, 'RESIDENTIAL', 90000, 0, $3)`,
        [planId, tenantId, actor.sub],
      );
    });

    const fiscalNameMarker = 'synthetic-fiscal-name';
    const fiscalDocumentMarker = 'synthetic-fiscal-created';
    const createResponse = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).post('/api/v1/crm/contracts').send({
        subscriberId,
        planId,
        expectedMonthlyPrice: 90000,
        billingCycleDay: 1,
        serviceUsage: ServiceUsage.RESIDENTIAL,
        installationStratum: 2,
        fiscalName: fiscalNameMarker,
        fiscalDocument: fiscalDocumentMarker,
      }),
    );
    expect(createResponse.status).toBe(201);
    expect(createResponse.body.data.fiscalDocument).toBe(fiscalDocumentMarker);
    const contractId = createResponse.body.data.id as string;

    const createdFiscalRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        `SELECT fiscal_document, fiscal_document_encrypted, fiscal_document_hmac
           FROM contracts WHERE id = $1`,
        [contractId],
      ),
    )) as Array<{
      fiscal_document: string | null;
      fiscal_document_encrypted: string;
      fiscal_document_hmac: string;
    }>;
    expect(createdFiscalRows[0]?.fiscal_document).toBeNull();
    expect(
      decryptAes256Gcm(
        createdFiscalRows[0]!.fiscal_document_encrypted,
        Buffer.from(integrationCryptoKeyHex, 'hex'),
      ),
    ).toBe(fiscalDocumentMarker);
    expect(createdFiscalRows[0]?.fiscal_document_hmac).toBe(
      hmacPiiValue(
        normalizeDocumentNumber(DocumentTypeParty.OTHER, fiscalDocumentMarker),
        Buffer.from(integrationCryptoKeyHex, 'hex'),
      ),
    );

    const updatedFiscalDocumentMarker = 'synthetic-fiscal-updated';
    const updateResponse = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .patch(`/api/v1/crm/contracts/${contractId}`)
        .send({ fiscalDocument: updatedFiscalDocumentMarker }),
    );
    expect(updateResponse.status).toBe(200);
    expect(updateResponse.body.data.fiscalDocument).toBe(updatedFiscalDocumentMarker);
    const updatedFiscalRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        `SELECT fiscal_document, fiscal_document_encrypted, fiscal_document_hmac
           FROM contracts WHERE id = $1`,
        [contractId],
      ),
    )) as Array<{
      fiscal_document: string | null;
      fiscal_document_encrypted: string;
      fiscal_document_hmac: string;
    }>;
    expect(updatedFiscalRows[0]?.fiscal_document).toBeNull();
    expect(
      decryptAes256Gcm(
        updatedFiscalRows[0]!.fiscal_document_encrypted,
        Buffer.from(integrationCryptoKeyHex, 'hex'),
      ),
    ).toBe(updatedFiscalDocumentMarker);
    expect(updatedFiscalRows[0]?.fiscal_document_hmac).toBe(
      hmacPiiValue(
        normalizeDocumentNumber(DocumentTypeParty.OTHER, updatedFiscalDocumentMarker),
        Buffer.from(integrationCryptoKeyHex, 'hex'),
      ),
    );

    const activateResponse = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).post(`/api/v1/crm/contracts/${contractId}/activate`),
    );
    expect(activateResponse.status).toBe(200);

    const servicePointResponse = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .patch(`/api/v1/crm/contracts/${contractId}/service-point`)
        .send({ installationStratum: 3 }),
    );
    expect(servicePointResponse.status).toBe(200);

    // Se leen todas las filas del schema, no solo las del contrato: así la aserción cubre
    // cualquier fila nueva de otra entidad que el interceptor pudiera haber escrito.
    const auditRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        'SELECT action::text AS action, entity_type, entity_id, old_value, new_value ' +
          'FROM audit_logs ORDER BY created_at ASC',
      ),
    )) as Array<{
      action: string;
      entity_type: string;
      entity_id: string;
      old_value: unknown;
      new_value: unknown;
    }>;

    // Una fila por cada alta, edición, activación y cambio del punto de servicio.
    const contractRows = auditRows.filter((row) => row.entity_id === contractId);
    expect(contractRows.map((row) => row.entity_type)).toEqual([
      'Contract',
      'Contract',
      'Contract',
      'ContractServicePoint',
    ]);
    const serialized = JSON.stringify(auditRows);
    expect(serialized).not.toContain(fiscalNameMarker);
    expect(serialized).not.toContain(fiscalDocumentMarker);
    expect(serialized).not.toContain('installationNotes');
  });

  it('SALES carga un PDF válido para estrato 2 y activa con EXEMPT', async () => {
    actor.role = UserRole.SALES;
    const id = await createContract({ usage: ServiceUsage.RESIDENTIAL, stratum: 2 });

    const upload = await uploadEvidence(id, {
      buffer: integrationPdf,
      filename: 'support.pdf',
      contentType: 'application/pdf',
    });
    expect(upload.status).toBe(201);
    const mediaId = upload.body.data.stratumEvidenceMediaId as string;
    expect(mediaId).toMatch(/^[0-9a-f-]{36}$/i);
    uploadedMediaAssetIds.push(mediaId);

    const asset = await dataSource.getRepository(MediaAsset).findOneByOrFail({ id: mediaId });
    expect(asset.usage).toBe(MediaUsage.STRATUM_EVIDENCE);
    expect(asset.mimeType).toBe('application/pdf');

    const activated = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).post(`/api/v1/crm/contracts/${id}/activate`),
    );
    expect(activated.status).toBe(200);
    expect(activated.body.data.vatSnapshot).toMatchObject({
      treatment: VatTreatment.EXEMPT,
      legalBasis: VatLegalBasis.ET_481_H,
      ratePercent: 0,
    });
  });

  it('rechaza un PDF cuyos bytes reales no coinciden con application/pdf con 422', async () => {
    const id = await createContract({ usage: ServiceUsage.RESIDENTIAL, stratum: 2 });
    const response = await uploadEvidence(id, {
      buffer: Buffer.from('not a PDF document'),
      filename: 'support.pdf',
      contentType: 'application/pdf',
    });

    expect(response.status).toBe(422);
    expect(response.body.code).toBe('STRATUM_EVIDENCE_TYPE_NOT_ALLOWED');
  });

  it('rechaza stratum_evidence en el endpoint genérico de carga con 400', async () => {
    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .post('/api/v1/media/upload')
        .field('usage', 'stratum_evidence')
        .attach('file', integrationPdf, {
          filename: 'support.pdf',
          contentType: 'application/pdf',
        }),
    );

    expect(response.status).toBe(400);
    expect(response.body.message).toEqual(
      expect.arrayContaining([expect.stringContaining('usage')]),
    );
    expect(response.body.message.join(' ')).not.toContain('stratum_evidence');
  });

  it('responde 404 en signed-url genérico para un soporte de contrato', async () => {
    actor.role = UserRole.SALES;
    const id = await createContract({ usage: ServiceUsage.RESIDENTIAL, stratum: 2 });
    const upload = await uploadEvidence(id, {
      buffer: integrationPdf,
      filename: 'support.pdf',
      contentType: 'application/pdf',
    });
    expect(upload.status).toBe(201);
    const mediaId = upload.body.data.stratumEvidenceMediaId as string;
    uploadedMediaAssetIds.push(mediaId);

    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).get(`/api/v1/media/${mediaId}/signed-url`),
    );

    expect(response.status).toBe(404);
  });

  it('un asset heredado con uso GENERAL recalcula el IVA como STANDARD', async () => {
    const asset = await app.get(MediaService).upload(
      testSchemaName,
      { usage: MediaUsage.GENERAL },
      {
        fieldname: 'file',
        originalname: 'legacy.png',
        encoding: '7bit',
        mimetype: 'image/png',
        buffer: integrationPng,
        size: integrationPng.length,
        stream: null as unknown as NodeJS.ReadableStream,
        destination: '',
        filename: '',
        path: '',
      } as Express.Multer.File,
      actor.sub,
    );
    uploadedMediaAssetIds.push(asset.id);
    const id = await createContract({
      usage: ServiceUsage.RESIDENTIAL,
      stratum: 2,
      support: asset.id,
    });

    const result = await activate(id);

    expect(result.vatSnapshot).toMatchObject({
      treatment: VatTreatment.STANDARD,
      legalBasis: VatLegalBasis.ET_468,
      ratePercent: 19,
    });
  });

  it('rechaza que dos contratos apunten al mismo asset de soporte', async () => {
    actor.role = UserRole.SALES;
    const firstContractId = await createContract({
      usage: ServiceUsage.RESIDENTIAL,
      stratum: 2,
    });
    const upload = await uploadEvidence(firstContractId, {
      buffer: integrationPdf,
      filename: 'support.pdf',
      contentType: 'application/pdf',
    });
    expect(upload.status).toBe(201);
    const mediaId = upload.body.data.stratumEvidenceMediaId as string;
    uploadedMediaAssetIds.push(mediaId);

    await expect(
      createContract({ usage: ServiceUsage.RESIDENTIAL, stratum: 2, support: mediaId }),
    ).rejects.toMatchObject({ driverError: { code: '23505' } });
  });

  it('rechaza con 400 stratumEvidenceMediaId en todos los cuerpos de contrato', async () => {
    const targets = [
      { method: 'POST', path: '/api/v1/crm/contracts' },
      {
        method: 'POST',
        path: `/api/v1/crm/subscribers/${randomUUID()}/contracts`,
      },
      {
        method: 'POST',
        path: `/api/v1/crm/subscribers/${randomUUID()}/contracts/from-expediente`,
      },
      { method: 'PATCH', path: `/api/v1/crm/contracts/${randomUUID()}` },
      { method: 'PATCH', path: `/api/v1/crm/contracts/${randomUUID()}/service-point` },
    ] as const;

    for (const target of targets) {
      const response = await TenantContext.run(tenantContext(), () => {
        const httpRequest = request(app.getHttpServer());
        return target.method === 'POST'
          ? httpRequest.post(target.path).send({ stratumEvidenceMediaId: randomUUID() })
          : httpRequest.patch(target.path).send({ stratumEvidenceMediaId: randomUUID() });
      });
      expect(response.status).toBe(400);
      expect(response.body.code).toBe('STRATUM_EVIDENCE_SERVER_MANAGED');
    }
  });

  it('rechaza cargar soporte en un punto no residencial con 422', async () => {
    const id = await createContract({ usage: ServiceUsage.NON_RESIDENTIAL, stratum: null });
    const response = await uploadEvidence(id);
    expect(response.status).toBe(422);
    expect(response.body.code).toBe('STRATUM_EVIDENCE_NOT_APPLICABLE');
  });

  it('no entrega URL firmada si el contrato no tiene el asset solicitado', async () => {
    actor.role = UserRole.SALES;
    const ownerContractId = await createContract({ usage: ServiceUsage.RESIDENTIAL, stratum: 2 });
    const upload = await uploadEvidence(ownerContractId);
    expect(upload.status).toBe(201);
    const foreignMediaId = upload.body.data.stratumEvidenceMediaId as string;
    uploadedMediaAssetIds.push(foreignMediaId);

    const signed = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).get(
        `/api/v1/crm/contracts/${ownerContractId}/stratum-evidence/signed-url`,
      ),
    );
    expect(signed.status).toBe(200);
    expect(signed.body.data.signedUrl).toBe('https://media.test/signed-support');
    const expiresAt = new Date(signed.body.data.expiresAt).getTime();
    expect(expiresAt).toBeGreaterThan(Date.now());
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(300_000);

    const accessAudit = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        'SELECT action::text AS action, entity_type, new_value FROM audit_logs ' +
          'WHERE entity_id = $1 AND entity_type = $2',
        [ownerContractId, 'STRATUM_EVIDENCE_ACCESS'],
      ),
    )) as Array<{ action: string; entity_type: string; new_value: unknown }>;
    expect(accessAudit).toHaveLength(1);
    expect(accessAudit[0]).toMatchObject({
      action: AuditAction.RECORD_ACCESS,
      entity_type: 'STRATUM_EVIDENCE_ACCESS',
    });
    expect(JSON.stringify(accessAudit[0]?.new_value)).not.toContain('https://');

    const otherContractId = await createContract({ usage: ServiceUsage.RESIDENTIAL, stratum: 2 });
    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer())
        .get(`/api/v1/crm/contracts/${otherContractId}/stratum-evidence/signed-url`)
        .query({ mediaId: foreignMediaId }),
    );
    expect(response.status).toBe(404);
  });

  it('DELETE en contrato activo elimina el soporte, recalcula STANDARD y audita', async () => {
    actor.role = UserRole.SALES;
    const id = await createContract({ usage: ServiceUsage.RESIDENTIAL, stratum: 2 });
    const upload = await uploadEvidence(id);
    expect(upload.status).toBe(201);
    const mediaId = upload.body.data.stratumEvidenceMediaId as string;
    uploadedMediaAssetIds.push(mediaId);

    const activated = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).post(`/api/v1/crm/contracts/${id}/activate`),
    );
    expect(activated.body.data.vatSnapshot.treatment).toBe(VatTreatment.EXEMPT);

    const response = await TenantContext.run(tenantContext(), () =>
      request(app.getHttpServer()).delete(`/api/v1/crm/contracts/${id}/stratum-evidence`),
    );
    expect(response.status).toBe(200);
    expect(response.body.data.stratumEvidenceMediaId).toBeNull();
    expect(response.body.data.vatSnapshot).toMatchObject({
      treatment: VatTreatment.STANDARD,
      legalBasis: VatLegalBasis.ET_468,
      ratePercent: 19,
    });

    const asset = await dataSource.getRepository(MediaAsset).findOneByOrFail({ id: mediaId });
    expect(asset.deletedAt).toBeInstanceOf(Date);
    const auditRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        'SELECT action::text AS action, entity_type, new_value FROM audit_logs ' +
          'WHERE entity_id = $1 AND entity_type = $2',
        [id, 'ContractServicePoint'],
      ),
    )) as Array<{ action: string; entity_type: string; new_value: unknown }>;
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      action: AuditAction.UPDATE,
      entity_type: 'ContractServicePoint',
    });
    expect(JSON.stringify(auditRows[0]?.new_value)).toContain('STANDARD');
    expect(JSON.stringify(auditRows[0]?.new_value)).not.toContain(mediaId);
  });

  it('contrato heredado con id de asset inexistente activa con STANDARD', async () => {
    const id = await createContract({
      usage: ServiceUsage.RESIDENTIAL,
      stratum: 2,
      support: randomUUID(),
    });
    const response = await activate(id);
    expect(response.vatSnapshot).toMatchObject({
      treatment: VatTreatment.STANDARD,
      legalBasis: VatLegalBasis.ET_468,
      ratePercent: 19,
    });
  });
});
