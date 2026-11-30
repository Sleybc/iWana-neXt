import { PqrDeadlineType } from '@iwana/shared';
import { PqrService } from './pqr.service';

describe('PqrService.moveInitialDeadline (spec 2026-11-29 §3.2.2)', () => {
  it('mueve el plazo del registro INITIAL_RESPONSE de la empresa, también si ya está resuelto', async () => {
    const qb = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const manager = { createQueryBuilder: jest.fn(() => qb) };
    const deadlineAt = new Date('2026-12-19T04:59:59.999Z');

    await new PqrService({} as never).moveInitialDeadline(
      manager as never,
      'ticket-1',
      'tenant-1',
      deadlineAt,
    );

    expect(qb.set).toHaveBeenCalledWith({ deadlineAt });
    expect(qb.where).toHaveBeenCalledWith('ticket_id = :ticketId', { ticketId: 'ticket-1' });
    expect(qb.andWhere).toHaveBeenCalledWith('tenant_id = :tenantId', { tenantId: 'tenant-1' });
    expect(qb.andWhere).toHaveBeenCalledWith('deadline_type = :deadlineType', {
      deadlineType: PqrDeadlineType.INITIAL_RESPONSE,
    });
    expect(qb.andWhere).not.toHaveBeenCalledWith(expect.stringMatching(/resolved_at/u));
    expect(qb.set).not.toHaveBeenCalledWith(
      expect.objectContaining({ resolvedAt: expect.anything() }),
    );
  });
});
