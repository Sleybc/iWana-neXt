/**
 * Reparto del E2E operativo R4.1 en partes por manifiesto versionado
 * (`e2e/r41-shards.json`, archivo → parte), según la spec
 * docs/specs/2026-11-25-plat-ops-ci-e2e-operativo-shards.md §4.
 *
 * Sin dependencias fuera de Node: lo usan el provisionador, que corre una parte,
 * y el agregador de CI (`scripts/e2e-r41-gate.mjs`), que solo tiene checkout y
 * Node. Ninguna función lee ni escribe secretos: trabaja con nombres de archivo,
 * títulos de prueba, estados y motivos de omisión, que son texto fijo del código.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { redactSecrets } from './redact-secrets.mjs';

export const MANIFEST_PATH = join('e2e', 'r41-shards.json');
export const MOD13_SPEC_FILE = 'portal-network-provisioning-live.spec.ts';
// Piso histórico del vertical (REQUIRED_OPERATIONAL_E2E_PASSED), aplicado a la suma.
export const REQUIRED_TOTAL_PASSED = 30;

const SPEC_FILE_PATTERN = /^portal-[a-z0-9-]+\.spec\.ts$/u;
const TITLE_SEPARATOR = ' › ';
const MAX_REASON_LENGTH = 300;

// Sin caracteres de control y con la misma redacción de secretos y correos que
// los marcadores de error (SEC-R41-02). Idempotente: reaplicarla no cambia nada.
export function sanitizeText(value) {
  return redactSecrets(String(value).replace(/[\u0000-\u001f\u007f]+/gu, ' '))
    .replace(/\s+/gu, ' ')
    .trim();
}

export function sanitizeReason(value) {
  const text = sanitizeText(value);
  return text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH - 1)}…` : text;
}

function requireString(value, source, label) {
  if (typeof value !== 'string') {
    throw new Error(`${source}: ${label} no es texto`);
  }
  return value;
}

function nonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`manifiesto R4.1: ${label} debe ser un texto no vacío`);
  }
  return value;
}

/** Identificador estable de una prueba: archivo › describe… › título. */
export function testId(file, titlePath) {
  return [file, ...titlePath].map(sanitizeText).join(TITLE_SEPARATOR);
}

/**
 * Valida la forma del manifiesto. Un archivo repetido, una parte fuera de rango,
 * un grupo partido entre partes o una línea base sin motivo fallan cerrado.
 */
export function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || manifest.version !== 1) {
    throw new Error('manifiesto R4.1: falta version 1');
  }
  const { shards } = manifest;
  if (!Number.isSafeInteger(shards) || shards < 1) {
    throw new Error('manifiesto R4.1: shards debe ser un entero positivo');
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error('manifiesto R4.1: files vacío');
  }

  const shardByFile = new Map();
  for (const entry of manifest.files) {
    const file = nonEmptyString(entry?.file, 'files[].file');
    if (!SPEC_FILE_PATTERN.test(file)) {
      throw new Error(`manifiesto R4.1: nombre de spec inválido (${file})`);
    }
    if (!Number.isSafeInteger(entry.shard) || entry.shard < 1 || entry.shard > shards) {
      throw new Error(`manifiesto R4.1: ${file} asignado a una parte fuera de 1..${shards}`);
    }
    if (shardByFile.has(file)) {
      throw new Error(`manifiesto R4.1: ${file} asignado dos veces`);
    }
    shardByFile.set(file, entry.shard);
  }
  for (let index = 1; index <= shards; index += 1) {
    if (![...shardByFile.values()].includes(index)) {
      throw new Error(`manifiesto R4.1: la parte ${index} no tiene specs`);
    }
  }

  for (const group of manifest.groups ?? []) {
    const name = nonEmptyString(group?.name, 'groups[].name');
    nonEmptyString(group.reason, `groups[${name}].reason`);
    if (!Array.isArray(group.files) || group.files.length < 2) {
      throw new Error(`manifiesto R4.1: el grupo ${name} necesita al menos dos specs`);
    }
    const groupShards = new Set(
      group.files.map((file) => {
        if (!shardByFile.has(file)) {
          throw new Error(`manifiesto R4.1: el grupo ${name} cita ${file}, que no está en files`);
        }
        return shardByFile.get(file);
      }),
    );
    if (groupShards.size !== 1) {
      throw new Error(`manifiesto R4.1: el grupo ${name} está partido entre partes`);
    }
    if (new Set(group.files).size !== group.files.length) {
      throw new Error(`manifiesto R4.1: el grupo ${name} repite specs`);
    }
    // Playwright corre los archivos en orden alfabético (1 worker, sin
    // fullyParallel): el orden declarado debe ser ese para que sea el real.
    if (JSON.stringify(group.files) !== JSON.stringify([...group.files].sort())) {
      throw new Error(`manifiesto R4.1: el grupo ${name} debe declararse en orden alfabético`);
    }
  }

  // Separación mínima (spec R4.1 §4.1, v1.2): una spec que comparte un límite
  // por tenant con `anchor` solo puede ir en su misma parte si entre ambas, en
  // el orden alfabético de la parte, corren al menos `minSpecsBetween` specs.
  for (const rule of manifest.spread ?? []) {
    const name = nonEmptyString(rule?.name, 'spread[].name');
    nonEmptyString(rule.reason, `spread[${name}].reason`);
    const anchor = nonEmptyString(rule.anchor, `spread[${name}].anchor`);
    if (!shardByFile.has(anchor)) {
      throw new Error(`manifiesto R4.1: la regla ${name} cita ${anchor}, que no está en files`);
    }
    if (!Number.isSafeInteger(rule.minSpecsBetween) || rule.minSpecsBetween < 1) {
      throw new Error(`manifiesto R4.1: spread[${name}].minSpecsBetween debe ser ≥ 1`);
    }
    if (!Array.isArray(rule.files) || rule.files.length === 0) {
      throw new Error(`manifiesto R4.1: la regla ${name} necesita specs`);
    }
    const anchorShard = shardByFile.get(anchor);
    const order = [...shardByFile.entries()]
      .filter(([, shard]) => shard === anchorShard)
      .map(([file]) => file)
      .sort();
    for (const file of rule.files) {
      if (!shardByFile.has(file)) {
        throw new Error(`manifiesto R4.1: la regla ${name} cita ${file}, que no está en files`);
      }
      if (file === anchor) {
        throw new Error(`manifiesto R4.1: la regla ${name} repite su anchor en files`);
      }
      if (shardByFile.get(file) !== anchorShard) {
        continue;
      }
      const between = Math.abs(order.indexOf(file) - order.indexOf(anchor)) - 1;
      if (between < rule.minSpecsBetween) {
        throw new Error(
          `manifiesto R4.1: ${file} y ${anchor} comparten parte con ${between} specs entre ambas (mínimo ${rule.minSpecsBetween}, regla ${name})`,
        );
      }
    }
  }

  const baseline = manifest.baseline;
  if (!baseline || !Number.isSafeInteger(baseline.passed) || baseline.passed < 0) {
    throw new Error('manifiesto R4.1: baseline.passed debe ser un entero no negativo');
  }
  nonEmptyString(baseline.reason, 'baseline.reason');
  if (!Array.isArray(baseline.skipped)) {
    throw new Error('manifiesto R4.1: baseline.skipped debe ser una lista');
  }
  const declared = new Set();
  for (const skip of baseline.skipped) {
    const file = nonEmptyString(skip?.file, 'baseline.skipped[].file');
    const title = nonEmptyString(skip.title, 'baseline.skipped[].title');
    nonEmptyString(skip.reason, 'baseline.skipped[].reason');
    if (!shardByFile.has(file)) {
      throw new Error(`manifiesto R4.1: omisión declarada en ${file}, que no está en files`);
    }
    const id = `${file}${TITLE_SEPARATOR}${title}`;
    if (declared.has(id)) {
      throw new Error(`manifiesto R4.1: omisión declarada dos veces (${id})`);
    }
    declared.add(id);
  }

  return { shards, shardByFile };
}

export function loadManifest(root = process.cwd()) {
  const manifest = JSON.parse(readFileSync(join(root, MANIFEST_PATH), 'utf8'));
  return { manifest, ...validateManifest(manifest) };
}

/** Valida `E2E_R41_SHARD` (índice de la parte, 1..N del manifiesto). */
export function parseShardIndex(raw, shards) {
  const value = String(raw ?? '');
  if (!/^[1-9]\d*$/u.test(value) || Number(value) > shards) {
    throw new Error(`E2E_R41_SHARD inválido (${JSON.stringify(value)}): se espera 1..${shards}`);
  }
  return Number(value);
}

/** Specs de una parte, en orden alfabético (el orden en que Playwright las corre). */
export function shardFiles(manifest, shard) {
  return manifest.files
    .filter((entry) => entry.shard === shard)
    .map((entry) => entry.file)
    .sort();
}

/**
 * Filtros de archivo para la CLI de Playwright: una expresión anclada por spec,
 * para que `portal-privacy.spec.ts` no seleccione `x-portal-privacy.spec.ts`.
 * Un `archivo:línea` conserva la línea fuera de la expresión, como la separa la CLI.
 */
export function playwrightFileFilters(files) {
  return files.map((file) => {
    const [, name, line = ''] = /^(.*?)(:\d+)?$/u.exec(file);
    return `[/\\\\]${name.replaceAll('.', '\\.')}$${line}`;
  });
}

/**
 * Pruebas de un reporte JSON de Playwright (de `--list` o de una corrida), en el
 * orden del reporte. Solo extrae archivo, títulos, estado, motivo de omisión y
 * duración: nunca errores, salida estándar, adjuntos ni trazas.
 */
export function collectReportTests(report) {
  if (!report || typeof report !== 'object' || !Array.isArray(report.suites)) {
    throw new Error('reporte de Playwright sin suites');
  }
  if (Array.isArray(report.errors) && report.errors.length > 0) {
    throw new Error(`el reporte de Playwright trae ${report.errors.length} errores de carga`);
  }

  const tests = [];
  const visit = (suite, titles, isFileSuite) => {
    const nextTitles = isFileSuite ? titles : [...titles, suite.title];
    for (const spec of suite.specs ?? []) {
      const file = sanitizeText(String(spec.file ?? suite.file ?? '').replaceAll('\\', '/'));
      for (const test of spec.tests ?? []) {
        const results = Array.isArray(test.results) ? test.results : [];
        const last = results.at(-1);
        const annotations = [
          ...(test.annotations ?? []),
          ...results.flatMap((result) => result.annotations ?? []),
        ];
        const skip = annotations.find(
          (annotation) => annotation?.type === 'skip' || annotation?.type === 'fixme',
        );
        tests.push({
          id: testId(file, [...nextTitles, spec.title]),
          file,
          status: last ? String(last.status) : 'didNotRun',
          skipReason: skip?.description ? sanitizeReason(skip.description) : null,
          durationMs: results.reduce((sum, result) => sum + (Number(result.duration) || 0), 0),
        });
      }
    }
    for (const child of suite.suites ?? []) {
      visit(child, nextTitles, false);
    }
  };
  for (const suite of report.suites) {
    visit(suite, [], true);
  }
  return tests;
}

/** Archivos del listado de las specs del manifiesto: sin specs sin asignar ni sobrantes. */
export function verifyManifestCoverage(manifestInfo, listedTests) {
  const listedFiles = new Set(listedTests.map((test) => test.file));
  const unassigned = [...listedFiles].filter((file) => !manifestInfo.shardByFile.has(file));
  const missing = [...manifestInfo.shardByFile.keys()].filter((file) => !listedFiles.has(file));
  if (unassigned.length > 0) {
    throw new Error(`specs sin asignar en ${MANIFEST_PATH}: ${unassigned.sort().join(', ')}`);
  }
  if (missing.length > 0) {
    throw new Error(`${MANIFEST_PATH} asigna specs que no existen: ${missing.sort().join(', ')}`);
  }
}

function assertUniqueIds(tests, label) {
  const seen = new Set();
  for (const test of tests) {
    if (seen.has(test.id)) {
      throw new Error(`${label}: prueba repetida (${test.id})`);
    }
    seen.add(test.id);
  }
}

/**
 * Comprobación propia de una parte: ejecutó exactamente las pruebas listadas de
 * sus specs, ni más ni menos.
 */
export function verifyShardSelection(manifestInfo, shard, listedTests, executedTests) {
  assertUniqueIds(listedTests, 'listado completo');
  assertUniqueIds(executedTests, `parte ${shard}`);
  const expected = new Set(
    listedTests
      .filter((test) => manifestInfo.shardByFile.get(test.file) === shard)
      .map((test) => test.id),
  );
  const executed = new Set(executedTests.map((test) => test.id));
  const missing = [...expected].filter((id) => !executed.has(id));
  const extra = [...executed].filter((id) => !expected.has(id));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `parte ${shard}: faltan ${missing.length} y sobran ${extra.length} pruebas respecto del manifiesto`,
    );
  }
}

const COUNT_PATTERN = /^(0|[1-9]\d*)$/u;

function collectMarkers(text) {
  const markers = new Map();
  for (const line of String(text).split(/\r?\n/u)) {
    const match = /^(E2E_[A-Z0-9_]+)=(.*)$/u.exec(line);
    if (match) {
      markers.set(match[1], [...(markers.get(match[1]) ?? []), match[2]]);
    }
  }
  return markers;
}

function single(markers, name, source) {
  const values = markers.get(name);
  if (!values || values.length !== 1) {
    throw new Error(`${source}: ${name} ${values?.length ? 'duplicado' : 'ausente'}`);
  }
  return values[0];
}

function zeroCount(markers, name, source) {
  const value = single(markers, name, source);
  if (!COUNT_PATTERN.test(value) || Number(value) !== 0) {
    throw new Error(`${source}: ${name}=${value} (debe ser 0)`);
  }
}

/**
 * Agregador (spec §4.2.2): sobre la unión de las partes, el mismo conjunto que el
 * listado de las specs del manifiesto (ADR-122), sin faltantes, repetidos ni sobrantes;
 * passed ≥ línea base; omitidas = lista declarada por prueba y motivo; el spec de
 * MOD13 en exactamente una parte; y los grupos del manifiesto en su parte y orden.
 *
 * @param {Array<{ source: string, text: string, results: unknown }>} shardInputs
 */
export function verifyGate(manifestInfo, shardInputs) {
  const { manifest, shards, shardByFile } = manifestInfo;
  if (!Array.isArray(shardInputs) || shardInputs.length !== shards) {
    throw new Error(
      `se esperaban ${shards} resúmenes de parte y llegaron ${shardInputs?.length ?? 0}`,
    );
  }

  const seenShards = new Set();
  const ownerById = new Map();
  const executed = [];
  let referenceSuite;
  const mod13Shards = new Set();
  const perShard = [];

  for (const { source, text, results } of shardInputs) {
    const markers = collectMarkers(text);
    if (!results || typeof results !== 'object') {
      throw new Error(`${source}: falta el JSON de resultados`);
    }
    const shard = results.shard;
    if (!Number.isSafeInteger(shard) || shard < 1 || shard > shards) {
      throw new Error(`${source}: parte fuera de 1..${shards}`);
    }
    if (single(markers, 'E2E_PLAYWRIGHT_SHARD', source) !== `${shard}/${shards}`) {
      throw new Error(`${source}: el marcador de parte no coincide con el JSON`);
    }
    if (seenShards.has(shard)) {
      throw new Error(`${source}: parte ${shard} repetida`);
    }
    seenShards.add(shard);

    const setup = single(markers, 'E2E_SETUP', source);
    if (!(setup === 'OK' || setup.startsWith('OK|'))) {
      throw new Error(`${source}: E2E_SETUP no está OK`);
    }
    if (single(markers, 'E2E_PLAYWRIGHT_EXIT', source) !== '0') {
      throw new Error(`${source}: E2E_PLAYWRIGHT_EXIT distinto de 0`);
    }
    if (single(markers, 'E2E_CLEANUP', source) !== 'OK') {
      throw new Error(`${source}: E2E_CLEANUP no está OK`);
    }
    for (const name of [
      'E2E_PLAYWRIGHT_FAILED',
      'E2E_PLAYWRIGHT_DID_NOT_RUN',
      'E2E_PLAYWRIGHT_FLAKY',
      'E2E_PLAYWRIGHT_QUARANTINED',
      'E2E_PLAYWRIGHT_MISSING_SKIP_REASONS',
    ]) {
      zeroCount(markers, name, source);
    }

    if (!Array.isArray(results.suite) || !Array.isArray(results.tests)) {
      throw new Error(`${source}: el JSON de resultados no trae suite y tests`);
    }
    // Defensa en profundidad (SEC-R41-01): el JSON viene de un artefacto; se
    // vuelve a sanear antes de compararlo o de citarlo en un mensaje.
    const suite = results.suite
      .map((id) => sanitizeText(requireString(id, source, 'suite[]')))
      .sort();
    const shardTests = results.tests.map((test) => ({
      ...test,
      id: sanitizeText(requireString(test?.id, source, 'tests[].id')),
      file: sanitizeText(requireString(test?.file, source, 'tests[].file')),
      status: sanitizeText(requireString(test?.status, source, 'tests[].status')),
      skipReason:
        test?.skipReason === null || test?.skipReason === undefined
          ? null
          : sanitizeReason(requireString(test.skipReason, source, 'tests[].skipReason')),
    }));
    if (new Set(suite).size !== suite.length) {
      throw new Error(`${source}: el listado completo repite pruebas`);
    }
    if (referenceSuite === undefined) {
      referenceSuite = suite;
    } else if (JSON.stringify(referenceSuite) !== JSON.stringify(suite)) {
      throw new Error(`${source}: el listado completo difiere entre partes`);
    }

    for (const test of shardTests) {
      if (ownerById.has(test.id)) {
        throw new Error(`prueba repetida entre partes: ${test.id}`);
      }
      ownerById.set(test.id, shard);
      if (shardByFile.get(test.file) !== shard) {
        throw new Error(`${source}: ${test.file} no está asignado a la parte ${shard}`);
      }
      if (test.file === MOD13_SPEC_FILE) {
        mod13Shards.add(shard);
      }
      executed.push({ ...test, shard });
    }
    if (mod13Shards.has(shard) && single(markers, 'E2E_MOD13_SPEC_FOUND', source) !== 'true') {
      throw new Error(`${source}: la parte tiene el spec de MOD13 y no lo recogió`);
    }

    for (const group of manifest.groups ?? []) {
      const order = [];
      for (const test of shardTests) {
        if (group.files.includes(test.file) && order.at(-1) !== test.file) {
          order.push(test.file);
        }
      }
      if (order.length > 0 && JSON.stringify(order) !== JSON.stringify(group.files)) {
        throw new Error(`${source}: el grupo ${group.name} no corrió completo y en su orden`);
      }
    }

    perShard.push({
      shard,
      tests: shardTests.length,
      durationMs: shardTests.reduce((sum, test) => sum + (Number(test.durationMs) || 0), 0),
    });
  }

  for (let index = 1; index <= shards; index += 1) {
    if (!seenShards.has(index)) {
      throw new Error(`falta la parte ${index}/${shards}`);
    }
  }

  const suiteSet = new Set(referenceSuite);
  const missing = referenceSuite.filter((id) => !ownerById.has(id));
  const extra = [...ownerById.keys()].filter((id) => !suiteSet.has(id));
  if (missing.length > 0) {
    throw new Error(`faltan ${missing.length} pruebas del listado, p. ej. ${missing[0]}`);
  }
  if (extra.length > 0) {
    throw new Error(`sobran ${extra.length} pruebas fuera del listado, p. ej. ${extra[0]}`);
  }

  const notOk = executed.filter((test) => test.status !== 'passed' && test.status !== 'skipped');
  if (notOk.length > 0) {
    throw new Error(`${notOk.length} pruebas no terminaron en passed ni skipped (${notOk[0].id})`);
  }

  const passed = executed.filter((test) => test.status === 'passed').length;
  const skipped = executed.filter((test) => test.status === 'skipped');
  if (passed < manifest.baseline.passed || passed < REQUIRED_TOTAL_PASSED) {
    throw new Error(
      `passed=${passed} por debajo de la línea base (${manifest.baseline.passed}) o del piso (${REQUIRED_TOTAL_PASSED})`,
    );
  }

  const declared = new Map(
    manifest.baseline.skipped.map((skip) => [
      `${skip.file}${TITLE_SEPARATOR}${skip.title}`,
      skip.reason,
    ]),
  );
  for (const test of skipped) {
    if (!declared.has(test.id)) {
      throw new Error(`omisión no declarada: ${test.id} (${test.skipReason ?? 'sin motivo'})`);
    }
    if (declared.get(test.id) !== test.skipReason) {
      throw new Error(`omisión con motivo distinto al declarado: ${test.id}`);
    }
  }
  const skippedIds = new Set(skipped.map((test) => test.id));
  for (const id of declared.keys()) {
    if (!skippedIds.has(id)) {
      throw new Error(`omisión declarada que ya no ocurre (actualizar la línea base): ${id}`);
    }
  }

  if (mod13Shards.size !== 1) {
    throw new Error(`el spec de MOD13 corrió en ${mod13Shards.size} partes (debe ser 1)`);
  }

  perShard.sort((left, right) => left.shard - right.shard);
  return { suiteTotal: referenceSuite.length, passed, skipped: skipped.length, perShard };
}
