import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, QueryFailedError } from 'typeorm';
import { TenantContext, runInTenantSchema } from '@iwana/db';
import {
  AccessPermissionKey,
  UserRole,
  WorkOrderStatus,
  WorkOrderPriority,
  WorkOrderSourceContext,
  WfmWorkType,
  WorkOrderTaskStatus,
} from '@iwana/shared';
import { WorkOrdersService } from '../services/work-orders.service';
import { categoryKeys } from '../../access-control/tests/category-keys';

// ADR-120 ola 8 (D-1): cada actor decide con los permisos de la plantilla de su categoría.
const ADMIN_KEYS = [...categoryKeys(UserRole.ADMIN)];
const CONTRACTOR_KEYS = [...categoryKeys(UserRole.CONTRACTOR)];

jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({
      tenantId: 'tenant-001',
      schemaName: 'tenant_001',
    }),
  },
  runInTenantSchema: jest.fn(),
  WorkOrder: class {},
  WorkOrderTask: class {},
  ScheduleEvent: class {},
  ScheduleRescheduleLog: class {},
  TechnicianAvailability: class {},
}));

describe('WorkOrdersService', () => {
  let service: WorkOrdersService;
  let mockDataSource: Partial<DataSource>;
  let mockRunInTenantSchema: jest.MockedFunction<typeof runInTenantSchema>;

  const mockActor = {
    sub: 'user-actor',
    email: 'actor@test.com',
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    role: UserRole.ADMIN,
    iat: 0,
    exp: 9999999999,
  };

  const contractorActor = {
    sub: 'contractor-001',
    email: 'contractor@test.com',
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    role: UserRole.CONTRACTOR,
    iat: 0,
    exp: 9999999999,
  };

  beforeEach(() => {
    mockDataSource = {};
    mockRunInTenantSchema = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
    service = new WorkOrdersService(mockDataSource as DataSource);
  });

  describe('generateCode', () => {
    it('should generate WO-YYYYMMDD-001 when no WOs exist today', async () => {
      const queryMock = jest.fn().mockResolvedValue(undefined);
      const mockQr = {
        manager: {
          query: queryMock,
          createQueryBuilder: () => ({
            select: jest.fn().mockReturnThis(),
            from: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getRawOne: jest.fn().mockResolvedValue({ count: '0' }),
          }),
        },
      };

      const code = await service.generateCode(mockQr.manager as any, 'tenant-001');

      const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      expect(code).toBe(`WO-${today}-001`);
      // Regresion defecto 8b: el consecutivo se serializa con advisory lock
      // transaccional por (tenant, fecha) antes del COUNT+1.
      expect(queryMock).toHaveBeenCalledWith(
        'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
        ['tenant-001', today],
      );
    });

    it('should generate WO-YYYYMMDD-002 when one WO already exists today', async () => {
      const queryMock = jest.fn().mockResolvedValue(undefined);
      const mockQr = {
        manager: {
          query: queryMock,
          createQueryBuilder: () => ({
            select: jest.fn().mockReturnThis(),
            from: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getRawOne: jest.fn().mockResolvedValue({ count: '1' }),
          }),
        },
      };

      const code = await service.generateCode(mockQr.manager as any, 'tenant-001');
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      expect(code).toBe(`WO-${today}-002`);
      expect(queryMock).toHaveBeenCalledWith(
        'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
        ['tenant-001', today],
      );
    });
  });

  describe('transitionStatus', () => {
    it('should set closedBy and closedAt when transitioning to DONE', async () => {
      const existingWo = {
        id: 'wo-001',
        tenantId: 'tenant-001',
        status: WorkOrderStatus.IN_PROGRESS,
        assignedUserId: 'user-001',
      };

      let updatedData: any = null;

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue(existingWo),
            update: jest.fn().mockImplementation((_entity, _where, data) => {
              updatedData = data;
              return Promise.resolve({ affected: 1 });
            }),
          },
        };
        return fn(mockQr as any);
      });

      const result = await service.transitionStatus(
        'wo-001',
        { status: WorkOrderStatus.DONE },
        mockActor as any,
        ADMIN_KEYS,
      );

      expect(updatedData.closedBy).toBe(mockActor.sub);
      expect(updatedData.closedAt).toBeInstanceOf(Date);
      expect(result.status).toBe(WorkOrderStatus.DONE);
    });

    it('should throw BadRequestException when WO is already in terminal state', async () => {
      const terminalWo = {
        id: 'wo-001',
        tenantId: 'tenant-001',
        status: WorkOrderStatus.DONE,
        assignedUserId: 'user-001',
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: { findOne: jest.fn().mockResolvedValue(terminalWo) },
        };
        return fn(mockQr as any);
      });

      await expect(
        service.transitionStatus(
          'wo-001',
          { status: WorkOrderStatus.CANCELLED },
          mockActor as any,
          ADMIN_KEYS,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException when WO does not exist', async () => {
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: { findOne: jest.fn().mockResolvedValue(null) },
        };
        return fn(mockQr as any);
      });

      await expect(
        service.transitionStatus(
          'no-exist',
          { status: WorkOrderStatus.DONE },
          mockActor as any,
          ADMIN_KEYS,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException when CONTRACTOR tries to transition another assigned WO', async () => {
      const existingWo = {
        id: 'wo-010',
        tenantId: 'tenant-001',
        status: WorkOrderStatus.OPEN,
        assignedUserId: 'someone-else',
      };

      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) => {
        const mockQr = {
          manager: {
            findOne: jest.fn().mockResolvedValue(existingWo),
          },
        };
        return fn(mockQr as any);
      });

      await expect(
        service.transitionStatus(
          'wo-010',
          { status: WorkOrderStatus.IN_PROGRESS },
          contractorActor as any,
          CONTRACTOR_KEYS,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('ADR-120 ola 8: alcance por permiso, no por categoría (D-1, SR8-08, SR8-09)', () => {
    const othersWo = {
      id: 'wo-020',
      tenantId: 'tenant-001',
      status: WorkOrderStatus.OPEN,
      assignedUserId: 'someone-else',
    };
    const listWith = async (permissions: readonly string[] | undefined) => {
      const andWhere = jest.fn().mockReturnThis();
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({
          manager: {
            createQueryBuilder: () => ({
              where: jest.fn().mockReturnThis(),
              andWhere,
              orderBy: jest.fn().mockReturnThis(),
              addOrderBy: jest.fn().mockReturnThis(),
              skip: jest.fn().mockReturnThis(),
              take: jest.fn().mockReturnThis(),
              getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
            }),
          },
        } as any),
      );
      await service.list(mockActor as any, permissions);
      return andWhere;
    };

    it('list sin permisos en el request: solo las asignadas (SR8-08)', async () => {
      expect(await listWith(undefined)).toHaveBeenCalledWith('wo.assigned_user_id = :uid', {
        uid: mockActor.sub,
      });
    });

    it('list de un CONTRACTOR con su plantilla: solo las asignadas', async () => {
      expect(await listWith(CONTRACTOR_KEYS)).toHaveBeenCalledWith('wo.assigned_user_id = :uid', {
        uid: mockActor.sub,
      });
    });

    it('list con wfm.dispatch.read: todas', async () => {
      expect(await listWith([AccessPermissionKey.WFM_DISPATCH_READ])).not.toHaveBeenCalledWith(
        'wo.assigned_user_id = :uid',
        expect.anything(),
      );
    });

    it('getById ajena sin wfm.dispatch.read → 403; con ella, la devuelve', async () => {
      for (let call = 0; call < 3; call += 1) {
        mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
          fn({ manager: { findOne: jest.fn().mockResolvedValue(othersWo) } } as any),
        );
      }
      await expect(
        service.getById('wo-020', contractorActor as any, CONTRACTOR_KEYS),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.getById('wo-020', contractorActor as any, undefined)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.getById('wo-020', contractorActor as any, [AccessPermissionKey.WFM_DISPATCH_READ]),
      ).resolves.toEqual(othersWo);
    });

    it('transitionStatus de una ajena pasa con wfm.dispatch.manage', async () => {
      const update = jest.fn().mockResolvedValue({ affected: 1 });
      mockRunInTenantSchema.mockImplementationOnce(async (_ds, _schema, fn) =>
        fn({ manager: { findOne: jest.fn().mockResolvedValue(othersWo), update } } as any),
      );
      const result = await service.transitionStatus(
        'wo-020',
        { status: WorkOrderStatus.IN_PROGRESS },
        contractorActor as any,
        [...CONTRACTOR_KEYS, AccessPermissionKey.WFM_DISPATCH_MANAGE],
      );
      expect(result.status).toBe(WorkOrderStatus.IN_PROGRESS);
      expect(update).toHaveBeenCalled();
    });
  });

  describe('createWithinManager', () => {
    it('should retry when the generated code collides on the unique tenant constraint', async () => {
      const generatedCodes: [string, string] = ['WO-20260506-001', 'WO-20260506-002'];
      jest
        .spyOn(service, 'generateCode')
        .mockResolvedValueOnce(generatedCodes[0])
        .mockResolvedValueOnce(generatedCodes[1]);

      const uniqueViolation = new QueryFailedError(
        'INSERT INTO work_orders',
        [],
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'uq_work_orders_tenant_code',
        }),
      );

      const saveMock = jest
        .fn()
        .mockRejectedValueOnce(uniqueViolation)
        .mockResolvedValueOnce({ id: 'wo-001', code: generatedCodes[1] })
        .mockResolvedValueOnce({ id: 'task-001' });

      const manager = {
        create: jest.fn().mockImplementation((_entity, data) => data),
        save: saveMock,
      };

      const result = await service.createWithinManager(
        manager as any,
        'tenant-001',
        {
          summary: 'Visita tecnica',
          priority: WorkOrderPriority.NORMAL,
          sourceContext: WorkOrderSourceContext.MANUAL,
        },
        'user-001',
        'actor-001',
      );

      expect(service.generateCode).toHaveBeenCalledTimes(2);
      expect(result.code).toBe(generatedCodes[1]);
    });

    it('should recover from a 23505 collision with the real generateCode on the second attempt', async () => {
      // Regresion defecto 8b: el path real (generateCode sin mock) debe regenerar
      // un consecutivo distinto tras la colision y completar la creacion en el
      // segundo intento. El COUNT simula que la transaccion concurrente inserto
      // el -001 entre el primer y el segundo intento.
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const countMock = jest
        .fn()
        .mockResolvedValueOnce({ count: '0' })
        .mockResolvedValueOnce({ count: '1' });
      const queryMock = jest.fn().mockResolvedValue(undefined);

      const uniqueViolation = new QueryFailedError(
        'INSERT INTO work_orders',
        [],
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'uq_work_orders_tenant_code',
        }),
      );

      const saveMock = jest
        .fn()
        .mockRejectedValueOnce(uniqueViolation) // WO-<today>-001 colisiona
        .mockResolvedValueOnce({ id: 'wo-002', code: `WO-${today}-002` }) // WO-<today>-002 OK
        .mockResolvedValueOnce({ id: 'task-001' }); // WorkOrderTask OK

      const manager = {
        create: jest.fn().mockImplementation((_entity, data) => data),
        save: saveMock,
        query: queryMock,
        createQueryBuilder: () => ({
          select: jest.fn().mockReturnThis(),
          from: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          getRawOne: countMock,
        }),
      };

      const result = await service.createWithinManager(
        manager as any,
        'tenant-001',
        {
          summary: 'Visita tecnica',
          priority: WorkOrderPriority.NORMAL,
          sourceContext: WorkOrderSourceContext.MANUAL,
        },
        'user-001',
        'actor-001',
      );

      expect(result.code).toBe(`WO-${today}-002`);
      expect(countMock).toHaveBeenCalledTimes(2); // dos intentos de generacion
      expect(saveMock).toHaveBeenCalledTimes(3); // WO fallida + WO exitosa + tarea
      // Advisory lock emitido en cada intento (serializa COUNT+1 por tenant/dia)
      expect(queryMock).toHaveBeenCalledWith(
        'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
        ['tenant-001', today],
      );
    });

    it('should fail explicitly after exhausting code retries', async () => {
      jest.spyOn(service, 'generateCode').mockResolvedValue('WO-20260506-001');

      const uniqueViolation = new QueryFailedError(
        'INSERT INTO work_orders',
        [],
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'uq_work_orders_tenant_code',
        }),
      );

      const manager = {
        create: jest.fn().mockImplementation((_entity, data) => data),
        save: jest.fn().mockRejectedValue(uniqueViolation),
      };

      await expect(
        service.createWithinManager(
          manager as any,
          'tenant-001',
          {
            summary: 'Visita tecnica',
            priority: WorkOrderPriority.NORMAL,
            sourceContext: WorkOrderSourceContext.MANUAL,
          },
          'user-001',
          'actor-001',
        ),
      ).rejects.toThrow(ConflictException);
      expect(service.generateCode).toHaveBeenCalledTimes(3);
    });
  });
});
