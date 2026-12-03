import type { MigrationPendingValue } from '@iwana/shared';
import { MigrationBatchesService } from './migration-batches.service';
import { MigrationTitularDisclosure } from './migration-titular-disclosure';
import { initialBatchCounts } from './migration.constants';

const TENANT = '00000000-0000-4000-8000-000000000001';
const BATCH = '00000000-0000-4000-8000-0000000000b1';
const ACTOR = '00000000-0000-4000-8000-0000000000aa';
const LOOKUP_ACTOR = { id: ACTOR, role: 'ADMIN' };
const CANDIDATE_A = '00000000-0000-4000-8000-0000000000c1';
const CANDIDATE_B = '00000000-0000-4000-8000-0000000000c2';
const scope = { tenantId: TENANT, schemaName: 'tenant_test' };

const qr = { query: jest.fn(), manager: {} };

jest.mock('@iwana/db', () => ({
  ...jest.requireActual('@iwana/db'),
  runInTenantSchema: (_ds: unknown, _schema: string, fn: (runner: unknown) => unknown) => fn(qr),
}));

const summary = { servicios: 1, facturas: 2, pagos: 1, tickets: 0, cruces: 0 };
const PENDING: MigrationPendingValue[] = [
  { kind: 'PLAN', externalValue: '501', externalLabel: 'Plan 10', occurrences: 3 },
  {
    kind: 'TITULAR',
    externalValue: '22',
    externalLabel: null,
    occurrences: 1,
    candidateRef: CANDIDATE_A,
    titularSummary: summary,
  },
  {
    kind: 'TITULAR',
    externalValue: '23',
    externalLabel: null,
    occurrences: 1,
    candidateRef: CANDIDATE_B,
    titularSummary: summary,
  },
];

/** Candidatos de titular en pendientes e informe (ADR-120 ola 2, SR2-07). */
describe('MigrationBatchesService — candidatos de titular', () => {
  const audit = { logWithin: jest.fn().mockResolvedValue(undefined) };
  const limiter = { consume: jest.fn() };
  const titularMonitor = { recordLookup: jest.fn().mockResolvedValue(undefined) };
  let service: MigrationBatchesService;

  beforeEach(() => {
    jest.clearAllMocks();
    limiter.consume.mockResolvedValue({ allowed: true });
    qr.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM migration_batches')) {
        return [
          {
            id: BATCH,
            source: 'UISP_ZIP',
            status: 'SIMULADO',
            counts: {
              ...initialBatchCounts(1),
              procesamiento: 'COMPLETADO',
              pendientesEquivalencia: PENDING,
            },
            rejections: {},
            created_by: ACTOR,
            created_at: new Date('2026-12-01T10:00:00Z'),
            purge_after: new Date('2026-12-31T10:00:00Z'),
            purged_at: null,
            promotion: null,
            reconciliation: null,
          },
        ];
      }
      return [];
    });
    service = new MigrationBatchesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      audit as never,
      new MigrationTitularDisclosure(limiter as never, audit as never, titularMonitor as never),
    );
  });

  const lookupEntries = () =>
    audit.logWithin.mock.calls
      .map(([entry]) => entry as { entityType: string; newValue: unknown })
      .filter((entry) => entry.entityType === 'SubscriberLookup');

  it('con lookup revela cada candidato, consume el contador por cada uno y audita una búsqueda', async () => {
    const pending = await service.pendingMappings(scope, BATCH, LOOKUP_ACTOR, true);
    expect(pending).toEqual(PENDING);
    expect(limiter.consume).toHaveBeenCalledTimes(2);
    expect(lookupEntries()).toEqual([
      expect.objectContaining({
        newValue: {
          role: 'ADMIN',
          surface: 'migration.pending-mappings',
          identifierKinds: ['documentNumber'],
          resultCount: 2,
          subscriberIds: [CANDIDATE_A, CANDIDATE_B],
        },
      }),
    ]);
    // Aviso detectivo de SR-13 por el puerto de CRM, una vez por revelación auditada.
    expect(titularMonitor.recordLookup).toHaveBeenCalledTimes(1);
    expect(titularMonitor.recordLookup).toHaveBeenCalledWith(ACTOR);
  });

  it('sin lookup omite candidato y resumen, sin consumir ni auditar', async () => {
    const pending = await service.pendingMappings(scope, BATCH, LOOKUP_ACTOR, false);
    expect(pending.map((value) => value.candidateRef)).toEqual([undefined, undefined, undefined]);
    expect(pending.some((value) => value.titularSummary !== undefined)).toBe(false);
    expect(pending.map((value) => value.externalValue)).toEqual(['501', '22', '23']);
    expect(pending.map((value) => value.candidateWithheld)).toEqual([
      undefined,
      'LOOKUP_REQUIRED',
      'LOOKUP_REQUIRED',
    ]);
    expect(limiter.consume).not.toHaveBeenCalled();
    expect(lookupEntries()).toEqual([]);
    expect(titularMonitor.recordLookup).not.toHaveBeenCalled();
  });

  it('con el contador agotado, los siguientes salen sin candidato', async () => {
    limiter.consume
      .mockResolvedValueOnce({ allowed: true })
      .mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 60 });
    const pending = await service.pendingMappings(scope, BATCH, LOOKUP_ACTOR, true);
    expect(pending.map((value) => value.candidateRef)).toEqual([undefined, CANDIDATE_A, undefined]);
    expect(pending.map((value) => value.candidateWithheld)).toEqual([
      undefined,
      undefined,
      'RATE_LIMITED',
    ]);
    expect(pending[2]?.titularSummary).toBeUndefined();
    expect(limiter.consume).toHaveBeenCalledTimes(2);
    expect(lookupEntries()).toEqual([
      expect.objectContaining({ newValue: expect.objectContaining({ resultCount: 1 }) }),
    ]);
  });

  it('sin Redis no revela candidatos (falla cerrado)', async () => {
    limiter.consume.mockRejectedValue(new Error('sin Redis'));
    const pending = await service.pendingMappings(scope, BATCH, LOOKUP_ACTOR, true);
    expect(pending.some((value) => value.candidateRef !== undefined)).toBe(false);
    expect(pending.map((value) => value.candidateWithheld)).toEqual([
      undefined,
      'UNAVAILABLE',
      'UNAVAILABLE',
    ]);
    // Tras el primer fallo no se reintenta por cada titular.
    expect(limiter.consume).toHaveBeenCalledTimes(1);
    expect(lookupEntries()).toEqual([]);
  });

  it('con lookup y todo revelado no emite candidateWithheld', async () => {
    const pending = await service.pendingMappings(scope, BATCH, LOOKUP_ACTOR, true);
    expect(pending.every((value) => value.candidateWithheld === undefined)).toBe(true);
  });

  it('el informe del lote nunca trae candidatos', async () => {
    const report = await service.getReport(scope, BATCH);
    expect(report.counts.pendientesEquivalencia.some((value) => value.candidateRef)).toBe(false);
    expect(report.counts.pendientesEquivalencia.some((value) => value.titularSummary)).toBe(false);
    expect(report.counts.pendientesEquivalencia.some((value) => value.candidateWithheld)).toBe(
      false,
    );
    expect(limiter.consume).not.toHaveBeenCalled();
  });
});
