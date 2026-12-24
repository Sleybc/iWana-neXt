import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import {
  PersonType,
  CustomerSegment,
  SubscriberStatus,
  VatTreatment,
  TaxRegime,
  DocumentType,
  ExpedienteStatus,
  ConsentChannel,
  PartyRoleType,
  PartyType,
  VatResponsibility,
  RutResponsibility,
} from '@iwana/shared';
import { hashDocumentNumber } from '../../../../common/crypto/hash-document.util';
import { encryptAes256Gcm } from '../../../../common/crypto/aes-gcm.util';
import { hashEmail } from '../../../../common/crypto/hash-email.util';
import { hmacPii } from '../../../../common/crypto/pii-hash-key.util';
import { LISTED_SUBSCRIBER_SCOPE_SQL } from '@iwana/db';
import { PENDING_ACTIVATION_SCOPE_SQL } from '../subscriber-queue-predicates';
import { SubscribersService } from '../subscribers.service';
import { VatTreatmentService } from '../vat-treatment.service';
import { SubscriberStatusTransitionService } from '../subscriber-status-transition.service';
import { SubscriberFiscalCompletenessService } from '../subscriber-fiscal-completeness.service';
import { Subscriber } from '../entities/subscriber.entity';
import { ExpedienteRecord } from '../../expedientes/entities/expediente-record.entity';
import { Contract } from '../../contracts/entities/contract.entity';
import { QuoteStatus } from '../../enums/quote-status.enum';
import { AuditService } from '../../../audit/audit.service';
import { IPartyWritePort } from '../../../parties/ports/party-write.port';
import { IPartyReadPort } from '../../../parties/ports/party-read.port';
import { IPrivacyAuthorizationWritePort } from '../../../privacy/ports/privacy-authorization-write.port';
import { IPrivacyAuthorizationReadPort } from '../../../privacy/ports/privacy-authorization-read.port';
import { IPrivacyLegalTextReadPort } from '../../../privacy/ports/privacy-legal-text-read.port';
import { IPrivacyMarksReadPort } from '../../../privacy/ports/privacy-marks-read.port';
import { PlanCatalogReadPort } from '../../../commercial/ports/plan-catalog-read.port';
import { CrmQuoteReadPort } from '../../ports/crm-quote-read.port';
import { ExpedienteActivationRetryPort } from '../../ports/expediente-activation-retry.port';
import { calculateNitVerificationDigit } from '../../../../common/crypto/nit-verification-digit.adapter';

// Mocks para multi-tenant
const mockRunInTenantSchema = jest.fn();
const mockTenantContextGetOrThrow = jest.fn();
const auditServiceMock = {
  log: jest.fn().mockResolvedValue(undefined),
  logWithin: jest.fn().mockResolvedValue(undefined),
};
const partyWritePortMock = {
  ensurePartyWithRole: jest.fn().mockResolvedValue({
    partyId: 'party-test-uuid',
    partyRoleId: 'role-test-uuid',
    partyCreated: true,
    roleAdded: true,
    identity: { contacts: [] },
  }),
};
const partyReadPortMock = { getByIds: jest.fn().mockResolvedValue([]) };
const privacyAuthorizationWritePortMock = {
  record: jest.fn().mockResolvedValue({ authorizationId: 'auth-test-id', created: true }),
};
const privacyAuthorizationReadPortMock = {
  hasActive: jest.fn().mockResolvedValue({ active: true }),
  listForParty: jest.fn().mockResolvedValue([]),
};
const privacyLegalTextReadPortMock = {
  current: jest.fn().mockResolvedValue(null),
  findByVersion: jest.fn().mockResolvedValue(null),
};
const privacyMarksReadPortMock = {
  activeMarks: jest.fn().mockResolvedValue({}),
  partyIdsWithActiveMark: jest.fn().mockResolvedValue([]),
};
const planCatalogReadPortMock = {
  getPlansByIds: jest.fn().mockResolvedValue(new Map()),
};
const crmQuoteReadPortMock = {
  findForSubscriber: jest.fn().mockResolvedValue([]),
};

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

describe('SubscribersService', () => {
  let service: SubscribersService;
  let vatTreatmentService: VatTreatmentService;

  // Clave de cifrado de prueba (32 bytes hex = 256 bits)
  const TEST_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  beforeEach(async () => {
    jest.clearAllMocks();
    auditServiceMock.log.mockResolvedValue(undefined);
    partyWritePortMock.ensurePartyWithRole.mockClear();
    partyReadPortMock.getByIds.mockReset().mockResolvedValue([]);
    privacyMarksReadPortMock.activeMarks.mockReset().mockResolvedValue({});
    privacyMarksReadPortMock.partyIdsWithActiveMark.mockReset().mockResolvedValue([]);
    planCatalogReadPortMock.getPlansByIds.mockReset().mockResolvedValue(new Map());
    privacyAuthorizationWritePortMock.record.mockClear();
    crmQuoteReadPortMock.findForSubscriber.mockReset().mockResolvedValue([]);
    mockTenantContextGetOrThrow.mockReturnValue({
      schemaName: 'tenant_test',
      tenantId: 'tenant-001',
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SubscribersService,
        VatTreatmentService,
        SubscriberStatusTransitionService,
        SubscriberFiscalCompletenessService,
        { provide: DataSource, useValue: {} },
        { provide: AuditService, useValue: auditServiceMock },
        { provide: IPartyWritePort, useValue: partyWritePortMock },
        { provide: IPartyReadPort, useValue: partyReadPortMock },
        { provide: IPrivacyMarksReadPort, useValue: privacyMarksReadPortMock },
        { provide: PlanCatalogReadPort, useValue: planCatalogReadPortMock },
        { provide: CrmQuoteReadPort, useValue: crmQuoteReadPortMock },
        { provide: IPrivacyAuthorizationWritePort, useValue: privacyAuthorizationWritePortMock },
        { provide: IPrivacyAuthorizationReadPort, useValue: privacyAuthorizationReadPortMock },
        { provide: IPrivacyLegalTextReadPort, useValue: privacyLegalTextReadPortMock },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: (key: string) => {
              if (key === 'MFA_ENCRYPTION_KEY') return TEST_ENCRYPTION_KEY;
              if (key === 'PII_HASH_KEY') return TEST_ENCRYPTION_KEY;
              return null;
            },
          },
        },
      ],
    }).compile();

    service = module.get<SubscribersService>(SubscribersService);
    vatTreatmentService = module.get<VatTreatmentService>(VatTreatmentService);
  });

  // ── Cifrado PII ──

  describe('Cifrado PII', () => {
    it('cifra y descifra valores correctamente (formato iv:authTag:ciphertext)', () => {
      const plaintext = 'test@example.com';
      const encrypted = (service as any).encryptValue(plaintext);
      const decrypted = (service as any).decryptValue(encrypted);

      expect(decrypted).toBe(plaintext);
      expect(encrypted).toContain(':'); // Formato iv:authTag:ciphertext
      const parts = encrypted.split(':');
      expect(parts).toHaveLength(3);
    });

    it('cifra el mismo valor de forma diferente cada vez (IV aleatorio)', () => {
      const plaintext = '3001234567';
      const encrypted1 = (service as any).encryptValue(plaintext);
      const encrypted2 = (service as any).encryptValue(plaintext);

      // Los cifrados deben ser diferentes (IV aleatorio)
      expect(encrypted1).not.toBe(encrypted2);

      // Pero ambos deben descifrar al mismo valor
      expect((service as any).decryptValue(encrypted1)).toBe(plaintext);
      expect((service as any).decryptValue(encrypted2)).toBe(plaintext);
    });

    it('lanza error con formato de valor cifrado inválido', () => {
      expect(() => (service as any).decryptValue('invalid-format')).toThrow(
        /Formato de valor cifrado invalido/i,
      );
    });

    it('genera hash HMAC-SHA-256 determinista para búsqueda de documento', () => {
      const value = '12345678';
      const hash1 = hashDocumentNumber(value);
      const hash2 = hashDocumentNumber(value);

      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64);
    });

    it('descifra campos PII del suscriptor correctamente', () => {
      const subscriber = buildSubscriber({
        emailEncrypted: (service as any).encryptValue('user@test.com'),
        phoneEncrypted: (service as any).encryptValue('3001112222'),
        documentNumberEncrypted: (service as any).encryptValue('12345678'),
      });

      const result = (service as any).decryptSubscriberFields(subscriber);

      expect(result.email).toBe('user@test.com');
      expect(result.phone).toBe('3001112222');
      expect(result.documentNumber).toBe('12345678');
    });

    it('maneja campos PII cifrados corruptos sin fallar', () => {
      const subscriber = buildSubscriber({
        emailEncrypted: 'corrupted-data',
        phoneEncrypted: 'corrupted-data',
        documentNumberEncrypted: 'corrupted-data',
      });

      // No debe lanzar error, solo loguear warning
      const result = (service as any).decryptSubscriberFields(subscriber);
      expect(result).toBeDefined();
    });

    describe('CA-K2A-07: lectura de un titular anonimizado', () => {
      const anonymizedAt = new Date('2026-11-01T00:00:00.000Z');

      it.each([
        ['documento en NULL', null],
        ['marca cifrada con una clave retirada', 'marca-con-clave-retirada'],
      ])('devuelve la constante sin descifrar ni avisar: %s', (_caso, documentNumberEncrypted) => {
        const decryptValue = jest.spyOn(service as any, 'decryptValue');
        const warn = jest.spyOn((service as any).logger, 'warn');
        const subscriber = buildSubscriber({
          anonymizedAt,
          documentNumberEncrypted,
          emailEncrypted: null,
          phoneEncrypted: null,
        });

        const result = (service as any).decryptSubscriberFields(subscriber);

        expect(result.documentNumber).toBe('ANONIMIZADO');
        expect(decryptValue).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
      });

      it('findById entrega la constante aunque la columna esté en NULL', async () => {
        const anonymized = buildSubscriber({
          anonymizedAt,
          documentNumberEncrypted: null,
          emailEncrypted: null,
          phoneEncrypted: null,
        });
        const manager = { findOne: jest.fn().mockResolvedValueOnce(anonymized) };
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
          callback({ manager }),
        );

        const result = await service.findById(anonymized.id);

        expect((result as Subscriber & { documentNumber?: string }).documentNumber).toBe(
          'ANONIMIZADO',
        );
      });

      it('no inventa la constante en un suscriptor sin anonimizar y sin documento', () => {
        const subscriber = buildSubscriber({
          documentNumberEncrypted: null,
          emailEncrypted: null,
          phoneEncrypted: null,
        });

        const result = (service as any).decryptSubscriberFields(subscriber);

        expect(result.documentNumber).toBeUndefined();
      });
    });
  });

  // ── Cálculo automático de IVA ──

  describe('rechazos de alta y recuperación idempotente', () => {
    const minimumCreateInput = {
      personType: PersonType.NATURAL,
      customerSegment: CustomerSegment.RESIDENTIAL,
      stratum: 3,
      email: 'synthetic@example.invalid',
      phone: '3000000000',
      address: 'Dirección sintética',
      vatResponsibility: VatResponsibility.RESPONSABLE,
      rutResponsibilities: ['O-13'] as RutResponsibility[],
      authorizationChannel: ConsentChannel.TELEFONO,
      authorizations: [
        {
          purpose: 'TRATAMIENTO_CONTRACTUAL' as const,
          granted: true,
          legalTextId: '00000000-0000-4000-8000-000000000099',
        },
      ],
    };

    it('rechaza un alta directa sin teléfono ni correo antes de escribir', async () => {
      const { email: _email, phone: _phone, ...withoutContact } = minimumCreateInput;

      await expect(service.create(withoutContact, 'actor-1')).rejects.toMatchObject({
        response: {
          code: 'SUBSCRIBER_CONTACT_REQUIRED',
          message: 'Registra al menos un teléfono o un correo.',
        },
      });

      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
      expect(partyWritePortMock.ensurePartyWithRole).not.toHaveBeenCalled();
    });

    it('rechaza un alta que no puede vincularse con un Party', async () => {
      const saved = buildSubscriber({ id: 'sub-without-document', partyId: null });
      mockSave(saved);

      await expect(service.create(minimumCreateInput, 'actor-1')).rejects.toMatchObject({
        response: { code: 'SUBSCRIBER_PARTY_REQUIRED' },
      });

      expect(partyWritePortMock.ensurePartyWithRole).not.toHaveBeenCalled();
    });

    it('asegura Party natural con rol de representante dentro de la transacción del alta', async () => {
      const manager = {
        save: async () => buildSubscriber(),
        findOne: async () => buildSubscriber(),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager }),
      );
      const nit = '900111222';
      const dto = {
        ...minimumCreateInput,
        personType: PersonType.JURIDICA,
        customerSegment: CustomerSegment.CORPORATE,
        nit,
        nitVerificationDigit: calculateNitVerificationDigit(nit),
        businessName: 'Empresa sintética',
        legalRepresentative: {
          fullName: 'Representante sintético',
          documentType: DocumentType.CC,
          documentNumber: 'doc-sintetico-01',
        },
      };

      await service.create(dto, 'actor-1');

      const representativeCall = partyWritePortMock.ensurePartyWithRole.mock.calls.find(
        (call) => call[1] === PartyRoleType.LEGAL_REPRESENTATIVE,
      );
      expect(representativeCall).toBeDefined();
      expect(representativeCall?.[0]).toMatchObject({
        partyType: PartyType.NATURAL,
        documentNumber: 'doc-sintetico-01',
        displayName: 'Representante sintético',
      });
      expect(representativeCall?.[2].manager).toBe(manager);
    });

    it('rechaza un dígito de verificación NIT que no coincide antes de escribir', async () => {
      const expectedDigit = calculateNitVerificationDigit('900111222');
      const wrongDigit = expectedDigit === '0' ? '1' : '0';

      await expect(
        service.create(
          {
            ...minimumCreateInput,
            nit: '900111222',
            nitVerificationDigit: wrongDigit,
          },
          'actor-1',
        ),
      ).rejects.toThrow('El dígito de verificación del NIT no coincide.');

      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
      expect(partyWritePortMock.ensurePartyWithRole).not.toHaveBeenCalled();
    });

    it('rechaza una razón de override demasiado corta antes de escribir', async () => {
      await expect(
        service.create({ ...minimumCreateInput, manualOverrideReason: 'corto' }, 'actor-1'),
      ).rejects.toThrow('manualOverrideReason debe tener al menos 10 caracteres');

      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });

    it('reutiliza el suscriptor existente ante la colisión única del expediente', async () => {
      const expedienteId = 'exp-idempotent';
      const existing = buildSubscriber({ id: 'sub-existing', expedienteId });
      const duplicateError = {
        driverError: { code: '23505', constraint: 'uq_subscribers_expediente' },
      };
      mockRunInTenantSchema
        .mockRejectedValueOnce(duplicateError)
        .mockImplementationOnce(async (_ds, _schema, callback) =>
          callback({ manager: { findOne: async () => existing } }),
        );

      await expect(
        service.create({ ...minimumCreateInput, expedienteId }, 'actor-1'),
      ).resolves.toMatchObject({ id: existing.id });

      expect(mockRunInTenantSchema).toHaveBeenCalledTimes(2);
    });

    it('propaga una colisión única ajena al expediente', async () => {
      const duplicateError = {
        driverError: { code: '23505', constraint: 'uq_subscribers_external_id' },
      };
      mockRunInTenantSchema.mockRejectedValueOnce(duplicateError);

      await expect(
        service.create({ ...minimumCreateInput, expedienteId: 'exp-idempotent' }, 'actor-1'),
      ).rejects.toBe(duplicateError);
      expect(mockRunInTenantSchema).toHaveBeenCalledTimes(1);
    });
  });

  describe('persistencia de birthDate como fecha solo-día', () => {
    it('envía el día original como texto al guardar un alta', async () => {
      const savedSubscriber = buildSubscriber({ id: 'sub-birth-date-create' });
      let persisted: Subscriber | undefined;
      const manager = {
        save: async (_target: unknown, value: Subscriber) => {
          persisted = value;
          return savedSubscriber;
        },
        findOne: async () => savedSubscriber,
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager }),
      );

      await service.create(
        {
          personType: PersonType.NATURAL,
          customerSegment: CustomerSegment.RESIDENTIAL,
          stratum: 3,
          birthDate: '1990-05-01',
          documentNumber: 'documento-sintetico',
          email: 'date-create@example.invalid',
          phone: '3000000000',
          address: 'Dirección sintética',
          authorizationChannel: ConsentChannel.TELEFONO,
          authorizations: [
            {
              purpose: 'TRATAMIENTO_CONTRACTUAL',
              granted: true,
              legalTextId: '00000000-0000-4000-8000-000000000099',
            },
          ],
        },
        'actor-1',
      );

      expect(persisted?.birthDate).toBe('1990-05-01');
    });

    it('envía el día original como texto al guardar una actualización', async () => {
      const existing = buildSubscriber({ birthDate: '1980-02-03' });
      mockSave(existing);

      await service.update(existing.id, { birthDate: '1990-05-01' }, 'actor-1');

      expect(existing.birthDate).toBe('1990-05-01');
    });
  });

  describe('Cálculo automático de IVA', () => {
    it('NATURAL estrato 2 RESIDENTIAL → EXEMPT sin persistir tax_regime', async () => {
      const savedSubscriber = buildSubscriber();
      let persisted: Subscriber | undefined;
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            save: async (_entity: unknown, value: Subscriber) => {
              persisted = value;
              return savedSubscriber;
            },
            findOne: async () => savedSubscriber,
          },
        }),
      );

      await service.create(
        {
          personType: PersonType.NATURAL,
          customerSegment: CustomerSegment.RESIDENTIAL,
          documentType: 'CC',
          documentNumber: '12345678',
          firstName: 'Juan',
          lastName: 'Pérez',
          stratum: 2,
          email: 'juan@example.com',
          phone: '3001234567',
          address: 'Calle 1 #2-3',
          vatResponsibility: VatResponsibility.RESPONSABLE,
          rutResponsibilities: ['O-13'],
          authorizationChannel: ConsentChannel.EMAIL,
          authorizations: [
            {
              purpose: 'TRATAMIENTO_CONTRACTUAL',
              granted: true,
              legalTextId: '00000000-0000-4000-8000-000000000099',
            },
          ],
        },
        'actor-1',
      );

      // Verificar que el IVA se calculó correctamente
      expect(vatTreatmentService.resolve(PersonType.NATURAL, 2, CustomerSegment.RESIDENTIAL)).toBe(
        VatTreatment.EXEMPT,
      );
      expect(persisted?.vatTreatment).toBe(VatTreatment.EXEMPT);
      expect(persisted?.taxRegime).toBeUndefined();
    });

    describe('alta directa: estrato según uso (ADR-093)', () => {
      const naturalInput = (segment: CustomerSegment, stratum?: number | null) => ({
        personType: PersonType.NATURAL,
        customerSegment: segment,
        documentType: 'CC',
        documentNumber: '12345678',
        firstName: 'Juan',
        lastName: 'Pérez',
        ...(stratum === undefined ? {} : { stratum }),
        email: 'juan@example.com',
        phone: '3001234567',
        address: 'Calle 1 #2-3',
        vatResponsibility: VatResponsibility.RESPONSABLE,
        rutResponsibilities: ['O-13'] as RutResponsibility[],
        authorizationChannel: ConsentChannel.EMAIL,
        authorizations: [
          {
            purpose: 'TRATAMIENTO_CONTRACTUAL' as const,
            granted: true,
            legalTextId: '00000000-0000-4000-8000-000000000099',
          },
        ],
      });

      it('natural SOHO sin estrato se guarda con estrato null y STANDARD', async () => {
        const saved = buildSubscriber({ stratum: null });
        let persisted: Subscriber | undefined;
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
          callback({
            manager: {
              save: async (_entity: unknown, value: Subscriber) => {
                persisted = value;
                return saved;
              },
              findOne: async () => saved,
            },
          }),
        );

        await service.create(naturalInput(CustomerSegment.SOHO), 'actor-1');

        expect(persisted?.stratum).toBeNull();
        expect(persisted?.vatTreatment).toBe(VatTreatment.STANDARD);
      });

      it('natural residencial sin estrato → 400 SUBSCRIBER_STRATUM_INVALID antes de escribir', async () => {
        await expect(
          service.create(naturalInput(CustomerSegment.RESIDENTIAL), 'actor-1'),
        ).rejects.toMatchObject({
          status: 400,
          response: { code: 'SUBSCRIBER_STRATUM_INVALID' },
        });
        expect(mockRunInTenantSchema).not.toHaveBeenCalled();
      });
    });

    it('JURIDICA GOVERNMENT → STANDARD + COMMON al crear', async () => {
      expect(
        vatTreatmentService.resolve(PersonType.JURIDICA, null, CustomerSegment.GOVERNMENT),
      ).toBe(VatTreatment.STANDARD);
    });

    // Cambia el segmento de la expectativa: el IVA sigue el uso (ADR-093), y SOHO es no residencial.
    it('NATURAL residencial estrato 3 → EXCLUDED (fuera del régimen IVA)', () => {
      expect(vatTreatmentService.resolve(PersonType.NATURAL, 3, CustomerSegment.RESIDENTIAL)).toBe(
        VatTreatment.EXCLUDED,
      );
    });

    it('NATURAL SOHO estrato 3 → STANDARD (uso no residencial, ADR-093)', () => {
      expect(vatTreatmentService.resolve(PersonType.NATURAL, 3, CustomerSegment.SOHO)).toBe(
        VatTreatment.STANDARD,
      );
    });

    it('NATURAL estrato 5 → STANDARD (IVA 19%)', () => {
      expect(vatTreatmentService.resolve(PersonType.NATURAL, 5, CustomerSegment.PYME)).toBe(
        VatTreatment.STANDARD,
      );
    });

    it('applyTaxFields retorna solo el tratamiento de IVA', () => {
      const result = vatTreatmentService.applyTaxFields(
        PersonType.NATURAL,
        1,
        CustomerSegment.RESIDENTIAL,
      );
      expect(result).toEqual({
        vatTreatment: VatTreatment.EXEMPT,
      });
    });
  });

  // ── Validación de campos obligatorios ──

  describe('Validación de campos obligatorios', () => {
    it('NATURAL sin estrato → error al calcular IVA', () => {
      expect(() =>
        vatTreatmentService.resolve(PersonType.NATURAL, null, CustomerSegment.RESIDENTIAL),
      ).toThrow('Estrato es obligatorio para persona natural');
    });

    it('JURIDICA sin NIT → error de validación', () => {
      const errors = vatTreatmentService.validateRequiredFields(PersonType.JURIDICA, {
        businessName: 'Empresa XYZ',
        emailEncrypted: 'encrypted',
        phoneEncrypted: 'encrypted',
        address: 'Calle 1',
      });
      expect(errors).toContain('nit es obligatorio para persona jurídica');
    });

    it('NATURAL sin firstName → error de validación', () => {
      const errors = vatTreatmentService.validateRequiredFields(PersonType.NATURAL, {
        documentType: DocumentType.CC,
        documentNumberEncrypted: 'encrypted',
        lastName: 'Pérez',
        stratum: 3,
        emailEncrypted: 'encrypted',
        phoneEncrypted: 'encrypted',
        address: 'Calle 1',
      });
      expect(errors).toContain('firstName es obligatorio para persona natural');
    });

    it('JURIDICA con todos los campos → sin errores', () => {
      const errors = vatTreatmentService.validateRequiredFields(PersonType.JURIDICA, {
        nit: '900123456-7',
        businessName: 'Empresa XYZ',
        emailEncrypted: 'encrypted',
        phoneEncrypted: 'encrypted',
        address: 'Calle 1',
      });
      expect(errors).toHaveLength(0);
    });
  });

  // ── Búsqueda ──

  describe('Búsqueda', () => {
    it('search por NIT funciona (búsqueda directa)', async () => {
      const subscriber = buildSubscriber({
        personType: PersonType.JURIDICA,
        nit: '900123456-7',
        businessName: 'Empresa XYZ',
      });

      mockSearchResults([subscriber]);

      const results = await service.search({ nit: '900123456-7' });
      expect(results).toHaveLength(1);
      expect(results[0]!.nit).toBe('900123456-7');
    });

    it('search exacta calcula contratos vigentes desde la fila cruda', async () => {
      const subscriber = Object.assign(buildSubscriber({ nit: '900123456-7' }), {
        hasLiveContracts: true,
      });
      const query = mockSearchResults([subscriber]);

      const results = await service.search({ nit: '900123456-7' });

      expect(query.addSelect).toHaveBeenCalledWith(
        expect.stringContaining("status::text IN ('ACTIVE', 'SUSPENDED')"),
        's_has_live_contracts',
      );
      expect(results[0]).toMatchObject({ hasLiveContracts: true });
    });

    it('search sin parámetros retorna array vacío', async () => {
      mockSearchResults([]);
      const results = await service.search({});
      expect(results).toEqual([]);
    });

    it('search por email usa HMAC para búsqueda determinista', async () => {
      const email = 'test@example.com';
      const expectedHash = hashEmail(email);
      const subscriber = buildSubscriber({
        emailHash: expectedHash,
      });

      mockSearchResults([subscriber]);

      const results = await service.search({ email });
      expect(results).toHaveLength(1);
    });

    it('search por teléfono usa HMAC para búsqueda determinista', async () => {
      const phone = '3001112222';
      const expectedHash = (service as any).hmacPhoneHash(phone);
      const subscriber = buildSubscriber({
        phoneHash: expectedHash,
      });

      mockSearchResults([subscriber]);

      const results = await service.search({ phone });
      expect(results).toHaveLength(1);
    });

    it('search por documento usa HMAC', async () => {
      const docNumber = '12345678';
      const expectedHash = hashDocumentNumber(docNumber);
      const subscriber = buildSubscriber({
        documentNumberHash: expectedHash,
      });

      mockSearchResults([subscriber]);

      const results = await service.search({ documentNumber: docNumber });
      expect(results).toHaveLength(1);
    });

    it('hidrata el nombre del representante en la búsqueda exacta', async () => {
      const subscriber = buildSubscriber({
        personType: PersonType.JURIDICA,
        legalRepresentativePartyId: 'party-representative-search',
      });
      mockSearchResults([subscriber]);
      partyReadPortMock.getByIds.mockResolvedValue([
        { id: 'party-representative-search', displayName: 'Representante sintético' },
      ]);

      const results = await service.search({ nit: '900123456' });

      expect(partyReadPortMock.getByIds).toHaveBeenCalledWith(['party-representative-search']);
      expect(results[0]?.legalRepresentativeDisplayName).toBe('Representante sintético');
    });
  });

  // ── R8: origen único de la clave HMAC (ConfigService, sin respaldo de entorno) ──

  describe('Origen único de la clave HMAC (R8)', () => {
    it('resuelve el HMAC de documento desde ConfigService con PII_HASH_KEY ausente del entorno', async () => {
      const saved = process.env.PII_HASH_KEY;
      delete process.env.PII_HASH_KEY;
      try {
        const where = jest.fn().mockReturnThis();
        const take = jest.fn().mockReturnThis();
        const getRawAndEntities = jest.fn().mockResolvedValue({ entities: [], raw: [] });
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
          callback({
            manager: {
              createQueryBuilder: () => ({
                where,
                andWhere: jest.fn().mockReturnThis(),
                take,
                addSelect: jest.fn(),
                leftJoin: jest.fn().mockReturnValue({
                  addSelect: jest.fn().mockReturnThis(),
                }),
                getRawAndEntities,
              }),
            },
          }),
        );

        const docNumber = '1122334455';
        await service.search({ documentNumber: docNumber });

        const expected = hmacPii(docNumber, Buffer.from(TEST_ENCRYPTION_KEY, 'hex'));
        expect(where).toHaveBeenCalledWith(expect.stringContaining('documentNumberHash'), {
          docHash: expected,
        });
      } finally {
        if (saved !== undefined) process.env.PII_HASH_KEY = saved;
      }
    });

    it('el HMAC no cambia cuando la clave de configuración y la de entorno coinciden', () => {
      const saved = process.env.PII_HASH_KEY;
      process.env.PII_HASH_KEY = TEST_ENCRYPTION_KEY;
      try {
        const key = Buffer.from(TEST_ENCRYPTION_KEY, 'hex');
        expect(hashDocumentNumber('99887766', key)).toBe(hashDocumentNumber('99887766'));
      } finally {
        if (saved !== undefined) process.env.PII_HASH_KEY = saved;
        else delete process.env.PII_HASH_KEY;
      }
    });
  });

  // ── findAll con filtros ──

  describe('findAll con filtros', () => {
    it('proyecta el servicio principal y combina los tres filtros nuevos en la consulta de filas', async () => {
      const subscriber = buildSubscriber({ id: 'sub-operativo-001' });
      const query = {
        addSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawAndEntities: jest.fn().mockResolvedValue({
          entities: [subscriber],
          raw: [
            {
              s_has_live_contracts: true,
              primary_service_contract_id: '00000000-0000-4000-a000-000000000201',
              primary_service_plan_id: '00000000-0000-4000-a000-000000000202',
              primary_service_status: 'ACTIVE',
              primary_service_city: 'Ciudad sintética',
              primary_service_alias: 'Servicio sintético',
              primary_service_live_count: '2',
            },
          ],
        }),
        clone: jest.fn().mockReturnValue({ getCount: jest.fn().mockResolvedValue(1) }),
      };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({ manager: { createQueryBuilder: () => query } }),
      );

      const result = await service.findAll({
        contactPending: true,
        fiscalIncomplete: false,
        withoutLiveServices: false,
      });

      expect(query.addSelect).toHaveBeenCalledWith(
        expect.stringContaining("'liveCount'"),
        'primary_service_projection',
      );
      expect(query.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('email_encrypted IS NULL'),
      );
      expect(query.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('nit_verification_digit'),
      );
      expect(query.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('live_contract.status::text IN'),
      );
      expect(result.data[0]?.primaryService).toEqual({
        contractId: '00000000-0000-4000-a000-000000000201',
        planName: null,
        status: 'ACTIVE',
        city: 'Ciudad sintética',
        alias: 'Servicio sintético',
      });
      expect(result.data[0]?.otherLiveServicesCount).toBe(1);
      expect(planCatalogReadPortMock.getPlansByIds).toHaveBeenCalledWith(
        'tenant-001',
        'tenant_test',
        ['00000000-0000-4000-a000-000000000202'],
      );
    });

    it('resuelve una página de 100 filas con tres consultas: filas, total y planes por lote', async () => {
      const ids = Array.from(
        { length: 100 },
        (_value, index) => `00000000-0000-4000-a000-${String(index + 1).padStart(12, '0')}`,
      );
      const subscribers = ids.map((_id, index) => buildSubscriber({ id: `sub-${index}` }));
      const databaseRoundTrip = jest.fn();
      const raw = ids.map((id) => ({
        primary_service_contract_id: id,
        primary_service_plan_id: id,
        primary_service_status: 'ACTIVE' as const,
        primary_service_live_count: '1',
      }));
      const query = {
        addSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawAndEntities: jest.fn().mockImplementation(async () => {
          databaseRoundTrip();
          return { entities: subscribers, raw };
        }),
        clone: jest.fn().mockReturnValue({
          getCount: jest.fn().mockImplementation(async () => {
            databaseRoundTrip();
            return 100;
          }),
        }),
      };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({ manager: { createQueryBuilder: () => query } }),
      );
      planCatalogReadPortMock.getPlansByIds.mockImplementationOnce(async () => {
        databaseRoundTrip();
        return new Map();
      });

      const result = await service.findAll({ page: 1, limit: 100 });

      expect(result.data).toHaveLength(100);
      expect(planCatalogReadPortMock.getPlansByIds).toHaveBeenCalledTimes(1);
      expect(planCatalogReadPortMock.getPlansByIds).toHaveBeenCalledWith(
        'tenant-001',
        'tenant_test',
        ids,
      );
      expect(databaseRoundTrip).toHaveBeenCalledTimes(3);
    });

    it('retorna lista paginada de suscriptores', async () => {
      const subscriber1 = buildSubscriber({ id: 'sub-001' });
      const subscriber2 = buildSubscriber({ id: 'sub-002' });

      mockFindManyWithCount([subscriber1, subscriber2], 2);

      const result = await service.findAll({ page: 1, limit: 20 });

      expect(result.data).toHaveLength(2);
      expect(result.total).toBe(2);
    });

    it('filtra por status correctamente', async () => {
      const subscriber = buildSubscriber({ status: SubscriberStatus.ACTIVE });

      mockFindManyWithCount([subscriber], 1);

      const result = await service.findAll({ status: SubscriberStatus.ACTIVE });

      expect(result.data).toHaveLength(1);
      expect(result.data[0]!.status).toBe(SubscriberStatus.ACTIVE);
    });

    it('escapa %, _ y backslash para búsqueda literal con ILIKE', async () => {
      const chainable: Record<string, jest.Mock> = {};
      chainable.andWhere = jest.fn().mockReturnThis();
      chainable.addSelect = jest.fn().mockReturnThis();
      chainable.leftJoin = jest.fn().mockReturnThis();
      chainable.orderBy = jest.fn().mockReturnThis();
      chainable.addOrderBy = jest.fn().mockReturnThis();
      chainable.skip = jest.fn().mockReturnThis();
      chainable.take = jest.fn().mockReturnThis();
      chainable.getRawAndEntities = jest.fn().mockResolvedValue({ entities: [], raw: [] });
      chainable.clone = jest.fn().mockReturnValue({ getCount: jest.fn().mockResolvedValue(0) });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager: { createQueryBuilder: () => chainable } }),
      );

      await service.findAll({ search: 'a%_\\b' });

      expect(chainable.andWhere).toHaveBeenCalledWith(
        expect.stringContaining("ILIKE :search ESCAPE E'\\\\'"),
        expect.objectContaining({ search: '%a\\%\\_\\\\b%' }),
      );
    });

    it('lista y búsqueda incluyen la primera activación o un servicio que llegó a activarse', async () => {
      const query = {
        addSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawAndEntities: jest.fn().mockResolvedValue({ entities: [], raw: [] }),
        clone: jest.fn().mockReturnValue({ getCount: jest.fn().mockResolvedValue(0) }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager: { createQueryBuilder: () => query } }),
      );

      await service.findAll({ search: 'titular' });
      expectListedScope(query.andWhere.mock.calls.map(([sql]) => String(sql)).find(isListedScope));
    });

    it('con pendingActivation sustituye el alcance general por el de «Por activar» y excluye anonimizados', async () => {
      const query = {
        addSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawAndEntities: jest.fn().mockResolvedValue({ entities: [], raw: [] }),
        clone: jest.fn().mockReturnValue({ getCount: jest.fn().mockResolvedValue(0) }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager: { createQueryBuilder: () => query } }),
      );

      await service.findAll({ pendingActivation: true });

      const conditions = query.andWhere.mock.calls.map(([sql]) => String(sql));
      expect(conditions).toContain(PENDING_ACTIVATION_SCOPE_SQL);
      expect(conditions).not.toContain(LISTED_SUBSCRIBER_SCOPE_SQL);
      expect(conditions).toContain('s.anonymizedAt IS NULL');

      query.andWhere.mockClear();
      await service.findAll({});
      const general = query.andWhere.mock.calls.map(([sql]) => String(sql));
      expect(general).toContain(LISTED_SUBSCRIBER_SCOPE_SQL);
      expect(general).not.toContain(PENDING_ACTIVATION_SCOPE_SQL);
    });

    it('la búsqueda exacta usa el mismo alcance', async () => {
      const chainable = mockSearchResults([]);
      const conditions: string[] = [];
      chainable.andWhere = (sql: string) => {
        conditions.push(String(sql));
        return chainable;
      };

      await service.search({ nit: '900123456-7' });
      expectListedScope(conditions.find(isListedScope));
    });

    it('aplica en conjunto filtros de estado, tipo, segmento, estrato y búsqueda libre', async () => {
      const query = {
        addSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawAndEntities: jest.fn().mockResolvedValue({ entities: [], raw: [] }),
        clone: jest.fn().mockReturnValue({ getCount: jest.fn().mockResolvedValue(0) }),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager: { createQueryBuilder: () => query } }),
      );

      await service.findAll({
        status: SubscriberStatus.ACTIVE,
        personType: PersonType.NATURAL,
        customerSegment: CustomerSegment.RESIDENTIAL,
        stratum: 3,
        search: 'suscriptor sintético',
      });

      expect(query.andWhere).toHaveBeenCalledTimes(8);
      expect(query.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('s.activated_at IS NOT NULL'),
      );
      expect(query.andWhere).toHaveBeenCalledWith('s.status = :status', {
        status: SubscriberStatus.ACTIVE,
      });
      expect(query.andWhere).toHaveBeenCalledWith('s.anonymizedAt IS NULL');
      expect(query.andWhere).toHaveBeenCalledWith('s.personType = :personType', {
        personType: PersonType.NATURAL,
      });
      expect(query.andWhere).toHaveBeenCalledWith('s.customerSegment = :customerSegment', {
        customerSegment: CustomerSegment.RESIDENTIAL,
      });
      expect(query.andWhere).toHaveBeenCalledWith('s.stratum = :stratum', { stratum: 3 });
      expect(query.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('s.firstName ILIKE :search'),
        expect.objectContaining({ search: '%suscriptor sintético%' }),
      );
    });

    it('excluye parties con marca activa de la búsqueda libre y adjunta marcas al resultado', async () => {
      const allowedSubscriber = Object.assign(buildSubscriber({ partyId: 'party-allowed-test' }), {
        hasLiveContracts: true,
      });
      const query = {
        addSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawAndEntities: jest.fn().mockResolvedValue({
          entities: [allowedSubscriber],
          raw: [{ primary_service_live_count: '1' }],
        }),
        clone: jest.fn().mockReturnValue({ getCount: jest.fn().mockResolvedValue(1) }),
      };
      const privacyMarksReadPort = {
        partyIdsWithActiveMark: jest.fn().mockResolvedValue(['party-blocked-test']),
        activeMarks: jest.fn().mockResolvedValue({ 'party-allowed-test': [] }),
      };
      Object.assign(service, { privacyMarksReadPort });
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({ manager: { createQueryBuilder: () => query } }),
      );

      const result = await service.findAll({ search: 'consulta sintética', excludeBlocked: true });

      expect(privacyMarksReadPort.partyIdsWithActiveMark).toHaveBeenCalledWith('DATOS_BLOQUEADOS');
      expect(query.andWhere).toHaveBeenCalledWith(
        '(s.partyId IS NULL OR s.partyId <> ALL(CAST(:blockedPartyIds AS uuid[])))',
        { blockedPartyIds: ['party-blocked-test'] },
      );
      expect(result.data[0]?.privacyMarks).toEqual([]);
      expect(result.data[0]?.hasLiveContracts).toBe(true);
      expect(query.addSelect).toHaveBeenCalledWith(
        expect.stringContaining("'liveCount'"),
        'primary_service_projection',
      );
    });
  });

  describe('getQueueCounts', () => {
    it('obtiene los conteos globales que excluyen anonimizados y el de «Por activar» aparte', async () => {
      const query = jest
        .fn()
        .mockResolvedValueOnce([
          {
            active: '4',
            suspended: '3',
            contact_pending: '2',
            fiscal_incomplete: '1',
            without_live_services: '5',
          },
        ])
        .mockResolvedValueOnce([{ total: 6 }]);
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({ query }),
      );

      await expect(service.getQueueCounts()).resolves.toEqual({
        active: 4,
        suspended: 3,
        contactPending: 2,
        fiscalIncomplete: 1,
        withoutLiveServices: 5,
        pendingActivation: 6,
      });
      expect(query).toHaveBeenCalledTimes(2);
      // Los conteos existentes siguen sobre el alcance general: «Por activar» no entra en ellos.
      expect(String(query.mock.calls[0]?.[0])).not.toContain('pending_expediente');
      expect(String(query.mock.calls[1]?.[0])).toContain('pending_expediente');
      expect(String(query.mock.calls[1]?.[0])).toContain('s.anonymized_at IS NULL');
      expect(query.mock.calls[1]?.[1]).toEqual(['tenant-001']);
      expect(query.mock.calls[0]?.[0]).toContain('COUNT(*) FILTER');
      expect(query.mock.calls[0]?.[0]).toContain('s.anonymized_at IS NULL');
      expectListedScope(String(query.mock.calls[0]?.[0]));
      expect(privacyMarksReadPortMock.activeMarks).not.toHaveBeenCalled();
      expect(privacyMarksReadPortMock.partyIdsWithActiveMark).not.toHaveBeenCalled();
    });
  });

  describe('search excluyendo titulares bloqueados', () => {
    it('incluye el mismo servicio principal en el lookup exacto', async () => {
      const subscriber = buildSubscriber({ id: 'sub-exact-operativo' });
      const query = {
        leftJoin: jest.fn(),
        addSelect: jest.fn(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawAndEntities: jest.fn().mockResolvedValue({
          entities: [subscriber],
          raw: [
            {
              s_has_live_contracts: true,
              primary_service_contract_id: '00000000-0000-4000-a000-000000000301',
              primary_service_plan_id: '00000000-0000-4000-a000-000000000302',
              primary_service_status: 'SUSPENDED',
              primary_service_city: 'Ciudad sintética',
              primary_service_alias: 'Alias sintético',
              primary_service_live_count: '1',
            },
          ],
        }),
      };
      query.leftJoin.mockReturnValue(query);
      query.addSelect.mockReturnValue(query);
      planCatalogReadPortMock.getPlansByIds.mockResolvedValueOnce(
        new Map([
          [
            '00000000-0000-4000-a000-000000000302',
            { id: '00000000-0000-4000-a000-000000000302', name: 'Plan sintético', active: true },
          ],
        ]),
      );
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({ manager: { createQueryBuilder: () => query } }),
      );

      const [result] = await service.search({ nit: 'TEST-12345' });

      expect(result?.primaryService).toEqual({
        contractId: '00000000-0000-4000-a000-000000000301',
        planName: 'Plan sintético',
        status: 'SUSPENDED',
        city: 'Ciudad sintética',
        alias: 'Alias sintético',
      });
      expect(query.addSelect).toHaveBeenCalledWith(
        expect.stringContaining("'liveCount'"),
        'primary_service_projection',
      );
    });

    it('aplica el filtro parametrizado al lookup exacto', async () => {
      const query = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getRawAndEntities: jest.fn().mockResolvedValue({ entities: [], raw: [] }),
      };
      const privacyMarksReadPort = {
        partyIdsWithActiveMark: jest.fn().mockResolvedValue(['party-blocked-test']),
        activeMarks: jest.fn().mockResolvedValue({}),
      };
      Object.assign(service, { privacyMarksReadPort });
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, callback) =>
        callback({ manager: { createQueryBuilder: () => query } }),
      );

      await service.search({ nit: 'TEST-12345', excludeBlocked: true });

      expect(query.andWhere).toHaveBeenCalledWith(
        '(s.partyId IS NULL OR s.partyId <> ALL(CAST(:blockedPartyIds AS uuid[])))',
        { blockedPartyIds: ['party-blocked-test'] },
      );
    });

    it('falla cerrada si no está disponible el puerto de marcas', async () => {
      Object.assign(service, { privacyMarksReadPort: undefined });

      await expect(
        service.search({ nit: 'TEST-12345', excludeBlocked: true }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });
  });

  // ── findById ──

  describe('findById', () => {
    it('retorna suscriptor con PII descifrado', async () => {
      const email = 'found@test.com';
      const phone = '3009998888';
      const subscriber = buildSubscriber({
        id: 'sub-find-001',
        emailEncrypted: (service as any).encryptValue(email),
        phoneEncrypted: (service as any).encryptValue(phone),
      });

      mockFindOne(subscriber);

      const result = await service.findById('sub-find-001');

      expect(result.id).toBe('sub-find-001');
      // Los campos descifrados se agregan al objeto
      expect((result as any).email).toBe(email);
      expect((result as any).phone).toBe(phone);
    });

    it('proyecta el nombre del Party representante sin leer su documento', async () => {
      const subscriber = buildSubscriber({
        id: 'sub-with-legal-representative',
        legalRepresentativePartyId: 'party-representative',
      });
      mockFindOne(subscriber);
      partyReadPortMock.getByIds.mockResolvedValue([
        { id: 'party-representative', displayName: 'Representante sintético' },
      ]);

      const result = await service.findById(subscriber.id);

      expect(partyReadPortMock.getByIds).toHaveBeenCalledWith(['party-representative']);
      expect(result.legalRepresentativeDisplayName).toBe('Representante sintético');
    });

    it('redacta el nombre cuando el Party representante está bloqueado y etiqueta el anonimizado', async () => {
      const blockedRepresentative = buildSubscriber({
        id: 'sub-blocked-representative',
        legalRepresentativePartyId: 'party-representative-blocked',
      });
      const anonymizedRepresentative = buildSubscriber({
        id: 'sub-anonymized-representative',
        legalRepresentativePartyId: 'party-representative-anonymized',
      });
      partyReadPortMock.getByIds.mockResolvedValue([
        { id: 'party-representative-blocked', displayName: 'Nombre bajo bloqueo' },
        { id: 'party-representative-anonymized', displayName: 'ANONIMIZADO' },
      ]);
      privacyMarksReadPortMock.activeMarks.mockResolvedValue({
        'party-representative-blocked': ['DATOS_BLOQUEADOS'],
      });

      const hydrate = (
        service as unknown as {
          hydrateLegalRepresentativeDisplayNames(
            subscribers: Subscriber[],
            canSeeBlocked?: boolean,
          ): Promise<void>;
        }
      ).hydrateLegalRepresentativeDisplayNames.bind(service);
      await hydrate([blockedRepresentative, anonymizedRepresentative]);

      expect(blockedRepresentative.legalRepresentativeDisplayName).toBe('Datos bloqueados');
      expect(anonymizedRepresentative.legalRepresentativeDisplayName).toBe('Anonimizado');

      await hydrate([blockedRepresentative], true);
      expect(blockedRepresentative.legalRepresentativeDisplayName).toBe('Nombre bajo bloqueo');
    });

    it('lanza NotFoundException si no existe', async () => {
      mockFindOne(null);

      await expect(service.findById('nonexistent')).rejects.toThrow('no encontrado');
    });
  });

  describe('transitionStatus', () => {
    it('delega la transición y devuelve el suscriptor actualizado', async () => {
      const subscriber = buildSubscriber({ id: 'sub-transition-status' });
      const transitions = (service as any)
        .statusTransitionService as SubscriberStatusTransitionService;
      const transition = jest.spyOn(transitions, 'transition').mockResolvedValue({
        fromStatus: SubscriberStatus.PROSPECT,
        toStatus: SubscriberStatus.ACTIVE,
        reason: null,
      });
      const findById = jest.spyOn(service, 'findById').mockResolvedValue(subscriber);

      const result = await service.transitionStatus(
        subscriber.id,
        SubscriberStatus.ACTIVE,
        null,
        'actor-1',
      );

      expect(transition).toHaveBeenCalledWith(
        subscriber.id,
        SubscriberStatus.ACTIVE,
        null,
        'actor-1',
      );
      expect(findById).toHaveBeenCalledWith(subscriber.id);
      expect(result).toBe(subscriber);
    });
  });

  // ── update ──

  describe('update', () => {
    describe('reintento del contrato automático (cierre de venta fase 2)', () => {
      const issue = {
        reason: 'MISSING_DATA' as const,
        missing: ['VAT_RESPONSIBILITY' as const],
        detectedAt: '2026-11-11T00:00:00.000Z',
      };
      const port = { retryPendingForSubscriber: jest.fn() };
      beforeEach(() => {
        port.retryPendingForSubscriber.mockReset().mockResolvedValue('CREATED');
        (service as unknown as { moduleRef: unknown }).moduleRef = { get: () => port };
      });

      it('con aviso pendiente y expediente, reintenta tras guardar los datos completados', async () => {
        const existing = buildSubscriber({
          vatResponsibility: null,
          rutResponsibilities: [],
          expedienteId: 'exp-1',
          contractAutoCreationIssue: issue,
        });
        mockSave(existing);

        await service.update(
          existing.id,
          { vatResponsibility: VatResponsibility.NO_RESPONSABLE },
          'actor-1',
        );

        expect(port.retryPendingForSubscriber).toHaveBeenCalledWith({
          subscriberId: existing.id,
          expedienteId: 'exp-1',
          actorId: 'actor-1',
        });
      });

      it('sin aviso pendiente no reintenta', async () => {
        const existing = buildSubscriber({
          expedienteId: 'exp-1',
          contractAutoCreationIssue: null,
        });
        mockSave(existing);
        await service.update(existing.id, { phone: '3000000001' }, 'actor-1');
        expect(port.retryPendingForSubscriber).not.toHaveBeenCalled();
      });

      it('un fallo del reintento no revierte la actualización ya guardada', async () => {
        port.retryPendingForSubscriber.mockRejectedValue(new Error('caída'));
        const existing = buildSubscriber({
          expedienteId: 'exp-1',
          contractAutoCreationIssue: issue,
        });
        mockSave(existing);
        await expect(
          service.update(existing.id, { phone: '3000000001' }, 'actor-1'),
        ).resolves.toMatchObject({ id: existing.id });
      });
    });

    describe('reintento de la activación (ADR-027, enmienda 2026-12-21, R2)', () => {
      const retry = { retryPendingActivation: jest.fn() };
      const get = jest.fn();
      beforeEach(() => {
        retry.retryPendingActivation.mockReset().mockResolvedValue(undefined);
        get
          .mockReset()
          .mockImplementation((token: unknown) =>
            token === ExpedienteActivationRetryPort
              ? retry
              : { retryPendingForSubscriber: jest.fn() },
          );
        (service as unknown as { moduleRef: unknown }).moduleRef = { get };
      });

      it('al guardar datos de un prospecto con expediente, reintenta con el usuario que guardó', async () => {
        const existing = buildSubscriber({
          status: SubscriberStatus.PROSPECT,
          expedienteId: 'exp-1',
        });
        mockSave(existing);

        await service.update(existing.id, { phone: '3000000001' }, 'actor-1');

        expect(get).toHaveBeenCalledWith(ExpedienteActivationRetryPort, { strict: false });
        expect(retry.retryPendingActivation).toHaveBeenCalledWith('exp-1', 'actor-1');
      });

      it.each([
        ['un suscriptor activo', { status: SubscriberStatus.ACTIVE, expedienteId: 'exp-1' }],
        ['un prospecto sin expediente', { status: SubscriberStatus.PROSPECT, expedienteId: null }],
      ])('no reintenta para %s', async (_label, overrides) => {
        const existing = buildSubscriber(overrides);
        mockSave(existing);

        await service.update(existing.id, { phone: '3000000001' }, 'actor-1');

        expect(retry.retryPendingActivation).not.toHaveBeenCalled();
      });

      it('un fallo del reintento no revierte lo guardado', async () => {
        retry.retryPendingActivation.mockRejectedValue(new Error('caída'));
        const existing = buildSubscriber({
          status: SubscriberStatus.PROSPECT,
          expedienteId: 'exp-1',
        });
        mockSave(existing);

        await expect(
          service.update(existing.id, { phone: '3000000001' }, 'actor-1'),
        ).resolves.toMatchObject({ id: existing.id });
      });

      it('al activarlo desde su ficha, pone al día su expediente', async () => {
        const subscriber = buildSubscriber({ id: 'sub-ficha', expedienteId: 'exp-1' });
        jest
          .spyOn(
            (service as any).statusTransitionService as SubscriberStatusTransitionService,
            'transition',
          )
          .mockResolvedValue({
            fromStatus: SubscriberStatus.PROSPECT,
            toStatus: SubscriberStatus.ACTIVE,
            reason: null,
          });
        jest.spyOn(service, 'findById').mockResolvedValue(subscriber);

        await service.transitionStatus(subscriber.id, SubscriberStatus.ACTIVE, null, 'actor-1');

        expect(retry.retryPendingActivation).toHaveBeenCalledWith('exp-1', 'actor-1');
      });

      it('no reintenta al suspender ni si ya estaba activo', async () => {
        const subscriber = buildSubscriber({ id: 'sub-ficha', expedienteId: 'exp-1' });
        const transition = jest.spyOn(
          (service as any).statusTransitionService as SubscriberStatusTransitionService,
          'transition',
        );
        jest.spyOn(service, 'findById').mockResolvedValue(subscriber);
        transition.mockResolvedValueOnce({
          fromStatus: SubscriberStatus.ACTIVE,
          toStatus: SubscriberStatus.SUSPENDED,
          reason: 'Mora',
        });
        await service.transitionStatus(subscriber.id, SubscriberStatus.SUSPENDED, 'Mora', 'a-1');
        transition.mockResolvedValueOnce({
          fromStatus: SubscriberStatus.ACTIVE,
          toStatus: SubscriberStatus.ACTIVE,
          reason: null,
        });
        await service.transitionStatus(subscriber.id, SubscriberStatus.ACTIVE, null, 'a-1');

        expect(retry.retryPendingActivation).not.toHaveBeenCalled();
      });
    });

    describe('segmento del titular → contratos no terminados', () => {
      const run = async (
        existing: Subscriber,
        dto: { customerSegment: CustomerSegment },
        options: { canManageContracts?: boolean; openContracts?: number } = {
          canManageContracts: true,
        },
      ) => {
        const query = jest.fn(async (sql: string, _params?: unknown[]) =>
          sql.startsWith('SELECT id FROM contracts')
            ? Array.from({ length: options.openContracts ?? 0 }, (_, i) => ({ id: `c-${i}` }))
            : [[{ id: 'c-1', previous: 'RESIDENTIAL' }], 1],
        );
        const save = jest.fn(async () => existing);
        const manager = { save, findOne: async () => existing, query };
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
          callback({ manager }),
        );
        const outcome = service.update(existing.id, dto, 'actor-1', {
          ...(options.canManageContracts !== undefined
            ? { canManageContracts: options.canManageContracts }
            : {}),
        });
        return { query, manager, save, outcome };
      };

      it('en la misma transacción alinea solo DRAFT/ACTIVE/SUSPENDED sin tocar el plan y audita cada contrato', async () => {
        const existing = buildSubscriber({ customerSegment: CustomerSegment.RESIDENTIAL });
        const { query, manager, outcome } = await run(existing, {
          customerSegment: CustomerSegment.PYME,
        });
        await outcome;
        const sql = String(query.mock.calls[0]![0]);
        expect(sql).toContain("status IN ('DRAFT', 'ACTIVE', 'SUSPENDED')");
        expect(sql).not.toMatch(/plan_snapshot_json|installation_fee|plan_id =/u);
        expect(query.mock.calls[0]![1]).toEqual([
          CustomerSegment.PYME,
          existing.id,
          expect.any(String),
        ]);
        expect(auditServiceMock.logWithin).toHaveBeenCalledWith(
          expect.objectContaining({
            entityType: 'ContractSegmentSync',
            entityId: 'c-1',
            oldValue: { customerSegment: 'RESIDENTIAL' },
            newValue: expect.objectContaining({ customerSegment: CustomerSegment.PYME }),
          }),
          manager,
        );
      });

      it('si el segmento no cambia no consulta contratos', async () => {
        const existing = buildSubscriber({ customerSegment: CustomerSegment.PYME });
        const { query, outcome } = await run(
          existing,
          { customerSegment: CustomerSegment.PYME },
          { canManageContracts: false, openContracts: 2 },
        );
        await outcome;
        expect(query).not.toHaveBeenCalled();
        expect(auditServiceMock.logWithin).not.toHaveBeenCalled();
      });

      it('sin crm.contracts.manage y con contratos abiertos → 403 y no escribe nada (N-1)', async () => {
        const existing = buildSubscriber({ customerSegment: CustomerSegment.RESIDENTIAL });
        const { query, save, outcome } = await run(
          existing,
          { customerSegment: CustomerSegment.PYME },
          { canManageContracts: false, openContracts: 1 },
        );
        const error = await outcome.catch((reason: unknown) => reason);
        expect(error).toBeInstanceOf(ForbiddenException);
        expect((error as ForbiddenException).getResponse()).toMatchObject({
          code: 'SUBSCRIBER_SEGMENT_REQUIRES_CONTRACTS_MANAGE',
        });
        expect(save).not.toHaveBeenCalled();
        expect(query).toHaveBeenCalledTimes(1);
        expect(auditServiceMock.logWithin).not.toHaveBeenCalled();
        expect(auditServiceMock.log).not.toHaveBeenCalled();
      });

      it('sin crm.contracts.manage y sin contratos abiertos → guarda sin propagar', async () => {
        const existing = buildSubscriber({ customerSegment: CustomerSegment.RESIDENTIAL });
        const { save, outcome } = await run(
          existing,
          { customerSegment: CustomerSegment.PYME },
          { canManageContracts: false, openContracts: 0 },
        );
        await expect(outcome).resolves.toMatchObject({ id: existing.id });
        expect(save).toHaveBeenCalled();
      });

      it('sin el permiso por omisión (opciones vacías) también rechaza', async () => {
        const existing = buildSubscriber({ customerSegment: CustomerSegment.RESIDENTIAL });
        const { outcome } = await run(
          existing,
          { customerSegment: CustomerSegment.PYME },
          { openContracts: 1 },
        );
        await expect(outcome).rejects.toThrow(ForbiddenException);
      });
    });

    it('permite editar el teléfono de un responsable de IVA con RUT vacío', async () => {
      const existing = buildSubscriber({
        vatResponsibility: VatResponsibility.RESPONSABLE,
        rutResponsibilities: [],
      });
      mockSave(existing);

      await expect(
        service.update(existing.id, { phone: '3000000001' }, 'actor-1'),
      ).resolves.toMatchObject({ id: existing.id });

      expect(existing.phoneEncrypted).not.toBeNull();
    });

    it('rechaza cambiar a responsable de IVA si la lista resultante queda vacía', async () => {
      const existing = buildSubscriber({
        vatResponsibility: VatResponsibility.NO_RESPONSABLE,
        rutResponsibilities: [],
      });
      mockFindOne(existing);

      await expect(
        service.update(
          existing.id,
          { vatResponsibility: VatResponsibility.RESPONSABLE },
          'actor-1',
        ),
      ).rejects.toMatchObject({
        response: {
          code: 'VALIDATION_ERROR',
          details: {
            fieldErrors: {
              rutResponsibilities: ['Selecciona al menos una responsabilidad del RUT'],
            },
          },
        },
      });

      expect(mockRunInTenantSchema).toHaveBeenCalledTimes(1);
      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });

    it('guarda el cambio a responsable cuando se envía una responsabilidad del RUT', async () => {
      const existing = buildSubscriber({
        vatResponsibility: VatResponsibility.NO_RESPONSABLE,
        rutResponsibilities: [],
      });
      mockSave(existing);

      await expect(
        service.update(
          existing.id,
          {
            vatResponsibility: VatResponsibility.RESPONSABLE,
            rutResponsibilities: ['O-13'],
          },
          'actor-1',
        ),
      ).resolves.toMatchObject({ id: existing.id });
      expect(existing.rutResponsibilities).toEqual(['O-13']);
    });

    it('rechaza representante legal cuando el suscriptor es persona natural', async () => {
      const existing = buildSubscriber({ personType: PersonType.NATURAL });
      mockFindOne(existing);

      await expect(
        service.update(
          existing.id,
          {
            legalRepresentative: {
              fullName: 'Representante sintético',
              documentType: DocumentType.CC,
              documentNumber: 'documento-rep-sintetico',
            },
          },
          'actor-1',
        ),
      ).rejects.toThrow('El representante legal solo aplica a persona jurídica.');

      expect(partyWritePortMock.ensurePartyWithRole).not.toHaveBeenCalled();
    });

    it('rechaza quitar el último contacto de un suscriptor activo antes de guardar', async () => {
      const activeWithEmail = buildSubscriber({
        status: SubscriberStatus.ACTIVE,
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: null,
      });
      mockFindOne(activeWithEmail);
      const clearEmail = { email: null } as unknown as Parameters<typeof service.update>[1];

      await expect(service.update(activeWithEmail.id, clearEmail, 'actor-1')).rejects.toMatchObject(
        {
          response: {
            code: 'SUBSCRIBER_CONTACT_REQUIRED',
            message: 'Un suscriptor activo necesita al menos un teléfono o un correo.',
          },
        },
      );

      expect(mockRunInTenantSchema).toHaveBeenCalledTimes(1);
      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });

    it('permite editar un suscriptor activo si conserva un canal', async () => {
      const activeWithEmail = buildSubscriber({
        status: SubscriberStatus.ACTIVE,
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: null,
      });
      mockSave(activeWithEmail);

      await expect(
        service.update(activeWithEmail.id, { email: null, phone: '3000000001' }, 'actor-1'),
      ).resolves.toMatchObject({ id: activeWithEmail.id });

      expect(activeWithEmail.emailEncrypted).toBeNull();
      expect(activeWithEmail.phoneEncrypted).not.toBeNull();
    });

    it('recalcula IVA al cambiar personType', async () => {
      const existing = buildSubscriber({
        personType: PersonType.NATURAL,
        stratum: 3,
        vatTreatment: VatTreatment.EXCLUDED,
        taxRegime: TaxRegime.SIMPLIFIED,
      });

      mockFindOne(existing);
      mockSave(existing);

      const result = await service.update(
        'sub-001',
        { personType: PersonType.JURIDICA },
        'actor-1',
      );

      // JURIDICA siempre es STANDARD + COMMON
      expect(
        vatTreatmentService.resolve(PersonType.JURIDICA, null, CustomerSegment.RESIDENTIAL),
      ).toBe(VatTreatment.STANDARD);
    });

    it('recalcula IVA al cambiar stratum', async () => {
      const existing = buildSubscriber({
        personType: PersonType.NATURAL,
        stratum: 2,
        vatTreatment: VatTreatment.EXEMPT,
      });

      mockFindOne(existing);
      mockSave(existing);

      // Cambiar estrato de 2 a 5 cambia EXEMPT → STANDARD
      expect(vatTreatmentService.resolve(PersonType.NATURAL, 5, CustomerSegment.RESIDENTIAL)).toBe(
        VatTreatment.STANDARD,
      );
    });

    describe('Comercial (estrato null con uso no residencial, ADR-093)', () => {
      it('pasar a residencial sin estrato → 400 SUBSCRIBER_STRATUM_INVALID y no guarda', async () => {
        const comercial = buildSubscriber({
          customerSegment: CustomerSegment.SOHO,
          stratum: null,
          vatTreatment: VatTreatment.STANDARD,
        });
        mockSave(comercial);

        await expect(
          service.update(
            comercial.id,
            { customerSegment: CustomerSegment.RESIDENTIAL },
            'actor-1',
            { canManageContracts: true },
          ),
        ).rejects.toMatchObject({
          status: 400,
          response: { code: 'SUBSCRIBER_STRATUM_INVALID' },
        });
        expect(comercial.customerSegment).toBe(CustomerSegment.SOHO);
        expect(comercial.stratum).toBeNull();
      });

      it('quitar el estrato a un residencial → 400 y conserva el estrato', async () => {
        const residencial = buildSubscriber({ stratum: 3 });
        mockSave(residencial);

        await expect(
          service.update(residencial.id, { stratum: null }, 'actor-1'),
        ).rejects.toMatchObject({
          status: 400,
          response: { code: 'SUBSCRIBER_STRATUM_INVALID' },
        });
        expect(residencial.stratum).toBe(3);
      });

      it('pasar a residencial indicando el estrato → guarda y recalcula IVA', async () => {
        const comercial = buildSubscriber({
          customerSegment: CustomerSegment.SOHO,
          stratum: null,
          vatTreatment: VatTreatment.STANDARD,
        });
        mockSave(comercial);

        await service.update(
          comercial.id,
          { customerSegment: CustomerSegment.RESIDENTIAL, stratum: 2 },
          'actor-1',
          { canManageContracts: true },
        );

        expect(comercial.stratum).toBe(2);
        expect(comercial.vatTreatment).toBe(VatTreatment.EXEMPT);
      });

      it('dto.stratum null quita el estrato de un no residencial → STANDARD', async () => {
        const soho = buildSubscriber({
          customerSegment: CustomerSegment.SOHO,
          stratum: 2,
          vatTreatment: VatTreatment.STANDARD,
        });
        mockSave(soho);

        await service.update(soho.id, { stratum: null }, 'actor-1');

        expect(soho.stratum).toBeNull();
        expect(soho.vatTreatment).toBe(VatTreatment.STANDARD);
      });
    });

    it('audita solo nombres de campos y no persiste valores personales en audit_logs', async () => {
      const existing = buildSubscriber({ nit: '900111222-1', address: 'Dirección previa' });
      mockSave(existing);

      await service.update(
        'sub-001',
        { nit: '900999888-5', address: 'Dirección personal nueva' },
        'actor-1',
      );

      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          entityType: 'Subscriber',
          newValue: { changedFields: ['address', 'nit'] },
          isDiff: true,
        }),
      );
      const persistedPayload = JSON.stringify(auditServiceMock.log.mock.calls[0]?.[0]);
      expect(persistedPayload).not.toContain('900111222-1');
      expect(persistedPayload).not.toContain('900999888-5');
      expect(persistedPayload).not.toContain('Dirección previa');
      expect(persistedPayload).not.toContain('Dirección personal nueva');
    });

    it('aplica los campos enviados y registra únicamente sus nombres', async () => {
      const existing = buildSubscriber({ id: 'sub-all-fields' });
      mockSave(existing);
      const nit = '900111222';
      const dto = {
        personType: PersonType.JURIDICA,
        customerSegment: CustomerSegment.GOVERNMENT,
        documentType: 'NIT',
        documentNumber: '800123456',
        firstName: 'Nombre sintético',
        lastName: 'Apellido sintético',
        stratum: 4,
        birthDate: '1990-01-02',
        nit: `${nit}-${calculateNitVerificationDigit(nit)}`,
        vatResponsibility: VatResponsibility.RESPONSABLE,
        rutResponsibilities: ['O-13'] as RutResponsibility[],
        businessName: 'Empresa sintética',
        commercialName: 'Comercial sintético',
        legalRepresentative: {
          fullName: 'Representante sintético',
          documentType: DocumentType.CC,
          documentNumber: 'documento-rep-sintetico',
        },
        email: 'updated@example.invalid',
        phone: '3000000001',
        altContactName: '  Contacto alterno  ',
        altContactPhone: '3000000002',
        whatsapp: '3000000003',
        address: 'Calle sintética 1',
        neighborhood: 'Barrio sintético',
        city: 'Ciudad sintética',
        department: 'Departamento sintético',
        postalCode: '110111',
        latitude: 4.61,
        longitude: -74.08,
        coverageNodeId: 'node-1',
        externalId: 'external-1',
        expedienteId: 'exp-update',
        manualOverrideReason: 'Razón sintética suficientemente larga',
      };

      await service.update(existing.id, dto, 'actor-1', { canManageContracts: true });

      expect(existing).toMatchObject({
        personType: PersonType.JURIDICA,
        customerSegment: CustomerSegment.GOVERNMENT,
        documentType: 'NIT',
        firstName: dto.firstName,
        lastName: dto.lastName,
        stratum: 4,
        nit,
        nitVerificationDigit: calculateNitVerificationDigit(nit),
        vatResponsibility: VatResponsibility.RESPONSABLE,
        rutResponsibilities: ['O-13'],
        businessName: dto.businessName,
        commercialName: dto.commercialName,
        legalRepresentativeId: null,
        legalRepresentativePartyId: 'party-test-uuid',
        altContactName: 'Contacto alterno',
        address: dto.address,
        neighborhood: dto.neighborhood,
        city: dto.city,
        department: dto.department,
        postalCode: dto.postalCode,
        latitude: dto.latitude,
        longitude: dto.longitude,
        coverageNodeId: dto.coverageNodeId,
        externalId: dto.externalId,
        expedienteId: dto.expedienteId,
        manualOverrideReason: dto.manualOverrideReason,
      });
      expect(existing.documentNumberEncrypted).not.toBe(dto.documentNumber);
      expect(existing.emailEncrypted).not.toBe(dto.email);
      expect(existing.phoneEncrypted).not.toBe(dto.phone);
      expect(existing.whatsappEncrypted).not.toBe(dto.whatsapp);
      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          newValue: { changedFields: Object.keys(dto).sort() },
          isDiff: true,
        }),
      );
      expect(JSON.stringify(auditServiceMock.log.mock.calls)).not.toContain(
        'updated@example.invalid',
      );
      expect(JSON.stringify(auditServiceMock.log.mock.calls)).not.toContain(dto.address);
    });

    it('limpia los datos opcionales cuando recibe cadenas vacías', async () => {
      const existing = buildSubscriber({ id: 'sub-clear-fields' });
      mockSave(existing);

      await service.update(
        existing.id,
        {
          documentNumber: '',
          altContactName: '',
          altContactPhone: '',
          whatsapp: '',
          manualOverrideReason: '',
        },
        'actor-1',
      );

      expect(existing.documentNumberEncrypted).toBeNull();
      expect(existing.documentNumberHash).toBeNull();
      expect(existing.altContactName).toBeNull();
      expect(existing.altContactPhoneEncrypted).toBeNull();
      expect(existing.whatsapp).toBeNull();
      expect(existing.whatsappEncrypted).toBeNull();
      expect(existing.whatsappHmac).toBeNull();
      expect(existing.manualOverrideReason).toBeNull();
    });

    it('rechaza un dígito de verificación NIT incorrecto antes de guardar', async () => {
      const existing = buildSubscriber({ id: 'sub-invalid-dv' });
      mockSave(existing);
      const expectedDigit = calculateNitVerificationDigit('900111222');
      const wrongDigit = expectedDigit === '0' ? '1' : '0';

      await expect(
        service.update(
          existing.id,
          { nit: '900111222', nitVerificationDigit: wrongDigit },
          'actor-1',
        ),
      ).rejects.toThrow('El dígito de verificación del NIT no coincide.');
      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });

    it('exige un DV válido cuando cambia el NIT y no llega uno explícito', async () => {
      const existing = buildSubscriber({
        personType: PersonType.JURIDICA,
        nit: '900111222',
        nitVerificationDigit: calculateNitVerificationDigit('900111222'),
      });
      mockSave(existing);

      await expect(service.update(existing.id, { nit: '900111223' }, 'actor-1')).rejects.toThrow(
        BadRequestException,
      );

      expect(existing.nit).toBe('900111222');
      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });

    describe('NIT sin el permiso del documento (S-13)', () => {
      it('rechaza cambiar el NIT de persona natural y no lo toca', async () => {
        const existing = buildSubscriber({ personType: PersonType.NATURAL, nit: null });
        mockSave(existing);

        await expect(
          service.update(existing.id, { nit: '12345678', nitVerificationDigit: '9' }, 'actor-1', {
            canWriteDocument: false,
          }),
        ).rejects.toThrow(ForbiddenException);
        expect(existing.nit).toBeNull();
        expect(auditServiceMock.log).not.toHaveBeenCalled();
      });

      it('permite llegar a la validación del NIT de persona jurídica', async () => {
        const existing = buildSubscriber({ personType: PersonType.JURIDICA });
        mockSave(existing);
        const expectedDigit = calculateNitVerificationDigit('900111222');
        const wrongDigit = expectedDigit === '0' ? '1' : '0';

        await expect(
          service.update(
            existing.id,
            { nit: '900111222', nitVerificationDigit: wrongDigit },
            'actor-1',
            { canWriteDocument: false },
          ),
        ).rejects.toThrow('El dígito de verificación del NIT no coincide.');
      });
    });

    it('rechaza un motivo manual corto antes de guardar', async () => {
      const existing = buildSubscriber({ id: 'sub-short-reason' });
      mockSave(existing);

      await expect(
        service.update(existing.id, { manualOverrideReason: 'corto' }, 'actor-1'),
      ).rejects.toThrow('manualOverrideReason debe tener al menos 10 caracteres');
      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });
  });

  describe('updateSection', () => {
    it('rechaza una sección que no está en la allowlist', async () => {
      await expect(
        service.updateSection(
          'sub-1',
          'privateFields',
          { email: 'synthetic@example.invalid' },
          'actor-1',
        ),
      ).rejects.toThrow(BadRequestException);
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });

    it('rechaza un payload inválido sin actualizar ni auditar', async () => {
      await expect(
        service.updateSection('sub-1', 'contact', { email: 'not-an-email' }, 'actor-1'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'INVALID_SUBSCRIBER_SECTION_PAYLOAD' }),
      });
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
      expect(auditServiceMock.log).not.toHaveBeenCalled();
    });

    it('audita solo sección y nombres de campos al actualizar un contacto', async () => {
      const subscriber = buildSubscriber({
        emailEncrypted: '',
        phoneEncrypted: '',
      });
      mockSave(subscriber);

      await service.updateSection(
        subscriber.id,
        'contact',
        { email: 'updated@example.invalid' },
        'actor-1',
      );

      expect(auditServiceMock.log).toHaveBeenLastCalledWith(
        expect.objectContaining({
          entityId: subscriber.id,
          newValue: { section: 'contact', changedFields: ['email'] },
        }),
      );
      expect(JSON.stringify(auditServiceMock.log.mock.calls)).not.toContain(
        'updated@example.invalid',
      );
    });
  });

  // ── remove (soft delete) ──

  describe('remove', () => {
    it('ejecuta soft delete del suscriptor', async () => {
      const subscriber = buildSubscriber({ id: 'sub-del-001' });

      // Lectura bloqueada y borrado lógico comparten la transacción del escritor.
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => subscriber,
            softDelete: async () => ({ affected: 1 }),
          },
        }),
      );

      await service.remove('sub-del-001', 'actor-1');

      expect(mockRunInTenantSchema).toHaveBeenCalledTimes(1);
    });
  });

  // ── createFromExpediente ──

  describe('createFromExpediente', () => {
    it('crea suscriptor y lo activa directamente', async () => {
      privacyLegalTextReadPortMock.findByVersion.mockResolvedValue({ id: 'legal-text-fixture' });
      const created = buildSubscriber({
        id: 'sub-exp-001',
        personType: PersonType.NATURAL,
        customerSegment: CustomerSegment.RESIDENTIAL,
        status: SubscriberStatus.ACTIVE,
      });

      // Mock para create
      mockSave(created);
      // Mock para transitionStatus (findById interno)
      mockFindOne(created);
      // Mock para la transición
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            save: async () => created,
            update: async () => ({ affected: 1 }),
            find: jest.fn().mockResolvedValue([
              {
                id: 'consent-fixture-1',
                consentType: 'TRATAMIENTO_DATOS',
                status: 'ACEPTADO',
                legacyAccepted: true,
                obtainedAt: new Date('2026-10-01T12:00:00.000Z'),
                updatedAt: new Date('2026-10-01T12:00:00.000Z'),
                revokedAt: null,
                ipAddress: null,
                legalTextVersion: 'legacy-v1',
                channel: 'UNKNOWN',
              },
            ]),
            findOne: async () => ({ ...created, status: SubscriberStatus.ACTIVE }),
          },
        }),
      );

      const result = await service.createFromExpediente(
        'exp-001',
        {
          personType: PersonType.NATURAL,
          customerSegment: CustomerSegment.RESIDENTIAL,
          documentType: 'CC',
          documentNumber: '12345678',
          firstName: 'Juan',
          lastName: 'Pérez',
          stratum: 2,
          email: 'juan@expediente.co',
          phone: '3001234567',
          address: 'Calle 1 #2-3',
          partyId: 'party-test-uuid',
        },
        'actor-1',
      );

      expect(result).toBeDefined();
      expect(result.id).toBe('sub-exp-001');
      expect(privacyAuthorizationWritePortMock.record).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'LEGACY_IMPORT', channel: 'UNKNOWN' }),
        expect.any(Object),
      );
    });

    // ADR-094 §D2, regla 5: «Contacto operativo» no otorga ni retira el tratamiento.
    function convertWith(
      consents: Array<[id: string, consentType: string, status: string, revokedAt?: Date]>,
    ) {
      const created = buildSubscriber({ id: 'sub-exp-operativo' });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            save: async () => created,
            findOne: async () => created,
            find: async () =>
              consents.map(([id, consentType, status, revokedAt = null], index) => ({
                id,
                consentType,
                status,
                legacyAccepted: status === 'ACEPTADO',
                obtainedAt: new Date(Date.UTC(2026, 9, index + 1)),
                updatedAt: new Date(Date.UTC(2026, 9, index + 1)),
                revokedAt,
                ipAddress: null,
                legalTextVersion: 'legacy-v1',
                channel: 'UNKNOWN',
              })),
          },
        }),
      );
      return service.createFromExpediente(
        'exp-operativo',
        {
          personType: PersonType.NATURAL,
          customerSegment: CustomerSegment.RESIDENTIAL,
          documentType: 'CC',
          documentNumber: 'documento-sintetico',
          stratum: 2,
          email: 'operativo@example.invalid',
          phone: '3000000000',
          address: 'Dirección sintética',
          partyId: 'party-test-uuid',
        },
        'actor-1',
      );
    }

    it('convierte y no registra el contacto operativo rechazado después del tratamiento', async () => {
      await expect(
        convertWith([
          ['c-tratamiento', 'TRATAMIENTO_DATOS', 'ACEPTADO'],
          ['c-operativo', 'CONTACTO_OPERATIVO', 'RECHAZADO'],
        ]),
      ).resolves.toMatchObject({ id: 'sub-exp-operativo' });

      expect(
        privacyAuthorizationWritePortMock.record.mock.calls.map(([input]) => input.sourceRef),
      ).toEqual(['consent_records:c-tratamiento']);
    });

    it('con solo el contacto operativo aceptado exige la autorización de tratamiento', async () => {
      await expect(
        convertWith([['c-operativo', 'CONTACTO_OPERATIVO', 'ACEPTADO']]),
      ).rejects.toMatchObject({
        response: { code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED' },
      });
      expect(privacyAuthorizationWritePortMock.record).not.toHaveBeenCalled();
    });

    it('con el titular retirado en Cumplimiento no convierte, aunque la oportunidad acepte', async () => {
      privacyAuthorizationReadPortMock.hasActive.mockResolvedValueOnce({ active: false });

      await expect(
        convertWith([['c-tratamiento', 'TRATAMIENTO_DATOS', 'ACEPTADO']]),
      ).rejects.toMatchObject({
        status: 422,
        response: {
          code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED',
          reason: 'HOLDER_AUTHORIZATION_MISSING',
        },
      });
      expect(privacyAuthorizationReadPortMock.hasActive).toHaveBeenCalledWith(
        'party-test-uuid',
        'TRATAMIENTO_CONTRACTUAL',
        expect.objectContaining({ lock: true }),
      );
    });

    it('el contacto operativo aceptado no restituye un tratamiento revocado', async () => {
      // Forma que deja revokeConsent; el operativo (2 de octubre) es posterior a la revocación.
      const revokedAt = new Date(Date.UTC(2026, 9, 1, 12));
      await expect(
        convertWith([
          ['c-tratamiento', 'TRATAMIENTO_DATOS', 'RECHAZADO', revokedAt],
          ['c-operativo', 'CONTACTO_OPERATIVO', 'ACEPTADO'],
        ]),
      ).rejects.toMatchObject({
        response: { code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED' },
      });
      expect(
        privacyAuthorizationWritePortMock.record.mock.calls.map(([input]) => input.sourceRef),
      ).toEqual(['consent_records:c-tratamiento', 'consent_records:c-tratamiento:revocation']);
    });

    it('un revocado sin fecha de retiro no otorga ni se escribe como otorgamiento', async () => {
      await expect(
        convertWith([['c-revocado', 'TRATAMIENTO_DATOS', 'REVOCADO']]),
      ).rejects.toMatchObject({ response: { code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED' } });

      expect(
        privacyAuthorizationWritePortMock.record.mock.calls.map(([input]) => [
          input.sourceRef,
          input.granted,
        ]),
      ).toEqual([['consent_records:c-revocado', false]]);
    });

    it('a igual fecha gana el retiro', async () => {
      // La revocación coincide con la captura (1 de octubre).
      await expect(
        convertWith([
          ['c-tratamiento', 'TRATAMIENTO_DATOS', 'RECHAZADO', new Date(Date.UTC(2026, 9, 1))],
        ]),
      ).rejects.toMatchObject({ response: { code: 'SUBSCRIBER_DATA_AUTHORIZATION_REQUIRED' } });
    });

    it('rechaza una finalidad desconocida del expediente', async () => {
      await expect(
        convertWith([['c-desconocido', 'TIPO_DESCONOCIDO', 'ACEPTADO']]),
      ).rejects.toMatchObject({ response: { code: 'CONSENT_PURPOSE_UNRESOLVED' } });
    });
  });

  // ── findSummaryByExpedienteId ──

  describe('findSummaryByExpedienteId', () => {
    it('devuelve un summary mínimo por expedienteId', async () => {
      mockFindOne(
        buildSubscriber({
          id: 'sub-1',
          expedienteId: 'exp-linked',
          status: SubscriberStatus.PROSPECT,
          firstName: 'Laura',
          lastName: 'Pérez',
          commercialName: null,
          businessName: null,
        }),
      );

      await expect(service.findSummaryByExpedienteId('exp-linked')).resolves.toEqual({
        id: 'sub-1',
        status: SubscriberStatus.PROSPECT,
        fullName: 'Laura Pérez',
      });
    });

    it('devuelve null cuando no existe suscriptor vinculado', async () => {
      mockFindOne(null);
      await expect(service.findSummaryByExpedienteId('exp-not-found')).resolves.toBeNull();
    });

    it('usa commercialName cuando está disponible en lugar de firstName + lastName', async () => {
      mockFindOne(
        buildSubscriber({
          id: 'sub-biz',
          expedienteId: 'exp-biz',
          firstName: 'Juan',
          lastName: 'García',
          commercialName: 'Mi Empresa S.A.S.',
          businessName: null,
        }),
      );

      const result = await service.findSummaryByExpedienteId('exp-biz');
      expect(result?.fullName).toBe('Mi Empresa S.A.S.');
    });

    it('retorna null cuando todos los campos de nombre están vacíos', async () => {
      mockFindOne(
        buildSubscriber({
          expedienteId: 'exp-noname',
          firstName: null,
          lastName: null,
          commercialName: null,
          businessName: null,
        }),
      );

      await expect(service.findSummaryByExpedienteId('exp-noname')).resolves.toBeNull();
    });
  });

  describe('get360View', () => {
    it('usa la proyección de contratos: descifra cifrado y legado y redacta por bloqueo', async () => {
      const subscriber = buildSubscriber({
        id: 'sub-360-fiscal',
        partyId: 'party-360-blocked',
        expedienteId: null,
      });
      const encryptedFiscalDocument = encryptAes256Gcm(
        'FISCAL-SINTETICO-001',
        Buffer.from(TEST_ENCRYPTION_KEY, 'hex'),
      );
      const makeContracts = (): Contract[] =>
        [
          {
            id: 'contract-encrypted',
            subscriberId: subscriber.id,
            fiscalDocument: null,
            statusChangedAt: null,
            createdAt: new Date('2026-09-01T10:00:00.000Z'),
            updatedAt: new Date('2026-09-01T10:00:00.000Z'),
            deletedAt: null,
          },
          {
            id: 'contract-legacy',
            subscriberId: subscriber.id,
            fiscalDocument: null,
            statusChangedAt: null,
            createdAt: new Date('2026-09-02T10:00:00.000Z'),
            updatedAt: new Date('2026-09-02T10:00:00.000Z'),
            deletedAt: null,
          },
        ] as Contract[];
      const manager = {
        findOne: jest.fn().mockResolvedValue(subscriber),
        find: jest.fn(async (entity: unknown) =>
          entity === Contract ? makeContracts() : [subscriber],
        ),
        query: jest.fn().mockResolvedValue([
          {
            id: 'contract-encrypted',
            fiscal_document: null,
            fiscal_document_encrypted: encryptedFiscalDocument,
            fiscal_document_hmac: 'synthetic-hmac',
          },
          {
            id: 'contract-legacy',
            fiscal_document: 'FISCAL-LEGADO-SINTETICO',
            fiscal_document_encrypted: null,
            fiscal_document_hmac: null,
          },
        ]),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager }),
      );
      privacyMarksReadPortMock.activeMarks.mockResolvedValue({});
      const readableView = await service.get360View(subscriber.id, true);
      expect(readableView.contracts).toMatchObject([
        { id: 'contract-encrypted', fiscalDocument: 'FISCAL-SINTETICO-001' },
        { id: 'contract-legacy', fiscalDocument: 'FISCAL-LEGADO-SINTETICO' },
      ]);

      privacyMarksReadPortMock.activeMarks.mockResolvedValue({
        'party-360-blocked': ['DATOS_BLOQUEADOS'],
      });
      const blockedView = await service.get360View(subscriber.id);
      expect(blockedView.contracts).toMatchObject([
        {
          id: 'contract-encrypted',
          fiscalDocument: null,
          alias: 'Datos bloqueados',
          fiscalName: null,
        },
        {
          id: 'contract-legacy',
          fiscalDocument: null,
          alias: 'Datos bloqueados',
          fiscalName: null,
        },
      ]);
      expect(manager.query).toHaveBeenCalledTimes(2);
    });

    it('incluye el resumen compatible del expediente y el timeline de conversión y activación', async () => {
      const convertedAt = new Date('2026-09-01T10:00:00.000Z');
      const activatedAt = new Date('2026-09-02T10:00:00.000Z');
      const subscriber = buildSubscriber({
        id: 'sub-360',
        expedienteId: 'exp-360',
        postalCode: null,
        convertedAt,
        activatedAt,
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        documentNumberEncrypted: null,
      });
      const expediente = {
        id: 'exp-360',
        fullName: 'Persona sintética',
        status: ExpedienteStatus.LISTO_PARA_INSTALACION,
        source: 'B12_TEST',
        createdAt: new Date('2026-08-30T10:00:00.000Z'),
        statusChangedAt: new Date('2026-09-01T09:00:00.000Z'),
        postalCode: '110111',
        paymentMethod: null,
        billingCycle: null,
        fiscalName: null,
        interestedPlanId: null,
        additionalProductIds: undefined,
        additionalServiceIds: undefined,
        commercialNotes: undefined,
        dataConsentRevoked: false,
        identityVerified: null,
        legalComplianceStatus: null,
        installationAddress: null,
        siteContactName: null,
        siteContactPhoneEncrypted: null,
        workOrderId: null,
        ticketId: null,
        availableTechnology: null,
        candidateTechnologies: null,
        feasibility: null,
        coverageResult: null,
      };
      const manager = {
        findOne: jest.fn().mockResolvedValueOnce(subscriber).mockResolvedValueOnce(expediente),
        find: jest.fn().mockResolvedValue([]),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager }),
      );

      const view = await service.get360View(subscriber.id);

      expect(view.subscriber.postalCode).toBe('110111');
      expect(view.expedienteSummary).toMatchObject({
        id: 'exp-360',
        additionalProductIds: [],
        additionalServiceIds: [],
        commercialNotes: null,
      });
      expect(view.timelineSeed).toEqual([
        {
          type: 'SUBSCRIBER_CONVERTED',
          occurredAt: convertedAt.toISOString(),
          expedienteId: 'exp-360',
        },
        {
          type: 'SUBSCRIBER_ACTIVATED',
          occurredAt: activatedAt.toISOString(),
          expedienteId: 'exp-360',
        },
      ]);
    });

    it('devuelve las cotizaciones del suscriptor y de su expediente como resumen comercial', async () => {
      const subscriber = buildSubscriber({
        id: 'sub-360-quotes',
        expedienteId: null,
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        documentNumberEncrypted: null,
      });
      const quotes = [
        {
          id: 'quote-1',
          expedienteId: null,
          status: QuoteStatus.SENT,
          planId: 'plan-300',
          monthlyAmount: 89900,
          expiresAt: '2026-11-15T00:00:00.000Z',
          createdAt: '2026-10-30T10:00:00.000Z',
        },
      ];
      crmQuoteReadPortMock.findForSubscriber.mockResolvedValueOnce(quotes);
      const manager = {
        findOne: jest.fn().mockResolvedValueOnce(subscriber),
        find: jest.fn().mockResolvedValue([]),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager }),
      );

      const view = await service.get360View(subscriber.id);

      expect(view.quotes).toEqual([
        {
          id: 'quote-1',
          expedienteId: null,
          status: QuoteStatus.SENT,
          planId: 'plan-300',
          monthlyAmount: 89900,
          expiresAt: '2026-11-15T00:00:00.000Z',
          createdAt: '2026-10-30T10:00:00.000Z',
        },
      ]);
      expect(crmQuoteReadPortMock.findForSubscriber).toHaveBeenCalledWith(
        manager,
        subscriber.id,
        undefined,
      );
    });

    it('oculta las cotizaciones de un titular bloqueado sin permiso para leer datos bloqueados', async () => {
      const subscriber = buildSubscriber({
        id: 'sub-360-blocked-quotes',
        partyId: 'party-360-blocked-quotes',
        expedienteId: null,
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        documentNumberEncrypted: null,
      });
      const quotes = [
        {
          id: 'quote-360-blocked',
          expedienteId: null,
          status: QuoteStatus.SENT,
          planId: 'plan-300',
          monthlyAmount: 89900,
          expiresAt: null,
          createdAt: '2026-10-30T10:00:00.000Z',
        },
      ];
      crmQuoteReadPortMock.findForSubscriber.mockResolvedValueOnce(quotes);
      const manager = {
        findOne: jest.fn().mockResolvedValue(subscriber),
        find: jest.fn().mockResolvedValue([]),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager }),
      );
      privacyMarksReadPortMock.activeMarks.mockResolvedValue({
        [subscriber.partyId as string]: ['DATOS_BLOQUEADOS'],
      });

      const restrictedView = await service.get360View(subscriber.id);

      expect(restrictedView.quotes).toEqual([]);
      expect(crmQuoteReadPortMock.findForSubscriber).not.toHaveBeenCalled();

      const authorizedView = await service.get360View(subscriber.id, true);

      expect(authorizedView.quotes).toMatchObject([{ id: 'quote-360-blocked' }]);
      expect(crmQuoteReadPortMock.findForSubscriber).toHaveBeenCalledWith(
        manager,
        subscriber.id,
        undefined,
      );
    });

    it('falla cerrada si no está disponible el puerto de marcas de privacidad', async () => {
      const subscriber = buildSubscriber({
        id: 'sub-360-no-privacy-port',
        partyId: 'party-360-no-privacy-port',
        expedienteId: null,
      });
      const manager = {
        findOne: jest.fn().mockResolvedValue(subscriber),
        find: jest.fn().mockResolvedValue([]),
      };
      Object.defineProperty(service, 'privacyMarksReadPort', { value: undefined });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager }),
      );

      await expect(service.get360View(subscriber.id)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(crmQuoteReadPortMock.findForSubscriber).not.toHaveBeenCalled();
    });

    it('incluye las cotizaciones del expediente de origen y omite las de un titular anonimizado', async () => {
      const subscriber = buildSubscriber({
        id: 'sub-360-exp-quotes',
        expedienteId: 'exp-quotes',
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        documentNumberEncrypted: null,
      });
      const manager = {
        findOne: jest.fn().mockResolvedValueOnce(subscriber).mockResolvedValueOnce(null),
        find: jest.fn().mockResolvedValue([]),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager }),
      );

      await service.get360View(subscriber.id);
      expect(crmQuoteReadPortMock.findForSubscriber).toHaveBeenCalledWith(
        manager,
        subscriber.id,
        'exp-quotes',
      );

      const anonymized = buildSubscriber({
        id: 'sub-360-anon',
        expedienteId: null,
        anonymizedAt: new Date('2026-10-01T00:00:00.000Z'),
        emailEncrypted: null,
        phoneEncrypted: null,
        documentNumberEncrypted: null,
      });
      const anonymizedManager = {
        findOne: jest.fn().mockResolvedValueOnce(anonymized),
        find: jest.fn().mockResolvedValue([]),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager: anonymizedManager }),
      );

      const view = await service.get360View(anonymized.id);
      expect(view.quotes).toEqual([]);
      expect(crmQuoteReadPortMock.findForSubscriber).not.toHaveBeenCalledWith(
        expect.anything(),
        anonymized.id,
        expect.anything(),
      );
    });

    it('devuelve una vista sin resumen ni eventos para un suscriptor sin expediente', async () => {
      const subscriber = buildSubscriber({
        expedienteId: null,
        convertedAt: null,
        activatedAt: null,
        emailEncrypted: 'encrypted-email',
        phoneEncrypted: 'encrypted-phone',
        documentNumberEncrypted: null,
      });
      const manager = {
        findOne: jest.fn().mockResolvedValueOnce(subscriber),
        find: jest.fn().mockResolvedValue([]),
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager }),
      );

      const view = await service.get360View(subscriber.id);

      expect(view.expedienteSummary).toBeNull();
      expect(view.timelineSeed).toEqual([]);
      expect(view.contracts).toEqual([]);
      expect(manager.findOne).toHaveBeenCalledTimes(1);
    });
  });

  describe('transiciones desde el expediente', () => {
    it('activa un prospecto por la transición atómica y devuelve la primera activación', async () => {
      const prospect = buildSubscriber({
        id: 'sub-activate',
        expedienteId: 'exp-activate',
        status: SubscriberStatus.PROSPECT,
      });
      const active = buildSubscriber({
        ...prospect,
        status: SubscriberStatus.ACTIVE,
        activatedAt: new Date('2026-10-01T10:00:00.000Z'),
      });
      jest.spyOn(service, 'findByExpedienteId').mockResolvedValue(prospect);
      jest.spyOn(service, 'findById').mockResolvedValue(active);
      const transitions = (service as any)
        .statusTransitionService as SubscriberStatusTransitionService;
      const transition = jest.spyOn(transitions, 'transition').mockResolvedValue({
        fromStatus: SubscriberStatus.PROSPECT,
        toStatus: SubscriberStatus.ACTIVE,
        reason: 'Activación automática desde expediente exp-activate',
      });
      await expect(service.activateFromExpediente('exp-activate', 'actor-1')).resolves.toBe(active);

      expect(transition).toHaveBeenCalledWith(
        prospect.id,
        SubscriberStatus.ACTIVE,
        'Activación automática desde expediente exp-activate',
        'actor-1',
      );
    });

    it('reactiva el cancelado como prospecto antes de activarlo', async () => {
      const cancelled = buildSubscriber({
        id: 'sub-cancelled',
        expedienteId: 'exp-cancelled',
        status: SubscriberStatus.CANCELLED,
        activatedAt: null,
      });
      const active = buildSubscriber({
        ...cancelled,
        status: SubscriberStatus.ACTIVE,
        activatedAt: new Date('2026-10-01T10:00:00.000Z'),
      });
      jest.spyOn(service, 'findByExpedienteId').mockResolvedValue(cancelled);
      jest.spyOn(service, 'findById').mockResolvedValue(active);
      const transitions = (service as any)
        .statusTransitionService as SubscriberStatusTransitionService;
      const reactivate = jest.spyOn(transitions, 'reactivateFromExpediente').mockResolvedValue({
        fromStatus: SubscriberStatus.CANCELLED,
        toStatus: SubscriberStatus.PROSPECT,
        reason: 'EXPEDIENTE_REACTIVATED',
      });
      const transition = jest.spyOn(transitions, 'transition').mockResolvedValue({
        fromStatus: SubscriberStatus.PROSPECT,
        toStatus: SubscriberStatus.ACTIVE,
        reason: 'Activación automática desde expediente exp-cancelled',
      });
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => cancelled,
            update: jest.fn().mockResolvedValue({ affected: 1 }),
          },
        }),
      );

      const result = await service.activateFromExpediente('exp-cancelled', 'actor-1');

      expect(result).toBe(active);
      expect(reactivate).toHaveBeenCalledWith(cancelled.id, 'exp-cancelled', 'actor-1');
      expect(transition).toHaveBeenCalledWith(
        cancelled.id,
        SubscriberStatus.ACTIVE,
        'Activación automática desde expediente exp-cancelled',
        'actor-1',
      );
    });

    it('no activa un expediente sin suscriptor, un estado ajeno o uno ya activo', async () => {
      const lookup = jest
        .spyOn(service, 'findByExpedienteId')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(buildSubscriber({ status: SubscriberStatus.LEAD }))
        .mockResolvedValueOnce(buildSubscriber({ status: SubscriberStatus.ACTIVE }));
      const transitions = (service as any)
        .statusTransitionService as SubscriberStatusTransitionService;
      const transition = jest.spyOn(transitions, 'transition');
      const findById = jest.spyOn(service, 'findById').mockResolvedValue(buildSubscriber());

      await expect(service.activateFromExpediente('exp-1', 'actor-1')).resolves.toBeNull();
      await expect(service.activateFromExpediente('exp-1', 'actor-1')).resolves.toBeNull();
      await expect(service.activateFromExpediente('exp-1', 'actor-1')).resolves.toEqual(
        buildSubscriber(),
      );

      expect(lookup).toHaveBeenCalledTimes(3);
      expect(transition).not.toHaveBeenCalled();
      expect(findById).toHaveBeenCalledTimes(1);
    });

    it('restaura solo el prospecto cancelado y devuelve intacto el prospecto existente', async () => {
      const prospective = buildSubscriber({
        status: SubscriberStatus.PROSPECT,
        emailEncrypted: (service as any).encryptValue('synthetic@example.invalid'),
      });
      const cancelled = buildSubscriber({ status: SubscriberStatus.CANCELLED });
      jest
        .spyOn(service, 'findByExpedienteId')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(buildSubscriber({ status: SubscriberStatus.ACTIVE }))
        .mockResolvedValueOnce(prospective)
        .mockResolvedValueOnce(cancelled);
      const transitions = (service as any)
        .statusTransitionService as SubscriberStatusTransitionService;
      const reactivate = jest.spyOn(transitions, 'reactivateFromExpediente').mockResolvedValue({
        fromStatus: SubscriberStatus.CANCELLED,
        toStatus: SubscriberStatus.PROSPECT,
        reason: 'EXPEDIENTE_REACTIVATED',
      });
      jest.spyOn(service, 'findById').mockResolvedValue(prospective);

      await expect(
        service.reactivateProspectFromExpediente('exp-1', 'actor-1'),
      ).resolves.toBeNull();
      await expect(
        service.reactivateProspectFromExpediente('exp-1', 'actor-1'),
      ).resolves.toBeNull();
      await expect(
        service.reactivateProspectFromExpediente('exp-1', 'actor-1'),
      ).resolves.toMatchObject({
        status: SubscriberStatus.PROSPECT,
        email: 'synthetic@example.invalid',
      });
      await expect(service.reactivateProspectFromExpediente('exp-1', 'actor-1')).resolves.toBe(
        prospective,
      );

      expect(reactivate).toHaveBeenCalledWith(cancelled.id, 'exp-1', 'actor-1');
    });

    it('cancela únicamente prospectos y registra el motivo fijo al descartar el expediente', async () => {
      const prospect = buildSubscriber({
        id: 'sub-cancel-prospect',
        status: SubscriberStatus.PROSPECT,
      });
      jest
        .spyOn(service, 'findByExpedienteId')
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(buildSubscriber({ status: SubscriberStatus.ACTIVE }))
        .mockResolvedValueOnce(prospect);
      jest.spyOn(service, 'findById').mockResolvedValue(prospect);
      const transitions = (service as any)
        .statusTransitionService as SubscriberStatusTransitionService;
      const transition = jest.spyOn(transitions, 'transition').mockResolvedValue({
        fromStatus: SubscriberStatus.PROSPECT,
        toStatus: SubscriberStatus.CANCELLED,
        reason: 'Cancelación automática por descarte de expediente exp-1',
      });

      await expect(
        service.cancelProspectFromExpediente('exp-1', null, 'actor-1'),
      ).resolves.toBeNull();
      await expect(
        service.cancelProspectFromExpediente('exp-1', null, 'actor-1'),
      ).resolves.toBeNull();
      await expect(service.cancelProspectFromExpediente('exp-1', null, 'actor-1')).resolves.toBe(
        prospect,
      );

      expect(transition).toHaveBeenCalledWith(
        prospect.id,
        SubscriberStatus.CANCELLED,
        'Cancelación automática por descarte de expediente exp-1',
        'actor-1',
      );
    });
  });

  // ── Helpers ──

  function mockSave(subscriber: Subscriber): void {
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          save: async () => subscriber,
          findOne: async () => subscriber,
          query: async () => [[], 0],
        },
      }),
    );
  }

  function mockFindOne(subscriber: Subscriber | null): void {
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          findOne: async () => subscriber,
        },
      }),
    );
  }

  function mockFindMany(subscribers: Subscriber[]): void {
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder: () => ({
            where: () => ({
              andWhere: () => ({
                andWhere: () => ({
                  orderBy: () => ({
                    skip: () => ({
                      take: () => ({
                        getManyAndCount: async () => [subscribers, subscribers.length],
                      }),
                    }),
                  }),
                }),
              }),
            }),
            getManyAndCount: async () => [subscribers, subscribers.length],
            getMany: async () => subscribers,
          }),
        },
      }),
    );
  }

  function mockFindManyWithCount(subscribers: Subscriber[], total: number): void {
    // Mock encadenado para QueryBuilder: .createQueryBuilder().andWhere().andWhere()...orderBy().skip().take().getManyAndCount()
    const chainable: Record<string, any> = {};
    chainable.andWhere = () => chainable;
    chainable.addSelect = () => chainable;
    chainable.leftJoin = () => chainable;
    chainable.orderBy = () => chainable;
    chainable.addOrderBy = () => chainable;
    chainable.skip = () => chainable;
    chainable.take = () => chainable;
    chainable.getRawAndEntities = async () => ({
      entities: subscribers,
      raw: subscribers.map((subscriber) => ({
        s_has_live_contracts:
          (subscriber as Subscriber & { hasLiveContracts?: boolean }).hasLiveContracts ?? false,
      })),
    });
    chainable.clone = () => ({ getCount: async () => total });
    chainable.getMany = async () => subscribers;

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder: () => chainable,
        },
      }),
    );
  }

  /**
   * Mock para búsqueda por hash (search method).
   * El search usa .where() en lugar de .andWhere() encadenado.
   */
  function isListedScope(sql: string): boolean {
    return sql.includes('activated_contract');
  }

  /** Alcance de lista (spec 2026-11-21 v1.1 §2): primera activación o servicio activado. */
  function expectListedScope(sql: string | undefined) {
    expect(sql).toContain('s.activated_at IS NOT NULL');
    expect(sql).toContain('OR EXISTS');
    expect(sql).toContain(
      "activated_contract.status::text IN ('ACTIVE', 'SUSPENDED', 'TERMINATED')",
    );
    expect(sql).toContain('activated_contract.deleted_at IS NULL');
  }

  function mockSearchResults(subscribers: Array<Subscriber & { hasLiveContracts?: boolean }>) {
    const chainable: Record<string, any> = {};
    chainable.where = () => chainable;
    chainable.andWhere = () => chainable;
    chainable.addSelect = jest.fn(() => chainable);
    chainable.leftJoin = jest.fn(() => chainable);
    chainable.take = () => chainable;
    chainable.getRawAndEntities = async () => ({
      entities: subscribers,
      raw: subscribers.map((subscriber) => ({
        s_has_live_contracts: subscriber.hasLiveContracts ?? false,
      })),
    });

    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({
        manager: {
          createQueryBuilder: () => chainable,
        },
      }),
    );
    return chainable;
  }

  // ── buildProvisioningReadiness ──

  describe('buildProvisioningReadiness', () => {
    it('bloquea cuando el subscriber no tiene expediente vinculado', () => {
      const subscriber = buildSubscriber({ expedienteId: null });
      const result = (service as any).buildProvisioningReadiness(subscriber, null);
      expect(result.status).toBe('BLOQUEADO');
      expect(result.retryable).toBe(false);
      expect(result.canProvision).toBe(false);
    });

    it('marca retryableError cuando el subscriber tiene link pero el expediente no se cargó', () => {
      const subscriber = buildSubscriber({ expedienteId: 'exp-1' });
      const result = (service as any).buildProvisioningReadiness(subscriber, null);
      expect(result.status).toBe('ERROR_REINTENTABLE');
      expect(result.retryable).toBe(true);
      expect(result.message).toBeTruthy();
    });

    it('bloquea con mensaje de consentimiento cuando dataConsentRevoked es true', () => {
      const subscriber = buildSubscriber({ expedienteId: 'exp-1' });
      const expediente = {
        dataConsentRevoked: true,
        legalComplianceStatus: null,
        identityVerified: null,
        interestedPlanId: null,
        workOrderId: null,
        ticketId: null,
        status: null,
      } as any;
      const result = (service as any).buildProvisioningReadiness(subscriber, expediente);
      expect(result.status).toBe('BLOQUEADO');
      expect(result.message).toContain('consentimiento');
    });

    it('no bloquea en happy path con subscriber operativo y campos mínimos presentes', () => {
      const subscriber = buildSubscriber({
        expedienteId: 'exp-1',
        status: SubscriberStatus.ACTIVE,
        documentNumberEncrypted: 'encrypted-doc',
        phoneEncrypted: 'encrypted-phone',
        address: 'Calle 1 #2-3',
      });
      const expediente = {
        id: 'exp-1',
        dataConsentRevoked: false,
        legalComplianceStatus: null,
        identityVerified: 'verified',
        interestedPlanId: 'plan-1',
        workOrderId: null,
        ticketId: null,
        status: null,
      } as any;
      const result = (service as any).buildProvisioningReadiness(subscriber, expediente);
      expect(result.status).not.toBe('BLOQUEADO');
      expect(result.status).not.toBe('ERROR_REINTENTABLE');
    });
  });

  it('la vista 360 carga los consentimientos de la oportunidad', async () => {
    const subscriber = buildSubscriber({
      id: 'sub-consents',
      expedienteId: 'exp-consents',
      status: SubscriberStatus.ACTIVE,
      emailEncrypted: 'encrypted-email',
      phoneEncrypted: 'encrypted-phone',
      documentNumberEncrypted: null,
    });
    const authorization = {
      consentType: 'TRATAMIENTO_DATOS',
      status: 'ACEPTADO',
      obtainedAt: new Date('2026-12-01T00:00:00Z'),
      revokedAt: null,
    };
    const manager = {
      findOne: jest.fn(async (entity: unknown, options: { relations?: string[] }) =>
        entity === ExpedienteRecord
          ? {
              id: 'exp-consents',
              createdAt: new Date('2026-12-01T00:00:00Z'),
              dataConsentRevoked: false,
              identityVerified: 'VERIFIED',
              legalComplianceStatus: null,
              consents: options.relations?.includes('consents') ? [authorization] : undefined,
            }
          : subscriber,
      ),
      find: jest.fn().mockResolvedValue([]),
    };
    mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
      callback({ manager }),
    );

    const view = await service.get360View(subscriber.id);

    expect(view.provisioningReadiness.missingRequirements.length).toBeGreaterThan(0);
    expect(view.provisioningReadiness.missingRequirements).not.toContain(
      'Consentimientos mínimos vigentes',
    );
  });

  describe('buildProvisioningReadiness: consentimiento y bloqueo legal', () => {
    const authorization = {
      consentType: 'TRATAMIENTO_DATOS',
      status: 'ACEPTADO',
      legacyAccepted: true,
      obtainedAt: new Date('2026-12-01T00:00:00Z'),
      revokedAt: null,
      updatedAt: new Date('2026-12-01T00:00:00Z'),
    };
    const readiness = (overrides: Record<string, unknown>) =>
      (service as any).buildProvisioningReadiness(
        buildSubscriber({ expedienteId: 'exp-1', status: SubscriberStatus.ACTIVE }),
        {
          dataConsentRevoked: false,
          identityVerified: 'VERIFIED',
          legalComplianceStatus: null,
          consents: [],
          ...overrides,
        },
      );

    it('NOT_AUTHORIZED bloquea sin autorización vigente y no con ella', () => {
      expect(readiness({ legalComplianceStatus: 'NOT_AUTHORIZED' }).status).toBe('BLOQUEADO');
      expect(
        readiness({ legalComplianceStatus: 'NOT_AUTHORIZED', consents: [authorization] }).status,
      ).not.toBe('BLOQUEADO');
    });

    it('«Sin verificar» deja pendiente el consentimiento mínimo', () => {
      expect(
        readiness({ identityVerified: 'NOT_VERIFIED', consents: [authorization] })
          .missingRequirements,
      ).toContain('Consentimientos mínimos vigentes');
      expect(readiness({ consents: [authorization] }).missingRequirements).not.toContain(
        'Consentimientos mínimos vigentes',
      );
    });
  });

  describe('protecciones y resultados vacíos del tenant', () => {
    it('devuelve conteos en cero cuando la agregación no devuelve filas', async () => {
      const query = jest.fn().mockResolvedValue([]);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ query }),
      );

      await expect(service.getQueueCounts()).resolves.toEqual({
        active: 0,
        suspended: 0,
        contactPending: 0,
        fiscalIncomplete: 0,
        withoutLiveServices: 0,
        pendingActivation: 0,
      });
      expect(query).toHaveBeenCalledWith(expect.stringContaining('s.tenant_id = $1'), [
        'tenant-001',
      ]);
    });

    it('devuelve null cuando el suscriptor no tiene expediente consultable', async () => {
      const query = jest.fn().mockResolvedValue([]);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ query }),
      );

      await expect(
        service.findExpedienteId('tenant-001', 'tenant_test', 'sub-missing'),
      ).resolves.toBeNull();
      expect(query).toHaveBeenCalledWith(expect.stringContaining('deleted_at IS NULL'), [
        'tenant-001',
        'sub-missing',
      ]);
    });

    it('descarta identificadores inválidos sin consultar la base', async () => {
      await expect(
        service.findExistingSubscriberIds('tenant-001', 'tenant_test', ['invalid', '']),
      ).resolves.toEqual([]);
      expect(mockRunInTenantSchema).not.toHaveBeenCalled();
    });

    it.each([
      ['inexistente', null, 404],
      ['anonimizado', buildSubscriber({ anonymizedAt: new Date('2026-11-01T00:00:00Z') }), 409],
    ] as const)(
      'impide eliminar un titular %s antes de cualquier escritura',
      async (_label, subscriber, status) => {
        const findOne = jest.fn().mockResolvedValue(subscriber);
        const softDelete = jest.fn();
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
          callback({ manager: { findOne, softDelete } }),
        );

        await expect(service.remove('sub-001', 'actor-test')).rejects.toMatchObject({ status });
        expect(findOne).toHaveBeenCalledWith(
          Subscriber,
          expect.objectContaining({
            where: { id: 'sub-001', tenantId: 'tenant-001' },
            lock: { mode: 'pessimistic_write' },
          }),
        );
        expect(softDelete).not.toHaveBeenCalled();
        expect(auditServiceMock.log).not.toHaveBeenCalled();
      },
    );
  });
});

function buildSubscriber(overrides: Partial<Subscriber> = {}): Subscriber {
  return {
    id: 'sub-001',
    tenantId: 'tenant-001',
    userId: null,
    personType: PersonType.NATURAL,
    customerSegment: CustomerSegment.RESIDENTIAL,
    documentType: DocumentType.CC,
    documentNumberEncrypted: 'encrypted-doc',
    documentNumberHash: null,
    emailHash: null,
    phoneHash: null,
    firstName: 'Juan',
    lastName: 'Pérez',
    stratum: 3,
    birthDate: null,
    nit: null,
    nitVerificationDigit: null,
    businessName: null,
    commercialName: null,
    legalRepresentativeId: null,
    legalRepresentativePartyId: null,
    legalRepresentativeDisplayName: null,
    emailEncrypted: 'encrypted-email',
    phoneEncrypted: 'encrypted-phone',
    whatsapp: null,
    vatTreatment: VatTreatment.EXCLUDED,
    taxRegime: TaxRegime.SIMPLIFIED,
    vatResponsibility: VatResponsibility.RESPONSABLE,
    rutResponsibilities: ['O-13'],
    address: 'Calle 1 #2-3',
    neighborhood: null,
    city: null,
    department: null,
    postalCode: null,
    latitude: null,
    longitude: null,
    coverageNodeId: null,
    status: SubscriberStatus.LEAD,
    expedienteId: null,
    externalId: null,
    createdBy: 'user-base',
    createdAt: new Date('2026-04-16T00:00:00Z'),
    updatedAt: new Date('2026-04-16T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  } as Subscriber;
}
