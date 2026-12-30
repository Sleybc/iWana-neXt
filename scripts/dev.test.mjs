import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { globSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';

const supportedMigratorNodeVersion = '24.13.1';
const supportedMigratorDigests = Object.freeze({
  [`${supportedMigratorNodeVersion}-bookworm`]:
    'sha256:00e9195ebd49985a6da8921f419978d85dfe354589755192dc090425ce4da2f7',
  [`${supportedMigratorNodeVersion}-bookworm-slim`]:
    'sha256:a81a03dd965b4052269a57fac857004022b522a4bf06e7a739e25e18bce45af2',
});

import {
  assertMigrationEnv,
  buildMissingDevEnvMessage,
  buildMissingMigrationEnvMessage,
  createProcessRegistry,
  createServiceSupervisor,
  devComposeFiles,
  devInfraOneShots,
  devInfraServices,
  devServices,
  findMissingDevEnvVars,
  isErrorLine,
  parseEnvFile,
  requiredDevEnvVars,
  requiredMigrationEnvVars,
  resolvePnpmTarget,
  runOptionalStep,
  waitForApiHealth,
  waitForCompilation,
} from './dev.mjs';
import { API_SHARDS } from './integration-api-shards.mjs';
import { UNIT_API_SHARDS } from './unit-api-shards.mjs';

test('runOptionalStep avisa y continúa si el paso falla fuera del apagado', async () => {
  const warnings = [];
  const ok = await runOptionalStep(
    async () => {
      throw new Error('redis-cli falló');
    },
    { isShuttingDown: () => false, warn: (message) => warnings.push(message) },
  );

  assert.equal(ok, false);
  assert.deepEqual(warnings, ['redis-cli falló']);
});

test('runOptionalStep propaga el fallo durante el apagado', async () => {
  const warnings = [];
  await assert.rejects(
    runOptionalStep(
      async () => {
        throw new Error('interrumpido');
      },
      { isShuttingDown: () => true, warn: (message) => warnings.push(message) },
    ),
    /interrumpido/,
  );
  assert.deepEqual(warnings, []);
});

test('runOptionalStep devuelve true si el paso termina bien', async () => {
  const ok = await runOptionalStep(async () => {}, {
    isShuttingDown: () => false,
    warn: () => assert.fail('no debe avisar'),
  });
  assert.equal(ok, true);
});

test('el arranque re-sincroniza el usuario ACL de solo lectura de Redis tras levantar la infraestructura', () => {
  const source = readFileSync(join(process.cwd(), 'scripts', 'dev.mjs'), 'utf8');
  const ps = source.indexOf("['compose', ...composeFileArgs, 'ps']");
  const sync = source.indexOf("['dev:redis-readonly-user']");
  const migrate = source.indexOf("['db:migrate:all']");

  assert.ok(ps > 0 && sync > ps, 'el usuario ACL se sincroniza después de compose ps');
  assert.ok(sync < migrate, 'y antes de las migraciones');
  assert.match(
    source.slice(sync - 400, sync),
    /runOptionalStep\(/,
    'el paso no debe bloquear el arranque',
  );
});

// Lee los servicios que declaran un perfil dado en docker-compose.yml sin
// depender de un parser YAML: el archivo usa indentación de 2 espacios para las
// claves de servicio y listas con guion para `profiles:`.
function composeServicesWithProfile(profile) {
  const source = readFileSync(join(process.cwd(), 'docker-compose.yml'), 'utf8');
  const services = [];
  let currentService = null;
  let inProfiles = false;

  for (const rawLine of source.split(/\r?\n/)) {
    const serviceMatch = rawLine.match(/^ {2}([a-z][a-z0-9_-]*):\s*$/);

    if (serviceMatch) {
      currentService = serviceMatch[1];
      inProfiles = false;
      continue;
    }

    if (!currentService) {
      continue;
    }

    if (/^ {4}profiles:\s*$/.test(rawLine)) {
      inProfiles = true;
      continue;
    }

    if (inProfiles) {
      const entry = rawLine.match(/^ {6}- (\S+)\s*$/);

      if (entry) {
        if (entry[1] === profile) {
          services.push(currentService);
        }

        continue;
      }

      inProfiles = false;
    }
  }

  return services;
}

function productionDockerfiles() {
  const source = readFileSync(join(process.cwd(), 'docker-compose.prod.yml'), 'utf8');

  return [...source.matchAll(/^\s+dockerfile:\s*([^\s#]+)\s*$/gm)].map((match) => match[1]);
}

// Paso del workflow (desde su `- name:` hasta el siguiente paso) que contiene marker.
function workflowStepBlock(source, marker) {
  const markerIndex = source.indexOf(marker);
  assert.notEqual(markerIndex, -1, `no se encontró ${marker}`);

  const stepStart = source.lastIndexOf('\n      - ', markerIndex);
  assert.notEqual(stepStart, -1, `no se encontró el paso de ${marker}`);

  const nextStep = source.indexOf('\n      - ', markerIndex);

  return source.slice(stepStart, nextStep === -1 ? source.length : nextStep);
}

function workflowJobBlock(source, jobName) {
  const job = new RegExp(`^  ${escapeRegExp(jobName)}:\\s*$`, 'm').exec(source);
  assert.ok(job?.index !== undefined, `no se encontró el job ${jobName}`);

  const followingJob = /^  [\w-]+:\s*$/gm;
  followingJob.lastIndex = job.index + job[0].length;
  const nextJob = followingJob.exec(source);

  return source.slice(job.index, nextJob?.index);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertWorkflowUsesWorkspaceNodeVersion(workflowPath) {
  const source = readFileSync(join(process.cwd(), workflowPath), 'utf8');
  const setupNodeReferences = [...source.matchAll(/uses:\s*actions\/setup-node@[^\n]*/g)];
  const nodeVersionReferences = [...source.matchAll(/^\s*node-version:\s*(.+?)\s*$/gm)];

  assert.ok(setupNodeReferences.length > 0, `${workflowPath} no configura setup-node`);
  assert.ok(
    nodeVersionReferences.every(
      (match) => match[1] === '${{ steps.node-version.outputs.version }}',
    ),
    `${workflowPath} no puede declarar versiones Node literales o flotantes`,
  );
  assert.doesNotMatch(source, /node:(?:24(?:$|[^.\d])|25(?:$|[^.\d]))/);

  for (const setupNodeReference of setupNodeReferences) {
    const setupIndex = setupNodeReference.index;
    const outputStepIndex = source.lastIndexOf('id: node-version', setupIndex);
    const checkoutIndex = source.lastIndexOf('uses: actions/checkout@', setupIndex);

    assert.ok(
      outputStepIndex > checkoutIndex,
      `${workflowPath} debe extraer useNodeVersion después de checkout y antes de setup-node`,
    );

    const extractionStep = source.slice(outputStepIndex, setupIndex);
    assert.match(
      extractionStep,
      /sed\s+-n\s+['"][^'"]*\^useNodeVersion:[^'"]*['"]\s+pnpm-workspace\.yaml/,
    );
    assert.match(
      extractionStep,
      /\[\[\s+"\$version"\s+=~\s+\^24\\\.\[0-9\]\+\\\.\[0-9\]\+\$\s+\]\]/,
    );
    assert.match(extractionStep, /echo\s+"version=\$version"\s+>>\s+"\$GITHUB_OUTPUT"/);

    const setupBlock = source.slice(setupIndex, source.indexOf('\n      - ', setupIndex));
    assert.match(
      setupBlock,
      /node-version:\s*\$\{\{\s*steps\.node-version\.outputs\.version\s*\}\}/,
      `${workflowPath} debe pasar el output de node-version a setup-node`,
    );
  }

  return source;
}

function withNpmExecPath(npmExecPath, callback) {
  const original = process.env.npm_execpath;
  process.env.npm_execpath = npmExecPath;

  try {
    return callback();
  } finally {
    if (original === undefined) {
      delete process.env.npm_execpath;
    } else {
      process.env.npm_execpath = original;
    }
  }
}

test('resolvePnpmTarget keeps Windows pnpm.cmd launches on the shell path', () => {
  withNpmExecPath('C:\\Users\\SLEYB\\AppData\\Roaming\\npm\\pnpm.cmd', () => {
    const target = resolvePnpmTarget(['dev:free-ports']);

    if (process.platform === 'win32') {
      // En Windows, un `.cmd` se lanza a través del shell (ComSpec) porque no
      // es ejecutable directo con spawn.
      assert.equal(target.command, process.env.ComSpec ?? 'cmd.exe');
      assert.deepEqual(target.args, [
        '/d',
        '/s',
        '/c',
        'C:\\Users\\SLEYB\\AppData\\Roaming\\npm\\pnpm.cmd dev:free-ports',
      ]);
    } else {
      // En el resto de plataformas no existe ComSpec; el comando se pasa tal
      // cual (escenario de prueba que simula un npm_execpath de Windows).
      assert.equal(target.command, 'C:\\Users\\SLEYB\\AppData\\Roaming\\npm\\pnpm.cmd');
      assert.deepEqual(target.args, ['dev:free-ports']);
    }
  });
});

test('resolvePnpmTarget executes pnpm.cjs through the current Node runtime', () => {
  withNpmExecPath('C:\\corepack\\pnpm.cjs', () => {
    const target = resolvePnpmTarget(['dev:free-ports']);

    assert.equal(target.command, process.execPath);
    assert.deepEqual(target.args, ['C:\\corepack\\pnpm.cjs', 'dev:free-ports']);
  });
});

test('isErrorLine ignora resúmenes de backfill con cero fallos', () => {
  assert.equal(
    isErrorLine(
      '[setup] 108 backfill subscribers.*_hmac: processed=0 updated=0 skipped=0 failed=0',
    ),
    false,
  );
});

test('isErrorLine marca un resumen de backfill con fallos reales', () => {
  assert.equal(
    isErrorLine(
      '[setup] 108 backfill subscribers.*_hmac: processed=3 updated=2 skipped=1 failed=1',
    ),
    true,
  );
});

test('isErrorLine conserva las detecciones existentes de error', () => {
  assert.equal(isErrorLine('Build failed'), true);
  assert.equal(isErrorLine('Found 0 errors. Watching for file changes.'), false);
});

test('waitForCompilation rejects initial compilations with TypeScript errors', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();

  const result = waitForCompilation(child, null, { timeoutMs: 1000 });
  child.stdout.emit('data', '[7:17:20 a. m.] Found 3 errors. Watching for file changes.');

  await assert.rejects(result, /API compilation failed with 3 errors/);
});

test('waitForCompilation detects compilation errors split across chunks', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();

  const result = waitForCompilation(child, null, { timeoutMs: 1000 });
  child.stdout.emit('data', '[7:17:20 a. m.] Fo');
  child.stdout.emit('data', 'und 2 errors. Watching for file changes.');

  await assert.rejects(result, /API compilation failed with 2 errors/);
});

test('waitForApiHealth reports the last connection failure after its deadline', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () => {
    throw new Error('connect ECONNREFUSED');
  };

  try {
    const result = waitForApiHealth(null, child, {
      deadlineMs: 20,
      perAttemptTimeoutMs: 10,
      retryDelayMs: 1,
    });
    child.stdout.emit('data', 'Found 0 errors. Watching for file changes.');

    await assert.rejects(result, /Ultimo resultado: Error: connect ECONNREFUSED/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('devComposeFiles carga el overlay de desarrollo despues del archivo base', () => {
  assert.deepEqual(devComposeFiles, ['docker-compose.yml', 'docker-compose.dev.yml']);
});

test('E7 mantiene Node derivado de useNodeVersion en imágenes y CI', () => {
  const workspace = readFileSync(join(process.cwd(), 'pnpm-workspace.yaml'), 'utf8');
  const workspaceVersion = workspace.match(/^useNodeVersion:\s*(24\.\d+\.\d+)$/m)?.[1];
  const dockerfiles = productionDockerfiles();

  assert.match(workspaceVersion ?? '', /^24\.\d+\.\d+$/);
  assert.deepEqual([...dockerfiles].sort(), [
    'apps/api/Dockerfile',
    'apps/portal/Dockerfile',
    'apps/web/Dockerfile',
    'apps/worker/Dockerfile',
    'packages/database/Dockerfile.migrator',
  ]);

  for (const dockerfile of dockerfiles) {
    const source = readFileSync(join(process.cwd(), dockerfile), 'utf8');
    const nodeFroms = [...source.matchAll(/^FROM\s+node:([^\s]+)(?:\s+AS\s+\S+)?\s*$/gim)];
    const digestArgs = new Set(
      [...source.matchAll(/^ARG\s+([A-Z][A-Z0-9_]*_DIGEST)=sha256:[0-9a-f]{64}$/gm)].map(
        (match) => match[1],
      ),
    );
    const nodeFromPattern =
      /^\$\{NODE_VERSION\}(?:-[\w.-]+)?(?:@sha256:[0-9a-f]{64}|@\$\{([A-Z][A-Z0-9_]*_DIGEST)\})?$/;

    assert.match(source, new RegExp(`^ARG NODE_VERSION=${workspaceVersion}$`, 'm'));
    assert.ok(nodeFroms.length > 0, `${dockerfile} debe declarar una base Node`);
    assert.ok(
      nodeFroms.every((match) => {
        const nodeFrom = nodeFromPattern.exec(match[1]);
        return nodeFrom !== null && (nodeFrom[1] === undefined || digestArgs.has(nodeFrom[1]));
      }),
      `${dockerfile} debe derivar cada FROM node de NODE_VERSION`,
    );
    assert.doesNotMatch(source, /node:25(?:$|[^.\d])/);
  }

  const migratorSource = readFileSync(
    join(process.cwd(), 'packages/database/Dockerfile.migrator'),
    'utf8',
  );
  assert.equal(
    workspaceVersion,
    supportedMigratorNodeVersion,
    'el contrato de digests del migrator solo soporta Node 24.13.1',
  );

  // Qué variantes de Node use el migrator es una decisión de build —hoy sus dos
  // stages comparten `bookworm-slim`, porque la instalacion corre con
  // --ignore-scripts y el toolchain de la variante completa no se ejecuta—. Lo
  // que el contrato fija es que CADA `FROM node:` consuma un ARG de digest de
  // la tabla vetada, que ese ARG traiga el digest correcto y que no sobren ARG
  // de digest sin FROM que los use.
  const migratorDigestArgs = new Map(
    [...migratorSource.matchAll(/^ARG\s+(NODE_[A-Z0-9_]+_DIGEST)=(sha256:[0-9a-f]{64})$/gm)].map(
      (match) => [match[1], match[2]],
    ),
  );
  const migratorNodePins = [
    ...migratorSource.matchAll(
      /^FROM\s+node:\$\{NODE_VERSION\}-(bookworm(?:-slim)?)@\$\{(NODE_[A-Z0-9_]+_DIGEST)\}\s+AS\s+\w+\s*$/gm,
    ),
  ].map((match) => [`${workspaceVersion}-${match[1]}`, match[2]]);

  assert.ok(
    migratorNodePins.length >= 2,
    'el migrator debe fijar por digest tanto el stage de build como el de runtime',
  );
  for (const [variant, digestArg] of migratorNodePins) {
    assert.equal(
      migratorDigestArgs.get(digestArg),
      supportedMigratorDigests[variant],
      `${digestArg} debe fijar el digest vetado de node:${variant}`,
    );
  }
  assert.deepEqual(
    [...migratorDigestArgs.keys()].sort(),
    [...new Set(migratorNodePins.map(([, digestArg]) => digestArg))].sort(),
    'el migrator no debe declarar ARG de digest que ningún FROM consuma',
  );
  assert.match(
    migratorSource,
    new RegExp(`test "\\$NODE_VERSION" = "${supportedMigratorNodeVersion}"`),
    'el build del migrator debe rechazar una version Node fuera del contrato',
  );
  for (const digest of new Set(migratorDigestArgs.values())) {
    assert.match(
      migratorSource,
      new RegExp(`test "\\$[A-Z_]+" = "${digest}"`),
      `el build del migrator debe afirmar el digest ${digest}`,
    );
  }

  const ci = assertWorkflowUsesWorkspaceNodeVersion('.github/workflows/ci.yml');
  assertWorkflowUsesWorkspaceNodeVersion('.github/workflows/e2e-portal-cpu-lenta.yml');
  assertWorkflowUsesWorkspaceNodeVersion('.github/workflows/e2e-web-admin-smoke.yml');
  const productionImages = workflowJobBlock(ci, 'production-images');
  const productionCheckout = productionImages.indexOf('uses: actions/checkout@');
  const productionNodeVersion = productionImages.indexOf('id: node-version');
  const firstProductionBuild = productionImages.indexOf('uses: docker/build-push-action@');

  assert.ok(
    productionCheckout < productionNodeVersion && productionNodeVersion < firstProductionBuild,
    'production-images debe extraer node-version tras checkout y antes de sus builds',
  );

  for (const dockerfile of dockerfiles) {
    const buildMarker = `file: ${dockerfile}`;
    const buildOccurrences =
      productionImages.match(new RegExp(`^\\s+${escapeRegExp(buildMarker)}\\s*$`, 'gm')) ?? [];
    const buildBlock = workflowStepBlock(productionImages, buildMarker);

    assert.equal(
      buildOccurrences.length,
      1,
      `production-images debe construir ${dockerfile} una sola vez`,
    );
    assert.match(
      buildBlock,
      /uses: docker\/build-push-action@/,
      `production-images debe construir ${dockerfile} con buildx y caché de capas`,
    );
    assert.match(
      buildBlock,
      /^\s+NODE_VERSION=\$\{\{\s*steps\.node-version\.outputs\.version\s*\}\}\s*$/m,
      `ci.yml debe pasar NODE_VERSION a ${dockerfile}`,
    );
    assert.match(buildBlock, /^\s+load: true\s*$/m, `${dockerfile} debe cargarse en el daemon`);
  }

  // La imagen precompilada del worker de R4.1 sigue el mismo contrato de Node.
  const operationalE2e = workflowJobBlock(ci, 'execution-orders-e2e');
  const workerPrebuild = workflowStepBlock(operationalE2e, 'file: apps/worker/Dockerfile');
  assert.match(
    workerPrebuild,
    /^\s+NODE_VERSION=\$\{\{\s*steps\.node-version\.outputs\.version\s*\}\}\s*$/m,
    'el worker precompilado de R4.1 debe recibir NODE_VERSION',
  );
});

test('R4.1 reparte tantas partes como declara el manifiesto e2e/r41-shards.json', () => {
  const ci = readFileSync(join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
  const manifest = JSON.parse(readFileSync(join(process.cwd(), 'e2e/r41-shards.json'), 'utf8'));
  const operationalE2e = workflowJobBlock(ci, 'execution-orders-e2e');
  const matrix = operationalE2e.match(/^\s+shard:\s*\[([^\]]*)\]\s*$/m)?.[1];
  assert.ok(matrix, 'execution-orders-e2e debe declarar strategy.matrix.shard');
  assert.deepEqual(
    matrix.split(',').map((value) => Number(value.trim())),
    Array.from({ length: manifest.shards }, (_, index) => index + 1),
    'la matriz de R4.1 debe cubrir las partes 1..N del manifiesto',
  );
  const labels = [...operationalE2e.matchAll(/matrix\.shard \}\}\/(\d+)/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(
    labels,
    [String(manifest.shards), String(manifest.shards)],
    'el nombre del job y su resumen deben rotular N partes',
  );
  assert.doesNotMatch(
    operationalE2e,
    /--shard/,
    'R4.1 reparte por manifiesto, no con --shard nativo',
  );
  const gate = workflowJobBlock(ci, 'e2e-operativo-gate');
  assert.match(gate, /needs: \[changes, execution-orders-e2e\]/);
  assert.match(
    gate,
    /if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.docs_only != 'true' \}\}/,
  );
});

test('E2E portal reparte tantas partes como declara el manifiesto y las consolida', () => {
  const ci = readFileSync(join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
  const { portal } = JSON.parse(readFileSync(join(process.cwd(), 'e2e/r41-shards.json'), 'utf8'));
  const job = workflowJobBlock(ci, 'e2e-portal');
  const shards = Array.from({ length: portal.shards }, (_, index) => index + 1).join(', ');
  assert.ok(job.includes(`shard: [${shards}]`), 'la matriz debe cubrir las partes 1..N');
  assert.ok(job.includes(`matrix.shard }}/${portal.shards})`), 'el nombre debe rotular N partes');
  assert.match(job, /fail-fast: false/);
  assert.match(job, /e2e-portal-shard\.mjs run/);
  assert.match(
    job,
    /if: \$\{\{ !cancelled\(\) && steps\.portal-e2e\.outcome != 'skipped' \}\}\n\s+run: node scripts\/e2e-portal-shard\.mjs unmocked \/tmp\/portal-e2e\.log\n/,
    'una petición sin simular deja la parte en rojo',
  );
  assert.doesNotMatch(job, /continue-on-error/);
  // El agregador lee estos nombres; `overwrite` permite re-ejecutar solo la parte fallida.
  assert.match(job, /E2E_PORTAL_RESULTS_PATH: \S+\/e2e-portal-results\.json\n/);
  assert.match(job, /name: e2e-portal-results-\$\{\{ matrix\.shard \}\}\n/);
  assert.match(job, /overwrite: true/);
  const gate = workflowJobBlock(ci, 'e2e-portal-gate');
  assert.match(gate, /needs: \[changes, e2e-portal\]/);
  assert.match(
    gate,
    /if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.docs_only != 'true' \}\}/,
  );
  assert.match(gate, /pattern: e2e-portal-results-\*\n/);
  assert.doesNotMatch(gate.replace(/^\s*#.*$/gmu, ''), /continue-on-error|\|\| true|^ {8}if:/m);
  assert.match(gate, /e2e-portal-shard\.mjs gate \/tmp\/e2e-portal-shards \|\| status=1\n/);
  assert.match(
    gate,
    /if \[\[ "\$SHARDS_RESULT" != "success" \]\]; then\n[^\n]*\n\s*status=1\n\s*fi\n\s*exit "\$status"\n/,
  );
  assert.match(gate, /needs\.e2e-portal\.result/);
});

test('la pasada semanal con CPU lenta cubre todas las partes del portal', () => {
  const weekly = readFileSync(
    join(process.cwd(), '.github/workflows/e2e-portal-cpu-lenta.yml'),
    'utf8',
  );
  const { portal } = JSON.parse(readFileSync(join(process.cwd(), 'e2e/r41-shards.json'), 'utf8'));
  const shards = Array.from({ length: portal.shards }, (_, index) => index + 1).join(', ');
  assert.ok(weekly.includes(`shard: [${shards}]`), 'la matriz debe cubrir las partes 1..N');
  assert.ok(weekly.includes(`matrix.shard }}/${portal.shards})`));
  assert.match(weekly, /PREPUSH_CPU_THROTTLE: '4'/);
  assert.match(weekly, /--require \$GITHUB_WORKSPACE\/scripts\/lib\/prepush-cpu-throttle\.cjs/);
});

test('la integración de la API se reparte en las partes que consolida su agregador', () => {
  const ci = readFileSync(join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
  const job = workflowJobBlock(ci, 'integration');
  const shards = Array.from({ length: API_SHARDS }, (_, index) => index + 1).join(', ');
  assert.ok(job.includes(`shard: [${shards}]`), 'la matriz debe cubrir las partes 1..N');
  assert.ok(
    job.includes(`--shard="\${{ matrix.shard }}/${API_SHARDS}"`),
    'jest debe usar N partes',
  );
  assert.match(job, /fail-fast: false/);
  // Los comentarios del job nombran ambas opciones para explicar por qué no se usan.
  assert.doesNotMatch(job.replace(/^\s*#.*$/gmu, ''), /continue-on-error|passWithNoTests/);
  assert.match(job, /name: integration-api-results-\$\{\{ matrix\.shard \}\}\n/);
  // Los pasos que corren una sola vez evitan la 2, la que más suites largas recibe de `jest --shard`.
  const step = (name) => job.slice(job.indexOf(`- name: ${name}`)).split('\n      - ')[0];
  for (const [name, shard] of [
    ['Unit tests — freno de ingreso con Redis real', 1],
    ['Integration tests — migración 089', 1],
    ['Integration tests — API presupuestos de latencia', 3],
    ['Install Chromium headless shell', 3],
    ['Integration tests — worker', 3],
  ]) {
    assert.ok(job.includes(`- name: ${name}`), `falta el paso «${name}»`);
    assert.ok(step(name).includes(`if: matrix.shard == ${shard}\n`), `«${name}» va en la ${shard}`);
  }
  assert.equal(job.match(/^ {8}if:/gm).length, 5, 'ningún otro paso se condiciona');
  assert.match(step('Integration tests — API (PostgreSQL real)'), /--outputFile="\$report"\n/);
  // La base del worker 1 recibe los permisos antes de servir de plantilla a los clones.
  assert.match(
    step('Integration DBs — una base por worker (API)'),
    /^ +bash scripts\/db\/apply-least-privilege\.sh\n[\s\S]*^ +bash scripts\/db\/clone-integration-dbs\.sh$/m,
  );
  const gate = workflowJobBlock(ci, 'integration-gate');
  assert.match(gate, /needs: \[changes, integration\]/);
  assert.match(
    gate,
    /if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.docs_only != 'true' \}\}/,
  );
  assert.doesNotMatch(gate.replace(/^\s*#.*$/gmu, ''), /continue-on-error|\|\| true|^ {8}if:/m);
  assert.match(
    gate,
    /integration-api-shards\.mjs gate \/tmp\/integration-api-shards \|\| status=1\n/,
  );
  assert.match(
    gate,
    /if \[\[ "\$SHARDS_RESULT" != "success" \]\]; then\n[^\n]*\n\s*status=1\n\s*fi\n\s*exit "\$status"\n/,
  );
  assert.match(gate, /needs\.integration\.result/);
});

test('las unitarias de la API se reparten en las partes que une su agregador', () => {
  const ci = readFileSync(join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
  const unit = workflowJobBlock(ci, 'unit');
  for (let part = 1; part <= UNIT_API_SHARDS; part += 1) {
    assert.ok(unit.includes(`api_part: ${part}\n`), `falta la parte ${part}`);
    assert.ok(unit.includes(`test_args: --shard=${part}/${UNIT_API_SHARDS} `));
  }
  assert.equal(unit.match(/api_part: \d/g).length, UNIT_API_SHARDS);
  // Solo la API renuncia a su umbral en la pata: lo exige el agregador sobre la unión.
  assert.equal(unit.match(/--coverageThreshold=\{\}/g).length, UNIT_API_SHARDS);
  assert.match(unit, /name: unit-api-results-\$\{\{ matrix\.api_part \}\}\n/);

  const gate = workflowJobBlock(ci, 'unit-api-gate');
  assert.match(gate, /needs: \[changes, unit\]/);
  assert.match(
    gate,
    /if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.docs_only != 'true' \}\}/,
  );
  assert.doesNotMatch(gate.replace(/^\s*#.*$/gmu, ''), /continue-on-error|\|\| true|^ {8}if:/m);
  assert.match(gate, /unit-api-shards\.mjs gate \/tmp\/unit-api-shards \|\| status=1\n/);
  assert.match(
    gate,
    /if \[\[ "\$SHARDS_RESULT" != "success" \]\]; then\n[^\n]*\n\s*status=1\n\s*fi\n\s*exit "\$status"\n/,
  );
  assert.match(gate, /needs\.unit\.result/);
});

test('las pruebas de zona del portal que CI omite en `unit` corren en su propio job', () => {
  const { plan } = createRequire(import.meta.url)('../apps/portal/jest.run.js');
  assert.equal(plan(['--coverage']).runZones, true);
  assert.equal(plan(['--', '--maxWorkers', '2']).runZones, true);
  assert.equal(plan(['src/lib']).runZones, false);
  assert.deepEqual(plan(['--sin-zonas', '--coverage']), {
    args: ['--coverage'],
    skipZones: true,
    runZones: false,
  });

  const ci = readFileSync(join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
  assert.equal(ci.match(/test_args: --sin-zonas/g)?.length, 1);
  const unit = workflowJobBlock(ci, 'unit');
  const zones = workflowJobBlock(ci, 'unit-portal-zones');
  for (const job of [unit, zones]) {
    assert.match(job, /^ {4}needs: changes$/m);
    assert.match(job, /^ {4}if: needs\.changes\.outputs\.docs_only != 'true'$/m);
  }
  assert.match(zones, /^ +pnpm test:tz 2>&1 \| tee /m);
  assert.match(zones, /"\$ran" != 2/);
  assert.doesNotMatch(zones, /continue-on-error|passWithNoTests/);
});

test('solo el portal omite la revisión de tipos en Jest y tsc la sigue haciendo en CI', () => {
  const read = (path) => readFileSync(join(process.cwd(), path), 'utf8');
  // Solo vale para el portal: shared, database y worker no revisan sus pruebas con tsc, y la
  // API necesita el metadato de decoradores que solo emite la compilación completa.
  const skipsTypes = globSync('{apps,packages}/*/**/{jest*.config.js,tsconfig*.json}', {
    exclude: (path) => /(^|[\\/])(node_modules|dist|\.next)$/.test(path),
  }).filter((path) =>
    /isolatedModules["']?\s*:\s*true|diagnostics["']?\s*:\s*false/.test(
      // Quita comentarios sin confundirlos con los globs que van entre comillas.
      read(path).replace(
        /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\/\/.*|\/\*[\s\S]*?\*\//g,
        '$1',
      ),
    ),
  );
  assert.deepEqual(
    skipsTypes.map((path) => path.replaceAll('\\', '/')),
    ['apps/portal/jest.config.js'],
  );

  const tsconfig = JSON.parse(read('apps/portal/tsconfig.json'));
  assert.deepEqual(tsconfig.include, ['src/**/*', 'next.config.ts', '.next/types/**/*.ts']);
  assert.deepEqual(tsconfig.exclude, ['node_modules', 'dist']);
  assert.equal(JSON.parse(read('apps/portal/package.json')).scripts.typecheck, 'tsc --noEmit');

  const ci = read('.github/workflows/ci.yml').replace(/(^|[ \t])#.*$/gm, '$1');
  const job = workflowJobBlock(ci, 'static');
  assert.doesNotMatch(job, /^ {4}continue-on-error:/m);
  assert.deepEqual(job.match(/^ {4}if:.*$/gm), [
    "    if: needs.changes.outputs.docs_only != 'true'",
  ]);
  const steps = job.split(/^ {6}- /m).filter((step) => /^ *run: pnpm typecheck *$/m.test(step));
  assert.equal(steps.length, 1);
  assert.doesNotMatch(steps[0], /^ *(if|continue-on-error):/m);
});

test('el arranque cubre todos los servicios del perfil development', () => {
  const declared = composeServicesWithProfile('development').sort();
  const arranged = [...devInfraServices, ...devInfraOneShots].sort();

  assert.ok(declared.length > 0, 'no se detectó ningún servicio con perfil development');
  assert.deepEqual(
    arranged,
    declared,
    'docker-compose.yml y el arranque de pnpm dev declaran servicios distintos',
  );
});

test('el arranque no levanta adminer, que tiene perfil opt-in propio', () => {
  assert.equal(devInfraServices.includes('adminer'), false);
  assert.equal(devInfraOneShots.includes('adminer'), false);
  assert.equal(composeServicesWithProfile('adminer').includes('adminer'), true);
});

test('minio-init se ejecuta como one-shot y no como servicio de up --wait', () => {
  // `up --wait` trata un contenedor que termina como servicio caído: el
  // inicializador del bucket debe correr con `run --rm`, no dentro del `up`.
  assert.ok(devInfraOneShots.includes('minio-init'));
  assert.equal(devInfraServices.includes('minio-init'), false);
});

test('createProcessRegistry apaga tanto los pasos en curso como los procesos gestionados', () => {
  const terminated = [];
  const registry = createProcessRegistry((child, signal) => {
    terminated.push([child.name, signal]);
  });

  const step = { name: 'migraciones' };
  const api = { name: 'api' };
  registry.trackStep(step);
  registry.trackManaged(api);
  registry.shutdownAll('SIGTERM');

  assert.deepEqual(terminated, [
    ['migraciones', 'SIGTERM'],
    ['api', 'SIGTERM'],
  ]);
});

test('createProcessRegistry deja de seguir un paso cuando este termina', () => {
  const terminated = [];
  const registry = createProcessRegistry((child, signal) => {
    terminated.push([child.name, signal]);
  });

  const untrack = registry.trackStep({ name: 'builds' });
  untrack();
  registry.shutdownAll('SIGTERM');

  assert.deepEqual(terminated, []);
});

test('createProcessRegistry.replaceManaged apaga el proceso nuevo y no el reemplazado', () => {
  const terminated = [];
  const registry = createProcessRegistry((child) => {
    terminated.push(child.name);
  });
  const oldWeb = { name: 'web-1' };

  registry.trackManaged({ name: 'api' }, oldWeb);
  registry.replaceManaged(oldWeb, { name: 'web-2' });
  registry.shutdownAll('SIGTERM');

  assert.deepEqual(terminated, ['api', 'web-2']);
});

test('devServices declara los cuatro procesos reiniciables del arranque', () => {
  assert.deepEqual(Object.keys(devServices), ['api', 'web', 'portal', 'worker']);

  for (const [name, service] of Object.entries(devServices)) {
    assert.deepEqual(service.args, ['--filter', `@iwana/${name}`, 'dev']);
  }
});

function createFakeChild(name) {
  const child = new EventEmitter();
  return Object.assign(child, { name, exitCode: null, signalCode: null });
}

function createSupervisorHarness(options = {}) {
  const spawned = [];
  const terminated = [];
  const events = [];
  const dashboard = options.withDashboard
    ? {
        flush() {},
        log: (section, line) => events.push(['log', section, line]),
        setStatus: (section, status) => events.push(['status', section, status]),
      }
    : null;
  const registry = createProcessRegistry(() => {});
  const supervisor = createServiceSupervisor({
    dashboard,
    registry,
    isShuttingDown: options.isShuttingDown,
    spawnService(name) {
      const child = createFakeChild(`${name}-${spawned.length + 1}`);
      spawned.push(child);
      return child;
    },
    terminateImpl(child, signal) {
      terminated.push([child.name, signal]);

      if (options.exitOnTerminate !== false) {
        child.exitCode = 1;
        queueMicrotask(() => child.emit('exit', 1, null));
      }
    },
    waitForHealth: options.waitForHealth ?? (async () => {}),
    exitTimeoutMs: 20,
  });

  return { events, registry, spawned, supervisor, terminated };
}

test('createServiceSupervisor reinicia un servicio sin marcarlo como fallido', async () => {
  const harness = createSupervisorHarness({ withDashboard: true });

  harness.supervisor.start('web');
  await harness.supervisor.restart('web');

  assert.deepEqual(harness.terminated, [['web-1', 'SIGTERM']]);
  assert.deepEqual(
    harness.spawned.map((child) => child.name),
    ['web-1', 'web-2'],
  );
  assert.deepEqual(
    harness.events.filter(([kind]) => kind === 'status'),
    [['status', 'web', 'restarting']],
  );
});

test('createServiceSupervisor espera el healthcheck al reiniciar la API', async () => {
  const checked = [];
  const harness = createSupervisorHarness({
    withDashboard: true,
    waitForHealth: async (_dashboard, child) => {
      checked.push(child.name);
    },
  });

  harness.supervisor.start('api');
  await harness.supervisor.restart('api');

  assert.deepEqual(checked, ['api-2']);
  assert.deepEqual(harness.events.filter(([kind]) => kind === 'status').at(-1), [
    'status',
    'api',
    'ready',
  ]);
});

test('createServiceSupervisor marca el reinicio como fallido si la API no responde', async () => {
  const harness = createSupervisorHarness({
    withDashboard: true,
    waitForHealth: async () => {
      throw new Error('API health check timed out');
    },
  });

  harness.supervisor.start('api');
  await harness.supervisor.restart('api');

  assert.deepEqual(harness.events.at(-2), ['status', 'api', 'failed']);
  assert.match(harness.events.at(-1)[2], /Error al reiniciar api: API health check timed out/);
});

test('createServiceSupervisor fuerza SIGKILL si el servicio ignora SIGTERM', async () => {
  const harness = createSupervisorHarness({ withDashboard: true, exitOnTerminate: false });

  harness.supervisor.start('worker');
  await harness.supervisor.restart('worker');

  assert.deepEqual(harness.terminated, [
    ['worker-1', 'SIGTERM'],
    ['worker-1', 'SIGKILL'],
  ]);
  assert.equal(harness.spawned.length, 2);
});

test('createServiceSupervisor mantiene vivo el dashboard cuando un servicio cae', async () => {
  const harness = createSupervisorHarness({ withDashboard: true });
  let settled = false;

  harness.supervisor.ended.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  harness.supervisor.start('portal').emit('exit', 1, null);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(settled, false);
  assert.deepEqual(harness.events[0], ['status', 'portal', 'failed']);
  assert.match(harness.events[1][2], /^Error: portal terminó de forma inesperada \(1\)/);
  assert.equal(isErrorLine(harness.events[1][2]), true);
});

test('createServiceSupervisor sin dashboard termina con la primera salida inesperada', async () => {
  const harness = createSupervisorHarness();

  harness.supervisor.start('api').emit('exit', 1, null);

  await assert.rejects(harness.supervisor.ended, /api dev process exited unexpectedly with 1/);
});

test('createServiceSupervisor ignora las salidas provocadas por el apagado', async () => {
  let shuttingDown = false;
  const harness = createSupervisorHarness({
    withDashboard: true,
    isShuttingDown: () => shuttingDown,
  });
  const child = harness.supervisor.start('web');

  shuttingDown = true;
  child.emit('exit', 1, null);
  await harness.supervisor.restart('web');

  assert.deepEqual(harness.events, []);
  assert.equal(harness.spawned.length, 1);
});

test('parseEnvFile ignora comentarios y desenvuelve valores entrecomillados', () => {
  const values = parseEnvFile(
    [
      '# comentario',
      '',
      'NGINX_IMAGE=nginx:1.31.2-alpine',
      "DB_APP_USER='iwana_app'",
      'SIN_IGUAL',
    ].join('\n'),
  );

  assert.equal(values.get('NGINX_IMAGE'), 'nginx:1.31.2-alpine');
  assert.equal(values.get('DB_APP_USER'), 'iwana_app');
  assert.equal(values.has('SIN_IGUAL'), false);
});

test('findMissingDevEnvVars trata el valor vacio como ausente, igual que ${VAR:?}', () => {
  const missing = findMissingDevEnvVars(new Map([['NGINX_IMAGE', '   ']]), {}, ['NGINX_IMAGE']);

  assert.deepEqual(missing, ['NGINX_IMAGE']);
});

test('findMissingDevEnvVars da precedencia al entorno del shell sobre .env', () => {
  const missing = findMissingDevEnvVars(new Map(), { NGINX_IMAGE: 'nginx:1.31.2-alpine' }, [
    'NGINX_IMAGE',
  ]);

  assert.deepEqual(missing, []);
});

test('requiredDevEnvVars cubre las variables sin default de docker-compose.yml', () => {
  for (const name of [
    'DB_BOOTSTRAP_USER',
    'DB_PASSWORD',
    'DB_APP_USER',
    'DB_APP_PASSWORD',
    'DB_MIGRATOR_USER',
    'DB_MIGRATOR_PASSWORD',
    'REDIS_PASSWORD',
    'MINIO_ROOT_USER',
    'MINIO_ROOT_PASSWORD',
    'TYPESENSE_API_KEY',
    'PGBOUNCER_IMAGE',
    'MINIO_IMAGE',
    'MINIO_MC_IMAGE',
    'NGINX_IMAGE',
  ]) {
    assert.ok(requiredDevEnvVars.includes(name), `falta ${name} en requiredDevEnvVars`);
  }
});

test('buildMissingDevEnvMessage nombra la variable, el archivo y la referencia', () => {
  const message = buildMissingDevEnvMessage(['DB_BOOTSTRAP_USER'], '.env');

  assert.match(message, /DB_BOOTSTRAP_USER/);
  assert.match(message, /\.env/);
  assert.match(message, /\.env\.example/);
});

test('requiredMigrationEnvVars exige PII_HASH_KEY para backfill HMAC', () => {
  assert.ok(requiredMigrationEnvVars.includes('PII_HASH_KEY'));
  assert.equal(requiredMigrationEnvVars.includes('MFA_ENCRYPTION_KEY'), false);
});

test('findMissingDevEnvVars con requiredMigrationEnvVars detecta PII_HASH_KEY ausente', () => {
  const missing = findMissingDevEnvVars(new Map(), {}, requiredMigrationEnvVars);

  assert.deepEqual(missing, ['PII_HASH_KEY']);
});

test('findMissingDevEnvVars con requiredMigrationEnvVars acepta PII_HASH_KEY del shell', () => {
  const missing = findMissingDevEnvVars(
    new Map(),
    { PII_HASH_KEY: 'a'.repeat(64) },
    requiredMigrationEnvVars,
  );

  assert.deepEqual(missing, []);
});

test('buildMissingMigrationEnvMessage es accionable (openssl + .env.example + runbook)', () => {
  const message = buildMissingMigrationEnvMessage(['PII_HASH_KEY'], '.env');

  assert.match(message, /PII_HASH_KEY/);
  assert.match(message, /\.env/);
  assert.match(message, /openssl rand -hex 32/);
  assert.match(message, /\.env\.example/);
  assert.match(message, /RUNBOOK-ENCRYPTION-KEY-ROTATION/);
  assert.match(message, /\.env\.development\.local/);
});

test('assertMigrationEnv lanza cuando falta PII_HASH_KEY', () => {
  assert.throws(
    () => assertMigrationEnv(new Map(), {}),
    (error) => {
      assert.match(String(error.message), /PII_HASH_KEY/);
      assert.match(String(error.message), /openssl rand -hex 32/);
      return true;
    },
  );
});

test('assertMigrationEnv no lanza cuando PII_HASH_KEY está en .env', () => {
  assert.doesNotThrow(() => assertMigrationEnv(new Map([['PII_HASH_KEY', 'b'.repeat(64)]]), {}));
});

test('waitForApiHealth starts its deadline after compilation completes', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;

  const result = waitForApiHealth(null, child, {
    deadlineMs: 25,
    perAttemptTimeoutMs: 10,
    retryDelayMs: 1,
    fetchImpl: async () => ({ ok: true, status: 200, statusText: 'OK' }),
  });

  setTimeout(() => {
    child.stdout.emit('data', 'Found 0 errors. Watching for file changes.');
  }, 20);

  await result;
});
