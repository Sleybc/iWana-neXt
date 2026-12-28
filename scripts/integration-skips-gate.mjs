// Gate de omisiones de integración, común a la API y al worker (.github/workflows/ci.yml).
// Jest sale en verde si una suite se omite entera con `describe.skip`; aquí es rojo salvo que
// esté declarada, con motivo, en el JSON de omisiones esperadas del paquete.
//
// Uso: node scripts/integration-skips-gate.mjs --label worker --source apps/worker/src \
//        --suffix .integration.spec.ts --report <jest.json> --expected <omisiones.json>
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

async function listSpecs(directory, suffix) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return listSpecs(entryPath, suffix);
      return entry.isFile() && entry.name.endsWith(suffix) ? [entryPath] : [];
    }),
  );
  return nested.flat();
}

/**
 * `sourceDir` es relativo a `repositoryRoot` y prefija las rutas declaradas. Lanza si no puede
 * leer el reporte o la lista; el resto de fallos vuelven en `errors`.
 */
export async function checkIntegrationSkips({
  repositoryRoot = process.cwd(),
  sourceDir,
  sourceRoot = path.join(repositoryRoot, sourceDir),
  suffix,
  reportPath,
  expectedSkipsPath,
}) {
  const relative = (filePath) =>
    path.relative(repositoryRoot, path.resolve(repositoryRoot, filePath)).split(path.sep).join('/');

  let report;
  let manifest;
  try {
    [report, manifest] = await Promise.all([
      readFile(reportPath, 'utf8').then(JSON.parse),
      readFile(expectedSkipsPath, 'utf8').then(JSON.parse),
    ]);
  } catch (error) {
    throw new Error(
      `No se pudo leer el reporte o la lista de omisiones esperadas: ${error.message}`,
    );
  }

  const expectedEntries = manifest.expectedSkips;
  if (!Array.isArray(expectedEntries)) {
    throw new Error(
      `${path.basename(expectedSkipsPath)} debe definir expectedSkips como una lista.`,
    );
  }

  const errors = [];
  const expectedBySpec = new Map();
  for (const entry of expectedEntries) {
    if (
      !entry ||
      typeof entry.spec !== 'string' ||
      !entry.spec.startsWith(`${sourceDir}/`) ||
      !entry.spec.endsWith(suffix) ||
      typeof entry.reason !== 'string' ||
      entry.reason.trim().length === 0
    ) {
      errors.push(
        `Cada omisión esperada necesita ruta ${sourceDir}/**/*${suffix} y motivo no vacío.`,
      );
      continue;
    }
    if (expectedBySpec.has(entry.spec)) errors.push(`Omisión esperada duplicada: ${entry.spec}`);
    expectedBySpec.set(entry.spec, entry.reason.trim());
  }

  const discovered = new Set((await listSpecs(sourceRoot, suffix)).map(relative));
  if (discovered.size === 0) errors.push(`No se encontró ninguna spec *${suffix} en ${sourceDir}.`);

  const results = new Map(
    (report.testResults ?? []).map((testResult) => [relative(testResult.name), testResult]),
  );

  // Omitidas enteras: ausentes del reporte o sin ningún caso ejecutado.
  const omitted = new Set();
  for (const spec of discovered) {
    const result = results.get(spec);
    const assertions = result?.assertionResults ?? [];
    if (
      !result ||
      result.status === 'skipped' ||
      (assertions.length > 0 &&
        assertions.every((assertion) => ['pending', 'todo'].includes(assertion.status)))
    ) {
      omitted.add(spec);
    }
  }

  for (const spec of omitted) {
    if (!expectedBySpec.has(spec)) errors.push(`Omisión completa no declarada: ${spec}`);
  }
  for (const spec of expectedBySpec.keys()) {
    if (!discovered.has(spec)) errors.push(`La omisión declarada ya no existe: ${spec}`);
    else if (!omitted.has(spec)) {
      errors.push(`La omisión declarada ya ejecuta tests; retire la excepción: ${spec}`);
    }
  }

  return { errors, results, discovered, omitted };
}

async function main() {
  const { values } = parseArgs({
    options: {
      label: { type: 'string' },
      source: { type: 'string' },
      suffix: { type: 'string' },
      report: { type: 'string' },
      expected: { type: 'string' },
    },
  });
  for (const name of ['label', 'source', 'suffix', 'report', 'expected']) {
    if (!values[name]) throw new Error(`Falta --${name}.`);
  }

  const { errors, results, discovered, omitted } = await checkIntegrationSkips({
    sourceDir: values.source,
    suffix: values.suffix,
    reportPath: values.report,
    expectedSkipsPath: values.expected,
  });
  if (errors.length > 0) {
    console.error(`Gate de omisiones de integración ${values.label}: FAIL`);
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }

  const tests = [...results.values()].flatMap((result) => result.assertionResults ?? []);
  const passed = tests.filter((test) => test.status === 'passed').length;
  console.log(
    `Gate de omisiones de integración ${values.label}: PASS (${discovered.size - omitted.size} de ${discovered.size} suites ejecutadas, ${omitted.size} omitidas; ${passed} de ${tests.length} pruebas aprobadas)`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
