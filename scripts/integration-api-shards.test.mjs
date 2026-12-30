import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { API_SHARDS, mergeParts, reduceReport } from './integration-api-shards.mjs';

const SUFFIX = '.postgres.integration.spec.ts';
const SPECS = readdirSync('apps/api/src', { recursive: true })
  .map((file) => `apps/api/src/${file.split(path.sep).join('/')}`)
  .filter((file) => file.endsWith(SUFFIX))
  .sort();
const SKIPS = JSON.parse(readFileSync('apps/api/integration-expected-skips.json', 'utf8'));
const SKIPPED = new Set(SKIPS.expectedSkips.map((entry) => entry.spec));
const B5 = SPECS.find((spec) => spec.includes('/b5-identity-conversion.'));
const K2 = SPECS.find((spec) => spec.includes('/reencrypt-aes.pii.'));
const RACES = SPECS.find((spec) => spec.includes('/auth-credential-races.'));
const OTHER = SPECS.find((spec) => !SKIPPED.has(spec) && ![B5, K2, RACES].includes(spec));
const TITLES = {
  [B5]: Array.from({ length: 41 }, (_, index) => `b5 ${index}`),
  [K2]: Array.from({ length: 5 }, (_, index) => `k2 ${index}`),
  [RACES]: [
    'rotar no reinicia el inicio y a las 12 h la familia cae',
    'dos renovaciones simultáneas: una gana y hereda el inicio',
  ],
};

const suite = (name) => ({
  name,
  status: SKIPPED.has(name) ? 'skipped' : 'passed',
  assertionResults: (TITLES[name] ?? ['caso']).map((title) => ({
    title,
    status: SKIPPED.has(name) ? 'pending' : 'passed',
  })),
});
/** Partes correctas con las specs del repo; `edit` las altera. */
function gate(edit = (parts) => parts) {
  const parts = edit(
    Array.from({ length: API_SHARDS }, (_, part) => ({
      redisMarkers: part === 1 ? 2 : 0,
      testResults: SPECS.filter((_, index) => index % API_SHARDS === part).map(suite),
    })),
  );
  const root = mkdtempSync(path.join(tmpdir(), 'integration-api-'));
  try {
    parts.forEach((part, index) => {
      const directory = path.join(root, `integration-api-results-${index + 1}`);
      mkdirSync(directory);
      writeFileSync(path.join(directory, 'integration-api-results.json'), JSON.stringify(part));
    });
    const script = fileURLToPath(new URL('./integration-api-shards.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [script, 'gate', root], { encoding: 'utf8' });
    return { status: run.status, output: run.stdout + run.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const patch = (spec, change) => (parts) => {
  const result = parts.flatMap((part) => part.testResults).find((entry) => entry.name === spec);
  change(result);
  return parts;
};

test('las partes que cubren todas las specs pasan', () => {
  const { status, output } = gate();
  assert.equal(status, 0, output);
  assert.match(
    output,
    new RegExp(`${SPECS.length} specs; ${SKIPPED.size} omisiones declaradas`, 'u'),
  );
});

for (const [name, edit, message] of [
  ['falta una parte', (parts) => parts.slice(0, 2), 'se esperaban las partes 1, 2, 3 y hay: 1, 2'],
  ['no hay partes', () => [], 'hay: ninguna'],
  [
    'una suite no corrió en ninguna parte',
    (parts) => {
      parts[0].testResults = parts[0].testResults.filter((entry) => entry.name !== SPECS[0]);
      return parts;
    },
    `no declarada: ${SPECS[0]}`,
  ],
  [
    'una suite corrió en dos partes',
    (parts) => {
      parts[1].testResults.push(suite(SPECS[0]));
      return parts;
    },
    `suite repetida entre partes: ${SPECS[0]}`,
  ],
  ['B5 pierde una prueba', patch(B5, (entry) => entry.assertionResults.pop()), 'B5 debe aprobar'],
  [
    'K2 omite una prueba',
    patch(K2, (entry) => (entry.assertionResults[0].status = 'pending')),
    'K2 debe aprobar',
  ],
  [
    'falta una carrera de sesión',
    patch(RACES, (entry) => entry.assertionResults.pop()),
    'Debe aprobar con Redis real: dos renovaciones',
  ],
  [
    'una prueba falló',
    patch(OTHER, (entry) => {
      entry.status = 'failed';
      entry.assertionResults[0].status = 'failed';
    }),
    `suite fallida: ${OTHER}`,
  ],
  [
    'una suite no llegó a cargar',
    patch(OTHER, (entry) => Object.assign(entry, { status: 'failed', assertionResults: [] })),
    `suite fallida: ${OTHER}`,
  ],
  [
    'sin marcas en Redis',
    (parts) => {
      parts[1].redisMarkers = 0;
      return parts;
    },
    'no escribió en Redis real',
  ],
]) {
  test(`rojo: ${name}`, () => {
    const { status, output } = gate(edit);
    assert.equal(status, 1, output);
    assert.ok(output.includes(message), output);
  });
}

test('el reporte reducido no lleva mensajes de error y usa rutas del repo', () => {
  const report = {
    testResults: [
      {
        name: path.resolve(B5),
        status: 'failed',
        message: 'secreto',
        assertionResults: [{ title: 't', status: 'failed', failureMessages: ['secreto'] }],
      },
    ],
  };
  const reduced = reduceReport(report, 1);
  assert.deepEqual(reduced.testResults, [
    { name: B5, status: 'failed', assertionResults: [{ title: 't', status: 'failed' }] },
  ]);
  assert.throws(() => reduceReport(report, Number.NaN), /marcas/u);
});

test('las partes se identifican por número', () => {
  const part = (shard) => ({ shard, redisMarkers: 0, testResults: [] });
  assert.equal(API_SHARDS, 3);
  assert.deepEqual(mergeParts([part(3), part(1), part(2)]).testResults, []);
  assert.throws(() => mergeParts([part(1), part(2), part(4)]), /hay: 1, 2, 4/u);
});
