import { readFileSync } from 'fs';
import { join } from 'path';

import notes from './release-notes.json';
import { APP_VERSION, RELEASE_NOTES, type ReleaseNote } from './index';

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const parts = (v: string): [number, number, number] => {
  const [a = 0, b = 0, c = 0] = v.split('.').map(Number);
  return [a, b, c];
};
const compare = (a: string, b: string): number => {
  const [pa, pb] = [parts(a), parts(b)];
  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
};
const pairs = (): [ReleaseNote, ReleaseNote][] =>
  RELEASE_NOTES.slice(1).map((r, i): [ReleaseNote, ReleaseNote] => [
    RELEASE_NOTES[i] as ReleaseNote,
    r,
  ]);

describe('release-notes.json', () => {
  it('tiene al menos una versión publicada', () => {
    expect(RELEASE_NOTES.length).toBeGreaterThan(0);
  });

  it('usa SemVer x.y.z en cada versión', () => {
    for (const r of RELEASE_NOTES) expect(r.version).toMatch(SEMVER);
  });

  it('ordena las versiones de forma estrictamente descendente', () => {
    for (const [newer, older] of pairs()) {
      expect(compare(newer.version, older.version)).toBeGreaterThan(0);
    }
  });

  it('usa fechas ISO válidas y no crecientes', () => {
    for (const r of RELEASE_NOTES) {
      expect(r.date).toMatch(ISO_DATE);
      expect(new Date(`${r.date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(r.date);
    }
    for (const [newer, older] of pairs()) expect(newer.date >= older.date).toBe(true);
  });

  it('exige al menos una novedad no vacía por versión', () => {
    for (const r of RELEASE_NOTES) {
      expect(r.highlights.length).toBeGreaterThan(0);
      for (const h of r.highlights) expect(h.trim()).not.toBe('');
    }
  });

  it('mantiene unreleased como arreglo de textos no vacíos', () => {
    expect(Array.isArray(notes.unreleased)).toBe(true);
    for (const h of notes.unreleased as unknown[]) {
      expect(typeof h).toBe('string');
      expect((h as string).trim()).not.toBe('');
    }
  });

  it('APP_VERSION coincide con la versión de los 10 package.json del sistema', () => {
    const repo = join(__dirname, '../../../..');
    const paths = [
      'package.json',
      ...['api', 'portal', 'web', 'worker'].map((n) => `apps/${n}/package.json`),
      ...['config', 'database', 'shared', 'storage', 'ui'].map((n) => `packages/${n}/package.json`),
    ];
    for (const p of paths) {
      const pkg = JSON.parse(readFileSync(join(repo, p), 'utf8')) as { version: string };
      expect({ p, version: pkg.version }).toEqual({ p, version: APP_VERSION });
    }
  });
});
