import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AcquisitionChannel, AuditAction, ExpedienteStatus } from '@iwana/shared';
import { ExpedienteDetailBootstrapService } from '../expediente-detail-bootstrap.service';
import {
  CompletenessCalculator,
  type CompletenessResult,
} from '../completeness-calculator.service';
import { PipelineRecommendationService } from '../pipeline-recommendation.service';
import { ExpedienteRecord } from '../entities/expediente-record.entity';
import { CrmConversionFailure } from '../entities/crm-conversion-failure.entity';
import { StatusChange } from '../entities/status-change.entity';
import { ContactAttempt } from '../entities/contact-attempt.entity';
import { CrmActorReadPort } from '../../ports/crm-actor-read.port';
import { CrmAttributionReadPort } from '../../ports/crm-attribution-read.port';
import { CrmResponsibilityReadPort } from '../../ports/crm-responsibility-read.port';
import { CrmSubscriberReadPort } from '../../ports/crm-subscriber-read.port';
import { AuditService } from '../../../audit/audit.service';

const mockRunInTenantSchema = jest.fn();
const mockTenantContextGetOrThrow = jest.fn();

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

describe('ExpedienteDetailBootstrapService', () => {
  let service: ExpedienteDetailBootstrapService;

  const completeness = buildCompleteness();
  const pipelineRecommendation = {
    currentStatus: ExpedienteStatus.NUEVO_POTENCIAL,
    suggestedStatus: ExpedienteStatus.PRECALIFICADO,
    recommendationReason: 'Hay información suficiente para precalificar.',
    blockingRequirements: [],
    informationalRequirements: [],
  };

  const completenessCalculatorMock = {
    loadRelatedContext: jest.fn(),
    calculateFromContext: jest.fn(),
  };
  const pipelineRecommendationServiceMock = {
    getRecommendationFromContext: jest.fn(),
  };
  const attributionsServiceMock = {
    getCurrentAttribution: jest.fn(),
  };
  const responsibilitiesServiceMock = {
    getResponsibility: jest.fn(),
  };
  const subscribersServiceMock = {
    findSummaryByExpedienteId: jest.fn(),
    findActivationRequirementsByExpedienteId: jest.fn(),
  };
  const crmActorReadPortMock = {
    findByIds: jest.fn(),
  };
  const auditServiceMock = {
    log: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockTenantContextGetOrThrow.mockReturnValue({
      tenantId: 'tenant-test',
      schemaName: 'tenant_test',
    });
    completenessCalculatorMock.loadRelatedContext.mockResolvedValue({
      consents: [],
      quotes: [],
      coverageChecks: [],
    });
    completenessCalculatorMock.calculateFromContext.mockResolvedValue(completeness);
    pipelineRecommendationServiceMock.getRecommendationFromContext.mockResolvedValue(
      pipelineRecommendation,
    );
    attributionsServiceMock.getCurrentAttribution.mockResolvedValue(null);
    responsibilitiesServiceMock.getResponsibility.mockResolvedValue(null);
    subscribersServiceMock.findSummaryByExpedienteId.mockResolvedValue(null);
    crmActorReadPortMock.findByIds.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExpedienteDetailBootstrapService,
        { provide: DataSource, useValue: {} },
        { provide: CompletenessCalculator, useValue: completenessCalculatorMock },
        {
          provide: PipelineRecommendationService,
          useValue: pipelineRecommendationServiceMock,
        },
        { provide: CrmAttributionReadPort, useValue: attributionsServiceMock },
        { provide: CrmResponsibilityReadPort, useValue: responsibilitiesServiceMock },
        { provide: CrmSubscriberReadPort, useValue: subscribersServiceMock },
        { provide: CrmActorReadPort, useValue: crmActorReadPortMock },
        { provide: AuditService, useValue: auditServiceMock },
      ],
    }).compile();

    service = module.get<ExpedienteDetailBootstrapService>(ExpedienteDetailBootstrapService);
  });

  it('boundary: construye el bootstrap en el tenant/schema del contexto activo', async () => {
    const expediente = { ...buildExpediente(), feasibility: 'VALIDATION_REQUIRED' };
    Object.assign(expediente, {
      additionalProductIds: ['product-1'],
      additionalServiceIds: ['service-1'],
      latitude: '4.580000' as unknown as number,
      longitude: '-74.440000' as unknown as number,
      stratum: '2' as unknown as number,
    });
    const functionalAudit = {
      userId: 'user-test',
      createdAt: new Date('2026-08-24T10:00:00.000Z'),
      newValue: { section: 'contact' },
    };
    const piiAccessAudit = {
      userId: 'pii-user-test',
      createdAt: new Date('2026-08-24T11:00:00.000Z'),
      newValue: { piiaAccess: 'documentNumber' },
    };
    const projectionQuery = buildProjectionQuery(expediente);
    const metadataFind = jest.fn().mockResolvedValue([piiAccessAudit, functionalAudit]);
    const manager = {
      createQueryBuilder: jest.fn().mockReturnValue(projectionQuery),
      find: metadataFind,
      findOne: jest.fn().mockResolvedValue(null),
    };
    mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
      callback({ manager } as never),
    );
    crmActorReadPortMock.findByIds.mockResolvedValue([{ id: 'user-test', name: 'Usuario prueba' }]);

    const result = await service.getDetailBootstrap('exp-1', 'actor-1');

    expect(mockTenantContextGetOrThrow).toHaveBeenCalledTimes(1);
    expect(mockRunInTenantSchema).toHaveBeenCalledTimes(2);
    expect(mockRunInTenantSchema.mock.calls.every((call) => call[1] === 'tenant_test')).toBe(true);
    const selectedProjectionFields = projectionQuery.select.mock.calls[0][0] as string[];
    for (const projectionField of Object.keys(result.expediente)) {
      if (!['hasLocation', 'privacyMarks', 'privacyRestricted'].includes(projectionField)) {
        expect(selectedProjectionFields).toContain(`expediente.${projectionField}`);
      }
    }
    expect(projectionQuery.select).toHaveBeenCalledWith(
      expect.arrayContaining(['expediente.id', 'expediente.createdAt', 'expediente.updatedAt']),
    );
    // El estrato solo es faltante con uso residencial: el bootstrap lee el segmento (sin exponerlo)
    // para que `calculateFromContext` aplique la misma regla que la ficha.
    expect(selectedProjectionFields).toContain('expediente.customerSegment');
    expect(result.expediente).not.toHaveProperty('customerSegment');
    expect(projectionQuery.select.mock.calls[0][0]).not.toEqual(
      expect.arrayContaining([
        'expediente.documentNumberEncrypted',
        'expediente.phonePrimaryEncrypted',
        'expediente.emailPrimaryEncrypted',
        'expediente.birthDate',
        'expediente.emailSecondary',
        'expediente.firstName',
        'expediente.lastName',
        'expediente.fiscalAddress',
        'expediente.fiscalName',
        'expediente.rutReference',
        'expediente.commercialNotes',
        'expediente.technicalObservations',
        'expediente.address',
        'expediente.municipality',
        'expediente.department',
        'expediente.postalCode',
        'expediente.stratum',
        'expediente.neighborhood',
        'expediente.latitude',
        'expediente.longitude',
      ]),
    );
    const presenceSql = projectionQuery.addSelect.mock.calls.map((call) => String(call[0]));
    expect(projectionQuery.addSelect).toHaveBeenCalledWith(
      "jsonb_typeof(expediente.document_supports->'identity_document'->'versions'->0) = 'object'",
      'bootstrap_document_uploaded_identity_document',
    );
    for (const textColumn of [
      'document_number_encrypted',
      'phone_primary_encrypted',
      'email_primary_encrypted',
      'alt_contact_phone_encrypted',
      'company_name',
      'alt_contact_name',
      'payment_method',
      'billing_cycle',
      'fiscal_name',
      'address',
      'municipality',
      'department',
      'postal_code',
      'neighborhood',
    ]) {
      expect(presenceSql).toEqual(
        expect.arrayContaining([expect.stringContaining(`NULLIF(BTRIM(expediente.${textColumn})`)]),
      );
    }
    for (const numericColumn of ['latitude', 'longitude']) {
      expect(presenceSql).toEqual(
        expect.arrayContaining([
          expect.stringContaining(`expediente.${numericColumn} IS NOT NULL`),
        ]),
      );
    }
    // Un estrato fuera de 1–6 (p. ej. un 0 histórico) no cuenta como presente.
    expect(projectionQuery.addSelect).toHaveBeenCalledWith(
      'CASE WHEN expediente.stratum BETWEEN 1 AND 6 THEN TRUE ELSE FALSE END',
      'bootstrap_has_stratum',
    );
    expect(projectionQuery.addSelect).toHaveBeenCalledWith(
      'CASE WHEN expediente.stratum NOT BETWEEN 1 AND 6 THEN TRUE ELSE FALSE END',
      'bootstrap_has_invalid_stratum',
    );
    expect(metadataFind).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        where: { entityType: 'ExpedienteRecord', entityId: 'exp-1' },
        take: 25,
      }),
    );
    expect(completenessCalculatorMock.calculateFromContext).toHaveBeenCalledTimes(1);
    expect(pipelineRecommendationServiceMock.getRecommendationFromContext).toHaveBeenCalledTimes(1);
    expect(completenessCalculatorMock.calculateFromContext).toHaveBeenCalledWith(
      expect.objectContaining({
        expediente,
        sensitiveFieldPresence: expect.objectContaining({
          documentSupportApproved: {
            identity_document: false,
            utility_bill: false,
            chamber_of_commerce: false,
            rut: false,
            legal_representative_id: false,
          },
          documentSupportUploaded: {
            identity_document: true,
            utility_bill: true,
            chamber_of_commerce: false,
            rut: false,
            legal_representative_id: false,
          },
        }),
      }),
    );
    expect(pipelineRecommendationServiceMock.getRecommendationFromContext).toHaveBeenCalledWith(
      expediente,
      completeness,
      expect.objectContaining({
        documentNumber: true,
        phonePrimary: true,
        emailPrimary: false,
        hasAddress: false,
        hasMunicipality: false,
        hasDepartment: false,
        hasPostalCode: false,
        hasStratum: false,
        hasNeighborhood: false,
        hasLatitude: true,
        hasLongitude: true,
        hasLocation: true,
      }),
    );
    expect(result.expediente.feasibility).toBe('VALIDATION_REQUIRED');
    expect(result.expediente).not.toHaveProperty('contactAttempts');
    expect(result.expediente).not.toHaveProperty('consents');
    expect(result.expediente).not.toHaveProperty('coverageChecks');
    expect(result.expediente).not.toHaveProperty('statusChanges');
    expect(result.expediente).not.toHaveProperty('salesAttributions');
    for (const reservedField of [
      'birthDate',
      'emailSecondary',
      'fiscalName',
      'fiscalAddress',
      'rutReference',
      'firstName',
      'lastName',
      'primaryContactName',
      'altContactName',
      'commercialNotes',
      'technicalObservations',
      'specialAccessNotes',
      'documentSupports',
      'address',
      'municipality',
      'department',
      'postalCode',
      'neighborhood',
      'latitude',
      'longitude',
    ]) {
      expect(result.expediente).not.toHaveProperty(reservedField);
    }
    expect(Object.keys(result.expediente).every((key) => !key.includes('Encrypted'))).toBe(true);
    expect(
      Object.keys(result.expediente).every((key) => !key.toLowerCase().includes('ciphertext')),
    ).toBe(true);
    const serializedProjection = JSON.stringify(result.expediente);
    expect(serializedProjection).not.toContain('Encrypted');
    expect(serializedProjection).not.toContain('ciphertext-test');
    for (const internalAuditField of ['tenantId', 'createdBy', 'deletedAt']) {
      expect(result.expediente).not.toHaveProperty(internalAuditField);
    }
    expect(Object.keys(result).sort()).toEqual(
      [
        'completeness',
        'conversionFailure',
        'currentAttribution',
        'expediente',
        'installationVisitNotice',
        'contactSummary',
        'operationalMetadata',
        'pipelineRecommendation',
        'responsibility',
        'subscriberSummary',
      ].sort(),
    );
    expect(result.subscriberSummary).toBeNull();
    expect((result as unknown as { conversionFailure?: unknown }).conversionFailure).toBeNull();
    expect(result.operationalMetadata.lastActivityAt).toEqual(functionalAudit.createdAt);
    expect(result.operationalMetadata.lastEditedBy.userId).toBe('user-test');
    expect(crmActorReadPortMock.findByIds.mock.calls[0][1]).not.toContain('pii-user-test');
    expect(auditServiceMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.LIST_ACCESS,
        tenantId: 'tenant-test',
        schemaName: 'tenant_test',
        userId: 'actor-1',
        entityType: 'ExpedienteBootstrap',
        entityId: 'exp-1',
        newValue: { surface: 'detail-bootstrap', result: 'success' },
      }),
    );
    expect(result.expediente.createdAt).toEqual(expediente.createdAt);
    expect(result.expediente.updatedAt).toEqual(expediente.updatedAt);
    expect(result.expediente.hasLocation).toBe(true);
    expect(result.expediente.dataConsentRevoked).toBe(false);
    expect(result.expediente.additionalProductIds).toEqual(['product-1']);
    expect(result.expediente.additionalServiceIds).toEqual(['service-1']);
    expect(typeof result.completeness.overall).toBe('number');
  });

  it('proyecta solo el fallo de conversión pendiente más reciente y lo oculta al resolverlo', async () => {
    const expediente = buildExpediente();
    const projectionQuery = buildProjectionQuery(expediente);
    const pendingFailure = {
      eventName: 'crm.expediente.ready-for-installation',
      errorCode: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
      attempts: 2,
      lastFailedAt: new Date('2026-10-15T12:00:00.000Z'),
      expedienteId: 'exp-interno',
      tenantId: 'tenant-interno',
    };
    const findFailure = jest.fn().mockResolvedValue(pendingFailure);
    const manager = {
      createQueryBuilder: jest.fn().mockReturnValue(projectionQuery),
      find: jest.fn().mockResolvedValue([]),
      findOne: findFailure,
    };
    mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
      callback({ manager } as never),
    );

    const pending = (await service.getDetailBootstrap('exp-1', 'actor-1')) as unknown as {
      conversionFailure: {
        eventName: string;
        errorCode: string;
        attempts: number;
        lastFailedAt: Date;
      } | null;
    };

    expect(findFailure).toHaveBeenCalledWith(
      CrmConversionFailure,
      expect.objectContaining({
        where: expect.objectContaining({ expedienteId: 'exp-1' }),
        order: { lastFailedAt: 'DESC' },
        select: ['eventName', 'errorCode', 'attempts', 'lastFailedAt'],
      }),
    );
    expect(pending.conversionFailure).toEqual({
      eventName: 'crm.expediente.ready-for-installation',
      errorCode: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
      attempts: 2,
      lastFailedAt: pendingFailure.lastFailedAt,
      // R5 (ADR-027, enmienda 2026-12-21): un fallo propio de la conversión no vive en el suscriptor.
      causeInSubscriber: false,
    });
    expect(Object.keys(pending.conversionFailure ?? {}).sort()).toEqual(
      // ADR-027 (enmienda 2026-12-21): `missing` se retiró; los faltantes viven en
      // `subscriberSummary.activationRequirements`.
      ['attempts', 'causeInSubscriber', 'errorCode', 'eventName', 'lastFailedAt'].sort(),
    );

    findFailure.mockResolvedValueOnce(null);
    const resolved = (await service.getDetailBootstrap('exp-1', 'actor-1')) as unknown as {
      conversionFailure: unknown;
    };
    expect(resolved.conversionFailure).toBeNull();
  });

  describe('contactSummary', () => {
    const attemptedAt = new Date('2026-12-01T10:00:00Z');
    const nextContactAt = new Date('2027-01-05T14:00:00Z');

    async function summaryFor(expediente: object) {
      mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
        callback({
          manager: {
            createQueryBuilder: jest
              .fn()
              .mockReturnValue(buildProjectionQuery({ ...buildExpediente(), ...expediente })),
            find: jest.fn().mockResolvedValue([]),
            findOne: jest.fn(async (entity: unknown) =>
              entity === ContactAttempt
                ? {
                    attemptedAt,
                    channel: 'TELEFONO',
                    result: 'EXITOSO',
                    notes: 'no debe salir',
                  }
                : null,
            ),
          },
        } as never),
      );
      return (await service.getDetailBootstrap('exp-1', 'actor-1')).contactSummary;
    }

    it('entrega el último contacto sin notas y el próximo programado', async () => {
      await expect(summaryFor({ nextContactAt })).resolves.toEqual({
        lastContact: { attemptedAt, channel: 'TELEFONO', result: 'EXITOSO' },
        nextContactAt,
      });
    });

    it.each([
      [{ status: ExpedienteStatus.DESCARTADO }],
      [{ status: ExpedienteStatus.CLIENTE_ACTIVO }],
      [{ anonymizedAt: new Date('2026-12-01T00:00:00Z') }],
    ])('sin próximo contacto con %j', async (extra) => {
      await expect(summaryFor({ nextContactAt, ...extra })).resolves.toMatchObject({
        nextContactAt: null,
      });
    });
  });

  describe('aviso de la visita no realizada (R6)', () => {
    const changedAt = new Date('2026-12-21T15:00:00.000Z');
    const back = {
      fromStatus: ExpedienteStatus.INSTALACION_AGENDADA,
      toStatus: ExpedienteStatus.LISTO_PARA_INSTALACION,
      reason: 'Instalación no realizada: Cliente ausente.',
      changedAt,
      changedBy: '00000000-0000-0000-0000-000000000000',
    };
    const ready = {
      status: ExpedienteStatus.LISTO_PARA_INSTALACION,
      previousStatus: ExpedienteStatus.INSTALACION_AGENDADA,
    };
    async function noticeFor(expediente: object, last: object | null) {
      const findOne = jest.fn(async (entity: unknown) => (entity === StatusChange ? last : null));
      mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
        callback({
          manager: {
            createQueryBuilder: jest
              .fn()
              .mockReturnValue(buildProjectionQuery({ ...buildExpediente(), ...expediente })),
            find: jest.fn().mockResolvedValue([]),
            findOne,
          },
        } as never),
      );
      const result = await service.getDetailBootstrap('exp-1', 'actor-1');
      return {
        notice: result.installationVisitNotice,
        readHistory: findOne.mock.calls.some(([entity]) => entity === StatusChange),
      };
    }

    it.each([
      'Instalación no realizada: Cliente ausente.',
      'Instalación no realizada.',
      'Visita cancelada.',
    ])('expone el motivo del retroceso automático «%s»', async (reason) => {
      const { notice } = await noticeFor(ready, { ...back, reason });
      expect(notice).toEqual({ reason, occurredAt: changedAt });
    });

    it.each([
      [
        'retroceso manual con el mismo texto que escribe el sistema',
        { ...back, changedBy: '6e2eb956-c266-4c14-b00d-0eea857f66cc' },
      ],
      ['sin motivo', { ...back, reason: null }],
      ['otro cambio más reciente', { ...back, fromStatus: ExpedienteStatus.EN_COTIZACION }],
      ['sin historial', null],
    ])('no lo expone: %s', async (_name, last) => {
      expect((await noticeFor(ready, last)).notice).toBeNull();
    });

    it('en otra etapa no lee el historial', async () => {
      const result = await noticeFor({ ...ready, status: ExpedienteStatus.DESCARTADO }, back);
      expect(result).toEqual({ notice: null, readHistory: false });
    });
  });

  describe('pendientes de activación del suscriptor (ADR-027, enmienda 2026-12-21, R4 y R5)', () => {
    function arrangeFailure(failure: Record<string, unknown> | null) {
      const manager = {
        createQueryBuilder: jest.fn().mockReturnValue(buildProjectionQuery(buildExpediente())),
        find: jest.fn().mockResolvedValue([]),
        findOne: jest.fn().mockResolvedValue(failure),
      };
      mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
        callback({ manager } as never),
      );
    }
    const activatedFailure = (errorCode: string) => ({
      eventName: 'crm.expediente.activated',
      errorCode,
      attempts: 1,
      lastFailedAt: new Date('2026-12-20T12:00:00.000Z'),
    });

    it('calcula en vivo los pendientes del prospecto en su resumen', async () => {
      arrangeFailure(null);
      subscribersServiceMock.findSummaryByExpedienteId.mockResolvedValue({
        id: 'sub-1',
        status: 'PROSPECT',
        fullName: 'Titular ficticio',
      });
      subscribersServiceMock.findActivationRequirementsByExpedienteId.mockResolvedValue({
        fiscalMissing: ['VAT_RESPONSIBILITY'],
        contactMissing: true,
      });

      const result = await service.getDetailBootstrap('exp-1', 'actor-1');

      expect(result.subscriberSummary).toEqual({
        id: 'sub-1',
        status: 'PROSPECT',
        fullName: 'Titular ficticio',
        activationRequirements: { fiscalMissing: ['VAT_RESPONSIBILITY'], contactMissing: true },
      });
      expect(subscribersServiceMock.findActivationRequirementsByExpedienteId).toHaveBeenCalledWith(
        'exp-1',
      );
    });

    it('no calcula pendientes para un suscriptor activo', async () => {
      arrangeFailure(null);
      subscribersServiceMock.findSummaryByExpedienteId.mockResolvedValue({
        id: 'sub-1',
        status: 'ACTIVE',
        fullName: 'Titular ficticio',
      });

      const result = await service.getDetailBootstrap('exp-1', 'actor-1');

      expect(result.subscriberSummary?.activationRequirements).toBeNull();
      expect(
        subscribersServiceMock.findActivationRequirementsByExpedienteId,
      ).not.toHaveBeenCalled();
    });

    it.each([
      ['SUBSCRIBER_FISCAL_DATA_INCOMPLETE', { fiscalMissing: [], contactMissing: false }, true],
      ['SUBSCRIBER_CONTACT_REQUIRED', { fiscalMissing: [], contactMissing: false }, true],
      ['CONVERSION_FAILED', { fiscalMissing: [], contactMissing: true }, true],
      ['CONVERSION_FAILED', { fiscalMissing: [], contactMissing: false }, false],
      ['STRATUM_REQUIRED', { fiscalMissing: ['VAT_RESPONSIBILITY'], contactMissing: false }, false],
    ])(
      'causeInSubscriber con %s y pendientes %j es %s',
      async (errorCode, requirements, expected) => {
        arrangeFailure(activatedFailure(errorCode));
        subscribersServiceMock.findSummaryByExpedienteId.mockResolvedValue({
          id: 'sub-1',
          status: 'PROSPECT',
          fullName: 'Titular ficticio',
        });
        subscribersServiceMock.findActivationRequirementsByExpedienteId.mockResolvedValue(
          requirements,
        );

        const result = await service.getDetailBootstrap('exp-1', 'actor-1');

        expect(result.conversionFailure?.causeInSubscriber).toBe(expected);
      },
    );
  });

  it('acepta flags booleanos serializados y mantiene la proyección segura sin fila raw', async () => {
    const expediente = buildExpediente();
    const projectionQuery = buildProjectionQuery(expediente);
    projectionQuery.getRawAndEntities.mockResolvedValueOnce({
      entities: [expediente],
      raw: [
        {
          bootstrap_has_document_number: 'true',
          bootstrap_has_phone_primary: 'true',
          bootstrap_has_location: 'true',
        },
      ],
    });
    const manager = {
      createQueryBuilder: jest.fn().mockReturnValue(projectionQuery),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
      callback({ manager } as never),
    );

    const withSerializedFlags = await service.getDetailBootstrap('exp-1', 'actor-1');
    expect(withSerializedFlags.expediente.hasLocation).toBe(true);
    expect(completenessCalculatorMock.calculateFromContext).toHaveBeenCalledWith(
      expect.objectContaining({
        sensitiveFieldPresence: expect.objectContaining({
          documentNumber: true,
          phonePrimary: true,
          hasLocation: true,
        }),
      }),
    );

    projectionQuery.getRawAndEntities.mockResolvedValueOnce({ entities: [expediente], raw: [] });
    const withoutRawRow = await service.getDetailBootstrap('exp-1', 'actor-1');
    expect(withoutRawRow.expediente.hasLocation).toBe(false);
    expect(completenessCalculatorMock.calculateFromContext).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sensitiveFieldPresence: expect.objectContaining({
          documentNumber: false,
          phonePrimary: false,
          hasLocation: false,
        }),
      }),
    );
  });

  it('usa metadatos vacíos sin consulta de actores si no hay actor creador ni auditoría', async () => {
    const expediente = buildExpediente();
    expediente.createdBy = undefined as unknown as string;
    const projectionQuery = buildProjectionQuery(expediente);
    const manager = {
      createQueryBuilder: jest.fn().mockReturnValue(projectionQuery),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
      callback({ manager } as never),
    );

    const result = await service.getDetailBootstrap('exp-1', 'actor-1');

    expect(result.operationalMetadata).toEqual({
      createdBy: { userId: null, name: null },
      lastEditedBy: { userId: null, name: null },
      lastActivityAt: expediente.updatedAt,
    });
    expect(crmActorReadPortMock.findByIds).not.toHaveBeenCalled();
  });

  it('rechaza un expediente inexistente sin calcular ni enriquecer', async () => {
    const projectionQuery = buildProjectionQuery(null);
    mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
      callback({
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue(projectionQuery),
        },
      } as never),
    );

    await expect(
      service.getDetailBootstrap('missing-expediente', 'actor-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(completenessCalculatorMock.calculateFromContext).not.toHaveBeenCalled();
    expect(pipelineRecommendationServiceMock.getRecommendationFromContext).not.toHaveBeenCalled();
  });

  it('mantiene el subscriber summary como enriquecimiento opcional', async () => {
    const expediente = buildExpediente();
    const projectionQuery = buildProjectionQuery(expediente);
    const manager = {
      createQueryBuilder: jest.fn().mockReturnValue(projectionQuery),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
      callback({ manager } as never),
    );
    const compatibilityError = Object.assign(new Error('subscriber table unavailable'), {
      driverError: { code: '42P01' },
    });
    subscribersServiceMock.findSummaryByExpedienteId.mockRejectedValue(compatibilityError);

    const result = await service.getDetailBootstrap('exp-1', 'actor-1');

    expect(result.subscriberSummary).toBeNull();
    expect(completenessCalculatorMock.calculateFromContext).toHaveBeenCalledTimes(1);
  });

  it('propaga errores operativos del subscriber summary y registra un warning sin PII', async () => {
    const expediente = buildExpediente();
    const projectionQuery = buildProjectionQuery(expediente);
    const manager = {
      createQueryBuilder: jest.fn().mockReturnValue(projectionQuery),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    mockRunInTenantSchema.mockImplementation(async (_dataSource, _schemaName, callback) =>
      callback({ manager } as never),
    );
    const operationalError = new Error('subscriber store unavailable');
    subscribersServiceMock.findSummaryByExpedienteId.mockRejectedValue(operationalError);

    await expect(service.getDetailBootstrap('exp-1', 'actor-1')).rejects.toThrow(operationalError);
    expect(completenessCalculatorMock.calculateFromContext).toHaveBeenCalledTimes(1);
  });

  it('no resuelve el bootstrap sin contexto de tenant', async () => {
    mockTenantContextGetOrThrow.mockImplementationOnce(() => {
      throw new Error('TenantContext requerido');
    });

    await expect(service.getDetailBootstrap('exp-1', 'actor-1')).rejects.toThrow(
      'TenantContext requerido',
    );
    expect(mockRunInTenantSchema).not.toHaveBeenCalled();
  });
});

function buildCompleteness(): CompletenessResult {
  return {
    commercial: 40,
    legal: 20,
    technical: 30,
    operational: 10,
    overall: 25,
    sectionCompleteness: [],
    installationReadiness: {
      status: 'NOT_READY',
      canTransition: false,
      title: 'No listo para instalación',
      message: 'Faltan datos operativos.',
      blockingRequirements: [],
    },
    missingRequirements: [],
  };
}

function buildProjectionQuery(expediente: ExpedienteRecord | null) {
  const query = {
    select: jest.fn(),
    addSelect: jest.fn(),
    where: jest.fn(),
    getRawAndEntities: jest.fn().mockResolvedValue({
      entities: expediente ? [expediente] : [],
      raw: [
        {
          bootstrap_has_document_number: true,
          bootstrap_has_phone_primary: true,
          bootstrap_has_email_primary: false,
          bootstrap_has_alt_contact_phone: false,
          bootstrap_has_site_contact_phone: false,
          bootstrap_has_address: false,
          bootstrap_has_municipality: false,
          bootstrap_has_department: false,
          bootstrap_has_postal_code: false,
          bootstrap_has_stratum: false,
          bootstrap_has_neighborhood: false,
          bootstrap_has_latitude: true,
          bootstrap_has_longitude: true,
          bootstrap_has_location: true,
          bootstrap_document_identity_approved: false,
          bootstrap_document_utility_bill_approved: false,
          bootstrap_document_uploaded_identity_document: true,
          bootstrap_document_uploaded_utility_bill: true,
          bootstrap_document_chamber_approved: false,
          bootstrap_document_rut_approved: false,
          bootstrap_document_legal_representative_approved: false,
        },
      ],
    }),
  };

  query.select.mockReturnValue(query);
  query.addSelect.mockReturnValue(query);
  query.where.mockReturnValue(query);
  return query;
}

function buildExpediente(): ExpedienteRecord {
  return {
    id: 'exp-1',
    tenantId: 'tenant-test',
    anonymizedAt: null,
    anonymizedRequestId: null,
    status: ExpedienteStatus.NUEVO_POTENCIAL,
    previousStatus: null,
    statusChangedAt: new Date('2026-08-20T10:00:00.000Z'),
    discardReason: null,
    nextContactAt: null,
    assignedTo: null,
    currentResponsibleUserId: null,
    currentResponsibleAssignedAt: null,
    dataConsentRevoked: false,
    fullName: 'Expediente de prueba',
    documentType: 'CC',
    documentNumberEncrypted: 'ciphertext-test',
    documentNumberHash: null,
    gender: null,
    birthDate: null,
    personType: null,
    companyName: null,
    firstName: 'Persona',
    lastName: 'Prueba',
    primaryContactName: null,
    primaryContactRole: null,
    phonePrimaryEncrypted: 'encrypted-phone-test',
    phoneSecondaryEncrypted: null,
    emailPrimaryEncrypted: null,
    emailSecondary: null,
    altContactName: null,
    altContactPhoneEncrypted: null,
    contactPreference: 'EMAIL',
    bestContactTime: '09:00-12:00',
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
    source: 'WEB',
    acquisitionChannel: AcquisitionChannel.WEB,
    customerSegment: null,
    sourceDetail: null,
    interestedPlanId: null,
    additionalProductIds: null,
    additionalServiceIds: [],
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
    documentSupports: null,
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
    createdBy: 'user-test',
    createdAt: new Date('2026-08-20T10:00:00.000Z'),
    updatedAt: new Date('2026-08-24T10:00:00.000Z'),
    deletedAt: null,
    contactAttempts: [],
    consents: [],
    coverageChecks: [],
    statusChanges: [],
    salesAttributions: [],
  };
}
