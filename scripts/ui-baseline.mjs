/**
 * `pnpm ui:baseline` — línea base decreciente del gate de reutilización de UI
 * (contrato DS lenguaje visual único v2.29 §4.5).
 *
 *   pnpm ui:baseline            baja los números de las tres líneas base; se
 *                               niega (exit 1) si algún número subiría o un
 *                               archivo nuevo apareciera.
 *   pnpm ui:baseline --init     crea las líneas base que NO existen (única vez).
 *   pnpm ui:baseline --report   imprime conteos por regla (U1-U6) y no escribe.
 *
 * El motor es TypeScript (`packages/ui/src/architecture/ui-reuse.engine.ts`) y
 * se carga con el type stripping nativo de Node (>=24).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

// Node avisa de que `packages/ui` no declara `type`; el aviso no aporta nada aquí.
process.removeAllListeners('warning');

const {
  ENABLED_RULES,
  MEASURED_RULES,
  OFF_RULES,
  planBaselineUpdate,
  scanTree,
  summarize,
  toBaseline,
  validateExceptions,
} = await import('../packages/ui/src/architecture/ui-reuse.engine.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGETS = [
  { name: 'portal', scope: 'app', src: 'apps/portal/src' },
  { name: 'web', scope: 'app', src: 'apps/web/src' },
  { name: 'ui', scope: 'ui', src: 'packages/ui/src' },
];

const args = new Set(process.argv.slice(2));
const init = args.has('--init');
const report = args.has('--report');

const readJson = (file, fallback) =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
const format = (baseline) => `${JSON.stringify(baseline, null, 2)}\n`;

let failed = false;
for (const target of TARGETS) {
  const srcDir = path.join(root, target.src);
  const dir = path.join(srcDir, 'architecture');
  const baselinePath = path.join(dir, 'ui-reuse.baseline.json');
  const exceptionsPath = path.join(dir, 'ui-reuse.exceptions.json');
  const tree = scanTree(srcDir, target.scope);

  if (report) {
    console.log(`\n[${target.name}]`);
    for (const row of summarize(tree)) {
      const estado = ENABLED_RULES[target.scope].includes(row.rule)
        ? 'encendida'
        : OFF_RULES.includes(row.rule)
          ? 'apagada'
          : MEASURED_RULES.includes(row.rule)
            ? 'medida'
            : 'n/a';
      console.log(
        `  ${row.rule.padEnd(24)} ${String(row.findings).padStart(6)} en ${String(row.files).padStart(4)} archivos  (${estado})`,
      );
    }
    continue;
  }

  const { exempt } = validateExceptions(
    readJson(exceptionsPath, []),
    tree,
    target.scope,
    new Date(),
  );
  const measured = toBaseline(tree, ENABLED_RULES[target.scope]);

  if (!fs.existsSync(baselinePath)) {
    if (!init) {
      console.error(
        `[${target.name}] no hay línea base; crea la inicial con: pnpm ui:baseline --init`,
      );
      failed = true;
      continue;
    }
    const { next } = planBaselineUpdate(measured, measured, exempt);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(baselinePath, format(next));
    console.log(`[${target.name}] línea base creada`);
    continue;
  }

  const baseline = readJson(baselinePath, {});
  const { next, raises } = planBaselineUpdate(measured, baseline, exempt);
  if (raises.length > 0) {
    failed = true;
    console.error(`[${target.name}] ui:baseline se niega a subir números; corrige el código:`);
    for (const line of raises) console.error(`  ${line}`);
    continue;
  }
  const before = format(baseline);
  const after = format(next);
  if (before === after) console.log(`[${target.name}] sin cambios`);
  else {
    fs.writeFileSync(baselinePath, after);
    console.log(`[${target.name}] línea base actualizada`);
  }
}

process.exit(failed ? 1 : 0);
