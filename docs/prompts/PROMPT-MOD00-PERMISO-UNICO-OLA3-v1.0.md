# PROMPT — MOD00 · Permiso como única autoridad, ola 3 (inventario, facturación y organización)

**Versión:** 1.0 · **Fecha:** 2026-12-02 · **Generado por:** AI-EM-ARCH
**Launcher:** [PROMPT-MOD00-PERMISO-UNICO-OLA3-LAUNCH-v1.0](PROMPT-MOD00-PERMISO-UNICO-OLA3-LAUNCH-v1.0.md) · **Plan:** [2026-12-01-adr120-permiso-autoridad-unica](../plans/2026-12-01-adr120-permiso-autoridad-unica.md), sección «Ola 3»

## Entradas

- **Decisión:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) D3, D4, D6 y D7.
- **Producto:** [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md).
- **Antecedentes:** ola 0, S-10, SEC-2 y ola 1 en el [INFORME](../informes/INFORME-MOD00-PERMISO-UNICO-v1.0.md). Fila «3» de la tabla «Olas 2 a 8» del plan y H-7.
- **Inventario del 2026-12-02 sobre `5a93937f`,** sacado de la foto congelada: 139 rutas en 12 controladores.
  - Inventario: 53 en `InventoryController` y 37 en `PurchasingController`.
  - Facturación: 9 en documentos, 8 en pagos, 5 en política, 4 en correos, 2 en estado de cuenta, 2 en cortesías, 1 en tablero y 1 en retenciones.
  - Organización: 15 en `OrganizationController` y 2 en `OperatorContractProfileController`.
  - Todas declaran `@Permissions`, así que la lista de pendientes del gate no baja en esta ola.

## Gates de entrada

- **G-1, ola 1 en G6:** cerrado (`c65764c1`, `e8844e5c`).
- **G-2, revisión de seguridad:** cerrado. `sec-eng` dio GO condicionado el 2026-12-02, y las condiciones SR3-01 a SR3-05 están incorporadas en «Revisión».
- **Olas en paralelo:** la ola 2 corre a la vez en otra rama. Esta ola no depende de su código: usa el mecanismo D7.4 de la ola 1. Al integrar, si la ola 2 trajo el filtro por usuario de SR2-05, se le añaden las claves y los techos de esta ola, y aplican los dos mecanismos (SR3-01).

## Análisis de techos

Para cada techo se compara la lista `@Roles` con las categorías cuya plantilla trae la clave. Solo cuatro techos dejarían ganar acceso al retirarse. El resto se retira sin cambio de claves.

| Rutas | Clave hoy | Techo | Plantillas con la clave fuera del techo | Tratamiento |
| --- | --- | --- | --- | --- |
| `POST inventory/adjustments`, `counts/:id/close`, `write-offs/:id/approve` y `/reject` | `inventory.stock.manage` | ADMIN | NOC, SUPPORT | Clave nueva `inventory.stock.adjust` (D-1) |
| `GET purchasing/tax-presets` | `inventory.purchasing.read` | ADMIN, NOC, SUPPORT | AUDITOR | Pasa a `inventory.purchasing.manage` (D-2) |
| `GET billing/dashboard/summary` | `billing.invoices.read` y `billing.payments.read` | ADMIN, SALES, ACCOUNTANT | SUPPORT, AUDITOR | Clave nueva `billing.dashboard.read` (D-3) |
| `GET organization/sites`, `sites/:siteId` y `contract-profile` | `organization.sites.read` | ADMIN, NOC, SUPPORT, ACCOUNTANT, HR | SALES, TECHNICIAN, CONTRACTOR, AUDITOR | La clave sale de esas cuatro plantillas (D-4) |

Sin cambio de clave:
- los 28 GET de inventario con `inventory.stock.read`;
- las 21 escrituras de inventario con `stock.manage`;
- los 14 GET y las 22 escrituras de compras;
- los GET de facturación con `invoices.read` o `payments.read`;
- las escrituras con `invoices.manage`, `payments.register` o `courtesies.manage`. Hoy solo ACCOUNTANT tiene esas claves, y el techo incluye más roles;
- `policy.manage`, `organization.sites.manage` y `organization.hours.manage`, que no están en ninguna plantilla. Incluye los dos GET de horarios que hoy piden `hours.manage`.

## Claves congeladas (v1.0 de la ola 3)

| Clave | Rutas | Plantillas (equivalencia) | Disponibilidad y dato personal |
| --- | --- | --- | --- |
| `inventory.stock.adjust` (nueva) | `POST inventory/adjustments`, `counts/:id/close`, `write-offs/:id/approve`, `write-offs/:id/reject` | Acceso completo de ADMIN y plantilla «Administrador general», que trae todas las `ASSIGNABLE` (SR3-02). Ninguna plantilla de otra categoría | `ASSIGNABLE`, sin dato personal |
| `billing.dashboard.read` (nueva) | `GET billing/dashboard/summary`, en lugar del par `invoices.read` + `payments.read` | ADMIN («Administrador general», SR3-02), SALES, ACCOUNTANT | `ASSIGNABLE`, sin dato personal: el resumen solo trae sumas y conteos, con esquema estricto (`billing-dashboard.contract.ts:99-108`) |
| `organization.sites.read` (existe) | Sin cambio de rutas | Sale de las plantillas SALES, TECHNICIAN, CONTRACTOR y AUDITOR. Queda en NOC, SUPPORT, ACCOUNTANT y HR | Sin cambio |
| `inventory.purchasing.manage` (existe) | Añade `GET purchasing/tax-presets` | Sin cambio | Sin cambio |

Si la foto contradice esta tabla, se emite `[BLOQUEO]` y se escala. Los nombres son el contrato.

## Diferencias admitidas

1. **API:** ninguna. Tras B3, la foto de las 139 rutas es idéntica en `allowed`. Solo cambian `roles` (ya no hay techo) y `permissions` en las 5 rutas de D-1 a D-3.
2. **Portal (fuera de la foto):** el menú «Inventario» y su layout aparecen para TECHNICIAN y AUDITOR. Su plantilla ya trae `inventory.stock.read` y el API ya les responde 200 en las 28 lecturas. Hoy los oculta `allowedRoles`, que es una tercera copia del techo (ADR-120 D6). Las acciones de escritura siguen ocultas por permiso.
3. **D7.4:**
   - Las claves de D-1, D-3 y D-4 no ganan efecto en perfiles propios ni en perfiles de sistema que no son plantilla. Se aplica la regla SR-01 de la ola 1, y lo que no se concede queda en respaldo y en la lista de pendientes.
   - Cualquier otra clave dormida bajo el techo la cuenta D-9 por ruta (SR3-01).

## Decisiones de diseño de la ola

- **D-1 · `inventory.stock.adjust`.**
  - Las cuatro rutas de ajuste, cierre de conteo y aprobación o rechazo de bajas pasan a esta clave sola.
  - No se traduce desde `stock.manage`, porque el techo era ADMIN. Solo la recibe «Administrador general» (SR3-02). Para otra categoría, el administrador la da con un rol de empresa.
  - En el portal, `canAdjustStock` y `canApproveWriteOff` (`InventoryClient.tsx:255-257`) pasan a basarse en esta clave.
- **D-2 · `tax-presets`.**
  - Pasa a `inventory.purchasing.manage`, que es exactamente su techo (ADMIN, NOC, SUPPORT). Lo usa solo el formulario de órdenes.
  - **Pérdida posible:** un perfil propio con `purchasing.read` y sin `manage`, asignado a NOC o SUPPORT, deja de verlo. Se cuenta en el script de pendientes. En el estable el impacto es 0, porque solo hay perfiles de sistema. Lo confirma B2.
- **D-3 · `billing.dashboard.read`.**
  - **Migración 231:** concede la clave a todo perfil que tenga `invoices.read` y `payments.read`, siempre que la categoría de cada usuario asignado esté en {SALES, ACCOUNTANT} (SR-01, intersección, ADMIN no cuenta). Sin asignados se usa `base_role_constraint`; si es nulo, no se concede.
  - **Plantillas:** se añade a SALES y ACCOUNTANT en la constante y en la 231. La 231 añade además las dos claves nuevas a «Administrador general» (SR3-02).
  - **Portal:** el origen `billing-summary` de `dashboard-role-composition.ts` hoy se decide por rol (ADMIN, SALES y ACCOUNTANT). La composición por rol del inicio queda como atajo hasta la ola 7, pero la llamada a `billing/dashboard/summary` se condiciona además a la clave.
- **D-4 · `organization.sites.read`.**
  - Sale de `ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2` y de las plantillas SALES, TECHNICIAN, CONTRACTOR y AUDITOR, en la constante y en la 231.
  - En perfiles propios y de sistema que no son plantilla, se conserva solo si todos los usuarios asignados están en {NOC, SUPPORT, ACCOUNTANT, HR}. Si no, se quita con respaldo fila a fila y queda en pendientes.
  - Antes de quitarla, B2 confirma con `grep` que ninguna otra ruta ni sección del portal la usa. Hoy la usan las tres rutas, `settings-registry.service.ts:19` y `OrganizationSettingsClient.tsx:442`.
- **D-5 · Organización antes del retiro** (requisito del plan).
  - **(a) Anti escalada con lista vacía.**
    - `assertSiteScopeGrantAllowed` (`organization.service.ts:156`) y `assertSiteScopeWithin` (`access-escalation.service.ts:90`) retornan sin evaluar cuando `userIds` está vacío. Además, sin actor usan un techo vacío en lugar de denegar.
    - La invariante se evalúa sobre el delta completo del reemplazo: altas y bajas.
    - Un actor sin id se deniega.
    - Un actor que no es ADMIN no puede vaciar ni reemplazar asignaciones que incluyan las suyas.
    - Las dos rutas siguen siendo `ADMIN_ONLY` con `@Roles(ADMIN)`. La corrección cubre el servicio, para cuando lo llame otra vía.
  - **(b) 409 que revela códigos de otras sedes** (`organization.service.ts:755`, también el de sede primaria en `:774`). Un actor con `organization.sites.manage` solo en alcance de sede no puede cambiar `code` ni `isPrimary`: recibe 403 `ORGANIZATION_SITE_SCOPE_FIELD_FORBIDDEN` antes de cualquier consulta. Así el 409 solo lo alcanza quien tiene la clave para toda la empresa. El alta (`POST sites`) no es de sede.
  - **(c) `PATCH` y `DELETE business-hours/exceptions/:exceptionId` no se marcan con `@SiteScopedPermissions`.** `updateException` (`organization.service.ts:1100`) busca solo por id, no filtra por sede y puede mover la excepción a otra sede. Deciden sin sede, como hoy. Se registra en la regla 5 del gate como «no marcado, con motivo».
  - **(d) H-7.** `organization-operational-access.adapter.ts` deja de unir tablas de access-control y users. Pasa a un puerto de solo lectura publicado por access-control, con el predicado común (`effective-access-profile.sql.ts`), sin cambiar resultados. Una prueba de paridad corre contra PostgreSQL.
- **D-6 · Facturación y SEC-2.**
  - `BillingBuyerDocumentAccessInterceptor` sigue a nivel de clase en `BillingDocumentsController`, y su prueba sigue recorriendo los 8 handlers JSON.
  - Retirar `@Roles` no cambia el orden de guards ni de interceptores. `PermissionsGuard` sigue dejando los permisos en el request sin `siteId`.
- **D-7 · Búsqueda del portal.**
  - Salen `invoice` y `equipment` de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP`, junto con su `requiredRoles` en los proveedores (`billing-documents-portal-search.provider.ts`, `serialized-assets-portal-search.provider.ts`).
  - Sus techos coinciden con las plantillas de `invoices.read` y `stock.read`. El grupo queda gobernado por `requiredPermission`.
  - `POST /portal/search` conserva su techo hasta la ola 8.
- **D-8 · Portal.**
  - Se retira `allowedRoles` del ítem «Inventario» (`portal-nav.ts:118`) y del layout (`app/dashboard/inventory/layout.tsx:14`).
  - `OrganizationSettingsClient.tsx:281-348`: `canRead` pasa a `organization.sites.read` y `canEdit` a `organization.sites.manage`. Las acciones de horarios usan `organization.hours.manage`.
  - `InventoryClient.tsx:1377` deja de hacer el atajo por `UserRole.ADMIN`.
  - Facturación y compras ya deciden por permiso, así que no cambian.
- **D-9 · Pendientes D7.4.** Se añade `pnpm db:adr120:ola3-pending`, con el patrón de `scripts/db/adr120-ola1-pending-confirmation.mjs`. Por tenant lista:
  - lo no concedido por D-3 y D-4;
  - los perfiles afectados por D-2;
  - las asignaciones entre categorías;
  - cada par (usuario no ADMIN, ruta) que ganaría acceso al retirar el techo (SR3-01).

  Solo lista ids y claves, sin PII. Sale con código 2 si hay algún par.

## Bloques

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base: suites completas y todas las de integración de api y db, en la base `iwana_it_g7_ola3` | `gate-verifier` | G-1, G-2 | Conteo anotado |
| B1 | Claves D-1 y D-3 en catálogo, `@iwana/shared` y constante; verificar el dato personal de `dashboard.read`; foto regenerada sin diferencias | `sr-backend` | B0 | Foto sin diferencias |
| B2 | Migración 231 (D-3, D-4 y respaldo), plantillas, D-2, script D-9 y la prueba de integración que compara la base migrada con la constante | `sr-backend` | B1 | 231 con `up`/`down` probados; foto sin diferencias |
| B3 | D-5 (a) a (d) | `sr-backend` | B2 | Pruebas de D-5 en verde; paridad H-7 contra PostgreSQL |
| B4 | Retiro de `@Roles` en las 137 rutas (todas salvo las 2 `ADMIN_ONLY` de asignaciones), D-6, D-7 e inversión de las pruebas que fijan techos | `sr-backend` | B3 | Foto solo con la diferencia admitida 1 |
| B5 | Portal D-1, D-3 y D-8 | `fe-platform` | B1 (claves) | Pruebas del portal en verde |
| B6 a B9 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer` y `sec-eng` | revisores | B4, B5 | Sin hallazgos abiertos |
| B10 | Gates, incluidas todas las suites de integración en `iwana_it_g7_ola3` | `gate-verifier` | B6 a B9 | En verde, sin bajar de B0 |

| Bloque | Subagente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué |
| --- | --- | --- | --- | --- |
| B0, B10 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Implementación: solo ejecuta gates |
| B1 | `sr-backend` (Sonnet high: alta de claves contra la foto) | `auth-implementation-patterns`, `testing-patterns` | `typescript-expert` (enum compartido) | `iwana-tenant-migration`: la migración es de B2 |
| B2 | `sr-backend` (Opus high: traducción con intersección y respaldo) | `iwana-tenant-migration`, `postgresql`, `testing-patterns` | `auth-implementation-patterns` (plantillas) | `openapi-spec-generation`: B2 no cambia respuestas |
| B3 | `sr-backend` (Opus high: anti escalada, fuga por 409 y puerto entre módulos) | `auth-implementation-patterns`, `backend-security-coder`, `nestjs-expert` | `test-driven-development` (D-5 a y b: rojo primero); `postgresql` (SQL del puerto H-7) | `iwana-tenant-migration`: sin migración |
| B4 | `sr-backend` (Sonnet high: retiro mecánico contra la foto) | `nestjs-expert`, `testing-patterns` | `openapi-spec-generation` (si un 403 documentado cambia) | `iwana-tenant-migration`: sin migración |
| B5 | `fe-platform` (Sonnet high) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | — | `core-components`: sin primitive nueva |
| B6, B8 | `test-change-reviewer`, `contract-drift-reviewer` (Sonnet high) | — (solo lectura) | — | Implementación: no corrigen |
| B7, B9 | `boundary-reviewer`, `sec-eng` (Opus high) | `security-auditor` (solo `sec-eng`) | — | Implementación: no corrigen |

## Pruebas obligatorias

| Caso | Bloque |
| --- | --- |
| Foto sin diferencias tras B1 y B2; tras B4, solo `roles` y `permissions` cambian, `allowed` idéntico en las 139 | B1, B2, B4 |
| 231: `dashboard.read` concedida a un perfil propio de ACCOUNTANT y negada a uno de SUPPORT; `sites.read` quitada de un perfil propio de TECHNICIAN, con respaldo; `down` restaura las dos | B2 |
| Integración: plantillas en la base migrada = constante | B2 |
| D-5a: reemplazo con lista vacía por un actor sin ADMIN → denegado; sin actor → denegado | B3 |
| D-5b: actor con `sites.manage` de sede A cambia `code` → 403 antes de consultar; con alcance de empresa y código repetido → 409 | B3 |
| D-5c: `PATCH exceptions/:id` con perfil de sede y `siteId` en el body → decide sin sede (403) | B3 |
| D-5d: paridad del puerto H-7 contra PostgreSQL | B3 |
| NOC: `POST inventory/adjustments` → 403; rol de empresa con `inventory.stock.adjust` → pasa | B4 |
| SUPPORT y AUDITOR: `GET billing/dashboard/summary` → 403; SALES → 200 | B4 |
| SEC-2: detalle de factura sin `document.read` sigue enmascarado tras el retiro | B4 |
| AUDITOR: `GET purchasing/tax-presets` → 403; `GET purchasing/orders` → 200 | B4 |
| SR3-01: casos de integración de D-9 (código 2) | B2 |
| SR3-02: «Administrador general» en base = constante, con las dos claves | B2 |
| SR3-03 y SR3-04: casos de «Revisión» | B3 |
| SR3-05: paridad H-7 con los 9 casos | B3 |
| TECHNICIAN ve «Inventario» y no ve ajustar ni aprobar baja; NOC ve ajustar solo con `stock.adjust` | B5 |

## Revisión (sec-eng, 2026-12-02: GO condicionado)

Estas condiciones mandan sobre D-1 a D-9. B0 a B3 arrancan ya. SR3-01 debe estar implementada y probada antes de que B4 llegue a G6. SR3-02 a SR3-05 se cierran dentro de B2 y B3.

- **SR3-01 · Alto · D7.4 sobre todas las claves de las 137 rutas.**
  - **Problema:** la foto solo modela plantillas. Al retirar el techo ganan efecto las claves dormidas en perfiles propios y en «Administrador general» asignado a otra categoría. Ejemplos:
    - un NOC con `policy.manage`, `sites.manage`, `hours.manage`, `invoices.manage` o `stock.adjust`;
    - un TECHNICIAN o un HR con `billing.invoices.read`;
    - los grupos `invoice` y `equipment` de la búsqueda tras D-7.
  - **D-9 calcula, por tenant:**
    - cada par (usuario no ADMIN, ruta de las 137 o grupo de búsqueda de D-7) que gana acceso;
    - con todo perfil activo: plantillas, sistema y propios;
    - comparado con el techo de esa ruta en `5a93937f`.

    Se calcula por ruta y no por clave, porque `hours.manage` tiene dos techos. Sale con código 2 si hay algún caso.
  - **Corte:** B4 no se despliega en un tenant con casos hasta que el administrador los confirme con finalidad. El conteo del estable, sin PII, va en el INFORME antes del corte.
  - **Integración con la ola 2:** si trae el filtro por usuario de SR2-05, se le añaden las claves y los techos de esta ola.
  - **Prueba de integración en `iwana_it_g7_ola3`:**
    - un perfil propio de TECHNICIAN con `billing.invoices.read` aparece en D-9, y el script sale con 2;
    - un NOC con «Administrador general» aparece con `billing.policy.manage` e `inventory.stock.adjust`;
    - un NOC con `hours.manage` propio aparece solo en las escrituras de horarios.
- **SR3-02 · Medio · «Administrador general».**
  - `stock.adjust` y `dashboard.read` son `ASSIGNABLE`, así que entran en esa plantilla (`access-control.constants.ts:1406`).
  - La 231 las añade a su fila.
  - La prueba «plantillas en base = constante» la incluye.
- **SR3-03 · Medio · D-5(b) concretada.**
  - En los handlers de sede, el request no lleva permisos efectivos.
  - Antes de `lockSiteCodeAllocation`, `ensureSiteCodeAvailable` y `ensurePrimarySiteAvailability` (`organization.service.ts:295-302`), se calculan los permisos de empresa sin sede. Si no traen `organization.sites.manage`, la sola presencia de `code` o `isPrimary` en el body responde 403 `ORGANIZATION_SITE_SCOPE_FIELD_FORBIDDEN`, aunque el valor no cambie. Si el cálculo falla, se deniega.
  - Pruebas:
    - con perfil de sede A y el mismo `code`: 403, y un espía confirma 0 consultas por código;
    - con `isPrimary`: 403;
    - con clave de empresa o con ADMIN y código repetido: 409.
- **SR3-04 · Medio · D-5(a) concretada.**
  - Un actor sin id se deniega siempre.
  - El delta es la unión de las asignaciones activas previas y las nuevas.
  - Un actor que no es ADMIN se deniega si su id está en el delta. Si el delta no está vacío, se le exige además `actorHasSiteScope`, también cuando solo hay bajas.
  - La comprobación va antes de cualquier `save`.
  - La plataforma sigue exenta (P-5), y queda documentado.
  - Pruebas en `replaceAssignments` y `replaceResponsibilities`:
    - con lista vacía y asignaciones propias: 403 y 0 escrituras;
    - sin actor: 403;
    - dar de baja solo a otro usuario, con alcance: pasa.
- **SR3-05 · Medio · Puerto H-7 con paridad real.**
  - El puerto de access-control responde «¿tiene `operations.execution_orders.supervise` en la sede X?» con la regla de `computeForUserWithin(manager, tenant, user, siteId)` y la fecha `bogotaCivilDate`. Organización solo aporta el hecho de la sede.
  - Organización deja de importar `User`, `UserAccessProfile`, `AccessProfile` y `AccessProfilePermission`.
  - La paridad contra PostgreSQL cubre estos casos:
    - perfil de empresa, de la misma sede y de otra sede;
    - asignación vencida o futura;
    - perfil inactivo o borrado;
    - usuario `INACTIVE`;
    - categoría externa;
    - ADMIN con y sin «Administrador general».
  - Si el caso de ADMIN sin plantilla diverge (hoy devuelve `false`), se aplica el Stop.

**Backlog (no bloquea; va al INFORME):**
- el nombre de un proveedor persona natural sale con `inventory.stock.read`, sin finalidad (`replenishment.service.ts:249`, `serialized-asset.service.ts:741`, `inventory-item.service.ts:500`);
- `purchasing/suppliers/lookup` busca por documento con `purchasing.read`;
- falta decidir si `DELETE sites/:id` e `isActive` con alcance de sede son de empresa;
- tras la 231, la caché deja hasta 60 s de `sites.read` (ADR-120 D8);
- falta una clave de aprobación de bajas separada de `stock.adjust` (`InventoryClient.tsx:256`);
- `replaceAssignments` no valida que cada usuario sea interno y esté activo;
- en modo degradado, el menú sin `allowedRoles` se ve para todas las categorías, aunque la página y el API siguen cerrados.

## Restricciones

- Solo pnpm.
- Pruebas en serie, con `--maxWorkers=1`.
- Integración solo con `DB_NAME=iwana_it_g7_ola3`, nunca con `test`: otras olas la migran a la vez.
- Sin `any` ni PII.
- Sin acceso a tablas de otro módulo.
- **Archivos compartidos entre olas** (foto, catálogo, constante, `runner.ts`, plan e INFORME): tocar solo las entradas de esta ola.
- Migración tenant 231. Si al integrar está tomada, se renumera.
- No retirar techos fuera de las 137 rutas.
- Sin push, merge ni despliegue: los ordena el usuario.

## Stop

Se detiene y escala a AI-EM-ARCH en cualquiera de estos casos:
- una diferencia de `allowed` en la foto;
- un techo que no cuadra con la tabla de análisis;
- `dashboard.read` con datos personales sin finalidad clara;
- D-5d que necesite cambiar resultados del predicado.

## Salida

- Gates en verde, sin bajar de B0.
- Migración 231 reversible.
- Revisiones sin hallazgos abiertos.
- Sección «Ola 3» en el plan y en el INFORME.
- H-7 cerrado en el plan.
