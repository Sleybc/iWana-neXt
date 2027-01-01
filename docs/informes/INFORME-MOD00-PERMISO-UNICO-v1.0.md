# INFORME — MOD00 · Permiso como única autoridad de acceso (ADR-120)

**Versión:** 1.0 · **Fecha:** 2026-12-01 · **Autor:** AI-EM-ARCH
**Fuentes:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) · [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md) · [Plan](../plans/2026-12-01-adr120-permiso-autoridad-unica.md) · [Encargo de la ola 0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA0-v1.0.md)

Informe vivo de la fase: una sección por ola.

## Antecedente: S-13 (fuera del plan)

| Hecho | Evidencia |
| --- | --- |
| El NIT y el documento fiscal de persona natural se enmascaran sin `crm.subscribers.document.read` en suscriptor, contratos y expedientes | `4ad431b7` |
| Rojo de CI en las pruebas de PostgreSQL y en la guarda de mocks del portal; se corrigieron los fixtures | `074728dd` |
| Desplegado en el estable | Imagen `4ad431b7`; CA-11 93/93 |
| G6.5 | CI 46750203358 y E2E 46750203417 en `074728dd`: success |

## Ola 0 — base común, sin retirar techos

**Estado:** G6, con commit local. El push lo ordena el usuario. Las migraciones con CHECK obligan a cerrar G6.5 antes de la ola 1.

### Qué entró

| Requisito | Resultado |
| --- | --- |
| RF-ACC-22/23 | Un predicado único (`isAccessProfileEffectiveForUser` y su SQL `effective-access-profile.sql.ts`) en los sitios del API y del portal. Cualquier rol de empresa activo cuenta para un usuario interno; un usuario externo no recibe roles de empresa |
| RF-ACC-24 | Disponibilidad `ADMIN_ONLY` para `access.profiles.manage`, `access.assignments.manage`, `users.manage`, `migration.import.manage` y `organization.assignments.manage`. El acceso completo de ADMIN es `ASSIGNABLE ∪ ADMIN_ONLY` |
| RF-ACC-25 | Solo un ADMIN escribe la categoría ADMIN, por cualquier ruta. Nadie cambia su propia categoría. El actor de plataforma se reconoce por `actor.type` (P-5) |
| RF-ACC-26 | Plantilla estándar al dar de alta, intercambio al cambiar de categoría, e identificación por `standard_template_role` (migración 227). La caché se invalida después del commit, con reintento |
| RF-ACC-27 | Anti escalada sobre permisos y sobre el alcance de sede (`access-escalation.service.ts`) |
| RF-ACC-28 | El bloqueo del último administrador se calcula por categoría ADMIN activa |
| RF-ACC-29/30 | Finalidad del rol de empresa y del catálogo (31 claves con dato personal). La auditoría guarda el delta de claves por usuario |
| RF-ACC-31 | Guard de audiencia *default-deny* en 68 controladores. Gate de arquitectura con lista blanca de 14 rutas, 106 pendientes y 34 excepciones H-1 |

### Decisiones tomadas durante la ola

| Decisión | Motivo |
| --- | --- |
| Pendientes: 106, no 104 | Es el conteo real. Tres rutas que se contaban como autoservicio no lo son según ADR-120 D1 |
| Contrato v1.0 → v1.1 (aditivo): `standardTemplateRole` | B5 lo necesitaba para que el reemplazo de roles no quite la plantilla sin aviso |
| Migración 227, fuera del encargo | SR-5 pide identificar la plantilla por una clave estable, no por su nombre |
| Al pasar a una categoría externa se desactivan sus roles de empresa | B6: sin esto, las asignaciones quedaban inertes y el portal recibía 403 |
| El resumen vuelve a listar las asignaciones con vigencia futura | B6: el guardado con reemplazo las perdía |
| Fecha civil de Bogotá en todos los cálculos de vigencia | B8: el cálculo de permisos y el de destinatarios usaban días distintos |
| La cola de alta masiva se valida con Zod, y el actor de plataforma se comprueba como `SYSTEM_ADMIN` activo | SEC-1 |
| `billing.policy.manage` y `billing.courtesies.manage` siguen marcadas como dato personal | Así lo dice el addendum aprobado; marcar de más solo pide finalidad |

### Cambios de comportamiento visibles

- **Plataforma en rutas solo de tenant:** un token de plataforma recibe 403. Antes, en algunas rutas, recibía 401.
- **Errores retirados:** desaparecen `PROFILE_ROLE_INCOMPATIBLE`, `PERMISSION_ROLE_INCOMPATIBLE` y `PROFILE_BASE_ROLE_REQUIRED`.
- **Errores nuevos:** `ACCESS_PERMISSION_ADMIN_ONLY`, `ACCESS_PROFILE_PURPOSE_REQUIRED` y `USER_ROLE_ADMIN_WRITE_FORBIDDEN`.
- **Último administrador:** el último ADMIN activo no puede desactivarse ni cambiar de categoría.
- **Avisos que antes fallaban:** el adaptador de destinatarios fallaba siempre en PostgreSQL por un `DISTINCT` con `ORDER BY`. Es probable que en el estable no estuvieran saliendo los avisos de contratos pendientes de firma ni los de vencimiento de privacidad. Está corregido y falta verificarlo en el estable.

### Revisiones

| Bloque | Revisor | Veredicto |
| --- | --- | --- |
| B6 | `test-change-reviewer` | Sin regresiones confirmadas. Las 5 posibles se resolvieron en el lote de correcciones |
| B7 | `boundary-reviewer` | Sin bloqueantes. H1 se acepta como atajo (H-7 del plan); H5 y H8 están corregidos |
| B8 | `contract-drift-reviewer` | Sin bloqueantes. Los 3 mayores están corregidos |
| B9 | `sec-eng` | GO condicionado; la condición es registrar SEC-1 y SEC-2 (abajo) |

### Pruebas antes → después

Las tablas con comandos y fuente están en el plan, secciones «Línea base de pruebas» y «Cierre de la ola 0 (B10)». En resumen:

| Paquete | Suites | Tests | Skipped |
| --- | --- | --- | --- |
| `@iwana/shared` | 69 → 72 | 939 → 959 | 0 → 0 |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 |
| `@iwana/api` | 680 → 685 | 9424 → 9497 | 11 → 11 |
| `@iwana/api`, `*.arch.spec.ts` | 7 → 9 | 42 → 59 | 0 → 0 |
| `@iwana/portal` | 474 → 474 | 5663 → 5686 | 1 → 1 |
| Integración PostgreSQL: api / db | — → 35 / 4 suites | — → 373 / 8 | — → 8 / 0 |

- **Inestable bajo carga:** `uisp-api.client.spec.ts`, fuera del diff. Falló 2 tests en la corrida completa (un request de más) y pasó 35/35 aislada dos veces. La correrá el CI de G6.5.
- **Inestable, ya resuelta:** `SubscriberDocumentsPanel.importados`, también fuera del diff, falló una vez y pasó en la reverificación.
- **Typecheck y lint:** en verde en los cuatro paquetes.
- **Migraciones 225 a 227:** reversibles, con prueba up/down contra PostgreSQL.

**Tamaño del cambio:** 195 archivos, +8517 / −1358 líneas. Unas 4000 son el fixture de la foto congelada y las pruebas.

### Seguridad: registro exigido por B9

| # | Hallazgo | Responsable | Destino |
| --- | --- | --- | --- |
| SEC-1 | La cola `users-bulk-create` no está firmada. La corrección mínima ya está aplicada: Zod y verificación del actor de plataforma. Redis sigue siendo de confianza | `sr-backend` | Ola 7: firma HMAC del payload, junto con el cierre de P-5 |
| SEC-2 | El detalle de factura descifraba el documento del adquirente sin `crm.subscribers.document.read`. **Corregido:** toda respuesta JSON de `BillingDocumentsController` lo enmascara (interceptor a cualquier profundidad, con una prueba que recorre los 8 handlers JSON). `PermissionsGuard` deja los permisos efectivos en el request solo si no hay `siteId`, para que un permiso de sede no desenmascare. El PDF y el correo conservan el documento completo, por decisión del CTO del 2026-12-01. El portal muestra «Restringido por tu rol». sec-eng: GO condicionado, con el hallazgo de sede corregido | `sr-backend` | Cerrado en el commit de SEC-2 |
| SEC-3 | Por P-5, el actor de plataforma puede degradar al último ADMIN que no es el principal | — | Aceptado hasta la ola 7 |

### S-10: alcance por sede (requisito de la ola 1)

- **Qué pasaba:** `PermissionsGuard` activaba perfiles de sede con el `siteId` del cliente en cualquier ruta.
- **Corrección:** ahora solo lo hace en los handlers marcados con `@SiteScopedPermissions({ from, key })`, que leen la sede del campo exacto con que filtra su servicio. Son 10: 9 de Organización y la bandeja de órdenes de ejecución. En el resto decide sin sede.
- **Gate:** la regla 5 del gate de arquitectura mantiene la lista cerrada.
- **`POST /wfm/visit-requests`:** no se marca, porque su servicio no filtra por sede. Queda para la ola 8.
- **Impacto en el estable:** ninguno; sus 12 perfiles son de sistema y ninguno tiene sede.
- **Validación:** `siteId` de `getExceptions` con `ParseUUIDPipe`.
- **sec-eng:** GO. Las condiciones latentes para retirar `@Roles` de Organización quedan como requisitos de la ola 3 del plan.

### Rojo de CI tras la ola 0

El run 46858514307 sobre `4ea50ed3` falló en `194_198_import_uisp_schema.integration.spec.ts`: esperaba `migration.import.manage` como `ASSIGNABLE`, y la 226 la pasa a `ADMIN_ONLY`. Lo corrige `0041bda0`. B10 había corrido solo 4 suites de integración de db: la próxima ola corre todas.

### Atajos con límite

- `// atajo:` H-7: Organización sigue leyendo tablas de access-control desde su adaptador. Pasa a un puerto en la ola 3. **Cerrado en la ola 3.**
- `access_admin_only_backup_226` queda en cada tenant como respaldo del `down` de la 226. Se retira cuando la 226 ya no necesite revertirse.

### Despliegue al estable (pendiente)

1. Antes de desplegar, correr `pnpm db:adr120:cross-category-count` por tenant. Si algo da más de 0, se suspende según ADR-120 D7.4.
2. El usuario hace la copia de `stable.env`. B2 y B3 salen en el mismo despliegue (SR-6). Después se corre CA-11.
3. Durante unas 5 horas como mucho, las asignaciones creadas entre las 19:00 y las 24:00 de Bogotá con el código anterior no cuentan, hasta la medianoche.

### Cierre

- **Qué se omitió:**
  - el texto de la finalidad y del aviso de plantilla, sin validar por `prod-ux` ni con asesoría jurídica (P-4);
  - el vocabulario «Tipo de usuario» frente a «Categoría base»;
  - el E2E del flujo de administración, que no se corrió.
- **Qué no se verificó:**
  - los avisos de firma y de privacidad en el estable;
  - el conteo de asignaciones cruzadas en el estable;
  - la causa de la inestabilidad de `uisp-api.client.spec.ts`.
- **Riesgo que queda:** S-10. El guard activa perfiles de sede con el `siteId` que envía el cliente, sin comprobar que el recurso pertenece a esa sede. Hay que cerrarlo antes de la ola 1. Además, la comprobación de titular bloqueado de `hydrate` en facturas sigue leyendo la caché (familia H-4, ola 1).

## Ola 1 — CRM Suscriptores

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA1-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA1-v1.0.md) (claves congeladas v1.1). Plan: sección «Ola 1». Commit local de la ola, sin push.

### Qué entró

- **B1:** 29 claves nuevas de suscriptores (31 con `read` y `document.read`), `crm.subscribers.manage` deprecada y `read` con significado «ficha, todos». Migración tenant 228: traduce las claves antiguas en plantillas, perfiles de sistema y perfiles propios (SR-01), con respaldo `access_subscriber_keys_backup_228` y `down` que exige `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN`. Script de D7.4: `pnpm db:adr120:ola1-pending`. Foto congelada ampliada con campos por superficie (ficha, 360, listado, búsqueda por texto, exacta y del portal) y modos de búsqueda.
- **B2:** proyección por permiso (`request.effectivePermissions`) en listado, ficha, 360, notas, perfil tributario y búsqueda del portal; H-4 retirado en el módulo, `document-fields-access.interceptor.ts` y `hydrate` de facturas. `lookup` responde solo id y nombre (máximo 5), auditado y con tope de 120 por hora compartido con el portal. Alcance «asignados» con `@ReadScopePermissions`, interceptor y puertos de solo lectura en tasks (OT) y WFM (agenda), 404 idéntico al de id inexistente. Umbral de `RECORD_ACCESS`, `LIST_ACCESS` y `lookup` que avisa sin bloquear. `override` por clave.
- **B3:** 30 `@Roles` retirados del módulo; `subscriber` fuera de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP`; pruebas de techo invertidas; tabla rol × ruta de escritura.
- **B4:** el portal decide menú, búsqueda, «Restringido por tu rol» por grupo y botones de escritura por permiso. El listado muestra las coincidencias por documento, teléfono o correo (id y nombre).
- **E2E:** semilla y 17 specs pasan a las claves nuevas; el helper que espeja las plantillas tiene una prueba de paridad en el API.
- **Enmiendas documentales:** mapa campo × rol, PRD MOD05 Fase 04 §9.4 D3, adenda C-API-1 §5, CA-NAV-02, ADR-119 D5, y CA-25/P-7 de la spec de búsqueda global.

### Decisiones tomadas durante la ola

| Decisión | Motivo |
| --- | --- |
| Claves v1.1: `crm.subscribers.contact.email.list`, solo plantilla ADMIN | La foto mostró que ADMIN ve hoy el correo en el listado y SR-04 lo saca de `contact.list`. No se admite como tercera diferencia |
| `@ReadScopePermissions` («cualquiera de») adelantado a B1 | Sin él, la plantilla del técnico con `_assigned` perdía la ficha antes de B2 |
| HR y CONTRACTOR con perfil propio y `read` antiguo: `read_assigned` no concedido, respaldado y listado como pendiente | D7.4: el techo de la ficha no los admitía; concederlo sería ganar acceso. Impacto real 0: el estable solo tiene perfiles de sistema. Pierden el nombre del suscriptor en tickets y OT hasta que el administrador lo confirme |
| TECHNICIAN con perfil propio y `read` antiguo conserva «todos»; la matriz asignable del técnico admite `read`, `notes.read`, `contact.read` y `address.read` | P-2 rige la plantilla; el administrador habilita «todos» en el rol |
| `primaryService.city`, `alias`, `municipality` y `maskedDocument` con la clave de la superficie (`list`) | Equivalencia D7: NOC, SALES y ACCOUNTANT los ven hoy. `alias` es texto libre y por defecto contiene ciudad y dirección de instalación. Declarado en la descripción visible de `list`. Decisión del CTO en la ola 5 (SEC-05) |
| Contrato de búsqueda del portal v3: la fila por identificador lleva `municipality`, `maskedDocument` y `status` en null y `matchedBy` presente | B7-H3 y SEC-04 |
| `lookup` exige también `list` | Aditivo: las plantillas de ambas claves son idénticas |
| «Servicio» y «Crear contrato» en la ficha usan `crm.expedientes.manage` | Es la clave que exige el API; con `create`, SUPPORT los perdería |
| El menú «Suscriptores» sale solo de `list`; la ficha se abre con `read`/`read_assigned` por enlace | TECHNICIAN y AUDITOR no veían el menú antes |
| SR-10: el evento de agenda llega al suscriptor por `schedule_events.subscriber_id` o `expediente_id`, en el puerto de WFM | El encargo suponía que la tabla no tenía `subscriber_id`; sí la tiene (migración 030) |

### Diferencias de acceso (foto congelada)

Solo las dos admitidas, comparadas campo a campo:
1. **P-2:** `TECHNICIAN.record` y `.record360` pasan a `scope=ASSIGNED`, con los mismos campos; notas igual.
2. **RF-ACC-33:** la búsqueda exacta y la del portal por identificador de ADMIN, NOC, SUPPORT, SALES y ACCOUNTANT responden solo id y nombre; el modo `list:text:identifier` pasa a `list:text:identifier:lookup`.

### Revisiones

| Bloque | Revisor | Resultado |
| --- | --- | --- |
| B5 | `test-change-reviewer` | Sin regresión confirmada. H1 (matriz del técnico) y H2 (`GET /tenants/me` para SALES) corregidos; H10 y H13 corregidos |
| B6 | `boundary-reviewer` | Sin violaciones. Constante compartida de tickets y OT y comentario obsoleto corregidos |
| B7 | `contract-drift-reviewer` | Sin bloqueantes. H1 (discriminador `matchedBy`), H3 (v3), H7 (auditoría única), H8 (OpenAPI) y H9 corregidos |
| B8 | `sec-eng` | GO condicionado. SEC-01 (búsqueda libre por identificador) y SEC-02 (lectura de la plataforma por `PATCH` de sección) corregidos; SEC-03, SEC-06 y SEC-07 corregidos; SEC-04 y SEC-05 aceptados con las condiciones de arriba |

### Pruebas B0 → B9

Corrida B9 el 2026-12-02 de 10:15 a 10:40 (-05) sobre HEAD `07e3be90` con la ola sin commit, en serie, `--maxWorkers=2`. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped |
| --- | --- | --- | --- |
| `@iwana/shared` | 72 → 72 | 959 → 960 | 0 → 0 |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 |
| `@iwana/api` | 686 → 692 | 9532 → 9666 | 11 → 11 |
| `@iwana/api`, `*.arch.spec.ts` | 9 → 11 | 62 → 87 | 0 → 0 |
| `@iwana/portal` | 474 → 476 | 5688 → 5761 | 1 → 1 |
| Integración PostgreSQL api | 144 → 145 | 1157 → 1169 | 36 → 36 |
| Integración PostgreSQL db | 94 → 95 | 395 → 399 | 0 → 0 |

- **Rojos de entorno local, los mismos de B0:** db 029 y 031; api `network-execution-event.wiring` (2 tests, `42501`).
- **Rojo fuera de la ola:** `aria-busy-contrast.structure.spec.ts` del portal, por un cambio sin commit de otra sesión en `portal-row-actions.tsx`. Ese archivo no entra en el commit de la ola.
- **Cobertura unitaria** de `crm/subscribers`, `access-control` y `crm/portal-search` (sin specs, `tests/` ni DTO; 52 suites, 845 tests): líneas 86,9 %, sentencias 85,7 %, funciones 79,5 %, ramas 75,6 %. No suma la integración PostgreSQL.
- **Typecheck y lint:** en verde en shared, db, api y portal. **PII en logs:** sin datos personales en los `logger.*` nuevos. **OpenAPI:** 403, 404, 429 y 503 documentados.

**Tamaño del cambio:** 188 archivos (159 modificados, +6415 / −1640; 29 nuevos, 5033 líneas). Unas 1750 líneas son el fixture de la foto.

### Atajos con límite

- `// atajo:` las OT de cuadrilla no cuentan para «asignados»; `updated_at` hace de hora de entrada a `BLOCKED`.
- `// atajo:` el portal sigue decidiendo por rol las próximas visitas y el código PQR (`SubscriberSupportTab`), el reintento de conversión y `GET /tenants/me`, como espejo de techos que retiran las olas de WFM, Assurance, 5 y organización. Desvío del encargo §B4.4.
- El umbral de alertas es un valor de despliegue; su cambio se audita solo al arrancar.
- `POST /portal/search` conserva su techo como unión de roles hasta la ola 8: HR con `list` de un perfil propio usa el listado pero no la búsqueda global.
- Cada cambio de página u orden en una búsqueda del listado repite el `lookup`, consume el tope y queda auditado.
- `access_subscriber_keys_backup_228` queda en cada tenant hasta que la 228 ya no necesite revertirse.

### Riesgo residual (SR-14)

Lo que muestran OT, tickets, contratos y expedientes del suscriptor todavía no se rige por los grupos de campos. Está en la descripción visible de las claves de lectura con datos personales. RF-ACC-32 no se declara cumplido hasta la ola 5. Siguen releyendo permisos fuera del módulo: contratos, expedientes, ciclos de facturación, generación de documentos de contrato, pagos, estado de cuenta, correos de facturación y `PortalSearchService`.

### G6.5

| Commit | Run CI | Resultado |
| --- | --- | --- |
| `c65764c1` (ola) | 46934052426 | failure: 3 E2E desactualizados por RF-ACC-33 y P-2, sin regresión de producto |
| `d7b86f78` (E2E alineados) | 46936403297 | failure: mayúsculas del nombre en `identifierMatches` y `AssuranceClient.spec.tsx` inestable por el debounce del selector |
| `e8844e5c` (correcciones) | 46941297687 | success, todos los jobs (E2E Web Admin Smoke 46941297568: success) |

Atajo nuevo: la redacción del técnico sobre un titular asignado no tiene E2E (fixture sin agenda WFM); la cubre `subscriber-access-scope.postgres.integration.spec.ts`.

### Despliegue al estable (hecho, 2026-12-02)

La ola llegó al estable con los despliegues de otras sesiones construidos encima: API `4aaf0d3c` (arranque 22:32 UTC), web y worker `d56f6c49`, portal `5a93937f`. Migraciones aplicadas en `tenant_iwana`: 228 (con `access_subscriber_keys_backup_228`) y 229. El conteo previo entre categorías no se corrió antes de migrar; el cálculo posterior lo cubre. Verificación posterior: `db:adr120:ola1-pending` → 1 tenant, `entre_categorias` 0, sin pendientes ni intersecciones (código 0); caché de permisos vencida por TTL; CA-11 remoto 93/93 en lo esperado, cuenta sintética borrada. `IMAGE_TAG` de `stable.env` sigue en `5a93937f` (lo edita el usuario).

Pasos originales:

1. ~~Push y G6.5~~: hechos (`e8844e5c`, run 46941297687).
2. Antes de migrar, `pnpm db:adr120:cross-category-count` y, después, `pnpm db:adr120:ola1-pending` por tenant.
3. Tras migrar, vaciar la caché de permisos del tenant o esperar el TTL de 60 s (ADR-120 D8). Después, CA-11.

### Cierre

- **Qué se omitió:** verificación en navegador. Los E2E del portal corrieron en el CI de G6.5.
- **Qué no se verificó:** la 228 contra datos reales del estable; el arranque completo del API con los módulos nuevos cableados.
- **Riesgo que queda:** SR-14 hasta la ola 5, y la decisión del CTO sobre `alias`, municipio y últimos 4 dígitos en la búsqueda global.

## Ola 2 — Red, migración y privacidad

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA2-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA2-v1.0.md). Plan: sección «Ola 2». Migración tenant **230** (la 229 la ocupa `229_migration_uisp_users_sin_datos_name.ts`). Commit local de la ola, sin push. Corrió en paralelo con las olas 3 a 8, con base de integración propia `iwana_it_g7_ola2`.

### Qué entró

- **B1, red (cierra H-1):** marcador `@ServiceAuthorizedPermissions({ keys, mode, reason })` con guard que exige la clave en algún alcance (empresa o cualquier sede) y responde 403 antes del handler, sin bloqueos. 35 handlers marcados (27 de catálogo, 8 de aprovisionamiento); el gate restringe el marcador a `modules/network` y exige `AudienceGuard` y `NetworkTenantGuard`. `network-service-authorization.arch.spec.ts` monta el servicio real con un puerto que deniega y exige consulta antes de cualquier escritura o bloqueo (SR2-04). `listInbox`, `listSubscriberProvisionings` y `getOrderContext` pasan a `NetworkAuthorizationFacade` (SR2-02). `TenantAwareThrottlerGuard` en el catálogo de red.
- **B2, claves y 230:** `privacy.reference.read`, `privacy.requests.sensitive.read`, `migration.clients.import.manage` (ASSIGNABLE), `migration.users.import.manage` y `migration.uisp_connection.manage` (ADMIN_ONLY); `migration.import.manage` deprecada. Contrato de control de acceso v1.2. La 230 traduce claves, siembra la tabla de suspensiones D7.4 por usuario (SR2-05), da `privacy.reference.read` a todos los perfiles no eliminados, y su `down` exige `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN`. Script `pnpm db:adr120:ola2-pending` (solo lectura, sin PII) con prueba en `test:tooling`.
- **B3:** retirados 34 `@Roles(ADMIN, NOC)` de red, 27 `@Roles(ADMIN, AUDITOR)` de privacidad y el `@Roles(ADMIN)` de lotes y equivalencias. `context` con `anyOf [network.provisioning.read, operations.execution_orders.read]` y 404 uniforme (SR2-01). Solicitante, `erasure-preview` y `evidence` con la lectura sensible (SR2-06). Revelación de candidatos de titular con `crm.subscribers.lookup`, contador SR-12, auditoría `SubscriberLookup` sin documento ni HMAC y aviso al monitor de accesos del CRM por su puerto (SR2-07). `revert` exige además `crm.subscribers.delete` (SR2-08). OpenAPI de red sin `x-required-roles`.
- **B4, portal:** menú, layouts de red y tarjeta del dashboard por permiso; `useMigrationAccess` separa clientes, usuarios, credencial y revertir por clave; privacidad muestra identidad, evidencia y vista previa de supresión solo con la lectura sensible; mensajes por motivo cuando el API oculta el candidato.

### Decisiones tomadas durante la ola (AI-EM-ARCH)

| Decisión | Motivo |
| --- | --- |
| La diferencia admitida 2 incluye ACCOUNTANT, AUDITOR, HR y SALES en `context`, además de la plataforma | Corrección de la foto sin cambio de acceso: el servicio ya les respondía 403 |
| Sin la clave en ningún alcance responde 403 del marcador, también en `reserve`, `context` y recursos por id; con la clave en otra sede, el servicio conserva el 404 | Rige SR2-03 sobre SR2-05/SR2-01; el 403 no depende del recurso, así que no enumera (sec-eng B8) |
| Vaciado de la caché `access:perms:*` al arrancar el API, no en la 230 | `@iwana/db` no tiene Redis. ADR-120 D8 admite SCAN + DEL; la API nueva arranca después del migrador. Límite: réplicas mixtas con Redis compartido |
| Contrato `candidateWithheld` (`LOOKUP_REQUIRED`, `RATE_LIMITED`, `UNAVAILABLE`) en el pendiente de titular | El portal decía «No encontramos el suscriptor» cuando el API ocultaba el candidato (B7) |
| `GET /migration/mappings` devuelve `targetRef` en null para `TITULAR` sin `lookup` | C3 de sec-eng; null y no omitido, para no cambiar la forma del contrato |
| Cambiar la categoría de un usuario levanta sus suspensiones cuyo techo admite la nueva categoría | C4: sin esto, un técnico que pasa a NOC no recibía red |
| El portal no pide los pendientes en el sondeo de 4 s ni tras guardar | El contador de 120 por hora es compartido con la búsqueda del CRM y se agotaba (B7) |
| Con `crm.subscribers.lookup` y sin `crm.subscribers.read`, el portal deja complementar el titular viendo solo la referencia | `lookup` es el mínimo de RF-ACC-33 para identificar y el API valida el destino |
| El encargo dice 403, no 404, en `reserve` y en recursos por id sin la clave en ningún alcance | Corrige la contradicción entre SR2-03 y SR2-04/SR2-05 |
| Riesgo aceptado (SR2-08): la importación de clientes complementa facturas y pagos sin claves de facturación | Por defecto solo ADMIN tiene la clave; delegarla es decisión explícita con finalidad |

### Diferencias de acceso (foto congelada)

`allowed` no cambia en ninguna de las 555 rutas. `admittedDifferences` suma las 6 entradas de `context` y `planDifferences` la D-1. Las suspensiones D7.4 van por usuario y no aparecen en la foto. Pendientes del gate: 106 → 103.

### Revisiones

| Bloque | Revisor | Resultado |
| --- | --- | --- |
| B5 | `test-change-reviewer` | Sin regresión confirmada. Corregidos: orden de lecturas en `network-catalog.service.spec`, regex de contadores del menú, pruebas de separación de claves en `uisp-users`, specs de layouts de red y de la tarjeta «Importaciones» |
| B6 | `boundary-reviewer` | Sin violaciones. Superficies de migración en `SubscriberLookupSurface` y atajo declarado, corregidos |
| B7 | `contract-drift-reviewer` | Bloqueante (230 fuera de `MIGRATIONS_REQUIRING_DESTRUCTIVE_FLAG`) y mayores (cuota del sondeo, privacidad en el portal, candidato oculto) corregidos; OpenAPI de migración, `role` en la auditoría, 503 y gate por rol del dashboard, corregidos |
| B8 | `sec-eng` | GO condicionado. C1 (pruebas HTTP de 162 en `reserve` y 147 en privacidad), C2 (listado de suspensiones), C3 y C4 corregidos |

### Pruebas B0 → B9

Corrida B9 el 2026-12-02/03 sobre HEAD `5a93937f` con la ola sin commit, en serie, `--maxWorkers=1`, base de integración `iwana_it_g7_ola2` recreada desde `test` (en la 228) y migrada hasta la 230. Reverificada tras corregir los tres rojos de la primera corrida. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped |
| --- | --- | --- | --- |
| `@iwana/shared` | 72 → 72 | 972 → 972 | 0 → 0 |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 |
| `@iwana/api` | 692 → 695 | 9681 → 9768 | 11 → 11 |
| `@iwana/api`, `*.arch.spec.ts` | 11 → 12 | 87 → 126 | 0 → 0 |
| `@iwana/portal` | 478 → 479 | 5797 → 5837 | 1 → 1 |
| Integración PostgreSQL api | 145 → 145 | 1163 → 1175 | 36 → 36 |
| Integración PostgreSQL db | 95 → 96 | 396 → 401 | 0 → 0 |
| `pnpm test:tooling` | — | 329 | 0 |

- **Rojos de entorno, los mismos de B0:** exigen `DB_NAME=test`: api `platform-access-settings` y `tenant-active-at-close.activation` (2 tests); db 029, 031, 037 y 038. `network-execution-event.wiring` pasó en las dos corridas de B9; se sigue, no se da por arreglado.
- **Rojos de la primera corrida, corregidos:** mocks de contexto inestables en tres specs del portal; manifiesto de borrado de texto (834 → 837, las tres columnas de texto de la 230 como `EXCLUIDA`); la spec 194_198 afirma `migration.import.manage` inactiva tras la 230.
- **Después de B9** se añadieron 3 pruebas unitarias y 1 de integración (suspensión por sede, PLAN y USUARIO sin `lookup`, perfil 162 conservado) y 1 del portal; pasaron aisladas (52, 13 y 58 tests).
- **Cobertura unitaria** de los módulos tocados (sin specs): líneas network 95,8 %, migration 87,1 %, privacy 92,4 %, access-control 89,6 % (total 91,0 %); ramas 80,3 %, 77,9 %, 74,4 % y 73,4 % (total 77,3 %). Mismo criterio que la ola 1: el gate es de líneas y las ramas se reportan. Más bajos: `migration.controller.ts` (ramas 50 %), `migration-batches.service.ts` (64,2 %), `access-control.service.ts` (61,3 %).
- **Typecheck y lint:** en verde en shared, db, api y portal. **PII en logs:** sin datos personales en los `logger.*` nuevos. **OpenAPI:** red sin `x-required-roles`; migración con 403, 429 y 503 documentados.

### Atajos con límite

- `// atajo:` `pending-mappings` consume el contador SR-12 una vez por candidato dentro de la transacción del tenant (hasta 200 ms cada uno, cuota compartida de 120/h). Pasar a consumo por lote si un lote trae decenas de titulares.
- La confirmación de una suspensión es reasignar el rol o añadir la clave al rol; añadirla a un rol confirma a todos sus usuarios. No hay botón propio.
- `access_permission_suspensions` y el respaldo de la 230 quedan en cada tenant.

### Deuda nueva

- **Media:** quien tiene `privacy.manage` sin `privacy.requests.sensitive.read` deja de ver al solicitante y no puede resolver una supresión desde el portal. Afecta solo a roles de empresa con categorías mezcladas; la 230 da la lectura sensible a ADMIN y a los roles AUDITOR con `privacy.manage`.
- **Media:** al suspender `network.provisioning.read`, los usuarios que no son NOC pierden el contexto de la orden hasta que se confirme; el técnico asignado conserva la vista reducida.
- **Baja:** `PagePermissionGate` conserva `allowedRoles` por inventario; retirarlo con esa ola.
- **Baja:** `TenantAwareThrottlerGuard` se importa desde los internos de `tasks` (deuda previa, ahora repetida en red).
- **Baja:** la 230 solo suspende claves de perfiles activos; reactivar un perfil inactivo da efecto a sus claves sin suspensión (acto de ADMIN con anti escalada).
- **Baja:** un usuario con permiso de aprovisionamiento que no es ADMIN ni NOC ve el ítem del menú sin cifra (`nav-counters.tsx` no cambió).
- **Baja:** `CONTROLLERS_WITHOUT_ROLES_CEILING` pasa de 7 a 19 y su invariante solo comprueba que haya algún decorador; lo cubren la foto y `permission-authority.arch`.
- **Baja:** subtítulo de la página de importaciones con solo la clave de usuarios o de credencial; «Traer usuarios de UISP» activo sin credencial (el API responde 409).
- **Backlog del encargo:** `legal-texts/current` sin `legalApproval.approvedByUserId`; prueba de suspensión con usuario solo con perfiles propios.

### Despliegue al estable (pendiente)

1. Push (lo ordena el usuario) y G6.5 antes de desplegar: la 230 traduce claves y crea suspensiones.
2. Tras migrar, `pnpm db:adr120:ola2-pending` por tenant; el administrador confirma o deja las suspensiones.
3. El API vacía la caché de permisos al arrancar; con réplicas mixtas, esperar el TTL de 60 s.

### Cierre

- **Qué se omitió:** E2E del portal y verificación en navegador.
- **Qué no se verificó:** la 230 contra datos reales del estable; las suites de integración que exigen `DB_NAME=test` (api `platform-access-settings`, `tenant-active-at-close.activation`; db 029, 031, 037 y 038) no corren en la base propia.
- **Riesgo que queda:** la deuda media de privacidad y aprovisionamiento hasta que el administrador confirme suspensiones o ajuste roles.

## Ola 3 — Inventario, facturación y organización

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA3-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA3-v1.0.md). Plan: sección «Ola 3». Migración tenant **231**. La ola tiene dos commits locales, sin push: `b7bcda41` y el merge de `main`, que trae la ola 2, con las correcciones de la revisión. Desde el 2026-12-03 es la única ola activa. La base de integración es la propia `iwana_it_g7_ola3`.

### Qué entró

- **B1 y B2, claves y 231.**
  - **Claves nuevas:**
    - `inventory.stock.adjust`: ajustes, cierre de conteo y aprobación o rechazo de bajas;
    - `billing.dashboard.read`: resumen de facturación, para ADMIN, SALES y ACCOUNTANT. No lleva dato personal, porque solo devuelve sumas y conteos.
  - **Otros cambios de clave:**
    - `tax-presets` pasa a `inventory.purchasing.manage`;
    - `organization.sites.read` sale de las plantillas de SALES, TECHNICIAN, CONTRACTOR y AUDITOR.
  - **Migración 231:**
    - aplica la regla SR-01 de intersección;
    - si el perfil no tiene asignados, decide por `base_role_constraint`, y si es nula, quita `sites.read`;
    - guarda respaldo fila a fila en `access_ola3_keys_backup_231`;
    - añade las dos claves nuevas a «Administrador general» (SR3-02);
    - crea suspensiones de la ola 2 para 14 claves con un solo techo (SEC3-02).
- **D-9, `pnpm db:adr120:ola3-pending`** (SR3-01 y SEC3-03).
  - Lista, por tenant y por ruta, cada par usuario × ruta que ganaría acceso al retirar el techo. Toma las 137 rutas y los grupos `invoice` y `equipment` de la búsqueda, y compara con la foto de techos de `5a93937f` (`scripts/db/adr120-ola3-ceilings.json`).
  - Lista aparte los accesos latentes: asignaciones con inicio futuro y usuarios que no están activos.
  - Sale con código 2 si hay algún caso.
- **B3, Organización.**
  - **SR3-04, anti escalada:** se evalúa sobre el delta completo de altas y bajas. Sin actor se deniega, también con lista vacía.
  - **SR3-03, identidad de la sede:** quien tiene `sites.manage` solo de sede y envía `code` o `isPrimary` recibe 403 `ORGANIZATION_SITE_SCOPE_FIELD_FORBIDDEN` antes de cualquier consulta.
  - **D-5(c), excepciones de horario:** `PATCH` y `DELETE exceptions/:id` no se marcan como rutas de sede, porque su servicio busca solo por id. Quedan registradas con su motivo en la regla 5 del gate.
- **H-7 cerrado** (SR3-05, SEC3-01).
  - El puerto `IPermissionInSiteReadPort` de access-control se limita a `operations.execution_orders.supervise`.
  - Excluye las claves suspendidas (`permissionSuspendedSql` en `@iwana/db`).
  - Organización ya no importa entidades de access-control ni de users, y una prueba de arquitectura lo fija.
- **B4, retiro de techos.**
  - `@Roles` sale de 137 rutas; las 2 de asignaciones de sede (`ADMIN_ONLY`) lo conservan.
  - `invoice` y `equipment` salen de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP`.
  - SEC-2 queda intacto.
  - Los 403 de OpenAPI citan la clave.
  - Las pruebas de techo se invierten con `TemplatePermissionsGuard`, un doble de `PermissionsGuard` por plantilla.
- **B5, portal.**
  - Pasan a decidirse por permiso: el menú y la página de Inventario, ajustar y aprobar bajas, sedes (lectura y gestión), horarios (`organization.hours.manage`) y la carga del resumen de facturación en el inicio.
  - Los mocks de E2E se alinean con las claves nuevas.

### Decisiones tomadas durante la ola (AI-EM-ARCH)

| Decisión | Motivo |
| --- | --- |
| Integrar `main` (ola 2) en la rama antes de B10 | SEC3-01 y SEC3-02 se cierran al integrar, y los gates deben medir el estado integrado |
| El puerto H-7 trabaja solo por perfil y sin la base de ADMIN: un ADMIN sin perfil devuelve `false`, como antes | La paridad con `5a93937f` exige ese resultado; con `computeForUserWithin` se habría activado el Stop |
| `organization.hours.manage` queda fuera de las suspensiones | Tiene dos techos, uno de lectura y otro de escritura; la suspensión por clave no puede expresarlos. La controla el script D-9 por ruta |
| `sites.read` solo gobierna la sección de sedes | El perfil de empresa y los ajustes operativos llaman a `tenants/me/*`, que conserva su techo ADMIN hasta la ola 7 |
| `CalendarSettingsClient` pasa a permiso dentro de B5 | Sin ese cambio sería la tercera copia del techo que prohíbe ADR-120 D6; las eventualidades siguen por rol, porque WFM conserva el techo hasta la ola 8 |
| Ajustar y aprobar bajas quedan ocultos en modo degradado, también para ADMIN | La clave decide; es una regla nueva fijada con pruebas |

### Diferencias de acceso (foto congelada)

`allowed` es idéntico en las 139 rutas. `admittedDifferences` suma:
- 137 entradas `:: @Roles`;
- 6 entradas `:: @Permissions`.

`planDifferences` suma la de la ola 3. Fuera de la foto queda el menú «Inventario» visible para TECHNICIAN y AUDITOR. La lista de pendientes del gate no cambia, porque las 139 rutas ya declaraban `@Permissions`.

### Revisiones

| Bloque | Revisor | Resultado |
| --- | --- | --- |
| G-2 | `sec-eng` (encargo) | GO condicionado; SR3-01 a SR3-05 incorporadas |
| B6 | `test-change-reviewer` | Sin regresión confirmada. Los 4 casos de cobertura posible están corregidos: `tax-presets` del técnico, Operaciones en `Sidebar`, `InventoryClient` y `search-model`. La decisión sobre `sites.read` está tomada |
| B7 | `boundary-reviewer` | Sin bloqueantes. Corregidos: el puerto genérico, `asOf` único, la prueba de arquitectura de Organización y el filtro de estado del script |
| B8 | `contract-drift-reviewer` | Sin bloqueantes. Corregidos: tres mocks de E2E que iban a quedar en rojo, los textos de OpenAPI, el 403 nuevo documentado y los imports sobrantes |
| B9 | `sec-eng` | GO condicionado. SEC3-01 y SEC3-02 corregidos en el merge; SEC3-03 a SEC3-05 corregidos |

### Pruebas B0 → B10

B10 corrió el 2026-12-03 sobre `b7bcda41` más el merge de `main` sin commit, en serie, con `--maxWorkers=1`. La integración usó `iwana_it_g7_ola3`, en la 231. Los conteos incluyen también la ola 2, que entró con el merge. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped |
| --- | --- | --- | --- |
| `@iwana/shared` | 72 → 72 | 972 → 972 | 0 → 0 |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 |
| `@iwana/api` | 692 → 699 | 9681 → 9811 | 11 → 11 |
| `@iwana/api`, `*.arch.spec.ts` | 11 → 14 | 87 → 138 | 0 → 0 |
| `@iwana/portal` | 478 → 480 | 5797 → 5865 | 1 → 1 |
| Integración PostgreSQL api | 145 → 147 | 1169 → 1216 | 36 → 36 |
| Integración PostgreSQL db | 95 → 97 | 396 → 407 | 0 → 0 |

- **Atribución de las suites nuevas:**
  - api: 4 son de la ola 3 y 3 de la ola 2;
  - portal: 1 y 1;
  - integración: 4 de la ola 3 y 1 de la ola 2.
- **Rojos de entorno, los mismos de B0:** exigen `DB_NAME=test`. Son api `platform-access-settings` y `tenant-active-at-close.activation`, y db 029, 031, 037 y 038.
- **Corrida api con dos tramos:** la primera falló en 3 suites porque la clave PII efímera estaba en base64. Se repitieron solo esas 3, con la clave en hex, y pasaron: 3/3 suites, 11 tests.
- **Cobertura unitaria** (líneas, sin specs, `tests/`, DTO ni módulos):
  - access-control 87,3 %;
  - billing 87,2 %;
  - inventory 83,3 %;
  - organization: 93,2 %. Estaba en 70,8 % en B10, por debajo del gate; tras B10 se añadieron 2 suites unitarias con 44 tests, sin tocar producción, y el módulo pasó de 87 a 131 tests en verde. `organization.controller.ts` sigue en 75,4 %.

  Las ramas se reportan pero no son gate, como en las olas 1 y 2.
- **Typecheck y lint:** en verde en shared, db, api y portal, con 0 errores.
- **PII en logs:** sin datos personales en los 3 `logger.*` nuevos.
- **231:** `up`/`down` probados contra un schema efímero, incluido el `down` que se niega si un administrador escribió una clave nueva. El `revert` por CLI sobre `tenant_test` lo bloquea `guard-bash`: lo ejecuta el usuario.
- **Script D-9** contra `iwana_it_g7_ola3`: salida 0, 0 pares, 0 latentes.

**Tamaño del cambio frente a `main`, sin docs:** 101 archivos, +5552 / −848. Unas 150 líneas son las entradas de la foto.

### Atajos con límite

- `// atajo:` la composición del inicio por rol, en `dashboard-role-composition.ts`, sigue hasta la ola 7. La llamada al resumen ya exige la clave.
- El perfil de empresa, los ajustes operativos y las eventualidades siguen decidiéndose por rol en el portal mientras sus API conserven el techo (olas 7 y 8).
- `scripts/db/adr120-ola3-ceilings.json` y el adaptador anterior, que la prueba de paridad usa como oráculo, se retiran cuando dejen de aportar.
- `access_ola3_keys_backup_231` queda en cada tenant.

### Deuda nueva y backlog

- **Media:** la suspensión es por clave completa. Un usuario con un perfil propio que traiga, por ejemplo, `billing.invoices.read` la pierde también en rutas de otros módulos que aún tienen techo, hasta que el administrador lo confirme. Es una pérdida, no una ganancia. El estable no tiene perfiles propios.
- **Media (backlog de sec-eng):**
  - el nombre de un proveedor persona natural sale con `inventory.stock.read`, sin finalidad;
  - `purchasing/suppliers/lookup` busca por documento con `purchasing.read`.
- **Baja:**
  - una clave propia para aprobar bajas, separada de `stock.adjust`;
  - decidir si `DELETE sites/:id` e `isActive` con alcance de sede son de empresa;
  - `replaceAssignments` no valida que cada usuario sea interno y esté activo;
  - en modo degradado, el menú «Inventario» y las páginas de Organización y Horarios se muestran a cualquier categoría (el API decide);
  - quien solo tiene `hours.manage` no ve el panel de horario por sede, porque el listado pide `sites.read`.

### Despliegue al estable (pendiente)

1. Push y G6.5 antes de desplegar, porque la 231 traduce claves y crea suspensiones. El push lo ordena el usuario.
2. Antes de migrar, `pnpm db:adr120:ola3-pending` por tenant. Un tenant con código 2 no recibe el retiro de techos hasta que su administrador confirme los casos con finalidad (SR3-01). El conteo del estable, sin PII, se anota aquí.
3. Tras migrar, el API vacía la caché al arrancar. Con réplicas mixtas, esperar el TTL de 60 s.

### Cierre

- **Qué se omitió:** E2E del portal, que no se corrieron (sus mocks están alineados), y la verificación en el navegador.
- **Qué no se verificó:**
  - la 231 y el script D-9 contra datos reales del estable;
  - el `revert` por CLI sobre un schema real;
  - las suites que exigen `DB_NAME=test`.
- **Riesgo que queda:** desplegar sin respetar el código 2 de D-9, y la deuda media de la suspensión por clave completa.

## Ola 4 — Tareas, órdenes de ejecución y aseguramiento

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA4-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA4-v1.0.md). Plan: sección «Ola 4». Migración tenant **232**. La rama se rebasó sobre la de la ola 3 (`8d911fbc`, que ya trae `main` y la ola 2) y tiene un commit local, sin push. La base de integración es la propia `iwana_it_g7_ola4`: el nombre `iwana_it_ola4` hacía saltar las suites de tasks, privacy y PQR, cuya guarda exige `iwana_it_g7_*`.

### Qué entró

- **B1, claves y 232.**
  - **17 claves nuevas y 5 redefinidas**, una por techo, según la tabla del encargo:
    - tareas: `read` (todas), `read_assigned`, `read_own`, `create`, `create_crm_installation`, `manage`, `transition`, `transition_assigned`;
    - órdenes de ejecución: `read` (supervisión), `read_assigned`, `relay_health.read`, `reconcile` (sale de `supervise`, SR4-02);
    - tickets: `read`, `read_assigned`, `internal_comments.read`, `manage`, `manage_assigned` (en ninguna plantilla), `pqr_received_at.correct`;
    - paneles y SLA: `dashboard.read`, `dashboard.series.read`, `sla_policies.read`, `sla_policies.manage`.
  - **Migración 232:**
    - traduce por categoría, con la unión de claves si hay asignados de varias categorías;
    - guarda respaldo fila a fila en `access_tasks_assurance_keys_backup_232`;
    - reutiliza las suspensiones por usuario de la ola 2 (SR4-01) contra los techos de la ola;
    - su `down` restaura todas las columnas de las claves redefinidas y se niega si un administrador escribió una clave nueva.
  - **D-1:** `@ReadScopePermissions` admite `own`. El alcance sale de los permisos, nunca del rol, y su ausencia deniega con 403.
  - **Script `pnpm db:adr120:ola4-pending`:** de solo lectura, por tenant, sin PII; sale con código 2 si hay casos.
- **B2, decisiones por rol en servicios.**
  - Tareas, órdenes de ejecución, tickets, comentarios y adjuntos deciden por permiso y alcance.
  - Ejecuta en campo quien tiene `execute` + `read_assigned`, sin `read` ni `supervise`, con asignación o bolsa (D-3, SR4-04).
  - `TICKET_STATUS_CHANGE_ROLES` se retira (D-5).
  - `tickets.service.ts` y `execution-order-console-links.service.ts` usan los permisos del request; sin ellos, el conjunto es vacío (D-7, SR4-07).
  - Quedan por rol las exclusiones D-8, que fija `ola4-scope.arch.spec.ts`.
- **B3, retiro de techos.**
  - `@Roles` sale de las 65 rutas.
  - `ticket` y `execution_order` salen de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP` (D-9).
  - `document-route-permissions.ts` documenta en Swagger el 403 y la clave de las 65 rutas, y `tasks-execution-orders.v1.json` recibe `x-required-permissions`; lo vigila `ola4-openapi-permissions.spec.ts`.
  - Los consumidores de las claves redefinidas en API y red aceptan «cualquiera de» `read` y `read_assigned` (SR4-03).
- **B4, portal.**
  - `permission-groups.ts` reúne los grupos «cualquiera de».
  - Layouts, menú, pestañas, crear tarea, ficha del suscriptor, Mesa de ayuda y búsqueda deciden por clave.
  - Los fixtures de 9 specs E2E se alinean con las claves nuevas.

### Decisiones tomadas durante la ola (AI-EM-ARCH)

| Decisión | Motivo |
| --- | --- |
| Base de integración `iwana_it_g7_ola4` en lugar de `iwana_it_ola4` | Con el otro nombre, y sin Redis, la integración api saltaba 88 pruebas en lugar de 19, entre ellas las de tasks, privacy y PQR |
| Se divide `supervise` y nace `reconcile` (SR4-02) | `GET :id/reconciliation` tenía techo ADMIN y NOC, y SUPPORT con `supervise` habría ganado acceso |
| La cascada de cierre conserva la restricción de destinos: con `transition_assigned` sin `transition`, o sin permisos, la tarea no pasa a `READY` | Equivalencia con `8d911fbc`, donde ese cierre daba 403. Si un técnico debe poder devolver la tarea a `READY` es decisión de producto (backlog). **Superada el 2027-01-01** por la enmienda del [ADR-068](../adrs/ADR-068-Sincronizacion-OT-Ejecucion-Proyecciones-Operativas.md) |
| La escritura de comentarios internos no se restringe con `internal_comments.read` (SEC4-03) | Es el comportamiento de hoy y no expone nada; la clave solo gobierna la lectura |
| `permissions.guard.ts:98` no fija `effectivePermissions` cuando hay sede | Decisión SEC-2. La única ruta de OT con sede es el listado, que solo usa el alcance; hay pruebas de que sin permisos no hay acciones ni enlaces y el guard responde 404 |
| Las descripciones de `read_assigned` y `manage_assigned` dicen «cuyo responsable asignado es el usuario», sin nombrar el campo | Es texto visible para el administrador |

### Diferencias de acceso (foto congelada)

`allowed` es idéntico en las 555 rutas. Solo cambian `scope` (25 rutas de tareas y aseguramiento), `@Roles` y `@Permissions`. `admittedDifferences` pasa de 355 a 454 entradas, y `planDifferences` suma una, la de la ola 4.

Diferencias fuera de la foto, sin pérdida de acceso:
1. **Acciones ofrecidas de la OT (D-4).** SUPPORT deja de ver `ASSIGN`, `REASSIGN`, `CREATE_FOLLOW_UP` y `REVERSE_ITEM_USAGE`. Sus rutas exigían `supervise`, que su plantilla no trae, así que siempre respondían 403. Confirmado por `sec-eng`.
2. **Nombre del solicitante con `crm.subscribers.read_assigned` (D-6).** Solo sale en tickets vistos con alcance `ASSIGNED`.
3. **Suspensiones D7.4 (SR4-01).**
4. **Escritura de comentarios internos (SEC4-03).** Ver la tabla de decisiones.
5. **Mesa de ayuda en el portal.** AUDITOR la ve en solo lectura, porque su plantilla trae `tickets.read` y la API ya se la servía. TECHNICIAN y CONTRACTOR dejan de ver el compositor, el cambio de estado y la solicitud de visita, que la API les rechazaba.

### Revisiones

| Bloque | Revisor | Resultado |
| --- | --- | --- |
| G-2 | `sec-eng` (encargo) | GO condicionado; SR4-01 a SR4-07 incorporadas |
| B5 | `test-change-reviewer` | Sin regresión probada. H1 (cascada de cierre) resuelto con equivalencia. H2 a H8 y H10 cubiertos con pruebas nuevas. H9 (E2E) corregido sin ejecutar |
| B6 | `boundary-reviewer` | Sin bloqueantes. El `down` parcial de la 232 está corregido |
| B7 | `contract-drift-reviewer` | Sin deriva bloqueante. Corregidos: el OpenAPI de las 65 rutas, los textos con el significado viejo, el contrato de red y los E2E. Comentarios internos: diferencia 4 |
| B8 | `sec-eng` | GO condicionado. SEC4-01 (bloqueo antes del alcance en adjuntos) corregido con prueba de 403 sin bloqueo. SEC4-02 (pruebas de SR4-04 y D-4) añadidas. SEC4-03: diferencia 4 |
| B8 | `regulatory-reviewer` | Sin hallazgos altos ni medios; D-10 se cumple. H-1 (comentarios «solo administrador») corregido en el portal y en la spec de PQR |

La tanda de correcciones no volvió a pasar por los revisores; B9 midió su resultado.

### Pruebas B0 → B9

B0 y B9 corrieron el 2026-12-03 en serie, con `--maxWorkers=1` y sin Turbo. B0 sobre `8d911fbc`; B9 sobre el árbol de la ola, antes del commit. La integración usó `iwana_it_g7_ola4`, en la 232 tras B1.

| Paquete | Suites | Tests | Skipped |
| --- | --- | --- | --- |
| `@iwana/shared` | 72 → 72 | 972 → 972 | 0 → 0 |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 |
| `@iwana/api` | 701 → 707 | 9855 → 9928 (9917 pasan) | 11 → 11 |
| `@iwana/api`, `*.arch.spec.ts` | 14 → 15 | 138 → 158 | 0 → 0 |
| `@iwana/portal` | 480 → 480 | 5865 → 5875 (5874 pasan) | 1 → 1 |
| Integración PostgreSQL api | 147 → 147 | 1233 → 1233 pasan | 19 → 19 |
| Integración PostgreSQL db | 97 → 98 | 407 → 414 | 0 → 0 |

- **Rojos de entorno, los mismos de B0:** exigen `DB_NAME=test`. Son api `platform-access-settings` y `tenant-active-at-close.activation`, y db 029, 031, 037 y 038.
- **Integración api en dos tramos:** `migration-uisp-users` falló la primera vez porque faltaba `PII_HASH_KEY` en el entorno. Se repitió sola, con la clave efímera, y pasó.
- **Cobertura unitaria** (líneas, sin specs, `tests/`, DTO ni módulos): tasks 85,2 %, assurance 87,9 %, access-control 88,0 %.
- **Typecheck y lint:** en verde en shared, db, api y portal, con 0 errores. Las advertencias son anteriores a la ola.
- **PII en logs:** la ola no añade `logger.*`. El script solo imprime slug, schema, ids y claves.
- **232:** `up` y `down` probados en su spec de integración (7 pruebas), incluido el `down` que se niega. El `revert` por CLI lo bloquea `guard-bash`: lo ejecuta el usuario.
- **Script `db:adr120:ola4-pending`** contra `iwana_it_g7_ola4`: salida 0, 0 marcados. Sus pruebas: 6 de 6.

**Tamaño del cambio frente a `8d911fbc`, sin docs:** 152 archivos rastreados, +3643 / −1552, más 14 archivos nuevos.

### Atajos con límite

- `// atajo:` el `down` de la 232 restaura los valores canónicos de la migración 119 en las cinco claves redefinidas, no un respaldo por tenant.
- `canConfigurePqrOperatorCode` sigue por rol hasta la ola 7, y `UPCOMING_VISITS_ROLES` hasta la ola 8 (D-8).
- `access_tasks_assurance_keys_backup_232` queda en cada tenant.

### Deuda nueva y backlog

- **Media:**
  - con solo `manage_assigned`, el portal habilita operar cualquier ticket. El servidor decide por ticket y rechaza los ajenos, con pruebas;
  - ninguna prueba con base real cubre al técnico que cierra una OT como `NOT_EXECUTED`; la cubren las pruebas unitarias.
- **Baja:**
  - decisión de producto: si el técnico puede devolver la tarea a `READY` al cerrar una OT como `NOT_EXECUTED`;
  - `tasks-execution-orders.v1.json` lista `POST /{id}/activities` y `POST /{id}/evidences`, que el controlador no tiene. Es anterior a la ola;
  - los textos «Tu rol no tiene acceso a esta vista» y «Resumen no disponible para tu rol actual» siguen nombrando el rol;
  - `ola4-route-access.spec.ts` ejecuta los guards reales sobre los handlers, no una petición HTTP;
  - `lookupExecutionOrder` acepta `read_assigned` para buscar cualquier OT por número. Exige además `tickets.manage`, no devuelve datos del cliente y ninguna plantilla combina las dos claves (I-1 de `sec-eng`);
  - un TECHNICIAN con una plantilla de NOC queda sin acceso, en lugar de con «solo lo suyo». Es más estricto y el script lo reporta (I-3).
- **Del encargo (BL-1 y BL-4):** siguen en backlog.

### Despliegue al estable (pendiente)

1. Push y G6.5 antes de desplegar, porque la 232 traduce claves y crea suspensiones. El push lo ordena el usuario.
2. Antes de migrar, `pnpm db:adr120:ola4-pending` por tenant. Un tenant con código 2 no recibe el retiro de techos hasta que su administrador confirme los casos. El conteo del estable, sin PII, se anota aquí.
3. Correr los 9 E2E tocados, más los tres de consola de OT que usan `consola-ot-fixtures.ts`.

### Cierre

- **Qué se omitió:** los E2E, que no se ejecutaron, y la verificación en el navegador.
- **Qué no se verificó:**
  - la 232 y el script contra datos reales del estable;
  - el `revert` por CLI sobre un schema real;
  - las suites que exigen `DB_NAME=test`;
  - una segunda pasada de los revisores sobre la tanda de correcciones.
- **Riesgo que queda:** los fixtures de campo de los E2E (`read_assigned`) son los más propensos a necesitar ajuste al ejecutarse, y desplegar sin respetar el código 2 del script.

## Ola 5 — Resto de CRM

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA5-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA5-v1.0.md). Plan: sección «Ola 5». Migración tenant **233**. La rama se rebasó sobre `main` en `8ad9748f`, que ya integra las olas 2 a 4. Tiene un commit local, sin push. La base de integración es la propia `iwana_it_g7_ola5`.

### Qué entró

- **B1, claves y 233.**
  - **18 claves nuevas** de CRM, una por techo. Se agrupan así:
    - expedientes: `list`, `transition`, `consents.manage`, `consents.revoke`, `supports.read`, `coverage.read`, `coverage.check`, `responsibility.read`, `responsibility.manage`, `attribution.read` y `attribution.manage`;
    - contratos: `read`, `manage`, `override` y `sign`;
    - cotizaciones: `read`, `manage` y `accept`.
  - **Claves que cambian de significado:** `crm.expedientes.read`, que ya no cubre el listado, y `crm.expedientes.manage`.
  - **Migración 233.** Hace estas cosas:
    - traduce por categoría;
    - quita la clave antigua fuera del techo (SR5-03);
    - guarda un respaldo fila a fila en `access_crm_keys_backup_233`;
    - suspende por usuario en `access_permission_suspensions`, con 21 claves de techo, incluidas `crm.subscribers.status.manage` y `crm.billing_cycles.read` de la ola 1 (SEC5-01);
    - tiene `down` con `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN`.
  - **Script `pnpm db:adr120:ola5-pending`.** Es de solo lectura y corre por tenant. Cuenta también a los usuarios que pierden las rutas que solo reciben clave por plantilla (H-3). Si hay casos, sale con código 2.
- **B2, decisiones de acceso dentro de los servicios.**
  - **D-3:** `CrmPersonalDataInterceptor` proyecta por grupos los datos del titular en contratos y expedientes, a cualquier profundidad. Lo hace en listado, ficha, subrecursos y escrituras. Sin permisos en el request deja la proyección mínima. Las escrituras recortan los campos de grupos que el usuario no puede leer (SEC5-04).
  - **D-4:** los permisos se leen una sola vez en el guard. Se conservan `PRIVACY_DATA_BLOCKED` y su auditoría.
  - **D-4 bis:** el nombre de la parte del ticket acepta `list` o `read`.
  - **D-5:** la búsqueda del portal decide por `crm.contracts.read` y `crm.expedientes.list`. Buscar por dirección y ver el municipio exigen `address.list`.
  - **SR5-07:** la evidencia de estrato y el soporte `utility_bill` exigen además `crm.subscribers.address.read`.
- **B3, retiro de techos.**
  - `@Roles` sale de 72 rutas, y las 14 pendientes reciben `@Permissions`. CRM sale de la lista de pendientes, que pasa de 103 a 89.
  - OpenAPI `x-required-permissions` y el 403 quedan documentados en las 72.
  - `contract` y `opportunity` salen de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP`.
- **B4, portal.**
  - Puertas de página, menú y acciones por clave.
  - Se retiran `canRetryConversion` y `canManageAttribution` por rol.
  - «Restringido por tu rol» cuando D-3 oculta un dato.
  - Los enlaces a la ficha exigen `read`.
  - Al guardar no se reenvían los campos ocultos.
  - D-7: helper E2E, seed y spec de paridad.

### Decisiones tomadas durante la ola

| Decisión | Quién y cuándo | Motivo |
| --- | --- | --- |
| P5-5: PARTNER pierde las 5 rutas de atribución y responsabilidad | Usuario, 2026-12-03 | ADR-120 D2 solo asigna perfiles a usuarios internos. Si un aliado las necesita, se abre un ADR aparte para perfiles de categorías externas sin datos personales |
| D-3, opción B: NOC, SALES y AUDITOR pierden los campos del titular que sus plantillas no cubren | Usuario, 2026-12-03 | No se pueden proyectar los datos por grupos sin cambiar lo que ven esas plantillas, y está prohibido añadir claves de grupo para cuadrar la foto |
| SEC5-02, opción A: la IP del consentimiento sale de la ficha para SUPPORT, SALES y AUDITOR | Usuario, 2026-12-03 | Era una fuga anterior a la ola: el subrecurso solo la mostraba a ADMIN |
| Base `iwana_it_g7_ola5` | AI-EM-ARCH | Con otro nombre se saltan las suites de tasks, privacy y PQR |
| `retry_conversion`, `contracts.override`, `attribution.manage` y `consents.revoke` siguen asignables (H1) | AI-EM-ARCH | Asignarlas es un acto explícito del administrador (ADR-120 D1). La 233 suspende las asignaciones previas que quedan fuera del techo |
| TECHNICIAN y ACCOUNTANT con datos bloqueados conservan el 200 auditado en las 6 subrutas (H3, `@BlockedDataReadAlternative`) | AI-EM-ARCH | SR5-01 prometía no cambiar el acceso |
| Los enlaces del portal a la ficha exigen `read`, mientras el nombre del ticket en la API acepta `list` o `read` | AI-EM-ARCH | La ficha exige `read` |
| El bootstrap conserva atribución y responsabilidad con solo `read` | AI-EM-ARCH | Equivalencia con HEAD. Queda como deuda baja |
| La 233 no vacía la caché de permisos: la vacía la API al arrancar | AI-EM-ARCH | Mismo patrón que la 230 a la 232. El despliegue exige reiniciar la API |
| La 233 traduce por unión de categorías más suspensión por usuario, no por intersección | AI-EM-ARCH | Mismo patrón que la 232. El resultado en el corte es el mismo |

### Diferencias de acceso (foto congelada)

1. **Suspensiones D7.4.** No cambian la foto.
2. **Ampliación de la foto** con las superficies de D-3 (`crmSurfaces`) y los modos de búsqueda.
3. **SR5-01.** TECHNICIAN y ACCOUNTANT dejan de figurar como permitidos en 6 lecturas del expediente, donde ya recibían 403: timeline, soportes, archivo de soporte, intentos de contacto, consentimientos y coberturas. Con datos bloqueados conservan el 200 auditado (H3).
4. **SR5-09.** SALES recibe 410 en lugar de 403 en `PATCH /habeas-data/arco/:requestId`, que es una ruta retirada.
5. **SR5-10.** PARTNER pierde atribución y responsabilidad (P5-5). PARTNER no es una categoría de la foto, así que no genera entrada.
6. **D-3 y SEC5-02.** Decisión del usuario del 2026-12-03. Las fichas, los subrecursos y los contratos de un suscriptor no cambian.

| Categoría | Superficie | Pierde | Clave de grupo que lo recuperaría (deuda si el negocio lo necesita) |
| --- | --- | --- | --- |
| NOC | Listado de expedientes (33 campos) | Teléfonos y contactos principal, alterno y de sitio | `crm.subscribers.contact.list` |
| NOC | Listado de expedientes | Correos | `crm.subscribers.contact.email.list` o `contact.list` |
| NOC | Listado de expedientes | Dirección, municipio, departamento, código postal, barrio, coordenadas, referencias de acceso, dirección de instalación y fiscal | `crm.subscribers.address.list` |
| NOC | Listado de expedientes | Documento y documento fiscal enmascarados, y sus cifrados | `crm.subscribers.document.list` |
| NOC | Listado de expedientes | Género, fecha de nacimiento y notas comerciales | `crm.subscribers.personal.read` |
| NOC | Búsqueda de oportunidades | Municipio | `crm.subscribers.address.list` |
| SALES | Listado de expedientes (30) | Contacto, correo, dirección y documento. Conserva los datos personales | `contact.list`, `contact.email.list`, `address.list`, `document.list` |
| SALES | Listado de contratos (7) | Dirección de instalación y dirección fiscal | `address.list` |
| SALES | Listado de contratos | Documento fiscal | `document.list` |
| SALES | Búsqueda del portal | Búsqueda de contratos por dirección y municipio en contratos y oportunidades | `address.list` |
| AUDITOR | Listado de expedientes (30) | Igual que SALES, con el documento enmascarado | Las mismas cuatro |
| AUDITOR | Listado de contratos (7) | Igual que SALES | `address.list`, `document.list` |
| AUDITOR | Búsqueda del portal | Igual que SALES | `address.list` |
| SUPPORT, SALES, AUDITOR | Ficha del expediente | `consents[].ipAddress` (SEC5-02) | `crm.expedientes.consents.revoke` (solo ADMIN; no conviene asignarla para recuperar la IP) |

El spec de la foto fija los conteos exactos por categoría y superficie. Cada categoría y superficie tiene una prueba que demuestra la ausencia del campo y otra que demuestra que ADMIN, con los grupos, lo sigue viendo (`crm-d3-category-surfaces.spec.ts`).

### Revisiones

| Bloque | Revisor | Resultado |
| --- | --- | --- |
| G-2 | `sec-eng` (encargo) | GO condicionado; SR5-01 a SR5-11 incorporadas |
| B5 | `test-change-reviewer` | Sin regresión probada. H1 y H3 decididos (ver tabla). H2, H4, H5, H6 y H7 corregidos. H8 y H9 quedan como están, porque están justificados |
| B6 | `boundary-reviewer` | Sin bloqueantes. Un hallazgo menor, el texto «ola 4» en el script, corregido |
| B7 | `contract-drift-reviewer` | Sin bloqueantes. Corregidos: el E2E de reintento, el reenvío de null, «Restringido por tu rol» y los enlaces a la ficha. El catálogo y los techos de la 233, verificados contra las constantes |
| B8 | `sec-eng` | GO condicionado, con D-3 revisado expresamente. SEC5-01 (alta) corregido con su prueba de integración. SEC5-02 a SEC5-05 y SEC5-07 corregidos. SEC5-06 queda como riesgo (ver abajo) |

La tanda de correcciones no volvió a pasar por los revisores. B9 midió su resultado.

### Pruebas B0 → B9

B0 y B9 corrieron el 2026-12-03 en serie, con `--maxWorkers=1` y sin Turbo. B0 sobre `8ad9748f`; B9 sobre el árbol de la ola, antes del commit. La integración usó `iwana_it_g7_ola5`, en la 233 tras B1, sin Redis.

| Paquete | Suites | Tests que pasan | Fallan | Skipped |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 72 → 72 | 972 → 972 | 0 → 0 | 0 → 0 |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 | 0 → 0 |
| `@iwana/api` | 707 → 711 | 9917 → 10063 | 0 → 0 | 11 → 11 |
| `@iwana/portal` | 480 → 482 | 5874 → 5911 | 0 → 0 | 1 → 1 |
| Integración PostgreSQL api | 147 → 147 | 1173 → 1176 | 18 → 16 | 36 → 36 |
| Integración PostgreSQL db | 98 → 99 | 414 → 423 | 4 suites → 4 suites | 0 → 0 |

- **Rojos, todos de B0:**
  - `retention-expiry*` (12 tests);
  - claves PII del entorno local: `crm-personal-data-erasure.prospect` y `migration-uisp-users`;
  - suites que exigen `DB_NAME=test`: api `tenant-active-at-close.activation` y `platform-access-settings`, y db 029, 031, 037 y 038.
- **Fallo de B0 resuelto:** `ola3-access-keys` pasa, porque la base quedó migrada al último commit.
- **Cobertura unitaria** (líneas): access-control 88,7 %, `crm/contracts` 90,5 %, `crm/expedientes` 92,7 %, `crm/attributions` 84,2 %, CRM total 87,3 %.
  - Ramas bajo 80 %: access-control, `attributions.service` (no tocado), `quotes.controller` y los proveedores de búsqueda del portal.
- **Typecheck y lint:** en verde en shared, db, api y portal, con 0 errores.
- **PII en logs:** la ola no añade `logger.` ni `console.`.
- **233:** 9 de 9 en integración, con `up` y `down` probados. `migration-order.spec.ts` en verde.
- **Script de pendientes:** `node --test`, 11 de 11.
- **Contra `iwana_it_g7_ola5`:**
  - `db:adr120:ola5-pending`: `aplicada_233: true`, `marcados: 0`;
  - `db:adr120:cross-category-count`: `distintas: 0`.
- **Tamaño frente a `8ad9748f`, sin docs:** 97 archivos, +3691 / −7541. Sin el fixture de la foto (+1027 / −6251) son 96 archivos, +2664 / −1290.

### Atajos con límite

- La 233 depende de que la API arranque de nuevo para vaciar la caché de permisos.
- `access_crm_keys_backup_233` queda en cada tenant.
- `ExecutionOrderContractController` queda fuera de D-3 de forma expresa (SR5-02): muestra la cédula para verificar la firma y ya se audita.

### Deuda nueva y backlog

- **Alta (riesgo para la ola 7):** `stratumEvidenceMediaId` sigue en las respuestas porque el portal lo usa. `GET /media/:id/signed-url` (`media.controller.ts:118`) entrega el archivo sin exigir `address.read` (SEC5-06).
- **Media:**
  - los soportes de identidad no exigen `document.read` (P5-3);
  - `fileName` y `note` de los soportes quedan sin grupo;
  - la búsqueda de oportunidades por documento exacto sigue sin condición y queda para `lookup` en la ola 7 (P5-4);
  - los perfiles propios de técnico y contador pierden las 6 rutas;
  - el tablero de inicio del portal decide por rol y puede recibir 403 en tarjetas;
  - el seed E2E de privacidad deja a AUDITOR sin `crm.expedientes.manage`;
  - el municipio de `ContractCard` y del servicio principal no distingue «restringido» de «vacío».
- **Baja:**
  - el bootstrap muestra atribución y responsabilidad con solo `read`;
  - las tablas de acciones por estado están duplicadas en `ContractCard` y `ContractDetailDrawer`;
  - el detalle de servicio no tiene puerta propia;
  - hay andamiaje de rol sin efecto en `crm-blocked-mutations`;
  - los controladores desmontados (contactos, oportunidades, potenciales, reseñas) siguen con las claves antiguas.

### Despliegue al estable (pendiente)

1. Push y G6.5 antes de desplegar, porque la 233 traduce claves y crea suspensiones. El push lo ordena el usuario.
2. Antes de migrar, correr `pnpm db:adr120:ola5-pending` por tenant (SR5-05). Un tenant con código 2 no recibe el retiro de techos hasta que su administrador confirme los casos. El conteo del estable, sin PII, se anota aquí.
3. Migrar y reiniciar la API para vaciar la caché de permisos. Después, `pnpm db:adr120:cross-category-count` debe dar 0 en cada tenant.
4. Correr los E2E tocados: conversión, expedientes, búsqueda global, gestión comercial y privacidad fase 1b.

### Cierre

- **Qué se omitió:** los E2E, que no se ejecutaron, y la verificación en el navegador.
- **Qué no se verificó:**
  - la 233 y el script contra datos reales del estable;
  - las suites que exigen `DB_NAME=test` o Redis;
  - una segunda pasada de los revisores sobre la tanda de correcciones.
- **Riesgo que queda:**
  - el negocio puede necesitar los campos de la diferencia 6 en NOC, SALES o AUDITOR, y se recuperan con las claves de la tabla;
  - la descarga de la evidencia de estrato por `media` hasta la ola 7.

## Ola 6 — Comercial e impuestos

- **Encargo:** [PROMPT-MOD00-PERMISO-UNICO-OLA6-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA6-v1.0.md). Plan: sección «Ola 6».
- **Migración tenant:** **234**.
- **Rama:** rebasada sobre `main` en `69afca36`. Tiene un commit local, sin push.
- **Base de integración:** la propia, `iwana_it_g7_ola6`.

### Qué entró

- **B1, claves y 234.**
  - **8 claves nuevas**, una por techo:
    - `commercial.offers.read`, `commercial.prices.read`, `commercial.compatibility.read` y `commercial.pricing.manage`;
    - `taxation.read`, `taxation.manage`, `taxation.definitions.delete` y `taxation.simulate`.
  - `commercial.catalog.manage` cambia de significado: pasa a ser solo la estructura del catálogo y queda solo para ADMIN. ACCOUNTANT la cambia por `pricing.manage`. `commercial.catalog.read` conserva su significado.
  - Ninguna clave expone datos personales. Las descripciones siguen SR6-03; por ejemplo, la de `taxation.manage` dice que cambia lo que se aplica al facturar.
  - La 234 trae:
    - el catálogo;
    - las plantillas, con `ADDED` y `REMOVED`;
    - la traducción de perfiles por unión, como en la 233. `catalog.manage` sale de todo perfil que no es plantilla;
    - la suspensión por usuario de las 10 claves (`OLA6_234_CEILINGS` = `SUSPENSION_CEILINGS`, SR6-01 y SEC5-01);
    - el respaldo `access_commercial_keys_backup_234`;
    - un `down` con `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN`.
  - Script nuevo: `pnpm db:adr120:ola6-pending`.
- **B2 y B3, retiro del techo.**
  - Los 52 handlers declaran `@Permissions`.
  - Los 9 controladores usan `AudienceGuard`, `PermissionsGuard` y `@TenantAudience(SYSTEM_ADMIN)`. `IWANA_SUPPORT` sigue fuera.
  - Se borraron `commercial-roles.ts` y `taxation-roles.ts`. `taxation.module.ts` importa `AccessControlModule`.
  - La foto suma 103 diferencias admitidas, todas de metadatos. **Ningún `allowed` cambia** en las 555 rutas; lo comprobó AI-EM-ARCH, aparte de la spec.
  - El gate de autoridad pasa de 89 a 70 pendientes y su tope baja a 70.
- **B4, portal.**
  - `commercial-access.ts` sustituye las decisiones por rol de `CommercialClient`, `RulesSettingsClient` y las navegaciones de comercial y de reglas.
  - En plan, producto y servicio, el precio va con `pricing.manage` y la estructura con `catalog.manage`, sin escrituras parciales (`catalog-access.ts`).
  - Sin `taxation.read`, el simulador no pide las definiciones.
  - Los mocks de 5 E2E pasan a `COMMERCIAL_TAX_ADMIN_PERMISSIONS`.
  - No se editaron `TaxCatalogManager.tsx` ni `TaxApplicationRulesManager.tsx`, que `main` cambió en `36ec3978`.

### Decisiones tomadas durante la ola (AI-EM-ARCH)

| Decisión | Motivo |
| --- | --- |
| SR6-01 con la opción (b): suspensión por usuario, en lugar del conteo con `[BLOQUEO]` | Tras el rebase, la 230 ya estaba en `main`. Es la opción que propuso `sec-eng` |
| Traducción por unión más suspensión (patrón de la 233), no por intersección (ola 1) | Mismo resultado de acceso y un solo patrón vigente |
| SR6-02: caché resuelta con el vaciado al arrancar el API | Mecanismo de la ola 2. El tope residual es el TTL de 60 s si Redis falla al arrancar |
| Simulador sin definiciones cuando falta `taxation.read`, en lugar de dar `read` a SALES | Dar `read` a SALES sería ganar acceso. Antes de la ola, SALES ya recibía 403 en esa lectura |

### Diferencias de acceso

1. **API:** ninguna en `allowed`.
2. **Gate:** 19 handlers de impuestos y del alias salen de pendientes.
3. **Portal (UI-1):**
   - ACCOUNTANT ve la edición de precios y promociones, que el API ya le permitía.
   - SUPPORT y AUDITOR ven Reglas, en la pestaña de compatibilidad.
   - SALES ya no ve las pestañas de impuestos y aplicación, en las que el API le daba 403. Solo ve el simulador.
4. **Suspensiones D7.4:** quien recibe una clave de la ola por cualquier perfil y no está en el techo queda suspendido hasta que se confirme. En desarrollo hay 0.

### Revisiones

| Bloque | Veredicto | Resultado |
| --- | --- | --- |
| G-2, `sec-eng` sobre el encargo | GO condicionado | SR6-01 a SR6-03 incorporadas |
| B5, `test-change-reviewer` | Sin regresión | Trinquete de 89 a 70 y E2E sin ajustar: corregidos |
| B6, `boundary-reviewer` | Sin violaciones | — |
| B7, `contract-drift-reviewer` | Con deriva | Precio en producto y servicio, mocks E2E, simulador y JSDoc: corregidos. Selectores que leen `catalog.read`: deuda baja |
| B8, `sec-eng` | GO | BL6-01 y BL6-02 al backlog |

Una vez aplicadas las correcciones de B5 y B7, los revisores no hicieron una segunda pasada.

### Pruebas B0 → B9

En serie, `--maxWorkers=1`, sin Turbo ni E2E. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos en B9 |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 72 → 72 | 972 → 972 | 0 → 0 | 0 |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 | 0 |
| `@iwana/api` | 711 → 713 | 10063 → 10126 | 11 → 11 | 0 |
| `@iwana/api` (solo `*.arch.spec.ts`) | 15 → 15 | 160 → 161 | 0 → 0 | 0 |
| `@iwana/portal` | 482 → 485 | 5912 → 5937 | 1 → 1 | 0 |
| `@iwana/api` integración PostgreSQL | 147 → 148 | 1217 → 1221 | 36 → 36 | Las 2 de entorno de B0 |
| `@iwana/db` integración PostgreSQL | 99 → 100 | 423 → 430 | 0 → 0 | Las 4 de entorno de B0 |
| `adr120-ola6-pending-confirmation.test.mjs` | — | 3 | 0 | 0 |

- Typecheck y lint de api, db, shared y portal: exit 0, sin errores.
- La 234 tiene `up → down → up` probado en su integración.
- Sin `any` nuevo y sin PII en logs.
- Diff de la ola: 60 archivos modificados (+1229, −528) y 15 nuevos (2061 líneas).

### Atajos con límite

- El `down` de la 234 restaura en las dos claves redefinidas los textos de la 119, no los anteriores a la ola.

### Deuda nueva y backlog

| Severidad | Deuda |
| --- | --- |
| Baja | BL6-01, transversal de la 230 a la 234: la suspensión ignora los perfiles y las asignaciones inactivos. Un perfil reactivado después de la migración gana la clave sin confirmarla. Se corrige en una ola de mantenimiento |
| Baja | El botón de borrar una definición tributaria usa `taxation.manage`. Separarlo con `definitions.delete` exige tocar `TaxCatalogManager.tsx` |
| Baja | Los selectores de promociones, combos y compatibilidad leen `GET /commercial/catalog` (`catalog.read`). Solo falla en un perfil propio sin esa clave |
| Baja | `CommercialAlertsStrip` puede enlazar a Reglas a quien no las ve. Llega a la página restringida, no a un 403 |
| Baja | El aviso del simulador sin definiciones necesita revisión de `system-vocabulary-review` |
| Baja | `createdBy`, el uuid del empleado, sale en precios, promociones y reglas tributarias. Es un seudónimo |

### Despliegue al estable (pendiente)

1. Push y G6.5 antes de desplegar, porque la 234 traduce claves y crea suspensiones. El push lo ordena el usuario.
2. Antes de migrar, correr `pnpm db:adr120:ola6-pending` por tenant. Cuenta también los usuarios ACCOUNTANT o SALES sin su plantilla estándar, que perderían impuestos o el simulador.
3. Migrar y después arrancar el API, que vacía la caché. Luego, `pnpm db:adr120:cross-category-count`.
4. Rollback (BL6-02): revertir primero el código y después correr el `down` de la 234, como en la 233.
5. Los E2E de comercial, reglas y simulador los corre el CI.

### Cierre

- **Qué se omitió:** los E2E, la cobertura (`test:coverage`) y la verificación en el navegador.
- **Qué no se verificó:**
  - la 234 y el script contra datos reales del estable;
  - las suites que exigen `DB_NAME=test` o Redis;
  - una segunda pasada de los revisores sobre las correcciones.
- **Riesgo que queda:**
  - BL6-01;
  - un tenant con ACCOUNTANT o SALES sin plantilla estándar, que lo detecta el paso 2.

## Ola 7 — Gobierno y transversales

- **Encargo:** [PROMPT-MOD00-PERMISO-UNICO-OLA7-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA7-v1.0.md), con las claves congeladas v1.0, SR7-01 a SR7-13 y la matriz de dispatch. Plan: sección «Ola 7».
- **Migración tenant:** **235**.
- **Rama:** rebasada sobre `main` en `410ea3b6`. Tiene un commit local, sin push.
- **Base de integración:** la propia, `iwana_it_g7_ola7`.

### Qué entró

- **B1, claves y 235.**
  - **17 claves nuevas:**
    - usuarios: `users.export`, `users.security.read` y `users.data.manage`;
    - configuración: `settings.priority.read`;
    - auditoría: `audit.logs.read` y `audit.logs.export`;
    - empresa: `tenant.read`, `tenant.summary.read`, `tenant.profile.manage`, `tenant.settings.manage` (`ADMIN_ONLY`), `tenant.branding.manage`, `tenant.catalog.manage` y `tenant.coverage.manage`;
    - archivos: `media.generic.read`;
    - terceros: `parties.read` y `parties.manage`.
  - `users.read` sale de las plantillas SUPPORT, HR y AUDITOR. `access.permissions.read` y `access.profiles.read` salen de la de AUDITOR (D7.2).
  - La 235 trae:
    - el catálogo y las plantillas;
    - la suspensión por usuario de `users.read` y de las lecturas de access-control fuera del techo (D7.4);
    - ninguna traducción a las claves nuevas (SR7-11);
    - el respaldo fila a fila y un `down` que se niega si un administrador ya escribió una clave nueva.
  - Script nuevo: `pnpm db:adr120:ola7-pending`.
- **B2, API.**
  - D-1: las lecturas de usuarios se deciden por permiso. La plataforma se reconoce por `actor.type` (SR7-01).
  - D-2: ruta nueva `PATCH /users/:id/profile` con `users.data.manage`, para una lista cerrada de campos (SR7-02 y SR7-03). Cualquier otro campo, aunque llegue en `null`, da 403 `USER_GOVERNANCE_FIELD_FORBIDDEN`. `avatarUrl` solo admite http y https.
  - D-3 (SR-10): los campos de seguridad salen solo con `users.security.read`. Aplica a ficha, listado, `/search`, POST y PATCH, exportación, búsqueda del portal y permisos efectivos (SEC7-01). Filtrar u ordenar por ellos sin la clave da 403. La exportación tiene su propia clave, `users.export`.
  - D-5 (SR-13): `PATCH tenants/me/settings` queda como gobierno (`ADMIN_ONLY`), porque activa el MFA para todo el tenant.
  - D-6: la firma y el borrado de media pasan a lista blanca. **Cierra SEC5-06.**
- **B3, P-5 con la opción A, SEC-1 y SEC-3.**
  - La plataforma conserva la lectura, y el alta y la edición de usuarios que no son ADMIN, con todas las barreras del tenant:
    - D3.2 y E-01, reconocidos por `actor.type`;
    - el techo de anti escalada `ASSIGNABLE`, también en la masiva (SR7-08);
    - el último ADMIN y el principal.
  - **Ruta nueva `POST /tenants/:id/admin-recovery`**, con `@PlatformAudience(SYSTEM_ADMIN)`. Se describe en `RUNBOOK-TENANT-PROVISIONING-v1.0.md`. Lleva:
    - motivo de 20 a 500 caracteres y TOTP del operador, que no se reutiliza;
    - `Idempotency-Key` de 128 caracteres como máximo;
    - throttle atómico de 3 intentos cada 10 minutos;
    - `pg_advisory_xact_lock` por tenant;
    - el estado final de SR7-06;
    - auditoría en la plataforma y en el tenant, dentro de la transacción;
    - aviso por correo a los ADMIN, sin la credencial.

    El alias `regenerate-admin-credentials` queda deprecado: usa el mismo handler y el mismo cuerpo (SR7-07).
  - **SEC-1:** la cola `users-bulk-create` se firma con HMAC-SHA256 sobre el payload completo. Lleva etiqueta de dominio, emisión con antigüedad máxima, `schemaName` derivado y falla cerrado (SR7-09). La canonicalización está en `@iwana/shared`; la firma, en el API.
  - **SEC-3 (SR7-10):** el último ADMIN se protege con un bloqueo por tenant en PATCH, DELETE y en la recuperación. Responde 409 a cualquier actor.
- **B4, retiro de techos.**
  - 46 rutas pierden `@Roles`. Conservan `@Roles(ADMIN)` las de `users.manage`, las escrituras de access-control y `PATCH tenants/me/settings`.
  - `PermissionsGuard` llega a audit, configuration, media, parties y tenant (SR7-12).
  - Los controladores de auditoría pasan a `audit-http.module.ts` para no crear el ciclo `AuditModule`↔`AccessControlModule`.
  - El gate de autoridad baja de **70 a 31 pendientes**: quedan los 30 de WFM y `POST /portal/search`, que pasan a la ola 8.
  - `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP` queda vacío y el contrato de búsqueda pasa a la versión 4.
- **B5, portal y web.**
  - **Portal:** el menú «Usuarios», Usuarios, Accesos, Marca, la ficha de empresa, el historial y los avisos de auditoría, y el grupo «usuarios» de la búsqueda se deciden por permiso. El CSV tolera que falten los campos de seguridad.
  - **Web:** la consola de plataforma no ofrece acciones sobre usuarios ADMIN. La recuperación pide motivo y TOTP, y muestra la clave temporal una sola vez. Los E2E y los scripts pasan a `admin-recovery`, con el helper `scripts/lib/tenant-admin-recovery.mjs`.

### Decisiones tomadas durante la ola

| Decisión | Quién | Motivo |
| --- | --- | --- |
| P-5: opción A, «barreras + recuperación» | Usuario responsable, 2026-12-03 | Cierra la excepción reconocida rompiendo lo mínimo de `apps/web`. Registrado en PRD-MOD00 §4.3.5 |
| P5-4: opción A', la plantilla de AUDITOR recibe `crm.subscribers.lookup` | Usuario responsable, 2026-12-04 | AUDITOR conserva la búsqueda por documento sin ganar la búsqueda por identificador, porque no tiene `list` |
| A1: la recuperación admite `SUSPEND` y `DEMOTE` sobre un ADMIN que no es el principal | Usuario responsable, 2026-12-04 | Contiene a un ADMIN comprometido sin tocar E-01 |
| `PATCH /users/:id/profile` como ruta propia, en lugar de un PATCH mixto | AI-EM-ARCH, por SR7-02 | El PATCH mixto rompía la regla 3 del gate y el decorador «cualquiera de» es del suscriptor |
| `PATCH tenants/me/settings` entero `ADMIN_ONLY`, sin dividir por campo | AI-EM-ARCH | Hoy solo lo usa ADMIN y nadie pidió delegarlo |
| Ciclo de auditoría resuelto con un módulo HTTP propio, no registrado como excepción | AI-EM-ARCH, por B7 | AGENTS.md prohíbe los ciclos |
| `LAST_ADMIN_ACCESS_LOCKOUT` pasa de 403 a 409 en PATCH y en DELETE | AI-EM-ARCH | Mismo error en las dos rutas, con el bloqueo por tenant |
| E2E vivos: tras la recuperación se limpia el MFA del ADMIN efímero | `sr-qa` | La recuperación exige MFA (SR7-06). Es un atajo solo de prueba |

### Diferencias de acceso (foto congelada)

1. **Suspensiones D7.4:** `users.read`, `access.permissions.read` y `access.profiles.read` fuera del techo. En la base de desarrollo hay 0.
2. **Exportación:** sin `users.security.read` no salen los campos de seguridad, y nunca salen `tenantId` ni `deletedAt`.
3. **P-5:** la plataforma pierde en `/users` lo de nivel ADMIN y gana la ruta de recuperación.
4. **Media:** `signed-url` y el borrado solo sirven usos genéricos.

En `allowed` no cambia nada. La foto suma 125 diferencias de metadatos (`@Roles`, `@Permissions` y guards) más la ruta nueva `PATCH /users/:id/profile`.

### Revisiones

| Bloque | Veredicto | Resultado |
| --- | --- | --- |
| G-2, `sec-eng` sobre el encargo | GO condicionado | SR7-01 a SR7-13 incorporadas |
| B6, `test-change-reviewer` | Con hallazgos | H1 corregido: la consola web ofrecía guardar sobre un ADMIN. H2 a H5 corregidos con pruebas |
| B7, `boundary-reviewer` | GO condicionado | Ciclo de módulos, revocación por el puerto de auth, lectura del principal bajo bloqueo y comentario: corregidos |
| B7, `contract-drift-reviewer` | Con deriva | M-1 a M-4 y m-1 a m-4 corregidos: versión 4 de la búsqueda, `avatarUrl` y etiquetas de módulo |
| B8, `sec-eng` | GO condicionado | SEC7-01 a SEC7-06 corregidos. SEC7-07 aceptado: la auditoría de plataforma por mejor esfuerzo es el patrón previo del interceptor |

Una vez aplicadas las correcciones, los revisores no hicieron una segunda pasada.

### Pruebas B0 → B9

Corrida del 2026-12-03/04 en serie, con `--maxWorkers=1` y sin Turbo ni E2E. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos en B9 |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 72 → 73 | 972 → 975 | 0 → 0 | 0 |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 | 0 |
| `@iwana/api` | 713 → 720 | 10126 → 10314 | 11 → 11 | 0 |
| `@iwana/api` (solo `*.arch.spec.ts`) | 15 → 15 | 161 → 170 | 0 → 0 | 0 |
| `@iwana/portal` | 485 → 488 | 5937 → 5975 | 1 → 1 | 0 |
| `@iwana/web` | 46 → 46 | 416 → 425 | 0 → 0 | 0 |
| `@iwana/api` integración PostgreSQL | 148 → 150 | 1221 → 1235 | 36 → 36 | Las 2 de entorno de B0 |
| `@iwana/db` integración PostgreSQL | 100 → 101 | 430 → 437 | 0 → 0 | Las 4 de entorno de B0 |
| `pnpm test:tooling` | — | 359 | 0 | 0 |

- **Rojos de entorno:** son los de las suites que exigen `DB_NAME=test`.
  - api: `platform-access-settings` y `tenant-active-at-close`;
  - db: 029, 031, 037 y 038.
- **Inestable fuera del diff:** `CalendarSiteHoursPanel.spec.tsx` falló una vez en la corrida de corrección del portal. Pasó aislada dos veces y también en B9.
- **235:** 7 de 7 en integración, con `up → down → up` probado y el `down` que se niega si hay una clave nueva escrita.
- **Typecheck y lint:** shared, db, api, worker, portal y web con exit 0 y sin errores. `sync:agents:check` y `sync:mcp:check` en verde.
- **Cobertura unitaria focal (líneas / ramas):** users 90,7 / 84,9; access-control 88,7 / 71,5; tenant 81,7 / 71,4; audit 91,4 / 66,3. `tenant-admin-recovery.service`: 99,1 / 90,9. Las ramas de access-control, tenant y audit quedan bajo el 80 %.
- **PII en logs:** se añaden 3 `logger`, que solo registran `jobId`, `tenantId` y el error resumido. El motivo, la clave temporal y el TOTP no se loguean.
- **Scripts contra `iwana_it_g7_ola7`:**
  - `db:adr120:ola7-pending`: `aplicada_235: true`, `marcados: 0`;
  - `db:adr120:cross-category-count`: `total: 0`.
- **Tamaño del cambio:** 192 archivos, +11126 / −2672, con docs y foto incluidos. Sin docs ni foto son 188 archivos, +10957 / −2654.

### Atajos con límite

- `// atajo:` si `setPrincipalAdminUserId` falla tras el commit al crear un ADMIN, el reintento recibe 409 `NOT_APPLICABLE`.
- El throttle de la recuperación es un contador propio en Redis, porque el throttler global corre antes de la autenticación.
- `access_governance_keys_backup_235` queda en cada tenant.
- El helper E2E limpia el MFA del ADMIN efímero tras la recuperación, solo en tenants de prueba.

### Deuda nueva y backlog

| Severidad | Deuda |
| --- | --- |
| Media | **SEC7A1-01:** `SUSPEND` y `DEMOTE` no cortan el access token en curso, que sigue vivo hasta `JWT_ACCESS_EXPIRATION` (15 min por defecto). El runbook lo avisa. El arreglo es backlog de sr-backend: una marca `revoked-after` por usuario en Redis, que `JwtStrategy` compruebe |
| Media | La consola web ya ofrece «Contener a un administrador» (`AdminContainmentDialog`), pero el diálogo no pagina: lista hasta 20 ADMIN. Un ADMIN en `PENDING_VERIFICATION` se puede elegir, y es la API la que decide. La consola web suma 47 suites y 437 tests, con 0 skipped |
| Media | Los roles propios con `crm.expedientes.list` y sin `crm.subscribers.lookup` pierden la búsqueda por documento. `db:adr120:ola7-pending` los cuenta en `pierden_busqueda_documento`, y el administrador del tenant decide |
| Baja | SEC7A1-03, parte H-5: `transferPrincipalAdmin` no toma el bloqueo de gobierno |
| Baja | Para quien tiene `canSeeBlocked`, la búsqueda por documento de expedientes sigue mostrando al titular bloqueado. En suscriptores, SR-12 lo oculta a todos |
| Baja | `DEMOTE` solo admite categorías internas |
| Media | Los specs vivos E2E y el provisionamiento operativo solo se probaron con la API simulada. Exigen `E2E_PLATFORM_TOTP_SECRET` |
| Baja | Las ramas de access-control, tenant y audit quedan bajo el 80 %, en la medición focal |
| Baja | `@iwana/ui` no tiene Textarea, y el motivo de la recuperación usa un elemento propio (ds-owner) |
| Baja | Las etiquetas «Historial de cambios», «Empresa», «Archivos», «Terceros», «Red» y «Datos personales» del editor de perfiles están sin revisar por prod-ux |
| Baja | `resetPassword` revoca tokens con `manager.update(RefreshToken)` en lugar del método nuevo de `AuthService` |
| Baja | `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP` sigue exportado y vacío |
| Baja | De sec-eng (G-2): la evidencia de OT con bucket público, el nombre actual del actor en la auditoría, y la finalidad de `audit.logs.read` sobre los deltas saneados |

### Despliegue al estable (pendiente)

1. Push y G6.5 antes de desplegar, porque la 235 cambia plantillas y crea suspensiones. Según la memoria del proyecto, el push se hace al terminar todas las olas, y lo ordena el usuario.
2. Definir `INTERNAL_QUEUE_SIGNING_KEY` y vaciar la cola `users-bulk-create` antes de desplegar: un trabajo sin firma se descarta.
3. Antes de migrar, correr `pnpm db:adr120:ola7-pending` por tenant. También hay que contar los usuarios internos sin plantilla (SR7-13): pierden `tenants/me`, `settings-sections`, `signed-url` y `audit-logs`. El conteo se anota aquí, sin PII.
4. Migrar y arrancar el API, que vacía la caché. Después, `pnpm db:adr120:cross-category-count`.
5. Los operadores de plataforma necesitan su MFA activo para usar la recuperación.

### Cierre

- **Qué se omitió:** E2E, verificación en el navegador, y una segunda pasada de los revisores sobre las correcciones.
- **Qué no se verificó:**
  - la 235 y los scripts contra datos reales del estable;
  - las suites que exigen `DB_NAME=test`;
  - el aviso por correo de la recuperación, con un SMTP real.
- **Riesgo que queda:** el margen de hasta 15 minutos de SEC7A1-01.

### Ampliación del 2026-12-04: P5-4 (opción A') y A1

El usuario decidió las dos deudas escaladas, y las dos entran en la ola en un commit sobre `39f53354`.

- **P5-4 (D-8bis).**
  - **Expedientes:** `GET /crm/expedientes?documentNumber=` responde 403 si falta `crm.subscribers.lookup`. Con la clave, consume el contador de RF-ACC-33, que se extrajo a `consumePersonalIdentifierLookup` y comparte con suscriptores. Además, audita `SubscriberLookup` con `surface: 'crm.expedientes.search'`, también cuando no hay resultados.
  - **Oportunidades del portal:** sin la clave, el proveedor no compara el documento. Con ella, audita con `surface: 'portal.search'`.
  - **Pantalla del portal:** oculta el filtro por documento a quien no tiene la clave.
  - **Migración 235:** la plantilla de AUDITOR recibe la clave, con `down` simétrico y respaldo `ADDED`.
  - **Foto:** no cambia, y ninguna categoría gana ni pierde `searchModes`.
  - **Pruebas:** AUDITOR conserva y audita la búsqueda en las dos superficies, y sigue sin la búsqueda por identificador.
- **A1 (D-7 4bis).**
  - **Cuerpo de la petición:** `POST /tenants/:id/admin-recovery` admite `action` `SUSPEND` o `DEMOTE`, con `targetUserId` y `targetCategory`. Lleva los mismos controles que la recuperación. Sin `action` se comporta como antes, y el alias deprecado rechaza las acciones nuevas.
  - **Invariantes:** si la acción dejaría al tenant sin ADMIN activo, responde 409. El principal también da 409, y se lee con `FOR UPDATE` bajo el bloqueo.
  - **`DEMOTE`:** desactiva todas las asignaciones, incluidos los roles propios, y asigna solo la plantilla destino, sin levantar suspensiones.
  - **Runbook:** gana la sección «Contener a un ADMIN comprometido».
  - **sec-eng:** dio GO condicionado. SEC7A1-02, 03, 04, 05 y 07 están corregidos. El código de SEC7A1-01 y el bloqueo de `transferPrincipalAdmin` quedan como backlog.

**Pruebas de la ampliación (B9 repetido).** Todo corrió en serie, con `--maxWorkers=1` y bajo `flock`. `Tests` cuenta solo los que pasan.

| Paquete | B0 | B9 previo | B9 nuevo |
| --- | --- | --- | --- |
| shared | 72 / 972 / 0 | 73 / 975 / 0 | 73 / 975 / 0 |
| db | 95 / 498 / 0 | 95 / 498 / 0 | 95 / 498 / 0 |
| api | 713 / 10126 / 11 | 720 / 10314 / 11 | 722 / 10357 / 11 |
| api, solo arquitectura | 15 / 161 / 0 | 15 / 170 / 0 | 15 / 170 / 0 |
| portal | 485 / 5937 / 1 | 488 / 5975 / 1 | 488 / 5977 / 1 |
| web | 46 / 416 / 0 | 46 / 425 / 0 | 46 / 425 / 0 |
| integración api | 148 / 1221 / 36 | 150 / 1235 / 36 | 150 / 1241 / 36 |
| integración db | 100 / 430 / 0 | 101 / 437 / 0 | 101 / 437 / 0 |
| `test:tooling` | — | 359 | 361, más 1 skipped |

- **Ampliación sin pruebas de BD reales:** el test skipped de `test:tooling` es el del script contra PostgreSQL, que solo corre con `IWANA_DB_INTEGRATION_AVAILABLE`. Corre aparte y pasa.
- **Rojos:** en integración api y db solo quedan los de entorno de B0.
- **Regresión corregida:** el primer B9 repetido detectó una, en la prueba de hermeticidad: el spec de A1 usaba `LIKE … INCLUDING ALL`. Se corrigió, y el subconjunto de arquitectura (170 de 170) y la integración de admin-recovery (11 de 11) volvieron a correr.
- **Gates en verde:**
  - typecheck y lint de los 6 paquetes;
  - la foto y `permission-authority.baseline.json`, sin cambios;
  - sin PII en logs;
  - `db:adr120:ola7-pending`: `marcados: 0`;
  - `cross-category-count`: `total: 0`.
- **Cobertura (líneas / ramas):**

  | Alcance | Líneas | Ramas |
  | --- | --- | --- |
  | users | 90,4 % | 85,3 % |
  | crm/expedientes | 91,6 % | 80,7 % |
  | `tenant-admin-recovery.service.ts` | 99,4 % | 91,7 % |
  | crm/portal-search (módulo) | 50,6 % | 21,3 % |

  La baja de portal-search viene de proveedores que este cambio no toca. `opportunities-portal-search.provider.ts` tiene 100 % de líneas y 79,2 % de ramas.

## Ola 8 — WFM y búsqueda global del portal

- **Encargo:** [PROMPT-MOD00-PERMISO-UNICO-OLA8-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA8-v1.0.md) v1.1, con las claves congeladas, D-1 a D-8, SR8-01 a SR8-12 y la matriz de dispatch. Plan: sección «Ola 8».
- **Migración tenant:** **236**.
- **Rama:** `claude/adr120-ola8-c83f74`, rebasada sobre `main` en `63b94c94`. Un commit local, sin push.
- **Base de integración:** la propia, `iwana_it_g7_ola8`.

### Qué entró

- **B1, claves.** 7 claves nuevas: `wfm.dispatch.read`, `wfm.dispatch.manage`, `wfm.visit_requests.read`, `wfm.visit_requests.manage`, `wfm.planning.read`, `wfm.eventualities.manage` y `portal.search.use`. `wfm.work_orders.execute` se amplía a NOC y SUPPORT. `wfm.schedule.read` y `wfm.schedule.manage` se reutilizan. Las 35 rutas (33 de `wfm.controller.ts`, `GET subscribers/:id/upcoming-visits` y `POST /portal/search`) llevan `@Permissions` con la clave de la tabla del encargo, y `documentRoutePermissions` las publica en OpenAPI.
- **B2, 236.** Catálogo con `personalData` y finalidad (SR8-07), plantillas iguales a la constante, suspensiones D7.4 de las 10 claves con el mecanismo de la ola 2 (`SUSPENSION_CEILINGS` y `access_permission_suspensions`, SR8-04), vaciado de la caché y respaldo fila a fila con `down` que se niega si un administrador escribió una clave nueva (SR8-12). Script nuevo: `pnpm db:adr120:ola8-pending`, que sale con código 2 si marca a alguien.
- **B3, servicios y retiro de techos.**
  - D-1: las decisiones por rol de `work-orders`, `schedule-events`, `visit-requests` y `subscriber-upcoming-visits` pasan a permiso con `seesAllDispatch` y `managesAllDispatch` (`wfm-actor-permissions.ts`). `ensureActorCanAccessGlobalVisitRequests`, `ensureActorCanAccessEligibleAssignees` y el `RESTRICTED_ROLES` de upcoming-visits se retiran (SR8-01). Sin permisos en el request, alcance mínimo (SR8-08). Una prueba de arquitectura impide `actor.role` en `modules/wfm`.
  - **S-10 cerrado:** `POST /wfm/visit-requests` lleva `@SiteScopedPermissions({ from: 'body', key: 'organizationSiteId' })` y su entrada en `SITE_SCOPED_HANDLERS` (regla 5). El guard deja los permisos de empresa en `request.tenantEffectivePermissions`, sin mezclarlos con los de sede (SR8-02); la regla de origen y la redacción de los tres 409 de duplicado leen solo ese conjunto (SR8-03).
  - Las 35 rutas pierden `@Roles` y `RolesGuard`; queda `AudienceGuard`. `PORTAL_SEARCH_ROLES` se retira (D-8).
  - **El gate de autoridad baja de 31 pendientes a 0.** `pending` queda vacío en `permission-authority.baseline.json`.
- **B4, portal.** `components/scheduling/` decide por permiso, sin `UserRole`, con una prueba de arquitectura que lo fija. Las pestañas de suscriptor piden `dispatch.read` para las próximas visitas. La caja de búsqueda global sale de `portal.search.use`. «Nueva solicitud» exige `visit_requests.manage`, `operations.tasks.create` y `operations.tasks.manage`, porque el flujo crea la tarea, el evento y el vínculo. La configuración del calendario y las eventualidades operativas van por sus claves.
- **Corrección de B9:** `access_wfm_search_keys_backup_236` entra en el manifiesto de borrado de texto (2 columnas, `EXCLUIDA`) y `EXPECTED_MANIFEST_SIZE` pasa a 849.

### Decisiones tomadas durante la ola

| Decisión | Quién | Motivo |
| --- | --- | --- |
| P-1: CONTRACTOR conserva `wfm.schedule.read` (dirección de sus visitas asignadas) | AI-EM-ARCH | Manda la equivalencia de D7 |
| `POST /portal/search` entra en la ola 8 con `portal.search.use` | AI-EM-ARCH | Dejar `pending` en 0; equivalente a `PORTAL_SEARCH_ROLES` |
| Suspensión por el mecanismo de la ola 2, sin una segunda implementación | AI-EM-ARCH, por SR8-04 | Un solo punto de filtrado en `EffectivePermissionsService` |
| «Nueva solicitud» exige también las dos claves de tareas | AI-EM-ARCH, por B7 | El flujo llama a `tasks.create`, `events.create` y `link-schedule-event`; con solo `schedule.manage` el botón daba 403 |
| Reversibilidad de la 236 por la prueba de integración `up → down → up` | AI-EM-ARCH | El revert por CLI lo bloquea `guard-bash`; mismo criterio que la ola 7 |

### Diferencias de acceso (foto congelada)

1. **Ninguna en `allowed`:** las 35 rutas conservan sus categorías.
2. **Metadatos:** `roles` y `RolesGuard` salen; `permissions` toma la clave; `POST /wfm/visit-requests` registra `siteScope: body.organizationSiteId`.
3. **Suspensiones D7.4 (no visibles en la foto):** las cubre la integración. En `iwana_it_g7_ola8` el script de pendientes da los resultados de «Pruebas».
4. **SR8-05, pérdida fuera de la foto:** suspender `wfm.schedule.read` quita también el resumen de visita en tickets (`tickets.service.ts`) y el enlace de visita de la OT (`execution-order-console-links.service.ts`) a categorías fuera de T-C con un perfil propio.
5. **SR8-11, riesgo residual:** las respuestas de WFM incrustan dirección, coordenadas, `customerDisplayName` y `subscriberId` sin los grupos `crm.subscribers.*`. **RF-ACC-32 no se declara cumplido** para WFM.

### Revisiones

| Bloque | Veredicto | Resultado |
| --- | --- | --- |
| G-2, `sec-eng` sobre el encargo | GO condicionado | SR8-01 a SR8-12 incorporadas |
| B5, `test-change-reviewer` | Con hallazgos | El doble `RequestTemplatePermissionsGuard` fijaba siempre `tenantEffectivePermissions`: ahora imita al guard real. «SALES lista la bandeja» pasa a 403 justificado por la foto (el 200 era un artefacto). Resto corregido |
| B6, `boundary-reviewer` | Sin bloqueantes | WFM no lee tablas de access-control; decide con los permisos del request. Un hallazgo preexistente (abajo) y uno menor solo en pruebas, corregido |
| B7, `contract-drift-reviewer` | Sin bloqueantes | Constante, 236 y `keys.json` iguales. 2 mayores y 5 menores en portal y OpenAPI, corregidos (incluido el flujo «Nueva solicitud») |
| B8, `sec-eng` | GO condicionado → **GO pleno** | SEC8-01 cerrado con una prueba de integración con guard y servicio reales sobre PostgreSQL. SEC8-02 va a «Despliegue». SEC8-03 al backlog |

### Pruebas B0 → B9

Corrida del 2026-12-04 en serie, con `--maxWorkers=1`, bajo `flock` y sin Turbo ni E2E. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos en B9 |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 73 → 73 | 975 → 975 | 0 → 0 | 0 |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 | 0 |
| `@iwana/api` | 722 → 726 | 10357 → 10522 | 11 → 11 | 0 |
| `@iwana/api` (solo `*.arch.spec.ts`) | 15 → 16 | 170 → 173 | 0 → 0 | 0 |
| `@iwana/portal` | 488 → 489 | 5977 → 6053 | 1 → 1 | 0 |
| `@iwana/api` integración PostgreSQL | 150 → 151 | 1241 → 1246 | 36 → 36 | Las 2 de entorno de B0 |
| `@iwana/db` integración PostgreSQL | 101 → 102 | 437 → 443 | 0 → 0 | Las 4 de entorno de B0 |

- **Rojo de la ola corregido:** `text-erasure-coverage` (847 frente a 849). Tras añadir la tabla al manifiesto, la suite pasa aislada (6 de 6) y las unitarias de `src/cli` también (15 suites, 196 tests). La integración api completa no se repitió.
- **Rojos de entorno:** los de las suites que exigen `DB_NAME=test` (api: `platform-access-settings` y `tenant-active-at-close`; db: 029, 031, 037 y 038).
- **236 por CLI (usuario, 2026-12-04, `iwana_it_g7_ola8`):** `--dry-run` limpio, revert de `AccessWfmSearchKeys2360000000236` en `tenant_test` y `migration:tenant:run` de vuelta, con paridad de 231 migraciones. Los `.env` se enlazan a la raíz del worktree porque la CLI los busca ahí; `DB_NAME` va en la misma línea.
- **236:** su spec de integración pasa, con `up → down → up` y el `down` que se niega si hay una clave nueva escrita. `ola8-access-keys.postgres.integration.spec.ts` pasa, con SEC8-01.
- **Typecheck y lint:** shared, db, api y portal con exit 0 y sin errores (warnings: db 5, api 6, portal 42, los mismos de B0).
- **Gates:** la foto y los tres gates de arquitectura de permisos pasan; `pending` en 0. Sin endpoints nuevos. Sin `logger` ni `console` añadidos en `apps/api` y `apps/worker`.
- **`pnpm test:tooling`:** 367 pasan y 2 skipped, ninguno de la ola 8. `adr120-ola8-pending-confirmation.test.mjs` pasa.
- **`db:adr120:ola8-pending` contra `iwana_it_g7_ola8`:** `aplicada_236: true`, `marcados: 0`. Las listas de suspensiones y de pérdida por plantilla (D-7, SR8-06) salen vacías.
- **Cobertura unitaria focal (líneas / ramas):** wfm 76,7 / 62,8; access-control 91,3 / 75,7. Por archivo tocado: `wfm-actor-permissions.ts` 100 / 100; `visit-requests.service.ts` 86,8 / 73,3; `work-orders.service.ts` 89,6 / 88,9; `schedule-events.service.ts` 73,6 / 63,2; `subscriber-upcoming-visits.service.ts` 47,1 / 52,2; `wfm.controller.ts` 87,5 / 23,5. Lo que hunde a wfm son puertos y adaptadores en 0 %, que la ola no toca y cubre la integración. No hay medición de B0 para comparar, ni de `pnpm test:coverage` global.
- **Tamaño del cambio:** ver «Cierre».

### Atajos con límite

- `access_wfm_search_keys_backup_236` queda en cada tenant, como las tablas de respaldo de la 225 a la 235.
- `apps/portal/src/test-utils/wfm-permissions.ts` copia a mano las plantillas WFM; si cambia la matriz, hay que ajustarlo.

### Deuda nueva y backlog

| Severidad | Deuda |
| --- | --- |
| Mayor (preexistente) | `visit-requests.service.ts` importa `ExpedienteService` de CRM. La ola no lo empeora (B6) |
| Media | SR8-11: WFM incrusta PII del suscriptor sin los grupos `crm.subscribers.*`; RF-ACC-32 sin cumplir |
| Media | H-11: el layout de Programación exige `schedule.read`, así que SALES no llega a `/pending-visits` aunque tenga `visit_requests.*` |
| Media | `PATCH visit-requests/:id/context` permite mover la sede |
| Baja | Dividir `dispatch.read` (por ejemplo `wfm.schedule.read_all`) |
| Baja | Motivos en texto libre que pueden ser datos de salud: ayuda en la UI, *requiere verificación con fuente oficial* |
| Baja | Correo del personal visible para CONTRACTOR en `eligible-assignees` |
| Baja | Escrituras de visitas y eventos sin auditoría |
| Baja | Código muerto idempotente de `requestFieldService`, al que aplicaría SR8-03 |
| Baja | Oráculo de `customerDisplayName` por `expedienteId` en el `POST` con sede |
| Baja | Un `dispatch.*` solo de sede se ve en la UI y el API responde 403 |
| Baja | SEC8-03: `SubscriberSupportTab` decide `canConfigurePqrOperatorCode` por `UserRole.ADMIN` (assurance) |
| Baja | `DashboardClient`, `nav-counters` y `dashboard-role-composition` siguen por rol |
| Media | Cobertura unitaria de wfm bajo el 80 % (76,7 % líneas). Dentro del diff, `subscriber-upcoming-visits.service.ts` (47,1 %) y `schedule-events.service.ts` (73,6 %); en ramas, `wfm.controller.ts` (23,5 %). Prioridad de `sr-qa` antes del merge a `main` |
| Baja | La celda de la agenda y el enlace desde CRM de «Nueva solicitud» no tienen prueba propia; solo el botón |

### Despliegue al estable (pendiente)

1. Push y G6.5 antes de desplegar, porque la 236 cambia plantillas y crea suspensiones. El push lo ordena el usuario, al terminar todas las olas.
2. **SR8-06:** antes de migrar, correr `pnpm db:adr120:ola8-pending` por tenant en el estable. Cuenta también la plantilla solo con sede, inactiva o vencida, y los usuarios de T-A que hoy entran a `GET visit-requests` o `upcoming-visits` con `schedule.read` de un perfil propio. **Si da más de 0, se escala antes de desplegar.** El conteo se anota aquí, sin PII.
3. **SEC8-02:** detener todas las instancias del API antes de migrar, para cerrar la ventana de caché de permisos de hasta 60 s.
4. Migrar y arrancar el API, que vacía la caché.

### Cierre

- **Tamaño del cambio:** 91 archivos, +5661 / −1067, con docs, prompts y foto incluidos.
- **Qué se omitió:** E2E, verificación en el navegador, la repetición completa de la integración api tras la corrección del manifiesto y una segunda pasada de B5 a B7.
- **Qué no se verificó:** la 236 y el script de pendientes contra datos reales del estable; las suites que exigen `DB_NAME=test`.
- **Riesgo que queda:** SR8-11 (PII del suscriptor en WFM sin los grupos de CRM) y H-11.

## Cierre técnico de la fase (2026-12-04, G6.5 pendiente)

Las olas 0 a 8 están en `main`. La fase cierra con el G6.5 verde del SHA que sale en el push de este registro; hasta entonces no está cerrada.

| Paso | Evidencia |
| --- | --- |
| Cobertura de wfm sobre el 80 % | `a55b57c6`: 93,4 % líneas, 81,3 % ramas; api 739 suites, 10696 tests, 11 skipped |
| G6.5 rojo, run 47348624373 | Mocks del portal sin claves (`c57b31d7`), `/tenants/me` sin contexto de tenant (`fda4f745`) y altura del portal (`3ceed621`) |
| G6.5 rojo, run 47361549348 | E2E R4.1: `beforeAll` sobre 30 s y código de privacidad (`d429fa70`, `5aa66ea4`) |
| Revisión de las pruebas ajustadas (`test-change-reviewer`) | Sin regresión en `a55b57c6..5049ed87`. Cada clave concedida en los mocks coincide con la que exige su pantalla, y ninguna prueba de denegación pierde sentido. El código `FORBIDDEN` lo fija el orden real: `PermissionsGuard` corta antes que `assertSubresourceReadAccess`, y SR5-01 cambia el código de error (no el 403) para TECHNICIAN y ACCOUNTANT. Los 420 s no tapan un cuelgue: el aprovisionamiento falla a los 120 s. Matices: si falla la desactivación del tenant desechable, queda activo sin aviso; el clip de adjuntos perdió su `title` visible (el texto para lectores de pantalla sigue) |

Deuda abierta: la de cada ola, en su sección «Deuda nueva y backlog»; se suman dos bajas de wfm: `ScheduleEventsService.update` con `organizationSiteId: null` conserva la sede anterior, y la spec de rutas del controlador fija las claves actuales sin contrastarlas con el encargo.

Despliegue: el estable tiene la ola 1 (228 y 229); faltan la 230 a la 236. Se siguen en orden los pasos «Despliegue al estable» de las olas 2 a 8, tras el G6.5 verde.

Conteos previos en el estable (2026-12-04, 1 tenant, antes de migrar): `cross-category-count` 0; `ola3-pending` código 2, con 2 TECHNICIAN que ganan la lectura de `organization/contract-profile` y `organization/sites`; `ola6-pending` código 2, con 15 ACCOUNTANT o SALES sin plantilla estándar que pierden `taxation.*`. El usuario confirmó el acceso de la ola 3 y admitió la pérdida de la ola 6 (datos de prueba). `ola7-pending` y `ola8-pending` necesitan la tabla de la 230: corren tras el migrador y con la API parada. La cola `users-bulk-create` está vacía y `INTERNAL_QUEUE_SIGNING_KEY` ya está definida.

**Desplegado en el estable (2026-12-04, 16:29 UTC).** api, worker, web y portal en `9d3e07f1`; nginx recreado sin cambio de configuración. El migrador aplicó la 230 a la 236 en `tenant_iwana` (código 0). No se tomó backup dedicado: el punto de restauración es el dump horario de las 16:02 UTC, copiado en `/var/backups/iwana/pre-9d3e07f1/`. Los scripts posteriores dan 0 en `cross-category-count` y en las olas 2, 3 y 4. Las olas 5, 6, 7 y 8 dan código 2 con 46, 15, 63 y 63 marcados: todos inactivos o pendientes de verificación, sin plantilla ni asignaciones; los únicos usuarios activos sin rol ADMIN (2 TECHNICIAN) tienen su plantilla. CA-11 remoto: 93/93. `IMAGE_TAG` de `stable.env` quedó en `9d3e07f1`.

- **Qué no se verificó:** R4.1 contra la API real hasta el G6.5; las migraciones y los scripts de pendientes contra datos del estable.
- **Riesgo que queda:** SEC7A1-01 y SR8-11.

### Migración 237: plantilla para usuarios que nunca tuvieron perfil (2026-12-04)

Usuarios internos creados antes del 2026-12-01 sin ninguna fila en `user_access_profiles` (en el estable, los importados de UISP el 2026-11-28 como INACTIVE o PENDING_VERIFICATION) entraban sin permisos al activarse: la 119 solo asignó plantilla a ACTIVE (`119_seed_mod00_access_v2_convergencia_rbac.ts:255`) y ningún camino de activación la asigna. Las altas nuevas ya la reciben (`users.service.ts:993`).

- `237_backfill_standard_template_assignments.ts` asigna la plantilla estándar de su rol a quien no tiene ninguna fila (activa o no), sin rol ADMIN ni externo y no borrado. Quien tuvo alguna se respeta. `down()` borra solo lo registrado en `access_template_backfill_237`.
- Pruebas: `@iwana/db` unit de migraciones 85 suites, 443 tests, 0 fallos; integración de la 237, 3 tests, 0 fallos. Lint (0 errores) y typecheck limpios.
- Despliegue: migrador y reinicio del API, que vacía la caché de permisos. Sin conteo previo.
- **No se verificó:** el runner completo sobre datos reales; un rol con plantilla inactiva queda sin asignación y sin aviso.

## Deuda ADR-120

Plan: [2026-12-04-adr120-deuda](../plans/2026-12-04-adr120-deuda.md). G6.5 previos: `36a0de00` (CI 47382665361, E2E 47382665692) y `35416b1a` (CI 47387333582, E2E 47387333605), en verde.

### D1 — Sesión y gobierno (2026-12-04)

- **B-01 SEC7A1-01:** marca `session:revoked-after:<tenant|platform>:<userId>` en Redis, en milisegundos, comprobada en `JwtStrategy` contra el claim `iatMs` (o `iat` en tokens anteriores). La escriben SUSPEND, DEMOTE, cambio de rol o estado, baja, reset y cambio de contraseña de tenant y de plataforma. Fail-closed (503) si Redis cae, como la lista negra.
- **B-02:** la revocación de refresh tokens usa `revokeUserRefreshTokensWithin` con motivo `PASSWORD_CHANGE`.
- **B-03 SEC7A1-03:** `transferPrincipalAdmin` toma el bloqueo de gobierno y la fila del sucesor; la designación va dentro de la transacción.
- **B-30:** el reintento de una creación de ADMIN fallida retoma la cuenta solo si es el único ADMIN activo, nunca ingresó y hay auditoría `CREATED`; designa principal solo si sigue sin designar, con actor y `designatePrincipal` en la auditoría.
- **SECD1-05:** el login firma con la fila bloqueada.
- **Revisión `sec-eng`:** GO condicionado; SECD1-01 a 05 corregidos. Backlog: SECD1-06 (designación por otra conexión del pool), SECD1-07 (`MGET` y NTP entre réplicas), SECD1-08 (cambio de correo y desactivar MFA no cortan sesión).
- **Pruebas:** auth, users y access-control 76 → 77 suites, 1606 → 1642 tests, 0 fallos, 11 skipped; integración de recuperación 11 → 16; `platform-users-summary` y `auth-credential-races` 67/67; vecinas 151/151. Lint (0 errores) y typecheck limpios.
- **No se verificó:** la expiración real de la marca con Redis; la carrera de B-03 en integración no es determinista. Los cambios de contraseña de plataforma escriben la marca tras el cambio, sin transacción.

### D2 — WFM (2026-12-04)

- **B-06:** `PATCH visit-requests/:id/context` con `@SiteScopedPermissions` sobre `body.organizationSiteId`; sin `wfm.dispatch.manage` de empresa exige alcance en la sede actual y la nueva, y la nueva debe existir y estar activa (400). Alcance y sede se resuelven antes de la transacción; dentro, fila bloqueada (`pessimistic_write`, SECD2D-N1) y 409 si la sede cambió. El portal envía siempre la sede actual.
- **B-07:** `organizationSiteId` `undefined` conserva la sede; `null` la quita (solo con manage de empresa).
- **B-08:** escrituras de solicitudes y eventos auditadas en la transacción (`AuditService.logWithin` + `@SkipAudit`), sin dirección, nombre ni texto libre; `reject` igual que `cancel` (SECD2-03). `AUDIT_ALWAYS_OMITTED_KEYS` suma `originlabel`, `cancelreason`, `rejectreason`, `additionalreason`, `failurereason` y `reviewnotes`.
- **B-09/B-10 SR8-11:** proyección por grupos `crm.subscribers.*` en solicitudes, eventos y visitas próximas: sin identidad, `customerDisplayName`, `subscriberId` y `originLabel` en null y `title` = tipo de trabajo; sin `address.list`/`read`, dirección y coordenadas en null. En eventos propios cuentan las claves `*_assigned`. El portal crea solicitudes sin el nombre del cliente (SECD2-01) y distingue «Restringido por tus permisos» de «sin dato».
- **B-11:** WFM lee nombres de expediente por `CrmExpedienteDisplayNameReadPort`; guarda arquitectónica contra `ExpedienteService`/`ExpedientesModule`.
- **B-14:** `email` en `eligible-assignees` solo con `users.read` (contrato: `email` opcional).
- **H-11:** `GET visit-requests` acepta `wfm.visit_requests.read` (solo origen CRM; `filter-options` sigue en `dispatch.read`); SALES gana la ruta en el snapshot. El portal pasa de layout único a gate por subruta: pendientes con `visit_requests.read` o `schedule.read`, agenda y no realizadas con `schedule.read`.
- **Revisiones:** `boundary-reviewer` sin bloqueantes (1-3 corregidos); `sec-eng` GO tras corregir SECD2-01/02/03/06; `test-change-reviewer` sin regresiones (título null y sede en el payload corregidos).
- **Pruebas:** wfm 38/560 → 41/616; access-control 34/531 sin cambio; audit 14/176; crm/expedientes 14/403; portal scheduling 39/575 → 41/606. Integración propia en `iwana_it_deuda_d2` (borrada): `visit-requests.deuda-d2`, `subscriber-support`, `work-order-source-context-tasks`, `schedule-events.execution-order` y SECD2-06 en verde; 2 pruebas de catálogo de `ola8-access-keys` fallan porque la base `test` no tiene la 236 (entorno). Lint 0 errores; typecheck de la API limpio; el del portal falla solo en `InventoryClient.spec.tsx`, de otra sesión.
- **Deuda nueva:** SECD2-04 (ip, userAgent y requestId en la auditoría de servicio; CREATE del evento al agendar), SECD2-05 (`expedienteId`/`originRef`/`contractId` y filtros como oráculo), SECD2D-N2 (texto libre sin proyectar: `description`, `failureReason`, `reviewNotes`, y `summary`/`notes` de órdenes heredan títulos antiguos con nombre), guarda de imports de CRM más amplia, pruebas HTTP de las respuestas de escritura proyectadas y de un perfil de sede editando desde el portal. Atajo: la sede no se revalida activa dentro de la transacción.
- **No se verificó:** E2E de Programación (se ajustó el texto de agendado en `portal-wfm-scheduling.spec.ts`), el bloqueo de fila con dos transacciones reales.

### D3 — Datos personales (2026-12-04)

- **B-18 SEC5-06:** ya cerrado por D-6 de la ola 7 (firma y borrado genéricos solo para usos de marca; el soporte de estrato solo se firma por su ruta, que exige `crm.contracts.read` + `address.read`). Verificado por `sec-eng`.
- **F-15:** contratos exponen `hasStratumEvidence`; `stratumEvidenceMediaId` queda deprecado y sale en null sin `address.read` (`StratumEvidenceIdInterceptor`, SECD3-02). El portal decide con el booleano.
- **B-17:** los soportes `identity_document` y `legal_representative_id` exigen `crm.subscribers.document.read` para listar (sin la clave: `restricted`, `versions: []`), descargar, cambiar estado y borrar (403 `CRM_DOCUMENT_READ_REQUIRED`); en el resto, `fileName` y `note` salen en null. La ficha, el listado y las escrituras del expediente reducen `documentSupports` a `{ versions: [{ status }] }` (SECD3-01). AUDITOR deja de ver las versiones de identidad (efecto previsto en P5-3; diferencia admitida «Deuda D3» en la foto de acceso).
- **B-19 / B-20:** el nombre de un proveedor solo sale si es organización o el actor tiene `inventory.purchasing.read`; el lookup por documento de una persona natural exige `purchasing.manage` (si no, `match: null`, igual que un documento sin tercero; sin oráculo).
- **F-14:** sin cambio de API; el portal distingue municipio y departamento restringidos, anonimizados o bloqueados del vacío.
- **Revisión `sec-eng`:** NO-GO inicial por SECD3-01 (soportes completos en ficha y listado del expediente); GO tras corregir SECD3-01 a 04.
- **Pruebas:** crm 122/1781, access-control 34/531, inventory 85/874, media 10/145, todo en verde; integración en `iwana_it_deuda_d3` (borrada) 5 suites / 120; portal crm, inventory y scheduling 206/2064. Lint 0 errores; typecheck de API y portal limpios; `permission-authority` 0 pendientes.
- **Deuda nueva:** mensaje propio para el 403 de descarga en el portal (los soportes restringidos ya no muestran enlace); retirar `stratumEvidenceMediaId` del contrato en una versión posterior; prueba de componente del municipio restringido y del detalle de activo serializado; el interceptor de estrato no cubre otros módulos que devuelvan la entidad `Contract` (el id no se puede firmar sin `address.read`).
- **No se verificó:** E2E ni navegador.

### D4 — Portal por permiso (2026-12-04)

- **F-05:** perfil, ajustes de empresa, contrato del operador y horarios se deciden por `tenant.profile.manage`, `tenant.settings.manage`, `organization.sites.manage` y `organization.hours.manage`.
- **F-07:** con permisos degradados y un conjunto ya confirmado, el menú y `PagePermissionGate` deciden por ese conjunto.
- **F-23:** el calendario no lista sedes sin `organization.sites.read` y lo explica.
- **F-06:** la composición del inicio sale de claves (`DASHBOARD_SOURCE_PERMISSIONS`; ninguna fuente se pide sin su clave). Decisión del usuario: igualar lo que veía cada perfil estándar; `PRESENTATION_PROFILES` reconoce la presentación por claves, sin leer el rol (tope de Atención de campo, orden, minimización de AUDITOR y chip del técnico iguales). Prueba de equivalencia por perfil con las claves de `ROLE_ASSIGNABLE_PERMISSION_MATRIX_V2` y espejo fuente↔decorador del API. Estados nuevos «Verificando tu acceso» y «No pudimos verificar tu acceso».
- **F-01 SEC8-03:** el código PQR se configura con `tenant.settings.manage`.
- **F-08:** los textos hablan de acceso, no de rol (se conservan las categorías de producto reales, como «Solo administrador»).
- **F-25:** `manage_assigned` solo opera tickets asignados a la sesión, como el servidor.
- **F-10 / F-11:** el enlace a reglas exige `taxation.read`; borrar definiciones exige `taxation.definitions.delete` (la clave ya existía).
- **F-16 (web):** la contención de ADMIN pagina con «Cargar más administradores».
- **Revisión `test-change-reviewer`:** los fixtures del inicio no reflejaban las plantillas reales y ocultaban cambios de presentación; corregido con claves reales y equivalencia por perfil.
- **Pruebas:** portal (access-control, assurance, commercial, crm/subscribers, dashboard, layout, scheduling, settings, app) 208/2918; web tenants 47 → 50. Lint 0 errores; typecheck del portal limpio. Se estabilizaron los mocks de `SchedulingHomeGate.spec.tsx` (D2), que hacían fallar `jest-context-mocks-stable`.
- **A D7 (producto):** composición del inicio para perfiles personalizados que no completan una plantilla estándar (hoy, genérica por clave); menú cuando nunca se confirmó un conjunto de permisos (CA-NAV-05); horarios con solo `hours.manage` necesita una lista de sedes acotada en la API; bandeja de tickets predeterminada aún por rol (`getAssuranceDefaultInboxQueue`).
- **No se verificó:** E2E (dos specs solo cambiaron textos) y navegador; la fixture de plantillas sale de la matriz del API, no de la base sembrada.

### D5 — Migración 238 y limpieza (2026-12-04)

- **B-04 BL6-01:** migración tenant 238 que suspende (usuario, clave) cuando la clave llega solo por un perfil o una asignación inactivos y su categoría queda fuera del techo de las olas 2 a 8; no cambia ningún permiso efectivo hoy. Procedencia en `access_suspension_backfill_238`; el `down` borra solo esas filas (sin bandera destructiva: no pierde datos). Conteo previo en el estable (`scripts/db/adr120-238-pending-count.mjs`, transacción `READ ONLY`): 0 suspensiones a crear, 0 usuarios sin plantilla activa.
- **B-25:** el script avisa de usuarios internos sin asignación cuya plantilla estándar está inactiva o no existe.
- **B-16:** `replaceAssignments` solo acepta altas de usuarios internos activos del tenant (`assertInternalActiveUsers`); 400 `SITE_ASSIGNEE_NOT_ELIGIBLE` uniforme, antes de escribir. Las bajas de asignaciones existentes siguen permitidas.
- **B-24:** se retiró el export vacío `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP`. **B-15:** se eliminó `VisitRequestsService.requestFieldService`, sin llamadores.
- **Revisiones:** `sec-eng` GO sin hallazgos medios o mayores; `test-change-reviewer` sin regresiones.
- **Pruebas:** API (access-control, organization, search, wfm) 95/1380 → 95/1384; `@iwana/db` 95/498; integración de migraciones 230 a 238 9/55 y de organización y escalada 4/42, en `iwana_it_deuda_d5` (borrada); `migration-order` 6/6; tooling del script 4/4. Typecheck y lint de `@iwana/api` y `@iwana/db` limpios; `permission-authority` 0 pendientes.
- **Deuda nueva:** SECD5-01 (un `down` de la 238 tras reactivar perfiles entrega las claves sin confirmar; preflight o runbook), SECD5-04 (`replaceResponsibilities` sin la validación de B-16), SECD5-02 (asignaciones activas fuera de vigencia cuentan como camino activo), prueba de la 238 sobre el schema real migrado. Efecto conocido (SECD5-03): una confirmación previa no deja rastro, así que la 238 vuelve a suspender si la clave ahora solo llega por un camino inactivo.
- **No se verificó:** el `down` por el runner real (lo bloquea `guard-bash`; cubierto en la integración) ni E2E.

### D6 — Calidad y UI compartida (2026-12-04)

- **F-17:** primitive `Textarea` en `@iwana/ui` según el contrato de `ds-owner` ([2026-12-04-ui-textarea-contrato](../specs/2026-12-04-ui-textarea-contrato.md)); `mergeAriaDescribedBy` pasa a `packages/ui/src/lib/aria.ts`, compartido con `Input`. Migrados los 4 textareas de ADR-120 (finalidad del perfil, condiciones del contrato del operador, motivos de recuperación y contención de ADMIN en web), alineados a `rounded-xl`; el contador de los diálogos web conserva `aria-live`. Inventario de `core-components` actualizado.
- **F-13:** tabla única de acciones por estado de contrato (`contract-actions.tsx`), usada por la tarjeta y el detalle.
- **F-21:** el clip de adjuntos de `TicketListItem` recupera su `title`.
- **F-20:** `retireDisposableTenant` (falla con el id y el estado si la desactivación o el borrado fallan; 404 es idempotente) y `rethrowAfterCleanup` (conserva la causa original); 9 specs vivos dejan de silenciar la limpieza.
- **F-27:** actor `auditorStandard` en el seed de privacidad, solo con la plantilla estándar de AUDITOR; ningún spec lo consume aún.
- **F-19:** 14 pruebas de agenda y «Nueva solicitud» (botón, celda de agenda por claves y enlace `open=create`). Destaparon un defecto: la carga de la agenda borraba el aviso del enlace de CRM; corregido con un estado propio (`linkMessage`).
- **F-18:** no aplica en esta ola; las plantillas WFM no existen en `@iwana/shared` (pasa a D7 como cambio de contrato).
- **Pruebas:** `packages/ui` 18/192 → 19/201; portal crm/subscribers, assurance y settings 120/1973; scheduling 31/349 (`SchedulingClient.spec` 44 → 58); web tenants 51. Lint 0 errores y typecheck limpio en ui, portal y web; `playwright --list` del portal carga los 431 tests.
- **Deuda nueva:** contraste del borde por defecto de `Input` y `Textarea` (`gray-300` sobre blanco, 1,47:1, bajo WCAG 1.4.11); 71 textareas crudos restantes en el portal; prueba con `node:test` del helper de tenant desechable.
- **No se verificó:** E2E (API de desarrollo apagada) ni el seed de AUDITOR contra base real; el borrado estricto del helper puede volver rojo en el primer G6.5 un spec que hoy limpiaba en silencio.

### D7 — Decisiones (2026-12-04)

Decisiones del usuario: **B-28** suspensión por clave completa aceptada (falla cerrando; el ADMIN la resuelve al confirmar); **B-05** `DEMOTE` sigue limitado a categorías internas; **B-13/F-22** `wfm.dispatch.*` solo de empresa, sin dividir `dispatch.read`; **CA-NAV-05** menú mínimo sin permisos confirmados. Aceptado por AI-EM-ARCH: **F-18** (plantillas WFM en `@iwana/shared`; el portal conserva la copia de prueba).

- **B-13/F-22:** 400 `ACCESS_PERMISSION_COMPANY_WIDE_ONLY` al crear un perfil con sede y `dispatch.*`, al reemplazar sus permisos manteniéndolas, al fijarle sede o al reactivarlo (SECD7-01); renombrar, desactivar o quitar la sede de un perfil antiguo sigue permitido. `COMPANY_WIDE_ONLY_PERMISSION_KEYS` en `@iwana/shared` (contrato de access-control 1.3 → 1.4, aditivo). En el editor, la clave solo puede desmarcarse en un perfil con sede. En el estable: 0 perfiles de sede con esas claves, incluidos los inactivos.
- **CA-NAV-05:** sin conjunto confirmado el menú muestra solo Inicio y «Reintentar»; spec `2026-08-28-mod00-convergencia-nav-gates-ux` enmendada.
- **Bandeja de tickets:** la cola predeterminada sale de claves («Todos» con `tickets.manage` y `sla_policies.manage`; equivalente por plantilla estándar) y se decide solo con permisos confirmados.
- **B-23:** el contrato `tasks-execution-orders.v1.json` deja de declarar `POST /{id}/activities` y `/evidences`, que no existen.
- **F-23:** rutas `GET /organization/business-hours/sites` y `/sites/:id` con `organization.hours.manage` de empresa (id, nombre, estado y horario); el calendario las usa sin `sites.read`. Diferencias admitidas «Deuda D7 (F-23)» en la foto de acceso.
- **F-12 / F-24:** copy del aviso del simulador tributario y de las secciones del editor de accesos.
- **Revisiones:** `sec-eng` GO (SECD7-01 corregido); `test-change-reviewer`: dos regresiones (detalle de sede con solo `hours.manage`; perfil de sede con `dispatch.*` que no se podía guardar) y la bandeja con permisos tardíos, corregidas.
- **Pruebas:** API access-control 34/546, organization + access-control 44/679 antes de las últimas pruebas de B-13, tasks 43/850, `@iwana/shared` 73/977; portal layout, access-control, assurance, commercial y settings 90/1567. Typecheck y lint sin errores en API y portal.
- **Deuda nueva:** SECD7-02 (la regla solo vive en la aplicación; aplicarla en importaciones o plantillas por sede si aparecen); SECD7-03 (la ruta de sedes arma el resumen completo antes de proyectar); composición del inicio para perfiles personalizados sigue genérica por clave.
- **No se verificó:** E2E ni navegador.

### E2E antes del push (2026-12-04)

- **Corrida local completa del portal** (build standalone con D1 a D7, API de desarrollo apagada): 324 pasan, 54 fallan, 33 omitidos, 20 sin correr. `e2e-triage`: 0 flaky.
- **44 fallos de las olas:** specs desactualizados tras D4 y D6, no regresiones de producto. `portal-dashboard-empresa` (31) y `portal-settings-organization-ui` (6) usaban permisos simulados sin las claves reales de las plantillas; `portal-settings-access-ui` (7) tenía el texto anterior del ajuste MFA.
  - Corrección: los mocks suman las claves de `dashboard-template-fixtures.ts` y las claves de gestión de empresa, sin cambiar lo visible.
  - Se regeneraron 12 baselines `-chromium-linux.png`: el texto nuevo y el `Textarea` de D6.
- **1 fallo de la otra sesión:** `portal-inventory-scm:4897`. El responsable de la bodega se muestra dos veces por diseño responsive (`ed9e356a`); el spec apunta ahora a la celda de responsable.
- **Re-ejecución spec por spec:** dashboard 47/47, settings-access-ui 12/12, settings-organization-ui 10/10, inventory-scm 42/42.
- **9 fallos de entorno:** los specs `*-live` necesitan la API real. Ya fallaban así antes de D6 y los cubre el job E2E con API real del CI.
- **Pendiente:** regenerar en Windows los 12 baselines `*-chromium-win32.png` de `settings-access-ui` y `settings-organization-ui`.

### G6.5 de la deuda ADR-120 (2026-12-04)

| Commit | Run | Resultado |
| --- | --- | --- |
| `7322dc6d` | CI 47437239753 | Rojo: unit (`tenant-migration-revert`), integración (manifiesto de borrado 849 → 850) y R4.1 cancelado a los 25 min |
| `154565f8` | CI 47445628041 | Rojo solo en R4.1: dos specs de cobro agotan 600 s |
| `b09a4e6a` | CI 47454399274 · E2E Web Admin Smoke 47454399314 | **Verde.** R4.1: parte 1 en 21,2 min, parte 2 en 17,7 min |

- **Migración 238:** su JSDoc nombraba la variable del `down()` destructivo, y el inventario la contaba como si la leyera. Además, `access_suspension_backfill_238.permission_key` entra al manifiesto como `EXCLUIDA`/`CATALOGO`.
- **R4.1 más lento:** desde `284e9ac6` la tabla de facturas muestra el número corto. Tres specs vivos de cobro (IVA y cortesías, primer cobro y ficha del suscriptor) buscaban la fila por el número oficial y esperaban 600 s. Ahora la localizan por el botón «Ver detalle de la factura …» y tienen un `actionTimeout` de 30 s.
- **Seeds E2E de privacidad 1b y MOD11 R5:** fijaban `valid_from` con `CURRENT_DATE` (UTC), y la API evalúa la vigencia con la fecha de Bogotá. Fallaban entre las 00:00 y las 05:00 UTC. Ahora usan la fecha de Bogotá.
- **Evidencia de R4.1 ante un timeout:** el job pasa a 30 min y Playwright usa un `--global-timeout` derivado del límite del job. El artefacto de depuración se sube también al cancelar, y el resumen trae la duración por archivo y los 15 tests más lentos.
