# PROMPT — MOD00 · Permiso como única autoridad, ola 6 (comercial e impuestos)

**Versión:** 1.0 · **Fecha:** 2026-12-02 · **Generado por:** AI-EM-ARCH
**Launcher:** [PROMPT-MOD00-PERMISO-UNICO-OLA6-LAUNCH-v1.0](PROMPT-MOD00-PERMISO-UNICO-OLA6-LAUNCH-v1.0.md) · **Plan:** [2026-12-01-adr120-permiso-autoridad-unica](../plans/2026-12-01-adr120-permiso-autoridad-unica.md)

> **Nota de plan.** Las olas 2 a 8 corren en paralelo y todas editan el plan. La sección «Ola 6» se copia al plan al cerrar la ola (B9). Mientras tanto, este encargo lleva los bloques y la matriz.

## Entradas

- **Decisión:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) D1, D4 y D7.
- **Producto:** [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md).
- **Modelos:** ola 1 (migración 228, `CRM_SUBSCRIBERS_228_PROFILE_RULES`, `db:adr120:ola1-pending`) y ola 2 (encargo `-OLA2-v1.0`).
- **Base:** rebase sobre `main` `69afca36`, con las olas 2 a 5 integradas: suspensión por usuario `access_permission_suspensions` (230) y `SUSPENSION_CEILINGS`, y el vaciado de la caché al arrancar el API. El modelo directo es la 233.
- **Inventario del 2026-12-02 sobre `5a93937f`, sin cambios en el API de la ola tras el rebase**, sacado de la foto `access-route-snapshot.fixture.json` y de `commercial/utils/commercial-roles.ts` y `taxation/utils/taxation-roles.ts`: **52 rutas**.
  - Comercial: 40. Son 33 con `@Permissions` en 6 controladores, más 7 del alias `commercial/tax-*`, que vive en `taxation/commercial-tax-alias.controller.ts` y no declara permiso.
  - Impuestos: 12, en `taxation.controller.ts` y `tax-rules.controller.ts`, sin `@Permissions`. Están en la lista de pendientes del gate, igual que las 7 del alias.
- **Requisito del plan (roles de las rutas de commercial): verificado.** Los techos de la foto coinciden con las constantes `COMMERCIAL_*_ROLES` más `AUDITOR`, que se añade en el controlador. Hoy `commercial.catalog.read` lo tienen NOC, SUPPORT, SALES, ACCOUNTANT y AUDITOR, y `commercial.catalog.manage` lo tiene ACCOUNTANT, además de ADMIN. Hay 4 techos de lectura y 2 de escritura distintos bajo esas 2 claves. Sin dividirlas, retirar el techo daría acceso a 7 pares rol × grupo de rutas: NOC a combos, promociones, precios y compatibilidad; SUPPORT a precios; ACCOUNTANT a compatibilidad, y ACCOUNTANT a la escritura de catálogo, combos y compatibilidad.
- **Decisiones por rol dentro de servicios (D7.3):** ninguna en `commercial` ni en `taxation`. `grep UserRole` solo encuentra los dos archivos de constantes de techo.

## Gates de entrada

- **G-1:** ola 1 en G6. Cerrado: `c65764c1`, con migración 228 y foto ampliada.
- **G-2:** revisión de seguridad del encargo. Cerrado: GO condicionado de `sec-eng` el 2026-12-02, con SR6-01 a SR6-03 incorporadas en «Revisión».

## Claves congeladas (v1.0 de la ola 6)

Hay una clave por techo actual. Los nombres son el contrato. Unir o dividir más solo se hace con `[BLOQUEO]` y la aprobación de AI-EM-ARCH. Ninguna clave expone datos personales (`personalData: false`, sin finalidad); B1 lo confirma contra las respuestas.

| Clave | Rutas (handlers) | Plantillas que la reciben, además de ADMIN |
| --- | --- | --- |
| `commercial.catalog.read` (existe, mismo significado) | GET `catalog`, `catalog/:id`, `catalog/:id/permanence-offer`, `dashboard/summary`, `plans/search`, `additional-products/search`, `additional-services/search` (7) | NOC, SUPPORT, SALES, ACCOUNTANT, AUDITOR |
| `commercial.offers.read` | GET `bundles`, `bundles/:id`, `promotions`, `promotions/:id` (4) | SUPPORT, SALES, ACCOUNTANT, AUDITOR |
| `commercial.prices.read` | GET `catalog/:id/price`, `catalog/:id/prices`, `bundles/:id/price` (3) | SALES, ACCOUNTANT, AUDITOR |
| `commercial.compatibility.read` | GET `compatibility-rules`, POST `compatibility/validate` (2) | SUPPORT, SALES, AUDITOR |
| `commercial.catalog.manage` (existe; **significado nuevo**: estructura del catálogo) | POST `catalog`, `catalog/plans`, `catalog/products`, `catalog/services`; PATCH y DELETE `catalog/:id`; PUT `catalog/:id/permanence-offer`; POST, PATCH y DELETE de `bundles` y de `compatibility-rules` (13) | ninguna (solo ADMIN) |
| `commercial.pricing.manage` | POST `catalog/:id/prices`; POST, PATCH y DELETE de `promotions` (4) | ACCOUNTANT |
| `taxation.read` | GET `definitions`, `definitions/:id`, `tax-rules` y `tax-rule-applications`, en `taxation/*` y en el alias `commercial/*` (6) | ACCOUNTANT |
| `taxation.manage` | POST y PATCH `definitions`; POST `tax-rules`; POST, PATCH y DELETE `tax-rule-applications`, en las dos rutas (10) | ACCOUNTANT |
| `taxation.definitions.delete` | DELETE `taxation/definitions/:id` (1) | ninguna (solo ADMIN) |
| `taxation.simulate` | POST `tax/simulate`, en las dos rutas (2) | SALES, ACCOUNTANT |

**Notas sobre las claves:**
- `commercial.catalog.manage` conserva el nombre y pasa a «estructura del catálogo», como hizo la ola 1 con `crm.subscribers.read`. Sale de la plantilla de ACCOUNTANT, que recibe `commercial.pricing.manage`. La traducción lo tiene en cuenta.
- **Plataforma:** todas las rutas admiten hoy `SYSTEM_ADMIN` y ninguna `IWANA_SUPPORT`. Se conserva con `@TenantAudience(PlatformRole.SYSTEM_ADMIN)`. La foto sigue mostrando `SYSTEM_ADMIN` en `allowed` y no muestra `IWANA_SUPPORT`.
- Las claves `taxation.*` son de producto `ASSIGNABLE`. Ninguna es `ADMIN_ONLY`: `definitions.delete` queda solo en ADMIN por plantilla, y el administrador la puede delegar.
- Ningún perfil propio puede tener hoy `taxation.*`, porque las claves no existen. Pero una plantilla asignada a un usuario de otra categoría sí haría ganar acceso; ver SR6-01.

## Diferencias admitidas

1. **API: ninguna en `allowed`.** La foto solo cambia en metadatos: el campo `permissions` con las claves nuevas, `roles` y `guards` por el retiro del techo y el guard de audiencia. Cualquier cambio en `allowed` de una ruta de la ola detiene el bloque.
2. **Gate de autoridad:** salen de `pending` los 19 handlers de impuestos y del alias. El trinquete baja y no sube.
3. **Portal (UI-1):** las acciones que hoy decide el rol pasan a decidirlas las claves:
   - `CommercialClient.tsx:106`, `canEdit === 'ADMIN'`;
   - `RulesSettingsClient.tsx:50`, `:58` y `:59`.

   Por eso ACCOUNTANT ve ahora la edición de precios y promociones, que el API ya le permitía y la UI le ocultaba. Por el «cualquiera de» de `RulesSettingsClient.tsx:50`, SUPPORT y AUDITOR ven ahora la página Reglas, en la pestaña de compatibilidad, que el API ya les permite. No cambia lo que el API concede.
4. **Suspensiones D7.4 (D-2).** Quien recibe una clave de la ola por cualquier perfil activo, y cuya categoría no está en el techo de hoy, queda suspendido en esa clave hasta que el administrador lo confirme. Así ningún usuario gana acceso al retirar el techo.

## Decisiones de diseño de la ola

- **D-1 · Traducción (migración 234), patrón de la 233.** En los perfiles que no son plantilla, cada clave antigua se traduce a las nuevas cuya regla comparte alguna categoría con el perfil (unión). Después, la suspensión por usuario recorta a cada asignado (D-2). Las categorías son las de los asignados que no son ADMIN; sin asignados, `base_role_constraint`; si es nula o ADMIN, ninguna. `commercial.catalog.manage`, que cambia de significado, se quita del perfil si ninguna de sus categorías está en su regla, y su regla está vacía.

  | Clave nueva | Origen | Categorías que la reciben |
  | --- | --- | --- |
  | `commercial.catalog.read` | `catalog.read` | NOC, SUPPORT, SALES, ACCOUNTANT, AUDITOR |
  | `commercial.offers.read` | `catalog.read` | SUPPORT, SALES, ACCOUNTANT, AUDITOR |
  | `commercial.prices.read` | `catalog.read` | SALES, ACCOUNTANT, AUDITOR |
  | `commercial.compatibility.read` | `catalog.read` | SUPPORT, SALES, AUDITOR |
  | `commercial.catalog.manage` | `catalog.manage` | ninguna |
  | `commercial.pricing.manage` | `catalog.manage` | ACCOUNTANT |

  - `access_commercial_keys_backup_234` guarda fila a fila lo que `up` quita y lo que añade. El `down` borra las claves nuevas, restaura las quitadas y borra sus suspensiones. Exige `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN` si un administrador escribió una clave nueva después de la 234, como la 233.
  - La 234 también ajusta las plantillas con listas `ADDED` y `REMOVED`, en el mismo commit que la constante. No toca la caché: la vacía el API al arrancar (`effective-permissions.service.ts`, `onApplicationBootstrap`), con el TTL de 60 s como tope.
  - Catálogo de la 234: las 8 claves nuevas, con módulo, acción, descripción y disponibilidad, más la descripción nueva de `commercial.catalog.manage`.
- **D-2 · Suspensión por usuario (D7.4, SR2-05, SEC5-01).**
  - `OLA6_234_CEILINGS` en la 234, espejado en `SUSPENSION_CEILINGS`, lleva las 10 claves con su techo de hoy sin ADMIN (tabla de claves). Incluye las dos que ya existían: `commercial.catalog.read` (NOC, SUPPORT, SALES, ACCOUNTANT, AUDITOR) y `commercial.catalog.manage` (ninguna).
  - La 234 inserta en `access_permission_suspensions` cada par (usuario, clave) que el usuario recibe por un perfil activo, plantillas incluidas, cuando su categoría no está en el techo.
  - Pendientes: script hermano `scripts/db/adr120-ola6-pending-confirmation.mjs`, `pnpm db:adr120:ola6-pending`, copiado del de la ola 5.
- **D-3 · Retiro del techo.**
  - Los 52 handlers declaran su clave con `@Permissions`.
  - Los 9 controladores usan `@UseGuards(JwtAuthGuard, AudienceGuard, RolesGuard, PermissionsGuard)` y `@TenantAudience(PlatformRole.SYSTEM_ADMIN)`, con el patrón de `subscribers.controller.ts:374`.
  - Se borran `commercial/utils/commercial-roles.ts` y `taxation/utils/taxation-roles.ts`, y la excepción por *spread constants* de `access-permission-catalog.invariant.spec.ts:158`, si deja de tener uso.
- **D-4 · OpenAPI.** Los 403 documentados citan la clave en lugar del rol. No hay endpoints nuevos.
- **D-5 · Portal.**
  - El menú `Comercial` ya va por `commercial.catalog.read` (`portal-nav.ts:195`).
  - Cada pestaña y cada sección de `commercial-nav.ts` y `rules-settings-nav.ts` se muestra solo con la clave de lectura de su grupo. Así ninguna pestaña lleva a un 403.
  - Acciones:
    - estructura, combos y compatibilidad: `commercial.catalog.manage`;
    - precios y promociones: `commercial.pricing.manage`;
    - catálogo y reglas tributarias: `taxation.manage`;
    - simulador: `taxation.simulate`.
  - `readableRoles` (`RulesSettingsClient.tsx:50`) pasa a «cualquiera de» `taxation.read`, `taxation.simulate` y `commercial.compatibility.read`.
  - **Coordinación:** no se editan `TaxCatalogManager.tsx` ni `TaxApplicationRulesManager.tsx`, porque `main` los cambió en `36ec3978` (tooltips de otra sesión). Solo cambian sus llamadores, que les pasan `canEdit`.
  - El botón de borrar definición usa hoy el mismo `canEdit` que la edición, y ACCOUNTANT recibe 403. Se deja como deuda baja: separarlo con `taxation.definitions.delete` exige tocar `TaxCatalogManager.tsx`.

## Bloques

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base: suites completas de api, shared, db y portal, y **todas** las de integración PostgreSQL en la base propia `iwana_it_g7_ola6` | `gate-verifier` | G-1, G-2 | Conteo anotado |
| B1 | Claves en `@iwana/shared` y en la constante; migración 234 con traducción, respaldo, plantillas y caché; script D-2 | `sr-backend` | B0 | 234 con `up`/`down` probados; foto sin cambios en `allowed` |
| B2 | Foto: metadatos con las claves nuevas; gate de autoridad con los 19 handlers fuera de `pending` | `sr-backend` | B1 | Foto con solo las diferencias admitidas 1 y 2 |
| B3 | Retiro de `@Roles` (D-3), OpenAPI (D-4) e inversión de las pruebas que fijan techos | `sr-backend` | B2 | Foto con solo las diferencias admitidas; pruebas de los módulos en verde |
| B4 | Portal D-5 | `fe-platform` | B1 (claves en `@iwana/shared`) | Pruebas del portal en verde |
| B5 | Revisión de pruebas ajustadas | `test-change-reviewer` | B3, B4 | Sin ajuste que oculte una regresión |
| B6 | Revisión de boundaries y tenancy | `boundary-reviewer` | B3 | Sin violaciones |
| B7 | Revisión de deriva de contratos | `contract-drift-reviewer` | B3, B4 | Sin deriva |
| B8 | Revisión de seguridad | `sec-eng` | B3, B4 | GO |
| B9 | Gates de merge, incluidas todas las suites de integración en `iwana_it_g7_ola6`, y comparación con B0 | `gate-verifier` | B5 a B8 | En verde |

| Bloque | Subagente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué |
| --- | --- | --- | --- | --- |
| B0, B9 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Implementación: solo ejecuta gates |
| B1 | `sr-backend` (Opus high: traducción por categoría y respaldo reversible) | `iwana-tenant-migration`, `auth-implementation-patterns`, `testing-patterns` | `postgresql` (consulta de traducción) | `openapi-spec-generation`: B1 no cambia respuestas |
| B2, B3 | `sr-backend` (Sonnet high: retiro mecánico contra la foto) | `nestjs-expert`, `openapi-spec-generation`, `testing-patterns` | `test-driven-development` (inversión de pruebas de techo) | `iwana-tenant-migration`: sin migración propia |
| B4 | `fe-platform` (Sonnet high) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | — | `core-components`: sin primitive nueva. `iwana-identity-ui-review`: sin patrón visual nuevo |
| B5, B7 | `test-change-reviewer`, `contract-drift-reviewer` (Sonnet high) | — (solo lectura) | — | Implementación: no corrigen |
| B6, B8 | `boundary-reviewer`, `sec-eng` (Opus high) | `security-auditor` (solo `sec-eng`) | — | Implementación: no corrigen |

## Pruebas obligatorias

| Caso | Bloque |
| --- | --- |
| 234 `up`: un perfil propio con `catalog.read` asignado a NOC y SALES recibe las 4 lecturas, y el NOC queda suspendido en `offers`, `prices` y `compatibility.read`; asignado a TECHNICIAN conserva `catalog.read` suspendida y pendiente | B1 |
| 234 `up`: un perfil propio con `catalog.manage` asignado a ACCOUNTANT queda con `pricing.manage` y sin `catalog.manage`; el `down` lo restaura igual que antes | B1 |
| 234: perfil sin asignados y con `base_role_constraint` nulo → no recibe claves nuevas y pierde `catalog.manage`, respaldada | B1 |
| Integración `*.integration.spec.ts` de la 234: la base migrada coincide con la constante en las 9 plantillas | B1 |
| Por categoría, con `categoryKeys`: cada uno de los 52 handlers deja pasar exactamente a las categorías de su techo de hoy | B3 |
| Un rol de empresa con `commercial.prices.read` asignado a NOC → 200 en `catalog/:id/price`; NOC estándar → 403 | B3 |
| `IWANA_SUPPORT` → no permitido en las 52 rutas; `SYSTEM_ADMIN` → permitido | B3 |
| Portal: ACCOUNTANT ve acciones de precios y promociones y no las de estructura; SALES ve el simulador y no la edición tributaria; NOC no ve las pestañas de combos, precios ni compatibilidad | B4 |

## Restricciones

- Solo pnpm.
- Pruebas en serie con `--maxWorkers=1`. Los E2E no se corren en local: los cubre el CI con el push final.
- Sin `any` ni PII.
- Sin acceso a tablas de otro módulo.
- No retirar techos fuera de `commercial` y `taxation`.
- **Base de integración propia:** `iwana_it_g7_ola6`, creada con `CREATE DATABASE iwana_it_g7_ola6 TEMPLATE test` y `scripts/db/apply-least-privilege.sh` (`DB_NAME=iwana_it_g7_ola6 DB_APP_DDL=on`), el procedimiento de `scripts/db/clone-integration-dbs.sh`. Toda corrida de integración usa `DB_NAME=iwana_it_g7_ola6`. `test` no se toca, salvo como plantilla.
- **Archivos compartidos con otras olas:** la foto, el catálogo, la constante, `runner.ts`, `package.json` raíz, el plan y el INFORME. Se tocan solo las entradas de esta ola.
- Migración tenant **234** (número reservado).
- Sin push ni despliegue: los ordena el usuario.

## Stop

Se detiene y escala a AI-EM-ARCH en cualquiera de estos casos:
- un cambio en `allowed` de una ruta de la ola;
- una decisión por rol en un servicio de `commercial` o `taxation` que el inventario no vio;
- una clave que deba unirse o dividirse;
- la necesidad de editar los dos gestores tributarios del portal.

## Revisión (sec-eng, 2026-12-02: GO condicionado)

Estas condiciones mandan sobre el resto del encargo.

- **SR6-01 · Ganancia por plantilla asignada a otra categoría (alta).** Desde la ola 0, cualquier perfil cuenta para cualquier categoría. Una plantilla asignada a un usuario de otra categoría le haría ganar las claves de la ola. Ejemplos: un SALES con «Acceso estándar Contable», o un usuario que no es ADMIN con «Administrador general». La 234 no toca plantillas por usuario.
  - **Decisión de AI-EM-ARCH (2026-12-03, tras el rebase):** opción (b). La suspensión por usuario de SR2-05 ya está en `main`, y D-2 añade las 10 claves.
  - Prueba: un SALES con la plantilla Contable recibe 403 en `POST /taxation/tax-rules` y en `POST /commercial/promotions`. Un NOC con la plantilla Comercial recibe 403 en `GET /commercial/catalog/:id/price`. Las dos suspensiones salen en `db:adr120:ola6-pending`.
  - El INFORME deja `pnpm db:adr120:cross-category-count` como conteo previo al corte en el estable.
- **SR6-02 · Caché (media).** Resuelta con el mecanismo de la ola 2: el API vacía `access:perms:*` al arrancar, y el despliegue migra antes de arrancar el API. El tope residual es el TTL de 60 s si Redis falla al arrancar (ADR-120 D8). Va en el INFORME.
- **SR6-03 · Descripciones (media).** Van en el catálogo de la 234 y en la constante, con los mismos textos. La integración de la 234 los compara.
  - `taxation.manage`: «cambia los impuestos que se aplican al facturar».
  - `taxation.definitions.delete`: «desactivar una definición sigue con `taxation.manage`».
  - `commercial.prices.read`: «historial de precios y precio del combo; el precio vigente se ve con `commercial.catalog.read`».
  - `commercial.catalog.read`: el resumen comercial incluye nombres de promociones y combos y conteos tributarios.
  - Si hay que reservar la configuración tributaria a un perfil profesional concreto, *requiere verificación con fuente oficial* y no se decide en esta ola.
- **Incorporadas del backlog:**
  - **B4.** El precio va dentro del alta y la edición del plan (`api-client.ts:2819-2841`, `:2878-2887`). Los campos de precio se controlan con `pricing.manage` y los de estructura con `catalog.manage`. Prueba: un ACCOUNTANT que edita un plan solo envía `POST /prices`, nunca `PATCH /catalog`.
  - **B1.** Cuenta en desarrollo, y lo deja como consulta para el estable, a los usuarios ACCOUNTANT o SALES sin su plantilla estándar activa: hoy tienen impuestos o el simulador solo por el rol y los perderían.
  - **B1.** Pruebas de la 234 con un perfil asignado a AUDITOR. El caso NOC y SALES ya está en «Pruebas obligatorias».
- **Backlog (bajo):** `createdBy` (uuid de empleado) en precios, promociones y reglas tributarias. Es un seudónimo, no PII directa.

## Salida

- Gates en verde, sin bajar de la línea base.
- Migración 234 reversible.
- Revisiones sin hallazgos abiertos.
- Sección de la ola 6 en el plan y en el INFORME.
- Un commit local en la rama de la ola.
