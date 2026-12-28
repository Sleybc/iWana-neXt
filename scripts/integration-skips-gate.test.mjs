import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./integration-skips-gate.mjs', import.meta.url));
const RUNS = 'apps/x/src/corre.integration.spec.ts';
const SKIPPED = 'apps/x/src/sub/omitida.integration.spec.ts';

const result = (spec, status) => ({
  name: spec,
  status: status === 'passed' ? 'passed' : 'skipped',
  assertionResults: [{ status }],
});
const declared = (spec, reason = 'necesita un servicio que el job no tiene') => ({ spec, reason });

/** Árbol mínimo con dos specs; devuelve la salida del gate. */
function gate({ report = [result(RUNS, 'passed'), result(SKIPPED, 'passed')], skips = [] } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'skips-gate-'));
  try {
    for (const spec of [RUNS, SKIPPED]) {
      mkdirSync(path.join(root, path.dirname(spec)), { recursive: true });
      writeFileSync(path.join(root, spec), '');
    }
    writeFileSync(path.join(root, 'report.json'), JSON.stringify({ testResults: report }));
    writeFileSync(path.join(root, 'skips.json'), JSON.stringify({ expectedSkips: skips }));
    const run = spawnSync(
      process.execPath,
      [
        script,
        ...['--label', 'x', '--source', 'apps/x/src', '--suffix', '.integration.spec.ts'],
        ...['--report', 'report.json', '--expected', 'skips.json'],
      ],
      { cwd: root, encoding: 'utf8' },
    );
    return { status: run.status, output: run.stdout + run.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const skippedReport = [result(RUNS, 'passed'), result(SKIPPED, 'pending')];

test('pasa cuando todas las suites corren', () => {
  const { status, output } = gate();
  assert.equal(status, 0, output);
  assert.match(output, /2 de 2 suites ejecutadas, 0 omitidas; 2 de 2 pruebas/);
});

test('pasa con una omisión declarada', () => {
  const { status, output } = gate({ report: skippedReport, skips: [declared(SKIPPED)] });
  assert.equal(status, 0, output);
  assert.match(output, /1 de 2 suites ejecutadas, 1 omitidas/);
});

for (const [name, input, message] of [
  ['omisión completa no declarada', { report: skippedReport }, `no declarada: ${SKIPPED}`],
  ['suite ausente del reporte', { report: [result(RUNS, 'passed')] }, `no declarada: ${SKIPPED}`],
  [
    'declaración de una suite que ya no existe',
    { skips: [declared('apps/x/src/borrada.integration.spec.ts')] },
    'ya no existe',
  ],
  ['declaración de una suite que ya corre', { skips: [declared(SKIPPED)] }, 'ya ejecuta tests'],
  ['motivo vacío', { report: skippedReport, skips: [declared(SKIPPED, '  ')] }, 'motivo no vacío'],
  [
    'declaración duplicada',
    { report: skippedReport, skips: [declared(SKIPPED), declared(SKIPPED)] },
    'duplicada',
  ],
]) {
  test(`rojo: ${name}`, () => {
    const { status, output } = gate(input);
    assert.equal(status, 1, output);
    assert.ok(output.includes(message), output);
  });
}
