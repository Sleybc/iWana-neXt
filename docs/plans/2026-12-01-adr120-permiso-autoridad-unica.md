# Plan — El permiso como única autoridad de acceso en el tenant

**Versión:** 1.0 · **Estado:** Aprobado (CTO, 2026-12-01, con el addendum) · **Fecha:** 2026-12-01

ADR: [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) (Aprobado) · PRD: [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md) (RF-ACC-22 a RF-ACC-35).

Alcance de este plan:
- **Ola 0:** base común, sin retirar techos. Su encargo es [PROMPT-MOD00-PERMISO-UNICO-OLA0-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA0-v1.0.md).
- **Olas 1 a 8:** cada una abre su propia sección al cerrar la anterior, con su foto congelada y sus diferencias listadas.

## Gates de entrada

| Gate | Condición | Estado |
| --- | --- | --- |
| G-A | ADR-120 `Aprobado` | Cerrado (CTO, 2026-12-01, `02479c8e`) |
| G-B | Addendum PRD-MOD00 §4.3.5 aprobado por el CTO, con P-5 reconocida | Cerrado (CTO, 2026-12-01: «Apruebo y reconozco P-5»). AI-SEC-ENG: GO condicionado, con las correcciones incorporadas |
| G-C | S-13: NIT y documento fiscal sin `crm.subscribers.document.read`. Requisito de la ola 1, no de la ola 0 | Cerrado: `4ad431b7`, desplegado en el estable con CA-11 93/93. Su CI salió en rojo por tres pruebas; la corrección `074728dd` está publicada y su CI corre |
| G-D | S-10 (alcance por sede) y S-12 (auditoría del delta). Requisitos de la ola 1 | Cerrado: S-12 en la ola 0 (B3); S-10 con `@SiteScopedPermissions` en 10 handlers (sec-eng: GO) |

## Hallazgos que el plan absorbe

| # | Hallazgo | Dónde se trata |
| --- | --- | --- |
| H-1 | `network-catalog.controller.ts:270` y `network-provisioning.controller.ts:143` declaran 34 `@Permissions` sin `PermissionsGuard`: hoy solo decide `@Roles` | Ola 2, con su foto congelada. El gate de B1 los lista como excepción cerrada. Se cierra en la ola 2 (B1, marcador D-1) |
| H-2 | `users.manage` y `access.assignments.manage` se pueden meter en un rol de empresa propio. Hoy las neutraliza `@Roles(ADMIN)` | B2 (`ADMIN_ONLY`) |
| H-3 | `create()` no asigna la plantilla de la categoría: un usuario nuevo que no es ADMIN queda sin permisos | B3 (RF-ACC-26) |
| H-4 | `document-fields-access.interceptor.ts:40-42` y `subscribers.controller.ts:1103-1112` vuelven a leer los permisos efectivos; ADR-120 D4 exige usar los del request | Ola 1 |
| H-6 | El detalle de factura descifraría el documento sin `crm.subscribers.document.read` (`billing-documents.service.ts:947-955`). B9 lo confirmó (SEC-2) | Corregido en JSON; el PDF conserva el documento por decisión del CTO |
| H-7 | `organization-operational-access.adapter.ts:39-61` une tablas de access-control y users desde Organización (ya existía; B7-H1). La ola 0 solo cambia la regla por el predicado común (`effective-access-profile.sql.ts`) | Atajo aceptado en la ola 0. **Cerrado en la ola 3:** puerto `IPermissionInSiteReadPort` de access-control, con paridad contra PostgreSQL |
| H-5 | `transferPrincipalAdmin` no comprueba que el actor sea el principal (`users.service.ts:1761`) | Fuera de este plan (ADR-120 §5) |

## Ola 0 — base común

**Diferencias de acceso admitidas.** Fuera de estas cuatro, la foto congelada de B1 no cambia:
1. Un usuario nuevo recibe su plantilla (RF-ACC-26).
2. Un ADMIN ya no cambia su propia categoría (RF-ACC-25).
3. Las claves `ADMIN_ONLY` salen de los roles de empresa (RF-ACC-24). Para un usuario que no es ADMIN no tienen efecto, porque el techo ya lo excluye.
4. Las asignaciones entre categorías distintas pasan a contar (RF-ACC-22). En el estable hay 0, pero solo se contó `tenant_iwana`, el 2026-12-01; los demás tenants los cuenta B4. El techo sigue vigente en todos los módulos.

Los usuarios creados antes sin plantilla (H-3) no se rellenan: el administrador se la asigna.

### Bloques

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base de pruebas de `@iwana/api`, `@iwana/shared`, `@iwana/db` y `@iwana/portal` | `gate-verifier` | G-B | Conteo real en la sección «Línea base» |
| B1 | Foto congelada y gate de arquitectura, con el código actual | `sr-backend` | B0 | Fixture versionado y gate en verde con la lista de pendientes actual |
| B2 | Catálogo e implementación del contrato congelado | `sr-backend` | B1 | Contrato v1.0 implementado; migraciones `up`/`down` probadas |
| B3 | Guard de audiencia, gobierno de usuarios y auditoría | `sr-backend` | B2 | CA 2 a 5 del addendum cubiertos por pruebas |
| B4 | Predicado único en el API | `sr-backend` | B3 | Todos los sitios del API usan el predicado; foto con solo las diferencias admitidas |
| B5 | Portal | `fe-platform` | B2 (contrato v1.0 ya implementado en `@iwana/shared`) | Pantallas sin la regla de compatibilidad; pruebas del portal en verde |
| B6 | Revisión de las pruebas ajustadas | `test-change-reviewer` | B4, B5 | Ningún ajuste oculta una regresión |
| B7 | Revisión de boundaries y tenancy | `boundary-reviewer` | B4 | Sin violaciones |
| B8 | Revisión de deriva del contrato compartido | `contract-drift-reviewer` | B4, B5 | Sin deriva |
| B9 | Revisión de seguridad | `sec-eng` | B4, B5 | GO |
| B10 | Gates de merge y comparación contra la línea base | `gate-verifier` | B6 a B9 | Gates en verde, migraciones reversibles y foto con solo las diferencias admitidas |

El encargo de cada bloque, el contrato congelado y las pruebas obligatorias están en [PROMPT-MOD00-PERMISO-UNICO-OLA0-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA0-v1.0.md).

### Cierre de la ola 0

- **G6.** En B10, con commit local.
- **Push y G6.5.** Las migraciones con CHECK obligan al push y a G6.5 antes de lanzar la ola 1 (ADR-107). El push lo ordena el usuario.
- **Despliegue.** B2 y B3 salen en el mismo despliegue al estable (SR-6). Antes se corre el conteo de B4 por tenant, el usuario hace la copia de `stable.env` y después se pasa CA-11.

## Ola 1 — CRM Suscriptores

**Gates de entrada:** ola 0 desplegada (`4ea50ed3`); S-10 cerrado y desplegado (`5d370b5b`); P-1 a P-4 decididos por el CTO el 2026-12-02 (PRD-MOD00 §4.3.5). El G6.5 de `5d370b5b` debe estar en verde antes del primer commit de la ola.

**Alcance.**
- **Módulo de suscriptores:**
  - `subscribers.controller`;
  - dashboard, notas, etiquetas y perfil tributario;
  - pestaña de documentos y contratos firmados;
  - proveedor de suscriptores de la búsqueda del portal.
- **Fuera de alcance:** las rutas de contratos, expedientes y ciclos de facturación que hoy usan `crm.subscribers.manage`. Reciben su clave nueva, pero conservan su techo hasta la ola 5. Lo que OT, visitas, tickets, contratos y expedientes incrustan del suscriptor se corta en las olas 4 y 5.

**Diferencias de acceso admitidas.** Fuera de estas, la foto congelada no cambia en rutas, campos ni modos de búsqueda.
1. La plantilla del técnico pasa de «todos» a «asignados» en la ficha y en las notas (P-2, SR-11).
2. La búsqueda por identificador responde solo el id y el nombre visible (RF-ACC-33, SR-12).

sec-eng dio GO condicionado al plan el 2026-12-02. Las condiciones SR-01 a SR-15 están incorporadas en el encargo.

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base: suites completas y **todas** las de integración PostgreSQL de api y db | `gate-verifier` | Gates de entrada | Conteo real anotado |
| B1 | Claves por techo, migración 228 de traducción, plantillas, y foto ampliada con campos por clave | `sr-backend` | B0 | Foto sin diferencias; migración `up`/`down` probada |
| B2 | Proyección por grupos en todas las superficies del módulo, búsqueda por identificador mínima y auditada, alcance «asignados», H-4 y umbral de `RECORD_ACCESS` | `sr-backend` | B1 | Criterios de §B2 del encargo cubiertos por pruebas |
| B3 | Retiro de `@Roles` del módulo e inversión de las pruebas que fijan techos | `sr-backend` | B2 | Foto con solo la diferencia admitida |
| B4 | Portal: menú y búsqueda del grupo por permiso, y «Restringido por tu rol» por grupo de campos | `fe-platform` | B1 (claves congeladas) | Pruebas del portal en verde |
| B5 | Revisión de pruebas ajustadas | `test-change-reviewer` | B3, B4 | Sin ajuste que oculte una regresión |
| B6 | Revisión de boundaries y tenancy | `boundary-reviewer` | B3 | Sin violaciones |
| B7 | Revisión de deriva de contratos | `contract-drift-reviewer` | B3, B4 | Sin deriva |
| B8 | Revisión de seguridad | `sec-eng` | B3, B4 | GO |
| B9 | Gates de merge, incluidas todas las suites de integración | `gate-verifier` | B5 a B8 | Gates en verde |

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA1-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA1-v1.0.md). Lanzador: [PROMPT-MOD00-PERMISO-UNICO-OLA1-LAUNCH-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA1-LAUNCH-v1.0.md).

| Bloque | Subagente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué |
| --- | --- | --- | --- | --- |
| B0, B9 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Implementación: solo ejecuta gates |
| B1 | `sr-backend` (Opus high: traducción de claves en todos los perfiles y equivalencia) | `iwana-tenant-migration`, `auth-implementation-patterns`, `testing-patterns` | `postgresql` (consulta de traducción) | `openapi-spec-generation`: B1 no cambia respuestas |
| B2 | `sr-backend` (Opus high: datos personales, alcance y caché) | `backend-security-coder`, `nestjs-expert`, `openapi-spec-generation` | `bullmq-specialist` (si el umbral usa cola); `postgresql` (consulta de asignación) | `iwana-tenant-migration`: sin migración propia |
| B3 | `sr-backend` (Sonnet high: retiro mecánico contra la foto) | `nestjs-expert`, `testing-patterns` | `test-driven-development` (inversión de CA-S404-10) | `openapi-spec-generation`: contrato cerrado en B2 |
| B4 | `fe-platform` (Sonnet high) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | `frontend-security-coder` (render de datos personales) | `core-components`: sin primitive nueva |
| B5, B7 | `test-change-reviewer`, `contract-drift-reviewer` (Sonnet high) | — (solo lectura) | — | Implementación: no corrigen |
| B6, B8 | `boundary-reviewer`, `sec-eng` (Opus high) | `security-auditor` (solo `sec-eng`) | — | Implementación: no corrigen |

Restricciones: pruebas en serie y con pocos workers. B1 a B3 son secuenciales. B4 corre en paralelo con B2 y B3. B5 a B8 corren en paralelo.

## Ola 2 — Red, migración y privacidad

**Gates de entrada:** G-1, ola 1 en G6 (`c65764c1`, en el estable); G-2, revisión de seguridad (GO condicionado de `sec-eng` el 2026-12-02, SR2-01 a SR2-08 incorporadas al encargo).

**Alcance.** 86 rutas: 35 de red, 22 de migración y 29 de privacidad. Las decisiones D-1 a D-6 y las condiciones SR2-01 a SR2-08 viven en el encargo, que manda si este resumen diverge. La migración tenant de la ola es la **230** (la 229 la ocupa `229_migration_uisp_users_sin_datos_name.ts`).

**Diferencias de acceso admitidas.** Fuera de estas, la foto congelada no cambia.
1. Suspensiones por D7.4, por usuario (SR2-05), de las claves de la ola cuando la categoría del usuario no está en el techo de hoy, hasta que el administrador las confirme.
2. Corrección de la foto sin cambio de acceso: modela `NetworkTenantGuard` y la autorización en servicio de red; `context` deja de figurar como permitido para la plataforma.

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base: suites completas y todas las de integración (las de Redis, con Redis real si está disponible) | `gate-verifier` | G-1, G-2 | Conteo anotado |
| B1 | Foto: `NetworkTenantGuard` y autorización en servicio; marcador D-1 con su regla del gate (cierra H-1) | `sr-backend` | B0 | Foto con solo la diferencia admitida 2 |
| B2 | Claves D-3 y D-4, migración 230, plantillas y suspensiones D7.4 | `sr-backend` | B1 | Foto sin diferencias nuevas; 230 con `up`/`down` probados |
| B3 | Retiro de `@Roles` en red, privacidad y migración (clientes), D-2, D-6 e inversión de pruebas | `sr-backend` | B2 | Foto con solo las diferencias admitidas |
| B4 | Portal D-5 | `fe-platform` | B2 (claves) | Pruebas del portal en verde |
| B5 a B8 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer` y `sec-eng` | revisores | B3, B4 | Sin hallazgos abiertos |
| B9 | Gates, incluidas todas las suites de integración | `gate-verifier` | B5 a B8 | En verde |

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA2-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA2-v1.0.md). Lanzador: [PROMPT-MOD00-PERMISO-UNICO-OLA2-LAUNCH-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA2-LAUNCH-v1.0.md).

| Bloque | Subagente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué |
| --- | --- | --- | --- | --- |
| B0, B9 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Implementación: solo ejecuta gates |
| B1 | `sr-backend` (Opus high: modelo de autorización en servicio) | `nestjs-expert`, `testing-patterns`, `auth-implementation-patterns` | `typescript-expert` (metadatos) | `iwana-tenant-migration`: sin migración |
| B2 | `sr-backend` (Opus high: traducción de claves y suspensiones) | `iwana-tenant-migration`, `auth-implementation-patterns`, `testing-patterns` | `postgresql` (consulta de suspensión) | `openapi-spec-generation`: B2 no cambia respuestas |
| B3 | `sr-backend` (Sonnet high: retiro contra la foto) | `nestjs-expert`, `openapi-spec-generation`, `testing-patterns` | `backend-security-coder` (D-2) | `iwana-tenant-migration`: sin migración |
| B4 | `fe-platform` (Sonnet high) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | — | `core-components`: sin primitive nueva |
| B5 a B8 | revisores (B6 y B8 Opus high; B5 y B7 Sonnet high) | `security-auditor` (solo `sec-eng`) | — | Implementación: no corrigen |

Restricciones: pruebas en serie con `--maxWorkers=1`. B1 a B3 son secuenciales. B4 empieza cuando B2 congela las claves. B5 a B8 corren en paralelo.

### Línea base de la ola 2 (B0)

Corrida el 2026-12-02 de 19:00 a 19:48 (-05) sobre HEAD `5a93937f`, en serie, `--maxWorkers=1`, sin Turbo. Integración sobre la base propia `iwana_it_g7_ola2` (copia de `test` con 228 y 229), porque las olas 2 a 8 corren en paralelo. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 72 | 972 | 0 | 0 |
| `@iwana/db` | 95 | 498 | 0 | 0 |
| `@iwana/api` | 692 | 9681 | 11 | 0 |
| `@iwana/api` (solo `*.arch.spec.ts`, subconjunto) | 11 | 87 | 0 | 0 |
| `@iwana/portal` | 478 | 5797 | 1 | 0 |
| `@iwana/api` integración PostgreSQL | 145: 136 verdes, 3 rojas, 6 omitidas | 1163 | 36 | 3 suites, 8 tests |
| `@iwana/db` integración PostgreSQL | 95: 91 verdes, 4 rojas | 396 | 0 | 4 suites sin arrancar |

- **Rojos de entorno:** api `network-execution-event.wiring` (6 tests; en la ola 1 eran 2 con `42501`). Exigen `DB_NAME=test` y no arrancan en la base propia: api `platform-access-settings` y `tenant-active-at-close.activation`; db 029, 031, 037 y 038. B9 los compara contra esta tabla.
- **Omitidas de api:** las 5 de `integration-expected-skips.json` y `reencrypt-aes.pii`.
- **Comandos:** unitarias `pnpm --filter <pkg> exec jest --maxWorkers=1`; integración `DB_NAME=iwana_it_g7_ola2 IWANA_DB_INTEGRATION_AVAILABLE=true E2E_TENANT_SLUG=test NODE_ENV=test pnpm exec jest --config jest.integration.config.js --maxWorkers=1 --forceExit`, con claves PII y MFA efímeras.

## Ola 3 — Inventario, facturación y organización

**Gates de entrada:** G-1, ola 1 en G6 (`c65764c1`); G-2, revisión de seguridad (GO condicionado de `sec-eng` el 2026-12-02, SR3-01 a SR3-05 incorporadas al encargo). Desde el 2026-12-03 las olas corren de una en una, y esta es la primera.

**Alcance.** 139 rutas en 12 controladores, todas con `@Permissions`:
- 90 de inventario y compras;
- 32 de facturación;
- 17 de organización.

`@Roles` sale de 137 de ellas. Las 2 de asignaciones de sede son `ADMIN_ONLY` y lo conservan. El encargo manda si este resumen diverge. Migración tenant **231**.

**Diferencias de acceso admitidas.**
1. **API:** ninguna. `allowed` es idéntico en las 139 rutas. Solo cambian `roles`, porque ya no hay techo, y `@Permissions` en 6 rutas:
   - `inventory.stock.adjust` en 4;
   - `billing.dashboard.read` en 1;
   - `tax-presets` pasa a `inventory.purchasing.manage`.
2. **Portal:** el menú «Inventario» aparece para TECHNICIAN y AUDITOR, que ya leen inventario por el API.
3. **D7.4:** se aplica de dos formas:
   - el script de pendientes por ruta (`pnpm db:adr120:ola3-pending`, sale con código 2 si hay casos);
   - las suspensiones de la ola 2 para las 14 claves con un solo techo. `organization.hours.manage` tiene dos techos y queda solo con el script.

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base en `iwana_it_g7_ola3` | `gate-verifier` | G-1, G-2 | Conteo anotado |
| B1 | Claves `inventory.stock.adjust` y `billing.dashboard.read` | `sr-backend` | B0 | Foto sin diferencias |
| B2 | Migración 231, plantillas, D-2 y script D-9 por ruta | `sr-backend` | B1 | 231 con `up`/`down` probados |
| B3 | Organización: anti escalada sobre el delta, campos de identidad de sede y puerto H-7 | `sr-backend` | B2 | Pruebas de SR3-03 a SR3-05 |
| B4 | Retiro de `@Roles` en 137 rutas, búsqueda e inversión de pruebas | `sr-backend` | B3 | Foto con solo la diferencia 1 |
| B5 | Portal: inventario, organización, horarios y resumen de facturación | `fe-platform` | B4 (en serie) | Pruebas del portal en verde |
| B6 a B9 | Los cuatro revisores | revisores | B4, B5 | Sin hallazgos abiertos |
| B10 | Gates sobre la rama integrada con `main` (ola 2) | `gate-verifier` | B6 a B9 | En verde |

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA3-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA3-v1.0.md), que incluye la matriz de dispatch. Lanzador: [PROMPT-MOD00-PERMISO-UNICO-OLA3-LAUNCH-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA3-LAUNCH-v1.0.md).

### Línea base de la ola 3 (B0)

Corrida el 2026-12-03 de 04:58 a 05:57 (-05) sobre HEAD `5a93937f`, en serie, `--maxWorkers=1`, sin Turbo. La integración usa la base propia `iwana_it_g7_ola3`, migrada hasta la 228. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 72 | 972 | 0 | 0 |
| `@iwana/db` | 95 | 498 | 0 | 0 |
| `@iwana/api` | 692 | 9681 | 11 | 0 |
| `@iwana/api` (solo `*.arch.spec.ts`, subconjunto) | 11 | 87 | 0 | 0 |
| `@iwana/portal` | 478 | 5797 | 1 | 0 |
| `@iwana/api` integración PostgreSQL | 145: 137 verdes, 2 rojas, 6 omitidas | 1169 | 36 | 2 suites, 2 tests |
| `@iwana/db` integración PostgreSQL | 95: 91 verdes, 4 rojas | 396 | 0 | 4 suites sin arrancar |

- **Rojos de entorno:** exigen `DB_NAME=test` y no arrancan en la base propia:
  - api `platform-access-settings` y `tenant-active-at-close.activation`;
  - db 029, 031, 037 y 038.

  Sin evidencia hasta correrlos contra `test`.
- **`network-execution-event.wiring`:** esta vez pasó. Se trata como inestable de entorno.

## Ola 4 — Tareas, órdenes de ejecución y aseguramiento

**Gates de entrada:** G-1, ola 1 en G6 (`c65764c1`); G-2, revisión de seguridad del encargo (GO condicionado, SR4-01 a SR4-07 incorporadas); G-3, ola 2 integrada (la rama se rebasó sobre la ola 3, `8d911fbc`, que ya la trae).

**Alcance.** 65 rutas: 25 de órdenes de ejecución, 10 de tareas, 6 de plantillas de OT, 23 de aseguramiento y 1 de la serie del panel. `@Roles` sale de las 65. Migración tenant **232**. El encargo manda si este resumen diverge.

**Diferencias de acceso admitidas.** En la foto, ninguna: `allowed` es idéntico. Fuera de la foto, sin pérdida de acceso: las acciones ofrecidas de la OT a SUPPORT, el nombre del solicitante con `read_assigned`, las suspensiones D7.4, la escritura de comentarios internos y las pantallas de Mesa de ayuda del portal. Detalle en el INFORME, sección «Ola 4».

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base en `iwana_it_g7_ola4` | `gate-verifier` | G-1 a G-3 | Conteo anotado |
| B1 | Claves, plantillas, migración 232, script de pendientes, D-1 y foto con alcance | `sr-backend` | B0 | Foto sin diferencias; 232 con `up`/`down` probados |
| B2 | D-2 a D-7: decisiones por rol en servicios a permisos | `sr-backend` | B1 | Pruebas obligatorias de B2 |
| B3 | Retiro de `@Roles` en 65 rutas, OpenAPI e inversión de pruebas | `sr-backend` | B2 | Foto sin diferencias de `allowed` |
| B4 | Portal | `fe-platform` | B3 (en serie) | Pruebas del portal en verde |
| B5 a B8 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` y `regulatory-reviewer` | revisores | B3, B4 | Sin hallazgos abiertos |
| B9 | Gates y cierre | `gate-verifier` | B5 a B8 | En verde |

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA4-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA4-v1.0.md), con la matriz de dispatch. Lanzador: [PROMPT-MOD00-PERMISO-UNICO-OLA4-LAUNCH-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA4-LAUNCH-v1.0.md).

### Línea base de la ola 4 (B0)

Corrida el 2026-12-03 sobre `8d911fbc`, en serie, `--maxWorkers=1`, sin Turbo. La integración usa la base propia `iwana_it_g7_ola4`, en la 231, con Redis. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 72 | 972 | 0 | 0 |
| `@iwana/db` | 95 | 498 | 0 | 0 |
| `@iwana/api` | 701 | 9855 | 11 | 0 |
| `@iwana/api` (solo `*.arch.spec.ts`, subconjunto) | 14 | 138 | 0 | 0 |
| `@iwana/portal` | 480 | 5865 | 1 | 0 |
| `@iwana/api` integración PostgreSQL | 147 | 1233 | 19 | 2 suites de entorno |
| `@iwana/db` integración PostgreSQL | 97 | 407 | 0 | 4 suites de entorno |

Los rojos de entorno son los de la ola 3: exigen `DB_NAME=test`.

## Ola 5 — Resto de CRM

**Gates de entrada:** G-1, ola 1 en G6 (`c65764c1`); G-2, revisión de seguridad del encargo (GO condicionado, SR5-01 a SR5-11 incorporadas); G-3, base propia `iwana_it_g7_ola5`. La rama se rebasó sobre `main` en `8ad9748f`, que ya integra las olas 2 a 4.

**Alcance.** 76 rutas montadas en 12 controladores: contratos, expedientes, cotizaciones, habeas data, atribución, responsabilidad y ciclos de facturación. `@Roles` sale de las 72 que lo tenían; las 14 de pendientes reciben `@Permissions`. Las 17 rutas de los módulos desmontados (contactos, oportunidades, potenciales, prospectos y reseñas) quedan fuera. Migración tenant **233**. El encargo manda si este resumen diverge.

**Decisiones del usuario (2026-12-03):**
- **P5-5:** PARTNER pierde las 5 rutas de atribución y responsabilidad. Si un aliado las necesita, se abre un ADR aparte para perfiles de categorías externas sin datos personales.
- **D-3, opción B:** NOC, SALES y AUDITOR pierden los campos del titular que sus plantillas no cubren (diferencia admitida 6). No se añaden claves de grupo a las plantillas.
- **SEC5-02, opción A:** la IP del consentimiento sale de la ficha del expediente para SUPPORT, SALES y AUDITOR; solo la ve quien revoca (ampliación de la diferencia 6).

**Diferencias de acceso admitidas:** 1 a 6 del encargo. Detalle por categoría y superficie en el INFORME, sección «Ola 5».

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base en `iwana_it_g7_ola5` | `gate-verifier` | G-1 a G-3 | Conteo anotado |
| B1 | Claves, plantillas, migración 233, script de pendientes y foto | `sr-backend` | B0 | Foto sin diferencias fuera de las admitidas |
| B2 | D-3 a D-5: datos personales, relecturas de permisos y búsqueda | `sr-backend` | B1 | Pruebas obligatorias de B2 |
| B3 | Retiro de `@Roles` en 72 rutas y OpenAPI | `sr-backend` | B2 | Gate de autoridad con CRM fuera de pendientes |
| B4 | Portal y E2E (D-6, D-7) | `fe-platform` | B1 | Pruebas del portal en verde |
| B5 a B8 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer` y `sec-eng` | revisores | B3, B4 | Sin hallazgos abiertos |
| B9 | Gates y cierre | `gate-verifier` | B5 a B8 | En verde |

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA5-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA5-v1.0.md), con la matriz de dispatch. Lanzador: [PROMPT-MOD00-PERMISO-UNICO-OLA5-LAUNCH-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA5-LAUNCH-v1.0.md).

### Línea base de la ola 5 (B0)

Corrida el 2026-12-03 sobre `8ad9748f`, en serie, `--maxWorkers=1`, sin Turbo ni Redis. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 72 | 972 | 0 | 0 |
| `@iwana/db` | 95 | 498 | 0 | 0 |
| `@iwana/api` | 707 | 9917 | 11 | 0 |
| `@iwana/portal` | 480 | 5874 | 1 | 0 |
| `@iwana/api` integración PostgreSQL | 147 | 1173 | 36 | 18 tests en 8 suites |
| `@iwana/db` integración PostgreSQL | 98 | 414 | 0 | 4 suites de entorno |

Rojos de B0 ajenos a la ola: `retention-expiry*`, claves PII vacías en el entorno local y las suites que exigen `DB_NAME=test`. `ola3-access-keys` fallaba porque la base no estaba migrada al último commit; tras migrarla, pasa.

## Ola 6 — Comercial e impuestos

**Gates de entrada:**
- G-1: ola 1 en G6 (`c65764c1`).
- G-2: revisión de seguridad del encargo. GO condicionado, con SR6-01 a SR6-03 incorporadas.
- G-3: base propia `iwana_it_g7_ola6`.

La rama se rebasó sobre `main` en `69afca36`, que ya integra las olas 2 a 5.

**Alcance.** 52 rutas en 9 controladores:
- 40 de comercial, incluidas las 7 del alias `commercial/tax-*`;
- 12 de impuestos.

Se verificaron los roles de las rutas de comercial (requisito del plan). Hay 6 techos bajo 2 claves, así que salen 10 claves, una por techo. Migración tenant **234**. El encargo manda si este resumen diverge.

**Diferencias de acceso admitidas:** 1 a 4 del encargo. En el API ningún `allowed` cambia; en el portal se admite UI-1.

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base en `iwana_it_g7_ola6` | `gate-verifier` | G-1 a G-3 | Conteo anotado |
| B1 | Claves, plantillas, migración 234, suspensiones y script de pendientes | `sr-backend` | B0 | 234 con `up`/`down` probados |
| B2 | Foto y gate de autoridad | `sr-backend` | B1 | Solo metadatos; 19 handlers fuera de pendientes |
| B3 | Retiro de `@Roles` en 52 rutas y OpenAPI | `sr-backend` | B2 | Foto con solo las diferencias admitidas |
| B4 | Portal D-5 y E2E | `fe-platform` | B1 | Pruebas del portal en verde |
| B5 a B8 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer` y `sec-eng` | revisores | B3, B4 | Sin hallazgos abiertos |
| B9 | Gates | `gate-verifier` | B5 a B8 | En verde |

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA6-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA6-v1.0.md), con la matriz de dispatch. Lanzador: [PROMPT-MOD00-PERMISO-UNICO-OLA6-LAUNCH-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA6-LAUNCH-v1.0.md).

### Línea base de la ola 6 (B0)

Corrida el 2026-12-03 sobre `69afca36`, en serie, `--maxWorkers=1`, sin Turbo ni Redis. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 72 | 972 | 0 | 0 |
| `@iwana/db` | 95 | 498 | 0 | 0 |
| `@iwana/api` | 711 | 10063 | 11 | 0 |
| `@iwana/api` (solo `*.arch.spec.ts`) | 15 | 160 | 0 | 0 |
| `@iwana/portal` | 482 | 5912 | 1 | 0 |
| `@iwana/api` integración PostgreSQL | 147 | 1217 | 36 | 2 suites de entorno |
| `@iwana/db` integración PostgreSQL | 99 | 423 | 0 | 4 suites de entorno |

Los rojos de entorno son las suites que exigen `DB_NAME=test`:
- api: `platform-access-settings` y `tenant-active-at-close`;
- db: 029, 031, 037 y 038.

La integración de api exige `E2E_TENANT_SLUG=test`; sin esa variable, los skips suben a 158.

## Ola 7 — Gobierno y transversales

**Gates de entrada:**
- G-1: ola 1 en G6.
- G-2: GO condicionado de `sec-eng` sobre el encargo, con SR7-01 a SR7-13 incorporadas.
- G-3: P-5, opción A, decidida por el usuario el 2026-12-03.

La rama se rebasó sobre `main` en `410ea3b6`, con las olas 2 a 6 integradas. Base de integración: `iwana_it_g7_ola7`. Migración tenant **235**.

**Alcance.** 66 rutas de users, access-control, configuration, búsqueda del portal (solo el grupo «usuarios»), audit, media, tenant y parties. 40 estaban pendientes. Se añaden dos rutas: `PATCH /users/:id/profile` y `POST /tenants/:id/admin-recovery`. El encargo manda si este resumen diverge.

**Diferencias de acceso admitidas:** 1 a 4 del encargo (suspensiones, exportación, P-5 y media). En `allowed` no cambia nada.

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base en `iwana_it_g7_ola7` | `gate-verifier` | G-1, G-2 | Conteo anotado |
| B1 | Claves, plantillas, 235, suspensiones y script de pendientes | `sr-backend` | B0 | 235 con `up`/`down` probados |
| B2 | D-1 a D-3, D-5 y D-6 en el API | `sr-backend` | B1 | Pruebas en verde |
| B3 | P-5 (opción A), SEC-1 y SEC-3 | `sr-backend` | B2, G-3 | Pruebas en verde |
| B4 | Retiro de `@Roles`, gate y OpenAPI | `sr-backend` | B3 | Foto solo con las diferencias admitidas; pendientes 70 → 31 |
| B5 | Portal D-9, web D-10 y E2E | `fe-platform`, `sr-qa` | B1; D-10 tras B3 | Portal y web en verde |
| B6 a B8 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer` y `sec-eng` | revisores | B4, B5 | Hallazgos corregidos |
| B9 | Gates | `gate-verifier` | B6 a B8 | En verde |

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA7-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA7-v1.0.md), con la matriz de dispatch. Lanzador: [PROMPT-MOD00-PERMISO-UNICO-OLA7-LAUNCH-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA7-LAUNCH-v1.0.md).

**Decidido por el usuario el 2026-12-04, y dentro de la ola:** P5-4 con la opción A' (`lookup` en la plantilla de AUDITOR) y A1 (`SUSPEND` y `DEMOTE` en la recuperación). El detalle está en el INFORME, ola 7, «Ampliación del 2026-12-04».

### Línea base de la ola 7 (B0)

Corrida el 2026-12-03 sobre `bc0d860f`, en serie, con `--maxWorkers=1`, sin Turbo ni Redis. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 72 | 972 | 0 | 0 |
| `@iwana/db` | 95 | 498 | 0 | 0 |
| `@iwana/api` | 713 | 10126 | 11 | 0 |
| `@iwana/api` (solo `*.arch.spec.ts`) | 15 | 161 | 0 | 0 |
| `@iwana/portal` | 485 | 5937 | 1 | 0 |
| `@iwana/web` | 46 | 416 | 0 | 0 |
| `@iwana/api` integración PostgreSQL | 148 | 1221 | 36 | 2 suites de entorno |
| `@iwana/db` integración PostgreSQL | 100 | 430 | 0 | 4 suites de entorno |

Para correr la integración hace falta compilar antes `@iwana/storage` y fijar `NODE_ENV=test`.

## Ola 8 — WFM y búsqueda global del portal

**Gates de entrada:**
- G-1: olas 1 a 7 en G6, integradas en `main` `63b94c94` (local, sin push).
- G-2: GO condicionado de `sec-eng` sobre el encargo, con SR8-01 a SR8-12 incorporadas.

La rama parte de `63b94c94`. Base de integración: `iwana_it_g7_ola8`. Migración tenant **236**.

**Alcance.** 34 rutas de WFM y `POST /portal/search`, que la ola 7 dejó pendiente. Se cierra S-10 en `POST /wfm/visit-requests`. El encargo manda si este resumen diverge.

**Diferencias de acceso admitidas:** ninguna en `allowed`. Solo metadatos (`permissions`, `roles`, `guards`) y las suspensiones D7.4, que no se ven en la foto.

| # | Bloque | Responsable | Depende de | Gate de salida |
| --- | --- | --- | --- | --- |
| B0 | Línea base en `iwana_it_g7_ola8` | `gate-verifier` | G-1, G-2 | Conteo anotado |
| B1 | 7 claves, plantillas, techos de suspensión y `@Permissions` en las 35 rutas | `sr-backend` | B0 | Foto sin cambios en `allowed` |
| B2 | Migración 236, suspensiones, script de pendientes y conteo D-7 | `sr-backend` | B1 | 236 con `up`/`down` probados |
| B3 | Decisiones por rol en servicios, S-10, D-8 y retiro de `@Roles` | `sr-backend` | B2 | Foto solo con las diferencias admitidas; pendientes 31 → 0 |
| B4 | Portal por permiso (Programación, suscriptor, eventualidades, buscador) | `fe-platform` | B1 | Portal en verde |
| B5 a B8 | `test-change-reviewer`, `boundary-reviewer`, `contract-drift-reviewer` y `sec-eng` | revisores | B3, B4 | Hallazgos corregidos |
| B9 | Gates | `gate-verifier` | B5 a B8 | En verde |

Encargo: [PROMPT-MOD00-PERMISO-UNICO-OLA8-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA8-v1.0.md), con la matriz de dispatch. Lanzador: [PROMPT-MOD00-PERMISO-UNICO-OLA8-LAUNCH-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA8-LAUNCH-v1.0.md).

### Línea base de la ola 8 (B0)

Corrida el 2026-12-04 sobre `63b94c94`, en serie, con `--maxWorkers=1` y bajo `flock`, sin Turbo. `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos |
| --- | --- | --- | --- | --- |
| `@iwana/shared` | 73 | 975 | 0 | 0 |
| `@iwana/db` | 95 | 498 | 0 | 0 |
| `@iwana/api` | 722 | 10357 | 11 | 0 |
| `@iwana/api` (solo `*.arch.spec.ts`) | 15 | 170 | 0 | 0 |
| `@iwana/portal` | 488 | 5977 | 1 | 0 |
| `@iwana/api` integración PostgreSQL | 150 | 1241 | 36 | 2 suites de entorno |
| `@iwana/db` integración PostgreSQL | 101 | 437 | 0 | 4 suites de entorno |

Gate de autoridad: 31 pendientes. La integración necesita `@iwana/storage` compilado y `NODE_ENV` sin el valor de `.env`.

**Cierre (G6, 2026-12-04):** B9 en verde y pendientes en 0. Conteos, revisiones y despliegue en [INFORME-MOD00-PERMISO-UNICO-v1.0 §Ola 8](../informes/INFORME-MOD00-PERMISO-UNICO-v1.0.md#ola-8--wfm-y-búsqueda-global-del-portal).

## Olas 2 a 8

El alcance y las rutas de cada ola están en [ADR-120 §6](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md#6-plan-de-ejecución-resumen). Cada ola sigue ADR-120 D7 y abre aquí su propia sección. Requisitos que este plan añade:

| Ola | Requisitos |
| --- | --- |
| 1 | (Detallada arriba) Ola 0 en G6.5; P-1 a P-4; H-4; grupos de campos y claves por superficie de §4.3.5 |
| 2 | (Detallada arriba) H-1, con la foto de la ola 0 como base; separar la importación de clientes de la de usuarios (SR-11) |
| 3 | (Detallada arriba) Antes de retirar `@Roles` de Organización: la anti escalada con lista vacía (`organization.service.ts:156`, `access-escalation.service.ts:90`) y el 409 que revela códigos de otras sedes (`:755`). Marcar `PATCH .../exceptions/:id` solo si su servicio filtra por sede |
| 4 | (Detallada arriba) Decisiones por rol dentro de servicios (`tasks.service.ts`, `comment-visibility.ts`) |
| 6 | Verificar los roles de 34 rutas de commercial |
| 7 | (Detallada arriba) Separar el alta de datos de `users.manage`; permiso propio para `GET /users/export` y minimizar sus campos de seguridad (SR-10); clasificar `PATCH tenants/me/settings` (SR-13); cerrar P-5 |
| 8 | (Detallada arriba) `POST /wfm/visit-requests` acota por sede antes de marcarse con `@SiteScopedPermissions` (S-10) |

## Dispatch de agentes y skills (ola 0)

| Bloque | Subagente (modelo/esfuerzo) | Obligatorias | De apoyo (condición) | Descartadas y por qué | Gate ejecutable |
| --- | --- | --- | --- | --- | --- |
| B0, B10 | `gate-verifier` (Sonnet medium) | `iwana-test-evidence` | — | Skills de implementación: solo ejecuta gates | `pnpm --filter <pkg> exec jest --maxWorkers=2` por paquete, en serie |
| B1 | `sr-backend` (Sonnet medium: lectura de metadatos sin cambio productivo) | `nestjs-expert`, `testing-patterns`, `typescript-expert` | `auth-implementation-patterns` (si duda de la semántica de `RolesGuard` o `PermissionsGuard`) | `iwana-tenant-migration`: B1 no migra. `openapi-spec-generation`: sin contrato nuevo | `pnpm --filter @iwana/api exec jest --maxWorkers=2 --testPathPattern '\.arch\.spec\.ts$'` |
| B2 | `sr-backend` (Opus high: migración que quita claves de gobierno y debe restaurarlas fila a fila, y contrato con varios consumidores) | `iwana-tenant-migration`, `auth-implementation-patterns`, `openapi-spec-generation` | `postgresql` (columnas y CHECK); `typescript-expert` (esquemas Zod del contrato) | `database-migration`: no toca el schema `public`. `bullmq-specialist`: sin colas | `pnpm --filter @iwana/db exec jest --maxWorkers=2 migrations/tenant/migration-order` y prueba `up`/`down` |
| B3 | `sr-backend` (Opus high: escalada, transacción y caché) | `auth-implementation-patterns`, `backend-security-coder`, `nestjs-expert` | `test-driven-development` (anti escalada, regla nueva sin ruta que la dispare) | `openapi-spec-generation`: el contrato es el v1.0 del prompt y B2 ya lo publicó | `pnpm --filter @iwana/api exec jest --maxWorkers=2 src/modules/users src/modules/access-control` |
| B4 | `sr-backend` (Opus high: SQL directo y caché de permisos) | `nestjs-expert`, `postgresql`, `testing-patterns` | `backend-security-coder` (si el SQL del predicado toma parámetros) | `iwana-tenant-migration`: sin migración propia | foto congelada de B1 con solo las diferencias admitidas |
| B5 | `fe-platform` (Sonnet high: contrato aprobado con varios consumidores en formularios de acceso) | `frontend-dev-guidelines`, `system-vocabulary-review`, `testing-patterns` | `frontend-security-coder` (si cambia el render de los permisos) | `core-components`: sin primitive nueva. `iwana-identity-ui-review`: sin patrón visual nuevo | `pnpm --filter @iwana/portal exec jest --maxWorkers=2 src/components/users src/components/settings` |
| B6 | `test-change-reviewer` (Sonnet high) | — (solo lectura) | — | Todas: no escribe código | — |
| B7 | `boundary-reviewer` (Opus high) | — (solo lectura) | `nestjs-expert` (si duda de un patrón de módulo) | Skills de implementación: no corrige | — |
| B8 | `contract-drift-reviewer` (Sonnet high) | — (solo lectura) | `typescript-expert` (deriva de tipos) | Skills de implementación: no corrige | — |
| B9 | `sec-eng` (Opus high) | `security-auditor` | — | `backend-security-coder`: audita, no implementa | — |

Restricciones de ejecución:
- Las pruebas y los gates corren en serie y con pocos workers.
- B1 a B4 son secuenciales y los ejecuta el mismo agente.
- B5 empieza cuando B2 publica el contrato v1.0 en `@iwana/shared` y corre en paralelo con B3 y B4. No toca `apps/api`.
- B6 a B9 corren en paralelo, porque son de solo lectura.

## Línea base de pruebas

La llena B0 antes de tocar código.

| Paquete | Suites | Tests | Skipped | Fuente |
| --- | --- | --- | --- | --- |
| `@iwana/api` | 680 | 9424 | 11 | `pnpm --filter @iwana/api exec jest --maxWorkers=2 --testPathIgnorePatterns 'postgres\.integration\.spec\.ts$'`, 2026-12-01 17:02 a 17:06 (-05), HEAD `0d7f8708`; 0 suites en rojo; 281,7 s |
| `@iwana/api` (solo `arch.spec`) | 10 | 68 | 0 | `pnpm --filter @iwana/api exec jest --maxWorkers=2 --testPathPattern 'arch\.spec'`, 2026-12-01 17:06 (-05), HEAD `0d7f8708`; 0 suites en rojo; 5,8 s. El patrón es regex: el punto también casa `search.spec` (3 de las 10 suites no son `*.arch.spec.ts`: `platform-users.search`, `inventory-picker-search`, `picker-search`); B1 compara contra este mismo comando. Subconjunto del conteo de `@iwana/api`, no se suma |
| `@iwana/shared` | 69 | 939 | 0 | `pnpm --filter @iwana/shared exec jest --maxWorkers=2`, 2026-12-01 17:01 (-05), HEAD `0d7f8708`; 0 suites en rojo; 7,4 s |
| `@iwana/db` | 95 | 498 | 0 | `pnpm --filter @iwana/db exec jest --maxWorkers=2`, 2026-12-01 17:02 (-05), HEAD `0d7f8708`; 0 suites en rojo; 4,7 s |
| `@iwana/portal` | 474 | 5663 | 1 | `pnpm --filter @iwana/portal exec jest --maxWorkers=2`, 2026-12-01 17:07 a 17:12 (-05), HEAD `0d7f8708`; 0 suites en rojo; 307,9 s |
| `@iwana/api` (solo `*.arch.spec.ts`) | 7 | 42 | 0 | B1: `--testPathPattern '\.arch\.spec\.ts$'`, HEAD `0d7f8708`, antes de sus dos suites nuevas. Patrón exacto para comparar en B10 |

`Tests` cuenta solo los que pasan; con los omitidos el total de Jest es api 9435, portal 5664. El `jest.config` del API ya ignora `*.postgres.integration.spec.ts`; el flag de la CLI lo repite con el mismo patrón, así que no pierde ningún ignore.

### Cierre de la ola 0 (B10)

Corrido el 2026-12-01 sobre HEAD `0d7f8708` más el diff sin commitear, `--maxWorkers=2`, en serie. `Tests` cuenta solo los que pasan, como la línea base.

| Paquete | Suites (antes → después) | Tests (antes → después) | Skipped (antes → después) | Rojos | Comando |
| --- | --- | --- | --- | --- | --- |
| `@iwana/shared` | 69 → 72 | 939 → 959 | 0 → 0 | 0 | `pnpm --filter @iwana/shared exec jest --maxWorkers=2` |
| `@iwana/db` | 95 → 95 | 498 → 498 | 0 → 0 | 0 | `pnpm --filter @iwana/db exec jest --maxWorkers=2` |
| `@iwana/api` | 680 → 685 | 9424 → 9497 | 11 → 11 | Reverificación: 1 suite, 2 tests (`src/modules/migration/uisp-api/uisp-api.client.spec.ts`, fuera del diff; reintentos contados por tiempo, `Expected length: 3, Received length: 4`); aislada, 2 corridas: 35/35. Las dos rojas previas (`log-error-safety.architecture`, `tenant-migration-revert`) pasan | `pnpm --filter @iwana/api exec jest --maxWorkers=2` |
| `@iwana/api` (solo `*.arch.spec.ts`) | 7 → 9 | 42 → 59 | 0 → 0 | 0 | `--testPathPattern '\.arch\.spec\.ts$'`; pasan `access-route-snapshot` y `permission-authority` |
| `@iwana/portal` | 474 → 474 | 5663 → 5686 | 1 → 1 | 0 en la reverificación (`SubscriberDocumentsPanel.importados` ya no queda en `aria-busy`; la corrida previa se clasifica como inestable) | `pnpm --filter @iwana/portal exec jest --maxWorkers=2` |
| `@iwana/api` integración PostgreSQL (base `test`, tenant migrado hasta la 227) | sin base → 35 suites y 1 omitida | sin base → 373 | sin base → 8 | 0 | `jest --config jest.integration.config.js` con `IWANA_DB_INTEGRATION_AVAILABLE=true`, módulos access-control, users, migration, organization, auth, crm contracts y subscribers, `cli/text-erasure-coverage` |
| `@iwana/db` integración PostgreSQL | sin base → 4 | sin base → 8 | sin base → 0 | 0 | `jest --config jest.integration.config.js`: 174, 226, 227 y `effective-access-profile.sql` |

El skip de integración es `contract-signature.postgres.integration.spec.ts` (8 tests): figura en `apps/api/integration-expected-skips.json`, necesita Redis real. `network-execution-event.wiring` no se corrió.

### Línea base de la ola 1 (B0)

Corrida el 2026-12-02 de 06:46 a 07:03 (-05) sobre HEAD `7a650791`, árbol limpio, en serie, `--maxWorkers=2`, sin Turbo. CI de `7a650791` en verde (runs 46874402790 y 46874402925). `Tests` cuenta solo los que pasan.

| Paquete | Suites | Tests | Skipped | Rojos | Comando |
| --- | --- | --- | --- | --- | --- |
| `@iwana/shared` | 72 | 959 | 0 | 0 | `pnpm --filter @iwana/shared exec jest --maxWorkers=2` |
| `@iwana/db` | 95 | 498 | 0 | 0 | `pnpm --filter @iwana/db exec jest --maxWorkers=2` |
| `@iwana/api` | 686 | 9532 | 11 | 0 | `pnpm --filter @iwana/api exec jest --maxWorkers=2` |
| `@iwana/api` (solo `*.arch.spec.ts`) | 9 | 62 | 0 | 0 | `--testPathPattern '\.arch\.spec\.ts$'`; subconjunto, no se suma |
| `@iwana/portal` | 474 | 5688 | 1 | 0 | `pnpm --filter @iwana/portal exec jest --maxWorkers=2` |
| `@iwana/api` integración PostgreSQL, todas | 144: 137 verdes, 1 roja, 6 omitidas | 1157 | 36 | 1 suite, 2 tests | `cd apps/api && DB_NAME=test IWANA_DB_INTEGRATION_AVAILABLE=true E2E_TENANT_SLUG=test pnpm exec jest --config jest.integration.config.js --maxWorkers=2 --forceExit` |
| `@iwana/db` integración PostgreSQL, todas | 94: 92 verdes, 2 rojas | 395 | 0 | 2 suites, 36 tests | mismo comando en `packages/database` |

- **Rojos de entorno local, conocidos:** db 029 y 031 (permisos de la base de desarrollo); api `network-execution-event.wiring.postgres.integration.spec.ts`, 2 tests con `42501` en un SELECT, rojo también aislado. No estaba en la línea base de la ola 0. No se corrigen en esta ola; B9 los compara contra esta tabla.
- **Omitidas de api:** 5 en `apps/api/integration-expected-skips.json`; la sexta, `cli/reencrypt-aes.pii.postgres.integration.spec.ts`, depende de `IWANA_K2_REENCRYPT_INTEGRATION`, que el runbook prohíbe en local.

## Cierre

INFORME de la fase: `docs/informes/INFORME-MOD00-PERMISO-UNICO-v1.0.md`. Lo crea B10 y se actualiza por ola. Lleva:
- el conteo antes → después por paquete;
- las líneas agregadas y quitadas;
- los atajos con límite;
- lo omitido y el riesgo que queda;
- el cierre de S-13 (`4ad431b7`) y su G6.5.

**Estado (2026-12-04):** olas 0 a 8 en `main`; cierre técnico en el [INFORME](../informes/INFORME-MOD00-PERMISO-UNICO-v1.0.md#cierre-técnico-de-la-fase-2026-12-04-g65-pendiente), a la espera del G6.5.

## Lanzamiento

La ola 0 es multiagente. Su launcher, [PROMPT-MOD00-PERMISO-UNICO-OLA0-LAUNCH-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA0-LAUNCH-v1.0.md), es la fuente y prevalece si diverge de este espejo.

> Actúa como `sr-backend`. Lee `AGENTS.md`, `docs/adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md`, PRD-MOD00 §4.3.5 y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA0-v1.0.md` §B1 a §B4, en orden.
> Antes de escribir código, lee los `SKILL.md` que la matriz de dispatch del plan asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`, como documentación. Confirma que B0 anotó la línea base.
> Consumes el contrato congelado v1.0 del encargo: no lo modifiques; si necesitas cambiarlo, emite `[BLOQUEO]` y para.
> Alcance: solo B1 a B4. Fuera de alcance: retirar techos `@Roles`, `allowedRoles` del portal, grupos de campos del suscriptor y la consola de plataforma.
> Cierras cuando la foto congelada solo muestre las cuatro diferencias admitidas y pasen tus pruebas. Reporta entregables con ruta, conteo real de pruebas y deuda nueva por severidad.

### Ola 1

La ola 1 es multiagente. Su launcher, [PROMPT-MOD00-PERMISO-UNICO-OLA1-LAUNCH-v1.0](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA1-LAUNCH-v1.0.md), es la fuente y prevalece si diverge de este espejo.

> Actúa como `sr-backend`. Lee `AGENTS.md`, ADR-120 D4 y D7, PRD-MOD00 §4.3.5 y tu encargo `docs/prompts/PROMPT-MOD00-PERMISO-UNICO-OLA1-v1.0.md` §B1 a §B3, en orden.
> Antes de escribir código, lee los `SKILL.md` que la matriz del plan (sección «Ola 1») asigna a cada bloque, en `.agents/skills/<nombre>/SKILL.md`, como documentación. Confirma que B0 anotó la línea base.
> Consumes las claves congeladas v1.0 del encargo. Si un techo no cuadra, emite `[BLOQUEO]` y para.
> Alcance: solo el módulo de suscriptores. Fuera de alcance: los techos de contratos, expedientes y facturación, y lo que incrustan OT, visitas y tickets.
> Cierras cuando la foto solo muestre las diferencias admitidas del plan y pasen tus pruebas. Reporta entregables con ruta, conteo real de pruebas y deuda nueva por severidad.
