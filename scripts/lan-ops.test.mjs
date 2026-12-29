// Artefactos del entorno estable en la LAN (plan docs/plans/2026-11-24-piloto-lan-a-entorno-estable.md,
// fases 1 a 3): firewall DOCKER-USER, CA interna con nameConstraints y unidades systemd.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { crearContexto, principal } from './lan/desplegar-estable.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const lan = join(repo, 'scripts/lan');
const soloLinux =
  process.platform === 'win32' &&
  'los scripts de la LAN solo corren en Linux; en CI corre en Ubuntu';
const run = (cmd, args, env = {}) =>
  spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env } });

test('DOCKER-USER rules open 80/443 to the server IP from the LAN and drop the rest', () => {
  const { status, stdout } = run('bash', [join(lan, 'docker-user-firewall.sh'), 'print']);
  assert.equal(status, 0);
  const rules = stdout.trim().split('\n');
  assert.deepEqual(rules, [
    '-N IWANA-LAN',
    '-A IWANA-LAN -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN',
    '-A IWANA-LAN -i eno1 -p tcp -s 10.0.0.0/24 -m conntrack --ctorigdst 10.0.0.254 --ctorigdstport 80 -j RETURN',
    '-A IWANA-LAN -i eno1 -p tcp -s 10.0.0.0/24 -m conntrack --ctorigdst 10.0.0.254 --ctorigdstport 443 -j RETURN',
    '-A IWANA-LAN -i eno1 -j DROP',
    '-I DOCKER-USER 1 -j IWANA-LAN',
  ]);
});

test('DOCKER-USER script rejects malformed CIDR, IP and interface', () => {
  for (const args of [
    ['--allow', '10.0.0.0/33'],
    ['--allow', '0.0.0.0/0; reboot'],
    ['--server-ip', '10.0.0'],
    ['--iface', 'eno1 -j ACCEPT'],
  ]) {
    const { status } = run('bash', [join(lan, 'docker-user-firewall.sh'), 'print', ...args]);
    assert.equal(status, 2, args.join(' '));
  }
});

test(
  'internal CA is name-constrained, encrypted and refuses out-of-scope names',
  { skip: soloLinux },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'iwana-ca-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const pass = join(dir, 'pass');
    writeFileSync(pass, 'frase-de-prueba');
    const env = { IWANA_CA_PASSFILE: pass };
    const ca = join(lan, 'issue-internal-ca.sh');

    assert.equal(run('bash', [ca, 'ca', join(dir, 'ca')], env).status, 0);
    assert.match(readFileSync(join(dir, 'ca/root-ca.key'), 'utf8'), /BEGIN ENCRYPTED PRIVATE KEY/);
    const ext = run('openssl', [
      'x509',
      '-in',
      join(dir, 'ca/root-ca.crt'),
      '-noout',
      '-ext',
      'nameConstraints',
    ]);
    assert.match(ext.stdout, /critical[\s\S]*Permitted:\s*IP:10\.0\.0\.254\/255\.255\.255\.255/);
    assert.notEqual(
      run('bash', [ca, 'ca', join(dir, 'ca')], env).status,
      0,
      'no sobrescribe la raíz',
    );

    assert.equal(
      run('bash', [ca, 'server', join(dir, 'ca'), join(dir, 'ok'), 'IP:10.0.0.254'], env).status,
      0,
    );
    assert.ok(existsSync(join(dir, 'ok/fullchain.pem')) && existsSync(join(dir, 'ok/privkey.pem')));

    for (const san of ['IP:10.0.0.99', 'DNS:example.com']) {
      const out = join(dir, san.replace(/\W/g, '_'));
      assert.notEqual(run('bash', [ca, 'server', join(dir, 'ca'), out, san], env).status, 0, san);
      assert.ok(!existsSync(join(out, 'privkey.pem')), `${san} no deja material en el destino`);
    }
  },
);

test('systemd units point to versioned scripts and backups fail closed without config', () => {
  const units = readdirSync(join(lan, 'systemd')).filter((f) => /\.(service|timer)$/.test(f));
  assert.ok(units.length >= 7);
  for (const unit of units.filter((f) => f.endsWith('.service'))) {
    const body = readFileSync(join(lan, 'systemd', unit), 'utf8');
    for (const [, script] of body.matchAll(/^Exec\w+=@REPO@\/(\S+)/gm)) {
      assert.ok(existsSync(join(repo, script)), `${unit} → ${script}`);
    }
    assert.match(body, /EnvironmentFile=\/etc\/iwana\/lan\.conf/, unit);
  }
  for (const unit of units.filter((f) => f.endsWith('.timer'))) {
    assert.ok(units.includes(unit.replace('.timer', '.service')), unit);
  }
  const backup = run('bash', [join(lan, 'backup.sh'), 'db'], {
    IWANA_REPO: '',
    IWANA_ENV_FILE: '',
    IWANA_BACKUP_DIR: '',
  });
  assert.notEqual(backup.status, 0);
  for (const script of readdirSync(lan).filter((f) => f.endsWith('.sh'))) {
    assert.equal(run('bash', ['-n', join(lan, script)]).status, 0, script);
  }
});

test(
  'offsite copy pins the SSH host, only adds backups and rejects unsafe config',
  { skip: soloLinux },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'iwana-offsite-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = (name, body, mode) => {
      writeFileSync(join(dir, name), body);
      chmodSync(join(dir, name), mode);
      return join(dir, name);
    };
    file('restic', '#!/bin/sh\nprintf "%s\\n" "$@"\n', 0o755);
    const env = {
      PATH: `${dir}:${process.env.PATH}`,
      IWANA_OFFSITE_SSH: 'iwana-backup@10.8.0.2',
      IWANA_OFFSITE_KEY: file('key', 'x', 0o600),
      IWANA_OFFSITE_KNOWN_HOSTS: file('known', 'x', 0o644),
      RESTIC_PASSWORD_FILE: file('pass', 'x', 0o600),
    };
    const offsite = (arg, extra = {}) =>
      run('bash', [join(lan, 'offsite-restic.sh'), arg], { ...env, ...extra });

    const ok = offsite(dir);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(
      ok.stdout,
      /rclone\.program=ssh .*StrictHostKeyChecking=yes .*iwana-backup@10\.8\.0\.2\n/,
    );
    assert.match(ok.stdout, /\nbackup\n--quiet\n/);
    assert.equal(offsite('forget').status, 2);
    assert.equal(offsite(join(dir, 'no-existe')).status, 2);
    for (const ssh of ['-oProxyCommand=x@h', 'a@h -oProxyCommand=x', 'a@-h']) {
      assert.equal(offsite(dir, { IWANA_OFFSITE_SSH: ssh }).status, 2, ssh);
    }
    assert.equal(offsite(dir, { RESTIC_PASSWORD_FILE: file('open', 'x', 0o644) }).status, 2);
    file('restic', '#!/bin/sh\nexit 7\n', 0o755);
    assert.equal(offsite(dir).status, 7, 'el fallo del destino llega a systemd');
  },
);

test('IP-port proxy config serves portal and files on their own ports', () => {
  const { status, stdout } = run('bash', [join(lan, 'render-nginx-ip-ports.sh')]);
  assert.equal(status, 0);
  assert.doesNotMatch(stdout, /server_name .*REPLACE_ME/);
  assert.equal(stdout.match(/listen 8443 ssl;/g).length, 1);
  assert.equal(stdout.match(/listen 9443 ssl;/g).length, 1);
  assert.doesNotMatch(stdout.slice(stdout.indexOf('listen 8443')), /Host \$host;/);

  const fw = (ports) =>
    run('bash', [join(lan, 'docker-user-firewall.sh'), 'print'], { IWANA_LAN_PORTS: ports });
  assert.match(fw('80 443 8443 9443').stdout, /ctorigdstport 9443 -j RETURN/);
  assert.equal(fw('443 -j ACCEPT').status, 2);
});

test('the health watch targets the portal, not the restricted console', () => {
  for (const file of ['healthwatch.sh', 'systemd/lan.conf.example']) {
    const text = readFileSync(join(lan, file), 'utf8');
    const urls = text.match(/https:\/\/10\.0\.0\.254[^\s)}]*\/health/g);
    assert.ok(urls?.length);
    assert.deepEqual([...new Set(urls)], ['https://10.0.0.254:8443/api/v1/health']);
  }
});

// ── desplegar-estable.mjs, con ejecutor falso: ningún comando llega a Docker, Git ni GitHub ──

const SHA = 'b'.repeat(40);
const NUEVA = SHA.slice(0, 8);
const VIEJA = 'a'.repeat(8);
const SECRETO = 'VALOR-SECRETO-DEL-ENV';
const NGINX = 'server { listen 8443 ssl; }';
const APPS = ['api', 'worker', 'web', 'portal'];

/**
 * Entorno falso. `mundo.fallan` son patrones de comandos que salen con 1 (y sueltan el secreto por
 * stderr, como podría hacerlo Compose); `mundo.conteos` se consume en orden y repite el último.
 */
function estable(t, mundo = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'iwana-despliegue-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const envFile = join(dir, 'stable.env');
  writeFileSync(join(dir, 'nginx.conf'), `${NGINX}\n`);
  writeFileSync(envFile, `DB_PASSWORD=${SECRETO}\nPROXY_NGINX_CONFIG=${join(dir, 'nginx.conf')}\n`);
  const llamadas = [];
  const dichos = [];
  const enMarcha = Object.fromEntries(
    APPS.map((app) => [app, `iwana-stable/${app}:${mundo.etiquetas?.[app] ?? VIEJA}`]),
  );
  const imagenes = new Map(APPS.map((app) => [enMarcha[app], `sha256:v-${app}`]));
  const conteos = [...(mundo.conteos ?? ['public|37\ntenant_demo|247'])];
  const ejecutar = async (comando, args, { env, salida, registro } = {}) => {
    const linea = `${comando} ${args.join(' ')}`;
    llamadas.push({ comando, args, linea, etiqueta: env.IMAGE_TAG, umask: process.umask() });
    const fallo = (mundo.fallan ?? []).some((patron) => patron.test(linea));
    let stdout = '';
    if (comando === 'docker' && args[0] === 'inspect') {
      const app = /iwana_(\w+)_prod/u.exec(args.at(-1))[1];
      if (app === 'postgres') stdout = 'postgres:18.3-alpine';
      else {
        const imagen = enMarcha[app];
        stdout = `${imagen}|running|healthy|0|${imagenes.get(imagen)}`;
      }
    } else if (linea.includes(' config --hash ')) {
      stdout = args
        .at(-1)
        .split(',')
        .map((s) => `${s} hash-${s}`)
        .join('\n');
    } else if (linea.startsWith('docker ps --filter')) {
      const servicio = /compose\.service=([\w-]+)/u.exec(linea)[1];
      stdout = mundo.cambiado === servicio ? 'otro' : `hash-${servicio}`;
    } else if (linea.startsWith('docker image inspect')) {
      const id = imagenes.get(args.at(-1));
      return { code: id ? 0 : 1, stdout: id ?? '', stderr: '' };
    } else if (/ build (\w+)-prod$/u.test(linea)) {
      const nombre = / build (\w+)-prod$/u.exec(linea)[1];
      imagenes.set(`iwana-stable/${nombre}:${NUEVA}`, `sha256:n-${nombre}`);
    } else if (/ up -d /u.test(linea) && !fallo) {
      for (const [, app] of linea.matchAll(/ (api|worker|web|portal)-prod/gu)) {
        enMarcha[app] = `iwana-stable/${app}:${env.IMAGE_TAG}`;
      }
    } else if (linea.includes('psql')) {
      stdout = conteos.length > 1 ? conteos.shift() : conteos[0];
    } else if (comando === 'curl') {
      stdout = args.at(-1).endsWith('10.0.0.1/dashboard') ? '403' : '200';
    } else if (comando === 'docker' && args.includes('curl')) stdout = '200';
    else if (args.includes('-p')) stdout = '1.2.3';
    else if (comando === 'gh') stdout = JSON.stringify(mundo.corrida);
    else if (comando === 'git') {
      if (args[0] === 'clone') mkdirSync(args.at(-1), { recursive: true });
      if (args.includes('rev-parse')) stdout = SHA;
      if (args[0] === 'diff') stdout = mundo.diff ?? 'M\tapps/api/src/main.ts';
      if (args[0] === 'show' && args[1].endsWith('package.json')) stdout = '{"version":"1.2.3"}';
      else if (args[0] === 'show') stdout = mundo.fuente ?? '';
    } else if (comando === 'bash') stdout = `${NGINX}\n`;
    else if (args.some((a) => a.endsWith('ensayo-ca11.mjs'))) {
      writeFileSync(args.at(-1).replace('--informe=', ''), 'Resultado: 93/93 casos');
    }
    if (/nginx -T/u.test(linea)) stdout = `ruido\n# configuration file /etc/nginx/nginx.conf:\n`;
    if (salida) writeFileSync(salida, linea.includes('sha256sum') ? 'abc123  dbiw.dump\n' : stdout);
    if (registro) writeFileSync(registro, fallo ? SECRETO : stdout);
    return { code: fallo ? 1 : 0, stdout, stderr: fallo ? `boom ${SECRETO}` : '' };
  };
  const conf = {
    IWANA_ENV_FILE: envFile,
    IWANA_BACKUP_DIR: join(dir, 'copias'),
    DOCKER_HOST: 'unix:///falso.sock',
    COMPOSE_PROJECT_NAME: 'iwana-falso',
    IWANA_LAN_SERVER_IP: '10.0.0.1',
    IWANA_CA_FILE: join(dir, 'ca.crt'),
    IWANA_HEALTH_URL: 'https://10.0.0.1:8443/api/v1/health',
  };
  const correr = (...argv) =>
    principal(argv, () =>
      crearContexto({
        conf,
        base: dir,
        ejecutar,
        dormir: () => new Promise((listo) => setImmediate(listo)),
        decir: (texto) => dichos.push(texto),
      }),
    );
  const carpeta = () =>
    join(
      dir,
      readdirSync(dir).find((n) => n.startsWith('iwana-release-')),
    );
  const leer = (archivo) => readFileSync(join(carpeta(), archivo), 'utf8');
  /** Prepara de verdad (con el ejecutor falso) y olvida esas llamadas. */
  const preparado = async () => {
    assert.equal(await correr('preparar', SHA), 0, dichos.join('\n'));
    llamadas.length = 0;
  };
  const cambiar = () => correr('cambiar', carpeta(), '--autorizacion=despliega');
  return { dir, mundo, llamadas, dichos, correr, carpeta, leer, preparado, cambiar };
}

/** Lo que cambia el entorno durante la ventana y la reversión, en orden y resumido. */
const movimientos = (llamadas) =>
  llamadas.flatMap(({ args, linea, etiqueta }) => {
    const paso = / (stop|run|up) (.*)$/u.exec(linea);
    if (args[0] === 'compose' && paso) {
      const servicios = paso[2].match(/\b\w+-prod\b/gu) ?? [];
      return [`${paso[1]} ${servicios.join(' ')}${paso[1] === 'up' ? ` @${etiqueta}` : ''}`];
    }
    if (args[0] === 'start') return ['docker start'];
    if (linea.includes('pg_dump')) return ['copia'];
    return [];
  });
const PARADA = 'stop web-prod portal-prod worker-prod api-prod';
const SUBIDA = [`up api-prod @${NUEVA}`, `up worker-prod web-prod portal-prod @${NUEVA}`];
const VUELTA = [`up web-prod portal-prod worker-prod @${VIEJA}`, `up api-prod @${VIEJA}`];
const HASTA_MIGRADOR = [PARADA, 'copia', 'run migrator-prod'];
const bloqueo = (e) => join(e.dir, '.iwana-despliegue.lock');

test('preparar leaves a ready state without stopping anything, reusing its own images', async (t) => {
  const e = estable(t);
  assert.equal(await e.correr('preparar', SHA), 0, e.dichos.join('\n'));
  assert.equal(JSON.parse(e.leer('estado.json')).listo, true);
  assert.match(e.leer('acta.txt'), /Migraciones antes: public 37, tenant_demo 247/);
  assert.match(e.leer('acta.txt'), /Ensayo: no aplica/);
  assert.equal(e.llamadas.filter((c) => / (stop|up) /u.test(c.linea)).length, 0);
  assert.equal(e.llamadas.filter((c) => / build /u.test(c.linea)).length, 5);

  e.llamadas.length = 0;
  assert.equal(await e.correr('preparar', SHA), 0, e.dichos.join('\n'));
  assert.equal(e.llamadas.filter((c) => / build /u.test(c.linea)).length, 0);
  assert.equal(readdirSync(e.dir).filter((n) => n.startsWith('iwana-release-')).length, 1);

  rmSync(join(e.carpeta(), 'estado.json'));
  assert.equal(await e.correr('preparar', SHA), 1);
  assert.match(e.dichos.at(-1), /no se reconstruyen ni se pisan/);
});

test('new migrations are rehearsed on a throwaway database that is always removed', async (t) => {
  const migracion = 'A\tpackages/database/src/migrations/tenant/250_add_column.ts';
  for (const fallan of [[], [/pg_restore --exit-on-error/u]]) {
    const e = estable(t, { diff: migracion, fuente: 'ADD COLUMN x text', fallan });
    assert.equal(await e.correr('preparar', SHA), fallan.length, e.dichos.join('\n'));
    assert.match(e.leer('ensayo.yml'), /network_mode: none/);
    assert.match(e.leer('ensayo.yml'), /tmpfs: \[\/var\/lib\/postgresql\]/);
    // 02-audit ya viene en la copia: si se monta, pg_restore --exit-on-error choca.
    assert.deepEqual(e.leer('ensayo.yml').match(/volumes: .*/gu), [
      'volumes: [./docker/postgres/init/01-create-roles.sh:/docker-entrypoint-initdb.d/01-create-roles.sh:ro]',
    ]);
    assert.doesNotMatch(e.leer('ensayo.yml'), new RegExp(SECRETO));
    assert.equal(e.llamadas.at(-1).linea, `docker rm -f iwana_ensayo_${NUEVA}`);
    assert.equal(JSON.parse(e.leer('estado.json')).listo, fallan.length === 0);
  }
});

test('ADR-107 D3 changes need a green --g65 run of the same SHA', async (t) => {
  for (const mundo of [
    { diff: 'M\tnginx/nginx.prod.conf' },
    { diff: 'M\t.github/workflows/ci.yml' },
    { diff: 'M\tapps/api/Dockerfile' },
    {
      diff: 'A\tpackages/database/src/migrations/tenant/250_x.ts',
      fuente: 'ADD COLUMN x int NOT NULL',
    },
  ]) {
    const corrida = { headSha: SHA, conclusion: 'success', workflowName: 'CI' };
    const e = estable(t, { ...mundo, corrida });
    assert.equal(await e.correr('preparar', SHA), 1, mundo.diff);
    assert.match(e.dichos.at(-1), /ADR-107 D3/);
    assert.equal(e.llamadas.filter((c) => / build /u.test(c.linea)).length, 0);
    assert.equal(await e.correr('preparar', SHA, '--g65=7'), 0, e.dichos.join('\n'));
  }
  for (const corrida of [
    { headSha: 'c'.repeat(40), conclusion: 'success', workflowName: 'CI' },
    { headSha: SHA, conclusion: 'failure', workflowName: 'CI' },
    { headSha: SHA, conclusion: 'success', workflowName: 'E2E Web Admin Smoke' },
  ]) {
    const e = estable(t, { diff: 'M\tdocker-compose.prod.yml', corrida });
    assert.equal(await e.correr('preparar', SHA, '--g65=7'), 1);
    assert.match(e.dichos.at(-1), /no es un CI verde/);
  }
});

test('cambiar runs the window in order, then verificar and revertir use it', async (t) => {
  const e = estable(t);
  await e.preparado();
  assert.equal(await e.cambiar(), 0, e.dichos.join('\n'));
  assert.deepEqual(movimientos(e.llamadas), [...HASTA_MIGRADOR, ...SUBIDA]);
  assert.ok(!existsSync(bloqueo(e)));
  assert.match(e.leer('acta.txt'), /Resultado: desplegado/);

  assert.equal(await e.correr('verificar', e.carpeta()), 0, e.dichos.join('\n'));
  assert.match(e.leer('acta.txt'), /OK CA-11 remoto: 93\/93/);

  e.llamadas.length = 0;
  assert.equal(await e.correr('revertir', e.carpeta(), '--motivo=prueba'), 0);
  assert.deepEqual(movimientos(e.llamadas), VUELTA);
});

test('each window failure takes its own branch and releases the lock', async (t) => {
  const igual = 'public|37\ntenant_demo|247';
  const distinto = 'public|37\ntenant_demo|248';
  const casos = [
    { fallan: [/ stop /u], esperado: [PARADA, 'docker start'] },
    { fallan: [/pg_dump/u], esperado: [PARADA, 'copia', 'docker start'] },
    { fallan: [/pg_restore --list/u], esperado: [PARADA, 'copia', 'docker start'] },
    { fallan: [/run .*migrator-prod/u], esperado: [...HASTA_MIGRADOR, 'docker start'] },
    {
      fallan: [/run .*migrator-prod/u],
      conteos: [igual, igual, distinto],
      esperado: HASTA_MIGRADOR,
    },
    {
      fallan: [/up .*--wait worker-prod web-prod portal-prod$/u],
      esperado: [...HASTA_MIGRADOR, ...SUBIDA, ...VUELTA],
      logs: true,
    },
    {
      fallan: [/up .*--wait api-prod$/u],
      conteos: [igual, igual, distinto],
      esperado: [...HASTA_MIGRADOR, SUBIDA[0]],
      logs: true,
    },
  ];
  for (const caso of casos) {
    const e = estable(t, { conteos: caso.conteos });
    await e.preparado();
    e.mundo.fallan = caso.fallan;
    assert.equal(await e.cambiar(), 1);
    assert.deepEqual(movimientos(e.llamadas), caso.esperado, String(caso.fallan[0]));
    assert.equal(existsSync(join(e.carpeta(), 'fallo-api.log')), Boolean(caso.logs));
    assert.ok(!existsSync(bloqueo(e)), 'el bloqueo se libera');
    assert.doesNotMatch(
      [...e.dichos, e.leer('acta.txt'), e.leer('estado.json')].join('\n'),
      new RegExp(SECRETO),
    );
  }
});

test('a running deployment blocks another, and dry-run changes nothing', async (t) => {
  const e = estable(t);
  await e.preparado();
  writeFileSync(bloqueo(e), '1\n');
  assert.equal(await e.cambiar(), 1);
  assert.match(e.dichos.at(-1), /otro despliegue en curso/);
  assert.ok(existsSync(bloqueo(e)), 'no borra el bloqueo ajeno');
  rmSync(bloqueo(e));

  const antes = e.leer('estado.json') + e.leer('acta.txt');
  e.llamadas.length = 0;
  assert.equal(await e.correr('cambiar', e.carpeta(), '--autorizacion=x', '--dry-run'), 0);
  assert.ok(
    e.llamadas.every((c) => c.comando === 'git' || /^docker (image )?inspect /u.test(c.linea)),
  );
  assert.equal(e.leer('estado.json') + e.leer('acta.txt'), antes);
});

test('revertir refuses once the migration counts changed', async (t) => {
  const e = estable(t, {
    conteos: [
      'public|37\ntenant_demo|247',
      'public|37\ntenant_demo|247',
      'public|37\ntenant_demo|249',
    ],
  });
  await e.preparado();
  assert.equal(await e.cambiar(), 0, e.dichos.join('\n'));
  e.llamadas.length = 0;
  assert.equal(await e.correr('revertir', e.carpeta(), '--motivo=prueba'), 1);
  assert.match(e.dichos.at(-1), /runbook §1\.3 .*§6/);
  assert.deepEqual(movimientos(e.llamadas), []);
});

test('every compose command uses the three files and never touches dependencies', async (t) => {
  const e = estable(t, { diff: 'A\tpackages/database/src/migrations/tenant/250_add.ts' });
  assert.equal(await e.correr('preparar', SHA), 0, e.dichos.join('\n'));
  assert.equal(await e.cambiar(), 0, e.dichos.join('\n'));
  assert.equal(await e.correr('revertir', e.carpeta(), '--motivo=prueba'), 0);
  const composes = e.llamadas.filter((c) => c.args.includes('compose'));
  assert.ok(composes.length > 10);
  for (const { linea } of composes) {
    assert.match(
      linea,
      /compose -f docker-compose\.yml -f docker-compose\.prod\.yml -f docker-compose\.lan-ports\.yml /u,
    );
    assert.doesNotMatch(linea, / down| -v | rm | --build/u);
    if (/ up -d /u.test(linea)) assert.match(linea, / up -d --no-deps --no-build /u);
    // `compose run` no tiene --no-build: preparar comprueba antes que las imágenes existen.
    if (/ run /u.test(linea)) assert.match(linea, / run .*--no-deps /u);
    assert.doesNotMatch(linea, new RegExp(SECRETO));
  }
});

test('rollback keeps separate ups when the previous tags differ', async (t) => {
  const e = estable(t, { etiquetas: { worker: 'd'.repeat(8) } });
  await e.preparado();
  assert.equal(await e.cambiar(), 0, e.dichos.join('\n'));
  e.llamadas.length = 0;
  assert.equal(await e.correr('revertir', e.carpeta(), '--motivo=prueba'), 0);
  assert.deepEqual(movimientos(e.llamadas), [
    `up web-prod @${VIEJA}`,
    `up portal-prod @${VIEJA}`,
    `up worker-prod @${'d'.repeat(8)}`,
    `up api-prod @${VIEJA}`,
  ]);
});

test('preparar stops when a service it never recreates changed in Compose', async (t) => {
  for (const servicio of ['nginx-prod', 'redis', 'minio', 'typesense']) {
    const e = estable(t, { cambiado: servicio });
    assert.equal(await e.correr('preparar', SHA), 1, servicio);
    assert.match(e.dichos.at(-1), new RegExp(`servicio ${servicio} cambió.*§1\\.3.*§5\\.6`, 'u'));
    assert.equal(JSON.parse(e.leer('estado.json')).listo, false);
    assert.ok(!existsSync(bloqueo(e)));
  }
});

test('preparar waits its turn, and clone and CA-11 run with umask 022', async (t) => {
  const previa = process.umask(0o077);
  t.after(() => process.umask(previa));
  const e = estable(t);
  writeFileSync(bloqueo(e), '1\n');
  assert.equal(await e.correr('preparar', SHA), 1);
  assert.match(e.dichos.at(-1), /otro despliegue en curso/);
  assert.equal(e.llamadas.length, 0);
  rmSync(bloqueo(e));

  assert.equal(await e.correr('preparar', SHA), 0, e.dichos.join('\n'));
  assert.equal(await e.cambiar(), 0, e.dichos.join('\n'));
  assert.equal(await e.correr('verificar', e.carpeta()), 0, e.dichos.join('\n'));
  const abiertas = e.llamadas.filter((c) =>
    /^git (clone|-C .* checkout)|ensayo-ca11/u.test(c.linea),
  );
  assert.equal(abiertas.length, 3);
  assert.ok(abiertas.every((c) => c.umask === 0o022));
  assert.equal(process.umask(), 0o077, 'se restaura');
});
