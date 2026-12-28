import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { orphanIds, readCredential } from './postgres-dev.mjs';

// Marcador ficticio: no es ni ha sido una credencial real.
const PLACEHOLDER = 'placeholder-not-a-secret';

function uri({
  protocol = 'postgresql',
  user = 'iwana_readonly',
  password = PLACEHOLDER,
  host = '127.0.0.1',
  port = '5432',
  database = 'dbiw',
} = {}) {
  const auth = password ? `${user}:${password}` : user;
  const portPart = port ? `:${port}` : '';
  return `${protocol}://${auth}@${host}${portPart}/${database}`;
}

function envFile(value) {
  return [
    '# credencial local del MCP',
    'OTRA_VARIABLE=1',
    `IWANA_MCP_DATABASE_URI=${value}`,
    '',
  ].join('\n');
}

const ROLE_ERROR = /no corresponde al rol de lectura local/u;

test('readCredential: acepta la URI del rol de lectura local y la devuelve intacta', () => {
  const value = uri();
  assert.equal(readCredential(envFile(value)), value);
});

test('readCredential: tolera CRLF y espacios alrededor de la entrada', () => {
  const value = uri();
  assert.equal(readCredential(`OTRA=1\r\n  IWANA_MCP_DATABASE_URI= ${value}  \r\n`), value);
});

test('readCredential: rechaza un rol distinto de iwana_readonly', () => {
  assert.throws(() => readCredential(envFile(uri({ user: 'iwana_app' }))), ROLE_ERROR);
});

test('readCredential: rechaza un host distinto de 127.0.0.1', () => {
  for (const host of ['localhost', 'db.example.test', '10.0.0.5']) {
    assert.throws(() => readCredential(envFile(uri({ host }))), ROLE_ERROR, host);
  }
});

test('readCredential: rechaza un puerto distinto de 5432 o ausente', () => {
  assert.throws(() => readCredential(envFile(uri({ port: '5433' }))), ROLE_ERROR);
  assert.throws(() => readCredential(envFile(uri({ port: '' }))), ROLE_ERROR);
});

test('readCredential: rechaza una URI sin contraseña', () => {
  assert.throws(() => readCredential(envFile(uri({ password: '' }))), ROLE_ERROR);
});

test('readCredential: rechaza una URI sin base de datos', () => {
  assert.throws(() => readCredential(envFile(uri({ database: '' }))), ROLE_ERROR);
});

test('readCredential: rechaza un protocolo distinto de postgresql:', () => {
  assert.throws(() => readCredential(envFile(uri({ protocol: 'postgres' }))), ROLE_ERROR);
  assert.throws(() => readCredential(envFile(uri({ protocol: 'mysql' }))), ROLE_ERROR);
});

test('readCredential: rechaza una URI mal formada sin repetir su contenido', () => {
  const malformed = `no-es-una-uri ${PLACEHOLDER}`;
  assert.throws(
    () => readCredential(envFile(malformed)),
    (error) => {
      assert.match(error.message, /no es una URI PostgreSQL válida/u);
      assert.ok(!error.message.includes(PLACEHOLDER));
      return true;
    },
  );
});

test('readCredential: rechaza la variable ausente o vacía', () => {
  assert.throws(() => readCredential('OTRA_VARIABLE=1\n'), /Falta IWANA_MCP_DATABASE_URI/u);
  assert.throws(() => readCredential(''), /Falta IWANA_MCP_DATABASE_URI/u);
  assert.throws(
    () => readCredential('IWANA_MCP_DATABASE_URI=   \n'),
    /Falta IWANA_MCP_DATABASE_URI/u,
  );
});

test('readCredential: ningún error expone la contraseña', () => {
  const cases = [uri({ user: 'iwana_app' }), uri({ host: 'localhost' }), uri({ database: '' })];
  for (const value of cases) {
    assert.throws(
      () => readCredential(envFile(value)),
      (error) => !error.message.includes(PLACEHOLDER),
    );
  }
});

test('orphanIds: solo los de este host cuyo lanzador ya no existe', () => {
  const ps = [
    'muerto pc/linux:10',
    'vivo pc/linux:11',
    'otro-sistema pc/win32:10',
    'sin-etiqueta ',
    'ilegible pc/linux:x',
    '',
  ].join('\n');
  assert.deepEqual(
    orphanIds(ps, 'pc/linux', (pid) => pid === 11),
    ['muerto'],
  );
  assert.deepEqual(
    orphanIds(ps, 'pc/linux', () => true),
    [],
  );
});

// `docker` falso: `run` ignora el EOF, como la imagen real, y vive hasta que `rm` lo quita.
const FAKE_DOCKER = `#!/usr/bin/env node
const fs = require('node:fs');
const [command, ...args] = process.argv.slice(2);
const dir = process.env.FAKE_DOCKER_DIR;
fs.appendFileSync(dir + '/calls', JSON.stringify([command, ...args]) + '\\n');
if (command === 'ps') {
  if (process.env.FAKE_PS_FAILS) process.exit(1);
  const owner = require('node:os').hostname() + '/' + process.platform;
  process.stdout.write('huerfano ' + owner + ':999999999\\nvivo ' + owner + ':' + process.ppid + '\\n');
}
if (command === 'rm') for (const name of args) fs.rmSync(dir + '/' + name, { force: true });
if (command === 'run') {
  const file = dir + '/' + args[args.indexOf('--name') + 1];
  fs.writeFileSync(file, '');
  process.stdin.resume();
  setInterval(() => fs.existsSync(file) || process.exit(137), 20);
  setTimeout(() => process.exit(1), 15000);
}
`;

async function withLauncher(extraEnv, run) {
  const root = mkdtempSync(join(tmpdir(), 'iwana-mcp-'));
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    mkdirSync(join(root, 'scripts/mcp'), { recursive: true });
    mkdirSync(join(root, '.claude'));
    for (const file of ['postgres-dev.mjs', 'docker-env.mjs']) {
      copyFileSync(join(here, file), join(root, 'scripts/mcp', file));
    }
    writeFileSync(join(root, '.claude/mcp-postgres.local.env'), envFile(uri()));
    writeFileSync(join(root, 'docker'), FAKE_DOCKER);
    chmodSync(join(root, 'docker'), 0o755);
    const child = spawn(process.execPath, [join(root, 'scripts/mcp/postgres-dev.mjs')], {
      env: {
        ...process.env,
        ...extraEnv,
        FAKE_DOCKER_DIR: root,
        PATH: `${root}${delimiter}${process.env.PATH}`,
      },
    });
    let output = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    const exit = new Promise((resolve) => child.once('exit', resolve));
    const calls = () =>
      existsSync(join(root, 'calls'))
        ? readFileSync(join(root, 'calls'), 'utf8').trim().split('\n').map(JSON.parse)
        : [];
    const started = async () => {
      let name;
      for (let i = 0; i < 200 && !(name && existsSync(join(root, name))); i += 1) {
        await delay(25);
        const args = calls().find(([command]) => command === 'run');
        name = args?.[args.indexOf('--name') + 1];
      }
      assert.ok(name && existsSync(join(root, name)), 'el contenedor falso arrancó');
      return name;
    };
    await run({ child, exit, calls, started, output: () => output, root });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const POSIX_ONLY = { skip: process.platform === 'win32', timeout: 30_000 };

for (const mode of ['EOF', 'SIGTERM', 'SIGINT', 'SIGHUP']) {
  test(`lanzador: con ${mode} quita su contenedor y sale sin escribir nada`, POSIX_ONLY, () =>
    withLauncher({}, async ({ child, exit, calls, started, output, root }) => {
      const name = await started();
      if (mode === 'EOF') child.stdin.end();
      else child.kill(mode);
      assert.equal(await exit, 0);
      assert.equal(existsSync(join(root, name)), false);
      assert.equal(output(), '');
      assert.ok(!JSON.stringify(calls()).includes(PLACEHOLDER), 'la URI no pasa por argv');
    }),
  );
}

test(
  'lanzador: al arrancar quita el huérfano y respeta el que tiene lanzador vivo',
  POSIX_ONLY,
  () =>
    withLauncher({}, async ({ child, exit, calls, started }) => {
      await started();
      const removed = calls().find(([command]) => command === 'rm');
      assert.deepEqual(removed, ['rm', '--force', 'huerfano']);
      child.stdin.end();
      await exit;
    }),
);

test('lanzador: un fallo de la limpieza no impide arrancar', POSIX_ONLY, () =>
  withLauncher({ FAKE_PS_FAILS: '1' }, async ({ child, exit, started }) => {
    await started();
    child.stdin.end();
    assert.equal(await exit, 0);
  }),
);
