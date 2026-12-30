import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { UNIT_API_SHARDS, expectedSpecs } from './unit-api-shards.mjs';

const config = createRequire(import.meta.url)('../apps/api/jest.config.js');
const SPECS = expectedSpecs(config);
const UTIL = path.resolve(
  'apps/api/src/modules/inventory/services/serialized-asset-useful-life.util.ts',
);

/** Cobertura de un archivo con diez sentencias, de las que cada parte ejecuta las indicadas. */
const coverageOf = (file, executed) => {
  const at = (line) => ({ start: { line, column: 0 }, end: { line, column: 9 } });
  const lines = Array.from({ length: 10 }, (_, index) => index + 1);
  return {
    [file]: {
      path: file,
      statementMap: Object.fromEntries(lines.map((line) => [line, at(line)])),
      s: Object.fromEntries(lines.map((line) => [line, executed.includes(line) ? 1 : 0])),
      fnMap: {},
      f: {},
      branchMap: {},
      b: {},
    },
  };
};

function gate(edit = () => {}) {
  const parts = Array.from({ length: UNIT_API_SHARDS }, (_, part) => ({
    specs: SPECS.filter((_, index) => index % UNIT_API_SHARDS === part).map((name) => ({
      name,
      status: 'passed',
      assertionResults: [{ title: 'caso', status: 'passed' }],
    })),
    // Ninguna parte llega sola al 80 %; juntas suman 9 de 10.
    coverage: coverageOf(UTIL, part === 0 ? [1, 2, 3, 4, 5] : [5, 6, 7, 8, 9]),
  }));
  edit(parts);
  const root = mkdtempSync(path.join(tmpdir(), 'unit-api-'));
  try {
    parts.forEach(({ specs, coverage }, index) => {
      const directory = path.join(root, `unit-api-results-${index + 1}`);
      mkdirSync(directory);
      const results = { redisMarkers: 0, testResults: specs };
      writeFileSync(path.join(directory, 'results.json'), JSON.stringify(results));
      writeFileSync(path.join(directory, 'coverage-final.json'), JSON.stringify(coverage));
    });
    const script = fileURLToPath(new URL('./unit-api-shards.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [script, 'gate', root], { encoding: 'utf8' });
    return { status: run.status, output: run.stdout + run.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const rejects = (edit, reason) => {
  const { status, output } = gate(edit);
  assert.equal(status, 1, output);
  assert.match(output, reason);
};

test('las partes unidas cumplen el umbral que ninguna cumple sola', () => {
  const { status, output } = gate();
  assert.equal(status, 0, output);
  assert.match(output, new RegExp(`PASS \\(${SPECS.length} specs;.*statements 90 %`, 'u'));
});

test('acepta una suite en verde con pruebas omitidas', () => {
  const { status, output } = gate((parts) => (parts[0].specs[0].status = 'focused'));
  assert.equal(status, 0, output);
});

test('rechaza cobertura insuficiente o sin el archivo del umbral', () => {
  rejects((parts) => (parts[1].coverage = coverageOf(UTIL, [5])), /statements 50 % < 80 %/u);
  rejects((parts) => {
    for (const part of parts) part.coverage = {};
  }, /sin cobertura para el umbral[\s\S]*cobertura vacía/u);
});

test('rechaza partes que faltan y specs perdidas, repetidas o fallidas', () => {
  rejects((parts) => parts.pop(), /se esperaban las partes 1, 2 y hay: 1/u);
  rejects((parts) => parts[0].specs.pop(), /no corrió: apps\/api\/src/u);
  rejects((parts) => parts[1].specs.push(parts[0].specs[0]), /suite repetida entre partes/u);
  rejects((parts) => (parts[0].specs[0].status = 'failed'), /suite fallida/u);
});
