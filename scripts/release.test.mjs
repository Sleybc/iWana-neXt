import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { applyRelease, nextVersion, renderChangelog, setPackageVersion } from './release.mjs';

const base = () => ({
  unreleased: ['Nueva pantalla de novedades.'],
  releases: [{ version: '0.1.0', date: '2026-12-05', highlights: ['Primera versión.'] }],
});

test('nextVersion: patch, minor y major reinician los números menores', () => {
  assert.equal(nextVersion('0.1.0', 'patch'), '0.1.1');
  assert.equal(nextVersion('0.1.3', 'minor'), '0.2.0');
  assert.equal(nextVersion('0.9.4', 'major'), '1.0.0');
});

test('nextVersion: un tipo o versión inválidos lanzan', () => {
  assert.throws(() => nextVersion('0.1.0', 'otro'), /inválido/);
  assert.throws(() => nextVersion('0.1', 'patch'), /inválida/);
});

test('applyRelease: mueve unreleased a la cabeza y lo vacía sin mutar la entrada', () => {
  const input = base();
  const { version, notes } = applyRelease(input, 'minor', '2026-12-10');
  assert.equal(version, '0.2.0');
  assert.deepEqual(notes.unreleased, []);
  assert.deepEqual(notes.releases[0], {
    version: '0.2.0',
    date: '2026-12-10',
    highlights: ['Nueva pantalla de novedades.'],
  });
  assert.equal(notes.releases[1].version, '0.1.0');
  assert.equal(input.unreleased.length, 1);
});

test('applyRelease: rechaza unreleased vacío', () => {
  assert.throws(
    () => applyRelease({ ...base(), unreleased: [] }, 'patch', '2026-12-10'),
    /unreleased/,
  );
});

test('renderChangelog: cabecera y versiones de la más reciente a la más antigua', () => {
  const { notes } = applyRelease(base(), 'patch', '2026-12-10');
  const out = renderChangelog(notes);
  assert.ok(out.startsWith('# Cambios de iWana neXt\n\nGenerado por `pnpm release`'));
  assert.ok(out.includes('no editar a mano.'));
  assert.ok(out.indexOf('## v0.1.1 — 2026-12-10') < out.indexOf('## v0.1.0 — 2026-12-05'));
  assert.ok(out.includes('- Nueva pantalla de novedades.'));
  assert.ok(out.endsWith('\n'));
});

test('applyRelease: rechaza frases no texto, vacías o repetidas y releases vacío', () => {
  const bad = (unreleased) => () => applyRelease({ ...base(), unreleased }, 'patch', '2026-12-10');
  assert.throws(bad([42]), /no vacíos/);
  assert.throws(bad(['  ']), /no vacíos/);
  assert.throws(bad(['a', 'a']), /repetidas/);
  assert.throws(
    () => applyRelease({ unreleased: ['a'], releases: [] }, 'patch', '2026-12-10'),
    /releases/,
  );
});

test('setPackageVersion: cambia solo version y conserva el resto y el salto final', () => {
  const raw = '{\n  "name": "x",\n  "version": "0.1.0",\n  "private": true\n}\n';
  assert.equal(
    setPackageVersion(raw, '0.2.0'),
    '{\n  "name": "x",\n  "version": "0.2.0",\n  "private": true\n}\n',
  );
});

test('release: si git commit falla, sale ≠ 0, no crea el tag y el restore indicado deja el árbol limpio', () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(join(tmpdir(), 'release-fail-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const put = (rel, content) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  };
  try {
    mkdirSync(join(dir, 'scripts'));
    copyFileSync(join(repoRoot, 'scripts/release.mjs'), join(dir, 'scripts/release.mjs'));
    // Prettier se resuelve desde node_modules; 'junction' no exige privilegios en Windows.
    symlinkSync(join(repoRoot, 'node_modules'), join(dir, 'node_modules'), 'junction');
    const pkg = '{\n  "name": "x",\n  "version": "0.1.0"\n}\n';
    const dirs = ['.', ...['api', 'portal', 'web', 'worker'].map((n) => 'apps/' + n)];
    dirs.push(...['config', 'database', 'shared', 'storage', 'ui'].map((n) => 'packages/' + n));
    for (const d of dirs) put(d + '/package.json', pkg);
    const notes = {
      unreleased: ['Frase de prueba.'],
      releases: [{ version: '0.1.0', date: '2026-12-05', highlights: ['Primera versión.'] }],
    };
    put('packages/shared/src/release/release-notes.json', JSON.stringify(notes, null, 2) + '\n');
    put('CHANGELOG.md', renderChangelog(notes));
    put('.gitignore', 'node_modules\n');
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@example.test');
    git('config', 'user.name', 'test');
    git('config', 'core.autocrlf', 'false');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    const hook = join(dir, '.git/hooks/pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "hook de prueba: rechazado" >&2\nexit 1\n');
    chmodSync(hook, 0o755);

    const run = spawnSync('node', ['scripts/release.mjs', 'patch'], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /hook de prueba: rechazado/);
    assert.match(run.stderr, /--source=HEAD --staged --worktree/);
    assert.equal(git('tag'), '');
    assert.notEqual(git('status', '--porcelain'), '');

    git('restore', '--source=HEAD', '--staged', '--worktree', '--', '.');
    assert.equal(git('status', '--porcelain'), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
