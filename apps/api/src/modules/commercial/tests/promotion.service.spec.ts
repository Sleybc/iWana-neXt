import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PromotionService } from '../services/promotion.service';
import { requestChangedFields } from '../../audit/audit-changed-fields';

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

describe('PromotionService', () => {
  let service: PromotionService;
  const mockEventEmitter = { emit: jest.fn() };
  const tenantCtx = { tenantId: 'ten-1', schemaName: 'tenant_test' };

  beforeEach(async () => {
    mockTenantContextGetOrThrow.mockReturnValue(tenantCtx);
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PromotionService,
        { provide: DataSource, useValue: {} },
        { provide: EventEmitter2, useValue: mockEventEmitter },
      ],
    }).compile();

    service = module.get<PromotionService>(PromotionService);
  });

  describe('create', () => {
    it('lanza ConflictException si código ya existe en el tenant', async () => {
      const dto = {
        code: 'PROMO10',
        discountType: 'PERCENTAGE',
        discountValue: '10',
        appliesTo: 'ALL',
        validFrom: new Date().toISOString(),
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => ({ id: 'promo-existing', code: 'PROMO10' }) } }),
      );

      await expect(service.create(dto as any, 'user-1')).rejects.toThrow(ConflictException);
    });

    it('crea promoción y emite evento PROMOTION_STARTED', async () => {
      const dto = {
        code: 'SUMMER20',
        discountType: 'PERCENTAGE',
        discountValue: '20',
        appliesTo: 'ALL',
        validFrom: new Date().toISOString(),
      };
      const saved = { id: 'promo-1', ...dto, isActive: true, currentUses: 0 };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => null, // sin duplicado
            create: (_entity: unknown, data: Record<string, unknown>) => data,
            save: async () => saved,
          },
        }),
      );

      const result = await service.create(dto as any, 'user-1');
      expect(result.id).toBe('promo-1');
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ promotionId: 'promo-1' }),
      );
    });
  });

  describe('incrementUse', () => {
    it('desactiva la promoción cuando alcanza maxUses y emite PROMOTION_EXPIRED', async () => {
      const promo = {
        id: 'promo-1',
        code: 'LIMITADA',
        isActive: false,
        currentUses: 5,
        maxUses: 5,
        validFrom: new Date(Date.now() - 3600_000),
        validTo: new Date(Date.now() + 3600_000),
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            query: jest.fn().mockResolvedValue([{ id: 'promo-1' }]),
            findOne: async () => promo,
          },
        }),
      );

      await service.incrementUse('promo-1');
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        expect.stringContaining('expired'),
        expect.any(Object),
      );
    });

    it('lanza BadRequestException si promoción ya caducó', async () => {
      const promo = {
        id: 'promo-1',
        isActive: true,
        currentUses: 0,
        maxUses: null,
        validFrom: new Date(Date.now() - 7200_000),
        validTo: new Date(Date.now() - 3600_000),
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            query: jest.fn().mockResolvedValue([]),
            findOne: async () => promo,
          },
        }),
      );

      await expect(service.incrementUse('promo-1')).rejects.toThrow(BadRequestException);
    });
  });

  describe('findAll', () => {
    it('retorna lista paginada de promociones activas con meta', async () => {
      const promos = [
        {
          id: 'promo-1',
          code: 'BIENVENIDA',
          isActive: true,
          validFrom: new Date('2026-01-01T00:00:00.000Z'),
        },
      ];
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        clone: jest.fn(),
        getCount: jest.fn().mockResolvedValue(1),
        getMany: jest.fn().mockResolvedValue(promos),
      };
      qb.clone.mockReturnValue(qb);

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: () => qb } }),
      );

      const result = await service.findAll({ limit: 20 });
      expect(result.data).toHaveLength(1);
      expect(result.data[0]?.code).toBe('BIENVENIDA');
      expect(result.meta.total).toBe(1);
      expect(result.meta.nextCursor).toBeNull();
    });

    it('aplica offerStatus=expiring (vigencia o cerca de usos)', async () => {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        clone: jest.fn(),
        getCount: jest.fn().mockResolvedValue(0),
        getMany: jest.fn().mockResolvedValue([]),
      };
      qb.clone.mockReturnValue(qb);

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: () => qb } }),
      );

      await service.findAll({ limit: 20, offerStatus: 'expiring' });
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('promo.valid_to'),
        expect.objectContaining({
          nearUseRatio: 0.8,
          nearUseRemaining: 2,
        }),
      );
    });
  });

  describe('findAll · filtro de estado `status`', () => {
    function listQb() {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        clone: jest.fn(),
        getCount: jest.fn().mockResolvedValue(0),
        getMany: jest.fn().mockResolvedValue([]),
      };
      qb.clone.mockReturnValue(qb);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: () => qb } }),
      );
      return qb;
    }
    const stateClauses = (qb: ReturnType<typeof listQb>) =>
      qb.andWhere.mock.calls.map((call) => call[0]).filter((sql) => /is_active/u.test(String(sql)));

    it('sin parámetro lista solo activas, como antes', async () => {
      const qb = listQb();
      await service.findAll({ limit: 20 });
      expect(stateClauses(qb)).toEqual(['promo.is_active = true']);
    });

    it.each([
      ['inactive', ['promo.is_active = false']],
      ['all', []],
    ] as const)('status=%s', async (status, expected) => {
      const qb = listQb();
      await service.findAll({ limit: 20, status });
      expect(stateClauses(qb)).toEqual(expected);
    });

    it('es compatible con offerStatus=expiring: el predicado exige activa', async () => {
      const qb = listQb();
      await service.findAll({ limit: 20, status: 'all', offerStatus: 'expiring' });
      const predicate = qb.andWhere.mock.calls.map((call) => String(call[0])).join(' ');
      expect(predicate).toContain('promo.is_active = true');
      expect(qb.getCount).toHaveBeenCalledTimes(1);
    });
  });

  describe('findOne', () => {
    it('retorna promoción cuando existe', async () => {
      const promo = { id: 'promo-1', code: 'BIENVENIDA', isActive: true };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => promo } }),
      );

      const result = await service.findOne('promo-1');
      expect(result.id).toBe('promo-1');
    });

    it('lanza NotFoundException si promoción no existe', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(service.findOne('non-existent')).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    it('actualiza campos de la promoción exitosamente', async () => {
      const promo = { id: 'promo-1', name: 'Promo antigua', isActive: true };
      const saveMock = jest.fn().mockResolvedValue({ ...promo, name: 'Promo actualizada' });

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => promo, save: saveMock } }),
      );

      const result = await service.update('promo-1', { name: 'Promo actualizada' } as any);
      expect(saveMock).toHaveBeenCalled();
      expect(result.name).toBe('Promo actualizada');
    });

    describe('promoción agotada', () => {
      const exhausted = (overrides: Record<string, unknown> = {}) => ({
        id: 'promo-1',
        name: 'Promo agotada',
        isActive: false,
        maxUses: 10,
        currentUses: 10,
        ...overrides,
      });
      const withPromo = (promo: Record<string, unknown>) => {
        const save = jest.fn(async (_entity: unknown, data: unknown) => data);
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
          cb({ manager: { findOne: async () => promo, save } }),
        );
        return save;
      };

      it('activarla responde 409 PROMOTION_USES_EXHAUSTED y no guarda', async () => {
        const save = withPromo(exhausted());

        const error = await service.update('promo-1', { isActive: true } as any).catch((e) => e);

        expect(error).toBeInstanceOf(ConflictException);
        expect(error.getResponse()).toEqual({
          code: 'PROMOTION_USES_EXHAUSTED',
          message: 'La promoción agotó sus usos y no se puede activar',
        });
        expect(save).not.toHaveBeenCalled();
      });

      it.each([
        ['con usos libres', { currentUses: 9 }],
        ['sin tope de usos', { maxUses: null, currentUses: 500 }],
      ])('activarla %s la activa', async (_name, overrides) => {
        const save = withPromo(exhausted(overrides));

        const result = await service.update('promo-1', { isActive: true } as any);

        expect(result.isActive).toBe(true);
        expect(save).toHaveBeenCalled();
      });

      it('renombrarla o desactivarla sigue permitido', async () => {
        const save = withPromo(exhausted({ isActive: true }));

        await expect(service.update('promo-1', { isActive: false } as any)).resolves.toMatchObject({
          isActive: false,
        });
        await expect(service.update('promo-1', { name: 'Otra' } as any)).resolves.toMatchObject({
          name: 'Otra',
        });
        expect(save).toHaveBeenCalledTimes(2);
      });
    });

    it('lanza NotFoundException si promoción no existe en update', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(service.update('non-existent', {} as any)).rejects.toThrow(NotFoundException);
    });
  });

  describe('deactivate', () => {
    it('desactiva promoción exitosamente', async () => {
      const promo = { id: 'promo-1', isActive: true, validTo: null };
      const saveMock = jest.fn().mockResolvedValue({ ...promo, isActive: false });

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => promo, save: saveMock } }),
      );

      await service.deactivate('promo-1');
      expect(saveMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ isActive: false }),
      );
    });

    it.each([null, new Date('2026-12-31T00:00:00.000Z')])(
      'no escribe fecha de fin (validTo %p queda igual)',
      async (validTo) => {
        // La columna no admite null; el caso null fija que desactivar jamás fabrica una fecha.
        const promo = { id: 'promo-1', isActive: true, validTo };
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
          cb({ manager: { findOne: async () => promo, save: jest.fn() } }),
        );

        await service.deactivate('promo-1');

        expect(promo.isActive).toBe(false);
        expect(promo.validTo).toBe(validTo);
      },
    );

    it('lanza NotFoundException si promoción no existe en deactivate', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(service.deactivate('non-existent')).rejects.toThrow(NotFoundException);
    });
  });

  describe('auditoría: campos cambiados', () => {
    it.each([
      ['campo ordinario', { name: 'Otra' }, ['name']],
      ['desactivar', { isActive: false }, ['isActive']],
      ['mismo valor', { name: 'Promo', isActive: true, validTo: '2027-01-01T00:00:00.000Z' }, []],
    ])('%s', async (_name, dto, expected) => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => ({
              id: 'promo-1',
              name: 'Promo',
              isActive: true,
              validTo: new Date('2027-01-01T00:00:00.000Z'),
            }),
            save: async (_entity: unknown, value: unknown) => value,
          },
        }),
      );
      const result = await service.update('promo-1', dto as any);

      expect(requestChangedFields(dto, result)).toEqual(expected);
    });
  });
});
