# INFORME — Versionado del sistema iWana neXt

**Fecha:** 2026-12-05 · **Decisión:** [ADR-121 (propuesto)](../adrs/ADR-121-Versionado-del-Sistema.md), pendiente del CTO · **Plan:** [2026-12-05-versionado-sistema](../plans/2026-12-05-versionado-sistema.md)
**Estado:** G6 ✅. Publicado en `95ebcf3d` y `28b71d7d` con el tag `v0.1.0`. G6.5 en rojo (corrida 47544523443); corrección de E2E en curso.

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

`test:tooling`, repetido con Docker arriba, da 380 tests: 376 pass, 0 canceladas, 2 skipped y 2 fallos previos en `lan-ops.test.mjs`, la CA interna y la copia offsite. Frente a la línea base son 7 tests más, los de `release.test.mjs`.

Lint y typecheck pasan con exit 0 en shared, api, worker, portal y web. `sync:skills:check` y `sync:agents:check` dan OK, y la auditoría de citas, 0 bloqueantes.

## Evidencia en el navegador (2026-12-05, `pnpm dev`)

| Superficie | Resultado |
| --- | --- |
| Swagger (`/api/v1/docs-json`) | `"version":"0.1.0"` |
| Portal `/dashboard/novedades` | «Versión 0.1.0 · 05/12/2026» con su frase, en modo oscuro, móvil y escritorio, sin errores nuevos en consola |
| Pie del portal | Expandido: «iWana neXt v0.1.0», 44 px de alto, enlace a Novedades. Colapsado: «v0.1.0», con el nombre accesible «iWana neXt versión 0.1.0, ver novedades» |
| Pie de la consola web | «iWana neXt v0.1.0», 44 px de alto, sin enlace |

La verificación encontró un defecto que las pruebas no detectan. En los dos pies se leía «iWana neXtv0.1.0»: el contenedor `flex` descartaba el espacio del final del `<span>`, aunque `textContent` sí lo conservaba. Se corrigió con `gap-1` en ambos contenedores y quedan 4 px medidos. Los specs de Sidebar dan 81/81 en portal y 10/10 en web. El indicador de Next.js, que solo aparece en desarrollo, tapa la esquina del pie.

## CI de main tras el push (G6.5)

`28b71d7d` se publicó con el tag `v0.1.0`. La corrida 47544523443 quedó en rojo en «E2E portal» y en las dos partes de R4.1, por el pie nuevo:

| Fallo | Causa | Corrección |
| --- | --- | --- |
| `portal-privacy.spec.ts:508`, `:525` | `getByLabel('Versión')` también encontraba el enlace del pie («iWana neXt versión 0.1.0, ver novedades») | `{ exact: true }` en el selector |
| 8 capturas `{access,organization}-{tablet,desktop}-{light,dark}` | Texto nuevo del pie: 520–560 px en el recuadro del pie, más 2 y 6 píxeles de antialiasing en el borde del aside en `access-desktop` | Las de Linux, de los `actual` del artefacto `e2e-portal-failure-1`; las de win32, regeneradas en el host Windows |
| `portal-settings-organization-access.spec.ts:12` | Bucle de recarga previo al versionado (viene de ADR-120 ola 0): `loadAccessControl` dependía de `selectedProfileId` y lo reescribía. Al crear un perfil, dos cargas en vuelo se devolvían la selección y la tabla parpadeaba | La selección se lee por ref y el callback queda estable. En la E2E, `profiles` baja de 209 a 3 peticiones; 2 pruebas unitarias nuevas fallan sin el arreglo; la E2E aislada pasa 5/5 |

En local, tras la corrección: `portal-privacy` 5/5, `portal-settings-access-ui` 12/12 y `portal-settings-organization-ui` 10/10, sin capturas nuevas tras el arreglo del bucle. Portal sin caché: 495 suites, 6.083 pasan, 1 skipped, 6.084 en total (línea base 6.082 + 2). G6.5 se declara con la corrida de esta corrección en verde.

## Verificaciones pendientes cerradas

| Punto | Resultado |
| --- | --- |
| Log de arranque de la API | Verificado: una instancia aparte en el puerto 3900, con Redis DB 14, imprime `[Bootstrap] iWana neXt API v0.1.0` |
| Log de arranque del worker | Verificado: el worker real (`node dist/main`) con `DB_NAME=test` y `REDIS_DB=14` imprime `iWana neXt worker v0.1.0` tras `app.init()`, sin errores; sus conexiones solo aparecieron en la DB 14 y en `test`. La DB 14 se vació al terminar |
| Fallos de git en `pnpm release` | Salía con 1 y sin tag, pero el mensaje proponía `git restore -- <archivos>`, que no deshace archivos ya preparados, y ante un fallo de `git tag` decía que no había commit. Ahora `git add` y `git commit` indican `git restore --source=HEAD --staged --worktree`, `git tag` indica el `git tag -a` que lo completa sin deshacer el commit, y se muestra el stderr de git. `release.test.mjs` provoca los tres fallos y ejecuta la recuperación (10/10) |

## Barrido del mismo patrón de recarga (portal y consola web)

| Caso | Clasificación | Corrección |
| --- | --- | --- |
| `PendingVisitRequestsView` (expediente de la solicitud) | Bucle real: más de 40 consultas | `hydrateMissingVisitRequestContext` devuelve el mismo objeto si nada cambia |
| `PendingVisitRequestsView` (nombres de cliente) | Resultado perdido: una respuesta descartada dejaba el nombre sin resolver | La respuesta ya no se descarta |
| `InventoryCategoryDrawer` e `InventoryClient` (prefijo sugerido) | Consulta de más | El efecto depende del prefijo escrito a mano |
| `AdditionalProductsPanel` y `AdditionalServicesPanel` | Parpadeo: la búsqueda volvía a vacío mientras se actualizaba la URL | Se descarta el eco de la URL que escribe el propio panel |
| `AdditionalProductsPanel` y `AdditionalServicesPanel` (previo al barrido) | Cada recarga pintaba el esqueleto en lugar de los filtros: el buscador se desmontaba, perdía el foco y las teclas escritas tras una pausa | El esqueleto completo solo en la primera carga; después solo la lista muestra el estado de carga |
| `AdditionalProductsPanel` y `AdditionalServicesPanel` (error de carga) | Un error con la lista vacía reemplazaba todo el panel por la alerta y ocultaba los filtros; un error al cargar más filas no se mostraba | La alerta con «Reintentar» va en la zona de la lista, bajo los filtros, también en la primera carga y en la paginación |
| `BundlesManager` y `PromotionsManager` | Con «vencen pronto» activo, un error ocultaba «Quitar filtro» | El aviso del filtro se muestra también sobre la alerta de error |
| `useTableQueryState.setQuery` (hook compartido) | Recargas de más en las tablas con paginación ante cualquier parámetro de URL | `setQuery` lee la URL por ref y es estable |
| Usuarios de la consola web (empresas) | Consulta de más | Carga una vez y lee la empresa de la URL por ref |
| `UsersClient`, `SchedulingClient`, `PurchaseWorkspace`, `PrivacyWorkspace` | Falsos positivos | Prueba de caracterización de carga única |

Cada corrección tiene una prueba que falla sin ella, y las specs existentes solo ganan casos. Gate (gate-verifier, GO): portal 498 suites y 6.096 tests (6.095 pasan, 1 omitido), web 47 y 444/444, lint y typecheck sin errores ni warnings nuevos, y E2E de agenda, inventario (incluida la federada), catálogo comercial, compras y usuarios de la consola web: 84 pasadas, sin capturas nuevas. La pérdida de foco del buscador, hallada en el navegador después, suma 2 pruebas unitarias y 1 E2E que fallan sin el arreglo: portal 498 suites y 6.098 tests (6.097 pasan, 1 omitido); `portal-commercial-catalog-products-services` 2/2.

## Verificación en ejecución y en el navegador

| Punto | Resultado |
| --- | --- |
| Jobs del worker | Un evento `ExecutionOrderCancelledV1` sembrado en el outbox de `test` lo recogió el relay, lo procesó `ExecutionOrderEventsProcessor` en ~16 ms y quedó en el inbox, sin reintentos ni DLQ (Redis DB 14). Filas y DB 14 limpiadas |
| Usuarios de la consola web | La lista de empresas se pide una vez por montaje (2 peticiones en desarrollo por el modo estricto, igual que `auth/me`). «Atrás» con otra empresa no se puede probar: en desarrollo solo hay una empresa activa |
| Buscador de Productos y Servicios | Escribiendo con pausas de 1 s, el campo conserva foco y texto («antena ext», «televi») mientras la URL se actualiza. Con la búsqueda forzada a 500 desde la página, los filtros siguen visibles, el campo conserva foco y valor, y la alerta muestra «Reintentar» |
| Combos y Promociones con «vencen pronto» | Con la carga forzada a fallar desde la página, se ven el aviso del filtro, «Quitar filtro» y la alerta con «Reintentar». «Reintentar» recarga con el filtro activo y «Quitar filtro» lo retira |

## Worker: ruta de fallo y procesadores

En el entorno aislado (Redis DB 14, base `test`): un error irrecuperable va directo a la DLQ, un error inesperado se reintenta 8 veces con espera exponencial y después va a la DLQ, y un evento fuera de orden se omite (ADR-068). Los 16 procesadores del worker fallan de forma controlada con un job inválido, sin colgar el proceso ni registrar datos personales. Defecto corregido: un evento de inventario con ids inválidos terminaba sin rastro durable; ahora deja `last_error` y la fila inbox terminal, tomados del outbox. El cambio está documentado en la adenda del 2026-12-05 de `INFORME-MOD11-MOD12-INVENTARIO-S2-SEC-ENG-v1.2.md`. Segundo defecto corregido: la ruta DLQ genérica (no inventario) resolvía una empresa marcada para eliminación que tenía `deleted_at` vacío, y escribía en su esquema. Ahora filtra igual que `process()` y que la ruta de inventario. La prueba «empresa MARCADA sin reloj de eliminación» falla sin el arreglo, y otra prueba cubre el fallo transitorio que se recupera al reintentar. Resultados: worker 32 suites y 365 tests en verde; integración, 20 pasan y 15 omitidos por sus variables de entorno (el spec del rastro DLQ, 7/7). El aviso `DB_PURGER_USER no definido` en desarrollo se debe a la configuración local: faltan `DB_PURGER_USER` y `DB_PURGER_PASSWORD` en `.env.development.local`. Lo agrega el usuario.

## Revisiones omitidas

`boundary-reviewer` no se lanzó, porque en api y worker solo se importa `APP_VERSION` de `@iwana/shared` en `main.ts` y no hay acceso entre módulos. `test-change-reviewer` tampoco: los specs existentes solo ganan casos, y no cambia ningún fixture ni expectativa.

## Pendientes

- Aprobación de ADR-121 (propuesto) por el CTO.
- G6.5: la corrida de la corrección en verde.

**Omitido / sin verificar / riesgo:** no hay versión en `/health` (por decisión), ni Novedades en la consola web, ni aviso de versiones distintas entre API y frontends. No se verificaron la ruta de reintentos y DLQ del worker, ni los procesadores con efectos en otros módulos, ni «Atrás» con otra empresa en Usuarios de la consola web (una sola empresa activa en desarrollo); el error con «vencen pronto» en Combos y Promociones solo lo cubre la prueba unitaria; las capturas de Linux y `release.test.mjs` en Linux solo los confirma el CI. Riesgo: tras un release, el `dist` de shared sirve la versión anterior hasta que se recompile.
