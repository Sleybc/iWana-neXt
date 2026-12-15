/**
 * `pnpm test` del portal: la suite principal recibe los argumentos tal cual y, en la corrida
 * completa, siguen las pruebas con el navegador en otras zonas (`jest.tz-runner.js`). Corren las
 * dos partes y falla si alguna falla. Con una ruta, `-t` o una bandera que no ejecuta pruebas, solo
 * corre la principal; para filtrar en las zonas: `pnpm test:tz <ruta>`.
 */
const { spawnSync } = require('node:child_process');

const args = process.argv.slice(2).filter((arg) => arg !== '--'); // pnpm reenvía el `--` literal
const VALUE_FLAGS = ['--maxWorkers', '-w', '--shard', '--coverageReporters']; // valor tras un espacio
const isFilter = args.some(
  (arg, i) =>
    (!arg.startsWith('-') && !VALUE_FLAGS.includes(args[i - 1])) ||
    /^(-t|--testNamePattern|--listTests|--showConfig|--help|--version|--init|--clearCache)\b/.test(
      arg,
    ),
);

const run = (script, list) =>
  spawnSync(process.execPath, [script, ...list], { stdio: 'inherit' }).status;
const main = run(require.resolve('jest/bin/jest'), args);
if (main !== 0 && args.some((arg) => arg.includes('.tz'))) {
  process.stderr.write('Las pruebas *.tz.spec se filtran con `pnpm test:tz <ruta>`.\n');
}
const zones = isFilter ? 0 : run(require.resolve('./jest.tz-runner.js'), []);

process.exit(main === 0 && zones === 0 ? 0 : 1);
