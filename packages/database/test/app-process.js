/**
 * Arranca `apps/<app>/src/main.ts` como proceso real para probar su apagado con señales. El hijo
 * recibe un entorno explícito, nunca `...process.env`: PATH/HOME, la base y el Redis de la prueba y
 * claves efímeras.
 */
const { spawn } = require('node:child_process');
const { generateKeyPairSync, randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const APPS_DIR = resolve(__dirname, '../../../apps');
const HOOK = join(__dirname, 'app-process-hook.js');
const running = new Set();

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function waitFor(condition, what, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Sin respuesta tras ${timeoutMs} ms: ${what}`);
    await sleep(50);
  }
}

/** Índice de base propio: el proceso consume todas las colas y no debe robar jobs a otras specs. */
function appRedisConnection(redisUrl, db) {
  const url = new URL(redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    // Obligatoria y no vacía; a un Redis sin clave `ioredis` solo le avisa.
    password: decodeURIComponent(url.password) || 'sin-clave',
    db,
  };
}

function appEnv(redis) {
  const hex = () => randomBytes(32).toString('hex');
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([name]) => /^(PATH|HOME|DB_\w+)$/u.test(name)),
    ),
    // `staging`: no lee los `.env` y no exige lo que solo pide producción.
    NODE_ENV: 'staging',
    BIND_HOST: '127.0.0.1',
    REDIS_HOST: redis.host,
    REDIS_PORT: String(redis.port),
    REDIS_PASSWORD: redis.password,
    REDIS_DB: String(redis.db),
    STORAGE_DRIVER: 'local',
    TYPESENSE_HOST: '127.0.0.1',
    TYPESENSE_PORT: '1',
    TYPESENSE_API_KEY: 'sin-servicio',
    MFA_ENCRYPTION_KEY: hex(),
    PII_ENCRYPTION_KEY: hex(),
    PII_HASH_KEY: hex(),
    EXECUTION_ORDER_IDEMPOTENCY_SECRET: hex(),
    TASK_IDEMPOTENCY_SECRET: hex(),
    INTERNAL_QUEUE_SIGNING_KEY: randomBytes(32).toString('base64'),
    JWT_PRIVATE_KEY: privateKey,
    JWT_PUBLIC_KEY: publicKey,
  };
}

/** Resuelve cuando la app anuncia su versión, que es lo último que hace al arrancar. */
async function startApp(app, env) {
  const cwd = mkdtempSync(join(tmpdir(), `iwana-${app}-`));
  const child = spawn(process.execPath, ['--require', HOOK, join(APPS_DIR, app, 'src/main.ts')], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let output = '';
  const collect = (chunk) => {
    output = (output + chunk).slice(-8_000);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const handle = {
    alive: () => child.exitCode === null && child.signalCode === null,
    kill: (signal) => child.kill(signal),
    log: () => `Salida de ${app}:\n${output}`,
    exited: new Promise((done) => {
      child.once('exit', (code, signal) => {
        running.delete(handle);
        rmSync(cwd, { recursive: true, force: true });
        done({ code, signal });
      });
    }),
  };
  running.add(handle);
  await waitFor(
    () => {
      if (!handle.alive()) throw new Error(`${app} murió al arrancar:\n${output}`);
      return /iWana neXt (API|worker) v/u.test(output);
    },
    `arranque de ${app}`,
    120_000,
  );
  return handle;
}

/**
 * SIGKILL de seguridad: un fallo no puede dejar procesos consumiendo colas. Una app todavía viva
 * aquí es una prueba que falló, y su salida es el único diagnóstico que queda en el CI.
 */
async function killApps() {
  await Promise.all(
    [...running].map((app) => {
      console.error(app.log());
      app.kill('SIGKILL');
      return app.exited;
    }),
  );
}

/** Espera a que alguien quede bloqueado por la transacción de `locker`. */
async function waitUntilBlocking(monitor, locker) {
  const [{ pid }] = (await locker.query('SELECT pg_backend_pid() AS pid')).rows;
  await waitFor(async () => {
    const { rows } = await monitor.query(
      'SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
      [pid],
    );
    return rows.length > 0;
  }, 'el job retenido por la prueba');
}

/**
 * Devuelve a la espera el job `active` de un proceso muerto sin aguardar los 60–90 s que tarda
 * BullMQ: borra su bloqueo y pasa el mismo control de estancados con un intervalo corto.
 */
async function requeueStalled(Worker, queue, jobId) {
  const client = await queue.client;
  await client.del(queue.toKey(`${jobId}:lock`), queue.toKey('stalled-check'));
  const checker = new Worker(queue.name, undefined, {
    connection: queue.opts.connection,
    autorun: false,
    stalledInterval: 100,
  });
  try {
    await checker.startStalledCheckTimer();
    await waitFor(
      async () => (await queue.getJobState(jobId)) === 'waiting',
      'el job devuelto a la espera',
    );
  } finally {
    await checker.close();
  }
}

module.exports = {
  appEnv,
  appRedisConnection,
  killApps,
  requeueStalled,
  sleep,
  startApp,
  waitFor,
  waitUntilBlocking,
};
