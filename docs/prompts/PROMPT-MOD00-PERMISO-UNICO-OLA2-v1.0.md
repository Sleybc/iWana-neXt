# PROMPT — MOD00 · Permiso como única autoridad, ola 2 (red, migración y privacidad)

**Versión:** 1.0 · **Fecha:** 2026-12-02 · **Generado por:** AI-EM-ARCH
**Launcher:** [PROMPT-MOD00-PERMISO-UNICO-OLA2-LAUNCH-v1.0](PROMPT-MOD00-PERMISO-UNICO-OLA2-LAUNCH-v1.0.md) · **Plan:** [2026-12-01-adr120-permiso-autoridad-unica](../plans/2026-12-01-adr120-permiso-autoridad-unica.md)

> **Nota de plan.** La sección «Ola 2», con bloques y matriz, ya está en el plan; si diverge, manda este encargo. La migración tenant de la ola es la **230**: la 229 la ocupa `229_migration_uisp_users_sin_datos_name.ts`.

## Entradas

- **Decisión:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) D4 y D7.
- **Producto:** [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md).
- **Antecedentes en el [INFORME](../informes/INFORME-MOD00-PERMISO-UNICO-v1.0.md):** la ola 0, S-10 y la ola 1.
- **Inventario del 2026-12-02 sobre `7a650791`:** 86 rutas, de las que 35 son de red, 22 de migración y 29 de privacidad. Las tablas de abajo lo resumen, y las líneas exactas se confirman contra el código.

## Gates de entrada

- **G-1, ola 1 en G6 (cerrado: `c65764c1`, en el estable):** la ola 2 comparte la foto, el catálogo, las plantillas y el gate. Consume además el decorador «cualquiera de» de la ola 1 (SR-03).
- **G-2, revisión de seguridad:** cerrado, con GO condicionado de `sec-eng` el 2026-12-02 y las condiciones SR2-01 a SR2-08 incorporadas.

## Diferencias admitidas

1. **Suspensiones por D7.4.** Se aplican por usuario, según SR2-05, a toda clave de la ola que llegue por cualquier perfil (plantillas estándar incluidas) cuando la categoría del usuario no esté en el techo de hoy. Quedan suspendidas hasta que el administrador las confirme.
2. **Corrección de la foto, sin cambio de acceso.** La foto pasa a modelar `NetworkTenantGuard` y la autorización en servicio de red. `context` deja de figurar como permitido para la plataforma, que hoy recibe 401.

## Decisiones de diseño de la ola

- **D-1 · Red, autorización en servicio.** No se añade `PermissionsGuard` a `network-catalog.controller` ni a `network-provisioning.controller`. Sus servicios ya exigen la clave con la sede del router mediante `NetworkAuthorizationFacade`, y el guard le quitaría el acceso a un NOC con perfil de sede (`network-catalog.d23.http.postgres.integration.spec.ts:231`, `:386`).
  - Un marcador explícito, por ejemplo `@ServiceAuthorizedPermissions({ reason })`, sustituye la excepción H-1 del gate.
  - La regla del gate cierra la lista de handlers marcados, y una prueba de arquitectura exige que el servicio de cada handler marcado llame a la fachada con su clave.
  - Después se retira `@Roles(ADMIN, NOC)`.
- **D-2 · `GET provisioning/orders/:id/context`.** Usa el decorador «cualquiera de» de la ola 1: `network.provisioning.read`, o la vista reducida del técnico asignado (`service-provisioning.service.ts:806-829`), que sigue comprobando la asignación. Sale de pendientes.
- **D-3 · Migración, separación SR-11.**
  - `migration.clients.import.manage` cubre los lotes, las equivalencias y `refresh-authors`. Es `ASSIGNABLE`, con dato personal y finalidad. Solo la tiene ADMIN.
  - `migration.users.import.manage` cubre `uisp-users/*` y es `ADMIN_ONLY`.
  - `migration.uisp_connection.manage` cubre la credencial compartida y es `ADMIN_ONLY`.
  - `migration.import.manage` se traduce en la migración 230.
  - La decisión por rol de `migration-uisp-users.service.ts:376` se excluye de forma expresa: la ruta es `ADMIN_ONLY`.
- **D-4 · Privacidad.**
  - `GET legal-texts/current` y `GET purposes` reciben `privacy.reference.read`, sin dato personal, en todas las plantillas internas (hoy las usa cualquier usuario del tenant). Salen de pendientes.
  - `erasure-preview` y `evidence`, que hoy usan `privacy.manage`, pasan a `privacy.requests.sensitive.read`, con dato personal, para ADMIN y el perfil 147.
  - Después se retira `@Roles(ADMIN, AUDITOR)`.
- **D-5 · Portal.**
  - El menú y las puertas de página de red pasan a basarse en el permiso.
  - `useMigrationAccess` y la sección de usuarios de `MigrationImportsClient` se separan por clave.
  - Privacidad no cambia, porque ya va por permiso.
- **D-6 · Contrato OpenAPI.** `x-required-roles` pasa a `x-required-permissions` en los 34 handlers y en los JSON `apps/api/openapi/network-catalog*.json`.

## Bloques

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base: suites completas y todas las de integración (las de Redis, con Redis real si está disponible) | `gate-verifier` | G-1, G-2 | Conteo anotado |
| B1 | Foto: `NetworkTenantGuard` y autorización en servicio; marcador D-1 con su regla del gate | `sr-backend` | B0 | Foto con solo la diferencia admitida 2 |
| B2 | Claves D-3 y D-4, migración 230, plantillas y suspensiones D7.4 | `sr-backend` | B1 | Foto sin diferencias nuevas; 230 con `up`/`down` probados |
| B3 | Retiro de `@Roles` en red, privacidad y migración (clientes), D-2, D-6 e inversión de pruebas | `sr-backend` | B2 | Foto con solo las diferencias admitidas |
| B4 | Portal D-5 | `fe-platform` | B2 (claves) | Pruebas del portal en verde |
| B5 a B8 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer` y `sec-eng` | revisores | B3, B4 | Sin hallazgos abiertos |
| B9 | Gates, incluidas todas las suites de integración | `gate-verifier` | B5 a B8 | En verde |

| Bloque | Subagente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué |
| --- | --- | --- | --- | --- |
| B0, B9 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Implementación: solo ejecuta gates |
| B1 | `sr-backend` (Opus high: modelo de autorización en servicio) | `nestjs-expert`, `testing-patterns`, `auth-implementation-patterns` | `typescript-expert` (metadatos) | `iwana-tenant-migration`: sin migración |
| B2 | `sr-backend` (Opus high: traducción de claves y suspensiones) | `iwana-tenant-migration`, `auth-implementation-patterns`, `testing-patterns` | `postgresql` (consulta de suspensión) | `openapi-spec-generation`: B2 no cambia respuestas |
| B3 | `sr-backend` (Sonnet high: retiro contra la foto) | `nestjs-expert`, `openapi-spec-generation`, `testing-patterns` | `backend-security-coder` (D-2) | `iwana-tenant-migration`: sin migración |
| B4 | `fe-platform` (Sonnet high) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | — | `core-components`: sin primitive nueva |
| B5 a B8 | revisores (B6 y B8 Opus high; B5 y B7 Sonnet high) | `security-auditor` (solo `sec-eng`) | — | Implementación: no corrigen |

## Pruebas obligatorias

| Caso | Bloque |
| --- | --- |
| Foto: plataforma en `context` → no permitido (401 real) | B1 |
| Gate: un handler marcado D-1 cuyo servicio no llama a la fachada → falla | B1 |
| NOC con perfil de sede A: `GET /network/routers` sigue en 200 filtrado tras retirar `@Roles` | B3 |
| Un rol sin clave de red → 403 en red; con un rol de empresa con la clave → entra | B3 |
| 230: traducción de `migration.import.manage` y de `privacy.manage`, con su `down` | B2 |
| Un no-ADMIN con `migration.clients.import.manage` importa clientes y no ve `uisp-users` | B3, B4 |
| `privacy.reference.read`: el formulario de suscriptor sigue cargando textos y finalidades para cada categoría | B3 |
| Suspensión D7.4: un perfil 162 asignado a otra categoría no gana efecto hasta que se confirma | B2 |

## Revisión (sec-eng, 2026-12-02: GO condicionado)

Estas condiciones mandan sobre D-1 a D-6.

- **SR2-01 · `context`.** Lleva el marcador D-1, no el decorador de la ola 1.
  - Declara en metadatos `anyOf [network.provisioning.read, operations.execution_orders.read]`, para la foto y para OpenAPI.
  - Decide el servicio:
    - con `provisioning.read` (de empresa o de la sede de la reserva) devuelve el contexto completo;
    - con `execution_orders.read` y técnico asignado devuelve la vista reducida;
    - sin clave, sin asignación o con una OT que no existe devuelve el mismo 404, con el mismo cuerpo (SR-03). Sin ninguna de las dos claves en ningún alcance, el marcador responde 403 antes del servicio (SR2-03).
- **SR2-02 · Fachada única.** B1 lleva `listInbox`, `listSubscriberProvisionings` y `getOrderContext` a `NetworkAuthorizationFacade` sin cambiar las respuestas. Se añade a la fachada el método que pide `context`. Ningún servicio de red usa `EffectivePermissionScopePort` directamente.
- **SR2-03 · Marcador.**
  - `@ServiceAuthorizedPermissions({ keys, mode, reason })` escribe también `PERMISSIONS_KEY`.
  - Aplica un guard que exige la clave en algún alcance, de empresa o de cualquier sede, con la lógica de `listAuthorizedSiteScope`. Si no la encuentra en ninguno, responde 403 antes del handler y sin tomar bloqueos.
  - El servicio conserva la comprobación por sede.
  - Se añade `TenantAwareThrottlerGuard` a `network-catalog.controller`.
- **SR2-04 · Prueba de comportamiento.**
  - Por cada handler marcado se monta el servicio real, un doble del puerto que deniega y registra la clave y el orden de cada llamada, y un espía del `QueryRunner`.
  - Se exige que:
    - el puerto se consulte con cada clave (`allOf`) o con alguna (`anyOf`);
    - no haya ningún `save`, `insert`, `update`, `delete` ni bloqueo antes de la primera consulta que decide;
    - con denegación responda 403 o 404 y no haga escrituras.
  - El gate restringe el marcador a `modules/network` y exige `AudienceGuard` y `NetworkTenantGuard`.
  - Códigos: 403 en listados, en acciones de empresa y, sin la clave en ningún alcance, también en recursos por id (lo da el marcador, sin depender del recurso). Con la clave en otra sede, el servicio responde 404 en recursos por id. Decisión de AI-EM-ARCH en la ola 2, con GO de sec-eng en B8.
- **SR2-05 · Suspensión por usuario.**
  - Afecta a las claves de la ola (`network.*`, `privacy.*`, `privacy.requests.sensitive.read`, `migration.clients.import.manage`) que lleguen por cualquier perfil activo. Incluye plantilla, perfil de sistema o propio, y también «Acceso estándar NOC» y «Administrador general».
  - Se suspende cuando la categoría del usuario no está en el techo de hoy: ADMIN y NOC, ADMIN y AUDITOR, o ADMIN.
  - Se filtra en `EffectivePermissionsService`, en el cálculo de empresa y en el de sede.
  - La 230 vacía la caché de permisos del tenant (ADR-120 D8).
  - La confirmación reutiliza el mecanismo de la ola 1.
  - Pruebas:
    - un técnico con el perfil 162 recibe 403 en `GET /network/routers` y 403 en `reserve`, con el mismo cuerpo que sin la clave, hasta que se confirme (rige SR2-03);
    - un usuario de otra categoría con el perfil 147 recibe 403 en `privacy/requests`.
- **SR2-06 · Solicitante en privacidad.** La proyección del solicitante en `GET privacy/requests/:id` pasa a `privacy.requests.sensitive.read`, leída de `request.effectivePermissions`. Se actualiza la descripción de OpenAPI.
- **SR2-07 · Candidatos de titular (alto).**
  - `candidateRef` en `pending-mappings`, y crear o editar equivalencias `TITULAR`, exigen además `crm.subscribers.lookup`.
  - Cada candidato suma al contador de SR-12 y se audita como `lookup`, con superficie «migración», sin guardar el documento ni su HMAC.
  - Sin `lookup`, el pendiente sale sin `candidateRef` y la equivalencia `TITULAR` responde 403.
- **SR2-08 · Alcance de la importación de clientes.**
  - `revert` exige además `crm.subscribers.delete`.
  - La descripción de `migration.clients.import.manage` declara que escribe en CRM, facturación, soporte y OT, y que complementa titulares existentes.
  - `ADMIN_ONLY_KEYS` del gate pasa a `migration.users.import.manage` y `migration.uisp_connection.manage`, y las dos conservan `@Roles(ADMIN)`.
  - Se actualiza la tabla `ADMIN_ONLY` de PRD-MOD00 §4.3.5.
  - **Decisión de AI-EM-ARCH:** se acepta como riesgo documentado que el complemento añada facturas y pagos sin claves de facturación. Por defecto solo ADMIN tiene la clave, y delegarla es una decisión explícita del administrador con finalidad. Queda registrado en el INFORME.
- **Backlog (bajo, no bloquea):**
  - `legal-texts/current` sin `legalApproval.approvedByUserId`;
  - en la prueba de suspensión, un usuario solo con perfiles propios;
  - D-5: la sección de la credencial UISP se separa también con `migration.uisp_connection.manage`.

## Restricciones

- Solo pnpm.
- Pruebas en serie con `--maxWorkers=1`.
- Sin `any` ni PII.
- Sin acceso a tablas de otro módulo.
- No retirar techos fuera del alcance.
- Sin push ni despliegue sin orden del usuario.

## Stop

Se detiene y escala a AI-EM-ARCH en cualquiera de estos casos:
- una diferencia de la foto fuera de las admitidas;
- un servicio de red que no autorice con la fachada;
- la ola 1 sin G6.

## Salida

- Gates en verde, sin bajar de la línea base.
- Migración 230 reversible.
- Revisiones sin hallazgos abiertos.
- Sección de la ola 2 en el plan y en el INFORME.
- H-1 cerrado en el plan.
