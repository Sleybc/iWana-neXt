/**
 * Comprobaciones de gates sobre un archivo, compartidas por los hooks de Claude Code y por
 * scripts/check-staged.mjs (pre-commit). Cada una devuelve el texto del hallazgo o
 * undefined. Las rutas llegan normalizadas a barras `/`.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const PII_SCOPE = /(^|\/)apps\/(api|worker)\/src\/.+(?<!\.spec)\.ts$/;
const CALL = /\b(this\.logger|logger|console)\.(log|info|warn|error|debug|verbose)\(/;
const PII =
  /(email|phone|telefono|documentNumber|document_number|password|address|direccion|fullName|firstName|lastName)/i;

/**
 * Gate «No PII in logs» de AGENTS.md. Señala llamadas a logger/console de apps/api y
 * apps/worker que interpolan campos personales. Loguear el id del registro sí está
 * permitido. Analiza línea por línea: una llamada partida en varias líneas se le escapa;
 * el gate completo sigue en gate-verifier.
 */
export function piiLogFinding(file, projectDir) {
  if (!PII_SCOPE.test(file) || !existsSync(resolve(projectDir, file))) return undefined;
  const hits = readFileSync(resolve(projectDir, file), 'utf8')
    .split('\n')
    .flatMap((line, index) => {
      if (!CALL.test(line)) return [];
      const expressions = [...line.matchAll(/\$\{([^}]+)\}/g)].map((match) => match[1]);
      return expressions.some((expression) => PII.test(expression))
        ? [`${index + 1}: ${line.trim()}`]
        : [];
    });
  if (hits.length === 0) return undefined;
  return `Posible PII en logs (${file}); loguea el id, no el dato personal:\n${hits.join('\n')}`;
}

const TENANT = 'packages/database/src/migrations/tenant';
const MIGRATION = /packages\/database\/src\/migrations\/tenant\/\d{3}_[a-z0-9_]+\.ts$/;

/**
 * Gate «Migrations reversible» de AGENTS.md: toda migración tenant NNN_*.ts debe tener
 * down() y estar registrada en runner.ts (import + TENANT_MIGRATIONS).
 */
export function tenantMigrationFinding(file, projectDir) {
  if (!MIGRATION.test(file) || !existsSync(resolve(projectDir, file))) return undefined;
  const fileName = basename(file, '.ts');
  const source = readFileSync(resolve(projectDir, file), 'utf8');
  const runner = readFileSync(join(projectDir, TENANT, 'runner.ts'), 'utf8');
  const className = source.match(/export class (\w+)/)?.[1];
  const registry = runner.slice(runner.indexOf('TENANT_MIGRATIONS'));

  const errors = [];
  if (!/async\s+down\s*\(/.test(source)) errors.push('falta un down() reversible');
  if (!runner.includes(`'./${fileName}'`))
    errors.push(`falta el import './${fileName}' en runner.ts`);
  if (!className) errors.push('no exporta ninguna clase de migración');
  else if (!new RegExp(`\\b${className}\\b`).test(registry)) {
    errors.push(`${className} no está en TENANT_MIGRATIONS`);
  }
  if (errors.length === 0) return undefined;
  return `Migración tenant ${fileName}: ${errors.join('; ')}.`;
}

const CONTRACT = 'packages/shared/src/contracts/operations/execution-orders.ts';
const SKIPS = 'apps/api/integration-expected-skips.json';

export function affectsRejectionCoverage(file) {
  return file.endsWith(CONTRACT) || file.endsWith(SKIPS) || file.endsWith('.integration.spec.ts');
}

/**
 * Norma del CTO (2026-10-08) para MOD11↔MOD12: cada código de
 * INVENTORY_CONSUMPTION_REJECTION_REASON_CODES necesita al menos un *.integration.spec.ts
 * (Postgres + Redis reales) que lo nombre. Comprueba presencia; que el test pase y recorra
 * el flujo completo lo verifica el skill iwana-matriz-motivos. Una spec listada en
 * apps/api/integration-expected-skips.json siempre se omite en CI: no cuenta.
 */
export function rejectionCoverageFinding(projectDir) {
  const contractPath = join(projectDir, CONTRACT);
  if (!existsSync(contractPath)) return undefined;

  const list =
    readFileSync(contractPath, 'utf8').match(
      /INVENTORY_CONSUMPTION_REJECTION_REASON_CODES\s*=\s*\[([^\]]*)\]/,
    )?.[1] ?? '';
  const codes = [...list.matchAll(/'([A-Z_]+)'/g)].map((match) => match[1]);

  const skipsPath = join(projectDir, SKIPS);
  const skipped = new Set(
    existsSync(skipsPath)
      ? (JSON.parse(readFileSync(skipsPath, 'utf8')).expectedSkips ?? []).map((entry) => entry.spec)
      : [],
  );

  const specs = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '*.integration.spec.ts'],
    { cwd: projectDir, encoding: 'utf8' },
  )
    .split('\n')
    // `git ls-files` aún lista lo borrado sin poner en stage.
    .filter((path) => path && !skipped.has(path) && existsSync(join(projectDir, path)))
    .map((path) => readFileSync(join(projectDir, path), 'utf8'));

  const missing = codes.filter((code) => !specs.some((source) => source.includes(code)));
  if (missing.length === 0) return undefined;
  return (
    `Motivos de rechazo sin test integrado que corra en CI (Postgres + Redis reales): ${missing.join(', ')}. ` +
    'Norma del CTO 2026-10-08: un *.integration.spec.ts por motivo, fuera de integration-expected-skips.json.'
  );
}
