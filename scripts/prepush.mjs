#!/usr/bin/env node
/**
 * Gate local previo al push a `main` (`pnpm prepush`). Evalúa el commit HEAD —no el
 * árbol de trabajo, que comparte carpeta con otras sesiones— en una copia exportada
 * con `git archive`, acotado a lo que cambió frente a `origin/main` y en serie.
 *
 *   pnpm prepush             estático + lint, typecheck y unit de los paquetes tocados,
 *                            test:tooling, manifiesto D-BT-10 contra PostgreSQL y E2E afectados
 *   pnpm prepush --quick     solo lo estático (< 1 min; lo corre el hook pre-push)
 *   pnpm prepush --stress    además repite los specs nuevos o cambiados: Playwright
 *                            --repeat-each=5 con CPU ×4 (CDP) y Jest de integración ×5
 *   --base <ref>             referencia de comparación (por defecto origin/main)
 *   --head <ref>             commit a evaluar (por defecto HEAD; p. ej. el SHA que se publica)
 *
 * Los builds de Next van a la copia (`~/.cache/iwana-prepush`), nunca a `apps/*\/.next`.
 * Sale con 1 si algo falla. Procedimiento: skill `iwana-checkpoint-commit`, paso 4.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { playwrightFileFilters } from './lib/e2e-r41-shards.mjs';
import {
  affectedSpecs,
  checkErasureManifest,
  checkR41Assignment,
  findAsyncAnchoredWrappers,
  findConsecutiveReadingPolls,
  findSelectOptionMisuse,
  findUnanchoredWrapperUses,
  isLiveSpec,
  packagesForChanges,
  parseJestTotals,
  parseNameStatus,
} from './lib/prepush-checks.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const throttlePreload = join(repoRoot, 'scripts', 'lib', 'prepush-cpu-throttle.cjs');
const ERASURE_SPEC = 'apps/api/src/cli/text-erasure-coverage.postgres.integration.spec.ts';
const ERASURE_MANIFEST = 'apps/api/src/cli/text-erasure-manifest.ts';
const TENANT_MIGRATION = /^packages\/database\/src\/migrations\/tenant\/\d{3}_[^/]+\.ts$/u;
const STRESS_REPEAT = 5;
const STRESS_CPU_RATE = 4;
const ENV_FILES = ['.env.development.local', '.env.development', '.env'];

function parseArgs(argv) {
  const options = { quick: false, stress: false, base: 'origin/main', head: 'HEAD' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--quick') options.quick = true;
    else if (arg === '--stress') options.stress = true;
    else if (arg === '--base') options.base = argv[(index += 1)];
    else if (arg === '--head') options.head = argv[(index += 1)];
    else throw new Error(`argumento desconocido: ${arg}`);
  }
  if (!options.base || !options.head) throw new Error('--base y --head necesitan una referencia');
  if (options.quick && options.stress) throw new Error('--quick y --stress se excluyen');
  return options;
}

function git(args, options = {}) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', ...options });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

/** Corre un comando heredando la salida; devuelve código y, con `capture`, el texto. */
function run(command, args, { cwd, env, capture = false, quiet = false } = {}) {
  if (!quiet) console.log(`\n$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    maxBuffer: 512 * 1024 * 1024,
  });
  const output = capture ? `${result.stdout ?? ''}${result.stderr ?? ''}` : '';
  // `quiet`: la salida solo se muestra si el comando falla.
  if (capture && (!quiet || result.status !== 0)) process.stdout.write(output);
  return { status: result.status ?? 1, output };
}

function walk(root, directory, predicate, out = []) {
  const absolute = join(root, directory);
  if (!existsSync(absolute)) return out;
  for (const entry of readdirSync(absolute)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const path = `${directory}/${entry}`;
    if (statSync(join(root, path)).isDirectory()) walk(root, path, predicate, out);
    else if (predicate(path)) out.push(path);
  }
  return out;
}

function readSources(root, paths) {
  return paths.map((path) => ({ path, source: readFileSync(join(root, path), 'utf8') }));
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

/** Exporta HEAD a una carpeta limpia; con `install`, instala dependencias desde la tienda local. */
function snapshot(directory, head, { install }) {
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const archive = spawnSync('git', ['archive', head], {
    cwd: repoRoot,
    maxBuffer: 2 * 1024 * 1024 * 1024,
  });
  if (archive.status !== 0) throw new Error(`git archive: ${archive.stderr}`);
  const tar = spawnSync('tar', ['-x', '-C', directory], { input: archive.stdout });
  if (tar.status !== 0) throw new Error(`tar: ${tar.stderr}`);
  if (!install) {
    // Los checks estáticos solo leen; prettier (sync:mcp) sale del node_modules del repo.
    symlinkSync(join(repoRoot, 'node_modules'), join(directory, 'node_modules'));
    return;
  }
  const offline = run('pnpm', ['install', '--frozen-lockfile', '--offline'], {
    cwd: directory,
    env: { HUSKY: '0' },
  });
  if (offline.status !== 0) {
    const online = run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], {
      cwd: directory,
      env: { HUSKY: '0' },
    });
    if (online.status !== 0) throw new Error('pnpm install --frozen-lockfile falló en la copia');
  }
}

/** Enlaza los `.env` locales (no versionados) para las pruebas contra PostgreSQL; no se leen aquí. */
function linkEnvFiles(directory) {
  for (const name of ENV_FILES) {
    const source = join(repoRoot, name);
    const target = join(directory, name);
    if (existsSync(source) && !existsSync(target)) symlinkSync(source, target);
  }
}

const results = [];
function record(name, status, detail) {
  results.push({ name, status, detail });
  const icon = { ok: '✅', fail: '❌', warn: '⚠️ ', skip: '➖' }[status];
  console.log(`${icon} ${name}: ${detail}`);
}

// ── Estático ─────────────────────────────────────────────────────────────────

function staticChecks(root, changes) {
  const changedPaths = changes.filter((change) => change.status !== 'D').map((c) => c.path);
  const allSpecs = walk(root, 'e2e/tests', (path) => path.endsWith('.spec.ts'));

  const r41 = checkR41Assignment(allSpecs, readFileSync(join(root, 'e2e/r41-shards.json'), 'utf8'));
  const portalSpecs = allSpecs.filter((path) => /\/portal-[^/]*\.spec\.ts$/u.test(path)).length;
  record(
    'Reparto R4.1 (e2e/r41-shards.json)',
    r41.length ? 'fail' : 'ok',
    r41.length ? r41.join('; ') : `${portalSpecs} specs portal-* asignados`,
  );

  const migrations = changedPaths.filter(
    (path) => TENANT_MIGRATION.test(path) && !path.endsWith('.spec.ts'),
  );
  const erasureTouched =
    migrations.length > 0 || changedPaths.some((p) => p === ERASURE_MANIFEST || p === ERASURE_SPEC);
  if (erasureTouched) {
    const { problems, notes } = checkErasureManifest({
      migrations: readSources(root, migrations),
      manifestSource: readFileSync(join(root, ERASURE_MANIFEST), 'utf8'),
      specSource: readFileSync(join(root, ERASURE_SPEC), 'utf8'),
    });
    for (const note of notes) console.log(`   nota: ${note}`);
    record(
      'Manifiesto D-BT-10 (estático)',
      problems.length ? 'fail' : 'ok',
      problems.length
        ? problems.join('; ')
        : `${migrations.length} migraciones tenant cambiadas, sin columnas de texto fuera del manifiesto`,
    );
  } else {
    record(
      'Manifiesto D-BT-10 (estático)',
      'skip',
      'sin migraciones tenant ni manifiesto cambiados',
    );
  }

  const changedSpecs = changedPaths.filter(
    (path) => path.startsWith('e2e/') && path.endsWith('.spec.ts'),
  );
  const appSources = readSources(
    root,
    ['apps/portal/src', 'apps/web/src', 'packages/ui/src'].flatMap((dir) =>
      walk(root, dir, (path) => /\.tsx?$/u.test(path) && !/\.(spec|test)\.tsx?$/u.test(path)),
    ),
  );
  const selectProblems = changedSpecs.flatMap((path) =>
    findSelectOptionMisuse(path, readFileSync(join(root, path), 'utf8'), (label) =>
      appSources.filter((file) => file.source.includes(label)),
    ),
  );
  record(
    'selectOption sobre el Select del DS',
    selectProblems.length ? 'fail' : changedSpecs.length ? 'ok' : 'skip',
    selectProblems.length
      ? selectProblems.join('; ')
      : `${changedSpecs.length} specs E2E cambiados`,
  );

  const changedTestFiles = changedPaths.filter((path) => /\.spec\.tsx?$/u.test(path));
  const flaky = [];
  for (const path of changedTestFiles) {
    const source = readFileSync(join(root, path), 'utf8');
    if (path.startsWith('e2e/')) flaky.push(...findConsecutiveReadingPolls(path, source));
    if (/\.integration\.spec\.ts$/u.test(path)) {
      const wrappers = findAsyncAnchoredWrappers(path, source);
      for (const use of findUnanchoredWrapperUses(
        source,
        wrappers.map((w) => w.name),
      )) {
        flaky.push(
          `${path}:${use.line}: ${use.variable} = ${use.name}(…) sin anclar (envoltorio async de una promesa anclada)`,
        );
      }
    }
  }
  record(
    'Patrones inestables (sondeo de lecturas iguales, async sin anclar)',
    flaky.length ? 'fail' : changedTestFiles.length ? 'ok' : 'skip',
    flaky.length ? flaky.join('; ') : `${changedTestFiles.length} specs cambiados revisados`,
  );

  const cheap = [
    ['sync:agents:check', ['scripts/sync-agents.mjs', '--check']],
    ['sync:skills:check', ['scripts/sync-skills.mjs', '--check']],
    ['sync:mcp:check', ['scripts/sync-mcp.mjs', '--check']],
    ['audit:adr-citations', ['scripts/audit-adr-citations.mjs']],
    ['audit:doc-locations', ['scripts/audit-doc-locations.mjs']],
    ['cuarentena E2E', ['scripts/check-e2e-quarantine.mjs']],
  ];
  for (const [name, args] of cheap) {
    const { status } = run(process.execPath, args, { cwd: root, capture: true, quiet: true });
    record(name, status === 0 ? 'ok' : 'fail', `exit ${status}`);
  }
  return { changedPaths, allSpecs };
}

// ── Completo ─────────────────────────────────────────────────────────────────

function packageDirs(root) {
  const dirs = {};
  for (const parent of ['apps', 'packages']) {
    for (const entry of readdirSync(join(root, parent))) {
      const manifest = join(root, parent, entry, 'package.json');
      if (existsSync(manifest))
        dirs[`${parent}/${entry}`] = JSON.parse(readFileSync(manifest, 'utf8')).name;
    }
  }
  return dirs;
}

function turboGates(root, changes) {
  const { all, names } = packagesForChanges(changes, packageDirs(root));
  if (!all && names.length === 0) {
    record('lint / typecheck / unit', 'skip', 'ningún paquete del workspace cambió');
    return;
  }
  const filters = all ? [] : names.map((name) => `--filter=...${name}`);
  const scope = all
    ? 'todo el monorepo (cambio global)'
    : `${names.join(', ')} y los paquetes que dependen de ellos`;
  const base = ['exec', 'turbo', 'run'];
  const common = ['--concurrency=1', '--force', '--ui=stream', ...filters];
  // Mismo entorno que el job «Unit tests» de CI: CI=true y una clave MFA efímera.
  const env = {
    CI: 'true',
    TURBO_TELEMETRY_DISABLED: '1',
    MFA_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  };

  for (const task of ['lint', 'typecheck']) {
    const { status, output } = run('pnpm', [...base, task, ...common], {
      cwd: root,
      env,
      capture: true,
    });
    const tasks = /Tasks:\s+(.+)/u.exec(output)?.[1]?.trim() ?? 'sin resumen';
    record(task, status === 0 ? 'ok' : 'fail', `${scope}: ${tasks}`);
  }
  const { status, output } = run('pnpm', [...base, 'test', ...common, '--', '--maxWorkers=2'], {
    cwd: root,
    env,
    capture: true,
  });
  const totals = parseJestTotals(output);
  record(
    'unit (Jest)',
    status === 0 ? 'ok' : 'fail',
    `${scope}: Suites ${totals.suites} (${totals.failedSuites} fallidas) · Tests ${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped, ${totals.total} total`,
  );
}

function toolingGate(root, changedPaths) {
  if (
    !changedPaths.some(
      (path) => /^(scripts|\.claude|\.agents)\//u.test(path) || path === 'e2e/r41-shards.json',
    )
  ) {
    record('test:tooling', 'skip', 'sin cambios en scripts/, .claude/ ni .agents/');
    return;
  }
  const { status, output } = run('pnpm', ['test:tooling'], { cwd: root, capture: true });
  const pass = /(?:#|ℹ) pass (\d+)/u.exec(output)?.[1] ?? '?';
  const fail = /(?:#|ℹ) fail (\d+)/u.exec(output)?.[1] ?? '?';
  record('test:tooling', status === 0 ? 'ok' : 'fail', `pass ${pass}, fail ${fail}`);
}

/** Jest contra PostgreSQL de desarrollo (base `test`), como el job «Integration» de CI. */
function integrationJest(root, specPath, label) {
  linkEnvFiles(root);
  const app = specPath.split('/').slice(0, 2).join('/');
  const postgres = specPath.endsWith('.postgres.integration.spec.ts');
  const args = [
    'exec',
    'jest',
    ...(postgres ? ['--config', 'jest.integration.config.js'] : []),
    '--runInBand',
    relative(app, specPath),
  ];
  const { status, output } = run('pnpm', args, {
    cwd: join(root, app),
    env: { DB_NAME: 'test', E2E_TENANT_SLUG: 'test', CI: '' },
    capture: true,
  });
  const totals = parseJestTotals(output);
  const unavailable = postgres && /SUITE OMITIDA — no hay PostgreSQL alcanzable/u.test(output);
  return { status, totals, unavailable, label };
}

function erasureIntegration(root, changedPaths) {
  if (
    !changedPaths.some(
      (path) => TENANT_MIGRATION.test(path) || path === ERASURE_MANIFEST || path === ERASURE_SPEC,
    )
  ) {
    record('Manifiesto D-BT-10 (PostgreSQL)', 'skip', 'sin migraciones tenant cambiadas');
    return;
  }
  const result = integrationJest(root, ERASURE_SPEC, 'D-BT-10');
  if (result.unavailable) {
    record(
      'Manifiesto D-BT-10 (PostgreSQL)',
      'warn',
      'PostgreSQL de desarrollo no alcanzable: necesita CI',
    );
    return;
  }
  record(
    'Manifiesto D-BT-10 (PostgreSQL)',
    result.status === 0 ? 'ok' : 'fail',
    `Tests ${result.totals.passed} passed, ${result.totals.failed} failed, ${result.totals.skipped} skipped`,
  );
}

function e2eStats(reportPath) {
  try {
    const stats = JSON.parse(readFileSync(reportPath, 'utf8')).stats ?? {};
    return {
      passed: Number(stats.expected ?? 0),
      failed: Number(stats.unexpected ?? 0),
      skipped: Number(stats.skipped ?? 0),
      flaky: Number(stats.flaky ?? 0),
    };
  } catch {
    return null;
  }
}

/** Specs (rutas `e2e/tests/…`) cuyas pruebas se omitieron todas: necesitan la API real de CI. */
function fullySkippedSpecs(reportPath) {
  try {
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    const byFile = new Map();
    const visit = (suite) => {
      for (const spec of suite.specs ?? []) {
        for (const test of spec.tests ?? []) {
          const entry = byFile.get(spec.file) ?? { run: 0, skipped: 0 };
          if (test.status === 'skipped') entry.skipped += 1;
          else entry.run += 1;
          byFile.set(spec.file, entry);
        }
      }
      for (const child of suite.suites ?? []) visit(child);
    };
    for (const suite of report.suites ?? []) visit(suite);
    return [...byFile].filter(([, e]) => e.run === 0).map(([file]) => basename(file));
  } catch {
    return [];
  }
}

async function playwright(root, app, specs, { stress = false, label }) {
  const config =
    app === 'portal' ? 'e2e/playwright.portal.config.ts' : 'e2e/playwright.web.config.ts';
  const port = String(await freePort());
  const report = join(root, `prepush-${app}-${stress ? 'stress' : 'run'}.json`);
  const env = {
    // Como el job «E2E portal»: CI=true (sin .env del workspace) y almacenamiento sintético.
    CI: 'true',
    NODE_ENV: 'development',
    NEXT_TELEMETRY_DISABLED: '1',
    S3_ENDPOINT: 'http://127.0.0.1:9000',
    PLAYWRIGHT_JSON_OUTPUT_NAME: report,
    ...(app === 'portal' ? { E2E_PORTAL_PORT: port } : { E2E_WEB_PORT: port }),
    ...(stress
      ? {
          PREPUSH_CPU_THROTTLE: String(STRESS_CPU_RATE),
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${throttlePreload}`.trim(),
        }
      : {}),
  };
  const args = [
    'exec',
    'playwright',
    'test',
    '--config',
    config,
    '--workers=1',
    '--retries=0',
    '--reporter=list,json',
    ...(stress ? [`--repeat-each=${STRESS_REPEAT}`] : []),
    ...playwrightFileFilters(specs.map((spec) => basename(spec))),
  ];
  const { status } = run('pnpm', args, { cwd: root, env });
  const stats = e2eStats(report);
  const detail = stats
    ? `${specs.length} specs: passed ${stats.passed}, failed ${stats.failed}, skipped ${stats.skipped}, flaky ${stats.flaky}`
    : `${specs.length} specs: sin reporte JSON (exit ${status})`;
  record(
    label,
    status === 0 && stats && stats.failed === 0 && stats.flaky === 0 ? 'ok' : 'fail',
    detail,
  );
  const skipped = fullySkippedSpecs(report);
  if (skipped.length > 0) {
    record(
      `${label} — necesita CI`,
      'warn',
      `omitidos por completo sin API real: ${skipped.join(', ')}`,
    );
  }
}

async function e2eGates(root, changedPaths, allSpecs, { stress }) {
  const specs = readSources(root, allSpecs);
  const appFiles = readSources(
    root,
    ['apps/portal/src', 'apps/web/src'].flatMap((dir) =>
      walk(root, dir, (path) => /\.tsx?$/u.test(path) && !/\.(spec|test)\.tsx?$/u.test(path)),
    ),
  );
  const affected = affectedSpecs({ changed: changedPaths, specs, appFiles });
  for (const [spec, reason] of affected) console.log(`   E2E afectado: ${spec} (${reason})`);

  const isPortal = (path) => basename(path).startsWith('portal-');
  // Los specs de la API (e2e/tests/api) tienen su propia config y necesitan la API levantada.
  const browserSpecs = [...affected.keys()].filter((path) => !path.startsWith('e2e/tests/api/'));
  const live = browserSpecs.filter(isLiveSpec);
  if (live.length > 0) {
    record(
      'E2E con API real (R4.1)',
      'warn',
      `necesita CI: ${live.map((p) => basename(p)).join(', ')}`,
    );
  }
  for (const app of ['portal', 'web']) {
    const local = browserSpecs.filter(
      (path) => !isLiveSpec(path) && (app === 'portal') === isPortal(path),
    );
    if (local.length === 0) {
      record(`E2E ${app}`, 'skip', 'ningún spec afectado');
      continue;
    }
    await playwright(root, app, local, { label: `E2E ${app}` });
    if (stress) {
      const changedLocal = local.filter((path) => changedPaths.includes(path));
      if (changedLocal.length > 0) {
        await playwright(root, app, changedLocal, {
          stress: true,
          label: `Estrés E2E ${app} (×${STRESS_REPEAT}, CPU ×${STRESS_CPU_RATE})`,
        });
      }
    }
  }
}

function stressIntegration(root, changedPaths) {
  const specs = changedPaths.filter((path) =>
    /^(apps|packages)\/[^/]+\/.*\.integration\.spec\.ts$/u.test(path),
  );
  if (specs.length === 0) {
    record(
      `Estrés integración (×${STRESS_REPEAT})`,
      'skip',
      'ningún *.integration.spec.ts cambiado',
    );
    return;
  }
  for (const spec of specs) {
    let failures = 0;
    let unavailable = false;
    const counts = [];
    for (let round = 1; round <= STRESS_REPEAT && !unavailable; round += 1) {
      const result = integrationJest(root, spec, spec);
      unavailable = result.unavailable;
      if (result.status !== 0) failures += 1;
      counts.push(`${result.totals.passed}/${result.totals.total}`);
    }
    if (unavailable) {
      record(
        `Estrés ${basename(spec)}`,
        'warn',
        'PostgreSQL de desarrollo no alcanzable: necesita CI',
      );
    } else {
      record(
        `Estrés ${basename(spec)} (×${STRESS_REPEAT})`,
        failures === 0 ? 'ok' : 'fail',
        `${failures} rondas rojas; passed/total por ronda: ${counts.join(' ')}`,
      );
    }
  }
}

// ── Principal ────────────────────────────────────────────────────────────────

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const head = git(['rev-parse', '--verify', `${options.head}^{commit}`]).trim();
  const mergeBase = git(['merge-base', options.base, head]).trim();
  const changes = parseNameStatus(git(['diff', '--name-status', '-M', mergeBase, head]));
  const dirty = git(['status', '--porcelain']).split('\n').filter(Boolean).length;

  console.log(
    `prepush ${options.quick ? '--quick' : options.stress ? '--stress' : 'completo'}: ${head.slice(0, 8)} frente a ${options.base} (${mergeBase.slice(0, 8)}), ${changes.length} rutas cambiadas`,
  );
  if (dirty > 0 && options.head === 'HEAD') {
    console.log(`   aviso: ${dirty} rutas sin commit quedan fuera; el gate evalúa el commit HEAD`);
  }

  const cacheRoot = process.env.IWANA_PREPUSH_DIR ?? join(homedir(), '.cache', 'iwana-prepush');
  const root = options.quick
    ? join(tmpdir(), `iwana-prepush-quick-${process.pid}`)
    : join(cacheRoot, 'snapshot');
  snapshot(root, head, { install: !options.quick });

  try {
    const { changedPaths, allSpecs } = staticChecks(root, changes);
    if (!options.quick) {
      turboGates(root, changes);
      toolingGate(root, changedPaths);
      erasureIntegration(root, changedPaths);
      await e2eGates(root, changedPaths, allSpecs, { stress: options.stress });
      if (options.stress) stressIntegration(root, changedPaths);
    }
  } finally {
    if (options.quick) rmSync(root, { recursive: true, force: true });
  }

  const failed = results.filter((result) => result.status === 'fail');
  const warned = results.filter((result) => result.status === 'warn');
  console.log(`\n── Resumen prepush (${Math.round((Date.now() - started) / 1000)} s) ──`);
  for (const result of results) {
    const icon = { ok: 'OK  ', fail: 'FALLO', warn: 'AVISO', skip: '—   ' }[result.status];
    console.log(`${icon} ${result.name}: ${result.detail}`);
  }
  console.log(
    `\n${results.length} comprobaciones: ${results.length - failed.length - warned.length} OK u omitidas, ${warned.length} avisos, ${failed.length} fallos.`,
  );
  if (warned.length > 0) console.log('Los avisos no bloquean: lo que dicen solo lo verifica CI.');
  process.exit(failed.length > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(`❌ prepush: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
