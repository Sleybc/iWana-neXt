#!/usr/bin/env node
/**
 * Launches the read-only PostgreSQL MCP with the local credential from the
 * canonical env file, mapping IWANA_MCP_DATABASE_URI to the image's DATABASE_URI.
 * The URI is passed through the Docker process environment, never its argv.
 *
 * The image does not exit when its stdin closes, so the launcher removes its own
 * container on EOF or signal, and on start removes those left by a dead launcher.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

import { dockerEnv } from './docker-env.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, '../..');
const credentialPath = join(repoRoot, '.claude', 'mcp-postgres.local.env');
const image =
  'crystaldba/postgres-mcp@sha256:dbbd346860d29f1543e991f30f3284bf4ab5f096d049ecc3426528f20b1b6e6b';
const OWNER_LABEL = 'com.iwana.mcp.postgres-dev.owner';
// Con el sistema en la etiqueta, un PID de otro host (Windows y WSL comparten
// Docker Desktop) nunca se da por muerto.
const HOST = `${hostname()}/${process.platform}`;

export function readCredential(content) {
  const entry = content
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.startsWith('IWANA_MCP_DATABASE_URI='));
  const uri = entry?.slice('IWANA_MCP_DATABASE_URI='.length).trim();
  if (!uri) throw new Error('Falta IWANA_MCP_DATABASE_URI.');

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('IWANA_MCP_DATABASE_URI no es una URI PostgreSQL válida.');
  }
  if (
    parsed.protocol !== 'postgresql:' ||
    decodeURIComponent(parsed.username) !== 'iwana_readonly' ||
    parsed.hostname !== '127.0.0.1' ||
    parsed.port !== '5432' ||
    !parsed.password ||
    !parsed.pathname.slice(1)
  ) {
    throw new Error('IWANA_MCP_DATABASE_URI no corresponde al rol de lectura local.');
  }
  return uri;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

/** Ids cuyo lanzador, de este mismo host, ya no existe. Entrada: `<id> <host>:<pid>`. */
export function orphanIds(psOutput, host, alive) {
  return psOutput.split(/\r?\n/u).flatMap((line) => {
    const [, id, owner, pid] = /^(\S+) (.+):(\d+)$/u.exec(line.trim()) ?? [];
    return owner === host && !alive(Number(pid)) ? [id] : [];
  });
}

function docker(args, env) {
  return spawnSync('docker', args, { env, encoding: 'utf8', timeout: 10_000 });
}

function removeOrphans(env) {
  const format = `{{.ID}} {{.Label "${OWNER_LABEL}"}}`;
  const list = docker(['ps', '--all', '--filter', `label=${OWNER_LABEL}`, '--format', format], env);
  // Si Docker falla aquí, `docker run` lo dirá: la limpieza no impide arrancar.
  const ids = orphanIds(list.stdout ?? '', HOST, isAlive);
  if (ids.length > 0) docker(['rm', '--force', ...ids], env);
}

function main() {
  let uri;
  try {
    uri = readCredential(readFileSync(credentialPath, 'utf8'));
  } catch {
    process.stderr.write(
      'postgres-dev MCP: no se pudo cargar la credencial local. Ejecuta pnpm db:dev:readonly-role.\n',
    );
    process.exitCode = 1;
    return;
  }

  const env = dockerEnv(repoRoot);
  removeOrphans(env);

  const name = `iwana-mcp-postgres-${process.pid}-${randomBytes(4).toString('hex')}`;
  const child = spawn(
    'docker',
    [
      'run',
      '-i',
      '--rm',
      '--name',
      name,
      '--label',
      `${OWNER_LABEL}=${HOST}:${process.pid}`,
      '--network',
      'container:iwana_postgres_dev',
      '--env',
      'DATABASE_URI',
      image,
      '--access-mode=restricted',
    ],
    {
      stdio: ['pipe', 'inherit', 'inherit'],
      env: { ...env, DATABASE_URI: uri },
    },
  );

  const exited = () => child.exitCode !== null || child.signalCode !== null;
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    // El contenedor puede no existir todavía si el cierre llega durante el arranque.
    for (let attempt = 0; attempt < 20 && !exited(); attempt += 1) {
      docker(['rm', '--force', name], env);
      await delay(250);
    }
    if (!exited()) child.kill('SIGKILL');
  };

  // EPIPE si Docker termina antes que el cliente.
  child.stdin.on('error', () => {});
  process.stdin.pipe(child.stdin);
  process.stdin.once('end', stop);
  process.stdin.once('error', stop);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);

  child.once('error', () => {
    process.stderr.write('postgres-dev MCP: no fue posible iniciar Docker.\n');
    process.exitCode = 1;
    process.stdin.destroy();
  });
  child.once('exit', (code) => {
    process.exitCode = stopping ? 0 : (code ?? 1);
    process.stdin.destroy();
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
