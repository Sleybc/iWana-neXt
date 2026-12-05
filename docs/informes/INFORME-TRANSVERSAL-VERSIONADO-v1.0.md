# INFORME — Versionado del sistema iWana neXt

**Fecha:** 2026-12-05 · **Decisión:** [ADR-121 (propuesto)](../adrs/ADR-121-Versionado-del-Sistema.md), pendiente del CTO · **Plan:** [2026-12-05-versionado-sistema](../plans/2026-12-05-versionado-sistema.md)
**Estado:** G6 ✅ en local, sin commit al emitir este informe. G6.5 pendiente del push.

## Resultado

El sistema queda en `v0.1.0`, con una sola versión para todo y una única fuente: `packages/shared/src/release/release-notes.json`, de donde salen `APP_VERSION` y `RELEASE_NOTES`. La versión se ve en el pie del menú lateral del portal y de la consola, en `/dashboard/novedades` del portal, en Swagger y en el log de arranque de la API y del worker. `pnpm release <patch|minor|major>` sube la versión, regenera `CHANGELOG.md`, commitea solo sus rutas y crea el tag anotado. Nunca hace push. `/health` sigue sin versión (ADR-121 (propuesto) D8).

| Bloque | Rol | Entrega |
| --- | --- | --- |
| B1 | AI-EM-ARCH | ADR-121 (propuesto), plan, `AGENTS.md` y paso 6-bis de `iwana-checkpoint-commit` |
| B2 | plat-ops | `release/` en shared, `scripts/release.mjs` y su prueba, `CHANGELOG.md` |
| B3 | sr-backend | `setVersion(APP_VERSION)` y log de arranque en `apps/api` y `apps/worker` |
| B4 | fe-platform | Pie del `Sidebar` de portal y web, página Novedades y sus specs |
| B5 | gate-verifier, contract-drift-reviewer | Gates y revisión del contrato |

La revisión del contrato encontró un hallazgo mayor, H1: el JSON escrito por el script no coincidía con el formato de Prettier, y lint-staged lo reformateaba en el commit. Se encontraron también cuatro menores: validar las frases, comprobar el tag antes de escribir, sincronizar la versión en los 10 `package.json` y la cobertura del script. Todos quedaron corregidos. El ensayo en un repo temporal deja el árbol limpio después del release.

## Pruebas: línea base → después

Conteo real con `turbo run test --filter=<pkg> --force --concurrency=1`, sin caché.

| Paquete | Suites | Tests | Skipped | Fallos |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 73 → 74 | 977 → 984 | 0 | 0 |
| `@iwana/api` (unit) | 747 → 747 | 10.872 → 10.872 | 11 → 11 | 9 → 9 (las mismas 4 suites, previas) |
| `@iwana/worker` | — → 32 | — → 364 | 0 | 0 (una corrida inestable en `execution-order-inventory-rescan.service.spec.ts`, verde al repetir) |
| `@iwana/portal` | 494 → 495 | 6.079 → 6.082 | 1 → 1 | 0 |
| `@iwana/web` | 47 → 47 | 441 → 443 | 0 | 0 |
| `release.test.mjs` | — | 7/7 | — | 0 |

La línea base del portal se midió con el árbol ya modificado (495/6.082). La de HEAD se reconstruye restando los specs nuevos: `novedades/page.spec.tsx` (1 suite, 1 test) y 2 casos en `Sidebar.spec.tsx` (79 → 81, medidos por fe-platform). Una corrida final sin caché lista y ejecuta ambos specs.

Las 4 suites rojas de api que ya fallaban en la línea base son `bootstrap-platform-admin`, `portal-url`, `access-permission-catalog.invariant` y `ola4-scope.arch`. El único cambio de la ola en api es `main.ts`.

`test:tooling` da 350 pass, 2 fallos previos en `lan-ops.test.mjs` y 26 canceladas: son las pruebas de R7 contra Postgres, que se cancelaron porque Docker estaba apagado.

Lint y typecheck pasan con exit 0 en shared, api, worker, portal y web. `sync:skills:check` y `sync:agents:check` dan OK, y la auditoría de citas, 0 bloqueantes.

## Revisiones omitidas

`boundary-reviewer` no se lanzó, porque en api y worker solo se importa `APP_VERSION` de `@iwana/shared` en `main.ts` y no hay acceso entre módulos. `test-change-reviewer` tampoco: los specs existentes solo ganan casos, y no cambia ningún fixture ni expectativa.

## Pendientes

- Aprobación de ADR-121 (propuesto) por el CTO.
- Tag `v0.1.0` sobre el commit de la ola y push con `--follow-tags` en el tren. G6.5 se declara con el CI de `main` en verde.
- Evidencia en el navegador del pie y de Novedades: no se tomó porque Docker y `pnpm dev` estaban apagados.
- Repetir `test:tooling` con Docker arriba para cerrar las 26 canceladas.

**Omitido / sin verificar / riesgo:** no hay versión en `/health` (por decisión), ni Novedades en la consola web, ni aviso de versiones distintas entre API y frontends. Faltan el navegador, R7 con Docker y la ruta de fallo del commit dentro de `pnpm release`. Riesgo: tras un release, el `dist` de shared sirve la versión anterior hasta que se recompile.
