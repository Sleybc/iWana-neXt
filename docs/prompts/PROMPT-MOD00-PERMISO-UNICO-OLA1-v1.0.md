# PROMPT — MOD00 · Permiso como única autoridad, ola 1 (CRM Suscriptores)

**Versión:** 1.0 · **Fecha:** 2026-12-02 · **Generado por:** AI-EM-ARCH
**Launcher:** [PROMPT-MOD00-PERMISO-UNICO-OLA1-LAUNCH-v1.0](PROMPT-MOD00-PERMISO-UNICO-OLA1-LAUNCH-v1.0.md) · **Plan:** [2026-12-01-adr120-permiso-autoridad-unica](../plans/2026-12-01-adr120-permiso-autoridad-unica.md), sección «Ola 1»

## Entradas

- **ADR:** [ADR-120](../adrs/ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) D4 y D7, aprobado.
- **Requisitos:** [PRD-MOD00 §4.3.5](../prds/PRD-MOD00-CONFIGURACION-CONTROL-PLANE-v1.0.md), RF-ACC-32 a RF-ACC-35, los grupos de campos y P-1 a P-4, decididos el 2026-12-02.
- **Base de la ola 0:** foto congelada, gate de autoridad, `@SiteScopedPermissions`, `request.effectivePermissions` y migraciones 225 a 227. Está en `apps/api/src/modules/access-control/tests/` y en el [INFORME](../informes/INFORME-MOD00-PERMISO-UNICO-v1.0.md).
- **Inventario de rutas, superficies y pruebas del 2026-12-02:** lo resumen las tablas de abajo. Las líneas exactas se confirman contra el código.

## Claves congeladas (v1.1 de la ola 1)

v1.1 (2026-12-02, AI-EM-ARCH), aditiva: `crm.subscribers.contact.email.list`, porque la foto de B1 mostró que ADMIN ve hoy el correo en el listado y SR-04 lo saca de `contact.list`. No se admite como tercera diferencia.

Hay una clave por techo actual. Los nombres son el contrato. Si la foto demuestra que dos claves tienen siempre los mismos roles, se pueden unir, y si un techo no cuadra se puede dividir más, pero solo con `[BLOQUEO]` y aprobación de AI-EM-ARCH.

| Clave | Rutas | Roles que la reciben en su plantilla (equivalencia) |
| --- | --- | --- |
| `crm.subscribers.list` | GET listado, queue-counts, POST search por texto | ADMIN, NOC, SALES, SUPPORT, ACCOUNTANT |
| `crm.subscribers.lookup` | búsqueda exacta por documento, NIT, correo o teléfono (POST search y búsqueda del portal) | ADMIN, NOC, SALES, SUPPORT, ACCOUNTANT |
| `crm.subscribers.read` | GET `:id` y `:id/360`, sobre todos los suscriptores | ADMIN, SALES, SUPPORT, ACCOUNTANT, AUDITOR |
| `crm.subscribers.read_assigned` | las mismas rutas, solo sobre suscriptores con OT o visita activa del usuario | TECHNICIAN (P-2) |
| `crm.subscribers.lifecycle.read` | GET `:id/lifecycle-changes` | ADMIN, SALES, SUPPORT, ACCOUNTANT, AUDITOR |
| `crm.subscribers.lifecycle.note.read` | nota de cancelación en el historial, hoy leída con `manage` (SR-06) | ADMIN, SALES, SUPPORT, ACCOUNTANT |
| `crm.subscribers.dashboard.read` | GET dashboard/summary | ADMIN, SALES, ACCOUNTANT |
| `crm.subscribers.documents.read` | pestaña de documentos y contratos firmados (lectura y descarga) | ADMIN, SALES, SUPPORT, ACCOUNTANT, AUDITOR |
| `crm.subscribers.notes.read` / `.notes.read_assigned` | GET notas | `read`: ADMIN, NOC, SALES, SUPPORT, ACCOUNTANT, AUDITOR; `read_assigned`: TECHNICIAN (P-2, SR-11) |
| `crm.subscribers.tags.read` | GET catálogo de etiquetas | los mismos 7 |
| `crm.subscribers.tax.read` | solo GET `tax-profile`. Los campos tributarios de la ficha y del listado siguen con `read` y `list` (SR-05) | ADMIN, ACCOUNTANT |
| `crm.subscribers.create` | POST alta, PATCH `:id`, PATCH sección | ADMIN, SALES |
| `crm.subscribers.delete` | DELETE `:id` | ADMIN |
| `crm.subscribers.tags.manage` | catálogo de etiquetas: alta, edición y baja | ADMIN |
| `crm.subscribers.status.manage` | PATCH estado; vista previa, suspender, reactivar y terminar servicio o contrato (`contracts.controller`, techo hasta la ola 5) | ADMIN, SUPPORT |
| `crm.subscribers.annotate` | alta de notas, asignación y retiro de etiquetas | ADMIN, SALES, SUPPORT |
| `crm.subscribers.tax.manage` | escrituras tributarias | ADMIN, ACCOUNTANT |
| `crm.subscribers.override` | `manualOverrideReason` en el alta, hoy decidido por rol en `subscribers.controller.ts:347` (SR-15, D7.3) | ADMIN |
| `crm.billing_cycles.read` | GET `/crm/billing-cycles` y `cutoff-agenda` (techo hasta la ola 5) (SR-07) | ADMIN, NOC, SALES, SUPPORT, ACCOUNTANT, AUDITOR |
| `crm.expedientes.retry_conversion` | POST `/crm/expedientes/:id/retry-conversion` (techo hasta la ola 5) (SR-07) | ADMIN |
| `crm.subscribers.contact.read` / `.contact.read_assigned` | grupo Contacto completo en la ficha | por equivalencia con la ficha actual |
| `crm.subscribers.contact.list` | solo `phone`, `altContactPhone` y `whatsapp` en el listado; el correo y `altContactName` no salen en el listado (SR-04) | por equivalencia con `SUBSCRIBER_LIST_FIELD_ROLE_MAP` |
| `crm.subscribers.contact.email.list` (v1.1, aditiva) | solo `email` en el listado: conserva la equivalencia de ADMIN sin romper SR-04 | ADMIN; ninguna otra plantilla. El administrador puede darla en un rol de empresa |
| `crm.subscribers.address.read` / `.address.read_assigned` | grupo Dirección completo en la ficha | por equivalencia |
| `crm.subscribers.address.list` | solo `address`, `neighborhood`, `city` y `department` en el listado; coordenadas, `postalCode` y `coverageNodeId` no salen (SR-04) | por equivalencia |
| `crm.subscribers.document.read` (existe) / `.document.list` | ficha / listado; en el listado el documento sale enmascarado y solo completo si además se tiene `document.read` (SR-04) | ficha: los 4 de hoy; listado: los del mapa (SALES no) |
| `crm.subscribers.personal.read` | `birthDate`, `manualOverrideReason` y `commercialNotes`. `stratum`, las etiquetas y los datos tributarios siguen con `read` y `list` (SR-05) | por equivalencia |

**Notas sobre las claves:**
- `crm.subscribers.manage` y `crm.subscribers.read` antiguos se traducen en la migración 228 y salen de las plantillas. La nueva `crm.subscribers.read` conserva el nombre con su significado nuevo («ficha, todos»), y la traducción lo tiene en cuenta.
- `POST /crm/expedientes/:id/retry-conversion` conserva su techo ADMIN hasta la ola 5. Recibe la clave que la foto indique.
- Todas las claves con datos personales llevan `personalData` y una finalidad de producto, como en la ola 0.
- `CONTRACTOR` no las recibe en su plantilla (P-1): las puede dar el administrador.

## Condiciones de seguridad (sec-eng, 2026-12-02: GO condicionado)

Mandan sobre el resto del encargo si chocan.

- **SR-01, traducción de perfiles propios.**
  - Por cada perfil con una clave antigua, las claves nuevas son las que el techo admite para la categoría de cada usuario asignado. Si los asignados difieren, se usa la intersección y se reporta. Si no hay asignados, se usa `base_role_constraint`; si también es nulo, ninguna clave. ADMIN no cuenta.
  - Antes de B3 se aplica D7.4: se calculan por tenant las claves que ganarían efecto y se suspenden hasta que el administrador las confirme con finalidad. Se cuentan las asignaciones entre categorías.
  - Prueba de integración con un perfil propio por cada categoría: SUPPORT, ACCOUNTANT, HR y CONTRACTOR.
- **SR-02, búsqueda por texto.** Sin `lookup`, la búsqueda por texto no compara ningún identificador, ni exacto ni parcial: documento, NIT de persona natural, teléfono y correo. El NIT de persona jurídica puede seguir. Prueba: una búsqueda parcial por NIT de persona natural sin `lookup` devuelve 0.
- **SR-03, ficha con alcance.**
  - Un decorador «cualquiera de» deja el alcance en el request: `ALL` o `ASSIGNED`.
  - Con `ASSIGNED`, el puerto se consulta antes que cualquier otra comprobación. Si no hay asignación, la respuesta es el mismo 404, cuerpo incluido, que para un id inexistente, y queda auditada.
  - Una prueba de arquitectura exige que todo handler que acepte `_assigned` consulte el puerto.
- **SR-08, prueba de cierre.** Recorre todos los tipos de respuesta del módulo, con sus objetos anidados:
  - en la 360: la dirección de instalación, la fiscal, `fiscalName`, `installationNotes`, `expedienteSummary` y `quotes`;
  - `primaryService.city` y `alias`;
  - `municipality` y `maskedDocument` del portal.

  Ningún campo personal queda sin grupo.
- **SR-09, permisos ausentes.** Si el request no trae permisos efectivos, la proyección es la mínima. La única excepción es la plataforma, documentada como hoy. Lleva prueba.
- **SR-10, alcance «asignados».**
  - Cuenta una OT en `ASSIGNED`, `EN_ROUTE`, `IN_PROGRESS` o `BLOCKED`, esta última con una cota de tiempo configurable. Se compara por uuid canónico, porque `subscriber_id` es varchar.
  - También cuenta un evento de agenda en `SCHEDULED`, `EN_ROUTE` o `IN_PROGRESS`, dentro de una ventana configurable alrededor de su horario.
  - Son dos puertos, uno de tasks y otro de wfm, que se combinan en CRM. Hay que resolver cómo el evento llega al suscriptor (`schedule_events` no tiene `subscriber_id`): por OT o por visita. Si no hay vía sin leer tablas ajenas, `[BLOQUEO]`.
- **SR-12, `lookup`.**
  - Mismo contador por actor en POST search y en la búsqueda del portal: 120 por hora, como el portal.
  - La auditoría guarda el tipo de identificador, el número de resultados, los ids encontrados y la superficie. Sin el término y sin su HMAC.
  - Pocos resultados como máximo. Un titular bloqueado o anonimizado responde igual que uno inexistente.
- **SR-13, umbral.**
  - Cuenta suscriptores distintos por actor y por hora.
  - Si Redis falla, no bloquea.
  - Mínimo y máximo configurables, y cada cambio auditado.
  - Un aviso por ventana, sin el correo del actor.
  - Un segundo aviso por filas servidas en el listado (`LIST_ACCESS`) y por consultas `lookup`.
- **SR-14, riesgo residual.** Lo que muestran OT, tickets, contratos y expedientes no se rige todavía por estos grupos. Se anota en la descripción del catálogo y en el INFORME. RF-ACC-32 no se declara cumplido hasta la ola 5.
- **SR-07, consumidores fuera del módulo.**
  - Los ciclos de facturación usan `crm.billing_cycles.read`.
  - En tickets, el nombre del solicitante acepta cualquiera de `list`, `read` o `read_assigned` hasta la ola 4.
  - `retry-conversion` usa `crm.expedientes.retry_conversion`.
  - Se añade una tabla con cada uso de `CRM_SUBSCRIBERS_READ` o `MANAGE` fuera del módulo y su clave de destino.

## §B1 — Claves, migración 228 y foto

1. **Catálogo.** Las claves van en el catálogo, `@iwana/shared` y la constante, con disponibilidad, módulo, `personalData` y finalidad.
2. **Migración tenant 228.** Traduce las claves antiguas a las nuevas en **todos** los perfiles: plantillas, perfiles de sistema y perfiles propios. La traducción sigue los roles que hoy admite cada techo (ADR-120 D7.2). La 228 también ajusta las plantillas, en el mismo commit que la constante. El `down` es simétrico; guarda un respaldo fila a fila si pierde información.
3. **Foto congelada.** Se amplía para registrar, por categoría, los campos de cada superficie (ficha, 360, listado y búsqueda), además de los modos de búsqueda.
4. **Comprobación.** Tras la 228, la foto no tiene ninguna diferencia. Todavía no se retira ningún techo.

## §B2 — Proyección por permiso en el módulo

1. **Proyección del listado.** `projectSubscriberForList` y `SUBSCRIBER_LIST_FIELD_ROLE_MAP` dejan de usar el rol. La proyección se calcula con `request.effectivePermissions` (H-4) y los grupos de §4.3.5. Lo mismo vale para `sanitizeResponse` (ficha y 360), las notas, el perfil tributario y el proveedor de la búsqueda del portal.
2. **Lecturas repetidas de permisos.** Se retiran las que no usan el request, en el módulo y en `crm/document-fields-access.interceptor.ts`, con sus subclases:
   - en `subscribers.controller.ts`, `resolveBlockedReadAccess` y `resolveDocumentReadForWrite`;
   - en `billing-documents.service.ts`, el `hydrate`.

   Si la ruta es de sede (`@SiteScopedPermissions`), el request no lleva permisos: se mantiene la lectura sin sede, documentada en una línea.
3. **Búsqueda por identificador** (`lookup`, RF-ACC-33):
   - responde solo id y nombre visible;
   - registra cada consulta, también las que no encuentran nada, sin guardar el término;
   - la búsqueda por texto no hace coincidencia exacta por identificador si falta `lookup`.
4. **Alcance «asignados»:**
   - Crea un puerto de solo lectura en `tasks` que responda si el usuario tiene una OT activa como técnico asignado, o un evento de agenda activo como `assigned_user_id`, sobre ese suscriptor. Para OT, activa es no terminal y no anulada.
   - Cuadrillas: fuera, como atajo con su límite.
   - Las claves `_assigned` solo dan la ficha y los grupos cuando el puerto lo confirma. Si no, responden 404, no 403, para no revelar que el suscriptor existe.
5. **Umbral de `RECORD_ACCESS`** (RF-ACC-34):
   - contador Redis por tenant y actor, con el patrón de `PortalSearchRateLimiter`;
   - umbral configurable: por defecto 300 fichas por hora;
   - al superarlo, aviso sin PII (`logger.warn` y una entrada de auditoría). No bloquea.
6. **OpenAPI:** se actualizan los 403 y la proyección.
7. **Fuera de alcance:** `GET tax-profile` escribe hoy (`getOrCreateProfile`). Se documenta, no se cambia.

## §B3 — Retiro del techo

1. Se retira `@Roles` de las rutas de alcance. Se conservan el guard de audiencia con sus roles de plataforma y `@Permissions` con las claves nuevas.
2. La foto solo muestra la diferencia admitida, P-2. Se lista en el fixture con su motivo.
3. Se invierten, no se borran, las pruebas que fijan techos:
   - `subscribers.controller.fase2.http.spec.ts` (CA-S404-10 y POST con `manage`);
   - `subscribers.controller.spec.ts:247-273`;
   - las de dashboard y etiquetas;
   - `portal-search-providers.canonical-access.spec.ts`;
   - `access-permission-catalog.invariant.spec.ts`: las que fijan `@Roles` para estas rutas;
   - `subscriber-projection.spec.ts`.
4. Se quita la entrada `subscriber` de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP` y su uso en el API. El proveedor queda gobernado por `requiredPermission` más `lookup`.

## §B4 — Portal

1. **Menú.** Suscriptores sale de `allowedRoles` en `portal-nav.ts` y se deriva solo de `crm.subscribers.list`, o de `read`/`read_assigned` para el acceso por ficha.
2. **Búsqueda.** El grupo de suscriptores se deriva del permiso (`search-model.ts`).
3. **Datos restringidos.** Por cada grupo de campos sin permiso se muestra «Restringido por tu rol». Afecta a la ficha, el resumen, el peek, la tarjeta móvil, las secciones y el mapa, que no se muestra sin `address`.
4. **Decisiones por rol.** Las de `SubscribersListClient.tsx:211` y `SubscriberSupportTab.tsx:172` y `:635` pasan a ser por permiso.
5. **Pruebas:** se invierten CA-NAV-02 (`Sidebar.spec.tsx`) y `search-model.spec.ts:701`, y los mocks de permisos se mantienen estables.

## Pruebas obligatorias

| Caso | Bloque |
| --- | --- |
| La 228 traduce en plantillas, en perfiles de sistema y en un perfil propio; el `down` las restaura | B1 |
| La foto sin diferencias tras la 228 | B1 |
| Un rol de empresa con `list` sin `contact.list`: el listado no muestra el contacto; con `contact.read` la ficha sí | B2 |
| SALES no ve el documento en el listado y sí en la ficha | B2 |
| La búsqueda por identificador sin `lookup` no encuentra; con `lookup` devuelve solo id y nombre, y queda auditada | B2 |
| Un técnico con `read_assigned`: 200 con OT activa y 404 sin ella | B2 |
| El umbral de `RECORD_ACCESS` avisa y no bloquea | B2 |
| Las claves de escritura (`create`, `delete`, `tags.manage`, `status.manage`, `annotate`, `tax.manage`, `override`): cada rol solo escribe lo que hoy puede | B3 |
| La foto solo con las diferencias admitidas | B3 |
| Integración PostgreSQL de suscriptores, contratos y expedientes (S-13), y todas las suites de integración de db | B0, B9 |

## Restricciones

- Solo pnpm.
- Pruebas en serie, con `--maxWorkers=2`.
- Sin `any`.
- Sin PII en logs ni en fixtures.
- Sin acceso a tablas de otro módulo: el alcance «asignados» va por puerto.
- No se retiran techos fuera del alcance.

## Stop

Se detiene y se escala a AI-EM-ARCH en estos casos:
- La foto muestra una diferencia distinta de P-2.
- Un techo no cuadra con ninguna clave congelada.
- El alcance «asignados» exige leer tablas de otro módulo sin puerto.
- Un umbral o texto requiere una cita normativa.

## Salida

- Gates de merge de `@iwana/shared`, `@iwana/db`, `@iwana/api` y `@iwana/portal` en verde, sin bajar de la línea base.
- Todas las suites de integración en verde.
- Migración 228 reversible.
- Revisiones B5 a B8 sin hallazgos abiertos.
- Sección de la ola 1 en el INFORME.
- Enmiendas documentales: spec del mapa campo × rol, PRD MOD05 Fase 04 §9.4 D3, adenda C-API-1 §5, spec CA-NAV-02 y ADR-119 D5.
