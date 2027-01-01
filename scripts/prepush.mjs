#!/usr/bin/env node
/**
 * Gate local previo al push a `main` (`pnpm prepush`). Evalúa el commit HEAD —no el
 * árbol de trabajo, que comparte carpeta con otras sesiones— en una copia exportada
 * con `git archive`, acotado a lo que cambió frente a `origin/main` y en serie.
 *
 *   pnpm prepush             estático + lint y typecheck de los paquetes tocados y sus dependientes,
 *                            unit solo de lo relacionado con los archivos cambiados (jest
 *                            --findRelatedTests, también en los paquetes que dependen; con más
 *                            de 100 suites, los specs cambiados y los de los archivos cambiados),
 *                            test:tooling, manifiesto D-BT-10 contra PostgreSQL y E2E: los
 *                            specs cambiados y los que mencionan un texto visible de las líneas
 *                            tocadas de la UI, con API real (provisionador R4.1) incluidos.
 *                            El resto de los afectados por ruta queda para CI y se nombra.
 *                            Si cambia el portal (o lo que leen), sus guardas `*.structure` y
 *                            `*.arch.spec` corren siempre completas.
 *   pnpm prepush --quick     solo lo estático (< 1 min; lo corre el hook pre-push)
 *   pnpm prepush --full      alcance completo: unit de los paquetes tocados y sus dependientes
 *                            y todos los E2E afectados por ruta o por texto
 *   pnpm prepush --stress    además repite ×3 las pruebas E2E nuevas o con líneas modificadas
 *                            (archivo:línea; con --full, el spec entero y ×5) con CPU ×4 (CDP),
 *                            y los specs de integración cambiados ×3 (×5 con --full)
 *   --base <ref>             referencia de comparación (por defecto origin/main)
 *   --head <ref>             commit a evaluar (por defecto HEAD; p. ej. el SHA que se publica)
 *
 * Los builds de Next van a la copia (`~/.cache/iwana-prepush`), nunca a `apps/*\/.next`.
 * Sale con 1 si algo falla. Procedimiento: skill `iwana-checkpoint-commit`, paso 4.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { playwrightFileFilters } from './lib/e2e-r41-shards.mjs';
import {
  changedTestLines,
  changedUiTexts,
  checkErasureManifest,
  checkPortalSpecs,
  checkR41Assignment,
  dropVersionOnlyChanges,
  findAsyncAnchoredWrappers,
  findConsecutiveReadingPolls,
  findSelectOptionMisuse,
  findUnanchoredWrapperUses,
  importsChangedHelper,
  isLiveSpec,
  narrowRelatedTests,
  packagesForChanges,
  parseJestTotals,
  parseNameStatus,
  parseProvisionerMarkers,
  parseUnifiedDiff,
  PORTAL_GUARD_PATTERN,
  portalGuardTrigger,
  selectE2E,
  spreadConflicts,
  unitPlan,
  usesRealApi,
} from './lib/prepush-checks.mjs';
import { redactSecrets } from './lib/redact-secrets.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const throttlePreload = join(repoRoot, 'scripts', 'lib', 'prepush-cpu-throttle.cjs');
const ERASURE_SPEC = 'apps/api/src/cli/text-erasure-coverage.postgres.integration.spec.ts';
const ERASURE_MANIFEST = 'apps/api/src/cli/text-erasure-manifest.ts';
const TENANT_MIGRATION = /^packages\/database\/src\/migrations\/tenant\/\d{3}_[^/]+\.ts$/u;
let STRESS_REPEAT = 3; // --full conserva ×5
const STRESS_CPU_RATE = 4;
const ENV_FILES = ['.env.development.local', '.env.development', '.env'];
const LIVE_PROJECT = 'iwana-e2e-r41';
// API, portal y la infraestructura efímera del provisionador (puertos por defecto de R4.1).
const LIVE_PORTS = [3000, 3002, 15433, 16380, 19002, 19003, 18108];
const LIVE_TIMEOUT_MS = 40 * 60 * 1000;

function parseArgs(argv) {
  const options = { quick: false, stress: false, full: false, base: 'origin/main', head: 'HEAD' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--quick') options.quick = true;
    else if (arg === '--stress') options.stress = true;
    else if (arg === '--full') options.full = true;
    else if (arg === '--base') options.base = argv[(index += 1)];
    else if (arg === '--head') options.head = argv[(index += 1)];
    else throw new Error(`argumento desconocido: ${arg}`);
  }
  if (!options.base || !options.head) throw new Error('--base y --head necesitan una referencia');
  if (options.quick && (options.stress || options.full)) {
    throw new Error('--quick no se combina con --stress ni --full');
  }
  return options;
}

function git(args, options = {}) {
  const result = spawnSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    ...options,
  });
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
// Cada comprobación se registra al terminar su trabajo: su tiempo es lo corrido desde la anterior.
let lap = Date.now();
function formatSeconds(ms) {
  const seconds = Math.round(ms / 1000);
  return seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`;
}
function record(name, status, detail) {
  const ms = Date.now() - lap;
  lap = Date.now();
  results.push({ name, status, detail, ms });
  const icon = { ok: '✅', fail: '❌', warn: '⚠️ ', skip: '➖' }[status];
  console.log(`${icon} ${name}: ${detail} (${formatSeconds(ms)})`);
}

// ── Estático ─────────────────────────────────────────────────────────────────

function staticChecks(root, changes) {
  const changedPaths = changes.filter((change) => change.status !== 'D').map((c) => c.path);
  const allSpecs = walk(root, 'e2e/tests', (path) => path.endsWith('.spec.ts'));

  const manifestText = readFileSync(join(root, 'e2e/r41-shards.json'), 'utf8');
  const r41 = checkR41Assignment(allSpecs, manifestText);
  const portalSpecs = allSpecs.filter((path) => /\/portal-[^/]*\.spec\.ts$/u.test(path));
  // Con el manifiesto inválido o incompleto ya hay un problema que arreglar primero.
  const manifest = r41.length ? null : JSON.parse(manifestText);
  if (manifest) r41.push(...checkPortalSpecs(readSources(root, portalSpecs), manifest));
  record(
    'Reparto E2E portal y R4.1 (e2e/r41-shards.json)',
    r41.length ? 'fail' : 'ok',
    r41.length
      ? r41.join('; ')
      : `${portalSpecs.length} specs portal-*, ${manifest.files.length} con API real asignados a R4.1`,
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

/** Paquetes del workspace con su Jest: dependencias, qué `@iwana/*` resuelve a `src` y su raíz de pruebas. */
function packageInfos(root) {
  const requireConfig = createRequire(join(root, 'package.json'));
  const infos = {};
  for (const [dir, name] of Object.entries(packageDirs(root))) {
    const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
    const configPath = join(root, dir, 'jest.config.js');
    const config = existsSync(configPath) ? requireConfig(configPath) : null;
    infos[dir] = {
      name,
      deps: Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).filter(
        (dep) => dep.startsWith('@iwana/') && dep !== '@iwana/config',
      ),
      hasJest: config !== null,
      mapped: Object.keys(config?.moduleNameMapper ?? {})
        .map((key) => /^\^(@iwana\/[\w-]+)\$$/u.exec(key)?.[1])
        .filter(Boolean),
      testRoot: join(dir, config?.rootDir ?? '.'),
    };
  }
  return infos;
}

function turboTest(root, filters, env, label, scope) {
  const { status, output } = run(
    'pnpm',
    [
      'exec',
      'turbo',
      'run',
      'test',
      '--concurrency=1',
      '--force',
      '--ui=stream',
      ...filters,
      '--',
      '--maxWorkers=2',
    ],
    { cwd: root, env, capture: true },
  );
  const totals = parseJestTotals(output);
  record(
    label,
    status === 0 ? 'ok' : 'fail',
    `${scope}: Suites ${totals.suites} (${totals.failedSuites} fallidas) · Tests ${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped, ${totals.total} total`,
  );
}

/**
 * Pruebas relacionadas con lo cambiado, en el paquete y en las dependencias que Jest resuelve
 * a `src`. `--roots` suma esas carpetas al mapa de Jest: sin ellas, `--findRelatedTests` no ve
 * un archivo de `packages/ui` y devuelve cero pruebas (un falso verde). Se listan con las raíces
 * extra y se corren solo las del propio paquete, con su configuración.
 */
function unitRelated(root, plan, infos, env) {
  const label = `unit ${plan.name}`;
  const ownRoot = join(root, infos[plan.dir].testRoot);
  const srcOf = (dir) =>
    existsSync(join(root, dir, 'src')) ? join(root, dir, 'src') : join(root, dir);
  const roots = [ownRoot, ...plan.roots.filter((dir) => dir !== plan.dir).map(srcOf)];
  const cwd = join(root, plan.dir);
  const listed = run(
    'pnpm',
    [
      'exec',
      'jest',
      '--roots',
      ...roots,
      '--findRelatedTests',
      ...plan.files.map((file) => join(root, file)),
      '--listTests',
    ],
    { cwd, env, capture: true, quiet: true },
  );
  if (listed.status !== 0) {
    record(label, 'fail', `no se pudo listar las pruebas relacionadas (exit ${listed.status})`);
    return;
  }
  const tests = [
    ...new Set(
      listed.output
        .split(/\r?\n/u)
        .filter((line) => line.startsWith(`${ownRoot}/`) && /\.spec\.tsx?$/u.test(line)),
    ),
  ];
  const scope = `${plan.files.length} archivos cambiados → ${tests.length} pruebas relacionadas`;
  if (tests.length === 0) {
    record(label, 'ok', `${scope} (ninguna carga esos archivos)`);
    return;
  }
  // Más de 100 relacionadas: aquí solo las que lleva el cambio; el resto queda para CI, con aviso.
  const narrowed = narrowRelatedTests(
    tests.map((test) => relative(root, test)),
    plan.files,
  );
  const toRun = narrowed.run.map((test) => join(root, test));
  const restNote = (note) =>
    narrowed.rest > 0 &&
    record(
      `${label} — resto en CI`,
      'warn',
      `${tests.length} relacionadas > 100: aquí ${toRun.length} (specs cambiados y de los archivos cambiados); ${narrowed.rest} suites quedan para CI${note}`,
    );
  if (toRun.length === 0) {
    restNote('; ninguna corrió aquí');
    return;
  }
  const { status, output } = run(
    'pnpm',
    ['exec', 'jest', '--runTestsByPath', ...toRun, '--maxWorkers=2'],
    {
      cwd,
      env,
      capture: true,
    },
  );
  let zonesStatus = 0;
  if (plan.name === '@iwana/portal') {
    // La agenda también corre con el navegador en otras zonas: solo lo relacionado con lo cambiado.
    const patterns = toRun.map((test) => relative(ownRoot, test).replaceAll('.', '\\.'));
    zonesStatus = run('node', ['jest.tz-runner.js', ...patterns, '--passWithNoTests'], {
      cwd,
      env,
      capture: true,
    }).status;
  }
  const totals = parseJestTotals(output);
  record(
    label,
    status === 0 && zonesStatus === 0 ? 'ok' : 'fail',
    `${scope}: Suites ${totals.suites} (${totals.failedSuites} fallidas) · Tests ${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped, ${totals.total} total${zonesStatus === 0 ? '' : ' · fallo en otra zona horaria'}`,
  );
  restNote('');
}

/** Guardas del portal, completas y aparte del recorte por relacionadas. Cero suites es fallo. */
function portalGuards(root, env, { trigger, covered }) {
  const label = 'guardas del portal';
  if (!trigger) {
    record(label, 'skip', 'sin cambios en el portal ni en lo que sus guardas leen');
    return;
  }
  if (covered) {
    record(label, 'skip', 'ya van en la suite completa del portal');
    return;
  }
  const { status, output } = run('pnpm', ['exec', 'jest', PORTAL_GUARD_PATTERN, '--maxWorkers=2'], {
    cwd: join(root, 'apps/portal'),
    env,
    capture: true,
  });
  const totals = parseJestTotals(output);
  record(
    label,
    status === 0 && totals.suites > 0 ? 'ok' : 'fail',
    `por ${trigger}: Suites ${totals.suites} (${totals.failedSuites} fallidas) · Tests ${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped, ${totals.total} total`,
  );
}

function turboGates(root, changes, { full }) {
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

  // Cambio global o --full: la suite completa de los paquetes alcanzados, como CI.
  // Cambio global: lint y typecheck cubren todo el monorepo; el unit corre lo relacionado con el
  // código cambiado y la suite completa queda para CI. eslint.config.js no alcanza a Jest.
  const globalFile = changes.find(
    (change) =>
      change.path !== 'eslint.config.js' && packagesForChanges([change], packageDirs(root)).all,
  );
  const infos = packageInfos(root);
  const guardTrigger = portalGuardTrigger(changes) ?? globalFile?.path;
  if (full) {
    turboTest(root, filters, env, 'unit (Jest)', scope);
    // `--filter=...x` alcanza al portal si x es el portal o una de sus dependencias.
    const reaches = (name) =>
      names.includes(name) ||
      Object.values(infos).some((info) => info.name === name && info.deps.some(reaches));
    portalGuards(root, env, { trigger: guardTrigger, covered: all || reaches('@iwana/portal') });
    return;
  }
  if (globalFile) {
    record(
      'unit — cambio global',
      'warn',
      `cambio global (${globalFile.path}): suite completa en CI; aquí solo lo relacionado con el código cambiado`,
    );
  }
  const plans = unitPlan(changes, infos).filter((plan) => plan.mode !== 'none' || plan.warn);
  if (plans.length === 0) record('unit (Jest)', 'skip', 'ningún paquete con pruebas afectado');
  for (const plan of plans) {
    if (plan.mode === 'full') {
      turboTest(
        root,
        [`--filter=${plan.name}`],
        env,
        `unit ${plan.name}`,
        `paquete completo (${plan.reason})`,
      );
    } else if (plan.mode === 'related') {
      unitRelated(root, plan, infos, env);
    }
    if (plan.warn) record(`unit ${plan.name} — configuración`, 'warn', plan.warn);
  }
  const covered = plans.some((plan) => plan.name === '@iwana/portal' && plan.mode === 'full');
  portalGuards(root, env, { trigger: guardTrigger, covered });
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

// Una compilación por paquete y corrida, aunque haya varios specs o rondas de estrés.
const dependencyBuilds = new Map();

/** Compila en la copia las dependencias del paquete (`^...`, como CI): sus tipos salen de `dist`. */
function buildDependencies(root, app) {
  if (!dependencyBuilds.has(app)) {
    const filter = `--filter=${packageDirs(root)[app]}^...`;
    const { status } = run(
      'pnpm',
      ['exec', 'turbo', 'run', 'build', '--concurrency=1', '--ui=stream', filter],
      { cwd: root, env: { TURBO_TELEMETRY_DISABLED: '1' } },
    );
    dependencyBuilds.set(app, status === 0);
  }
  return dependencyBuilds.get(app);
}

/** Jest contra PostgreSQL de desarrollo (base `test`), como el job «Integration» de CI. */
function integrationJest(root, specPath, label) {
  linkEnvFiles(root);
  const app = specPath.split('/').slice(0, 2).join('/');
  if (!buildDependencies(root, app)) {
    const problem = `no compilaron las dependencias de ${app}: no se ejecutó ninguna prueba`;
    return { status: 1, totals: parseJestTotals(''), unavailable: false, label, problem };
  }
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
  const problem =
    status !== 0 && totals.total === 0 ? 'la suite no arrancó: no se ejecutó ninguna prueba' : null;
  return { status, totals, unavailable, label, problem };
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
    result.problem ??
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

/** `archivo` o `archivo:línea` → archivo. */
const specFile = (token) => token.replace(/:\d+$/u, '');

async function playwright(root, app, files, { stress = false, label, coveredLive = new Set() }) {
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
    ...playwrightFileFilters(files),
  ];
  const { status } = run('pnpm', args, { cwd: root, env });
  const stats = e2eStats(report);
  const specs = new Set(files.map(specFile)).size;
  const detail = stats
    ? `${specs} specs${files.some((file) => file !== specFile(file)) ? ` (${files.length} filtros archivo:línea)` : ''}: passed ${stats.passed}, failed ${stats.failed}, skipped ${stats.skipped}, flaky ${stats.flaky}`
    : `${specs} specs: sin reporte JSON (exit ${status})`;
  record(
    label,
    status === 0 && stats && stats.failed === 0 && stats.flaky === 0 ? 'ok' : 'fail',
    detail,
  );
  // Omitidos por completo sin API real: los que se corrieron con ella ya no son un hueco.
  const skipped = fullySkippedSpecs(report).filter((name) => !coveredLive.has(name));
  if (skipped.length > 0) {
    record(
      `${label} — necesita CI`,
      'warn',
      `omitidos por completo sin API real: ${skipped.join(', ')}`,
    );
  }
}

/** Primer motivo por el que no se puede levantar el entorno E2E con API real; `null` si se puede. */
async function liveEnvironmentProblem() {
  if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
    return 'Docker no está disponible o el daemon no responde';
  }
  const running = spawnSync(
    'docker',
    ['ps', '-q', '--filter', `label=com.docker.compose.project=${LIVE_PROJECT}`],
    { encoding: 'utf8' },
  );
  if (running.status !== 0 || running.stdout.trim()) {
    return `ya hay contenedores del proyecto ${LIVE_PROJECT} (otra corrida R4.1 en curso)`;
  }
  const busy = [];
  for (const port of LIVE_PORTS) {
    const free = await new Promise((resolvePort) => {
      const server = createServer();
      server.once('error', () => resolvePort(false));
      server.listen(port, () => server.close(() => resolvePort(true)));
    });
    if (!free) busy.push(port);
  }
  return busy.length > 0 ? `puertos ocupados: ${busy.join(', ')}` : null;
}

/** Entorno mínimo para el provisionador: nada de `.env`, base ni credenciales del equipo. */
function liveEnvironment(files, logDir) {
  const keep = [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'SHELL',
    'LANG',
    'LC_ALL',
    'TERM',
    'TMPDIR',
    'DOCKER_HOST',
    'DOCKER_CONFIG',
    'XDG_RUNTIME_DIR',
    'XDG_CACHE_HOME',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'PNPM_HOME',
    'NVM_DIR',
    'PLAYWRIGHT_BROWSERS_PATH',
    'SSL_CERT_FILE',
  ];
  const env = Object.fromEntries(
    keep.filter((key) => process.env[key]).map((key) => [key, process.env[key]]),
  );
  return {
    ...env,
    CI: 'true',
    HUSKY: '0',
    TURBO_TELEMETRY_DISABLED: '1',
    NEXT_TELEMETRY_DISABLED: '1',
    E2E_ONLY_SPECS: files.join(','),
    // Cuenta de plataforma efímera de esta corrida: nunca se imprime.
    PLATFORM_SUPER_ADMIN_EMAIL: `prepush-${randomBytes(4).toString('hex')}@example.invalid`,
    PLATFORM_SUPER_ADMIN_PASSWORD: `E2eA1!${randomBytes(18).toString('hex')}`,
    E2E_API_LOG: join(logDir, 'api.log'),
    E2E_WORKER_LOG: join(logDir, 'worker.log'),
    E2E_FAILURE_ARTIFACTS_DIR: join(logDir, 'artifacts'),
  };
}

/** Corre un comando en su propio grupo de procesos; al vencer, lo termina entero. */
function runInGroup(command, args, { cwd, env, timeoutMs }) {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let timedOut = false;
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const stop = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {
        // ya terminó
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop('SIGTERM');
      setTimeout(() => stop('SIGKILL'), 15_000).unref();
    }, timeoutMs);
    const onSigint = () => stop('SIGTERM');
    process.once('SIGINT', onSigint);
    child.once('close', (status, signal) => {
      clearTimeout(timer);
      process.removeListener('SIGINT', onSigint);
      resolveRun({ status: status ?? 1, signal, output, timedOut });
    });
  });
}

/**
 * Specs con API real (`*-live` y los que se omiten sin ella) con el provisionador de R4.1, que
 * levanta Docker efímero (proyecto propio, puertos 15433…, API 3000, portal 3002) y limpia al final.
 * El filtro `E2E_ONLY_SPECS` solo recorta qué specs corren; el resto es lo que hace CI.
 */
async function liveE2E(root, files) {
  const label = 'E2E con API real (R4.1)';
  // Sin el reparto de CI, MOD13 y cierre de venta (mismo tenant) se juntan y dan 429 de evidencias.
  const conflicts = spreadConflicts(
    files.map(specFile),
    JSON.parse(readFileSync(join(root, 'e2e/r41-shards.json'), 'utf8')),
  );
  if (conflicts.length > 0) {
    const anchors = new Set(conflicts.map((conflict) => conflict.anchor));
    files = files.filter((file) => !anchors.has(specFile(file)));
    record(
      'E2E con API real — no corridos aquí',
      'warn',
      `${[...anchors].join(', ')} queda para CI: comparte tenant con ${conflicts.map((c) => c.file).join(', ')} y a menos de ${conflicts[0].min} specs de distancia da 429 (límite de evidencias); CI los separa por parte`,
    );
    if (files.length === 0) return;
  }
  const names = [...new Set(files.map(specFile))];
  const problem = await liveEnvironmentProblem();
  if (problem) {
    record(label, 'warn', `NO verificado aquí (${problem}); lo verifica CI: ${names.join(', ')}`);
    return;
  }
  // Los `.env` enlazados para la integración llevarían la base de desarrollo: fuera.
  for (const name of ENV_FILES) {
    const target = join(root, name);
    if (existsSync(target) && lstatSync(target).isSymbolicLink()) unlinkSync(target);
  }
  const logDir = join(dirname(root), 'e2e-live-logs');
  rmSync(logDir, { recursive: true, force: true });
  mkdirSync(logDir, { recursive: true });
  console.log(`   registros de la corrida (API, worker, fallos): ${logDir}`);
  console.log(
    `\n$ node scripts/e2e-provision-operational.mjs  (E2E_ONLY_SPECS=${files.join(',')})`,
  );
  // El provisionador es el del repo (lleva el filtro); trabaja sobre la copia por su cwd.
  const result = await runInGroup(
    process.execPath,
    [join(repoRoot, 'scripts', 'e2e-provision-operational.mjs')],
    {
      cwd: root,
      env: liveEnvironment(files, logDir),
      timeoutMs: LIVE_TIMEOUT_MS,
    },
  );
  const markers = parseProvisionerMarkers(result.output);
  // Solo marcadores del provisionador (ya saneados) y, si ni arrancó, el final del registro redactado.
  const shown = result.output
    .split(/\r?\n/u)
    .filter((line) =>
      /^E2E_(?:SETUP|CLEANUP|PLAYWRIGHT_(?:PASSED|FAILED|FAILED_TEST|FAILED_ERROR|SKIPPED|FLAKY|DID_NOT_RUN))/u.test(
        line,
      ),
    );
  console.log(
    shown.length > 0
      ? shown.join('\n')
      : redactSecrets(result.output.split(/\r?\n/u).slice(-15).join('\n')),
  );
  // Si el `finally` del provisionador no corrió (tiempo agotado o señal), se retira lo que dejó.
  if (!markers.ran) {
    spawnSync(
      'docker',
      [
        'compose',
        '-p',
        LIVE_PROJECT,
        '--profile',
        'development',
        '--profile',
        'e2e',
        '-f',
        'docker-compose.yml',
        '-f',
        'docker-compose.e2e.yml',
        'down',
        '--remove-orphans',
      ],
      { cwd: root, stdio: 'ignore' },
    );
  }
  const reasons = [];
  if (result.timedOut) reasons.push(`tiempo agotado (${LIVE_TIMEOUT_MS / 60000} min)`);
  if (!markers.setupOk) reasons.push('el entorno no llegó a E2E_SETUP=OK');
  if (markers.cleanup !== 'OK') reasons.push(`limpieza ${markers.cleanup ?? 'sin confirmar'}`);
  const counts = `passed ${markers.passed ?? '?'}, failed ${markers.failed ?? '?'}, skipped ${markers.skipped ?? '?'}, flaky ${markers.flaky ?? '?'}`;
  const detail = `${names.length} specs: ${counts}`;
  if (result.status !== 0 || (markers.failed ?? 1) > 0 || (markers.flaky ?? 0) > 0) {
    const failed = markers.failedTests
      .map((test) => test.split(' › ')[0])
      .slice(0, 8)
      .join(', ');
    record(
      label,
      'fail',
      `${detail}${failed ? ` · fallan: ${failed}` : ''}${reasons.length ? ` · ${reasons.join('; ')}` : ''}`,
    );
  } else if (!markers.setupOk || (markers.passed ?? 0) === 0 || markers.cleanup !== 'OK') {
    record(
      label,
      'warn',
      `${detail} · NO verificado: ${reasons.join('; ') || 'ninguna prueba corrió'}`,
    );
  } else {
    record(
      label,
      (markers.skipped ?? 0) > 0 || (markers.didNotRun ?? 0) > 0 ? 'warn' : 'ok',
      (markers.skipped ?? 0) > 0
        ? `${detail} · hay pruebas omitidas: no cuentan como verificadas`
        : detail,
    );
  }
}

async function e2eGates(root, changes, allSpecs, { stress, full, uiDiffs, specDiffs }) {
  const changedPaths = changes.filter((change) => change.status !== 'D').map((c) => c.path);
  const specs = readSources(root, allSpecs);
  const sourceOf = new Map(specs.map((spec) => [spec.path, spec.source]));
  const appFiles = readSources(
    root,
    ['apps/portal/src', 'apps/web/src'].flatMap((dir) =>
      walk(root, dir, (path) => /\.tsx?$/u.test(path) && !/\.(spec|test)\.tsx?$/u.test(path)),
    ),
  );
  const { selected, deferred, generic } = selectE2E({
    changed: changedPaths,
    specs,
    appFiles,
    uiTexts: changedUiTexts(uiDiffs),
    // 3: «Registrar autorización» la usan tres specs y con 2 se perdía portal-privacy-live.
    maxSpecsPerText: 3,
  });
  if (full) for (const [spec, reason] of deferred) selected.set(spec, reason);
  for (const [spec, reason] of selected) console.log(`   E2E seleccionado: ${spec} (${reason})`);
  if (generic.length > 0) {
    console.log(
      `   textos demasiado comunes para seleccionar por sí solos (${generic.length}): ${generic
        .slice(0, 8)
        .map((entry) => `«${entry.text}» ${entry.specs}`)
        .join(', ')}${generic.length > 8 ? ', …' : ''}`,
    );
  }

  const isPortal = (path) => basename(path).startsWith('portal-');
  // Los specs de la API (e2e/tests/api) tienen su propia config y necesitan la API levantada.
  const isBrowser = (path) => !path.startsWith('e2e/tests/api/');
  const browserSpecs = [...selected.keys()].filter(isBrowser);
  // El provisionador corre la config del portal: un spec web que usa la API real no cabe ahí.
  const liveSpecs = browserSpecs.filter(
    (path) => isPortal(path) && usesRealApi(path, sourceOf.get(path) ?? ''),
  );
  const liveNames = new Set(liveSpecs.map((path) => basename(path)));

  for (const app of ['portal', 'web']) {
    const local = browserSpecs.filter(
      (path) => !isLiveSpec(path) && (app === 'portal') === isPortal(path),
    );
    if (local.length === 0) {
      record(`E2E ${app}`, 'skip', 'ningún spec seleccionado');
      continue;
    }
    await playwright(
      root,
      app,
      local.map((path) => basename(path)),
      {
        label: `E2E ${app}`,
        coveredLive: liveNames,
      },
    );
    if (stress) {
      const { targets, notes } = stressTargets({
        local,
        changes,
        changedPaths,
        sourceOf,
        specDiffs,
        legacy: full,
      });
      if (notes.length > 0) record(`Estrés E2E ${app} — sin repetir`, 'warn', notes.join('; '));
      if (targets.length > 0) {
        await playwright(root, app, targets, {
          stress: true,
          label: `Estrés E2E ${app} (×${STRESS_REPEAT}, CPU ×${STRESS_CPU_RATE})`,
        });
      }
    }
  }

  if (liveSpecs.length > 0) {
    await liveE2E(
      root,
      liveSpecs.map((path) => basename(path)),
    );
    const changedLive = liveSpecs.filter((path) => changedPaths.includes(path));
    if (stress && changedLive.length > 0) {
      record(
        'Estrés E2E con API real',
        'warn',
        `NO repetido aquí (el provisionador no repite pruebas): ${changedLive.map((p) => basename(p)).join(', ')}`,
      );
    }
  } else {
    record('E2E con API real (R4.1)', 'skip', 'ningún spec con API real seleccionado');
  }

  const rest = [...deferred.keys()].filter((path) => !selected.has(path) && isBrowser(path));
  record(
    'E2E afectados por ruta (verifica CI)',
    'skip',
    rest.length === 0
      ? 'ninguno'
      : `${rest.length} specs, quedan para CI: ${rest.map((path) => basename(path)).join(', ')}`,
  );
}

/**
 * Pruebas `archivo` o `archivo:línea` de los specs cambiados que se repiten con --stress: las
 * nuevas (spec nuevo) o con líneas modificadas. Un cambio solo en preparación o ayudantes no
 * repite el spec entero (ya corrió una vez): sale en `notes` y, si no hay pruebas, no se repite
 * ninguna. Con `legacy` (--full) se repite el spec entero si cambia su preparación o un ayudante.
 */
function stressTargets({ local, changes, changedPaths, sourceOf, specDiffs, legacy }) {
  const targets = [];
  const notes = [];
  for (const path of local.filter((candidate) => changedPaths.includes(candidate))) {
    const source = sourceOf.get(path) ?? '';
    const isNew = changes.find((change) => change.path === path)?.status === 'A';
    const { whole, outside, lines } = changedTestLines(
      source,
      isNew ? null : (specDiffs.get(path) ?? null),
      importsChangedHelper(source, changedPaths),
    );
    const name = basename(path);
    if (isNew || (legacy && whole)) targets.push(name);
    else {
      targets.push(...lines.map((line) => `${name}:${line}`));
      if (outside) {
        notes.push(
          `${name}: cambió preparación o ayudantes${lines.length > 0 ? ' (solo se repiten las pruebas con líneas cambiadas)' : ' y ninguna prueba: no se repite nada'}`,
        );
      }
    }
  }
  return { targets, notes };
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
      counts.push(result.problem ?? `${result.totals.passed}/${result.totals.total}`);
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
  if (options.full) STRESS_REPEAT = 5;
  const started = Date.now();
  lap = started;
  const head = git(['rev-parse', '--verify', `${options.head}^{commit}`]).trim();
  const mergeBase = git(['merge-base', options.base, head]).trim();
  // Subir la versión (`pnpm release`) toca el package.json de cada paquete: no es un cambio de código.
  const readAt = (ref) => (path) => {
    const shown = spawnSync('git', ['show', `${ref}:${path}`], { cwd: repoRoot, encoding: 'utf8' });
    return shown.status === 0 ? shown.stdout : null;
  };
  const changes = dropVersionOnlyChanges(
    parseNameStatus(git(['diff', '--name-status', '-M', mergeBase, head])),
    readAt(mergeBase),
    readAt(head),
  );
  const dirty = git(['status', '--porcelain']).split('\n').filter(Boolean).length;

  console.log(
    `prepush ${options.quick ? '--quick' : options.stress ? '--stress' : options.full ? '--full' : 'por cambios'}: ${head.slice(0, 8)} frente a ${options.base} (${mergeBase.slice(0, 8)}), ${changes.length} rutas cambiadas`,
  );
  if (dirty > 0 && options.head === 'HEAD') {
    console.log(`   aviso: ${dirty} rutas sin commit quedan fuera; el gate evalúa el commit HEAD`);
  }

  const cacheRoot = process.env.IWANA_PREPUSH_DIR ?? join(homedir(), '.cache', 'iwana-prepush');
  const root = options.quick
    ? join(tmpdir(), `iwana-prepush-quick-${process.pid}`)
    : join(cacheRoot, 'snapshot');
  snapshot(root, head, { install: !options.quick });
  record(
    'Copia del commit',
    'ok',
    options.quick ? 'sin instalar dependencias' : 'dependencias instaladas',
  );

  try {
    const { changedPaths, allSpecs } = staticChecks(root, changes);
    if (!options.quick) {
      turboGates(root, changes, { full: options.full });
      toolingGate(root, changedPaths);
      erasureIntegration(root, changedPaths);
      // -U0 sobre el repo (no la copia): las líneas borradas solo existen en el diff.
      const diffOf = (paths) =>
        parseUnifiedDiff(git(['diff', '-U0', '--no-color', '-M', mergeBase, head, '--', ...paths]));
      const uiDiffs = diffOf(['apps/portal/src', 'apps/web/src', 'packages/ui/src']);
      const specDiffs = new Map(diffOf(['e2e/tests']).map((diff) => [diff.path, diff]));
      await e2eGates(root, changes, allSpecs, {
        stress: options.stress,
        full: options.full,
        uiDiffs,
        specDiffs,
      });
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
    console.log(`${icon} ${result.name}: ${result.detail} [${formatSeconds(result.ms)}]`);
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
