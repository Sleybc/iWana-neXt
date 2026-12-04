# PROMPT — MOD00 · Permiso como única autoridad, ola 7 (gobierno y transversales)

**Versión:** 1.0 · **Fecha:** 2026-12-02 · **Generado por:** AI-EM-ARCH
**Launcher:** [PROMPT-MOD00-PERMISO-UNICO-OLA7-LAUNCH-v1.0](PROMPT-MOD00-PERMISO-UNICO-OLA7-LAUNCH-v1.0.md) · **Plan:** [2026-12-01-adr120-permiso-autoridad-unica](../plans/2026-12-01-adr120-permiso-autoridad-unica.md)

> **Nota de plan.** Las olas 2 a 8 corren en paralelo y todas editan el plan. Este encargo lleva los bloques y la matriz; la sección «Ola 7» se copia al plan al cerrar la ola.

## Entradas

- **Decisión:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) D1, D3, D7 y D8.
- **Producto:** [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md), con la tabla `ADMIN_ONLY` y P-5.
- **Plan, fila de la ola 7:**
  - separar el alta de datos de `users.manage`;
  - dar un permiso propio a `GET /users/export` y minimizar sus campos de seguridad (SR-10);
  - clasificar `PATCH tenants/me/settings` (SR-13);
  - cerrar P-5.
- **Registro del INFORME:** SEC-1, la firma de la cola `users-bulk-create`, y SEC-3, el último ADMIN frente a la plataforma.
- **Heredado de la ola 5** (INFORME, deuda de la ola 5):
  - **SEC5-06, alta:** `signed-url` entrega la evidencia de estrato sin `crm.subscribers.address.read`;
  - **P5-4:** la búsqueda por documento exacto de `GET /crm/expedientes?documentNumber=` y del proveedor de oportunidades pasa a `lookup` (RF-ACC-33).
- **Rebase (2026-12-03):** sobre `410ea3b6`, con las olas 2 a 6 integradas. Los pendientes del trinquete están en 70, de los que 40 son de esta ola.
- **Inventario del 2026-12-02 sobre `5a93937f`:**
  - 66 rutas en la foto. 4 son autoservicio y no cambian.
  - 40 están en pendientes, sin `@Permissions`.
  - Las líneas se confirman contra el código.

## Gates de entrada

- **G-1 · Ola 1 en G6.** Cerrado: está en `main`.
- **G-2 · Revisión de seguridad.** Cerrado: GO condicionado de `sec-eng` el 2026-12-02, revisión estricta. Las condiciones SR7-01 a SR7-13 están en «Revisión» y mandan sobre D-1 a D-10.
- **G-3 · P-5.** Cerrado: el usuario decidió la opción A, «barreras + recuperación», el 2026-12-03. Es el diseño que revisó sec-eng (SR7-05 a SR7-10): no hace falta otra revisión.

## Claves congeladas (v1.0 de la ola 7)

Hay una clave por techo actual. Los nombres son el contrato. Una unión o una división adicional exige `[BLOQUEO]` y la aprobación de AI-EM-ARCH. Ninguna clave nueva lleva un rol de plataforma.

| Clave | Disponibilidad | Dato personal | Rutas | Plantillas (equivalencia con el techo de hoy) |
| --- | --- | --- | --- | --- |
| `users.read` (existe) | ASSIGNABLE | sí | GET `/users`, `/users/search`, `/users/:id`; grupo «usuarios» de la búsqueda del portal | ADMIN. **Sale** de las plantillas SUPPORT, HR y AUDITOR (D7.2) |
| `users.export` | ASSIGNABLE | sí | GET `/users/export` | ADMIN |
| `users.security.read` | ASSIGNABLE | sí | campos de seguridad de la ficha y de la exportación (D-3) | ADMIN |
| `users.data.manage` | ASSIGNABLE | sí | PATCH `/users/:id/profile`, ruta nueva solo para campos de datos (D-2, SR7-02) | ADMIN |
| `users.manage` (existe) | ADMIN_ONLY | sí | alta, alta masiva, categoría, estado, MFA, correo de acceso, clave, borrado y principal. Conserva `@Roles(ADMIN)` (D3.1) | — |
| `access.permissions.read`, `access.profiles.read` (existen) | ASSIGNABLE | no | lecturas de access-control | ADMIN. **Salen** de la plantilla AUDITOR (D7.2) |
| `access.profiles.manage`, `access.assignments.manage` (existen) | ADMIN_ONLY | no | escrituras de access-control. Conservan `@Roles(ADMIN)` | — |
| `settings.read` (existe) | ASSIGNABLE | no | GET `/configuration/settings-sections` (sale de pendientes) | las 9 internas, como hoy |
| `settings.priority.read` | ASSIGNABLE | no | GET `/configuration/settings-priority`, que hoy usa `settings.read` con techo ADMIN | ADMIN |
| `audit.logs.read` | ASSIGNABLE | sí (actor, IP y user agent) | GET `/audit-logs` | ADMIN, AUDITOR |
| `audit.logs.export` | ASSIGNABLE | sí | GET `/audit-logs/export` | ADMIN |
| `tenant.read` | ASSIGNABLE | no | GET `/tenants/me`, `me/settings`, `me/plans`, `me/additional-products`, `me/coverage`, `me/coverage/check` | ADMIN, NOC, SUPPORT, ACCOUNTANT |
| `tenant.summary.read` | ASSIGNABLE | no | GET `/tenants/me/summary` | ADMIN |
| `tenant.profile.manage` | ASSIGNABLE | no | PATCH `/tenants/me/profile` (identidad legal de la empresa) | ADMIN |
| `tenant.settings.manage` | **ADMIN_ONLY** | no | PATCH `/tenants/me/settings`. Conserva `@Roles(ADMIN)` (D-5, SR-13) | — |
| `tenant.branding.manage` | ASSIGNABLE | no | PATCH `me/branding`, POST `me/branding/assets`, POST `/media/upload`, DELETE `/media/:id` | ADMIN |
| `tenant.catalog.manage` | ASSIGNABLE | no | escrituras de `me/plans` y `me/additional-products` | ADMIN |
| `tenant.coverage.manage` | ASSIGNABLE | no | escrituras de `me/coverage/nodes` y `me/coverage/zones` | ADMIN |
| `media.generic.read` | ASSIGNABLE | no (tras D-6) | GET `/media/:id/signed-url` | ADMIN, NOC, SUPPORT, ACCOUNTANT |
| `parties.read` | ASSIGNABLE | sí | GET `/parties`, `/parties/:id`, `/parties/:id/contacts` | ADMIN |
| `parties.manage` | ASSIGNABLE | sí | escrituras de `/parties` (8 rutas) | ADMIN |

- **Matriz V2.** Las filas SUPPORT, HR y AUDITOR dejan de llevar `users.read`, y AUDITOR deja de llevar las dos lecturas de access-control. La matriz solo es fuente de plantillas (ADR-120 D2). Si alguna de esas claves autoriza otra ruta en la que el rol esté hoy dentro del techo, se emite `[BLOQUEO]`. El inventario no encontró ninguna.
- **Finalidad de producto.** Las claves con dato personal llevan una finalidad redactada como descripción de uso, sin citar normas (P-4).

## Diferencias admitidas de la foto

Fuera de estas, la foto no cambia en rutas, roles, campos ni modos de búsqueda.

1. **Suspensiones D7.4.** `users.read`, `access.permissions.read` y `access.profiles.read` se suspenden por usuario cuando llegan por un perfil de sistema o propio a una categoría que hoy está fuera del techo (todas salvo ADMIN). Siguen el patrón SR2-05 de la ola 2, y la confirmación reutiliza el mecanismo de la ola 1. Impacto en el estable: 0, porque solo tiene perfiles de sistema y la plantilla deja de llevarlas.
2. **Exportación de usuarios (SR-10).** Sin `users.security.read` salen sin los campos de seguridad. Los que el CSV del portal no usa salen siempre. Para ADMIN solo cambia esto último.
3. **P-5 (opción A).** En `/users`, la plataforma pierde escribir la categoría ADMIN, saltar E-01, la anti escalada, el último ADMIN y el principal, y tocar la clave o el correo de un ADMIN. Gana la ruta de recuperación.
4. **Media (D-6).** `signed-url` deja de firmar los usos no genéricos. Hoy firma la evidencia de OT a quien conozca el id.

`POST /portal/search` **no** cambia: conserva su techo como unión de roles hasta la ola 8 (INFORME, ola 1) y sigue en pendientes. La ola 7 solo pasa a permiso el grupo «usuarios».

## Decisiones de diseño de la ola

- **D-1 · Lecturas de usuarios.** `users.service.ts:219` (`assertCanReadUser`) y `:1332` dejan de decidir por rol y pasan a `users.read` y `users.data.manage`, leídos de `request.effectivePermissions`. La regla «quien no tiene la clave solo ve su ficha» se mantiene.
- **D-2 · Alta de datos fuera de `users.manage` (SR7-02).**
  - Ruta nueva `PATCH /users/:id/profile` con `users.data.manage`. `PATCH /users/:id` no cambia: `users.manage` y `@Roles(ADMIN)`.
  - El DTO de la ruta nueva solo admite una lista cerrada: nombre, apellido, teléfono, cargo, documento y avatar. Es `whitelist` y prohíbe los demás campos. Si el cuerpo trae cualquier otro campo, incluso en `null`, responde 403 `USER_GOVERNANCE_FIELD_FORBIDDEN` sin escribir nada.
  - Con `users.data.manage` y sin `users.manage`, el destino tiene que cumplir dos cosas: no ser ADMIN (E-01) y tener permisos efectivos que sean un subconjunto de los del actor (D3.5). Si no, 403.
  - El alta (`POST /users`) y la masiva siguen en `users.manage`, porque eligen la categoría y la plantilla.
- **D-3 · Exportación y proyección (SR-10, SR7-04).** La exportación devuelve solo los campos que escribe el CSV del portal (`users-export.ts:40-69`), sin `tenantId` ni `deletedAt`. Los de seguridad salen solo con `users.security.read`: `mfaEnabled`, `mfaRequired`, `emailVerified`, `passwordResetRequired`, `lastLoginAt`, `isPrincipalAdmin`, `role` y `companyRoles`. La misma proyección se aplica en todas las superficies que usan el helper de `users.service.ts:2170-2195`: ficha, listado, `/search`, respuestas de POST y PATCH, y el grupo «usuarios» de la búsqueda del portal. `status` es dato básico. La auditoría `LIST_ACCESS` registra si los campos de seguridad salieron. Se conservan el tope de 5000 filas, el límite de 10 por minuto y `no-store`.
- **D-4 · Access-control.** Se retira `@Roles` de las tres lecturas. Las escrituras conservan `@Roles(ADMIN)` y figuran en la lista blanca de gobierno del gate. Las reglas por rol de `effective-permissions.service.ts:232`, `:307`, `access-control.service.ts:1373`, `:1431`, `:572`, `:581` y `access-escalation.service.ts:49` se excluyen de forma expresa: son `ADMIN_ONLY`, acceso completo de ADMIN o frontera de audiencia.
- **D-5 · `PATCH tenants/me/settings` (SR-13).** Se clasifica como gobierno, porque `features.mfa_required_all` exige MFA a todo el tenant. La clave es `tenant.settings.manage`, `ADMIN_ONLY`, y la ruta conserva `@Roles(ADMIN)`. No se divide por campo: hoy solo la usa ADMIN y nadie pidió delegarla. `pqrOperatorCode` se queda en la misma ruta.
- **D-6 · Media (cierra SEC5-06).** `generateSignedUrl` en modo genérico pasa de lista negra a **lista blanca**: solo `GENERIC_MEDIA_USAGES`. Por eso la evidencia de estrato y la de OT dejan de firmarse por esta ruta. Si el portal firma hoy la evidencia de estrato por `GET /media/:id/signed-url`, pasa a una ruta del suscriptor con `crm.subscribers.address.read`. Si eso le quita algo a una categoría que hoy lo ve con `address.read`, es `[BLOQUEO]`. Lleva una prueba: sin `address.read` no hay URL de la evidencia de estrato. `DELETE /media/:id` también se limita a los usos genéricos. Los usos privados siguen por sus puertos (OT, tickets y privacidad).
- **D-7 · Cierre de P-5 (opción A, decidida el 2026-12-03).**
  1. **Barreras para la plataforma.** En `/users`, el actor de plataforma ya no se salta D3.2 (`user-category-write.ts:29`), E-01, la anti escalada (`access-escalation.service.ts:42`), el último ADMIN (`users.service.ts:1379`) ni el principal. Tampoco reinicia la clave ni cambia el correo de un ADMIN. Conserva leer, y dar de alta y editar usuarios que no son ADMIN.
  2. **Tipo de actor (SR-4).** El actor de plataforma se reconoce siempre por `actor.type`, nunca por la cadena del rol (`:1333`, `:1344`, `:1702`, `:1812`, `:1948`). DELETE y PUT `principal-admin` pasan `actorType` al servicio.
  3. **Último ADMIN en DELETE.** El borrado comprueba el último ADMIN para cualquier actor, como PATCH (SEC-3).
  4. **Ruta de recuperación.** `POST /tenants/:id/admin-recovery` con `@PlatformAudience(SYSTEM_ADMIN)` y MFA de plataforma. Exige un motivo de 20 a 500 caracteres.
     - Si el principal existe: lo reactiva, le pone una clave temporal de 24 h y le reinicia el MFA.
     - Si el tenant no tiene ningún ADMIN activo: crea uno con su plantilla y lo hace principal.
     - Es idempotente por clave.
     - Deja auditoría doble: en plataforma y en el tenant, con `actorType=platform`, el motivo y el delta de permisos.
     - Absorbe `regenerate-admin-credentials`, que queda como alias deprecado y apunta al principal (ADR-063), no al más antiguo.
  4bis. **Contención de un ADMIN comprometido (opción A1, decidida por el usuario el 2026-12-04).** La misma ruta admite dos acciones nuevas sobre un ADMIN que no es el principal: «suspender» (desactivarlo) y «degradarlo a la categoría X».
     - Llevan los mismos controles que la recuperación: audiencia `SYSTEM_ADMIN`, motivo, TOTP, throttle, bloqueo por tenant, auditoría doble y aviso por correo a los ADMIN.
     - El tenant nunca se queda sin ADMIN activo, y el principal no se toca por esta vía.
     - E-01 no cambia.
     - sec-eng hace una revisión expresa de esta ampliación.
  5. **Auditoría simétrica.** Toda escritura de plataforma en `/users` deja rastro en las dos auditorías, sin duplicarse.
  6. **SEC-1.** La cola `users-bulk-create` se firma con HMAC-SHA256 sobre JSON canónico. Usa `INTERNAL_QUEUE_SIGNING_KEY` y la clave previa, y verifica con `timingSafeEqual` antes de Zod, con el patrón de `network-execution-event.processor.ts:101-152`. El helper se extrae a `@iwana/shared` y solo lo usa esta cola. Migrar las otras tres copias es backlog.
  7. **Fuera de alcance:** H-5 (`transferPrincipalAdmin`, ADR-120 §5).
- **D-8bis · P5-4.** La coincidencia por documento exacto de `GET /crm/expedientes?documentNumber=` y del proveedor de oportunidades exige `crm.subscribers.lookup`, con la auditoría y el contador de la ola 1. Sin `lookup`, no compara el documento. Si una categoría tiene hoy esa búsqueda sin `lookup` en su plantilla, es `[BLOQUEO]`: se escala con opciones y no se reduce en silencio.
  - **Decisión del usuario, 2026-12-04: opción A'.** La plantilla de AUDITOR recibe `crm.subscribers.lookup`, en código y en la migración 235. Condiciones:
    - AUDITOR conserva y audita la búsqueda por documento en las dos superficies.
    - AUDITOR sigue sin la búsqueda por identificador, porque no tiene `crm.subscribers.list`.
    - Ninguna categoría gana ni pierde `searchModes`.
    - `db:adr120:ola7-pending` reporta cualquier categoría que se quede sin `lookup`.
- **D-8 · Búsqueda del portal.** El proveedor de usuarios deja `requiredRoles` y queda gobernado por `users.read`, con la suspensión D7.4 aplicada. El servicio y el registro ya toleran proveedores sin `requiredRoles`, como suscriptores. Los demás proveedores no se tocan: son de las olas 3 a 5. `TENANT_ROLES.has` (`:46`, `:198`) se excluye de forma expresa como frontera de audiencia.
- **D-9 · Portal.** Pasan a decidir por permiso:
  - Menú «Usuarios» (`portal-nav.ts:191`) y las decisiones por rol de `UsersClient`, `EditUserModal` y `UsersTable`. Siguen por rol las de gobierno: E-01 (`can-delete-user.ts`, `can-reset-user-password.ts`) y las filas ADMIN de la carga masiva.
  - `AccessControlSettingsClient`: lectura con las claves de lectura y escritura con las `ADMIN_ONLY`.
  - `BrandingSettingsClient:93` y `layout-client.tsx:94` (`tenant.read`).
  - El historial y los avisos de auditoría: `DashboardActivityHistory:19`, `NotificationBell:65`, `DashboardClient:1064` y `dashboard-role-composition.ts:216,305` (`audit.logs.read`).
  - El grupo «usuarios» de `search-model.ts`.

  No se tocan Organización, Calendario, Operaciones de campo, Reglas ni la tarjeta de Importaciones, que son de otras olas.
- **D-10 · `apps/web`.** Cambio mínimo en `components/users/`: ocultar a la plataforma las acciones que pierde y añadir la acción de recuperación con su motivo. Nada más de la consola.

## Revisión (sec-eng, 2026-12-02: GO condicionado)

Mandan sobre D-1 a D-10. Las pruebas de cada condición son obligatorias.

| # | Sev. | Condición | Prueba | Bloque |
| --- | --- | --- | --- | --- |
| SR7-01 | alta | El token de plataforma no trae `effectivePermissions` (`permissions.guard.ts:96`). D-1 y D-3 ramifican por `actor.type`, y la plataforma conserva la lectura completa (opción A) | `SYSTEM_ADMIN` lee la ficha de otro usuario → 200; un usuario del tenant sin la clave solo ve la suya | B2 |
| SR7-02 | alta | Ruta propia para los datos (D-2). La detección de campos de gobierno mira la presencia de la clave, incluido `null` | `{"role":null}`, `{"status":null}`, `{"isOperationalResource":true}` → 403 sin escribir | B2 |
| SR7-03 | media | Campos y destino se autorizan antes de la repetición idempotente (`users.service.ts:1312-1318`), y la clave de idempotencia se ata al actor | Repetir la clave de un ADMIN con `users.data.manage` → 403 | B2 |
| SR7-04 | media | D-3 en todas las superficies | Una prueba por superficie sin `users.security.read` | B2 |
| SR7-05 | alta | Recuperación: TOTP del operador en el cuerpo, que no se reutiliza; `@Throttle` 3 por 10 min por actor y tenant; idempotencia con `SET NX` antes de escribir; tenant tomado de `:id` (ignora `X-Tenant-Slug`); `pg_advisory_xact_lock` por tenant y se vuelve a comprobar que no hay ningún ADMIN activo | Sin TOTP → 403; dos peticiones a la vez → 1 ADMIN | B3 |
| SR7-06 | alta | Estado final: `passwordResetRequired` y caducidad de 24 h, que el login hace cumplir; MFA borrado y `mfaRequired=true`; refresh tokens revocados; bloqueos a cero. La clave temporal se muestra una sola vez al operador y no va a Redis, logs, auditoría ni al registro de idempotencia. Aviso por correo, sin la credencial, al principal y a los ADMIN activos. El correo de un ADMIN nuevo lo da el operador, nunca `tenant.contactEmail`. El motivo va solo a las dos auditorías | Estado de la cuenta tras la recuperación; búsqueda de la clave en logs y auditoría → ausente | B3 |
| SR7-07 | alta | `regenerate-admin-credentials` exige el mismo cuerpo (motivo y TOTP) o responde 410 | El alias sin motivo → 400 o 410 | B3 |
| SR7-08 | media | El techo de escalada de la plataforma es el catálogo `ASSIGNABLE`, también en `accessProfileIds` del alta y en cada fila de la masiva. No vale quitar el `null` de `access-escalation.service.ts:42` | La plataforma recibe 403 al cambiar el correo de un ADMIN, desactivarlo, reactivarlo o borrarlo, en `PUT principal-admin`, con `mfaRequired=false` sobre un ADMIN y con una fila ADMIN en la masiva | B3 |
| SR7-09 | media | SEC-1: firma del payload completo, con la etiqueta de dominio `iwana:users-bulk-create:v1` y la fecha de emisión con antigüedad máxima. `schemaName` se vuelve a derivar de `tenantId`. El productor falla cerrado si no tiene la clave. Hay que vaciar la cola antes de desplegar | `schemaName` alterado → descartado; firma de la cola de red → rechazada | B3 |
| SR7-10 | media | Último ADMIN: bloqueo por tenant en PATCH de rol o estado, en DELETE y en la recuperación (`access-governance.service.ts:16`, `users.service.ts:1795`) | Dos desactivaciones a la vez → una 409 | B3 |
| SR7-11 | media | La 235 no traduce `users.read` ni `settings.read` a las claves nuevas en perfiles propios. Si alguna se traduce, entra en D7.4. La suspensión cubre también el grupo «usuarios» de la búsqueda | Conjunto (perfil, clave) antes y después de la 235 | B1 |
| SR7-12 | baja | Los controladores sin `PermissionsGuard` (audit, configuration, media, parties y tenant) lo reciben. No entran en la excepción H-1 | Regla 2 del gate | B4 |
| SR7-13 | baja | Usuarios internos sin plantilla pierden `tenants/me`, `settings-sections`, `signed-url` y `audit-logs`. Se cuentan en el estable antes del corte y se anota en el INFORME | Script de conteo | B9 |

**Backlog, no bloquea:**
- `avatarUrl` solo con https.
- `EXECUTION_EVIDENCE` en `PRIVATE_MEDIA_USAGES`.
- La auditoría muestra el nombre actual del actor.
- La finalidad de `audit.logs.read` declara que muestra deltas saneados.
- La masiva lleva datos personales en Redis.
- Las otras tres copias de la firma HMAC.

## Bloques

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base: suites completas de shared, db, api, portal y web, y todas las de integración en la base propia `iwana_it_g7_ola7` | `gate-verifier` | G-1, G-2 | Conteo anotado |
| B1 | Claves, catálogo, matriz y plantillas; migración tenant 235 con las suspensiones D7.4 y el vaciado de caché; script `pnpm db:adr120:ola7-pending` con el patrón de las olas 5 y 6 | `sr-backend` | B0 | Foto sin diferencias nuevas; 235 con `up`/`down` probados |
| B2 | D-1, D-2, D-3, D-5, D-6 y D-8bis en el API | `sr-backend` | B1 | Pruebas de §Pruebas en verde |
| B3 | D-7: P-5, SEC-1 y SEC-3 | `sr-backend` | B2 | Pruebas de P-5 en verde |
| B4 | Retiro de `@Roles` (salvo `ADMIN_ONLY`), `@Permissions` y `PermissionsGuard` en las 39 rutas pendientes de la ola, D-4, D-8, OpenAPI e inversión de pruebas | `sr-backend` | B3 | Foto solo con las diferencias admitidas; pendientes de la ola en 0, salvo `POST /portal/search` |
| B5 | Portal D-9 y web D-10 | `fe-platform` | B1 (claves); D-10 tras B3 | Pruebas del portal y de web en verde |
| B6 | Revisión de pruebas ajustadas | `test-change-reviewer` | B4, B5 | Sin ajuste que oculte una regresión |
| B7 | Revisión de boundaries y tenancy, y de deriva de contratos | `boundary-reviewer`, `contract-drift-reviewer` | B4, B5 | Sin hallazgos abiertos |
| B8 | Revisión de seguridad, estricta | `sec-eng` | B4, B5 | GO |
| B9 | Gates de merge, todas las suites de integración en `iwana_it_g7_ola7` y comparación con B0 | `gate-verifier` | B6 a B8 | En verde |

**Base de integración propia.** `iwana_it_g7_ola7` se crea con `CREATE DATABASE iwana_it_g7_ola7 TEMPLATE test` y después `scripts/db/apply-least-privilege.sh` con `DB_NAME=iwana_it_g7_ola7 DB_APP_DDL=on`, el procedimiento de `scripts/db/clone-integration-dbs.sh`. Todas las corridas de integración usan `DB_NAME=iwana_it_g7_ola7`. La base `test` solo se usa como plantilla: las olas en paralelo la migran y se pisan.

| Bloque | Subagente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué |
| --- | --- | --- | --- | --- |
| B0, B9 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Implementación: solo ejecuta gates |
| B1 | `sr-backend` (Opus high: plantillas, suspensiones y caché) | `iwana-tenant-migration`, `auth-implementation-patterns`, `testing-patterns` | `postgresql` (consulta de suspensión) | `openapi-spec-generation`: B1 no cambia respuestas |
| B2 | `sr-backend` (Opus high: campos de gobierno, datos personales y anti escalada) | `auth-implementation-patterns`, `backend-security-coder`, `nestjs-expert` | `openapi-spec-generation` (proyección de export y ficha) | `iwana-tenant-migration`: sin migración |
| B3 | `sr-backend` (Opus high: gobierno de ADMIN, plataforma y firma de cola) | `auth-implementation-patterns`, `backend-security-coder`, `bullmq-specialist`, `openapi-spec-generation` | `test-driven-development` (barreras de plataforma) | `iwana-tenant-migration`: sin migración |
| B4 | `sr-backend` (Sonnet high: retiro contra la foto) | `nestjs-expert`, `openapi-spec-generation`, `testing-patterns` | — | `iwana-tenant-migration`: sin migración |
| B5 | `fe-platform` (Sonnet high) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | `frontend-security-coder` (motivo de la recuperación) | `core-components`: sin primitive nueva |
| B6, B7 | `test-change-reviewer`, `contract-drift-reviewer` (Sonnet high); `boundary-reviewer` (Opus high) | — (solo lectura) | — | Implementación: no corrigen |
| B8 | `sec-eng` (Opus high) | `security-auditor` | — | Implementación: audita, no corrige |

B1 a B4 son secuenciales y los ejecuta el mismo agente. B5 arranca cuando B1 publica las claves. B6 a B8 corren en paralelo. Todas las pruebas corren en serie.

## Pruebas obligatorias

| Caso | Bloque |
| --- | --- |
| La 235 quita `users.read` y las lecturas de access-control de las plantillas, suspende las de los perfiles de sistema y propios, y su `down` lo restaura | B1 |
| La foto sin diferencias tras la 235 | B1 |
| Un usuario SUPPORT con un perfil propio que tiene `users.read` recibe 403 en `GET /users` hasta que se confirma | B1, B4 |
| `users.data.manage` en `PATCH /users/:id/profile`: edita el nombre de un TECHNICIAN; sobre un ADMIN o sobre alguien con más permisos, 403 | B2 |
| Exportación sin `users.security.read`: ningún campo de seguridad. Con la clave, salen y la auditoría lo registra | B2 |
| `signed-url` de un `execution_evidence`, 404. El branding sigue firmándose | B2 |
| Un rol de empresa con `tenant.settings.manage` se rechaza (`ADMIN_ONLY`) | B1 |
| Plataforma: crear un ADMIN, promover a ADMIN, reiniciar la clave de un ADMIN o degradar al último ADMIN → 403; crear un SUPPORT → 201 con su plantilla | B3 |
| Recuperación: con motivo reactiva al principal con auditoría en las dos bases; sin motivo, 400; un token de tenant, 403; sin ADMIN activo, crea uno principal | B3 |
| Cola de alta masiva: un payload con firma alterada o sin firma se descarta sin escribir; con la clave previa se acepta | B3 |
| DELETE del último ADMIN → 409 para cualquier actor | B3 |
| Tras el retiro, por cada ruta de la ola, un rol con la clave entra y uno sin ella recibe 403 | B4 |
| El gate: pendientes de la ola en 0 salvo `POST /portal/search`; las rutas `ADMIN_ONLY` en la lista blanca de gobierno | B4 |
| Portal: el menú «Usuarios» y Accesos por permiso; AUDITOR con `audit.logs.read` ve el historial | B5 |

## Restricciones

- Solo pnpm.
- Pruebas en serie con `--maxWorkers=1`: el equipo está compartido.
- Sin `any`, sin PII y sin secretos. El motivo de la recuperación no va a los logs.
- Sin acceso a tablas de otro módulo: la ruta de recuperación usa puertos de users y access-control.
- Solo las entradas de la ola 7 en la foto, el catálogo, `runner.ts`, el plan y el INFORME, para que la integración con las otras olas sea un merge limpio.
- Migración tenant 235. Si al integrar el número está tomado, se renumera.
- Ni push, ni merge a `main`, ni despliegue. Commit solo local, en la rama de la ola.

## Stop

Se detiene y escala a AI-EM-ARCH en cualquiera de estos casos:
- una diferencia de la foto fuera de las admitidas;
- una clave de esta ola que autorice otra ruta con un techo distinto;
- la ruta de recuperación exige leer tablas de otro módulo sin puerto.

## Salida

- Gates en verde, sin bajar de la línea base.
- Migración 235 reversible.
- Revisiones sin hallazgos abiertos.
- Sección de la ola 7 en el plan y en el INFORME, con P-5, SEC-1 y SEC-3 cerrados.
