import { PqrCunService } from './pqr-cun.service';

const tenantId = '11111111-1111-4111-8111-111111111111';
const ticketId = '22222222-2222-4222-8222-222222222222';

function settingsWith(code: string | null) {
  return { getPqrOperatorCode: jest.fn().mockResolvedValue(code) };
}

/** Responde por SQL: conteo de pendientes compuestos, contador y el resto vacío. */
function fakeManager(lastSeq: string, composed = 0) {
  return {
    query: jest.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes('WITH composed')) return [{ total: composed }];
      if (sql.includes('pqr_cun_counters')) return [{ last_seq: lastSeq }];
      return [];
    }),
  };
}

function callTo(manager: ReturnType<typeof fakeManager>, fragment: string) {
  return manager.query.mock.calls.find(([sql]) => sql.includes(fragment));
}

describe('PqrCunService.reserve', () => {
  it('reserva el siguiente consecutivo del año de Bogotá y compone el CUN si hay IO', async () => {
    const manager = fakeManager('7');
    const result = await new PqrCunService(settingsWith('0042') as never).reserve(
      manager as never,
      tenantId,
      ticketId,
      new Date('2026-11-30T15:00:00Z'),
      '0042',
    );

    expect(result).toEqual({ year: 2026, seq: 7, cun: '0042260000000007' });
    const counter = callTo(manager, 'pqr_cun_counters')!;
    expect(counter[0]).toMatch(/ON CONFLICT \(tenant_id, year\) DO UPDATE/u);
    expect(counter[1]).toEqual([tenantId, 2026]);
    expect(callTo(manager, 'SET pqr_cun_year')![1]).toEqual([
      2026,
      7,
      '0042260000000007',
      ticketId,
      tenantId,
    ]);
  });

  it('con IO compone los pendientes después del contador y con el candado de la empresa', async () => {
    const manager = fakeManager('8', 1);
    await new PqrCunService(settingsWith('0042') as never).reserve(
      manager as never,
      tenantId,
      ticketId,
      new Date('2026-11-30T15:00:00Z'),
      '0042',
    );

    const order = manager.query.mock.calls.map(([sql]) =>
      sql.includes('pg_advisory_xact_lock')
        ? 'candado'
        : sql.includes('WITH composed')
          ? 'pendientes'
          : sql.includes('pqr_cun_counters')
            ? 'contador'
            : 'ticket',
    );
    expect(order).toEqual(['contador', 'candado', 'pendientes', 'ticket']);
    expect(callTo(manager, 'pg_advisory_xact_lock')![1]).toEqual([tenantId]);
    expect(callTo(manager, 'WITH composed')![1]).toEqual([tenantId, '0042']);
  });

  it('sin IO reserva el consecutivo, deja el CUN pendiente y no toca otros pendientes', async () => {
    const manager = fakeManager('1');
    const result = await new PqrCunService(settingsWith(null) as never).reserve(
      manager as never,
      tenantId,
      ticketId,
      new Date('2026-11-30T15:00:00Z'),
      null,
    );

    expect(result).toEqual({ year: 2026, seq: 1, cun: null });
    expect(callTo(manager, 'WITH composed')).toBeUndefined();
    expect(callTo(manager, 'pg_advisory_xact_lock')).toBeUndefined();
    expect(callTo(manager, 'SET pqr_cun_year')![1]).toEqual([2026, 1, null, ticketId, tenantId]);
  });

  it('la última hora del 31 de diciembre en Bogotá cuenta para ese año, no para el siguiente', async () => {
    const result = await new PqrCunService(settingsWith('0042') as never).reserve(
      fakeManager('3') as never,
      tenantId,
      ticketId,
      new Date('2027-01-01T04:30:00Z'),
      '0042',
    );

    expect(result).toEqual({ year: 2026, seq: 3, cun: '0042260000000003' });
  });
});

describe('PqrCunService.reserve no consulta el IO', () => {
  it('usa el IO recibido y no llama al puerto con el contador bloqueado', async () => {
    const settings = settingsWith('9999');
    await new PqrCunService(settings as never).reserve(
      fakeManager('2') as never,
      tenantId,
      ticketId,
      new Date('2026-11-30T15:00:00Z'),
      '0042',
    );

    expect(settings.getPqrOperatorCode).not.toHaveBeenCalled();
  });
});

describe('PqrCunService.operatorCode', () => {
  it('lee el IO de la empresa por el puerto', async () => {
    const settings = settingsWith('0042');

    await expect(new PqrCunService(settings as never).operatorCode(tenantId)).resolves.toBe('0042');
    expect(settings.getPqrOperatorCode).toHaveBeenCalledWith(tenantId);
  });
});

describe('PqrCunService.composePending', () => {
  it('sin IO no toca ninguna PQR', async () => {
    const manager = { query: jest.fn() };

    const composed = await new PqrCunService(settingsWith(null) as never).composePending(
      manager as never,
      tenantId,
    );

    expect(composed).toBe(0);
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('compone los pendientes en un solo UPDATE parametrizado y devuelve el conteo', async () => {
    const manager = fakeManager('0', 2);

    const composed = await new PqrCunService(settingsWith('0042') as never).composePending(
      manager as never,
      tenantId,
    );

    expect(composed).toBe(2);
    expect(manager.query).toHaveBeenCalledTimes(2);
    expect(manager.query.mock.calls[0]![0]).toMatch(
      /pg_advisory_xact_lock\(hashtext\('pqr_cun:' \|\| \$1\)\)/u,
    );
    const [sql, params] = manager.query.mock.calls[1]!;
    expect(sql).toMatch(/pqr_cun IS NULL/u);
    expect(sql).toMatch(/lpad\(\(pqr_cun_year % 100\)::text, 2, '0'\)/u);
    expect(sql).toMatch(/lpad\(pqr_cun_seq::text, 10, '0'\)/u);
    expect(sql).toMatch(/BETWEEN 1 AND 9999999999/u);
    expect(sql).not.toContain('0042');
    expect(params).toEqual([tenantId, '0042']);
  });

  it('rechaza un IO mal formado antes de escribir', async () => {
    const manager = { query: jest.fn() };

    await expect(
      new PqrCunService(settingsWith('12a4') as never).composePending(manager as never, tenantId),
    ).rejects.toThrow(/IO/u);
    expect(manager.query).not.toHaveBeenCalled();
  });
});
