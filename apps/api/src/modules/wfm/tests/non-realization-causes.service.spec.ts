import { NotFoundException } from '@nestjs/common';
import type { DataSource, QueryRunner } from 'typeorm';
import { NonRealizationCause, runInTenantSchema } from '@iwana/db';
import { NonRealizationCauseCategory } from '@iwana/shared';
import {
  DEFAULT_NON_REALIZATION_CAUSES,
  NonRealizationCausesService,
} from '../services/non-realization-causes.service';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const CAUSE_ID = '11111111-1111-4111-8111-111111111111';

describe('NonRealizationCausesService', () => {
  const runMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
  let insert: Record<'insert' | 'into' | 'values' | 'orIgnore' | 'execute', jest.Mock>;
  let manager: {
    count: jest.Mock;
    createQueryBuilder: jest.Mock;
    find: jest.Mock;
    findOne: jest.Mock;
  };
  let service: NonRealizationCausesService;

  beforeEach(() => {
    insert = {
      insert: jest.fn().mockReturnThis(),
      into: jest.fn().mockReturnThis(),
      values: jest.fn().mockReturnThis(),
      orIgnore: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue(undefined),
    };
    manager = {
      count: jest.fn().mockResolvedValue(0),
      createQueryBuilder: jest.fn(() => insert),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    runMock.mockReset();
    runMock.mockImplementation(async (_ds, _schema, fn) =>
      fn({ manager } as unknown as QueryRunner),
    );
    service = new NonRealizationCausesService({} as DataSource);
  });

  describe('siembra al listar', () => {
    it('un tenant sin causas recibe todas las semillas con su tenant antes de leer', async () => {
      manager.find.mockResolvedValue([{ code: 'CLIENTE_AUSENTE' }]);

      await expect(service.listActive()).resolves.toEqual([{ code: 'CLIENTE_AUSENTE' }]);

      expect(runMock).toHaveBeenCalledTimes(1);
      expect(runMock).toHaveBeenCalledWith(expect.anything(), 'tenant_001', expect.any(Function));
      expect(insert.into).toHaveBeenCalledWith(NonRealizationCause);
      expect(insert.values).toHaveBeenCalledWith(
        DEFAULT_NON_REALIZATION_CAUSES.map((cause) => ({ ...cause, tenantId: 'tenant-001' })),
      );
      expect(insert.execute.mock.invocationCallOrder[0]).toBeLessThan(
        manager.find.mock.invocationCallOrder[0]!,
      );
    });

    it('con causas ya registradas no siembra nada', async () => {
      manager.count.mockResolvedValue(3);

      await service.listActive();

      expect(manager.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('omite el conflicto de una siembra concurrente y devuelve lo que dejó la otra', async () => {
      insert.execute.mockResolvedValue({ identifiers: [], generatedMaps: [], raw: [] });
      manager.find.mockResolvedValue([{ code: 'CLIENTE_AUSENTE' }]);

      await expect(service.listActive()).resolves.toHaveLength(1);

      expect(insert.orIgnore).toHaveBeenCalledTimes(1);
    });

    it('las semillas no repiten código y cubren las categorías de cliente y operación', () => {
      const codes = DEFAULT_NON_REALIZATION_CAUSES.map((cause) => cause.code);

      expect(new Set(codes).size).toBe(codes.length);
      const categories = new Set(DEFAULT_NON_REALIZATION_CAUSES.map((cause) => cause.category));
      expect(categories).toContain(NonRealizationCauseCategory.CUSTOMER);
      expect(categories).toContain(NonRealizationCauseCategory.OPERATIONAL);
    });
  });

  describe('listActive', () => {
    it('lista solo causas activas y no borradas del tenant, ordenadas por código', async () => {
      manager.find.mockResolvedValue([{ code: 'A' }]);

      await expect(service.listActive()).resolves.toEqual([{ code: 'A' }]);

      const [entity, options] = manager.find.mock.calls[0];
      expect(entity).toBe(NonRealizationCause);
      expect(options.where).toMatchObject({ tenantId: 'tenant-001', isActive: true });
      expect(options.where.deletedAt).toBeDefined();
      expect(options.order).toEqual({ code: 'ASC' });
    });
  });

  describe('getById', () => {
    it('devuelve la causa del tenant', async () => {
      manager.findOne.mockResolvedValue({ id: CAUSE_ID, code: 'CLIENTE_AUSENTE' });

      await expect(service.getById(CAUSE_ID)).resolves.toMatchObject({ id: CAUSE_ID });
      expect(manager.findOne.mock.calls[0][1].where).toMatchObject({
        id: CAUSE_ID,
        tenantId: 'tenant-001',
      });
    });

    it('una causa de otro tenant o inexistente responde 404', async () => {
      manager.findOne.mockResolvedValue(null);

      await expect(service.getById(CAUSE_ID)).rejects.toThrow(NotFoundException);
    });
  });
});
