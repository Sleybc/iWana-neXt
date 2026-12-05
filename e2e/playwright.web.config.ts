import { defineConfig, devices } from '@playwright/test';

import { loadWorkspaceEnv } from './load-env';

// Antes de leer cualquier process.env: sin esto las specs que dependen de
// variables de entorno se saltaban siempre (ver load-env.ts).
loadWorkspaceEnv();

const chromiumExecutablePath = process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'];

// Por defecto, la consola corre con `next dev` en el 3001. `E2E_WEB_PORT` mueve el puerto
// cuando `pnpm dev` ya lo ocupa (como `E2E_PORTAL_PORT` en el portal): sirve un build de
// producción propio, sin reutilizar el servidor de otro y sin tocar el `.next/dev` del dev.
const webPort = process.env['E2E_WEB_PORT']?.trim() || '3001';
if (!/^\d+$/.test(webPort) || Number(webPort) < 1 || Number(webPort) > 65535) {
  throw new Error(`E2E_WEB_PORT inválido: ${webPort}`);
}
const customPort = webPort !== '3001';
const webOrigin = `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: './tests',
  // Incluye specs legados con prefijo web- y nuevos specs organizados por carpeta.
  testMatch: [/web-.*\.spec\.ts/, /web\/.*\.spec\.ts/],
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  // Contra API real, dos workers competirían por el mismo código TOTP de plataforma.
  ...(process.env['E2E_PLATFORM_TOTP_SECRET'] ? { workers: 1 } : {}),
  reporter: [['list']],
  use: {
    baseURL: webOrigin,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: chromiumExecutablePath ? 'off' : 'retain-on-failure',
    ...(chromiumExecutablePath
      ? { launchOptions: { executablePath: chromiumExecutablePath } }
      : {}),
  },
  webServer: {
    command: customPort
      ? `pnpm --filter @iwana/web build && pnpm --filter @iwana/web exec next start -H 127.0.0.1 -p ${webPort}`
      : 'pnpm --filter @iwana/web dev',
    url: webOrigin,
    reuseExistingServer: !customPort,
    // Misma razón que portal (OLA1-b C-4): same-origin `/api/v1` en E2E.
    env: {
      ...process.env,
      NEXT_PUBLIC_WEB_API_URL: '',
      // Playwright fija NODE_ENV=test y `next build` falla así; el build propio va en producción.
      ...(customPort ? { NODE_ENV: 'production' } : {}),
    },
    timeout: customPort ? 300_000 : 120_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
