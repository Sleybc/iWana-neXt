import type { DataSource, QueryRunner } from 'typeorm';
import { runInTenantSchema, TechnicianAvailability } from '@iwana/db';
import { TechnicianAvailabilityType } from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import type { ListTechnicianAvailabilityQueryDto } from '../dto';
import { TechnicianAvailabilityService } from '../services/technician-availability.service';

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';

const actor: JwtPayload = {
  sub: 'actor-001',
  email: 'hash-sha256-fixture',
  role: 'ADMIN',
  tenantId: 'tenant-001',
  schemaName: 'tenant_001',
  jti: 'jti-fixture',
  type: 'tenant',
};

describe('TechnicianAvailabilityService', () => {
  const runMock = runInTenantSchema as jest.MockedFunction<typeof runInTenantSchema>;
  let service: TechnicianAvailabilityService;

  beforeEach(() => {
    runMock.mockReset();
    service = new TechnicianAvailabilityService({} as DataSource);
  });

  describe('list', () => {
    type QueryBuilderDouble = Record<
      'where' | 'andWhere' | 'orderBy' | 'addOrderBy' | 'skip' | 'take',
      jest.Mock
    > & { getManyAndCount: jest.Mock };
    let qb: QueryBuilderDouble;

    beforeEach(() => {
      qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[{ id: 'a-1' }], 1]),
      };
      runMock.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager: { createQueryBuilder: () => qb } } as unknown as QueryRunner),
      );
    });

    it('siempre acota por el tenant del contexto, en el schema del tenant', async () => {
      const result = await service.list({} as ListTechnicianAvailabilityQueryDto);

      expect(runMock).toHaveBeenCalledWith(expect.anything(), 'tenant_001', expect.any(Function));
      expect(qb.where).toHaveBeenCalledWith('ta.tenant_id = :tenantId', {
        tenantId: 'tenant-001',
      });
      expect(qb.andWhere).not.toHaveBeenCalled();
      expect(result.data).toEqual([{ id: 'a-1' }]);
      expect(result.meta.total).toBe(1);
    });

    it('agrega una condición por cada filtro recibido', async () => {
      await service.list({
        userId: USER_ID,
        from: '2026-06-01T00:00:00Z',
        to: '2026-06-30T00:00:00Z',
        type: TechnicianAvailabilityType.BLOCKED,
      } as ListTechnicianAvailabilityQueryDto);

      expect(qb.andWhere.mock.calls).toEqual([
        ['ta.user_id = :userId', { userId: USER_ID }],
        ['ta.starts_at >= :from', { from: '2026-06-01T00:00:00Z' }],
        ['ta.ends_at <= :to', { to: '2026-06-30T00:00:00Z' }],
        ['ta.type = :type', { type: TechnicianAvailabilityType.BLOCKED }],
      ]);
    });

    it('pagina con la página pedida y el tope del límite', async () => {
      await service.list({ page: 3, limit: 10 } as ListTechnicianAvailabilityQueryDto);

      expect(qb.skip).toHaveBeenCalledWith(20);
      expect(qb.take).toHaveBeenCalledWith(10);
    });
  });

  describe('create', () => {
    let manager: { create: jest.Mock; save: jest.Mock };

    beforeEach(() => {
      manager = {
        create: jest.fn((_entity: unknown, data: object) => ({ ...data })),
        save: jest.fn(async (_entity: unknown, data: object) => ({ id: 'a-1', ...data })),
      };
      runMock.mockImplementation(async (_ds, _schema, fn) =>
        fn({ manager } as unknown as QueryRunner),
      );
    });

    it('registra el bloqueo con el tenant del contexto y al actor como autor', async () => {
      const result = await service.create(
        {
          userId: USER_ID,
          type: TechnicianAvailabilityType.BLOCKED,
          startsAt: '2026-06-01T13:00:00Z',
          endsAt: '2026-06-01T17:00:00Z',
          reason: 'Capacitación',
        },
        actor,
      );

      expect(manager.create).toHaveBeenCalledWith(TechnicianAvailability, {
        tenantId: 'tenant-001',
        userId: USER_ID,
        type: TechnicianAvailabilityType.BLOCKED,
        startsAt: new Date('2026-06-01T13:00:00Z'),
        endsAt: new Date('2026-06-01T17:00:00Z'),
        reason: 'Capacitación',
        createdBy: 'actor-001',
      });
      expect(result.id).toBe('a-1');
    });

    it('sin motivo lo guarda como nulo', async () => {
      await service.create(
        {
          userId: USER_ID,
          type: TechnicianAvailabilityType.BLOCKED,
          startsAt: '2026-06-01T13:00:00Z',
          endsAt: '2026-06-01T17:00:00Z',
        },
        actor,
      );

      expect(manager.create.mock.calls[0][1]).toMatchObject({ reason: null });
    });

    it('una entrada inválida se rechaza antes de abrir la transacción', async () => {
      await expect(
        service.create(
          {
            userId: 'no-es-uuid',
            type: TechnicianAvailabilityType.BLOCKED,
            startsAt: '2026-06-01T13:00:00Z',
            endsAt: '2026-06-01T17:00:00Z',
          },
          actor,
        ),
      ).rejects.toThrow();
      expect(runMock).not.toHaveBeenCalled();
    });
  });
});
