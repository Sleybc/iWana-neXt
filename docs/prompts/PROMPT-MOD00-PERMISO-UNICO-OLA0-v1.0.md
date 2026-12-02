# PROMPT — MOD00 · Permiso como única autoridad, ola 0 (base común)

**Versión:** 1.0 · **Fecha:** 2026-12-01 · **Generado por:** AI-EM-ARCH
**Launcher:** [PROMPT-MOD00-PERMISO-UNICO-OLA0-LAUNCH-v1.0](PROMPT-MOD00-PERMISO-UNICO-OLA0-LAUNCH-v1.0.md) · **Plan:** [2026-12-01-adr120-permiso-autoridad-unica](../plans/2026-12-01-adr120-permiso-autoridad-unica.md)

## Entradas

- **Decisión:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) D1 a D8 (Aprobado). No se reinterpreta.
- **Requerimientos:** [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md), RF-ACC-22 a RF-ACC-31 y criterios de aceptación 1 a 7.
- **Revisión de seguridad:** las condiciones SR-2 a SR-6 y SR-12 de AI-SEC-ENG (2026-12-01) están escritas abajo, en su bloque.
- **Diferencias de acceso admitidas:** las cuatro del plan, sección «Ola 0». Ninguna más.

## Contrato congelado (v1.0 desde el inicio de la ola; v1.1 aditiva el 2026-12-01)

B2 lo implementa y B5 lo consume. Un cambio de este contrato es `[BLOQUEO]`: se para y se escala a AI-EM-ARCH.

| Pieza | Contrato |
| --- | --- |
| Disponibilidad | Enum `ASSIGNABLE`, `RESERVED` y `ADMIN_ONLY`; el CHECK de la tabla del catálogo admite los tres |
| Claves `ADMIN_ONLY` | `access.profiles.manage`, `access.assignments.manage`, `users.manage`, `migration.import.manage`, `organization.assignments.manage` |
| Catálogo | Cada entrada expone `personalData: boolean` y `purpose: string \| null`, la finalidad de producto |
| Rol de empresa | `purpose: string \| null`, de 20 a 500 caracteres, obligatorio si contiene una clave con `personalData`. `baseRoleConstraint` pasa a opcional e informativo |
| Plantilla estándar (v1.1) | La vista del rol de empresa expone `standardTemplateRole: UserRole \| null` (migración 227), solo de lectura. La pidió B5 para que el reemplazo de roles no quite la plantilla sin aviso |
| Predicado | `isAccessProfileEffectiveForUser({ profile, user }): boolean` en `@iwana/shared`. Verdadero si el perfil y la asignación están activos y vigentes y el usuario es interno; falso para `SUBSCRIBER`, `PARTNER` e `INVESTOR` |
| Errores | `PROFILE_ROLE_INCOMPATIBLE` desaparece. Nuevos: `ACCESS_PERMISSION_ADMIN_ONLY` (clave de gobierno en un perfil), `ACCESS_PROFILE_PURPOSE_REQUIRED` y `USER_ROLE_ADMIN_WRITE_FORBIDDEN` |

## §B1 — Foto congelada y gate de arquitectura (antes de tocar código productivo)

1. **Generador de la foto.** Lee los metadatos de NestJS sin levantar el sistema, con el patrón de `crm/tests/crm-blocked-mutations.arch.spec.ts`.
   - Por cada ruta de tenant registra método, ruta, `@Roles`, `@Permissions` y los guards que realmente se aplican (SR-12).
   - Por cada `UserRole` interno, más `SYSTEM_ADMIN` e `IWANA_SUPPORT`, calcula si hoy está permitido:
     - con `PermissionsGuard`: el techo admite el rol y la plantilla estándar tiene el permiso;
     - sin `PermissionsGuard` (H-1): solo decide `@Roles`.
2. **Datos personales en la foto.** Por categoría, los campos del listado de suscriptores (`SUBSCRIBER_LIST_FIELD_ROLE_MAP`) y los grupos de la búsqueda del portal.
3. **Fixture.** Va versionado, con una lista de diferencias admitidas que empieza vacía. La prueba falla ante cualquier otra diferencia.
4. **Gate `*.arch.spec.ts`, con tres reglas.**
   - Todo handler de tenant declara `@Permissions`, o está en la lista blanca cerrada de ADR-120 D1, o en la lista de pendientes. La de pendientes es una línea base de 106 rutas (B1 y B2; ADR-120 estimaba 104) que solo puede bajar (RF-ACC-31).
   - Todo handler con `@Permissions` tiene `PermissionsGuard`, salvo las 34 rutas de H-1, que son excepción cerrada.
   - Todo endpoint de una clave `ADMIN_ONLY` tiene `@Roles` con `UserRole.ADMIN` como único rol de tenant. `SYSTEM_ADMIN` se admite.
   - La regla de audiencia no entra aquí: la añade B3.

## §B2 — Catálogo y contrato

1. **Implementar el contrato congelado.** En `@iwana/shared` van los esquemas Zod, el enum y el predicado, con pruebas propias. OpenAPI recoge los cambios.
2. **Migraciones tenant desde la 225.** Se registran en `runner.ts`, se verifican con `migrations/tenant/migration-order.spec.ts` y prueban `up` y `down`.
   - **CHECK de disponibilidad.** Se amplía, y también su copia en `174_seed_billing_permissions.integration.spec.ts:43`.
   - **Catálogo.** Columnas `personal_data` y `purpose`. La lista de claves está en el addendum; una clave que no cuadre con sus endpoints se reporta como `[BLOQUEO]`.
   - **Roles de empresa.** Columna `access_profiles.purpose`; las plantillas de sistema reciben una finalidad sembrada.
   - **Claves `ADMIN_ONLY`.** Pasan a esa disponibilidad y se quitan de todos los roles de empresa. Las filas `(profile_id, permission_key)` quitadas se guardan en una tabla de respaldo de la migración, para que el `down` las restaure (SR-2).
3. **Acceso completo de ADMIN (SR-2).** Es `ASSIGNABLE ∪ ADMIN_ONLY` en cuatro sitios:
   - `access-control.constants.ts:869-872`;
   - `effective-permissions.service.ts:18-20`;
   - `access-control.service.ts:1148`;
   - `permission-holders-read.adapter.ts:64`.

   Las plantillas, incluida «Administrador general» (`constants.ts:1002-1005`), llevan solo `ASSIGNABLE`. La resincronización de `listProfiles` (`access-control.service.ts:755-763`) no las reinserta.
4. **Validación.** `validatePermissionKeys` y la creación y edición de roles de empresa rechazan las claves `ADMIN_ONLY` y exigen la finalidad. Esto sustituye el bloqueo puntual de `access-control.service.ts:940-941`. El cálculo de permisos efectivos descarta `ADMIN_ONLY` para quien no es ADMIN, antes de escribir en caché.
5. **Pruebas.** ADMIN conserva las cinco claves. «Administrador general» no tiene ninguna. `listProfiles` no las reinserta. El `down` deja el catálogo y los perfiles como estaban.

## §B3 — Gobierno de usuarios, audiencia y auditoría

1. **Guard de audiencia (SR-3).**
   - Cada controlador o handler declara su audiencia: tenant más el conjunto exacto de roles de plataforma que hoy admite su `@Roles`. Por handler donde difieran: `tenant.controller`, `subscribers.controller`, `contracts.controller` y `search.controller`.
   - No se registra como `APP_GUARD` antes de `JwtAuthGuard` y no puede fallar abierto.
   - Pruebas: token de plataforma en ruta solo de tenant → 403; ruta sin declaración → 403.
   - El gate de B1 añade la regla de audiencia.
2. **RF-ACC-25 (categoría ADMIN).**
   - Se aplica en `create()` (`users.service.ts:785`, `:789`), `update()` (`:1337`), `bulkCreate` (`:943-955`, `:1170`, `:1190`) y la importación UISP (`users-migration-provisioning.adapter.ts:134`, `:167`). La autoedición de categoría deja de estar exenta por R-01.
   - El actor de plataforma se reconoce por `actor.type === 'platform'`, no por la cadena del rol (SR-4).
   - El rol o el tipo del actor viaja en el payload del job de alta masiva y en `MigrationWriteContext`, y se vuelve a comprobar al procesar.
   - P-5 está reconocida por el CTO (2026-12-01): el actor de plataforma conserva lo que hoy admite cada endpoint hasta la ola 7.
3. **RF-ACC-26 (plantilla al alta y al cambiar de categoría) (SR-5).**
   - La plantilla se identifica por `isSystem` más una clave estable, no por el nombre.
   - Se asigna en `create`, en el worker de alta masiva y en el adaptador UISP.
   - Al cambiar de categoría, se sustituye en la misma transacción.
   - La invalidación de caché va después del commit. `invalidateUserPermissions` (`effective-permissions.service.ts:199-206`) deja de tragarse el error: registra un aviso sin PII y reintenta.
   - Sin relleno retroactivo para los usuarios ya creados sin plantilla.
4. **RF-ACC-27 (anti escalada).**
   - Es un servicio común con pruebas propias.
   - Cubre las claves de permiso y también las asignaciones y responsabilidades de sede que dan alcance (`organization-operational-access.adapter.ts:66-86`).
   - Define cómo trata al actor de plataforma (SR-4).
5. **RF-ACC-28 (último administrador).** Se calcula sobre usuarios activos con categoría ADMIN en `access-governance.service.ts:177-191`. Tras la migración de B2, una prueba demuestra que el bloqueo sigue activo (SR-6).
6. **RF-ACC-30 (delta de permisos).**
   - Se registra en `access-control.service.ts:570-589` y en la edición de roles de empresa.
   - Guarda solo claves, por cada usuario afectado.
   - Si el actor es de plataforma, también se escribe en la auditoría del tenant.

## §B4 — Predicado único en el API

1. **Conteo previo (SR-6).** Es un script de solo lectura que cuenta, por tenant, las asignaciones con `base_role_constraint IS DISTINCT FROM users.role`.
   - Incluye perfiles y asignaciones inactivos, usuarios inactivos y vigencias futuras.
   - Se ejecuta en local y queda listo para el estable.
   - Si alguna cuenta es mayor que 0, aplica ADR-120 D7.4: se suspende y se reporta.
2. **Sustitución por el predicado de B2.** Reemplaza la regla `baseRoleConstraint === role` en:
   - `effective-permissions.service.ts:116` y `:181`;
   - `access-control.service.ts:44`, `:324-337`, `:523`, `:713` y `:1079`;
   - `access-governance.service.ts:187`;
   - `effective-permission-scope.adapter.ts:104`;
   - `permission-holders-read.adapter.ts:54`;
   - `organization-operational-access.adapter.ts:48`;
   - `users.service.ts:2226`.

   En SQL directo, el predicado se acompaña de una prueba que lo compara con la función compartida.
3. **Matriz V2.** Deja de validar los roles de empresa de sistema (`access-control.service.ts:219`, `:445`) y queda como fuente de plantillas.
4. **Foto de B1.** Cierra con solo las cuatro diferencias admitidas, listadas en el fixture.

## §B5 — Portal

1. **Regla de compatibilidad.** Se sustituye por el predicado compartido en:
   - `company-role-preview.ts:32`;
   - `users-import-rules.ts:69`;
   - `CreateUserModal.tsx:176`;
   - `EditUserModal.tsx:285` y `:304`;
   - `CompanyRolesAssignmentSection.tsx:161`;
   - `MigrationUispUsersReview.tsx:171`.
2. **`AccessControlSettingsClient.tsx:459-465` y `:500-505`.** Se retira el filtro por `compatibilityMatrix`. La categoría del rol de empresa pasa a ser opcional e informativa.
3. **Finalidad.** Es un campo obligatorio solo si el rol de empresa contiene una clave con `personalData`. Lleva etiqueta, ayuda y error en español.
4. **Claves `ADMIN_ONLY`.** No se ofrecen al editar un rol de empresa.
5. **Fuera de alcance.** Los `allowedRoles` del menú y la búsqueda no se tocan en esta ola.

## Pruebas obligatorias

| Caso | Bloque |
| --- | --- |
| Clave `ADMIN_ONLY` en un perfil → `ACCESS_PERMISSION_ADMIN_ONLY`; un usuario que no es ADMIN nunca la recibe | B2 |
| ADMIN conserva las cinco claves; el `down` restaura las filas | B2 |
| Un ADMIN se cambia su categoría → 403; un actor que no es ADMIN escribe ADMIN por cualquier ruta → 403 | B3 |
| Alta de TECHNICIAN → plantilla estándar; SUPPORT → NOC sustituye la plantilla y conserva los perfiles propios | B3 |
| Delta de claves en la auditoría al asignar y al editar | B3 |
| Último ADMIN sigue bloqueado tras la migración | B3 |
| Token de plataforma en ruta solo de tenant → 403 | B3 |
| Perfil sin categoría asignado a TECHNICIAN cuenta en los 8 sitios del API | B4 |
| Foto congelada con solo las cuatro diferencias | B4 |

## Restricciones

- Solo `pnpm`.
- Pruebas en serie y con `--maxWorkers=2`.
- Sin `any` y sin PII en logs ni fixtures.
- Sin acceso a tablas de otro módulo.
- No retirar ningún `@Roles`.
- No tocar la consola de plataforma.

## Stop

Detenerse y escalar a AI-EM-ARCH en estos casos:
- una diferencia de la foto no es una de las cuatro;
- el conteo previo da mayor que 0;
- cumplir el contrato exige cambiarlo.

## Salida

- Gates de merge de `@iwana/api`, `@iwana/shared`, `@iwana/db` y `@iwana/portal` en verde, con conteo no menor que la línea base.
- Migraciones reversibles.
- Revisiones B6 a B9 sin hallazgos abiertos.
- La sección de la ola 0 en `docs/informes/INFORME-MOD00-PERMISO-UNICO-v1.0.md`.
