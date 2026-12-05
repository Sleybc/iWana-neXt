import assert from 'node:assert/strict';
import test from 'node:test';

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
