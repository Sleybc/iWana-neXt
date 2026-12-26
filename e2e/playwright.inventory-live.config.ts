import { defineConfig, devices } from '@playwright/test';

/**
 * Recorrido de MOD12 contra un entorno efímero ya levantado. No la usa ningún job de CI: el spec se
 * omite sin las variables `INV_LIVE_*`. Sin trazas, porque guardarían el inicio de sesión.
 */
export default defineConfig({
  testDir: './tests',
  testMatch: /mod12-inventario-live\.spec\.ts/,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    trace: 'off',
    screenshot: 'only-on-failure',
  },
});
