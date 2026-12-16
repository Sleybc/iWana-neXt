import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PersonType, CustomerSegment, SubscriberStatus, ExpedienteStatus } from '@iwana/shared';
import { SubscriberCreationService } from '../subscriber-creation.service';
import { SubscribersService } from '../subscribers.service';
import { AuditService } from '../../../audit/audit.service';

// Mocks para multi-tenant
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

/**
 * Tests unitarios del SubscriberCreationService.
 * Valida la creación automática de Subscriber a partir de Expediente CLIENTE_ACTIVO.
 * B5: entrega identidad plana al servicio que asegura Party y Subscriber en una transacción.
 */
describe('SubscriberCreationService', () => {
  let service: SubscriberCreationService;
  let subscribersServiceMock: {
    createFromExpediente: jest.Mock;
    findByExpedienteId: jest.Mock;
    transitionStatus: jest.Mock;
    reactivateProspectFromExpediente: jest.Mock;
  };

  // Clave de cifrado de prueba (32 bytes hex = 256 bits)
  const TEST_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  // Expediente de prueba — persona natural
  const mockExpedienteNatural = {
    id: 'exp-001',
    tenantId: 'tenant-001',
    status: ExpedienteStatus.CLIENTE_ACTIVO,
    personType: 'PERSONA_NATURAL',
    firstName: 'Juan',
    lastName: 'Pérez',
    documentType: 'CC',
    documentNumberEncrypted: null,
    stratum: 2,
    companyName: null,
    fiscalDocument: null,
    emailPrimaryEncrypted: null,
    emailSecondary: 'juan@example.com',
    phonePrimaryEncrypted: null,
    phoneSecondaryEncrypted: null,
    address: 'Calle 1 #2-3',
    municipality: 'Bogotá',
    department: 'Cundinamarca',
    postalCode: '110111',
    neighborhood: 'Centro',
    latitude: 4.711,
    longitude: -74.0721,
    fullName: 'Juan Pérez',
    createdAt: new Date('2024-01-01T00:00:00Z'),
    updatedAt: new Date('2024-01-01T00:00:00Z'),
  };

  // Expediente de prueba — persona jurídica
  const mockExpedienteJuridica = {
    id: 'exp-002',
    tenantId: 'tenant-001',
    status: ExpedienteStatus.CLIENTE_ACTIVO,
    personType: 'PERSONA_JURIDICA',
    firstName: null,
    lastName: null,
    documentType: null,
    documentNumberEncrypted: null,
    stratum: null,
    companyName: 'Empresa XYZ S.A.S.',
    fiscalDocument: '900123456-8',
    emailPrimaryEncrypted: null,
    emailSecondary: 'contacto@empresa.co',
    phonePrimaryEncrypted: null,
    phoneSecondaryEncrypted: null,
    address: 'Av. El Dorado #50-20',
    municipality: 'Bogotá',
    department: 'Cundinamarca',
    postalCode: '110211',
    neighborhood: null,
    latitude: null,
    longitude: null,
    fullName: 'Empresa XYZ S.A.S.',
    createdAt: new Date('2024-01-01T00:00:00Z'),
    updatedAt: new Date('2024-01-01T00:00:00Z'),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockTenantContextGetOrThrow.mockReturnValue({
      schemaName: 'tenant_test',
      tenantId: 'tenant-001',
    });

    subscribersServiceMock = {
      createFromExpediente: jest.fn(),
      findByExpedienteId: jest.fn().mockResolvedValue(null),
      transitionStatus: jest.fn(),
      reactivateProspectFromExpediente: jest.fn().mockResolvedValue(null),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SubscriberCreationService,
        { provide: DataSource, useValue: {} },
        { provide: SubscribersService, useValue: subscribersServiceMock },
        { provide: AuditService, useValue: { log: jest.fn() } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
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

    service = module.get<SubscriberCreationService>(SubscriberCreationService);
  });

  // ── resolvePersonType ──

  describe('resolvePersonType', () => {
    it('resuelve NATURAL cuando personType es PERSONA_NATURAL', () => {
      const result = (service as any).resolvePersonType(mockExpedienteNatural);
      expect(result).toBe(PersonType.NATURAL);
    });

    it('resuelve JURIDICA cuando personType es PERSONA_JURIDICA', () => {
      const result = (service as any).resolvePersonType(mockExpedienteJuridica);
      expect(result).toBe(PersonType.JURIDICA);
    });

    it('resuelve NATURAL cuando personType es NATURAL (valor directo)', () => {
      const expediente = { ...mockExpedienteNatural, personType: 'NATURAL' };
      const result = (service as any).resolvePersonType(expediente);
      expect(result).toBe(PersonType.NATURAL);
    });

    it('resuelve JURIDICA cuando personType es JURIDICA (valor directo)', () => {
      const expediente = { ...mockExpedienteJuridica, personType: 'JURIDICA' };
      const result = (service as any).resolvePersonType(expediente);
      expect(result).toBe(PersonType.JURIDICA);
    });

    it('infiere JURIDICA si tiene fiscalDocument (NIT)', () => {
      const expediente = {
        ...mockExpedienteNatural,
        personType: null,
        fiscalDocument: '900123456-7',
      };
      const result = (service as any).resolvePersonType(expediente);
      expect(result).toBe(PersonType.JURIDICA);
    });

    it('infiere JURIDICA si tiene companyName', () => {
      const expediente = { ...mockExpedienteNatural, personType: null, companyName: 'Empresa XYZ' };
      const result = (service as any).resolvePersonType(expediente);
      expect(result).toBe(PersonType.JURIDICA);
    });

    it('por defecto resuelve NATURAL si no hay indicadores de jurídica', () => {
      const expediente = {
        ...mockExpedienteNatural,
        personType: null,
        fiscalDocument: null,
        companyName: null,
      };
      const result = (service as any).resolvePersonType(expediente);
      expect(result).toBe(PersonType.NATURAL);
    });
  });

  // ── resolveCustomerSegment ──

  describe('resolveCustomerSegment', () => {
    it('asigna RESIDENTIAL para persona natural', () => {
      const result = (service as any).resolveCustomerSegment(
        mockExpedienteNatural,
        PersonType.NATURAL,
      );
      expect(result).toBe(CustomerSegment.RESIDENTIAL);
    });

    it('asigna PYME para persona jurídica', () => {
      const result = (service as any).resolveCustomerSegment(
        mockExpedienteJuridica,
        PersonType.JURIDICA,
      );
      expect(result).toBe(CustomerSegment.PYME);
    });

    it('propaga el segmento del expediente cuando está presente', () => {
      const expediente = {
        ...mockExpedienteNatural,
        customerSegment: CustomerSegment.GOVERNMENT,
      };
      const result = (service as any).resolveCustomerSegment(expediente, PersonType.NATURAL);
      expect(result).toBe(CustomerSegment.GOVERNMENT);
    });

    it('mantiene el fallback RESIDENTIAL si el expediente no porta segmento', () => {
      const expediente = { ...mockExpedienteNatural, customerSegment: null };
      const result = (service as any).resolveCustomerSegment(expediente, PersonType.NATURAL);
      expect(result).toBe(CustomerSegment.RESIDENTIAL);
    });
  });

  // ── resolveEmail ──

  describe('resolveEmail', () => {
    it('usa emailSecondary del expediente si no hay emailPrimary cifrado', () => {
      const result = (service as any).resolveEmail(mockExpedienteNatural);
      expect(result).toBe('juan@example.com');
    });

    it('descifra emailPrimary si existe', () => {
      // Cifrar un email de prueba con la misma clave
      const crypto = require('crypto');
      const key = Buffer.from(TEST_ENCRYPTION_KEY, 'hex');
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update('primary@test.com', 'utf8'), cipher.final()]);
      const authTag = cipher.getAuthTag();
      const encryptedEmail = `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;

      const expediente = { ...mockExpedienteNatural, emailPrimaryEncrypted: encryptedEmail };
      const result = (service as any).resolveEmail(expediente);
      expect(result).toBe('primary@test.com');
    });

    it('retorna null si el expediente no tiene email', () => {
      const expediente = {
        ...mockExpedienteNatural,
        emailPrimaryEncrypted: null,
        emailSecondary: null,
      };
      const result = (service as any).resolveEmail(expediente);
      expect(result).toBeNull();
    });

    it('usa emailSecondary si emailPrimary no se puede descifrar', () => {
      const expediente = { ...mockExpedienteNatural, emailPrimaryEncrypted: 'invalid-format' };
      const result = (service as any).resolveEmail(expediente);
      // Debe caer a emailSecondary
      expect(result).toBe('juan@example.com');
    });
  });

  // ── resolvePhone ──

  describe('resolvePhone', () => {
    it('descifra phonePrimary si existe', () => {
      const crypto = require('crypto');
      const key = Buffer.from(TEST_ENCRYPTION_KEY, 'hex');
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update('3001112222', 'utf8'), cipher.final()]);
      const authTag = cipher.getAuthTag();
      const encryptedPhone = `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;

      const expediente = { ...mockExpedienteNatural, phonePrimaryEncrypted: encryptedPhone };
      const result = (service as any).resolvePhone(expediente);
      expect(result).toBe('3001112222');
    });

    it('retorna null si el expediente no tiene teléfono', () => {
      const result = (service as any).resolvePhone(mockExpedienteNatural);
      expect(result).toBeNull();
    });

    it('intenta phoneSecondary si phonePrimary no se puede descifrar', () => {
      const crypto = require('crypto');
      const key = Buffer.from(TEST_ENCRYPTION_KEY, 'hex');
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update('6019998888', 'utf8'), cipher.final()]);
      const authTag = cipher.getAuthTag();
      const encryptedPhone = `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;

      const expediente = {
        ...mockExpedienteNatural,
        phonePrimaryEncrypted: 'invalid-format',
        phoneSecondaryEncrypted: encryptedPhone,
      };
      const result = (service as any).resolvePhone(expediente);
      expect(result).toBe('6019998888');
    });
  });

  // ── resolveDocumentNumber ──

  describe('resolveDocumentNumber', () => {
    it('descifra documentNumber si existe', () => {
      const crypto = require('crypto');
      const key = Buffer.from(TEST_ENCRYPTION_KEY, 'hex');
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update('12345678', 'utf8'), cipher.final()]);
      const authTag = cipher.getAuthTag();
      const encryptedDoc = `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;

      const expediente = { ...mockExpedienteNatural, documentNumberEncrypted: encryptedDoc };
      const result = (service as any).resolveDocumentNumber(expediente);
      expect(result).toBe('12345678');
    });

    it('retorna null si no hay documentNumber', () => {
      const expediente = { ...mockExpedienteNatural, documentNumberEncrypted: null };
      const result = (service as any).resolveDocumentNumber(expediente);
      expect(result).toBeNull();
    });

    it('retorna null si documentNumber no se puede descifrar', () => {
      const expediente = { ...mockExpedienteNatural, documentNumberEncrypted: 'invalid-format' };
      const result = (service as any).resolveDocumentNumber(expediente);
      expect(result).toBeNull();
    });
  });

  // ── createFromExpediente (flujo completo) ──

  describe('createFromExpediente', () => {
    it('pasa identidad y placeholder documental a la escritura transaccional para persona natural', async () => {
      // Mock: expediente encontrado
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => mockExpedienteNatural,
          },
        }),
      );

      // Mock: subscriber creado
      subscribersServiceMock.createFromExpediente.mockResolvedValue({
        id: 'sub-new-001',
        personType: PersonType.NATURAL,
        customerSegment: CustomerSegment.RESIDENTIAL,
        status: SubscriberStatus.ACTIVE,
      });

      const subscriberId = await service.createFromExpediente('exp-001', 'actor-1');

      expect(subscriberId).toBe('sub-new-001');

      expect(subscribersServiceMock.createFromExpediente).toHaveBeenCalledWith(
        'exp-001',
        expect.objectContaining({
          personType: PersonType.NATURAL,
          customerSegment: CustomerSegment.RESIDENTIAL,
          firstName: 'Juan',
          lastName: 'Pérez',
          stratum: 2,
          email: 'juan@example.com',
          address: 'Calle 1 #2-3',
          city: 'Bogotá',
          department: 'Cundinamarca',
          postalCode: '110111',
          neighborhood: 'Centro',
          latitude: 4.711,
          longitude: -74.0721,
          partyDocumentNumber: 'NODATA-exp-001',
          partyDocumentType: 'OTHER',
        }),
        'actor-1',
      );
    });

    describe('validación de estrato antes del INSERT', () => {
      const expedienteConEstrato = (base: object, stratum: number | null) => {
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
          callback({ manager: { findOne: async () => ({ ...base, stratum }) } }),
        );
        subscribersServiceMock.createFromExpediente.mockResolvedValue({
          id: 'sub-stratum',
          partyId: 'party-stratum',
          status: SubscriberStatus.PROSPECT,
        });
      };

      it.each([
        ['jurídica con estrato 0', mockExpedienteJuridica, 0],
        ['natural con estrato 0', mockExpedienteNatural, 0],
        ['natural con estrato 7', mockExpedienteNatural, 7],
        ['natural sin estrato', mockExpedienteNatural, null],
      ])(
        'rechaza %s con SUBSCRIBER_STRATUM_INVALID sin crear el suscriptor',
        async (_n, base, stratum) => {
          expedienteConEstrato(base, stratum);

          await expect(service.createFromExpediente('exp-x', 'actor-1')).rejects.toMatchObject({
            response: expect.objectContaining({ code: 'SUBSCRIBER_STRATUM_INVALID' }),
          });
          expect(subscribersServiceMock.createFromExpediente).not.toHaveBeenCalled();
        },
      );

      it('natural SOHO sin estrato convierte como comercial', async () => {
        expedienteConEstrato(
          { ...mockExpedienteNatural, customerSegment: CustomerSegment.SOHO },
          null,
        );

        await expect(service.createFromExpediente('exp-x', 'actor-1')).resolves.toBe('sub-stratum');
        expect(subscribersServiceMock.createFromExpediente).toHaveBeenCalledWith(
          'exp-x',
          expect.objectContaining({ customerSegment: CustomerSegment.SOHO, stratum: null }),
          'actor-1',
        );
      });

      it('natural SOHO con estrato 2 convierte y conserva el estrato', async () => {
        expedienteConEstrato(
          { ...mockExpedienteNatural, customerSegment: CustomerSegment.SOHO },
          2,
        );

        await expect(service.createFromExpediente('exp-x', 'actor-1')).resolves.toBe('sub-stratum');
        expect(subscribersServiceMock.createFromExpediente).toHaveBeenCalledWith(
          'exp-x',
          expect.objectContaining({ stratum: 2 }),
          'actor-1',
        );
      });

      it('natural SOHO con estrato 0 sigue rechazado: el 0 nunca se guarda', async () => {
        expedienteConEstrato(
          { ...mockExpedienteNatural, customerSegment: CustomerSegment.SOHO },
          0,
        );

        await expect(service.createFromExpediente('exp-x', 'actor-1')).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'SUBSCRIBER_STRATUM_INVALID' }),
        });
        expect(subscribersServiceMock.createFromExpediente).not.toHaveBeenCalled();
      });

      it('natural sin segmento en el expediente cuenta como residencial: sin estrato rechaza', async () => {
        expedienteConEstrato({ ...mockExpedienteNatural, customerSegment: null }, null);

        await expect(service.createFromExpediente('exp-x', 'actor-1')).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'SUBSCRIBER_STRATUM_INVALID' }),
        });
      });

      it('convierte persona jurídica sin estrato', async () => {
        expedienteConEstrato(mockExpedienteJuridica, null);

        await expect(service.createFromExpediente('exp-x', 'actor-1')).resolves.toBe('sub-stratum');
        expect(subscribersServiceMock.createFromExpediente).toHaveBeenCalledWith(
          'exp-x',
          expect.objectContaining({ stratum: null }),
          'actor-1',
        );
      });
    });

    it('convierte un expediente sin canales de contacto y los entrega como null', async () => {
      const expedienteSinContacto = {
        ...mockExpedienteNatural,
        emailPrimaryEncrypted: null,
        emailSecondary: null,
        phonePrimaryEncrypted: null,
        phoneSecondaryEncrypted: null,
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager: { findOne: async () => expedienteSinContacto } }),
      );
      subscribersServiceMock.createFromExpediente.mockResolvedValue({
        id: 'sub-contact-pending',
        partyId: 'party-contact-pending',
        status: SubscriberStatus.PROSPECT,
      });

      await service.createFromExpediente('exp-001', 'actor-1');

      expect(subscribersServiceMock.createFromExpediente).toHaveBeenCalledWith(
        'exp-001',
        expect.objectContaining({ email: null, phone: null }),
        'actor-1',
      );
    });

    it('propaga NIT y DV validado a la escritura transaccional', async () => {
      // Mock: expediente encontrado
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => mockExpedienteJuridica,
          },
        }),
      );

      // Mock: subscriber creado
      subscribersServiceMock.createFromExpediente.mockResolvedValue({
        id: 'sub-new-002',
        personType: PersonType.JURIDICA,
        customerSegment: CustomerSegment.PYME,
        status: SubscriberStatus.ACTIVE,
      });

      const subscriberId = await service.createFromExpediente('exp-002', 'actor-1');

      expect(subscriberId).toBe('sub-new-002');

      expect(subscribersServiceMock.createFromExpediente).toHaveBeenCalledWith(
        'exp-002',
        expect.objectContaining({
          personType: PersonType.JURIDICA,
          customerSegment: CustomerSegment.PYME,
          businessName: 'Empresa XYZ S.A.S.',
          documentType: 'NIT',
          documentNumber: '900123456',
          nit: '900123456',
          nitVerificationDigit: '8',
          partyDocumentNumber: '900123456',
          partyDocumentType: 'NIT',
          email: 'contacto@empresa.co',
          address: 'Av. El Dorado #50-20',
          postalCode: '110211',
        }),
        'actor-1',
      );
    });

    it('no infiere responsabilidades fiscales ni representante al convertir expediente jurídico', async () => {
      const expedienteSinDV = {
        ...mockExpedienteJuridica,
        fiscalDocument: '900123456',
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({ manager: { findOne: async () => expedienteSinDV } }),
      );
      subscribersServiceMock.createFromExpediente.mockResolvedValue({
        id: 'sub-prospect-fiscal-incomplete',
        status: SubscriberStatus.PROSPECT,
      });

      await service.createFromExpediente('exp-fiscal-incomplete', 'actor-1');

      const [, convertedInput] = subscribersServiceMock.createFromExpediente.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(convertedInput).toEqual(
        expect.objectContaining({
          personType: PersonType.JURIDICA,
          nit: '900123456',
          nitVerificationDigit: undefined,
        }),
      );
      expect(convertedInput).not.toHaveProperty('vatResponsibility');
      expect(convertedInput).not.toHaveProperty('rutResponsibilities');
      expect(convertedInput).not.toHaveProperty('legalRepresentative');
    });

    it('lanza error si expediente no existe', async () => {
      // Mock: expediente no encontrado
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => null,
          },
        }),
      );

      await expect(service.createFromExpediente('nonexistent', 'actor-1')).rejects.toThrow(
        'no encontrado para creación de subscriber',
      );
    });

    it('conserva el contacto pendiente si el expediente no tiene correo', async () => {
      const expedienteSinEmail = {
        ...mockExpedienteNatural,
        emailPrimaryEncrypted: null,
        emailSecondary: null,
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => expedienteSinEmail,
          },
        }),
      );

      subscribersServiceMock.createFromExpediente.mockResolvedValue({
        id: 'sub-new-003',
      });

      await service.createFromExpediente('exp-003', 'actor-1');

      expect(subscribersServiceMock.createFromExpediente).toHaveBeenCalledWith(
        'exp-003',
        expect.objectContaining({
          email: null,
        }),
        'actor-1',
      );
    });

    it('descifra emailPrimary cifrado del expediente', async () => {
      const crypto = require('crypto');
      const key = Buffer.from(TEST_ENCRYPTION_KEY, 'hex');
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update('primary@email.co', 'utf8'), cipher.final()]);
      const authTag = cipher.getAuthTag();
      const encryptedEmail = `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;

      const expediente = {
        ...mockExpedienteNatural,
        emailPrimaryEncrypted: encryptedEmail,
        emailSecondary: null,
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => expediente,
          },
        }),
      );

      subscribersServiceMock.createFromExpediente.mockResolvedValue({ id: 'sub-new-004' });

      await service.createFromExpediente('exp-004', 'actor-1');

      expect(subscribersServiceMock.createFromExpediente).toHaveBeenCalledWith(
        'exp-004',
        expect.objectContaining({
          email: 'primary@email.co',
        }),
        'actor-1',
      );
    });

    it('es idempotente: no crea subscriber si ya existe uno para el expediente', async () => {
      // Subscriber ya existe
      subscribersServiceMock.findByExpedienteId.mockResolvedValue({
        id: 'sub-existing-001',
      });

      const subscriberId = await service.createFromExpediente('exp-existing', 'actor-1');

      expect(subscriberId).toBe('sub-existing-001');
      expect(subscribersServiceMock.createFromExpediente).not.toHaveBeenCalled();
    });

    it('califica el contacto histórico vinculado sin crear otro suscriptor', async () => {
      subscribersServiceMock.findByExpedienteId.mockResolvedValue({
        id: 'sub-historical',
        status: SubscriberStatus.LEAD,
      });
      await expect(service.createFromExpediente('exp-historical', 'actor-1')).resolves.toBe(
        'sub-historical',
      );
      expect(subscribersServiceMock.transitionStatus).toHaveBeenCalledWith(
        'sub-historical',
        SubscriberStatus.PROSPECT,
        null,
        'actor-1',
      );
      expect(subscribersServiceMock.createFromExpediente).not.toHaveBeenCalled();
    });

    it('restaura como prospecto un subscriber cancelado del mismo expediente', async () => {
      subscribersServiceMock.findByExpedienteId.mockResolvedValue({
        id: 'sub-cancelled-001',
        status: SubscriberStatus.CANCELLED,
      });

      const subscriberId = await service.createFromExpediente('exp-cancelled', 'actor-1');

      expect(subscriberId).toBe('sub-cancelled-001');
      expect(subscribersServiceMock.reactivateProspectFromExpediente).toHaveBeenCalledWith(
        'exp-cancelled',
        'actor-1',
      );
      expect(subscribersServiceMock.createFromExpediente).not.toHaveBeenCalled();
    });

    it('propaga el segmento GOVERNMENT del expediente al subscriber en la conversion', async () => {
      const expedienteGobierno = {
        ...mockExpedienteNatural,
        customerSegment: CustomerSegment.GOVERNMENT,
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, callback) =>
        callback({
          manager: {
            findOne: async () => expedienteGobierno,
          },
        }),
      );

      subscribersServiceMock.createFromExpediente.mockResolvedValue({
        id: 'sub-gov-001',
        customerSegment: CustomerSegment.GOVERNMENT,
      });

      const subscriberId = await service.createFromExpediente('exp-gov', 'actor-1');

      expect(subscriberId).toBe('sub-gov-001');
      expect(subscribersServiceMock.createFromExpediente).toHaveBeenCalledWith(
        'exp-gov',
        expect.objectContaining({
          personType: PersonType.NATURAL,
          customerSegment: CustomerSegment.GOVERNMENT,
        }),
        'actor-1',
      );
    });
  });
});
