import { ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import {
  PartyType,
  DocumentTypeParty,
  PartyStatus,
  PartyRoleStatus,
  PartyRoleType,
} from '@iwana/shared';
import { PartyService } from './party.service';
import type { PartyListGuard } from './party-titular-access.service';
import { Party } from '../entities/party.entity';
import { PartyRole } from '../entities/party-role.entity';
import { CreatePartyDto } from '../dto/create-party.dto';
import { UpdatePartyDto } from '../dto/update-party.dto';
import { ListPartiesDto } from '../dto/list-parties.dto';
import { encryptAes256Gcm, parseEncryptionKeyHex } from '../../../common/crypto/aes-gcm.util';

const TEST_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_KEY = parseEncryptionKeyHex(TEST_KEY_HEX);

// Mock TenantContext y runInTenantSchema antes de importar el servicio
jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ schemaName: 'tenant_test', tenantId: 'tid-001' }),
  },
  runInTenantSchema: jest.fn(),
}));

import { TenantContext, runInTenantSchema } from '@iwana/db';

/** Guardas de paso: el control del titular se prueba en `PartyTitularAccessService`. */
const noGuard = async () => undefined;
const listPassthrough: PartyListGuard = {
  unmatchable: async () => [],
  serve: async (_qr, parties) =>
    parties.map((party) => Object.assign(party, { privacyRestricted: false as const })),
};

describe('PartyService', () => {
  let service: PartyService;
  let mockDataSource: jest.Mocked<DataSource>;
  let mockQr: any;
  let mockQb: any;
  const configService = {
    getOrThrow: () => TEST_KEY_HEX,
    get: () => undefined,
  } as unknown as ConfigService;

  beforeEach(() => {
    // Mock del QueryBuilder para findAll
    mockQb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    };

    mockQr = {
      manager: {
        findOne: jest.fn(),
        create: jest.fn(),
        save: jest.fn(),
        count: jest.fn(),
        createQueryBuilder: jest.fn().mockReturnValue(mockQb),
      },
      query: jest.fn(),
    };

    (runInTenantSchema as jest.Mock).mockImplementation(
      (_ds: unknown, _schema: string, fn: (qr: typeof mockQr) => Promise<unknown>) => fn(mockQr),
    );

    mockDataSource = {
      createQueryRunner: jest.fn().mockReturnValue(mockQr),
    } as unknown as jest.Mocked<DataSource>;

    service = new PartyService(mockDataSource, configService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  /**
   * Factory para Party — usa datos ficticios, sin PII real.
   */
  function buildParty(overrides: Partial<Party> = {}): Party {
    const documentNumber = overrides.documentNumber ?? '10000001';
    return Object.assign(new Party(), {
      id: 'party-uuid-001',
      partyType: PartyType.NATURAL,
      documentType: DocumentTypeParty.CC,
      verificationDigit: null,
      displayName: 'Nombre Ficticio',
      legalName: null,
      birthDate: null,
      incorporationDate: null,
      status: PartyStatus.ACTIVE,
      mergedIntoPartyId: null,
      mergedIntoParty: null,
      notes: null,
      createdAt: new Date('2025-01-01'),
      updatedAt: new Date('2025-01-01'),
      deletedAt: null,
      contacts: [],
      roles: [],
      ...overrides,
      documentNumber: encryptAes256Gcm(documentNumber, TEST_KEY),
    });
  }

  // ---------------------------------------------------------------------------
  describe('create', () => {
    const validDto: CreatePartyDto = {
      partyType: PartyType.NATURAL,
      documentType: DocumentTypeParty.CC,
      documentNumber: '10000001',
      displayName: 'Nombre Ficticio',
    };

    it('crea party con datos válidos y retorna la entidad', async () => {
      const expected = buildParty();
      mockQr.manager.findOne.mockResolvedValue(null);
      mockQr.manager.create.mockReturnValue(expected);
      mockQr.manager.save.mockResolvedValue(expected);

      const result = await service.create(validDto);

      expect(TenantContext.getOrThrow).toHaveBeenCalled();
      expect(runInTenantSchema).toHaveBeenCalled();
      expect(mockQr.manager.findOne).toHaveBeenCalledWith(
        Party,
        expect.objectContaining({
          where: expect.objectContaining({
            documentType: DocumentTypeParty.CC,
            documentNumberHmac: expect.any(String),
          }),
        }),
      );
      expect(mockQr.manager.create).toHaveBeenCalledWith(
        Party,
        expect.objectContaining({
          partyType: PartyType.NATURAL,
          documentType: DocumentTypeParty.CC,
          status: PartyStatus.ACTIVE,
          documentNumber: expect.any(String),
          documentNumberHmac: expect.any(String),
        }),
      );
      expect(mockQr.manager.save).toHaveBeenCalledWith(Party, expected);
      expect(result.documentNumber).toBe('10000001');
    });

    it('lanza ConflictException si ya existe party activo con mismo documento', async () => {
      const existing = buildParty();
      mockQr.manager.findOne.mockResolvedValue(existing);

      await expect(service.create(validDto)).rejects.toThrow(ConflictException);
      await expect(service.create(validDto)).rejects.toThrow('CC');

      expect(mockQr.manager.create).not.toHaveBeenCalled();
      expect(mockQr.manager.save).not.toHaveBeenCalled();
    });

    it('crea party de tipo ORGANIZATION con NIT y dígito de verificación', async () => {
      const orgDto: CreatePartyDto = {
        partyType: PartyType.ORGANIZATION,
        documentType: DocumentTypeParty.NIT,
        documentNumber: '900000001',
        verificationDigit: '9',
        displayName: 'Empresa Ficticia SAS',
        legalName: 'Empresa Ficticia S.A.S.',
      };

      const expected = buildParty({
        partyType: PartyType.ORGANIZATION,
        documentType: DocumentTypeParty.NIT,
        documentNumber: '900000001',
        verificationDigit: '9',
        displayName: 'Empresa Ficticia SAS',
        legalName: 'Empresa Ficticia S.A.S.',
      });

      mockQr.manager.findOne.mockResolvedValue(null);
      mockQr.manager.create.mockReturnValue(expected);
      mockQr.manager.save.mockResolvedValue(expected);

      const result = await service.create(orgDto);

      expect(mockQr.manager.create).toHaveBeenCalledWith(
        Party,
        expect.objectContaining({
          partyType: PartyType.ORGANIZATION,
          verificationDigit: '9',
          legalName: 'Empresa Ficticia S.A.S.',
        }),
      );
      expect(result.partyType).toBe(PartyType.ORGANIZATION);
    });

    it('crea party con birthDate e incorporationDate (cubre ramas de Date)', async () => {
      const dtoWithDates: CreatePartyDto = {
        partyType: PartyType.NATURAL,
        documentType: DocumentTypeParty.CC,
        documentNumber: '10000099',
        displayName: 'Persona con Fechas',
        birthDate: '2000-01-01T00:00:00.000Z',
        notes: 'Notas de prueba',
      };

      const expected = buildParty({
        documentNumber: '10000099',
        birthDate: new Date('2000-01-01T00:00:00.000Z'),
        notes: 'Notas de prueba',
      });

      mockQr.manager.findOne.mockResolvedValue(null);
      mockQr.manager.create.mockReturnValue(expected);
      mockQr.manager.save.mockResolvedValue(expected);

      const result = await service.create(dtoWithDates);

      expect(mockQr.manager.create).toHaveBeenCalledWith(
        Party,
        expect.objectContaining({ notes: 'Notas de prueba' }),
      );
      expect(result.documentNumber).toBe('10000099');
    });
  });

  // ---------------------------------------------------------------------------
  describe('findAll', () => {
    it('retorna paginado con items y total cuando hay resultados', async () => {
      const parties = [buildParty(), buildParty({ id: 'party-uuid-002' })];
      mockQb.getManyAndCount.mockResolvedValue([parties, 2]);

      const dto: ListPartiesDto = { page: 1, limit: 20 };
      const result = await service.findAll(dto, listPassthrough);

      expect(TenantContext.getOrThrow).toHaveBeenCalled();
      expect(runInTenantSchema).toHaveBeenCalled();
      expect(mockQr.manager.createQueryBuilder).toHaveBeenCalledWith(Party, 'p');
      expect(mockQb.where).toHaveBeenCalledWith('p.deleted_at IS NULL');
      expect(mockQb.skip).toHaveBeenCalledWith(0);
      expect(mockQb.take).toHaveBeenCalledWith(20);
      expect(result.data).toHaveLength(2);
      expect(result.total).toBe(2);
      expect(result.page).toBe(1);
      expect(result.limit).toBe(20);
    });

    it('retorna lista vacía cuando no hay parties', async () => {
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);

      const dto: ListPartiesDto = {};
      const result = await service.findAll(dto, listPassthrough);

      expect(result.data).toEqual([]);
      expect(result.total).toBe(0);
    });

    it('aplica filtro de status cuando se proporciona', async () => {
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);

      const dto: ListPartiesDto = { status: PartyStatus.ACTIVE };
      await service.findAll(dto, listPassthrough);

      expect(mockQb.andWhere).toHaveBeenCalledWith('p.status = :status', {
        status: PartyStatus.ACTIVE,
      });
    });

    it('aplica filtro de documentType cuando se proporciona', async () => {
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);

      const dto: ListPartiesDto = { documentType: DocumentTypeParty.NIT };
      await service.findAll(dto, listPassthrough);

      expect(mockQb.andWhere).toHaveBeenCalledWith('p.document_type = :docType', {
        docType: DocumentTypeParty.NIT,
      });
    });

    it('aplica filtro de búsqueda por displayName cuando se proporciona', async () => {
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);

      const dto: ListPartiesDto = { search: 'ficticio' };
      await service.findAll(dto, listPassthrough);

      expect(mockQb.andWhere).toHaveBeenCalledWith('p.display_name ILIKE :search', {
        search: '%ficticio%',
      });
    });

    it('aplica innerJoin de party_role cuando se filtra por rol', async () => {
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);

      const dto: ListPartiesDto = { role: PartyRoleType.CUSTOMER };
      await service.findAll(dto, listPassthrough);

      expect(mockQb.innerJoin).toHaveBeenCalledWith(
        'party_role',
        'pr',
        expect.stringContaining('party_id'),
        expect.objectContaining({ role: PartyRoleType.CUSTOMER }),
      );
    });

    it('calcula skip correctamente para página 2', async () => {
      mockQb.getManyAndCount.mockResolvedValue([[], 0]);

      const dto: ListPartiesDto = { page: 2, limit: 10 };
      await service.findAll(dto, listPassthrough);

      expect(mockQb.skip).toHaveBeenCalledWith(10);
      expect(mockQb.take).toHaveBeenCalledWith(10);
    });
  });

  // ---------------------------------------------------------------------------
  describe('findOne', () => {
    it('retorna party cuando existe', async () => {
      const party = buildParty({ contacts: [], roles: [] });
      mockQr.manager.findOne.mockResolvedValue(party);

      const result = await service.findOneWithin(mockQr.manager, 'party-uuid-001');

      expect(mockQr.manager.findOne).toHaveBeenCalledWith(Party, {
        where: { id: 'party-uuid-001', deletedAt: IsNull() },
        relations: ['contacts', 'roles'],
      });
      expect(result.documentNumber).toBe('10000001');
    });

    it('lanza NotFoundException cuando no existe el party', async () => {
      mockQr.manager.findOne.mockResolvedValue(null);

      await expect(service.findOneWithin(mockQr.manager, 'nonexistent-id')).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.findOneWithin(mockQr.manager, 'nonexistent-id')).rejects.toThrow(
        'nonexistent-id',
      );
    });
  });

  // ---------------------------------------------------------------------------
  describe('update', () => {
    const updateDto: UpdatePartyDto = { displayName: 'Nombre Actualizado' };

    it('actualiza party existente sin roles activos', async () => {
      const party = buildParty();
      const updated = buildParty({ displayName: 'Nombre Actualizado' });

      mockQr.manager.findOne.mockResolvedValue(party);
      mockQr.manager.count.mockResolvedValue(0);
      mockQr.manager.save.mockResolvedValue(updated);

      const result = await service.update('party-uuid-001', updateDto, noGuard);

      expect(TenantContext.getOrThrow).toHaveBeenCalled();
      expect(mockQr.manager.findOne).toHaveBeenCalledWith(Party, {
        where: { id: 'party-uuid-001', deletedAt: IsNull() },
      });
      expect(mockQr.manager.save).toHaveBeenCalledWith(Party, expect.any(Object));
      expect(result.displayName).toBe('Nombre Actualizado');
      expect(result.documentNumber).toBe('10000001');
    });

    it('lanza NotFoundException si el party no existe', async () => {
      mockQr.manager.findOne.mockResolvedValue(null);

      await expect(service.update('nonexistent-id', updateDto, noGuard)).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.update('nonexistent-id', updateDto, noGuard)).rejects.toThrow(
        'nonexistent-id',
      );

      expect(mockQr.manager.save).not.toHaveBeenCalled();
    });

    it('lanza ForbiddenException al cambiar documento con roles activos', async () => {
      const party = buildParty();
      mockQr.manager.findOne.mockResolvedValue(party);
      mockQr.manager.count.mockResolvedValue(1); // Tiene roles activos

      const dtoWithDocument: UpdatePartyDto = { documentNumber: '20000002' };

      await expect(service.update('party-uuid-001', dtoWithDocument, noGuard)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.update('party-uuid-001', dtoWithDocument, noGuard)).rejects.toThrow(
        'documento',
      );

      expect(mockQr.manager.save).not.toHaveBeenCalled();
    });

    it('permite actualizar displayName aunque haya roles activos', async () => {
      const party = buildParty();
      mockQr.manager.findOne.mockResolvedValue(party);
      mockQr.manager.count.mockResolvedValue(2); // Tiene roles activos
      mockQr.manager.save.mockResolvedValue(party);

      // Solo actualiza displayName, no documento
      const result = await service.update(
        'party-uuid-001',
        { displayName: 'Nuevo Nombre' },
        noGuard,
      );

      expect(mockQr.manager.save).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('verifica count de roles con el parámetro correcto', async () => {
      const party = buildParty();
      mockQr.manager.findOne.mockResolvedValue(party);
      mockQr.manager.count.mockResolvedValue(0);
      mockQr.manager.save.mockResolvedValue(party);

      await service.update('party-uuid-001', updateDto, noGuard);

      expect(mockQr.manager.count).toHaveBeenCalledWith(
        PartyRole,
        expect.objectContaining({
          where: { partyId: 'party-uuid-001', status: PartyRoleStatus.ACTIVE },
        }),
      );
    });

    it('actualiza birthDate, incorporationDate, legalName, notes y verificationDigit', async () => {
      const party = buildParty();
      mockQr.manager.findOne.mockResolvedValue(party);
      mockQr.manager.count.mockResolvedValue(0);
      mockQr.manager.save.mockResolvedValue(party);

      // Cubre ramas: birthDate !== undefined (true) + ternario truthy,
      // incorporationDate !== undefined (true) + ternario truthy
      const dtoFull: UpdatePartyDto = {
        birthDate: '2000-06-15T00:00:00.000Z',
        incorporationDate: '2010-03-01T00:00:00.000Z',
        legalName: 'Razón Social Ficticia',
        notes: 'Notas actualizadas',
        verificationDigit: '5',
      };

      await service.update('party-uuid-001', dtoFull, noGuard);

      expect(mockQr.manager.save).toHaveBeenCalledWith(Party, expect.any(Object));
      expect(party.legalName).toBe('Razón Social Ficticia');
      expect(party.notes).toBe('Notas actualizadas');
      expect(party.verificationDigit).toBe('5');
    });

    it('actualiza documento cuando no hay roles activos', async () => {
      const party = buildParty();
      mockQr.manager.findOne.mockResolvedValue(party);
      mockQr.manager.count.mockResolvedValue(0);
      mockQr.manager.save.mockResolvedValue(party);

      const dtoDoc: UpdatePartyDto = {
        documentType: DocumentTypeParty.CE,
        documentNumber: '20000099',
      };

      await service.update('party-uuid-001', dtoDoc, noGuard);

      expect(mockQr.manager.save).toHaveBeenCalled();
      expect(party.documentType).toBe(DocumentTypeParty.CE);
      expect(party.documentNumber).not.toBe('20000099');
      expect(party.documentNumberHmac).toEqual(expect.any(String));
    });
  });

  // ---------------------------------------------------------------------------
  describe('softDelete', () => {
    it('soft-delete exitoso: marca deletedAt e inactiva el party', async () => {
      const party = buildParty();
      mockQr.manager.findOne.mockResolvedValue(party);
      mockQr.manager.save.mockResolvedValue(undefined);

      await service.softDelete('party-uuid-001', noGuard);

      expect(TenantContext.getOrThrow).toHaveBeenCalled();
      expect(mockQr.manager.findOne).toHaveBeenCalledWith(Party, {
        where: { id: 'party-uuid-001', deletedAt: IsNull() },
      });
      expect(party.status).toBe(PartyStatus.INACTIVE);
      expect(party.deletedAt).toBeInstanceOf(Date);
      expect(mockQr.manager.save).toHaveBeenCalledWith(Party, party);
    });

    it('lanza NotFoundException si el party no existe', async () => {
      mockQr.manager.findOne.mockResolvedValue(null);

      await expect(service.softDelete('nonexistent-id', noGuard)).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.softDelete('nonexistent-id', noGuard)).rejects.toThrow('nonexistent-id');

      expect(mockQr.manager.save).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // D2 — Guardia PII: verificar que documentNumber no aparece en logs
  // ---------------------------------------------------------------------------
  describe('PII — documentNumber no aparece en logs', () => {
    it('logger.warn de conflicto NO incluye documentNumber', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      mockQr.manager.findOne.mockResolvedValueOnce({ id: 'existing-party' }); // Simula duplicado

      const dto: CreatePartyDto = {
        partyType: 'NATURAL' as any,
        documentType: DocumentTypeParty.CC,
        documentNumber: '987654321098',
        displayName: 'Nombre Ficticio',
      };

      await expect(service.create(dto)).rejects.toThrow(ConflictException);

      // El warn no debe filtrar el valor del documento
      const warnCalls = warnSpy.mock.calls.map((args) => args.join(' '));
      for (const call of warnCalls) {
        expect(call).not.toContain('987654321098');
      }

      warnSpy.mockRestore();
    });

    it('logger.log de creación exitosa NO incluye documentNumber', async () => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

      const newParty = buildParty({ id: 'party-nuevo', documentNumber: '987654321098' });
      mockQr.manager.findOne.mockResolvedValueOnce(null); // Sin duplicado
      mockQr.manager.create.mockReturnValue(newParty);
      mockQr.manager.save.mockResolvedValue(newParty);

      const dto: CreatePartyDto = {
        partyType: 'NATURAL' as any,
        documentType: DocumentTypeParty.CC,
        documentNumber: '987654321098',
        displayName: 'Nombre Ficticio',
      };

      await service.create(dto);

      const logCalls = logSpy.mock.calls.map((args) => args.join(' '));
      for (const call of logCalls) {
        expect(call).not.toContain('987654321098');
      }

      logSpy.mockRestore();
    });
  });

  it('findOne, findAll, create y update no entregan la huella del documento', async () => {
    const stored = buildParty({ documentNumberHmac: 'huella-sintetica', contacts: [], roles: [] });
    mockQr.manager.findOne.mockResolvedValue(stored);
    mockQr.manager.count.mockResolvedValue(0);
    mockQb.getManyAndCount.mockResolvedValue([[stored], 1]);

    const found = await service.findOneWithin(mockQr.manager, 'party-uuid-001');
    const listed = await service.findAll({} as ListPartiesDto, listPassthrough);
    const updated = await service.update('party-uuid-001', { displayName: 'Otro nombre' }, noGuard);
    // Alta: sin duplicado previo y con la entidad que devuelve el manager.
    mockQr.manager.findOne.mockResolvedValue(null);
    mockQr.manager.create.mockReturnValue(buildParty({ documentNumberHmac: 'huella-sintetica' }));
    const created = await service.create({
      partyType: PartyType.NATURAL,
      documentType: DocumentTypeParty.CC,
      documentNumber: '10000001',
      displayName: 'Nombre Ficticio',
    });

    for (const view of [found, listed.data[0], updated, created]) {
      expect(view).toBeDefined();
      expect(view).not.toHaveProperty('documentNumberHmac');
    }
    // La fila no se toca: solo cambia la copia que sale.
    expect(stored.documentNumberHmac).toBe('huella-sintetica');
  });
});
