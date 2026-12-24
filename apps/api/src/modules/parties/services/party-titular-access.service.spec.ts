import { Logger } from '@nestjs/common';
import { PartyStatus, PartyType } from '@iwana/shared';
import type { Party } from '../entities/party.entity';
import { PartyTitularAccessService } from './party-titular-access.service';

describe('PartyTitularAccessService — listado', () => {
  const createdAt = new Date('2026-01-01');
  const party = (id: string) =>
    ({
      id,
      status: PartyStatus.ACTIVE,
      partyType: PartyType.NATURAL,
      displayName: 'Nombre sintético',
      documentNumber: '10000001',
      createdAt,
      updatedAt: createdAt,
    }) as Party;
  const marks = {
    activeMarks: jest.fn(async () => ({ blocked: ['DATOS_BLOQUEADOS'] })),
    partyIdsWithActiveMark: jest.fn(async () => ['blocked']),
  };
  const audit = { logWithin: jest.fn() };
  const service = new PartyTitularAccessService({} as never, marks as never, audit as never);
  const qr = { manager: {}, query: jest.fn(async () => [{ id: 'blocked' }]) } as never;
  const reader = (permissions: string[]) => ({ userId: 'usr', role: 'ADMIN', permissions });

  beforeEach(() => jest.clearAllMocks());

  it('sin privacy.read restringe la fila, la oculta de los filtros y no deja constancia', async () => {
    const guard = service.listGuard(reader(['parties.read']));

    await expect(guard.unmatchable(qr)).resolves.toEqual(['blocked']);
    const rows = await guard.serve(qr, [party('blocked'), party('open')]);

    expect(rows[0]).toEqual({
      id: 'blocked',
      status: PartyStatus.ACTIVE,
      partyType: PartyType.NATURAL,
      createdAt,
      updatedAt: createdAt,
      privacyRestricted: true,
    });
    expect(rows[1]).toMatchObject({ privacyRestricted: false, displayName: 'Nombre sintético' });
    expect(audit.logWithin).not.toHaveBeenCalled();
  });

  it('con privacy.read entrega todo y deja una sola constancia por consulta', async () => {
    const guard = service.listGuard(reader(['privacy.read']));

    await expect(guard.unmatchable(qr)).resolves.toEqual([]);
    const rows = await guard.serve(qr, [party('blocked'), party('open')]);

    expect(rows.every((row) => !row.privacyRestricted)).toBe(true);
    expect(audit.logWithin).toHaveBeenCalledTimes(1);
  });

  it('si no puede registrar responde 503 y el log no arrastra el error', async () => {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    audit.logWithin.mockRejectedValueOnce(new Error('dato-sintetico-en-el-error'));

    await expect(
      service.listGuard(reader(['privacy.read'])).serve(qr, [party('blocked')]),
    ).rejects.toMatchObject({ response: { code: 'PRIVACY_AUDIT_UNAVAILABLE' } });

    expect(log).toHaveBeenCalledWith(expect.stringContaining('recurso=PartyList'));
    expect(JSON.stringify(log.mock.calls)).not.toContain('dato-sintetico-en-el-error');
    log.mockRestore();
  });
});
