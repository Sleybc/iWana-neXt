import { Logger } from '@nestjs/common';
import { EntityManager, IsNull } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import {
  DocumentTypeParty,
  PartyContactType,
  PartyRoleStatus,
  PartyRoleType,
  PartyStatus,
  PartyType,
} from '@iwana/shared';
import { Party } from '../entities/party.entity';
import { PartyContact } from '../entities/party-contact.entity';
import { PartyRole } from '../entities/party-role.entity';
import { PartyWriteAdapter } from './party-write.adapter';
import { EnsurePartyInput, PartyWriteContext } from '../ports/party-write.port';

describe('PartyWriteAdapter', () => {
  let adapter: PartyWriteAdapter;
  let mockManager: {
    findOne: jest.Mock;
    find: jest.Mock;
    query: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let ctx: PartyWriteContext;
  const configService = {
    getOrThrow: () => '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    get: () => undefined,
  } as unknown as ConfigService;

  const baseInput: EnsurePartyInput = {
    partyType: PartyType.ORGANIZATION,
    documentType: DocumentTypeParty.NIT,
    documentNumber: '9000000001',
    displayName: 'Empresa Ficticia SAS',
    legalName: 'Empresa Ficticia S.A.S.',
  };

  let marks: Record<string, string[]>;

  beforeEach(() => {
    marks = {};
    mockManager = {
      findOne: jest.fn(),
      find: jest.fn(async () => []),
      query: jest.fn(async () => []),
      create: jest.fn((_entity, data) => ({ id: `gen-${_entity.name}-${Date.now()}`, ...data })),
      save: jest.fn(async (_entity, data) => data),
    };

    ctx = { manager: mockManager as unknown as EntityManager, actorUserId: 'user-uuid-001' };
    adapter = new PartyWriteAdapter(configService, {
      activeMarks: async () => marks,
    } as never);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  /** Factory de Party existente — sin PII real */
  function buildExistingParty(overrides: Partial<Party> = {}): Party {
    return Object.assign(new Party(), {
      id: 'party-uuid-existing',
      partyType: PartyType.ORGANIZATION,
      documentType: DocumentTypeParty.NIT,
      documentNumber: '9000000001',
      displayName: 'Empresa Ficticia SAS',
      legalName: 'Empresa Ficticia S.A.S.',
      status: PartyStatus.ACTIVE,
      deletedAt: null,
      ...overrides,
    });
  }

  /** Factory de PartyRole existente */
  function buildExistingRole(overrides: Partial<PartyRole> = {}): PartyRole {
    return Object.assign(new PartyRole(), {
      id: 'role-uuid-existing',
      partyId: 'party-uuid-existing',
      role: PartyRoleType.SUPPLIER,
      status: PartyRoleStatus.ACTIVE,
      validFrom: new Date('2025-01-01'),
      validTo: null,
      createdBy: null,
      ...overrides,
    });
  }

  // ---------------------------------------------------------------------------
  describe('ensurePartyWithRole — crea Party nuevo + rol SUPPLIER', () => {
    it('crea party y rol cuando no existen', async () => {
      mockManager.findOne
        .mockResolvedValueOnce(null) // party no existe
        .mockResolvedValueOnce(null); // rol no existe

      mockManager.create.mockImplementation((_entity, data) => {
        if (_entity === Party) {
          return { id: 'party-uuid-new', ...data };
        }
        if (_entity === PartyRole) {
          return { id: 'role-uuid-new', ...data };
        }
        return data;
      });

      const result = await adapter.ensurePartyWithRole(baseInput, PartyRoleType.SUPPLIER, ctx);

      expect(mockManager.findOne).toHaveBeenNthCalledWith(1, Party, {
        where: {
          documentType: DocumentTypeParty.NIT,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.ACTIVE,
        },
        lock: { mode: 'for_no_key_update' },
      });
      expect(mockManager.findOne).toHaveBeenNthCalledWith(2, Party, {
        where: {
          documentType: DocumentTypeParty.NIT,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.INACTIVE,
        },
        lock: { mode: 'for_no_key_update' },
      });
      expect(mockManager.create).toHaveBeenCalledWith(
        Party,
        expect.objectContaining({
          partyType: PartyType.ORGANIZATION,
          documentType: DocumentTypeParty.NIT,
          displayName: 'Empresa Ficticia SAS',
          status: PartyStatus.ACTIVE,
          documentNumber: expect.stringMatching(/^[0-9a-f]+:[0-9a-f]+:[0-9a-f]*$/u),
          documentNumberHmac: expect.any(String),
        }),
      );
      expect(mockManager.create).toHaveBeenCalledWith(
        PartyRole,
        expect.objectContaining({
          partyId: 'party-uuid-new',
          role: PartyRoleType.SUPPLIER,
          status: PartyRoleStatus.ACTIVE,
          createdBy: 'user-uuid-001',
        }),
      );
      expect(result).toMatchObject({
        partyId: 'party-uuid-new',
        partyRoleId: 'role-uuid-new',
        partyCreated: true,
        roleAdded: true,
      });
      // A1: la identidad se compone dentro de la transaccion del alta.
      expect(result.identity).toMatchObject({
        partyId: 'party-uuid-new',
        displayName: 'Empresa Ficticia SAS',
        documentType: DocumentTypeParty.NIT,
        partyType: PartyType.ORGANIZATION,
      });
    });

    it('crea contactos opcionales al dar de alta un party nuevo', async () => {
      mockManager.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);

      mockManager.create.mockImplementation((_entity, data) => {
        if (_entity === Party) return { id: 'party-uuid-new', ...data };
        if (_entity === PartyContact) return { id: 'contact-uuid-001', ...data };
        if (_entity === PartyRole) return { id: 'role-uuid-new', ...data };
        return data;
      });

      const inputWithContacts: EnsurePartyInput = {
        ...baseInput,
        contacts: [
          {
            type: PartyContactType.EMAIL,
            value: 'noreply@example.invalid',
            isPrimary: true,
          },
        ],
      };

      await adapter.ensurePartyWithRole(inputWithContacts, PartyRoleType.SUPPLIER, ctx);

      expect(mockManager.create).toHaveBeenCalledWith(
        PartyContact,
        expect.objectContaining({
          partyId: 'party-uuid-new',
          type: PartyContactType.EMAIL,
          value: null,
          valueEncrypted: expect.stringMatching(/^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/u),
          valueHmac: expect.any(String),
          isPrimary: true,
        }),
      );
      expect(mockManager.save).toHaveBeenCalledWith(PartyContact, expect.any(Object));
    });
  });

  // ---------------------------------------------------------------------------
  describe('ensurePartyWithRole — reutiliza Party existente', () => {
    it('reutiliza party por documento sin crear uno nuevo', async () => {
      const existingParty = buildExistingParty();
      mockManager.findOne.mockResolvedValueOnce(existingParty).mockResolvedValueOnce(null);

      mockManager.create.mockImplementation((_entity, data) => {
        if (_entity === PartyRole) return { id: 'role-uuid-new', ...data };
        return data;
      });

      const result = await adapter.ensurePartyWithRole(baseInput, PartyRoleType.SUPPLIER, ctx);

      expect(mockManager.create).not.toHaveBeenCalledWith(Party, expect.anything());
      expect(result.partyId).toBe('party-uuid-existing');
      expect(result.partyCreated).toBe(false);
      expect(result.roleAdded).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  describe('ensurePartyWithRole — agrega rol si falta', () => {
    it('asigna rol SUPPLIER cuando el party existe pero no tiene ese rol', async () => {
      const existingParty = buildExistingParty();
      mockManager.findOne.mockResolvedValueOnce(existingParty).mockResolvedValueOnce(null);

      mockManager.create.mockImplementation((_entity, data) => {
        if (_entity === PartyRole) return { id: 'role-uuid-new', ...data };
        return data;
      });

      const result = await adapter.ensurePartyWithRole(baseInput, PartyRoleType.SUPPLIER, ctx);

      expect(mockManager.save).toHaveBeenCalledWith(
        PartyRole,
        expect.objectContaining({
          partyId: 'party-uuid-existing',
          role: PartyRoleType.SUPPLIER,
          status: PartyRoleStatus.ACTIVE,
        }),
      );
      expect(result.roleAdded).toBe(true);
      expect(result.partyRoleId).toBe('role-uuid-new');
    });
  });

  // ---------------------------------------------------------------------------
  describe('ensurePartyWithRole — idempotente si rol ya ACTIVE', () => {
    it('no modifica el rol cuando ya está activo', async () => {
      const existingParty = buildExistingParty();
      const activeRole = buildExistingRole({ status: PartyRoleStatus.ACTIVE });

      mockManager.findOne.mockResolvedValueOnce(existingParty).mockResolvedValueOnce(activeRole);

      const result = await adapter.ensurePartyWithRole(baseInput, PartyRoleType.SUPPLIER, ctx);

      expect(mockManager.save).not.toHaveBeenCalledWith(PartyRole, expect.anything());
      expect(result).toMatchObject({
        partyId: 'party-uuid-existing',
        partyRoleId: 'role-uuid-existing',
        partyCreated: false,
        roleAdded: false,
      });
    });
  });

  // ---------------------------------------------------------------------------
  describe('ensurePartyWithRole — reactiva rol INACTIVE', () => {
    it('reactiva rol inactivo y marca roleAdded=true', async () => {
      const existingParty = buildExistingParty();
      const inactiveRole = buildExistingRole({
        status: PartyRoleStatus.INACTIVE,
        validTo: new Date('2025-06-01'),
      });

      mockManager.findOne.mockResolvedValueOnce(existingParty).mockResolvedValueOnce(inactiveRole);

      const result = await adapter.ensurePartyWithRole(baseInput, PartyRoleType.SUPPLIER, ctx);

      expect(mockManager.save).toHaveBeenCalledWith(
        PartyRole,
        expect.objectContaining({
          id: 'role-uuid-existing',
          status: PartyRoleStatus.ACTIVE,
          validTo: null,
        }),
      );
      expect(result.roleAdded).toBe(true);
      expect(result.partyRoleId).toBe('role-uuid-existing');
    });
  });

  // ---------------------------------------------------------------------------
  describe('ensurePartyWithRole — rollback en transacción del llamante', () => {
    it('propaga el error si falla después de crear el party — sin residuo en transacción', async () => {
      const savedEntities: unknown[] = [];
      let saveCallCount = 0;

      mockManager.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);

      mockManager.create.mockImplementation((_entity, data) => {
        if (_entity === Party) return { id: 'party-uuid-tx', ...data };
        if (_entity === PartyRole) return { id: 'role-uuid-tx', ...data };
        return data;
      });

      mockManager.save.mockImplementation(async (_entity, data) => {
        saveCallCount += 1;
        if (saveCallCount === 2) {
          // Simula fallo al persistir el rol — la transacción del llamante debe revertir
          throw new Error('Simulated DB constraint failure');
        }
        savedEntities.push(data);
        return data;
      });

      await expect(
        adapter.ensurePartyWithRole(baseInput, PartyRoleType.SUPPLIER, ctx),
      ).rejects.toThrow('Simulated DB constraint failure');

      // El party se intentó guardar pero el error impide commit — el llamante hace rollback
      expect(savedEntities).toHaveLength(1);
      expect(savedEntities[0]).toEqual(expect.objectContaining({ id: 'party-uuid-tx' }));
    });
  });

  // ---------------------------------------------------------------------------
  // El adapter NO delega en PartyService (que abre su propia transacción/schema y rompería
  // la atomicidad del alta). Resuelve por HMAC dentro del EntityManager de la transacción.
  describe('ensurePartyWithRole — unicidad y normalizacion de documento (M1)', () => {
    it('busca por HMAC excluyendo fusionados y soft-deleted antes de crear', async () => {
      mockManager.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      mockManager.create.mockImplementation((_entity, data) => {
        if (_entity === Party) return { id: 'party-uuid-new', ...data };
        if (_entity === PartyRole) return { id: 'role-uuid-new', ...data };
        return data;
      });

      await adapter.ensurePartyWithRole(baseInput, PartyRoleType.SUPPLIER, ctx);

      expect(mockManager.findOne).toHaveBeenNthCalledWith(1, Party, {
        where: {
          documentType: DocumentTypeParty.NIT,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.ACTIVE,
        },
        lock: { mode: 'for_no_key_update' },
      });
      expect(mockManager.findOne).toHaveBeenNthCalledWith(2, Party, {
        where: {
          documentType: DocumentTypeParty.NIT,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.INACTIVE,
        },
        lock: { mode: 'for_no_key_update' },
      });
    });

    it('reutiliza una Party INACTIVE no eliminada, siguiendo el filtro de PartyService', async () => {
      const inactiveParty = buildExistingParty({ status: PartyStatus.INACTIVE });
      mockManager.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(inactiveParty)
        .mockResolvedValueOnce(null);

      const result = await adapter.ensurePartyWithRole(baseInput, PartyRoleType.SUPPLIER, ctx);

      expect(result.partyId).toBe(inactiveParty.id);
      expect(result.partyCreated).toBe(false);
      expect(mockManager.create).not.toHaveBeenCalledWith(Party, expect.anything());
      expect(mockManager.findOne).toHaveBeenNthCalledWith(2, Party, {
        where: {
          documentType: DocumentTypeParty.NIT,
          documentNumberHmac: expect.any(String),
          deletedAt: IsNull(),
          status: PartyStatus.INACTIVE,
        },
        lock: { mode: 'for_no_key_update' },
      });
    });

    it('reutiliza el Party existente por documento y no crea un duplicado', async () => {
      const existingParty = buildExistingParty();
      mockManager.findOne.mockResolvedValueOnce(existingParty).mockResolvedValueOnce(null);
      mockManager.create.mockImplementation((_entity, data) => {
        if (_entity === PartyRole) return { id: 'role-uuid-new', ...data };
        return data;
      });

      const result = await adapter.ensurePartyWithRole(baseInput, PartyRoleType.SUPPLIER, ctx);

      expect(mockManager.create).not.toHaveBeenCalledWith(Party, expect.anything());
      expect(mockManager.save).not.toHaveBeenCalledWith(Party, expect.anything());
      expect(result.partyCreated).toBe(false);
      expect(result.partyId).toBe('party-uuid-existing');
    });
  });

  // ---------------------------------------------------------------------------
  describe('ensurePartyWithRole — multi-tenant via manager del llamante', () => {
    it('opera solo sobre ctx.manager sin invocar runInTenantSchema', async () => {
      jest.mock('@iwana/db', () => ({
        TenantContext: { getOrThrow: jest.fn() },
        runInTenantSchema: jest.fn(),
      }));

      const tenantManager = {
        query: jest.fn().mockResolvedValue(undefined),
        findOne: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null),
        find: jest.fn(async () => []),
        create: jest.fn((_entity, data) => {
          if (_entity === Party) return { id: 'party-tenant-a', ...data };
          if (_entity === PartyRole) return { id: 'role-tenant-a', ...data };
          return data;
        }),
        save: jest.fn(async (_entity, data) => data),
        // El manager ya está vinculado al schema del tenant por el llamante
        connection: { options: { schema: 'tenant_a' } },
      };

      const tenantCtx: PartyWriteContext = {
        manager: tenantManager as unknown as EntityManager,
      };

      const result = await adapter.ensurePartyWithRole(
        baseInput,
        PartyRoleType.SUPPLIER,
        tenantCtx,
      );

      expect(tenantManager.findOne).toHaveBeenCalled();
      expect(tenantManager.save).toHaveBeenCalled();
      expect(result.partyId).toBe('party-tenant-a');
      // No hay dependencia de DataSource ni TenantContext en el adapter
      expect(adapter).not.toHaveProperty('dataSource');
    });
  });

  describe('addContactsIfAbsent — metadata del contacto (spec ola C D-C2)', () => {
    it('guarda la metadata recibida y null cuando no se envía', async () => {
      mockManager.query.mockResolvedValue([]);
      const created = await adapter.addContactsIfAbsent(
        'party-uuid-existing',
        [
          {
            type: PartyContactType.EMAIL,
            value: 'facturas@ejemplo.test',
            metadata: { avisosFacturacion: true },
          },
          { type: PartyContactType.PHONE, value: '3000000000' },
        ],
        ctx,
      );
      expect(created).toHaveLength(2);
      const rows = mockManager.create.mock.calls
        .filter(([entity]) => entity === PartyContact)
        .map(([, data]) => data as { type: string; metadata: unknown; isPrimary: boolean });
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        type: PartyContactType.EMAIL,
        metadata: { avisosFacturacion: true },
        isPrimary: false,
      });
      expect(rows[1]).toMatchObject({ type: PartyContactType.PHONE, metadata: null });
    });

    it('no crea el contacto que ya existe por HMAC', async () => {
      mockManager.query.mockResolvedValue([{ '?column?': 1 }]);
      const created = await adapter.addContactsIfAbsent(
        'party-uuid-existing',
        [
          {
            type: PartyContactType.EMAIL,
            value: 'a@ejemplo.test',
            metadata: { avisosFacturacion: true },
          },
        ],
        ctx,
      );
      expect(created).toEqual([]);
      expect(mockManager.save).not.toHaveBeenCalled();
    });
  });

  describe('titular suprimido o bloqueado', () => {
    const contacts = [{ type: PartyContactType.PHONE, value: '3000000000' }];

    it('la importación omite sus contactos sin error y avisa solo con el conteo', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      marks = { 'party-uuid-existing': ['DATOS_BLOQUEADOS'] };

      await expect(
        adapter.addContactsIfAbsent('party-uuid-existing', contacts, ctx),
      ).resolves.toEqual([]);

      expect(mockManager.save).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('omitidos=1'));
      expect(JSON.stringify(warn.mock.calls)).not.toContain('3000000000');
      warn.mockRestore();
    });

    it('reutilizar un bloqueado se rechaza antes de escribir el rol, también si ya lo tiene', async () => {
      marks = { 'party-uuid-existing': ['DATOS_BLOQUEADOS'] };
      mockManager.findOne.mockResolvedValue(buildExistingParty());

      await expect(
        adapter.ensurePartyWithRole(baseInput, PartyRoleType.SUPPLIER, ctx),
      ).rejects.toMatchObject({ response: { code: 'PRIVACY_DATA_BLOCKED' } });

      expect(mockManager.save).not.toHaveBeenCalled();
    });

    it('sin puerto de marcas un tercero existente tampoco se reutiliza', async () => {
      mockManager.findOne.mockResolvedValue(buildExistingParty());

      await expect(
        new PartyWriteAdapter(configService).ensurePartyWithRole(
          baseInput,
          PartyRoleType.SUPPLIER,
          ctx,
        ),
      ).rejects.toMatchObject({ response: { code: 'PRIVACY_DATA_BLOCKED' } });

      expect(mockManager.save).not.toHaveBeenCalled();
    });
  });
});
