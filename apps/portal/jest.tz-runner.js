/**
 * Corre las pruebas de `jest.tz.config.js` con el navegador en otras zonas (riesgo 39: la hora
 * de la Agenda es la de la empresa, nunca la del navegador). Una corrida de Jest por zona; falla si alguna falla.
 * Lo llama la corrida completa de `pnpm test` y, en CI, el job «Unit tests (portal, zonas horarias)»;
 * `pnpm test:tz <ruta>` filtra solo aquí.
 */
const { spawnSync } = require('node:child_process');

const BROWSER_ZONES = ['America/Los_Angeles', 'Europe/Madrid'];
const extraArgs = process.argv.slice(2);
let failed = false;

for (const zone of BROWSER_ZONES) {
  process.stderr.write(`\n[tz] navegador en ${zone}\n`);
  const result = spawnSync(
    process.execPath,
    [
      require.resolve('jest/bin/jest'),
      '--config',
      'jest.tz.config.js',
      '--maxWorkers=2',
      ...extraArgs,
    ],
    { stdio: 'inherit', env: { ...process.env, IWANA_TEST_TZ: zone } },
  );
  if (result.status !== 0) failed = true;
}

process.exit(failed ? 1 : 0);
