#!/usr/bin/env node
/**
 * Lanza el MCP de Redis de desarrollo en solo lectura (usuario ACL iwana_readonly)
 * contra el Engine de Docker donde corre `pnpm dev`. La credencial viaja por
 * --env-file, nunca por argv. La imagen expone escrituras: la barrera es el ACL.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { dockerEnv } from './docker-env.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');
const credentialPath = join(repoRoot, '.claude', 'mcp-redis.local.env');
const image = 'mcp/redis@sha256:e886a7e9990a084a20d46adcea8e7c89d539271f1b453ffabdce4c3f96f27fa0';

if (!existsSync(credentialPath)) {
  process.stderr.write(
    'redis-dev MCP: falta la credencial local. Ejecuta pnpm dev:redis-readonly-user.\n',
  );
  process.exitCode = 1;
} else {
  const child = spawn(
    'docker',
    [
      'run',
      '-i',
      '--rm',
      '--network',
      'container:iwana_redis_dev',
      '--env-file',
      credentialPath,
      image,
    ],
    { stdio: 'inherit', env: dockerEnv(repoRoot) },
  );
  child.once('error', () => {
    process.stderr.write('redis-dev MCP: no fue posible iniciar Docker.\n');
    process.exitCode = 1;
  });
  child.once('exit', (code, signal) => {
    process.exitCode = signal ? 1 : (code ?? 1);
  });
}
