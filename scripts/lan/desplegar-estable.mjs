#!/usr/bin/env node
/**
 * Actualiza el entorno estable de la LAN (RUNBOOK-RELEASE-ROLLBACK §1.3, ADR-107 D3 y D5).
 *
 *   node scripts/lan/desplegar-estable.mjs preparar <sha de 40> [--g65=<runId>]
 *   node scripts/lan/desplegar-estable.mjs cambiar <carpeta> --autorizacion="<cita>" [--dry-run]
 *   node scripts/lan/desplegar-estable.mjs verificar <carpeta>
 *   node scripts/lan/desplegar-estable.mjs revertir <carpeta> --motivo="<texto>" [--dry-run]
 *
 * La configuración sale de /etc/iwana/lan.conf. El .env del entorno no se copia, escribe ni
 * muestra: la salida de los comandos va a archivos 0600 de la carpeta del release y aquí solo se
 * imprimen mensajes propios. Nunca hace `down`, ni borra volúmenes, copias, imágenes o carpetas.
 */
import { spawn } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const APPS = ['api', 'worker', 'web', 'portal'];
const IMAGENES = ['migrator', ...APPS];
const COMPOSE = ['docker-compose.yml', 'docker-compose.prod.yml', 'docker-compose.lan-ports.yml'];
const contenedor = (app) => `iwana_${app}_prod`;
/** health_per_ip admite 1 r/s con ráfaga 5: a 0,5 s la sonda provocó 429. */
const PAUSA_MS = 1500;
const INTENTOS_SALUD = 30;
const ENTORNO_HEREDADO = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'TERM',
  'TMPDIR',
  'XDG_CONFIG_HOME',
  'XDG_RUNTIME_DIR',
  'DOCKER_CONFIG',
  'GH_TOKEN',
  'GITHUB_TOKEN',
];
const SQL_CONTEOS = `SELECT n.nspname || '|' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.typeorm_migrations', n.nspname), false, true, '')))[1]::text
FROM pg_namespace n JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = 'typeorm_migrations'
WHERE n.nspname = 'public' OR n.nspname LIKE 'tenant\\_%'
ORDER BY n.nspname;
`;

/** Fallo esperado: su mensaje es propio y se puede mostrar. */
class Alto extends Error {}
const exigir = (condicion, motivo) => {
  if (!condicion) throw new Alto(motivo);
};

// ── Contexto y ejecución ─────────────────────────────────────────────────────

export function leerConf(ruta) {
  const conf = {};
  for (const linea of readFileSync(ruta, 'utf8').split('\n')) {
    const par = /^([A-Z_0-9]+)=(.*)$/u.exec(linea.trim());
    if (par) conf[par[1]] = par[2].replace(/^(["'])(.*)\1$/u, '$2');
  }
  return conf;
}

/** Ejecutor real. `salida` y `entrada` son archivos; `registro` recibe stdout y stderr. */
function ejecutarReal(comando, args, { cwd, env, entrada, salida, registro } = {}) {
  return new Promise((listo) => {
    const abiertos = [];
    const abrir = (ruta, modo) => {
      const fd = openSync(ruta, modo, 0o600);
      abiertos.push(fd);
      return fd;
    };
    const log = registro ? abrir(registro, 'a') : null;
    const hijo = spawn(comando, args, {
      cwd,
      env,
      stdio: [
        entrada ? abrir(entrada, 'r') : 'ignore',
        salida ? abrir(salida, 'w') : (log ?? 'pipe'),
        log ?? 'pipe',
      ],
    });
    let stdout = '';
    let stderr = '';
    hijo.stdout?.on('data', (dato) => (stdout += dato));
    hijo.stderr?.on('data', (dato) => (stderr += dato));
    const fin = (code) => {
      for (const fd of abiertos.splice(0)) closeSync(fd);
      listo({ code, stdout, stderr });
    };
    hijo.on('error', () => fin(127));
    hijo.on('close', (code) => fin(code ?? 1));
  });
}

export function crearContexto({
  conf,
  raiz = RAIZ,
  base = join(homedir(), 'Documentos'),
  ejecutar = ejecutarReal,
  ahora = () => new Date(),
  dormir = (ms) => new Promise((listo) => setTimeout(listo, ms)),
  decir = (texto) => console.log(texto),
}) {
  for (const clave of [
    'IWANA_ENV_FILE',
    'IWANA_BACKUP_DIR',
    'DOCKER_HOST',
    'COMPOSE_PROJECT_NAME',
    'IWANA_LAN_SERVER_IP',
    'IWANA_CA_FILE',
    'IWANA_HEALTH_URL',
  ]) {
    exigir(conf[clave], `Falta ${clave} en lan.conf.`);
  }
  return { conf, raiz, base, ejecutar, ahora, dormir, decir, dryRun: false };
}

/**
 * Todo comando pasa por aquí. El entorno se arma desde cero (una variable del shell pisaría la del
 * .env en Compose). Con --dry-run solo se ejecuta lo marcado como `lectura`; el resto se imprime.
 */
async function correr(ctx, comando, args, { etiqueta, lectura, simulado = '', ...opciones } = {}) {
  if (ctx.dryRun && !lectura) {
    ctx.decir(
      `  [dry-run]${etiqueta ? ` IMAGE_TAG=${etiqueta}` : ''} ${comando} ${args.join(' ')}`,
    );
    return { code: 0, stdout: simulado, stderr: '' };
  }
  const env = Object.fromEntries(
    ENTORNO_HEREDADO.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]),
  );
  env.DOCKER_HOST = ctx.conf.DOCKER_HOST;
  env.COMPOSE_PROJECT_NAME = ctx.conf.COMPOSE_PROJECT_NAME;
  if (etiqueta) env.IMAGE_TAG = etiqueta;
  return ctx.ejecutar(comando, args, { cwd: ctx.raiz, ...opciones, env });
}

async function obligar(ctx, motivo, comando, args, opciones) {
  const resultado = await correr(ctx, comando, args, opciones);
  const donde = opciones?.registro ? ` Ver ${opciones.registro}.` : '';
  exigir(resultado.code === 0, `${motivo} (código ${resultado.code}).${donde}`);
  return resultado.stdout;
}

/** Única forma de llamar a Compose: siempre con los tres archivos, el perfil y el env. */
const argsCompose = (ctx, lista, extra = []) => [
  'compose',
  ...[...COMPOSE, ...extra].flatMap((archivo) => ['-f', archivo]),
  '--profile',
  'production',
  '--env-file',
  ctx.conf.IWANA_ENV_FILE,
  ...lista,
];
const repoDe = (carpeta) => join(carpeta, 'repo');
const dc = (ctx, carpeta, etiqueta, lista, { extra, ...opciones } = {}) =>
  correr(ctx, 'docker', argsCompose(ctx, lista, extra), {
    cwd: repoDe(carpeta),
    etiqueta,
    ...opciones,
  });
const subir = (ctx, carpeta, etiqueta, servicios) =>
  dc(ctx, carpeta, etiqueta, ['up', '-d', '--no-deps', '--no-build', '--wait', ...servicios], {
    registro: join(carpeta, 'fase-b-up.log'),
  });

// ── Lecturas ─────────────────────────────────────────────────────────────────

async function contenedores(ctx) {
  const actual = {};
  for (const app of APPS) {
    const formato =
      '{{.Config.Image}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.RestartCount}}|{{.Image}}';
    const salida = await obligar(
      ctx,
      `No se pudo inspeccionar ${contenedor(app)}`,
      'docker',
      ['inspect', '--format', formato, contenedor(app)],
      { lectura: true },
    );
    const [imagen, estado, salud, reinicios, id] = salida.trim().split('|');
    actual[app] = {
      imagen,
      estado,
      salud,
      reinicios: Number(reinicios),
      id,
      etiqueta: imagen.slice(imagen.lastIndexOf(':') + 1),
    };
  }
  return actual;
}

async function idImagen(ctx, referencia) {
  const { code, stdout } = await correr(
    ctx,
    'docker',
    ['image', 'inspect', '--format', '{{.Id}}', referencia],
    { lectura: true },
  );
  return code === 0 ? stdout.trim() : null;
}

/** SQL por la entrada estándar: ni la sentencia ni las credenciales pasan por la línea de comandos. */
async function conteos(ctx, carpeta, pg = 'iwana_postgres_prod') {
  const archivo = join(carpeta, 'conteos.sql');
  if (!ctx.dryRun) writeFileSync(archivo, SQL_CONTEOS, { mode: 0o600 });
  const salida = await obligar(
    ctx,
    'No se pudieron contar las migraciones',
    'docker',
    [
      'exec',
      '-i',
      pg,
      'sh',
      '-c',
      'psql -X -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
    ],
    { entrada: archivo, simulado: 'public|0' },
  );
  const filas = salida
    .trim()
    .split('\n')
    .map((fila) => fila.split('|'))
    .map(([schema, n]) => [schema, Number(n)]);
  exigir(
    filas.some(([schema]) => schema === 'public'),
    'El conteo de migraciones no trae el schema public.',
  );
  return Object.fromEntries(filas);
}
const iguales = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const texto = (mapa) =>
  Object.entries(mapa)
    .map(([schema, n]) => `${schema} ${n}`)
    .join(', ');

async function http(ctx, url) {
  const { stdout } = await correr(
    ctx,
    'curl',
    [
      '-s',
      '-m',
      '5',
      '-o',
      '/dev/null',
      '-w',
      '%{http_code}',
      '--cacert',
      ctx.conf.IWANA_CA_FILE,
      url,
    ],
    { simulado: '200' },
  );
  return stdout.trim() || '000';
}

async function esperarSalud(ctx) {
  for (let intento = 0; intento < INTENTOS_SALUD; intento += 1) {
    if ((await http(ctx, ctx.conf.IWANA_HEALTH_URL)) === '200') return true;
    await ctx.dormir(PAUSA_MS);
  }
  return false;
}

// ── Carpeta, acta, estado, copia y bloqueo ───────────────────────────────────

function anotar(ctx, carpeta, lineas) {
  if (ctx.dryRun) return;
  appendFileSync(join(carpeta, 'acta.txt'), `${[lineas].flat().join('\n')}\n`, { mode: 0o600 });
}
function guardar(ctx, carpeta, estado) {
  if (ctx.dryRun) return;
  writeFileSync(join(carpeta, 'estado.json'), `${JSON.stringify(estado, null, 2)}\n`, {
    mode: 0o600,
  });
}
function cargar(carpeta) {
  const ruta = join(carpeta, 'estado.json');
  exigir(existsSync(ruta), `${carpeta} no tiene estado.json: ejecuta antes «preparar».`);
  return JSON.parse(readFileSync(ruta, 'utf8'));
}

/** pg_dump -Fc con suma e índice comprobados. */
async function copiar(ctx, directorio) {
  const archivo = `dbiw-${ctx.ahora().toISOString().replace(/[:.]/gu, '-')}.dump`;
  const ruta = join(directorio, archivo);
  if (!ctx.dryRun) mkdirSync(directorio, { recursive: true, mode: 0o700 });
  await obligar(
    ctx,
    'La copia de la base falló',
    'docker',
    [
      'exec',
      'iwana_postgres_prod',
      'sh',
      '-c',
      'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
    ],
    { salida: ruta },
  );
  const opciones = { cwd: ctx.dryRun ? ctx.raiz : directorio };
  await obligar(ctx, 'No se pudo calcular la suma', 'sha256sum', [archivo], {
    ...opciones,
    salida: `${ruta}.sha256`,
  });
  await obligar(ctx, 'La suma no coincide', 'sha256sum', ['-c', `${archivo}.sha256`], opciones);
  await obligar(
    ctx,
    'El índice de la copia no se puede leer',
    'docker',
    ['exec', '-i', 'iwana_postgres_prod', 'pg_restore', '--list'],
    { entrada: ruta, salida: `${ruta}.toc` },
  );
  const suma = ctx.dryRun ? '' : readFileSync(`${ruta}.sha256`, 'utf8').split(' ')[0];
  return { ruta, suma };
}

async function conBloqueo(ctx, tarea) {
  if (ctx.dryRun) return tarea();
  const ruta = join(ctx.base, '.iwana-despliegue.lock');
  let fd;
  try {
    fd = openSync(ruta, 'wx', 0o600);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Alto(
      `Hay otro despliegue en curso (${ruta}). Si ese proceso ya no existe, borra el archivo.`,
    );
  }
  try {
    writeSync(fd, `${process.pid}\n`);
    closeSync(fd);
    return await tarea();
  } finally {
    rmSync(ruta, { force: true });
  }
}

// ── preparar ─────────────────────────────────────────────────────────────────

const INFRA = /^\.github\/|^nginx\/|(^|\/)(docker-compose|Dockerfile)[^/]*$/u;
const MIGRACION =
  /^packages\/database\/src\/migrations\/(public|tenant)\/\d+_(?!.*\.spec\.).*\.ts$/u;
// atajo: busca en todo el archivo (también en `down`), así que puede exigir --g65 de más; afinar
// solo si estorba.
const RESTRICCION =
  /(?<!\bIS\s+)\bNOT\s+NULL\b|\bCHECK\s*\(|\bFOREIGN\s+KEY\b|\bREFERENCES\b|isNullable\s*:\s*false|TableForeignKey|TableCheck|createForeignKey|createCheckConstraint/iu;

const git = (ctx, motivo, args) => obligar(ctx, motivo, 'git', args, { lectura: true });

async function comparar(ctx, desde, sha) {
  const cambios = (
    await git(ctx, `El diff desde ${desde} falló`, [
      'diff',
      '--name-status',
      '--no-renames',
      desde,
      sha,
    ])
  )
    .split('\n')
    .filter(Boolean)
    .map((linea) => linea.split('\t'));
  const infra = cambios.map(([, ruta]) => ruta).filter((ruta) => INFRA.test(ruta));
  const migraciones = cambios
    .filter(([tipo, ruta]) => tipo === 'A' && MIGRACION.test(ruta))
    .map(([, ruta]) => ruta);
  const conRestriccion = [];
  for (const ruta of migraciones) {
    const fuente = await git(ctx, `No se pudo leer ${ruta}`, ['show', `${sha}:${ruta}`]);
    if (RESTRICCION.test(fuente)) conRestriccion.push(ruta);
  }
  const usadas = async (revision) => {
    const nombres = new Set();
    for (const archivo of COMPOSE) {
      const { stdout } = await correr(ctx, 'git', ['show', `${revision}:${archivo}`], {
        lectura: true,
      });
      for (const [, nombre] of stdout.matchAll(/\$\{([A-Z_0-9]+)/gu)) nombres.add(nombre);
    }
    return nombres;
  };
  const antes = await usadas(desde);
  const variables = [...(await usadas(sha))].filter((nombre) => !antes.has(nombre)).sort();
  return { cambios: cambios.length, infra, migraciones, conRestriccion, variables };
}

/** Reutiliza la carpeta que construyó las imágenes que ya existen; si no, ninguna sirve. */
async function carpetaDelRelease(ctx, sha, etiqueta, referencias) {
  const presentes = {};
  for (const ref of referencias) {
    const id = await idImagen(ctx, ref);
    if (id) presentes[ref] = id;
  }
  const previas = readdirSync(ctx.base)
    .filter((nombre) => nombre.startsWith(`iwana-release-${etiqueta}.`))
    .map((nombre) => join(ctx.base, nombre))
    .filter((carpeta) => existsSync(join(carpeta, 'estado.json')));
  const propia = previas.find((carpeta) => {
    const estado = cargar(carpeta);
    return (
      estado.sha === sha &&
      Object.entries(presentes).every(([ref, id]) => estado.imagenes?.[ref] === id)
    );
  });
  exigir(
    propia || Object.keys(presentes).length === 0,
    `Ya existen imágenes ${etiqueta} que no vienen de una preparación de este SHA (${Object.keys(presentes).join(', ')}): no se reconstruyen ni se pisan.`,
  );
  if (propia) return { carpeta: propia, presentes };
  const carpeta = mkdtempSync(join(ctx.base, `iwana-release-${etiqueta}.`));
  chmodSync(carpeta, 0o755);
  return { carpeta, presentes };
}

/** Con 077 la imagen queda ilegible para su usuario y CA-11 no puede leer @iwana/db. */
async function conUmaskAbierta(tarea) {
  const previa = process.umask(0o022);
  try {
    return await tarea();
  } finally {
    process.umask(previa);
  }
}

async function clonar(ctx, carpeta, sha) {
  const repo = repoDe(carpeta);
  if (!existsSync(repo)) {
    await conUmaskAbierta(async () => {
      await obligar(ctx, 'El clon falló', 'git', ['clone', '-q', '--no-checkout', ctx.raiz, repo]);
      await obligar(ctx, 'El checkout falló', 'git', [
        '-C',
        repo,
        'checkout',
        '-q',
        '--detach',
        sha,
      ]);
    });
  }
  await verificarArbol(ctx, carpeta, sha);
}

async function verificarArbol(ctx, carpeta, sha) {
  const repo = repoDe(carpeta);
  const cabeza = await git(ctx, 'El clon no responde', ['-C', repo, 'rev-parse', 'HEAD']);
  exigir(cabeza.trim() === sha, `El clon de ${carpeta} no está en ${sha}.`);
  const sucio = await git(ctx, 'El clon no responde', ['-C', repo, 'status', '--porcelain']);
  exigir(sucio.trim() === '', `El clon de ${carpeta} tiene cambios locales.`);
}

async function validarCompose(ctx, carpeta, etiqueta) {
  const { code, stderr } = await dc(ctx, carpeta, etiqueta, ['config', '--quiet']);
  if (code === 0) return;
  // Del error solo sale el nombre: el resto puede citar valores.
  const faltan = [...stderr.matchAll(/required variable (\w+) is missing/gu)].map(([, n]) => n);
  throw new Alto(
    faltan.length
      ? `Falta en el env del estable: ${[...new Set(faltan)].join(', ')}. Añádela y repite.`
      : '«docker compose config» falló; ejecútalo a mano con los tres archivos para ver el motivo.',
  );
}

function valorEnv(ctx, clave) {
  const linea = readFileSync(ctx.conf.IWANA_ENV_FILE, 'utf8')
    .split('\n')
    .findLast((l) => l.startsWith(`${clave}=`));
  return linea
    ?.slice(clave.length + 1)
    .trim()
    .replace(/^(["'])(.*)\1$/u, '$2');
}

async function preflight(ctx, carpeta, etiqueta) {
  const registro = join(carpeta, 'preflight.log');
  const run = ['run', '--rm', '--no-deps', '-T'];
  const conLog = async (motivo, lista) => {
    const { code } = await dc(ctx, carpeta, etiqueta, lista, { registro });
    exigir(code === 0, `${motivo} (código ${code}). Ver ${registro}.`);
  };
  await conLog('check-config rechaza la configuración', [
    ...run,
    'api-prod',
    'node',
    'dist/cli/check-config.js',
  ]);
  await servicioSinCambios(ctx, carpeta, etiqueta);
  await conLog('nginx -t falló', [...run, 'nginx-prod', 'nginx', '-t']);

  const manual =
    'Este script no cubre cambios de nginx: sigue los pasos 3, 5 y 6 del runbook §1.3.';
  const nuevo = join(carpeta, 'nginx-new.conf');
  const enMarcha = join(carpeta, 'nginx-run.conf');
  const volcado = await dc(ctx, carpeta, etiqueta, [...run, 'nginx-prod', 'nginx', '-T'], {
    salida: nuevo,
  });
  exigir(volcado.code === 0, `nginx -T con la configuración nueva falló. ${manual}`);
  await obligar(
    ctx,
    'No se pudo leer el nginx en marcha',
    'docker',
    ['exec', 'iwana_nginx_prod', 'nginx', '-T'],
    { salida: enMarcha },
  );
  const efectiva = (ruta) => {
    const contenido = readFileSync(ruta, 'utf8');
    const desde = contenido.indexOf('# configuration file');
    exigir(desde >= 0, `${ruta} no es un volcado de nginx -T.`);
    return contenido.slice(desde).trimEnd();
  };
  exigir(efectiva(nuevo) === efectiva(enMarcha), `nginx -T difiere del proxy en marcha. ${manual}`);

  const render = await obligar(ctx, 'render-nginx-ip-ports.sh falló', 'bash', [
    join(repoDe(carpeta), 'scripts/lan/render-nginx-ip-ports.sh'),
  ]);
  const montada = valorEnv(ctx, 'PROXY_NGINX_CONFIG');
  exigir(
    montada &&
      render.trimEnd() === readFileSync(resolve(repoDe(carpeta), montada), 'utf8').trimEnd(),
    `La configuración de PROXY_NGINX_CONFIG difiere de la que genera este SHA. ${manual}`,
  );
}

/**
 * La ventana no recrea nginx ni los servicios de datos: un cambio suyo en el Compose no se aplicaría.
 */
async function servicioSinCambios(ctx, carpeta, etiqueta) {
  // atajo: postgres queda fuera porque el bind de docker/postgres/init guarda la ruta del clon que lo creó; sus cambios solo los frena --g65.
  const servicios = ['nginx-prod', 'redis', 'minio', 'typesense'];
  const { code, stdout } = await dc(ctx, carpeta, etiqueta, [
    'config',
    '--hash',
    servicios.join(','),
  ]);
  exigir(code === 0, '«docker compose config --hash» falló.');
  const nuevos = new Map(stdout.split('\n').map((linea) => linea.trim().split(' ')));
  for (const servicio of servicios) {
    const enMarcha = await obligar(ctx, `No se pudo leer el contenedor de ${servicio}`, 'docker', [
      'ps',
      '--filter',
      `label=com.docker.compose.project=${ctx.conf.COMPOSE_PROJECT_NAME}`,
      '--filter',
      `label=com.docker.compose.service=${servicio}`,
      '--filter',
      'label=com.docker.compose.oneoff=False',
      '--format',
      '{{.Label "com.docker.compose.config-hash"}}',
    ]);
    exigir(
      nuevos.get(servicio) && nuevos.get(servicio) === enMarcha.trim(),
      `El servicio ${servicio} cambió y este script no lo recrea; runbook §1.3 (nginx) o §5.6 (datos).`,
    );
  }
}

/** Restaura la copia en un PostgreSQL desechable sin red y corre el migrador nuevo encima. */
async function ensayar(ctx, carpeta, etiqueta, copia, antes) {
  const nombre = `iwana_ensayo_${etiqueta}`;
  const registro = join(carpeta, 'ensayo-migrador.log');
  const imagen = await obligar(
    ctx,
    'No se pudo leer la imagen de PostgreSQL',
    'docker',
    ['inspect', '--format', '{{.Config.Image}}', 'iwana_postgres_prod'],
    { lectura: true },
  );
  // Las credenciales las interpola Compose desde el env: no se escriben ni van en la línea.
  const variable = (n) => `      ${n}: \${${n}}`;
  writeFileSync(
    join(carpeta, 'ensayo.yml'),
    [
      'services:',
      '  ensayo-db:',
      `    image: ${imagen.trim()}`,
      '    network_mode: none',
      '    tmpfs: [/var/lib/postgresql]',
      // Solo los roles: lo demás de init ya viene en la copia y pg_restore chocaría al recrearlo.
      '    volumes: [./docker/postgres/init/01-create-roles.sh:/docker-entrypoint-initdb.d/01-create-roles.sh:ro]',
      '    environment:',
      '      POSTGRES_USER: ${DB_BOOTSTRAP_USER}',
      '      POSTGRES_PASSWORD: ${DB_PASSWORD}',
      '      POSTGRES_DB: ${DB_NAME:-dbiw}',
      ...[
        'DB_APP_USER',
        'DB_APP_PASSWORD',
        'DB_MIGRATOR_USER',
        'DB_MIGRATOR_PASSWORD',
        'DB_PURGER_PASSWORD',
      ].map(variable),
      '  migrator-prod:',
      '    container_name: !reset null',
      `    network_mode: container:${nombre}`,
      '    networks: !reset []',
      '    depends_on: !reset {}',
      '    environment:',
      '      DB_HOST: 127.0.0.1',
      "      DB_PORT: '5432'",
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  const extra = [join(carpeta, 'ensayo.yml')];
  const paso = async (motivo, resultado) =>
    exigir((await resultado).code === 0, `Ensayo: ${motivo}. Ver ${registro}.`);
  try {
    await paso(
      'la base desechable no arrancó',
      dc(ctx, carpeta, etiqueta, ['run', '-d', '--no-deps', '--name', nombre, 'ensayo-db'], {
        extra,
        registro,
      }),
    );
    let lista = false;
    for (let intento = 0; intento < 60 && !lista; intento += 1) {
      // Por TCP: el servidor temporal de la inicialización solo escucha en el socket.
      const sonda = await correr(ctx, 'docker', ['exec', nombre, 'pg_isready', '-h', '127.0.0.1']);
      lista = sonda.code === 0;
      if (!lista) await ctx.dormir(PAUSA_MS);
    }
    exigir(lista, `Ensayo: la base desechable no respondió. Ver ${registro}.`);
    await paso(
      'la restauración falló',
      correr(
        ctx,
        'docker',
        [
          'exec',
          '-i',
          nombre,
          'sh',
          '-c',
          'pg_restore --exit-on-error -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
        ],
        { entrada: copia, registro },
      ),
    );
    await paso(
      'el migrador nuevo falló sobre la copia',
      dc(ctx, carpeta, etiqueta, ['run', '--rm', '--no-deps', '-T', 'migrator-prod'], {
        extra,
        registro,
      }),
    );
    const despues = await conteos(ctx, carpeta, nombre);
    return `restaurada y migrada en base desechable: ${texto(antes)} -> ${texto(despues)}`;
  } finally {
    await correr(ctx, 'docker', ['rm', '-f', nombre]);
  }
}

export async function preparar(ctx, sha, opciones = {}) {
  // También toma el bloqueo: no se construye mientras otra sesión está en la ventana.
  await conBloqueo(ctx, () => prepararRelease(ctx, sha, opciones));
}

async function prepararRelease(ctx, sha, { g65 }) {
  exigir(/^[0-9a-f]{40}$/u.test(sha ?? ''), '«preparar» exige el SHA completo (40 caracteres).');
  const resuelto = await git(ctx, `${sha} no existe`, ['rev-parse', '--verify', `${sha}^{commit}`]);
  exigir(resuelto.trim() === sha, `${sha} no es un commit.`);
  await git(ctx, `${sha} no está en main`, ['merge-base', '--is-ancestor', sha, 'main']);
  const etiqueta = sha.slice(0, 8);
  const antes = await contenedores(ctx);
  for (const [app, c] of Object.entries(antes)) {
    exigir(c.salud === 'healthy', `${contenedor(app)} no está healthy (${c.salud || c.estado}).`);
    exigir(c.etiqueta !== etiqueta, `${contenedor(app)} ya corre ${etiqueta}.`);
  }

  const diff = await comparar(ctx, antes.api.etiqueta, sha);
  const sincrono = [...diff.infra, ...diff.conRestriccion];
  exigir(
    g65 || sincrono.length === 0,
    `ADR-107 D3: cambios de CI o infraestructura, o migraciones con NOT NULL, CHECK o FK, esperan G6.5. Repite con --g65=<runId>. Afectados: ${sincrono.join(', ')}`,
  );
  if (g65) {
    const corrida = JSON.parse(
      await obligar(ctx, `No se pudo consultar la corrida ${g65}`, 'gh', [
        'run',
        'view',
        g65,
        '--json',
        'headSha,conclusion,workflowName',
      ]),
    );
    exigir(
      corrida.workflowName === 'CI' && corrida.headSha === sha && corrida.conclusion === 'success',
      `ADR-107 D3: la corrida ${g65} no es un CI verde de ${sha} (workflow ${corrida.workflowName}, headSha ${corrida.headSha}, conclusion ${corrida.conclusion}).`,
    );
  }

  const repositorio = antes.api.imagen.slice(0, antes.api.imagen.lastIndexOf('/'));
  const referencias = IMAGENES.map((n) => `${repositorio}/${n}:${etiqueta}`);
  const { carpeta, presentes } = await carpetaDelRelease(ctx, sha, etiqueta, referencias);
  const estado = { sha, etiqueta, antes, imagenes: presentes, listo: false };
  guardar(ctx, carpeta, estado);
  ctx.decir(`Carpeta: ${carpeta}`);
  await clonar(ctx, carpeta, sha);
  await validarCompose(ctx, carpeta, etiqueta);

  for (const [i, nombre] of IMAGENES.entries()) {
    const ref = referencias[i];
    if (estado.imagenes[ref]) continue;
    ctx.decir(`Construyendo ${ref}…`);
    const registro = join(carpeta, `build-${nombre}.log`);
    await obligar(
      ctx,
      `El build de ${nombre} falló`,
      'nice',
      ['-n', '10', 'docker', ...argsCompose(ctx, ['build', `${nombre}-prod`])],
      { cwd: repoDe(carpeta), etiqueta, registro },
    );
    const id = await idImagen(ctx, ref);
    exigir(id, `El build terminó sin crear ${ref}: revisa IMAGE_REPOSITORY.`);
    estado.imagenes[ref] = id;
    guardar(ctx, carpeta, estado);
  }

  ctx.decir('Preflight…');
  await preflight(ctx, carpeta, etiqueta);
  estado.conteos = await conteos(ctx, carpeta);
  ctx.decir('Copia previa…');
  const copia = await copiar(ctx, join(ctx.conf.IWANA_BACKUP_DIR, `release-${etiqueta}`));
  let ensayo = 'no aplica (sin migraciones nuevas)';
  if (diff.migraciones.length > 0) {
    ctx.decir('Ensayo de migraciones sobre la copia…');
    ensayo = await ensayar(ctx, carpeta, etiqueta, copia.ruta, estado.conteos);
  }

  anotar(ctx, carpeta, [
    `Acta release ${etiqueta}. Preparación: ${ctx.ahora().toISOString()}`,
    `SHA nuevo: ${sha}`,
    `G6.5: ${g65 ? `corrida ${g65} success` : 'no requerido (ADR-107 D3)'}`,
    'Contenedores antes:',
    ...APPS.map(
      (app) =>
        `${contenedor(app)} ${antes[app].imagen} ${antes[app].salud} reinicios=${antes[app].reinicios} img=${antes[app].id}`,
    ),
    `Migraciones antes: ${texto(estado.conteos)}`,
    `Diff ${antes.api.etiqueta}..${etiqueta}: ${diff.cambios} archivos`,
    `Infraestructura: ${diff.infra.join(', ') || 'sin cambios'}`,
    `Migraciones nuevas: ${diff.migraciones.join(', ') || 'ninguna'}`,
    `Variables nuevas del compose: ${diff.variables.join(', ') || 'ninguna'}`,
    'Imágenes:',
    ...Object.entries(estado.imagenes).map(([ref, id]) => `${ref} ${id}`),
    `Copia previa: ${copia.ruta} sha256 ${copia.suma} (suma e índice OK)`,
    'Preflight: config, check-config, nginx -t, nginx -T y configuración por IP sin diferencias',
    `Ensayo: ${ensayo}`,
  ]);
  estado.listo = true;
  guardar(ctx, carpeta, estado);
  ctx.decir(
    `LISTO ${etiqueta}: migraciones nuevas ${diff.migraciones.length}, variables nuevas ${diff.variables.length}.`,
  );
  ctx.decir(
    `Siguiente: node scripts/lan/desplegar-estable.mjs cambiar ${carpeta} --autorizacion="<cita>"`,
  );
}

// ── cambiar y revertir ───────────────────────────────────────────────────────

/**
 * web, portal y worker (en un solo `up` si comparten etiqueta) y después la API, cada uno con su
 * etiqueta anterior. Devuelve los que no quedaron.
 */
async function volverAAnteriores(ctx, carpeta, antes) {
  const apps = ['web', 'portal', 'worker'];
  const juntas = new Set(apps.map((app) => antes[app].etiqueta)).size === 1;
  const fallidos = [];
  for (const grupo of [...(juntas ? [apps] : apps.map((app) => [app])), ['api']]) {
    const { code } = await subir(
      ctx,
      carpeta,
      antes[grupo[0]].etiqueta,
      grupo.map((app) => `${app}-prod`),
    );
    if (code !== 0) fallidos.push(...grupo);
  }
  return fallidos;
}

async function rearrancar(ctx, carpeta) {
  // `docker start` y no `compose start`, que puede arrastrar dependencias (el migrador).
  const { code } = await correr(ctx, 'docker', ['start', ...APPS.map(contenedor)], {
    registro: join(carpeta, 'fase-b-up.log'),
  });
  const salud = code === 0 && (await esperarSalud(ctx));
  return salud
    ? 'Se rearrancaron los contenedores anteriores y health responde 200.'
    : 'ATENCIÓN: rearranqué los contenedores anteriores y health NO responde 200.';
}

function iniciarSonda(ctx, carpeta) {
  const muestras = [];
  let seguir = !ctx.dryRun;
  const tarea = (async () => {
    while (seguir) {
      muestras.push([ctx.ahora().toISOString(), await http(ctx, ctx.conf.IWANA_HEALTH_URL)]);
      await ctx.dormir(PAUSA_MS);
    }
  })();
  return async () => {
    seguir = false;
    await tarea;
    if (ctx.dryRun) return 'sin sonda (dry-run)';
    writeFileSync(join(carpeta, 'sonda.log'), muestras.map((m) => m.join(' ')).join('\n'), {
      mode: 0o600,
    });
    const caidas = muestras.filter(([, code]) => code !== '200');
    if (caidas.length === 0) return `${muestras.length} muestras, todas 200`;
    return `${caidas.length} de ${muestras.length} sin 200, entre ${caidas[0][0]} y ${caidas.at(-1)[0]} (cada ${PAUSA_MS / 1000} s)`;
  };
}

async function ventana(ctx, carpeta, estado) {
  const { etiqueta, antes } = estado;
  const tiempos = {};
  const marca = (nombre) => {
    tiempos[nombre] = ctx.ahora().toISOString();
    anotar(ctx, carpeta, `${nombre}=${tiempos[nombre]}`);
  };
  const previos = await conteos(ctx, carpeta);
  estado.cambio = { tiempos, conteosAntes: previos, resultado: 'en curso' };
  guardar(ctx, carpeta, estado);
  anotar(ctx, carpeta, `Migraciones antes de la ventana: ${texto(previos)}`);

  const pararSonda = iniciarSonda(ctx, carpeta);
  const cerrar = async (resultado) => {
    estado.cambio.resultado = resultado;
    guardar(ctx, carpeta, estado);
    anotar(ctx, carpeta, [`Sonda: ${await pararSonda()}`, `Resultado: ${resultado}`]);
  };
  const abortar = async (motivo) => {
    await cerrar(motivo);
    throw new Alto(`${motivo} Carpeta: ${carpeta}`);
  };
  // La sonda se para antes de esperar health: juntas agotan el límite de nginx.
  const recuperar = async () => {
    await pararSonda();
    return rearrancar(ctx, carpeta);
  };
  /** Conteos tras un fallo; `null` si no se pueden leer (se trata como distintos). */
  const recontar = () => conteos(ctx, carpeta).catch(() => null);

  try {
    marca('T_STOP');
    const parada = await dc(
      ctx,
      carpeta,
      etiqueta,
      ['stop', 'web-prod', 'portal-prod', 'worker-prod', 'api-prod'],
      { registro: join(carpeta, 'fase-b-stop.log') },
    );
    if (parada.code !== 0) {
      await abortar(`La parada falló. ${await recuperar()}`);
    }
    try {
      const copia = await copiar(
        ctx,
        join(ctx.conf.IWANA_BACKUP_DIR, `release-${etiqueta}`, 'fase-b'),
      );
      anotar(ctx, carpeta, `Copia sin escrituras: ${copia.ruta} sha256 ${copia.suma}`);
    } catch (error) {
      await abortar(`${error.message} ${await recuperar()}`);
    }
    marca('T_COPIA');

    marca('T_MIG');
    const migrador = await dc(
      ctx,
      carpeta,
      etiqueta,
      ['run', '--rm', '--no-deps', '-T', 'migrator-prod'],
      { registro: join(carpeta, 'fase-b-migrador.log') },
    );
    marca('T_MIG_FIN');
    const tras = await recontar();
    if (tras) estado.cambio.conteosDespues = tras;
    if (migrador.code !== 0) {
      const motivo = `El migrador salió con ${migrador.code}.`;
      if (tras && iguales(previos, tras)) {
        await abortar(`${motivo} Sin migraciones aplicadas. ${await recuperar()}`);
      }
      await abortar(
        `${motivo} Las migraciones cambiaron o no se pueden leer: las aplicaciones quedan PARADAS. La API anterior con el esquema nuevo no está verificada (runbook §1.3 y §6).`,
      );
    }
    if (!tras) {
      await abortar(
        'El migrador terminó pero no se pueden contar las migraciones: las aplicaciones quedan PARADAS (runbook §1.3 y §6).',
      );
    }
    anotar(ctx, carpeta, `Migraciones después: ${texto(tras)}`);

    const pasos = [
      ['api', ['api-prod']],
      ['worker, web y portal', ['worker-prod', 'web-prod', 'portal-prod']],
    ];
    for (const [nombre, servicios] of pasos) {
      if ((await subir(ctx, carpeta, etiqueta, servicios)).code !== 0) {
        for (const app of APPS) {
          await correr(ctx, 'docker', ['logs', contenedor(app)], {
            registro: join(carpeta, `fallo-${app}.log`),
          });
        }
        const motivo = `${nombre} no quedó healthy (logs en fallo-*.log).`;
        const ahora = await recontar();
        if (!ahora || !iguales(previos, ahora)) {
          await abortar(
            `${motivo} Hay migraciones aplicadas o ilegibles: no se revierte solo (runbook §1.3 y §6).`,
          );
        }
        await pararSonda();
        const fallidos = await volverAAnteriores(ctx, carpeta, antes);
        const sano = fallidos.length === 0 && (await esperarSalud(ctx));
        await abortar(
          sano
            ? `${motivo} Revertido a las imágenes anteriores; health 200.`
            : `${motivo} ATENCIÓN: la reversión automática no quedó sana (${fallidos.join(', ') || 'health'}).`,
        );
      }
      if (nombre === 'api') marca('T_API');
    }
    marca('T_FIN');
  } finally {
    await pararSonda();
  }
  const sano = await esperarSalud(ctx);
  marca('T_HEALTH');
  await cerrar(sano ? 'desplegado' : 'desplegado, pero health por nginx no responde 200');
  exigir(sano, `Health por nginx no responde 200. Revisa o usa «revertir». Carpeta: ${carpeta}`);
}

export async function cambiar(ctx, carpeta, { autorizacion, dryRun = false } = {}) {
  ctx.dryRun = dryRun;
  exigir(autorizacion?.trim(), '«cambiar» exige --autorizacion="<cita literal del usuario>".');
  await conBloqueo(ctx, async () => {
    const estado = cargar(carpeta);
    exigir(estado.listo, 'estado.json no está listo: repite «preparar».');
    await verificarArbol(ctx, carpeta, estado.sha);
    for (const [ref, id] of Object.entries(estado.imagenes)) {
      exigir(
        (await idImagen(ctx, ref)) === id,
        `La imagen ${ref} falta o cambió desde «preparar».`,
      );
    }
    const ahora = await contenedores(ctx);
    for (const app of APPS) {
      const antes = estado.antes[app];
      exigir(
        ahora[app].imagen === antes.imagen &&
          ahora[app].id === antes.id &&
          ahora[app].salud === 'healthy',
        `${contenedor(app)} ya no está como se anotó (${ahora[app].imagen}, ${ahora[app].salud}): repite «preparar».`,
      );
    }
    anotar(ctx, carpeta, `Autorización, citada: ${JSON.stringify(autorizacion)}`);
    await ventana(ctx, carpeta, estado);
    ctx.decir(
      ctx.dryRun
        ? 'Dry-run: no se ejecutó nada que cambie el entorno.'
        : `Desplegado ${estado.etiqueta}. Siguiente: node scripts/lan/desplegar-estable.mjs verificar ${carpeta}`,
    );
  });
}

export async function revertir(ctx, carpeta, { motivo, dryRun = false } = {}) {
  ctx.dryRun = dryRun;
  exigir(motivo?.trim(), '«revertir» exige --motivo="<texto>".');
  await conBloqueo(ctx, async () => {
    const estado = cargar(carpeta);
    exigir(estado.cambio, 'Este release no llegó a la ventana: no hay nada que revertir.');
    const actuales = await conteos(ctx, carpeta);
    exigir(
      ctx.dryRun || iguales(actuales, estado.cambio.conteosAntes),
      'Las migraciones cambiaron desde la ventana: no se revierte. La API anterior con el esquema nuevo no está verificada; ver el runbook §1.3 (Reversión) y §6 (restore).',
    );
    const ahora = await contenedores(ctx);
    for (const app of APPS) {
      exigir(
        [estado.etiqueta, estado.antes[app].etiqueta].includes(ahora[app].etiqueta),
        `${contenedor(app)} corre ${ahora[app].etiqueta}, que no es de este release.`,
      );
      exigir(
        await idImagen(ctx, estado.antes[app].imagen),
        `Falta la imagen anterior ${estado.antes[app].imagen}.`,
      );
    }
    anotar(
      ctx,
      carpeta,
      `Reversión ${ctx.ahora().toISOString()}. Motivo: ${JSON.stringify(motivo)}`,
    );
    const fallidos = await volverAAnteriores(ctx, carpeta, estado.antes);
    const sano = fallidos.length === 0 && (await esperarSalud(ctx));
    anotar(ctx, carpeta, `Reversión: ${sano ? 'completa, health 200' : 'INCOMPLETA'}`);
    exigir(sano, `La reversión no quedó sana (${fallidos.join(', ') || 'health'}).`);
    ctx.decir(ctx.dryRun ? 'Dry-run: no se ejecutó la reversión.' : 'Revertido; health 200.');
  });
}

// ── verificar ────────────────────────────────────────────────────────────────

const ERROR_DE_APP = /\b(ERROR|FATAL)\b|"level":"(error|fatal)"|Unhandled|^\S*Error:/u;
const ERROR_5XX = /" 5\d\d /u;

export async function verificar(ctx, carpeta) {
  const estado = cargar(carpeta);
  const desde = estado.cambio?.tiempos?.T_STOP;
  exigir(desde, 'Este release no llegó a la ventana: no hay nada que verificar.');
  const { conf } = ctx;
  const resultados = [];
  const caso = (nombre, pasa, detalle) => resultados.push({ nombre, pasa: Boolean(pasa), detalle });

  const ahora = await contenedores(ctx);
  for (const app of APPS) {
    const c = ahora[app];
    caso(
      contenedor(app),
      c.salud === 'healthy' && c.reinicios === 0 && c.etiqueta === estado.etiqueta,
      `${c.salud}, reinicios ${c.reinicios}, ${c.etiqueta}`,
    );
  }
  const salud = await http(ctx, conf.IWANA_HEALTH_URL);
  caso('health por nginx', salud === '200', salud);
  const portal = await http(ctx, new URL('/auth/login', conf.IWANA_HEALTH_URL).href);
  caso('portal /auth/login', portal === '200', portal);
  const dentro = await correr(ctx, 'docker', [
    'exec',
    'iwana_nginx_prod',
    'curl',
    '-sk',
    '-o',
    '/dev/null',
    '-w',
    '%{http_code}',
    'https://127.0.0.1/dashboard',
  ]);
  caso('consola dentro del contenedor', dentro.stdout.trim() === '200', dentro.stdout.trim());
  const fuera = await http(ctx, `https://${conf.IWANA_LAN_SERVER_IP}/dashboard`);
  caso('consola desde el servidor', fuera === '403', fuera);

  const version = await correr(ctx, 'docker', [
    'exec',
    'iwana_api_prod',
    'node',
    '-p',
    "require('./package.json').version",
  ]);
  const esperada = JSON.parse(
    await git(ctx, 'No se pudo leer la versión del SHA', ['show', `${estado.sha}:package.json`]),
  ).version;
  caso('versión de la API', version.stdout.trim() === esperada, version.stdout.trim());

  ctx.decir('CA-11 remoto…');
  const informe = join(carpeta, 'ca11.md');
  rmSync(informe, { force: true });
  const ca11 = await conUmaskAbierta(() =>
    correr(
      ctx,
      process.execPath,
      [
        join(repoDe(carpeta), 'scripts/ca11/ensayo-ca11.mjs'),
        '--modo=remoto',
        `--objetivo=${conf.IWANA_LAN_SERVER_IP}`,
        `--env-file=${conf.IWANA_ENV_FILE}`,
        `--proyecto=${conf.COMPOSE_PROJECT_NAME}`,
        `--informe=${informe}`,
      ],
      { cwd: repoDe(carpeta), etiqueta: estado.etiqueta, registro: join(carpeta, 'ca11.log') },
    ),
  );
  const cuenta = existsSync(informe)
    ? /Resultado: (\d+\/\d+)/u.exec(readFileSync(informe, 'utf8'))?.[1]
    : undefined;
  caso('CA-11 remoto', ca11.code === 0, cuenta ?? `sin informe, código ${ca11.code}`);
  for (const [nombre, args] of [
    ['contenedores de CA-11', ['ps', '-aq']],
    ['redes de CA-11', ['network', 'ls', '-q']],
  ]) {
    const restos = await obligar(ctx, `No se pudieron listar ${nombre}`, 'docker', [
      ...args,
      '--filter',
      'label=iwana.ca11=remoto',
    ]);
    caso(`sin ${nombre}`, restos.trim() === '', restos.trim() === '' ? '0' : 'quedan restos');
  }

  // Solo se cuentan líneas: nunca se copian, pueden llevar datos personales.
  const contar = async (nombre, cuando, patron) => {
    const { code, stdout, stderr } = await correr(ctx, 'docker', [
      'logs',
      '--since',
      cuando,
      nombre,
    ]);
    exigir(code === 0, `No se pudieron leer los logs de ${nombre}.`);
    return `${stdout}\n${stderr}`.split('\n').filter((l) => patron.test(l)).length;
  };
  for (const app of APPS) {
    const n = await contar(contenedor(app), desde, ERROR_DE_APP);
    caso(`errores en ${app}`, n === 0, String(n));
  }
  const total = await contar('iwana_nginx_prod', desde, ERROR_5XX);
  const despues = await contar(
    'iwana_nginx_prod',
    estado.cambio.tiempos.T_HEALTH ?? desde,
    ERROR_5XX,
  );
  caso('5xx de nginx', despues === 0, `${total} desde la parada, ${despues} después de health 200`);
  for (const app of APPS) {
    const { imagen } = estado.antes[app];
    caso(`imagen anterior de ${app}`, await idImagen(ctx, imagen), imagen);
  }

  const lineas = resultados.map((r) => `${r.pasa ? 'OK' : 'NO'} ${r.nombre}: ${r.detalle}`);
  anotar(ctx, carpeta, [`Verificación ${ctx.ahora().toISOString()}`, ...lineas]);
  for (const linea of lineas) ctx.decir(linea);
  estado.verificado = resultados.every((r) => r.pasa);
  guardar(ctx, carpeta, estado);
  exigir(estado.verificado, `La verificación no pasa. Carpeta: ${carpeta}`);
  ctx.decir('Verificación completa.');
}

// ── Línea de comandos ────────────────────────────────────────────────────────

const PASOS = {
  preparar: { funcion: preparar, opciones: { g65: 'g65' } },
  cambiar: { funcion: cambiar, opciones: { autorizacion: 'autorizacion', 'dry-run': 'dryRun' } },
  verificar: { funcion: verificar, opciones: {} },
  revertir: { funcion: revertir, opciones: { motivo: 'motivo', 'dry-run': 'dryRun' } },
};

export async function principal(argv, crear) {
  const [nombre, ...resto] = argv;
  const paso = Object.hasOwn(PASOS, nombre ?? '') ? PASOS[nombre] : null;
  let decir = (t) => console.log(t);
  try {
    exigir(paso, 'Uso: desplegar-estable.mjs preparar|cambiar|verificar|revertir <sha|carpeta>');
    const opciones = {};
    const sueltos = [];
    for (const argumento of resto) {
      const opcion = /^--([^=]+)(?:=([\s\S]*))?$/u.exec(argumento);
      if (!opcion) sueltos.push(argumento);
      else {
        const [, clave, valor] = opcion;
        exigir(Object.hasOwn(paso.opciones, clave), `«${nombre}» no admite --${clave}.`);
        opciones[paso.opciones[clave]] = clave === 'dry-run' ? true : valor;
      }
    }
    exigir(sueltos.length === 1, `«${nombre}» recibe un solo argumento.`);
    const ctx = crear();
    decir = ctx.decir;
    const objetivo = nombre === 'preparar' ? sueltos[0] : resolve(sueltos[0]);
    await paso.funcion(ctx, objetivo, opciones);
    return 0;
  } catch (error) {
    decir(`NO: ${error instanceof Alto ? error.message : `error inesperado: ${error.message}`}`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  // La señal mata al comando en curso y el script sigue por su rama de fallo, que rearranca lo
  // que haga falta y libera el bloqueo.
  for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(senal, () => console.error(`${senal}: se cierra por la rama de fallo.`));
  }
  process.exitCode = await principal(process.argv.slice(2), () =>
    crearContexto({ conf: leerConf('/etc/iwana/lan.conf') }),
  );
}
