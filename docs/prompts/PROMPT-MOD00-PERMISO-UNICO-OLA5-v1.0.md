# PROMPT — MOD00 · Permiso como única autoridad, ola 5 (resto de CRM)

**Versión:** 1.0 · **Fecha:** 2026-12-02 · **Generado por:** AI-EM-ARCH
**Launcher:** [PROMPT-MOD00-PERMISO-UNICO-OLA5-LAUNCH-v1.0](PROMPT-MOD00-PERMISO-UNICO-OLA5-LAUNCH-v1.0.md) · **Plan:** [2026-12-01-adr120-permiso-autoridad-unica](../plans/2026-12-01-adr120-permiso-autoridad-unica.md), sección «Ola 5»

## Entradas

- **Decisión:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) D4 y D7.
- **Producto:** [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md), RF-ACC-31, RF-ACC-32 y RF-ACC-35, y los grupos de campos del suscriptor.
- **Antecedentes en el [INFORME](../informes/INFORME-MOD00-PERMISO-UNICO-v1.0.md):** la ola 0 y la ola 1. Esta ola cierra lo que la ola 1 dejó fuera: techos de contratos, expedientes y facturación dentro de CRM, y SR-14 (RF-ACC-32 en contratos y expedientes).
- **Inventario del 2026-12-02 sobre `5a93937f`:** foto congelada (`access-route-snapshot.fixture.json`) y lista de pendientes (`permission-authority.baseline.json`). Las líneas exactas se confirman contra el código.

## Alcance

ADR-120 §6 estima 93 rutas. Sobre el código:
- **76 rutas montadas** en 12 controladores: `contracts` (23), `expedientes` y `pipeline` (23), `habeas-data` (5), `quotes` (5), `attributions` (4), `responsibilities` (3), `billing-cycles` (2), `contract-permanence` (2), `contract-documents` (4, con `GET /crm/execution-orders/:executionOrderId/contract`, SR5-02), `contract-signature` (2), `signed-contract-documents` (2) y `subscriber-documents` (2).
- **72 con techo `@Roles`.** Los 4 de documentos firmados y del suscriptor ya salieron en la ola 1.
- **14 en la lista de pendientes**, sin `@Permissions`: atribución, responsabilidad, cobertura, cronología, soportes documentales, consentimientos e intentos de contacto del expediente.
- **Fuera:** 17 rutas de `contacts`, `opportunities`, `potentials`, `prospects` y `reviews`. Sus módulos no están montados en `CrmModule` (D-CONT, D-OPP). El gate no las ve y no se tocan.

## Gates de entrada

- **G-1, ola 1 en G6:** cerrado (`c65764c1`, con `d7b86f78` y `e8844e5c`).
- **G-2, revisión de seguridad:** cerrado, con GO condicionado de `sec-eng` el 2026-12-02 y SR5-01 a SR5-11 incorporadas (la numeración termina en SR5-11).
- **G-3, base de integración propia:** `iwana_it_g7_ola5`, creada con `CREATE DATABASE iwana_it_g7_ola5 TEMPLATE test` y `scripts/db/apply-least-privilege.sh` (`DB_NAME=iwana_it_g7_ola5 DB_APP_DDL=on`). Con otro prefijo las suites de tasks, privacy y PQR se saltan (aviso de la ola 4). Toda suite de integración de esta ola corre con `DB_NAME=iwana_it_g7_ola5` y `--maxWorkers=1`.

## Claves congeladas (v1.0 de la ola 5)

Una clave por techo actual. Equivalencia: las plantillas de cada categoría (sin la plataforma) son exactamente las que hoy pasan el techo, que es la columna `allowed` de la foto. Unir dos claves con los mismos roles o dividir más solo con `[BLOQUEO]` y aprobación de AI-EM-ARCH. Las que exponen datos personales llevan `personalData` y una finalidad de producto, como en la ola 0.

| Clave | Rutas | Plantillas (además de ADMIN) | Datos personales |
| --- | --- | --- | --- |
| `crm.expedientes.list` | GET `/crm/expedientes` y búsqueda del portal de oportunidades | NOC, SUPPORT, SALES, AUDITOR | Sí |
| `crm.expedientes.read` (significado nuevo: ficha) | GET `:id`, `:id/bootstrap`, `/crm/pipeline/summary`, y la actividad: `timeline`, `consents` y `contact-attempts` (SR5-01) | SUPPORT, SALES, AUDITOR | Sí |
| `crm.expedientes.manage` (significado nuevo) | POST alta; secciones; contact-attempts POST; soportes: subir, estado y borrar; `installation-operational-refs` | SUPPORT, SALES | Sí |
| `crm.expedientes.transition` | PATCH `:id/status`, POST `:id/reactivate` | SALES | No |
| `crm.expedientes.consents.manage` | POST `:id/consents` | SALES | Sí |
| `crm.expedientes.consents.revoke` | PATCH `:id/consents/:consentId/revoke` | ninguna | Sí |
| `crm.expedientes.supports.read` | GET soportes y su archivo. Separada de `read` por los escaneos de identidad (P5-3) | SUPPORT, SALES, AUDITOR (SR5-01) | Sí |
| `crm.expedientes.coverage.read` | GET `coverage-checks` | SALES (SR5-01) | Sí (dirección) |
| `crm.expedientes.coverage.check` | POST `coverage-checks` | SALES, TECHNICIAN | Sí (dirección) |
| `crm.expedientes.responsibility.read` | GET `responsibility` e historial | SUPPORT, SALES, TECHNICIAN | No |
| `crm.expedientes.responsibility.manage` | PATCH `responsibility` | SUPPORT, SALES, TECHNICIAN | No |
| `crm.expedientes.attribution.read` | GET `attribution` e historial | SUPPORT, SALES | No |
| `crm.expedientes.attribution.manage` | POST y DELETE `attribution` | ninguna | No |
| `crm.expedientes.retry_conversion` (existe) | POST `:id/retry-conversion` | ninguna | Sí (ya la tiene) |
| `crm.contracts.read` | GET contratos (listado, por suscriptor, `:id`), URL firmada de la evidencia de estrato, GET permanencia y búsqueda del portal de contratos | SUPPORT, SALES, AUDITOR | Sí |
| `crm.contracts.manage` | POST alta (3 rutas), PATCH `:id` y `service-point`, DELETE `:id`, evidencia de estrato (subir y borrar), `activate`, `plan-change` y PUT permanencia | SUPPORT, SALES | Sí |
| `crm.contracts.override` | `activate-manual` y `archive` | ninguna | No |
| `crm.contracts.sign` | generación del documento (POST, `latest` y vista), POST `signature` y `GET /crm/execution-orders/:executionOrderId/contract` (SR5-02) | TECHNICIAN | Sí |
| `crm.subscribers.status.manage` (ola 1) | suspender, reactivar, terminar y vista previa | SUPPORT | — |
| `crm.billing_cycles.read` (ola 1) | ciclos y `cutoff-agenda` | NOC, SUPPORT, SALES, ACCOUNTANT, AUDITOR | Sí (ya la tiene) |
| `crm.quotes.read` | GET `/quotes` y `:id` | SUPPORT, SALES, AUDITOR | Sí |
| `crm.quotes.manage` | POST y PATCH | SUPPORT, SALES | Sí |
| `crm.quotes.accept` | POST `:id/accept` | SALES | No |
| — (sin clave nueva, SR5-09) | las 5 rutas de `habeas-data`, retiradas con 410 `PRIVACY_ROUTE_RETIRED`: GET con `crm.expedientes.read`, POST y PATCH con `crm.expedientes.manage` | — | — |

**Notas sobre las claves:**
- `crm.expedientes.read` y `crm.expedientes.manage` antiguos se traducen en la migración 233 y conservan el nombre con su significado nuevo, como `crm.subscribers.read` en la ola 1. Los consumidores de fuera del módulo que hoy piden `crm.expedientes.read` (enlace de tickets, `assurance-ticket-links.ts`) siguen con esa clave: no se tocan, porque la ola 4 edita esos archivos.
- `crm.contracts.sign` sale de `operations.execution_orders.execute`, que también tiene CONTRACTOR. Hoy el techo `ADMIN, SUPPORT, TECHNICIAN` lo excluye, y SUPPORT no tiene `execute`. El servicio sigue exigiendo OT asignada en ejecución o `supervise`.
- `PARTNER` figura en `@Roles` de atribución y responsabilidad y hoy pasa esas 5 rutas. La foto no modela a PARTNER y ninguna plantilla externa recibe claves (ADR-120 D2): pierde el acceso (SR5-10, P5-5).
- `CONTRACTOR` no recibe ninguna clave de esta ola en su plantilla (P-1).

## Decisiones de diseño de la ola

- **D-1 · Traducción (migración tenant 233).** Sigue SR-01 de la ola 1: por cada perfil con una clave antigua, las claves nuevas son las que el techo admite para la categoría de cada usuario asignado; si difieren, la intersección, y se reporta. Sin asignados, `base_role_constraint`; si es nulo, ninguna. ADMIN no cuenta.
  - `crm.expedientes.read` → NOC: `list`. SUPPORT, SALES, AUDITOR: `list`, `read`, `supports.read`, `contracts.read`, `quotes.read`; SALES además `coverage.read`.
  - `crm.expedientes.manage` → SUPPORT: `manage`, `contracts.manage`, `quotes.manage`. SALES: lo mismo, más `transition`, `consents.manage` y `quotes.accept`.
  - `operations.execution_orders.execute` → TECHNICIAN y SUPPORT: añade `crm.contracts.sign`, sin quitar `execute`. CONTRACTOR no.
  - SR5-03: la 233 **quita** la clave antigua, con respaldo, a toda categoría que no esté en el techo nuevo de su nombre. NOC queda solo con `list`, también en la matriz V2.
  - Las 14 rutas de pendientes no tenían clave: sus claves nuevas solo entran por plantilla.
  - D7.4 por usuario (SR2-05, ya en main): como la 231 y la 232, la 233 inserta en `access_permission_suspensions` (230) cada (usuario, clave nueva) que su categoría no admite, y su `down` las borra por clave.
  - Respaldo fila a fila (`access_crm_keys_backup_233`) y `down` simétrico con `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN`, como la 228. La 233 vacía la caché de permisos del tenant (ADR-120 D8).
- **D-2 · D7.4.** Script `pnpm db:adr120:ola5-pending`, con el patrón de `ola1-pending`: por tenant, las claves de la ola que ganarían efecto en perfiles propios, y los usuarios de una categoría del techo sin su plantilla estándar (H-3), que hoy entran en las 14 rutas de pendientes por rol y las perderían. Solo cuenta; no concede.
- **D-3 · Datos personales en contratos y expedientes (RF-ACC-32, SR-14).** SR5-04 y SR5-07 mandan sobre este punto. Lo que estas respuestas incrustan del suscriptor o del solicitante se proyecta con los grupos de la ola 1 (documento, contacto, dirección, datos complementarios y tributarios), leídos de `request.effectivePermissions`.
  - Superficies: ficha y listado de contrato, ficha, `bootstrap`, listado y subrecursos del expediente, respuestas de escritura, cotización, búsqueda del portal de contratos y de oportunidades. `GET /crm/execution-orders/:executionOrderId/contract` queda fuera de forma expresa: muestra la cédula para verificar la firma y ya se audita (SR5-02).
  - Grupo por superficie: el listado usa la clave `.list` de cada grupo y la ficha la `.read`. El alcance «asignados» de la ola 1 no se aplica aquí.
  - Equivalencia: la foto se amplía con los campos por categoría de estas superficies (B1). Tras D-3, la foto no cambia. Si una plantilla pierde o gana un campo, `[BLOQUEO]`: no se admite sin AI-EM-ARCH.
  - Prueba de cierre: ningún campo personal de las respuestas del módulo queda sin grupo, con el patrón de SR-08.
- **D-4 · Lecturas repetidas de permisos (H-4).** Se retiran en `expedientes.controller.ts` (`resolveBlockedReadAccess`, `assertSubresourceReadAccess`), `contracts.controller.ts` (`resolveBlockedReadAccess`), `billing-cycles.controller.ts` y `contract-document-generation.service.ts` (`assertAssignedOrSupervisor`). Se usa `request.effectivePermissions`. Si una ruta es de sede, se mantiene la lectura sin sede, documentada en una línea.
- **D-4 bis · Consumidores de fuera.** El enlace de tickets (`tickets.service.ts:123` y `assurance-ticket-links.ts:37`) acepta `crm.expedientes.list` o `read` (SR5-03). Son dos líneas en archivos de la ola 4: la ola 5 las edita y se le avisa a la ola 4 para un merge trivial.
- **D-5 · Búsqueda del portal.** Los proveedores de contratos y oportunidades declaran `crm.contracts.read` y `crm.expedientes.list`. Salen `contract` y `opportunity` de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP`, en `@iwana/shared` y en el API. Las demás entradas no se tocan.
- **D-6 · Portal.**
  - Puertas: la de Oportunidades pasa a `crm.expedientes.list`; la ficha, a `crm.expedientes.read`.
  - Botones y secciones del expediente, contratos, cotizaciones y habeas data, por la clave de su ruta.
  - Se retiran los espejos de techo: `canRetryConversion` (`expedientes/[id]/page.tsx:301-305`) y `canManageAttribution` (`:1033`).
  - En la ficha del suscriptor: `SubscriberDetailClient`, `SubscribersListClient` y `SubscriberDocumentsPanel` pasan de `crm.expedientes.read/manage` a la clave de la ruta que llaman.
  - Grupos de datos personales: «Restringido por tu rol» donde D-3 oculte un grupo, como en la ola 1.
- **D-7 · E2E.** La semilla y el helper que espeja las plantillas pasan a las claves nuevas; la prueba de paridad del API (`e2e-crm-subscriber-permissions.parity.spec.ts`) sigue en verde.

## Decisiones del CTO que esta ola no toma

No bloquean la ola: rige la equivalencia hasta que se decidan.

| # | Decisión | Recomendación |
| --- | --- | --- |
| P5-1 | SEC-05 de la ola 1: `alias`, municipio y últimos 4 dígitos en la búsqueda global con la clave de la superficie. El INFORME la deja «en la ola 5» | Mantener la equivalencia y decidirla con la ola 7 (búsqueda), que es dueña de `PortalSearchService` |
| P5-2 | Retirada por SR5-01: TECHNICIAN no tiene hoy ese acceso | — |
| P5-3 | Soportes de identidad del expediente con `crm.subscribers.document.read` (SR5-07). AUDITOR los perdería | Decidir antes de producción; en esta ola, equivalencia |
| P5-4 | Búsqueda por documento exacto en `GET /crm/expedientes?documentNumber=` y en el proveedor de oportunidades, fuera de RF-ACC-33 (SR5-08) | Llevarla a `lookup` con la ola 7, que es dueña de la búsqueda |
| P5-5 | PARTNER pierde atribución y responsabilidad (SR5-10): ADR-120 D2 solo asigna perfiles a usuarios internos | **Decidido por el usuario (2026-12-03):** admitir la pérdida; si un aliado la necesita, ADR aparte para perfiles de categorías externas sin datos personales. Se registra en el plan y en el INFORME |

## Diferencias admitidas

Fuera de estas, cualquier diferencia de la foto es `[BLOQUEO]`:
1. **Suspensiones por D7.4,** que no cambian la foto: modela plantillas, no perfiles propios.
2. **Ampliación de la foto** con las superficies de D-3 y los modos de búsqueda de SR5-08, sin cambio de acceso.
3. **Corrección de la foto (SR5-01),** sin cambio de acceso: modela la comprobación de `crm.expedientes.read` dentro del controlador; TECHNICIAN y ACCOUNTANT dejan de figurar como permitidos en 6 rutas en las que hoy reciben 403.
4. **SR5-09:** SALES recibe 410 en vez de 403 en `PATCH /habeas-data/arco/:requestId`, ruta retirada.
5. **SR5-10:** PARTNER pierde las 5 rutas de atribución y responsabilidad (P5-5).
6. **D-3 y SR5-07 (decidido por el usuario, 2026-12-03, opción B):** NOC, SALES y AUDITOR pierden los campos del titular que D-3 y SR5-07 proyectan por grupos y que sus plantillas no cubren. Ni un campo más ni otra categoría. Sigue prohibido añadir claves de grupo a las plantillas. La lista por categoría y superficie la fija B1 y se copia aquí, al plan y al INFORME, con una prueba por categoría y superficie que demuestra la ausencia del campo y que ADMIN, con los grupos, lo sigue viendo. El INFORME anota como deuda qué claves de grupo recuperarían cada campo. `sec-eng` revisa D-3 expresamente en B8.
   - **Ampliación (SEC5-02, decidida por el usuario, 2026-12-03, opción A):** en la ficha `GET /crm/expedientes/:id`, `consents[].ipAddress` sale solo con `crm.expedientes.consents.revoke` o con token de plataforma. SUPPORT, SALES y AUDITOR pierden ese campo, igual que ya ocurría en el subrecurso `:id/consents`. Prueba de ausencia por categoría y de presencia con `consents.revoke`.

## Bloques

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base: suites completas de shared, db, api y portal, y todas las de integración PostgreSQL de api y db contra `iwana_it_g7_ola5` | `gate-verifier` | G-1 a G-3 | Conteo anotado |
| B1 | Claves en catálogo, `@iwana/shared` y constante; migración 233; foto ampliada con campos de D-3; script D-2 | `sr-backend` | B0 | Foto sin diferencias; 233 con `up`/`down` probados |
| B2 | Proyección D-3, H-4 (D-4) y proveedores de búsqueda (D-5) | `sr-backend` | B1 | Foto sin diferencias; prueba de cierre en verde |
| B3 | `@Permissions` en las 14 pendientes; retiro de los 72 `@Roles`; OpenAPI; inversión de pruebas | `sr-backend` | B2 | Foto sin diferencias; lista de pendientes baja en 14 |
| B4 | Portal D-6 y E2E D-7 | `fe-platform` | B1 (claves) | Pruebas del portal en verde |
| B5 a B8 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer` y `sec-eng` | revisores | B3, B4 | Sin hallazgos abiertos |
| B9 | Gates, incluidas todas las suites de integración contra `iwana_it_g7_ola5` | `gate-verifier` | B5 a B8 | En verde |

| Bloque | Subagente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué |
| --- | --- | --- | --- | --- |
| B0, B9 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Implementación: solo ejecuta gates |
| B1 | `sr-backend` (Opus high: traducción de claves en todos los perfiles y foto ampliada) | `iwana-tenant-migration`, `auth-implementation-patterns`, `testing-patterns` | `postgresql` (consulta de traducción y de D-2) | `openapi-spec-generation`: B1 no cambia respuestas |
| B2 | `sr-backend` (Opus high: datos personales en respuestas anidadas) | `backend-security-coder`, `nestjs-expert`, `testing-patterns` | `typescript-expert` (proyección tipada) | `iwana-tenant-migration`: sin migración |
| B3 | `sr-backend` (Sonnet high: retiro contra la foto) | `nestjs-expert`, `openapi-spec-generation`, `testing-patterns` | `test-driven-development` (inversión de pruebas de techo) | `iwana-tenant-migration`: sin migración |
| B4 | `fe-platform` (Sonnet high) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | `frontend-security-coder` (render de datos personales); `e2e-testing-patterns` (D-7) | `core-components`: sin primitive nueva |
| B5, B7 | `test-change-reviewer`, `contract-drift-reviewer` (Sonnet high) | — (solo lectura) | — | Implementación: no corrigen |
| B6, B8 | `boundary-reviewer`, `sec-eng` (Opus high) | `security-auditor` (solo `sec-eng`) | — | Implementación: no corrigen |

Restricciones de ejecución: B1 a B3 son secuenciales y los ejecuta el mismo agente. B4 empieza cuando B1 publica las claves y no toca `apps/api`. B5 a B8 corren en paralelo.

## Pruebas obligatorias

| Caso | Bloque |
| --- | --- |
| 233: traducción en plantillas, perfiles de sistema y un perfil propio por categoría, y retiro de la clave antigua donde el techo no la admite (SR5-03); `down` restaura | B1 |
| Foto sin diferencias tras la 233, con los campos de D-3 | B1 |
| Un rol de empresa con `contracts.read` sin `contact.read`: la ficha del contrato no muestra el contacto del titular | B2 |
| AUDITOR no ve el documento completo del solicitante en el expediente si no tiene `document.read` | B2 |
| Prueba de cierre: ningún campo personal de contratos, expedientes y cotizaciones sin grupo | B2 |
| CONTRACTOR con `execute` no firma contratos ni lee `execution-orders/:id/contract`; TECHNICIAN con `sign` y OT asignada sí | B3 |
| TECHNICIAN y ACCOUNTANT: 403 en las 6 rutas de SR5-01, antes y después | B0, B3 |
| Las pruebas de SR5-03, SR5-06, SR5-07, SR5-09 y SR5-10 | B1 a B3 |
| NOC: lista expedientes y no abre la ficha; con un rol de empresa con `read`, la abre | B3 |
| Cada clave de escritura: cada categoría solo escribe lo que hoy puede (tabla rol × ruta, como `subscriber-write-routes.arch.spec.ts`) | B3 |
| Las 14 rutas salen de pendientes y la regla del gate lo exige | B3 |
| Portal: puertas, botones y búsqueda por permiso; sin `user.role` en `crm/expedientes` | B4 |
| Integración PostgreSQL de contratos, expedientes, cotizaciones y habeas data, y todas las de db | B0, B9 |

## Revisión (sec-eng, 2026-12-02: GO condicionado)

Estas condiciones mandan sobre D-1 a D-7. Las incorporadas en la tabla de claves y en D-1 a D-4 no se repiten.

- **SR5-01 · Crítica · Techo dentro del controlador.** `assertSubresourceReadAccess` (`expedientes.controller.ts:809-824`) exige hoy `crm.expedientes.read`: TECHNICIAN y ACCOUNTANT reciben 403 en `timeline`, soportes, su archivo, `contact-attempts`, `consents` y GET `coverage-checks`. B1 corrige la foto para modelar esa comprobación (diferencia admitida 3, sin cambio de acceso). Plantillas según la tabla. P5-2 se retira. Pruebas: B0 registra el 403; tras B3, una prueba HTTP por ruta lo confirma.
- **SR5-02 · Alta.** `GET /crm/execution-orders/:executionOrderId/contract` entra con `crm.contracts.sign`. Prueba: CONTRACTOR con `execute` → 403; TECHNICIAN con `sign` y OT asignada → 200. Conteos: 76 rutas, 72 techos.
- **SR5-03 · Alta.** Prueba: la 233 con un perfil propio por categoría (NOC, TECHNICIAN, ACCOUNTANT, HR, CONTRACTOR y AUDITOR con `manage`) termina sin la clave antigua cuando el techo no la admite; el `down` la restaura. Nunca se resuelve el enlace de tickets dejando `read` a NOC.
- **SR5-04 · Alta · Equivalencia de D-3.**
  - B1 deriva de la foto, por superficie, qué clave de grupo conserva la equivalencia, y lo fija antes de B2. Hoy el listado de contratos da dirección, `fiscalName`, `fiscalAddress` e `installationNotes` a SALES y AUDITOR sin `address.list`; el de expedientes da la entidad casi completa a NOC.
  - Prohibido añadir claves de grupo a las plantillas para cuadrar la foto. Una reducción solo entra como diferencia aprobada por AI-EM-ARCH.
  - Se clasifican los campos del solicitante: `birthDate`, `gender`, `emailSecondary`, `siteContactName`, `accessReferences`, `documentSupports`, `primaryContactName`, `fiscalAddress`, `rutReference`, `specialAccessNotes`, notas de intentos de contacto, dirección y coordenadas de coberturas, `stratumEvidenceMediaId`.
  - Sin permisos en el request, la proyección mínima (SR-09). El recorrido llega a cualquier profundidad (hoy el interceptor mira solo el primer nivel, `document-fields-access.interceptor.ts:76-87`).
  - Prueba de cierre de SR-08 sobre contratos, expedientes (subrecursos y escrituras) y cotizaciones; las cotizaciones no incrustan datos del suscriptor y la prueba lo afirma.
- **SR5-05 · Alta · Despliegue.** El despliegue de la ola 5 queda condicionado a que `cross-category-count` y `ola5-pending` den 0 en cada tenant. SR2-05 ya está en main: la 233 suspende por usuario (D-1), así que `cross-category-count` debe dar 0 tras migrar; `ola5-pending` se reporta por tenant. Paso de despliegue en el INFORME.
- **SR5-06 · Media · D-4.** Solo cambia de dónde salen los permisos: se conservan el 403 `PRIVACY_DATA_BLOCKED` y su auditoría (`expedientes.controller.ts:813-847`). Sin `request.effectivePermissions`, `supervise`, `canSeeBlocked` y `canReadDocument` valen falso. En las 14 rutas pendientes el cambio va en B3, con su `@Permissions`. Pruebas: plataforma en `view` y `signature` → 403; técnico con OT cerrada → 403; titular bloqueado sin `privacy.read` → 403 en el timeline.
- **SR5-07 · Media · Archivos.** La URL firmada de la evidencia de estrato y el soporte `utility_bill` exigen además `crm.subscribers.address.read` (no quita nada a ninguna plantilla; prueba: `contracts.read` sin `address.read` → 403). `stratumEvidenceMediaId` no sale en las respuestas si el portal no lo usa; si lo usa, riesgo para la ola 7 (`media.controller.ts:118`).
- **SR5-08 · Media.** La foto registra los modos de búsqueda de contratos y de oportunidades por categoría. P5-4 para el CTO.
- **SR5-09 · Media · Habeas data.** Sin claves nuevas: las rutas son lápidas 410. Decisión de AI-EM-ARCH: se conservan con las claves que ya declaran (`crm.expedientes.read`/`manage`); SALES pasa de 403 a 410 en el PATCH (diferencia admitida 4). Prueba: cada escritura de consentimiento con su clave nueva sigue registrando su auditoría. Que solo ADMIN revoque y el texto de las finalidades *requieren verificación con fuente oficial* (P-4).
- **SR5-10 · Baja.** PARTNER recibe 403 en las 5 rutas (diferencia admitida 5, P5-5 decidido). Prueba por ruta.
- **SR5-11 · Baja.** `ipAddress` de los consentimientos (`expedientes.controller.ts:699`) se decide por rol: pasa a la clave cuyos roles coincidan con los de esa comprobación, o `[BLOQUEO]` si ninguna cuadra.

## Archivos compartidos con otras olas

La foto, el catálogo (enum de `@iwana/shared` y constantes), `runner.ts`, `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP`, la lista de pendientes, el plan y el INFORME: solo las entradas de CRM, para que la integración sea un merge limpio. Si al integrar el 233 está tomado, se renumera.

## Restricciones

- Solo pnpm. Pruebas en serie con `--maxWorkers=1` o `2`.
- Sin `any` ni PII en logs ni fixtures.
- Sin acceso a tablas de otro módulo.
- No retirar techos fuera del alcance.
- Sin push, merge ni despliegue: los ordena el usuario.

## Stop

Se detiene y escala a AI-EM-ARCH en cualquiera de estos casos:
- una diferencia de la foto fuera de las admitidas;
- un techo que no cuadra con ninguna clave congelada;
- D-3 obliga a quitar o dar un campo a una plantilla (SR5-04);
- un umbral o texto que requiera cita normativa.

## Salida

- Gates en verde, sin bajar de la línea base.
- Migración 233 reversible.
- Revisiones sin hallazgos abiertos.
- Sección de la ola 5 en el plan y en el INFORME, con SR-14 cerrado para contratos y expedientes.
