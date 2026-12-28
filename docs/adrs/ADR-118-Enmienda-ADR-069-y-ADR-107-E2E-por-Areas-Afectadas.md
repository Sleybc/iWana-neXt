# ADR-118: E2E por áreas afectadas en CI (enmienda de ADR-069 §Decisión 2 y de ADR-107 D7)

**Versión:** 1.0
**Estado:** Propuesto
**Pendiente de:** aprobación del CTO. Nada de este ADR está implementado en `.github/workflows/ci.yml`: hasta que el CTO lo apruebe, G6.5 sigue exigiendo los dos jobs E2E verdes en cada SHA publicado
**Fecha:** 2026-11-28
**Nota (2026-12-28):** las cifras y las áreas de este ADR son anteriores al [ADR-122](ADR-122-Enmienda-ADR-069-Cada-Prueba-E2E-Una-Vez.md), que dejó R4.1 solo con las specs que usan la API real. Hay que medir de nuevo antes de decidirlo
**Autor:** AI-EM-ARCH (sesión ejecutora, Claude Code)
**Módulos:** plataforma transversal — CI (`.github/workflows/ci.yml`), gate G6.5, cierre de fase
**Relacionado:** [ADR-069](ADR-069-Gates-G6.5-Merge-Readiness.md) (taxonomía G6 / G6.5 / G7; se enmienda §Decisión 2) · [ADR-107](ADR-107-Publicacion-por-Lotes-y-G6.5-Asincrono.md) (push por tren y D7; se amplía D7) · [informe de tiempos de entrega](../informes/INFORME-TRANSVERSAL-TIEMPOS-ENTREGA-v1.0.md)

---

## 1. Contexto

Cada push a `main` espera unos 21 min de CI. El job que fija ese tiempo es **«E2E operativo R4.1»** (`execution-orders-e2e`): corre 399 pruebas de API contra servicios reales con **1 worker** (`e2e/playwright.api.config.ts`, `workers: 1`). Los demás jobs terminan en la mitad del tiempo.

Duración por job en las dos últimas corridas verdes de `main`, ambas del 2026-11-28 (`gh run view`):

| Job                               | Run 46192195601 (`7d6ca430`)                                        | Run 46169331863 (`576237d2`) |
| --------------------------------- | ------------------------------------------------------------------- | ---------------------------- |
| E2E operativo R4.1                | 21 min 32 s (`passed=399 failed=0 skipped=2`, omisiones con motivo) | 20 min 05 s                  |
| Integration (PostgreSQL + Redis)  | 10 min 27 s                                                         | 7 min 18 s                   |
| E2E portal                        | 10 min 12 s                                                         | 10 min 08 s                  |
| Unit tests (api)                  | 6 min 35 s                                                          | 9 min 06 s                   |
| Static (lint + typecheck + build) | 4 min 37 s                                                          | 3 min 12 s                   |
| Imágenes production               | 3 min 30 s                                                          | 3 min 35 s                   |
| **Corrida completa**              | **21 min 52 s**                                                     | **20 min 20 s**              |

En las 12 últimas corridas verdes de `main`, R4.1 tardó entre 17 y 22 min y E2E portal entre 9 y 10 min. Sin R4.1, la ruta crítica bajaría a unos 10 min, que es lo que tardan Integration y E2E portal.

Hoy `ci.yml` solo distingue un tipo de cambio: los pushes de solo documentación (ADR-107 D7, job `changes`, `ci.yml:28-142`). Cualquier otra ruta corre los seis jobs pesados, aunque el cambio no pueda afectar a lo que prueba un E2E. Por ejemplo, un cambio solo de `apps/portal` corre igual las 399 pruebas de API de R4.1.

ADR-069 §Decisión 2 define G6.5 como una corrida verde de `production-images` **y** `execution-orders-e2e` por SHA, con cero fallos y conteo mínimo. Saltar un job E2E en algún push cambia esa definición, y por eso este ADR solo propone.

### Medición del ahorro posible

Se simuló la regla de §2 sobre los **59 pushes a `main` entre el 2026-11-19 y el 2026-11-28**, con el diff de cada push respecto del anterior:

| Resultado                                                     | Pushes         |
| ------------------------------------------------------------- | -------------- |
| Solo documentación (ya se saltan hoy, D7)                     | 8              |
| R4.1 se saltaría (sin contar los de solo documentación)       | 3 de 51 (6 %)  |
| E2E portal se saltaría (sin contar los de solo documentación) | 9 de 51 (18 %) |
| Ambos se saltarían (sin contar los de solo documentación)     | 0              |

R4.1 se salta poco porque 39 de los 59 pushes tocan `apps/api`, 23 tocan `e2e/` y 11 tocan `packages/shared`. Los trenes de ADR-107 D2 agrupan hasta 4 olas, así que un push suele tocar varias áreas. Saltar solo E2E portal **no acorta la ruta crítica**, porque R4.1 sigue corriendo. El ahorro real de ruta crítica, de unos 10 min por push, se daría en el 6 % de los pushes.

## 2. Decisión propuesta

### P1 — Áreas por job E2E

El job `changes` publica dos salidas nuevas, `e2e_operativo` y `e2e_portal`. Cada job E2E corre si su salida vale `true` y se salta si vale `false`. La tabla describe las áreas de cada job; la regla que decide es la de P2.

| Job                           | Corre si el diff del push toca                                                                                                                                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `execution-orders-e2e` (R4.1) | `apps/api/`, `apps/worker/`, `packages/*`, `e2e/`, `docker-compose*`, `scripts/e2e-*`, `.github/workflows/` y los archivos raíz del workspace (`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig*`, `.env*.example`) |
| `e2e-portal`                  | `apps/portal/`, `packages/ui/`, `packages/shared/`, `packages/config/`, `e2e/`, `scripts/next-standalone-e2e.mjs`, `scripts/check-e2e-quarantine.mjs`, `.github/workflows/` y los mismos archivos raíz                                              |

En CI, E2E portal corre contra un build standalone de `apps/portal` con la API simulada por `page.route`. Por eso no depende de `apps/api` ni de `apps/worker`.

### P2 — La lista se lee al revés: se salta solo lo que está en una lista de exclusión

Para que una ruta olvidada no produzca un falso verde, el job **no** se salta por no encontrar sus áreas. Se salta solo si **todas** las rutas del diff caen en su lista de exclusión declarada:

- R4.1 se salta solo si todas las rutas están bajo `apps/portal/`, `apps/web/` o `docs/`.
- E2E portal se salta solo si todas las rutas están bajo `apps/api/`, `apps/worker/`, `apps/web/`, `packages/database/`, `packages/storage/`, `docker-compose*`, `scripts/e2e-provision-operational.mjs`, `scripts/e2e-redis-fault.mjs` o `docs/`.

Una ruta nueva o que nadie clasificó corre ambos jobs. Rige la misma regla de ADR-107 D7: ante cualquier duda, se corre todo. Esto incluye un SHA base nulo o todo ceros, un evento sin regla, un fetch o un diff fallido y un diff vacío. La simulación de §1 usa estas listas.

### P3 — La base del diff es el último SHA en que el job quedó verde

La detección actual compara `github.event.before` con `github.sha`. Para E2E eso no basta. Si un push A rompe R4.1 y el push siguiente B solo toca `apps/portal`, el diff de B saltaría R4.1 y `main` quedaría verde con la regresión de A dentro.

Por eso la base de cada job E2E es **el último SHA de `main` en que ese job corrió y quedó verde**, no `before`. Si `before` no tiene una corrida completa y verde de ese job, o si no se puede determinar, el job corre.

### P4 — Corridas completas obligatorias

Los dos jobs E2E corren completos, sin clasificación de rutas:

1. **Al cerrar una fase.** El informe de cierre registra una corrida con ambos E2E ejecutados y verdes sobre el SHA de cierre. Un job saltado no cuenta para el cierre.
2. **Antes de G7.** Ningún paso de G7 se apoya en una corrida con un E2E saltado.
3. **Cada noche sobre la cabeza de `main`** (`schedule`), para acotar a una jornada la ventana de un falso verde.
4. **A pedido**, con `workflow_dispatch` y la entrada `e2e: completo`. La salida de `changes` vale `true` para los dos jobs.

### P5 — Qué se enmienda

- **ADR-069 §Decisión 2.** En un push intermedio, G6.5 queda cumplido con `production-images` verde y cada job E2E **verde o saltado por P2 y P3**. El salto debe ir registrado en el resumen del job `changes`, con la lista de rutas y el SHA base. Para cerrar una fase y para G7 rige P4: ambos E2E ejecutados y verdes. Las condiciones de cero fallos, conteo mínimo y cleanup de cada job ejecutado no cambian.
- **ADR-107 D7.** La detección pasa de una salida (`docs_only`) a tres (`docs_only`, `e2e_operativo`, `e2e_portal`). `docs_only` y sus reglas no cambian.

### P6 — Qué no cambia

- `production-images`, `static`, `unit` e `integration` corren en todo push que no sea solo de documentación.
- Los jobs E2E que corren mantienen todos sus gates: marcadores, conteo mínimo, cero fallos, omisiones con motivo, cuarentena y cleanup.
- Siguen vigentes `concurrency` sin cancelación, una corrida por SHA publicado, el push por tren y G7.

## 3. Riesgos

| Riesgo                                                                                                                                                  | Efecto                                                                                                                                                                           | Mitigación                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rutas mal declaradas: una dependencia real queda en la lista de exclusión (por ejemplo, un spec de portal que deja de usar mocks y llama a la API real) | Falso verde en G6.5 de un push intermedio                                                                                                                                        | P2 (solo se salta lo que está en la lista de exclusión), P4 (corrida nocturna y de cierre) y revisión de las listas en cada cambio de `playwright.*.config.ts` o de un `webServer` |
| La detección es por push y no por commit                                                                                                                | Los commits intermedios de un tren nunca tienen su propia corrida, igual que hoy con D7. Un tren que mezcla un cambio de API y otro de portal corre todo, así que no hay pérdida | Ninguna adicional: es la granularidad de ADR-107 D2                                                                                                                                |
| Un rojo anterior queda tapado por un push que no toca su área                                                                                           | Regresión en `main` con corrida verde                                                                                                                                            | P3: la base es el último verde del job, no `before`                                                                                                                                |
| El gate de G6.5 confunde «saltado» con «fallido» o con «verde»                                                                                          | Un verificador acepta como G6.5 un job que no corrió, o rechaza un salto válido                                                                                                  | El resumen de `changes` publica el motivo, y `gate-verifier` exige ese motivo para aceptar un salto                                                                                |
| El ahorro medido es pequeño (§1: 6 % de los pushes)                                                                                                     | Se paga la complejidad de la detección por poco tiempo ganado                                                                                                                    | Criterio de retiro en §5                                                                                                                                                           |

## 4. Alternativas consideradas

| Alternativa                                                                       | Estado                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Repartir R4.1 en 3 shards de Playwright**                                       | En implementación aparte; no necesita ADR porque no cambia G6.5: las 399 pruebas siguen corriendo en cada push. Ataca el mismo job y, si R4.1 baja de 21 a unos 8 min, la ruta crítica pasa a Integration y E2E portal (unos 10 min) en el 100 % de los pushes, no en el 6 %. **Se recomienda que el CTO decida este ADR después de medir el sharding** |
| Caché de capas Docker en CI                                                       | En implementación aparte. Reduce el arranque de los jobs con imágenes, no cambia la cobertura                                                                                                                                                                                                                                                           |
| `cancel-in-progress: true` en `main`                                              | Ya rechazada en ADR-107 §3: dejaría trenes sin verificar                                                                                                                                                                                                                                                                                                |
| Caché remota de Turbo                                                             | Ya rechazada en ADR-107 §3: el gate de cobertura exige `0 cached`                                                                                                                                                                                                                                                                                       |
| Saltar por módulo dentro de `apps/api` (cada spec de R4.1 asociado a sus módulos) | No se propone: subiría el porcentaje de saltos, pero R4.1 prueba flujos que cruzan módulos (OT, inventario, auditoría), y el riesgo de falso verde crecería con cada módulo                                                                                                                                                                             |
| No hacer nada                                                                     | Válida si el sharding deja la ruta crítica cerca de 10 min                                                                                                                                                                                                                                                                                              |

## 5. Medición y criterio de reversión

**Cómo se mide**, durante las dos semanas siguientes a la implementación y a partir de `gh run list --workflow ci.yml --branch main`:

1. Porcentaje de pushes, sin contar los de solo documentación, en que se saltó cada job E2E.
2. Mediana y p90 de la ruta crítica (de `createdAt` a `updatedAt`) frente a las dos semanas anteriores.
3. Regresiones detectadas por una corrida completa (P4) en un área que un push anterior se saltó.

**Se revierte**, es decir, se vuelve a correr ambos E2E en todo push que no sea solo de documentación, si ocurre cualquiera de estas condiciones:

- Una sola regresión que una corrida completa de P4 detecta en un área que se había saltado. Eso prueba que las listas de P2 están mal o que P3 falló.
- Al cabo de las dos semanas, R4.1 se saltó en menos del 15 % de los pushes que no son solo de documentación, o la mediana de la ruta crítica bajó menos de 2 min. En ese caso el ahorro no paga la complejidad.

Revertir es quitar las salidas `e2e_operativo` y `e2e_portal` y volver a la condición `docs_only != 'true'` en los dos jobs. ADR-069 §Decisión 2 recupera entonces su redacción original.

## 6. Decisión del CTO

Pendiente. Se pide decidir:

1. Si se aprueba P1 a P6, o se espera a la medición del sharding (§4, recomendado).
2. Si la corrida nocturna de P4.3 es obligatoria o basta con P4.1, P4.2 y P4.4.
3. Los umbrales de reversión de §5 (15 % de saltos y 2 min de mediana).

Si se aprueba, la implementación es una ola de `plat-ops` sobre `ci.yml` (job `changes`, condiciones de los dos jobs E2E, `schedule` y `workflow_dispatch`) y una enmienda del subagente `gate-verifier` (`.claude/agents/`) para aceptar un salto con motivo. Esa ola es síncrona, porque cambia CI (ADR-107 D3).
