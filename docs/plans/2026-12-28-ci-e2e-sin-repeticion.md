# CI: cada prueba E2E del portal corre una sola vez — Implementation Plan

> **For agentic workers:** implement this plan with `executing-plans`. Steps use checkbox (`- [ ]`) syntax for tracking.

**Estado:** Aprobado por el titular el 2026-12-28, junto con el [ADR-122](../adrs/ADR-122-Enmienda-ADR-069-Cada-Prueba-E2E-Una-Vez.md). Tareas 0 a 6 cerradas; falta la primera corrida de la pasada semanal.
**Fecha:** 2026-12-28 · **Emitido por:** AI-EM-ARCH · **Ejecuta:** `plat-ops`, con revisión de `sr-qa` y `test-change-reviewer`

**Goal:** bajar el CI de unos 35 a unos 17 minutos sin que ninguna prueba deje de correr.

**Architecture:** «E2E portal» se reparte en 4 partes automáticas y conserva la suite completa con red simulada. «E2E operativo R4.1» se queda solo con las 22 specs que usan la API real, en 2 partes. Un agregador nuevo exige que las 4 partes sumen el listado completo, y que lo que ahí se omite esté asignado a R4.1.

**Tech Stack:** GitHub Actions, Playwright 1.58.2, Node 24 (`node --test`), scripts `.mjs` sin dependencias.

---

## 1. Punto de partida

Medido en las corridas de diciembre de 2026; la última en verde es 52330069681 (`37d30de7`).

| Dato                                        | Valor                                                          |
| ------------------------------------------- | -------------------------------------------------------------- |
| Duración mediana del CI desde el 2026-12-27 | 34,5 min; en las 14 corridas la fija «E2E portal»              |
| Pruebas listadas                            | 1.328 en 89 specs                                              |
| «E2E portal»                                | 1.250 aprobadas y 78 omitidas por falta de API real            |
| R4.1                                        | Repite las 1.250; solo 78 son propias                          |
| Rojos que solo vio la repetición            | 3 en 98 publicaciones; uno señaló un defecto real (`3e6400d9`) |

Restricciones que fijan el diseño:

- **19 pruebas simuladas seguirán corriendo dos veces** (33 s): 18 de `portal-busqueda-global` y 1 de `portal-crm-suscriptores-ux-qw-live`. Evitarlo pide partir esos archivos y no compensa.
- **R4.1 no cabe en una parte.** Con 22 specs quedan 4 o 5 entre el cierre de venta y MOD13, y la regla `spread` exige 9 para no pasar el límite de evidencias (429). `validateManifest` rechaza una sola parte y acepta 2.
- **El mínimo de pruebas hoy solo lo exige R4.1** (`baseline.passed` = 931). Si R4.1 se reduce sin más, nadie notaría que faltan pruebas simuladas. Por eso el agregador nuevo es obligatorio.
- **ADR-069 define G6.5 con `production-images` y `execution-orders-e2e`.** Al salir de R4.1, las pruebas simuladas quedarían fuera de G6.5: hace falta una enmienda.
- **Reparto por número de pruebas, no `--shard` nativo.** Sobre 52314863296, el nativo deja partes de 11,7 / 5,4 / 8,3 / 6,6 min; por número de pruebas quedan en 9,1 / 8,2 / 8,2 / 6,4. Tampoco pide asignar a mano cada spec nueva.

## 2. Precondiciones

- [x] El cambio sin commitear de `.github/workflows/ci.yml` es de otra sesión (Redis para la integración del worker). Tiene que estar commiteado por su dueño antes de la tarea 3.
- [x] CI de `main` en verde.
- [x] Es una ola de CI: G6.5 síncrono (ADR-107 D3). La ola siguiente espera la corrida verde.

## 3. Archivos

| Archivo                                                                             | Cambio                                                          |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| ADR-122                                                                             | Creado y aprobado                                               |
| `scripts/lib/e2e-portal-split.mjs`                                                  | Crear: reparto y verificación, funciones puras                  |
| `scripts/e2e-portal-shard.mjs`                                                      | Crear: `run <parte>` y `gate <directorio>`                      |
| `scripts/e2e-portal-shard.test.mjs`                                                 | Crear, y sumarlo a `test:tooling` en `package.json`             |
| `e2e/r41-shards.json`                                                               | 2 partes, 22 specs, línea base 95 y campo `portal`              |
| `scripts/e2e-provision-operational.mjs`                                             | `listPortalSuite` lista solo las specs del manifiesto           |
| `scripts/lib/prepush-checks.mjs`, `scripts/prepush.mjs`                             | La asignación se exige solo a specs con API real                |
| `scripts/e2e-r41-gate.test.mjs`, `scripts/prepush.test.mjs`, `scripts/dev.test.mjs` | Ajustar a las reglas nuevas                                     |
| `.github/workflows/ci.yml`                                                          | Matriz de `e2e-portal`, job `e2e-portal-gate`, R4.1 en 2 partes |
| Runbook R4.1, spec de noviembre, skill `e2e-testing-patterns`, ADR-118 (propuesto)  | Actualizar lo que citan                                         |

En `e2e/playwright.portal.config.ts` se añade `forbidOnly`. No cambian `apps/*`, `packages/*` ni ninguna spec de `e2e/tests/`.

## 4. Tareas

Van en serie: comparten el manifiesto y sus pruebas.

| Tarea | Subagente                                                | Skills obligatorias                               |
| ----- | -------------------------------------------------------- | ------------------------------------------------- |
| 0 y 4 | Sesión principal (documentos)                            | `architecture-decision-records`, `docs-architect` |
| 1 a 3 | `plat-ops`, Sonnet medium                                | `e2e-testing-patterns`, `testing-patterns`        |
| 5     | `sr-qa` Sonnet high y `test-change-reviewer` Sonnet high | `iwana-test-evidence`                             |

### Task 0: aprobación del ADR-122

- [x] Aprobado por el titular el 2026-12-28.

### Task 1: reparto y agregador de «E2E portal»

**Files:** Create `scripts/lib/e2e-portal-split.mjs`, `scripts/e2e-portal-shard.mjs`, `scripts/e2e-portal-shard.test.mjs` · Modify `package.json` (`test:tooling`)

- [x] **Step 1: pruebas primero.** `scripts/e2e-portal-shard.test.mjs`:

```js
import assert from 'node:assert/strict';
import test from 'node:test';

import { portalConfig, splitByTestCount, verifyPortalGate } from './lib/e2e-portal-split.mjs';

const LIVE = 'portal-z-live.spec.ts';
const tests = (file, count, status = 'passed') =>
  Array.from({ length: count }, (_, index) => ({
    id: `${file} › caso ${index}`,
    file,
    status,
    skipReason: status === 'skipped' ? 'requiere API real' : null,
    durationMs: 1,
  }));
const ALL = [
  ...tests('portal-a.spec.ts', 5),
  ...tests('portal-b.spec.ts', 3),
  ...tests('portal-c.spec.ts', 2),
  ...tests(LIVE, 1, 'skipped'),
];
const info = {
  manifest: { portal: { shards: 2, passed: 10, reason: 'fixture' } },
  shardByFile: new Map([[LIVE, 1]]),
};
const parts = () =>
  splitByTestCount(ALL, 2).map((files, index) => ({
    shard: index + 1,
    suite: ALL.map((entry) => entry.id),
    tests: ALL.filter((entry) => files.includes(entry.file)).map((entry) => ({ ...entry })),
  }));

test('reparte por número de pruebas, sin perder ni repetir archivos', () => {
  const split = splitByTestCount(ALL, 2);
  assert.deepEqual(split, [
    ['portal-a.spec.ts', LIVE],
    ['portal-b.spec.ts', 'portal-c.spec.ts'],
  ]);
  assert.deepEqual(splitByTestCount([...ALL].reverse(), 2), split, 'no depende del orden');
});

test('la unión completa pasa', () => {
  assert.deepEqual(verifyPortalGate(info, parts()), { total: 11, passed: 10, skipped: 1 });
});

for (const [name, change, expected] of [
  ['falta una parte', (p) => p.slice(1), /partes 1\.\.2/u],
  ['parte repetida', (p) => [p[0], p[0]], /partes 1\.\.2/u],
  ['falta una prueba', (p) => (p[0].tests.pop(), p), /faltan 1/u],
  ['prueba repetida', (p) => (p[0].tests.push(p[1].tests[0]), p), /repetida/u],
  ['prueba fallida', (p) => ((p[0].tests[0].status = 'failed'), p), /terminó en failed/u],
  ['listados distintos', (p) => (p[1].suite.pop(), p), /difiere entre partes/u],
  [
    'omitida que R4.1 no corre',
    (p) => ((p[0].tests.find((t) => t.file !== LIVE).status = 'skipped'), p),
    /no está en e2e\/r41-shards\.json/u,
  ],
]) {
  test(`queda en rojo: ${name}`, () => {
    assert.throws(() => verifyPortalGate(info, change(parts())), expected);
  });
}

test('queda en rojo bajo el mínimo y sin configuración válida', () => {
  const high = { ...info, manifest: { portal: { shards: 2, passed: 11, reason: 'x' } } };
  assert.throws(() => verifyPortalGate(high, parts()), /por debajo del mínimo/u);
  assert.throws(() => portalConfig({}), /portal/u);
  assert.throws(() => portalConfig({ portal: { shards: 2, passed: 1, reason: ' ' } }), /reason/u);
});
```

- [x] **Step 2:** `node --test scripts/e2e-portal-shard.test.mjs` → FAIL (módulo inexistente).

- [x] **Step 3:** `scripts/lib/e2e-portal-split.mjs`:

```js
import { sanitizeReason, sanitizeText } from './e2e-r41-shards.mjs';

export function portalConfig(manifest) {
  const { shards, passed, reason } = manifest.portal ?? {};
  if (!Number.isSafeInteger(shards) || shards < 1 || !Number.isSafeInteger(passed) || passed < 1) {
    throw new Error('e2e/r41-shards.json: portal necesita shards y passed enteros positivos');
  }
  if (typeof reason !== 'string' || reason.trim() === '') {
    throw new Error('e2e/r41-shards.json: portal.reason debe ser un texto no vacío');
  }
  return { shards, passed };
}

/** Archivos por parte: el de más pruebas va a la parte con menos. Determinista. */
export function splitByTestCount(tests, shards) {
  const counts = new Map();
  for (const { file } of tests) counts.set(file, (counts.get(file) ?? 0) + 1);
  const parts = Array.from({ length: shards }, () => ({ total: 0, files: [] }));
  const ordered = [...counts].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
  for (const [file, count] of ordered) {
    const lightest = parts.reduce((best, part) => (part.total < best.total ? part : best));
    lightest.total += count;
    lightest.files.push(file);
  }
  return parts.map((part) => part.files.sort());
}

/** Unión de las partes = listado completo; mínimo de aprobadas; omitidas solo en specs de R4.1. */
export function verifyPortalGate({ manifest, shardByFile }, inputs) {
  const { shards, passed: minimum } = portalConfig(manifest);
  const indexes = inputs.map((input) => input.shard).sort((a, b) => a - b);
  const expected = Array.from({ length: shards }, (_, index) => index + 1);
  if (JSON.stringify(indexes) !== JSON.stringify(expected)) {
    throw new Error(
      `se esperaban las partes 1..${shards} y llegaron ${indexes.join(', ') || 'ninguna'}`,
    );
  }
  const suite = JSON.stringify([...inputs[0].suite].sort());
  const seen = new Set();
  let passed = 0;
  let skipped = 0;
  for (const input of inputs) {
    if (JSON.stringify([...input.suite].sort()) !== suite) {
      throw new Error(`parte ${input.shard}: el listado completo difiere entre partes`);
    }
    for (const test of input.tests) {
      const id = sanitizeText(test.id);
      if (seen.has(id)) throw new Error(`prueba repetida: ${id}`);
      seen.add(id);
      if (test.status === 'passed') {
        passed += 1;
      } else if (test.status !== 'skipped') {
        throw new Error(`${id} terminó en ${sanitizeText(test.status)}`);
      } else if (!shardByFile.has(test.file)) {
        throw new Error(
          `${id} se omite y su spec no está en e2e/r41-shards.json (${sanitizeReason(test.skipReason ?? 'sin motivo')})`,
        );
      } else {
        skipped += 1;
      }
    }
  }
  const listed = new Set(inputs[0].suite.map(sanitizeText));
  const missing = [...listed].filter((id) => !seen.has(id));
  const extra = [...seen].filter((id) => !listed.has(id));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `faltan ${missing.length} y sobran ${extra.length} pruebas del listado (${missing[0] ?? extra[0]})`,
    );
  }
  if (passed < minimum) {
    throw new Error(`passed=${passed} por debajo del mínimo (${minimum})`);
  }
  return { total: listed.size, passed, skipped };
}
```

La regla de la omitida cierra el círculo: lo que aquí se omite tiene que estar en R4.1, y R4.1 ya exige que cada prueba suya pase o esté declarada en `baseline.skipped`.

- [x] **Step 4:** `scripts/e2e-portal-shard.mjs`, con dos órdenes:
  - `run <parte>`: valida la parte con `parseShardIndex(valor, shards)`; lista con `pnpm test:e2e:portal --list --reporter=json` y `PLAYWRIGHT_JSON_OUTPUT_NAME` hacia un temporal; reparte; corre `pnpm test:e2e:portal --reporter=list,json --retries=0` con `playwrightFileFilters(archivos)` y salida heredada. Aunque Playwright falle, escribe `{ version: 1, shard, suite, tests }` en `E2E_PORTAL_RESULTS_PATH` con `collectReportTests`. Sale con el código de Playwright, o con 1 si no hay reporte legible.
  - `gate <directorio>`: lee `e2e-portal-results-<n>/e2e-portal-results.json`, llama a `verifyPortalGate(loadManifest(), partes)` e imprime totales y minutos por parte. Ante un error usa `escapeWorkflowCommand` de `scripts/e2e-r41-gate.mjs` y sale con 1.
- [x] **Step 5:** en `e2e/playwright.portal.config.ts`, `forbidOnly: Boolean(process.env.CI)`, para que un `test.only` olvidado no pase en verde. Comprobarlo con `CI=true` y un `test.only` temporal en una spec: `--list` debe fallar. Retirarlo después.
- [x] **Step 6:** `node --test scripts/e2e-portal-shard.test.mjs` → PASS, 10 pruebas.

### Task 2: R4.1 solo con API real

**Files:** Modify `e2e/r41-shards.json`, `scripts/e2e-provision-operational.mjs:2003`, `scripts/lib/prepush-checks.mjs:104`, `scripts/prepush.mjs:219` · Test `scripts/e2e-r41-gate.test.mjs:442`, `scripts/prepush.test.mjs:57`

- [x] **Step 1: pruebas primero.** En `scripts/prepush.test.mjs`, el caso «un spec portal nuevo sin parte falla» pasa a:

```js
test('R4.1: solo los specs con API real necesitan parte', () => {
  assert.deepEqual(checkR41Assignment(SPECS, MANIFEST_TEXT), []);
  assert.deepEqual(
    checkR41Assignment([...SPECS, 'e2e/tests/portal-nuevo-flujo.spec.ts'], MANIFEST_TEXT),
    [],
  );
  const problems = checkR41Assignment(
    [...SPECS, 'e2e/tests/portal-nuevo-flujo-live.spec.ts'],
    MANIFEST_TEXT,
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0], /sin asignar.*portal-nuevo-flujo-live\.spec\.ts/u);
});
```

Y se añade el control que pidió `sr-qa`: una spec con API real que no se omite, o una spec que desaparece, no la ve ningún agregador.

```js
test('los specs portal con API real sin asignar y los que desaparecen fallan', () => {
  const manifest = { files: [{ file: 'portal-a-live.spec.ts' }], portal: { specs: 2 } };
  const check = (source, total = 2) =>
    checkPortalSpecs(
      [
        { path: 'e2e/tests/portal-a-live.spec.ts', source: 'process.env.E2E_TENANT_SLUG' },
        { path: 'e2e/tests/portal-b.spec.ts', source },
      ].slice(0, total),
      manifest,
    );
  assert.deepEqual(check('page.route()'), []);
  assert.deepEqual(check('process.env.E2E_FICHA_EVIDENCE_DIR'), [], 'solo capturas');
  for (const source of [
    'if (!process.env.E2E_TENANT_SLUG) return;',
    "if (process.env.E2E_TENANT_SLUG) test('x', async () => {});",
    'process.env.API_BASE_URL',
    "import { createDisposableTenant } from './disposable-tenant';",
  ]) {
    assert.match(check(source).join(), /portal-b\.spec\.ts usa la API real/u);
  }
  assert.match(check('', 1).join(), /hay 1 specs portal-\* y portal\.specs dice 2/u);
});
```

En el mismo archivo, otra prueba aplica `checkPortalSpecs` a las specs y al manifiesto del repo y espera `[]`; así también corre en el CI, dentro de `test:tooling`.

En `scripts/e2e-r41-gate.test.mjs`, «asigna exactamente las specs del portal en disco» pasa a comprobar que están todas las `portal-*-live.spec.ts` más `portal-billing-flow.spec.ts` y `portal-busqueda-global.spec.ts`, y ninguna otra. Se conservan las comprobaciones del grupo de privacidad y de MOD13.

- [x] **Step 2:** `node --test scripts/prepush.test.mjs scripts/e2e-r41-gate.test.mjs` → FAIL.
- [x] **Step 3:** en `checkR41Assignment`, la lista comparada incluye solo las specs `-live` y las ya asignadas:

```js
const listed = specPaths
  .filter((path) => path.startsWith('e2e/tests/') && PORTAL_SPEC.test(path))
  .filter((path) => isLiveSpec(path) || info.shardByFile.has(posix.basename(path)))
  .map((path) => ({ file: posix.basename(path) }));
```

Y en el mismo `prepush-checks.mjs`, `checkPortalSpecs` (probada el 2026-12-28 con las 89 specs actuales: ningún problema con el manifiesto nuevo, y detecta las 22 si se vacía):

```js
const REAL_API_USE =
  /\bprocess\.env\.(?:E2E_(?![A-Z0-9_]*_DIR\b)[A-Z0-9_]+|API_BASE_URL|DB_[A-Z0-9_]+)|from\s+['"][^'"]*(?:disposable-tenant|cierre-venta-live)[^'"]*['"]/u;

/** Specs `portal-*` ({ path, source }) que el reparto no protege: conteo distinto o API real sin asignar. */
export function checkPortalSpecs(specs, manifest) {
  const assigned = new Set(manifest.files.map((entry) => entry.file));
  const portal = specs.filter(
    ({ path }) => path.startsWith('e2e/tests/') && PORTAL_SPEC.test(path),
  );
  const problems = portal
    .filter(({ path, source }) => !assigned.has(posix.basename(path)) && REAL_API_USE.test(source))
    .map(({ path }) => `${posix.basename(path)} usa la API real y no está en e2e/r41-shards.json`);
  if (portal.length !== manifest.portal?.specs) {
    problems.push(
      `hay ${portal.length} specs portal-* y portal.specs dice ${manifest.portal?.specs}: si el cambio es intencional, actualiza el número y portal.reason`,
    );
  }
  return problems;
}
```

`staticChecks` de `scripts/prepush.mjs` la llama con el código de cada spec y suma sus problemas a los de `checkR41Assignment`.

- [x] **Step 4:** en `listPortalSuite`, añadir al listado `...playwrightFileFilters([...r41Shard.manifestInfo.shardByFile.keys()])`. El resto del provisionador y `verifyGate` no cambian: el «listado completo» de R4.1 pasa a ser el de su manifiesto.
- [x] **Step 5:** `e2e/r41-shards.json`: `shards: 2`, `baseline.passed: 95` (97 listadas menos las 2 omisiones ya declaradas), `portal: { "shards": 4, "specs": 89, "passed": 1250, "reason": … }`, y el motivo de los dos cambios. Reparto, con segundos máximos medidos en tres corridas:

| Parte | Specs                                                                                                                                                                                                                                                                                                        | Segundos |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 1     | `billing-flow`, `billing-iva-cortesias-live`, `busqueda-global`, `crm-ciclo-facturacion-live`, `crm-contact-pending-live`, `crm-conversion-failure-live`, `importacion-uisp-live`, `importacion-uisp-usuarios-live`, `mod05-cierre-venta-f2-live`, `mod05-cierre-venta-live`, `mod05-facturacion-ficha-live` | 249      |
| 2     | Grupo `tenant-privacidad` (7), `network-provisioning-live`, `billing-primer-cobro-completo-live`, `crm-seguimiento-live`, `reagendar-visita-live`                                                                                                                                                            | 296      |

- [x] **Step 6:** las mismas pruebas → PASS.

### Task 3: `ci.yml`

**Files:** Modify `.github/workflows/ci.yml` (`execution-orders-e2e`, `e2e-operativo-gate`, `e2e-portal`) · Test `scripts/dev.test.mjs:474`

- [x] **Step 1: prueba primero.** En `scripts/dev.test.mjs`, junto a la de R4.1:

```js
test('E2E portal reparte tantas partes como declara el manifiesto y las consolida', () => {
  const ci = readFileSync(join(process.cwd(), '.github/workflows/ci.yml'), 'utf8');
  const { portal } = JSON.parse(readFileSync(join(process.cwd(), 'e2e/r41-shards.json'), 'utf8'));
  const job = workflowJobBlock(ci, 'e2e-portal');
  const shards = Array.from({ length: portal.shards }, (_, index) => index + 1).join(', ');
  assert.ok(job.includes(`shard: [${shards}]`), 'la matriz debe cubrir las partes 1..N');
  assert.ok(job.includes(`matrix.shard }}/${portal.shards})`), 'el nombre debe rotular N partes');
  assert.match(job, /fail-fast: false/);
  assert.match(job, /e2e-portal-shard\.mjs run/);
  assert.doesNotMatch(job, /continue-on-error/);
  const gate = workflowJobBlock(ci, 'e2e-portal-gate');
  assert.match(gate, /needs: \[changes, e2e-portal\]/);
  assert.match(
    gate,
    /if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.docs_only != 'true' \}\}/,
  );
  assert.match(gate, /needs\.e2e-portal\.result/);
});
```

- [x] **Step 2:** `node --test scripts/dev.test.mjs` → FAIL en esta prueba.
- [x] **Step 3: `e2e-portal`.** Nombre `E2E portal (parte ${{ matrix.shard }}/4)`, `strategy: { fail-fast: false, matrix: { shard: [1, 2, 3, 4] } }`, `timeout-minutes: 30`. El paso de la suite llama a `node scripts/e2e-portal-shard.mjs run "${{ matrix.shard }}"` y conserva `IWANA_PORTAL_E2E_TRACE`, `S3_ENDPOINT`, `pipefail` y `tee`. El resumen saneado sigue igual, por parte. Se sube siempre `e2e-portal-results-${{ matrix.shard }}`; la evidencia de fallo lleva la parte en el nombre para no chocar.
- [x] **Step 4: `e2e-portal-gate`**, visible como «E2E portal»: copia de `e2e-operativo-gate` (checkout, Node y descarga, sin install), con `node scripts/e2e-portal-shard.mjs gate …`. Queda en rojo si `needs.e2e-portal.result` no es `success`, después de imprimir el motivo.
- [x] **Step 5: R4.1:** `shard: [1, 2]`, rótulos `/2` y comentarios. Los límites de 40 y 36 minutos se quedan hasta recalibrar con 5 corridas.
- [x] **Step 6:** `pnpm test:tooling` → PASS, sin bajar del conteo inicial.

### Task 4: documentos

- [x] Runbook R4.1 («Reparto en 3 partes»): 2 partes, solo specs con API real, y el agregador del portal.
- [x] Spec de noviembre v1.3: el titular elige el 2026-12-28 la opción C de esa spec (solo API real, en 2 partes); se enlaza este plan.
- [x] `.agents/skills/e2e-testing-patterns/SKILL.md:132`: una spec simulada nueva no se asigna; una `-live`, sí. Después, `pnpm sync:skills:check`.
- [x] ADR-118 (propuesto): nota de que sus cifras son anteriores al ADR-122.
- [x] `INFORME-TRANSVERSAL-TIEMPOS-ENTREGA-v1.0.md`: medición antes y después. No se crea un informe nuevo.

### Task 5: verificación

- [x] `sr-qa`: con Docker, `E2E_R41_SHARD=1` y luego `=2` contra un entorno recién creado, dos veces cada una y en serie (spec de noviembre §6, criterio 5). Esperado: 97 pruebas entre las dos, 95 aprobadas y las 2 omisiones declaradas.
- [x] `sr-qa`: `node scripts/e2e-portal-shard.mjs run 1` en local → 332 pruebas en su parte y archivo de resultados legible.
- [x] `sr-qa`: una sola vez, comparar por identificador que las 78 omitidas de «E2E portal» están en el listado de R4.1.
- [x] `test-change-reviewer`: revisa las tres pruebas de herramientas modificadas; ninguna puede aflojar una guarda sin otra que la sustituya.
- [x] Publicado con orden del titular el 2026-12-28. **G6.5 GO** en `3ddf4538`: corrida 52375766735, 21 min, todos los trabajos en verde. «E2E portal»: 1.328 listadas, 1.250 aprobadas y 78 omitidas que corren en R4.1. R4.1: 97 listadas, 95 aprobadas y 2 omisiones declaradas.

**Resultado (2026-12-28, en local, sin publicar).** R4.1, dos rondas con entorno nuevo: 97 listadas, 95 aprobadas y las 2 omisiones declaradas en cada una, 0 fallidas; agregador en verde. Partes 1 y 2: 15,5 y 9,3 min en la primera ronda, 11,6 y 8,6 en la segunda. «E2E portal» parte 1 de 4: 332 pruebas, 316 aprobadas y 16 omitidas, 10,2 min. Las 78 omitidas del portal están por identificador en R4.1. `pnpm test:tooling`: 455 pruebas, 453 en verde y 2 omitidas. Las corridas E2E usaron `6a29d15a`; el apagado ordenado (`50f38d72`) llegó después.

### Task 6: después de la primera corrida verde

No bloquean el cambio, pero forman parte del dictamen. Fecha propuesta: 2027-01-15.

- [x] **Pasada semanal con CPU limitada.** `.github/workflows/e2e-portal-cpu-lenta.yml`, domingos 1:00 de Colombia y a mano. Falta su primera corrida. Encargo original: workflow programado que corre la suite simulada con `scripts/lib/prepush-cpu-throttle.cjs` (×4). Sustituye lo que la repetición aportaba: destapar carreras de tiempo. No bloquea publicaciones. `sr-qa` revisa sus rojos. Ejecuta `plat-ops`.
- [x] **Peticiones sin simular.** Simuladas en las seis specs; `e2e-portal-shard.mjs unmocked` deja la parte en rojo si sale otra. En `billing-menu-movil` venían de cerrar la pestaña nueva con el portal cargando; ahora esa pestaña responde en blanco. Punto de partida: en 52330069681 hay 50 líneas `Failed to proxy`, de 32 pruebas en 6 specs: `settings-calendar`, `inventory-scm-federated`, `settings-access-governance`, `settings-organization-access`, `settings-wfm-organization-sites` y `billing-menu-movil`. Cerrar el comodín de cada una y dejar «E2E portal» en rojo ante cualquier `Failed to proxy`. Ejecuta `sr-qa`.
- [x] **Foco tardío en Programación** (`portal-wfm-scheduling:1485`, prueba ajustada en `75d1f0d1`). Leído en el código, sin medir con personas: en la hora, el foco vuelve de inmediato y se repite tras un `setTimeout(0)`, imperceptible. En la fecha, `DatePicker` espera la animación de cierre: quien pulse Tab en ese instante vuelve al botón y debe repetir la tecla. No se pierde nada escrito; no se cambia la pieza.

## 5. Criterios de aceptación

1. Corrida de `main` en verde: «E2E portal» con 1.250 aprobadas o más y R4.1 con 95 o más, sin fallidas ni inestables.
2. Toda prueba omitida en «E2E portal» aparece aprobada en R4.1 o declarada en `baseline.skipped`.
3. En 5 corridas: mediana de la parte más larga de E2E ≤ 15 min y mediana del CI ≤ 20 min.
4. Quitar una parte, una spec `-live` del manifiesto o una prueba deja el CI en rojo (pruebas de la tarea 1 y 2).
5. Un push solo de documentos omite los dos E2E, como hoy.

## 6. Dictamen de `sr-qa` (2026-12-28)

**Favorable con condiciones.** Las pruebas simuladas no comprueban nada contra la API real en R4.1: las peticiones que se escapan no tienen aserciones. Las 22 specs de la tarea 2 quedan confirmadas.

Los dos agregadores encadenados cumplen su condición de que cada prueba apruebe en al menos un trabajo. No hace falta clasificar a mano las specs simuladas: bastan `checkPortalSpecs` y `portal.specs`. Límite conocido: borrar una spec y añadir otra en el mismo cambio no altera el número.

Lo que sí se pierde es una segunda pasada con la máquina cargada. En 98 publicaciones destapó un defecto real: los tableros de Comercial y Soporte cargaban dos veces y perdían el foco. Lo compensa la pasada semanal de la tarea 6.

## 7. Riesgos y vuelta atrás

| Riesgo                                                                         | Respuesta                                                                           |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Un orden de archivos nuevo descubre una dependencia oculta                     | El reparto es determinista: el fallo se reproduce con la misma parte                |
| 17 trabajos por corrida frente a 14; el plan Free de GitHub admite 20 a la vez | Una corrida por rama a la vez; se mide la espera en cola                            |
| Las partes se desequilibran al crecer                                          | El agregador imprime los minutos por parte; se revisa si la más larga supera 15 min |

Vuelta atrás: revertir el commit. No hay migraciones ni datos.

## 8. Fuera de alcance

Partir Integración en 2, unitarias sin doble verificación de tipos, acortar `pnpm prepush`, sumar al CI las pruebas de `apps/web` y `e2e/tests/api/`, y cambiar `workers` o reintentos. Son las fases siguientes del mismo análisis. Tampoco se cubre aquí que Inventario, Soporte y Comercial carezcan de recorrido propio con API real en el CI.
