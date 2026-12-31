import { ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { TenantContext } from '@iwana/db';
import { QueryFailedError, type EntityManager, type QueryRunner } from 'typeorm';
import { CrmPersonalDataErasureAdapter } from './crm-personal-data-erasure.adapter';

function queryFailed(code: string): QueryFailedError {
  const driverError = Object.assign(new Error('fallo sintético del driver'), { code });
  return new QueryFailedError(
    'SELECT 1 FROM "tabla" WHERE "id" = $1',
    ['valor-sensible'],
    driverError,
  );
}

function participant() {
  return {
    resolveScope: jest.fn().mockResolvedValue(undefined),
    plan: jest.fn().mockResolvedValue([]),
    apply: jest.fn().mockResolvedValue([]),
  };
}

describe('CrmPersonalDataErasureAdapter — errores de participantes', () => {
  const target = { requestId: 'req-1', partyId: null, requesterDocumentHmac: null };
  let qr: { isTransactionActive: boolean; query: jest.Mock };
  let manager: EntityManager;
  let crm: ReturnType<typeof participant> & {
    findSubscriberIds: jest.Mock;
    findExpedientesByDocument: jest.Mock;
    findUnlinkedSubscribers: jest.Mock;
    findScopeIds: jest.Mock;
  };
  let party: ReturnType<typeof participant> & {
    findScopeIds: jest.Mock;
    hasSupplierRole: jest.Mock;
  };
  let users: ReturnType<typeof participant> & {
    findUserIds: jest.Mock;
    activeAccountCount: jest.Mock;
  };
  let wfm: ReturnType<typeof participant>;
  let adapter: CrmPersonalDataErasureAdapter;
  let loggerError: jest.SpyInstance;

  beforeEach(() => {
    qr = { isTransactionActive: true, query: jest.fn().mockResolvedValue([]) };
    manager = { queryRunner: qr as unknown as QueryRunner } as unknown as EntityManager;
    crm = {
      ...participant(),
      findSubscriberIds: jest.fn().mockResolvedValue([]),
      findExpedientesByDocument: jest.fn().mockResolvedValue([]),
      findUnlinkedSubscribers: jest.fn().mockResolvedValue([]),
      findScopeIds: jest.fn().mockResolvedValue([]),
    };
    party = {
      ...participant(),
      findScopeIds: jest.fn().mockResolvedValue([]),
      hasSupplierRole: jest.fn().mockResolvedValue(false),
    };
    users = {
      ...participant(),
      findUserIds: jest.fn().mockResolvedValue([]),
      activeAccountCount: jest.fn().mockResolvedValue(0),
    };
    wfm = participant();
    const suppliers = {
      ...participant(),
      hasSupplierProfile: jest.fn().mockResolvedValue(false),
    };
    adapter = new CrmPersonalDataErasureAdapter(
      crm as never,
      party as never,
      users as never,
      wfm as never,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      suppliers as never,
      participant() as never,
      undefined,
      participant() as never,
    );
    loggerError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => loggerError.mockRestore());

  it.each([
    ['22P02', 'valor de enum inválido'],
    ['42P01', 'tabla ausente'],
    ['42703', 'columna ausente'],
    ['42883', 'operador entre tipos incompatibles'],
  ])('convierte un fallo SQL %s (%s) del alcance en un 503 con código de dominio', async (code) => {
    wfm.resolveScope.mockRejectedValueOnce(queryFailed(code));

    const error = await adapter.plan(target, { manager }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
      code: 'PRIVACY_ERASURE_PARTICIPANT_UNAVAILABLE',
    });
  });

  it('devuelve ordenados los expedientes del documento', async () => {
    crm.findExpedientesByDocument.mockResolvedValue(
      ['exp-3', 'exp-1'].map((id) => ({ id, own: true, anonymized: false })),
    );
    const plan = await adapter.plan({ ...target, requesterDocumentHmac: 'hmac-a' }, { manager });
    expect(plan.candidateExpedienteIds).toEqual(['exp-1', 'exp-3']);
  });

  it('toma las fichas después de suscriptores y expedientes, y relee sin tomar nada más', async () => {
    const steps: string[] = [];
    crm.findScopeIds.mockImplementation(async (_qr, _scope, lock: boolean) => {
      steps.push(lock ? 'alcance' : 'relectura');
      return ['exp-1'];
    });
    party.findScopeIds.mockImplementation(async () => {
      steps.push('fichas');
      return [];
    });

    await adapter.lockScope({ ...target, partyId: 'party-1' }, { manager });

    expect(steps).toEqual(['alcance', 'fichas', 'relectura']);
  });

  it('falla si durante la espera apareció otro expediente', async () => {
    crm.findScopeIds.mockResolvedValueOnce(['exp-1']).mockResolvedValueOnce(['exp-1', 'exp-2']);

    await expect(adapter.lockScope(target, { manager })).rejects.toMatchObject({
      response: { code: 'PRIVACY_ERASURE_CANDIDATES_CHANGED' },
    });
  });

  it('falla cerrado cuando no se registró el participante fiscal', async () => {
    const adapterWithoutBilling = new CrmPersonalDataErasureAdapter(
      crm as never,
      participant() as never,
      users as never,
      wfm as never,
      participant() as never,
      participant() as never,
      participant() as never,
      undefined,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      undefined,
      participant() as never,
    );

    const error = await adapterWithoutBilling
      .plan(target, { manager })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
      code: 'PRIVACY_ERASURE_PARTICIPANT_UNAVAILABLE',
    });
  });

  it('registra participante, fase y SQLSTATE sin stack ni parámetros de la consulta', async () => {
    wfm.plan.mockRejectedValueOnce(queryFailed('42703'));

    await expect(adapter.plan(target, { manager })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(loggerError).toHaveBeenCalledTimes(1);
    const [message] = loggerError.mock.calls[0] as [string];
    expect(message).toContain('participant=wfm');
    expect(message).toContain('phase=plan');
    expect(message).toContain('sqlstate=42703');
    expect(loggerError.mock.calls[0]).toHaveLength(1);
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain('valor-sensible');
  });

  it('aplica la misma conversión cuando el fallo ocurre al anonimizar', async () => {
    wfm.apply.mockRejectedValueOnce(queryFailed('42P01'));

    await expect(
      adapter.anonymize({ ...target, expedienteIds: [], actorId: 'actor-1' }, { manager }),
    ).rejects.toMatchObject({
      response: { code: 'PRIVACY_ERASURE_PARTICIPANT_UNAVAILABLE' },
    });
  });

  it('propaga sin cambios un error que no es de esquema', async () => {
    const unexpected = new Error('fallo inesperado');
    wfm.resolveScope.mockRejectedValueOnce(unexpected);

    await expect(adapter.plan(target, { manager })).rejects.toBe(unexpected);
    expect(loggerError).not.toHaveBeenCalled();
  });

  it('propaga sin cambios un fallo SQL que no es esperable (p. ej. bloqueo)', async () => {
    const deadlock = queryFailed('40P01');
    wfm.resolveScope.mockRejectedValueOnce(deadlock);

    await expect(adapter.plan(target, { manager })).rejects.toBe(deadlock);
  });

  it('con alcance vacío devuelve conteos en cero sin bloqueos', async () => {
    const plan = await adapter.plan(target, { manager });

    expect(plan.candidateExpedienteIds).toEqual([]);
    expect(plan.blockers).toEqual([]);
    expect(Object.values(plan.counts).every((count) => count === 0)).toBe(true);
  });

  it('falla cerrado si falta el cableado de assurance, network o suppliers', () => {
    expect(
      () =>
        new CrmPersonalDataErasureAdapter(
          crm as never,
          participant() as never,
          users as never,
          wfm as never,
          participant() as never,
          participant() as never,
          participant() as never,
          participant() as never,
        ),
    ).toThrow('exige assurance, network, suppliers, migration e inventory');
  });

  it('falla cerrado si solo falta el participante de Inventario', () => {
    expect(
      () =>
        new CrmPersonalDataErasureAdapter(
          crm as never,
          participant() as never,
          users as never,
          wfm as never,
          participant() as never,
          participant() as never,
          participant() as never,
          participant() as never,
          participant() as never,
          participant() as never,
          participant() as never,
          participant() as never,
        ),
    ).toThrow('exige assurance, network, suppliers, migration e inventory');
  });

  it('falla cerrado si solo falta el participante de importación', () => {
    expect(
      () =>
        new CrmPersonalDataErasureAdapter(
          crm as never,
          participant() as never,
          users as never,
          wfm as never,
          participant() as never,
          participant() as never,
          participant() as never,
          participant() as never,
          participant() as never,
          participant() as never,
          participant() as never,
          undefined,
          {} as never,
          participant() as never,
        ),
    ).toThrow('exige assurance, network, suppliers, migration e inventory');
  });

  const inTenant = <T>(operation: () => Promise<T>): Promise<T> =>
    TenantContext.run({ tenantId: 'tenant-1', tenantSlug: 'uno', schemaName: 't' }, operation);
  const withStorage = (deleteObject: jest.Mock) =>
    new CrmPersonalDataErasureAdapter(
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      undefined,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      { deleteObject } as never,
      participant() as never,
    );

  it('removeFiles borra cada clave, propaga el fallo y sin storage no da por borrado nada', async () => {
    const deleteObject = jest.fn().mockResolvedValue(undefined);
    await inTenant(() => withStorage(deleteObject).removeFiles(['t/a', 't/b']));
    expect(deleteObject.mock.calls).toEqual([['t/a'], ['t/b']]);
    // Dos puntos dentro de un nombre no son un segmento «..».
    await inTenant(() => withStorage(deleteObject).removeFiles(['t/a..pdf']));
    expect(deleteObject).toHaveBeenLastCalledWith('t/a..pdf');
    const failing = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new Error('storage caído'));
    await expect(
      inTenant(() => withStorage(failing).removeFiles(['t/a', 't/b', 't/c'])),
    ).rejects.toThrow('storage caído');
    expect(loggerError).toHaveBeenCalledWith('Borrado de archivos incompleto: 1 de 3 borrados.');
    await expect(inTenant(() => adapter.removeFiles(['t/a']))).rejects.toThrow(/requiere storage/u);
    await expect(adapter.removeFiles([])).resolves.toBeUndefined();
  });

  it.each(['otro/b', 't/../otro/b', 't-otro/b'])(
    'removeFiles con la clave %s no borra ninguna',
    async (foreign) => {
      const deleteObject = jest.fn();
      await expect(
        inTenant(() => withStorage(deleteObject).removeFiles(['t/a', foreign])),
      ).rejects.toThrow(/fuera del schema/u);
      expect(deleteObject).not.toHaveBeenCalled();
    },
  );

  it('anonymize devuelve cada clave de los participantes una sola vez', async () => {
    const result = (fileKeys: string[]) => [
      { table: 't', category: 'FISCAL', selected: 1, changed: 1, residual: 0, fileKeys },
    ];
    crm.apply.mockResolvedValue(result(['t/a', 't/b', 't/a']));
    party.apply.mockResolvedValue(result(['t/b', 't/c']));
    const applied = await adapter.anonymize(
      { ...target, expedienteIds: [], actorId: 'actor-1' },
      { manager },
    );
    expect(applied.fileKeys).toEqual(['t/a', 't/b', 't/c']);
  });
});

describe('CrmPersonalDataErasureAdapter — alcance explícito de prospecto (H-EXP B2-R2)', () => {
  const prospectId = 'aaaaaaaa-1111-4111-8111-111111111111';
  const baseTarget = {
    requestId: 'req-prospecto',
    partyId: null,
    requesterDocumentHmac: null,
    prospectExpedienteId: prospectId,
  };
  const cleanRow = {
    id: prospectId,
    status: 'DESCARTADO',
    has_subscriber: false,
    has_contract: false,
  };

  function prospectHarness(row: Record<string, unknown> | null) {
    const localQr = {
      isTransactionActive: true,
      query: jest.fn(async (sql: string) => {
        if (typeof sql === 'string' && sql.includes('FROM expediente_records')) {
          return row ? [row] : [];
        }
        return [];
      }),
    };
    const localManager = {
      queryRunner: localQr as unknown as QueryRunner,
    } as unknown as EntityManager;
    const localCrm = {
      ...participant(),
      findSubscriberIds: jest.fn().mockResolvedValue([]),
      findExpedientesByDocument: jest.fn(),
    };
    const localUsers = {
      ...participant(),
      findUserIds: jest.fn().mockResolvedValue([]),
      activeAccountCount: jest.fn().mockResolvedValue(0),
    };
    const localSuppliers = {
      ...participant(),
      hasSupplierProfile: jest.fn().mockResolvedValue(false),
    };
    const localAdapter = new CrmPersonalDataErasureAdapter(
      localCrm as never,
      participant() as never,
      localUsers as never,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      participant() as never,
      localSuppliers as never,
      participant() as never,
      undefined,
      participant() as never,
    );
    return { localQr, localManager, localCrm, localAdapter };
  }

  it('plan toma solo el expediente del prospecto sin ampliar por HMAC', async () => {
    const { localManager, localCrm, localAdapter } = prospectHarness(cleanRow);
    const withHmac = { ...baseTarget, requesterDocumentHmac: 'hmac-ajeno' };

    const plan = await localAdapter.plan(withHmac, { manager: localManager });

    expect(plan.candidateExpedienteIds).toEqual([prospectId]);
    expect(plan.blockers).toEqual([]);
    expect(localCrm.findExpedientesByDocument).not.toHaveBeenCalled();
  });

  it('anonymize valida y anonimiza solo el expediente del alcance', async () => {
    const { localManager, localAdapter } = prospectHarness(cleanRow);

    const result = await localAdapter.anonymize(
      { ...baseTarget, expedienteIds: [prospectId], actorId: 'actor-1' },
      { manager: localManager },
    );

    expect(result.changedRows).toBe(0);
    expect(result.categories).toEqual([]);
  });

  it('un contrato sobrevenido entre plan y anonymize bloquea sin cambios', async () => {
    const contractedRow = { ...cleanRow, has_subscriber: true, has_contract: true };
    const { localManager, localAdapter } = prospectHarness(contractedRow);

    const plan = await localAdapter.plan(baseTarget, { manager: localManager });
    expect(plan.blockers).toEqual(['UNRECONCILED_TITULAR']);

    const error = await localAdapter
      .anonymize(
        { ...baseTarget, expedienteIds: [prospectId], actorId: 'actor-1' },
        { manager: localManager },
      )
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'PRIVACY_ERASURE_UNRECONCILED_TITULAR',
    });
  });

  it('un prospecto no descartado bloquea sin cambios', async () => {
    const activeRow = { ...cleanRow, status: 'CONTACTADO' };
    const { localManager, localAdapter } = prospectHarness(activeRow);

    const plan = await localAdapter.plan(baseTarget, { manager: localManager });
    expect(plan.blockers).toEqual(['UNRECONCILED_TITULAR']);
  });
});
