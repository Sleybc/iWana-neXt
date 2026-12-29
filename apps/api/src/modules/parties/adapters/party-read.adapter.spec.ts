import { DataSource, IsNull } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { DocumentTypeParty, PartyRoleStatus, PartyRoleType, PartyStatus } from '@iwana/shared';
import { Party } from '../entities/party.entity';
import { PartyContact } from '../entities/party-contact.entity';
import { PartyRole } from '../entities/party-role.entity';
import { PartyReadAdapter } from './party-read.adapter';
import { encryptAes256Gcm, parseEncryptionKeyHex } from '../../../common/crypto/aes-gcm.util';

const TEST_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_KEY = parseEncryptionKeyHex(TEST_KEY_HEX);
const encryptDocument = (value: string) => encryptAes256Gcm(value, TEST_KEY);

// Mock @iwana/db antes de importar el adaptador
jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ schemaName: 'tenant_test', tenantId: 'tid-001' }),
  },
  runInTenantSchema: jest.fn(),
}));

import { TenantContext, runInTenantSchema } from '@iwana/db';

describe('PartyReadAdapter', () => {
  let adapter: PartyReadAdapter;
  let mockDataSource: jest.Mocked<DataSource>;
  let mockQr: {
    manager: {
      findOne: jest.Mock;
      find: jest.Mock;
      createQueryBuilder: jest.Mock;
      query: jest.Mock;
    };
  };
  const configService = {
    getOrThrow: () => TEST_KEY_HEX,
    get: () => undefined,
  } as unknown as ConfigService;

  let marks: Record<string, string[]>;

  beforeEach(() => {
    marks = {};
    mockQr = {
      manager: {
        findOne: jest.fn(),
        find: jest.fn(),
        createQueryBuilder: jest.fn(),
        query: jest.fn(async () => []),
      },
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      (_ds: unknown, _schema: string, fn: (qr: typeof mockQr) => Promise<unknown>) => fn(mockQr),
    );

    mockDataSource = {} as unknown as jest.Mocked<DataSource>;
    adapter = new PartyReadAdapter(mockDataSource, configService, {
      activeMarks: async () => marks,
      partyIdsWithActiveMark: async () => [],
    } as never);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ---------------------------------------------------------------------------
  describe('getById', () => {
    const partyId = 'party-uuid-001';

    /** Factory de Party con datos ficticios — sin PII real */
    function buildParty(overrides: Partial<Party> = {}): Party {
      return Object.assign(new Party(), {
        id: partyId,
        partyType: 'NATURAL',
        documentType: DocumentTypeParty.CC,
        documentNumber: encryptDocument('DOC-FICT-001'),
        displayName: 'Nombre Ficticio',
        legalName: null,
        status: 'ACTIVE',
        verificationDigit: null,
        birthDate: null,
        incorporationDate: null,
        notes: null,
        address: null,
        latitude: null,
        longitude: null,
        city: null,
        department: null,
        mergedIntoPartyId: null,
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
        deletedAt: null,
        contacts: [],
        roles: [],
        ...overrides,
      });
    }

    it('retorna snapshot cuando el party existe', async () => {
      const party = buildParty();
      mockQr.manager.findOne.mockResolvedValue(party);

      const result = await adapter.getById(partyId);

      expect(TenantContext.getOrThrow).toHaveBeenCalled();
      expect(runInTenantSchema).toHaveBeenCalled();
      expect(mockQr.manager.findOne).toHaveBeenCalledWith(Party, { where: { id: partyId } });
      expect(result).not.toBeNull();
      expect(result!.id).toBe(partyId);
      expect(result!.documentType).toBe(DocumentTypeParty.CC);
      expect(result!.status).toBe('ACTIVE');
    });

    it('retorna null cuando el party no existe', async () => {
      mockQr.manager.findOne.mockResolvedValue(null);

      const result = await adapter.getById(partyId);

      expect(result).toBeNull();
    });

    it('el snapshot no expone la entidad TypeORM directamente', async () => {
      const party = buildParty();
      mockQr.manager.findOne.mockResolvedValue(party);

      const result = await adapter.getById(partyId);

      // Snapshot no debe incluir relaciones TypeORM ni campos de entidad
      expect(result).not.toHaveProperty('contacts');
      expect(result).not.toHaveProperty('roles');
      // Debe tener solo los campos del snapshot
      const keys = Object.keys(result!);
      expect(keys).toEqual(
        expect.arrayContaining([
          'id',
          'partyType',
          'documentType',
          'documentNumber',
          'displayName',
          'status',
          'address',
          'latitude',
          'longitude',
          'city',
          'department',
        ]),
      );
    });
  });

  // ---------------------------------------------------------------------------
  describe('findByDocument', () => {
    function buildParty(overrides: Partial<Party> = {}): Party {
      return Object.assign(new Party(), {
        id: 'party-uuid-found',
        partyType: 'NATURAL',
        documentType: DocumentTypeParty.CC,
        documentNumber: encryptDocument('987654321'),
        documentNumberHmac: 'a'.repeat(64),
        displayName: 'Persona ficticia',
        legalName: null,
        status: PartyStatus.ACTIVE,
        verificationDigit: null,
        birthDate: null,
        incorporationDate: null,
        notes: null,
        address: null,
        latitude: null,
        longitude: null,
        city: null,
        department: null,
        mergedIntoPartyId: null,
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
        deletedAt: null,
        contacts: [],
        roles: [],
        ...overrides,
      });
    }

    it('retorna snapshot cuando el documento existe', async () => {
      const party = Object.assign(new Party(), {
        id: 'party-uuid-002',
        partyType: 'JURIDICAL',
        documentType: DocumentTypeParty.NIT,
        documentNumber: encryptDocument('9000000001'),
        displayName: 'Empresa Ficticia SAS',
        legalName: 'Empresa Ficticia S.A.S.',
        status: 'ACTIVE',
        verificationDigit: '3',
        notes: null,
        mergedIntoPartyId: null,
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
        deletedAt: null,
        contacts: [],
        roles: [],
      });
      mockQr.manager.findOne.mockResolvedValue(party);

      const result = await adapter.findByDocument(DocumentTypeParty.NIT, '9000000001');

      expect(mockQr.manager.findOne).toHaveBeenCalledWith(Party, {
        where: {
          documentType: DocumentTypeParty.NIT,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.ACTIVE,
        },
      });
      expect(result).not.toBeNull();
      expect(result!.documentType).toBe(DocumentTypeParty.NIT);
    });

    it('retorna null cuando el documento no existe', async () => {
      mockQr.manager.findOne.mockResolvedValue(null);

      const result = await adapter.findByDocument(DocumentTypeParty.CC, '987654321');

      expect(result).toBeNull();
    });

    it('encuentra Party INACTIVE no eliminado, como PartyService', async () => {
      const inactive = buildParty({ status: PartyStatus.INACTIVE });
      mockQr.manager.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(inactive);

      const result = await adapter.findByDocument(DocumentTypeParty.CC, '987654321');

      expect(mockQr.manager.findOne).toHaveBeenNthCalledWith(1, Party, {
        where: {
          documentType: DocumentTypeParty.CC,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.ACTIVE,
        },
      });
      expect(mockQr.manager.findOne).toHaveBeenNthCalledWith(2, Party, {
        where: {
          documentType: DocumentTypeParty.CC,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.INACTIVE,
        },
      });
      expect(result?.id).toBe('party-uuid-found');
      expect(result?.status).toBe(PartyStatus.INACTIVE);
    });

    it('resuelve el canónico en un salto cuando solo encuentra un Party MERGED', async () => {
      const merged = buildParty({
        id: 'party-uuid-merged',
        status: PartyStatus.MERGED,
        mergedIntoPartyId: 'party-uuid-canonical',
      });
      const canonical = buildParty({ id: 'party-uuid-canonical' });
      mockQr.manager.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(merged)
        .mockResolvedValueOnce(canonical);

      const result = await adapter.findByDocument(DocumentTypeParty.CC, '987654321');

      expect(mockQr.manager.findOne).toHaveBeenNthCalledWith(1, Party, {
        where: {
          documentType: DocumentTypeParty.CC,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.ACTIVE,
        },
      });
      expect(mockQr.manager.findOne).toHaveBeenNthCalledWith(2, Party, {
        where: {
          documentType: DocumentTypeParty.CC,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.INACTIVE,
        },
      });
      expect(mockQr.manager.findOne).toHaveBeenNthCalledWith(3, Party, {
        where: {
          documentType: DocumentTypeParty.CC,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.MERGED,
        },
      });
      expect(mockQr.manager.findOne).toHaveBeenNthCalledWith(4, Party, {
        where: {
          id: 'party-uuid-canonical',
          deletedAt: IsNull(),
          status: PartyStatus.ACTIVE,
        },
      });
      expect(result?.id).toBe('party-uuid-canonical');
    });

    it('retorna null si el destino de la fusión está eliminado o también está MERGED', async () => {
      const merged = buildParty({
        id: 'party-uuid-merged',
        status: PartyStatus.MERGED,
        mergedIntoPartyId: 'party-uuid-invalid-target',
      });
      mockQr.manager.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(merged)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      const result = await adapter.findByDocument(DocumentTypeParty.CC, '987654321');

      expect(result).toBeNull();
      expect(mockQr.manager.findOne).toHaveBeenCalledTimes(5);
      expect(mockQr.manager.findOne).toHaveBeenNthCalledWith(4, Party, {
        where: {
          id: 'party-uuid-invalid-target',
          deletedAt: IsNull(),
          status: PartyStatus.ACTIVE,
        },
      });
      expect(mockQr.manager.findOne).toHaveBeenNthCalledWith(5, Party, {
        where: {
          id: 'party-uuid-invalid-target',
          deletedAt: IsNull(),
          status: PartyStatus.INACTIVE,
        },
      });
    });
  });

  // ---------------------------------------------------------------------------
  describe('searchByRole', () => {
    function buildParty(overrides: Partial<Party> = {}): Party {
      return Object.assign(new Party(), {
        id: 'party-uuid-search-001',
        partyType: 'JURIDICAL',
        documentType: DocumentTypeParty.NIT,
        documentNumber: encryptDocument('NIT-FICT-900'),
        displayName: 'Macrotics SAS',
        legalName: 'Macrotics S.A.S.',
        status: 'ACTIVE',
        verificationDigit: null,
        birthDate: null,
        incorporationDate: null,
        notes: null,
        address: null,
        latitude: null,
        longitude: null,
        city: null,
        department: null,
        mergedIntoPartyId: null,
        createdAt: new Date('2025-01-01'),
        updatedAt: new Date('2025-01-01'),
        deletedAt: null,
        contacts: [],
        roles: [],
        ...overrides,
      });
    }

    it('ordena por displayName (propiedad TypeORM) y no por display_name SQL', async () => {
      const orderBy = jest.fn().mockReturnThis();
      const addOrderBy = jest.fn().mockReturnThis();
      const skip = jest.fn().mockReturnThis();
      const take = jest.fn().mockReturnThis();
      const getManyAndCount = jest.fn().mockResolvedValue([[buildParty()], 1]);
      const andWhere = jest.fn().mockReturnThis();
      const qb = {
        where: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        andWhere,
        orderBy,
        addOrderBy,
        skip,
        take,
        getManyAndCount,
      };

      mockQr.manager.createQueryBuilder = jest.fn().mockReturnValue(qb);

      const result = await adapter.searchByRole(PartyRoleType.SUPPLIER, {
        search: 'macro',
        page: 1,
        limit: 20,
      });

      expect(mockQr.manager.createQueryBuilder).toHaveBeenCalledWith(Party, 'p');
      expect(qb.innerJoin).toHaveBeenCalledWith(
        PartyRole,
        'pr',
        'pr.party_id = p.id AND pr.role = :role AND pr.status = :status',
        { role: PartyRoleType.SUPPLIER, status: PartyRoleStatus.ACTIVE },
      );
      expect(andWhere).toHaveBeenCalledWith('p.display_name ILIKE :search', {
        search: '%macro%',
      });
      // Regresión: orderBy con snake_case dispara TypeError databaseName en TypeORM 0.3
      expect(orderBy).toHaveBeenCalledWith('p.displayName', 'ASC');
      expect(orderBy).not.toHaveBeenCalledWith('p.display_name', 'ASC');
      expect(addOrderBy).toHaveBeenCalledWith('p.id', 'ASC');
      expect(result.total).toBe(1);
      expect(result.data[0]!.displayName).toBe('Macrotics SAS');
      expect(result.page).toBe(1);
      expect(result.limit).toBe(20);
    });

    it('omite filtro ILIKE cuando search esta vacio tras trim', async () => {
      const orderBy = jest.fn().mockReturnThis();
      const qb = {
        where: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy,
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      mockQr.manager.createQueryBuilder = jest.fn().mockReturnValue(qb);

      await adapter.searchByRole(PartyRoleType.SUPPLIER, { search: '   ', page: 1 });

      expect(qb.andWhere).not.toHaveBeenCalled();
      expect(orderBy).toHaveBeenCalledWith('p.displayName', 'ASC');
    });
  });

  // ---------------------------------------------------------------------------
  describe('listRoles', () => {
    it('retorna lista de snapshots de roles del party', async () => {
      const roles = [
        Object.assign(new PartyRole(), {
          id: 'role-uuid-001',
          partyId: 'party-uuid-001',
          role: 'CUSTOMER',
          status: 'ACTIVE',
          validFrom: new Date('2025-01-01'),
          validTo: null,
          createdAt: new Date('2025-01-01'),
          updatedAt: new Date('2025-01-01'),
        }),
        Object.assign(new PartyRole(), {
          id: 'role-uuid-002',
          partyId: 'party-uuid-001',
          role: 'SUPPLIER',
          status: 'INACTIVE',
          validFrom: new Date('2024-01-01'),
          validTo: new Date('2025-01-01'),
          createdAt: new Date('2024-01-01'),
          updatedAt: new Date('2025-01-01'),
        }),
      ];
      mockQr.manager.find.mockResolvedValue(roles);

      const result = await adapter.listRoles('party-uuid-001');

      expect(mockQr.manager.find).toHaveBeenCalledWith(PartyRole, {
        where: { partyId: 'party-uuid-001' },
      });
      expect(result).toHaveLength(2);
      expect(result[0]!.role).toBe('CUSTOMER');
      expect(result[0]!.status).toBe('ACTIVE');
      expect(result[1]!.validTo).toBeInstanceOf(Date);
    });

    it('retorna lista vacía cuando el party no tiene roles', async () => {
      mockQr.manager.find.mockResolvedValue([]);

      const result = await adapter.listRoles('party-uuid-001');

      expect(result).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  describe('getByIds', () => {
    it('retorna lista de snapshots para los ids dados', async () => {
      const parties = [
        Object.assign(new Party(), {
          id: 'party-uuid-001',
          partyType: 'NATURAL',
          documentType: DocumentTypeParty.CC,
          documentNumber: encryptDocument('DOC-FICT-001'),
          displayName: 'Nombre Ficticio',
          legalName: null,
          status: 'ACTIVE',
          contacts: [],
          roles: [],
        }),
        Object.assign(new Party(), {
          id: 'party-uuid-002',
          partyType: 'JURIDICAL',
          documentType: DocumentTypeParty.NIT,
          documentNumber: encryptDocument('NIT-FICT-001'),
          displayName: 'Empresa Ficticia',
          legalName: 'Empresa Ficticia SAS',
          status: 'ACTIVE',
          contacts: [],
          roles: [],
        }),
      ];
      mockQr.manager.find.mockResolvedValue(parties);

      const result = await adapter.getByIds(['party-uuid-001', 'party-uuid-002']);

      expect(mockQr.manager.find).toHaveBeenCalledWith(
        Party,
        expect.objectContaining({ where: expect.anything() }),
      );
      expect(result).toHaveLength(2);
      expect(result[0]!.id).toBe('party-uuid-001');
      expect(result[1]!.id).toBe('party-uuid-002');
    });

    it('retorna lista vacía sin llamar a la BD cuando ids esta vacio', async () => {
      const result = await adapter.getByIds([]);

      expect(mockQr.manager.find).not.toHaveBeenCalled();
      expect(result).toEqual([]);
    });
  });

  // ---------------------------------------------------------------------------
  describe('listContactsForIds', () => {
    it('agrupa contactos por partyId en un Map', async () => {
      const contacts = [
        Object.assign(new PartyContact(), {
          id: 'contact-uuid-001',
          partyId: 'party-uuid-001',
          type: 'EMAIL',
          value: 'noreply@example.invalid',
          isPrimary: true,
          metadata: null,
        }),
        Object.assign(new PartyContact(), {
          id: 'contact-uuid-002',
          partyId: 'party-uuid-002',
          type: 'PHONE',
          value: '3000000000',
          isPrimary: true,
          metadata: null,
        }),
        Object.assign(new PartyContact(), {
          id: 'contact-uuid-003',
          partyId: 'party-uuid-001',
          type: 'PHONE',
          value: '3100000000',
          isPrimary: false,
          metadata: null,
        }),
      ];
      mockQr.manager.find.mockResolvedValue(contacts);

      const result = await adapter.listContactsForIds(['party-uuid-001', 'party-uuid-002']);

      expect(result).toBeInstanceOf(Map);
      expect(result.get('party-uuid-001')).toHaveLength(2);
      expect(result.get('party-uuid-002')).toHaveLength(1);
      expect(result.get('party-uuid-002')![0]!.type).toBe('PHONE');
    });

    it('retorna Map vacio sin llamar a la BD cuando partyIds esta vacio', async () => {
      const result = await adapter.listContactsForIds([]);

      expect(mockQr.manager.find).not.toHaveBeenCalled();
      expect(result.size).toBe(0);
    });

    it('no inserta clave en el Map cuando el party no tiene contactos', async () => {
      mockQr.manager.find.mockResolvedValue([]);

      const result = await adapter.listContactsForIds(['party-uuid-001']);

      expect(result.has('party-uuid-001')).toBe(false);
      expect(result.size).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  describe('listContacts', () => {
    it('retorna lista de snapshots de contactos del party', async () => {
      const contacts = [
        Object.assign(new PartyContact(), {
          id: 'contact-uuid-001',
          partyId: 'party-uuid-001',
          type: 'EMAIL',
          value: 'noreply@example.invalid',
          isPrimary: true,
          verifiedAt: null,
          metadata: null,
          createdAt: new Date('2025-01-01'),
          updatedAt: new Date('2025-01-01'),
        }),
        Object.assign(new PartyContact(), {
          id: 'contact-uuid-002',
          partyId: 'party-uuid-001',
          type: 'PHONE',
          value: '3000000000',
          isPrimary: false,
          verifiedAt: null,
          metadata: null,
          createdAt: new Date('2025-01-01'),
          updatedAt: new Date('2025-01-01'),
        }),
      ];
      mockQr.manager.find.mockResolvedValue(contacts);

      const result = await adapter.listContacts('party-uuid-001');

      expect(mockQr.manager.find).toHaveBeenCalledWith(PartyContact, {
        where: { partyId: 'party-uuid-001' },
      });
      expect(result).toHaveLength(2);
      expect(result[0]!.type).toBe('EMAIL');
      expect(result[0]!.isPrimary).toBe(true);
      expect(result[1]!.isPrimary).toBe(false);
    });

    it('retorna lista vacía cuando el party no tiene contactos', async () => {
      mockQr.manager.find.mockResolvedValue([]);

      const result = await adapter.listContacts('party-uuid-001');

      expect(result).toEqual([]);
    });

    it('snapshot de contacto no expone campos internos de la entidad', async () => {
      const contacts = [
        Object.assign(new PartyContact(), {
          id: 'contact-uuid-001',
          partyId: 'party-uuid-001',
          type: 'EMAIL',
          value: 'noreply@example.invalid',
          isPrimary: false,
          verifiedAt: null,
          metadata: null,
          createdAt: new Date('2025-01-01'),
          updatedAt: new Date('2025-01-01'),
        }),
      ];
      mockQr.manager.find.mockResolvedValue(contacts);

      const result = await adapter.listContacts('party-uuid-001');

      // El snapshot solo expone id, type, value, isPrimary — no el partyId ni campos de auditoría
      const keys = Object.keys(result[0]!);
      expect(keys).toEqual(expect.arrayContaining(['id', 'type', 'value', 'isPrimary']));
      expect(keys).not.toContain('partyId');
      expect(keys).not.toContain('createdAt');
    });
  });

  describe('contactos de un titular suprimido o bloqueado', () => {
    it('no se entregan, ni por tercero ni en lote', async () => {
      marks = { 'party-blocked': ['DATOS_BLOQUEADOS'] };
      mockQr.manager.query.mockResolvedValue([{ id: 'party-erased' }]);

      await expect(adapter.listContacts('party-blocked')).resolves.toEqual([]);
      await expect(adapter.listContacts('party-erased')).resolves.toEqual([]);
      await expect(adapter.listContactsForIds(['party-blocked', 'party-erased'])).resolves.toEqual(
        new Map(),
      );
      expect(mockQr.manager.find).not.toHaveBeenCalled();
    });

    it('sin el puerto de marcas no se entrega ninguno', async () => {
      const unwired = new PartyReadAdapter(mockDataSource, configService);

      await expect(unwired.listContacts('party-uuid-001')).resolves.toEqual([]);
      expect(mockQr.manager.find).not.toHaveBeenCalled();
    });
  });
});
