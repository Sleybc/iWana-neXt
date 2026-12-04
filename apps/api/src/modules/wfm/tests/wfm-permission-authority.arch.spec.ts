import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * ADR-120 ola 8 (D-1, SR8-08): en WFM decide el permiso, nunca la categoría de quien llama.
 * Ningún archivo de producción del módulo lee `actor.role`, declara `@Roles` ni compara contra
 * `UserRole`. Solo se admite el rol del usuario destino: `isPlatformOnlyRole(user.role)` (ADR-061)
 * y su copia en la respuesta de responsables elegibles.
 */
const WFM_ROOT = join(__dirname, '..');
const ALLOWED_TARGET_USER_ROLE = [/isPlatformOnlyRole\(user\.role\)/u, /^\s*role: user\.role,$/u];

/** Líneas que deciden por la categoría de quien llama. */
function roleDecisions(source: string): string[] {
  return source
    .split('\n')
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(
      ({ line }) =>
        /\bactor\.role\b|@Roles\(|\bRESTRICTED_ROLES\b|\bUserRole\.[A-Z]/u.test(line) ||
        (/\.role\b/u.test(line) && !ALLOWED_TARGET_USER_ROLE.some((rule) => rule.test(line))),
    )
    .map(({ line, number }) => `${number}: ${line.trim()}`);
}

function productionFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'tests' ? [] : productionFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('WFM: el permiso es la única autoridad (ADR-120 ola 8)', () => {
  const files = productionFiles(WFM_ROOT);

  it('escanea los controladores y servicios del módulo', () => {
    expect(files.some((file) => file.endsWith('wfm.controller.ts'))).toBe(true);
    expect(files.some((file) => file.endsWith('visit-requests.service.ts'))).toBe(true);
  });

  it('ningún `actor.role`, `@Roles` ni comparación con `UserRole.*`; solo el rol del usuario destino', () => {
    const offenders = files.flatMap((file) =>
      roleDecisions(readFileSync(file, 'utf8')).map((hit) => `${relative(WFM_ROOT, file)}:${hit}`),
    );
    expect(offenders).toEqual([]);
  });

  it('WFM no importa ExpedienteService ni ExpedientesModule: lee el nombre por el puerto de CRM (B-11)', () => {
    const offenders = files.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => /\b(ExpedienteService|ExpedientesModule)\b/u.test(line))
        .map((line) => `${relative(WFM_ROOT, file)}: ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });

  it('detecta una decisión por rol sembrada y admite el rol del usuario destino', () => {
    expect(
      roleDecisions(
        [
          "if (actor.role === 'SALES') throw new ForbiddenException('');",
          '@Roles(UserRole.ADMIN)',
          'const allowed = [UserRole.NOC].includes(role);',
          'if (jwt.role) return;',
        ].join('\n'),
      ),
    ).toHaveLength(4);
    expect(
      roleDecisions(['      !isPlatformOnlyRole(user.role)', '      role: user.role,'].join('\n')),
    ).toEqual([]);
  });
});
