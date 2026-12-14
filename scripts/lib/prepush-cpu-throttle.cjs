/**
 * Precarga (`NODE_OPTIONS=--require …`) del modo estrés de `pnpm prepush --stress`:
 * en cada worker de Playwright ralentiza la CPU de toda página Chromium con
 * `Emulation.setCPUThrottlingRate` (CDP), para que una espera mal anclada falle
 * en local como falla en CI bajo carga. No toca los specs ni las configs.
 *
 * Solo actúa en los procesos hijo de Playwright (`playwright/lib/common/process.js`;
 * `TEST_WORKER_INDEX` aún no existe al precargar) y con `PREPUSH_CPU_THROTTLE` > 1;
 * en cualquier otro proceso (Next, pnpm, el runner) no hace nada.
 */
'use strict';

const rate = Number(process.env.PREPUSH_CPU_THROTTLE);

const isPlaywrightChild = /[\\/]playwright[\\/]lib[\\/]common[\\/]process\.js$/u.test(
  process.argv[1] ?? '',
);

if (isPlaywrightChild && Number.isFinite(rate) && rate > 1) {
  const { createRequire } = require('node:module');
  const fromTest = createRequire(require.resolve('@playwright/test', { paths: [process.cwd()] }));
  const fromPlaywright = createRequire(fromTest.resolve('playwright'));
  const { chromium } = fromPlaywright('playwright-core');

  const throttle = async (page) => {
    try {
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setCPUThrottlingRate', { rate });
    } catch {
      // Página cerrada antes de aplicar el límite: no hay nada que ralentizar.
    }
  };

  const patchContext = (context) => {
    const newPage = context.newPage.bind(context);
    context.newPage = async (...args) => {
      const page = await newPage(...args);
      await throttle(page);
      return page;
    };
    // Ventanas emergentes y pestañas que abre la propia página.
    context.on('page', (page) => void throttle(page));
    return context;
  };

  const browserType = Object.getPrototypeOf(chromium);
  const launch = browserType.launch;
  browserType.launch = async function launchThrottled(...args) {
    const browser = await launch.apply(this, args);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...contextArgs) => patchContext(await newContext(...contextArgs));
    return browser;
  };
}
