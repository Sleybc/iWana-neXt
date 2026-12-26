import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BundleService } from '../services/bundle.service';
import { CustomerSegment, DiscountType } from '@iwana/shared';
import { encodeNameIdCursor } from '../../../common/pagination/cursor-codec';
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

describe('BundleService', () => {
  let service: BundleService;
  const mockEventEmitter = { emit: jest.fn() };
  const tenantCtx = { tenantId: 'ten-1', schemaName: 'tenant_test' };

  beforeEach(async () => {
    mockTenantContextGetOrThrow.mockReturnValue(tenantCtx);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BundleService,
        { provide: DataSource, useValue: {} },
        { provide: EventEmitter2, useValue: mockEventEmitter },
      ],
    }).compile();

    service = module.get<BundleService>(BundleService);
  });

  describe('create', () => {
    it('lanza BadRequestException si menos de 2 ítems', async () => {
      const dto = {
        name: 'Bundle Inválido',
        itemIds: ['item-1'],
        discountType: DiscountType.PERCENTAGE,
        discountValue: '10',
        validFrom: new Date().toISOString(),
      };

      await expect(service.create(dto as any)).rejects.toThrow(BadRequestException);
    });

    it('lanza BadRequestException si algun item no está activo', async () => {
      const dto = {
        name: 'Bundle Parcial',
        itemIds: ['item-1', 'item-2'],
        discountType: DiscountType.PERCENTAGE,
        discountValue: '10',
        validFrom: new Date().toISOString(),
      };

      // Solo retorna un ítem activo (en vez de dos)
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            // bundle.service usa createQueryBuilder para verificar ítems activos
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              // Solo devuelve 1 de 2 ítems solicitados
              getMany: jest.fn().mockResolvedValue([{ id: 'item-1', isActive: true }]),
            }),
          },
        }),
      );

      await expect(service.create(dto as any)).rejects.toThrow(BadRequestException);
    });

    it('crea bundle exitosamente con 2 ítems activos', async () => {
      const dto = {
        name: 'Triple Play',
        itemIds: ['item-1', 'item-2'],
        discountType: DiscountType.PERCENTAGE,
        discountValue: '15',
        validFrom: new Date().toISOString(),
      };

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              getMany: jest.fn().mockResolvedValue([
                { id: 'item-1', isActive: true },
                { id: 'item-2', isActive: true },
              ]),
            }),
            // create retorna el objeto con id pre-asignado (simula autoincrement de TypeORM)
            create: (_entity: unknown, data: Record<string, unknown>) => ({ ...data, id: 'bun-1' }),
            save: jest.fn().mockResolvedValue({ id: 'bun-1', name: 'Triple Play', isActive: true }),
          },
        }),
      );

      const result = await service.create(dto as any);
      expect(result.id).toBe('bun-1');
    });
  });

  describe('findAll', () => {
    it('sin parámetros entrega una primera página vacía de forma acotada', async () => {
      const listQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        clone: jest.fn(),
        getCount: jest.fn().mockResolvedValue(0),
        getMany: jest.fn().mockResolvedValue([]),
      };
      listQb.clone.mockReturnValue(listQb);
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, cb) =>
        cb({ manager: { createQueryBuilder: () => listQb } }),
      );

      const result = await service.findAll();

      expect(listQb.take).toHaveBeenCalledWith(21);
      expect(result).toEqual({ data: [], meta: { nextCursor: null, total: 0 } });
    });

    it('retorna lista paginada de bundles activos con itemCount y meta', async () => {
      const bundles = [{ id: 'bun-1', name: 'Bundle A', isActive: true }];
      const listQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        clone: jest.fn(),
        getCount: jest.fn().mockResolvedValue(1),
        getMany: jest.fn().mockResolvedValue(bundles),
      };
      listQb.clone.mockReturnValue(listQb);

      const countQb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([{ bundleId: 'bun-1', itemCount: '3' }]),
      };

      let call = 0;
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => {
              call += 1;
              return call === 1 ? listQb : countQb;
            },
          },
        }),
      );

      const result = await service.findAll({ limit: 20 });
      expect(result.data).toHaveLength(1);
      expect(result.data[0]?.id).toBe('bun-1');
      expect(result.data[0]?.itemCount).toBe(3);
      expect(result.meta.total).toBe(1);
      expect(result.meta.nextCursor).toBeNull();
    });

    it('aplica offerStatus=expiring sobre valid_to en ventana', async () => {
      const listQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        clone: jest.fn(),
        getCount: jest.fn().mockResolvedValue(0),
        getMany: jest.fn().mockResolvedValue([]),
      };
      listQb.clone.mockReturnValue(listQb);

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => listQb,
          },
        }),
      );

      await service.findAll({ limit: 20, offerStatus: 'expiring' });
      expect(listQb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('bundle.valid_to'),
        expect.objectContaining({
          offerNow: expect.any(Date),
          offerWindowEnd: expect.any(Date),
        }),
      );
    });

    describe('filtro de estado `status`', () => {
      function listQbWith(rows: unknown[] = []) {
        const qb = {
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          addOrderBy: jest.fn().mockReturnThis(),
          take: jest.fn().mockReturnThis(),
          select: jest.fn().mockReturnThis(),
          addSelect: jest.fn().mockReturnThis(),
          groupBy: jest.fn().mockReturnThis(),
          getRawMany: jest.fn().mockResolvedValue([]),
          clone: jest.fn(),
          getCount: jest.fn().mockResolvedValue(rows.length),
          getMany: jest.fn().mockResolvedValue(rows),
        };
        qb.clone.mockReturnValue(qb);
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
          cb({ manager: { createQueryBuilder: () => qb } }),
        );
        return qb;
      }
      const statesApplied = (qb: ReturnType<typeof listQbWith>) =>
        qb.andWhere.mock.calls
          .map((call) => call[0])
          .filter((sql) => /is_active/u.test(String(sql)));

      it('sin parámetro lista solo activos, como antes', async () => {
        const qb = listQbWith();
        await service.findAll({ limit: 20 });
        expect(statesApplied(qb)).toEqual(['bundle.is_active = true']);
      });

      it('inactive lista solo inactivos', async () => {
        const qb = listQbWith([{ id: 'bun-off', name: 'Combo apagado', isActive: false }]);
        const result = await service.findAll({ limit: 20, status: 'inactive' });
        expect(statesApplied(qb)).toEqual(['bundle.is_active = false']);
        expect(result.meta.total).toBe(1);
      });

      it('all no filtra por estado', async () => {
        const qb = listQbWith();
        await service.findAll({ limit: 20, status: 'all' });
        expect(statesApplied(qb)).toEqual([]);
      });

      it('es compatible con offerStatus=expiring: solo cuentan los activos por vencer', async () => {
        const qb = listQbWith();
        await service.findAll({ limit: 20, status: 'all', offerStatus: 'expiring' });
        expect(qb.andWhere).toHaveBeenCalledWith(
          expect.stringContaining('bundle.is_active = true'),
          expect.objectContaining({ offerNow: expect.any(Date) }),
        );
        expect(qb.andWhere.mock.calls.filter((call) => call[1] === undefined)).toEqual([]);
      });

      it('conserva cursor y total con el filtro', async () => {
        const qb = listQbWith([{ id: 'bun-2', name: 'Combo B', isActive: false }]);
        await service.findAll({
          limit: 1,
          status: 'inactive',
          cursor: encodeNameIdCursor('Combo A', 'bun-1'),
        });
        expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('bundle.name >'), {
          cursorName: 'Combo A',
          cursorId: 'bun-1',
        });
        expect(qb.getCount).toHaveBeenCalledTimes(1);
      });
    });

    it('continúa el cursor y devuelve cero ítems cuando el conteo no trae fila', async () => {
      const bundles = [
        { id: 'bun-2', name: 'Combo B', isActive: true },
        { id: 'bun-3', name: 'Combo C', isActive: true },
      ];
      const listQb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        clone: jest.fn(),
        getCount: jest.fn().mockResolvedValue(3),
        getMany: jest.fn().mockResolvedValue(bundles),
      };
      listQb.clone.mockReturnValue(listQb);
      const countQb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      };
      let queryCount = 0;
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, cb) =>
        cb({
          manager: {
            createQueryBuilder: () => (++queryCount === 1 ? listQb : countQb),
          },
        }),
      );

      const result = await service.findAll({
        cursor: encodeNameIdCursor('Combo A', 'bun-1'),
        limit: 1,
      });

      expect(listQb.andWhere).toHaveBeenCalledWith(expect.stringContaining('bundle.name >'), {
        cursorName: 'Combo A',
        cursorId: 'bun-1',
      });
      expect(result.data).toEqual([{ ...bundles[0], itemCount: 0 }]);
      expect(result.meta.nextCursor).toBeTruthy();
    });
  });

  describe('findOne', () => {
    it('retorna bundle con sus ítems cuando existe', async () => {
      const bundle = { id: 'bun-1', name: 'Bundle A', tenantId: 'ten-1' };
      const bundleItems = [{ bundleId: 'bun-1', itemId: 'item-1', isRequired: true, sortOrder: 0 }];

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => bundle,
            find: async () => bundleItems,
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              getMany: jest.fn().mockResolvedValue([{ id: 'item-1', name: 'Plan 100MB' }]),
            }),
          },
        }),
      );

      const result = await service.findOne('bun-1');
      expect(result.id).toBe('bun-1');
      expect(result.items).toHaveLength(1);
    });

    it('no consulta catálogo cuando el bundle no tiene ítems', async () => {
      const createQueryBuilder = jest.fn();
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => ({ id: 'bun-1', tenantId: 'ten-1' }),
            find: async () => [],
            createQueryBuilder,
          },
        }),
      );

      const result = await service.findOne('bun-1');
      expect(result.items).toEqual([]);
      expect(createQueryBuilder).not.toHaveBeenCalled();
    });

    it('lanza NotFoundException si bundle no existe', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(service.findOne('non-existent')).rejects.toThrow(NotFoundException);
    });

    it('marca como nula la referencia cuando falta el ítem de catálogo', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => ({ id: 'bun-1', name: 'Combo legado', tenantId: 'ten-1' }),
            find: async () => [
              { bundleId: 'bun-1', itemId: 'deleted-item', isRequired: true, sortOrder: 0 },
            ],
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              getMany: jest.fn().mockResolvedValue([]),
            }),
          },
        }),
      );

      const result = await service.findOne('bun-1');

      expect(result.items).toEqual([
        { itemId: 'deleted-item', isRequired: true, sortOrder: 0, item: null },
      ]);
    });
  });

  describe('update', () => {
    it('actualiza nombre del bundle exitosamente', async () => {
      const bundle = { id: 'bun-1', name: 'Bundle viejo', isActive: true };
      const saveMock = jest.fn().mockResolvedValue({ ...bundle, name: 'Bundle nuevo' });

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => bundle, save: saveMock } }),
      );

      const result = await service.update('bun-1', { name: 'Bundle nuevo' } as any);
      expect(saveMock).toHaveBeenCalled();
      expect(result.name).toBe('Bundle nuevo');
    });

    it('validTo null deja el combo sin vencimiento', async () => {
      const bundle = { id: 'bun-1', isActive: true, validTo: new Date('2026-12-31T00:00:00.000Z') };
      const saveMock = jest.fn().mockImplementation(async (_entity, value) => value);
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => bundle, save: saveMock } }),
      );

      const result = await service.update('bun-1', { validTo: null });

      expect(result.validTo).toBeNull();
    });

    it('validTo con fecha la guarda y omitido conserva la que había', async () => {
      const previous = new Date('2026-12-31T00:00:00.000Z');
      const bundle = { id: 'bun-1', isActive: true, validTo: previous };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: { findOne: async () => bundle, save: async (_e: unknown, v: unknown) => v },
        }),
      );

      expect((await service.update('bun-1', { name: 'Otro' })).validTo).toBe(previous);
      expect(
        (await service.update('bun-1', { validTo: '2027-01-15T00:00:00.000Z' })).validTo,
      ).toEqual(new Date('2027-01-15T00:00:00.000Z'));
    });

    it('lanza NotFoundException si bundle no existe en update', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(service.update('non-existent', {} as any)).rejects.toThrow(NotFoundException);
    });
  });

  describe('deactivate', () => {
    it('desactiva bundle exitosamente', async () => {
      const bundle = { id: 'bun-1', isActive: true, validTo: null };
      const saveMock = jest.fn().mockResolvedValue({ ...bundle, isActive: false });

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => bundle, save: saveMock } }),
      );

      await service.deactivate('bun-1');
      expect(saveMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ isActive: false }),
      );
    });

    it('no escribe fecha de fin: un combo sin vencimiento sigue sin vencimiento', async () => {
      const bundle = { id: 'bun-1', isActive: true, validTo: null };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => bundle, save: jest.fn() } }),
      );

      await service.deactivate('bun-1');

      expect(bundle.isActive).toBe(false);
      expect(bundle.validTo).toBeNull();
    });

    it('conserva la fecha de fin que ya tenía', async () => {
      const validTo = new Date('2026-12-31T00:00:00.000Z');
      const bundle = { id: 'bun-1', isActive: true, validTo };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => bundle, save: jest.fn() } }),
      );

      await service.deactivate('bun-1');

      expect(bundle.validTo).toBe(validTo);
    });

    it('lanza NotFoundException si bundle no existe en deactivate', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(service.deactivate('non-existent')).rejects.toThrow(NotFoundException);
    });
  });

  describe('calculatePrice', () => {
    it('FREE_MONTHS no altera el precio del ciclo y omite opcionales no seleccionados', async () => {
      const bundle = {
        id: 'bun-free',
        discountType: DiscountType.FREE_MONTHS,
        discountValue: '1',
        tenantId: 'ten-1',
      };
      const priceQuery = {
        innerJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([
          {
            item_id: 'required-item',
            customer_segment: CustomerSegment.RESIDENTIAL,
            base_price: '12500.00',
            name: 'Plan básico',
          },
        ]),
      };
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => bundle,
            find: async () => [
              { itemId: 'required-item', isRequired: true },
              { itemId: 'optional-item', isRequired: false },
            ],
            createQueryBuilder: () => priceQuery,
          },
        }),
      );

      const result = await service.calculatePrice('bun-free', CustomerSegment.RESIDENTIAL);

      expect(result).toMatchObject({ subtotal: '12500.00', discount: '0.00', total: '12500.00' });
      expect(result.breakdown).toEqual([
        { itemId: 'required-item', name: 'Plan básico', price: '12500.00' },
      ]);
    });

    it('aplica descuento por porcentaje correctamente', async () => {
      const bundle = {
        id: 'bun-1',
        discountType: DiscountType.PERCENTAGE,
        discountValue: '20',
        tenantId: 'ten-1',
      };

      const bundleItemRows = [
        { itemId: 'item-1', isRequired: true },
        { itemId: 'item-2', isRequired: true },
      ];

      // Precios raw: 50000 + 10000 = 60000 - 20% = 48000
      const rawPrices = [
        {
          item_id: 'item-1',
          customer_segment: CustomerSegment.RESIDENTIAL,
          base_price: '50000.00',
          name: 'Plan A',
        },
        {
          item_id: 'item-2',
          customer_segment: CustomerSegment.RESIDENTIAL,
          base_price: '10000.00',
          name: 'Servicio B',
        },
      ];

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) => {
        const manager = {
          findOne: async () => bundle,
          find: async () => bundleItemRows,
          createQueryBuilder: () => ({
            innerJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            getRawMany: jest.fn().mockResolvedValue(rawPrices),
          }),
        };
        return cb({ manager });
      });

      const result = await service.calculatePrice('bun-1', CustomerSegment.RESIDENTIAL, []);
      expect(parseFloat(result.total)).toBe(48000);
      expect(parseFloat(result.discount)).toBe(12000);
    });

    it('aplica descuento FIXED_AMOUNT sobre el subtotal', async () => {
      const bundle = {
        id: 'bun-1',
        discountType: DiscountType.FIXED_AMOUNT,
        discountValue: '5000',
        tenantId: 'ten-1',
      };
      const bundleItemRows = [
        { itemId: 'item-1', isRequired: true },
        { itemId: 'item-2', isRequired: true },
      ];
      const rawPrices = [
        {
          item_id: 'item-1',
          customer_segment: CustomerSegment.RESIDENTIAL,
          base_price: '50000.00',
          name: 'Plan A',
        },
        {
          item_id: 'item-2',
          customer_segment: CustomerSegment.RESIDENTIAL,
          base_price: '10000.00',
          name: 'Servicio B',
        },
      ];

      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => bundle,
            find: async () => bundleItemRows,
            createQueryBuilder: () => ({
              innerJoin: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              select: jest.fn().mockReturnThis(),
              getRawMany: jest.fn().mockResolvedValue(rawPrices),
            }),
          },
        }),
      );

      const result = await service.calculatePrice('bun-1', CustomerSegment.RESIDENTIAL, []);
      expect(parseFloat(result.subtotal)).toBe(60000);
      expect(parseFloat(result.discount)).toBe(5000);
      expect(parseFloat(result.total)).toBe(55000);
    });

    it('rechaza opcionales que no pertenecen al bundle', async () => {
      const bundle = {
        id: 'bun-1',
        discountType: DiscountType.PERCENTAGE,
        discountValue: '10',
        tenantId: 'ten-1',
      };
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => bundle,
            find: async () => [
              { itemId: 'item-1', isRequired: true },
              { itemId: 'item-opt', isRequired: false },
            ],
          },
        }),
      );

      await expect(
        service.calculatePrice('bun-1', CustomerSegment.RESIDENTIAL, ['item-ajeno']),
      ).rejects.toThrow(BadRequestException);
    });

    it('lanza NotFoundException si bundle no existe', async () => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({ manager: { findOne: async () => null } }),
      );

      await expect(
        service.calculatePrice('non-existent', CustomerSegment.RESIDENTIAL, []),
      ).rejects.toThrow(NotFoundException);
    });
    describe('regla segmento → precio base', () => {
      const bundle = {
        id: 'bun-1',
        discountType: DiscountType.FIXED_AMOUNT,
        discountValue: '0',
        tenantId: 'ten-1',
      };
      const run = async (rows: unknown[], segment: CustomerSegment) => {
        const andWhere = jest.fn().mockReturnThis();
        mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
          cb({
            manager: {
              findOne: async () => bundle,
              find: async () => [
                { itemId: 'item-1', isRequired: true },
                { itemId: 'item-2', isRequired: true },
              ],
              createQueryBuilder: () => ({
                innerJoin: jest.fn().mockReturnThis(),
                where: jest.fn().mockReturnThis(),
                andWhere,
                select: jest.fn().mockReturnThis(),
                getRawMany: jest.fn().mockResolvedValue(rows),
              }),
            },
          }),
        );
        return { result: await service.calculatePrice('bun-1', segment, []), andWhere };
      };
      const row = (item: string, seg: CustomerSegment, price: string) => ({
        item_id: item,
        customer_segment: seg,
        base_price: price,
        name: item,
      });

      it('usa el precio base del ítem que no tiene precio propio del segmento', async () => {
        const { result, andWhere } = await run(
          [row('item-1', CustomerSegment.RESIDENTIAL, '100.00')],
          CustomerSegment.GOVERNMENT,
        );
        expect(result.subtotal).toBe('100.00');
        expect(andWhere).toHaveBeenCalledWith('ph.customer_segment IN (:...segments)', {
          segments: [CustomerSegment.GOVERNMENT, CustomerSegment.RESIDENTIAL],
        });
      });

      it('el precio propio del segmento prevalece sobre el base, ítem por ítem', async () => {
        const { result } = await run(
          [
            row('item-1', CustomerSegment.RESIDENTIAL, '100.00'),
            row('item-1', CustomerSegment.GOVERNMENT, '80.00'),
            row('item-2', CustomerSegment.RESIDENTIAL, '50.00'),
          ],
          CustomerSegment.GOVERNMENT,
        );
        expect(result.subtotal).toBe('130.00');
      });

      it('omite el ítem sin precio del segmento ni base', async () => {
        const { result } = await run(
          [row('item-1', CustomerSegment.PYME, '70.00')],
          CustomerSegment.GOVERNMENT,
        );
        expect(result.breakdown).toEqual([]);
      });
    });
  });

  describe('auditoría: campos cambiados', () => {
    it.each([
      ['campo ordinario', { name: 'Otro' }, ['name']],
      ['desactivar', { isActive: false }, ['isActive']],
      [
        'mismo valor, con el número como lo manda el cliente',
        { name: 'Combo', isActive: true, discountValue: '10' },
        [],
      ],
    ])('%s', async (_name, dto, expected) => {
      mockRunInTenantSchema.mockImplementation(async (_ds, _schema, cb) =>
        cb({
          manager: {
            findOne: async () => ({
              id: 'bun-1',
              name: 'Combo',
              isActive: true,
              discountValue: '10.00',
            }),
            save: async (_entity: unknown, value: unknown) => value,
          },
        }),
      );
      const result = await service.update('bun-1', dto as any);

      expect(requestChangedFields(dto, result)).toEqual(expected);
    });
  });
});
