import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { DataSource } from 'typeorm';
import {
  AcquisitionChannel,
  AuditAction,
  ConsentStatus,
  ConsentType,
  CustomerSegment,
  ExpedienteStatus,
  PersonType,
  SubscriberStatus,
  TechnicalViabilityResult,
} from '@iwana/shared';
import { AuditService } from '../../../audit/audit.service';
import { CompletenessCalculator } from '../completeness-calculator.service';
import { CrmActorReadPort } from '../../ports/crm-actor-read.port';
import { SubscribersService } from '../../subscribers/subscribers.service';
import { IPrivacyLegalTextReadPort } from '../../../privacy/ports/privacy-legal-text-read.port';
import { IPrivacyPurposeReadPort } from '../../../privacy/ports/privacy-purpose-read.port';
import { WfmInstallationVisitReadPort } from '../../../wfm/ports/wfm-installation-visit-read.port';
import { UpdateSectionDto, ExpedienteSection } from '../dto/update-section.dto';
import { hashDocumentNumber } from '../../../../common/crypto/hash-document.util';
import { hmacPii } from '../../../../common/crypto/pii-hash-key.util';
import { ExpedienteRecord } from '../entities/expediente-record.entity';
import { ConsentRecord } from '../entities/consent-record-v2.entity';
import { StatusChange } from '../entities/status-change.entity';
import { ContactAttempt } from '../entities/contact-attempt.entity';
import { SalesAttribution } from '../../attributions/entities/sales-attribution.entity';
import { OperationalResponsibilityHistory } from '../../responsibilities/entities/operational-responsibility-history.entity';
import { ExpedienteService } from '../expediente.service';
import { CreateConsentSchema } from '../dto/create-consent.dto';

jest.mock('node:fs/promises', () => ({
  mkdir: jest.fn().mockResolvedValue(undefined),
  writeFile: jest.fn().mockResolvedValue(undefined),
  access: jest.fn().mockResolvedValue(undefined),
  rename: jest.fn().mockResolvedValue(undefined),
  unlink: jest.fn().mockResolvedValue(undefined),
}));

const mockRunInTenantSchema = jest.fn();
const mockTenantContextGetOrThrow = jest.fn();

function buildAuditQueryBuilderMock() {
  const queryBuilder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue([]),
    getRawOne: jest.fn().mockResolvedValue({ count: '0' }),
  };
  return queryBuilder;
}

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return {
    ...actual,
    runInTenantSchema: (...args: Parameters<typeof mockRunInTenantSchema>) =>
      mockRunInTenantSchema(...args),
    TenantContext: {
      getOrThrow: () => mockTenantContextGetOrThrow(),
    },
  };
});

describe('ExpedienteService', () => {
  let service: ExpedienteService;

  // Clave sintética inyectada por ConfigService (el mock de getOrThrow la devuelve
  // para cualquier clave). R8: las expectativas usan esta clave explícita, nunca
  // el respaldo de process.env, para que el spec sea hermético al entorno.
  const TEST_PII_HASH_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const testPiiHashKey = Buffer.from(TEST_PII_HASH_KEY_HEX, 'hex');

  const auditServiceMock = {
    log: jest.fn().mockResolvedValue(undefined),
  };

  const completenessCalculatorMock = {
    calculate: jest.fn(),
    calculateBatch: jest.fn(),
  };

  const crmActorReadPortMock = {
    findById: jest.fn(),
    findByIds: jest.fn(),
  };

  const eventEmitterMock = {
    emitAsync: jest.fn().mockResolvedValue([]),
  };

  const subscribersServiceMock = {
    findSummaryByExpedienteId: jest.fn(),
    findByExpedienteId: jest.fn(),
    existsByExpedienteId: jest.fn(),
    assertCanReactivateFromExpediente: jest.fn(),
  };

  const privacyLegalTextReadPortMock = {
    current: jest.fn().mockResolvedValue({
      id: 'legal-1',
      version: 'legal-v2',
      sha256: 'a'.repeat(64),
    }),
    findByVersion: jest.fn(),
  };
  const privacyPurposeReadPortMock = {
    enabledPurposes: jest.fn().mockResolvedValue(['TRATAMIENTO_CONTRACTUAL', 'CONTACTO_COMERCIAL']),
  };

  const installationVisitsMock = {
    getInstallationVisitState: jest.fn(),
    listInstallationVisitHistory: jest.fn().mockResolvedValue([]),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    installationVisitsMock.getInstallationVisitState.mockResolvedValue({ state: 'NONE' });
    mockRunInTenantSchema.mockReset();
    subscribersServiceMock.findSummaryByExpedienteId.mockReset();
    // calculateBatch default: retorna mapa básico para findAll
    completenessCalculatorMock.calculateBatch.mockImplementation(
      async (_manager: unknown, _schema: string, ids: string[]) =>
        new Map(
          ids.map((id) => [
            id,
            { commercial: 0, legal: 0, technical: 0, operational: 0, overall: 0 },
          ]),
        ),
    );
    mockTenantContextGetOrThrow.mockReturnValue({
      tenantId: 'ten-1',
      schemaName: 'tenant_test',
      tenantSlug: 'iwana',
    });
    crmActorReadPortMock.findById.mockImplementation(async (_schemaName: string, actorId: string) =>
      resolveActor(actorId),
    );
    crmActorReadPortMock.findByIds.mockImplementation(
      async (_schemaName: string, actorIds: string[]) =>
        actorIds
          .map((actorId) => resolveActor(actorId))
          .filter((actor): actor is NonNullable<typeof actor> => actor !== null),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExpedienteService,
        { provide: DataSource, useValue: {} },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest
              .fn()
              .mockReturnValue('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
          },
        },
        { provide: AuditService, useValue: auditServiceMock },
        { provide: CompletenessCalculator, useValue: completenessCalculatorMock },
        { provide: CrmActorReadPort, useValue: crmActorReadPortMock },
        { provide: EventEmitter2, useValue: eventEmitterMock },
        { provide: SubscribersService, useValue: subscribersServiceMock },
        { provide: IPrivacyLegalTextReadPort, useValue: privacyLegalTextReadPortMock },
        { provide: IPrivacyPurposeReadPort, useValue: privacyPurposeReadPortMock },
        { provide: WfmInstallationVisitReadPort, useValue: installationVisitsMock },
      ],
    }).compile();

    service = module.get<ExpedienteService>(ExpedienteService);
  });

  it('crea el expediente con actor real y sincroniza completitud', async () => {
    const expediente = buildExpediente({
      id: 'exp-1',
      fullName: '  Cliente Demo  ',
      source: '  Referido  ',
      createdBy: 'user-1',
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          create: (_entity: unknown, data: Record<string, unknown>) => data,
          save: async (_entity: unknown, data: Record<string, unknown>) => ({
            ...expediente,
            ...data,
            id: 'exp-1',
          }),
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => ({
            ...expediente,
            fullName: 'Cliente Demo',
            source: 'Referido',
            customerSegment: CustomerSegment.RESIDENTIAL,
            contactAttempts: [],
            consents: [],
            coverageChecks: [],
            statusChanges: [],
          }),
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 10,
      legal: 20,
      technical: 30,
      operational: 40,
      overall: 25,
    });

    const created = await service.create(
      {
        fullName: '  Cliente Demo  ',
        source: '  Referido  ',
        acquisitionChannel: AcquisitionChannel.REFERIDO_CLIENTE,
        customerSegment: CustomerSegment.RESIDENTIAL,
      },
      'user-1',
    );

    expect(created.id).toBe('exp-1');
    expect(created.createdBy).toBe('user-1');
    expect(created.customerSegment).toBe(CustomerSegment.RESIDENTIAL);
    expect(completenessCalculatorMock.calculate).toHaveBeenCalledWith('exp-1');
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.CREATE,
        entityId: 'exp-1',
        userId: 'user-1',
      }),
    );
  });

  it('no consulta tablas de usuario cuando el actor no tiene UUID', async () => {
    const resolveActorName = (
      service as unknown as {
        resolveActorName: (schemaName: string, userId: string) => Promise<string | null>;
      }
    ).resolveActorName.bind(service);

    const result = await resolveActorName('tenant_test', 'platform-sub-no-uuid');

    expect(result).toBeNull();
    expect(mockRunInTenantSchema).not.toHaveBeenCalled();
  });

  it('expone documentNumber en detalle autorizado', async () => {
    const encryptedDocument = encryptTestValue('900123456');
    const expediente = buildExpediente({
      id: 'exp-1',
      documentNumberEncrypted: encryptedDocument,
      documentType: 'NIT',
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );

    const result = await service.findById('exp-1');
    expect((result as any).documentNumber).toBe('900123456');
    expect(result.documentNumberEncrypted).toBe(encryptedDocument);
  });

  it('expone altContactPhone en detalle autorizado cuando existe cifrado', async () => {
    const encryptedAltPhone = encryptTestValue('3005556677');
    const expediente = buildExpediente({
      id: 'exp-alt-phone',
      altContactPhoneEncrypted: encryptedAltPhone,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );

    const result = await service.findById('exp-alt-phone');
    expect((result as any).altContactPhone).toBe('3005556677');
    expect(result.altContactPhoneEncrypted).toBe(encryptedAltPhone);
  });

  it('expone siteContactPhone en detalle autorizado cuando existe cifrado', async () => {
    const encryptedSitePhone = encryptTestValue('3014445566');
    const expediente = buildExpediente({
      id: 'exp-site-phone',
      siteContactPhoneEncrypted: encryptedSitePhone,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );

    const result = await service.findById('exp-site-phone');
    expect((result as any).siteContactPhone).toBe('3014445566');
    expect(result.siteContactPhoneEncrypted).toBe(encryptedSitePhone);
  });

  it('usa progreso 100 en detalle cuando comercial, legal y tecnica estan al 100%', async () => {
    const expediente = buildExpediente({
      id: 'exp-progress-detail',
      personType: 'PERSONA_NATURAL',
      firstName: 'Andres',
      lastName: 'Orjuela',
      documentType: 'CC',
      documentNumberEncrypted: encryptTestValue('123456789'),
      phonePrimaryEncrypted: encryptTestValue('3001112233'),
      emailPrimaryEncrypted: encryptTestValue('demo@test.com'),
      department: 'CUNDINAMARCA',
      municipality: 'EL_COLEGIO',
      address: 'Calle 1 # 2-3',
      postalCode: '252601',
      stratum: 2,
      neighborhood: 'Centro',
      latitude: 4.58,
      longitude: -74.44,
      interestedPlanId: 'plan-1',
      acquisitionChannel: 'OTRO' as any,
      feasibility: 'VIABLE' as any,
      candidateTechnologies: ['FIBER'] as any,
      availableTechnology: 'FIBER' as any,
      technicalConfidence: 'HIGH' as any,
      evaluationSource: 'MAP' as any,
      identityVerified: 'VERIFICADO',
      legalComplianceStatus: 'AUTORIZADO',
      documentSupports: {
        identity_document: { versions: [{ id: 'v1' }] },
        utility_bill: { versions: [{ id: 'v2' }] },
      } as any,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 100,
      legal: 100,
      technical: 100,
      operational: 0,
      overall: 75,
    });

    const result = await service.findById('exp-progress-detail');

    expect((result as any).pipelineProgress).toBe(75);
  });

  it('audita acceso autorizado al Documento visible sin persistir el valor plano', async () => {
    const encryptedDocument = encryptTestValue('900123456');
    const expediente = buildExpediente({
      id: 'exp-1',
      documentNumberEncrypted: encryptedDocument,
      documentType: 'NIT',
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );

    await service.findById('exp-1');

    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: expect.anything(),
        entityId: 'exp-1',
      }),
    );
    expect(auditServiceMock.log).not.toHaveBeenCalledWith(
      expect.objectContaining({
        newValue: expect.objectContaining({ documentNumber: '900123456' }),
      }),
    );
  });

  it('actualiza la seccion de contacto cifrando datos sensibles y recalculando completitud', async () => {
    const expediente = buildExpediente({ id: 'exp-2' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 80,
      legal: 50,
      technical: 40,
      operational: 30,
      overall: 50,
    });

    const updated = await service.updateSection(
      'exp-2',
      {
        section: ExpedienteSection.CONTACT,
        data: { phonePrimary: '3001112233', emailPrimary: 'demo@test.com' },
      } satisfies UpdateSectionDto,
      'user-2',
    );

    expect(updated.phonePrimaryEncrypted).toMatch(/^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/);
    expect(updated.emailPrimaryEncrypted).toMatch(/^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/);
    expect(updated.phonePrimaryEncrypted).not.toContain('3001112233');
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.UPDATE,
        entityId: 'exp-2',
        userId: 'user-2',
      }),
    );
  });

  it('persiste los campos opcionales de las secciones del expediente', async () => {
    const expediente = buildExpediente({ id: 'exp-secciones-completas' });
    const savedEntities: ExpedienteRecord[] = [];
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => {
            savedEntities.push(data);
            return data;
          },
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 80,
      legal: 50,
      technical: 40,
      operational: 30,
      overall: 50,
    });

    const contact = await service.updateSection(
      expediente.id,
      {
        section: ExpedienteSection.CONTACT,
        data: {
          phonePrimary: '3000000001',
          phoneSecondary: '3000000002',
          emailPrimary: 'primario@sintetico.invalid',
          emailSecondary: 'secundario@sintetico.invalid',
          altContactName: 'Contacto alterno sintético',
          altContactPhone: '3000000003',
          contactPreference: 'EMAIL',
          bestContactTime: '09:00-12:00',
        },
      },
      'user-1',
    );
    expect(contact.emailSecondary).toBe('secundario@sintetico.invalid');
    expect(contact.altContactName).toBe('Contacto alterno sintético');
    expect(contact.contactPreference).toBe('EMAIL');
    expect(contact.bestContactTime).toBe('09:00-12:00');

    const location = await service.updateSection(
      expediente.id,
      {
        section: ExpedienteSection.LOCATION,
        data: {
          address: 'Dirección sintética',
          municipality: 'Municipio sintético',
          department: 'Departamento sintético',
          postalCode: '00000',
          stratum: 2,
          neighborhood: 'Sector sintético',
          latitude: 4.5,
          longitude: -74,
          coordinatesSource: 'GEOCODING',
          coordinatesConfidence: 'HIGH',
          accessReferences: 'Referencia de acceso',
          zoneType: 'URBANA',
        },
      },
      'user-1',
    );
    expect(location).toEqual(
      expect.objectContaining({
        address: 'Dirección sintética',
        municipality: 'Municipio sintético',
        department: 'Departamento sintético',
        postalCode: '00000',
        stratum: 2,
        neighborhood: 'Sector sintético',
        coordinatesSource: 'GEOCODING',
        coordinatesConfidence: 'HIGH',
        accessReferences: 'Referencia de acceso',
        zoneType: 'URBANA',
      }),
    );

    const commercial = await service.updateSection(
      expediente.id,
      {
        section: ExpedienteSection.COMMERCIAL_INTEREST,
        data: {
          acquisitionChannel: AcquisitionChannel.WEB,
          sourceDetail: 'Campaña sintética',
          source: 'Fuente manual',
          interestedPlanId: 'plan-sintetico',
          additionalProductIds: ['product-1'],
          additionalServiceIds: ['service-1'],
          campaign: 'campaña prueba',
          casePriority: 'NORMAL',
          customerSegment: CustomerSegment.RESIDENTIAL,
          estimatedBudget: '50000',
          commercialNotes: 'Nota comercial sintética',
        },
      },
      'user-1',
    );
    expect(commercial).toEqual(
      expect.objectContaining({
        acquisitionChannel: AcquisitionChannel.WEB,
        source: 'Fuente manual',
        sourceDetail: 'Campaña sintética',
        interestedPlanId: 'plan-sintetico',
        additionalProductIds: ['product-1'],
        additionalServiceIds: ['service-1'],
        campaign: 'campaña prueba',
        casePriority: 'NORMAL',
        customerSegment: CustomerSegment.RESIDENTIAL,
        estimatedBudget: 50000,
        commercialNotes: 'Nota comercial sintética',
      }),
    );

    const technical = await service.updateSection(
      expediente.id,
      {
        section: ExpedienteSection.TECHNICAL_FEASIBILITY,
        data: {
          coverageResult: 'VIABLE',
          availableTechnology: 'FIBER',
          estimatedDistanceM: '120',
          feasibility: TechnicalViabilityResult.VIABLE,
          candidateTechnologies: ['FIBER', 'RADIO'],
          technicalConfidence: 'HIGH',
          evaluationSource: 'SITE_SURVEY',
          technicalObservations: 'Observación técnica sintética',
          estimatedEquipment: 'Router sintético',
        },
      },
      'user-1',
    );
    expect(technical).toEqual(
      expect.objectContaining({
        coverageResult: 'VIABLE',
        availableTechnology: 'FIBER',
        estimatedDistanceM: 120,
        feasibility: TechnicalViabilityResult.VIABLE,
        candidateTechnologies: ['FIBER', 'RADIO'],
        technicalConfidence: 'HIGH',
        evaluationSource: 'SITE_SURVEY',
        technicalObservations: 'Observación técnica sintética',
        estimatedEquipment: 'Router sintético',
      }),
    );

    const legal = await service.updateSection(
      expediente.id,
      {
        section: ExpedienteSection.LEGAL_CONSENT,
        data: { identityVerified: 'VERIFIED', legalComplianceStatus: 'COMPLIANT' },
      },
      'user-1',
    );
    expect(legal).toEqual(
      expect.objectContaining({ identityVerified: 'VERIFIED', legalComplianceStatus: 'COMPLIANT' }),
    );

    const billing = await service.updateSection(
      expediente.id,
      {
        section: ExpedienteSection.BILLING,
        data: {
          paymentMethod: 'TRANSFER',
          billingCycle: 'MONTHLY',
          fiscalName: 'Titular sintético',
          fiscalDocument: 'NIT-SINTETICO',
          fiscalAddress: 'Dirección fiscal sintética',
          rutReference: 'rut-ref-sintetica',
        },
      },
      'user-1',
    );
    expect(billing).toEqual(
      expect.objectContaining({
        paymentMethod: 'TRANSFER',
        billingCycle: 'MONTHLY',
        fiscalName: 'Titular sintético',
        fiscalDocument: null,
        fiscalAddress: 'Dirección fiscal sintética',
        rutReference: 'rut-ref-sintetica',
      }),
    );
    expect(savedEntities.at(-1)?.fiscalDocument).toBeNull();
    expect(Reflect.get(savedEntities.at(-1)!, 'fiscalDocumentEncrypted')).toBeDefined();
    expect(Reflect.get(savedEntities.at(-1)!, 'fiscalDocumentHmac')).toHaveLength(64);

    const installation = await service.updateSection(
      expediente.id,
      {
        section: ExpedienteSection.INSTALLATION,
        data: {
          installationAddress: 'Dirección de instalación sintética',
          availabilityWindow: 'Lunes en la mañana',
          siteContactName: 'Contacto en sitio',
          siteContactPhone: '3000000004',
          specialAccessNotes: 'Acceso con portería',
          requiredMaterials: 'Cable y router',
        },
      },
      'user-1',
    );
    expect(installation).toEqual(
      expect.objectContaining({
        installationAddress: 'Dirección de instalación sintética',
        availabilityWindow: 'Lunes en la mañana',
        siteContactName: 'Contacto en sitio',
        specialAccessNotes: 'Acceso con portería',
        requiredMaterials: 'Cable y router',
      }),
    );
    expect(installation.siteContactPhoneEncrypted).not.toContain('3000000004');
  });

  it('lista soportes documentales canonicalizando aliases válidos del personType override', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-list-1',
      personType: 'PERSONA_NATURAL',
      documentSupports: {},
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );

    const result = await service.getDocumentSupports('exp-doc-list-1', 'tipo persona jurídica');

    expect(result.personType).toBe('PERSONA_JURIDICA');
    expect(result.items.map((item) => item.key)).toEqual([
      'chamber_of_commerce',
      'rut',
      'legal_representative_id',
    ]);
  });

  it('lista soportes documentales canonicalizando alias natural del personType override', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-list-natural',
      personType: 'PERSONA_JURIDICA',
      documentSupports: {},
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );

    const result = await service.getDocumentSupports('exp-doc-list-natural', 'natural');

    expect(result.personType).toBe('PERSONA_NATURAL');
    expect(result.items.map((item) => item.key)).toEqual(['identity_document', 'utility_bill']);
  });

  it('rechaza personType override inválido al listar soportes documentales', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-list-invalid',
      personType: 'PERSONA_NATURAL',
      documentSupports: {},
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );

    await expect(
      service.getDocumentSupports('exp-doc-list-invalid', 'empresa_x'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'INVALID_DOCUMENT_SUPPORT_PERSON_TYPE',
        field: 'personType',
      }),
    });
  });

  it('sube un soporte documental usando el personType efectivo cuando llega por override', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-1',
      personType: 'PERSONA_NATURAL',
      documentSupports: {},
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
          find: jest.fn().mockResolvedValue([]),
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 80,
      legal: 75,
      technical: 40,
      operational: 30,
      overall: 56,
    });

    const result = await service.uploadDocumentSupport(
      'exp-doc-1',
      'rut',
      {
        originalname: 'rut.pdf',
        mimetype: 'application/pdf',
        size: 2048,
        buffer: Buffer.from('pdf-demo'),
      },
      'user-docs',
      'jurídica',
    );

    expect(mkdir).toHaveBeenCalled();
    expect(writeFile).toHaveBeenCalled();
    expect(result.personType).toBe('PERSONA_JURIDICA');
    expect(result.items).toHaveLength(3);
    expect(result.items.find((item) => item.key === 'rut')?.versions[0]).toEqual(
      expect.objectContaining({
        fileName: 'rut.pdf',
        status: 'UPLOADED',
      }),
    );
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        newValue: expect.objectContaining({
          section: 'document_support',
          changedFields: ['rut'],
        }),
      }),
    );
  });

  it('rechaza personType override inválido al subir soportes documentales', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-upload-invalid',
      personType: 'PERSONA_NATURAL',
      documentSupports: {},
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );

    await expect(
      service.uploadDocumentSupport(
        'exp-doc-upload-invalid',
        'rut',
        {
          originalname: 'rut.pdf',
          mimetype: 'application/pdf',
          size: 2048,
          buffer: Buffer.from('pdf-demo'),
        },
        'user-docs',
        'empresa_x',
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'INVALID_DOCUMENT_SUPPORT_PERSON_TYPE',
        field: 'personType',
      }),
    });

    expect(mkdir).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('actualiza el estado de una versión documental usando el personType efectivo y recalcula el resumen', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-2',
      personType: 'PERSONA_NATURAL',
      documentSupports: {
        rut: {
          versions: [
            {
              id: 'ver-1',
              fileName: 'rut.pdf',
              storedFileName: 'ver-1.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 1024,
              uploadedAt: '2026-04-13T12:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'UPLOADED',
              note: null,
            },
          ],
        },
      },
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
          find: jest.fn().mockResolvedValue([]),
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 80,
      legal: 75,
      technical: 40,
      operational: 30,
      overall: 56,
    });

    const result = await service.updateDocumentSupportStatus(
      'exp-doc-2',
      'rut',
      'ver-1',
      'APPROVED',
      'user-docs',
      undefined,
      'tipo persona juridica',
    );

    const rutItem = result.items.find((item) => item.key === 'rut');
    expect(result.personType).toBe('PERSONA_JURIDICA');
    expect(rutItem?.versions[0]?.status).toBe('APPROVED');
    expect(result.summary.approvedCount).toBe(1);
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        newValue: expect.objectContaining({
          changedFields: ['rut', 'documentSupportStatus'],
        }),
      }),
    );
  });

  it('rechaza personType override inválido al actualizar estado documental', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-status-invalid',
      personType: 'PERSONA_NATURAL',
      documentSupports: {
        rut: {
          versions: [
            {
              id: 'ver-1',
              fileName: 'rut.pdf',
              storedFileName: 'ver-1.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 1024,
              uploadedAt: '2026-04-13T12:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'UPLOADED',
              note: null,
            },
          ],
        },
      },
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );

    await expect(
      service.updateDocumentSupportStatus(
        'exp-doc-status-invalid',
        'rut',
        'ver-1',
        'APPROVED',
        'user-docs',
        undefined,
        'empresa_x',
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'INVALID_DOCUMENT_SUPPORT_PERSON_TYPE',
        field: 'personType',
      }),
    });
  });

  it('elimina la versión vigente y promueve la anterior como vigente', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-delete-1',
      personType: 'PERSONA_JURIDICA',
      documentSupports: {
        rut: {
          versions: [
            {
              id: 'ver-2',
              fileName: 'rut-correccion.pdf',
              storedFileName: 'ver-2.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 1024,
              uploadedAt: '2026-05-06T10:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'UPLOADED',
              note: null,
            },
            {
              id: 'ver-1',
              fileName: 'rut-base.pdf',
              storedFileName: 'ver-1.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 900,
              uploadedAt: '2026-05-05T10:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'APPROVED',
              note: null,
            },
          ],
        },
      },
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 80,
      legal: 75,
      technical: 40,
      operational: 30,
      overall: 56,
    });

    const result = await service.deleteDocumentSupport(
      'exp-doc-delete-1',
      'rut',
      'ver-2',
      'user-docs',
      'persona jurídica',
    );

    const rutItem = result.items.find((item: { key: string }) => item.key === 'rut');
    expect(result.personType).toBe('PERSONA_JURIDICA');
    expect(rutItem?.versions.map((version: { id: string }) => version.id)).toEqual(['ver-1']);
    expect(rutItem?.versions[0]?.status).toBe('APPROVED');
  });

  it('mantiene la eliminación persistida aunque falle la limpieza física final', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-delete-unlink',
      personType: 'PERSONA_JURIDICA',
      documentSupports: {
        rut: {
          versions: [
            {
              id: 'ver-2',
              fileName: 'rut-correccion.pdf',
              storedFileName: 'ver-2.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 1024,
              uploadedAt: '2026-05-06T10:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'UPLOADED',
              note: null,
            },
            {
              id: 'ver-1',
              fileName: 'rut-base.pdf',
              storedFileName: 'ver-1.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 900,
              uploadedAt: '2026-05-05T10:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'APPROVED',
              note: null,
            },
          ],
        },
      },
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 80,
      legal: 75,
      technical: 40,
      operational: 30,
      overall: 56,
    });
    (unlink as jest.MockedFunction<typeof unlink>).mockRejectedValueOnce(
      new Error('permiso denegado'),
    );

    const result = await service.deleteDocumentSupport(
      'exp-doc-delete-unlink',
      'rut',
      'ver-2',
      'user-docs',
      'PERSONA_JURIDICA',
    );

    expect(result.items.find((item: { key: string }) => item.key === 'rut')?.versions).toEqual([
      expect.objectContaining({ id: 'ver-1', status: 'APPROVED' }),
    ]);
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'exp-doc-delete-unlink',
        newValue: expect.objectContaining({
          section: 'document_support',
          changedFields: ['rut'],
        }),
      }),
    );
    expect(completenessCalculatorMock.calculate).toHaveBeenCalledWith('exp-doc-delete-unlink');
  });

  it('mantiene la eliminación lógica cuando el archivo físico ya no existe', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-delete-missing-file',
      personType: 'PERSONA_JURIDICA',
      documentSupports: {
        rut: {
          versions: [
            {
              id: 'ver-2',
              fileName: 'rut-correccion.pdf',
              storedFileName: 'ver-2.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 1024,
              uploadedAt: '2026-05-06T10:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'UPLOADED',
              note: null,
            },
            {
              id: 'ver-1',
              fileName: 'rut-base.pdf',
              storedFileName: 'ver-1.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 900,
              uploadedAt: '2026-05-05T10:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'APPROVED',
              note: null,
            },
          ],
        },
      },
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 80,
      legal: 75,
      technical: 40,
      operational: 30,
      overall: 56,
    });
    (rename as jest.MockedFunction<typeof rename>).mockRejectedValueOnce(
      Object.assign(new Error('archivo inexistente'), { code: 'ENOENT' }),
    );

    const result = await service.deleteDocumentSupport(
      'exp-doc-delete-missing-file',
      'rut',
      'ver-2',
      'user-docs',
      'PERSONA_JURIDICA',
    );

    expect(result.items.find((item: { key: string }) => item.key === 'rut')?.versions).toEqual([
      expect.objectContaining({ id: 'ver-1', status: 'APPROVED' }),
    ]);
    expect(rename).toHaveBeenCalledTimes(1);
    expect(unlink).not.toHaveBeenCalled();
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'exp-doc-delete-missing-file',
        newValue: expect.objectContaining({
          section: 'document_support',
          changedFields: ['rut'],
        }),
      }),
    );
    expect(completenessCalculatorMock.calculate).toHaveBeenCalledWith(
      'exp-doc-delete-missing-file',
    );
  });

  it('preserva el error de persistencia aunque falle el rollback físico', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-delete-rollback',
      personType: 'PERSONA_JURIDICA',
      documentSupports: {
        rut: {
          versions: [
            {
              id: 'ver-2',
              fileName: 'rut-correccion.pdf',
              storedFileName: 'ver-2.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 1024,
              uploadedAt: '2026-05-06T10:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'UPLOADED',
              note: null,
            },
            {
              id: 'ver-1',
              fileName: 'rut-base.pdf',
              storedFileName: 'ver-1.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 900,
              uploadedAt: '2026-05-05T10:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'APPROVED',
              note: null,
            },
          ],
        },
      },
    });
    const persistError = new Error('falló persistencia documental');
    const rollbackError = new Error('falló rollback físico');
    const loggerErrorSpy = jest.spyOn((service as any).logger, 'error').mockImplementation();

    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 0,
      legal: 0,
      technical: 0,
      operational: 0,
      overall: 0,
    });

    mockRunInTenantSchema
      .mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => expediente,
          },
        }),
      )
      .mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({ manager: { findOne: async () => expediente } }),
      )
      .mockRejectedValueOnce(persistError);

    (rename as jest.MockedFunction<typeof rename>)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(rollbackError);

    await expect(
      service.deleteDocumentSupport(
        'exp-doc-delete-rollback',
        'rut',
        'ver-2',
        'user-docs',
        'PERSONA_JURIDICA',
      ),
    ).rejects.toThrow('falló persistencia documental');

    expect(rename).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/[/\\]tenant_test[/\\]exp-doc-delete-rollback[/\\]rut[/\\]ver-2\.pdf$/),
      expect.stringMatching(
        /[/\\]tenant_test[/\\]exp-doc-delete-rollback[/\\]rut[/\\]ver-2\.pdf\.pending-delete$/,
      ),
    );
    expect(rename).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(
        /[/\\]tenant_test[/\\]exp-doc-delete-rollback[/\\]rut[/\\]ver-2\.pdf\.pending-delete$/,
      ),
      expect.stringMatching(/[/\\]tenant_test[/\\]exp-doc-delete-rollback[/\\]rut[/\\]ver-2\.pdf$/),
    );
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.stringMatching(
        /No se pudo revertir la eliminación física .+ tras fallar la persistencia del soporte documental: class=Error sqlstate=none$/,
      ),
    );
    expect(loggerErrorSpy.mock.calls[0]).toHaveLength(1);
    expect(loggerErrorSpy.mock.calls[0]?.[0]).not.toContain(rollbackError.message);
    expect(unlink).not.toHaveBeenCalled();
    expect(auditServiceMock.log).not.toHaveBeenCalled();
  });

  it('permite operar el documento correcto cuando el personType efectivo llega por override', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-delete-override',
      personType: 'PERSONA_NATURAL',
      documentSupports: {},
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 80,
      legal: 75,
      technical: 40,
      operational: 30,
      overall: 56,
    });

    await expect(
      service.deleteDocumentSupport(
        'exp-doc-delete-override',
        'rut',
        'ver-9',
        'user-docs',
        'PERSONA_JURIDICA',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza personType override inválido al eliminar soportes documentales', async () => {
    const expediente = buildExpediente({
      id: 'exp-doc-delete-invalid',
      personType: 'PERSONA_JURIDICA',
      documentSupports: {
        rut: {
          versions: [
            {
              id: 'ver-2',
              fileName: 'rut.pdf',
              storedFileName: 'ver-2.pdf',
              mimeType: 'application/pdf',
              sizeBytes: 1024,
              uploadedAt: '2026-05-06T10:00:00.000Z',
              uploadedByUserId: 'user-docs',
              uploadedByName: 'Equipo interno',
              status: 'UPLOADED',
              note: null,
            },
          ],
        },
      },
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
        },
      }),
    );

    await expect(
      service.deleteDocumentSupport(
        'exp-doc-delete-invalid',
        'rut',
        'ver-2',
        'user-docs',
        'empresa_x',
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'INVALID_DOCUMENT_SUPPORT_PERSON_TYPE',
        field: 'personType',
      }),
    });

    expect(rename).not.toHaveBeenCalled();
  });

  it('no registra actividad cuando el payload no produce cambios reales', async () => {
    const expediente = buildExpediente({
      id: 'exp-noop-contact',
      phonePrimaryEncrypted: encryptTestValue('3001112233'),
    });
    const saveSpy = jest.fn(async (_entity: unknown, data: ExpedienteRecord) => data);

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: saveSpy,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );

    const updated = await service.updateSection(
      'exp-noop-contact',
      {
        section: ExpedienteSection.CONTACT,
        data: { phonePrimary: '3001112233' },
      } satisfies UpdateSectionDto,
      'user-noop',
    );

    expect(updated.id).toBe('exp-noop-contact');
    expect(saveSpy).not.toHaveBeenCalled();
    expect(auditServiceMock.log).not.toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.UPDATE,
        entityId: 'exp-noop-contact',
      }),
    );
    expect(completenessCalculatorMock.calculate).toHaveBeenCalledTimes(1);
    expect(completenessCalculatorMock.calculate).toHaveBeenCalledWith('exp-noop-contact');
  });

  it('limpia contacto alternativo cuando se envía vacío y persiste null', async () => {
    const expediente = buildExpediente({
      id: 'exp-contact-clear',
      altContactName: 'Contacto previo',
      altContactPhoneEncrypted: encryptTestValue('3001112233'),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 80,
      legal: 50,
      technical: 40,
      operational: 30,
      overall: 50,
    });

    const updated = await service.updateSection(
      'exp-contact-clear',
      {
        section: ExpedienteSection.CONTACT,
        data: { altContactName: '', altContactPhone: '' },
      } satisfies UpdateSectionDto,
      'user-2',
    );

    expect(updated.altContactName).toBeNull();
    expect(updated.altContactPhoneEncrypted).toBeNull();
  });

  it('normaliza coma decimal al guardar ubicación y persiste coordenadas válidas', async () => {
    const expediente = buildExpediente({ id: 'exp-location-1' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 80,
      legal: 50,
      technical: 40,
      operational: 30,
      overall: 50,
    });

    const updated = await service.updateSection(
      'exp-location-1',
      {
        section: ExpedienteSection.LOCATION,
        data: {
          address: 'Cra 10 # 20-30',
          municipality: 'EL_COLEGIO',
          department: 'CUNDINAMARCA',
          postalCode: '252601',
          stratum: '3',
          latitude: '4,7110000',
          longitude: '-74,0721000',
        },
      } satisfies UpdateSectionDto,
      'user-location',
    );

    expect(updated.postalCode).toBe('252601');
    expect(updated.stratum).toBe(3);
    expect(updated.latitude).toBeCloseTo(4.711, 3);
    expect(updated.longitude).toBeCloseTo(-74.0721, 3);
  });

  describe('estrato de la sección de ubicación', () => {
    const runStratum = (stratum: unknown) => {
      const expediente = buildExpediente({ id: 'exp-stratum' });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            save: async (_entity: unknown, data: ExpedienteRecord) => data,
            update: jest.fn().mockResolvedValue(undefined),
            findOne: async () => expediente,
          },
        }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({
        commercial: 80,
        legal: 50,
        technical: 40,
        operational: 30,
        overall: 50,
      });
      return service.updateSection(
        'exp-stratum',
        {
          section: ExpedienteSection.LOCATION,
          data: { stratum },
        } satisfies UpdateSectionDto,
        'user-location',
      );
    };

    it.each([0, 7, 2.5, '0', 'abc', true])(
      'rechaza el estrato %p con INVALID_STRATUM',
      async (value) => {
        await expect(runStratum(value)).rejects.toMatchObject({
          response: {
            code: 'INVALID_STRATUM',
            message: 'El estrato debe ser un número entre 1 y 6.',
          },
        });
      },
    );

    it.each([
      [1, 1],
      [6, 6],
      ['4', 4],
      ['', null],
      ['  ', null],
      [null, null],
    ])('acepta el estrato %p y lo guarda como %p', async (value, expected) => {
      const updated = await runStratum(value);

      expect(updated.stratum).toBe(expected);
    });
  });

  it('rechaza ubicación con coordenada inválida devolviendo error semántico', async () => {
    const expediente = buildExpediente({ id: 'exp-location-2' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );

    await expect(
      service.updateSection(
        'exp-location-2',
        {
          section: ExpedienteSection.LOCATION,
          data: {
            latitude: 'abc',
          },
        } satisfies UpdateSectionDto,
        'user-location',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('actualiza la seccion de interes comercial incluyendo la fuente cuando se edita desde portal', async () => {
    const expediente = buildExpediente({
      id: 'exp-commercial',
      source: 'Manual',
      interestedPlanId: null,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 60,
      legal: 0,
      technical: 0,
      operational: 0,
      overall: 15,
    });

    const updated = await service.updateSection(
      'exp-commercial',
      {
        section: ExpedienteSection.COMMERCIAL_INTEREST,
        data: { source: 'Referido', interestedPlanId: 'plan-empresarial-500' },
      } satisfies UpdateSectionDto,
      'user-commercial',
    );

    expect(updated.source).toBe('Referido');
    expect(updated.interestedPlanId).toBe('plan-empresarial-500');
  });

  it('limpia el plan de interés cuando el portal envía una selección vacía', async () => {
    const expediente = buildExpediente({
      id: 'exp-commercial-clear-plan',
      interestedPlanId: 'plan-previo',
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );

    const updated = await service.updateSection(
      'exp-commercial-clear-plan',
      {
        section: ExpedienteSection.COMMERCIAL_INTEREST,
        data: { interestedPlanId: '' },
      } satisfies UpdateSectionDto,
      'user-commercial',
    );

    expect(updated.interestedPlanId).toBeNull();
  });

  it('persiste customerSegment al actualizar la seccion de interes comercial', async () => {
    const expediente = buildExpediente({ id: 'exp-commercial-segment' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 60,
      legal: 0,
      technical: 0,
      operational: 0,
      overall: 15,
    });

    const updated = await service.updateSection(
      'exp-commercial-segment',
      {
        section: ExpedienteSection.COMMERCIAL_INTEREST,
        data: { customerSegment: CustomerSegment.GOVERNMENT },
      } satisfies UpdateSectionDto,
      'user-commercial',
    );

    expect(updated.customerSegment).toBe(CustomerSegment.GOVERNMENT);
  });

  it('limpia customerSegment a null al actualizar la seccion de interes comercial', async () => {
    const expediente = buildExpediente({
      id: 'exp-commercial-segment-clear',
      customerSegment: CustomerSegment.GOVERNMENT,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 60,
      legal: 0,
      technical: 0,
      operational: 0,
      overall: 15,
    });

    const updated = await service.updateSection(
      'exp-commercial-segment-clear',
      {
        section: ExpedienteSection.COMMERCIAL_INTEREST,
        data: { customerSegment: null },
      } satisfies UpdateSectionDto,
      'user-commercial',
    );

    expect(updated.customerSegment).toBeNull();
  });

  it('rechaza customerSegment invalido en la seccion de interes comercial', async () => {
    const expediente = buildExpediente({ id: 'exp-commercial-segment-invalid' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );

    await expect(
      service.updateSection(
        'exp-commercial-segment-invalid',
        {
          section: ExpedienteSection.COMMERCIAL_INTEREST,
          data: { customerSegment: 'RESIDENCIAL' },
        } satisfies UpdateSectionDto,
        'user-commercial',
      ),
    ).rejects.toThrow('Tipo de cliente');
  });

  it('rechaza customerSegment con tipo no string en la seccion de interes comercial', async () => {
    const expediente = buildExpediente({ id: 'exp-commercial-segment-type' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );

    await expect(
      service.updateSection(
        'exp-commercial-segment-type',
        {
          section: ExpedienteSection.COMMERCIAL_INTEREST,
          data: { customerSegment: ['RESIDENTIAL'] },
        } satisfies UpdateSectionDto,
        'user-commercial',
      ),
    ).rejects.toThrow('Tipo de cliente');
  });

  it('registra el cambio de estado con el actor autenticado', async () => {
    const actorUserId = '6e2eb956-c266-4c14-b00d-0eea857f66cc';
    const expediente = buildExpediente({
      id: 'exp-3',
      status: ExpedienteStatus.PRECALIFICADO,
      previousStatus: ExpedienteStatus.NUEVO_POTENCIAL,
    });
    const createdStatusChanges: Array<Record<string, unknown>> = [];

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (entity: unknown, data: Record<string, unknown>) => {
            if (entity === ExpedienteRecord) {
              Object.assign(expediente, data);
            }
            if (entity === StatusChange) {
              createdStatusChanges.push(data);
            }
            return data;
          },
          create: (_entity: unknown, data: Record<string, unknown>) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => ({
            ...expediente,
            statusChanges: createdStatusChanges,
            contactAttempts: [],
            consents: [],
            coverageChecks: [],
          }),
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 90,
      legal: 90,
      technical: 90,
      operational: 90,
      overall: 90,
    });

    const updated = await service.transitionStatus(
      'exp-3',
      { targetStatus: ExpedienteStatus.EN_COTIZACION, reason: 'Plan validado' },
      actorUserId,
    );

    expect(updated.status).toBe(ExpedienteStatus.EN_COTIZACION);
    expect(createdStatusChanges).toHaveLength(1);
    expect(createdStatusChanges[0]).toEqual(
      expect.objectContaining({
        changedBy: actorUserId,
        fromStatus: ExpedienteStatus.PRECALIFICADO,
        toStatus: ExpedienteStatus.EN_COTIZACION,
      }),
    );
  });

  it('registra el descarte con un manager sin factory y emite el motivo del evento', async () => {
    const actorUserId = '6e2eb956-c266-4c14-b00d-0eea857f66cc';
    const expediente = buildExpediente({
      id: 'exp-discard-event',
      status: ExpedienteStatus.NUEVO_POTENCIAL,
    });
    const savedStatusChanges: Array<Record<string, unknown>> = [];
    const manager = {
      save: async (entity: unknown, data: Record<string, unknown>) => {
        if (entity === ExpedienteRecord) Object.assign(expediente, data);
        if (entity === StatusChange) savedStatusChanges.push(data);
        return data;
      },
      update: jest.fn().mockResolvedValue(undefined),
      findOne: async () => ({ ...expediente }),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 0,
      legal: 0,
      technical: 0,
      operational: 0,
      overall: 0,
    });

    await service.transitionStatus(
      expediente.id,
      { targetStatus: ExpedienteStatus.DESCARTADO, reason: 'Sin viabilidad comercial' },
      actorUserId,
    );

    expect(savedStatusChanges).toEqual([
      expect.objectContaining({
        fromStatus: ExpedienteStatus.NUEVO_POTENCIAL,
        toStatus: ExpedienteStatus.DESCARTADO,
        changedBy: actorUserId,
        reason: 'Sin viabilidad comercial',
      }),
    ]);
    expect(eventEmitterMock.emitAsync).toHaveBeenCalledWith(
      'crm.expediente.discarded',
      expect.objectContaining({
        expedienteId: expediente.id,
        actorUserId,
        reason: 'Sin viabilidad comercial',
      }),
    );
  });

  describe('R6: descarte con visita de instalación', () => {
    function arrangeDiscard() {
      const expediente = buildExpediente({
        id: 'exp-discard-visit',
        status: ExpedienteStatus.INSTALACION_AGENDADA,
      });
      jest.spyOn(service, 'findById').mockResolvedValue(expediente);
      // La fila bloqueada es otra lectura: conserva el estado que había antes de la transición.
      const locked = { ...expediente };
      const save = jest.fn();
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: { findOne: jest.fn().mockResolvedValue(locked), save, update: jest.fn() },
        }),
      );
      return { expediente, save };
    }
    const discard = { targetStatus: ExpedienteStatus.DESCARTADO, reason: 'Motivo sintético' };

    it('con visita vigente responde 409 y no guarda ni emite el descarte', async () => {
      const { expediente, save } = arrangeDiscard();
      installationVisitsMock.getInstallationVisitState.mockResolvedValue({ state: 'ACTIVE' });

      await expect(
        service.transitionStatus(expediente.id, discard, 'user-1'),
      ).rejects.toMatchObject({
        constructor: ConflictException,
        response: {
          code: 'EXPEDIENTE_DISCARD_VISIT_ACTIVE',
          message: expect.stringContaining('Programación'),
        },
      });
      expect(installationVisitsMock.getInstallationVisitState).toHaveBeenCalledWith(expediente.id);
      expect(expediente.status).toBe(ExpedienteStatus.INSTALACION_AGENDADA);
      expect(save).not.toHaveBeenCalled();
      expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
    });

    it('sin el puerto de visitas falla cerrado con 503 y no guarda', async () => {
      const { expediente, save } = arrangeDiscard();
      Object.assign(service, { installationVisits: undefined });

      await expect(
        service.transitionStatus(expediente.id, discard, 'user-1'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(save).not.toHaveBeenCalled();
    });

    it('otros destinos no consultan la visita', async () => {
      const { expediente } = arrangeDiscard();

      await service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.EN_COTIZACION },
        'user-1',
      );
      expect(installationVisitsMock.getInstallationVisitState).not.toHaveBeenCalled();
    });
  });

  it('rechaza CLIENTE_ACTIVO sin contacto del subscriber antes de guardar el expediente', async () => {
    const expediente = buildExpediente({
      id: 'exp-contact-pending',
      status: ExpedienteStatus.INSTALACION_AGENDADA,
    });
    jest.spyOn(service, 'findById').mockResolvedValue(expediente);
    const save = jest.fn();
    const findOne = jest.fn().mockResolvedValue(expediente);
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager: { findOne, save } }),
    );
    subscribersServiceMock.findByExpedienteId.mockResolvedValue({
      id: 'sub-contact-pending',
      status: SubscriberStatus.PROSPECT,
      emailEncrypted: null,
      phoneEncrypted: null,
    });

    await expect(
      service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO },
        'user-1',
      ),
    ).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: {
        code: 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED',
        message:
          'No se puede marcar como cliente activo: el suscriptor no tiene teléfono ni correo registrados.',
      },
    });

    expect(mockRunInTenantSchema).toHaveBeenCalledTimes(1);
    expect(findOne).toHaveBeenCalledWith(ExpedienteRecord, {
      where: { id: expediente.id, tenantId: 'ten-1' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(save).not.toHaveBeenCalled();
    expect(auditServiceMock.log).not.toHaveBeenCalled();
    expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
  });

  it('rechaza CLIENTE_ACTIVO con datos fiscales incompletos, informa los faltantes y no cambia el estado', async () => {
    const expediente = buildExpediente({
      id: 'exp-fiscal-incomplete',
      status: ExpedienteStatus.INSTALACION_AGENDADA,
    });
    jest.spyOn(service, 'findById').mockResolvedValue(expediente);
    const save = jest.fn();
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager: { findOne: jest.fn().mockResolvedValue(expediente), save } }),
    );
    subscribersServiceMock.findByExpedienteId.mockResolvedValue({
      id: 'sub-fiscal-incomplete',
      status: SubscriberStatus.PROSPECT,
      personType: PersonType.NATURAL,
      emailEncrypted: 'cifrado',
      phoneEncrypted: null,
      vatResponsibility: null,
      rutResponsibilities: null,
    });

    await expect(
      service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO },
        'user-1',
      ),
    ).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: {
        code: 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE',
        missing: expect.arrayContaining(['VAT_RESPONSIBILITY']),
      },
    });

    expect(expediente.status).toBe(ExpedienteStatus.INSTALACION_AGENDADA);
    expect(save).not.toHaveBeenCalled();
    expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
  });

  describe('cierre manual como excepción (ADR-027, enmienda 2026-12-21, R3)', () => {
    const readySubscriber = {
      id: 'sub-ready',
      status: SubscriberStatus.PROSPECT,
      personType: PersonType.NATURAL,
      emailEncrypted: 'cifrado',
      phoneEncrypted: null,
      vatResponsibility: 'NO_RESPONSABLE',
      rutResponsibilities: null,
    };

    function arrange(id: string) {
      const expediente = buildExpediente({ id, status: ExpedienteStatus.INSTALACION_AGENDADA });
      const savedStatusChanges: Array<Record<string, unknown>> = [];
      const save = jest.fn(async (entity: unknown, data: Record<string, unknown>) => {
        if (entity === ExpedienteRecord) Object.assign(expediente, data);
        if (entity === StatusChange) savedStatusChanges.push(data);
        return data;
      });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            save,
            update: jest.fn().mockResolvedValue(undefined),
            findOne: async () => ({ ...expediente }),
          },
        }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({
        commercial: 100,
        legal: 100,
        technical: 100,
        operational: 100,
        overall: 100,
      });
      return { expediente, save, savedStatusChanges };
    }

    it.each([undefined, '   ', '<b></b>'])(
      'rechaza el cierre sin motivo útil (%p) con 422 propio y sin guardar',
      async (reason) => {
        const { expediente, save } = arrange('exp-close-no-reason');
        subscribersServiceMock.findByExpedienteId.mockResolvedValue(readySubscriber);

        await expect(
          service.transitionStatus(
            expediente.id,
            {
              targetStatus: ExpedienteStatus.CLIENTE_ACTIVO,
              ...(reason === undefined ? {} : { reason }),
            },
            'user-1',
            { closeException: true },
          ),
        ).rejects.toMatchObject({
          constructor: UnprocessableEntityException,
          response: { code: 'EXPEDIENTE_CLOSE_EXCEPTION_REASON_REQUIRED' },
        });
        expect(save).not.toHaveBeenCalled();
        expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
      },
    );

    it('mantiene la guarda de contacto antes de exigir el motivo', async () => {
      const { expediente } = arrange('exp-close-no-contact');
      subscribersServiceMock.findByExpedienteId.mockResolvedValue({
        ...readySubscriber,
        emailEncrypted: null,
      });

      await expect(
        service.transitionStatus(
          expediente.id,
          { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO },
          'user-1',
          { closeException: true },
        ),
      ).rejects.toMatchObject({ response: { code: 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED' } });
    });

    it('guarda el motivo saneado en el historial y audita solo la marca, sin el texto', async () => {
      const actorUserId = '6e2eb956-c266-4c14-b00d-0eea857f66cc';
      const { expediente, savedStatusChanges } = arrange('exp-close-exception');
      subscribersServiceMock.findByExpedienteId.mockResolvedValue(readySubscriber);
      const reason = '<b>Venta sin instalación física</b>';

      await service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO, reason },
        actorUserId,
        { closeException: true },
      );

      expect(expediente.status).toBe(ExpedienteStatus.CLIENTE_ACTIVO);
      expect(savedStatusChanges).toEqual([
        expect.objectContaining({ reason: 'Venta sin instalación física' }),
      ]);
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'ExpedienteRecord',
          newValue: {
            fromStatus: ExpedienteStatus.INSTALACION_AGENDADA,
            toStatus: ExpedienteStatus.CLIENTE_ACTIVO,
            reasonProvided: true,
            closeException: true,
          },
        }),
      );
      expect(JSON.stringify(auditServiceMock.log.mock.calls)).not.toContain('Venta sin');
    });

    it('F6: escribe el historial con el motivo en la misma transacción del cambio de etapa', async () => {
      const { expediente, save } = arrange('exp-close-same-tx');
      subscribersServiceMock.findByExpedienteId.mockResolvedValue(readySubscriber);
      const savedPerTransaction: unknown[][] = [];
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) => {
        const saved: unknown[] = [];
        savedPerTransaction.push(saved);
        return callback({
          manager: {
            save: async (entity: unknown, data: Record<string, unknown>) => {
              saved.push(entity);
              return save(entity, data);
            },
            update: jest.fn().mockResolvedValue(undefined),
            findOne: async () => ({ ...expediente }),
          },
        });
      });

      await service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO, reason: 'Venta sin instalación' },
        '6e2eb956-c266-4c14-b00d-0eea857f66cc',
        { closeException: true },
      );

      expect(savedPerTransaction).toContainEqual([ExpedienteRecord, StatusChange]);
      expect(savedPerTransaction.flat().filter((entity) => entity === StatusChange)).toHaveLength(
        1,
      );
    });

    it('F6: si el historial con el motivo falla, el cierre excepcional no se confirma', async () => {
      const { expediente, save } = arrange('exp-close-history-fails');
      subscribersServiceMock.findByExpedienteId.mockResolvedValue(readySubscriber);
      save.mockImplementation(async (entity: unknown, data: Record<string, unknown>) => {
        if (entity === StatusChange) throw new Error('historial sintético caído');
        return data;
      });

      await expect(
        service.transitionStatus(
          expediente.id,
          { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO, reason: 'Venta sin instalación' },
          '6e2eb956-c266-4c14-b00d-0eea857f66cc',
          { closeException: true },
        ),
      ).rejects.toThrow('historial sintético caído');
      expect(auditServiceMock.log).not.toHaveBeenCalledWith(
        expect.objectContaining({ entityType: 'ExpedienteRecord' }),
      );
      expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
    });

    it('el cierre de MOD13 queda a nombre del sistema en el historial y en la auditoría', async () => {
      const { expediente, savedStatusChanges } = arrange('exp-close-system');
      subscribersServiceMock.findByExpedienteId.mockResolvedValue(readySubscriber);
      crmActorReadPortMock.findById.mockClear();

      await service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO },
        'network-worker',
      );

      expect(savedStatusChanges).toEqual([
        expect.objectContaining({
          changedBy: '00000000-0000-0000-0000-000000000000',
          actorName: 'Sistema',
        }),
      ]);
      expect(crmActorReadPortMock.findById).not.toHaveBeenCalled();
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'ExpedienteRecord',
          userId: null,
          newValue: {
            fromStatus: ExpedienteStatus.INSTALACION_AGENDADA,
            toStatus: ExpedienteStatus.CLIENTE_ACTIVO,
            reasonProvided: false,
            systemActor: 'network-worker',
          },
        }),
      );
    });

    it('la tolerancia a «ya movida» no cubre el cierre: con la fila ya cerrada responde EXPEDIENTE_CHANGED', async () => {
      const { expediente, save } = arrange('exp-close-already');
      subscribersServiceMock.findByExpedienteId.mockResolvedValue(readySubscriber);
      jest.spyOn(service, 'findById').mockResolvedValue(expediente);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            save,
            findOne: async () => ({ ...expediente, status: ExpedienteStatus.CLIENTE_ACTIVO }),
          },
        }),
      );

      await expect(
        service.transitionStatus(
          expediente.id,
          { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO },
          'network-worker',
        ),
      ).rejects.toMatchObject({ response: { code: 'EXPEDIENTE_CHANGED' } });
      expect(save).not.toHaveBeenCalled();
      expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
    });

    it('F1: un suscriptor ya activo sin datos fiscales no frena el cierre', async () => {
      const { expediente } = arrange('exp-close-active-subscriber');
      subscribersServiceMock.findByExpedienteId.mockResolvedValue({
        ...readySubscriber,
        status: SubscriberStatus.ACTIVE,
        vatResponsibility: null,
      });

      await service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO },
        'network-worker',
      );

      expect(expediente.status).toBe(ExpedienteStatus.CLIENTE_ACTIVO);
    });

    it('F1: un prospecto sin datos fiscales sigue frenado por la guarda fiscal', async () => {
      const { expediente, save } = arrange('exp-close-prospect-no-fiscal');
      subscribersServiceMock.findByExpedienteId.mockResolvedValue({
        ...readySubscriber,
        vatResponsibility: null,
      });

      await expect(
        service.transitionStatus(
          expediente.id,
          { targetStatus: ExpedienteStatus.CLIENTE_ACTIVO },
          'network-worker',
        ),
      ).rejects.toMatchObject({ response: { code: 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE' } });
      expect(save).not.toHaveBeenCalled();
    });

    describe('F5: reactivar un descarte que venía de CLIENTE_ACTIVO es un cierre', () => {
      function arrangeDiscarded(id: string) {
        const arranged = arrange(id);
        Object.assign(arranged.expediente, {
          status: ExpedienteStatus.DESCARTADO,
          previousStatus: ExpedienteStatus.CLIENTE_ACTIVO,
        });
        return arranged;
      }

      it('sin el permiso del cierre excepcional responde 403 propio y no guarda', async () => {
        const { expediente, save } = arrangeDiscarded('exp-reactivate-forbidden');
        subscribersServiceMock.findByExpedienteId.mockResolvedValue(readySubscriber);

        await expect(service.reactivate(expediente.id, 'user-1')).rejects.toMatchObject({
          constructor: ForbiddenException,
          response: { code: 'EXPEDIENTE_CLOSE_EXCEPTION_FORBIDDEN' },
        });
        expect(save).not.toHaveBeenCalled();
      });

      it('con el permiso mantiene la guarda de contacto', async () => {
        const { expediente, save } = arrangeDiscarded('exp-reactivate-no-contact');
        subscribersServiceMock.findByExpedienteId.mockResolvedValue({
          ...readySubscriber,
          emailEncrypted: null,
        });

        await expect(
          service.reactivate(expediente.id, 'user-1', { canCloseByException: true }),
        ).rejects.toMatchObject({ response: { code: 'EXPEDIENTE_SUBSCRIBER_CONTACT_REQUIRED' } });
        expect(save).not.toHaveBeenCalled();
      });

      it('con el permiso mantiene la guarda fiscal de un prospecto', async () => {
        const { expediente } = arrangeDiscarded('exp-reactivate-no-fiscal');
        subscribersServiceMock.findByExpedienteId.mockResolvedValue({
          ...readySubscriber,
          vatResponsibility: null,
        });

        await expect(
          service.reactivate(expediente.id, 'user-1', { canCloseByException: true }),
        ).rejects.toMatchObject({ response: { code: 'SUBSCRIBER_FISCAL_DATA_INCOMPLETE' } });
      });

      it('con el permiso y los datos listos vuelve a CLIENTE_ACTIVO', async () => {
        const { expediente } = arrangeDiscarded('exp-reactivate-ok');
        subscribersServiceMock.findByExpedienteId.mockResolvedValue(readySubscriber);

        await service.reactivate(expediente.id, 'user-1', { canCloseByException: true });

        expect(expediente.status).toBe(ExpedienteStatus.CLIENTE_ACTIVO);
      });

      it('otro estado previo no exige el permiso ni las guardas del cierre', async () => {
        const { expediente } = arrangeDiscarded('exp-reactivate-other');
        expediente.previousStatus = ExpedienteStatus.EN_COTIZACION;

        await service.reactivate(expediente.id, 'user-1');

        expect(expediente.status).toBe(ExpedienteStatus.EN_COTIZACION);
        expect(subscribersServiceMock.findByExpedienteId).not.toHaveBeenCalled();
        expect(installationVisitsMock.getInstallationVisitState).not.toHaveBeenCalled();
      });

      it.each([
        {
          state: 'NONE',
          restored: ExpedienteStatus.LISTO_PARA_INSTALACION,
          events: ['crm.expediente.ready-for-installation'],
        },
        {
          state: 'ACTIVE',
          restored: ExpedienteStatus.INSTALACION_AGENDADA,
          events: [
            'crm.expediente.ready-for-installation',
            'crm.expediente.installation-scheduled',
          ],
        },
      ])(
        'R1: desde INSTALACION_AGENDADA con visita $state vuelve a $restored y recupera el contrato',
        async ({ state, restored, events }) => {
          const { expediente } = arrangeDiscarded('exp-reactivate-scheduled');
          expediente.previousStatus = ExpedienteStatus.INSTALACION_AGENDADA;
          installationVisitsMock.getInstallationVisitState.mockResolvedValue({ state });

          await service.reactivate(expediente.id, 'user-1');

          expect(expediente.status).toBe(restored);
          expect(eventEmitterMock.emitAsync.mock.calls.map(([name]) => name)).toEqual(events);
        },
      );

      // Estos casos recuperan la cobertura que el ajuste de «otro estado previo» dejó de dar a
      // INSTALACION_AGENDADA: la regla nueva no la convierte en un cierre.
      it('R6: desde INSTALACION_AGENDADA no exige el permiso del cierre', async () => {
        const { expediente } = arrangeDiscarded('exp-reactivate-scheduled-no-close');
        expediente.previousStatus = ExpedienteStatus.INSTALACION_AGENDADA;
        installationVisitsMock.getInstallationVisitState.mockResolvedValue({ state: 'ACTIVE' });

        await service.reactivate(expediente.id, 'user-1');

        expect(expediente.status).toBe(ExpedienteStatus.INSTALACION_AGENDADA);
        expect(installationVisitsMock.getInstallationVisitState).toHaveBeenCalledWith(
          expediente.id,
        );
      });

      it('R6: sin el puerto de visitas, reactivar desde INSTALACION_AGENDADA falla cerrado con 503 y no guarda', async () => {
        const { expediente, save } = arrangeDiscarded('exp-reactivate-no-port');
        expediente.previousStatus = ExpedienteStatus.INSTALACION_AGENDADA;
        Object.assign(service, { installationVisits: undefined });

        await expect(service.reactivate(expediente.id, 'user-1')).rejects.toBeInstanceOf(
          ServiceUnavailableException,
        );
        expect(expediente.status).toBe(ExpedienteStatus.DESCARTADO);
        expect(save).not.toHaveBeenCalled();
        expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
      });

      it('R6: sin el puerto, reactivar desde otra etapa no lo necesita', async () => {
        const { expediente } = arrangeDiscarded('exp-reactivate-no-port-other');
        expediente.previousStatus = ExpedienteStatus.EN_COTIZACION;
        Object.assign(service, { installationVisits: undefined });

        await service.reactivate(expediente.id, 'user-1');

        expect(expediente.status).toBe(ExpedienteStatus.EN_COTIZACION);
      });
    });
  });

  describe('R6: la etapa sigue a la visita', () => {
    function arrange(seen: ExpedienteStatus, locked: ExpedienteStatus) {
      const expediente = buildExpediente({ id: 'exp-visit-sync', status: seen });
      jest.spyOn(service, 'findById').mockResolvedValue(expediente);
      const save = jest.fn();
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: jest.fn().mockResolvedValue({ ...expediente, status: locked }),
            save,
            create: jest.fn((_entity: unknown, value: unknown) => value),
            update: jest.fn(),
          },
        }),
      );
      return { expediente, save };
    }
    const schedule = { targetStatus: ExpedienteStatus.INSTALACION_AGENDADA, reason: 'Agendada' };

    it('si otro proceso ya la agendó, termina sin historial, auditoría ni evento', async () => {
      const { expediente, save } = arrange(
        ExpedienteStatus.LISTO_PARA_INSTALACION,
        ExpedienteStatus.INSTALACION_AGENDADA,
      );
      auditServiceMock.log.mockClear();

      await expect(service.transitionStatus(expediente.id, schedule, 'user-1')).resolves.toBe(
        expediente,
      );

      expect(save).not.toHaveBeenCalled();
      expect(auditServiceMock.log).not.toHaveBeenCalled();
      expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
    });

    it('si otro proceso la llevó a otra etapa, responde EXPEDIENTE_CHANGED', async () => {
      const { expediente, save } = arrange(
        ExpedienteStatus.LISTO_PARA_INSTALACION,
        ExpedienteStatus.DESCARTADO,
      );
      await expect(
        service.transitionStatus(expediente.id, schedule, 'user-1'),
      ).rejects.toMatchObject({ response: { code: 'EXPEDIENTE_CHANGED' } });
      expect(save).not.toHaveBeenCalled();
    });

    it('con expectedStatus no mueve una etapa distinta de la que se evaluó', async () => {
      const { expediente, save } = arrange(
        ExpedienteStatus.CLIENTE_ACTIVO,
        ExpedienteStatus.CLIENTE_ACTIVO,
      );
      await expect(
        service.transitionStatus(expediente.id, schedule, 'installation-stage-sync', {
          expectedStatus: ExpedienteStatus.LISTO_PARA_INSTALACION,
        }),
      ).rejects.toMatchObject({ response: { code: 'EXPEDIENTE_CHANGED' } });
      expect(save).not.toHaveBeenCalled();
    });
  });

  describe('etapas cerradas (spec MOD05 2026-12-23, 6.8)', () => {
    function arrange(status: ExpedienteStatus) {
      const expediente = buildExpediente({ id: 'exp-closed', status });
      jest.spyOn(service, 'findById').mockResolvedValue(expediente);
      const locked = { ...expediente };
      const save = jest.fn();
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: jest.fn().mockResolvedValue(locked),
            find: jest.fn().mockResolvedValue([]),
            create: jest.fn((_entity: unknown, value: unknown) => value),
            save,
            update: jest.fn(),
          },
        }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({ overall: 100 });
      return { expediente, save };
    }

    it.each([
      [ExpedienteStatus.DESCARTADO, ExpedienteStatus.LISTO_PARA_INSTALACION, 'está descartada'],
      [ExpedienteStatus.CLIENTE_ACTIVO, ExpedienteStatus.LISTO_PARA_INSTALACION, 'cliente activo'],
      [ExpedienteStatus.CLIENTE_ACTIVO, ExpedienteStatus.EN_COTIZACION, 'cliente activo'],
    ])('una persona no lleva %s a %s', async (from, to, text) => {
      const { expediente, save } = arrange(from);

      await expect(
        service.transitionStatus(expediente.id, { targetStatus: to }, 'user-1'),
      ).rejects.toMatchObject({
        constructor: ConflictException,
        response: { code: 'EXPEDIENTE_STAGE_CLOSED', message: expect.stringContaining(text) },
      });
      expect(save).not.toHaveBeenCalled();
      expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
    });

    it('desde CLIENTE_ACTIVO una persona puede descartar', async () => {
      const { expediente, save } = arrange(ExpedienteStatus.CLIENTE_ACTIVO);

      await service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.DESCARTADO, reason: 'Motivo sintético' },
        'user-1',
      );

      expect(save).toHaveBeenCalledWith(
        ExpedienteRecord,
        expect.objectContaining({ status: ExpedienteStatus.DESCARTADO }),
      );
    });

    it('si la etapa ya no es la evaluada, manda EXPEDIENTE_CHANGED', async () => {
      const { expediente } = arrange(ExpedienteStatus.DESCARTADO);

      await expect(
        service.transitionStatus(
          expediente.id,
          { targetStatus: ExpedienteStatus.EN_COTIZACION },
          'user-1',
          { expectedStatus: ExpedienteStatus.PRECALIFICADO },
        ),
      ).rejects.toMatchObject({ response: { code: 'EXPEDIENTE_CHANGED' } });
    });

    it('un proceso del sistema no pasa por la regla', async () => {
      const { expediente, save } = arrange(ExpedienteStatus.CLIENTE_ACTIVO);

      await service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.EN_COTIZACION },
        'installation-stage-sync',
      );

      expect(save).toHaveBeenCalledWith(
        ExpedienteRecord,
        expect.objectContaining({ status: ExpedienteStatus.EN_COTIZACION }),
      );
    });
  });

  describe('R6: descarte, casos límite', () => {
    function arrange(status: ExpedienteStatus) {
      const expediente = buildExpediente({ id: 'exp-discard-edge', status });
      jest.spyOn(service, 'findById').mockResolvedValue(expediente);
      // La fila bloqueada conserva el estado previo a la transición, como en la base.
      const locked = { ...expediente };
      const save = jest.fn();
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: jest.fn().mockResolvedValue(locked),
            save,
            update: jest.fn(),
          },
        }),
      );
      return { expediente, save };
    }
    const discard = { targetStatus: ExpedienteStatus.DESCARTADO, reason: 'Motivo sintético' };

    it.each([ExpedienteStatus.LISTO_PARA_INSTALACION, ExpedienteStatus.EN_COTIZACION])(
      'con visita vigente también se rechaza el descarte desde %s',
      async (from) => {
        const { expediente, save } = arrange(from);
        installationVisitsMock.getInstallationVisitState.mockResolvedValue({ state: 'ACTIVE' });

        await expect(
          service.transitionStatus(expediente.id, discard, 'user-1'),
        ).rejects.toMatchObject({ response: { code: 'EXPEDIENTE_DISCARD_VISIT_ACTIVE' } });
        expect(save).not.toHaveBeenCalled();
        expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
      },
    );

    it('sin visita descarta y emite el evento de descarte una sola vez', async () => {
      const { expediente } = arrange(ExpedienteStatus.INSTALACION_AGENDADA);

      await service.transitionStatus(expediente.id, discard, 'user-1');

      expect(eventEmitterMock.emitAsync.mock.calls.map(([name]) => name)).toEqual([
        'crm.expediente.discarded',
      ]);
    });

    it('descartar una oportunidad ya descartada no consulta la visita ni repite el evento', async () => {
      const { expediente, save } = arrange(ExpedienteStatus.DESCARTADO);
      installationVisitsMock.getInstallationVisitState.mockResolvedValue({ state: 'ACTIVE' });

      await expect(service.transitionStatus(expediente.id, discard, 'user-1')).resolves.toBe(
        expediente,
      );

      expect(installationVisitsMock.getInstallationVisitState).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
    });
  });

  it('rechaza LISTO_PARA_INSTALACION sin autorización contractual antes de guardar', async () => {
    const expediente = buildExpediente({
      id: 'exp-consent-required',
      status: ExpedienteStatus.EN_COTIZACION,
    });
    jest.spyOn(service, 'findById').mockResolvedValue(expediente);
    const save = jest.fn();
    const findConsent = jest.fn().mockResolvedValue([]);
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager: { findOne: async () => expediente, find: findConsent, save } }),
    );

    await expect(
      service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.LISTO_PARA_INSTALACION },
        'user-1',
      ),
    ).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: {
        code: 'EXPEDIENTE_DATA_AUTHORIZATION_REQUIRED',
        message:
          'Para pasar a Listo para instalación, registra la autorización de tratamiento de datos en Autorizaciones.',
      },
    });

    expect(findConsent).toHaveBeenCalledWith(
      ConsentRecord,
      expect.objectContaining({
        where: { expedienteId: expediente.id },
        order: { obtainedAt: 'ASC', id: 'ASC' },
      }),
    );
    expect(mockRunInTenantSchema).toHaveBeenCalledTimes(2);
    expect(save).not.toHaveBeenCalled();
    expect(auditServiceMock.log).not.toHaveBeenCalled();
    expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
  });

  it('rechaza LISTO cuando el consentimiento contractual más reciente fue revocado', async () => {
    const expediente = buildExpediente({
      id: 'exp-consent-revoked',
      status: ExpedienteStatus.EN_COTIZACION,
    });
    jest.spyOn(service, 'findById').mockResolvedValue(expediente);
    const findConsent = jest.fn().mockResolvedValue([
      {
        consentType: ConsentType.CONTACTO_COMERCIAL,
        status: ConsentStatus.ACEPTADO,
        legacyAccepted: true,
        obtainedAt: new Date('2026-10-15T09:00:00.000Z'),
        revokedAt: null,
        updatedAt: new Date('2026-10-15T09:00:00.000Z'),
      },
      {
        consentType: ConsentType.TRATAMIENTO_DATOS,
        status: ConsentStatus.ACEPTADO,
        legacyAccepted: true,
        obtainedAt: new Date('2026-10-15T10:00:00.000Z'),
        revokedAt: new Date('2026-10-15T12:00:00.000Z'),
        updatedAt: new Date('2026-10-15T12:00:00.000Z'),
      },
      {
        consentType: ConsentType.CONTACTO_OPERATIVO,
        status: ConsentStatus.ACEPTADO,
        legacyAccepted: true,
        obtainedAt: new Date('2026-10-15T13:00:00.000Z'),
        revokedAt: null,
        updatedAt: new Date('2026-10-15T13:00:00.000Z'),
      },
    ]);
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager: { findOne: async () => expediente, find: findConsent } }),
    );

    await expect(
      service.transitionStatus(
        expediente.id,
        { targetStatus: ExpedienteStatus.LISTO_PARA_INSTALACION },
        'user-1',
      ),
    ).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: { code: 'EXPEDIENTE_DATA_AUTHORIZATION_REQUIRED' },
    });
    expect(auditServiceMock.log).not.toHaveBeenCalled();
    expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
  });

  it('emite installation-scheduled al transicionar a INSTALACION_AGENDADA', async () => {
    const actorUserId = '6e2eb956-c266-4c14-b00d-0eea857f66cc';
    const expediente = buildExpediente({
      id: 'exp-installation-scheduled',
      status: ExpedienteStatus.LISTO_PARA_INSTALACION,
      ticketId: 'ticket-001',
      workOrderId: 'work-order-001',
    });
    const createdStatusChanges: Array<Record<string, unknown>> = [];

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (entity: unknown, data: Record<string, unknown>) => {
            if (entity === ExpedienteRecord) {
              Object.assign(expediente, data);
            }
            if (entity === StatusChange) {
              createdStatusChanges.push(data);
            }
            return data;
          },
          create: (_entity: unknown, data: Record<string, unknown>) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => ({
            ...expediente,
            statusChanges: createdStatusChanges,
            contactAttempts: [],
            consents: [],
            coverageChecks: [],
          }),
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 90,
      legal: 90,
      technical: 90,
      operational: 90,
      overall: 90,
    });

    await service.transitionStatus(
      'exp-installation-scheduled',
      { targetStatus: ExpedienteStatus.INSTALACION_AGENDADA, reason: 'Agenda creada en WFM' },
      actorUserId,
    );

    expect(eventEmitterMock.emitAsync).toHaveBeenCalledWith(
      'crm.expediente.installation-scheduled',
      expect.objectContaining({
        tenantId: 'ten-1',
        schemaName: 'tenant_test',
        tenantSlug: 'iwana',
        expedienteId: 'exp-installation-scheduled',
        actorUserId,
      }),
    );
  });

  it('no emite installation-scheduled al transicionar solo a LISTO_PARA_INSTALACION', async () => {
    const actorUserId = '6e2eb956-c266-4c14-b00d-0eea857f66cc';
    const expediente = buildExpediente({
      id: 'exp-ready-only',
      status: ExpedienteStatus.EN_COTIZACION,
      personType: 'PERSONA_JURIDICA',
      documentType: 'NIT',
      documentNumberEncrypted: encryptTestValue('900123456'),
      phonePrimaryEncrypted: encryptTestValue('3001112233'),
      address: 'Dirección sintética',
      municipality: 'Municipio sintético',
      interestedPlanId: 'plan-sintetico',
      feasibility: 'VIABLE',
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          find: jest.fn().mockResolvedValue([
            {
              consentType: ConsentType.TRATAMIENTO_DATOS,
              status: ConsentStatus.ACEPTADO,
              legacyAccepted: true,
              obtainedAt: new Date('2026-10-15T10:00:00.000Z'),
              revokedAt: null,
              updatedAt: new Date('2026-10-15T10:00:00.000Z'),
            },
          ]),
          save: async (entity: unknown, data: Record<string, unknown>) => {
            if (entity === ExpedienteRecord) {
              Object.assign(expediente, data);
            }
            return data;
          },
          create: (_entity: unknown, data: Record<string, unknown>) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => ({
            ...expediente,
            statusChanges: [],
            contactAttempts: [],
            consents: [],
            coverageChecks: [],
          }),
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 90,
      legal: 90,
      technical: 90,
      operational: 90,
      overall: 90,
    });

    await service.transitionStatus(
      'exp-ready-only',
      { targetStatus: ExpedienteStatus.LISTO_PARA_INSTALACION, reason: 'Readiness aprobado' },
      actorUserId,
    );

    expect(eventEmitterMock.emitAsync).not.toHaveBeenCalledWith(
      'crm.expediente.installation-scheduled',
      expect.anything(),
    );
  });

  it('reactiva un expediente descartado al estado previo y limpia el motivo de descarte', async () => {
    const actorUserId = 'f8f5fa0e-c9f3-4d14-97e6-88c61f8f0e5f';
    const expediente = buildExpediente({
      id: 'exp-4',
      status: ExpedienteStatus.DESCARTADO,
      previousStatus: ExpedienteStatus.PRECALIFICADO,
      discardReason: 'Sin contacto',
    });
    const createdStatusChanges: Array<Record<string, unknown>> = [];

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (entity: unknown, data: Record<string, unknown>) => {
            if (entity === ExpedienteRecord) {
              Object.assign(expediente, data);
            }
            if (entity === StatusChange) {
              createdStatusChanges.push(data);
            }
            return data;
          },
          create: (_entity: unknown, data: Record<string, unknown>) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => ({
            ...expediente,
            statusChanges: createdStatusChanges,
            contactAttempts: [],
            consents: [],
            coverageChecks: [],
          }),
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 60,
      legal: 50,
      technical: 40,
      operational: 30,
      overall: 45,
    });

    const updated = await service.reactivate('exp-4', actorUserId);

    expect(updated.status).toBe(ExpedienteStatus.PRECALIFICADO);
    expect(updated.discardReason).toBeNull();
    expect(createdStatusChanges[0]).toEqual(
      expect.objectContaining({
        changedBy: actorUserId,
        fromStatus: ExpedienteStatus.DESCARTADO,
        toStatus: ExpedienteStatus.PRECALIFICADO,
      }),
    );
  });

  it('lista expedientes ocultando PII cifrada y exponiendo solo completitud operativa', async () => {
    const expediente = buildExpediente({
      id: 'exp-list',
      documentNumberEncrypted: 'enc-documento',
      phonePrimaryEncrypted: 'enc-telefono-principal',
      phoneSecondaryEncrypted: 'enc-telefono-secundario',
      emailPrimaryEncrypted: 'enc-email',
      altContactPhoneEncrypted: 'enc-alt-contacto',
      siteContactPhoneEncrypted: 'enc-sitio',
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) => {
      const queryBuilder = {
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[expediente], 1]),
      };

      return callback({
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
        },
      });
    });
    completenessCalculatorMock.calculateBatch.mockResolvedValue(
      new Map([
        [expediente.id, { commercial: 70, legal: 55, technical: 40, operational: 25, overall: 48 }],
      ]),
    );

    const result = await service.findAll({ search: 'Cliente', page: 1, limit: 10 });

    expect(result.total).toBe(1);
    expect(result.data[0]).toEqual(
      expect.objectContaining({
        id: 'exp-list',
        completenessCommercial: 70,
        completenessLegal: 55,
        completenessTechnical: 40,
        completenessOperational: 25,
        documentNumberEncrypted: null,
        phonePrimaryEncrypted: null,
        phoneSecondaryEncrypted: null,
        emailPrimaryEncrypted: null,
        altContactPhoneEncrypted: null,
        siteContactPhoneEncrypted: null,
      }),
    );
  });

  it('aplica búsqueda de nombre sin sensibilidad a mayúsculas', async () => {
    const expediente = buildExpediente({
      id: 'exp-search',
      fullName: 'Luis Gomez',
    });
    const queryBuilder = {
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[expediente], 1]),
    };

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 70,
      legal: 55,
      technical: 40,
      operational: 25,
      overall: 48,
    });

    await service.findAll({ search: 'luis', page: 1, limit: 10 });

    expect(queryBuilder.andWhere).toHaveBeenCalledWith('expediente.fullName ILIKE :search', {
      search: '%luis%',
    });
  });

  it('usa progreso 100 en listado cuando comercial, legal y tecnica estan al 100%', async () => {
    const expediente = buildExpediente({
      id: 'exp-progress-list',
      personType: 'PERSONA_NATURAL',
      firstName: 'Andres',
      lastName: 'Orjuela',
      documentType: 'CC',
      documentNumberEncrypted: 'enc-documento',
      phonePrimaryEncrypted: 'enc-telefono',
      emailPrimaryEncrypted: 'enc-email',
      department: 'CUNDINAMARCA',
      municipality: 'EL_COLEGIO',
      address: 'Calle 1 # 2-3',
      postalCode: '252601',
      stratum: 2,
      neighborhood: 'Centro',
      latitude: 4.58,
      longitude: -74.44,
      interestedPlanId: 'plan-1',
      acquisitionChannel: 'OTRO' as any,
      feasibility: 'VIABLE' as any,
      candidateTechnologies: ['FIBER'] as any,
      availableTechnology: 'FIBER' as any,
      technicalConfidence: 'HIGH' as any,
      evaluationSource: 'MAP' as any,
      identityVerified: 'VERIFICADO',
      legalComplianceStatus: 'AUTORIZADO',
      documentSupports: {
        identity_document: { versions: [{ id: 'v1' }] },
        utility_bill: { versions: [{ id: 'v2' }] },
      } as any,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) => {
      const queryBuilder = {
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[expediente], 1]),
      };

      return callback({
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
        },
      });
    });
    completenessCalculatorMock.calculateBatch.mockResolvedValue(
      new Map([
        [
          expediente.id,
          { commercial: 100, legal: 100, technical: 100, operational: 0, overall: 75 },
        ],
      ]),
    );

    const result = await service.findAll({ page: 1, limit: 10 });

    expect((result.data[0] as any).pipelineProgress).toBe(75);
  });

  it.each([
    [{}, 'expediente.createdAt', 'DESC'],
    [{ sortBy: 'createdAt', sortOrder: 'asc' }, 'expediente.createdAt', 'ASC'],
    [{ sortBy: 'fullName' }, 'LOWER(expediente.fullName)', 'ASC'],
    [{ sortBy: 'fullName', sortOrder: 'desc' }, 'LOWER(expediente.fullName)', 'DESC'],
    [{ sortOrder: 'asc' }, 'expediente.createdAt', 'ASC'],
  ] as const)('ordena el listado con %j y desempata por id', async (sort, column, direction) => {
    const orderBy = jest.fn().mockReturnThis();
    const addOrderBy = jest.fn().mockReturnThis();
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue({
            andWhere: jest.fn().mockReturnThis(),
            orderBy,
            addOrderBy,
            skip: jest.fn().mockReturnThis(),
            take: jest.fn().mockReturnThis(),
            getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
          }),
        },
      }),
    );

    await service.findAll({ page: 1, limit: 10, ...sort });

    expect(orderBy).toHaveBeenCalledWith(column, direction);
    expect(addOrderBy).toHaveBeenCalledWith('expediente.id', direction);
  });

  it('filtra por assignedTo y documentNumber via hash SQL sin decrypt (D-4)', async () => {
    const encryptedDocument = encryptTestValue('900123456');
    const matchingExpediente = buildExpediente({
      id: 'exp-filter',
      assignedTo: 'advisor-1',
      documentNumberEncrypted: encryptedDocument,
      documentNumberHash: hashDocumentNumber('900123456'),
      phonePrimaryEncrypted: 'enc-telefono-principal',
    });
    const andWhere = jest.fn().mockReturnThis();
    const skip = jest.fn().mockReturnThis();
    const take = jest.fn().mockReturnThis();
    const createQueryBuilder = jest.fn().mockReturnValue({
      andWhere,
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip,
      take,
      getManyAndCount: jest.fn().mockResolvedValue([[matchingExpediente], 1]),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 70,
      legal: 55,
      technical: 40,
      operational: 25,
      overall: 48,
    });

    const result = await service.findAll({
      assignedTo: 'advisor-1',
      documentNumber: '900123456',
      page: 1,
      limit: 10,
    } as any);

    expect(createQueryBuilder).toHaveBeenCalledWith(ExpedienteRecord, 'expediente');
    expect(andWhere).toHaveBeenCalledWith('expediente.documentNumberHash = :docHash', {
      docHash: hashDocumentNumber('900123456', testPiiHashKey),
    });
    expect(skip).toHaveBeenCalledWith(0);
    expect(take).toHaveBeenCalledWith(10);
    expect(result.total).toBe(1);
    expect(result.meta).toMatchObject({ page: 1, limit: 10, total: 1, mode: 'page' });
    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.id).toBe('exp-filter');
    expect(result.data[0]?.assignedTo).toBe('advisor-1');
    expect(result.data[0]?.documentNumberEncrypted).toBeNull();
    expect(result.data[0]?.documentNumberHash).toBeNull();
    expect(result.data[0]?.phonePrimaryEncrypted).toBeNull();
  });

  it('resuelve el HMAC de documento desde ConfigService con PII_HASH_KEY ausente del entorno (R8)', async () => {
    const saved = process.env.PII_HASH_KEY;
    delete process.env.PII_HASH_KEY;
    try {
      const andWhere = jest.fn().mockReturnThis();
      const createQueryBuilder = jest.fn().mockReturnValue({
        andWhere,
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[{ id: 'exp-r8' }], 1]),
      });

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            createQueryBuilder,
          },
        }),
      );

      await service.findAll({ documentNumber: '1122334455', page: 1, limit: 10 } as any);

      expect(andWhere).toHaveBeenCalledWith('expediente.documentNumberHash = :docHash', {
        docHash: hmacPii('1122334455', testPiiHashKey),
      });
    } finally {
      if (saved !== undefined) process.env.PII_HASH_KEY = saved;
    }
  });

  it('el HMAC no cambia cuando la clave de configuración y la de entorno coinciden (R8)', () => {
    const saved = process.env.PII_HASH_KEY;
    process.env.PII_HASH_KEY = TEST_PII_HASH_KEY_HEX;
    try {
      expect(hashDocumentNumber('99887766', testPiiHashKey)).toBe(hashDocumentNumber('99887766'));
    } finally {
      if (saved !== undefined) process.env.PII_HASH_KEY = saved;
      else delete process.env.PII_HASH_KEY;
    }
  });

  it('capa limit=10000 a ≤100 en findAll (H-1 residual P3)', async () => {
    const take = jest.fn().mockReturnThis();
    const createQueryBuilder = jest.fn().mockReturnValue({
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take,
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: { createQueryBuilder },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 0,
      legal: 0,
      technical: 0,
      operational: 0,
      overall: 0,
    });

    const result = await service.findAll({ page: 1, limit: 10_000 });

    expect(take).toHaveBeenCalledWith(100);
    expect(result.meta.limit).toBe(100);
    expect(result.meta.limit).toBeLessThanOrEqual(100);
  });

  it('backfillDocumentNumberHashes rellena hash NULL sin loguear PII', async () => {
    const plaintext = '900123456';
    const encrypted = encryptTestValue(plaintext);
    const pending = buildExpediente({
      id: 'exp-backfill',
      documentNumberEncrypted: encrypted,
      documentNumberHash: null,
    });
    const getMany = jest.fn().mockResolvedValueOnce([pending]).mockResolvedValueOnce([]);
    const createQueryBuilder = jest.fn().mockReturnValue({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany,
    });
    const save = jest
      .fn()
      .mockImplementation(async (_entity: unknown, row: ExpedienteRecord) => row);
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: { createQueryBuilder, findOne: async () => pending, save },
      }),
    );

    const result = await service.backfillDocumentNumberHashes(50);

    expect(result).toEqual({ processed: 1, updated: 1, skipped: 0 });
    expect(save).toHaveBeenCalledWith(
      ExpedienteRecord,
      expect.objectContaining({
        id: 'exp-backfill',
        documentNumberHash: hashDocumentNumber(plaintext, testPiiHashKey),
      }),
    );
    for (const call of warnSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain(plaintext);
    }
    warnSpy.mockRestore();
  });

  it('backfillDocumentNumberHashes usa el lote predeterminado y termina cuando no hay filas', async () => {
    const take = jest.fn().mockReturnThis();
    const getMany = jest.fn().mockResolvedValue([]);
    const createQueryBuilder = jest.fn().mockReturnValue({
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take,
      getMany,
    });
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager: { createQueryBuilder } }),
    );

    await expect(service.backfillDocumentNumberHashes()).resolves.toEqual({
      processed: 0,
      updated: 0,
      skipped: 0,
    });
    expect(take).toHaveBeenCalledWith(100);
  });

  it('backfillDocumentNumberHashes omite ciphertext inválido y avanza por ID sin incluirlo en logs', async () => {
    const invalidCipherRow = buildExpediente({
      id: 'exp-invalid-cipher',
      documentNumberEncrypted: 'ciphertext-sintetico-invalido',
      documentNumberHash: null,
    });
    const emptyCipherRow = buildExpediente({
      id: 'exp-empty-cipher',
      documentNumberEncrypted: '',
      documentNumberHash: null,
    });
    const getMany = jest
      .fn()
      .mockResolvedValueOnce([invalidCipherRow, emptyCipherRow])
      .mockResolvedValueOnce([]);
    const andWhere = jest.fn().mockReturnThis();
    const createQueryBuilder = jest.fn().mockReturnValue({
      where: jest.fn().mockReturnThis(),
      andWhere,
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany,
    });
    const warnSpy = jest.spyOn(
      (service as unknown as { logger: { warn: jest.Mock } }).logger,
      'warn',
    );
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder,
          findOne: async (_entity: unknown, options: { where: { id: string } }) =>
            [invalidCipherRow, emptyCipherRow].find((row) => row.id === options.where.id) ?? null,
          save: jest.fn(),
        },
      }),
    );

    await expect(service.backfillDocumentNumberHashes(2)).resolves.toEqual({
      processed: 2,
      updated: 0,
      skipped: 2,
    });

    expect(andWhere).toHaveBeenCalledWith('expediente.id > :afterId', {
      afterId: emptyCipherRow.id,
    });
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('ciphertext-sintetico-invalido');
    warnSpy.mockRestore();
  });

  it('descarga un soporte permitido y rechaza una versión ausente', async () => {
    jest.spyOn(service, 'findById').mockResolvedValue(
      buildExpediente({
        id: 'exp-document-download',
        personType: 'PERSONA_NATURAL',
        documentSupports: {
          identity_document: {
            versions: [
              {
                id: 'version-synthetic',
                fileName: 'identificacion.pdf',
                storedFileName: 'stored-synthetic.pdf',
                mimeType: 'application/pdf',
                sizeBytes: 128,
                uploadedAt: '2026-10-15T10:00:00.000Z',
                uploadedByUserId: 'user-synthetic',
                uploadedByName: 'Equipo interno',
                status: 'APPROVED',
                note: null,
              },
            ],
          },
        } as never,
      }),
    );

    const file = await service.getDocumentSupportFile(
      'exp-document-download',
      'identity_document',
      'version-synthetic',
    );
    expect(file).toMatchObject({ fileName: 'identificacion.pdf', mimeType: 'application/pdf' });
    expect(file.filePath).toContain('identity_document');

    await expect(
      service.getDocumentSupportFile('exp-document-download', 'identity_document', 'missing'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('listContactAttempts emite meta vía buildPageMeta (R3)', async () => {
    const expediente = buildExpediente({ id: 'exp-attempts' });
    jest.spyOn(service, 'findById').mockResolvedValue(expediente);

    const createQueryBuilder = jest.fn().mockReturnValue({
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[{ id: 'att-1' }], 1]),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: { createQueryBuilder },
      }),
    );

    const result = await service.listContactAttempts('exp-attempts', 1, 20);

    expect(result.total).toBe(1);
    expect(result.meta).toMatchObject({
      page: 1,
      limit: 20,
      total: 1,
      mode: 'page',
      hasMore: false,
    });
  });

  it('filtra open, converted, archive y all desde una sola regla de dominio', async () => {
    const baseRows = [
      buildExpediente({ id: 'exp-open', status: ExpedienteStatus.PRECALIFICADO }),
      buildExpediente({ id: 'exp-converted', status: ExpedienteStatus.INSTALACION_AGENDADA }),
      buildExpediente({ id: 'exp-active', status: ExpedienteStatus.CLIENTE_ACTIVO }),
      buildExpediente({ id: 'exp-archived', status: ExpedienteStatus.DESCARTADO }),
    ];

    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 0,
      legal: 0,
      technical: 0,
      operational: 0,
      overall: 0,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue(buildFindAllQueryBuilder(baseRows)),
        },
      }),
    );

    await expect(service.findAll({ view: 'open', limit: 20, page: 1 })).resolves.toMatchObject({
      data: [expect.objectContaining({ id: 'exp-open' })],
      total: 1,
    });
    await expect(service.findAll({ view: 'converted', limit: 20, page: 1 })).resolves.toMatchObject(
      {
        data: [expect.objectContaining({ id: 'exp-converted' })],
        total: 1,
      },
    );
    await expect(service.findAll({ view: 'archive', limit: 20, page: 1 })).resolves.toMatchObject({
      data: expect.arrayContaining([
        expect.objectContaining({ id: 'exp-active' }),
        expect.objectContaining({ id: 'exp-archived' }),
      ]),
      total: 2,
    });

    // view='all' no aplica partición de estado → devuelve todos los registros
    await expect(service.findAll({ view: 'all', limit: 20, page: 1 })).resolves.toMatchObject({
      data: expect.arrayContaining([
        expect.objectContaining({ id: 'exp-open' }),
        expect.objectContaining({ id: 'exp-converted' }),
        expect.objectContaining({ id: 'exp-active' }),
        expect.objectContaining({ id: 'exp-archived' }),
      ]),
      total: 4,
    });
  });

  it('conserva compatibilidad con includeCompleted cuando no se pasa view', async () => {
    const baseRows = [
      buildExpediente({ id: 'exp-open', status: ExpedienteStatus.PRECALIFICADO }),
      buildExpediente({ id: 'exp-active', status: ExpedienteStatus.CLIENTE_ACTIVO }),
    ];

    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 0,
      legal: 0,
      technical: 0,
      operational: 0,
      overall: 0,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue(buildFindAllQueryBuilder(baseRows)),
        },
      }),
    );

    // Sin view, includeCompleted=false → efectivo 'open' → excluye CLIENTE_ACTIVO
    await expect(
      service.findAll({ includeCompleted: false, limit: 20, page: 1 }),
    ).resolves.toMatchObject({
      data: [expect.objectContaining({ id: 'exp-open' })],
      total: 1,
    });

    // Sin view, includeCompleted=true → efectivo 'all' → incluye todos
    await expect(
      service.findAll({ includeCompleted: true, limit: 20, page: 1 }),
    ).resolves.toMatchObject({
      data: expect.arrayContaining([
        expect.objectContaining({ id: 'exp-open' }),
        expect.objectContaining({ id: 'exp-active' }),
      ]),
      total: 2,
    });
  });

  it('aplica búsqueda por nombre con partición open por defecto y permite all cuando se solicita', async () => {
    const baseRows = [
      buildExpediente({
        id: 'exp-open-luis',
        status: ExpedienteStatus.PRECALIFICADO,
        fullName: 'Luis Prospecto',
      }),
      buildExpediente({
        id: 'exp-active-luis',
        status: ExpedienteStatus.CLIENTE_ACTIVO,
        fullName: 'Luis Activo',
      }),
      buildExpediente({
        id: 'exp-open-ana',
        status: ExpedienteStatus.PRECALIFICADO,
        fullName: 'Ana Maria',
      }),
    ];

    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 0,
      legal: 0,
      technical: 0,
      operational: 0,
      overall: 0,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue(buildFindAllQueryBuilder(baseRows)),
        },
      }),
    );

    await expect(service.findAll({ search: 'luis', limit: 20, page: 1 })).resolves.toMatchObject({
      data: [expect.objectContaining({ id: 'exp-open-luis' })],
      total: 1,
    });

    await expect(
      service.findAll({ search: 'luis', view: 'all', limit: 20, page: 1 }),
    ).resolves.toMatchObject({
      data: expect.arrayContaining([
        expect.objectContaining({ id: 'exp-open-luis' }),
        expect.objectContaining({ id: 'exp-active-luis' }),
      ]),
      total: 2,
    });
  });

  it('excluye registros fuera de la vista cuando se combina view + status', async () => {
    const baseRows = [
      buildExpediente({ id: 'exp-open', status: ExpedienteStatus.PRECALIFICADO }),
      buildExpediente({ id: 'exp-archive', status: ExpedienteStatus.CLIENTE_ACTIVO }),
    ];

    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 0,
      legal: 0,
      technical: 0,
      operational: 0,
      overall: 0,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue(buildFindAllQueryBuilder(baseRows)),
        },
      }),
    );

    // CLIENTE_ACTIVO pertenece a la vista 'archive', no a 'open' → debe devolver total 0
    await expect(
      service.findAll({
        view: 'open',
        status: ExpedienteStatus.CLIENTE_ACTIVO,
        limit: 20,
        page: 1,
      }),
    ).resolves.toMatchObject({ data: [], total: 0 });
  });

  it('revoca consentimiento de tratamiento de datos y marca el agregado para cumplimiento', async () => {
    const consentimiento = {
      id: 'consent-1',
      tenantId: 'ten-1',
      expedienteId: 'exp-consent',
      consentType: ConsentType.TRATAMIENTO_DATOS,
      status: ConsentStatus.ACEPTADO,
      channel: 'TELEFONO',
      obtainedAt: new Date('2026-03-24T10:00:00Z'),
      ipAddress: '10.0.0.5',
      legalTextVersion: 'Ley 1581 de 2012',
      evidenceRef: null,
      revokedAt: null,
      revokedReason: null,
      revokedBy: null,
      createdAt: new Date('2026-03-24T10:00:00Z'),
      updatedAt: new Date('2026-03-24T10:00:00Z'),
    };
    const markConsentRevoked = jest.fn().mockResolvedValue(undefined);
    const syncCompletenessUpdate = jest.fn().mockResolvedValue(undefined);

    jest.spyOn(service, 'findById').mockResolvedValue(buildExpediente({ id: 'exp-consent' }));

    mockRunInTenantSchema
      .mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async (entity: unknown) =>
              entity === ExpedienteRecord ? buildExpediente({ id: 'exp-consent' }) : consentimiento,
            update: markConsentRevoked,
            save: async (_entity: unknown, data: typeof consentimiento) => data,
          },
        }),
      )
      .mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => buildExpediente({ id: 'exp-consent' }),
            update: syncCompletenessUpdate,
          },
        }),
      );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 65,
      legal: 30,
      technical: 20,
      operational: 10,
      overall: 31,
    });

    const revoked = await service.revokeConsent(
      'exp-consent',
      'consent-1',
      '  <b>Revocado</b> por solicitud del titular  ',
      'user-consent',
    );

    expect(revoked.status).toBe(ConsentStatus.RECHAZADO);
    expect(revoked.revokedBy).toBe('user-consent');
    expect(revoked.revokedReason).toBe('Revocado por solicitud del titular');
    expect(revoked.revokedAt).toBeInstanceOf(Date);
    expect(markConsentRevoked).toHaveBeenCalledWith(
      ExpedienteRecord,
      { id: 'exp-consent' },
      { dataConsentRevoked: true },
    );
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.UPDATE,
        entityType: 'ConsentRecord',
        entityId: 'consent-1',
        userId: 'user-consent',
        newValue: expect.objectContaining({ reasonProvided: true }),
      }),
    );
    expect(auditServiceMock.log.mock.calls[0]?.[0].newValue).not.toHaveProperty('reason');
  });

  it('acepta payload legado en ingles para crear consentimiento y lo normaliza a español', async () => {
    const savedConsent: Record<string, unknown>[] = [];

    jest
      .spyOn(service, 'findById')
      .mockResolvedValue(buildExpediente({ id: 'exp-consent-create' }));

    mockRunInTenantSchema
      .mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({
          manager: { findOne: async () => buildExpediente({ id: 'exp-consent-create' }) },
        }),
      )
      .mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async (entity: unknown) =>
              entity === ExpedienteRecord ? buildExpediente({ id: 'exp-consent-create' }) : null,
            update: jest.fn(),
            create: (_entity: unknown, data: Record<string, unknown>) => data,
            save: async (_entity: unknown, data: Record<string, unknown>) => {
              savedConsent.push(data);
              return {
                id: 'consent-create-1',
                ...data,
                obtainedAt: new Date('2026-03-26T15:00:00Z'),
                createdAt: new Date('2026-03-26T15:00:00Z'),
                updatedAt: new Date('2026-03-26T15:00:00Z'),
              };
            },
          },
        }),
      )
      .mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => buildExpediente({ id: 'exp-consent-create' }),
            update: jest.fn().mockResolvedValue(undefined),
          },
        }),
      );

    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 70,
      legal: 65,
      technical: 50,
      operational: 40,
      overall: 56,
    });

    await service.createConsent(
      'exp-consent-create',
      {
        consentType: 'DATA_TREATMENT' as any,
        status: 'ACCEPTED' as any,
        channel: 'TELEFONO' as any,
        legalTextVersion: 'Ley 1581 v1',
      },
      'user-consent-create',
      '10.0.0.8',
    );

    expect(savedConsent[0]).toEqual(
      expect.objectContaining({
        consentType: ConsentType.TRATAMIENTO_DATOS,
        status: ConsentStatus.ACEPTADO,
        legalTextVersion: 'legal-v2',
      }),
    );
    expect(privacyLegalTextReadPortMock.current).toHaveBeenCalledWith('AUTORIZACION');
  });

  it.each([
    ['tratamiento aceptado', ConsentType.TRATAMIENTO_DATOS, ConsentStatus.ACEPTADO, true],
    ['tratamiento rechazado', ConsentType.TRATAMIENTO_DATOS, ConsentStatus.RECHAZADO, false],
    ['otra finalidad aceptada', ConsentType.CONTACTO_COMERCIAL, ConsentStatus.ACEPTADO, false],
  ])(
    '%s: quita la marca de revocación solo si corresponde',
    async (_caso, type, status, clears) => {
      const expediente = buildExpediente({ id: 'exp-reauth', dataConsentRevoked: true });
      jest.spyOn(service, 'findById').mockResolvedValue(expediente);
      const update = jest.fn();
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async (entity: unknown) => (entity === ExpedienteRecord ? expediente : null),
            create: (_entity: unknown, data: unknown) => data,
            save: async (_entity: unknown, data: Record<string, unknown>) => ({
              id: 'c-1',
              ...data,
            }),
            update,
          },
        }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({ overall: 0 });

      await service.createConsent(
        'exp-reauth',
        { consentType: type, status, channel: 'TELEFONO', legalTextVersion: 'v' } as any,
        'user-1',
        null,
      );

      const cleared = update.mock.calls.filter(
        ([, , values]) => values?.dataConsentRevoked === false,
      );
      expect(cleared).toEqual(
        clears ? [[ExpedienteRecord, { id: 'exp-reauth' }, { dataConsentRevoked: false }]] : [],
      );
    },
  );

  describe('registrar y retirar autorizaciones', () => {
    type Row = {
      id: string;
      consentType: ConsentType;
      status: ConsentStatus;
      revokedAt: Date | null;
    };
    const row = (overrides: Partial<Row> = {}): Row => ({
      id: 'c-1',
      consentType: ConsentType.TRATAMIENTO_DATOS,
      status: ConsentStatus.ACEPTADO,
      revokedAt: null,
      ...overrides,
    });

    /** `latest` es la última respuesta de la finalidad; `target`, el registro que se revoca. */
    function arrange(latest: Row | null, target: Row | null = latest, hasSubscriber = false) {
      const expediente = buildExpediente({ id: 'exp-rr' });
      jest.spyOn(service, 'findById').mockResolvedValue(expediente);
      subscribersServiceMock.existsByExpedienteId.mockResolvedValue(hasSubscriber);
      const save = jest.fn(async (_entity: unknown, data: Record<string, unknown>) => ({
        id: 'c-new',
        ...data,
      }));
      const findOne = jest.fn(async (entity: unknown, options: { where: { id?: string } }) => {
        if (entity === ExpedienteRecord) return expediente;
        const found = options.where.id ? target : latest;
        return found ? { ...found } : null;
      });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne,
            save,
            create: (_e: unknown, data: unknown) => data,
            update: jest.fn(),
          },
        }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({ overall: 0 });
      return { save, findOne };
    }

    const register = (status: string, consentType: string = ConsentType.TRATAMIENTO_DATOS) =>
      service.createConsent(
        'exp-rr',
        { consentType, status, channel: 'TELEFONO' } as any,
        'user-1',
        null,
      );
    const revoke = () => service.revokeConsent('exp-rr', 'c-1', 'Motivo sintético', 'user-1');

    it('no repite una aceptación cuando la última respuesta ya está vigente', async () => {
      const { save, findOne } = arrange(row());

      await expect(register(ConsentStatus.ACEPTADO)).rejects.toMatchObject({
        status: 400,
        response: { code: 'CONSENT_ALREADY_ACCEPTED' },
      });
      expect(findOne).toHaveBeenCalledWith(expect.anything(), {
        where: { expedienteId: 'exp-rr', consentType: ConsentType.TRATAMIENTO_DATOS },
        order: { obtainedAt: 'DESC', id: 'DESC' },
      });
      expect(save).not.toHaveBeenCalled();
    });

    it.each([ConsentStatus.RECHAZADO, ConsentStatus.PENDIENTE])(
      'permite volver a autorizar cuando la última respuesta es %s',
      async (status) => {
        const { save } = arrange(row({ status }));
        await register(ConsentStatus.ACEPTADO);
        expect(save).toHaveBeenCalledTimes(1);
      },
    );

    it('revoca la aceptación vigente', async () => {
      const { save } = arrange(row());
      await expect(revoke()).resolves.toMatchObject({ status: ConsentStatus.RECHAZADO });
      expect(save).toHaveBeenCalledTimes(1);
    });

    it.each<[string, Row, Row]>([
      [
        'ya revocado',
        row({ status: ConsentStatus.RECHAZADO, revokedAt: new Date() }),
        row({ status: ConsentStatus.RECHAZADO, revokedAt: new Date() }),
      ],
      [
        'pendiente',
        row({ status: ConsentStatus.PENDIENTE }),
        row({ status: ConsentStatus.PENDIENTE }),
      ],
      ['anterior a otra respuesta', row({ id: 'c-2', status: ConsentStatus.RECHAZADO }), row()],
    ])('no revoca un registro %s', async (_caso, latest, target) => {
      const { save } = arrange(latest, target);

      await expect(revoke()).rejects.toMatchObject({
        status: 409,
        response: { code: 'CONSENT_NOT_REVOCABLE' },
      });
      expect(save).not.toHaveBeenCalled();
      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });

    it.each([ConsentType.TRATAMIENTO_DATOS, ConsentType.CONTACTO_COMERCIAL])(
      'con suscriptor no retira %s ni revocando ni con rechazo o pendiente',
      async (consentType) => {
        const { save } = arrange(row({ consentType }), row({ consentType }), true);
        const managed = { status: 409, response: { code: 'CONSENT_MANAGED_BY_SUBSCRIBER' } };

        await expect(revoke()).rejects.toMatchObject(managed);
        await expect(register(ConsentStatus.RECHAZADO, consentType)).rejects.toMatchObject(managed);
        await expect(register(ConsentStatus.PENDIENTE, consentType)).rejects.toMatchObject(managed);
        expect(save).not.toHaveBeenCalled();
      },
    );

    it('con suscriptor permite registrar una aceptación', async () => {
      const { save } = arrange(row({ status: ConsentStatus.RECHAZADO }), null, true);
      await register(ConsentStatus.ACEPTADO);
      expect(save).toHaveBeenCalledTimes(1);
    });

    it('con suscriptor el contacto operativo se sigue rechazando y revocando aquí', async () => {
      const operational = row({ consentType: ConsentType.CONTACTO_OPERATIVO });
      const { save } = arrange(operational, operational, true);

      await revoke();
      await register(ConsentStatus.RECHAZADO, ConsentType.CONTACTO_OPERATIVO);

      expect(save).toHaveBeenCalledTimes(2);
    });
  });

  it.each(['REVOKED', 'REVOCADO'])('el alta no admite el estado %s', (status) => {
    const parsed = CreateConsentSchema.safeParse({
      consentType: ConsentType.TRATAMIENTO_DATOS,
      status,
      channel: 'TELEFONO',
    });
    expect(parsed.success).toBe(false);
  });

  it('bloquea la captura si no hay autorización vigente publicada', async () => {
    jest
      .spyOn(service, 'findById')
      .mockResolvedValue(buildExpediente({ id: 'exp-consent-create' }));
    privacyLegalTextReadPortMock.current.mockResolvedValueOnce(null);
    const save = jest.fn();
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: { findOne: async () => buildExpediente({ id: 'exp-consent-create' }), save },
      }),
    );

    await expect(
      service.createConsent(
        'exp-consent-create',
        {
          consentType: 'DATA_TREATMENT' as any,
          status: 'ACCEPTED' as any,
          channel: 'TELEFONO' as any,
          legalTextVersion: 'versión-cliente-obsoleta',
        },
        'user-consent-create',
        null,
      ),
    ).rejects.toMatchObject({
      response: { code: 'PRIVACY_LEGAL_TEXT_NOT_PUBLISHED' },
    });

    expect(mockRunInTenantSchema).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });

  it('registra cobertura sin intentar nullificar expediente_id en checks ya cargados', async () => {
    const expediente = buildExpediente({
      id: 'exp-coverage',
      createdBy: '959042da-03f9-4dfe-8a45-58b56d4f5b9c',
      coverageChecks: [
        {
          id: 'coverage-existing',
          expedienteId: 'exp-coverage',
          result: 'VIABLE',
        } as any,
      ],
    });
    const saveCoverage = jest.fn().mockResolvedValue({
      id: 'coverage-new',
      tenantId: 'ten-1',
      expedienteId: 'exp-coverage',
      result: 'VIABLE',
      technologyAvailable: 'FIBRA_OPTICA',
      distanceM: 300,
      checkedBy: '959042da-03f9-4dfe-8a45-58b56d4f5b9c',
      checkedAt: new Date('2026-03-26T21:57:37Z'),
      snapshotJson: {},
      addressUsed: 'Cra 19 # 100-50',
    });
    const updateExpediente = jest.fn().mockResolvedValue(undefined);
    const syncCompletenessUpdate = jest.fn().mockResolvedValue(undefined);

    jest.spyOn(service, 'findById').mockResolvedValue(expediente as any);

    mockRunInTenantSchema
      .mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => expediente,
            create: (_entity: unknown, data: Record<string, unknown>) => data,
            save: saveCoverage,
            update: updateExpediente,
          },
        }),
      )
      .mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => expediente,
            update: syncCompletenessUpdate,
          },
        }),
      );

    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 40,
      legal: 33,
      technical: 75,
      operational: 0,
      overall: 37,
    });

    await service.createCoverageCheck(
      'exp-coverage',
      {
        addressUsed: 'Cra 19 # 100-50',
        result: 'VIABLE' as any,
        technologyAvailable: 'FIBRA_OPTICA',
        distanceM: 300,
      },
      '959042da-03f9-4dfe-8a45-58b56d4f5b9c',
    );

    expect(saveCoverage).toHaveBeenCalledTimes(1);
    expect(updateExpediente).toHaveBeenCalledWith(
      ExpedienteRecord,
      { id: 'exp-coverage' },
      expect.objectContaining({
        coverageResult: 'VIABLE',
        availableTechnology: 'FIBRA_OPTICA',
        estimatedDistanceM: 300,
        feasibility: 'VIABLE',
      }),
    );
  });

  it('construye el summary del pipeline sin depender de un limit artificial', async () => {
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) => {
      const queryBuilder = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([
          { status: ExpedienteStatus.NUEVO_POTENCIAL, count: '2' },
          { status: ExpedienteStatus.PRECALIFICADO, count: '1' },
        ]),
      };

      return callback({
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
        },
      });
    });

    const summary = await (service as any).getPipelineSummary();

    expect(summary.total).toBe(3);
    expect(summary.data[ExpedienteStatus.NUEVO_POTENCIAL]).toBe(2);
    expect(summary.data[ExpedienteStatus.PRECALIFICADO]).toBe(1);
    expect(summary.data[ExpedienteStatus.DESCARTADO]).toBe(0);
  });

  it('lee el timeline paginado sin findById ni relaciones del expediente', async () => {
    const findByIdSpy = jest.spyOn(service, 'findById');
    const changedAt = new Date('2026-03-23T11:00:00Z');
    const attemptedAt = new Date('2026-03-23T10:00:00Z');
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'exp-timeline',
        createdBy: 'user-1',
        updatedAt: attemptedAt,
      }),
      findAndCount: jest.fn().mockImplementation(async (entity: unknown) => {
        if (entity === StatusChange) {
          return [
            [
              {
                id: 'status-1',
                expedienteId: 'exp-timeline',
                fromStatus: 'NUEVO_POTENCIAL',
                toStatus: 'PRECALIFICADO',
                changedAt,
                changedBy: 'user-1',
                actorName: null,
                reason: 'Datos recibidos',
              },
            ],
            1,
          ] as const;
        }
        if (entity === ContactAttempt) {
          return [
            [
              {
                id: 'contact-1',
                expedienteId: 'exp-timeline',
                attemptedAt,
                channel: 'TELEFONO',
                result: 'EXITOSO',
                durationMinutes: 5,
                notes: 'Seguimiento inicial',
                advisorId: 'user-1',
                actorName: null,
              },
            ],
            1,
          ] as const;
        }
        return [[], 0] as const;
      }),
      createQueryBuilder: jest.fn().mockReturnValue(buildAuditQueryBuilderMock()),
    };
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
      callback({ manager }),
    );

    const result = await service.getTimelinePage('exp-timeline', 1, 5, 'all');

    expect(findByIdSpy).not.toHaveBeenCalled();
    expect(result.data.events.map((event) => event.id)).toEqual(['status-1', 'contact-1']);
    expect(result.meta).toEqual({
      page: 1,
      limit: 5,
      total: 2,
      totalPages: 1,
      truncated: false,
      hasMore: false,
    });
    expect(manager.findOne).toHaveBeenCalledWith(
      ExpedienteRecord,
      expect.objectContaining({ select: ['id', 'createdBy', 'updatedAt'] }),
    );
    expect(manager.findOne.mock.calls[0]?.[1]).not.toHaveProperty('relations');
    findByIdSpy.mockRestore();
  });

  it.each([
    ['contact', ['contact-1']],
    ['asignaciones', ['responsibility-1', 'attribution-1']],
    ['pipeline', ['status-1']],
    ['system', ['audit-1']],
  ] as const)('aplica el filtro de timeline %s en servidor', async (filter, expectedIds) => {
    const at = new Date('2026-03-23T08:00:00Z');
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'exp-filter',
        createdBy: null,
        updatedAt: new Date('2026-03-23T08:00:00Z'),
      }),
      findAndCount: jest.fn().mockImplementation(async (entity: unknown) => {
        if (entity === ContactAttempt) {
          return [
            [
              {
                id: 'contact-1',
                attemptedAt: at,
                channel: 'EMAIL',
                result: 'EXITOSO',
                durationMinutes: null,
                notes: null,
                advisorId: 'user-1',
                actorName: null,
              },
            ],
            1,
          ];
        }
        if (entity === OperationalResponsibilityHistory) {
          return [
            [
              {
                id: 'responsibility-1',
                previousResponsibleUserId: null,
                newResponsibleUserId: 'user-1',
                changedBy: 'user-1',
                changedAt: at,
                notes: null,
              },
            ],
            1,
          ];
        }
        if (entity === SalesAttribution) {
          return [
            [
              {
                id: 'attribution-1',
                actorId: 'user-1',
                actorRole: 'SALES',
                actorName: 'Asesor',
                acquisitionChannel: 'WEB',
                attributedAt: at,
                attributedBy: 'user-1',
                revokedAt: null,
                revokedBy: null,
                revokedReason: null,
              },
            ],
            1,
          ];
        }
        if (entity === StatusChange) {
          return [
            [
              {
                id: 'status-1',
                fromStatus: 'NUEVO_POTENCIAL',
                toStatus: 'PRECALIFICADO',
                changedAt: at,
                changedBy: 'user-1',
                actorName: null,
                reason: null,
              },
            ],
            1,
          ];
        }
        return [[], 0];
      }),
      createQueryBuilder: jest.fn().mockReturnValue({
        ...buildAuditQueryBuilderMock(),
        getRawMany: jest.fn().mockResolvedValue([
          {
            id: 'audit-1',
            userId: 'user-1',
            action: AuditAction.CREATE,
            section: null,
            actorName: null,
            createdAt: at,
          },
        ]),
        getRawOne: jest.fn().mockResolvedValue({ count: '1' }),
      }),
    };
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
      callback({ manager }),
    );

    const result = await service.getTimelinePage('exp-filter', 1, 5, filter);

    expect(result.data.events.map((event) => event.id)).toEqual(expectedIds);
    if (filter === 'system') {
      expect(manager.createQueryBuilder).toHaveBeenCalled();
    } else {
      const queriedEntities = manager.findAndCount.mock.calls.map((call: unknown[]) => call[0]);
      expect(queriedEntities).toHaveLength(filter === 'asignaciones' ? 2 : 1);
    }
  });

  it('ordena por fecha e id y pagina de forma estable', async () => {
    const sameDate = new Date('2026-03-23T10:00:00Z');
    const manager = {
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'exp-page', createdBy: null, updatedAt: sameDate }),
      findAndCount: jest.fn().mockImplementation(async (entity: unknown) =>
        entity === ContactAttempt
          ? [
              [
                {
                  id: 'contact-a',
                  attemptedAt: sameDate,
                  channel: 'EMAIL',
                  result: 'EXITOSO',
                  durationMinutes: null,
                  notes: null,
                  advisorId: 'user-1',
                  actorName: null,
                },
                {
                  id: 'contact-c',
                  attemptedAt: sameDate,
                  channel: 'EMAIL',
                  result: 'EXITOSO',
                  durationMinutes: null,
                  notes: null,
                  advisorId: 'user-1',
                  actorName: null,
                },
                {
                  id: 'contact-b',
                  attemptedAt: sameDate,
                  channel: 'EMAIL',
                  result: 'EXITOSO',
                  durationMinutes: null,
                  notes: null,
                  advisorId: 'user-1',
                  actorName: null,
                },
              ],
              3,
            ]
          : [[], 0],
      ),
    };
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
      callback({ manager }),
    );

    const result = await service.getTimelinePage('exp-page', 2, 1, 'contact');

    expect(result.data.events.map((event) => event.id)).toEqual(['contact-b']);
    expect(result.meta).toEqual({
      page: 2,
      limit: 1,
      total: 3,
      totalPages: 3,
      truncated: false,
      hasMore: true,
    });
  });

  it('acota totalPages al máximo físico de 500 eventos y marca truncamiento', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'exp-capped',
        createdBy: null,
        updatedAt: new Date('2026-03-23T10:00:00Z'),
      }),
      // El total sale de las líneas leídas; los 700 del contador solo marcan el truncamiento.
      findAndCount: jest.fn().mockResolvedValue([
        Array.from({ length: 500 }, (_, index) => ({
          id: `contact-${index}`,
          attemptedAt: new Date(1_700_000_000_000 - index * 1000),
          advisorId: 'user-1',
        })),
        700,
      ]),
    };
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
      callback({ manager }),
    );

    const result = await service.getTimelinePage('exp-capped', 16, 30, 'contact');

    expect(result.meta).toEqual({
      page: 16,
      limit: 30,
      total: 480,
      totalPages: 16,
      truncated: true,
      hasMore: false,
    });
  });

  it('omite piiaAccess y campos sensibles de los eventos de sistema', async () => {
    const manager = {
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'exp-safe', createdBy: null, updatedAt: new Date() }),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
      createQueryBuilder: jest.fn().mockReturnValue(buildAuditQueryBuilderMock()),
    };
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
      callback({ manager }),
    );

    const result = await service.getTimelinePage('exp-safe', 1, 5, 'system');

    expect(result.data.events).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('ciphertext');
    expect(JSON.stringify(result)).not.toContain('snapshotJson');
    const builder = manager.createQueryBuilder.mock.results[0]?.value as {
      andWhere: jest.Mock;
    };
    expect(builder.andWhere.mock.calls.flat().join(' ')).toContain('piiaAccess');
  });

  it('conserva el actor histórico proyectado cuando el usuario ya no existe', async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue({
        id: 'exp-actor-fallback',
        createdBy: 'user-no-match',
        updatedAt: new Date('2026-03-23T12:40:00Z'),
      }),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
      createQueryBuilder: jest.fn().mockReturnValue({
        ...buildAuditQueryBuilderMock(),
        getRawMany: jest.fn().mockResolvedValue([
          {
            id: 'audit-actor-fallback',
            action: AuditAction.UPDATE,
            userId: 'user-no-match',
            section: 'identification',
            actorName: 'Usuario histórico',
            createdAt: new Date('2026-03-23T12:35:00Z'),
          },
        ]),
        getRawOne: jest.fn().mockResolvedValue({ count: '1' }),
      }),
    };
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
      callback({ manager }),
    );

    const timeline = await service.getTimelineSummary('exp-actor-fallback');

    expect(timeline.activities[0]?.actor.name).toBe('Usuario histórico');
  });

  it('mantiene el tenant context y devuelve 404 si el expediente no existe', async () => {
    const manager = { findOne: jest.fn().mockResolvedValue(null), find: jest.fn() };
    mockRunInTenantSchema.mockImplementationOnce(async (_ds, schema, callback) => {
      expect(schema).toBe('tenant_test');
      return callback({ manager });
    });

    await expect(service.getTimelinePage('missing-expediente')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(manager.find).not.toHaveBeenCalled();
  });

  it('persiste campos nuevos de identificacion para persona juridica', async () => {
    const expediente = buildExpediente({
      id: 'exp-legal',
      personType: null,
      companyName: null,
      primaryContactName: null,
      primaryContactRole: null,
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 50,
      legal: 30,
      technical: 0,
      operational: 0,
      overall: 20,
    });

    const updated = await service.updateSection(
      'exp-legal',
      {
        section: ExpedienteSection.IDENTIFICATION,
        data: {
          personType: 'PERSONA_JURIDICA',
          companyName: 'Empresa Demo SAS',
          primaryContactName: 'Laura Perez',
          primaryContactRole: 'Representante legal',
          documentType: 'NIT',
          documentNumber: '900123456',
        },
      },
      'user-1',
    );

    expect(updated.companyName).toBe('Empresa Demo SAS');
    expect(updated.primaryContactName).toBe('Laura Perez');
    expect(updated.primaryContactRole).toBe('Representante legal');
  });

  it('deriva fullName desde firstName y lastName para persona natural', async () => {
    const expediente = buildExpediente({ id: 'exp-natural' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 10,
      legal: 20,
      technical: 30,
      operational: 40,
      overall: 25,
    });

    const updated = await service.updateSection(
      'exp-natural',
      {
        section: ExpedienteSection.IDENTIFICATION,
        data: {
          personType: 'PERSONA_NATURAL',
          firstName: 'Laura',
          lastName: 'Perez',
          documentType: 'CC',
          documentNumber: '1012345678',
        },
      },
      'user-1',
    );

    expect(updated.fullName).toBe('Laura Perez');
    expect(updated.companyName).toBeNull();
    expect(updated.documentNumberHash).toBe(hashDocumentNumber('1012345678', testPiiHashKey));
    expect(updated.documentNumberEncrypted).toBeTruthy();
  });

  describe('documento sin reenviar en identificación (S-13)', () => {
    const naturalData = {
      personType: 'PERSONA_NATURAL',
      firstName: 'Laura',
      lastName: 'Perez',
      documentType: 'CC',
    };
    const mockTenantWith = (expediente: ExpedienteRecord) =>
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            save: async (_entity: unknown, data: ExpedienteRecord) => data,
            update: jest.fn().mockResolvedValue(undefined),
            findOne: async () => expediente,
          },
        }),
      );

    it('conserva el documento guardado cuando la sección no lo reenvía', async () => {
      mockTenantWith(buildExpediente({ id: 'exp-keep' }));
      completenessCalculatorMock.calculate.mockResolvedValue({
        commercial: 0,
        legal: 0,
        technical: 0,
        operational: 0,
        overall: 0,
      });
      const first = await service.updateSection(
        'exp-keep',
        {
          section: ExpedienteSection.IDENTIFICATION,
          data: { ...naturalData, documentNumber: '1012345678' },
        },
        'user-1',
      );
      const storedCipher = first.documentNumberEncrypted;

      const second = await service.updateSection(
        'exp-keep',
        {
          section: ExpedienteSection.IDENTIFICATION,
          data: { ...naturalData, firstName: 'Lucía' },
        },
        'user-1',
      );

      expect(second.firstName).toBe('Lucía');
      expect(second.documentNumberEncrypted).toBe(storedCipher);
      expect(second.documentNumberHash).toBe(hashDocumentNumber('1012345678', testPiiHashKey));
    });

    it('guarda sin documento cuando el expediente aún no tiene uno', async () => {
      mockTenantWith(buildExpediente({ id: 'exp-empty', documentNumberEncrypted: null }));

      const updated = await service.updateSection(
        'exp-empty',
        { section: ExpedienteSection.IDENTIFICATION, data: naturalData },
        'user-1',
      );

      expect(updated.fullName).toBe('Laura Perez');
      expect(updated.documentNumberEncrypted).toBeNull();
    });
  });

  it('compara como número las columnas numeric que llegan como texto', async () => {
    const expediente = buildExpediente({
      id: 'exp-numeric',
      latitude: '4.5000000' as unknown as number,
      longitude: '-74.0000000' as unknown as number,
    });
    const save = jest.fn(async (_entity: unknown, data: ExpedienteRecord) => data);
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({ overall: 0 });
    const locate = (latitude: number) =>
      service.updateSection(
        'exp-numeric',
        { section: ExpedienteSection.LOCATION, data: { latitude, longitude: -74 } },
        'user-1',
      );

    await locate(4.5);
    expect(save).not.toHaveBeenCalled();
    expect(auditServiceMock.log).not.toHaveBeenCalled();

    await locate(4.6);
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        newValue: expect.objectContaining({ changedFields: ['latitude'] }),
      }),
    );
  });

  it('findById carga los consentimientos que usa la preparación', async () => {
    const expediente = buildExpediente({
      id: 'exp-consents',
      status: ExpedienteStatus.INSTALACION_AGENDADA,
      identityVerified: 'VERIFIED',
    });
    const authorization = {
      consentType: ConsentType.TRATAMIENTO_DATOS,
      status: ConsentStatus.ACEPTADO,
      obtainedAt: new Date('2026-12-01T00:00:00Z'),
      revokedAt: null,
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async (_entity: unknown, options: { relations?: string[] }) => ({
            ...expediente,
            consents: options.relations?.includes('consents') ? [authorization] : undefined,
          }),
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({ overall: 0 });

    const result = (await service.findById('exp-consents')) as unknown as {
      provisioningReadiness: { missingRequirements: string[] };
    };

    expect(result.provisioningReadiness.missingRequirements.length).toBeGreaterThan(0);
    expect(result.provisioningReadiness.missingRequirements).not.toContain(
      'Consentimientos mínimos vigentes',
    );
  });

  describe('identificación parcial', () => {
    const mockTenantWith = (overrides: Partial<ExpedienteRecord>) => {
      const expediente = buildExpediente({ id: 'exp-partial', ...overrides });
      const save = jest.fn(async (_entity: unknown, data: ExpedienteRecord) => data);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            save,
            update: jest.fn().mockResolvedValue(undefined),
            findOne: async () => expediente,
          },
        }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({ overall: 0 });
      return { expediente, save };
    };
    const saveSection = (section: ExpedienteSection, data: Record<string, unknown>) =>
      service.updateSection('exp-partial', { section, data }, 'user-1');
    const identify = (data: Record<string, unknown>) =>
      saveSection(ExpedienteSection.IDENTIFICATION, data);

    it('guarda solo con nombre y número de documento (CA-04)', async () => {
      mockTenantWith({});

      const updated = await identify({
        personType: 'PERSONA_NATURAL',
        firstName: 'Laura',
        documentNumber: '1012345678',
      });

      expect(updated.fullName).toBe('Laura');
      expect(updated.documentNumberHash).toBe(hashDocumentNumber('1012345678', testPiiHashKey));
      expect(updated.documentType).toBeNull();
    });

    it('conserva lo guardado ante campos ausentes o vacíos y recompone el nombre', async () => {
      const storedCipher = encryptTestValue('1012345678');
      mockTenantWith({
        personType: 'PERSONA_NATURAL',
        firstName: 'Laura',
        lastName: 'Perez',
        documentType: 'CC',
        documentNumberEncrypted: storedCipher,
        identityVerified: 'VERIFIED',
      });

      const updated = await identify({
        personType: 'PERSONA_NATURAL',
        firstName: '  ',
        lastName: 'Gómez',
        documentType: '',
        documentNumber: '',
        identityVerified: '',
      });

      expect(updated).toEqual(
        expect.objectContaining({
          firstName: 'Laura',
          lastName: 'Gómez',
          fullName: 'Laura Gómez',
          documentType: 'CC',
          documentNumberEncrypted: storedCipher,
          identityVerified: 'VERIFIED',
        }),
      );
    });

    it('en persona jurídica conserva el contacto principal que no llega', async () => {
      mockTenantWith({
        personType: 'PERSONA_JURIDICA',
        companyName: 'Empresa Demo SAS',
        primaryContactName: 'Contacto sintético',
        primaryContactRole: 'Cargo sintético',
      });

      const updated = await identify({ personType: 'PERSONA_JURIDICA', documentType: 'NIT' });

      expect(updated).toEqual(
        expect.objectContaining({
          companyName: 'Empresa Demo SAS',
          fullName: 'Empresa Demo SAS',
          primaryContactName: 'Contacto sintético',
          primaryContactRole: 'Cargo sintético',
          documentType: 'NIT',
        }),
      );
    });

    it('al cambiar de tipo de persona limpia los campos del otro tipo', async () => {
      mockTenantWith({ personType: 'PERSONA_NATURAL', firstName: 'Laura', lastName: 'Perez' });

      const updated = await identify({
        personType: 'PERSONA_JURIDICA',
        companyName: 'Empresa Demo SAS',
      });

      expect(updated.firstName).toBeNull();
      expect(updated.lastName).toBeNull();
      expect(updated.fullName).toBe('Empresa Demo SAS');
    });

    it.each([
      ['PERSONA_NATURAL', 'Nombres o apellidos'],
      ['PERSONA_JURIDICA', 'Razon social'],
    ])('sin nombre enviado ni guardado rechaza %s', async (personType, message) => {
      const { save } = mockTenantWith({});

      await expect(identify({ personType, documentNumber: '1012345678' })).rejects.toThrow(message);
      expect(save).not.toHaveBeenCalled();
    });

    it.each([ExpedienteSection.IDENTIFICATION, ExpedienteSection.LEGAL_CONSENT])(
      'rechaza una verificación de identidad desconocida en %s',
      async (section) => {
        const { save } = mockTenantWith({});

        await expect(
          saveSection(section, {
            personType: 'PERSONA_NATURAL',
            firstName: 'Laura',
            identityVerified: 'verified',
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(save).not.toHaveBeenCalled();
      },
    );

    it('guarda la verificación desde Identificación y audita solo el nombre del campo', async () => {
      mockTenantWith({ personType: 'PERSONA_NATURAL', firstName: 'Laura' });

      const updated = await identify({
        personType: 'PERSONA_NATURAL',
        identityVerified: 'NOT_VERIFIED',
      });

      expect(updated.identityVerified).toBe('NOT_VERIFIED');
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          newValue: expect.objectContaining({
            changedFields: expect.arrayContaining(['identityVerified']),
          }),
        }),
      );
    });
  });

  it('acepta persona juridica sin contacto principal ni cargo', async () => {
    const expediente = buildExpediente({ id: 'exp-invalid' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );

    completenessCalculatorMock.calculate.mockResolvedValue({ overall: 0 });

    await expect(
      service.updateSection(
        'exp-invalid',
        {
          section: ExpedienteSection.IDENTIFICATION,
          data: {
            personType: 'PERSONA_JURIDICA',
            companyName: 'Empresa Demo SAS',
            documentType: 'NIT',
            documentNumber: '900123456',
          },
        },
        'user-1',
      ),
    ).resolves.toEqual(expect.objectContaining({ fullName: 'Empresa Demo SAS' }));
  });

  it('acepta persona natural solo con apellidos', async () => {
    const expediente = buildExpediente({ id: 'exp-test' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );

    completenessCalculatorMock.calculate.mockResolvedValue({ overall: 0 });

    await expect(
      service.updateSection(
        'exp-test',
        {
          section: ExpedienteSection.IDENTIFICATION,
          data: {
            personType: 'PERSONA_NATURAL',
            lastName: 'Perez',
            documentType: 'CC',
            documentNumber: '1012345678',
          },
        },
        'user-1',
      ),
    ).resolves.toEqual(expect.objectContaining({ fullName: 'Perez' }));
  });

  it('rechaza documentType fuera del catalogo', async () => {
    const expediente = buildExpediente({ id: 'exp-test' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );

    await expect(
      service.updateSection(
        'exp-test',
        {
          section: ExpedienteSection.IDENTIFICATION,
          data: {
            personType: 'PERSONA_NATURAL',
            firstName: 'Laura',
            lastName: 'Perez',
            documentType: 'PASAPORTE_FALSO',
            documentNumber: '1012345678',
          },
        },
        'user-1',
      ),
    ).rejects.toThrow('Tipo de documento');
  });

  it('redacta documentNumber en auditoria al actualizar identificacion', async () => {
    const expediente = buildExpediente({ id: 'exp-audit' });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
          findOne: async () => expediente,
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 10,
      legal: 20,
      technical: 30,
      operational: 40,
      overall: 25,
    });

    await service.updateSection(
      'exp-audit',
      {
        section: ExpedienteSection.IDENTIFICATION,
        data: {
          personType: 'PERSONA_NATURAL',
          firstName: 'Laura',
          lastName: 'Perez',
          documentType: 'CC',
          documentNumber: '1012345678',
        },
      },
      'user-1',
    );

    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        newValue: expect.objectContaining({
          section: 'identification',
          changedFields: expect.arrayContaining(['firstName', 'lastName', 'documentType']),
        }),
      }),
    );
    const auditPayload = auditServiceMock.log.mock.calls[0]?.[0] as {
      newValue: { changedFields: string[] };
    };
    expect(auditPayload.newValue.changedFields).not.toContain('documentNumberEncrypted');
    expect(auditPayload.newValue.changedFields).not.toContain('documentNumberHash');
    expect(auditPayload.newValue.changedFields).not.toContain('documentNumber');
  });

  it('rechaza viabilidad tecnica viable cuando falta tecnologia recomendada', async () => {
    const expediente = buildExpediente({ id: 'exp-tech-invalid' });
    jest.spyOn(service, 'findById').mockResolvedValue(expediente);
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager: { findOne: async () => expediente } }),
    );

    await expect(
      service.updateSection(
        'exp-tech-invalid',
        {
          section: ExpedienteSection.TECHNICAL_FEASIBILITY,
          data: {
            feasibility: TechnicalViabilityResult.VIABLE,
            candidateTechnologies: ['FIBER'],
            technicalConfidence: 'HIGH',
            evaluationSource: 'MAP',
          },
        },
        'user-tech',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('persiste viabilidad tecnica estructurada completa cuando el payload es valido', async () => {
    const expediente = buildExpediente({ id: 'exp-tech-valid' });
    const persisted = buildExpediente({
      id: 'exp-tech-valid',
      feasibility: TechnicalViabilityResult.VIABLE,
      candidateTechnologies: ['FIBER'],
      availableTechnology: 'FIBER',
      technicalConfidence: 'HIGH',
      evaluationSource: 'TECHNICAL_SITE_VISIT',
      technicalObservations: 'Viable con ajuste menor de acometida',
    });

    const saveExpediente = jest
      .fn()
      .mockImplementation(async (_entity: unknown, data: ExpedienteRecord) => data);
    const syncCompleteness = jest.fn().mockResolvedValue(undefined);

    jest
      .spyOn(service, 'findById')
      .mockResolvedValueOnce(expediente)
      .mockResolvedValueOnce(persisted);

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
          save: saveExpediente,
          update: syncCompleteness,
        },
      }),
    );

    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 60,
      legal: 40,
      technical: 75,
      operational: 20,
      overall: 49,
    });

    const updated = await service.updateSection(
      'exp-tech-valid',
      {
        section: ExpedienteSection.TECHNICAL_FEASIBILITY,
        data: {
          feasibility: TechnicalViabilityResult.VIABLE,
          candidateTechnologies: ['FIBER'],
          availableTechnology: 'FIBER',
          technicalConfidence: 'HIGH',
          evaluationSource: 'TECHNICAL_SITE_VISIT',
          technicalObservations: 'Viable con ajuste menor de acometida',
        },
      },
      'user-tech',
    );

    expect(updated.feasibility).toBe(TechnicalViabilityResult.VIABLE);
    expect(saveExpediente).toHaveBeenCalledWith(
      ExpedienteRecord,
      expect.objectContaining({
        feasibility: TechnicalViabilityResult.VIABLE,
        candidateTechnologies: ['FIBER'],
        availableTechnology: 'FIBER',
        technicalConfidence: 'HIGH',
        evaluationSource: 'TECHNICAL_SITE_VISIT',
      }),
    );
  });

  it.each([
    {
      label: 'requiere tecnologías candidatas para viable',
      data: { feasibility: TechnicalViabilityResult.VIABLE },
      code: 'CANDIDATE_TECHNOLOGIES_REQUIRED',
    },
    {
      label: 'requiere certeza y fuente para viable',
      data: {
        feasibility: TechnicalViabilityResult.VIABLE,
        candidateTechnologies: ['FIBER'],
        availableTechnology: 'FIBER',
      },
      code: 'TECHNICAL_CONFIDENCE_AND_SOURCE_REQUIRED',
    },
    {
      label: 'requiere candidata antes de evaluar validación pendiente',
      data: { feasibility: TechnicalViabilityResult.VALIDATION_REQUIRED },
      code: 'VALIDATION_REQUIRED_FIELDS_MISSING',
    },
    {
      label: 'requiere certeza al evaluar validación pendiente',
      data: {
        feasibility: TechnicalViabilityResult.VALIDATION_REQUIRED,
        candidateTechnologies: ['FIBER'],
      },
      code: 'VALIDATION_REQUIRED_FIELDS_MISSING',
    },
    {
      label: 'requiere fuente al evaluar validación pendiente',
      data: {
        feasibility: TechnicalViabilityResult.VALIDATION_REQUIRED,
        candidateTechnologies: ['FIBER'],
        technicalConfidence: 'MEDIUM',
      },
      code: 'VALIDATION_REQUIRED_FIELDS_MISSING',
    },
    {
      label: 'requiere observaciones al evaluar validación pendiente',
      data: {
        feasibility: TechnicalViabilityResult.VALIDATION_REQUIRED,
        candidateTechnologies: ['FIBER'],
        technicalConfidence: 'MEDIUM',
        evaluationSource: 'MAP',
      },
      code: 'VALIDATION_REQUIRED_FIELDS_MISSING',
    },
    {
      label: 'requiere fuente para una evaluación no viable',
      data: { feasibility: TechnicalViabilityResult.NOT_VIABLE },
      code: 'NOT_VIABLE_FIELDS_MISSING',
    },
    {
      label: 'requiere observaciones para una evaluación no viable',
      data: {
        feasibility: TechnicalViabilityResult.NOT_VIABLE,
        evaluationSource: 'MAP',
      },
      code: 'NOT_VIABLE_FIELDS_MISSING',
    },
  ])('rechaza la factibilidad técnica cuando $label', async ({ data, code }) => {
    const expediente = buildExpediente({ id: 'exp-tech-requirements' });
    jest.spyOn(service, 'findById').mockResolvedValue(expediente);
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager: { findOne: async () => expediente } }),
    );

    await expect(
      service.updateSection(
        'exp-tech-requirements',
        { section: ExpedienteSection.TECHNICAL_FEASIBILITY, data },
        'user-tech',
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code }) });
  });

  it('acepta validación requerida y evaluación no viable con sus campos obligatorios', async () => {
    const expediente = buildExpediente({ id: 'exp-tech-supported' });
    jest.spyOn(service, 'findById').mockResolvedValue(expediente);
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => expediente,
          save: async (_entity: unknown, data: ExpedienteRecord) => data,
          update: jest.fn().mockResolvedValue(undefined),
        },
      }),
    );
    completenessCalculatorMock.calculate.mockResolvedValue({
      commercial: 20,
      legal: 20,
      technical: 20,
      operational: 0,
      overall: 15,
    });

    for (const data of [
      {
        feasibility: TechnicalViabilityResult.VALIDATION_REQUIRED,
        candidateTechnologies: ['FIBER'],
        technicalConfidence: 'MEDIUM',
        evaluationSource: 'MAP',
        technicalObservations: 'Requiere visita técnica sintética.',
      },
      {
        feasibility: TechnicalViabilityResult.NOT_VIABLE,
        evaluationSource: 'MAP',
        technicalObservations: 'No viable en la evaluación sintética.',
      },
    ]) {
      await expect(
        service.updateSection(
          'exp-tech-supported',
          { section: ExpedienteSection.TECHNICAL_FEASIBILITY, data },
          'user-tech',
        ),
      ).resolves.toBeDefined();
    }
  });

  describe('linkInstallationOperationalRefs', () => {
    const TICKET_UUID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
    const WORK_ORDER_UUID = 'b2c3d4e5-f6a7-8901-bcde-f12345678901';

    it('debe persistir ticketId y workOrderId en el expediente', async () => {
      const expediente = buildExpediente({ id: 'exp-link-refs' });
      const saveSpy = jest.fn(async (_entity: unknown, data: unknown) => data);

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => expediente,
            save: saveSpy,
          },
        }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({
        commercial: 80,
        legal: 50,
        technical: 40,
        operational: 60,
        overall: 57,
      });

      await service.linkInstallationOperationalRefs(
        'exp-link-refs',
        { ticketId: TICKET_UUID, workOrderId: WORK_ORDER_UUID },
        'user-1',
      );

      expect(saveSpy).toHaveBeenCalledWith(
        ExpedienteRecord,
        expect.objectContaining({ ticketId: TICKET_UUID, workOrderId: WORK_ORDER_UUID }),
      );
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditAction.UPDATE,
          entityId: 'exp-link-refs',
          userId: 'user-1',
          newValue: expect.objectContaining({
            ticketId: { from: null, to: TICKET_UUID },
            workOrderId: { from: null, to: WORK_ORDER_UUID },
          }),
        }),
      );
    });

    it('debe persistir lastRescheduleReason y lastRescheduleNotes cuando se proveen', async () => {
      const expediente = buildExpediente({ id: 'exp-link-reschedule' });
      const saveSpy = jest.fn(async (_entity: unknown, data: unknown) => data);

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => expediente,
            save: saveSpy,
          },
        }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({
        commercial: 80,
        legal: 50,
        technical: 40,
        operational: 60,
        overall: 57,
      });

      await service.linkInstallationOperationalRefs(
        'exp-link-reschedule',
        {
          ticketId: TICKET_UUID,
          workOrderId: WORK_ORDER_UUID,
          lastRescheduleReason: 'Clima adverso',
          lastRescheduleNotes: 'Se reprogramó para la próxima semana',
        },
        'user-1',
      );

      expect(saveSpy).toHaveBeenCalledWith(
        ExpedienteRecord,
        expect.objectContaining({
          lastRescheduleReason: 'Clima adverso',
          lastRescheduleNotes: 'Se reprogramó para la próxima semana',
        }),
      );
    });

    it('debe lanzar NotFoundException si el expediente no existe', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => null,
          },
        }),
      );

      await expect(
        service.linkInstallationOperationalRefs(
          'exp-inexistente',
          { ticketId: TICKET_UUID, workOrderId: WORK_ORDER_UUID },
          'user-1',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });
  });

  // ── findById — subscriberSummary enrichment ──

  describe('findById con subscriberSummary', () => {
    it('retorna subscriberSummary cuando existe suscriptor vinculado por expedienteId', async () => {
      const expediente = buildExpediente({
        id: 'exp-linked',
        status: ExpedienteStatus.INSTALACION_AGENDADA,
      });

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: jest.fn().mockResolvedValueOnce(expediente),
          },
        }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({
        commercial: 0,
        legal: 0,
        technical: 0,
        operational: 0,
        overall: 0,
        sectionCompleteness: {},
        installationReadiness: { ready: false, missingFields: [] },
        missingRequirements: [],
      });
      subscribersServiceMock.findSummaryByExpedienteId.mockResolvedValue({
        id: 'sub-1',
        status: SubscriberStatus.PROSPECT,
        fullName: 'Laura Pérez',
      });

      const result = await service.findById('exp-linked');

      expect((result as any).subscriberSummary).toEqual({
        id: 'sub-1',
        status: SubscriberStatus.PROSPECT,
        fullName: 'Laura Pérez',
      });
    });

    it('retorna undefined subscriberSummary cuando no existe suscriptor vinculado', async () => {
      const expediente = buildExpediente({ id: 'exp-unlinked' });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager: { findOne: jest.fn().mockResolvedValueOnce(expediente) } }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({
        commercial: 0,
        legal: 0,
        technical: 0,
        operational: 0,
        overall: 0,
        sectionCompleteness: {},
        installationReadiness: { ready: false, missingFields: [] },
        missingRequirements: [],
      });
      subscribersServiceMock.findSummaryByExpedienteId.mockResolvedValue(null);

      const result = await service.findById('exp-unlinked');
      expect((result as any).subscriberSummary).toBeUndefined();
    });

    it('no propaga errores de subscriberSummary al resultado de findById', async () => {
      const expediente = buildExpediente({ id: 'exp-resilient' });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager: { findOne: jest.fn().mockResolvedValueOnce(expediente) } }),
      );
      completenessCalculatorMock.calculate.mockResolvedValue({
        commercial: 0,
        legal: 0,
        technical: 0,
        operational: 0,
        overall: 0,
        sectionCompleteness: {},
        installationReadiness: { ready: false, missingFields: [] },
        missingRequirements: [],
      });
      subscribersServiceMock.findSummaryByExpedienteId.mockRejectedValue(new Error('DB timeout'));

      // findById must succeed even when subscriber summary throws
      const result = await service.findById('exp-resilient');
      expect(result).toBeDefined();
      expect((result as any).subscriberSummary).toBeUndefined();
    });
  });

  describe('fallos y reintentos del pipeline de conversión', () => {
    const eventPayload = { expedienteId: 'exp-pipeline', actorUserId: 'user-1' };

    function pipelineEmitter() {
      return service as unknown as {
        emitPipelineEventSafely: (
          eventName: string,
          payload: typeof eventPayload,
          expedienteId: string,
        ) => Promise<boolean>;
      };
    }

    function arrangeTenantRunner() {
      const query = jest.fn().mockResolvedValue(undefined);
      const update = jest.fn().mockResolvedValue(undefined);
      const findOne = jest.fn<Promise<unknown>, [unknown, { where: { id?: string } }]>(
        async (entity, options) =>
          entity === ExpedienteRecord
            ? buildExpediente({ id: options.where.id ?? 'exp-pipeline' })
            : { id: 'pending-failure' },
      );
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ query, manager: { update, findOne } }),
      );
      return { query, update, findOne };
    }

    it('audita sin evento ni reintento cuando el estado no pertenece al pipeline', async () => {
      arrangeTenantRunner();
      jest.spyOn(service, 'findById').mockResolvedValue(
        buildExpediente({
          id: 'exp-no-pipeline-event',
          status: ExpedienteStatus.PRECALIFICADO,
        }),
      );

      await expect(
        service.retryConversionEvent('exp-no-pipeline-event', 'user-1'),
      ).resolves.toEqual({
        retried: false,
        resolved: false,
        eventName: null,
      });

      expect(mockRunInTenantSchema).toHaveBeenCalledTimes(1);
      expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
      expect(auditServiceMock.log).toHaveBeenCalledWith({
        action: 'CONVERSION_RETRY',
        entityType: 'Expediente',
        entityId: 'exp-no-pipeline-event',
        userId: 'user-1',
        newValue: { eventName: null, resolved: false, errorCode: null },
      });
    });

    it('audita el evento sin reintento cuando no hay un fallo pendiente', async () => {
      const { findOne } = arrangeTenantRunner();
      findOne.mockImplementation(async (entity: unknown, options: { where: { id?: string } }) =>
        entity === ExpedienteRecord
          ? buildExpediente({ id: options.where.id ?? 'exp-pipeline' })
          : null,
      );
      jest.spyOn(service, 'findById').mockResolvedValue(
        buildExpediente({
          id: 'exp-no-pending-failure',
          status: ExpedienteStatus.LISTO_PARA_INSTALACION,
        }),
      );

      await expect(
        service.retryConversionEvent('exp-no-pending-failure', 'user-1'),
      ).resolves.toEqual({
        retried: false,
        resolved: false,
        eventName: 'crm.expediente.ready-for-installation',
      });

      expect(eventEmitterMock.emitAsync).not.toHaveBeenCalled();
      expect(auditServiceMock.log).toHaveBeenCalledWith({
        action: 'CONVERSION_RETRY',
        entityType: 'Expediente',
        entityId: 'exp-no-pending-failure',
        userId: 'user-1',
        newValue: {
          eventName: 'crm.expediente.ready-for-installation',
          resolved: false,
          errorCode: null,
        },
      });
    });

    it('persiste el código de dominio de la excepción del listener', async () => {
      const { query } = arrangeTenantRunner();
      eventEmitterMock.emitAsync.mockRejectedValueOnce(
        new UnprocessableEntityException({
          code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
          message: 'Autorización requerida.',
        }),
      );

      const resolved = await pipelineEmitter().emitPipelineEventSafely(
        'crm.expediente.ready-for-installation',
        eventPayload,
        eventPayload.expedienteId,
      );

      expect(resolved).toBe(false);
      expect(query).toHaveBeenCalledWith(expect.stringContaining('crm_conversion_failures'), [
        'ten-1',
        'exp-pipeline',
        'crm.expediente.ready-for-installation',
        'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
      ]);
    });

    it('usa CONVERSION_FAILED cuando el error no expone un código de dominio', async () => {
      const { query } = arrangeTenantRunner();
      eventEmitterMock.emitAsync.mockRejectedValueOnce(new Error('listener failed'));

      const resolved = await pipelineEmitter().emitPipelineEventSafely(
        'crm.expediente.ready-for-installation',
        eventPayload,
        eventPayload.expedienteId,
      );

      expect(resolved).toBe(false);
      expect(query).toHaveBeenCalledWith(expect.stringContaining('crm_conversion_failures'), [
        'ten-1',
        'exp-pipeline',
        'crm.expediente.ready-for-installation',
        'CONVERSION_FAILED',
      ]);
    });

    it('usa CONVERSION_FAILED si una HttpException no incluye response.code', async () => {
      const { query } = arrangeTenantRunner();
      eventEmitterMock.emitAsync.mockRejectedValueOnce(
        new UnprocessableEntityException('Fallo sin código de dominio.'),
      );

      const resolved = await pipelineEmitter().emitPipelineEventSafely(
        'crm.expediente.ready-for-installation',
        eventPayload,
        eventPayload.expedienteId,
      );

      expect(resolved).toBe(false);
      expect(query).toHaveBeenCalledWith(expect.stringContaining('crm_conversion_failures'), [
        'ten-1',
        'exp-pipeline',
        'crm.expediente.ready-for-installation',
        'CONVERSION_FAILED',
      ]);
    });

    it('usa CONVERSION_FAILED si response.code no cumple el patrón de código de dominio', async () => {
      const { query } = arrangeTenantRunner();
      eventEmitterMock.emitAsync.mockRejectedValueOnce(
        new UnprocessableEntityException({
          code: 'PII\nINJECTED',
          message: 'Mensaje sintético',
        }),
      );

      const resolved = await pipelineEmitter().emitPipelineEventSafely(
        'crm.expediente.ready-for-installation',
        eventPayload,
        eventPayload.expedienteId,
      );

      expect(resolved).toBe(false);
      expect(query).toHaveBeenCalledWith(expect.stringContaining('crm_conversion_failures'), [
        'ten-1',
        'exp-pipeline',
        'crm.expediente.ready-for-installation',
        'CONVERSION_FAILED',
      ]);
    });

    it('devuelve pendiente si no puede persistir el fallo de conversión', async () => {
      mockRunInTenantSchema.mockRejectedValueOnce(new Error('persistence unavailable'));
      eventEmitterMock.emitAsync.mockRejectedValueOnce(new Error('listener failed'));

      await expect(
        pipelineEmitter().emitPipelineEventSafely(
          'crm.expediente.ready-for-installation',
          eventPayload,
          eventPayload.expedienteId,
        ),
      ).resolves.toBe(false);
    });

    it('no resuelve el reintento listo si no existe un suscriptor vinculado', async () => {
      const { query, update } = arrangeTenantRunner();
      jest.spyOn(service, 'findById').mockResolvedValue(
        buildExpediente({
          id: 'exp-ready-pending',
          status: ExpedienteStatus.LISTO_PARA_INSTALACION,
        }),
      );
      eventEmitterMock.emitAsync.mockResolvedValue([]);
      subscribersServiceMock.findByExpedienteId.mockResolvedValue(null);

      await expect(service.retryConversionEvent('exp-ready-pending', 'user-1')).resolves.toEqual({
        retried: true,
        resolved: false,
        eventName: 'crm.expediente.ready-for-installation',
      });

      expect(query).toHaveBeenCalledWith(expect.stringContaining('crm_conversion_failures'), [
        'ten-1',
        'exp-ready-pending',
        'crm.expediente.ready-for-installation',
        'CONVERSION_FAILED',
      ]);
      expect(update).not.toHaveBeenCalled();
      expect(auditServiceMock.log).toHaveBeenCalledWith({
        action: 'CONVERSION_RETRY',
        entityType: 'Expediente',
        entityId: 'exp-ready-pending',
        userId: 'user-1',
        newValue: {
          eventName: 'crm.expediente.ready-for-installation',
          resolved: false,
          errorCode: null,
        },
      });
    });

    it('solo resuelve la activación cuando el suscriptor vinculado queda ACTIVE', async () => {
      const { query, update } = arrangeTenantRunner();
      jest.spyOn(service, 'findById').mockResolvedValue(
        buildExpediente({
          id: 'exp-activation-pending',
          status: ExpedienteStatus.CLIENTE_ACTIVO,
        }),
      );
      eventEmitterMock.emitAsync.mockResolvedValue([]);
      subscribersServiceMock.findByExpedienteId.mockResolvedValue({
        id: 'sub-pending',
        status: SubscriberStatus.PROSPECT,
      });

      await expect(
        service.retryConversionEvent('exp-activation-pending', 'user-1'),
      ).resolves.toEqual({
        retried: true,
        resolved: false,
        eventName: 'crm.expediente.activated',
      });
      expect(query).toHaveBeenCalledWith(expect.stringContaining('crm_conversion_failures'), [
        'ten-1',
        'exp-activation-pending',
        'crm.expediente.activated',
        'CONVERSION_FAILED',
      ]);
      expect(update).not.toHaveBeenCalled();

      subscribersServiceMock.findByExpedienteId.mockResolvedValueOnce({
        id: 'sub-active',
        status: SubscriberStatus.ACTIVE,
      });
      await expect(
        service.retryConversionEvent('exp-activation-pending', 'user-1'),
      ).resolves.toEqual({
        retried: true,
        resolved: true,
        eventName: 'crm.expediente.activated',
      });
      expect(update).toHaveBeenCalledTimes(1);
    });

    it('R1: en INSTALACION_AGENDADA reintenta el evento de LISTO_PARA_INSTALACION, el que deja fallos pendientes', async () => {
      const { query } = arrangeTenantRunner();
      jest.spyOn(service, 'findById').mockResolvedValue(
        buildExpediente({
          id: 'exp-scheduled-pending',
          status: ExpedienteStatus.INSTALACION_AGENDADA,
        }),
      );
      eventEmitterMock.emitAsync.mockResolvedValue([]);
      subscribersServiceMock.findByExpedienteId.mockResolvedValue(null);

      await expect(
        service.retryConversionEvent('exp-scheduled-pending', 'user-1'),
      ).resolves.toEqual({
        retried: true,
        resolved: false,
        eventName: 'crm.expediente.ready-for-installation',
      });
      expect(eventEmitterMock.emitAsync.mock.calls.map(([name]) => name)).toEqual([
        'crm.expediente.ready-for-installation',
      ]);
      expect(query).toHaveBeenCalledWith(expect.stringContaining('crm_conversion_failures'), [
        'ten-1',
        'exp-scheduled-pending',
        'crm.expediente.ready-for-installation',
        'CONVERSION_FAILED',
      ]);
    });
  });

  it('resuelve nombres del expediente y conserva null para IDs ausentes en batch', async () => {
    const manager = {
      find: jest.fn().mockResolvedValue([
        {
          id: 'exp-person',
          fullName: '  ',
          firstName: ' Ana ',
          lastName: ' Torres ',
          companyName: null,
        },
        {
          id: 'exp-company',
          fullName: null,
          firstName: null,
          lastName: null,
          companyName: ' Empresa sintética ',
        },
      ]),
    };

    await expect(service.findDisplayNamesByIds(manager as never, [])).resolves.toEqual(new Map());
    expect(manager.find).not.toHaveBeenCalled();

    const names = await service.findDisplayNamesByIds(manager as never, [
      'exp-person',
      'exp-company',
      'exp-person',
      'exp-missing',
    ]);

    expect(manager.find).toHaveBeenCalledWith(
      ExpedienteRecord,
      expect.objectContaining({ where: { id: expect.anything() } }),
    );
    expect([...names]).toEqual([
      ['exp-person', 'Ana Torres'],
      ['exp-company', 'Empresa sintética'],
      ['exp-missing', null],
    ]);
  });

  it('valida el código corto y resuelve el nombre comercial cuando falta el nombre personal', async () => {
    const getOne = jest
      .fn()
      .mockResolvedValueOnce({
        id: 'ABCD1234-exp',
        fullName: ' ',
        firstName: null,
        lastName: null,
        companyName: ' Empresa sintética ',
      })
      .mockResolvedValueOnce(null);
    const queryBuilder = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne,
    };
    const manager = { createQueryBuilder: jest.fn().mockReturnValue(queryBuilder) };

    await expect(service.findDisplayNameByShortCode(manager as never, 'bad')).resolves.toBeNull();
    expect(manager.createQueryBuilder).not.toHaveBeenCalled();

    await expect(
      service.findDisplayNameByShortCode(manager as never, 'abcd1234-extra'),
    ).resolves.toBe('Empresa sintética');
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'UPPER(SUBSTRING(expediente.id::text, 1, 8)) = :code',
      { code: 'ABCD1234' },
    );
    await expect(
      service.findDisplayNameByShortCode(manager as never, 'ABCD1234'),
    ).resolves.toBeNull();
    // No abre otra conexión: usa la del llamante.
    expect(mockRunInTenantSchema).not.toHaveBeenCalled();
  });

  it('prefiere el nombre completo y el personal al comercial, y devuelve null sin ninguno', async () => {
    const manager = {
      find: jest.fn().mockResolvedValue([
        {
          id: 'exp-person-name',
          fullName: '  ',
          firstName: ' Luis ',
          lastName: ' Gómez ',
          companyName: 'Empresa sintética',
        },
        {
          id: 'exp-full-name',
          fullName: ' Nombre completo ',
          firstName: 'Otro',
          lastName: 'Nombre',
          companyName: 'Empresa sintética',
        },
        {
          id: 'exp-no-name',
          fullName: ' ',
          firstName: null,
          lastName: null,
          companyName: null,
        },
      ]),
    };

    const names = await service.findDisplayNamesByIds(manager as never, [
      'exp-person-name',
      'exp-full-name',
      'exp-no-name',
    ]);

    expect([...names]).toEqual([
      ['exp-person-name', 'Luis Gómez'],
      ['exp-full-name', 'Nombre completo'],
      ['exp-no-name', null],
    ]);
  });

  it('no audita ni persiste secciones cuando el payload parcial no trae campos', async () => {
    const expediente = buildExpediente({ id: 'exp-empty-section-update' });
    jest.spyOn(service, 'findById').mockResolvedValue(expediente);
    const save = jest.fn();
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager: { findOne: async () => expediente, save } }),
    );

    for (const section of [
      ExpedienteSection.CONTACT,
      ExpedienteSection.LOCATION,
      ExpedienteSection.COMMERCIAL_INTEREST,
      ExpedienteSection.TECHNICAL_FEASIBILITY,
      ExpedienteSection.LEGAL_CONSENT,
      ExpedienteSection.BILLING,
      ExpedienteSection.INSTALLATION,
    ]) {
      await expect(
        service.updateSection('exp-empty-section-update', { section, data: {} }, 'user-1'),
      ).resolves.toBe(expediente);
    }

    expect(auditServiceMock.log).not.toHaveBeenCalled();
    expect(completenessCalculatorMock.calculate).not.toHaveBeenCalled();
    expect(mockRunInTenantSchema).toHaveBeenCalledTimes(7);
    expect(save).not.toHaveBeenCalled();
  });
});

function resolveActor(actorId: string) {
  const actorDirectory: Record<string, { id: string; name: string; role: string | null }> = {
    'user-1': { id: 'user-1', name: 'Carlos Mejía', role: 'ADMIN' },
    'user-2': { id: 'user-2', name: 'Ana Torres', role: 'ADMIN' },
    'user-creator': { id: 'user-creator', name: 'Carlos Mejía', role: 'ADMIN' },
    'user-editor': { id: 'user-editor', name: 'Ana Torres', role: 'ADMIN' },
    'user-sales': { id: 'user-sales', name: 'Laura Pérez', role: 'SALES' },
    'user-admin': { id: 'user-admin', name: 'Carlos Mejía', role: 'ADMIN' },
    'user-liliana': {
      id: 'user-liliana',
      name: 'Liliana Paola Borda Ovalle',
      role: 'ADMIN',
    },
  };

  return actorDirectory[actorId] ?? null;
}

function buildExpediente(overrides: Partial<ExpedienteRecord>): ExpedienteRecord {
  return {
    id: 'exp-base',
    tenantId: 'ten-1',
    status: ExpedienteStatus.NUEVO_POTENCIAL,
    previousStatus: null,
    statusChangedAt: new Date('2026-03-23T00:00:00Z'),
    discardReason: null,
    fullName: 'Cliente Demo',
    documentType: null,
    documentNumberEncrypted: null,
    documentNumberHash: null,
    gender: null,
    birthDate: null,
    personType: null,
    companyName: null,
    firstName: null,
    lastName: null,
    primaryContactName: null,
    primaryContactRole: null,
    phonePrimaryEncrypted: null,
    phoneSecondaryEncrypted: null,
    emailPrimaryEncrypted: null,
    emailSecondary: null,
    altContactName: null,
    altContactPhoneEncrypted: null,
    contactPreference: null,
    bestContactTime: null,
    address: null,
    municipality: null,
    department: null,
    postalCode: null,
    stratum: null,
    neighborhood: null,
    latitude: null,
    longitude: null,
    coordinatesSource: null,
    coordinatesConfidence: null,
    accessReferences: null,
    zoneType: null,
    source: 'Web',
    acquisitionChannel: AcquisitionChannel.WEB,
    customerSegment: null,
    sourceDetail: null,
    interestedPlanId: null,
    campaign: null,
    casePriority: null,
    estimatedBudget: null,
    commercialNotes: null,
    coverageResult: null,
    availableTechnology: null,
    estimatedDistanceM: null,
    feasibility: null,
    candidateTechnologies: null,
    technicalConfidence: null,
    evaluationSource: null,
    technicalObservations: null,
    estimatedEquipment: null,
    identityVerified: null,
    legalComplianceStatus: null,
    paymentMethod: null,
    billingCycle: null,
    fiscalName: null,
    fiscalDocument: null,
    fiscalAddress: null,
    rutReference: null,
    installationAddress: null,
    availabilityWindow: null,
    siteContactName: null,
    siteContactPhoneEncrypted: null,
    specialAccessNotes: null,
    requiredMaterials: null,
    ticketId: null,
    workOrderId: null,
    inventoryAssignmentRef: null,
    expansionRequestId: null,
    executionPolicyRef: null,
    checklistCompleted: false,
    evidenceMode: null,
    conformityEvidenceRef: null,
    lastRescheduleReason: null,
    lastRescheduleNotes: null,
    completenessCommercial: 0,
    completenessLegal: 0,
    completenessTechnical: 0,
    completenessOperational: 0,
    createdBy: 'user-base',
    assignedTo: null,
    dataConsentRevoked: false,
    createdAt: new Date('2026-03-23T00:00:00Z'),
    updatedAt: new Date('2026-03-23T00:00:00Z'),
    deletedAt: null,
    contactAttempts: [],
    consents: [],
    coverageChecks: [],
    statusChanges: [],
    ...overrides,
  } as ExpedienteRecord;
}

function encryptTestValue(value: string): string {
  const iv = Buffer.alloc(12, 1);
  const key = Buffer.from(
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    'hex',
  );
  const cipher = require('crypto').createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Crea un mock de QueryBuilder que captura los filtros de andWhere y aplica la
 * partición de estado en memoria, simulando la lógica SQL en tests unitarios.
 */
function buildFindAllQueryBuilder(rows: ExpedienteRecord[]) {
  let statusInFilter: ExpedienteStatus[] | null = null;
  let exactStatusFilter: ExpedienteStatus | null = null;
  let searchFilter: string | null = null;

  function applyFilters(list: ExpedienteRecord[]): ExpedienteRecord[] {
    let result = list;
    if (searchFilter) {
      const normalizedSearch = searchFilter.toLocaleLowerCase();
      result = result.filter((r) => r.fullName.toLocaleLowerCase().includes(normalizedSearch));
    }
    if (statusInFilter) result = result.filter((r) => statusInFilter!.includes(r.status));
    if (exactStatusFilter) result = result.filter((r) => r.status === exactStatusFilter);
    return result;
  }

  const qb: Record<string, jest.Mock> = {
    andWhere: jest.fn((condition: string, params?: Record<string, unknown>) => {
      if (condition.includes('fullName ILIKE :search') && typeof params?.search === 'string') {
        searchFilter = params.search.replaceAll('%', '');
      }
      if (condition.includes('IN (:...allowedStatuses)') && params?.allowedStatuses) {
        statusInFilter = params.allowedStatuses as ExpedienteStatus[];
      }
      if (condition.includes('status = :status') && params?.status) {
        exactStatusFilter = params.status as ExpedienteStatus;
      }
      return qb;
    }),
    orderBy: jest.fn(() => qb),
    addOrderBy: jest.fn(() => qb),
    skip: jest.fn(() => qb),
    take: jest.fn(() => qb),
    getManyAndCount: jest.fn(() => {
      const filtered = applyFilters(rows);
      return Promise.resolve([filtered, filtered.length] as const);
    }),
    getMany: jest.fn(() => Promise.resolve(applyFilters(rows))),
  };
  return qb;
}
