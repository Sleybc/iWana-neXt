#!/usr/bin/env node
/**
 * Provisiona y ejecuta el E2E operativo contra un entorno local efímero.
 *
 * No contiene credenciales: las toma del entorno y genera las credenciales de
 * usuarios de prueba en memoria. El tenant y sus schemas se eliminan al final
 * cuando E2E_CLEANUP no se desactiva explícitamente.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import process from 'node:process';
import crypto from 'node:crypto';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { validateQuarantine } from './check-e2e-quarantine.mjs';
import { cleanupFailureDetail, cleanupPsqlArgs } from './lib/e2e-cleanup.mjs';
import {
  MOD13_SPEC_FILE,
  collectReportTests,
  loadManifest,
  parseShardIndex,
  playwrightFileFilters,
  shardFiles,
  testId,
  validateManifest,
  verifyGate,
  verifyManifestCoverage,
  verifyShardSelection,
} from './lib/e2e-r41-shards.mjs';
import { enrollPlatformMfa, loginPlatform } from './lib/platform-session.mjs';
import { clearRecoveredAdminMfa, recoverTenantAdmin } from './lib/tenant-admin-recovery.mjs';
import { seedPrivacyFase1bFixtures } from '../e2e/scripts/seed-privacy-fase-1b-fixtures.mjs';

// Fuente única del piso del vertical R4.1 (tests 4a/4b/4c/4d/4e).
const REQUIRED_OPERATIONAL_E2E_PASSED = 30;

function collectOperationalMarkers(logContents) {
  const markers = new Map();

  for (const line of String(logContents).split(/\r?\n/u)) {
    const match = line.match(/^(E2E_(?:SETUP|CLEANUP|PLAYWRIGHT_[A-Z_]+))=(.*)$/u);
    if (!match) {
      continue;
    }

    const [, name, value] = match;
    const values = markers.get(name) ?? [];
    values.push(value);
    markers.set(name, values);
  }

  return markers;
}

function readSingleMarker(markers, name) {
  const values = markers.get(name);
  if (!values || values.length === 0) {
    throw new Error(`${name} ausente`);
  }
  if (values.length !== 1) {
    throw new Error(`${name} duplicado`);
  }
  return values[0];
}

function readMarkerCount(markers, name) {
  const value = readSingleMarker(markers, name);
  if (!/^(0|[1-9]\d*)$/u.test(value)) {
    throw new Error(`${name} no es un entero no negativo`);
  }

  const count = Number(value);
  if (!Number.isSafeInteger(count)) {
    throw new Error(`${name} excede el rango seguro`);
  }
  return count;
}

// Con reparto (spec R4.1 §4.2.1) cada parte exige passed ≥ 1 y el piso de 30
// pasa a la suma, que comprueba el agregador junto con la línea base.
function verifyOperationalMarkers(logContents, { shardLabel = null } = {}) {
  if (!String(logContents).trim()) {
    throw new Error('log ausente o vacío');
  }

  const markers = collectOperationalMarkers(logContents);
  const setup = readSingleMarker(markers, 'E2E_SETUP');
  if (!(setup === 'OK' || setup.startsWith('OK|'))) {
    throw new Error(`E2E_SETUP no está OK (${setup})`);
  }

  if (readSingleMarker(markers, 'E2E_PLAYWRIGHT_EXIT') !== '0') {
    throw new Error('E2E_PLAYWRIGHT_EXIT distinto de 0');
  }
  if (markers.get('E2E_PLAYWRIGHT_COUNTS')?.includes('UNPARSED')) {
    throw new Error('resumen de conteos Playwright no parseado');
  }
  if (readSingleMarker(markers, 'E2E_CLEANUP') !== 'OK') {
    throw new Error('E2E_CLEANUP no está OK');
  }

  const counts = {
    passed: readMarkerCount(markers, 'E2E_PLAYWRIGHT_PASSED'),
    failed: readMarkerCount(markers, 'E2E_PLAYWRIGHT_FAILED'),
    skipped: readMarkerCount(markers, 'E2E_PLAYWRIGHT_SKIPPED'),
    didNotRun: readMarkerCount(markers, 'E2E_PLAYWRIGHT_DID_NOT_RUN'),
    flaky: readMarkerCount(markers, 'E2E_PLAYWRIGHT_FLAKY'),
    quarantined: readMarkerCount(markers, 'E2E_PLAYWRIGHT_QUARANTINED'),
    skipReasonCount: readMarkerCount(markers, 'E2E_PLAYWRIGHT_SKIP_REASON_COUNT'),
    missingSkipReasons: readMarkerCount(markers, 'E2E_PLAYWRIGHT_MISSING_SKIP_REASONS'),
  };

  if (counts.failed !== 0) {
    throw new Error(`Tests fallidos: ${counts.failed}`);
  }
  if (counts.skipped !== counts.skipReasonCount) {
    throw new Error(
      `Omisiones con motivo: ${counts.skipReasonCount}; tests skipped: ${counts.skipped}`,
    );
  }
  if (counts.missingSkipReasons !== 0) {
    throw new Error(`Tests skipped sin motivo: ${counts.missingSkipReasons}`);
  }
  if (counts.quarantined !== 0) {
    throw new Error(`Tests en cuarentena: ${counts.quarantined}`);
  }
  if (counts.didNotRun !== 0) {
    throw new Error(`Tests sin ejecutar: ${counts.didNotRun}`);
  }
  if (counts.flaky !== 0) {
    throw new Error(`Tests flaky/retried: ${counts.flaky}`);
  }
  if (shardLabel !== null && readSingleMarker(markers, 'E2E_PLAYWRIGHT_SHARD') !== shardLabel) {
    throw new Error(`E2E_PLAYWRIGHT_SHARD no corresponde a la parte ${shardLabel}`);
  }
  const minimumPassed = shardLabel === null ? REQUIRED_OPERATIONAL_E2E_PASSED : 1;
  if (counts.passed < minimumPassed) {
    throw new Error(`Tests passed: ${counts.passed} (mínimo ${minimumPassed})`);
  }

  return counts;
}

function markerFixture(overrides = {}) {
  const counts = {
    passed: REQUIRED_OPERATIONAL_E2E_PASSED,
    failed: 0,
    skipped: 0,
    didNotRun: 0,
    flaky: 0,
    quarantined: 0,
    skipReasonCount: 0,
    missingSkipReasons: 0,
    ...overrides,
  };

  return [
    'E2E_SETUP=OK|fixture',
    'E2E_PLAYWRIGHT_EXIT=0',
    `E2E_PLAYWRIGHT_PASSED=${counts.passed}`,
    `E2E_PLAYWRIGHT_FAILED=${counts.failed}`,
    `E2E_PLAYWRIGHT_SKIPPED=${counts.skipped}`,
    `E2E_PLAYWRIGHT_DID_NOT_RUN=${counts.didNotRun}`,
    `E2E_PLAYWRIGHT_FLAKY=${counts.flaky}`,
    `E2E_PLAYWRIGHT_QUARANTINED=${counts.quarantined}`,
    `E2E_PLAYWRIGHT_SKIP_REASON_COUNT=${counts.skipReasonCount}`,
    `E2E_PLAYWRIGHT_MISSING_SKIP_REASONS=${counts.missingSkipReasons}`,
    'E2E_CLEANUP=OK',
  ].join('\n');
}

function expectMarkerGateFailure(logContents, caseName) {
  try {
    verifyOperationalMarkers(logContents);
  } catch {
    return;
  }
  throw new Error(`Caso ${caseName} debía fallar el gate`);
}

function validateOperationalMarkerLogic() {
  validateApiPortDerivation();

  const pass = verifyOperationalMarkers(markerFixture());
  if (pass.passed !== REQUIRED_OPERATIONAL_E2E_PASSED || pass.flaky !== 0) {
    throw new Error('Caso PASS no conservó passed=30 y flaky=0');
  }

  const reasonedSkip = verifyOperationalMarkers(markerFixture({ skipped: 1, skipReasonCount: 1 }));
  if (reasonedSkip.skipped !== reasonedSkip.skipReasonCount) {
    throw new Error('Caso de omisión razonada no conservó el conteo de motivos');
  }

  expectMarkerGateFailure(markerFixture({ passed: 29 }), 'passed=29');
  expectMarkerGateFailure(markerFixture({ flaky: 1 }), 'flaky=1');
  expectMarkerGateFailure(markerFixture({ skipped: 1 }), 'omisión sin motivo');
  expectMarkerGateFailure(
    markerFixture({ skipped: 1, skipReasonCount: 1, quarantined: 1 }),
    'cuarentena activa',
  );
  expectMarkerGateFailure(markerFixture({ skipped: 1 }), 'omisión sin motivo');
  expectMarkerGateFailure(
    markerFixture({ skipped: 1, skipReasonCount: 1, quarantined: 1 }),
    'cuarentena activa',
  );

  validateShardLogic();
}

function expectFailure(run, caseName) {
  try {
    run();
  } catch {
    return;
  }
  throw new Error(`Caso ${caseName} debía fallar`);
}

// Reparto por manifiesto (spec R4.1 §4.2.4): parte ausente, caso duplicado,
// caso faltante y omisión no declarada dejan el agregador en rojo.
function validateShardLogic() {
  for (const invalid of ['', '0', '3', '1/2', '01', '-1', '1 ']) {
    expectFailure(() => parseShardIndex(invalid, 2), `E2E_R41_SHARD ${JSON.stringify(invalid)}`);
  }
  if (parseShardIndex('2', 2) !== 2) {
    throw new Error('E2E_R41_SHARD=2 no se aceptó');
  }

  const shardOneMarkers = `${markerFixture({ passed: 1 })}\nE2E_PLAYWRIGHT_SHARD=1/2`;
  verifyOperationalMarkers(shardOneMarkers, { shardLabel: '1/2' });
  expectMarkerGateFailure(markerFixture({ passed: 1 }), 'passed=1 sin reparto');
  expectFailure(
    () => verifyOperationalMarkers(shardOneMarkers, { shardLabel: '2/2' }),
    'marcador de otra parte',
  );
  expectFailure(
    () =>
      verifyOperationalMarkers(`${markerFixture({ passed: 0 })}\nE2E_PLAYWRIGHT_SHARD=1/2`, {
        shardLabel: '1/2',
      }),
    'parte sin aprobadas',
  );

  const files = ['portal-a.spec.ts', 'portal-b.spec.ts', MOD13_SPEC_FILE];
  const manifest = {
    version: 1,
    shards: 2,
    baseline: {
      passed: 30,
      reason: 'fixture',
      skipped: [{ file: 'portal-b.spec.ts', title: 'b › omitida', reason: 'motivo' }],
    },
    files: [
      { file: files[0], shard: 1 },
      { file: files[1], shard: 2 },
      { file: files[2], shard: 2 },
    ],
  };
  const info = { manifest, ...validateManifest(manifest) };
  const passedTests = (file, count) =>
    Array.from({ length: count }, (_, index) => ({
      id: testId(file, ['caso', String(index)]),
      file,
      status: 'passed',
      skipReason: null,
      durationMs: 1,
    }));
  const shardOne = passedTests(files[0], 20);
  const shardTwo = [
    ...passedTests(files[1], 9),
    {
      id: testId(files[1], ['b', 'omitida']),
      file: files[1],
      status: 'skipped',
      skipReason: 'motivo',
      durationMs: 0,
    },
    ...passedTests(MOD13_SPEC_FILE, 1),
  ];
  const suite = [...shardOne, ...shardTwo].map((test) => test.id);
  const input = (shard, tests, overrides = {}) => ({
    source: `parte-${shard}`,
    text: `${markerFixture({ passed: 1 })}\nE2E_PLAYWRIGHT_SHARD=${shard}/2\nE2E_MOD13_SPEC_FOUND=${shard === 2}`,
    results: { shard, suite, tests, ...overrides },
  });
  const complete = [input(1, shardOne), input(2, shardTwo)];
  if (verifyGate(info, complete).passed !== 30) {
    throw new Error('Agregador completo no sumó 30 passed');
  }
  expectFailure(() => verifyGate(info, complete.slice(0, 1)), 'parte ausente');
  expectFailure(
    () => verifyGate(info, [input(1, [...shardOne, shardOne[0]]), complete[1]]),
    'caso duplicado',
  );
  expectFailure(
    () => verifyGate(info, [input(1, shardOne.slice(1)), complete[1]]),
    'caso faltante',
  );
  expectFailure(
    () =>
      verifyGate(info, [
        input(1, [...shardOne.slice(1), { ...shardOne[0], status: 'skipped', skipReason: 'x' }]),
        complete[1],
      ]),
    'omisión no declarada',
  );
}

function deriveApiPort(apiRoot) {
  let parsed;
  try {
    parsed = new URL(apiRoot);
  } catch {
    throw new Error(`API_BASE_URL inválida: ${apiRoot}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`API_BASE_URL debe usar http o https: ${apiRoot}`);
  }

  const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
  const numericPort = Number(port);
  if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65_535) {
    throw new Error(`API_BASE_URL contiene un puerto inválido: ${port}`);
  }

  return String(numericPort);
}

function validateApiPortDerivation() {
  const cases = [
    ['http://127.0.0.1:3005', '3005'],
    ['https://api.example.invalid', '443'],
  ];

  for (const [apiRoot, expectedPort] of cases) {
    if (deriveApiPort(apiRoot) !== expectedPort) {
      throw new Error(`Derivación de PORT incorrecta para ${apiRoot}.`);
    }
  }
}

const verifyMarkersArgumentIndex = process.argv.indexOf('--verify-playwright-markers');
if (verifyMarkersArgumentIndex !== -1) {
  const logPath = process.argv[verifyMarkersArgumentIndex + 1];
  if (!logPath) {
    console.error('Falta la ruta del log de marcadores E2E.');
    process.exit(1);
  }

  try {
    let shardLabel = null;
    if (process.env.E2E_R41_SHARD !== undefined) {
      const { shards } = loadManifest();
      shardLabel = `${parseShardIndex(process.env.E2E_R41_SHARD, shards)}/${shards}`;
    }
    const counts = verifyOperationalMarkers(readFileSync(logPath, 'utf8'), { shardLabel });
    console.log(
      `✅ Gates E2E R4.1 OK: passed=${counts.passed} failed=${counts.failed} skipped=${counts.skipped} did-not-run=${counts.didNotRun} flaky=${counts.flaky}`,
    );
    process.exit(0);
  } catch (error) {
    console.error(
      `::error title=E2E gate::${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

if (process.argv.includes('--validate-playwright-markers')) {
  try {
    validateOperationalMarkerLogic();
    console.log('✅ Parser E2E validado: 30/0/0/0/0 PASS; 29 y flaky>0 FAIL.');
    process.exit(0);
  } catch (error) {
    console.error(
      `❌ Validación del parser E2E falló: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

// Parte de la suite que corre este proceso (CI: matriz de execution-orders-e2e),
// según el manifiesto e2e/r41-shards.json. Se valida antes de levantar
// infraestructura: un manifiesto o un índice inválidos fallan cerrado. Con
// reparto, los resultados saneados por prueba van a E2E_R41_RESULTS_PATH.
let r41Shard = null;
if (process.env.E2E_R41_SHARD !== undefined) {
  try {
    const manifestInfo = loadManifest();
    const index = parseShardIndex(process.env.E2E_R41_SHARD, manifestInfo.shards);
    const resultsPath = process.env.E2E_R41_RESULTS_PATH?.trim();
    if (!resultsPath) {
      throw new Error('E2E_R41_RESULTS_PATH es obligatoria con E2E_R41_SHARD');
    }
    r41Shard = {
      index,
      label: `${index}/${manifestInfo.shards}`,
      manifestInfo,
      files: shardFiles(manifestInfo.manifest, index),
      resultsPath,
    };
  } catch (error) {
    console.error(`E2E_SETUP=FAILED|${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

// Filtro local de `pnpm prepush` (CI no lo usa): solo estos specs, `archivo` o
// `archivo:línea`, separados por comas. Excluye al reparto; todo lo demás es igual.
const onlySpecs = (process.env.E2E_ONLY_SPECS ?? '')
  .split(',')
  .map((spec) => spec.trim())
  .filter(Boolean);
if (onlySpecs.length > 0) {
  const invalid = onlySpecs.find((spec) => !/^[\w.-]+\.spec\.ts(?::\d+)?$/u.test(spec));
  if (invalid !== undefined || r41Shard) {
    console.error(
      `E2E_SETUP=FAILED|E2E_ONLY_SPECS ${r41Shard ? 'no se combina con E2E_R41_SHARD' : 'solo admite archivo.spec.ts[:línea]'}`,
    );
    process.exit(1);
  }
}

// CI construye la imagen del worker con caché de capas antes de este script y la
// pasa por etiqueta: compose la usa con --no-build (docker-compose.e2e.yml lee
// E2E_WORKER_IMAGE). Sin la variable, compose la construye como siempre.
const prebuiltWorkerImage = process.env.E2E_WORKER_PREBUILT_IMAGE;
if (prebuiltWorkerImage !== undefined) {
  if (!/^[a-z0-9][a-z0-9._/-]*:[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/u.test(prebuiltWorkerImage)) {
    console.error('E2E_SETUP=FAILED|E2E_WORKER_PREBUILT_IMAGE no es una etiqueta repo:tag válida');
    process.exit(1);
  }
  process.env.E2E_WORKER_IMAGE = prebuiltWorkerImage;
}

const suffix = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;

function loadWorkspaceEnv() {
  const loadEnvFile = process.loadEnvFile;

  if (!loadEnvFile) {
    return;
  }

  for (const file of ['.env.development.local', '.env.development', '.env']) {
    try {
      loadEnvFile(file);
    } catch {
      // El entorno del shell conserva prioridad y puede ser suficiente.
    }
  }
}

loadWorkspaceEnv();

function randomRuntimeValue(prefix) {
  return `${prefix}-${crypto.randomBytes(18).toString('hex')}`;
}

function setRuntimeDefault(name, value) {
  if (!process.env[name] || process.env[name].trim() === '') {
    process.env[name] = value;
  }
}

// El runner de CI no tiene .env local. Estos valores son referencias de
// laboratorio no persistentes; las contraseñas se generan en memoria y nunca
// se imprimen ni se escriben en archivos versionados.
setRuntimeDefault('DB_BOOTSTRAP_USER', 'iwana');
setRuntimeDefault('DB_NAME', 'dbiw');
setRuntimeDefault('DB_HOST', 'localhost');
setRuntimeDefault('DB_PORT', '5433');
setRuntimeDefault('DB_USER', 'iwana_app');
setRuntimeDefault('DB_APP_USER', 'iwana_app');
setRuntimeDefault('DB_PASSWORD', randomRuntimeValue('e2e-db-bootstrap'));
setRuntimeDefault('DB_APP_PASSWORD', randomRuntimeValue('e2e-db-app'));
setRuntimeDefault('DB_MIGRATOR_USER', 'iwana_migrator');
setRuntimeDefault('DB_MIGRATOR_PASSWORD', randomRuntimeValue('e2e-db-migrator'));
// R7 / ADR-108: la purga de tenants del worker conecta con su propio rol.
setRuntimeDefault('DB_PURGER_USER', 'iwana_purger');
setRuntimeDefault('DB_PURGER_PASSWORD', randomRuntimeValue('e2e-db-purger'));
setRuntimeDefault('REDIS_HOST', 'localhost');
// La infraestructura E2E usa una clave efímera propia, nunca la del entorno dev.
process.env.REDIS_PASSWORD = randomRuntimeValue('e2e-redis');
// API y worker comparten una firma exclusiva del entorno E2E para los eventos internos.
process.env.INTERNAL_QUEUE_SIGNING_KEY = crypto.randomBytes(32).toString('base64');
setRuntimeDefault('E2E_DB_PORT', '15433');
setRuntimeDefault('E2E_REDIS_PORT', '16380');
setRuntimeDefault('E2E_MINIO_API_PORT', '19002');
setRuntimeDefault('E2E_MINIO_CONSOLE_PORT', '19003');
setRuntimeDefault('E2E_TYPESENSE_PORT', '18108');
// R4.1 usa puertos y volúmenes propios para no tocar el entorno development.
process.env.DB_PORT = process.env.E2E_DB_PORT;
process.env.REDIS_PORT = process.env.E2E_REDIS_PORT;
setRuntimeDefault('REDIS_DB', '0');
setRuntimeDefault('MINIO_ROOT_USER', `e2e-minio-${suffix.slice(-8)}`);
setRuntimeDefault('MINIO_ROOT_PASSWORD', randomRuntimeValue('e2e-minio'));
setRuntimeDefault('S3_BUCKET', 'iwana-media');
setRuntimeDefault('S3_REGION', 'us-east-1');
setRuntimeDefault('S3_FORCE_PATH_STYLE', 'true');
setRuntimeDefault('TYPESENSE_API_KEY', randomRuntimeValue('e2e-typesense'));
setRuntimeDefault('PGBOUNCER_IMAGE', 'edoburu/pgbouncer:v1.24.1-p1');
// MinIO E2E usa los forks pgsty en Docker Hub, NO quay.io: quay.io devuelve
// 401 a pulls anónimos (verificado) y el arranque de dependencias E2E
// abortaba en CI con «pull access denied ... may require 'docker login'».
// pgsty conserva la API S3 y las variables MINIO_* del E2E.
// Se fija `tag@digest` —misma doctrina que `.env.production.example`—: el
// tag documenta qué versión es y el digest la hace inmutable y verificable.
// Al subir de versión hay que actualizar AMBOS; el digest se obtiene con
// `docker buildx imagetools inspect docker.io/pgsty/silo:<TAG>`.
setRuntimeDefault(
  'MINIO_IMAGE',
  'docker.io/pgsty/silo:RELEASE.2026-09-16T00-00-00Z@sha256:635197cb9f36d01bee221d34d1c7d7960f6a95c48b0b6c01d99cd13bdae51a46',
);
setRuntimeDefault(
  'MINIO_MC_IMAGE',
  'docker.io/pgsty/mc:RELEASE.2026-09-16T00-00-00Z@sha256:cfc83108c3abb371f8fb84d99c1fdc88f8c237e022409b0081fb7c0a3be634dd',
);
setRuntimeDefault('NGINX_IMAGE', 'nginx:1.31.2-alpine');
process.env.MINIO_API_PORT = process.env.E2E_MINIO_API_PORT;
process.env.MINIO_CONSOLE_PORT = process.env.E2E_MINIO_CONSOLE_PORT;
process.env.TYPESENSE_PORT = process.env.E2E_TYPESENSE_PORT;
process.env.S3_ENDPOINT = `http://127.0.0.1:${process.env.MINIO_API_PORT}`;
// API y worker deben usar exactamente la identidad efímera del MinIO levantado.
process.env.S3_ACCESS_KEY_ID = process.env.MINIO_ROOT_USER;
process.env.S3_SECRET_ACCESS_KEY = process.env.MINIO_ROOT_PASSWORD;
process.env.STORAGE_DRIVER = 'minio';

if (
  !process.env.JWT_PRIVATE_KEY ||
  process.env.JWT_PRIVATE_KEY.startsWith('CHANGE_ME_') ||
  !process.env.JWT_PUBLIC_KEY ||
  process.env.JWT_PUBLIC_KEY.startsWith('CHANGE_ME_')
) {
  const keyPair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  process.env.JWT_PRIVATE_KEY = keyPair.privateKey;
  process.env.JWT_PUBLIC_KEY = keyPair.publicKey;
}

// SEC-P1: la API (NODE_ENV≠test) exige PII_HASH_KEY en Joi fail-fast.
// CI debe inyectarla; este default cubre runners locales sin .env.
setRuntimeDefault('PII_HASH_KEY', crypto.randomBytes(32).toString('hex'));
setRuntimeDefault('MFA_ENCRYPTION_KEY', crypto.randomBytes(32).toString('hex'));
setRuntimeDefault('EXECUTION_ORDER_IDEMPOTENCY_SECRET', crypto.randomBytes(24).toString('hex'));
setRuntimeDefault('TASK_IDEMPOTENCY_SECRET', crypto.randomBytes(24).toString('hex'));

const API_ROOT = (process.env.API_BASE_URL ?? 'http://127.0.0.1:3000').replace(
  /\/api\/v1\/?$/u,
  '',
);
// API_BASE_URL es la autoridad del runner: el API host debe escuchar en el
// mismo puerto que usa el healthcheck y las requests E2E, incluso si el shell
// heredó otro PORT (p. ej. una instancia local en 3000).
const API_PORT = deriveApiPort(API_ROOT);
process.env.PORT = API_PORT;
const API_PREFIX = `${API_ROOT}/api/v1`;
const composeFiles = ['docker-compose.yml', 'docker-compose.e2e.yml'];
const e2eComposeProject = 'iwana-e2e-r41';
const composeBaseArgs = [
  'compose',
  '-p',
  e2eComposeProject,
  '--profile',
  'development',
  '--profile',
  'e2e',
  ...composeFiles.flatMap((file) => ['-f', file]),
];
const workerContainer = 'iwana_worker_e2e';

// R4.1 corre siempre contra una base efímera recién migrada: el único
// superusuario de plataforma que existe ahí es el que `PlatformBootstrapService`
// crea a partir de PLATFORM_SUPER_ADMIN_*. Las variables E2E_PLATFORM_* son la
// convención de los E2E web contra entornos compartidos, donde ya hay cuentas QA
// sembradas; tomarlas primero aquí devuelve 401 porque esa cuenta nunca se
// provisiona. Se leen como pareja para no mezclar identidades.
const platformEmail =
  process.env.PLATFORM_SUPER_ADMIN_EMAIL && process.env.PLATFORM_SUPER_ADMIN_PASSWORD
    ? process.env.PLATFORM_SUPER_ADMIN_EMAIL
    : process.env.E2E_PLATFORM_EMAIL;
// Mutable: tras el primer ingreso (passwordResetRequired) se rota a una clave
// efímera operativa antes de POST /tenants. El JWT de alcance password-change
// no puede crear empresas (403 del JwtAuthGuard).
let platformPassword =
  process.env.PLATFORM_SUPER_ADMIN_EMAIL && process.env.PLATFORM_SUPER_ADMIN_PASSWORD
    ? process.env.PLATFORM_SUPER_ADMIN_PASSWORD
    : process.env.E2E_PLATFORM_PASSWORD;
const tenantSlug = process.env.E2E_TENANT_SLUG ?? `e2e-r1-r41-${suffix}`;
const otherTenantSlug = process.env.E2E_OTHER_TENANT_SLUG ?? `e2e-tenant-b-${suffix}`;
const tenantAdminEmail = `e2e-admin-${suffix}@example.invalid`;
const otherTenantAdminEmail = `e2e-admin-b-${suffix}@example.invalid`;
const nocEmail = process.env.E2E_NOC_EMAIL ?? `noc@${tenantSlug}.invalid`;
const techEmail = process.env.E2E_TECH_EMAIL ?? `tech@${tenantSlug}.invalid`;
const coordinatorEmail = process.env.E2E_COORDINATOR_RO_EMAIL ?? `coord-ro@${tenantSlug}.invalid`;
const nocPassword = process.env.E2E_NOC_PASSWORD ?? `E2eNoc-${suffix}!`;
const techPassword = process.env.E2E_TECH_PASSWORD ?? `E2eTech-${suffix}!`;
// Segundo técnico (D-2 / bloque 9g): el BOLA del listado de OT exige dos
// usuarios TECHNICIAN distintos en el mismo tenant. Sin este fixture la suite
// aborta en 9g con «Configure E2E_TECH2_EMAIL…» y el bloque 9 no cierra.
const tech2Email = process.env.E2E_TECH2_EMAIL ?? `tech2@${tenantSlug}.invalid`;
const tech2Password = process.env.E2E_TECH2_PASSWORD ?? `E2eTech2-${suffix}!`;
const coordinatorPassword = process.env.E2E_COORDINATOR_RO_PASSWORD ?? `E2eCoord-${suffix}!`;
const auditorEmail = `auditor-${suffix}@example.invalid`;
const auditorPassword = `E2eAuditor-${suffix}!`;
const cleanupEnabled = process.env.E2E_CLEANUP !== 'false';
const postgresContainer = process.env.E2E_POSTGRES_CONTAINER ?? 'iwana_postgres_e2e';
// `pnpm db:migrate:all` termina en `db:apply-least-privilege`, y ese script hace
// `docker exec` sobre POSTGRES_CONTAINER, cuyo default es el contenedor de
// desarrollo. Sin esta asignación los GRANT de SEC-04 se aplicaban a la base dev
// mientras las migraciones corrían contra la base E2E: `iwana_app` se quedaba sin
// privilegios sobre las tablas creadas por `iwana_migrator` y el bootstrap de la
// API moría con 42501 antes de escuchar en el puerto.
process.env.POSTGRES_CONTAINER = postgresContainer;
const bootstrapUser = process.env.E2E_DB_BOOTSTRAP_USER ?? 'iwana';
const databaseName = process.env.E2E_DB_NAME ?? process.env.DB_NAME ?? 'dbiw';

const tenantSlugs = [tenantSlug, otherTenantSlug];

function assertSlug(slug) {
  if (!/^[a-z][a-z0-9-]{0,54}$/u.test(slug)) {
    throw new Error(`Slug E2E inválido: ${slug}`);
  }
}

tenantSlugs.forEach(assertSlug);
if (tenantSlugs.includes('tenant_iwana')) {
  throw new Error('[BLOQUEO] El provisioner no puede operar sobre tenant_iwana.');
}

if (!platformEmail || !platformPassword) {
  throw new Error('Faltan E2E_PLATFORM_* o PLATFORM_SUPER_ADMIN_* para el login de plataforma.');
}

async function readJson(response) {
  try {
    const body = await response.json();
    return body && typeof body === 'object' ? body : {};
  } catch {
    return {};
  }
}

function runCommand(label, command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: options.stdio ?? 'inherit',
    shell: process.platform === 'win32' && command !== process.execPath,
    encoding: options.encoding,
  });

  if (result.error) {
    throw new Error(`${label}: ${result.error.message}`);
  }

  if (result.status !== 0) {
    throw new Error(`${label}: terminó con código ${result.status ?? 1}.`);
  }

  return result;
}

function dockerCompose(args, options = {}) {
  return runCommand(
    options.label ?? `docker compose ${args.join(' ')}`,
    'docker',
    [...composeBaseArgs, ...args],
    options,
  );
}

function assertDockerAvailable() {
  const result = spawnSync('docker', ['info'], {
    cwd: process.cwd(),
    env: process.env,
    stdio: ['ignore', 'ignore', 'ignore'],
    shell: process.platform === 'win32',
  });

  if (result.error || result.status !== 0) {
    throw new Error(
      '[BLOQUEO] Docker no está disponible o el daemon no responde. No se ejecuta el E2E: ' +
        'R4.1 requiere MinIO y worker BullMQ reales.',
    );
  }
}

function assertApiPortFree() {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    socket.setTimeout(500);
    socket.once('connect', () => {
      socket.destroy();
      reject(
        new Error(
          `[BLOQUEO] El puerto ${API_ROOT.replace(/^.*:(\d+)$/u, '$1')} ya está en uso. ` +
            'R4.1 requiere arrancar la API E2E limpia. Detener el proceso que lo ocupa ' +
            '(p. ej. `pnpm dev` u otra instancia del API) y reintentar.',
        ),
      );
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(undefined);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(undefined);
    });
    try {
      const url = new URL(API_ROOT);
      socket.connect(Number(url.port) || 80, url.hostname);
    } catch (err) {
      socket.destroy();
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function provisionInfrastructure() {
  assertDockerAvailable();
  await assertApiPortFree();

  dockerCompose(['config', '--quiet'], {
    label: 'Validación de Compose E2E',
    stdio: 'ignore',
  });

  // Asegurar inicio limpio: volúmenes E2E persistentes de corridas anteriores
  // pueden contener credenciales MinIO obsoletos que causan AccessDenied en
  // putObject. Solo afecta volúmenes del proyecto E2E (-p iwana-e2e-r41).
  try {
    dockerCompose(['down', '-v', '--remove-orphans'], {
      label: 'Limpieza previa de infraestructura E2E',
      stdio: 'ignore',
    });
  } catch {
    // Best-effort: si no había infraestructura previa, se continúa.
  }

  dockerCompose(['up', '-d', '--wait', 'postgres', 'redis', 'minio', 'typesense'], {
    label: 'Arranque de dependencias E2E',
  });

  dockerCompose(['run', '--rm', 'minio-init'], {
    label: 'Bootstrap del bucket MinIO E2E',
  });

  // El worker se levanta después de migraciones en main(), para que su primer
  // ciclo BullMQ no compita con DDL tenant ni consuma jobs de provisioning a
  // medio aplicar.
}

function startWorker() {
  if (prebuiltWorkerImage !== undefined) {
    // Falla cerrado: sin la imagen local, --no-build intentaría descargarla.
    runCommand('Imagen precompilada del worker E2E', 'docker', [
      'image',
      'inspect',
      '--format',
      '{{.Id}}',
      prebuiltWorkerImage,
    ]);
  }
  const buildMode = prebuiltWorkerImage === undefined ? '--build' : '--no-build';
  dockerCompose(['up', '-d', buildMode, '--wait', 'worker-e2e'], {
    label: 'Arranque y healthcheck del worker BullMQ E2E',
  });
  dockerCompose(['ps', 'worker-e2e'], {
    label: 'Estado del worker BullMQ E2E',
  });
}

// Los logs del worker se vuelcan antes de borrar el contenedor para que el CI
// pueda adjuntarlos al fallar. Best-effort: nunca altera el resultado del E2E.
function saveWorkerLog() {
  const target = process.env.E2E_WORKER_LOG?.trim();
  if (!target) return;
  try {
    const logs = spawnSync('docker', ['logs', workerContainer], {
      cwd: process.cwd(),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    writeFileSync(target, `${logs.stdout ?? ''}${logs.stderr ?? ''}`);
  } catch {
    // Diagnóstico opcional.
  }
}

function stopWorker() {
  saveWorkerLog();
  try {
    dockerCompose(['rm', '--force', '--stop', 'worker-e2e'], {
      label: 'Limpieza del worker BullMQ E2E',
      stdio: 'ignore',
    });
  } catch {
    // El estado de la prueba no se oculta si el contenedor ya terminó.
  }
}

function stopInfrastructure() {
  try {
    dockerCompose(['down', '--remove-orphans'], {
      label: 'Limpieza de infraestructura E2E',
      stdio: 'ignore',
    });
  } catch {
    // No convertir una limpieza best-effort en una segunda causa del fallo.
  }
}

function diagnoseSupervisionFixture(tenantSlugValue, coordinatorId, siteId) {
  const schemaName = `tenant_${tenantSlugValue.replaceAll('-', '_')}`;
  const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
  const sql = `
    SELECT json_build_object(
      'userRole', (SELECT role::text FROM "${schemaName}".users WHERE id = ${quote(coordinatorId)}),
      'userStatus', (SELECT status::text FROM "${schemaName}".users WHERE id = ${quote(coordinatorId)}),
      'profilePermissionRows', (
        SELECT COUNT(*)
        FROM "${schemaName}".user_access_profiles uap
        JOIN "${schemaName}".access_profiles p ON p.id = uap.profile_id
        JOIN "${schemaName}".access_profile_permissions pp ON pp.profile_id = p.id
        WHERE uap.user_id = ${quote(coordinatorId)}
          AND uap.is_active = true
          AND p.is_active = true
          AND p.deleted_at IS NULL
          AND p.base_role_constraint = 'NOC'
          AND pp.permission_key = 'operations.execution_orders.supervise'
      ),
      'siteAssignmentRows', (
        SELECT COUNT(*) FROM "${schemaName}".organization_site_assignments
        WHERE site_id = ${quote(siteId)}
          AND user_id = ${quote(coordinatorId)}
          AND assignment_type = 'SUPERVISOR'
          AND is_active = true
      ),
      'siteResponsibilityRows', (
        SELECT COUNT(*) FROM "${schemaName}".organization_site_responsibilities
        WHERE site_id = ${quote(siteId)}
          AND user_id = ${quote(coordinatorId)}
          AND responsibility = 'FIELD_OPERATIONS'
          AND valid_to IS NULL
      )
    )::text;
  `;
  const result = spawnSync(
    'docker',
    ['exec', postgresContainer, 'psql', '-U', bootstrapUser, '-d', databaseName, '-At', '-c', sql],
    { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  if (result.status !== 0) {
    throw new Error('No se pudo diagnosticar el fixture de supervisión en PostgreSQL E2E.');
  }
  console.log(`E2E_SUPERVISION_DB=${String(result.stdout).trim()}`);
}

// El arranque de la API es el punto donde más veces se pierde el diagnóstico:
// `nest start --watch` mantiene vivo al padre aunque el proceso Nest hijo muera,
// así que un fallo de bootstrap se veía sólo como un timeout mudo. Guardamos la
// cola del log para adjuntarla al error.
// Con E2E_API_LOG se redirige el log completo de la API a un archivo. La
// redirección es por descriptor, no por stream de Node, y eso es deliberado:
// `runPlaywright` usa `spawnSync`, que bloquea el event loop durante toda la
// suite, así que un `stdout.on('data')` no emite nada mientras corren los tests
// — justo la ventana donde hay que diagnosticar un 500. Escribiendo por fd lo
// vuelca el sistema operativo. El archivo no se versiona y solo se abre si se
// pide.
const API_LOG_TAIL_LIMIT = 8_000;
const apiLogFile = process.env.E2E_API_LOG?.trim();
let apiLogFd = null;
let apiLogTail = '';
let apiProcess = null;

function appendApiLog(chunk) {
  apiLogTail = `${apiLogTail}${chunk}`.slice(-API_LOG_TAIL_LIMIT);
}

function openApiLogFd() {
  if (!apiLogFile) {
    return null;
  }

  try {
    apiLogFd = openSync(apiLogFile, 'a');
  } catch {
    // El diagnóstico es best-effort: no puede tumbar la corrida del E2E.
    apiLogFd = null;
  }

  return apiLogFd;
}

function apiLogDetail() {
  // En CI el archivo de la API queda fuera de la salida del aprovisionador.
  if (apiLogFile && process.env.CI === 'true') return '';

  let tail = apiLogTail.trim();

  if (apiLogFile) {
    try {
      tail = readFileSync(apiLogFile, 'utf8').slice(-API_LOG_TAIL_LIMIT).trim();
    } catch {
      // Se conserva la cola en memoria si el archivo no es legible.
    }
  }

  return tail ? `\n--- salida de la API E2E (cola) ---\n${tail}\n---` : '';
}

async function waitForApiHealth(apiProcess) {
  const deadline = Date.now() + 120_000;
  let lastFailure = 'sin respuesta';

  while (Date.now() < deadline) {
    if (apiProcess && apiProcess.exitCode !== null) {
      throw new Error(
        `API E2E terminó antes del healthcheck (código ${apiProcess.exitCode}).${apiLogDetail()}`,
      );
    }

    try {
      const response = await fetch(`${API_PREFIX}/health`);
      if (response.ok) {
        console.log('E2E_API_HEALTH=OK');
        return;
      }
      lastFailure = `HTTP ${response.status}`;
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error);
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(
    `API E2E no alcanzó healthcheck en 120 segundos: ${lastFailure}${apiLogDetail()}`,
  );
}

async function startApi() {
  await assertApiPortFree();

  runCommand('Compilación de @iwana/api', 'pnpm', ['--filter', '@iwana/api', 'build']);
  const logFd = openApiLogFd();
  apiProcess = spawn(process.execPath, [join(process.cwd(), 'apps/api/dist/main.js')], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: process.env.NODE_ENV ?? 'development',
      PLATFORM_SUPER_ADMIN_EMAIL: platformEmail,
      PLATFORM_SUPER_ADMIN_PASSWORD: platformPassword,
      // Spec de límites de peticiones §5: Playwright corre desde una sola
      // IP; sin esta válvula los límites de ruta (login 30/min) devolverían
      // 429 en la preparación de las suites. Solo existe en este entorno
      // E2E (NODE_ENV=development aquí, nunca production).
      RATE_LIMIT_E2E_RELAXED: 'true',
      // ADR-110 D15 (S-1): el cliente de UISP bloquea redes internas. El E2E de
      // usuarios levanta un UISP falso en loopback; solo este entorno lo exime
      // (la API rechaza la variable con NODE_ENV=production).
      MIGRATION_UISP_ALLOWED_PRIVATE_HOSTS: '127.0.0.1',
    },
    stdio: logFd === null ? ['ignore', 'pipe', 'pipe'] : ['ignore', logFd, logFd],
    shell: false,
  });

  apiLogTail = '';

  if (logFd === null) {
    apiProcess.stdout?.setEncoding('utf8');
    apiProcess.stderr?.setEncoding('utf8');
    apiProcess.stdout?.on('data', appendApiLog);
    apiProcess.stderr?.on('data', appendApiLog);
  } else {
    console.log(`E2E_API_LOG=${apiLogFile}`);
  }

  await waitForApiHealth(apiProcess);
  return apiProcess;
}

function stopProcess(child) {
  if (!child?.pid) {
    return;
  }

  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    if (!child.killed) {
      child.kill('SIGKILL');
    }
    return;
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
}

/** Reintentos del cleanup de tenants ante cortes transitorios de conexión. */
const CLEANUP_ATTEMPTS = 3;
const CLEANUP_RETRY_DELAY_MS = 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path, options = {}, expectedStatuses = [200]) {
  const response = await fetch(`${API_PREFIX}${path}`, options);
  const body = await readJson(response);

  if (!expectedStatuses.includes(response.status)) {
    // No se incluye el body: puede contener PII o secretos temporales.
    throw new Error(`${options.method ?? 'GET'} ${path} respondió HTTP ${response.status}`);
  }

  return body;
}

function authHeaders(token, extra = {}) {
  return { Authorization: `Bearer ${token}`, ...extra };
}

function responseData(body) {
  return body.data && typeof body.data === 'object' ? body.data : body;
}

function jsonRequest(token, payload, extra = {}) {
  return {
    method: 'POST',
    headers: {
      ...authHeaders(token, { 'Content-Type': 'application/json', ...extra }),
    },
    body: JSON.stringify(payload),
  };
}

function idempotencyKey() {
  return `e2e-${suffix}-${crypto.randomUUID()}`;
}

async function loginPlatformWithPassword(password) {
  const data = await loginPlatform({ apiUrl: API_PREFIX, email: platformEmail, password });
  return {
    token: data.accessToken,
    passwordResetRequired: data.passwordResetRequired === true,
    mfaSetupRequired: data.mfaSetupRequired === true,
  };
}

/**
 * Completa el primer ingreso de plataforma: el token acotado a
 * scope=password-change solo alcanza POST /auth/change-password. Tras el
 * cambio, un segundo login entrega la sesión completa (SYSTEM_ADMIN) necesaria
 * para POST /tenants. Sin este paso el setup R4.1 falla con HTTP 403.
 */
async function completePlatformFirstAccess(scopedToken, currentPassword) {
  const nextPassword = `E2eOp1!${crypto.randomBytes(18).toString('hex')}`;
  await api(
    '/auth/change-password',
    jsonRequest(scopedToken, {
      currentPassword,
      newPassword: nextPassword,
    }),
    [200],
  );
  return nextPassword;
}

async function platformLogin() {
  // En CI el PlatformBootstrapService ya creó la cuenta (env): esperamos 409.
  // Se conserva el intento HTTP por entornos sin bootstrap por variables.
  await api(
    '/platform-users/bootstrap',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: platformEmail,
        password: platformPassword,
        confirmPassword: platformPassword,
      }),
    },
    [201, 409],
  );

  let session = await loginPlatformWithPassword(platformPassword);

  if (session.passwordResetRequired) {
    platformPassword = await completePlatformFirstAccess(session.token, platformPassword);
    session = await loginPlatformWithPassword(platformPassword);
    if (session.passwordResetRequired) {
      throw new Error(
        'El login de plataforma sigue exigiendo passwordResetRequired tras el cambio de contraseña.',
      );
    }
  }

  if (session.mfaSetupRequired) {
    // El secreto es efímero y solo viaja por entorno: nunca se imprime.
    process.env.E2E_PLATFORM_TOTP_SECRET = await enrollPlatformMfa(API_PREFIX, session.token);
    session = await loginPlatformWithPassword(platformPassword);
  }

  return session.token;
}

async function createTenant(token, slug, adminEmail) {
  const body = await api(
    '/tenants',
    jsonRequest(token, {
      name: `E2E ${slug}`,
      slug,
      contactEmail: adminEmail,
      adminEmail,
      settings: { timezone: 'America/Bogota', currency: 'COP', language: 'es-CO', country: 'CO' },
    }),
    [201],
  );

  if (!body.data || typeof body.data !== 'object') {
    throw new Error(`La creación del tenant ${slug} no devolvió data.`);
  }

  return body.data;
}

async function waitForActive(token, tenantId, slug) {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const body = await api(`/tenants/${tenantId}`, { headers: authHeaders(token) });
    const tenant = body.data && typeof body.data === 'object' ? body.data : {};
    const status = tenant.status;

    if (status === 'ACTIVE') {
      return;
    }

    if (status === 'PROVISIONING_FAILED') {
      throw new Error(`El provisioning del tenant ${slug} terminó en PROVISIONING_FAILED.`);
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(`El tenant ${slug} no alcanzó ACTIVE dentro de 90 segundos.`);
}

/**
 * Recupera al administrador principal (`admin-recovery`, ADR-120 ola 7) con el TOTP del operador
 * de plataforma y devuelve su contraseña temporal. El alias `regenerate-admin-credentials` ya exige
 * el mismo cuerpo, así que no se usa.
 */
async function regenerateAdminCredentials(token, tenantId) {
  const { temporaryPassword } = await recoverTenantAdmin({
    apiUrl: API_PREFIX,
    platformToken: token,
    tenantId,
  });

  if (typeof temporaryPassword !== 'string' || !temporaryPassword) {
    throw new Error('La emisión de credenciales temporales no devolvió password.');
  }

  return temporaryPassword;
}

/**
 * La recuperación deja al administrador con `mfaRequired=true` y sin MFA; el E2E entra con clave
 * sola. Inscribe un MFA efímero, quita la exigencia y lo desactiva (solo en tenants efímeros).
 */
async function clearTenantAdminMfa(email, password, slug) {
  await clearRecoveredAdminMfa({ apiUrl: API_PREFIX, slug, email, password });
}

async function tenantLogin(email, password, slug) {
  const body = await api(
    '/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': slug },
      body: JSON.stringify({ email, password }),
    },
    [200],
  );
  const data = body.data && typeof body.data === 'object' ? body.data : {};
  const token = data.accessToken;

  if (typeof token !== 'string' || !token) {
    throw new Error(`El login tenant de ${slug} no devolvió accessToken.`);
  }

  const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
  const userId = payload.sub;

  if (typeof userId !== 'string' || !userId) {
    throw new Error(`El JWT del tenant ${slug} no contiene sub.`);
  }

  return { token, userId, passwordResetRequired: payload.passwordResetRequired === true };
}

/** Completa el primer ingreso de una cuenta admin tenant creada por provisioning. */
async function completeTenantFirstAccess(scopedToken, currentPassword) {
  const nextPassword = `E2eTenant1!${crypto.randomBytes(18).toString('hex')}`;
  await api(
    '/auth/change-password',
    jsonRequest(scopedToken, {
      currentPassword,
      newPassword: nextPassword,
    }),
    [200],
  );
  return nextPassword;
}

async function createUser(token, payload) {
  const body = await api(
    '/users',
    jsonRequest(token, payload, { 'Idempotency-Key': idempotencyKey() }),
    [201],
  );

  if (!body.data || typeof body.data !== 'object') {
    throw new Error('La creación de un usuario E2E no devolvió data.');
  }

  return body.data;
}

async function activateUser(token, userId) {
  await api(
    `/users/${userId}`,
    {
      method: 'PATCH',
      headers: {
        ...authHeaders(token, { 'Content-Type': 'application/json' }),
        'Idempotency-Key': idempotencyKey(),
      },
      body: JSON.stringify({ status: 'ACTIVE' }),
    },
    [200],
  );
}

async function configureBusinessHours(token) {
  const weekdays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

  const businessHours = weekdays.map((weekday) => ({
    weekday,
    isOpen: true,
    opensAt: '00:00',
    closesAt: '23:59',
  }));

  // Edición simultánea (spec 2026-12-26 §15): se envía el horario cargado.
  const current = await api('/organization/business-hours/company', {
    headers: authHeaders(token),
  });

  await api(
    '/organization/business-hours/company',
    {
      method: 'PUT',
      headers: {
        ...authHeaders(token, { 'Content-Type': 'application/json' }),
      },
      body: JSON.stringify({ businessHours, expectedBusinessHours: current.data }),
    },
    [200, 201],
  );
}

async function provisionCoordinatorSupervisionProfile(token, coordinatorId) {
  const profileBody = await api(
    '/access-control/profiles',
    jsonRequest(token, {
      name: `E2E Supervisor ${suffix}`,
      description: 'Perfil efímero para validar supervisión de OT en E2E.',
      baseRoleConstraint: 'NOC',
      // Ambas claves exponen datos personales (RF-ACC-29): el contrato v1.1 exige finalidad (20 a 500).
      purpose: 'Perfil sintético de prueba E2E para supervisar y despachar órdenes de trabajo.',
      permissionKeys: ['operations.execution_orders.read', 'operations.execution_orders.supervise'],
    }),
    [200, 201],
  );
  const profile = responseData(profileBody);
  const profileId = profile.id;
  if (typeof profileId !== 'string') {
    throw new Error('El fixture operativo no obtuvo profileId de supervisión.');
  }

  await api(
    `/access-control/users/${coordinatorId}/profiles`,
    {
      method: 'PUT',
      headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ profileIds: [profileId] }),
    },
    [200, 201],
  );
}

async function provisionOperationalSite(token, supervisorUserId) {
  const siteBody = await api(
    '/organization/sites',
    jsonRequest(token, {
      name: `E2E Tech Base ${suffix}`,
      code: `E2E-OPS-${suffix.toUpperCase()}`,
      siteType: 'TECH_BASE',
      address: 'Direccion E2E de laboratorio',
      municipality: 'Bogota',
      department: 'Cundinamarca',
      country: 'CO',
      latitude: 4.6486259,
      longitude: -74.0651466,
      contactName: 'E2E Operations',
      contactPhone: '+57000000000',
      isPrimary: true,
      isActive: true,
      capabilities: ['TECH_DISPATCH'],
    }),
    [201],
  );
  const site = responseData(siteBody);
  const siteId = site.id;
  if (typeof siteId !== 'string') {
    throw new Error('El fixture operativo no obtuvo organizationSiteId.');
  }

  await api(
    `/organization/sites/${siteId}/assignments`,
    {
      method: 'PUT',
      headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        assignments: [{ userId: supervisorUserId, assignmentType: 'SUPERVISOR' }],
      }),
    },
    [200],
  );

  await api(
    `/organization/sites/${siteId}/responsibilities`,
    {
      method: 'PUT',
      headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        responsibilities: [{ userId: supervisorUserId, responsibility: 'FIELD_OPERATIONS' }],
      }),
    },
    [200],
  );

  const detailBody = await api(
    `/organization/sites/${siteId}`,
    { headers: authHeaders(token) },
    [200],
  );
  const detail = responseData(detailBody);
  const hasSupervisorAssignment =
    Array.isArray(detail.assignments) &&
    detail.assignments.some(
      (entry) =>
        entry.userId === supervisorUserId &&
        entry.assignmentType === 'SUPERVISOR' &&
        entry.isActive === true,
    );
  const hasFieldOperationsResponsibility =
    Array.isArray(detail.responsibilities) &&
    detail.responsibilities.some(
      (entry) =>
        entry.userId === supervisorUserId &&
        entry.responsibility === 'FIELD_OPERATIONS' &&
        entry.validTo === null,
    );
  if (!hasSupervisorAssignment || !hasFieldOperationsResponsibility) {
    throw new Error('El fixture operativo no pudo verificar el alcance de supervisión de la sede.');
  }

  const permissionsBody = await api(
    `/access-control/users/${supervisorUserId}/effective-permissions`,
    { headers: authHeaders(token) },
    [200],
  );
  const permissionsData = responseData(permissionsBody);
  const permissionValues = Array.isArray(permissionsData)
    ? permissionsData
    : (permissionsData.effectivePermissions ??
      permissionsData.permissions ??
      permissionsData.data ??
      []);
  const hasSupervisePermission =
    Array.isArray(permissionValues) &&
    permissionValues.some(
      (entry) =>
        (typeof entry === 'string' ? entry : (entry?.permissionKey ?? entry?.key)) ===
        'operations.execution_orders.supervise',
    );
  const hasProfileSupervisePermission =
    Array.isArray(permissionsData.profileSources) &&
    permissionsData.profileSources.some(
      (source) =>
        Array.isArray(source.permissions) &&
        source.permissions.includes('operations.execution_orders.supervise'),
    );
  console.log(
    `E2E_SUPERVISION_FIXTURE=role:${permissionsData.role}|sources:${Array.isArray(permissionsData.profileSources) ? permissionsData.profileSources.length : 0}|profilePermission:${hasProfileSupervisePermission}|assignment:${hasSupervisorAssignment}|responsibility:${hasFieldOperationsResponsibility}|permission:${hasSupervisePermission}`,
  );

  console.log(`E2E_OPERATIONAL_SITE=${siteId}`);
  return siteId;
}

async function assignProfiles(token, userRoles) {
  const profilesBody = await api(
    '/access-control/profiles',
    { headers: authHeaders(token) },
    [200],
  );

  const profiles = responseData(profilesBody);
  const profileByName = new Map();

  for (const profile of profiles) {
    if (profile && typeof profile === 'object' && profile.name) {
      profileByName.set(profile.name, profile.id);
    }
  }

  // Canon MOD00_ACCESS_V2 (migración 119 + ensureSystemRoleTemplatesSeeded):
  // los nombres V1 ('Monitoreo operativo', …) son legacy desactivados.
  const profileNameByRole = {
    ADMIN: 'Administrador general',
    NOC: 'Acceso estándar NOC',
    TECHNICIAN: 'Acceso estándar Técnico',
    SUPPORT: 'Acceso estándar Soporte',
    CONTRACTOR: 'Acceso estándar Contratista',
    AUDITOR: 'Acceso estándar Auditoría',
  };

  for (const { userId, role } of userRoles) {
    const profileName = profileNameByRole[role];
    if (!profileName) {
      throw new Error(`No se encontró nombre de perfil para el rol '${role}'.`);
    }

    const profileId = profileByName.get(profileName);
    if (typeof profileId !== 'string') {
      throw new Error(`No se encontró el perfil '${profileName}' en el tenant.`);
    }

    await api(
      `/access-control/users/${userId}/profiles`,
      {
        method: 'PUT',
        headers: {
          ...authHeaders(token, { 'Content-Type': 'application/json' }),
        },
        body: JSON.stringify({ profileIds: [profileId] }),
      },
      [200, 201],
    );
  }
}

async function verifyNocNetworkPermissions(token, userId) {
  const body = await api(
    `/access-control/users/${userId}/effective-permissions`,
    { headers: authHeaders(token) },
    [200],
  );
  const permissionsData = responseData(body);
  const permissionValues = Array.isArray(permissionsData)
    ? permissionsData
    : (permissionsData.effectivePermissions ??
      permissionsData.permissions ??
      permissionsData.data ??
      []);
  const effectivePermissions = new Set(
    Array.isArray(permissionValues)
      ? permissionValues.map((entry) =>
          typeof entry === 'string' ? entry : (entry?.permissionKey ?? entry?.key),
        )
      : [],
  );
  const requiredPermissions = [
    'network.catalog.read',
    'network.catalog.manage',
    'network.provisioning.read',
    'network.provisioning.execute',
    'network.provisioning.certify',
    'network.provisioning.regularize',
  ];
  const missingPermissions = requiredPermissions.filter((key) => !effectivePermissions.has(key));
  if (missingPermissions.length > 0) {
    throw new Error(
      `El perfil NOC estándar no concede permisos MOD13 requeridos (${missingPermissions.join(', ')}).`,
    );
  }
  console.log(`E2E_NETWORK_PERMISSIONS=OK|count=${requiredPermissions.length}`);
}

async function provisionInventoryFixture(token, technicianId) {
  // La instalación sembrada exige equipos `CPE` y publicar una plantilla no deja cambiarlo.
  const inventoryCategoryCode = 'CPE';
  const categoriesBody = await api('/inventory/categories?limit=100', {
    headers: authHeaders(token),
  });
  const categoryId = (categoriesBody.data ?? categoriesBody).find(
    (category) => category.code === inventoryCategoryCode,
  )?.id;

  if (typeof categoryId !== 'string') {
    throw new Error('El fixture de inventario no encontró la categoría CPE.');
  }

  await api(
    '/inventory/categories',
    jsonRequest(token, {
      code: `E2E-WRONG-${suffix}`,
      codePrefix: 'E2',
      name: `E2E categoría alterna ${suffix}`,
    }),
    [200, 201],
  );

  const itemBody = await api(
    '/inventory/items',
    jsonRequest(token, {
      sku: 'ONT-HG8245',
      name: 'E2E ONT',
      brand: 'E2E',
      model: 'HG8245',
      categoryId,
      category: 'CPE',
      trackingMode: 'CONSUMABLE',
      unitOfMeasure: 'UNIT',
      baseCost: 1,
      minimumStock: 0,
      purchasable: true,
      inventoryControlled: true,
    }),
    [200, 201],
  );
  const item = responseData(itemBody);
  const itemId = item.id;

  if (typeof itemId !== 'string') {
    throw new Error('El fixture de inventario no obtuvo itemId.');
  }

  const serializedCpeBody = await api(
    '/inventory/items',
    jsonRequest(token, {
      name: 'CPE serializado sintético MOD13 V1',
      brand: 'E2E',
      model: 'MOD13-CI',
      categoryId,
      category: 'CPE',
      itemKind: 'SERIALIZED',
      trackingMode: 'SERIALIZED',
      unitOfMeasure: 'UNIT',
      baseCost: 1,
      minimumStock: 0,
      purchasable: true,
      inventoryControlled: true,
    }),
    [200, 201],
  );
  const serializedCpe = responseData(serializedCpeBody);
  if (typeof serializedCpe.id !== 'string') {
    throw new Error('El fixture de inventario no obtuvo el item serializado MOD13.');
  }

  await api(
    '/purchasing/suppliers',
    jsonRequest(token, {
      partyType: 'ORGANIZATION',
      documentType: 'NIT',
      documentNumber: '900123456',
      displayName: `Proveedor E2E MOD13 ${suffix}`,
      legalName: `Proveedor E2E MOD13 ${suffix} S.A.S.`,
      paymentTermsDays: 0,
      currency: 'COP',
    }),
    [200, 201],
  );

  const locationBody = await api(
    '/inventory/locations',
    jsonRequest(token, {
      code: 'MOV-001',
      name: 'E2E mobile technician',
      type: 'MOBILE_TECHNICIAN',
      responsibleRefId: technicianId,
    }),
    [200, 201],
  );
  const location = responseData(locationBody);
  const locationId = location.id;

  if (typeof locationId !== 'string') {
    throw new Error('El fixture de inventario no obtuvo locationId.');
  }

  await api(
    '/inventory/locations',
    jsonRequest(token, {
      code: `E2E-MAIN-${suffix}`,
      name: `E2E bodega principal ${suffix}`,
      type: 'MAIN_WAREHOUSE',
    }),
    [200, 201],
  );

  await api(
    '/inventory/adjustments',
    jsonRequest(token, {
      itemId,
      locationId,
      quantityDelta: 100,
      reason: 'INITIAL_LOAD',
      notes: 'E2E ephemeral fixture',
      idempotencyKey: idempotencyKey(),
    }),
    [200, 201],
  );
  console.log('E2E_MOD13_INVENTORY_FIXTURES=OK');
  return inventoryCategoryCode;
}

async function provisionExecutionTemplate(
  token,
  { idempotencyKey, templateKey, workType, requirements },
) {
  const templatePayload = {
    key: templateKey,
    label: `E2E ${templateKey} - Cierre mínimo`,
    workType,
    requirements: [],
  };

  // 1. Crear plantilla (idempotente vía key única; ON CONFLICT DO NOTHING en DB)
  let templateId;
  try {
    const created = await api(
      '/tasks/execution-order-templates',
      {
        method: 'POST',
        headers: {
          ...authHeaders(token, { 'Content-Type': 'application/json' }),
          'Idempotency-Key': `${idempotencyKey}-template`,
        },
        body: JSON.stringify(templatePayload),
      },
      [200, 201, 409],
    );
    templateId = created.id || (created.data && created.data.id);
    if (templateId) {
      console.log(`E2E_TEMPLATE_CREATED=${templateId}`);
    }
  } catch {
    // Posible conflicto: la plantilla ya existe. Buscarla.
  }

  if (!templateId) {
    // Intentar listar con workType filter
    try {
      const templates = await api(
        `/tasks/execution-order-templates?workType=${encodeURIComponent(workType)}`,
        { headers: authHeaders(token) },
        [200],
      );
      const existing = (templates.data || []).find((t) => t.key === templateKey);
      if (existing) {
        templateId = existing.id;
        console.log(`E2E_TEMPLATE_FOUND=${templateId}`);
      }
    } catch {
      // Seguir sin templateId
    }
  }

  if (!templateId) {
    throw new Error(
      'No se pudo crear ni encontrar la plantilla E2E. Verifique permisos del admin.',
    );
  }

  // 2. Crear versión (idempotente vía key+version)
  const versionPayload = {
    label: `E2E ${templateKey} v1`,
    requirements,
  };

  let versionId;
  try {
    const createdVersion = await api(
      `/tasks/execution-order-templates/${templateId}/versions`,
      {
        method: 'POST',
        headers: {
          ...authHeaders(token, { 'Content-Type': 'application/json' }),
          'Idempotency-Key': `${idempotencyKey}-version`,
        },
        body: JSON.stringify(versionPayload),
      },
      [200, 201],
    );
    versionId = createdVersion.id || (createdVersion.data && createdVersion.data.id);
    console.log(`E2E_VERSION_CREATED=${versionId}`);
  } catch {
    // Posible conflicto: obtener la versión existente
    try {
      const versions = await api(
        `/tasks/execution-order-templates/${templateId}/versions`,
        { headers: authHeaders(token) },
        [200],
      );
      const existingVersion = (versions.data || []).find((v) => v.version === 1);
      if (existingVersion) {
        versionId = existingVersion.id;
        console.log(`E2E_VERSION_REUSED=${versionId}`);
      }
    } catch (err) {
      throw new Error(`No se pudo crear ni encontrar la versión E2E: ${err.message}`);
    }
  }

  if (!versionId) {
    throw new Error('No se obtuvo versionId para la plantilla E2E.');
  }

  // 3. Publicar versión (idempotente)
  const published = await api(
    `/tasks/execution-order-templates/versions/${versionId}/publish`,
    {
      method: 'POST',
      headers: authHeaders(token, { 'Content-Type': 'application/json' }),
    },
    [200],
  );
  console.log(`E2E_VERSION_PUBLISHED=${published.id || versionId}`);

  return templateId;
}

// El reporter de marcadores publica conteos agregados y, por cada test
// fallido, su spec, línea y título: texto fijo del código, sin errores, stdout,
// traces ni screenshots. No escribe JSON ni artefactos por test.
// El reporter temporal vive fuera del repo: importa la redacción por URL absoluta.
const redactSecretsModuleUrl = new URL('./lib/redact-secrets.mjs', import.meta.url).href;

function createPlaywrightMarkerReporter() {
  const reporterDirectory = mkdtempSync(join(tmpdir(), 'iwana-e2e-marker-reporter-'));
  const reporterPath = join(reporterDirectory, 'reporter.mjs');
  const source = String.raw`
import { relative, sep } from 'node:path';
import { redactSecrets } from ${JSON.stringify(redactSecretsModuleUrl)};

const MAX_FAILED_TEST_MARKERS = 50;
const MAX_FAILED_TEST_LENGTH = 300;
const MAX_SLOW_TEST_MARKERS = 15;

function describeFailedTest(test) {
  const file = test.location && test.location.file
    ? relative(process.cwd(), test.location.file).split(sep).join('/')
    : 'spec-desconocido';
  const line = test.location && Number.isInteger(test.location.line) ? test.location.line : 0;
  const titles = [];
  let suite = test.parent;
  while (suite && suite.type === 'describe') {
    titles.unshift(suite.title);
    suite = suite.parent;
  }
  titles.push(test.title);
  const text = (file + ':' + line + ' › ' + titles.join(' › '))
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .trim();
  return text.length > MAX_FAILED_TEST_LENGTH
    ? text.slice(0, MAX_FAILED_TEST_LENGTH - 1) + '…'
    : text;
}

// Primer error del test, saneado: sin ANSI, sin saltos, sin tokens ni
// credenciales y truncado. Sin esto el CI solo dice qué test cayó, no por qué.
function describeFailedError(test, result) {
  const location = test.location && test.location.file
    ? relative(process.cwd(), test.location.file).split(sep).join('/') + ':' +
      (Number.isInteger(test.location.line) ? test.location.line : 0)
    : 'spec-desconocido:0';
  const error = (result.errors && result.errors[0]) || result.error || {};
  const raw = String(error.message ?? error.value ?? 'sin mensaje');
  const cleaned = raw
    .replace(/\u001b\[[0-9;]*[A-Za-z]/gu, '')
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ');
  // Misma redacción que los resúmenes de R4.1 (scripts/lib/redact-secrets.mjs).
  const text = redactSecrets(cleaned)
    .replace(/\s+/gu, ' ')
    .trim();
  const full = location + ' › ' + text;
  return full.length > MAX_FAILED_TEST_LENGTH
    ? full.slice(0, MAX_FAILED_TEST_LENGTH - 1) + '…'
    : full;
}

class OperationalMarkerReporter {
  constructor() {
    this.totalTests = 0;
    this.resultsByTest = new Map();
    this.retriedTests = new Set();
  }

  onBegin(_config, suite) {
    this.totalTests = suite.allTests().length;
  }

  onTestEnd(test, result) {
    const testKey = typeof test.id === 'string'
      ? test.id
      : 'title:' + test.titlePath().join('\\u001f');
    this.resultsByTest.set(testKey, { test, result, annotations: test.annotations ?? [] });
    if (Number.isInteger(result.retry) && result.retry > 0) {
      this.retriedTests.add(testKey);
    }
  }

  onEnd(runResult) {
    let passed = 0;
    let failed = 0;
    let skipped = 0;
    let skipReasonCount = 0;
    let missingSkipReasons = 0;
    const failedTests = [];
    const failedErrors = [];
    const fileMs = new Map();
    const testMs = [];

    for (const { test, result, annotations } of this.resultsByTest.values()) {
      const duration = Number(result.duration) || 0;
      const fileKey = describeFailedTest(test).split(':')[0];
      fileMs.set(fileKey, (fileMs.get(fileKey) ?? 0) + duration);
      testMs.push([duration, describeFailedTest(test)]);
      if (result.status === 'passed') {
        passed += 1;
      } else if (result.status === 'skipped') {
        skipped += 1;
        const hasQuarantineReason = annotations.some(
          (annotation) =>
            annotation.type === 'fixme' &&
            /^QUARANTINE:\s*[A-Z0-9][A-Z0-9_-]*$/u.test(annotation.description ?? ''),
        );
        const hasSkipReason = annotations.some(
          (annotation) =>
            annotation.type === 'skip' &&
            typeof annotation.description === 'string' &&
            annotation.description.trim().length > 0,
        );
        if (hasQuarantineReason || hasSkipReason) skipReasonCount += 1;
        else missingSkipReasons += 1;
      } else {
        // timedOut/interrupted también son fallos del gate, no falsos verdes.
        failed += 1;
        failedTests.push(describeFailedTest(test) + ' [' + result.status + ']');
        failedErrors.push(describeFailedError(test, result));
      }
    }

    const didNotRun = Math.max(0, this.totalTests - this.resultsByTest.size);
    process.stdout.write('E2E_PLAYWRIGHT_PASSED=' + passed + '\n');
    process.stdout.write('E2E_PLAYWRIGHT_FAILED=' + failed + '\n');
    process.stdout.write('E2E_PLAYWRIGHT_SKIPPED=' + skipped + '\n');
    process.stdout.write('E2E_PLAYWRIGHT_DID_NOT_RUN=' + didNotRun + '\n');
    process.stdout.write('E2E_PLAYWRIGHT_FLAKY=' + this.retriedTests.size + '\n');
    process.stdout.write('E2E_PLAYWRIGHT_SKIP_REASON_COUNT=' + skipReasonCount + '\n');
    process.stdout.write('E2E_PLAYWRIGHT_MISSING_SKIP_REASONS=' + missingSkipReasons + '\n');
    // timedout = --global-timeout agotado; la parte falla por did-not-run/interrupted.
    process.stdout.write('E2E_PLAYWRIGHT_RUN_STATUS=' + (runResult && runResult.status) + '\n');
    for (const [file, ms] of [...fileMs].sort((a, b) => b[1] - a[1])) {
      process.stdout.write('E2E_PLAYWRIGHT_FILE_MS=' + ms + '|' + file + '\n');
    }
    for (const [ms, title] of testMs.sort((a, b) => b[0] - a[0]).slice(0, MAX_SLOW_TEST_MARKERS)) {
      process.stdout.write('E2E_PLAYWRIGHT_SLOW_TEST_MS=' + ms + '|' + title + '\n');
    }
    for (const failedTest of failedTests.sort().slice(0, MAX_FAILED_TEST_MARKERS)) {
      process.stdout.write('E2E_PLAYWRIGHT_FAILED_TEST=' + failedTest + '\n');
    }
    for (const failedError of failedErrors.sort().slice(0, MAX_FAILED_TEST_MARKERS)) {
      process.stdout.write('E2E_PLAYWRIGHT_FAILED_ERROR=' + failedError + '\n');
    }
    if (failedTests.length > MAX_FAILED_TEST_MARKERS) {
      process.stdout.write(
        'E2E_PLAYWRIGHT_FAILED_TEST_OMITTED=' + (failedTests.length - MAX_FAILED_TEST_MARKERS) + '\n',
      );
    }
  }
}

export default OperationalMarkerReporter;
`;

  writeFileSync(reporterPath, source, { encoding: 'utf8', mode: 0o600 });
  return { reporterDirectory, reporterPath };
}

function createPortalSuiteEnvironment(env, reporterPath, reportPath, quarantineCount) {
  const inheritedNames = new Set([
    'PATH',
    'PATHEXT',
    'SYSTEMROOT',
    'WINDIR',
    'TEMP',
    'TMP',
    'LOCALAPPDATA',
    'APPDATA',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'COMSPEC',
    'HOME',
    'OS',
    'PLAYWRIGHT_BROWSERS_PATH',
  ]);
  const childEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (inheritedNames.has(name.toUpperCase())) childEnv[name] = value;
  }

  return {
    ...childEnv,
    CI: 'true',
    NODE_ENV: 'development',
    NEXT_TELEMETRY_DISABLED: '1',
    API_BASE_URL: API_ROOT,
    PORTAL_BASE_URL: 'http://127.0.0.1:3002',
    // El build del portal deriva `img-src`/`media-src` de la CSP de este origen, y la E2E de
    // adjuntos (MOD09) firma sus enlaces con él: sin la variable, la miniatura no carga.
    S3_ENDPOINT: process.env.S3_ENDPOINT,
    E2E_MARKER_REPORTER_PATH: reporterPath,
    E2E_QUARANTINE_COUNT: String(quarantineCount),
    PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath,
    E2E_MOD13_TENANT_SLUG: env.E2E_TENANT_SLUG,
    E2E_MOD13_TENANT_ADMIN_EMAIL: env.E2E_TENANT_ADMIN_EMAIL,
    E2E_MOD13_TENANT_ADMIN_PASSWORD: env.E2E_TENANT_ADMIN_PASSWORD,
    E2E_MOD13_NOC_EMAIL: env.E2E_NOC_EMAIL,
    E2E_MOD13_NOC_PASSWORD: env.E2E_NOC_PASSWORD,
    E2E_MOD13_TECH_EMAIL: env.E2E_TECH_EMAIL,
    E2E_MOD13_TECH_PASSWORD: env.E2E_TECH_PASSWORD,
    E2E_MOD13_COORDINATOR_EMAIL: env.E2E_COORDINATOR_RO_EMAIL,
    E2E_MOD13_COORDINATOR_PASSWORD: env.E2E_COORDINATOR_RO_PASSWORD,
    E2E_OPERATIONAL_SITE_ID: env.E2E_OPERATIONAL_SITE_ID,
    // Cierre de venta (fases 1 y 2): sin estas variables las dos specs vivas se saltaban
    // siempre. El despacho de su OT lo hace E2E_MOD13_COORDINATOR_*, como en MOD13.
    E2E_TENANT_SLUG: env.E2E_TENANT_SLUG,
    E2E_MOD13_SITE_ID: env.E2E_OPERATIONAL_SITE_ID,
    E2E_TENANT_ADMIN_EMAIL: env.E2E_TENANT_ADMIN_EMAIL,
    E2E_TENANT_ADMIN_PASSWORD: env.E2E_TENANT_ADMIN_PASSWORD,
    E2E_NOC_EMAIL: env.E2E_NOC_EMAIL,
    E2E_NOC_PASSWORD: env.E2E_NOC_PASSWORD,
    E2E_TECH_EMAIL: env.E2E_TECH_EMAIL,
    E2E_TECH_PASSWORD: env.E2E_TECH_PASSWORD,
    // Specs live de MOD05 (privacidad, deuda fiscal y CRM): sin estas variables
    // se omitían en CI. Todas son efímeras de esta corrida; la base es la E2E.
    E2E_PRIVACY_1B_TENANT_SLUG: env.E2E_PRIVACY_1B_TENANT_SLUG,
    E2E_PRIVACY_ADMIN_EMAIL: env.E2E_PRIVACY_ADMIN_EMAIL,
    E2E_PRIVACY_ADMIN_PASSWORD: env.E2E_PRIVACY_ADMIN_PASSWORD,
    E2E_PLATFORM_EMAIL: env.E2E_PLATFORM_EMAIL,
    E2E_PLATFORM_PASSWORD: env.E2E_PLATFORM_PASSWORD,
    E2E_PLATFORM_TOTP_SECRET: env.E2E_PLATFORM_TOTP_SECRET,
    E2E_POSTGRES_CONTAINER: postgresContainer,
    E2E_DB_BOOTSTRAP_USER: bootstrapUser,
    E2E_DB_NAME: databaseName,
    DB_HOST: env.DB_HOST,
    DB_PORT: env.DB_PORT,
    DB_NAME: env.DB_NAME,
    DB_USER: env.DB_USER,
    DB_PASSWORD: env.DB_PASSWORD,
  };
}

// Listado de las specs del manifiesto R4.1 (las de API real, ADR-122). `--list` no arranca el webServer ni el navegador:
// solo carga los specs. Usa el mismo entorno que la corrida para que las pruebas
// declaradas según variables coincidan.
function listPortalSuite(command, suiteEnvironment, listPath) {
  // Sin el reporter de marcadores: el listado no debe publicar E2E_PLAYWRIGHT_*.
  const listEnvironment = { ...suiteEnvironment, PLAYWRIGHT_JSON_OUTPUT_NAME: listPath };
  delete listEnvironment.E2E_MARKER_REPORTER_PATH;
  const manifestFiles = playwrightFileFilters([...r41Shard.manifestInfo.shardByFile.keys()]);
  const args = ['test:e2e:portal', '--list', '--reporter=json', ...manifestFiles];
  const listing = spawnSync(command, args, {
    cwd: process.cwd(),
    env: listEnvironment,
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe'],
    shell: process.platform === 'win32',
    maxBuffer: 20 * 1024 * 1024,
  });
  if (listing.error || listing.status !== 0) {
    throw new Error('playwright test --list terminó con error');
  }
  return collectReportTests(JSON.parse(readFileSync(listPath, 'utf8')));
}

// JSON saneado de la parte (spec R4.1 §4.3): id (archivo › títulos), archivo,
// estado, motivo de omisión y duración. Nunca errores, salida, trazas ni tokens.
function writeShardResults(listedTests, executedTests, playwrightMs) {
  mkdirSync(dirname(r41Shard.resultsPath), { recursive: true });
  writeFileSync(
    r41Shard.resultsPath,
    `${JSON.stringify(
      {
        version: 1,
        shard: r41Shard.index,
        shards: r41Shard.manifestInfo.shards,
        playwrightMs,
        suite: listedTests.map((test) => test.id),
        tests: executedTests,
      },
      null,
      2,
    )}\n`,
    { encoding: 'utf8', mode: 0o644 },
  );
}

// Con E2E_FAILURE_ARTIFACTS_DIR, un fallo conserva capturas y error-context.md
// del --output (que vive en un tmp efímero). Trazas (.zip) y video (.webm) se
// omiten: llevan tokens, contraseñas o el formulario de credenciales.
function saveFailureArtifacts(outputPath, result) {
  const target = process.env.E2E_FAILURE_ARTIFACTS_DIR?.trim();
  if (!target || !result || (!result.error && result.status === 0)) return;
  try {
    cpSync(outputPath, target, {
      recursive: true,
      filter: (source) => !/\.(zip|webm)$/iu.test(source),
    });
  } catch {
    // Diagnóstico opcional.
  }
}

function runPlaywright(env, quarantineCount) {
  const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
  const startedAt = Date.now();
  // El config activa el reporter temporal mediante una variable de entorno.
  // Playwright 1.58 no soporta --add-reporter en la CLI.
  const { reporterDirectory, reporterPath } = createPlaywrightMarkerReporter();
  const reportPath = join(reporterDirectory, 'portal-e2e-report.json');
  const outputPath = join(reporterDirectory, 'test-results');
  let result;
  let retainFailedReport = false;
  let mod13SpecFound = false;
  let mod13SpecDurationMs = 0;
  const suiteEnvironment = createPortalSuiteEnvironment(
    env,
    reporterPath,
    reportPath,
    quarantineCount,
  );
  const playwrightArgs = ['test:e2e:portal', '--retries=0', '--output', outputPath];
  // El CI fija el instante límite de Playwright (inicio del job + timeout - margen de
  // limpieza y subida). Con --global-timeout Playwright termina por su cuenta y
  // escribe reporte y marcadores; sin él, la cancelación del job no deja evidencia.
  const deadlineMs = Number(process.env.E2E_PLAYWRIGHT_DEADLINE_MS);
  const globalTimeoutMs =
    r41Shard && Number.isSafeInteger(deadlineMs) && deadlineMs > 0
      ? Math.max(60_000, deadlineMs - Date.now())
      : null;
  if (globalTimeoutMs !== null) {
    playwrightArgs.push(`--global-timeout=${globalTimeoutMs}`);
    console.log(`E2E_PLAYWRIGHT_GLOBAL_TIMEOUT_MS=${globalTimeoutMs}`);
  }
  let listedTests = [];
  let shardResultsError = null;
  try {
    if (r41Shard) {
      // Con reparto, el agregador de CI compara la unión de las partes con este
      // listado completo. Sin listado o con specs sin asignar no hay reparto: falla.
      try {
        listedTests = listPortalSuite(
          command,
          suiteEnvironment,
          join(reporterDirectory, 'portal-e2e-list.json'),
        );
        verifyManifestCoverage(r41Shard.manifestInfo, listedTests);
      } catch (error) {
        console.error(
          `E2E_PLAYWRIGHT=FAILED|Reparto R4.1 no verificable: ${error instanceof Error ? error.message : String(error)}`,
        );
        return 1;
      }
      console.log(`E2E_PLAYWRIGHT_SUITE_TOTAL=${listedTests.length}`);
      console.log(`E2E_PLAYWRIGHT_SHARD=${r41Shard.label}`);
      playwrightArgs.push(...playwrightFileFilters(r41Shard.files));
    } else if (onlySpecs.length > 0) {
      playwrightArgs.push(...playwrightFileFilters(onlySpecs));
    }
    const suiteStartedAt = Date.now();
    result = spawnSync(command, playwrightArgs, {
      cwd: process.cwd(),
      env: suiteEnvironment,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      maxBuffer: 20 * 1024 * 1024,
      // Red de seguridad si Playwright no sale tras su propio límite global.
      ...(globalTimeoutMs !== null && { timeout: globalTimeoutMs + 90_000 }),
    });
    const playwrightMs = Date.now() - suiteStartedAt;
    retainFailedReport =
      process.env.E2E_KEEP_FAILED_PORTAL_REPORT === 'true' &&
      (Boolean(result.error) || result.status !== 0);
    try {
      const report = JSON.parse(readFileSync(reportPath, 'utf8'));
      const visitSuite = (suite) => {
        for (const spec of suite.specs ?? []) {
          const file = String(spec.file ?? '').replaceAll('\\', '/');
          if (file.split('/').at(-1) !== 'portal-network-provisioning-live.spec.ts') continue;
          mod13SpecFound = true;
          for (const test of spec.tests ?? []) {
            for (const attempt of test.results ?? []) {
              mod13SpecDurationMs += Number(attempt.duration) || 0;
            }
          }
        }
        for (const child of suite.suites ?? []) visitSuite(child);
      };
      for (const suite of report.suites ?? []) visitSuite(suite);
      if (r41Shard) {
        try {
          const executedTests = collectReportTests(report);
          // Se escribe antes de verificar: una parte incompleta (timeout) conserva su evidencia.
          writeShardResults(listedTests, executedTests, playwrightMs);
          verifyShardSelection(r41Shard.manifestInfo, r41Shard.index, listedTests, executedTests);
        } catch (error) {
          shardResultsError = error instanceof Error ? error.message : String(error);
        }
      }
    } catch {
      console.log('E2E_PLAYWRIGHT_COUNTS=UNPARSED');
      shardResultsError = 'reporte JSON de la parte no legible';
    }
  } finally {
    saveFailureArtifacts(outputPath, result);
    if (!retainFailedReport) {
      rmSync(reporterDirectory, { recursive: true, force: true });
    }
  }

  if (retainFailedReport) {
    console.log(`E2E_PLAYWRIGHT_REPORT_PATH=${reportPath}`);
  }

  if (result.error) {
    console.error('E2E_PLAYWRIGHT=FAILED|No se pudo iniciar la suite portal.');
    return 1;
  }

  const output = result.stdout ?? '';
  const markerLines = output
    .split(/\r?\n/u)
    .filter((line) =>
      /^E2E_PLAYWRIGHT_(?:PASSED|FAILED|FAILED_TEST|FAILED_ERROR|FAILED_TEST_OMITTED|SKIPPED|DID_NOT_RUN|FLAKY|SKIP_REASON_COUNT|MISSING_SKIP_REASONS|RUN_STATUS|FILE_MS|SLOW_TEST_MS)=/u.test(
        line,
      ),
    );
  for (const marker of markerLines) console.log(marker);

  console.log(`E2E_PLAYWRIGHT_QUARANTINED=${quarantineCount}`);
  console.log(`E2E_MOD13_SPEC_FOUND=${mod13SpecFound}`);
  console.log(`E2E_MOD13_SPEC_DURATION_MS=${mod13SpecDurationMs}`);
  console.log(`E2E_PLAYWRIGHT_EXIT=${result.status ?? 1}`);
  console.log(`E2E_PLAYWRIGHT_DURATION_MS=${Date.now() - startedAt}`);
  // Con reparto, el spec de MOD13 se exige solo en la parte que lo tiene
  // asignado; el agregador exige que corra en exactamente una.
  const mod13Expected = r41Shard
    ? r41Shard.files.includes(MOD13_SPEC_FILE)
    : onlySpecs.length > 0
      ? onlySpecs.some((spec) => spec.startsWith(MOD13_SPEC_FILE))
      : true;
  if (!mod13SpecFound && mod13Expected) {
    console.error('E2E_PLAYWRIGHT=FAILED|La suite portal no recogió el spec de MOD13.');
    return 1;
  }
  if (r41Shard && shardResultsError !== null) {
    console.error(
      `E2E_PLAYWRIGHT=FAILED|Resultados de la parte ${r41Shard.label}: ${shardResultsError}`,
    );
    return 1;
  }

  return result.status ?? 1;
}

function cleanupWithDocker() {
  const result = spawnSync(
    'docker',
    [
      'exec',
      postgresContainer,
      'psql',
      '-U',
      bootstrapUser,
      '-d',
      databaseName,
      ...cleanupPsqlArgs(tenantSlugs),
    ],
    { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );

  if (result.status !== 0) {
    console.error('E2E_CLEANUP=FAILED');
    console.error(cleanupFailureDetail(result));
    return false;
  }

  console.log('E2E_CLEANUP=OK');
  return true;
}

let testExitCode = 1;
let platformToken = '';
let createdTenants = false;
const runStartedAt = Date.now();

try {
  runCommand('Validación de cuarentena E2E', process.execPath, [
    'scripts/check-e2e-quarantine.mjs',
  ]);
  const quarantineValidation = await validateQuarantine();
  if (quarantineValidation.errors.length > 0) {
    throw new Error('La validación de cuarentena E2E no quedó limpia.');
  }
  const quarantineCount = quarantineValidation.quarantineCount;
  await provisionInfrastructure();
  runCommand('Compilación de @iwana/shared', 'pnpm', ['--filter', '@iwana/shared', 'build']);
  runCommand('Compilación de @iwana/storage', 'pnpm', ['--filter', '@iwana/storage', 'build']);
  runCommand('Migraciones public y tenant E2E', 'pnpm', ['db:migrate:all']);
  // Compose usa DB_PASSWORD para el superusuario de bootstrap; la API host usa
  // DB_USER como rol de aplicación y debe cambiar al password de iwana_app.
  process.env.DB_PASSWORD = process.env.DB_APP_PASSWORD;
  startWorker();
  apiProcess = await startApi();

  platformToken = await platformLogin();
  const tenant = await createTenant(platformToken, tenantSlug, tenantAdminEmail);
  const otherTenant = await createTenant(platformToken, otherTenantSlug, otherTenantAdminEmail);
  createdTenants = true;

  const tenantId = tenant.id;
  const otherTenantId = otherTenant.id;

  if (typeof tenantId !== 'string' || typeof otherTenantId !== 'string') {
    throw new Error('La creación E2E no devolvió IDs de tenant.');
  }

  await waitForActive(platformToken, tenantId, tenantSlug);
  await waitForActive(platformToken, otherTenantId, otherTenantSlug);

  let tenantAdminPassword = await regenerateAdminCredentials(platformToken, tenantId);
  let otherTenantAdminPassword = await regenerateAdminCredentials(platformToken, otherTenantId);
  let tenantAdmin = await tenantLogin(tenantAdminEmail, tenantAdminPassword, tenantSlug);
  if (tenantAdmin.passwordResetRequired) {
    tenantAdminPassword = await completeTenantFirstAccess(tenantAdmin.token, tenantAdminPassword);
    await clearTenantAdminMfa(tenantAdminEmail, tenantAdminPassword, tenantSlug);
    tenantAdmin = await tenantLogin(tenantAdminEmail, tenantAdminPassword, tenantSlug);
  }
  // El token se emite durante el provisioning y se entrega solo al proceso
  // Playwright. Así la prueba de aislamiento no depende de un segundo login
  // del administrador B después de la ráfaga de autenticaciones del suite.
  let otherTenantAdmin = await tenantLogin(
    otherTenantAdminEmail,
    otherTenantAdminPassword,
    otherTenantSlug,
  );
  if (otherTenantAdmin.passwordResetRequired) {
    otherTenantAdminPassword = await completeTenantFirstAccess(
      otherTenantAdmin.token,
      otherTenantAdminPassword,
    );
    await clearTenantAdminMfa(otherTenantAdminEmail, otherTenantAdminPassword, otherTenantSlug);
    otherTenantAdmin = await tenantLogin(
      otherTenantAdminEmail,
      otherTenantAdminPassword,
      otherTenantSlug,
    );
  }

  const noc = await createUser(tenantAdmin.token, {
    email: nocEmail,
    role: 'NOC',
    password: nocPassword,
    firstName: 'E2E',
    lastName: 'NOC',
    jobTitle: 'E2E NOC',
  });
  const technician = await createUser(tenantAdmin.token, {
    email: techEmail,
    role: 'TECHNICIAN',
    password: techPassword,
    firstName: 'E2E',
    lastName: 'Technician',
    jobTitle: 'E2E technician',
    isOperationalResource: true,
  });
  const technician2 = await createUser(tenantAdmin.token, {
    email: tech2Email,
    role: 'TECHNICIAN',
    password: tech2Password,
    firstName: 'E2E',
    lastName: 'Technician 2',
    jobTitle: 'E2E technician 2',
    isOperationalResource: true,
  });
  const coordinator = await createUser(tenantAdmin.token, {
    email: coordinatorEmail,
    role: 'NOC',
    password: coordinatorPassword,
    firstName: 'E2E',
    lastName: 'Coordinator',
    jobTitle: 'E2E coordinator',
  });
  const auditor = await createUser(tenantAdmin.token, {
    email: auditorEmail,
    role: 'AUDITOR',
    password: auditorPassword,
    firstName: 'E2E',
    lastName: 'Auditor',
    jobTitle: 'E2E auditor',
  });

  if (
    typeof noc.id !== 'string' ||
    typeof technician.id !== 'string' ||
    typeof technician2.id !== 'string' ||
    typeof coordinator.id !== 'string' ||
    typeof auditor.id !== 'string'
  ) {
    throw new Error('El provisioning E2E no devolvió IDs de usuarios.');
  }

  await activateUser(tenantAdmin.token, noc.id);
  await activateUser(tenantAdmin.token, technician.id);
  await activateUser(tenantAdmin.token, technician2.id);
  await activateUser(tenantAdmin.token, coordinator.id);
  await activateUser(tenantAdmin.token, auditor.id);
  await assignProfiles(tenantAdmin.token, [
    { userId: noc.id, role: 'NOC' },
    { userId: technician.id, role: 'TECHNICIAN' },
    { userId: technician2.id, role: 'TECHNICIAN' },
    { userId: coordinator.id, role: 'NOC' },
    { userId: auditor.id, role: 'AUDITOR' },
    { userId: tenantAdmin.userId, role: 'ADMIN' },
  ]);
  await verifyNocNetworkPermissions(tenantAdmin.token, noc.id);
  await provisionCoordinatorSupervisionProfile(tenantAdmin.token, coordinator.id);
  const operationalSiteId = await provisionOperationalSite(tenantAdmin.token, coordinator.id);
  diagnoseSupervisionFixture(tenantSlug, coordinator.id, operationalSiteId);
  const inventoryCategoryCode = await provisionInventoryFixture(tenantAdmin.token, technician.id);
  await configureBusinessHours(tenantAdmin.token);

  // Provisionar plantilla E2E_HAPPY_PATH necesaria para el gate de cierre.
  // La creación vía API usa tenantAdmin.token porque el admin del tenant
  // sí tiene el permiso operations.execution_order_templates.manage (a
  // diferencia del NOC, que solo tiene operations.execution_orders.*).
  // Si la plantilla ya existe, el upsert en la DB la actualiza; si no,
  // se crea con state PUBLISHED y requisitos mínimos.
  const happyPathTemplateId = await provisionExecutionTemplate(tenantAdmin.token, {
    idempotencyKey: idempotencyKey(),
    templateKey: 'E2E_HAPPY_PATH',
    workType: 'INSTALLATION',
    requirements: [
      {
        key: 'installed-equipment',
        label: 'Equipos instalados en el sitio del cliente',
        required: true,
        kind: 'MATERIAL',
        itemCategory: inventoryCategoryCode,
        finalDisposition: 'INSTALLED_AT_CUSTOMER',
      },
      {
        key: 'service-provisioning',
        label: 'Aprovisionamiento certificado',
        required: true,
        kind: 'PROVISIONING',
      },
      {
        key: 'service-test',
        label: 'Prueba de servicio en el sitio',
        required: true,
        kind: 'EVIDENCE',
        evidenceType: 'PHOTO',
      },
      {
        key: 'work-photo',
        label: 'Foto del trabajo',
        required: true,
        kind: 'EVIDENCE',
        evidenceType: 'PHOTO',
      },
      {
        key: 'CUSTOMER_SIGNATURE',
        label: 'Firma del cliente',
        required: true,
        kind: 'EVIDENCE',
        evidenceType: 'SIGNATURE',
      },
    ],
  });
  await provisionExecutionTemplate(tenantAdmin.token, {
    idempotencyKey: idempotencyKey(),
    templateKey: 'E2E_CONCURRENCY',
    workType: 'SUPPORT',
    requirements: [
      { key: 'foto', label: 'Foto', required: true, kind: 'EVIDENCE', evidenceType: 'PHOTO' },
    ],
  });
  console.log(`E2E_TEMPLATE=OK|happy_path_template_id=${happyPathTemplateId}`);

  // Tenant propio de los specs live de privacidad y deuda fiscal (MOD05): el
  // seed crea sus actores y deja el texto de autorización y un plan activo.
  const privacyFixture = await seedPrivacyFase1bFixtures({
    apiBaseUrl: API_PREFIX,
    platformEmail,
    platformPassword,
  });
  assertSlug(privacyFixture.E2E_PRIVACY_1B_TENANT_SLUG);
  tenantSlugs.push(privacyFixture.E2E_PRIVACY_1B_TENANT_SLUG);

  console.log(`E2E_SETUP=OK|tenants=${tenantSlugs.join(',')}`);

  testExitCode = runPlaywright(
    {
      ...process.env,
      API_BASE_URL: API_ROOT,
      E2E_PLATFORM_EMAIL: platformEmail,
      E2E_PLATFORM_PASSWORD: platformPassword,
      E2E_TENANT_ADMIN_EMAIL: tenantAdminEmail,
      E2E_TENANT_ADMIN_PASSWORD: tenantAdminPassword,
      E2E_TENANT_SLUG: tenantSlug,
      E2E_NOC_EMAIL: nocEmail,
      E2E_NOC_PASSWORD: nocPassword,
      E2E_TECH_EMAIL: techEmail,
      E2E_TECH_PASSWORD: techPassword,
      E2E_TECH2_EMAIL: tech2Email,
      E2E_TECH2_PASSWORD: tech2Password,
      E2E_COORDINATOR_RO_EMAIL: coordinatorEmail,
      E2E_COORDINATOR_RO_PASSWORD: coordinatorPassword,
      E2E_AUDITOR_EMAIL: auditorEmail,
      E2E_AUDITOR_PASSWORD: auditorPassword,
      E2E_OPERATIONAL_SITE_ID: operationalSiteId,
      E2E_HAPPY_PATH_TEMPLATE_ID: happyPathTemplateId,
      E2E_OTHER_TENANT_SLUG: otherTenantSlug,
      E2E_OTHER_TENANT_EMAIL: otherTenantAdminEmail,
      E2E_OTHER_TENANT_PASSWORD: otherTenantAdminPassword,
      E2E_OTHER_TENANT_ADMIN_TOKEN: otherTenantAdmin.token,
      ...privacyFixture,
    },
    quarantineCount,
  );
} catch (error) {
  console.error(`E2E_SETUP=FAILED|${error instanceof Error ? error.message : String(error)}`);
} finally {
  if (createdTenants && cleanupEnabled) {
    if (platformToken) {
      // El token se emitió antes de la suite; si esta dura más que su vigencia
      // la limpieza por API recibe 401. Se renueva y, si falla, se usa el previo.
      // Mismos reintentos que la limpieza: al cerrar la suite la API puede dar
      // `fetch failed` por un instante (visto en CI tras d74df717).
      let reloginError;
      for (let attempt = 1; attempt <= CLEANUP_ATTEMPTS; attempt += 1) {
        try {
          platformToken = (await loginPlatformWithPassword(platformPassword)).token;
          reloginError = undefined;
          break;
        } catch (error) {
          reloginError = error;
          if (attempt < CLEANUP_ATTEMPTS) {
            await sleep(CLEANUP_RETRY_DELAY_MS * attempt);
          }
        }
      }
      if (reloginError) {
        // `api()` compone el mensaje solo con método, ruta y status: sin cuerpo.
        const detail = reloginError instanceof Error ? reloginError.message : String(reloginError);
        console.error(`E2E_PLATFORM_RELOGIN=FAILED|${detail}|intentos=${CLEANUP_ATTEMPTS}`);
      }
      for (const slug of tenantSlugs) {
        // Con reintentos: la suite sacude la infraestructura a propósito —el
        // caso 4e pausa y reanuda Redis, y el de rate limiting dispara ráfagas
        // de 121 peticiones—, así que el primer intento del cleanup puede
        // toparse con una conexión aún inestable. El fallo observado era
        // `fetch failed` (conexión, no HTTP) en el primer tenant, mientras el
        // segundo se borraba sin problema. Abandonar por un corte transitorio
        // dejaba tenants huérfanos en la base de CI y, por el requisito de
        // «cleanup confirmado» de ADR-069, bloqueaba G6.5.
        let lastError;
        for (let attempt = 1; attempt <= CLEANUP_ATTEMPTS; attempt += 1) {
          try {
            const list = await api(`/tenants?search=${encodeURIComponent(slug)}&limit=100`, {
              headers: authHeaders(platformToken),
            });
            const tenants = Array.isArray(list.data) ? list.data : [];
            const match = tenants.find(
              (candidate) => candidate && typeof candidate === 'object' && candidate.slug === slug,
            );
            if (typeof match?.id === 'string') {
              await api(
                `/tenants/${match.id}`,
                { method: 'DELETE', headers: authHeaders(platformToken) },
                [204],
              );
            }
            lastError = undefined;
            break;
          } catch (error) {
            lastError = error;
            if (attempt < CLEANUP_ATTEMPTS) {
              await sleep(CLEANUP_RETRY_DELAY_MS * attempt);
            }
          }
        }
        if (lastError) {
          // El motivo se registra: sin él, `E2E_API_CLEANUP=FAILED` decía QUE
          // falló pero no POR QUÉ. El mensaje que compone `api()` lleva solo
          // método, ruta y status —nunca el cuerpo—, así que es seguro en CI.
          const detail = lastError instanceof Error ? lastError.message : String(lastError);
          console.error(`E2E_API_CLEANUP=FAILED|${slug}|${detail}|intentos=${CLEANUP_ATTEMPTS}`);
        }
      }
    }

    cleanupWithDocker();
  } else if (createdTenants && !cleanupEnabled) {
    console.log(`E2E_CLEANUP=DISABLED|slugs=${tenantSlugs.join(',')}`);
  }

  stopProcess(apiProcess);
  stopWorker();
  stopInfrastructure();

  // Marcador de resumen NO secreto: duración total del provisioner. Se publica
  // siempre (finally), incluso en fallo, para el resumen sanitizado del job.
  console.log(`E2E_TOTAL_DURATION_MS=${Date.now() - runStartedAt}`);
}

process.exit(testExitCode);
