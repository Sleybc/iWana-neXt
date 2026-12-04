import * as fs from 'fs';
import * as path from 'path';

/**
 * ADR-120 ola 8, D-4: ninguna pantalla de Programación decide acceso por tipo de usuario; solo por
 * permisos efectivos. `scheduling-ui.ts` conserva `UserRole` únicamente para reconocer, entre los
 * usuarios listados, a los de campo (no decide el acceso de quien mira).
 */
const DIR = __dirname;
const ALLOWED_USER_ROLE = new Set(['scheduling-ui.ts', 'scheduling-demo-data.ts']);

const SETTINGS_DIR = path.join(DIR, '..', 'settings');
// El panel de eventualidades operativas (WFM) vive en Configuración: mismo criterio.
const SETTINGS_FILES = ['CalendarSettingsClient.tsx', 'OperationalEventualitiesPanel.tsx'];

const productionFiles = [
  ...fs
    .readdirSync(DIR)
    .filter((file) => /\.(ts|tsx)$/.test(file) && !/\.spec\.tsx?$/.test(file))
    .map((file) => path.join(DIR, file)),
  ...SETTINGS_FILES.map((file) => path.join(SETTINGS_DIR, file)),
];

describe('Programación: acceso por permiso y no por tipo de usuario', () => {
  it.each(productionFiles.filter((file) => !ALLOWED_USER_ROLE.has(path.basename(file))))(
    '%s no importa UserRole ni lee el rol de la sesión',
    (file) => {
      const source = fs.readFileSync(file, 'utf8');
      expect(source).not.toMatch(/\bUserRole\b/);
      expect(source).not.toMatch(/\buser\??\.role\b/);
    },
  );
});
