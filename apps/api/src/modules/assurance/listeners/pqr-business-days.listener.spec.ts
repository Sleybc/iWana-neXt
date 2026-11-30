import { In, Not } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';
import { TicketStatus, TicketType } from '@iwana/shared';
import { PqrBusinessDaysListener } from './pqr-business-days.listener';

jest.mock('@iwana/db', () => {
  const actual = jest.requireActual('@iwana/db') as Record<string, unknown>;
  return { ...actual, runInTenantSchema: jest.fn() };
});

describe('PqrBusinessDaysListener (spec 2026-11-29 §3.7)', () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const schemaName = 'tenant_demo';
  const pqrBusinessDays = { isSaturdayBusinessDay: jest.fn() };
  const deadlineShorten = { shortenWithManager: jest.fn() };
  const manager = { find: jest.fn() };
  const listener = new PqrBusinessDaysListener(
    {} as never,
    pqrBusinessDays as never,
    deadlineShorten as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    (runInTenantSchema as jest.Mock).mockImplementation(async (_ds, _schema, fn) =>
      fn({ manager }),
    );
  });

  it('bloquea las PQR abiertas del tenant en orden y aplica la regla del menor plazo a cada una', async () => {
    pqrBusinessDays.isSaturdayBusinessDay.mockResolvedValue(true);
    const tickets = [{ id: 'a' }, { id: 'b' }];
    manager.find.mockResolvedValue(tickets);
    deadlineShorten.shortenWithManager
      .mockResolvedValueOnce({ slaResolveByAt: new Date() })
      .mockResolvedValueOnce(null);

    await listener.onSaturdayChanged({ tenantId, schemaName });

    expect(pqrBusinessDays.isSaturdayBusinessDay).toHaveBeenCalledWith({ tenantId, schemaName });
    expect(runInTenantSchema).toHaveBeenCalledWith(
      expect.anything(),
      schemaName,
      expect.any(Function),
    );
    expect(manager.find).toHaveBeenCalledWith(expect.anything(), {
      where: {
        type: TicketType.PQR,
        status: Not(In([TicketStatus.CANCELLED, TicketStatus.CLOSED, TicketStatus.RESOLVED])),
        tenantId,
      },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    expect(deadlineShorten.shortenWithManager).toHaveBeenNthCalledWith(1, manager, tickets[0], {
      saturdayIsBusinessDay: true,
    });
    expect(deadlineShorten.shortenWithManager).toHaveBeenNthCalledWith(2, manager, tickets[1], {
      saturdayIsBusinessDay: true,
    });
  });

  it('con el sábado cerrado pasa el calendario sin sábado; la regla no alarga nada', async () => {
    pqrBusinessDays.isSaturdayBusinessDay.mockResolvedValue(false);
    manager.find.mockResolvedValue([{ id: 'a' }]);
    deadlineShorten.shortenWithManager.mockResolvedValue(null);

    await listener.onSaturdayChanged({ tenantId, schemaName });

    expect(deadlineShorten.shortenWithManager).toHaveBeenCalledWith(
      manager,
      { id: 'a' },
      {
        saturdayIsBusinessDay: false,
      },
    );
  });
});
