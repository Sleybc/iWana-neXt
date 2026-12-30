// Unitarias de la API repartidas en partes con `jest --shard`.
//
//   node scripts/unit-api-shards.mjs reduce <jest.json> <salida.json>
//   node scripts/unit-api-shards.mjs gate <directorio>
//
// Cada parte mide solo lo que ejecuta, así que ninguna evalúa el umbral. `gate` comprueba que las
// partes suman todas las specs, une su cobertura y exige el `coverageThreshold` de la API.
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { mergeParts, reduceReport } from './integration-api-shards.mjs';

export const UNIT_API_SHARDS = 2;
const API = path.resolve('apps/api');
const ARTIFACT_PATTERN = /^unit-api-results-([1-9]\d*)$/u;
const METRICS = ['statements', 'branches', 'functions', 'lines'];

/** Specs que debe correr `jest.config.js`: las mismas que lista `jest --listTests`. */
export function expectedSpecs(config, root = API) {
  const matches = new RegExp(config.testRegex, 'u');
  const ignored = config.testPathIgnorePatterns.map((pattern) => new RegExp(pattern, 'u'));
  return readdirSync(path.join(root, config.rootDir), { recursive: true })
    .map((file) => `apps/api/${config.rootDir}/${file.split(path.sep).join('/')}`)
    .filter((file) => matches.test(file) && !ignored.some((pattern) => pattern.test(file)));
}

export function checkSpecs(testResults, expected) {
  const ran = new Set(testResults.map((result) => result.name));
  return [
    ...expected.filter((spec) => !ran.has(spec)).map((spec) => `no corrió: ${spec}`),
    // Jest llama `focused` a una suite en verde con alguna prueba omitida.
    ...testResults
      .filter((result) => !['passed', 'skipped', 'focused'].includes(result.status))
      .map((result) => `suite fallida: ${result.name}`),
  ];
}

/** `coverageThreshold` por ruta, sobre la cobertura ya unida. Una regla sin archivos es un error. */
export function checkThresholds(coverage, thresholds, sourceRoot) {
  const rules = Object.entries(thresholds ?? {});
  if (rules.length === 0) return ['la API no declara coverageThreshold.'];
  return rules.flatMap(([glob, limits]) => {
    if (glob === 'global') return ['este gate solo evalúa umbrales por ruta, no `global`.'];
    const files = coverage
      .files()
      .filter((file) => path.matchesGlob(path.relative(sourceRoot, file), glob));
    if (files.length === 0) return [`sin cobertura para el umbral ${glob}`];
    return files.flatMap((file) => {
      const summary = coverage.fileCoverageFor(file).toSummary();
      return Object.entries(limits)
        .filter(([metric, minimum]) => !(summary[metric].pct >= minimum))
        .map(
          ([metric, minimum]) =>
            `${path.basename(file)}: ${metric} ${summary[metric].pct} % < ${minimum} %`,
        );
    });
  });
}

/** La biblioteca que usa el propio Jest para medir; no es dependencia directa del repo. */
export function coverageLibrary() {
  const fromApi = createRequire(path.join(API, 'package.json'));
  const fromJest = createRequire(fromApi.resolve('jest'));
  const fromCore = createRequire(fromJest.resolve('@jest/core'));
  return createRequire(fromCore.resolve('@jest/reporters'))('istanbul-lib-coverage');
}

function reduce(reportPath, outputPath) {
  if (!reportPath || !outputPath) throw new Error('uso: reduce <jest.json> <salida.json>');
  const reduced = reduceReport(JSON.parse(readFileSync(reportPath, 'utf8')), 0);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(reduced));
  console.log(`${reduced.testResults.length} suites en esta parte`);
}

function gate(directory) {
  if (!directory) throw new Error('uso: gate <directorio-de-partes>');
  const read = (entry, file) => JSON.parse(readFileSync(path.join(directory, entry, file), 'utf8'));
  const entries = readdirSync(directory).filter((entry) => ARTIFACT_PATTERN.test(entry));
  const { testResults } = mergeParts(
    entries.map((entry) => ({
      shard: Number(ARTIFACT_PATTERN.exec(entry)[1]),
      ...read(entry, 'results.json'),
    })),
    UNIT_API_SHARDS,
  );
  const config = createRequire(import.meta.url)(path.join(API, 'jest.config.js'));
  const coverage = coverageLibrary().createCoverageMap({});
  for (const entry of entries) coverage.merge(read(entry, 'coverage-final.json'));

  const total = coverage.getCoverageSummary();
  const errors = [
    ...checkSpecs(testResults, expectedSpecs(config)),
    ...checkThresholds(coverage, config.coverageThreshold, path.join(API, config.rootDir)),
  ];
  // 0/0 cumple cualquier umbral: exige que se haya medido algo.
  if (!(total.statements.total > 0)) errors.push('cobertura vacía (0/0).');
  if (errors.length > 0) throw new Error(errors.join('\n- '));

  const tests = testResults.flatMap((result) => result.assertionResults);
  const passed = tests.filter((test) => test.status === 'passed').length;
  const figures = METRICS.map((metric) => `${metric} ${total[metric].pct} %`).join(' · ');
  const message = `Unitarias API: PASS (${testResults.length} specs; ${passed} de ${tests.length} pruebas aprobadas; ${figures})`;
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === 'reduce') reduce(...args);
    else if (command === 'gate') gate(...args);
    else throw new Error('uso: unit-api-shards.mjs reduce … | gate <directorio>');
  } catch (error) {
    console.error(`Unitarias API: FAIL\n- ${error.message}`);
    process.exitCode = 1;
  }
}
