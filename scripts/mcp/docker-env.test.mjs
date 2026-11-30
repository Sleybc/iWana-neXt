import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { dockerEnv, readDockerContext } from './docker-env.mjs';

test('readDockerContext: lee solo un nombre de contexto válido', () => {
  assert.equal(readDockerContext('A=1\r\n  DOCKER_CONTEXT= desktop-linux \r\n'), 'desktop-linux');
  assert.equal(readDockerContext('DOCKER_CONTEXT="default"'), 'default');
  for (const content of [
    'A=1',
    'DOCKER_CONTEXT=',
    '#DOCKER_CONTEXT=x',
    'DOCKER_CONTEXT=a; rm -rf /',
  ]) {
    assert.equal(readDockerContext(content), undefined, content);
  }
});

test('dockerEnv: hereda el contexto del .env salvo que el proceso traiga el suyo', () => {
  const root = mkdtempSync(join(tmpdir(), 'iwana-mcp-'));
  try {
    const base = { PATH: '/bin', DOCKER_HOST: 'unix:///var/run/docker.sock' };
    assert.equal(dockerEnv(root, base), base, 'sin .env no cambia nada');

    writeFileSync(join(root, '.env'), 'DB_PASSWORD=x\nDOCKER_CONTEXT=desktop-linux\n');
    assert.deepEqual(dockerEnv(root, base), { PATH: '/bin', DOCKER_CONTEXT: 'desktop-linux' });

    const own = { ...base, DOCKER_CONTEXT: 'default' };
    assert.equal(dockerEnv(root, own), own, 'el contexto del proceso prevalece');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
