/**
 * Entorno para lanzar `docker` contra el mismo Engine que `pnpm dev`: si el `.env`
 * del checkout fija DOCKER_CONTEXT (p. ej. Docker Desktop en Linux) y el proceso
 * no trae uno propio, se hereda, igual que hace scripts/dev.mjs. Del `.env` solo
 * se lee esa clave.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

export function readDockerContext(envContent) {
  const entry = envContent
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.startsWith('DOCKER_CONTEXT='));
  const value = entry
    ?.slice('DOCKER_CONTEXT='.length)
    .trim()
    .replace(/^(['"])(.*)\1$/u, '$2');
  // Un nombre de contexto de Docker; cualquier otra cosa se ignora.
  return value && /^[\w.-]+$/u.test(value) ? value : undefined;
}

/** Aplica dockerEnv al proceso actual: el contexto del .env gana al DOCKER_HOST del shell. */
export function applyDockerEnv(root) {
  const env = dockerEnv(root);
  if (env === process.env) return;
  process.env.DOCKER_CONTEXT = env.DOCKER_CONTEXT;
  delete process.env.DOCKER_HOST;
}

export function dockerEnv(root, env = process.env) {
  if (env.DOCKER_CONTEXT) return env;
  let context;
  try {
    context = readDockerContext(readFileSync(join(root, '.env'), 'utf8'));
  } catch {
    // Sin .env se usa el contexto por defecto.
  }
  if (!context) return env;
  const { DOCKER_HOST: _ignored, ...rest } = env;
  return { ...rest, DOCKER_CONTEXT: context };
}
