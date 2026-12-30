import assert from 'node:assert/strict';
import test from 'node:test';

import {
  portalConfig,
  splitByDuration,
  unmockedRequests,
  verifyPortalGate,
} from './lib/e2e-portal-split.mjs';
import { loadManifest } from './lib/e2e-r41-shards.mjs';

const LIVE = 'portal-z-live.spec.ts';
const tests = (file, count, status = 'passed') =>
  Array.from({ length: count }, (_, index) => ({
    id: `${file} › caso ${index}`,
    file,
    status,
    skipReason: status === 'skipped' ? 'requiere API real' : null,
    durationMs: 1,
  }));
const ALL = [
  ...tests('portal-a.spec.ts', 5),
  ...tests('portal-b.spec.ts', 3),
  ...tests('portal-c.spec.ts', 2),
  ...tests(LIVE, 1, 'skipped'),
];
const info = {
  manifest: { portal: { shards: 2, passed: 10, reason: 'fixture' } },
  shardByFile: new Map([[LIVE, 1]]),
};
const parts = () =>
  splitByDuration(ALL, 2).map((files, index) => ({
    shard: index + 1,
    suite: ALL.map((entry) => entry.id),
    tests: ALL.filter((entry) => files.includes(entry.file)).map((entry) => ({ ...entry })),
  }));

test('reparte sin perder ni repetir archivos', () => {
  const split = splitByDuration(ALL, 2);
  assert.deepEqual(split, [
    ['portal-a.spec.ts', LIVE],
    ['portal-b.spec.ts', 'portal-c.spec.ts'],
  ]);
  assert.deepEqual(splitByDuration([...ALL].reverse(), 2), split, 'no depende del orden');
});

test('una spec lenta pesa por sus segundos, no por su número de pruebas', () => {
  assert.deepEqual(splitByDuration(ALL, 2, { 'portal-c.spec.ts': 60 }), [
    ['portal-c.spec.ts'],
    ['portal-a.spec.ts', 'portal-b.spec.ts', LIVE],
  ]);
  assert.throws(
    () => splitByDuration(ALL, 2, { 'portal-renombrada.spec.ts': 60 }),
    /no están en la suite: portal-renombrada\.spec\.ts/u,
  );
});

test('nombra cada petición sin simular una vez, sin sus parámetros', () => {
  const log = [
    '  ✓  1 [chromium] › e2e/tests/portal-a.spec.ts:1:1 › caso (1.0s)',
    '[WebServer] Failed to proxy http://127.0.0.1:3000/api/v1/users?limit=100 Error: connect ECONNREFUSED',
    '[WebServer] Failed to proxy http://127.0.0.1:3000/api/v1/users Error: connect ECONNREFUSED',
    '[WebServer] Failed to proxy http://127.0.0.1:3000/api/v1/auth/me Error: connect ECONNREFUSED',
  ].join('\n');
  assert.deepEqual(
    [...unmockedRequests(log)],
    [
      ['/api/v1/users', 2],
      ['/api/v1/auth/me', 1],
    ],
  );
  assert.equal(unmockedRequests('  1250 passed (5.0m)').size, 0);
});

test('la unión completa pasa', () => {
  assert.deepEqual(verifyPortalGate(info, parts()), { total: 11, passed: 10, skipped: 1 });
});

for (const [name, change, expected] of [
  ['falta una parte', (p) => p.slice(1), /partes 1\.\.2/u],
  ['parte repetida', (p) => [p[0], p[0]], /partes 1\.\.2/u],
  ['falta una prueba', (p) => (p[0].tests.pop(), p), /faltan 1/u],
  [
    'sobra una prueba',
    (p) => (p[0].tests.push({ ...p[0].tests[0], id: 'portal-a.spec.ts › no listada' }), p),
    /sobran 1/u,
  ],
  ['prueba repetida', (p) => (p[0].tests.push(p[1].tests[0]), p), /repetida/u],
  ['prueba fallida', (p) => ((p[0].tests[0].status = 'failed'), p), /terminó en failed/u],
  ['listados distintos', (p) => (p[1].suite.pop(), p), /difiere entre partes/u],
  [
    'omitida que R4.1 no corre',
    (p) => ((p[0].tests.find((t) => t.file !== LIVE).status = 'skipped'), p),
    /no está en e2e\/r41-shards\.json/u,
  ],
]) {
  test(`queda en rojo: ${name}`, () => {
    assert.throws(() => verifyPortalGate(info, change(parts())), expected);
  });
}

test('queda en rojo bajo el mínimo y sin configuración válida', () => {
  const high = { ...info, manifest: { portal: { shards: 2, passed: 11, reason: 'x' } } };
  assert.throws(() => verifyPortalGate(high, parts()), /por debajo del mínimo/u);
  assert.throws(() => portalConfig({}), /portal/u);
  assert.throws(() => portalConfig({ portal: { shards: 2, reason: 'x' } }), /passed/u);
  assert.throws(() => portalConfig({ portal: { shards: 2, passed: 1, reason: ' ' } }), /reason/u);
  assert.throws(
    () => portalConfig({ portal: { shards: 2, passed: 1, reason: 'x', seconds: { a: 0 } } }),
    /seconds\[a\]/u,
  );
});

test('el manifiesto versionado trae una configuración de portal válida', () => {
  const { manifest } = loadManifest();
  assert.deepEqual(portalConfig(manifest), {
    shards: manifest.portal.shards,
    passed: manifest.portal.passed,
    seconds: manifest.portal.seconds,
  });
});
