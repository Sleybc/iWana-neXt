import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  durationReport,
  escapeWorkflowCommand,
  readShardInputs,
  RESULTS_FILE,
  SUMMARY_FILE,
} from './e2e-r41-gate.mjs';
import { redactSecrets } from './lib/redact-secrets.mjs';
import { cleanupFailureDetail, cleanupPsqlArgs } from './lib/e2e-cleanup.mjs';
import {
  MOD13_SPEC_FILE,
  collectReportTests,
  loadManifest,
  parseShardIndex,
  playwrightFileFilters,
  sanitizeReason,
  sanitizeText,
  shardFiles,
  testId,
  validateManifest,
  verifyGate,
  verifyManifestCoverage,
  verifyShardSelection,
} from './lib/e2e-r41-shards.mjs';
import { parseProvisionerMarkers } from './lib/prepush-checks.mjs';

const A = 'portal-a.spec.ts';
const B = 'portal-b-live.spec.ts';
const C = 'portal-c-live.spec.ts';

function fixtureManifest(overrides = {}) {
  return {
    version: 1,
    shards: 2,
    baseline: {
      passed: 30,
      reason: 'fixture',
      skipped: [{ file: B, title: 'B › omitida', reason: 'sin datos heredados' }],
    },
    groups: [{ name: 'tenant-compartido', reason: 'fixture', files: [B, C] }],
    files: [
      { file: A, shard: 1 },
      { file: B, shard: 2 },
      { file: C, shard: 2 },
      { file: MOD13_SPEC_FILE, shard: 1 },
    ],
    ...overrides,
  };
}

function info(manifest = fixtureManifest()) {
  return { manifest, ...validateManifest(manifest) };
}

function passed(file, count, prefix = 'caso') {
  return Array.from({ length: count }, (_, index) => ({
    id: testId(file, [prefix, String(index)]),
    file,
    status: 'passed',
    skipReason: null,
    durationMs: 1000,
  }));
}

const SHARD_ONE = [...passed(A, 19), ...passed(MOD13_SPEC_FILE, 1)];
const SHARD_TWO = [
  ...passed(B, 5),
  {
    id: testId(B, ['B', 'omitida']),
    file: B,
    status: 'skipped',
    skipReason: 'sin datos heredados',
    durationMs: 0,
  },
  ...passed(C, 5),
];
const SUITE = [...SHARD_ONE, ...SHARD_TWO].map((entry) => entry.id);

function markers(shard, { mod13 = shard === 1, extra = [] } = {}) {
  return [
    'E2E_SETUP=OK|tenants=e2e-a',
    `E2E_PLAYWRIGHT_SUITE_TOTAL=${SUITE.length}`,
    `E2E_PLAYWRIGHT_SHARD=${shard}/2`,
    'E2E_PLAYWRIGHT_PASSED=10',
    'E2E_PLAYWRIGHT_FAILED=0',
    'E2E_PLAYWRIGHT_SKIPPED=0',
    'E2E_PLAYWRIGHT_DID_NOT_RUN=0',
    'E2E_PLAYWRIGHT_FLAKY=0',
    'E2E_PLAYWRIGHT_QUARANTINED=0',
    'E2E_PLAYWRIGHT_SKIP_REASON_COUNT=0',
    'E2E_PLAYWRIGHT_MISSING_SKIP_REASONS=0',
    `E2E_MOD13_SPEC_FOUND=${mod13}`,
    'E2E_PLAYWRIGHT_EXIT=0',
    'E2E_CLEANUP=OK',
    ...extra,
  ].join('\n');
}

function input(shard, tests, { suite = SUITE, text = markers(shard) } = {}) {
  return { source: `e2e-r41-summary-${shard}`, text, results: { shard, suite, tests } };
}

function complete() {
  return [input(1, SHARD_ONE), input(2, SHARD_TWO)];
}

test('validateManifest acepta el fixture y rechaza manifiestos inconsistentes', () => {
  assert.equal(info().shardByFile.get(B), 2);
  const cases = [
    [
      'archivo repetido',
      { files: [...fixtureManifest().files, { file: A, shard: 2 }] },
      /dos veces/u,
    ],
    ['parte fuera de rango', { files: [{ file: A, shard: 3 }] }, /fuera de 1\.\.2/u],
    [
      'parte vacía',
      {
        files: [{ file: A, shard: 1 }],
        groups: [],
        baseline: { passed: 1, reason: 'x', skipped: [] },
      },
      /parte 2 no tiene/u,
    ],
    ['grupo partido', { groups: [{ name: 'g', reason: 'x', files: [A, B] }] }, /partido/u],
    [
      'grupo desordenado',
      { groups: [{ name: 'g', reason: 'x', files: [C, B] }] },
      /orden alfabético/u,
    ],
    [
      'línea base sin motivo',
      { baseline: { passed: 1, reason: ' ', skipped: [] } },
      /baseline\.reason/u,
    ],
    [
      'omisión en spec ajena',
      {
        baseline: {
          passed: 1,
          reason: 'x',
          skipped: [{ file: 'portal-z.spec.ts', title: 't', reason: 'r' }],
        },
      },
      /no está en files/u,
    ],
    ['nombre inválido', { files: [{ file: '../x.spec.ts', shard: 1 }] }, /inválido/u],
    ['sin versión', { version: 2 }, /version 1/u],
  ];
  for (const [name, overrides, pattern] of cases) {
    assert.throws(() => validateManifest(fixtureManifest(overrides)), pattern, name);
  }
});

test('parseShardIndex exige un índice 1..N', () => {
  assert.equal(parseShardIndex('2', 2), 2);
  for (const invalid of [undefined, '', '0', '3', '01', '1/2', ' 1', '1;x']) {
    assert.throws(() => parseShardIndex(invalid, 2), /E2E_R41_SHARD/u, String(invalid));
  }
});

test('playwrightFileFilters selecciona solo el spec exacto', () => {
  const [filter] = playwrightFileFilters(['portal-privacy.spec.ts']);
  const re = new RegExp(filter, 'gi');
  const matches = (value) => {
    re.lastIndex = 0;
    return re.test(value);
  };
  assert.equal(matches('/repo/e2e/tests/portal-privacy.spec.ts'), true);
  assert.equal(matches('C:\\repo\\e2e\\tests\\portal-privacy.spec.ts'), true);
  assert.equal(matches('/repo/e2e/tests/portal-privacy-live.spec.ts'), false);
  assert.equal(matches('/repo/e2e/tests/x-portal-privacy.spec.ts'), false);
  assert.equal(matches('/repo/e2e/tests/portal-privacyXspec.ts'), false);
});

test('shardFiles devuelve las specs de la parte en orden alfabético', () => {
  assert.deepEqual(shardFiles(fixtureManifest(), 1), [A, MOD13_SPEC_FILE].sort());
  assert.deepEqual(shardFiles(fixtureManifest(), 2), [B, C]);
});

test('collectReportTests extrae id, estado, motivo y duración, y nada más', () => {
  const report = {
    errors: [],
    suites: [
      {
        title: A,
        file: A,
        specs: [
          {
            title: 'suelto',
            file: A,
            tests: [
              {
                annotations: [],
                results: [{ status: 'passed', duration: 5, stdout: ['token=x'] }],
              },
            ],
          },
        ],
        suites: [
          {
            title: 'Grupo\u0007',
            file: A,
            specs: [
              {
                title: 'omitida',
                file: A,
                tests: [
                  {
                    annotations: [],
                    results: [
                      {
                        status: 'skipped',
                        duration: 0,
                        annotations: [{ type: 'skip', description: 'sin\ncontrato' }],
                        errors: [{ message: 'secreto' }],
                      },
                    ],
                  },
                ],
              },
              { title: 'listada', file: A, tests: [{ annotations: [], results: [] }] },
            ],
          },
        ],
      },
    ],
  };
  const tests = collectReportTests(report);
  assert.deepEqual(tests, [
    { id: `${A} › suelto`, file: A, status: 'passed', skipReason: null, durationMs: 5 },
    {
      id: `${A} › Grupo › omitida`,
      file: A,
      status: 'skipped',
      skipReason: 'sin contrato',
      durationMs: 0,
    },
    { id: `${A} › Grupo › listada`, file: A, status: 'didNotRun', skipReason: null, durationMs: 0 },
  ]);
  assert.doesNotMatch(JSON.stringify(tests), /secreto|token/u);
  assert.throws(() => collectReportTests({ ...report, errors: [{}] }), /errores de carga/u);
  assert.throws(() => collectReportTests({}), /sin suites/u);
});

test('verifyManifestCoverage falla con specs sin asignar o inexistentes', () => {
  const listed = [...SHARD_ONE, ...SHARD_TWO];
  verifyManifestCoverage(info(), listed);
  assert.throws(
    () => verifyManifestCoverage(info(), [...listed, ...passed('portal-nueva.spec.ts', 1)]),
    /sin asignar.*portal-nueva/u,
  );
  assert.throws(
    () =>
      verifyManifestCoverage(
        info(),
        listed.filter((entry) => entry.file !== C),
      ),
    /no existen.*portal-c-live/u,
  );
});

test('verifyShardSelection exige exactamente las pruebas de la parte', () => {
  const listed = [...SHARD_ONE, ...SHARD_TWO];
  verifyShardSelection(info(), 2, listed, SHARD_TWO);
  assert.throws(() => verifyShardSelection(info(), 2, listed, SHARD_TWO.slice(1)), /faltan 1/u);
  assert.throws(
    () => verifyShardSelection(info(), 2, listed, [...SHARD_TWO, SHARD_ONE[0]]),
    /sobran 1/u,
  );
  assert.throws(
    () => verifyShardSelection(info(), 2, listed, [...SHARD_TWO, SHARD_TWO[0]]),
    /repetida/u,
  );
});

test('verifyGate acepta la unión completa con la línea base y las omisiones declaradas', () => {
  const result = verifyGate(info(), complete());
  assert.equal(result.suiteTotal, 31);
  assert.equal(result.passed, 30);
  assert.equal(result.skipped, 1);
  assert.deepEqual(
    result.perShard.map((entry) => [entry.shard, entry.tests]),
    [
      [1, 20],
      [2, 11],
    ],
  );
});

test('verifyGate falla por parte ausente, repetida o con marcadores en rojo', () => {
  const [one, two] = complete();
  assert.throws(() => verifyGate(info(), [one]), /se esperaban 2/u);
  assert.throws(() => verifyGate(info(), [one, one]), /repetida/u);
  for (const [name, from, to] of [
    ['exit', 'E2E_PLAYWRIGHT_EXIT=0', 'E2E_PLAYWRIGHT_EXIT=1'],
    ['cleanup', 'E2E_CLEANUP=OK', ''],
    ['setup', 'E2E_SETUP=OK|', 'E2E_SETUP=FAILED|'],
    ['flaky', 'E2E_PLAYWRIGHT_FLAKY=0', 'E2E_PLAYWRIGHT_FLAKY=1'],
    ['cuarentena', 'E2E_PLAYWRIGHT_QUARANTINED=0', 'E2E_PLAYWRIGHT_QUARANTINED=1'],
    ['marcador de parte', 'E2E_PLAYWRIGHT_SHARD=2/2', 'E2E_PLAYWRIGHT_SHARD=1/2'],
  ]) {
    assert.throws(
      () => verifyGate(info(), [one, { ...two, text: two.text.replace(from, to) }]),
      Error,
      name,
    );
  }
  assert.throws(() => verifyGate(info(), [one, { ...two, results: undefined }]), /falta el JSON/u);
});

test('verifyGate falla por caso duplicado, faltante, sobrante o en otra parte', () => {
  assert.throws(
    () => verifyGate(info(), [input(1, [...SHARD_ONE, SHARD_TWO[0]]), input(2, SHARD_TWO)]),
    /repetida entre partes|no está asignado/u,
  );
  assert.throws(
    () => verifyGate(info(), [input(1, SHARD_ONE.slice(1)), input(2, SHARD_TWO)]),
    /faltan 1 pruebas/u,
  );
  const ghost = passed(A, 1, 'fantasma');
  assert.throws(
    () => verifyGate(info(), [input(1, [...SHARD_ONE, ...ghost]), input(2, SHARD_TWO)]),
    /sobran 1 pruebas/u,
  );
  assert.throws(
    () => verifyGate(info(), [input(1, SHARD_ONE), input(2, [...SHARD_TWO, ...passed(A, 1, 'x')])]),
    /no está asignado a la parte 2/u,
  );
  assert.throws(
    () => verifyGate(info(), [input(1, SHARD_ONE), input(2, SHARD_TWO, { suite: SUITE.slice(1) })]),
    /difiere entre partes/u,
  );
});

test('verifyGate exige las omisiones declaradas, prueba por prueba y con su motivo', () => {
  const undeclared = [...SHARD_ONE];
  undeclared[0] = { ...undeclared[0], status: 'skipped', skipReason: 'otra' };
  assert.throws(
    () => verifyGate(info(), [input(1, undeclared), input(2, SHARD_TWO)]),
    /omisión no declarada|línea base/u,
  );

  const otherReason = SHARD_TWO.map((entry) =>
    entry.status === 'skipped' ? { ...entry, skipReason: 'motivo cambiado' } : entry,
  );
  assert.throws(
    () => verifyGate(info(), [input(1, SHARD_ONE), input(2, otherReason)]),
    /motivo distinto/u,
  );

  const nowPasses = SHARD_TWO.map((entry) =>
    entry.status === 'skipped' ? { ...entry, status: 'passed', skipReason: null } : entry,
  );
  assert.throws(
    () => verifyGate(info(), [input(1, SHARD_ONE), input(2, nowPasses)]),
    /ya no ocurre/u,
  );

  const failed = SHARD_TWO.map((entry, index) =>
    index === 0 ? { ...entry, status: 'failed' } : entry,
  );
  assert.throws(
    () => verifyGate(info(), [input(1, SHARD_ONE), input(2, failed)]),
    /no terminaron/u,
  );
});

test('verifyGate aplica la línea base de aprobadas', () => {
  const manifest = fixtureManifest({
    baseline: { ...fixtureManifest().baseline, passed: 31 },
  });
  assert.throws(() => verifyGate(info(manifest), complete()), /línea base \(31\)/u);
});

test('verifyGate exige MOD13 en exactamente una parte y recogido por ella', () => {
  const withoutMod13 = SHARD_ONE.filter((entry) => entry.file !== MOD13_SPEC_FILE);
  assert.throws(
    () =>
      verifyGate(info(), [
        input(1, withoutMod13, { suite: SUITE.filter((id) => !id.startsWith(MOD13_SPEC_FILE)) }),
        input(2, SHARD_TWO, { suite: SUITE.filter((id) => !id.startsWith(MOD13_SPEC_FILE)) }),
      ]),
    /MOD13 corrió en 0 partes|línea base/u,
  );
  assert.throws(
    () =>
      verifyGate(info(), [
        input(1, SHARD_ONE, { text: markers(1, { mod13: false }) }),
        input(2, SHARD_TWO),
      ]),
    /no lo recogió/u,
  );
});

test('verifyGate exige que el grupo corra completo y en su orden', () => {
  const reversed = [
    ...SHARD_TWO.filter((entry) => entry.file === C),
    ...SHARD_TWO.filter((entry) => entry.file === B),
  ];
  assert.throws(
    () => verifyGate(info(), [input(1, SHARD_ONE), input(2, reversed)]),
    /grupo tenant-compartido/u,
  );
});

test('readShardInputs lee los artefactos y durationReport calcula el desvío', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'iwana-r41-gate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const entry of complete()) {
    const directory = path.join(root, entry.source);
    mkdirSync(directory);
    writeFileSync(path.join(directory, SUMMARY_FILE), entry.text);
    writeFileSync(path.join(directory, RESULTS_FILE), JSON.stringify(entry.results));
  }
  mkdirSync(path.join(root, 'e2e-r41-summary'));

  const inputs = readShardInputs(root);
  assert.deepEqual(
    inputs.map((entry) => entry.source),
    ['e2e-r41-summary-1', 'e2e-r41-summary-2'],
  );
  assert.equal(verifyGate(info(), inputs).passed, 30);
  const durations = durationReport(inputs);
  assert.deepEqual(
    durations.byShard.map((entry) => entry.ms),
    [20000, 10000],
  );
  assert.equal(durations.rebalance, true);

  rmSync(path.join(root, 'e2e-r41-summary-2', RESULTS_FILE));
  assert.throws(() => readShardInputs(root), /falta e2e-r41-results\.json/u);
  assert.throws(() => readShardInputs(path.join(root, 'no-existe')), /ausente/u);
});

test('el desvío entre partes usa la duración de Playwright, con la preparación de cada spec', () => {
  const inputs = complete().map((entry) => ({
    ...entry,
    results: { ...entry.results, playwrightMs: 300_000 },
  }));
  const durations = durationReport(inputs);
  assert.deepEqual(
    durations.byShard.map((entry) => entry.ms),
    [300_000, 300_000],
  );
  assert.equal(durations.rebalance, false);
});

// Sin este dato el desvío vuelve en silencio a la suma de las pruebas.
test('el provisionador mide la suite sin el listado previo y lo escribe en los resultados', () => {
  const source = readFileSync(path.join('scripts', 'e2e-provision-operational.mjs'), 'utf8');
  assert.match(
    source,
    /const suiteStartedAt = Date\.now\(\);\n\s+result = spawnSync\(command, playwrightArgs, \{[\s\S]*?\n\s+\}\);\n\s+const playwrightMs = Date\.now\(\) - suiteStartedAt;\n/u,
  );
  assert.match(source, /writeShardResults\(listedTests, executedTests, playwrightMs\);/u);
  assert.match(source, /shards: r41Shard\.manifestInfo\.shards,\n\s+playwrightMs,\n/u);
});

test('el manifiesto versionado asigna exactamente las specs del portal con API real', () => {
  const { manifest, shardByFile } = loadManifest();
  // Recursivo (Playwright recorre subcarpetas) y por nombre de archivo, como el manifiesto.
  const realApi = readdirSync(path.join('e2e', 'tests'), { recursive: true })
    .map((file) => path.basename(file))
    .filter((file) => /^portal-.*-live\.spec\.ts$/u.test(file));
  // Usan la API real sin el sufijo -live.
  realApi.push('portal-billing-flow.spec.ts', 'portal-busqueda-global.spec.ts');
  assert.deepEqual([...shardByFile.keys()].sort(), realApi.sort());
  const privacy = manifest.groups.find((group) => group.name === 'tenant-privacidad');
  assert.ok(privacy, 'falta el grupo del tenant de privacidad (spec §4.1)');
  assert.equal(privacy.files.length, 7);
  // Publica la plantilla sembrada y cambia el horario de ese tenant: nadie puede correr detrás.
  assert.equal(privacy.files.at(-1), 'portal-settings-reglas-live.spec.ts');
  assert.ok(manifest.baseline.passed >= 30);
});

test('escapeWorkflowCommand impide abrir otro comando de flujo (SEC-R41-01)', () => {
  assert.equal(
    escapeWorkflowCommand('50% falló\r\n::add-mask::x\nfin'),
    '50%25 falló%0D%0A::add-mask::x%0Afin',
  );
  assert.doesNotMatch(escapeWorkflowCommand('a\nb\rc'), /[\r\n]/u);
});

test('redactSecrets oculta tokens, JWT, credenciales y correos (SEC-R41-02)', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJh';
  const text = redactSecrets(
    `Authorization: Bearer abc.def-123 ${jwt} password=Sup3r! api_key: "k-1" token=t admin@tenant.invalid`,
  );
  assert.doesNotMatch(text, /abc\.def-123|eyJhbGci|Sup3r|k-1|admin@tenant/u);
  assert.match(text, /Bearer \[redactado\]/u);
  assert.match(text, /\[jwt-redactado\]/u);
  assert.match(text, /password=\[redactado\]/u);
  assert.match(text, /\[correo-redactado\]/u);
  assert.equal(redactSecrets(text), text, 'la redacción debe ser idempotente');
});

test('collectReportTests redacta títulos y motivos con secretos o correos', () => {
  const [entry] = collectReportTests({
    suites: [
      {
        title: A,
        file: A,
        specs: [
          {
            title: 'login de qa@tenant.invalid',
            file: A,
            tests: [
              {
                annotations: [{ type: 'skip', description: 'falta token=abc123 de ops@x.invalid' }],
                results: [{ status: 'skipped', duration: 0 }],
              },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(entry.id, `${A} › login de [correo-redactado]`);
  assert.equal(entry.skipReason, 'falta token=[redactado] de [correo-redactado]');
});

test('verifyGate vuelve a sanear el JSON de las partes (defensa en profundidad)', () => {
  const tainted = SHARD_ONE.map((entry, index) =>
    index === 0 ? { ...entry, id: `${entry.id.replace(' › ', ' \u0007› ')}` } : entry,
  );
  const suite = SUITE.map((id, index) => (index === 0 ? tainted[0].id : id));
  assert.equal(
    verifyGate(info(), [input(1, tainted, { suite }), input(2, SHARD_TWO, { suite })]).passed,
    30,
  );
  assert.throws(
    () =>
      verifyGate(info(), [
        input(1, [{ ...SHARD_ONE[0], id: 42 }, ...SHARD_ONE.slice(1)]),
        input(2, SHARD_TWO),
      ]),
    /tests\[\]\.id no es texto/u,
  );
  const emailReason = SHARD_TWO.map((entry) =>
    entry.status === 'skipped'
      ? { ...entry, skipReason: 'sin datos heredados qa@x.invalid' }
      : entry,
  );
  assert.throws(
    () => verifyGate(info(), [input(1, SHARD_ONE), input(2, emailReason)]),
    /motivo distinto/u,
  );
});

test('los títulos y motivos de la línea base sobreviven intactos a la redacción', () => {
  const { manifest } = loadManifest();
  assert.equal(manifest.baseline.skipped.length, 2);
  for (const skip of manifest.baseline.skipped) {
    assert.equal(sanitizeReason(skip.reason), skip.reason);
    assert.equal(sanitizeText(skip.title), skip.title);
  }
});

test('validateManifest aplica la separación mínima de spread (límite por tenant)', () => {
  const files = ['portal-a.spec.ts', 'portal-b.spec.ts', 'portal-c.spec.ts', 'portal-d.spec.ts'];
  const base = (shards, spread) => ({
    version: 1,
    shards: 2,
    baseline: { passed: 1, reason: 'fixture', skipped: [] },
    files: [
      ...files.map((file, index) => ({ file, shard: shards[index] })),
      { file: 'portal-z.spec.ts', shard: 2 },
    ],
    spread,
  });
  const rule = (overrides = {}) => [
    {
      name: 'tenant',
      reason: 'límite por tenant',
      anchor: 'portal-d.spec.ts',
      files: ['portal-a.spec.ts'],
      minSpecsBetween: 2,
      ...overrides,
    },
  ];
  // a … d en la parte 1 con b y c entre ambas: 2 specs, cumple.
  validateManifest(base([1, 1, 1, 1], rule()));
  // En partes distintas no hay restricción.
  validateManifest(base([1, 1, 1, 2], rule({ minSpecsBetween: 50 })));
  assert.throws(
    () => validateManifest(base([1, 2, 1, 1], rule())),
    /1 specs entre ambas \(mínimo 2/u,
  );
  assert.throws(() => validateManifest(base([1, 1, 1, 1], rule({ minSpecsBetween: 0 }))), /≥ 1/u);
  assert.throws(
    () => validateManifest(base([1, 1, 1, 1], rule({ anchor: 'portal-x.spec.ts' }))),
    /no está en files/u,
  );
  assert.throws(
    () => validateManifest(base([1, 1, 1, 1], rule({ files: ['portal-d.spec.ts'] }))),
    /repite su anchor/u,
  );
  assert.throws(() => validateManifest(base([1, 1, 1, 1], rule({ reason: '' }))), /reason/u);
});

test('el manifiesto versionado separa MOD13 de las demás specs del tenant operativo', () => {
  const { manifest, shardByFile } = loadManifest();
  const rule = manifest.spread.find((entry) => entry.name === 'tenant-operativo-evidencias');
  assert.ok(rule, 'falta la regla del límite eo-evidence-media (spec §4.1 v1.2)');
  assert.equal(rule.anchor, MOD13_SPEC_FILE);
  assert.ok(rule.minSpecsBetween >= 9);
  assert.deepEqual([...rule.files].sort(), [
    'portal-mod05-cierre-venta-f2-live.spec.ts',
    'portal-mod05-cierre-venta-live.spec.ts',
  ]);
  assert.equal(shardByFile.get(MOD13_SPEC_FILE), 2);
  assert.equal(shardByFile.get('portal-mod05-cierre-venta-live.spec.ts'), 1);
});

test('la limpieza E2E va en una transacción por sentencia y registra el motivo saneado', () => {
  const args = cleanupPsqlArgs(['e2e-a', 'e2e-b', 'e2e-c']);
  const commands = args.filter((_, index) => args[index - 1] === '-c');
  assert.deepEqual(args.slice(0, 2), ['-v', 'ON_ERROR_STOP=1']);
  assert.equal(commands.length, 4);
  for (const command of commands) assert.equal(command.split(';').filter(Boolean).length, 1);
  assert.equal(commands[0], 'DROP SCHEMA IF EXISTS "tenant_e2e_a" CASCADE;');
  assert.match(commands[3], /^DELETE FROM public\.tenants WHERE slug IN \('e2e-a', /u);

  const detail = cleanupFailureDetail({
    status: 1,
    stderr: `NOTICE:  drop cascades to ${'t'.repeat(400)}\nERROR:  out of shared memory\nHINT:  a@b.co password=abc ${'x'.repeat(500)}`,
  });
  assert.match(detail, /^E2E_CLEANUP_DETAIL=ERROR: out of shared memory HINT: \[correo/u);
  assert.doesNotMatch(detail, /\n|abc |a@b\.co/u);
  assert.ok(detail.length <= 'E2E_CLEANUP_DETAIL='.length + 300);
  assert.match(cleanupFailureDetail({ status: null, signal: 'SIGKILL' }), /SIGKILL$/u);
  assert.equal(parseProvisionerMarkers(`${detail}\nE2E_CLEANUP=FAILED`).cleanup, 'FAILED');
});
