#!/usr/bin/env node
/**
 * Agregador del E2E operativo R4.1 repartido por manifiesto
 * (spec docs/specs/2026-11-25-plat-ops-ci-e2e-operativo-shards.md §4.2.2).
 *
 * Uso: node scripts/e2e-r41-gate.mjs <directorio-de-partes> --out <directorio>
 *
 * <directorio-de-partes> es donde `actions/download-artifact` deja un
 * subdirectorio por artefacto `e2e-r41-summary-<n>`, con `e2e-r41-summary.txt`
 * (marcadores) y `e2e-r41-results.json` (resultados saneados por prueba).
 * Escribe en --out el consolidado saneado: veredicto, totales y duración por
 * parte y por archivo. Falla cerrado ante cualquier dato ausente o que no cuadre.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { loadManifest, verifyGate } from './lib/e2e-r41-shards.mjs';

export const SUMMARY_FILE = 'e2e-r41-summary.txt';
export const RESULTS_FILE = 'e2e-r41-results.json';
const ARTIFACT_PATTERN = /^e2e-r41-summary-[1-9]\d*$/u;
// Spec §5: se reequilibra el manifiesto si el desvío entre partes supera el 20 %.
const REBALANCE_THRESHOLD = 0.2;

export function readShardInputs(directory) {
  if (!existsSync(directory) || !statSync(directory).isDirectory()) {
    throw new Error(`directorio de resúmenes ausente: ${directory}`);
  }

  const inputs = [];
  for (const entry of readdirSync(directory).sort()) {
    if (!ARTIFACT_PATTERN.test(entry)) {
      continue;
    }
    const summaryPath = join(directory, entry, SUMMARY_FILE);
    const resultsPath = join(directory, entry, RESULTS_FILE);
    if (!existsSync(summaryPath)) {
      throw new Error(`${entry}: falta ${SUMMARY_FILE}`);
    }
    if (!existsSync(resultsPath)) {
      throw new Error(`${entry}: falta ${RESULTS_FILE}`);
    }
    let results;
    try {
      results = JSON.parse(readFileSync(resultsPath, 'utf8'));
    } catch {
      throw new Error(`${entry}: ${RESULTS_FILE} no es JSON válido`);
    }
    inputs.push({ source: entry, text: readFileSync(summaryPath, 'utf8'), results });
  }
  return inputs;
}

/** Duración por parte y por archivo, para reequilibrar el manifiesto con datos reales. */
export function durationReport(inputs) {
  const byFile = new Map();
  const byShard = [];
  for (const { results } of inputs) {
    let shardMs = 0;
    for (const test of Array.isArray(results?.tests) ? results.tests : []) {
      const ms = Number(test.durationMs) || 0;
      shardMs += ms;
      const current = byFile.get(test.file) ?? { file: test.file, shard: results.shard, ms: 0 };
      current.ms += ms;
      byFile.set(test.file, current);
    }
    // Con la preparación de cada spec (beforeAll); la suma de pruebas no la cuenta.
    byShard.push({ shard: results?.shard, ms: Number(results?.playwrightMs) || shardMs });
  }
  byShard.sort((left, right) => left.shard - right.shard);
  const values = byShard.map((entry) => entry.ms);
  const max = Math.max(0, ...values);
  const min = values.length > 0 ? Math.min(...values) : 0;
  const deviation = max === 0 ? 0 : (max - min) / max;
  return {
    byShard,
    byFile: [...byFile.values()].sort((left, right) => right.ms - left.ms),
    deviation,
    rebalance: deviation > REBALANCE_THRESHOLD,
  };
}

/**
 * Escapa el texto de un comando de flujo de GitHub Actions (SEC-R41-01): un
 * salto de línea en un título de prueba no puede abrir otro comando `::`.
 */
export function escapeWorkflowCommand(value) {
  return String(value).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

function parseArguments(argv) {
  const [directory, ...rest] = argv;
  const outIndex = rest.indexOf('--out');
  const out = outIndex === -1 ? undefined : rest[outIndex + 1];
  if (!directory || !out) {
    throw new Error('uso: e2e-r41-gate.mjs <directorio-de-partes> --out <directorio>');
  }
  return { directory, out };
}

function writeConsolidated(out, verdict, details, durations) {
  mkdirSync(out, { recursive: true });
  const lines = [
    'iWana neXt — E2E R4.1 consolidado (sanitizado, sin tokens ni datos de sesión)',
    '===========================================================================',
    `veredicto: ${verdict}`,
    details,
    '',
    'duración por parte, con preparación de las specs (s):',
    ...durations.byShard.map((entry) => `  parte ${entry.shard}: ${(entry.ms / 1000).toFixed(1)}`),
    `desvío entre partes: ${(durations.deviation * 100).toFixed(1)} %${durations.rebalance ? ' (supera el 20 %: reequilibrar e2e/r41-shards.json)' : ''}`,
    '',
    'duración por archivo (s):',
    ...durations.byFile.map(
      (entry) => `  [${entry.shard}] ${(entry.ms / 1000).toFixed(1)}  ${entry.file}`,
    ),
  ];
  writeFileSync(join(out, SUMMARY_FILE), `${lines.join('\n')}\n`);
  writeFileSync(
    join(out, RESULTS_FILE),
    `${JSON.stringify({ version: 1, verdict, details, durations }, null, 2)}\n`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let out;
  let inputs = [];
  try {
    ({ out } = parseArguments(process.argv.slice(2)));
    const { directory } = parseArguments(process.argv.slice(2));
    inputs = readShardInputs(directory);
    const result = verifyGate(loadManifest(), inputs);
    const details = `${result.suiteTotal} pruebas listadas = passed ${result.passed} + skipped ${result.skipped} (declaradas)`;
    for (const shard of result.perShard) {
      console.log(
        `parte ${shard.shard}: ${shard.tests} pruebas, ${(shard.durationMs / 1000).toFixed(1)} s`,
      );
    }
    writeConsolidated(out, 'OK', details, durationReport(inputs));
    console.log(`✅ Gate E2E R4.1 OK: ${details}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (out) {
      writeConsolidated(out, 'FALLO', message, durationReport(inputs));
    }
    console.error(`::error title=E2E R4.1 gate::${escapeWorkflowCommand(message)}`);
    process.exit(1);
  }
}
