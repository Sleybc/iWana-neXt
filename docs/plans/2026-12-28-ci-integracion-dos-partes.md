# Integración en dos partes Implementation Plan

> **For agentic workers:** implement this plan with `executing-plans`. Steps use checkbox (`- [ ]`) syntax for tracking.

**Estado:** Aprobado por el titular el 2026-12-28. Cerrado el mismo día con G6.5 GO (corrida 52399288264).

**Goal:** bajar «Integration (PostgreSQL + Redis)» de unos 20,7 a unos 12 minutos sin quitar ninguna prueba, para que el CI completo quede en unos 13 o 14.

**Architecture:** el job `integration` pasa a matriz de 2 partes. Las suites de la API se reparten con `jest --shard`, y los pasos que corren una vez se asignan a una de las dos. Un agregador, `integration-gate`, une los resultados y aplica las mismas exigencias que hoy tiene el paso de la API.

**Tech Stack:** GitHub Actions, Jest 29.7, Node 24 (`node --test`), PostgreSQL 18, Redis 8.6.

---

## 1. Punto de partida

Corrida 52375766735 (`3ddf4538`, 2026-12-28): 21 min en total e Integración 20,7. El siguiente trabajo más lento tarda 13,2 (R4.1 y las unitarias de la API).

| Paso de Integración                                                   | Segundos |
| --------------------------------------------------------------------- | -------- |
| Preparación (contenedores, dependencias, build, migraciones y clones) | 87       |
| Freno de ingreso con Redis                                            | 31       |
| Migraciones contra PostgreSQL (`@iwana/db`, 116 suites)               | 172      |
| **API (210 suites, 4 procesos)**                                      | **857**  |
| Latencia, en serie                                                    | 39       |
| Worker (10 de 17 suites; con `da4bc405` corren las 17)                | 56       |

### Opciones

| Opción                             | Integración | CI completo    | Veredicto                                                     |
| ---------------------------------- | ----------- | -------------- | ------------------------------------------------------------- |
| Sacar a otro job todo menos la API | ~16 min     | ~16 min        | Insuficiente                                                  |
| **Dos partes con `jest --shard`**  | **~12 min** | **~13–14 min** | **Recomendada**                                               |
| Tres partes                        | ~9 min      | ~13–14 min     | Un runner más sin bajar el total: mandan R4.1 y las unitarias |

### Reparto previsto

| Parte | API                | Pasos propios                             | Total con preparación |
| ----- | ------------------ | ----------------------------------------- | --------------------- |
| 1     | 105 suites, ~403 s | Freno de ingreso (31) y migraciones (172) | ~11,5 min             |
| 2     | 105 suites, ~468 s | Latencia (39), Chromium (4) y worker (67) | ~11,1 min             |

Simulado con los tiempos por suite de tres corridas y el reparto real de Jest. El mismo modelo da 857 s para la corrida sin repartir, igual que lo medido. Las otras dos corridas dan 388–403 y 438–445 s.

La spec de noviembre descartó partir en jobs (opción E) porque cada uno repite la preparación, que entonces se estimó en «varios minutos». Medida hoy son 87 s. Se combina con la opción A, que sigue igual dentro de cada parte: 4 procesos y una base por proceso.

## 2. Precondiciones

- [x] Aprobado por el titular el 2026-12-28.
- [x] `da4bc405` publicado y en verde: corrida 52381662608, 20,4 min. El worker corre sus 17 suites en 67 s.
- [x] `.github/workflows/ci.yml` y `package.json` sin cambios de otra sesión.

## 3. Archivos

| Archivo                                                       | Cambio                                                                    |
| ------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `scripts/integration-api-shards.mjs`                          | Nuevo: `reduce` (deja rutas, títulos y estados) y `gate` (une las partes) |
| `scripts/integration-api-shards.test.mjs`                     | Nuevo: 11 pruebas, 8 de ellas en rojo a propósito                         |
| `.github/workflows/ci.yml`                                    | `integration` en matriz de 2 y job nuevo `integration-gate`               |
| `scripts/dev.test.mjs`                                        | La matriz, `--shard` y los pasos de cada parte deben cuadrar              |
| `package.json`                                                | La prueba nueva entra en `test:tooling`                                   |
| `docs/specs/2026-11-09-plat-ops-ci-integracion-api-tiempo.md` | v1.1, §11: por qué ahora se combina A con E                               |
| `docs/informes/INFORME-TRANSVERSAL-TIEMPOS-ENTREGA-v1.0.md`   | §3.1: medición tras la primera corrida                                    |

`scripts/integration-skips-gate.mjs`, `apps/api/jest.integration.config.js`, los clones de base y las specs no cambian. No hace falta ADR: G6.5 no cita este job por su nombre, y el agregador conserva el nombre visible.

## 4. Tareas

Ejecutan `plat-ops` (1 y 2) y `sr-qa` con `test-change-reviewer` (4). Skills obligatorias: `testing-patterns` e `iwana-test-evidence`. El código de las tareas 1 y 2 ya se probó en una carpeta temporal.

### Task 1: unir las partes

**Files:** Create `scripts/integration-api-shards.mjs` · Test `scripts/integration-api-shards.test.mjs` · Modify `package.json` (`test:tooling`)

- [x] **Step 1: prueba primero.** `scripts/integration-api-shards.test.mjs`:

```js
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { API_SHARDS, mergeParts, reduceReport } from './integration-api-shards.mjs';

const SUFFIX = '.postgres.integration.spec.ts';
const SPECS = readdirSync('apps/api/src', { recursive: true })
  .map((file) => `apps/api/src/${file.split(path.sep).join('/')}`)
  .filter((file) => file.endsWith(SUFFIX))
  .sort();
const SKIPS = JSON.parse(readFileSync('apps/api/integration-expected-skips.json', 'utf8'));
const SKIPPED = new Set(SKIPS.expectedSkips.map((entry) => entry.spec));
const B5 = SPECS.find((spec) => spec.includes('/b5-identity-conversion.'));
const K2 = SPECS.find((spec) => spec.includes('/reencrypt-aes.pii.'));
const RACES = SPECS.find((spec) => spec.includes('/auth-credential-races.'));
const TITLES = {
  [B5]: Array.from({ length: 41 }, (_, index) => `b5 ${index}`),
  [K2]: Array.from({ length: 5 }, (_, index) => `k2 ${index}`),
  [RACES]: [
    'rotar no reinicia el inicio y a las 12 h la familia cae',
    'dos renovaciones simultáneas: una gana y hereda el inicio',
  ],
};

const suite = (name) => ({
  name,
  status: SKIPPED.has(name) ? 'skipped' : 'passed',
  assertionResults: (TITLES[name] ?? ['caso']).map((title) => ({
    title,
    status: SKIPPED.has(name) ? 'pending' : 'passed',
  })),
});
/** Dos partes correctas con las specs del repo; `edit` las altera. */
function gate(edit = (parts) => parts) {
  const parts = edit([
    { redisMarkers: 0, testResults: SPECS.filter((_, index) => index % 2 === 0).map(suite) },
    { redisMarkers: 2, testResults: SPECS.filter((_, index) => index % 2 === 1).map(suite) },
  ]);
  const root = mkdtempSync(path.join(tmpdir(), 'integration-api-'));
  try {
    parts.forEach((part, index) => {
      const directory = path.join(root, `integration-api-results-${index + 1}`);
      mkdirSync(directory);
      writeFileSync(path.join(directory, 'integration-api-results.json'), JSON.stringify(part));
    });
    const script = new URL('./integration-api-shards.mjs', import.meta.url).pathname;
    const run = spawnSync(process.execPath, [script, 'gate', root], { encoding: 'utf8' });
    return { status: run.status, output: run.stdout + run.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const patch = (spec, change) => (parts) => {
  const result = parts.flatMap((part) => part.testResults).find((entry) => entry.name === spec);
  change(result);
  return parts;
};

test('dos partes que cubren todas las specs pasan', () => {
  const { status, output } = gate();
  assert.equal(status, 0, output);
  assert.match(
    output,
    new RegExp(`${SPECS.length} specs; ${SKIPPED.size} omisiones declaradas`, 'u'),
  );
});

for (const [name, edit, message] of [
  ['falta una parte', (parts) => parts.slice(0, 1), 'se esperaban las partes 1, 2 y hay: 1'],
  ['no hay partes', () => [], 'hay: ninguna'],
  [
    'una suite no corrió en ninguna parte',
    (parts) => {
      parts[0].testResults = parts[0].testResults.filter((entry) => entry.name !== SPECS[0]);
      return parts;
    },
    `no declarada: ${SPECS[0]}`,
  ],
  [
    'una suite corrió en las dos partes',
    (parts) => {
      parts[1].testResults.push(suite(SPECS[0]));
      return parts;
    },
    `suite repetida entre partes: ${SPECS[0]}`,
  ],
  ['B5 pierde una prueba', patch(B5, (entry) => entry.assertionResults.pop()), 'B5 debe aprobar'],
  [
    'K2 omite una prueba',
    patch(K2, (entry) => (entry.assertionResults[0].status = 'pending')),
    'K2 debe aprobar',
  ],
  [
    'falta una carrera de sesión',
    patch(RACES, (entry) => entry.assertionResults.pop()),
    'Debe aprobar con Redis real: dos renovaciones',
  ],
  [
    'sin marcas en Redis',
    (parts) => {
      parts[1].redisMarkers = 0;
      return parts;
    },
    'no escribió en Redis real',
  ],
]) {
  test(`rojo: ${name}`, () => {
    const { status, output } = gate(edit);
    assert.equal(status, 1, output);
    assert.ok(output.includes(message), output);
  });
}

test('el reporte reducido no lleva mensajes de error y usa rutas del repo', () => {
  const report = {
    testResults: [
      {
        name: path.resolve(B5),
        status: 'failed',
        message: 'secreto',
        assertionResults: [{ title: 't', status: 'failed', failureMessages: ['secreto'] }],
      },
    ],
  };
  const reduced = reduceReport(report, 1);
  assert.deepEqual(reduced.testResults, [
    { name: B5, status: 'failed', assertionResults: [{ title: 't', status: 'failed' }] },
  ]);
  assert.throws(() => reduceReport(report, Number.NaN), /marcas/u);
});

test('las partes se identifican por número', () => {
  const part = (shard) => ({ shard, redisMarkers: 0, testResults: [] });
  assert.equal(API_SHARDS, 2);
  assert.deepEqual(mergeParts([part(2), part(1)]).testResults, []);
  assert.throws(() => mergeParts([part(1), part(3)]), /hay: 1, 3/u);
});
```

- [x] **Step 2:** `node --test scripts/integration-api-shards.test.mjs` → FAIL, el módulo no existe.
- [x] **Step 3:** `scripts/integration-api-shards.mjs`:

```js
// Integración API repartida en partes con `jest --shard` (spec 2026-11-09-plat-ops-ci-integracion-api-tiempo §11).
//
//   node scripts/integration-api-shards.mjs reduce <jest.json> <salida.json> <marcas-redis>
//   node scripts/integration-api-shards.mjs gate <directorio>
//
// `reduce` deja solo rutas, títulos y estados: el repo es público y el reporte de Jest trae
// mensajes de error. `gate` une las partes y corre sin `pnpm install`: solo Node.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { checkIntegrationSkips } from './integration-skips-gate.mjs';

export const API_SHARDS = 2;
const RESULTS_FILE = 'integration-api-results.json';
const ARTIFACT_PATTERN = /^integration-api-results-([1-9]\d*)$/u;

const B5 =
  'apps/api/src/modules/crm/subscribers/b5-identity-conversion.postgres.integration.spec.ts';
const K2 = 'apps/api/src/cli/reencrypt-aes.pii.postgres.integration.spec.ts';
const RACES = 'apps/api/src/modules/auth/auth-credential-races.postgres.integration.spec.ts';
// Mínimo medido contra PostgreSQL real. Si la suite crece, subirlo protege también las nuevas.
const B5_MIN_TESTS = 41;
const K2_TESTS = 5;
const RACES_TITLES = [
  'rotar no reinicia el inicio y a las 12 h la familia cae',
  'dos renovaciones simultáneas: una gana y hereda el inicio',
];

export function reduceReport(report, redisMarkers, repositoryRoot = process.cwd()) {
  if (!Number.isInteger(redisMarkers) || redisMarkers < 0) {
    throw new Error('el número de marcas en Redis no es válido');
  }
  return {
    redisMarkers,
    testResults: report.testResults.map(({ name, status, assertionResults }) => ({
      name: path.relative(repositoryRoot, name).split(path.sep).join('/'),
      status,
      assertionResults: assertionResults.map(({ title, status: state }) => ({
        title,
        status: state,
      })),
    })),
  };
}

/** Une las partes ({ shard, redisMarkers, testResults }): ni faltan, ni sobran, ni repiten specs. */
export function mergeParts(parts) {
  const shards = parts.map((part) => part.shard).sort((a, b) => a - b);
  const expected = Array.from({ length: API_SHARDS }, (_, index) => index + 1);
  if (JSON.stringify(shards) !== JSON.stringify(expected)) {
    throw new Error(
      `se esperaban las partes ${expected.join(', ')} y hay: ${shards.join(', ') || 'ninguna'}`,
    );
  }
  const testResults = parts.flatMap((part) => part.testResults);
  const names = testResults.map((result) => result.name);
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated) throw new Error(`suite repetida entre partes: ${repeated}`);
  return {
    testResults,
    redisMarkers: parts.reduce((sum, part) => sum + part.redisMarkers, 0),
  };
}

/** Suites que deben correr enteras: `results` es el mapa ruta → resultado de checkIntegrationSkips. */
export function checkRequiredSuites(results, redisMarkers) {
  const errors = [];
  const tally = (spec) => {
    const result = results.get(spec);
    const all = result?.assertionResults ?? [];
    const passed = all.filter((assertion) => assertion.status === 'passed').length;
    return { all, passed, green: result?.status === 'passed' && passed === all.length };
  };
  const b5 = tally(B5);
  if (!b5.green || b5.passed < B5_MIN_TESTS) {
    errors.push(
      `B5 debe aprobar al menos ${B5_MIN_TESTS} pruebas y ninguna otra: ${b5.passed}/${b5.all.length}.`,
    );
  }
  const k2 = tally(K2);
  if (!k2.green || k2.passed !== K2_TESTS) {
    errors.push(`K2 debe aprobar exactamente ${K2_TESTS} pruebas: ${k2.passed}/${k2.all.length}.`);
  }
  for (const title of RACES_TITLES) {
    const match = tally(RACES).all.filter((assertion) => assertion.title === title);
    if (match.length !== 1 || match[0].status !== 'passed') {
      errors.push(`Debe aprobar con Redis real: ${title}`);
    }
  }
  // Un doble en memoria no deja rastro: la marca de familia revocada debe existir en Redis.
  if (!(redisMarkers > 0)) errors.push('auth-credential-races no escribió en Redis real.');
  return errors;
}

function reduce(reportPath, outputPath, markers) {
  if (!reportPath || !outputPath || !/^\d+$/u.test(markers ?? '')) {
    throw new Error('uso: reduce <jest.json> <salida.json> <marcas-redis>');
  }
  const reduced = reduceReport(JSON.parse(readFileSync(reportPath, 'utf8')), Number(markers));
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(reduced));
  console.log(`${reduced.testResults.length} suites en esta parte`);
}

async function gate(directory) {
  if (!directory) throw new Error('uso: gate <directorio-de-partes>');
  const parts = readdirSync(directory).flatMap((entry) => {
    const match = ARTIFACT_PATTERN.exec(entry);
    if (!match) return [];
    const file = path.join(directory, entry, RESULTS_FILE);
    return [{ shard: Number(match[1]), ...JSON.parse(readFileSync(file, 'utf8')) }];
  });
  const merged = mergeParts(parts);
  const temporary = mkdtempSync(path.join(tmpdir(), 'iwana-integration-'));
  try {
    const reportPath = path.join(temporary, 'report.json');
    writeFileSync(reportPath, JSON.stringify(merged));
    const { errors, results, discovered, omitted } = await checkIntegrationSkips({
      sourceDir: 'apps/api/src',
      suffix: '.postgres.integration.spec.ts',
      reportPath,
      expectedSkipsPath: 'apps/api/integration-expected-skips.json',
    });
    errors.push(...checkRequiredSuites(results, merged.redisMarkers));
    if (errors.length > 0) throw new Error(errors.join('\n- '));
    const tests = [...results.values()].flatMap((result) => result.assertionResults);
    const passed = tests.filter((assertion) => assertion.status === 'passed').length;
    console.log(
      `Gate de integración API: PASS (${discovered.size} specs; ${omitted.size} omisiones declaradas; ${passed} de ${tests.length} pruebas aprobadas)`,
    );
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === 'reduce') reduce(...args);
    else if (command === 'gate') await gate(...args);
    else throw new Error('uso: integration-api-shards.mjs reduce … | gate <directorio>');
  } catch (error) {
    console.error(`Gate de integración API: FAIL\n- ${error.message}`);
    process.exitCode = 1;
  }
}
```

- [x] **Step 4:** añadir la prueba a `test:tooling`, después de `scripts/integration-skips-gate.test.mjs`.
- [x] **Step 5:** `node --test scripts/integration-api-shards.test.mjs` → PASS, 11 pruebas.

### Task 2: `ci.yml`

**Files:** Modify `.github/workflows/ci.yml` (job `integration`) · Test `scripts/dev.test.mjs`

- [x] **Step 1: prueba primero.** En `scripts/dev.test.mjs`, importar `API_SHARDS` de `./integration-api-shards.mjs` y añadir:

```js
test('la integración de la API se reparte en las partes que consolida su agregador', () => {
  const ci = readFileSync(join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
  const job = workflowJobBlock(ci, 'integration');
  const shards = Array.from({ length: API_SHARDS }, (_, index) => index + 1).join(', ');
  assert.ok(job.includes(`shard: [${shards}]`), 'la matriz debe cubrir las partes 1..N');
  assert.ok(
    job.includes(`--shard="\${{ matrix.shard }}/${API_SHARDS}"`),
    'jest debe usar N partes',
  );
  assert.match(job, /fail-fast: false/);
  // Los comentarios del job nombran ambas opciones para explicar por qué no se usan.
  assert.doesNotMatch(job.replace(/^\s*#.*$/gmu, ''), /continue-on-error|passWithNoTests/);
  assert.match(job, /name: integration-api-results-\$\{\{ matrix\.shard \}\}\n/);
  // Cada paso que corre una sola vez pertenece a una parte que existe.
  const step = (name) => job.slice(job.indexOf(`- name: ${name}`)).split('\n      - ')[0];
  for (const [name, shard] of [
    ['Unit tests — freno de ingreso con Redis real', 1],
    ['Integration tests — migración 089', 1],
    ['Integration tests — API presupuestos de latencia', 2],
    ['Install Chromium headless shell', 2],
    ['Integration tests — worker', 2],
  ]) {
    assert.ok(job.includes(`- name: ${name}`), `falta el paso «${name}»`);
    assert.ok(step(name).includes(`if: matrix.shard == ${shard}\n`), `«${name}» va en la ${shard}`);
  }
  assert.equal(job.match(/if: matrix\.shard == /g).length, 5, 'ningún otro paso se condiciona');
  const gate = workflowJobBlock(ci, 'integration-gate');
  assert.match(gate, /needs: \[changes, integration\]/);
  assert.match(
    gate,
    /if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.docs_only != 'true' \}\}/,
  );
  assert.match(gate, /integration-api-shards\.mjs gate/);
  assert.match(gate, /needs\.integration\.result/);
});
```

- [x] **Step 2:** `node --test scripts/dev.test.mjs` → FAIL solo en esta prueba.
- [x] **Step 3: matriz.** Nombre `Integration (parte ${{ matrix.shard }}/2)` y, después de `timeout-minutes`:

```yaml
strategy:
  fail-fast: false
  matrix:
    shard: [1, 2]
```

- [x] **Step 4: pasos de una sola parte.** `if: matrix.shard == 1` en «Unit tests — freno de ingreso con Redis real» e «Integration tests — migración 089…». `if: matrix.shard == 2` en «…presupuestos de latencia (en serie)», «Install Chromium headless shell…» e «Integration tests — worker…». Los demás corren en las dos, incluida la comprobación final de permisos (SEC-04): tardan segundos.
- [x] **Step 5: paso de la API.** Sustituye todo su bloque `run`, con el gate en línea y la comprobación de Redis, y añade la subida:

```yaml
          set -uo pipefail
          report=/tmp/api-integration-report.json
          rm -f "$report"

          IWANA_DB_INTEGRATION_AVAILABLE=true IWANA_K2_REENCRYPT_INTEGRATION=true E2E_TENANT_SLUG=test \
            pnpm --filter @iwana/api exec jest \
              --config jest.integration.config.js \
              --shard="${{ matrix.shard }}/2" \
              --json \
              --outputFile="$report"
          jest_status=$?
          if (( jest_status != 0 )); then
            exit "$jest_status"
          fi

          set -e
          # Un doble en memoria no deja rastro: `integration-gate` exige que alguna parte haya
          # escrito la marca de familia revocada (TTL > 7 días) en el Redis del job.
          keys="$(docker exec "${{ job.services.redis.id }}" \
            redis-cli -n 2 --scan --pattern 'platform:refresh:family-revoked:*')"
          markers="$(grep -c . <<<"$keys" || true)"
          node scripts/integration-api-shards.mjs reduce "$report" \
            /tmp/integration-api-results/integration-api-results.json "$markers"

      # Lo lee `integration-gate`. Solo rutas, títulos y estados: el repo es público.
      - name: Upload API integration shard results
        uses: actions/upload-artifact@v4
        with:
          name: integration-api-results-${{ matrix.shard }}
          path: /tmp/integration-api-results/integration-api-results.json
          if-no-files-found: error
          overwrite: true
          retention-days: 14
```

- [x] **Step 6: agregador**, a continuación de `integration`:

```yaml
# Une las partes de `integration` y conserva su nombre visible. Checkout y Node, sin install.
# Rojo si una parte no terminó en verde o falta, si una suite de la API no corrió o corrió dos
# veces, si se omite entera sin declararla, o si B5, K2 o las carreras de sesión no aprueban.
integration-gate:
  name: Integration (PostgreSQL + Redis)
  needs: [changes, integration]
  if: ${{ !cancelled() && needs.changes.outputs.docs_only != 'true' }}
  runs-on: ubuntu-24.04
  timeout-minutes: 5
  permissions:
    contents: read

  steps:
    - name: Checkout
      uses: actions/checkout@v4

    - name: Derive Node.js version
      id: node-version
      shell: bash
      run: |
        set -euo pipefail
        version="$(sed -n 's/^useNodeVersion:[[:space:]]*\([0-9][0-9.]*\)[[:space:]]*$/\1/p' pnpm-workspace.yaml)"
        [[ "$version" =~ ^24\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid useNodeVersion: $version" >&2; exit 1; }
        echo "version=$version" >> "$GITHUB_OUTPUT"

    - name: Setup Node.js 24
      uses: actions/setup-node@v4
      with:
        node-version: ${{ steps.node-version.outputs.version }}

    - name: Download API integration shard results
      uses: actions/download-artifact@v4
      with:
        pattern: integration-api-results-*
        path: /tmp/integration-api-shards

    - name: Verify API integration across shards
      shell: bash
      env:
        SHARDS_RESULT: ${{ needs.integration.result }}
      run: |
        set -euo pipefail
        # Sin artefactos la carpeta no existe: el gate debe decir qué partes faltan.
        mkdir -p /tmp/integration-api-shards
        status=0
        node scripts/integration-api-shards.mjs gate /tmp/integration-api-shards || status=1
        if [[ "$SHARDS_RESULT" != "success" ]]; then
          echo "::error title=Integration gate::Las partes de integración terminaron en '$SHARDS_RESULT', no en success."
          status=1
        fi
        exit "$status"
```

- [x] **Step 7:** ajustar los comentarios que nombran el job (línea 2 y el de `changes`). `timeout-minutes` del job (35) y del paso de la API (24) no cambian hasta tener 5 corridas; entonces se aplica la regla `ceil(1,5 × máximo)`.
- [x] **Step 8:** `pnpm test:tooling` → PASS, sin bajar del conteo inicial.

### Task 3: documentos

- [x] Spec de noviembre v1.1, §11: la preparación mide 87 s y no varios minutos; se combina A con E y se enlaza este plan.

### Task 4: verificación

- [x] `sr-qa`: con PostgreSQL y Redis efímeros, el bloque literal del CI con `--shard=1/2` y luego `2/2`, cada uno sobre una base recién preparada. Es una sola ronda, en serie: unos 15 a 25 min en local. Esperado: la suma de suites y pruebas de las dos partes es igual a la de la corrida del CI más reciente (hoy, 210 suites y 2.526 pruebas, con 4 omisiones declaradas), y `gate` sale con 0 sobre los dos resultados.
- [x] `sr-qa`: la parte 1 no contiene `auth-credential-races` y la 2 sí deja marcas en Redis.
- [x] `test-change-reviewer`: el control que sale de `ci.yml` no pierde ninguna exigencia: B5 (41), K2 (5), las dos carreras de sesión, la marca en Redis y las omisiones declaradas.
- [x] Publicar solo con orden del titular y vigilar la corrida del SHA. G6.5 síncrono.
- [x] Después de la corrida: medición en el informe de tiempos.

**Resultado (2026-12-28, en local).** Parte 1: 105 suites, 1.154 pruebas, 0 fallos, 215 s. Parte 2: 105 suites, 1.372 pruebas, 0 fallos, 198 s; latencia 3 de 3 y worker 17 suites y 46 pruebas. Agregador sobre los dos resultados reales: 210 suites y 2.526 pruebas, 2.505 aprobadas y 21 omitidas, igual que la corrida 52381662608. `pnpm test:tooling`: 477 pruebas, 475 en verde y 2 omitidas.

**G6.5 GO (2026-12-28).** `6d2b0b34` se publicó dentro de `a4683fc1`: corrida 52399288264 en verde en 15,4 min (antes 20,4), con 213 suites de la API, 2.598 pruebas, 2.577 aprobadas y 21 omitidas. El total queda por encima de los 13–14 min previstos; medición en el informe de tiempos §3.1. La corrida 52416748220 (`e936e163`) salió en rojo por una prueba de permisos sin actualizar, corregida en `fa2dcbea`; el agregador también dio rojo, como debe.

**Cambios frente al código de las tareas 1 y 2** (manda el del repo):

- El paso de la API exige `REDIS_TEST_URL`, que el plan perdía, y sale con el código de Jest sin el bloque `jest_status`, que nunca se alcanzaba.
- El agregador rechaza y nombra cualquier suite `failed`.
- `dev.test.mjs` da rojo si se anula el control; la prueba de «E2E portal» tenía el mismo hueco y también se cerró.
- **Defecto previo corregido:** la base original no daba a `iwana_app` permiso sobre `tenant_test` y las copias sí. `main.shutdown` fallaba con `42P01` si la tomaba el proceso 1. El paso de clones reaplica ahora los permisos antes de copiar.

## 5. Criterios de aceptación

1. Suites y pruebas de la API: las mismas que antes entre las dos partes, sin repetir ninguna.
2. `integration-gate` da rojo si falta una parte, si falta o se repite una suite, si hay una omisión sin declarar o si falla B5, K2, las carreras de sesión o la marca en Redis.
3. Cada paso de una sola parte corre exactamente una vez.
4. Ninguna parte pasa de 14 min en la primera corrida.
5. El artefacto no lleva mensajes de error, solo rutas, títulos y estados.

## 6. Riesgos

| Riesgo                                                                            | Mitigación                                                                                             |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Una suite dependía de otra que ahora cae en la otra parte                         | Cada suite es autónoma en su base por norma; la tarea 4 lo comprueba antes de publicar                 |
| `jest --shard` reparte por ruta, no por tiempo: las partes pueden desequilibrarse | Hoy se llevan 65 s en la API. Si una parte supera a la otra en más de 3 min, se cambia de lado un paso |
| Más trabajos a la vez                                                             | Hasta 15 a la vez (hoy, 14), por debajo del tope de 20 de GitHub                                       |
| La preparación se repite                                                          | 87 s de runner más, sin alargar la corrida                                                             |

## 7. Fuera de alcance

- Las unitarias de la API (13,2 min) y R4.1 (13,2), que pasan a fijar el total. Para las unitarias ya está medido `isolatedModules`.
- Paralelizar las 116 suites de `@iwana/db` (172 s).
- Suites de la API que siguen omitidas por falta de Redis: el job ya lo tiene, así que el motivo declarado de tres de ellas está desfasado.
