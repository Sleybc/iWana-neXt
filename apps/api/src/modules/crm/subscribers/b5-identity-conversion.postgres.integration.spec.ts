import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource } from 'typeorm';
import { AuditLog, dataSourceOptions, runInTenantSchema, TenantContext } from '@iwana/db';
import {
  applyTenantMigrationsInOrder,
  createTenantDataSource,
} from '../../../../../../packages/database/src/migrations/tenant/runner';
import {
  CustomerSegment,
  DocumentType,
  DocumentTypeParty,
  ExpedienteStatus,
  PersonType,
  PartyStatus,
  PartyType,
  SubscriberStatus,
  VatResponsibility,
  TaxRegime,
  VatTreatment,
  ConsentStatus,
  ConsentChannel,
  ConsentType,
} from '@iwana/shared';
import { encryptAes256Gcm, parseEncryptionKeyHex } from '../../../common/crypto/aes-gcm.util';
import { calculateNitVerificationDigit } from '../../../common/crypto/nit-verification-digit.adapter';
import { createPartyPiiCrypto } from '../../parties/party-pii.util';
import { AuditService } from '../../audit/audit.service';
import { PlatformAuditService } from '../../audit/platform-audit.service';
import { Party } from '../../parties/entities/party.entity';
import { PartyContact } from '../../parties/entities/party-contact.entity';
import { PartyRole } from '../../parties/entities/party-role.entity';
import { PartyWriteAdapter } from '../../parties/adapters/party-write.adapter';
import { PartyService } from '../../parties/services/party.service';
import { Subscriber } from './entities/subscriber.entity';
import { SubscriberStatusTransitionService } from './subscriber-status-transition.service';
import { SubscriberFiscalCompletenessService } from './subscriber-fiscal-completeness.service';
import { SubscribersService } from './subscribers.service';
import { SubscriberCreationService } from './subscriber-creation.service';
import { VatTreatmentService } from './vat-treatment.service';
import { SubscriberActivationListener } from './listeners/subscriber-activation.listener';
import { ExpedienteRecord } from '../expedientes/entities/expediente-record.entity';
import { ContactAttempt } from '../expedientes/entities/contact-attempt.entity';
import { ConsentRecord } from '../expedientes/entities/consent-record-v2.entity';
import { CoverageCheck } from '../expedientes/entities/coverage-check.entity';
import { StatusChange } from '../expedientes/entities/status-change.entity';
import { SalesAttribution } from '../attributions/entities/sales-attribution.entity';
import { CrmConversionFailure } from '../expedientes/entities/crm-conversion-failure.entity';
import { ExpedienteService } from '../expedientes/expediente.service';
import { ExpedienteSection } from '../expedientes/dto/update-section.dto';
import { Contract } from '../contracts/entities/contract.entity';
import { ContractStatus } from '../enums/contract-status.enum';
import { DataAuthorizationEntity } from '../../privacy/entities/data-authorization.entity';
import { LegalTextEntity } from '../../privacy/entities/legal-text.entity';
import { PartyPrivacyMarkEntity } from '../../privacy/entities/party-privacy-mark.entity';
import { PrivacyAuthorizationAdapter } from '../../privacy/authorizations/privacy-authorization.adapter';
import { LegalTextsService } from '../../privacy/legal-texts/legal-texts.service';
import { PrivacyMarksAdapter } from '../../privacy/marks/privacy-marks.adapter';
import { CrmContractImpersonationAdapter } from '../privacy-adapters/crm-contract-impersonation.adapter';
import { CrmContractStandingReadAdapter } from '../privacy-adapters/crm-contract-standing-read.adapter';
import { UnprocessableEntityException } from '@nestjs/common';
import { ExpedienteReadyForInstallationEvent } from '../expedientes/events/expediente-pipeline.events';
import { ephemeralSchemaName } from '../../../../../../packages/database/test/ephemeral-schema';

const dbAvailable = process.env['IWANA_DB_INTEGRATION_AVAILABLE'] === 'true';
const integrationTenantSlug = process.env['E2E_TENANT_SLUG'];
const describeWithDb = dbAvailable && integrationTenantSlug ? describe : describe.skip;
const allowedDatabaseName = /^(dbiw|test|iwana_it_[a-z0-9_]+)$/u;
const allowedDatabaseHosts = new Set(['localhost', '127.0.0.1', '::1']);

describeWithDb('B5 identidad, conversión y reintento contra PostgreSQL real', () => {
  const encryptionKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const hashKeyHex = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
  const encryptionKey = parseEncryptionKeyHex(encryptionKeyHex);
  let dataSource: DataSource;
  let tenantDataSource: DataSource | undefined;
  let tenantId: string;
  let tenantSlug: string;
  let testSchemaName: string;

  const actorId = '00000000-0000-4000-8000-0000000000b5';
  const testConfig = {
    getOrThrow: (key: string) => {
      if (key === 'MFA_ENCRYPTION_KEY') return encryptionKeyHex;
      if (key === 'PII_HASH_KEY') return hashKeyHex;
      throw new Error(`Configuración de prueba no reconocida: ${key}`);
    },
    get: () => undefined,
  } as unknown as ConfigService;

  const context = () => ({
    tenantId,
    schemaName: testSchemaName,
    tenantSlug,
  });

  function quoteIdentifier(value: string): string {
    return `"${value.replace(/"/g, '""')}"`;
  }

  async function countRows(table: string, where = '', parameters: unknown[] = []): Promise<number> {
    const rows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(`SELECT COUNT(*)::int AS count FROM ${table} ${where}`, parameters),
    )) as Array<{ count: number }>;
    return Number(rows[0]?.count ?? 0);
  }

  async function createExpediente(
    overrides: Partial<ExpedienteRecord> = {},
    options: { withTreatmentConsent?: boolean; consentChannel?: string } = {},
  ): Promise<ExpedienteRecord> {
    const expediente = Object.assign(new ExpedienteRecord(), {
      id: randomUUID(),
      tenantId,
      status: ExpedienteStatus.LISTO_PARA_INSTALACION,
      previousStatus: null,
      statusChangedAt: new Date(),
      fullName: 'Persona de prueba B5',
      firstName: 'Persona',
      lastName: 'Prueba B5',
      documentType: 'CC',
      personType: 'PERSONA_NATURAL',
      stratum: 2,
      emailPrimaryEncrypted: encryptAes256Gcm('b5@example.test', encryptionKey),
      phonePrimaryEncrypted: encryptAes256Gcm('3000000000', encryptionKey),
      address: 'Dirección sintética de prueba',
      municipality: 'Municipio de prueba',
      interestedPlanId: randomUUID(),
      feasibility: 'VIABLE',
      source: 'B5_INTEGRATION',
      createdBy: actorId,
      ...overrides,
    });

    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.save(ExpedienteRecord, expediente),
    );
    if (options.withTreatmentConsent !== false) {
      await runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.manager.save(
          ConsentRecord,
          Object.assign(new ConsentRecord(), {
            tenantId,
            expedienteId: expediente.id,
            legacyProspectId: expediente.id,
            consentType: ConsentType.TRATAMIENTO_DATOS,
            status: ConsentStatus.ACEPTADO,
            legacyAccepted: true,
            channel: options.consentChannel ?? 'WEB',
            obtainedAt: new Date('2026-10-01T12:00:00.000Z'),
            ipAddress: '127.0.0.1',
            legalTextVersion: 'privacy-v1',
            evidenceRef: null,
            revokedAt: null,
            revokedReason: null,
            revokedBy: null,
          }),
        ),
      );
    }
    return expediente;
  }

  async function captureTreatmentConsent(expedienteId: string): Promise<void> {
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.save(
        ConsentRecord,
        Object.assign(new ConsentRecord(), {
          tenantId,
          expedienteId,
          legacyProspectId: expedienteId,
          consentType: ConsentType.TRATAMIENTO_DATOS,
          status: ConsentStatus.ACEPTADO,
          legacyAccepted: true,
          channel: 'WEB',
          obtainedAt: new Date('2026-10-14T12:00:00.000Z'),
          ipAddress: '127.0.0.1',
          legalTextVersion: 'privacy-v1',
          evidenceRef: null,
          revokedAt: null,
          revokedReason: null,
          revokedBy: null,
        }),
      ),
    );
  }

  /** Consentimiento de «Contacto operativo» posterior al de tratamiento. */
  async function captureOperationalConsent(
    expedienteId: string,
    status: ConsentStatus,
  ): Promise<void> {
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.save(
        ConsentRecord,
        Object.assign(new ConsentRecord(), {
          tenantId,
          expedienteId,
          legacyProspectId: expedienteId,
          consentType: ConsentType.CONTACTO_OPERATIVO,
          status,
          legacyAccepted: status === ConsentStatus.ACEPTADO,
          channel: 'WEB',
          obtainedAt: new Date('2026-10-14T12:00:00.000Z'),
          ipAddress: '127.0.0.1',
          legalTextVersion: 'privacy-v1',
          evidenceRef: null,
          revokedAt: null,
          revokedReason: null,
          revokedBy: null,
        }),
      ),
    );
  }

  /** Filas de data_authorizations que dejó la conversión, por tipo de consentimiento de origen. */
  async function authorizationRows(expedienteId: string): Promise<unknown[]> {
    return runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        `SELECT c.consent_type, a.purpose, a.granted
           FROM data_authorizations a
           JOIN consent_records c ON a.source_ref LIKE 'consent_records:' || c.id::text || '%'
          WHERE c.expediente_id = $1
          ORDER BY c.consent_type`,
        [expedienteId],
      ),
    );
  }

  async function persistParty(
    documentNumber: string,
    overrides: Partial<Party> = {},
  ): Promise<Party> {
    const pii = createPartyPiiCrypto(testConfig);
    const party = Object.assign(new Party(), {
      partyType: PartyType.NATURAL,
      documentType: DocumentTypeParty.CC,
      documentNumber: pii.encrypt(documentNumber),
      documentNumberHmac: pii.documentHmac(DocumentTypeParty.CC, documentNumber),
      verificationDigit: null,
      displayName: 'Party sintética de integración',
      legalName: null,
      birthDate: null,
      incorporationDate: null,
      status: PartyStatus.ACTIVE,
      mergedIntoPartyId: null,
      mergedIntoParty: null,
      notes: null,
      address: null,
      latitude: null,
      longitude: null,
      city: null,
      department: null,
      deletedAt: null,
      ...overrides,
    });
    return runInTenantSchema(dataSource, testSchemaName, (qr) => qr.manager.save(Party, party));
  }

  async function persistContract(
    subscriberId: string,
    status: ContractStatus = ContractStatus.ACTIVE,
  ): Promise<Contract> {
    const contract = Object.assign(new Contract(), {
      tenantId,
      quoteId: null,
      subscriberId,
      planId: 'B5-PLAN',
      planSnapshotJson: { id: 'B5-PLAN' },
      status,
      terminatedAt:
        status === ContractStatus.TERMINATED || status === ContractStatus.ARCHIVED
          ? new Date('2020-01-01T00:00:00.000Z')
          : null,
      alias: `Contrato ${randomUUID().slice(0, 8)}`,
      installationAddress: null,
      installationCity: null,
      installationDepartment: null,
      installationPostalCode: null,
      installationNotes: null,
      customerSegment: null,
      serviceUsage: null,
      installationStratum: null,
      stratumEvidenceMediaId: null,
      vatSnapshot: null,
      additionalProductIds: [],
      additionalServiceIds: [],
      paymentMethod: null,
      billingCycle: null,
      fiscalName: null,
      fiscalDocument: null,
      fiscalAddress: null,
      startDate: null,
      endDate: null,
    });
    return runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.save(Contract, contract),
    );
  }

  function makeAuditService(): AuditService {
    return new AuditService(dataSource, {
      log: jest.fn().mockResolvedValue(undefined),
    } as unknown as PlatformAuditService);
  }

  function makeSubscribersService(
    auditService: AuditService,
    marksAdapter = new PrivacyMarksAdapter(dataSource),
  ): SubscribersService {
    const statusTransitions = new SubscriberStatusTransitionService(
      dataSource,
      auditService,
      new SubscriberFiscalCompletenessService(),
      new PrivacyAuthorizationAdapter(dataSource),
    );
    const privacyAuthorizationAdapter = new PrivacyAuthorizationAdapter(dataSource);
    return new SubscribersService(
      dataSource,
      testConfig,
      new VatTreatmentService(),
      statusTransitions,
      auditService,
      new PartyWriteAdapter(testConfig, new PrivacyMarksAdapter(dataSource)),
      { getPlansByIds: async () => new Map() } as never,
      privacyAuthorizationAdapter,
      privacyAuthorizationAdapter,
      new LegalTextsService(dataSource, auditService),
      marksAdapter,
    );
  }

  function makeExpedienteService(
    auditService: AuditService,
    subscribersService: SubscribersService,
    eventEmitter: Pick<EventEmitter2, 'emitAsync'>,
  ): ExpedienteService {
    return new ExpedienteService(
      dataSource,
      testConfig,
      auditService,
      {
        calculate: jest.fn().mockResolvedValue({
          commercial: 80,
          legal: 80,
          technical: 80,
          operational: 80,
        }),
      } as never,
      { findById: jest.fn().mockResolvedValue({ name: 'Actor B5' }) } as never,
      eventEmitter as EventEmitter2,
      subscribersService,
      new LegalTextsService(dataSource, auditService),
    );
  }

  beforeAll(async () => {
    const databaseName = process.env['DB_NAME'] ?? '';
    const databaseHost = (process.env['DB_HOST'] ?? 'localhost').toLowerCase();
    if (!allowedDatabaseName.test(databaseName)) {
      throw new Error(
        'Integración B5: DB_NAME debe ser dbiw, test o iwana_it_*; solo se crea y elimina un schema efímero.',
      );
    }
    if (!allowedDatabaseHosts.has(databaseHost)) {
      throw new Error(
        'Integración B5: DB_HOST debe apuntar al loopback local; no se permiten servidores externos.',
      );
    }
    dataSource = new DataSource({
      ...dataSourceOptions,
      entities: [
        AuditLog,
        Party,
        PartyRole,
        PartyContact,
        Subscriber,
        ExpedienteRecord,
        ContactAttempt,
        ConsentRecord,
        CoverageCheck,
        StatusChange,
        SalesAttribution,
        CrmConversionFailure,
        Contract,
        DataAuthorizationEntity,
        LegalTextEntity,
        PartyPrivacyMarkEntity,
      ],
      migrations: [],
      logging: false,
      extra: { ...dataSourceOptions.extra, max: 8, min: 1 },
    });
    await dataSource.initialize();

    tenantId = randomUUID();
    testSchemaName = ephemeralSchemaName('tenant_b5_');
    tenantSlug = `b5-${testSchemaName.slice(-16)}`;
    const target = quoteIdentifier(testSchemaName);
    await dataSource.query(`CREATE SCHEMA ${target}`);
    await dataSource.query(
      `INSERT INTO public.tenants (id, name, slug, schema_name, status, contact_email)
       VALUES ($1, 'B5 integración sintética', $2, $3, 'ACTIVE', $4)`,
      [tenantId, tenantSlug, testSchemaName, `${tenantSlug}@example.invalid`],
    );

    tenantDataSource = createTenantDataSource(dataSource, testSchemaName, `b5-${testSchemaName}`);
    await tenantDataSource.initialize();
    try {
      // Crea el esquema vacío con toda la cadena vigente del runner tenant.
      await applyTenantMigrationsInOrder(tenantDataSource);
    } finally {
      await tenantDataSource.destroy();
      tenantDataSource = undefined;
    }

    await dataSource.query(
      `INSERT INTO ${target}.legal_texts (id, type, version, sha256, content, published_at)
       VALUES ('00000000-0000-4000-8000-000000000099', 'AUTORIZACION', 'privacy-v1', repeat('a', 64), 'Texto legal sintético', now())`,
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      try {
        if (tenantDataSource?.isInitialized) await tenantDataSource.destroy();
        if (testSchemaName) {
          await dataSource.query(
            `DROP SCHEMA IF EXISTS ${quoteIdentifier(testSchemaName)} CASCADE`,
          );
        }
        if (tenantId)
          await dataSource.query('DELETE FROM public.tenants WHERE id = $1', [tenantId]);
      } finally {
        await dataSource.destroy();
      }
    }
  });

  it('convierte persona jurídica sin inventar responsabilidades, representante ni DV ausente', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente({
      personType: 'PERSONA_JURIDICA',
      documentType: 'NIT',
      documentNumberEncrypted: null,
      companyName: 'Empresa sintética MOD05',
      fiscalDocumentEncrypted: encryptAes256Gcm('900123456', encryptionKey),
    });

    const subscriberId = await TenantContext.run(context(), () =>
      conversion.createFromExpediente(expediente.id, actorId),
    );
    const rows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        `SELECT status, vat_responsibility, rut_responsibilities,
                legal_representative_party_id, nit, nit_verification_digit
           FROM subscribers WHERE id = $1`,
        [subscriberId],
      ),
    )) as Array<{
      status: string;
      vat_responsibility: string | null;
      rut_responsibilities: string[];
      legal_representative_party_id: string | null;
      nit: string | null;
      nit_verification_digit: string | null;
    }>;

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: SubscriberStatus.PROSPECT,
      vat_responsibility: null,
      rut_responsibilities: [],
      legal_representative_party_id: null,
      nit: '900123456',
      nit_verification_digit: null,
    });
  });

  it('deduplica Party por HMAC cuando el formato del documento cambia', async () => {
    const auditService = makeAuditService();
    const subscribersService = makeSubscribersService(auditService);
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      subscribersService,
      new EventEmitter2(),
      auditService,
    );
    const first = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('1.234.567', encryptionKey),
    });
    const second = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('1234567', encryptionKey),
    });
    const partyCountBefore = await countRows('party');
    const subscriberCountBefore = await countRows('subscribers');

    await TenantContext.run(context(), () => conversion.createFromExpediente(first.id, actorId));
    await TenantContext.run(context(), () => conversion.createFromExpediente(second.id, actorId));

    expect(await countRows('party')).toBe(partyCountBefore + 1);
    expect(await countRows('subscribers')).toBe(subscriberCountBefore + 2);
    const subscriberRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT party_id FROM subscribers WHERE expediente_id = ANY($1::uuid[])', [
        [first.id, second.id],
      ]),
    )) as Array<{ party_id: string }>;
    const partyIds = subscriberRows.map((row) => row.party_id);
    const partyRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        'SELECT document_number, document_number_hmac FROM party WHERE id = ANY($1::uuid[])',
        [partyIds],
      ),
    )) as Array<{ document_number: string; document_number_hmac: string }>;
    expect(partyRows[0]?.document_number).not.toContain('1234567');
    expect(partyRows[0]?.document_number_hmac).toMatch(/^[a-f0-9]{64}$/u);
    const contactRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        'SELECT value, value_encrypted, value_hmac FROM party_contact WHERE party_id = ANY($1::uuid[])',
        [partyIds],
      ),
    )) as Array<{ value: string | null; value_encrypted: string; value_hmac: string }>;
    expect(contactRows).toHaveLength(2);
    for (const contact of contactRows) {
      expect(contact.value).toBeNull();
      expect(contact.value_encrypted).not.toContain('b5@example.test');
      expect(contact.value_encrypted).not.toContain('3000000000');
      expect(contact.value_hmac).toMatch(/^[a-f0-9]{64}$/u);
    }
  });

  it('PartyService crea, encuentra y rechaza duplicados por HMAC con documento normalizado', async () => {
    const service = new PartyService(dataSource, testConfig);
    const input = {
      partyType: PartyType.NATURAL,
      documentType: DocumentTypeParty.CC,
      documentNumber: '8.765.432',
      displayName: 'Persona B5 por HMAC',
    };

    const created = await TenantContext.run(context(), () => service.create(input));
    const found = await TenantContext.run(context(), () =>
      service.findByDocument(DocumentTypeParty.CC, '8765432'),
    );
    expect(found?.id).toBe(created.id);
    expect(found?.documentNumber).toBe('8.765.432');

    const stored = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT document_number, document_number_hmac FROM party WHERE id = $1', [
        created.id,
      ]),
    )) as Array<{ document_number: string; document_number_hmac: string }>;
    expect(stored[0]?.document_number).not.toContain('8.765.432');
    expect(stored[0]?.document_number_hmac).toMatch(/^[a-f0-9]{64}$/u);
    await expect(
      TenantContext.run(context(), () => service.create({ ...input, documentNumber: '8765432' })),
    ).rejects.toThrow('Ya existe un party activo con ese documento');
  });

  it('la conversión enlaza al Party canónico cuando coexisten canónico y alias MERGED con el mismo HMAC', async () => {
    const documentNumber = '81000001';
    const canonical = await persistParty(documentNumber, { displayName: 'Party canónico B11' });
    const merged = await persistParty(documentNumber, {
      displayName: 'Party fusionado B11',
      status: PartyStatus.MERGED,
      mergedIntoPartyId: canonical.id,
    });
    const expediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm(documentNumber, encryptionKey),
    });
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );

    await TenantContext.run(context(), () =>
      conversion.createFromExpediente(expediente.id, actorId),
    );

    const subscriberRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT party_id FROM subscribers WHERE expediente_id = $1', [expediente.id]),
    )) as Array<{ party_id: string }>;
    expect(subscriberRows).toEqual([{ party_id: canonical.id }]);
    expect(
      await countRows('subscribers', 'WHERE expediente_id = $1 AND party_id = $2', [
        expediente.id,
        merged.id,
      ]),
    ).toBe(0);
  });

  it('la conversión no reutiliza un Party eliminado lógicamente con el mismo HMAC', async () => {
    const documentNumber = '82000001';
    const deleted = await persistParty(documentNumber, {
      displayName: 'Party eliminado B11',
      status: PartyStatus.INACTIVE,
      deletedAt: new Date('2026-09-01T10:00:00.000Z'),
    });
    const expediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm(documentNumber, encryptionKey),
    });
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );

    await TenantContext.run(context(), () =>
      conversion.createFromExpediente(expediente.id, actorId),
    );

    const subscriberRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT party_id FROM subscribers WHERE expediente_id = $1', [expediente.id]),
    )) as Array<{ party_id: string }>;
    const partyId = subscriberRows[0]?.party_id;
    expect(partyId).toBeDefined();
    expect(partyId).not.toBe(deleted.id);
    const destinationRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT status, deleted_at FROM party WHERE id = $1', [partyId]),
    )) as Array<{ status: PartyStatus; deleted_at: Date | null }>;
    expect(destinationRows).toEqual([{ status: PartyStatus.ACTIVE, deleted_at: null }]);
  });

  it('dos conversiones concurrentes del mismo expediente retornan un único subscriber', async () => {
    const auditService = makeAuditService();
    const subscribersService = makeSubscribersService(auditService);
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      subscribersService,
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('7654321', encryptionKey),
    });
    const partyCountBefore = await countRows('party');

    const ids = await TenantContext.run(context(), () =>
      Promise.all([
        conversion.createFromExpediente(expediente.id, actorId),
        conversion.createFromExpediente(expediente.id, actorId),
      ]),
    );

    expect(ids[0]).toBe(ids[1]);
    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(1);
    expect(await countRows('party')).toBe(partyCountBefore + 1);
  });

  /** Oportunidad descartada desde «Cliente activo» con su suscriptor cancelado sin activar. */
  async function arrangeDiscardedClose(documentNumber: string) {
    const auditService = makeAuditService();
    const subscribersService = makeSubscribersService(auditService);
    const eventEmitter = new EventEmitter2();
    const activationListener = new SubscriberActivationListener(subscribersService, eventEmitter);
    eventEmitter.on('crm.expediente.activated', (event) => activationListener.handle(event));
    const expedienteService = makeExpedienteService(auditService, subscribersService, eventEmitter);
    const expediente = await createExpediente({
      status: ExpedienteStatus.DESCARTADO,
      previousStatus: ExpedienteStatus.CLIENTE_ACTIVO,
      documentNumberEncrypted: null,
    });
    const subscriber = await TenantContext.run(context(), () =>
      subscribersService.create(
        {
          personType: PersonType.NATURAL,
          customerSegment: CustomerSegment.RESIDENTIAL,
          documentType: DocumentType.CC,
          documentNumber,
          firstName: 'Persona B5',
          lastName: 'Reactivada',
          stratum: 2,
          email: 'reactivated@example.test',
          phone: '3000000001',
          whatsapp: '3000000001',
          address: 'Dirección sintética',
          vatResponsibility: VatResponsibility.RESPONSABLE,
          rutResponsibilities: ['O-13'],
          expedienteId: expediente.id,
          initialStatus: SubscriberStatus.CANCELLED,
          authorizationChannel: ConsentChannel.PRESENCIAL,
          authorizations: [
            {
              purpose: 'TRATAMIENTO_CONTRACTUAL',
              granted: true,
              legalTextId: '00000000-0000-4000-8000-000000000099',
            },
          ],
        },
        actorId,
      ),
    );
    return { expedienteService, subscribersService, expediente, subscriber };
  }

  it('reactiva hasta ACTIVE el subscriber cancelado del mismo expediente y audita el motivo fijo', async () => {
    const { expedienteService, subscribersService, expediente, subscriber } =
      await arrangeDiscardedClose('2468135');

    // Volver a «Cliente activo» es un cierre: exige crm.expedientes.close_exception (R3).
    await TenantContext.run(context(), () =>
      expedienteService.reactivate(expediente.id, actorId, { canCloseByException: true }),
    );

    const persisted = await TenantContext.run(context(), () =>
      subscribersService.findById(subscriber.id),
    );
    expect(persisted.status).toBe(SubscriberStatus.ACTIVE);
    expect(persisted.whatsapp).toBe('3000000001');
    const whatsappRow = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        'SELECT whatsapp, whatsapp_encrypted, whatsapp_hmac FROM subscribers WHERE id = $1',
        [subscriber.id],
      ),
    )) as Array<{ whatsapp: string | null; whatsapp_encrypted: string; whatsapp_hmac: string }>;
    expect(whatsappRow[0]?.whatsapp).toBeNull();
    expect(whatsappRow[0]?.whatsapp_encrypted).not.toContain('3000000001');
    expect(whatsappRow[0]?.whatsapp_hmac).toMatch(/^[a-f0-9]{64}$/u);
    const auditRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        "SELECT new_value FROM audit_logs WHERE entity_type = 'Subscriber' AND entity_id = $1",
        [subscriber.id],
      ),
    )) as Array<{ new_value: unknown }>;
    expect(JSON.stringify(auditRows)).toContain('EXPEDIENTE_REACTIVATED');
  });

  it('sin el permiso del cierre excepcional la reactivación responde 403 y no cambia nada', async () => {
    const { expedienteService, expediente, subscriber } = await arrangeDiscardedClose('2468136');
    const snapshot = () =>
      runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.query(
          `SELECT e.status::text AS expediente, e.previous_status::text AS previous,
                  s.status::text AS subscriber, s.activated_at,
                  (SELECT count(*)::int FROM status_changes c WHERE c.expediente_id = e.id) AS history,
                  (SELECT count(*)::int FROM audit_logs a
                    WHERE a.entity_id IN (e.id::text, s.id::text)) AS audits
             FROM expediente_records e JOIN subscribers s ON s.id = $2 WHERE e.id = $1`,
          [expediente.id, subscriber.id],
        ),
      );
    const before = await snapshot();
    expect(before).toEqual([
      expect.objectContaining({ expediente: 'DESCARTADO', subscriber: 'CANCELLED' }),
    ]);

    await expect(
      TenantContext.run(context(), () => expedienteService.reactivate(expediente.id, actorId)),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN' },
    });

    expect(await snapshot()).toEqual(before);
  });

  it('no restaura un suscriptor que ya estuvo ACTIVE según activatedAt', async () => {
    const auditService = makeAuditService();
    const subscribersService = makeSubscribersService(auditService);
    const statusTransitionService = new SubscriberStatusTransitionService(
      dataSource,
      auditService,
      new SubscriberFiscalCompletenessService(),
      new PrivacyAuthorizationAdapter(dataSource),
    );
    const expediente = await createExpediente({
      status: ExpedienteStatus.DESCARTADO,
      previousStatus: ExpedienteStatus.CLIENTE_ACTIVO,
      documentNumberEncrypted: null,
    });
    const subscriber = await TenantContext.run(context(), () =>
      subscribersService.create(
        {
          personType: PersonType.NATURAL,
          customerSegment: CustomerSegment.RESIDENTIAL,
          documentType: DocumentType.CC,
          documentNumber: '9753186',
          firstName: 'Persona B5',
          lastName: 'Baja anterior',
          stratum: 2,
          email: 'previously-active@example.test',
          phone: '3000000002',
          address: 'Dirección sintética',
          vatResponsibility: VatResponsibility.RESPONSABLE,
          rutResponsibilities: ['O-13'],
          expedienteId: expediente.id,
          initialStatus: SubscriberStatus.CANCELLED,
          authorizationChannel: ConsentChannel.PRESENCIAL,
          authorizations: [
            {
              purpose: 'TRATAMIENTO_CONTRACTUAL',
              granted: true,
              legalTextId: '00000000-0000-4000-8000-000000000099',
            },
          ],
        },
        actorId,
      ),
    );
    const activatedAt = new Date('2026-09-01T10:00:00.000Z');
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('UPDATE subscribers SET activated_at = $2 WHERE id = $1', [
        subscriber.id,
        activatedAt,
      ]),
    );

    await expect(
      TenantContext.run(context(), () =>
        statusTransitionService.reactivateFromExpediente(subscriber.id, expediente.id, actorId),
      ),
    ).rejects.toThrow(
      'Un suscriptor previamente activado no puede restaurarse desde su expediente.',
    );

    const persisted = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT status, activated_at FROM subscribers WHERE id = $1', [subscriber.id]),
    )) as Array<{ status: SubscriberStatus; activated_at: Date }>;
    expect(persisted[0]?.status).toBe(SubscriberStatus.CANCELLED);
    expect(new Date(persisted[0]!.activated_at).toISOString()).toBe(activatedAt.toISOString());
  });

  it('mantiene pendiente la conversión tras un fallo transitorio y la resuelve al reintentar', async () => {
    const auditService = makeAuditService();
    const subscribersService = makeSubscribersService(auditService);
    const eventEmitter = new EventEmitter2();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      subscribersService,
      eventEmitter,
      auditService,
    );
    eventEmitter.on(
      'crm.expediente.ready-for-installation',
      (event: ExpedienteReadyForInstallationEvent) =>
        conversion.handleExpedienteReadyForInstallation(event),
    );
    const expedienteService = makeExpedienteService(auditService, subscribersService, eventEmitter);
    jest
      .spyOn(eventEmitter, 'emitAsync')
      .mockRejectedValueOnce(new Error('fallo transitorio sintético'))
      .mockRejectedValueOnce(new Error('fallo transitorio sintético'));
    const expediente = await createExpediente(
      {
        status: ExpedienteStatus.PRECALIFICADO,
        documentNumberEncrypted: encryptAes256Gcm('83000011', encryptionKey),
      },
      { withTreatmentConsent: false },
    );
    await captureTreatmentConsent(expediente.id);

    const transitioned = await TenantContext.run(context(), () =>
      expedienteService.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.LISTO_PARA_INSTALACION },
        actorId,
      ),
    );
    expect(transitioned.status).toBe(ExpedienteStatus.LISTO_PARA_INSTALACION);
    const persistedExpediente = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT status FROM expediente_records WHERE id = $1', [expediente.id]),
    )) as Array<{ status: ExpedienteStatus }>;
    expect(persistedExpediente[0]?.status).toBe(ExpedienteStatus.LISTO_PARA_INSTALACION);

    const beforeRetry = await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.findOne(CrmConversionFailure, { where: { expedienteId: expediente.id } }),
    );
    expect(beforeRetry).toMatchObject({
      eventName: 'crm.expediente.ready-for-installation',
      errorCode: 'CONVERSION_FAILED',
      attempts: 1,
      resolvedAt: null,
    });
    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(0);

    const failedRetry = await TenantContext.run(context(), () =>
      expedienteService.retryConversionEvent(expediente.id, actorId),
    );
    expect(failedRetry).toEqual({
      retried: true,
      resolved: false,
      eventName: 'crm.expediente.ready-for-installation',
    });

    const stillPending = await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.findOne(CrmConversionFailure, { where: { expedienteId: expediente.id } }),
    );
    expect(stillPending).toMatchObject({
      errorCode: 'CONVERSION_FAILED',
      attempts: 2,
      resolvedAt: null,
    });
    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(0);

    const successfulRetry = await TenantContext.run(context(), () =>
      expedienteService.retryConversionEvent(expediente.id, actorId),
    );
    expect(successfulRetry).toEqual({
      retried: true,
      resolved: true,
      eventName: 'crm.expediente.ready-for-installation',
    });

    const resolvedFailure = await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.findOne(CrmConversionFailure, { where: { expedienteId: expediente.id } }),
    );
    expect(resolvedFailure).toMatchObject({
      errorCode: 'CONVERSION_FAILED',
      attempts: 2,
      resolvedBy: actorId,
    });
    expect(resolvedFailure?.resolvedAt).toBeInstanceOf(Date);
    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(1);
    expect(eventEmitter.listenerCount('crm.expediente.ready-for-installation')).toBe(1);

    const retryAuditEntries = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        `SELECT action, entity_type, entity_id, user_id, new_value
           FROM audit_logs
          WHERE entity_type = $1 AND entity_id = $2 AND action = $3
          ORDER BY created_at ASC, id ASC`,
        ['Expediente', expediente.id, 'CONVERSION_RETRY'],
      ),
    )) as Array<{
      action: string;
      entity_type: string;
      entity_id: string;
      user_id: string;
      new_value: Record<string, unknown>;
    }>;
    expect(retryAuditEntries).toHaveLength(2);
    expect(retryAuditEntries).toEqual([
      {
        action: 'CONVERSION_RETRY',
        entity_type: 'Expediente',
        entity_id: expediente.id,
        user_id: actorId,
        new_value: {
          eventName: 'crm.expediente.ready-for-installation',
          resolved: false,
          errorCode: 'CONVERSION_FAILED',
        },
      },
      {
        action: 'CONVERSION_RETRY',
        entity_type: 'Expediente',
        entity_id: expediente.id,
        user_id: actorId,
        new_value: {
          eventName: 'crm.expediente.ready-for-installation',
          resolved: true,
          errorCode: 'CONVERSION_FAILED',
        },
      },
    ]);
    expect(JSON.stringify(retryAuditEntries)).not.toMatch(
      /83000011|b5@example\.test|3000000000|persona de prueba/i,
    );
  });

  it('rechaza conversión sin autorización contractual y revierte Party y Subscriber', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente(
      { documentNumberEncrypted: encryptAes256Gcm('83000001', encryptionKey) },
      { withTreatmentConsent: false },
    );
    const partyCountBefore = await countRows('party');

    await expect(
      TenantContext.run(context(), () => conversion.createFromExpediente(expediente.id, actorId)),
    ).rejects.toMatchObject({
      response: { code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED' },
      status: 422,
    });

    expect(await countRows('party')).toBe(partyCountBefore);
    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(0);
    const sourceConsents = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT id FROM consent_records WHERE expediente_id = $1', [expediente.id]),
    )) as Array<{ id: string }>;
    expect(
      await countRows('data_authorizations', 'WHERE source_ref = $1', [
        `consent_records:${sourceConsents[0]?.id}`,
      ]),
    ).toBe(0);
  });

  it('el contacto operativo rechazado después del tratamiento no lo retira ni se copia', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('83000021', encryptionKey),
    });
    await captureOperationalConsent(expediente.id, ConsentStatus.RECHAZADO);

    await TenantContext.run(context(), () =>
      conversion.createFromExpediente(expediente.id, actorId),
    );

    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(1);
    expect(await authorizationRows(expediente.id)).toEqual([
      { consent_type: 'TRATAMIENTO_DATOS', purpose: 'TRATAMIENTO_CONTRACTUAL', granted: true },
    ]);
  });

  it('solo el contacto operativo aceptado no autoriza la conversión', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente(
      { documentNumberEncrypted: encryptAes256Gcm('83000022', encryptionKey) },
      { withTreatmentConsent: false },
    );
    await captureOperationalConsent(expediente.id, ConsentStatus.ACEPTADO);

    await expect(
      TenantContext.run(context(), () => conversion.createFromExpediente(expediente.id, actorId)),
    ).rejects.toMatchObject({
      response: { code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED' },
      status: 422,
    });

    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(0);
    expect(await authorizationRows(expediente.id)).toEqual([]);
  });

  it('el contacto operativo aceptado no restituye un tratamiento revocado', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('83000023', encryptionKey),
    });
    // Forma que deja revokeConsent.
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.update(
        ConsentRecord,
        { expedienteId: expediente.id },
        {
          status: ConsentStatus.RECHAZADO,
          legacyAccepted: false,
          revokedAt: new Date('2026-10-10T12:00:00.000Z'),
        },
      ),
    );
    await captureOperationalConsent(expediente.id, ConsentStatus.ACEPTADO);

    await expect(
      TenantContext.run(context(), () => conversion.createFromExpediente(expediente.id, actorId)),
    ).rejects.toMatchObject({
      response: { code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED' },
      status: 422,
    });

    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(0);
    expect(await authorizationRows(expediente.id)).toEqual([]);
  });

  /** Oportunidad precalificada, sin consentimientos, y las dos acciones de autorización. */
  async function arrangeAuthorizations(documentNumber: string) {
    const auditService = makeAuditService();
    const subscribersService = makeSubscribersService(auditService);
    const expedienteService = makeExpedienteService(
      auditService,
      subscribersService,
      new EventEmitter2(),
    );
    Object.assign(expedienteService, {
      privacyPurposeReadPort: {
        enabledPurposes: async () => ['TRATAMIENTO_CONTRACTUAL', 'CONTACTO_COMERCIAL'],
      },
    });
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      subscribersService,
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente(
      {
        status: ExpedienteStatus.PRECALIFICADO,
        documentNumberEncrypted: encryptAes256Gcm(documentNumber, encryptionKey),
      },
      { withTreatmentConsent: false },
    );
    return {
      id: expediente.id,
      register: (status: ConsentStatus, consentType = ConsentType.TRATAMIENTO_DATOS) =>
        TenantContext.run(context(), () =>
          expedienteService.createConsent(
            expediente.id,
            { consentType, status, channel: ConsentChannel.TELEFONO } as never,
            actorId,
            null,
          ),
        ),
      revoke: (consentId: string) =>
        TenantContext.run(context(), () =>
          expedienteService.revokeConsent(expediente.id, consentId, 'Motivo sintético', actorId),
        ),
      ready: () =>
        TenantContext.run(context(), () =>
          expedienteService.transitionStatus(
            expediente.id,
            { targetStatus: ExpedienteStatus.LISTO_PARA_INSTALACION },
            actorId,
          ),
        ),
      convert: () =>
        TenantContext.run(context(), () => conversion.createFromExpediente(expediente.id, actorId)),
    };
  }

  const consentRows = (expedienteId: string) =>
    runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT * FROM consent_records WHERE expediente_id = $1 ORDER BY obtained_at, id', [
        expedienteId,
      ]),
    );

  it.each([
    ['83000031', ConsentStatus.RECHAZADO],
    ['83000032', ConsentStatus.PENDIENTE],
  ])(
    '%s: aceptar, %s y aceptar de nuevo permite pasar a «Listo»',
    async (documentNumber, status) => {
      const flow = await arrangeAuthorizations(documentNumber);
      await flow.register(ConsentStatus.ACEPTADO);
      await flow.register(status);
      await flow.register(ConsentStatus.ACEPTADO);
      await expect(flow.register(ConsentStatus.ACEPTADO)).rejects.toMatchObject({
        response: { code: 'CONSENT_ALREADY_ACCEPTED' },
      });

      await expect(flow.ready()).resolves.toMatchObject({
        status: ExpedienteStatus.LISTO_PARA_INSTALACION,
      });
      expect(await consentRows(flow.id)).toHaveLength(3);
    },
  );

  it('revocar dos veces responde 409 y conserva la primera revocación', async () => {
    const flow = await arrangeAuthorizations('83000033');
    const consent = await flow.register(ConsentStatus.ACEPTADO);
    await flow.revoke(consent.id);
    const before = await consentRows(flow.id);

    await expect(flow.revoke(consent.id)).rejects.toMatchObject({
      status: 409,
      response: { code: 'CONSENT_NOT_REVOCABLE' },
    });
    expect(await consentRows(flow.id)).toEqual(before);
  });

  it('con suscriptor, el retiro responde 409 y no toca consent_records ni data_authorizations', async () => {
    const flow = await arrangeAuthorizations('83000034');
    const consent = await flow.register(ConsentStatus.ACEPTADO);
    await flow.ready();
    await flow.convert();
    const snapshot = async () => ({
      consents: await consentRows(flow.id),
      authorizations: await authorizationRows(flow.id),
    });
    const before = await snapshot();
    expect(before.authorizations).toHaveLength(1);
    const managed = { status: 409, response: { code: 'CONSENT_MANAGED_BY_SUBSCRIBER' } };

    await expect(flow.revoke(consent.id)).rejects.toMatchObject(managed);
    await expect(flow.register(ConsentStatus.RECHAZADO)).rejects.toMatchObject(managed);
    await expect(
      flow.register(ConsentStatus.PENDIENTE, ConsentType.CONTACTO_COMERCIAL),
    ).rejects.toMatchObject(managed);
    expect(await snapshot()).toEqual(before);

    await flow.register(ConsentStatus.RECHAZADO, ConsentType.CONTACTO_OPERATIVO);
    expect(await consentRows(flow.id)).toHaveLength(2);
  });

  it('un revocado sin fecha de retiro no convierte ni deja filas', async () => {
    const flow = await arrangeAuthorizations('83000035');
    await flow.register(ConsentStatus.ACEPTADO);
    // Dato antiguo (el alta ya no admite el estado), sin ninguna fecha posterior a la captura.
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        `UPDATE consent_records SET status = 'REVOCADO', revoked_at = NULL, updated_at = obtained_at
          WHERE expediente_id = $1`,
        [flow.id],
      ),
    );

    await expect(flow.convert()).rejects.toMatchObject({
      status: 422,
      response: { code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED' },
    });
    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [flow.id])).toBe(0);
    expect(await authorizationRows(flow.id)).toEqual([]);
  });

  /** Retiro y conversión nunca tienen éxito a la vez: devuelve cuál ganó. */
  async function expectSingleWinner(
    expedienteId: string,
    revocation: PromiseSettledResult<unknown>,
    conversion: PromiseSettledResult<unknown>,
  ): Promise<'retiro' | 'conversión'> {
    const winner = revocation.status === 'fulfilled' ? 'retiro' : 'conversión';
    const subscribers = await countRows('subscribers', 'WHERE expediente_id = $1', [expedienteId]);
    const [consent] = (await consentRows(expedienteId)) as Array<{ revoked_at: Date | null }>;
    if (winner === 'retiro') {
      expect(conversion).toMatchObject({
        status: 'rejected',
        reason: { status: 422, response: { code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED' } },
      });
      expect(subscribers).toBe(0);
      expect(await authorizationRows(expedienteId)).toEqual([]);
      expect(consent?.revoked_at).toBeInstanceOf(Date);
    } else {
      expect(conversion.status).toBe('fulfilled');
      expect(revocation).toMatchObject({
        status: 'rejected',
        reason: { status: 409, response: { code: 'CONSENT_MANAGED_BY_SUBSCRIBER' } },
      });
      expect(subscribers).toBe(1);
      expect(await authorizationRows(expedienteId)).toEqual([
        { consent_type: 'TRATAMIENTO_DATOS', purpose: 'TRATAMIENTO_CONTRACTUAL', granted: true },
      ]);
      expect(consent?.revoked_at).toBeNull();
    }
    return winner;
  }

  it('retiro y conversión simultáneos: solo uno tiene éxito', async () => {
    const flow = await arrangeAuthorizations('83000036');
    const consent = await flow.register(ConsentStatus.ACEPTADO);

    const [revocation, conversion] = await Promise.allSettled([
      flow.revoke(consent.id),
      flow.convert(),
    ]);

    await expectSingleWinner(flow.id, revocation!, conversion!);
  });

  it('un retiro que llega con la conversión en curso espera y responde 409', async () => {
    const flow = await arrangeAuthorizations('83000037');
    const consent = await flow.register(ConsentStatus.ACEPTADO);
    // Se lanza cuando la conversión ya tiene bloqueada la oportunidad y está escribiendo.
    let revocation: Promise<PromiseSettledResult<unknown>[]> | undefined;
    const record = PrivacyAuthorizationAdapter.prototype.record;
    const spy = jest
      .spyOn(PrivacyAuthorizationAdapter.prototype, 'record')
      .mockImplementationOnce(function (this: PrivacyAuthorizationAdapter, ...args) {
        revocation = Promise.allSettled([flow.revoke(consent.id)]);
        return record.apply(this, args);
      });

    const [conversion] = await Promise.allSettled([flow.convert()]);
    spy.mockRestore();
    const [settled] = await revocation!;

    await expect(expectSingleWinner(flow.id, settled!, conversion!)).resolves.toBe('conversión');
  });

  it('rechaza un estrato 0 histórico en persona jurídica y convierte con estrato NULL tras corregirlo', async () => {
    const auditService = makeAuditService();
    const subscribersService = makeSubscribersService(auditService);
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      subscribersService,
      new EventEmitter2(),
      auditService,
    );
    const expedienteService = makeExpedienteService(
      auditService,
      subscribersService,
      new EventEmitter2(),
    );
    // Dato histórico: la oportunidad aceptaba estrato 0 y se insertó tal cual.
    const expediente = await createExpediente({
      personType: 'PERSONA_JURIDICA',
      documentType: 'NIT',
      documentNumberEncrypted: null,
      companyName: 'Empresa sintética estrato 0',
      fiscalDocumentEncrypted: encryptAes256Gcm('900765432', encryptionKey),
      stratum: 0,
    });
    const storedStratum = async () =>
      (
        (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
          qr.query('SELECT stratum FROM expediente_records WHERE id = $1', [expediente.id]),
        )) as Array<{ stratum: number | null }>
      )[0]?.stratum;
    expect(await storedStratum()).toBe(0);
    const partyCountBefore = await countRows('party');

    await expect(
      TenantContext.run(context(), () => conversion.createFromExpediente(expediente.id, actorId)),
    ).rejects.toMatchObject({ response: { code: 'SUBSCRIBER_STRATUM_INVALID' }, status: 400 });
    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(0);
    expect(await countRows('party')).toBe(partyCountBefore);

    await TenantContext.run(context(), () =>
      expedienteService.updateSection(
        expediente.id,
        { section: ExpedienteSection.LOCATION, data: { stratum: null } },
        actorId,
      ),
    );
    expect(await storedStratum()).toBeNull();

    const subscriberId = await TenantContext.run(context(), () =>
      conversion.createFromExpediente(expediente.id, actorId),
    );
    const rows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT stratum FROM subscribers WHERE id = $1', [subscriberId]),
    )) as Array<{ stratum: number | null }>;
    expect(rows).toEqual([{ stratum: null }]);
  });

  it('convierte persona natural SOHO sin estrato como comercial y el CHECK exige estrato al residencial', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const residencial = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('83000051', encryptionKey),
      customerSegment: CustomerSegment.RESIDENTIAL,
      stratum: null,
    });
    await expect(
      TenantContext.run(context(), () => conversion.createFromExpediente(residencial.id, actorId)),
    ).rejects.toMatchObject({ response: { code: 'SUBSCRIBER_STRATUM_INVALID' }, status: 400 });
    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [residencial.id])).toBe(0);

    const comercial = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('83000052', encryptionKey),
      customerSegment: CustomerSegment.SOHO,
      stratum: null,
    });
    const subscriberId = await TenantContext.run(context(), () =>
      conversion.createFromExpediente(comercial.id, actorId),
    );
    const rows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT stratum, customer_segment, vat_treatment FROM subscribers WHERE id = $1', [
        subscriberId,
      ]),
    )) as Array<{ stratum: number | null; customer_segment: string; vat_treatment: string }>;
    expect(rows).toEqual([{ stratum: null, customer_segment: 'SOHO', vat_treatment: 'STANDARD' }]);

    // Pasar el comercial a residencial sin estrato lo rechaza el CHECK; un segmento NULL, el NOT NULL.
    await expect(
      runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.query("UPDATE subscribers SET customer_segment = 'RESIDENTIAL' WHERE id = $1", [
          subscriberId,
        ]),
      ),
    ).rejects.toMatchObject({
      driverError: { code: '23514', constraint: 'chk_subscriber_person_fields' },
    });
    await expect(
      runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.query('UPDATE subscribers SET customer_segment = NULL WHERE id = $1', [subscriberId]),
      ),
    ).rejects.toMatchObject({ driverError: { code: '23502' } });
  });

  it('convierte dos veces con las mismas filas de autorización por sourceRef', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente(
      { documentNumberEncrypted: encryptAes256Gcm('83000002', encryptionKey) },
      { consentChannel: ConsentChannel.TELEFONO },
    );

    const [first, second] = await TenantContext.run(context(), async () => [
      await conversion.createFromExpediente(expediente.id, actorId),
      await conversion.createFromExpediente(expediente.id, actorId),
    ]);

    expect(first).toBe(second);
    expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(1);
    const sourceConsents = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT id FROM consent_records WHERE expediente_id = $1', [expediente.id]),
    )) as Array<{ id: string }>;
    const convertedAuthorization = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT channel, kind FROM data_authorizations WHERE source_ref = $1', [
        `consent_records:${sourceConsents[0]?.id}`,
      ]),
    )) as Array<{ channel: string; kind: string }>;
    expect(convertedAuthorization).toEqual([{ channel: ConsentChannel.TELEFONO, kind: 'GRANT' }]);
    expect(
      await countRows('data_authorizations', 'WHERE source_ref = $1', [
        `consent_records:${sourceConsents[0]?.id}`,
      ]),
    ).toBe(1);
  });

  it('conserva un canal histórico fuera del catálogo como LEGACY_IMPORT', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('83000006', encryptionKey),
    });

    await TenantContext.run(context(), () =>
      conversion.createFromExpediente(expediente.id, actorId),
    );

    const [authorization] = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        `SELECT da.channel, da.kind
         FROM data_authorizations da
         JOIN consent_records cr
           ON da.source_ref = 'consent_records:' || cr.id::text
         WHERE cr.expediente_id = $1`,
        [expediente.id],
      ),
    )) as Array<{ channel: string; kind: string }>;
    expect(authorization).toEqual({ channel: 'WEB', kind: 'LEGACY_IMPORT' });
  });

  it('rechaza alta directa sin autorización contractual con 422', async () => {
    const auditService = makeAuditService();
    const subscribersService = makeSubscribersService(auditService);
    const before = await countRows('subscribers');

    await expect(
      TenantContext.run(context(), () =>
        subscribersService.create(
          {
            personType: PersonType.NATURAL,
            customerSegment: CustomerSegment.RESIDENTIAL,
            documentType: 'CC',
            documentNumber: '83000003',
            firstName: 'Titular',
            lastName: 'Sintético',
            stratum: 2,
            email: 'signup@example.test',
            phone: '3000000003',
            address: 'Dirección sintética',
          },
          actorId,
        ),
      ),
    ).rejects.toMatchObject({
      response: { code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED' },
      status: 422,
    });
    expect(await countRows('subscribers')).toBe(before);
  });

  it('consulta las marcas una sola vez por página del listado de suscriptores', async () => {
    const auditService = makeAuditService();
    const marksAdapter = new PrivacyMarksAdapter(dataSource);
    const marksSpy = jest.spyOn(marksAdapter, 'activeMarks');
    const subscribersService = makeSubscribersService(auditService, marksAdapter);
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      subscribersService,
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('83000004', encryptionKey),
    });
    const subscriberId = await TenantContext.run(context(), () =>
      conversion.createFromExpediente(expediente.id, actorId),
    );
    await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query("UPDATE subscribers SET status = 'CANCELLED', activated_at = now() WHERE id = $1", [
        subscriberId,
      ]),
    );

    const page = await TenantContext.run(context(), () =>
      subscribersService.findAll({ page: 1, limit: 20 }),
    );

    expect(marksSpy).toHaveBeenCalledTimes(1);
    expect(marksSpy).toHaveBeenCalledWith(expect.arrayContaining([expect.any(String)]));
    expect(page.data[0]?.privacyMarks).toEqual([]);
  });

  it('suspende contratos del Party en una transacción y emite eventos después del commit', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('83000005', encryptionKey),
    });
    const subscriberId = await TenantContext.run(context(), () =>
      conversion.createFromExpediente(expediente.id, actorId),
    );
    const subscriber = await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.findOneOrFail(Subscriber, { where: { id: subscriberId } }),
    );
    const contract = await persistContract(subscriber.id, ContractStatus.ACTIVE);
    const eventEmitter = new EventEmitter2();
    const emitted: Array<Record<string, unknown>> = [];
    eventEmitter.on('crm.contract.suspended', (event: Record<string, unknown>) =>
      emitted.push(event),
    );
    const adapter = new CrmContractImpersonationAdapter(
      dataSource,
      eventEmitter,
      makeAuditService(),
    );

    await TenantContext.run(context(), () =>
      runInTenantSchema(dataSource, testSchemaName, async (qr) => {
        const result = await adapter.suspendForImpersonation(
          {
            partyId: subscriber.partyId!,
            contractIds: [contract.id],
            requestId: randomUUID(),
            actorId,
          },
          { manager: qr.manager },
        );
        expect(result.suspendedContractIds).toEqual([contract.id]);
        expect(emitted).toHaveLength(0);
      }),
    );

    const persisted = await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.findOneOrFail(Contract, { where: { id: contract.id } }),
    );
    expect(persisted.status).toBe(ContractStatus.SUSPENDED);
    expect(emitted).toMatchObject([
      { partyId: subscriber.partyId, contractId: contract.id, reason: 'SUPLANTACION' },
    ]);
    const auditRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query(
        "SELECT new_value FROM audit_logs WHERE entity_type = 'Contract' AND entity_id = $1",
        [contract.id],
      ),
    )) as Array<{ new_value: { reason?: string } }>;
    expect(auditRows.at(-1)?.new_value.reason).toBe('SUPLANTACION');
  });

  it('rechaza contrato ajeno con rollback y sin evento de suspensión', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const firstExpediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('83000006', encryptionKey),
    });
    const secondExpediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('83000007', encryptionKey),
    });
    const firstId = await TenantContext.run(context(), () =>
      conversion.createFromExpediente(firstExpediente.id, actorId),
    );
    const secondId = await TenantContext.run(context(), () =>
      conversion.createFromExpediente(secondExpediente.id, actorId),
    );
    const first = await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.findOneOrFail(Subscriber, { where: { id: firstId } }),
    );
    const second = await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.findOneOrFail(Subscriber, { where: { id: secondId } }),
    );
    const ownContract = await persistContract(first.id, ContractStatus.ACTIVE);
    const foreignContract = await persistContract(second.id, ContractStatus.ACTIVE);
    const eventEmitter = new EventEmitter2();
    const emitted = jest.fn();
    eventEmitter.on('crm.contract.suspended', emitted);
    const adapter = new CrmContractImpersonationAdapter(
      dataSource,
      eventEmitter,
      makeAuditService(),
    );

    await expect(
      TenantContext.run(context(), () =>
        runInTenantSchema(dataSource, testSchemaName, (qr) =>
          adapter.suspendForImpersonation(
            {
              partyId: first.partyId!,
              contractIds: [ownContract.id, foreignContract.id],
              requestId: randomUUID(),
              actorId,
            },
            { manager: qr.manager },
          ),
        ),
      ),
    ).rejects.toMatchObject({
      response: { code: 'IMPERSONATION_CONTRACT_NOT_OWNED' },
      status: 422,
    });

    const statusRows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.query('SELECT id, status FROM contracts WHERE id = ANY($1::uuid[])', [
        [ownContract.id, foreignContract.id],
      ]),
    )) as Array<{ id: string; status: ContractStatus }>;
    expect(statusRows.every((row) => row.status === ContractStatus.ACTIVE)).toBe(true);
    expect(emitted).not.toHaveBeenCalled();
  });

  it('expone el estado contractual para las reglas de conservación', async () => {
    const auditService = makeAuditService();
    const conversion = new SubscriberCreationService(
      dataSource,
      testConfig,
      makeSubscribersService(auditService),
      new EventEmitter2(),
      auditService,
    );
    const expediente = await createExpediente({
      documentNumberEncrypted: encryptAes256Gcm('83000008', encryptionKey),
    });
    const subscriberId = await TenantContext.run(context(), () =>
      conversion.createFromExpediente(expediente.id, actorId),
    );
    const subscriber = await runInTenantSchema(dataSource, testSchemaName, (qr) =>
      qr.manager.findOneOrFail(Subscriber, { where: { id: subscriberId } }),
    );
    const open = await persistContract(subscriber.id, ContractStatus.ACTIVE);
    await persistContract(subscriber.id, ContractStatus.TERMINATED);
    const standing = await TenantContext.run(context(), () =>
      runInTenantSchema(dataSource, testSchemaName, (qr) =>
        new CrmContractStandingReadAdapter({} as never).standing(subscriber.partyId!, {
          manager: qr.manager,
          document: null,
        }),
      ),
    );
    expect(standing.openContractIds).toEqual([open.id]);
    expect(standing.lastTerminatedAt).toEqual(expect.any(String));
  });

  describe('el titular manda (ADR-094 §D2)', () => {
    const recordHolderFact = (partyId: string, granted: boolean) =>
      TenantContext.run(context(), () =>
        runInTenantSchema(dataSource, testSchemaName, (qr) =>
          new PrivacyAuthorizationAdapter(dataSource).record(
            {
              partyId,
              purpose: 'TRATAMIENTO_CONTRACTUAL',
              granted,
              channel: ConsentChannel.PRESENCIAL,
              legalTextId: '00000000-0000-4000-8000-000000000099',
              actorId,
            },
            { ip: null, userAgent: null, manager: qr.manager },
          ),
        ),
      );

    const partyOf = async (expedienteId: string) => {
      const rows = (await runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.query('SELECT party_id FROM subscribers WHERE expediente_id = $1', [expedienteId]),
      )) as Array<{ party_id: string }>;
      return rows[0]!.party_id;
    };

    /** Oportunidad A convertida y oportunidad B del mismo titular, ya aceptada y en «Listo». */
    async function arrangeSecondOpportunity(documentNumber: string) {
      const first = await arrangeAuthorizations(documentNumber);
      await first.register(ConsentStatus.ACEPTADO);
      await first.ready();
      await first.convert();
      const second = await arrangeAuthorizations(documentNumber);
      await second.register(ConsentStatus.ACEPTADO);
      await second.ready();
      return { second, partyId: await partyOf(first.id) };
    }

    const totals = async () => ({
      subscribers: await countRows('subscribers'),
      authorizations: await countRows('data_authorizations'),
    });

    const refusedByHolder = {
      status: 422,
      response: {
        code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
        reason: 'HOLDER_AUTHORIZATION_MISSING',
      },
    };

    it('un retiro posterior a la aceptación en B impide convertir y no deja filas', async () => {
      const { second, partyId } = await arrangeSecondOpportunity('83000041');
      await recordHolderFact(partyId, false);
      const before = await totals();

      await expect(second.convert()).rejects.toMatchObject(refusedByHolder);

      expect(await totals()).toEqual(before);
      expect(await authorizationRows(second.id)).toEqual([]);
    });

    it('una aceptación en B posterior al retiro sí convierte', async () => {
      const first = await arrangeAuthorizations('83000042');
      await first.register(ConsentStatus.ACEPTADO);
      await first.ready();
      await first.convert();
      await recordHolderFact(await partyOf(first.id), false);

      const second = await arrangeAuthorizations('83000042');
      await second.register(ConsentStatus.ACEPTADO);
      await second.ready();
      await second.convert();

      expect(await countRows('subscribers', 'WHERE expediente_id = $1', [second.id])).toBe(1);
    });

    /** Lanza `decide` con un retiro del titular escrito y aún sin confirmar; luego confirma. */
    async function decideDuringRevocation(partyId: string, decide: () => Promise<unknown>) {
      const revocation = dataSource.createQueryRunner();
      await revocation.connect();
      await revocation.startTransaction();
      try {
        await revocation.query(`SET LOCAL search_path TO "${testSchemaName}", public`);
        await TenantContext.run(context(), () =>
          new PrivacyAuthorizationAdapter(dataSource).record(
            {
              partyId,
              purpose: 'TRATAMIENTO_CONTRACTUAL',
              granted: false,
              channel: ConsentChannel.PRESENCIAL,
              legalTextId: '00000000-0000-4000-8000-000000000099',
              actorId,
            },
            { ip: null, userAgent: null, manager: revocation.manager },
          ),
        );
        const outcome = decide().then(
          () => 'aceptado',
          (error: unknown) => error,
        );
        let waiting = 0;
        for (let attempt = 0; attempt < 100 && waiting === 0; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          const rows = (await dataSource.query(
            "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
          )) as Array<{ n: number }>;
          waiting = rows[0]!.n;
        }
        expect(waiting).toBeGreaterThan(0);
        await revocation.commitTransaction();
        return await outcome;
      } finally {
        if (revocation.isTransactionActive) await revocation.rollbackTransaction();
        await revocation.release();
      }
    }

    it('un retiro que se confirma durante la conversión no se cuela', async () => {
      const { second, partyId } = await arrangeSecondOpportunity('83000043');

      expect(await decideDuringRevocation(partyId, () => second.convert())).toMatchObject(
        refusedByHolder,
      );
      expect(await countRows('subscribers', 'WHERE expediente_id = $1', [second.id])).toBe(0);
    });

    it('un retiro que se confirma durante la reactivación no se cuela', async () => {
      const { subscribersService, expediente } = await arrangeDiscardedClose('83000046');

      expect(
        await decideDuringRevocation(await partyOf(expediente.id), () =>
          TenantContext.run(context(), () =>
            subscribersService.reactivateProspectFromExpediente(expediente.id, actorId),
          ),
        ),
      ).toMatchObject({ response: { reason: 'REACTIVATION_AUTHORIZATION_MISSING' } });
    });

    const reactivationState = (expedienteId: string, subscriberId: string) =>
      runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.query(
          `SELECT e.status::text AS expediente, e.previous_status::text AS previous,
                  s.status::text AS subscriber, s.activated_at,
                  (SELECT count(*)::int FROM status_changes c WHERE c.expediente_id = e.id) AS history,
                  (SELECT count(*)::int FROM audit_logs a
                    WHERE a.entity_id IN (e.id::text, s.id::text)) AS audits
             FROM expediente_records e JOIN subscribers s ON s.id = $2 WHERE e.id = $1`,
          [expedienteId, subscriberId],
        ),
      );

    const refusedReactivation = {
      status: 422,
      response: {
        code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
        reason: 'REACTIVATION_AUTHORIZATION_MISSING',
      },
    };

    it('con el retiro no reactiva nada y con una autorización nueva sí', async () => {
      const { expedienteService, subscribersService, expediente, subscriber } =
        await arrangeDiscardedClose('83000044');
      const partyId = await partyOf(expediente.id);
      await recordHolderFact(partyId, false);
      const before = await reactivationState(expediente.id, subscriber.id);
      const reactivate = () =>
        TenantContext.run(context(), () =>
          expedienteService.reactivate(expediente.id, actorId, { canCloseByException: true }),
        );

      await expect(reactivate()).rejects.toMatchObject(refusedReactivation);
      for (const entry of ['activateFromExpediente', 'reactivateProspectFromExpediente'] as const) {
        await expect(
          TenantContext.run(context(), () => subscribersService[entry](expediente.id, actorId)),
        ).rejects.toMatchObject(refusedReactivation);
      }
      expect(await reactivationState(expediente.id, subscriber.id)).toEqual(before);

      await recordHolderFact(partyId, true);
      await reactivate();
      const persisted = await TenantContext.run(context(), () =>
        subscribersService.findById(subscriber.id),
      );
      expect(persisted.status).toBe(SubscriberStatus.ACTIVE);
    });

    it.each([
      ['83000047', ExpedienteStatus.LISTO_PARA_INSTALACION],
      ['83000048', ExpedienteStatus.INSTALACION_AGENDADA],
      ['83000049', ExpedienteStatus.CLIENTE_ACTIVO],
    ])('%s: con el retiro no reactiva desde %s', async (documentNumber, previousStatus) => {
      const { expedienteService, expediente, subscriber } =
        await arrangeDiscardedClose(documentNumber);
      // Con visita vigente, «Instalación agendada» no degrada a «Listo».
      Object.assign(expedienteService, {
        installationVisits: { getInstallationVisitState: async () => ({ state: 'ACTIVE' }) },
      });
      await runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.query('UPDATE expediente_records SET previous_status = $2 WHERE id = $1', [
          expediente.id,
          previousStatus,
        ]),
      );
      await recordHolderFact(await partyOf(expediente.id), false);
      const before = await reactivationState(expediente.id, subscriber.id);

      await expect(
        TenantContext.run(context(), () =>
          expedienteService.reactivate(expediente.id, actorId, { canCloseByException: true }),
        ),
      ).rejects.toMatchObject(refusedReactivation);
      expect(await reactivationState(expediente.id, subscriber.id)).toEqual(before);
    });

    /** Suscriptor en LEAD, con o sin oportunidad, cuyo titular ya autorizó. */
    async function arrangeLead(documentNumber: string, linked: boolean) {
      const auditService = makeAuditService();
      const subscribersService = makeSubscribersService(auditService);
      const eventEmitter = new EventEmitter2();
      const conversion = new SubscriberCreationService(
        dataSource,
        testConfig,
        subscribersService,
        new EventEmitter2(),
        auditService,
      );
      eventEmitter.on('crm.expediente.ready-for-installation', (event) =>
        conversion.handleExpedienteReadyForInstallation(event),
      );
      const expedienteService = makeExpedienteService(
        auditService,
        subscribersService,
        eventEmitter,
      );
      const expediente = await createExpediente({
        status: ExpedienteStatus.PRECALIFICADO,
        documentNumberEncrypted: encryptAes256Gcm(documentNumber, encryptionKey),
      });
      const subscriber = await TenantContext.run(context(), () =>
        subscribersService.create(
          {
            personType: PersonType.NATURAL,
            customerSegment: CustomerSegment.RESIDENTIAL,
            documentType: DocumentType.CC,
            documentNumber,
            firstName: 'Persona B5',
            lastName: 'Prospecto',
            stratum: 2,
            phone: '3000000003',
            address: 'Dirección sintética',
            ...(linked ? { expedienteId: expediente.id } : {}),
            initialStatus: SubscriberStatus.LEAD,
            authorizationChannel: ConsentChannel.PRESENCIAL,
            authorizations: [
              {
                purpose: 'TRATAMIENTO_CONTRACTUAL',
                granted: true,
                legalTextId: '00000000-0000-4000-8000-000000000099',
              },
            ],
          },
          actorId,
        ),
      );
      const status = () =>
        TenantContext.run(context(), () => subscribersService.findById(subscriber.id)).then(
          (row) => row.status,
        );
      return { subscribersService, expedienteService, expediente, subscriber, status };
    }

    const failures = (expedienteId: string) =>
      runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.query(
          'SELECT error_code, resolved_at FROM crm_conversion_failures WHERE expediente_id = $1',
          [expedienteId],
        ),
      );

    it('un LEAD ligado con retiro sigue en LEAD, deja el fallo y el reintento lo resuelve', async () => {
      const lead = await arrangeLead('83000050', true);
      await recordHolderFact(lead.subscriber.partyId!, false);

      await TenantContext.run(context(), () =>
        lead.expedienteService.transitionStatus(
          lead.expediente.id,
          { targetStatus: ExpedienteStatus.LISTO_PARA_INSTALACION },
          actorId,
        ),
      );
      expect(await lead.status()).toBe(SubscriberStatus.LEAD);
      expect(await failures(lead.expediente.id)).toEqual([
        { error_code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED', resolved_at: null },
      ]);

      await recordHolderFact(lead.subscriber.partyId!, true);
      await expect(
        TenantContext.run(context(), () =>
          lead.expedienteService.retryConversionEvent(lead.expediente.id, actorId),
        ),
      ).resolves.toMatchObject({ retried: true, resolved: true });
      expect(await lead.status()).toBe(SubscriberStatus.PROSPECT);
    });

    it('un LEAD sin oportunidad califica aunque el titular haya retirado', async () => {
      const lead = await arrangeLead('83000051', false);
      await recordHolderFact(lead.subscriber.partyId!, false);

      await TenantContext.run(context(), () =>
        lead.subscribersService.transitionStatus(
          lead.subscriber.id,
          SubscriberStatus.PROSPECT,
          null,
          actorId,
        ),
      );
      expect(await lead.status()).toBe(SubscriberStatus.PROSPECT);
    });

    it('un cancelado antiguo sin ninguna autorización registrada no se reactiva', async () => {
      const record = jest
        .spyOn(PrivacyAuthorizationAdapter.prototype, 'record')
        .mockResolvedValueOnce({ authorizationId: actorId, created: false });
      const { expedienteService, expediente, subscriber } = await arrangeDiscardedClose('83000045');
      record.mockRestore();
      expect(
        await countRows('data_authorizations', 'WHERE party_id = $1', [
          await partyOf(expediente.id),
        ]),
      ).toBe(0);
      const before = await reactivationState(expediente.id, subscriber.id);

      await expect(
        TenantContext.run(context(), () =>
          expedienteService.reactivate(expediente.id, actorId, { canCloseByException: true }),
        ),
      ).rejects.toMatchObject(refusedReactivation);
      expect(await reactivationState(expediente.id, subscriber.id)).toEqual(before);
    });
  });

  describe('alta sobre un tercero con datos bloqueados', () => {
    const blockedResponse = {
      status: 409,
      response: {
        code: 'PRIVACY_DATA_BLOCKED',
        message: 'Los datos de esta persona o empresa están bloqueados. No es posible registrarla.',
      },
    };
    const authorization = {
      authorizationChannel: ConsentChannel.PRESENCIAL,
      authorizations: [
        {
          purpose: 'TRATAMIENTO_CONTRACTUAL' as const,
          granted: true,
          legalTextId: '00000000-0000-4000-8000-000000000099',
        },
      ],
    };
    const rolesOf = (partyId: string) => countRows('party_role', 'WHERE party_id = $1', [partyId]);
    const totals = async () => [
      await countRows('subscribers'),
      await countRows('party'),
      await countRows('party_role'),
    ];
    const block = (partyId: string) =>
      runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.query(
          `INSERT INTO party_privacy_marks (party_id, mark, event)
           VALUES ($1, 'DATOS_BLOQUEADOS', 'OPEN')`,
          [partyId],
        ),
      );
    const blockedParty = async (documentNumber: string) => {
      const party = await persistParty(documentNumber, { displayName: 'Persona reservada' });
      await block(party.id);
      return party;
    };
    const naturalInput = (documentNumber: string) => ({
      personType: PersonType.NATURAL,
      customerSegment: CustomerSegment.RESIDENTIAL,
      documentType: DocumentType.CC,
      documentNumber,
      firstName: 'Titular',
      lastName: 'Sintético',
      stratum: 2,
      phone: '3000000004',
      address: 'Dirección sintética',
      ...authorization,
    });
    const companyInput = (nit: string, representative: string) => ({
      personType: PersonType.JURIDICA,
      customerSegment: CustomerSegment.PYME,
      nit,
      nitVerificationDigit: calculateNitVerificationDigit(nit),
      businessName: 'Empresa sintética SAS',
      phone: '3000000005',
      address: 'Dirección sintética',
      legalRepresentative: {
        fullName: 'Representante Sintético',
        documentType: DocumentType.CC,
        documentNumber: representative,
      },
      ...authorization,
    });
    const service = () => makeSubscribersService(makeAuditService());

    it('el alta manual responde 409 sin suscriptor, rol ni tercero nuevo', async () => {
      const party = await blockedParty('87000001');
      const before = await totals();

      await expect(
        TenantContext.run(context(), () => service().create(naturalInput('87000001'), actorId)),
      ).rejects.toMatchObject(blockedResponse);

      expect(await totals()).toEqual(before);
      expect(await rolesOf(party.id)).toBe(0);
    });

    it('un representante legal bloqueado deshace también el tercero de la empresa', async () => {
      await blockedParty('87000002');
      const before = await totals();

      await expect(
        TenantContext.run(context(), () =>
          service().create(companyInput('900870002', '87000002'), actorId),
        ),
      ).rejects.toMatchObject(blockedResponse);

      expect(await totals()).toEqual(before);
    });

    it('asignar un representante legal bloqueado al editar no cambia el suscriptor', async () => {
      const party = await blockedParty('87000003');
      const subscribers = service();
      const created = await TenantContext.run(context(), () =>
        subscribers.create(companyInput('900870003', '87000013'), actorId),
      );
      const before = await totals();

      await expect(
        TenantContext.run(context(), () =>
          subscribers.update(
            created.id,
            {
              legalRepresentative: companyInput('900870003', '87000003').legalRepresentative!,
            },
            actorId,
          ),
        ),
      ).rejects.toMatchObject(blockedResponse);

      expect(await totals()).toEqual(before);
      expect(await rolesOf(party.id)).toBe(0);
      expect(
        await countRows('subscribers', 'WHERE id = $1 AND legal_representative_party_id = $2', [
          created.id,
          party.id,
        ]),
      ).toBe(0);
    });

    it('la conversión deja el fallo con su código y no crea suscriptor ni rol', async () => {
      const party = await blockedParty('87000004');
      const auditService = makeAuditService();
      const subscribers = makeSubscribersService(auditService);
      const eventEmitter = new EventEmitter2();
      const conversion = new SubscriberCreationService(
        dataSource,
        testConfig,
        subscribers,
        eventEmitter,
        auditService,
      );
      eventEmitter.on(
        'crm.expediente.ready-for-installation',
        (event: ExpedienteReadyForInstallationEvent) =>
          conversion.handleExpedienteReadyForInstallation(event),
      );
      const expedienteService = makeExpedienteService(auditService, subscribers, eventEmitter);
      const expediente = await createExpediente(
        {
          status: ExpedienteStatus.PRECALIFICADO,
          documentNumberEncrypted: encryptAes256Gcm('87000004', encryptionKey),
        },
        { withTreatmentConsent: false },
      );
      await captureTreatmentConsent(expediente.id);

      await TenantContext.run(context(), () =>
        expedienteService.transitionStatus(
          expediente.id,
          { targetStatus: ExpedienteStatus.LISTO_PARA_INSTALACION },
          actorId,
        ),
      );

      const failure = await runInTenantSchema(dataSource, testSchemaName, (qr) =>
        qr.manager.findOne(CrmConversionFailure, { where: { expedienteId: expediente.id } }),
      );
      expect(failure).toMatchObject({ errorCode: 'PRIVACY_DATA_BLOCKED', resolvedAt: null });
      expect(await countRows('subscribers', 'WHERE expediente_id = $1', [expediente.id])).toBe(0);
      expect(await rolesOf(party.id)).toBe(0);
    });
  });
});
