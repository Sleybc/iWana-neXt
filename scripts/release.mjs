#!/usr/bin/env node
// Versionado del sistema iWana neXt. Uso: pnpm release <minor|patch|major> [--dry-run]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NOTES_PATH = 'packages/shared/src/release/release-notes.json';
const CHANGELOG_PATH = 'CHANGELOG.md';
const PACKAGE_PATHS = [
  'package.json',
  ...['api', 'portal', 'web', 'worker'].map((n) => `apps/${n}/package.json`),
  ...['config', 'database', 'shared', 'storage', 'ui'].map((n) => `packages/${n}/package.json`),
];
const TARGETS = [NOTES_PATH, CHANGELOG_PATH, ...PACKAGE_PATHS];

export function nextVersion(current, kind) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (!m) throw new Error(`Versión actual inválida: ${current}`);
  const [major, minor, patch] = m.slice(1).map(Number);
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  if (kind === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Tipo de versión inválido: ${kind} (usa minor, patch o major)`);
}

export function applyRelease(notes, kind, date) {
  if (!Array.isArray(notes.releases) || !notes.releases.length) {
    throw new Error('release-notes.json no tiene versiones publicadas en «releases».');
  }
  if (!Array.isArray(notes.unreleased) || !notes.unreleased.length) {
    throw new Error(
      'No hay novedades en «unreleased»: agrega al menos una antes de publicar una versión.',
    );
  }
  if (notes.unreleased.some((h) => typeof h !== 'string' || !h.trim())) {
    throw new Error('Las novedades de «unreleased» deben ser textos no vacíos.');
  }
  if (new Set(notes.unreleased).size !== notes.unreleased.length) {
    throw new Error('Hay novedades repetidas en «unreleased».');
  }
  const version = nextVersion(notes.releases[0].version, kind);
  return {
    version,
    notes: {
      unreleased: [],
      releases: [{ version, date, highlights: [...notes.unreleased] }, ...notes.releases],
    },
  };
}

export function renderChangelog(notes) {
  const header =
    '# Cambios de iWana neXt\n\n' +
    'Generado por `pnpm release` desde packages/shared/src/release/release-notes.json; no editar a mano.\n';
  const sections = notes.releases.map(
    (r) => `## v${r.version} — ${r.date}\n\n${r.highlights.map((h) => `- ${h}`).join('\n')}\n`,
  );
  return [header, ...sections].join('\n');
}

export function bogotaDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(now);
}

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

export function setPackageVersion(raw, version) {
  const pkg = JSON.parse(raw);
  pkg.version = version;
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const kind = args.find((a) => !a.startsWith('--'));
  const fail = (msg) => {
    console.error(`Error: ${msg}`);
    process.exit(1);
  };

  if (!['minor', 'patch', 'major'].includes(kind ?? '')) {
    fail('uso: pnpm release <minor|patch|major> [--dry-run]');
  }
  if (git(['branch', '--show-current']) !== 'main')
    fail('el release solo se hace desde la rama main.');
  const dirty = git(['status', '--porcelain', '--', ...TARGETS]);
  if (dirty) fail(`hay cambios sin commitear en archivos del release:\n${dirty}`);

  const notes = JSON.parse(readFileSync(join(ROOT, NOTES_PATH), 'utf8'));
  let result;
  try {
    result = applyRelease(notes, kind, bogotaDate());
  } catch (e) {
    return fail(e.message);
  }
  const { version } = result;
  const tag = `v${version}`;
  try {
    git(['rev-parse', '-q', '--verify', `refs/tags/${tag}`]);
    return fail(`el tag ${tag} ya existe.`);
  } catch {
    // sin tag previo: es lo esperado
  }

  const files = new Map([
    [NOTES_PATH, `${JSON.stringify(result.notes, null, 2)}\n`],
    [CHANGELOG_PATH, renderChangelog(result.notes)],
  ]);
  for (const p of PACKAGE_PATHS) {
    files.set(p, setPackageVersion(readFileSync(join(ROOT, p), 'utf8'), version));
  }

  if (dryRun) {
    console.log(`Versión siguiente: v${version} (${kind})`);
    console.log(`Fecha: ${result.notes.releases[0].date}`);
    console.log('Novedades:');
    for (const h of result.notes.releases[0].highlights) console.log(`  - ${h}`);
    console.log(`Archivos que cambiarían (${files.size}): ${[...files.keys()].join(', ')}`);
    console.log('Dry run: no se escribió nada.');
    return;
  }

  const paths = [...files.keys()];
  // Prettier colapsa arrays cortos: se formatea aquí para que lint-staged no cambie lo commiteado.
  const prettier = await import('prettier');
  for (const [p, content] of files) {
    const file = join(ROOT, p);
    const options = (await prettier.resolveConfig(file)) ?? {};
    writeFileSync(file, await prettier.format(content, { ...options, filepath: file }));
  }
  const list = paths.join(', ');
  const undo =
    'git restore --source=HEAD --staged --worktree -- <archivos> (descarta los cambios del release en esos archivos)';
  let step = 'git add';
  try {
    git(['add', '--', ...paths]);
    step = 'git commit';
    git(['commit', '-m', `chore(release): v${version}`, '--', ...paths]);
    step = 'git tag';
    git(['tag', '-a', tag, '-m', `iWana neXt ${tag}`]);
  } catch (e) {
    const reason = String(e.stderr ?? '').trim() || String(e.message).split('\n')[0];
    const state =
      step === 'git tag'
        ? [
            `El commit chore(release): v${version} ya existe y el tag ${tag} no.`,
            `Para completarlo, sin deshacer el commit: git tag -a ${tag} -m "iWana neXt ${tag}"`,
          ]
        : [
            step === 'git add'
              ? `Archivos escritos, sin commit ni tag y con el índice posiblemente a medias: ${list}.`
              : `Quedaron modificados y preparados, sin commit ni tag: ${list}.`,
            `Para deshacer: ${undo}.`,
          ];
    fail([`falló ${step}: ${reason}`, ...state].join('\n'));
  }
  console.log(`Release v${version} creado (commit y tag local).`);
  console.log('Siguiente paso: git push --follow-tags (en el tren de ADR-107)');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await main();
