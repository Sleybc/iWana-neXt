// Integración API repartida en partes con `jest --shard` (spec 2026-11-09-plat-ops-ci-integracion-api-tiempo §11).
//
//   node scripts/integration-api-shards.mjs reduce <jest.json> <salida.json> <marcas-redis>
//   node scripts/integration-api-shards.mjs gate <directorio>
//
// `reduce` deja solo rutas, títulos y estados: el repo es público y el reporte de Jest trae
// mensajes de error. `gate` une las partes y corre sin `pnpm install`: solo Node.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { checkIntegrationSkips } from './integration-skips-gate.mjs';

export const API_SHARDS = 3;
const RESULTS_FILE = 'integration-api-results.json';
const ARTIFACT_PATTERN = /^integration-api-results-([1-9]\d*)$/u;

const B5 =
  'apps/api/src/modules/crm/subscribers/b5-identity-conversion.postgres.integration.spec.ts';
const K2 = 'apps/api/src/cli/reencrypt-aes.pii.postgres.integration.spec.ts';
const RACES = 'apps/api/src/modules/auth/auth-credential-races.postgres.integration.spec.ts';
// Mínimo medido contra PostgreSQL real. Si la suite crece, subirlo protege también las nuevas.
const B5_MIN_TESTS = 41;
const K2_TESTS = 5;
const RACES_TITLES = [
  'rotar no reinicia el inicio y a las 12 h la familia cae',
  'dos renovaciones simultáneas: una gana y hereda el inicio',
];

export function reduceReport(report, redisMarkers, repositoryRoot = process.cwd()) {
  if (!Number.isInteger(redisMarkers) || redisMarkers < 0) {
    throw new Error('el número de marcas en Redis no es válido');
  }
  return {
    redisMarkers,
    testResults: report.testResults.map(({ name, status, assertionResults }) => ({
      name: path.relative(repositoryRoot, name).split(path.sep).join('/'),
      status,
      assertionResults: assertionResults.map(({ title, status: state }) => ({
        title,
        status: state,
      })),
    })),
  };
}

/** Une las partes ({ shard, redisMarkers, testResults }): ni faltan, ni sobran, ni repiten specs. */
export function mergeParts(parts, count = API_SHARDS) {
  const shards = parts.map((part) => part.shard).sort((a, b) => a - b);
  const expected = Array.from({ length: count }, (_, index) => index + 1);
  if (JSON.stringify(shards) !== JSON.stringify(expected)) {
    throw new Error(
      `se esperaban las partes ${expected.join(', ')} y hay: ${shards.join(', ') || 'ninguna'}`,
    );
  }
  const testResults = parts.flatMap((part) => part.testResults);
  const names = testResults.map((result) => result.name);
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated) throw new Error(`suite repetida entre partes: ${repeated}`);
  return {
    testResults,
    redisMarkers: parts.reduce((sum, part) => sum + part.redisMarkers, 0),
  };
}

/** Suites que deben correr enteras: `results` es el mapa ruta → resultado de checkIntegrationSkips. */
export function checkRequiredSuites(results, redisMarkers) {
  const errors = [];
  const tally = (spec) => {
    const result = results.get(spec);
    const all = result?.assertionResults ?? [];
    const passed = all.filter((assertion) => assertion.status === 'passed').length;
    return { all, passed, green: result?.status === 'passed' && passed === all.length };
  };
  const b5 = tally(B5);
  if (!b5.green || b5.passed < B5_MIN_TESTS) {
    errors.push(
      `B5 debe aprobar al menos ${B5_MIN_TESTS} pruebas y ninguna otra: ${b5.passed}/${b5.all.length}.`,
    );
  }
  const k2 = tally(K2);
  if (!k2.green || k2.passed !== K2_TESTS) {
    errors.push(`K2 debe aprobar exactamente ${K2_TESTS} pruebas: ${k2.passed}/${k2.all.length}.`);
  }
  for (const title of RACES_TITLES) {
    const match = tally(RACES).all.filter((assertion) => assertion.title === title);
    if (match.length !== 1 || match[0].status !== 'passed') {
      errors.push(`Debe aprobar con Redis real: ${title}`);
    }
  }
  // Incluye la suite que no llega a cargar: llega `failed` y sin pruebas, así que no cuenta como omitida.
  for (const [spec, result] of results) {
    if (result.status === 'failed') errors.push(`suite fallida: ${spec}`);
  }
  // Un doble en memoria no deja rastro: la marca de familia revocada debe existir en Redis.
  if (!(redisMarkers > 0)) errors.push('auth-credential-races no escribió en Redis real.');
  return errors;
}

function reduce(reportPath, outputPath, markers) {
  if (!reportPath || !outputPath || !/^\d+$/u.test(markers ?? '')) {
    throw new Error('uso: reduce <jest.json> <salida.json> <marcas-redis>');
  }
  const reduced = reduceReport(JSON.parse(readFileSync(reportPath, 'utf8')), Number(markers));
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(reduced));
  console.log(`${reduced.testResults.length} suites en esta parte`);
}

async function gate(directory) {
  if (!directory) throw new Error('uso: gate <directorio-de-partes>');
  const parts = readdirSync(directory).flatMap((entry) => {
    const match = ARTIFACT_PATTERN.exec(entry);
    if (!match) return [];
    const file = path.join(directory, entry, RESULTS_FILE);
    return [{ shard: Number(match[1]), ...JSON.parse(readFileSync(file, 'utf8')) }];
  });
  const merged = mergeParts(parts);
  const temporary = mkdtempSync(path.join(tmpdir(), 'iwana-integration-'));
  try {
    const reportPath = path.join(temporary, 'report.json');
    writeFileSync(reportPath, JSON.stringify(merged));
    const { errors, results, discovered, omitted } = await checkIntegrationSkips({
      sourceDir: 'apps/api/src',
      suffix: '.postgres.integration.spec.ts',
      reportPath,
      expectedSkipsPath: 'apps/api/integration-expected-skips.json',
    });
    errors.push(...checkRequiredSuites(results, merged.redisMarkers));
    if (errors.length > 0) throw new Error(errors.join('\n- '));
    const tests = [...results.values()].flatMap((result) => result.assertionResults);
    const passed = tests.filter((assertion) => assertion.status === 'passed').length;
    console.log(
      `Gate de integración API: PASS (${discovered.size} specs; ${omitted.size} omisiones declaradas; ${passed} de ${tests.length} pruebas aprobadas)`,
    );
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === 'reduce') reduce(...args);
    else if (command === 'gate') await gate(...args);
    else throw new Error('uso: integration-api-shards.mjs reduce … | gate <directorio>');
  } catch (error) {
    console.error(`Gate de integración API: FAIL\n- ${error.message}`);
    process.exitCode = 1;
  }
}
