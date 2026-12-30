import { existsSync, readFileSync } from 'node:fs';
import { platform } from 'node:os';

import { defineConfig, devices } from '@playwright/test';

import { loadWorkspaceEnv } from './load-env';
import { portalOrigin, portalPort } from './portal-origin';

// Antes de leer cualquier process.env: sin esto las specs que dependen de
// variables de entorno se saltaban siempre (ver load-env.ts).
loadWorkspaceEnv();

const browserOverride = process.env.IWANA_PORTAL_E2E_BROWSER;

function shouldUseSystemChrome(): boolean {
  if (browserOverride === 'chrome') {
    return true;
  }

  if (browserOverride === 'chromium') {
    return false;
  }

  if (process.env.CI === 'true' || platform() !== 'linux') {
    return false;
  }

  const hasGoogleChrome =
    existsSync('/usr/bin/google-chrome') || existsSync('/usr/bin/google-chrome-stable');

  if (!hasGoogleChrome || !existsSync('/etc/os-release')) {
    return false;
  }

  const osRelease = readFileSync('/etc/os-release', 'utf8');
  const isUbuntu = /^ID=ubuntu$/m.test(osRelease);
  const isUnsupportedUbuntu = /^VERSION_ID="?26\.04"?$/m.test(osRelease);

  return isUbuntu && isUnsupportedUbuntu;
}

const useSystemChrome = shouldUseSystemChrome();
const markerReporterPath = process.env.E2E_MARKER_REPORTER_PATH;
const jsonReportPath = process.env.PLAYWRIGHT_JSON_OUTPUT_NAME;
// Solo el job «E2E portal» (red simulada) la activa. R4.1 usa este config con API
// real y credenciales efímeras: nunca genera trazas por aquí, ni heredando la
// variable, porque siempre fija E2E_MARKER_REPORTER_PATH.
const retainFailureTrace = process.env.IWANA_PORTAL_E2E_TRACE === '1' && !markerReporterPath;
const PORTAL_ORIGIN = portalOrigin();

export default defineConfig({
  testDir: './tests',
  testMatch: /portal-.*\.spec\.ts/,
  // Con la CPU frenada, el límite por prueba crece igual; el de cada `expect` no, para cazar carreras.
  timeout: 30_000 * (Number(process.env.PREPUSH_CPU_THROTTLE) || 1),
  expect: {
    timeout: 10_000,
  },
  // Un `test.only` olvidado no pasa en verde en CI.
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: false,
  workers: 1,
  reporter:
    markerReporterPath && jsonReportPath
      ? [['list'], ['json', { outputFile: jsonReportPath }], [markerReporterPath]]
      : [['list']],
  use: {
    baseURL: PORTAL_ORIGIN,
    trace: retainFailureTrace ? 'retain-on-failure' : 'on-first-retry',
    screenshot: 'only-on-failure',
    video: useSystemChrome ? 'off' : 'retain-on-failure',
  },
  webServer: {
    // La suite corre contra un build standalone de producción. Así, los mocks
    // page.route no activan el indicador de caché de Next dev en las capturas.
    // El wrapper conserva el bind a loopback y copia los assets al standalone.
    command: `node ../scripts/next-standalone-e2e.mjs --port ${portalPort()}`,
    url: PORTAL_ORIGIN,
    // No se reutiliza un servidor existente: podría ser next dev y contaminar
    // las capturas con el indicador de desarrollo.
    reuseExistingServer: false,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      IWANA_DISABLE_CACHE_COMPONENTS: '0',
      NEXT_PUBLIC_PORTAL_API_URL: '',
    },
    timeout: 300_000,
  },
  projects: [
    {
      name: useSystemChrome ? 'google-chrome-local' : 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(useSystemChrome ? { channel: 'chrome' as const } : {}),
      },
    },
  ],
});
