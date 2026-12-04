# PROMPT — MOD00 · Permiso como única autoridad, ola 8 (WFM)

**Versión:** 1.1 · **Fecha:** 2026-12-04 · **Generado por:** AI-EM-ARCH

v1.1 (2026-12-04): rebase sobre `main` `63b94c94` (olas 2 a 7 integradas); entra `POST /portal/search` (D-8), base `iwana_it_g7_ola8`, pruebas bajo `flock`, meta del gate en 0 pendientes.
**Launcher:** [PROMPT-MOD00-PERMISO-UNICO-OLA8-LAUNCH-v1.0](PROMPT-MOD00-PERMISO-UNICO-OLA8-LAUNCH-v1.0.md) · **Plan:** [2026-12-01-adr120-permiso-autoridad-unica](../plans/2026-12-01-adr120-permiso-autoridad-unica.md), tabla «Olas 2 a 8»

> **Nota de plan.** La sección «Ola 8» se copia al plan al cerrar; mientras tanto este encargo lleva bloques y matriz.

## Entradas

- **Decisión:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) D1, D4 y D7. **Producto:** [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md).
- **Base:** ola 0 (foto, gate, `@SiteScopedPermissions`, `request.effectivePermissions`), S-10, ola 1 (`c65764c1`) y ola 2 (`f2fc611d`, commit local: suspensiones D7.4 con `access_permission_suspensions` de la 230 y `SUSPENSION_CEILINGS`), en el [INFORME](../informes/INFORME-MOD00-PERMISO-UNICO-v1.0.md). La rama de la ola 8 parte de `main` `63b94c94`, con las olas 2 a 7 integradas (migraciones 230 a 235; SEC5-01 extendió la suspensión a claves de olas anteriores).
- **Inventario del 2026-12-02 sobre `5a93937f`, confirmado sobre `63b94c94`:** 34 rutas en `wfm.controller.ts` (33) y `wfm-subscriber-visits.controller.ts` (1). 4 declaran `@Permissions`; las 30 restantes están en `pending` de `permission-authority.baseline.json`, que suma 31 con `POST /portal/search` (la ola 7 la dejó para la 8). **Meta: `pending` en 0.** Los `allowed` de la foto definen la equivalencia; las líneas se confirman contra el código.

## Gates de entrada

- **G-1, olas 1 a 7 en G6:** cerrado; integradas en `main` `63b94c94` (local, sin push).
- **G-2, revisión de seguridad del encargo:** cerrado, GO condicionado de `sec-eng` el 2026-12-02; SR8-01 a SR8-12 incorporadas en «Revisión», que manda sobre D-1 a D-7.

## Techos actuales (de la foto)

| Techo | Categorías con acceso hoy | Rutas |
| --- | --- | --- |
| T-A | ADMIN, NOC, SUPPORT | lecturas de despacho y escrituras de agenda ajena (ver claves) |
| T-B | ADMIN, NOC, SUPPORT, SALES | solicitud de visita por id y sus acciones, `POST events` |
| T-C | ADMIN, NOC, SUPPORT, TECHNICIAN, CONTRACTOR | agenda y OT de campo; el servicio limita TECHNICIAN y CONTRACTOR a lo propio |
| T-D | las 6 operativas (T-C + SALES) | `GET eligible-assignees`, `POST operating-window/resolve` |
| T-E | ADMIN | eventualidades operativas (escritura) y, por plantilla, `POST visit-requests` |

`GET /wfm/visit-requests` tiene techo T-B pero `allowed` T-A (SALES no tiene `wfm.schedule.read`). `POST /wfm/visit-requests` tiene techo T-B pero `allowed` ADMIN (solo ADMIN tiene `wfm.schedule.manage`). Se conserva tal cual; se anota como observación de producto, no se corrige aquí.

## Claves congeladas (v1.0 de la ola 8)

Una clave por techo, lectura y escritura separadas. Los nombres son el contrato; unir o dividir más exige `[BLOQUEO]` y aprobación de AI-EM-ARCH. No se traduce ninguna clave en perfiles propios, pero `wfm.schedule.read` deja de abrir `GET visit-requests` y `upcoming-visits` (pasan a `dispatch.read`): quien hoy entra ahí solo por un perfil propio lo cuenta D-7 (SR8-06).

| Clave | Rutas (`@Permissions`) | Decisión en servicio que gobierna | Plantillas |
| --- | --- | --- | --- |
| `wfm.schedule.read` (existe, sin cambio) | `GET events`, `GET events/:id`, `GET work-orders`, `GET work-orders/:id`, `GET non-realization-causes` | — | ADMIN, NOC, SUPPORT, TECHNICIAN, CONTRACTOR (ya) |
| `wfm.work_orders.execute` (existe, amplía plantillas) | `PATCH events/:id/status`, `PATCH work-orders/:id/status` | — | + NOC, SUPPORT (TECHNICIAN y CONTRACTOR ya) |
| `wfm.dispatch.read` (nueva, dato personal) | `GET visit-requests` y `GET subscribers/:id/upcoming-visits` (sustituye a `schedule.read`), `GET visit-requests/filter-options`, `GET dispatch-sites`, `GET dashboard/summary`, `GET technicians/availability`, `GET operational-eventualities` | alcance «todos» en las lecturas de T-C; sin ella, solo lo asignado al actor. Todos los orígenes de solicitud; sin ella, solo CRM | ADMIN, NOC, SUPPORT |
| `wfm.dispatch.manage` (nueva) | `POST events/:id/reschedule`, `POST events/:id/move-to-pending`, `PATCH events/:id`, `DELETE events/:id`, `POST events/:id/review-cause`, `POST technicians/availability` | cambio de estado de eventos y OT ajenos; sin ella, solo los propios | ADMIN, NOC, SUPPORT |
| `wfm.visit_requests.read` (nueva, dato personal) | `GET visit-requests/:id` | origen por `dispatch.read` | ADMIN, NOC, SUPPORT, SALES |
| `wfm.visit_requests.manage` (nueva) | `PATCH visit-requests/:id/context`, `POST visit-requests/:id/schedule-recommendations`, `POST visit-requests/:id/schedule`, `POST visit-requests/:id/cancel`, `POST visit-requests/:id/reject`, `POST schedule-recommendations`, `POST events` | origen por `dispatch.read` | ADMIN, NOC, SUPPORT, SALES |
| `wfm.schedule.manage` (existe, sin cambio) | `POST visit-requests`, con `@SiteScopedPermissions({ from: 'body', key: 'organizationSiteId' })` (ver D-3) | origen CRM/TASKS por `dispatch.read` | ADMIN (sin cambio) |
| `wfm.planning.read` (nueva, dato personal: nombres del personal) | `GET eligible-assignees`, `POST operating-window/resolve` | sustituye `ensureActorCanAccessEligibleAssignees` | ADMIN, NOC, SUPPORT, SALES, TECHNICIAN, CONTRACTOR |
| `wfm.eventualities.manage` (nueva) | `POST operational-eventualities`, `PATCH operational-eventualities/:id/status`, `DELETE operational-eventualities/:id` | — | ADMIN |
| `portal.search.use` (nueva, dato personal: nombres de titulares) | `POST /portal/search` (D-8) | — (cada grupo sigue gobernado por el `requiredPermission` de su proveedor y por `lookup`) | ADMIN, NOC, SUPPORT, SALES, TECHNICIAN, ACCOUNTANT, CONTRACTOR, AUDITOR (todas menos HR, = `PORTAL_SEARCH_ROLES` de hoy) |

Todas `ASSIGNABLE`; módulo `wfm`, salvo `portal.search.use` (módulo `search`). Llevan `personalData` y finalidad de producto todas salvo `wfm.schedule.manage` si B1 demuestra que su respuesta no trae datos personales (SR8-07). `CONTRACTOR` conserva solo lo que ya tiene más `planning.read` (P-1 aplica a datos del suscriptor; `planning.read` es dato del personal y hoy lo usa).

## Decisiones de diseño de la ola

- **D-1 · Decisiones por rol en servicios (D7.3).** Se convierten todas en permiso, leído de `request.effectivePermissions` (H-4) y pasado al servicio; ninguna se excluye:
  - `RESTRICTED_ROLES` en `work-orders.service.ts` (`:185`, `:216`, `:240`), `schedule-events.service.ts` (`:195`, `:271`, `:582`) y lecturas → `!dispatch.read`; transiciones de estado → `!dispatch.manage`. En ambos casos, «solo lo asignado al actor».
  - `visit-requests.service.ts`: `ensureActorCanAccessGlobalVisitRequests` (`:1312`) se **retira**, no se convierte (SR8-01); `RESTRICTED_ROLES` de `subscriber-upcoming-visits.service.ts:113` también se retira (la ruta ya exige `dispatch.read`); reglas de SALES (`:179`, `:201`, `:1341`, `:1355`) → «sin `dispatch.read`, solo origen CRM»; origen TASKS (`:1347`) → `dispatch.read`; `ensureActorCanAccessEligibleAssignees` (`:1319`) → se retira (lo cubre `planning.read`).
  - B1 entrega la tabla completa «sitio → clave» y busca cualquier otra decisión por `actor.role` en `modules/wfm`; una que no cuadre → `[BLOQUEO]`.
- **D-2 · Sin decorador «cualquiera de».** `ReadScopePermissions` está atado al puerto del suscriptor y no aplica. La equivalencia de T-C se logra con plantillas (`execute` a NOC y SUPPORT) y el alcance lo decide el servicio con `dispatch.*`.
- **D-3 · `POST /wfm/visit-requests` por sede (S-10, plan).** Antes de marcarse:
  - el servicio persiste la solicitud con la misma `organizationSiteId` que llegó en el body y nunca la sustituye por otra derivada;
  - con un permiso concedido solo por un perfil de sede, `organizationSiteId` nula o ausente responde 403 (el guard decide sin sede);
  - la detección de duplicado activo por origen (`findActiveDuplicateByOrigin`) no revela id ni datos de una solicitud de otra sede a quien solo tiene la clave por sede (mismo 409 sin `activeVisitRequestId`, o filtrado por sede);
  - la regla de origen usa los permisos sin sede: un `dispatch.read` de sede no amplía orígenes.
  - Después se añade la entrada a `SITE_SCOPED_HANDLERS` (regla 5) con `input: 'body.organizationSiteId'` y su porqué en una línea.
- **D-4 · Portal.**
  - Los consumidores de `GET subscribers/:id/upcoming-visits` (`SubscriberOverviewTab`, `SubscriberActivityCard`, `SubscriberSupportTab`) piden `dispatch.read`, no `schedule.read` (hoy TECHNICIAN recibe 403 ahí).
  - Las decisiones por `UserRole` en `components/scheduling/` (`SchedulingClient.tsx`, `scheduling-ui.ts`, `pending-visits-ui.ts`) pasan a permiso con las claves de arriba.
  - El menú «Programación» ya va por `schedule.read`; no cambia. «Operaciones» es de tasks (ola 4): no se toca.
  - `assurance` y `tasks` siguen leyendo `schedule.read`/`schedule.manage` (olas 4): no se tocan.
- **D-8 · `POST /portal/search`.** Recibe `@Permissions(portal.search.use)` y `PermissionsGuard`; se retiran `@Roles(...PORTAL_SEARCH_ROLES)` y la constante (la prueba de acceso canónico se invierte a permiso). El portal deriva la caja de búsqueda global de `portal.search.use`. Resuelve la observación del INFORME (ola 1): HR con un `list` propio sigue sin búsqueda global salvo que el administrador le dé la clave.
- **D-5 · Migración tenant 236.** Alta de las 7 claves en el catálogo (con `personalData` y finalidad), ajuste de plantillas igual que la constante en el mismo commit, suspensiones D7.4 y vaciado de la caché de permisos del tenant (ADR-120 D8). `down` simétrico.
- **D-6 · Suspensión D7.4 por usuario** (patrón SR2-05 de la ola 2, mismo mecanismo de confirmación de la ola 1). Afecta a `wfm.schedule.read` y `wfm.work_orders.execute` cuando la categoría del usuario no está en T-C, y a `wfm.schedule.manage` cuando no está en T-B, si llegan por cualquier perfil activo. Se filtra en `EffectivePermissionsService`, en empresa y en sede.
- **D-7 · Pérdida por usuarios sin plantilla (H-3).** 30 rutas pasan de «solo rol» a «clave de plantilla»: un usuario de T-A a T-D sin su plantilla estándar perdería acceso. B2 cuenta por tenant esos usuarios (local) y deja el comando para el estable. Si el conteo local es mayor que 0 → `[BLOQUEO]`.

## Diferencias admitidas de la foto

1. **Ninguna en `allowed`**: las 34 rutas conservan exactamente sus categorías.
2. **Metadatos sin cambio de acceso:** `roles` y `RolesGuard` salen de las 34 rutas (queda `AudienceGuard`); `permissions` toma las claves de la tabla; `POST /wfm/visit-requests` registra `siteScope: body.organizationSiteId`. Se listan en `admittedDifferences` con su motivo.
3. **Trinquete:** las 30 rutas WFM salen de `pending` en `permission-authority.baseline.json`.

Las suspensiones D-6 no se ven en la foto (modela plantillas); las cubre la prueba de integración.

## Bloques

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base: suites completas de shared, db, api y portal, más todas las de integración PostgreSQL en la base propia `iwana_it_g7_ola8` | `gate-verifier` | G-1 | Conteo anotado |
| B1 | Claves en catálogo, `@iwana/shared` y constante; `@Permissions` en las 35 rutas sin retirar `@Roles`; tabla D-1 | `sr-backend` | B0 | Foto sin diferencias en `allowed` |
| B2 | Migración 236, plantillas, D-6, conteo D-7 e integración base migrada ↔ constante | `sr-backend` | B1 | 236 con `up`/`down` probados; foto sin diferencias |
| B3 | D-1 en servicios, D-3, retiro de `@Roles`/`RolesGuard`, trinquete, inversión de pruebas | `sr-backend` | B2 | Foto solo con las diferencias admitidas |
| B4 | Portal D-4 | `fe-platform` | B1 (claves) | Pruebas del portal en verde |
| B5 a B8 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` | revisores | B3, B4 | Sin hallazgos abiertos |
| B9 | Gates de merge e integración completa en `iwana_it_g7_ola8`, comparados con B0; `pending` del gate en 0 | `gate-verifier` | B5 a B8 | En verde |

| Bloque | Subagente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué |
| --- | --- | --- | --- | --- |
| B0, B9 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Implementación: solo ejecuta gates |
| B1 | `sr-backend` (Opus high: equivalencia de 34 rutas) | `nestjs-expert`, `auth-implementation-patterns`, `testing-patterns` | `typescript-expert` (metadatos) | `iwana-tenant-migration`: sin migración |
| B2 | `sr-backend` (Opus high: plantillas y suspensiones) | `iwana-tenant-migration`, `auth-implementation-patterns`, `testing-patterns` | `postgresql` (consultas de suspensión y conteo) | `openapi-spec-generation`: no cambia respuestas |
| B3 | `sr-backend` (Opus high: alcance por sede y decisiones en servicio) | `nestjs-expert`, `backend-security-coder`, `testing-patterns` | `openapi-spec-generation` (403 documentados) | `iwana-tenant-migration`: sin migración |
| B4 | `fe-platform` (Sonnet high) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | — | `core-components`: sin primitive nueva |
| B5 a B8 | revisores (B6 y B8 Opus high; B5 y B7 Sonnet high) | `security-auditor` (solo `sec-eng`) | — | Implementación: no corrigen |

B1 a B3 secuenciales, mismo agente. B4 en paralelo con B2 y B3. Revisores en paralelo. Pruebas en serie con `--maxWorkers=1`.

## Pruebas obligatorias

| Caso | Bloque |
| --- | --- |
| Foto: las 35 rutas con el mismo `allowed` tras B1, B2 y B3 | B1, B3 |
| `POST /portal/search`: HR sin la clave → 403; HR con un rol de empresa con la clave → 200 solo con los grupos de sus permisos; plataforma → rechazada | B3 |
| 236: catálogo y plantillas iguales a la constante; `down` restaura | B2 |
| Suspensión: un perfil propio con `wfm.schedule.read` asignado a un ACCOUNTANT no da `GET /wfm/events` hasta confirmarse | B2 |
| TECHNICIAN: `GET /wfm/events` y `/work-orders` solo lo asignado; `PATCH events/:id/status` ajeno → 404 con el cuerpo de un id inexistente; `PATCH work-orders/:id/status` ajeno → 403 (SR8-09) | B3 |
| SALES con `visit_requests.manage`: las 6 rutas de T-B con origen CRM → 2xx (SR8-01) | B3 |
| Sin `effectivePermissions` en el request: solo lo asignado y solo origen CRM (SR8-08) | B3 |
| Arquitectura: ningún `actor.role` en `modules/wfm` (solo `isPlatformOnlyRole` del usuario destino) | B3 |
| Rol de empresa con `wfm.dispatch.read` sin ser NOC: ve la agenda completa y todos los orígenes | B3 |
| SALES: `GET visit-requests/:id` de origen no CRM → 403; CRM → 200 | B3 |
| `POST /wfm/visit-requests` con perfil de sede A: 201 en A; 403 en B y con sede nula; los tres 409 de duplicado sin ids (SR8-03); ADMIN con sede y origen TASKS → 201; SALES con `schedule.manage` de sede y origen TASKS → 403 (SR8-02) | B3 |
| Suspensión: «Administrador general» asignado a un NOC no da `wfm.eventualities.manage` hasta confirmarse (SR8-04) | B2 |
| Un rol sin clave WFM → 403 en las 34 rutas; plataforma → rechazada por audiencia | B3 |
| Portal: upcoming-visits con `dispatch.read`; programación sin `UserRole` | B4 |

## Revisión (sec-eng, 2026-12-02: GO condicionado)

Estas condiciones mandan sobre D-1 a D-7.

- **SR8-01 (alto).** `ensureActorCanAccessGlobalVisitRequests` y el `RESTRICTED_ROLES` de `upcoming-visits` se retiran; la clave de cada ruta ya cubre el acceso. Convertirlos en `dispatch.read` dejaría fuera a SALES en 6 rutas de T-B.
- **SR8-02 (alto, D-3).** En rutas con sede, el guard deja aparte los permisos de empresa (calculados sin sede, con caché) en un campo propio, por ejemplo `request.tenantEffectivePermissions`, nunca mezclados con los de sede (SEC-2). La regla de origen y la redacción del duplicado leen solo ese conjunto.
- **SR8-03 (medio, D-3).** Quien no tiene `schedule.manage` de empresa recibe el mismo 409 sin `activeVisitRequestId` ni `activeScheduleEventId` en los tres caminos: `findActiveDuplicateByOrigin` (`:446`), `findActiveScheduleWorkByOrigin` (`:469-478`) y el `23505` (`:529-535`).
- **SR8-04 (alto, D-6).** Un solo mecanismo, el de la ola 2: entradas en `SUSPENSION_CEILINGS` (`access-control.constants.ts`) y filas en `access_permission_suspensions`, filtradas donde ya filtra la ola 2 (`computeForUserWithin` y el cálculo por lotes). Cubre las **10** claves (9 de WFM y `portal.search.use`, v1.1), también las nuevas, que pueden llegar por una plantilla asignada a otra categoría o por «Administrador general». Techos sin ADMIN: `schedule.read`, `work_orders.execute` → NOC, SUPPORT, TECHNICIAN, CONTRACTOR; `schedule.manage`, `visit_requests.*` → NOC, SUPPORT, SALES; `dispatch.*` → NOC, SUPPORT; `planning.read` → NOC, SUPPORT, SALES, TECHNICIAN, CONTRACTOR; `eventualities.manage` → ninguno; `portal.search.use` → NOC, SUPPORT, SALES, TECHNICIAN, ACCOUNTANT, CONTRACTOR, AUDITOR. La 236 calcula las suspensiones como la 230; el script de pendientes se reutiliza (un parámetro de ola si hace falta), sin segunda implementación.
- **SR8-05 (bajo).** Suspender `wfm.schedule.read` también quita el resumen de visita de tickets (`tickets.service.ts:673`, `:824`) y el enlace de visita de la OT (`execution-order-console-links.service.ts:74`) a categorías fuera de T-C. Es pérdida, no ganancia: se lista en el INFORME.
- **SR8-06 (medio, D-7).** El conteo incluye la plantilla asignada solo con sede, inactiva o vencida, y los usuarios de T-A que hoy entran a `GET visit-requests` o `upcoming-visits` con `schedule.read` de un perfil propio. El comando se corre en el estable antes de desplegar; si da más de 0, se escala antes del despliegue («Despliegue al estable» del INFORME).
- **SR8-07 (medio, B1 y 236).** `personalData` y finalidad: `dispatch.read` (dirección, coordenadas y nombre del cliente; disponibilidad y ausencias del personal con su motivo), `planning.read` (correo, nombre y cargo del personal), `visit_requests.read`, `visit_requests.manage` y `dispatch.manage` (devuelven `VisitRequest`/`ScheduleEvent` con dirección y coordenadas), `work_orders.execute` (el evento devuelto trae dirección; se corrige su descripción «asignadas»), `eventualities.manage` (motivo de ausencia). B1 entrega la tabla clave → campos de respuesta.
- **SR8-08 (medio).** Sin `effectivePermissions` en el request, alcance mínimo: solo lo asignado y solo origen CRM. Prueba de arquitectura: ningún `actor.role` en `modules/wfm`.
- **SR8-09 (bajo).** Se conservan los códigos: evento ajeno → 404 igual a inexistente (CA-9); OT ajena → 403.
- **SR8-10 (bajo).** «Origen por `dispatch.read`» solo donde hoy existe la regla; `POST /wfm/events` no la tiene y no se le añade.
- **SR8-11 (bajo).** Las respuestas de WFM incrustan dirección, coordenadas, `customerDisplayName` y `subscriberId` sin los grupos `crm.subscribers.*`: riesgo residual en el INFORME y en la descripción del catálogo; RF-ACC-32 no se declara cumplido.
- **SR8-12 (bajo, 236).** El `down` guarda respaldo fila a fila de las claves nuevas asignadas después del `up`, o exige `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN`, como la 228.
- **Decisión de AI-EM-ARCH sobre P-1:** CONTRACTOR conserva `wfm.schedule.read` (dirección de sus visitas asignadas) porque manda la equivalencia de D7; se registra en el INFORME.
- **Backlog (bajo, no bloquea):** dividir `dispatch.read` (p. ej. `wfm.schedule.read_all`); ayuda en la UI para motivos en texto libre que pueden ser datos de salud (*requiere verificación con fuente oficial*); correo del personal a CONTRACTOR en `eligible-assignees`; auditoría de escrituras de visitas y eventos; código muerto idempotente de `requestFieldService` (`:561-580`), al que aplicaría SR8-03; oráculo de `customerDisplayName` por `expedienteId` en `POST` con sede; un `dispatch.*` solo de sede se ve en la UI y el API responde 403.

## Restricciones

- Solo pnpm. Pruebas en serie, `--maxWorkers=1`, bajo `flock`. Sin `any` ni PII.
- Integraciones con `DB_NAME=iwana_it_g7_ola8` y `E2E_TENANT_SLUG=test` (`CREATE DATABASE iwana_it_g7_ola8 TEMPLATE test` + `scripts/db/apply-least-privilege.sh`, procedimiento de `scripts/db/clone-integration-dbs.sh`); nunca `test`.
- Toda corrida de jest, build o typecheck, de cualquier agente, va bajo `flock /tmp/claude-1000/s/241734765901/scratchpad/tests.lock`. Los revisores de solo lectura pueden ir en paralelo. Los E2E no se corren en local.
- Specs nuevos respetan el gate de hermeticidad SQL. Si `.next/types` está viejo: `pnpm --filter @iwana/portal exec next typegen`.
- Sin valores normativos nuevos (jornada máxima, Ley 2101 de 2021): si alguno se toca, pasa `regulatory-reviewer`.
- Archivos compartidos con las olas 2 a 7 (foto, catálogo, constante, `runner.ts`, baseline del gate, plan, INFORME): solo entradas de WFM.
- Sin acceso a tablas de otro módulo. Sin retirar techos fuera de WFM. Commit solo local; sin push ni despliegue.

## Stop

`[BLOQUEO]` y escala a AI-EM-ARCH si: una diferencia de la foto no está admitida; una proyección de datos personales quita campos que hoy ve una categoría; una decisión por rol no cuadra con ninguna clave; D-3 exige leer tablas de otro módulo; el conteo D-7 local da más de 0.

## Salida

- Gates en verde sin bajar de B0; 236 reversible; revisiones sin hallazgos abiertos.
- Sección «Ola 8» en el plan y en el INFORME, con S-10 de `POST /wfm/visit-requests` cerrado.
