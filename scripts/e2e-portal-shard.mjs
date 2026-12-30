#!/usr/bin/env node
/**
 * «E2E portal» repartido en partes (ADR-122).
 *
 *   node scripts/e2e-portal-shard.mjs run <parte>        lista la suite, corre su parte y
 *                                                        escribe E2E_PORTAL_RESULTS_PATH
 *   node scripts/e2e-portal-shard.mjs unmocked <log>     falla si una petición salió sin simular
 *   node scripts/e2e-portal-shard.mjs gate <directorio>  verifica la unión de las partes
 *
 * <directorio> es donde `actions/download-artifact` deja un subdirectorio
 * `e2e-portal-results-<n>` por parte. `gate` corre sin `pnpm install`: solo Node.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';

import { escapeWorkflowCommand } from './e2e-r41-gate.mjs';
import {
  portalConfig,
  splitByDuration,
  unmockedRequests,
  verifyPortalGate,
} from './lib/e2e-portal-split.mjs';
import {
  collectReportTests,
  loadManifest,
  parseShardIndex,
  playwrightFileFilters,
} from './lib/e2e-r41-shards.mjs';

const RESULTS_FILE = 'e2e-portal-results.json';
// La red es simulada y cada archivo corre entero en un proceso: no comparten datos. R4.1 usa la
// misma config contra la API real y sigue con uno.
const WORKERS = 2;
const ARTIFACT_PATTERN = /^e2e-portal-results-[1-9]\d*$/u;

function playwright(args, reportPath, options) {
  return spawnSync(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    ['test:e2e:portal', ...args],
    {
      env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath },
      shell: process.platform === 'win32',
      ...options,
    },
  );
}

const readReport = (path) => collectReportTests(JSON.parse(readFileSync(path, 'utf8')));

function run(rawShard) {
  const { shards, seconds } = portalConfig(loadManifest().manifest);
  let shard;
  try {
    shard = parseShardIndex(rawShard, shards);
  } catch {
    throw new Error(`parte inválida: se espera 1..${shards}`);
  }
  const resultsPath = process.env.E2E_PORTAL_RESULTS_PATH?.trim();
  if (!resultsPath) throw new Error('E2E_PORTAL_RESULTS_PATH es obligatoria');
  rmSync(resultsPath, { force: true });

  const temporary = mkdtempSync(join(tmpdir(), 'iwana-portal-e2e-'));
  try {
    const listPath = join(temporary, 'list.json');
    const listing = playwright(['--list', '--reporter=json'], listPath, {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    if (listing.error || listing.status !== 0) {
      throw new Error('playwright test --list terminó con error');
    }
    const listed = readReport(listPath);
    const files = splitByDuration(listed, shards, seconds)[shard - 1];
    // Sin filtros Playwright correría la suite entera.
    if (files.length === 0) throw new Error(`la parte ${shard} quedó sin specs`);
    const planned = listed.filter((test) => files.includes(test.file)).length;
    console.log(`parte ${shard}/${shards}: ${planned} de ${listed.length} pruebas`);

    // El CI fija la ruta del reporte porque su resumen lo lee.
    const reportPath = process.env.PLAYWRIGHT_JSON_OUTPUT_NAME || join(temporary, 'report.json');
    rmSync(reportPath, { force: true });
    const result = playwright(
      [
        '--reporter=list,json',
        '--retries=0',
        `--workers=${WORKERS}`,
        ...playwrightFileFilters(files),
      ],
      reportPath,
      { stdio: 'inherit' },
    );
    const status = result.status ?? 1;
    try {
      const results = {
        version: 1,
        shard,
        suite: listed.map((test) => test.id),
        tests: readReport(reportPath),
      };
      mkdirSync(dirname(resultsPath), { recursive: true });
      writeFileSync(resultsPath, `${JSON.stringify(results, null, 2)}\n`);
    } catch {
      console.error('sin reporte JSON legible de la parte');
      return status || 1;
    }
    return status;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function gate(directory) {
  if (!directory) throw new Error('uso: e2e-portal-shard.mjs gate <directorio-de-partes>');
  const parts = readdirSync(directory)
    .filter((entry) => ARTIFACT_PATTERN.test(entry))
    .sort()
    .map((entry) => JSON.parse(readFileSync(join(directory, entry, RESULTS_FILE), 'utf8')));
  const { total, passed, skipped } = verifyPortalGate(loadManifest(), parts);
  for (const { shard, tests } of parts) {
    const minutes = tests.reduce((sum, test) => sum + (Number(test.durationMs) || 0), 0) / 60000;
    console.log(`parte ${shard}: ${tests.length} pruebas, ${minutes.toFixed(1)} min`);
  }
  console.log(
    `✅ E2E portal OK: ${total} listadas = passed ${passed} + skipped ${skipped} (en R4.1)`,
  );
  return 0;
}

function unmocked(logPath) {
  if (!logPath) throw new Error('uso: e2e-portal-shard.mjs unmocked <log>');
  const found = [...unmockedRequests(readFileSync(logPath, 'utf8'))];
  if (found.length === 0) {
    console.log('✅ Ninguna petición a la API salió sin simular');
    return 0;
  }
  throw new Error(
    `peticiones sin simular (page.route): ${found.map(([path, n]) => `${path} ×${n}`).join(', ')}`,
  );
}

const COMMANDS = { run, unmocked, gate };
const [command, argument] = process.argv.slice(2);
try {
  if (!Object.hasOwn(COMMANDS, command ?? '')) {
    throw new Error('uso: e2e-portal-shard.mjs run <parte> | unmocked <log> | gate <directorio>');
  }
  process.exitCode = COMMANDS[command](argument);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`::error title=E2E portal ${command}::${escapeWorkflowCommand(message)}`);
  process.exitCode = 1;
}
