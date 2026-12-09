# INFORME — Versionado del sistema iWana neXt

**Fecha:** 2026-12-05 · **Decisión:** [ADR-121](../adrs/ADR-121-Versionado-del-Sistema.md), aprobado por el CTO el 2026-12-05 · **Plan:** [2026-12-05-versionado-sistema](../plans/2026-12-05-versionado-sistema.md)
**Estado:** G6 ✅. Publicado en `95ebcf3d` y `28b71d7d` con el tag `v0.1.0`. G6.5 en rojo (corrida 47544523443); corrección de E2E en curso.

## Resultado

El sistema queda en `v0.1.0`, con una sola versión para todo y una única fuente: `packages/shared/src/release/release-notes.json`, de donde salen `APP_VERSION` y `RELEASE_NOTES`. La versión se ve en el pie del menú lateral del portal y de la consola, en `/dashboard/novedades` del portal, en Swagger y en el log de arranque de la API y del worker. `pnpm release <patch|minor|major>` sube la versión, regenera `CHANGELOG.md`, commitea solo sus rutas y crea el tag anotado. Nunca hace push. `/health` sigue sin versión (ADR-121 D8).

| Bloque | Rol | Entrega |
| --- | --- | --- |
| B1 | AI-EM-ARCH | ADR-121, plan, `AGENTS.md` y paso 6-bis de `iwana-checkpoint-commit` |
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

Capturas de Linux antes del push: `portal-settings-access-ui` y `portal-settings-organization-ui` corridas en `mcr.microsoft.com/playwright:v1.58.2-noble` (Ubuntu 24.04, como el runner) sobre `git archive` de `9ed56e42`, sin `--update-snapshots`. Pasan 22, con 0 fallidas, 0 omitidas y 0 inestables, y las 8 capturas Linux versionadas coinciden. Los commits posteriores no tocan portal, ui, shared ni e2e.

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

## API: consumidores de colas con efectos en otros módulos

La API (puerto 3901) y el worker (3902) corrieron juntos, con Redis DB 13, base `test` y firma real. Pasaron por todo el circuito: outbox, relay, firma, cola, consumidor, recibo y proyección.

| Consumidor | Resultado |
| --- | --- |
| Consumo de inventario de la OT | Se confirman el consumo, la instalación y el ítem con serial, y el saldo baja de 100 a 98. Los rechazos `CUSTODY_INSUFFICIENT`, `SERIAL_NOT_IN_CUSTODY`, `SUBSCRIBER_REQUIRED` e `ITEM_INACTIVE` dejan el motivo en el recibo y en el uso, sin movimiento. El reverso confirmado sube el saldo de 98 a 99, y con el original inexistente se rechaza con `REVERSAL_ORIGINAL_NOT_FOUND`. Repetir una solicitud ya decidida no duplica nada. Los 10 jobs inválidos (firma, payload alterado, empresa inexistente, esquema) fallan sin reintentos y dejan su rastro en la DLQ |
| Red | El cierre de la instalación queda procesado en el inbox. Una firma inválida deja `SIGNATURE_INVALID` sin reintentos. Una OT inexistente se reintenta a propósito y deja `ORDER_NOT_FOUND`. La activación CERTIFIED → ACTIVE la cubre `network-execution-event.postgres.integration.spec.ts` |
| Facturación de la instalación | Con contrato, crea el desglose y su auditoría. Sin contrato, lo descarta tras 3 intentos sin escribir. Firma inválida, empresa inexistente y job desconocido fallan sin reintentos; la OT inexistente y la repetición terminan sin escribir |

Defecto corregido: `captureItemSnapshots` lanzaba 4 consultas a la vez sobre el cliente pg de la transacción. pg@8 avisaba en cada consumo o reverso, y pg@9 lo rechazará. Ahora van una tras otra, y una prueba exige una sola consulta en vuelo (falla con 4). Tras el arreglo el aviso no reaparece en ejecución real. API sin caché: 743 suites pasan y 4 fallan, las 4 previas (`bootstrap-platform-admin`, `portal-url`, `access-permission-catalog.invariant`, `ola4-scope.arch`). Tests: 10.853 pasan, 9 fallan y 11 se omiten. Las integraciones de red y facturación de la instalación pasan 3/3, con 23 tests.

Segundo defecto corregido: en la cola de red, un evento con firma válida y esquema inválido se reintentaba 8 veces, aunque el fallo es determinista. Ahora termina en el primer intento como `UnrecoverableError`, y el inbox se sigue registrando igual. La prueba nueva falla sin el arreglo; los specs del procesador pasan 19/19 y su integración con Postgres 5/5.

## Cierre de pendientes (segunda ronda)

| Punto | Resultado |
| --- | --- |
| Consultas simultáneas sobre el cliente de una transacción | 33 `Promise.all` en 21 servicios y adaptadores de la API pasan a secuenciales (`196c113e`); el worker no tiene ninguno. La guarda `single-client-promise-all.arch.spec.ts` falla si el patrón vuelve: se comprobó revirtiendo tres sitios. API: 744 suites pasan y fallan las 4 previas; tests 10.857 pasan, 9 fallan y 11 se omiten |
| Matriz de motivos MOD11↔MOD12 | `inventory-execution-request.ola3d` deja la base fija y corre en el job de integración del CI (`a8028d33`). Pasa 13/13 con los 8 motivos, incluidos `REVERSAL_ASSET_MOVED`, `REVERSAL_CUSTODY_INACTIVE` y `REVERSAL_LOAN_MISMATCH`; romper cada rama hace fallar su caso. El hook `rejection-reason-coverage` ya no cuenta como cobertura una spec omitida |
| Integración completa de la API | Tras migrar `test`, las 9 suites que fallaban por migraciones atrasadas pasan (118/118). K2 pasa 5/5 en la base desechable `iwana_it_g7_ci`. La aserción de permisos `0o600` de `auth-credential-races` se omite solo en Windows, que no aplica permisos POSIX (63/63) |
| «Atrás» con otra empresa en Usuarios | La E2E `web-users-tenant-history.spec.ts` (3 empresas simuladas) encontró un bucle de recargas al cambiar `?tenant=` por el historial: los efectos de adoptar y de persistir la empresa se deshacían. Corregido en `1cda5c59`; la E2E pasa 2/2 y falla sin el arreglo. El selector usa `router.replace` y no deja historial; no se cambió |
| Rol de purga del worker | `iwana_purger` autentica con la configuración de `.env.development.local`, y el worker arranca sin el aviso «DB_PURGER_USER no definido» |
| Espera real entre reintentos | `operations-execution-events`: 8 intentos con espera exponencial de 1 s. Medidas: 1,25 · 2,14 · 4,15 · 8,32 · 16,23 · 32,29 · 64,37 s; la DLQ recibe el evento a los 128,8 s y deja `last_error` y la fila inbox terminal |
| Cola de red con una cola real | Un job firmado con esquema inválido termina con `attemptsMade = 1`, `UnrecoverableError` y sin `delayed` |
| Scripts en Linux | `release.test.mjs` pasa 10/10 y `lan-ops.test.mjs` 7/7 en `node:24.13.1-bookworm`. En Windows las 2 pruebas de la LAN se omiten con su motivo (`8e9470e0`). `test:tooling` en Windows: 380 pasan, 0 fallan y 4 se omiten; las 2 de ADR-120 pasan 3/3 con Postgres real |

## Rojo de `f464ae07` y duración del CI

| Punto | Causa | Corrección |
| --- | --- | --- |
| `portal-mod05-cierre-venta-f2-live.spec.ts:150` intermitente (corridas 47510773450 y 47572924054; pasó en la 47513413617) | El documento CC sintético era `CF` más 10 caracteres base36 al azar. Si ninguno era dígito, la normalización de CC lo dejaba vacío y la conversión fallaba con `CONVERSION_FAILED (class=BadRequestException)`: sin suscriptor ni aviso de contrato, el `expect.poll` agotaba sus 30 s. Probabilidad por documento: (26/36)^10 ≈ 3,9 % | `e2e/tests/helpers/synthetic-document.ts` genera 10 dígitos, y lo usan las 10 specs live que armaban el documento con prefijo y sufijo al azar (`dc5f5d21`) |
| El CI pasó de ≤13–14 min a 20–22 min | Desde `39f53354` (ADR-120 ola 7, 2026-12-04), cada empresa desechable recupera su administrador con tres códigos TOTP del mismo secreto, y `nextTotpCode` esperaba un paso completo de 30 s entre ellos. R4.1 parte 1 pasó de 741 s a 1.089 s con las mismas pruebas | `nextTotpCode` usa el paso actual y luego el siguiente, que el servidor acepta (`epochTolerance: 30`, verificado con el `TOTP` de la API en los segundos 0, 1, 15 y 29 del paso), y solo espera si ambos ya se usaron (`21ebef27`). Tres pruebas nuevas con reloj simulado fallan con la versión anterior. `test:tooling`: 383 pasan, 0 fallan y 4 se omiten (380 + 3). El servidor no cambia |

Ahorro estimado, sin medir: unos 30 s por empresa desechable, del orden de 5 min por parte de R4.1. La cifra real la da la siguiente corrida.

Residual de producto: la API guarda en el expediente un CC sin dígitos y solo falla después, al convertir, con un `CONVERSION_FAILED` genérico. Validarlo en la frontera cambia el contrato y queda a decisión del usuario.

## Revisiones omitidas

`boundary-reviewer` no se lanzó, porque en api y worker solo se importa `APP_VERSION` de `@iwana/shared` en `main.ts` y no hay acceso entre módulos. `test-change-reviewer` tampoco: los specs existentes solo ganan casos, y no cambia ningún fixture ni expectativa.

## Pendientes

- v0.1.1 (`c2c42b59`, 2026-12-08): su CI 48189070018 quedó en rojo porque 8 capturas de Ajustes incluían el número de versión del pie. Corregido en `bd384c4e` (máscara sobre el enlace del pie y 16 capturas regeneradas; 22/22 por spec en Linux y Windows, también con la versión forzada a 9.9.9). G6.5 ✅ 2026-12-08: CI 48193508261 en verde (12 jobs) y smoke de la consola 48193508117 en verde.
- Ninguno. G6.5 ✅ 2026-12-05: corrida 47576751881 de `138a87b8` en verde (12 jobs, incluidos integración, matriz de motivos y las dos partes de R4.1) y smoke de la consola 47576751861 en verde. La corrida duró 16,6 min; el paso de R4.1 parte 1 bajó de 1.089 s a 864 s (antes de ADR-120 ola 7: 741 s) y la parte 2 tardó 753 s.

**Omitido / sin verificar / riesgo:** no hay versión en `/health` (por decisión), ni Novedades en la consola web, ni aviso de versiones distintas entre API y frontends. La ruta DLQ genérica (no inventario) se verificó contra Postgres real en su spec, no con el worker en marcha. La matriz de motivos con 4 workers y clones solo la confirma el CI. Quedan en la base `test` filas de auditoría de estas pruebas (append-only), y en la Redis DB 15 de desarrollo unas 19.800 claves `bull:*` anteriores a esta ronda. El ahorro de las esperas TOTP es una estimación hasta la siguiente corrida, y con un reloj del cliente adelantado respecto al servidor el segundo código seguido podría rechazarse (aplica a `scripts/ca11/ensayo-ca11.mjs` contra un servidor remoto, no al CI). Riesgo: tras un release, el `dist` de shared sirve la versión anterior hasta que se recompile.
