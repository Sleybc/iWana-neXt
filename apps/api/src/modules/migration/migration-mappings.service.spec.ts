import { UnprocessableEntityException } from '@nestjs/common';
import { MigrationMappingsService } from './migration-mappings.service';
import { MigrationTitularDisclosure } from './migration-titular-disclosure';
import type {
  MigrationTitularLookupPort,
  MigrationTitularTarget,
} from './ports/migration-titular-lookup.port';

const TENANT = '00000000-0000-4000-8000-000000000001';
const CANDIDATE = '11111111-2222-4333-8444-555555555555';
const ACTOR = '00000000-0000-4000-8000-0000000000aa';
const LOOKUP_ACTOR = { id: ACTOR, role: 'ADMIN' };
const scope = { tenantId: TENANT, schemaName: 'tenant_test' };

const qr = { query: jest.fn(), manager: {} };

jest.mock('@iwana/db', () => ({
  runInTenantSchema: (_ds: unknown, _schema: string, fn: (runner: unknown) => unknown) => fn(qr),
}));

function mappingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '00000000-0000-4000-8000-0000000000bb',
    source_system: 'UISP',
    kind: 'TITULAR',
    external_value: '22',
    external_label: null,
    action: 'EQUIVALE',
    target_ref: CANDIDATE,
    created_at: new Date('2026-11-15T00:00:00Z'),
    updated_at: new Date('2026-11-15T00:00:00Z'),
    ...overrides,
  };
}

describe('MigrationMappingsService — equivalencia TITULAR (spec 2026-11-15 §2.1)', () => {
  let titularTarget: jest.Mock<Promise<MigrationTitularTarget | null>, [unknown, string, string]>;
  let lookup: jest.Mock;
  /** Suscriptor al que resuelve hoy el HMAC del documento del lote. */
  let resolvesTo: string | undefined;
  const crypto = {
    decryptPayload: jest.fn(() => ({ derived: { documentNumber: '1000000022' } })),
    documentHmac: jest.fn(() => 'HMAC-22'),
  };
  let service: MigrationMappingsService;
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const limiter = { consume: jest.fn() };
  const titularMonitor = { recordLookup: jest.fn().mockResolvedValue(undefined) };

  /** Respuestas de `qr.query` por SQL: titular en intermedias, INSERT/UPDATE y SELECT FOR UPDATE. */
  function queries(options: { staged: boolean; current?: Record<string, unknown> }) {
    qr.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes('FROM migration_staging_records')) {
        return options.staged ? [{ payload_encrypted: 'cifrado' }] : [];
      }
      if (sql.includes('FROM migration_mappings WHERE id = $1')) {
        return options.current ? [options.current] : [];
      }
      if (sql.startsWith('INSERT') || sql.trimStart().startsWith('INSERT')) {
        return [mappingRow({ external_label: params[3], target_ref: params[5] })];
      }
      if (sql.trimStart().startsWith('UPDATE')) {
        return [[mappingRow({ target_ref: params[3], external_label: params[5] })], 1];
      }
      return [];
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    resolvesTo = CANDIDATE;
    titularTarget = jest.fn().mockResolvedValue({
      subscriberId: CANDIDATE,
      externalId: null,
      restricted: false,
    });
    lookup = jest.fn(async () => ({
      suppressedHmacs: new Set<string>(),
      subscriberIdByHmac: new Map(resolvesTo ? [['HMAC-22', resolvesTo]] : []),
    }));
    limiter.consume.mockResolvedValue({ allowed: true });
    service = new MigrationMappingsService(
      {} as never,
      audit as never,
      { titularTarget, lookup } as unknown as MigrationTitularLookupPort,
      crypto as never,
      new MigrationTitularDisclosure(limiter as never, audit as never, titularMonitor as never),
    );
  });

  const create = (label: string | null = null) =>
    service.create(
      scope,
      {
        kind: 'TITULAR',
        externalValue: '22',
        externalLabel: label,
        action: 'EQUIVALE',
        targetRef: CANDIDATE,
      },
      LOOKUP_ACTOR,
      true,
    );

  async function expect422(promise: Promise<unknown>): Promise<void> {
    await expect(promise).rejects.toBeInstanceOf(UnprocessableEntityException);
    await promise.catch((error: UnprocessableEntityException) => {
      expect(error.getResponse()).toMatchObject({ code: 'MIGRATION_TITULAR_TARGET_INVALID' });
    });
    expect(qr.query.mock.calls.some(([sql]) => /INSERT|UPDATE migration/u.test(sql))).toBe(false);
  }

  it('422 si el titular del documento pidió la supresión y se cumplió (D11 v1.8)', async () => {
    queries({ staged: true });
    lookup.mockResolvedValueOnce({
      suppressedHmacs: new Set(['HMAC-22']),
      subscriberIdByHmac: new Map([['HMAC-22', CANDIDATE]]),
    });
    await expect422(create());
  });

  it('acepta el suscriptor al que resuelve el documento del lote; fuerza external_label null', async () => {
    queries({ staged: true });
    const mapping = await create('Nombre que no debe guardarse');
    expect(mapping.targetRef).toBe(CANDIDATE);
    expect(mapping.externalLabel).toBeNull();
    const stagedCall = qr.query.mock.calls.find(([sql]) =>
      sql.includes('migration_staging_records'),
    )!;
    expect(stagedCall[0]).toContain('purged_at IS NULL');
    expect(stagedCall[1]).toEqual([TENANT, 'uisp:client:22']);
    expect(crypto.documentHmac).toHaveBeenCalledWith('1000000022');
    expect(lookup).toHaveBeenCalledWith(qr, {
      tenantId: TENANT,
      documentHmacs: ['HMAC-22'],
      externalIds: [],
      suppressionCandidates: [expect.objectContaining({ documentHmac: 'HMAC-22' })],
      lockSuppressions: true,
    });
    expect(titularTarget).toHaveBeenCalledWith(qr, TENANT, CANDIDATE);
  });

  it('sin crm.subscribers.lookup responde 403 sin consultar ni consumir el contador (SR2-07)', async () => {
    queries({ staged: true, current: mappingRow() });
    const body = {
      kind: 'TITULAR' as const,
      externalValue: '22',
      action: 'EQUIVALE' as const,
      targetRef: CANDIDATE,
    };
    await expect(service.create(scope, body, LOOKUP_ACTOR, false)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      service.update(
        scope,
        mappingRow().id,
        { action: 'EQUIVALE', targetRef: CANDIDATE },
        LOOKUP_ACTOR,
        false,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(limiter.consume).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(qr.query.mock.calls.some(([sql]) => /INSERT|UPDATE migration/u.test(sql))).toBe(false);
  });

  it('con lookup consume el contador y audita la búsqueda sin documento ni HMAC (SR2-07)', async () => {
    queries({ staged: true });
    await create();
    expect(limiter.consume).toHaveBeenCalledWith(TENANT, ACTOR);
    const lookupEntry = audit.logWithin.mock.calls
      .map(([entry]) => entry as { entityType: string; newValue: unknown })
      .find((entry) => entry.entityType === 'SubscriberLookup');
    expect(lookupEntry?.newValue).toEqual({
      role: 'ADMIN',
      surface: 'migration.mappings',
      identifierKinds: ['documentNumber'],
      resultCount: 1,
      subscriberIds: [CANDIDATE],
    });
    expect(JSON.stringify(audit.logWithin.mock.calls)).not.toMatch(/1000000022|HMAC-22/u);
    expect(titularMonitor.recordLookup).toHaveBeenCalledWith(ACTOR);
  });

  it('con el contador agotado responde 429 sin consultar CRM (SR2-07)', async () => {
    queries({ staged: true });
    limiter.consume.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 });
    await expect(create()).rejects.toMatchObject({ status: 429 });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('acepta un candidato ya enlazado al mismo cliente de UISP', async () => {
    queries({ staged: true });
    titularTarget.mockResolvedValue({
      subscriberId: CANDIDATE,
      externalId: 'uisp:client:22',
      restricted: false,
    });
    await expect(create()).resolves.toMatchObject({ targetRef: CANDIDATE });
  });

  it('422 si ningún lote vigente trae a ese cliente de UISP', async () => {
    queries({ staged: false });
    await expect422(create());
  });

  it('422 si el documento del lote ya no resuelve a ese suscriptor (SEC-L1)', async () => {
    queries({ staged: true });
    resolvesTo = '99999999-2222-4333-8444-555555555555';
    await expect422(create());
    resolvesTo = undefined;
    await expect422(create());
  });

  it('422 si el titular del lote no trae documento', async () => {
    queries({ staged: true });
    crypto.decryptPayload.mockReturnValueOnce({ derived: {} } as never);
    await expect422(create());
  });

  it('422 si el suscriptor no existe, está dado de baja o anonimizado', async () => {
    queries({ staged: true });
    titularTarget.mockResolvedValue(null);
    await expect422(create());
  });

  it('422 si el suscriptor tiene datos bloqueados', async () => {
    queries({ staged: true });
    titularTarget.mockResolvedValue({
      subscriberId: CANDIDATE,
      externalId: null,
      restricted: true,
    });
    await expect422(create());
  });

  it('422 si el suscriptor está enlazado a otro cliente de UISP', async () => {
    queries({ staged: true });
    titularTarget.mockResolvedValue({
      subscriberId: CANDIDATE,
      externalId: 'uisp:client:7',
      restricted: false,
    });
    await expect422(create());
  });

  it('TITULAR solo admite EQUIVALE', async () => {
    queries({ staged: true });
    await expect(
      service.create(
        scope,
        { kind: 'TITULAR', externalValue: '22', action: 'DESCARTAR', targetRef: null },
        LOOKUP_ACTOR,
        true,
      ),
    ).rejects.toMatchObject({
      response: { code: 'MIGRATION_MAPPING_TARGET_INVALID' },
    });
  });

  it('update de una equivalencia ya consumida valida por documento, no por pendiente (D3)', async () => {
    queries({ staged: true, current: mappingRow() });
    const updated = await service.update(
      scope,
      mappingRow().id,
      { action: 'EQUIVALE', targetRef: CANDIDATE, externalLabel: 'Nombre' },
      LOOKUP_ACTOR,
      true,
    );
    expect(updated.externalLabel).toBeNull();
    expect(titularTarget).toHaveBeenCalledWith(qr, TENANT, CANDIDATE);
    // La fila se bloquea, y después de la solicitud de supresión: el orden de la supresión.
    const rowLock = qr.query.mock.calls.findIndex(
      ([sql]) =>
        String(sql).includes('FROM migration_mappings') && String(sql).includes('FOR UPDATE'),
    );
    expect(rowLock).toBeGreaterThanOrEqual(0);
    expect(lookup).toHaveBeenCalledWith(qr, expect.objectContaining({ lockSuppressions: true }));
    expect(lookup.mock.invocationCallOrder[0]!).toBeLessThan(
      qr.query.mock.invocationCallOrder[rowLock]!,
    );
  });

  it('update de TITULAR responde 422 si el destino no es válido', async () => {
    queries({ staged: false, current: mappingRow() });
    await expect422(
      service.update(
        scope,
        mappingRow().id,
        { action: 'EQUIVALE', targetRef: CANDIDATE },
        LOOKUP_ACTOR,
        true,
      ),
    );
  });

  it('otros tipos no consultan CRM', async () => {
    qr.query.mockResolvedValue([
      mappingRow({ kind: 'PLAN', external_value: '501', target_ref: CANDIDATE }),
    ]);
    await service.create(
      scope,
      { kind: 'PLAN', externalValue: '501', action: 'EQUIVALE', targetRef: CANDIDATE },
      LOOKUP_ACTOR,
      true,
    );
    expect(titularTarget).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('PLAN se crea y se edita sin crm.subscribers.lookup: solo TITULAR lo exige', async () => {
    queries({
      staged: false,
      current: mappingRow({ kind: 'PLAN', external_value: '501', target_ref: CANDIDATE }),
    });
    await service.create(
      scope,
      { kind: 'PLAN', externalValue: '501', action: 'EQUIVALE', targetRef: CANDIDATE },
      LOOKUP_ACTOR,
      false,
    );
    await service.update(
      scope,
      mappingRow().id,
      { action: 'EQUIVALE', targetRef: CANDIDATE },
      LOOKUP_ACTOR,
      false,
    );
    const statements = qr.query.mock.calls.map(([sql]) => String(sql).trimStart().split(/\s/u)[0]);
    expect(statements).toEqual(expect.arrayContaining(['INSERT', 'UPDATE']));
    expect(limiter.consume).not.toHaveBeenCalled();
    expect(titularTarget).not.toHaveBeenCalled();
  });

  describe('list: destino de TITULAR (ADR-120 ola 2, SR2-07 / C3)', () => {
    const PLAN = '00000000-0000-4000-8000-0000000000cc';
    beforeEach(() => {
      qr.query.mockResolvedValue([
        mappingRow(),
        mappingRow({ id: PLAN, kind: 'PLAN', external_value: '501', target_ref: 'plan-10' }),
      ]);
    });

    it('sin crm.subscribers.lookup devuelve el TITULAR sin destino y no toca los demás tipos', async () => {
      const list = await service.list(scope, false);
      expect(list.map((mapping) => [mapping.kind, mapping.targetRef])).toEqual([
        ['TITULAR', null],
        ['PLAN', 'plan-10'],
      ]);
      expect(limiter.consume).not.toHaveBeenCalled();
    });

    it('con crm.subscribers.lookup devuelve el destino del TITULAR', async () => {
      const list = await service.list(scope, true);
      expect(list.map((mapping) => mapping.targetRef)).toEqual([CANDIDATE, 'plan-10']);
    });
  });
});

describe('MigrationMappingsService — equivalencia USUARIO (spec 2026-11-15 «usuarios» §2.5)', () => {
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const service = new MigrationMappingsService(
    {} as never,
    audit as never,
    {} as never,
    {} as never,
    {} as never,
  );

  beforeEach(() => jest.clearAllMocks());

  async function expect400(promise: Promise<unknown>) {
    const error = await promise.catch((caught: unknown) => caught);
    expect((error as { getStatus?: () => number }).getStatus?.()).toBe(400);
    expect((error as { getResponse: () => unknown }).getResponse()).toMatchObject({
      code: 'MIGRATION_MAPPING_TARGET_INVALID',
    });
  }

  it('el endpoint genérico no crea una equivalencia USUARIO aunque el destino sea válido', async () => {
    await expect400(
      service.create(
        scope,
        { kind: 'USUARIO', externalValue: '41', action: 'EQUIVALE', targetRef: CANDIDATE },
        LOOKUP_ACTOR,
        true,
      ),
    );
    expect(qr.query).not.toHaveBeenCalled();
    expect(audit.logWithin).not.toHaveBeenCalled();
  });

  it('el endpoint genérico no reapunta una equivalencia USUARIO existente', async () => {
    qr.query.mockResolvedValue([
      mappingRow({ kind: 'USUARIO', external_value: '41', target_ref: CANDIDATE }),
    ]);
    await expect400(
      service.update(
        scope,
        mappingRow().id,
        { action: 'EQUIVALE', targetRef: CANDIDATE },
        LOOKUP_ACTOR,
        true,
      ),
    );
    expect(audit.logWithin).not.toHaveBeenCalled();
    expect(qr.query.mock.calls.some(([sql]) => String(sql).trimStart().startsWith('UPDATE'))).toBe(
      false,
    );
  });
  it('el endpoint genérico no retira una equivalencia USUARIO', async () => {
    qr.query.mockResolvedValue([
      mappingRow({ kind: 'USUARIO', external_value: '41', target_ref: CANDIDATE }),
    ]);
    await expect400(service.remove(scope, mappingRow().id, ACTOR));
    expect(audit.logWithin).not.toHaveBeenCalled();
    expect(qr.query.mock.calls.some(([sql]) => String(sql).trimStart().startsWith('DELETE'))).toBe(
      false,
    );
  });

  it('USUARIO sin crm.subscribers.lookup responde 400 de destino, no 403: el permiso solo atañe a TITULAR', async () => {
    qr.query.mockResolvedValue([
      mappingRow({ kind: 'USUARIO', external_value: '41', target_ref: CANDIDATE }),
    ]);
    await expect400(
      service.create(
        scope,
        { kind: 'USUARIO', externalValue: '41', action: 'EQUIVALE', targetRef: CANDIDATE },
        LOOKUP_ACTOR,
        false,
      ),
    );
    await expect400(
      service.update(
        scope,
        mappingRow().id,
        { action: 'EQUIVALE', targetRef: CANDIDATE },
        LOOKUP_ACTOR,
        false,
      ),
    );
  });

  it('retira una equivalencia de otro tipo con bloqueo previo y auditoría DELETE', async () => {
    qr.query.mockResolvedValue([
      mappingRow({ kind: 'PLAN', external_value: '501', target_ref: CANDIDATE }),
    ]);
    await service.remove(scope, mappingRow().id, ACTOR);
    const sqls = qr.query.mock.calls.map(([sql]) => String(sql).trimStart());
    expect(sqls[0]).toMatch(/^SELECT[\s\S]*FOR UPDATE/u);
    expect(sqls.some((sql) => sql.startsWith('DELETE FROM migration_mappings'))).toBe(true);
    expect(audit.logWithin).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DELETE' }),
      expect.anything(),
    );
  });

  it('retirar una equivalencia inexistente responde 404', async () => {
    qr.query.mockResolvedValue([]);
    const error = await service.remove(scope, mappingRow().id, ACTOR).catch((e: unknown) => e);
    expect((error as { getStatus: () => number }).getStatus()).toBe(404);
  });
});
