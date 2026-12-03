import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import { TicketStatus, UserRole } from '@iwana/shared';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { TicketsService } from '../services/tickets.service';

jest.mock('@iwana/db', () => ({
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
  SupportTicket: class SupportTicket {},
  TicketSlaPolicy: class TicketSlaPolicy {},
  TicketWorkOrderLink: class TicketWorkOrderLink {},
  summarizeErrorForLog: () => 'error',
}));

/**
 * ADR-120 ola 4 (D-1, D-2, SR4-06): el alcance sale de los permisos. Con «asignados» el ticket
 * de otra persona da 403, el listado trae solo los propios e ignora el filtro `assignedUserId`, y
 * nada se bloquea ni se escribe antes de comprobar el alcance.
 */
describe('TicketsService — alcance «asignados» (D-2, SR4-06)', () => {
  const MINE = 'ticket-mine';
  const OTHER = 'ticket-other';
  const tech: JwtPayload = {
    sub: 'tech-001',
    email: 'tech@example.test',
    role: UserRole.TECHNICIAN,
    tenantId: 'tenant-001',
    schemaName: 'tenant_001',
    jti: 'jti-tech',
    type: 'tenant',
  };
  const rows: Record<
    string,
    { id: string; tenantId: string; status: TicketStatus; assignedUserId: string | null }
  > = {
    [MINE]: {
      id: MINE,
      tenantId: 'tenant-001',
      status: TicketStatus.OPEN,
      assignedUserId: 'tech-001',
    },
    [OTHER]: {
      id: OTHER,
      tenantId: 'tenant-001',
      status: TicketStatus.OPEN,
      assignedUserId: 'other-999',
    },
  };

  let findOne: jest.Mock;
  let save: jest.Mock;
  let query: jest.Mock;
  let andWhere: jest.Mock;
  let service: TicketsService;

  beforeEach(() => {
    jest.clearAllMocks();
    findOne = jest.fn(
      async (_entity: unknown, options: { where: { id: string } }) =>
        rows[options.where.id] ?? null,
    );
    save = jest.fn();
    query = jest.fn().mockResolvedValue(undefined);
    andWhere = jest.fn().mockReturnThis();
    const qb = {
      where: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      andWhere,
      getCount: jest.fn().mockResolvedValue(0),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getRawAndEntities: jest.fn().mockResolvedValue({ entities: [], raw: [] }),
    };
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, fn) =>
      fn({ manager: { findOne, save, createQueryBuilder: () => qb }, query }),
    );
    service = new TicketsService(
      {} as DataSource,
      { deriveBreachStatus: () => 'OK' } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { isSaturdayBusinessDay: async () => false } as never,
      {} as never,
      undefined,
      undefined,
    );
  });

  it('getById: el ticket propio se lee y el ajeno da 403', async () => {
    await expect(service.getById(MINE, tech, 'ASSIGNED')).resolves.toMatchObject({ id: MINE });
    await expect(service.getById(OTHER, tech, 'ASSIGNED')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.getById(OTHER, tech, 'ALL')).resolves.toMatchObject({ id: OTHER });
  });

  it('list con «asignados»: filtra por el actor e ignora `assignedUserId` del query (SR4-06)', async () => {
    await service.list(
      { page: 1, limit: 20, assignedUserId: '99999999-9999-4999-8999-999999999999' } as never,
      tech,
      'ASSIGNED',
      [],
    );
    expect(andWhere).toHaveBeenCalledWith('st.assigned_user_id = :actorId', {
      actorId: 'tech-001',
    });
    expect(andWhere).not.toHaveBeenCalledWith(
      'st.assigned_user_id = :assignedUserId',
      expect.anything(),
    );
  });

  it('list con «todos»: respeta el filtro `assignedUserId`', async () => {
    const assignedUserId = '99999999-9999-4999-8999-999999999999';
    await service.list({ page: 1, limit: 20, assignedUserId } as never, tech, 'ALL', []);
    expect(andWhere).toHaveBeenCalledWith('st.assigned_user_id = :assignedUserId', {
      assignedUserId,
    });
    expect(andWhere).not.toHaveBeenCalledWith('st.assigned_user_id = :actorId', expect.anything());
  });

  it('update sobre un ticket ajeno: 403 sin tomar el bloqueo ni escribir', async () => {
    await expect(
      service.update(OTHER, { description: 'x' } as never, tech, 'ASSIGNED'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(findOne).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ lock: expect.anything() }),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it('transición sobre un ticket ajeno: 403 sin bloqueo ni escritura; inexistente: 404', async () => {
    await expect(
      service.transitionStatus(
        OTHER,
        { status: TicketStatus.IN_PROGRESS } as never,
        tech,
        'ASSIGNED',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(findOne).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ lock: expect.anything() }),
    );
    expect(save).not.toHaveBeenCalled();
    await expect(
      service.transitionStatus(
        'no-existe',
        { status: TicketStatus.IN_PROGRESS } as never,
        tech,
        'ASSIGNED',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
