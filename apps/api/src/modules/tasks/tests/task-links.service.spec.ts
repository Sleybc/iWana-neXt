import { ForbiddenException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import {
  AccessPermissionKey as P,
  ExecutionOrderStatus,
  ScheduleEventStatus,
  TaskResponsibleType,
  VisitRequestStatus,
} from '@iwana/shared';
import type { AssuranceTicketReferenceReadPort } from '../../assurance/ports/assurance-ticket-reference-read.port';
import { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { WfmTaskVisitReadAdapter } from '../../wfm/ports/wfm-task-visit-read.adapter';
import type { WfmTaskVisitReadPort } from '../../wfm/ports/wfm-task-visit-read.port';
import { TaskLinksService } from '../services/task-links.service';
import { TasksController } from '../tasks.controller';

jest.mock('otplib', () => ({
  TOTP: class {},
  NobleCryptoPlugin: class {},
  ScureBase32Plugin: class {},
}));

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  TenantContext: {
    getOrThrow: jest.fn().mockReturnValue({ tenantId: 'tenant-001', schemaName: 'tenant_001' }),
  },
  runInTenantSchema: jest.fn(),
}));

const actor = { sub: 'user-me' } as JwtPayload;
const task = {
  id: 'task-001',
  tenantId: 'tenant-001',
  responsibleType: TaskResponsibleType.USER,
  responsibleRefId: 'user-me',
  ticketId: 'ticket-001',
};
const ALL = new Set<string>([
  P.WFM_DISPATCH_READ,
  P.WFM_SCHEDULE_READ,
  P.WFM_VISIT_REQUESTS_READ,
  P.OPERATIONS_EXECUTION_ORDERS_READ,
  P.ASSURANCE_TICKETS_READ,
]);
const appointment = {
  scheduleEventId: 'event-001',
  status: ScheduleEventStatus.SCHEDULED,
  scheduledStartAt: new Date('2099-01-02T13:00:00Z'),
  assignedUserId: 'user-other',
  removed: false,
};
const order = {
  id: 'order-001',
  executionOrderNumber: 'OTE-1',
  status: ExecutionOrderStatus.ASSIGNED,
  scheduleEventId: 'event-001',
  assignedTechnicianId: 'user-other',
  assignedCrewId: null,
};

describe('TaskLinksService (C11)', () => {
  let visits: jest.Mocked<WfmTaskVisitReadPort>;
  let tickets: jest.Mocked<AssuranceTicketReferenceReadPort>;
  let find: jest.Mock;
  let service: TaskLinksService;

  beforeEach(() => {
    find = jest.fn().mockResolvedValue([order]);
    (runInTenantSchema as jest.Mock)
      .mockReset()
      .mockImplementation(async (_ds, _schema, work) => work({ manager: { find } }));
    visits = {
      findCurrentVisit: jest.fn().mockResolvedValue({
        visitRequestId: 'visit-001',
        status: VisitRequestStatus.SCHEDULED,
        appointment,
      }),
      findAppointment: jest.fn().mockResolvedValue(appointment),
    } as unknown as jest.Mocked<WfmTaskVisitReadPort>;
    tickets = {
      findTicketReference: jest.fn().mockResolvedValue({ id: 'ticket-001', number: 'TCK-1' }),
      findAssignedTicketReference: jest.fn().mockResolvedValue(null),
    } as unknown as jest.Mocked<AssuranceTicketReferenceReadPort>;
    service = new TaskLinksService({} as DataSource, visits, tickets);
  });

  const resolve = (permissions: ReadonlySet<string>, overrides = {}) =>
    service.resolve({ ...task, ...overrides } as never, actor, permissions);

  it.each([
    ['visit', () => visits.findCurrentVisit.mockRejectedValue(new Error('x'))],
    ['executionOrder', () => find.mockRejectedValue(new Error('x'))],
    ['supportTicket', () => tickets.findTicketReference.mockRejectedValue(new Error('x'))],
  ] as const)('un fallo deja UNAVAILABLE solo el bloque %s', async (block, fail) => {
    fail();
    const links = await resolve(ALL);
    for (const key of ['visit', 'executionOrder', 'supportTicket'] as const) {
      expect(links[key].state).toBe(key === block ? 'UNAVAILABLE' : 'FOUND');
    }
  });

  it('sin solicitud, un fallo de la orden o de la cita directa nunca es «no hay visita»', async () => {
    visits.findCurrentVisit.mockResolvedValue(null);
    find.mockRejectedValue(new Error('x'));
    expect((await resolve(ALL)).visit).toEqual({ state: 'UNAVAILABLE' });

    find.mockResolvedValue([order]);
    visits.findAppointment.mockRejectedValue(new Error('x'));
    expect((await resolve(ALL)).visit).toEqual({ state: 'UNAVAILABLE' });
  });

  it('quien no es responsable ni tiene permisos no consulta nada', async () => {
    const links = await resolve(new Set(), { responsibleRefId: 'user-other' });
    expect(links).toEqual({
      visit: { state: 'HIDDEN' },
      executionOrder: { state: 'HIDDEN' },
      supportTicket: { state: 'HIDDEN' },
    });
    expect(runInTenantSchema).not.toHaveBeenCalled();
  });

  it('el responsable sin permisos recibe el resumen sin identificadores', async () => {
    const links = await resolve(new Set());
    expect(links.visit).toEqual({
      state: 'FOUND',
      requestStatus: 'SCHEDULED',
      appointmentStatus: 'SCHEDULED',
      scheduledStartAt: '2099-01-02T13:00:00.000Z',
      visitRequestId: null,
      scheduleEventId: null,
    });
    expect(links.executionOrder).toEqual({
      state: 'FOUND',
      number: 'OTE-1',
      status: 'ASSIGNED',
      id: null,
      total: null,
    });
    expect(links.supportTicket).toEqual({ state: 'HIDDEN' });
    expect(tickets.findTicketReference).not.toHaveBeenCalled();
  });

  it.each([
    ['agenda sin despacho, cita ajena', [P.WFM_SCHEDULE_READ], 'user-other', null, null],
    ['agenda sin despacho, cita propia', [P.WFM_SCHEDULE_READ], 'user-me', 'event-001', null],
    ['solicitudes sin despacho', [P.WFM_VISIT_REQUESTS_READ], 'user-me', null, null],
    ['despacho sin agenda', [P.WFM_DISPATCH_READ], 'user-me', null, null],
  ] as const)('ids de la visita: %s', async (_case, perms, assignee, eventId, requestId) => {
    visits.findCurrentVisit.mockResolvedValue({
      visitRequestId: 'visit-001',
      status: VisitRequestStatus.SCHEDULED,
      appointment: { ...appointment, assignedUserId: assignee },
    });
    expect((await resolve(new Set(perms))).visit).toMatchObject({
      scheduleEventId: eventId,
      visitRequestId: requestId,
    });
  });

  it.each([
    ['suya', { assignedTechnicianId: 'user-me' }, 'order-001'],
    ['ajena', {}, null],
    ['sin técnico ni cuadrilla', { assignedTechnicianId: null }, 'order-001'],
    ['sin técnico y en CREATED', { assignedTechnicianId: null, status: 'CREATED' }, null],
    ['de una cuadrilla', { assignedTechnicianId: null, assignedCrewId: 'crew' }, null],
  ] as const)('id de la orden con read_assigned: %s', async (_case, overrides, id) => {
    find.mockResolvedValue([{ ...order, ...overrides }]);
    const links = await resolve(new Set([P.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED]));
    expect(links.executionOrder).toMatchObject({ state: 'FOUND', id });
  });

  it('la vigente es la no terminal y, si no hay, la más reciente', async () => {
    const done = { ...order, id: 'new', status: ExecutionOrderStatus.COMPLETED };
    find.mockResolvedValue([done, order]);
    expect((await resolve(ALL)).executionOrder).toMatchObject({ id: 'order-001', total: 2 });
    find.mockResolvedValue([done, { ...done, id: 'old' }]);
    expect((await resolve(ALL)).executionOrder).toMatchObject({ id: 'new' });
    expect(find.mock.calls[0]![1].where).toMatchObject({ isAnnulled: false });
  });

  it('sin nada vinculado responde NONE; con read_assigned el caso ajeno responde HIDDEN', async () => {
    visits.findCurrentVisit.mockResolvedValue(null);
    find.mockResolvedValue([]);
    expect(await resolve(ALL, { ticketId: null })).toEqual({
      visit: { state: 'NONE' },
      executionOrder: { state: 'NONE' },
      supportTicket: { state: 'NONE' },
    });
    const links = await resolve(new Set([P.ASSURANCE_TICKETS_READ_ASSIGNED]));
    expect(links.supportTicket).toEqual({ state: 'HIDDEN' });
    expect(tickets.findAssignedTicketReference).toHaveBeenCalledWith(
      'ticket-001',
      'user-me',
      expect.anything(),
    );
  });

  it('el puerto de visitas no lleva al SQL un id que no es UUID (C11-12)', async () => {
    const qr = { query: jest.fn() };
    const adapter = new WfmTaskVisitReadAdapter();
    await expect(adapter.findCurrentVisit('x', qr as never)).resolves.toBeNull();
    await expect(adapter.findAppointment('x', qr as never)).resolves.toBeNull();
    expect(qr.query).not.toHaveBeenCalled();
  });

  it('403 sobre la tarea: el controlador no consulta otros módulos (C11-1)', async () => {
    const resolveLinks = jest.fn();
    const controller = new TasksController(
      {
        findReadableTask: jest.fn().mockRejectedValue(new ForbiddenException()),
      } as never,
      {} as never,
      { resolve: resolveLinks } as never,
    );
    await expect(controller.getLinks('task-001', actor, 'ASSIGNED', [])).rejects.toThrow(
      ForbiddenException,
    );
    expect(resolveLinks).not.toHaveBeenCalled();
  });

  it('solicitud y cita van en campos separados; retirada o ausente, appointmentStatus null', async () => {
    const request = { visitRequestId: 'visit-001', status: VisitRequestStatus.READY_TO_SCHEDULE };
    for (const value of [null, { ...appointment, removed: true }]) {
      visits.findCurrentVisit.mockResolvedValue({ ...request, appointment: value });
      expect((await resolve(ALL)).visit).toMatchObject({
        requestStatus: 'READY_TO_SCHEDULE',
        appointmentStatus: null,
        scheduledStartAt: null,
      });
    }
    visits.findCurrentVisit.mockResolvedValue(null);
    expect((await resolve(ALL)).visit).toMatchObject({
      requestStatus: null,
      appointmentStatus: 'SCHEDULED',
    });
    visits.findAppointment.mockResolvedValue({ ...appointment, removed: true });
    expect((await resolve(ALL)).visit).toEqual({ state: 'NONE' });
  });

  it.each([
    ['solo despacho', P.WFM_DISPATCH_READ, 'FOUND', 'HIDDEN'],
    ['solo órdenes', P.OPERATIONS_EXECUTION_ORDERS_READ, 'HIDDEN', 'FOUND'],
  ] as const)('no responsable con %s', async (_case, permission, visit, executionOrder) => {
    const links = await resolve(new Set([permission]), { responsibleRefId: 'user-other' });
    expect([links.visit.state, links.executionOrder.state]).toEqual([visit, executionOrder]);
  });

  it('un equipo con el mismo identificador no es el responsable', async () => {
    const links = await resolve(new Set(), { responsibleType: TaskResponsibleType.TEAM });
    expect([links.visit.state, links.executionOrder.state]).toEqual(['HIDDEN', 'HIDDEN']);
    expect(find).not.toHaveBeenCalled();
  });

  it('no responsable con read_assigned: ve su orden, sin total y sin la visita', async () => {
    const mine = { ...order, assignedTechnicianId: 'user-me' };
    find.mockResolvedValue([mine, { ...order, id: 'old', status: 'COMPLETED' }]);
    const links = await resolve(new Set([P.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED]), {
      responsibleRefId: 'user-other',
    });
    expect(links.executionOrder).toEqual({
      state: 'FOUND',
      number: 'OTE-1',
      status: 'ASSIGNED',
      id: 'order-001',
      total: null,
    });
    expect(links.visit).toEqual({ state: 'HIDDEN' });
    expect(visits.findCurrentVisit).not.toHaveBeenCalled();
  });

  it.each([
    ['sin orden', []],
    ['orden que no puede abrir', [order]],
  ])('no responsable con read_assigned y %s: HIDDEN', async (_case, orders) => {
    find.mockResolvedValue(orders);
    const links = await resolve(new Set([P.OPERATIONS_EXECUTION_ORDERS_READ_ASSIGNED]), {
      responsibleRefId: 'user-other',
    });
    expect(links.executionOrder).toEqual({ state: 'HIDDEN' });
  });
});
