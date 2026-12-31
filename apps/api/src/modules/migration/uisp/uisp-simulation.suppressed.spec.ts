import { buildSyntheticUispZip, type UispFixtureOptions } from '../test/uisp-zip.fixture';
import { readZipEntries } from '../zip/safe-zip-reader';
import { parseUispPackage, type ParseUispResult } from './uisp-parser';
import { buildMappingIndex, simulateBatch, type SimulationContext } from './uisp-simulation';

/**
 * ADR-110 D11 v1.8: quien pidió la supresión no vuelve por una importación. Sin equivalencias, para
 * ver que sus valores no quedan pendientes y los de otro cliente sí.
 */
const ERASED = 9101;
const OTHER = 9102;
const hmacOf = (document: string) => `h-${document}`;

async function pkg(clientId: number, document: string, extra: Partial<UispFixtureOptions> = {}) {
  return parseUispPackage(
    await readZipEntries(
      await buildSyntheticUispZip({
        clientId,
        document,
        planIds: [71, 72],
        tagIds: [81],
        cycleDay: 15,
        methodId: 'metodo-compartido',
        ...extra,
      }),
    ),
  );
}

function context(overrides: Partial<SimulationContext> = {}): SimulationContext {
  return {
    mappings: buildMappingIndex([]),
    hmacOf,
    existingHmacs: new Set(),
    anonymizedExternalIds: new Set(),
    importedExternalIds: new Set(),
    suppressedHmacs: new Set([hmacOf('1000000101')]),
    ...overrides,
  };
}

const simulate = (packages: ParseUispResult[], overrides: Partial<SimulationContext> = {}) =>
  simulateBatch(packages, context(overrides));

describe('simulación de un titular suprimido', () => {
  it('se rechaza antes que existente y complemento, con sus dependientes y sin datos', async () => {
    const result = simulate([await pkg(ERASED, '1000000101')], {
      existingHmacs: new Set([hmacOf('1000000101')]),
      subscriberIdByHmac: new Map([[hmacOf('1000000101'), 'sub-1']]),
      titularLinks: new Map([[String(ERASED), 'sub-1']]),
    });
    const [titular, ...dependents] = result.records;
    expect(titular).toMatchObject({ entity: 'SUSCRIPTOR', reason: 'TITULAR_ANONIMIZADO' });
    expect(dependents.length).toBeGreaterThan(0);
    for (const row of dependents) expect(row.reason).toBe('DEPENDE_DE_TITULAR_RECHAZADO');
    for (const row of result.records) {
      expect(row.payload['raw']).toBeNull();
      expect(row.payload['source']).toEqual({ fileIndex: 0 });
      expect(row.payload['derived']).toEqual(
        row.entity === 'SUSCRIPTOR' ? {} : { clientExternalId: `uisp:client:${ERASED}` },
      );
    }
    expect(result.counts.pendientesEquivalencia).toEqual([]);
    expect(result.counts.observaciones).toEqual({});
    expect(result.counts.tareasSinFuente).toBe(0);
    expect(result.counts.titulares.complementados).toBe(0);
  });

  it('un valor que solo usa él no queda pendiente; el que usa otro cliente sí', async () => {
    const erased = await pkg(ERASED, '1000000101', { tagIds: [81, 82], planIds: [71, 73] });
    const other = await pkg(OTHER, '1000000102');
    const alone = simulate([erased, other], { suppressedHmacs: new Set() });
    const result = simulate([erased, other]);
    const pending = (value: typeof result) =>
      value.counts.pendientesEquivalencia.map((item) => `${item.kind}:${item.externalValue}`);
    expect(pending(alone)).toEqual(expect.arrayContaining(['ETIQUETA:82', 'PLAN:73']));
    expect(pending(result)).toEqual(
      expect.arrayContaining(['ETIQUETA:81', 'PLAN:71', 'METODO_PAGO:metodo-compartido']),
    );
    expect(pending(result)).not.toEqual(expect.arrayContaining(['ETIQUETA:82']));
    expect(pending(result)).not.toEqual(expect.arrayContaining(['PLAN:73']));
    // Lo del otro cliente es idéntico a simularlo solo.
    expect(result.counts.pendientesEquivalencia).toEqual(
      simulate([other]).counts.pendientesEquivalencia,
    );
    expect(result.records.find((row) => row.externalId === `uisp:client:${OTHER}`)).toMatchObject({
      reason: 'ETIQUETA_SIN_EQUIVALENCIA',
    });
  });
});
