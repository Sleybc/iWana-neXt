/**
 * `pnpm test` del portal: la suite principal recibe los argumentos tal cual y, en la corrida
 * completa, siguen las pruebas con el navegador en otras zonas (`jest.tz-runner.js`). Corren las
 * dos partes y falla si alguna falla. Con una ruta, `-t` o una bandera que no ejecuta pruebas, solo
 * corre la principal; para filtrar en las zonas: `pnpm test:tz <ruta>`. `--sin-zonas` es solo para
 * CI, que corre las zonas en un job aparte.
 */
const { spawnSync } = require('node:child_process');

const VALUE_FLAGS = ['--maxWorkers', '-w', '--shard', '--coverageReporters']; // valor tras un espacio
const SKIP_ZONES = '--sin-zonas';

function plan(argv) {
  // pnpm reenvía el `--` literal
  const args = argv.filter((arg) => arg !== '--' && arg !== SKIP_ZONES);
  const isFilter = args.some(
    (arg, i) =>
      (!arg.startsWith('-') && !VALUE_FLAGS.includes(args[i - 1])) ||
      /^(-t|--testNamePattern|--listTests|--showConfig|--help|--version|--init|--clearCache)\b/.test(
        arg,
      ),
  );
  const skipZones = argv.includes(SKIP_ZONES);
  return { args, skipZones, runZones: !skipZones && !isFilter };
}

function main() {
  const { args, skipZones, runZones } = plan(process.argv.slice(2));
  const run = (script, list) =>
    spawnSync(process.execPath, [script, ...list], { stdio: 'inherit' }).status;
  const suite = run(require.resolve('jest/bin/jest'), args);
  if (suite !== 0 && args.some((arg) => arg.includes('.tz'))) {
    process.stderr.write('Las pruebas *.tz.spec se filtran con `pnpm test:tz <ruta>`.\n');
  }
  if (skipZones) process.stderr.write(`[tz] zonas omitidas por ${SKIP_ZONES}\n`);
  const zones = runZones ? run(require.resolve('./jest.tz-runner.js'), []) : 0;

  process.exit(suite === 0 && zones === 0 ? 0 : 1);
}

module.exports = { plan };
if (require.main === module) main();
