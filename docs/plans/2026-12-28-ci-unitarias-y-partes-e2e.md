# Unitarias sin repetir tipos y partes E2E equilibradas Implementation Plan

> **For agentic workers:** implement this plan with `executing-plans`. Steps use checkbox (`- [ ]`) syntax for tracking.

**Estado:** Cerrado el 2026-12-29 con G6.5 GO (corrida 52462608784, `7298981d`). Cambio de alcance: la API sigue revisando tipos en Jest (sección 2). El criterio 4 no se cumple en esa corrida: tardó 21,4 min por una descarga lenta en GitHub; la 52454198990, en rojo por una prueba ajena, tardó 13,1. Medición en el informe de tiempos §3.1.

**Goal:** bajar el CI de unos 15–16 minutos a unos 13 sin quitar ninguna prueba ni ninguna exigencia.

**Architecture:** tres cambios que solo rinden juntos. Las unitarias de `portal` dejan de revisar tipos, que ya revisa el job `static`. «E2E portal» reparte sus archivos por duración y no por número de pruebas. R4.1 pasa de 2 a 3 partes por su manifiesto.

**Tech Stack:** GitHub Actions, Jest 29.7 con ts-jest 29.4.6, Playwright, Node 24 (`node --test`).

---

## 1. Punto de partida

Cinco corridas del 2026-12-28 (52375766735, 52381662608, 52399288264, 52416748220 y 52422072932). Tres trabajos se turnan en el último lugar:

| Trabajo más lento de cada grupo | Hoy, minutos | Causa                                                                                       |
| ------------------------------- | ------------ | ------------------------------------------------------------------------------------------- |
| Unitarias (`portal` o `api`)    | 9,9–16       | Cada proceso de Jest repite la revisión de tipos                                            |
| E2E portal                      | 11,2–15,1    | Reparte por número de pruebas. Cuatro archivos lentos llevan una parte a 765 s y otra a 405 |
| R4.1                            | 12,8–15,4    | La preparación fija cuesta 6–7 min por parte, y diez specs crean además su propia empresa   |

Crear una empresa cuesta unos 27 s en `beforeAll` y no se cuenta en la duración de las pruebas. La parte 1 de R4.1 crea ocho y la 2, dos.

### Previsto

Simulado sobre esas cinco corridas, con sus duraciones reales. Media del CI completo: 15,2 min hoy.

| Qué se cambia                  | CI completo          | Veredicto                                                                |
| ------------------------------ | -------------------- | ------------------------------------------------------------------------ |
| Solo las unitarias             | 15                   | Descartada: el último lugar pasa a E2E                                   |
| Solo las partes E2E            | 14,2                 | Descartada: el último lugar pasa a las unitarias                         |
| **Los tres, sin tocar la API** | **13,1** (11,9–14,0) | **Elegida**                                                              |
| Los tres, con la API           | 12,6                 | Descartada: sus pruebas dejarían de compilar como producción (sección 2) |

Es una simulación, no una promesa: los runners de GitHub varían hasta un 60 % en el mismo trabajo (unitarias del portal, 9,9 y 16 min con las mismas pruebas).

## 2. Lo que ya se comprobó

En una copia de `fa2dcbea`, con 2 procesos como en el CI y sin caché. Los fragmentos de código de las tareas 1 a 3 también se probaron ahí, en rojo y en verde:

| Unitarias | Una cuarta parte, hoy | Sin tipos     | Suite completa sin tipos                                         |
| --------- | --------------------- | ------------- | ---------------------------------------------------------------- |
| Portal    | 225 s                 | 141 s (−37 %) | 606 suites, 8.551 pruebas y 1 omitida; cobertura igual (84,99 %) |
| API       | 192 s                 | 95 s (−51 %)  | 809 suites, 12.581 pruebas y 11 omitidas; descartada, ver abajo  |

- **La revisión de tipos no se pierde en el portal.** `static` corre `tsc` sobre sus 607 archivos de pruebas. Con un error de tipos puesto a propósito, `typecheck` da rojo.
- **La API queda fuera.** Sin la compilación completa, los decoradores pierden el tipo de los enums y alias (`design:type` pasa de `String` a `Object`), y producción lo usa para convertir lo que recibe (`enableImplicitConversion`). Lo encontró `test-change-reviewer`. La alternativa que sí compila igual, `diagnostics: false`, no ahorra nada: 172 s contra 172 s en una cuarta parte de la suite.
- **Los demás paquetes tampoco.** `tsc` excluye las pruebas de `@iwana/db`, `@iwana/shared` y `worker`: ahí ts-jest es su única revisión de tipos.

R4.1 en local, una ronda contra API real: parte 1, 16 de 16 en 8,0 min; parte 3, 49 de 49 en 7,6 min. Ninguna spec dependía de una vecina. Crear una empresa cuesta unos 30 s.

## 3. Archivos

| Archivo                                                                                                 | Cambio                                                 |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `apps/portal/jest.config.js`                                                                            | `isolatedModules: true`                                |
| `scripts/lib/e2e-portal-split.mjs`, `scripts/e2e-portal-shard.mjs`, `scripts/e2e-portal-shard.test.mjs` | Reparto por duración                                   |
| `e2e/r41-shards.json`                                                                                   | `portal.seconds`, `shards: 3` y archivos de la parte 3 |
| `scripts/e2e-provision-operational.mjs`, `scripts/e2e-r41-gate.mjs`, `scripts/e2e-r41-gate.test.mjs`    | El desvío entre partes usa el tiempo real              |
| `.github/workflows/ci.yml`                                                                              | Matriz y rótulos de R4.1; comentarios                  |
| `scripts/dev.test.mjs`                                                                                  | Vigila qué paquetes omiten tipos                       |
| Spec `2026-11-25-plat-ops-ci-e2e-operativo-shards.md` y runbook R4.1                                    | Tres partes y reparto por duración                     |

## 4. Tareas

### Task 1: unitarias de `portal` sin repetir tipos (`sr-backend`)

- [x] **Step 1:** prueba en `scripts/dev.test.mjs`: solo `apps/portal/jest.config.js` puede omitir tipos, `tsc` revisa todas sus pruebas y el paso «Typecheck» de `static` no se puede anular. Da rojo ante once formas de saltársela.
- [x] **Step 2:** `isolatedModules: true` en el `tsconfig` en línea de ts-jest de `apps/portal/jest.config.js`.
- [x] **Step 3:** la API vuelve a su estado anterior (sección 2).

### Task 2: «E2E portal» por duración (`plat-ops`)

Probado con los tiempos de las tres últimas corridas: la parte más lenta baja de 729, 644 y 765 s a 588, 624 y 580.

- [x] **Step 1: pruebas en rojo** en `scripts/e2e-portal-shard.test.mjs`:

```diff
@@ -2,5 +2,5 @@
 import test from 'node:test';

-import { portalConfig, splitByTestCount, verifyPortalGate } from './lib/e2e-portal-split.mjs';
+import { portalConfig, splitByDuration, verifyPortalGate } from './lib/e2e-portal-split.mjs';
 import { loadManifest } from './lib/e2e-r41-shards.mjs';

@@ -25,5 +25,5 @@
 };
 const parts = () =>
-  splitByTestCount(ALL, 2).map((files, index) => ({
+  splitByDuration(ALL, 2).map((files, index) => ({
     shard: index + 1,
     suite: ALL.map((entry) => entry.id),
@@ -31,11 +31,22 @@
   }));

-test('reparte por número de pruebas, sin perder ni repetir archivos', () => {
-  const split = splitByTestCount(ALL, 2);
+test('reparte sin perder ni repetir archivos', () => {
+  const split = splitByDuration(ALL, 2);
   assert.deepEqual(split, [
     ['portal-a.spec.ts', LIVE],
     ['portal-b.spec.ts', 'portal-c.spec.ts'],
   ]);
-  assert.deepEqual(splitByTestCount([...ALL].reverse(), 2), split, 'no depende del orden');
+  assert.deepEqual(splitByDuration([...ALL].reverse(), 2), split, 'no depende del orden');
+});
+
+test('una spec lenta pesa por sus segundos, no por su número de pruebas', () => {
+  assert.deepEqual(splitByDuration(ALL, 2, { 'portal-c.spec.ts': 60 }), [
+    ['portal-c.spec.ts'],
+    ['portal-a.spec.ts', 'portal-b.spec.ts', LIVE],
+  ]);
+  assert.throws(
+    () => splitByDuration(ALL, 2, { 'portal-renombrada.spec.ts': 60 }),
+    /no están en la suite: portal-renombrada\.spec\.ts/u,
+  );
 });

@@ -73,4 +84,8 @@
   assert.throws(() => portalConfig({ portal: { shards: 2, reason: 'x' } }), /passed/u);
   assert.throws(() => portalConfig({ portal: { shards: 2, passed: 1, reason: ' ' } }), /reason/u);
+  assert.throws(
+    () => portalConfig({ portal: { shards: 2, passed: 1, reason: 'x', seconds: { a: 0 } } }),
+    /seconds\[a\]/u,
+  );
 });

@@ -80,4 +95,5 @@
     shards: manifest.portal.shards,
     passed: manifest.portal.passed,
+    seconds: manifest.portal.seconds,
   });
 });
```

- [x] **Step 2:** `scripts/lib/e2e-portal-split.mjs`:

```diff
@@ -14,16 +14,29 @@
     throw new Error('e2e/r41-shards.json: portal.reason debe ser un texto no vacío');
   }
-  return { shards, passed };
+  const seconds = manifest.portal.seconds ?? {};
+  for (const [file, value] of Object.entries(seconds)) {
+    if (!Number.isSafeInteger(value) || value < 1) {
+      throw new Error(`e2e/r41-shards.json: portal.seconds[${file}] debe ser un entero positivo`);
+    }
+  }
+  return { shards, passed, seconds };
 }

-/** Archivos por parte: el de más pruebas va a la parte con menos. Determinista. */
-export function splitByTestCount(tests, shards) {
+// Media de las specs sin duración propia en el manifiesto (cinco corridas, 2026-12-28).
+const SECONDS_PER_TEST = 1.3;
+
+/** Archivos por parte: el más lento va a la parte con menos segundos. Determinista. */
+export function splitByDuration(tests, shards, seconds = {}) {
   const counts = new Map();
   for (const { file } of tests) counts.set(file, (counts.get(file) ?? 0) + 1);
+  const unknown = Object.keys(seconds).filter((file) => !counts.has(file));
+  if (unknown.length > 0) {
+    throw new Error(`portal.seconds cita specs que no están en la suite: ${unknown.join(', ')}`);
+  }
+  const weights = [...counts].map(([file, n]) => [file, seconds[file] ?? n * SECONDS_PER_TEST]);
   const parts = Array.from({ length: shards }, () => ({ total: 0, files: [] }));
-  const ordered = [...counts].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
-  for (const [file, count] of ordered) {
+  for (const [file, weight] of weights.sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))) {
     const lightest = parts.reduce((best, part) => (part.total < best.total ? part : best));
-    lightest.total += count;
+    lightest.total += weight;
     lightest.files.push(file);
   }
```

- [x] **Step 3:** `scripts/e2e-portal-shard.mjs`:

```diff
@@ -17,5 +17,5 @@

 import { escapeWorkflowCommand } from './e2e-r41-gate.mjs';
-import { portalConfig, splitByTestCount, verifyPortalGate } from './lib/e2e-portal-split.mjs';
+import { portalConfig, splitByDuration, verifyPortalGate } from './lib/e2e-portal-split.mjs';
 import {
   collectReportTests,
@@ -43,5 +43,5 @@

 function run(rawShard) {
-  const { shards } = portalConfig(loadManifest().manifest);
+  const { shards, seconds } = portalConfig(loadManifest().manifest);
   let shard;
   try {
@@ -64,5 +64,5 @@
     }
     const listed = readReport(listPath);
-    const files = splitByTestCount(listed, shards)[shard - 1];
+    const files = splitByDuration(listed, shards, seconds)[shard - 1];
     // Sin filtros Playwright correría la suite entera.
     if (files.length === 0) throw new Error(`la parte ${shard} quedó sin specs`);
```

- [x] **Step 4:** en `portal` de `e2e/r41-shards.json`. Son las cuatro specs que más se apartan de la media; las demás pesan 1,3 s por prueba:

```json
"seconds": {
  "portal-reagendar-visita.spec.ts": 300,
  "portal-crm-oportunidades-tablero.spec.ts": 175,
  "portal-billing-ficha-tarjetas.spec.ts": 165,
  "portal-billing-menu-movil.spec.ts": 150
}
```

Una spec renombrada que siga en la lista deja el trabajo en rojo. Una spec lenta nueva no: el agregador ya publica los minutos por parte.

### Task 3: R4.1 en 3 partes (`plat-ops`, después de la 2: comparten el manifiesto)

- [x] **Step 1:** `shards: 3` en `e2e/r41-shards.json`. Pasan a la parte 3 estas seis; el resto no se mueve:

| Parte | Specs | Pruebas más empresas propias | Contenido                                                                                                                                                                                         |
| ----- | ----- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | 7     | 158 + 4 × 27 = 266 s         | `crm-contact-pending`, `crm-conversion-failure`, `importacion-uisp`, `mod05-cierre-venta`, `mod05-cierre-venta-f2`, `mod05-facturacion-ficha`, `users-warehouse`                                  |
| 2     | 10    | 238 + 27 = 265 s             | Grupo `tenant-privacidad` (7), `network-provisioning`, `billing-primer-cobro-completo`, `reagendar-visita`                                                                                        |
| **3** | 6     | 123 + 5 × 27 = 258 s         | `portal-billing-flow`, `portal-billing-iva-cortesias-live`, `portal-busqueda-global`, `portal-crm-ciclo-facturacion-live`, `portal-crm-seguimiento-live`, `portal-importacion-uisp-usuarios-live` |

Las dos reglas del manifiesto se cumplen: el grupo de privacidad sigue junto, y MOD13 sigue sin compartir parte con las de cierre de venta. `estimatedSeconds` pasa a `{ "1": 266, "2": 265, "3": 258 }` y `balance.method` dice que suma 27 s por cada spec que crea su empresa.

- [x] **Step 2:** en `ci.yml`, `shard: [1, 2, 3]` y `/3` en el nombre del job y en «parte:» del resumen. `dev.test.mjs` ya exige que coincidan con el manifiesto.
- [x] **Step 3: el desvío entre partes.** Hoy suma solo las pruebas y pediría reequilibrar (158, 238 y 123 s) unas partes que duran lo mismo. Prueba en rojo en `e2e-r41-gate.test.mjs`:

```js
test('el desvío entre partes usa la duración de Playwright, con la preparación de cada spec', () => {
  const inputs = complete().map((entry) => ({
    ...entry,
    results: { ...entry.results, playwrightMs: 300_000 },
  }));
  const durations = durationReport(inputs);
  assert.deepEqual(
    durations.byShard.map((entry) => entry.ms),
    [300_000, 300_000],
  );
  assert.equal(durations.rebalance, false);
});
```

En `durationReport`: `byShard.push({ shard: results?.shard, ms: Number(results?.playwrightMs) || shardMs });`. En `runPlaywright`, tomar `const playwrightMs = Date.now() - suiteStartedAt` justo después del `spawnSync` de la suite, con `suiteStartedAt` justo antes, y pasarlo a `writeShardResults`, que lo escribe junto a `shards`. El rótulo del consolidado pasa a «duración por parte, con preparación de las specs (s):».

- [x] **Step 4:** comentarios de `ci.yml` que dicen «2 partes», spec v1.4 y runbook (matriz, reparto por duración y «las tres partes» para G6.5). ADR-122 no fija el número de partes: no se enmienda.

### Task 4: verificación

- [x] `pnpm test:tooling`: 481 pruebas, 479 en verde y 2 omitidas (antes 477, 475 y 2).
- [x] `sr-qa`: partes 1 y 3 de R4.1 en local, en verde (sección 2). La 2 solo pierde `crm-seguimiento`, que crea su propia empresa, y no se corrió.
- [x] `test-change-reviewer`: ninguna spec puede faltar o repetirse sin rojo; ninguna expectativa se aflojó. Sus correcciones están aplicadas.
- [x] Publicar solo con orden del titular y vigilar la corrida del SHA. G6.5 síncrono (ADR-107 D3).
- [x] Medición en `INFORME-TRANSVERSAL-TIEMPOS-ENTREGA-v1.0.md` §3.1.

## 5. Criterios de aceptación

1. Unitarias: `portal` ≥ 8.551 aprobadas y 1 omitida; `api` no cambia. Los umbrales de cobertura tampoco.
2. «E2E portal» ≥ 1.250 aprobadas y R4.1 ≥ 96, con sus 2 omisiones declaradas.
3. Un error de tipos en una prueba de `portal` deja en rojo `static`.
4. Primera corrida verde en 14 min o menos. Si tarda más, se mide y se informa; no se bajan exigencias para cumplirlo.

## 6. Riesgos

| Riesgo                                                           | Respuesta                                                                              |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `pnpm test` en local ya no avisa de un error de tipos del portal | Lo avisan el editor, `pnpm prepush` y `static`                                         |
| Un `import` que solo aporta tipos falla al transpilar            | La suite cae con «Cannot find module» y el archivo: se corrige con `import type`       |
| Una spec de R4.1 dependía de una vecina                          | Tarea 4, antes de publicar                                                             |
| Más trabajos a la vez: de 14 a 15, con tope de 20                | Cabe una corrida entera; dos publicaciones seguidas ya hacían cola antes               |
| Los pesos envejecen                                              | El agregador publica los minutos por parte; se ajustan si una pasa un 20 % a las otras |

**Volver atrás:** cada cambio se revierte por separado. Las partes, con el número en el manifiesto y en la matriz.

## 7. Fuera de alcance

- **Preparación de R4.1 (6–7 min por parte):** es el piso siguiente. Unos 2 min son crear tres empresas una tras otra, con todas sus migraciones. Bajarlo toca el alta de empresas, que es código de producto.
- «E2E portal» en 5 partes, Integración sin revisión de tipos y las unitarias de los demás paquetes.

## 8. Encargo

| Bloque       | Subagente                        | Skills obligatorias                           | De apoyo                                   |
| ------------ | -------------------------------- | --------------------------------------------- | ------------------------------------------ |
| Tarea 1      | `sr-backend`                     | `testing-patterns`, `iwana-test-evidence`     | `nestjs-expert`                            |
| Tareas 2 y 3 | `plat-ops`                       | `e2e-testing-patterns`, `testing-patterns`    | `systematic-debugging`, si falla una parte |
| Tarea 4      | `sr-qa` y `test-change-reviewer` | `iwana-test-evidence`, `e2e-testing-patterns` | —                                          |

La 1 va en paralelo con la 2 y la 3, que son una sola secuencia. `scripts/dev.test.mjs` lo edita solo la tarea 1.
