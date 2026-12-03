import { readdirSync, readFileSync, statSync } from 'fs';
import { join, resolve } from 'path';

/**
 * Guardia de arquitectura (ADR-120 ola 3, hallazgo B7-3): Organización NO importa entidades de
 * access-control ni de users. El acceso por sede se pregunta por `IPermissionInSiteReadPort`
 * (puerto tipado de access-control); las decoraciones, guards y servicios públicos del módulo sí
 * pueden importarse. Importar entidades de acceso desde `@iwana/db` o `*\/entities/*` no.
 */

const ORGANIZATION_DIR = resolve(__dirname, '..');

const FORBIDDEN_IMPORT_PATTERNS: RegExp[] = [
  /from\s+['"][^'"]*(access-control|users)\/entities[^'"]*['"]/,
  /import\s+\{[^}]*\b(User|UserAccessProfile|AccessProfile|AccessProfilePermission|AccessPermissionCatalog)\b[^}]*\}\s+from\s+['"]@iwana\/db['"]/,
];

function collectTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      if (entry === 'tests') {
        continue;
      }
      files.push(...collectTsFiles(fullPath));
    } else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('Boundary Organización -> access-control/users (arquitectura)', () => {
  it('ningún archivo de producción de modules/organization importa entidades de acceso o usuarios', () => {
    const offenders = collectTsFiles(ORGANIZATION_DIR)
      .filter((file) =>
        FORBIDDEN_IMPORT_PATTERNS.some((pattern) => pattern.test(readFileSync(file, 'utf8'))),
      )
      .map((file) => file.replace(ORGANIZATION_DIR, 'modules/organization'));

    expect(offenders).toEqual([]);
  });

  it('detecta una violación simulada (auto-verificación del guard)', () => {
    const relative = `import { User } from '../../users/entities/user.entity';`;
    const barrel = `import { OrganizationSite, UserAccessProfile } from '@iwana/db';`;
    const allowed = `import { OrganizationSite } from '@iwana/db';`;
    expect(FORBIDDEN_IMPORT_PATTERNS.some((p) => p.test(relative))).toBe(true);
    expect(FORBIDDEN_IMPORT_PATTERNS.some((p) => p.test(barrel))).toBe(true);
    expect(FORBIDDEN_IMPORT_PATTERNS.some((p) => p.test(allowed))).toBe(false);
  });
});
