# PROMPT — MOD00 · Permiso como única autoridad, ola 4 (tasks y assurance)

**Versión:** 1.0 · **Fecha:** 2026-12-02 · **Generado por:** AI-EM-ARCH
**Launcher:** [PROMPT-MOD00-PERMISO-UNICO-OLA4-LAUNCH-v1.0](PROMPT-MOD00-PERMISO-UNICO-OLA4-LAUNCH-v1.0.md) · **Plan:** [2026-12-01-adr120-permiso-autoridad-unica](../plans/2026-12-01-adr120-permiso-autoridad-unica.md)

> **Nota de plan.** Las olas 2 a 8 corren en paralelo, cada una en su worktree. La sección «Ola 4» del plan la escribe B9 al cerrar; hasta entonces este encargo lleva los bloques y la matriz.

## Entradas

- **Decisión:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) D1, D4, D7 y D8.
- **Producto:** [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md), RF-ACC-31, RF-ACC-32 y RF-ACC-35.
- **Requisito del plan para la ola 4:** las decisiones por rol dentro de servicios (`tasks.service.ts`, `comment-visibility.ts`) pasan a permisos.
- **Modelo:** la ola 1 (`c65764c1`): migración 228, reglas de traducción por categoría, script `db:adr120:ola1-pending`, `@ReadScopePermissions` y la foto con alcance.
- **Inventario del 2026-12-02 sobre `5a93937f`**, sacado de la foto congelada: 65 rutas.
  - tasks: `execution-orders.controller` 25, `tasks.controller` 10, `execution-order-templates.controller` 6.
  - assurance: `assurance.controller` 23, `assurance-dashboard-series.controller` 1.
  - Fuera de alcance aunque citen OT: `GET /crm/execution-orders/:id/contract` (ola 5) y `POST /inventory/movements/execution-order` (ola 3).

## Gates de entrada

- **G-1, ola 1 en G6:** cerrado (`c65764c1`).
- **G-2, revisión de seguridad del encargo:** cerrado, con GO condicionado de `sec-eng` el 2026-12-02. Las condiciones SR4-01 a SR4-07 están incorporadas.
- **G-3, base de la ola 2:** resuelto. La ola 2 está en `main` (merge `7e6dc9ea`, migración 230). La rama se rebasa sobre `main` al empezar el turno de la ola 4, antes de B0.

## Por qué hay que dividir

Plantillas de hoy: NOC y SUPPORT tienen `tasks.read/manage`, `execution_orders.read` y `tickets.read/manage`. NOC tiene además `execution_orders.supervise`. SALES tiene `tasks.read/manage`. TECHNICIAN tiene `execution_orders.read/execute`, `tasks.read/manage` y `tickets.read`. CONTRACTOR tiene `execution_orders.read/execute`, `tasks.read` y `tickets.read`. AUDITOR tiene `tickets.read`.

Sin dividir, retirar el techo daría:
- `GET /assurance/dashboard` y `/summary` a TECHNICIAN y CONTRACTOR, y `/dashboard/series` además a AUDITOR;
- `GET /assurance/sla-policies` a TECHNICIAN y CONTRACTOR;
- `POST /assurance/sla-policies` y `PATCH .../pqr-received-at` a NOC y SUPPORT;
- `GET /tasks/execution-orders/health/relay` a SUPPORT, TECHNICIAN y CONTRACTOR;
- `POST /tasks` a TECHNICIAN;
- `PATCH /tasks/:id`, `assign`, `link-schedule-event` y `link-work-order` a SALES y TECHNICIAN.

Además, el rol decide hoy el alcance dentro de los servicios: técnico y contratista solo ven lo asignado, el comercial solo sus tareas de instalación CRM, y la supervisión sale de una lista de roles.

## Claves congeladas (v1.0 de la ola 4)

Hay una clave por techo y por alcance. Los nombres son el contrato. Unir, dividir o renombrar exige `[BLOQUEO]` y aprobación de AI-EM-ARCH.

**Tareas operativas**

| Clave | Rutas y regla | Plantillas |
| --- | --- | --- |
| `operations.tasks.read` (redefinida: todas) | `GET /tasks`, `/:id`, `/:id/timeline`, `/:id/assignment-history` sobre todas las tareas | ADMIN, NOC, SUPPORT |
| `operations.tasks.read_assigned` | las mismas, solo tareas con responsable = el usuario (`tasks.service.ts:233`) | TECHNICIAN, CONTRACTOR |
| `operations.tasks.read_own` | las mismas, solo instalaciones de origen CRM creadas por el usuario (`:242`) | SALES |
| `operations.tasks.create` | `POST /tasks` de cualquier tipo | ADMIN, NOC, SUPPORT |
| `operations.tasks.create_crm_installation` | `POST /tasks` con la política comercial de `assertCreatePolicy` (`:534`) | SALES |
| `operations.tasks.manage` (redefinida) | `PATCH /tasks/:id`, `assign`, `link-schedule-event`, `link-work-order` | ADMIN, NOC, SUPPORT |
| `operations.tasks.transition` | `POST /tasks/:id/transition`, todos los destinos | ADMIN, NOC, SUPPORT |
| `operations.tasks.transition_assigned` | la misma, solo tareas propias y los destinos de `TECHNICIAN_ALLOWED_TARGET_STATUSES` (`:614`) | TECHNICIAN |

**Órdenes de ejecución**

| Clave | Rutas y regla | Plantillas |
| --- | --- | --- |
| `operations.execution_orders.read` (redefinida: todas, alcance de supervisión) | `GET` listado, `:id`, actividades, evidencias, activos de evidencia y consumo, sobre todas las OT | ADMIN, NOC, SUPPORT |
| `operations.execution_orders.read_assigned` | las mismas, solo OT asignadas al usuario y la bolsa sin asignar salvo `CREATED` (`execution-orders.service.ts:853`, `:1086`) | TECHNICIAN, CONTRACTOR |
| `operations.execution_orders.relay_health.read` | `GET /tasks/execution-orders/health/relay` | ADMIN, NOC |
| `operations.execution_orders.execute` (sin cambio) | escrituras de ejecución técnica | ADMIN, TECHNICIAN, CONTRACTOR |
| `operations.execution_orders.reconcile` (SR4-02) | `GET /tasks/execution-orders/:id/reconciliation`, hoy con `supervise` y techo ADMIN, NOC | ADMIN, NOC |
| `operations.execution_orders.supervise` (sin cambio de nombre; ya no cubre `reconciliation`), `operations.execution_order_templates.read/manage`, `operations.execution_events.redrive` (sin cambio) | sus rutas de hoy | las de hoy |

**Soporte (assurance)**

| Clave | Rutas y regla | Plantillas |
| --- | --- | --- |
| `assurance.tickets.read` (redefinida: todos) | `GET /assurance/tickets`, `:id`, `timeline`, `comments`, `attachments`, `attachments/:id/link` sobre todos | ADMIN, NOC, SUPPORT, AUDITOR |
| `assurance.tickets.read_assigned` | las mismas, solo tickets asignados al usuario (`tickets.service.ts:515`, `:1400`, `ticket-attachments.service.ts:457`, `comments.service.ts:44`) | TECHNICIAN, CONTRACTOR |
| `assurance.tickets.internal_comments.read` | ver comentarios internos (la escritura no se restringe: diferencia 4) en detalle, adjuntos y resumen del listado (`comment-visibility.ts:14`) | ADMIN, NOC, SUPPORT, AUDITOR |
| `assurance.tickets.manage` (redefinida) | `POST /tickets`, `find-or-create-installation`, `assign`, `link-execution-order`, `link-work-order`, `GET execution-orders/lookup`; y `PATCH :id`, `PATCH :id/status`, comentarios y solicitud de visita sobre todos. También la nota de asignación (`comment-visibility.ts:42`) | ADMIN, NOC, SUPPORT |
| `assurance.tickets.manage_assigned` | `PATCH :id`, `PATCH :id/status`, comentarios (con y sin adjuntos) y solicitud de visita (las dos rutas), solo sobre tickets asignados | Ninguna. Es el destino de traducción de perfiles propios de TECHNICIAN y CONTRACTOR que hoy tienen `manage` |
| `assurance.tickets.pqr_received_at.correct` | `PATCH /assurance/tickets/:id/pqr-received-at` | ADMIN |
| `assurance.dashboard.read` | `GET /assurance/dashboard` y `/dashboard/summary` | ADMIN, NOC, SUPPORT, AUDITOR |
| `assurance.dashboard.series.read` | `GET /assurance/dashboard/series` | ADMIN, NOC, SUPPORT |
| `assurance.sla_policies.read` | `GET /assurance/sla-policies` | ADMIN, NOC, SUPPORT, AUDITOR |
| `assurance.sla_policies.manage` | `POST /assurance/sla-policies` | ADMIN |

**Notas sobre las claves**
- Todas son `ASSIGNABLE`. Ninguna es `ADMIN_ONLY`.
- Llevan `personalData` y finalidad las que devuelven datos de suscriptores, solicitantes o direcciones: todas las de lectura de tareas, OT y tickets, `internal_comments.read`, `tickets.manage` y `manage_assigned`. No la llevan los paneles, las políticas de SLA, `relay_health.read` ni `pqr_received_at.correct`. B1 lo verifica contra cada respuesta y reporta como `[BLOQUEO]` lo que no cuadre.
- `CONTRACTOR` conserva en su plantilla exactamente lo que ve hoy (P-1 no cambia).

## Decisiones de diseño de la ola

- **D-1 · Alcance por permiso (SR4-06, sin fallo abierto).** Se extiende `@ReadScopePermissions` de forma aditiva: se añade `own`, y el tipo exige al menos uno de `assigned` u `own` (sin `undefined` en `PERMISSIONS_KEY`). `subscriber-assigned-scope.interceptor.ts:74` pasa a `scope !== 'ALL'`. Los servicios reciben el alcance como parámetro obligatorio, sin valor por defecto, y si falta en un usuario tenant, deniegan. El guard deja pasar con cualquiera de las claves y deja en el request el alcance concedido; `ALL` gana. La regla de arquitectura que exige el puerto de asignación de suscriptores solo aplica a handlers con claves `crm.subscribers.*`. Para tasks y assurance, otra regla de arquitectura exige que cada handler con alcance `ASSIGNED` u `OWN` pase el alcance a su servicio, y el servicio filtra por recurso. Sirve igual para lecturas y escrituras.
- **D-2 · Alcance en el servicio, nunca por rol.** El servicio calcula el alcance con `request.effectivePermissions` (o con el alcance que dejó el guard), nunca con `actor.role`. Si el usuario tiene `assigned` y `own` sin `ALL`, el alcance es la unión. Fuera de alcance, un recurso por id responde lo mismo que hoy: 403 en tareas y tickets, 404 en OT.
- **D-3 · Supervisión y ejecución técnica en OT (SR4-04, definición positiva).** «Supervisor» deja de ser `ADMIN, NOC, SUPPORT` y pasa a ser «tiene `operations.execution_orders.read`», el alcance «todas». Ejecuta en lo técnico solo quien tiene `execute` y `read_assigned`, sin `read` ni `supervise`, y siempre con asignación o bolsa. Así se conserva la separación de hoy: quien supervisa coordina y no ejecuta. La bolsa sin asignar la ve solo quien tiene `read_assigned`. `ExecutionOrderAccessGuard` lee `request.effectivePermissions`, corre después de `PermissionsGuard` y, si no hay permisos, responde 404. Aplica en `assertActorAccess`, `computeAllowedActions`, el detalle del controlador (`execution-orders.controller.ts:304`) y el proveedor de búsqueda.
- **D-4 · Acciones ofrecidas = clave de la ruta.** `allowedActions` de la OT y `allowedTransitions` del ticket ofrecen una acción solo si el actor tiene la clave de su ruta y el alcance sobre el recurso. Por ejemplo, `REVERSE_ITEM_USAGE` y `CREATE_FOLLOW_UP` exigen `supervise`.
- **D-5 · Estado del ticket.** `canChangeTicketStatus` pasa a «`manage`, o `manage_assigned` con el ticket asignado». Se retira `TICKET_STATUS_CHANGE_ROLES`.
- **D-6 · Datos del suscriptor dentro de tickets y OT (SR-07 y SR-14 de la ola 1).**
  - **Nombre del solicitante y del relacionado en tickets:** sale con `crm.subscribers.list` o `crm.subscribers.read`. Con `crm.subscribers.read_assigned`, solo cuando el usuario ve el ticket en alcance `ASSIGNED`. Así se cierra la regla interina de SR-07.
  - **Cliente y enlace de la consola de la OT:** siguen la clave CRM de hoy.
  - **`serviceAddress` de la OT (SR4-05):** hoy solo sale dentro de `subscriber`, que exige una clave CRM (`execution-order-console-links.service.ts:81`, `:128`). Se conserva igual. La plantilla CONTRACTOR sigue sin verla. Darle la dirección exigiría una clave propia, decisión del CTO y una diferencia listada.
  - **Superficies del nombre del solicitante (SR4-05):** la regla aplica en listado, detalle, historial, el `requesterDisplayName` de `lookupExecutionOrder` y los proveedores de búsqueda de tickets y OT. Una prueba de cierre las recorre todas, como SR-08. En tickets, «asignado» significa `assignedUserId`, y el catálogo lo dice.
  - RF-ACC-32 sigue sin declararse cumplido hasta la ola 5.
- **D-7 · Permisos del request (H-4, SR4-07).** `tickets.service.ts:875` (`loadPermissions`) y `execution-order-console-links.service.ts:62` usan `request.effectivePermissions`. Dejan de releer la caché, y sin permisos el conjunto es vacío (SR-09). Si la ruta es de sede, se mantiene la lectura sin sede y se documenta en una línea.
- **D-8 · Exclusiones expresas (ADR-120 D7.3).** No son autoridad del actor y siguen por categoría:
  - la elegibilidad del responsable de una tarea por la categoría del usuario destino (`tasks.service.ts:570-576`, `task-assignment.service.ts:113`);
  - en el portal, el filtro inicial «todos/míos» de tickets (`assurance-labels.ts:246`), que es una preferencia de vista, y la etiqueta de la cola NOC.

  Quedan para otras olas:
  - `canConfigurePqrOperatorCode` (`SubscriberSupportTab.tsx:637`, ajustes del tenant): ola 7;
  - `UPCOMING_VISITS_ROLES` (`SubscriberSupportTab.tsx:173`, agenda): ola 8.
- **D-9 · Búsqueda del portal.** Salen `ticket` y `execution_order` de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP`, y solo esas dos entradas. Sus proveedores usan `requiredPermission` con «cualquiera de» `read` y `read_assigned`, y el alcance de D-2.
- **D-10 · Plazos PQR.** La ola no cambia plazos, cómputos ni textos normativos de PQR. Solo cambia quién puede corregir la fecha de radicación: hoy ADMIN, después quien tenga `pqr_received_at.correct`, que por defecto es solo ADMIN. Lo comprueba `regulatory-reviewer`.

## Diferencias admitidas

En la foto, por plantilla de categoría y por ruta, no se admite ninguna diferencia de acceso ni de alcance.

Diferencias fuera de la foto, sin cambio de acceso, que se listan en `planDifferences`:
1. **Acciones ofrecidas (D-4).** SUPPORT deja de ver ofrecidas `REVERSE_ITEM_USAGE` y `CREATE_FOLLOW_UP`, que hoy su ruta le rechaza con 403. Si hay otras acciones con el mismo desajuste, B2 las lista. B2 encontró dos más: `ASSIGN` y `REASSIGN`, que van a `POST :id/assign` con `supervise`. Las cuatro las ofrecía el rol (`execution-orders.service.ts`, `computeAllowedActions`) y su ruta las rechazaba con 403, porque la plantilla de SUPPORT no trae `supervise`. Se admiten: no se pierde acceso, solo dejan de mostrarse botones que siempre fallaban.
2. **Nombre del solicitante con `crm.subscribers.read_assigned` (D-6).** Solo sale en tickets en alcance `ASSIGNED`. No tiene efecto en plantillas, porque el técnico solo ve sus tickets.
3. **Suspensiones D7.4 (SR4-01).** Las claves de la ola quedan suspendidas, por usuario, cuando la categoría del usuario no figura en la regla de traducción de esa clave, hasta que el administrador las confirme.
4. **Escritura de comentarios internos (SEC4-03).** `internal_comments.read` gobierna solo la lectura. Escribir una nota interna sigue exigiendo `tickets.manage` o `manage_assigned`, como hoy: quien no tiene la clave puede escribir la nota, pero no la vuelve a ver. Las plantillas con `manage` traen también `internal_comments.read`.
5. **Pantallas de Mesa de ayuda en el portal (B4).** El portal pasa a seguir lo que la API ya decidía: AUDITOR ve la Mesa de ayuda en solo lectura, porque su plantilla trae `tickets.read` y la API ya se la servía. TECHNICIAN y CONTRACTOR dejan de ver el compositor, el cambio de estado y la solicitud de visita, que la API les rechazaba con 403 porque su plantilla no trae `manage` ni `manage_assigned`.

## Bloques

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base: suites completas de shared, db, api y portal, y todas las de integración en `iwana_it_ola4` | `gate-verifier` | G-1 (corre en paralelo con G-2: no toca código) | Conteo anotado |
| B1 | Claves, catálogo, constante, plantillas, migración 232, script de pendientes, D-1 y foto con alcance por ruta y categoría | `sr-backend` | B0 | Foto sin diferencias; 232 con `up`/`down` probados |
| B2 | D-2 a D-7: decisiones por rol en servicios a permisos | `sr-backend` | B1 | Foto sin diferencias; pruebas obligatorias de B2 en verde |
| B3 | Retiro de `@Roles` en las 65 rutas, D-9, OpenAPI e inversión de pruebas | `sr-backend` | B2 | Foto solo con las diferencias admitidas |
| B4 | Portal | `fe-platform` | B1 (claves) | Pruebas del portal en verde |
| B5 | Revisión de pruebas ajustadas | `test-change-reviewer` | B3, B4 | Sin ajuste que oculte una regresión |
| B6 | Revisión de boundaries y tenancy | `boundary-reviewer` | B3 | Sin violaciones |
| B7 | Revisión de deriva de contratos | `contract-drift-reviewer` | B3, B4 | Sin deriva |
| B8 | Seguridad (`sec-eng`) y trazabilidad regulatoria de PQR (`regulatory-reviewer`) | revisores | B3, B4 | GO y sin hallazgos abiertos |
| B9 | Gates, todas las suites de integración en `iwana_it_ola4`, sección del plan y del INFORME | `gate-verifier`; AI-EM-ARCH redacta | B5 a B8 | En verde |

## §B0 — Línea base

- Base propia de integración: `iwana_it_ola4`.
  - Se crea con `CREATE DATABASE iwana_it_ola4 TEMPLATE test` y luego `scripts/db/apply-least-privilege.sh` (`DB_NAME=iwana_it_ola4 DB_APP_DDL=on`), como `scripts/db/clone-integration-dbs.sh`.
  - Nunca se migra `test`, porque la comparten las olas en paralelo.
- Las integraciones corren con `DB_NAME=iwana_it_ola4`.
- Rojos de entorno conocidos (db 029 y 031, api `network-execution-event.wiring`) se comparan contra la línea base de la ola 1 del plan.

## §B1 — Claves, migración 232 y foto

1. **Catálogo.** Las claves de la tabla van en `@iwana/shared`, la constante y el catálogo, con módulo, disponibilidad, `personalData` y finalidad. La finalidad es de producto, sin citar normas. Solo se tocan las entradas de tasks y assurance.
2. **Migración tenant 232.** Sigue el patrón de la 228 y se registra en `runner.ts` (solo su línea).
   - Inserta las claves en el catálogo y ajusta las plantillas en el mismo commit que la constante.
   - Traduce en los perfiles que no son plantilla, por la categoría de cada usuario asignado (SR-01 de la ola 1: intersección si difieren; sin asignados, `base_role_constraint`; sin ninguno de los dos, ninguna clave; ADMIN no cuenta). Reglas «clave nueva ← clave antigua: categorías»:
     - Con asignados de varias categorías se aplica la **unión** de claves, no la intersección de SR-01. La suspensión por usuario (SR4-01) recorta a cada uno.
     - `tasks.read` ← `tasks.read`: NOC, SUPPORT. `read_assigned` ← `tasks.read`: TECHNICIAN, CONTRACTOR. `read_own` ← `tasks.read`: SALES.
     - `tasks.create` ← `tasks.manage`: NOC, SUPPORT. `create_crm_installation` ← `tasks.manage`: SALES. `tasks.manage` ← `tasks.manage`: NOC, SUPPORT. `transition` ← `tasks.manage`: NOC, SUPPORT. `transition_assigned` ← `tasks.manage`: TECHNICIAN.
     - `execution_orders.read` ← `execution_orders.read`: NOC, SUPPORT. `read_assigned` ← `execution_orders.read`: TECHNICIAN, CONTRACTOR. `relay_health.read` ← `execution_orders.read`: NOC.
     - `tickets.read`, `internal_comments.read`, `dashboard.read` y `sla_policies.read` ← `tickets.read`: NOC, SUPPORT, AUDITOR. `dashboard.series.read` ← `tickets.read`: NOC, SUPPORT. `tickets.read_assigned` ← `tickets.read`: TECHNICIAN, CONTRACTOR.
     - `execution_orders.reconcile` ← `execution_orders.supervise`: NOC. `supervise` ← `supervise`: NOC, SUPPORT. `execute` ← `execute`: TECHNICIAN, CONTRACTOR. `execution_order_templates.*` ← sí misma: NOC, SUPPORT (lectura) y NOC (gestión). `execution_events.redrive` ← sí misma: NOC.
     - `tickets.manage` ← `tickets.manage`: NOC, SUPPORT. `manage_assigned` ← `tickets.manage`: TECHNICIAN, CONTRACTOR.
     - `pqr_received_at.correct` y `sla_policies.manage`: no se traducen desde ninguna clave (hoy solo ADMIN).
   - La clave antigua se retira de un perfil solo si ya no la necesita con su significado nuevo.
   - Guarda un respaldo fila a fila (`access_tasks_assurance_keys_backup_232`). El `down` restaura exactamente. Si el `down` pierde información, va con la guarda de `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN`, como la 228.
   - Vacía la caché de permisos del tenant (ADR-120 D8).
3. **Suspensión D7.4 por usuario (SR4-01).** Se reutiliza el mecanismo de la ola 2: tabla `access_permission_suspensions`, filtro en `EffectivePermissionsService` (cálculo de empresa y de sede) y el script `db:adr120:ola2-pending`, que se generaliza por ola en lugar de copiarse. Requiere rebasar sobre la ola 2 (gate G-3).
   - **Alcance:** todas las claves de la ola, también las que no cambian, lleguen por el perfil que lleguen, plantillas incluidas.
   - **Criterio:** la categoría del usuario no está en la regla de traducción de esa clave.
   - **El script reporta además:**
     - los usuarios que perderían acceso, es decir, los que tienen una clave «todos» suspendida sin su equivalente con alcance (sale con código 2);
     - los usuarios con una plantilla de otra categoría tras un cambio de rol (BL-5).
4. **D-1.** Extensión aditiva del decorador y del guard, más la regla de arquitectura de tasks y assurance.
5. **Foto.** Por cada ruta de la ola y categoría, la foto registra el alcance (`ALL`, `ASSIGNED`, `OWN`, o la unión), derivado de las claves de la plantilla. La foto de hoy se genera con el código actual y no muestra ninguna diferencia tras la 232.

## §B2 — Decisiones por rol en servicios

Se convierte cada decisión de la tabla según D-2 a D-7. Ningún archivo de tasks ni de assurance compara `actor.role` al terminar, salvo las exclusiones de D-8. Una prueba de arquitectura lo verifica, con la lista cerrada de exclusiones.

| Archivo | Decisión de hoy |
| --- | --- |
| `tasks/services/tasks.service.ts` | `:233` y `:242` alcance del listado; `:516` y `:522` acceso por id; `:535` política de alta; `:614` destinos del técnico |
| `tasks/services/execution-orders.service.ts` | `:853`, `:858` acceso, bolsa y supervisión; `:1086` alcance del listado; `:3522`, `:3527` acciones ofrecidas |
| `tasks/execution-orders.controller.ts` | `:304` supervisor en el detalle |
| `tasks/execution-orders-portal-search.provider.ts` | `:87` alcance |
| `assurance/services/comment-visibility.ts` | `:14` comentarios internos; `:42` nota de asignación |
| `assurance/services/comments.service.ts` | `:44`, `:90` alcance |
| `assurance/services/tickets.service.ts` | `:515`, `:1400` alcance; `:875` permisos releídos |
| `assurance/services/ticket-attachments.service.ts` | `:457` alcance |
| `assurance/services/ticket-transitions.ts` | `:48` y `:57` roles de estado y de propiedad |
| `assurance/tickets-portal-search.provider.ts` | `:68` alcance |
| `tasks/services/execution-order-console-links.service.ts` | `:62` permisos releídos |

Las líneas son del 2026-12-02 y se confirman contra el código.

## §B3 — Retiro del techo

1. Se retira `@Roles` de las 65 rutas. Se conservan el guard de audiencia con sus roles de plataforma de hoy y `@Permissions` (o el decorador de D-1) con las claves nuevas.
2. **D-9**, y salen de la lista de pendientes del gate las rutas de la ola que estuvieran en ella.
3. OpenAPI: los 403 y la descripción de cada ruta con su clave.
4. Se invierten, no se borran, las pruebas que fijan techos por rol en tasks y assurance, entre ellas:
   - `access-permission-catalog.invariant.spec.ts` (las de estas rutas);
   - `comment-visibility.assignment-note.spec.ts`;
   - `ticket-list-comment-summary.spec.ts`;
   - las de controlador que esperan 403 por rol.
5. Solo se cambian las entradas de la ola en la foto, en el catálogo, en `runner.ts` y en `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP`.

## §B4 — Portal

1. **Menú.** Salen los `allowedRoles` de «Operaciones» y de los ítems de soporte en `portal-nav.ts`. El permiso de cada ítem acepta cualquiera de las claves de lectura de la ola.
2. **Decisiones por rol, a permiso:**
   - `use-assurance-ticket-detail.ts:55-56`: `canManage` y `canView`;
   - `ExecutionOrdersClient.tsx:305`: `isFieldRole` pasa a ser «`read_assigned` sin `read`»;
   - `SubscriberSupportTab.tsx:638`: `canCorrectPqrReceivedAt` pasa a `assurance.tickets.pqr_received_at.correct`.
3. **Búsqueda.** Los grupos `ticket` y `execution_order` de `search-model.ts` se derivan del permiso.
4. **Exclusiones.** Las de D-8 se quedan como están.
5. **Pruebas.** Se invierten las que fijan roles en esas pantallas. Los mocks de permisos se mantienen estables.

## Pruebas obligatorias

| Caso | Bloque |
| --- | --- |
| 232: traducción en plantillas, en un perfil de sistema y en un perfil propio por categoría (NOC, SUPPORT, SALES, TECHNICIAN, CONTRACTOR, AUDITOR); el `down` las restaura | B1 |
| Foto sin diferencias tras la 232 y tras B2 | B1, B2 |
| Un rol de empresa sin categoría con `tasks.read_assigned`: lista solo sus tareas; con `tasks.read`, todas | B2 |
| SALES: con `create_crm_installation` crea una instalación CRM y recibe 403 en otro tipo; con `create`, crea cualquiera | B2 |
| Técnico con `transition_assigned`: 403 en un destino no técnico y 403 en una tarea ajena | B2 |
| OT: con `read_assigned` ve las suyas y la bolsa sin `CREATED`, y recibe 404 en una ajena. Con `read`, no ejecuta aunque esté asignado. Con `execute` y `read_assigned`, ejecuta la asignada | B2 |
| `allowedActions`: SUPPORT no recibe `REVERSE_ITEM_USAGE` ni `CREATE_FOLLOW_UP` | B2 |
| Ticket: con `read_assigned`, 403 en uno no asignado; sin `internal_comments.read`, no ve comentarios internos ni su resumen; con `manage_assigned`, cambia el estado solo de los asignados | B2 |
| Nota de asignación solo con `tickets.manage` o para el responsable del evento | B2 |
| Nombre del solicitante con `crm.subscribers.read_assigned`: sale en un ticket asignado y no en uno visto con alcance «todos» | B2 |
| Por cada ruta de la ola, un rol sin la clave recibe 403 y un rol de empresa con la clave entra | B3 |
| AUDITOR: 403 en `dashboard/series`; NOC: 403 en `pqr-received-at` y en `POST sla-policies` | B3 |
| SUPPORT con `supervise`: 403 en `reconciliation` (SR4-02) | B3 |
| Pruebas de SR4-01 a SR4-07 (sección «Revisión») | B1 a B3 |
| La foto solo con las diferencias admitidas | B3 |
| Integración PostgreSQL de tasks, assurance y access-control, y todas las de db, en `iwana_it_ola4` | B0, B9 |

## Matriz de dispatch

| Bloque | Subagente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué |
| --- | --- | --- | --- | --- |
| B0, B9 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Implementación: solo ejecuta gates |
| B1 | `sr-backend` (Opus high: traducción por categoría y foto con alcance) | `iwana-tenant-migration`, `auth-implementation-patterns`, `testing-patterns` | `postgresql` (consulta de traducción); `typescript-expert` (metadatos del decorador) | `openapi-spec-generation`: B1 no cambia respuestas |
| B2 | `sr-backend` (Opus high: alcance por recurso, separación supervisión/ejecución y datos personales) | `nestjs-expert`, `backend-security-coder`, `testing-patterns` | `test-driven-development` (D-3 y D-5) | `iwana-tenant-migration`: sin migración |
| B3 | `sr-backend` (Sonnet high: retiro contra la foto) | `nestjs-expert`, `openapi-spec-generation`, `testing-patterns` | — | `iwana-tenant-migration`: sin migración |
| B4 | `fe-platform` (Sonnet high) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | — | `core-components`: sin primitive nueva |
| B5, B7 | `test-change-reviewer`, `contract-drift-reviewer` (Sonnet high) | — (solo lectura) | — | Implementación: no corrigen |
| B6, B8 | `boundary-reviewer`, `sec-eng` (Opus high); `regulatory-reviewer` (Sonnet high) | `security-auditor` (solo `sec-eng`) | — | Implementación: no corrigen |

## Restricciones

- Solo pnpm.
- Pruebas en serie con `--maxWorkers=1`, porque el equipo es compartido.
- Integraciones con `DB_NAME=iwana_it_ola4`.
- Sin `any` ni PII.
- Sin acceso a tablas de otro módulo.
- No se retiran techos fuera del alcance.
- No se tocan las claves de los enlaces EXPEDIENTE en `tickets.service.ts:123` ni en `assurance-ticket-links.ts:37`: la ola 5 los cambia a «cualquiera de» `crm.expedientes.list` y `crm.expedientes.read`.
- Sin push, merge ni despliegue: commit solo local en la rama de la ola.

## Stop

Se detiene y escala a AI-EM-ARCH en cualquiera de estos casos:
- la foto muestra una diferencia fuera de las admitidas;
- un techo o un alcance no cuadra con ninguna clave congelada;
- el alcance exige leer tablas de otro módulo sin puerto;
- un cambio toca plazos o textos normativos de PQR.

## Salida

- Gates de `@iwana/shared`, `@iwana/db`, `@iwana/api` y `@iwana/portal` en verde, sin bajar de la línea base.
- Migración 232 reversible.
- Revisiones B5 a B8 sin hallazgos abiertos.
- Sección de la ola 4 en el plan y en el INFORME.

## Revisión (sec-eng, 2026-12-02: GO condicionado)

Estas condiciones mandan sobre D-1 a D-10.

- **SR4-01 · Suspensión por usuario.** Incorporada en §B1.3, en la regla de unión de §B1.2 y en la diferencia admitida 3.
  - Prueba: un TECHNICIAN con «Acceso estándar NOC» solo ve sus tareas, OT y tickets, y no ve comentarios internos hasta que se confirme.
- **SR4-02 · Dos techos en `supervise`.** **Decisión de AI-EM-ARCH:** se divide. `GET :id/reconciliation` pasa a `operations.execution_orders.reconcile` (ADMIN y NOC).
  - Prueba: un SUPPORT con `supervise` recibe 403 en `reconciliation`.
- **SR4-03 · Consumidores de las claves redefinidas.** Cada uso fuera de las 65 rutas pasa a «`read` o `read_assigned`» (o a la clave nueva que corresponda), para conservar el acceso. Usos detectados:
  - **API:** `tickets.service.ts:674` y `:825` (OT vinculada en el ticket); `execution-order-console-links.service.ts:85` (enlace al ticket de origen).
  - **Red, ola 2, tras el rebase:** `network-authorization.facade.ts:101` y `network-provisioning.controller.ts:406/417`.
  - **Portal:**
    - layouts de tasks (`:12`), execution-orders (`:11`) y assurance (`:9`);
    - `OperationsCreateTaskAction.tsx:25` y `TasksInboxClient.tsx:59`, con `create` o `create_crm_installation`;
    - `SubscriberSupportTab.tsx:198-199`, `AssuranceTicketDetail.tsx:590`, `assurance-ticket-links.ts:81`, `SubscriberEquipmentTab.tsx:636` y `use-execution-order-provisioning.ts:67`.

  B2 (API) y B4 (portal) dejan la tabla «uso → clave» en su reporte.
  - Prueba: la plantilla TECHNICIAN conserva la OT vinculada en el ticket, el enlace al ticket en la OT y el contexto de red.
- **SR4-04 · D-3 con definición positiva.**
  - Pruebas: 404 en `start` con solo `execute` y asignado, con `read_assigned` + `execute` + `supervise`, y con `read` + `execute` y asignado.
  - 200 con `read_assigned` + `execute` y asignado.
- **SR4-05 · `serviceAddress` y nombre del solicitante.** Incorporada en D-6.
  - Prueba: en la foto del detalle de OT, CONTRACTOR recibe `subscriber: null`.
- **SR4-06 · D-1 sin fallo abierto.** Incorporada en D-1. Con alcance `ASSIGNED`, el listado de tickets sigue ignorando el filtro `assignedUserId` (`tickets.service.ts:515-519`).
  - Prueba por handler, con el patrón de SR2-04: con solo la clave reducida, 403 o 404 sobre un id fuera de alcance; el listado solo devuelve filas en alcance; ninguna escritura, subida ni bloqueo antes de comprobar el alcance.
- **SR4-07 · D-7.** Incorporada en D-7, con su prueba.
- **Decisiones de AI-EM-ARCH sobre el backlog:**
  - **BL-2:** `pqr_received_at.correct` y `sla_policies.manage` siguen `ASSIGNABLE`, porque no son gobierno del acceso (ADR-120 D3). Su descripción en el catálogo dice que mueven el plazo PQR o el SLA.
  - **BL-3:** la descripción de `execution_orders.read` declara que excluye la ejecución técnica. El aviso en el editor de perfiles queda en backlog.
  - **BL-1** (unificar 403 y 404) y **BL-4** (`organization-operational-access.adapter.ts:41-63` no ve las suspensiones): quedan en backlog y se anotan en el INFORME.
  - **BL-5:** cubierto por el script de §B1.3.
