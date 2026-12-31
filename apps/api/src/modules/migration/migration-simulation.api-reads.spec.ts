import { SYNTHETIC_METHOD_ID, buildSyntheticUispZip } from './test/uisp-zip.fixture';
import { MigrationSimulationService, type ResolvedTenant } from './migration-simulation.service';
import type { UispActivityEntry, UispApiReads, UispJobRead } from './uisp-api/uisp-client-reads';
import { UispApiReadsService } from './uisp-api/uisp-api-reads.service';

/**
 * Simulación y revalidación con lecturas por API (ola D, plan Tarea 4), con dobles: sin
 * Postgres ni red. La integración contra Postgres es la Tarea 10.
 */
const tenant: ResolvedTenant = {
  tenantId: '00000000-0000-4000-8000-0000000000a1',
  schemaName: 'tenant_demo',
  tenantSlug: 'demo',
};
const BATCH_ID = '00000000-0000-4000-8000-0000000000b1';
const PREFIX = `${tenant.schemaName}/migration/${BATCH_ID}/`;

const MAPPING_ROWS = [
  { kind: 'PLAN', external_value: '501', action: 'EQUIVALE', target_ref: 'p' },
  { kind: 'PLAN', external_value: '502', action: 'EQUIVALE', target_ref: 'p' },
  { kind: 'CICLO', external_value: '5', action: 'EQUIVALE', target_ref: '5' },
  { kind: 'METODO_PAGO', external_value: SYNTHETIC_METHOD_ID, action: 'EQUIVALE', target_ref: 'm' },
  { kind: 'ETIQUETA', external_value: '11', action: 'DESCARTAR', target_ref: null },
];

const job = (id: number, overrides: Partial<UispJobRead> = {}): UispJobRead => ({
  id: String(id),
  status: 2,
  date: '2026-03-10T14:00:00-05:00',
  duration: 90,
  assignedUserId: 7,
  clientId: 9001,
  ...overrides,
});
const linkEntry: UispActivityEntry = {
  id: 'a2',
  createdAt: '2026-03-10T15:30:00-05:00',
  userId: 9,
  type: 'assignment_job',
  jobAssignment: { assignedJobId: '71', type: 'add' },
};

const baseCounts = (extra: Record<string, unknown> = {}) => ({
  procesamiento: 'COMPLETADO',
  archivos: { recibidos: 1, leidos: 1, rechazados: {} },
  entidades: {},
  observaciones: {},
  tareasSinFuente: 0,
  pendientesEquivalencia: [],
  titulares: { complementados: 0 },
  procesadoEn: null,
  ...extra,
});

interface StoredRow {
  entity: string;
  external_id: string;
  status: string;
  reason: string | null;
  payload: Record<string, unknown>;
}

async function harness(opts: {
  status: 'SIMULADO' | 'CARGADO';
  counts?: Record<string, unknown>;
  stored?: StoredRow[];
  stagedTitulares?: number;
  mappingRows?: typeof MAPPING_ROWS;
  apiReads?: { load: jest.Mock } | UispApiReadsService;
  paymentMethods?: { load: jest.Mock };
}) {
  const zip = await buildSyntheticUispZip({});
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const inserted: StoredRow[] = [];
  let updatedCounts: Record<string, unknown> | null = null;
  const qr = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {},
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('SELECT id, status, counts, source_object_key')) {
        return [
          {
            id: BATCH_ID,
            status: opts.status,
            counts: opts.counts ?? baseCounts(),
            source_object_key: PREFIX,
            purged_at: null,
          },
        ];
      }
      if (sql.includes('FOR UPDATE')) {
        return [{ status: opts.status, counts: opts.counts ?? baseCounts(), purged_at: null }];
      }
      if (sql.includes('COUNT(*)')) return [{ total: opts.stagedTitulares ?? 0 }];
      if (sql.includes("status = 'PROMOVIDO' LIMIT 1")) return [];
      if (sql.includes('FROM migration_mappings')) return opts.mappingRows ?? MAPPING_ROWS;
      if (sql.includes('FROM migration_staging_records') && sql.includes('entity = ANY')) {
        return (opts.stored ?? []).map((row) => ({
          entity: row.entity,
          external_id: row.external_id,
          payload_encrypted: JSON.stringify(row.payload),
        }));
      }
      if (sql.includes('INSERT INTO migration_staging_records')) {
        for (let at = 0; at < params.length; at += 7) {
          inserted.push({
            entity: params[at + 2] as string,
            external_id: params[at + 3] as string,
            payload: JSON.parse(params[at + 4] as string) as Record<string, unknown>,
            status: params[at + 5] as string,
            reason: params[at + 6] as string | null,
          });
        }
        return [];
      }
      if (sql.includes('UPDATE migration_batches') && sql.includes('SET counts')) {
        updatedCounts = JSON.parse(params[2] as string) as Record<string, unknown>;
        return [];
      }
      return [];
    }),
  };
  const crypto = {
    decryptObject: (blob: Buffer) => blob,
    encryptPayload: (payload: unknown) => JSON.stringify(payload),
    decryptPayload: (text: string) => JSON.parse(text) as unknown,
    documentHmac: (document: string) => `hmac-${document}`,
  };
  const titularLookup = {
    lookup: jest.fn().mockResolvedValue({
      existingHmacs: new Set(),
      anonymizedExternalIds: new Set(),
      suppressedHmacs: new Set(),
      importedExternalIds: new Set(),
      subscriberIdByHmac: new Map(),
      restrictedSubscriberIds: new Set(),
      externalIdBySubscriber: new Map(),
    }),
    activeBillingCycleDays: jest.fn().mockResolvedValue(new Set([5])),
  };
  const service = new MigrationSimulationService(
    {
      createQueryRunner: () => qr,
      query: jest.fn().mockResolvedValue([
        {
          id: tenant.tenantId,
          schema_name: tenant.schemaName,
          slug: 'demo',
          status: 'ACTIVE',
          deleted_at: null,
        },
      ]),
    } as never,
    { getObject: jest.fn().mockResolvedValue(zip) } as never,
    crypto as never,
    titularLookup as never,
    { firstOwnIssueDates: jest.fn().mockResolvedValue(new Map()) } as never,
    opts.paymentMethods as never,
    opts.apiReads as never,
  );
  return {
    service,
    qr,
    queries,
    inserted,
    counts: () => updatedCounts as Record<string, any> | null,
  };
}

const READS: UispApiReads = {
  jobs: new Map([
    ['71', job(71)],
    ['72', job(72, { status: 1 })],
  ]),
  activity: new Map([['90010001', [linkEntry]]]),
  truncated: 0,
};

describe('MigrationSimulationService — lecturas por API (ola D)', () => {
  it('sin conexión (el servicio devuelve null) la simulación es la de hoy', async () => {
    const apiReads = { load: jest.fn().mockResolvedValue(null) };
    const h = await harness({ status: 'SIMULADO', apiReads });
    await expect(h.service.simulate(tenant.tenantId, BATCH_ID)).resolves.toBe('SIMULADO');
    expect(h.inserted.some((row) => row.entity === 'TAREA')).toBe(false);
    expect(h.counts()).not.toHaveProperty('tareasImportables');
    expect(h.counts()).not.toHaveProperty('actividadImportada');
    expect(h.counts()!['tareasSinFuente']).toBe(3);
    const ticket = h.inserted.find((row) => row.external_id === 'uisp:ticket:90010001')!;
    expect(ticket.payload['derived']).not.toHaveProperty('apiActivity');
  });

  it('sin el servicio de lecturas (instalación sin conexión) tampoco cambia nada', async () => {
    const h = await harness({ status: 'SIMULADO' });
    await h.service.simulate(tenant.tenantId, BATCH_ID);
    expect(h.counts()!['tareasSinFuente']).toBe(3);
    expect(h.counts()).not.toHaveProperty('tareasAbiertas');
  });

  it('con conexión pide los ids del ZIP y guarda las intermedias TAREA y apiActivity', async () => {
    const apiReads = { load: jest.fn().mockResolvedValue(READS) };
    const h = await harness({ status: 'SIMULADO', apiReads });
    await h.service.simulate(tenant.tenantId, BATCH_ID);
    expect(apiReads.load).toHaveBeenCalledTimes(1);
    expect(apiReads.load).toHaveBeenCalledWith(
      { tenantId: tenant.tenantId, schemaName: tenant.schemaName, tenantSlug: 'demo' },
      { ticketIds: ['90010001', '90010002'], jobIds: ['71', '72', '73'] },
    );
    const tasks = h.inserted.filter((row) => row.entity === 'TAREA');
    expect(tasks.map((row) => [row.external_id, row.status, row.reason])).toEqual([
      ['uisp:job:71', 'VALIDO', null],
      ['uisp:job:72', 'RECHAZADO', 'TAREA_ABIERTA_EN_UISP'],
    ]);
    const ticket = h.inserted.find((row) => row.external_id === 'uisp:ticket:90010001')!;
    expect((ticket.payload['derived'] as Record<string, unknown>)['apiActivity']).toEqual([
      linkEntry,
    ]);
    expect(h.counts()).toMatchObject({
      tareasImportables: 1,
      tareasAbiertas: 1,
      tareasSinFuente: 1,
      actividadImportada: 1,
    });
  });

  it('la lectura a UISP ocurre antes del bloqueo del lote (no lo sostiene)', async () => {
    const apiReads = { load: jest.fn().mockResolvedValue(READS) };
    const h = await harness({ status: 'SIMULADO', apiReads });
    await h.service.simulate(tenant.tenantId, BATCH_ID);
    const lockAt = h.queries.findIndex((query) => query.sql.includes('FOR UPDATE'));
    expect(lockAt).toBeGreaterThan(-1);
    expect(apiReads.load.mock.invocationCallOrder[0]).toBeLessThan(
      h.qr.query.mock.invocationCallOrder[lockAt]!,
    );
  });
});

describe('MigrationSimulationService.restageForPromotion — sin llamadas a UISP (CA-D4)', () => {
  const storedTask = (
    id: number,
    overrides: Partial<UispJobRead> = {},
    reason: string | null = null,
  ): StoredRow => ({
    entity: 'TAREA',
    external_id: `uisp:job:${id}`,
    status: reason ? 'RECHAZADO' : 'VALIDO',
    reason,
    payload: {
      source: { fileIndex: 0 },
      raw: job(id, overrides),
      derived: { jobId: String(id) },
    },
  });
  const storedTicket: StoredRow = {
    entity: 'TICKET',
    external_id: 'uisp:ticket:90010001',
    status: 'VALIDO',
    reason: null,
    payload: { source: { fileIndex: 0 }, raw: {}, derived: { apiActivity: [linkEntry] } },
  };
  const previous = baseCounts({
    tareasImportables: 1,
    tareasAbiertas: 1,
    actividadImportada: 1,
    observaciones: { LECTURA_API_TRUNCADA: 1 },
  });

  it('conserva TAREA, apiActivity y el aviso de tope sin ninguna petición a UISP', async () => {
    const getJson = jest.fn();
    const connectionsLoad = jest.fn();
    const apiReads = new UispApiReadsService(
      { load: connectionsLoad } as never,
      { getJson } as never,
    );
    const paymentMethods = { load: jest.fn() };
    const h = await harness({
      status: 'CARGADO',
      counts: previous,
      stored: [
        storedTask(71),
        storedTask(72, { status: 1 }, 'TAREA_ABIERTA_EN_UISP'),
        storedTicket,
      ],
      apiReads,
      paymentMethods,
    });
    await expect(h.service.restageForPromotion(tenant, BATCH_ID)).resolves.toBe(true);
    expect(getJson).not.toHaveBeenCalled();
    expect(connectionsLoad).not.toHaveBeenCalled();
    expect(paymentMethods.load).not.toHaveBeenCalled();
    expect(
      h.inserted.filter((row) => row.entity === 'TAREA').map((row) => row.external_id),
    ).toEqual(['uisp:job:71', 'uisp:job:72']);
    const ticket = h.inserted.find((row) => row.external_id === 'uisp:ticket:90010001')!;
    expect((ticket.payload['derived'] as Record<string, unknown>)['apiActivity']).toEqual([
      linkEntry,
    ]);
    expect(h.counts()).toMatchObject({
      tareasImportables: 1,
      tareasAbiertas: 1,
      actividadImportada: 1,
      tareasSinFuente: 1,
    });
    expect(h.counts()!['observaciones']).toMatchObject({ LECTURA_API_TRUNCADA: 1 });
  });

  it('re-normaliza lo descifrado: descarta campos extra, entradas inválidas y comentarios (B-2)', async () => {
    const dirtyTask: StoredRow = {
      ...storedTask(71),
      payload: {
        source: { fileIndex: 0 },
        raw: { ...job(71), title: 'TEXTO_LIBRE_SECRETO', status: '2', clientId: -5 },
        derived: { jobId: '71' },
      },
    };
    const mismatched: StoredRow = {
      ...storedTask(72),
      payload: { source: {}, raw: { ...job(99) }, derived: {} },
    };
    const dirtyTicket: StoredRow = {
      ...storedTicket,
      payload: {
        source: { fileIndex: 0 },
        raw: {},
        derived: {
          apiActivity: [
            { ...linkEntry, comment: { body: 'TEXTO_LIBRE_SECRETO' } },
            { id: 'c1', type: 'comment', createdAt: '2026-03-10T15:00:00Z' },
            'basura',
            null,
          ],
        },
      },
    };
    const h = await harness({
      status: 'CARGADO',
      counts: previous,
      stored: [dirtyTask, mismatched, dirtyTicket],
    });
    await expect(h.service.restageForPromotion(tenant, BATCH_ID)).resolves.toBe(true);
    const task = h.inserted.find((row) => row.external_id === 'uisp:job:71')!;
    expect(task.payload['raw']).toEqual({ ...job(71), clientId: null });
    // La intermedia cuyo id interno no coincide con el de su fila no se reutiliza como fuente.
    expect(JSON.stringify(h.inserted)).not.toContain('TEXTO_LIBRE_SECRETO');
    const ticket = h.inserted.find((row) => row.external_id === 'uisp:ticket:90010001')!;
    expect((ticket.payload['derived'] as Record<string, unknown>)['apiActivity']).toEqual([
      linkEntry,
    ]);
  });

  it('lee las intermedias conservadas antes de borrar las del lote', async () => {
    const h = await harness({
      status: 'CARGADO',
      counts: previous,
      stored: [storedTask(71), storedTicket],
    });
    await h.service.restageForPromotion(tenant, BATCH_ID);
    const read = h.queries.findIndex((query) => query.sql.includes('entity = ANY'));
    const wipe = h.queries.findIndex((query) =>
      query.sql.includes('DELETE FROM migration_staging_records'),
    );
    expect(read).toBeGreaterThan(-1);
    expect(wipe).toBeGreaterThan(read);
  });

  it.each([
    [
      'con un titular suprimido',
      baseCounts({ entidades: { SUSCRIPTOR: { leidos: 2, validos: 2, rechazados: 0 } } }),
    ],
    ['con conteos ilegibles', { archivos: 'x' }],
  ])('un lote %s no se reconstruye desde el ZIP', async (_case, counts) => {
    const h = await harness({ status: 'CARGADO', counts, stagedTitulares: 1 });
    await expect(h.service.restageForPromotion(tenant, BATCH_ID)).rejects.toMatchObject({
      name: 'MigrationPermanentError',
      code: 'MIGRATION_BATCH_ERASURE_PENDING',
    });
    expect(h.queries.some(({ sql }) => sql.includes('DELETE FROM'))).toBe(false);
    expect(h.inserted).toEqual([]);
  });

  it('un lote sin lecturas por API (conteos viejos) se revalida exactamente como antes', async () => {
    const h = await harness({ status: 'CARGADO', counts: baseCounts(), stored: [] });
    await h.service.restageForPromotion(tenant, BATCH_ID);
    expect(h.counts()).not.toHaveProperty('tareasImportables');
    expect(h.counts()!['tareasSinFuente']).toBe(3);
    expect(h.inserted.some((row) => row.entity === 'TAREA')).toBe(false);
  });

  it('conserva las etiquetas de los métodos de pago pendientes (D17) sin llamar a UISP', async () => {
    const paymentMethods = { load: jest.fn() };
    const h = await harness({
      status: 'CARGADO',
      counts: baseCounts({
        pendientesEquivalencia: [
          {
            kind: 'METODO_PAGO',
            externalValue: SYNTHETIC_METHOD_ID,
            externalLabel: 'Efectivo',
            occurrences: 2,
          },
        ],
      }),
      mappingRows: MAPPING_ROWS.filter((row) => row.kind !== 'METODO_PAGO'),
      paymentMethods,
    });
    await h.service.restageForPromotion(tenant, BATCH_ID);
    expect(paymentMethods.load).not.toHaveBeenCalled();
    expect(h.counts()!['pendientesEquivalencia']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'METODO_PAGO',
          externalValue: SYNTHETIC_METHOD_ID,
          externalLabel: 'Efectivo',
        }),
      ]),
    );
  });
});
