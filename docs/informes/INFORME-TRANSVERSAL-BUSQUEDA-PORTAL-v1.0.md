# INFORME — Búsqueda global del portal

| Campo | Valor |
| --- | --- |
| **Fecha** | 2026-11-30 |
| **Decisión** | [ADR-119](../adrs/ADR-119-Busqueda-Global-del-Portal-sobre-PostgreSQL.md) (Aprobado 2026-11-30) |
| **Spec** | [2026-11-30-portal-busqueda-global-ux](../specs/2026-11-30-portal-busqueda-global-ux.md) v1.1 (Aprobada) |
| **Plan** | [2026-11-30-portal-busqueda-global](../plans/2026-11-30-portal-busqueda-global.md) |
| **Estado** | Ola 1 en `886124c2` (desplegada en el estable) · Ola 2 en `ddbf2ba1` · Ola 3 en G6, sin commit · sin push · E2E contra API real pendiente |

## Ola 1 — capa 0

**Entrega** (CA-1 a CA-15 y CA-44, sin backend nuevo):

- Sin documento, teléfono ni correo en subtítulos, resaltados, `aria-label` ni URLs; el resaltado solo en el título y sin parsear HTML del título.
- Texto corrupto («M?dulos», separadores «?») retirado; «Ir a» sale de `portal-nav.ts` con el filtro de rol y permiso del menú. `PORTAL_SEARCH_MODULES`, `highlightMatch` y `withSearchFallback` retirados.
- Solo se consultan los listados que el rol ve; un 403 omite el grupo; 5xx, red o tiempo marcan error en ese grupo con «Reintentar»; el tiempo máximo se conserva al cancelar.
- Un combobox y un listbox según APG, con `aria-activedescendant`, región en vivo única, Enter diferido (DEC-1) y `scrollIntoView`.
- Móvil con `ShellSearchSheet`: diálogo modal, trampa de foco y retorno al botón «Buscar».
- 3 caracteres mínimos y 250 ms de espera. Etiquetas en español, sin enums crudos.
- DEC-4: el grupo Usuarios sale de la búsqueda hasta la capa 1 (la lista no abre por id); el módulo sigue en «Ir a».

**Evidencia**

| Gate | Resultado |
| --- | --- |
| Lint `@iwana/portal` | 0 errores (42 avisos previos, ninguno en archivos de la ola) |
| Typecheck `@iwana/portal` | Sin errores |
| Pruebas `@iwana/portal`, jest directo sin Turbo, `--maxWorkers=2` | Suites 468 → 472 · Tests 5460 → 5543 · Skipped 1 → 1. Única falla en la corrida completa: guardia `jest-context-mocks-stable` sobre el spec nuevo `TopHeader.search.spec.tsx`; corregida y repetida: guardia, búsqueda, `TopHeader` y arquitectura 8/8 suites, 84/84 tests |
| `c3-no-token-storage` | Verde |
| Sin PII en logs ni storage en `components/search/` | 0 coincidencias |
| `test-change-reviewer` | Sin ajuste que oculte regresión. Cerró 6 huecos, dos de ellos defectos: título con `<mark>` literal pintado como resaltado y 401 que dejaba `aria-busy` |
| OpenAPI y migraciones | No aplican: sin backend |

Los conteos del paquete incluyen pruebas nuevas de otras sesiones (`nav-counters`, Sidebar, Dashboard) que no son de esta ola.

**Líneas:** +1894 / −969 en archivos modificados y 949 en archivos nuevos (`search-model.ts`, `search-view.ts` y tres specs).

**Atajos:** el `<mark>` del título copia las clases de `SearchHighlight` porque ese componente solo acepta HTML; candidato a primitive de `@iwana/ui` (ds-owner). Popover con `rounded-[28px]` y sombra arbitrarios hasta que ds-owner resuelva §13 de la spec.

**Revisión en el estable** (`https://10.0.0.254:8443`, sesión de administrador): estado vacío con «Ir a» agrupado como el menú; con 2 caracteres pide 3; «fac» muestra «Sin resultados» y «Ir a → Facturas, Pagos»; ↓ activa la opción con barra y anillo; el árbol de accesibilidad expone un `combobox` «Buscar en el portal» y un `listbox` «Resultados de búsqueda». El tenant no tiene suscriptores ni oportunidades, así que los grupos remotos no se vieron con datos.

**Omitido y riesgo:** hoja móvil no revisada en navegador (cubierta con jest); contraste verificado por clases, no medido; borde del campo en `gray-100` bajo 3:1 (fuera de los CA); el término de Oportunidades sigue en la URL del GET de su listado hasta la capa 1.

## Ola 2 — B4 (núcleo y proveedores de `crm` y `users`)

**Contrato congelado:** `POST /api/v1/portal/search`, versión **1** al cerrar B4 (`PORTAL_SEARCH_CONTRACT_VERSION`), hoy **2** (B5 y el lote de B6-B8, más abajo), en `packages/shared/src/contracts/search/portal-search.contract.ts`. Cambios posteriores suben la versión y se avisan a fe-platform y sr-qa. Espejo OpenAPI en `apps/api/src/modules/search/portal/portal-search.openapi.ts`, con prueba de deriva de claves.

**Proveedor → roles y permiso** (copiados del listado canónico; `portal-search-providers.canonical-access.spec.ts` los compara con los decoradores):

| Grupo | Roles de tenant | Permiso | Origen |
| --- | --- | --- | --- |
| `subscriber` | ADMIN, NOC, SALES, SUPPORT, ACCOUNTANT | `CRM_SUBSCRIBERS_READ` | `crm/subscribers/subscribers.controller.ts:362-364` |
| `contract` | ADMIN, SALES, SUPPORT, AUDITOR | `CRM_EXPEDIENTES_READ` | `crm/contracts/contracts.controller.ts:389-397` |
| `opportunity` (expediente, ADR-067 cl. 4) | ADMIN, NOC, SALES, SUPPORT, AUDITOR | `CRM_EXPEDIENTES_READ` | `crm/expedientes/expedientes.controller.ts:149-158` |
| `user` | ADMIN | `USERS_READ` | `users/users.controller.ts:99-101` |

`PlatformRole.SYSTEM_ADMIN` de los listados no se copia: el endpoint solo admite tenant (D1).

**Evidencia** (jest directo sin Turbo, `--maxWorkers=2`; línea base en el plan):

| Gate | Resultado |
| --- | --- |
| Pruebas `@iwana/shared` | Suites 67 → 68 · Tests 860 → 870 · Skipped 0 → 0 |
| Pruebas `@iwana/api` | Suites 673 → 677 · Tests 9297 → 9347 · Skipped 11 → 11; la invariante `reencrypt-aes` pidió inventariar el proveedor de suscriptores como lector de la clave PII (solo descifra); corregida y repetida en verde |
| Integración `portal-search.postgres` (`DB_NAME=test`) | 1 suite, 11/11: token de plataforma, TECHNICIAN/AUDITOR, Habeas Data, sin PII, timeout en PostgreSQL, comodines, `exactMatch`, auditoría D9, 429 |
| Lint / typecheck `@iwana/api` y `@iwana/shared` | 0 errores (6 avisos previos fuera de la ola) / sin errores |

**Atajos:** presupuesto por grupo de 1000 ms sin medición (recalibrar con la p95 de D2). ~~La lectura de marcas de bloqueo va por el puerto de `privacy`, fuera del `statement_timeout`~~: resuelto en el lote de B6-B8 (las marcas se leen en la transacción del proveedor).

**Omitido y riesgo:** «sede» del usuario interno (§2.1) no existe en el modelo; no se agregó campo. Un 429 no deja entrada de auditoría (solo log de alerta sin término). Teléfonos y documentos guardados con formatos distintos a las variantes probadas (crudo, dígitos, puntos de miles, `+57`) no coinciden. El índice de texto de suscriptores, contratos y expedientes no se revisó (B5).

## Ola 2 — B5 (tickets, órdenes, facturas y equipos)

**Contrato v2** (`PORTAL_SEARCH_CONTRACT_VERSION = '2'`, aprobado por AI-EM-ARCH): suma, sin tocar los cuatro ítems de v1, los ítems `ticket`, `execution_order`, `invoice` y `equipment` en el esquema Zod `.strict()`, el espejo OpenAPI y su prueba de deriva. `ip_assignment` queda fuera de la fase 1: no existe un listado canónico de IP del que copiar roles y permiso, ni destino por id. Sigue siendo tipo de grupo, pero ningún proveedor lo produce. El backend no devuelve ruta: el destino lo resuelve el portal (DEC-2). fe-platform y sr-qa reciben el aviso del orquestador para B10/B11.

**Proveedor → roles y permiso** (copiados del listado canónico; la misma prueba `portal-search-providers.canonical-access.spec.ts` los compara con los decoradores):

| Grupo | Roles de tenant | Permiso | Origen | Alcance por fila copiado del listado |
| --- | --- | --- | --- | --- |
| `ticket` | ADMIN, NOC, SUPPORT, TECHNICIAN, CONTRACTOR, AUDITOR | `ASSURANCE_TICKETS_READ` | `assurance/assurance.controller.ts:172-181` | TECHNICIAN y CONTRACTOR solo ven los asignados a ellos (`tickets.service.ts:507`) |
| `execution_order` | ADMIN, NOC, SUPPORT, TECHNICIAN, CONTRACTOR | `OPERATIONS_EXECUTION_ORDERS_READ` | `tasks/execution-orders.controller.ts:172-175` | Sin anuladas; TECHNICIAN y CONTRACTOR, solo las suyas o el pool reclamable fuera de `CREATED` (`execution-orders.service.ts:1086-1099`) |
| `invoice` | ADMIN, ACCOUNTANT, SUPPORT, SALES, AUDITOR | `BILLING_INVOICES_READ` | `billing/documents/billing-documents.controller.ts:264-266` | Ninguno |
| `equipment` | ADMIN, NOC, SUPPORT, TECHNICIAN, AUDITOR | `INVENTORY_STOCK_READ` | `inventory/inventory.controller.ts:384-386` | Ninguno |

CONTRACTOR queda en tickets y órdenes porque el listado canónico lo tiene; el orquestador lo señala a producto aparte.

**Qué busca cada proveedor** (solo identificadores por igualdad, sin texto libre ni `ILIKE`; `searchesText = false`):

| Grupo | Identificador | Columna e índice (verificados sobre un schema migrado) |
| --- | --- | --- |
| `ticket` | número (`ticket_number`) y CUN | `support_tickets (tenant_id, ticket_number)` único; `uq_support_tickets_tenant_pqr_cun` |
| `execution_order` | número | `uq_execution_orders_tenant_number` |
| `invoice` | número | `billing_documents (tenant_id, number)` único |
| `equipment` | serial y MAC | `uq_serialized_assets_tenant_normalized_serial` y `_mac` |

**Migraciones:** ninguna. Los seis índices existen (una prueba lo comprueba en un schema migrado) y ningún proveedor usa texto libre, así que `unaccent` no se instaló.

**Titulares (D5).** Ticket, orden y equipo resuelven el titular por `CrmSubscriberReadPort.resolveTicketParties`, en la transacción del proveedor y con su `statement_timeout`. Lo hace el helper `crm/ports/without-protected-titulars.ts`. Factura lo resuelve por `BillingContractReadPort.findTitularRefs` más las marcas de privacidad. Ninguno lee tablas del CRM. Como cada identificador es único por tenant, la consulta trae como mucho 1 o 2 filas, sin `LIMIT`. El total y `exactMatch` se calculan después de excluir lo protegido.

**Desviaciones respecto de lo aprobado:**

- El ítem `ticket` no lleva `privacy`.
- Ningún proveedor de B5 sirve titulares protegidos ni siquiera con `canSeeBlocked` (`PRIVACY_READ` o `CRM_BLOCKED_DATA_READ`). Es más estricto que D5, igual que el detalle del ticket, y `blockedServed` es siempre 0. El puerto del CRM no distingue bloqueado de anonimizado ni admite excepción por permiso. Servirlos exigiría un método nuevo en el CRM; no se hizo.
- `invoice` expone `periodStart` y `periodEnd` planos en lugar de un único `period`.
- `ticket` usa `category` con el tipo del ticket y `filedAt` con la fecha de presentación de la PQR, o la de creación si no es PQR.

**Rutas.** El contrato devuelve `type` más `id`; el portal arma el destino.

| Tipo | Destino |
| --- | --- |
| `ticket` | `/dashboard/assurance/tickets/{id}` (existe) |
| `execution_order`, `invoice`, `equipment` | Listado correspondiente con `?abrir={id}` (DEC-2). Hoy ningún listado de esos tres lo lee: hasta que fe-platform lo soporte, CA-30 manda no activar el tipo. |

**Prueba → test** (`portal-search.b5.postgres.integration.spec.ts`, 20 tests contra Postgres real con todas las migraciones tenant; toda respuesta se valida con el esquema v2 y la búsqueda de claves prohibidas, y se comprueba que no salgan asunto, dirección, nombre del titular ni monto):

| Caso | Tests |
| --- | --- |
| Exacto único → `exactMatch` | ticket (número y CUN), orden, factura, equipo (serial y MAC en otra grafía) |
| Un carácter distinto → nada | los mismos 6 identificadores |
| Bloqueados y anonimizados ausentes (ticket, con y sin `PRIVACY_READ`; los demás con él) | ticket (suscriptor y contrato), orden, factura, equipo (suscriptor y contrato) |
| Alcance por fila y corte por rol | técnico en tickets y órdenes, orden anulada, rol sin permiso en los cuatro grupos |
| `%` y `_` sin comodín | un término de texto con `%` y un serial con `_` que con `LIKE` coincidiría |
| Índices | los seis identificadores |

Además: `canonical-access.spec` (+5 tests: 4 proveedores y `searchesText`), `app.module.boot.spec` (el registro real descubre los 8 grupos) y `portal-search.contract.spec` (+41 en `@iwana/shared`: los 4 ítems nuevos aceptan su forma, rechazan `email`, `phone`, `documentNumber`, `address` y campos fuera de la lista cerrada).

**Evidencia** (jest directo sin Turbo, `--maxWorkers=2`):

| Gate | Resultado |
| --- | --- |
| `@iwana/api` | Suites 677 → 677 · Tests 9347 → 9353 · Skipped 11 → 11; 0 suites en rojo; 216 s. Sube 6 y solo 5 los atribuyo a este bloque; el sexto no lo rastreé |
| `@iwana/shared` | Suites 68 → 68 · Tests 870 → 911 · Skipped 0 → 0 |
| Integración, una suite a la vez (`DB_NAME=test`) | B5 20/20; B4 `portal-search.postgres` 11/11 sin cambios |
| Lint / typecheck `@iwana/api` y `@iwana/shared` | 0 errores (los 6 avisos previos de `api`, ninguno en la ola) / sin errores |

**Líneas** (aprox.; B4 sigue sin commit y no hay base contra la que diferenciar): +501 en 6 archivos nuevos de producción, +724 de la suite de integración, +27/−1 en archivos ya versionados (3 módulos, `app.module`, su prueba de arranque y el `export` de `LIST_RESTRICTED_ROLES`) y ≈+240 en archivos de B4 (contrato, espejo OpenAPI y 3 specs).

**Archivos:** `assurance/tickets-portal-search.provider.ts`, `tasks/execution-orders-portal-search.provider.ts`, `billing/billing-documents-portal-search.provider.ts`, `inventory/portal-search/{serialized-assets-portal-search.provider,inventory-portal-search.module}.ts` y `crm/ports/without-protected-titulars.ts` (todos nuevos, en `apps/api/src/modules/`). Registrados en `assurance.module`, `tasks.module`, `billing.module` y `app.module` (el de inventario, aparte, porque `SubscribersModule` ya importa `InventoryModule`: un import directo sería circular).

**Atajos:** MAC se busca por 4 grafías (`AA:BB:…`, `AA-BB-…`, `AABB.CCDD.EEFF`, 12 hex) porque el inventario guarda `trim().toUpperCase()` sin normalizar separadores. Otras grafías no coinciden; subir a una columna normalizada si un operador lo reporta.

**Omitido y riesgo:** el cableado real (DI) lo cubre el arranque del grafo y la resolución del titular se probó contra el CRM real, pero las marcas de privacidad y los permisos son dobles. B5 no tiene prueba del corte por `statement_timeout`, que sigue cubierta por B4. El portal no consume el contrato: sin E2E. Facturas importadas con números en otro formato que `[A-Z0-9]{1,10}-\d{6,}` no se reconocen como identificador. Ticket, orden y equipo de un titular bloqueado no se encuentran ni con `canSeeBlocked`.

## Ola 2 — lote tras B6, B7 y B8

Decisiones en ADR-119 (D4, D5 y §2.1 enmendados). Contrato **sigue en v2**: no está commiteado ni lo consume el portal. Cada defecto de seguridad llevó su prueba antes del arreglo: los tres que el arreglo no cambiaba de firma se vieron en rojo (3 de 23 en la suite de B5: facturas irresolubles, titulares borrados y puerto de privacidad caído), y la prueba de las órdenes se verificó rompiendo a propósito la resolución de enlaces.

**A. Seguridad y corrección**

| # | Qué cambió | Prueba |
| --- | --- | --- |
| 1 | `billing-documents-portal-search.provider.ts`: un titular que no se resuelve ya no sirve la factura (falla cerrado) | B5: factura con titular inexistente → ausente |
| 2 (M-A) | `execution-orders-portal-search.provider.ts` resuelve todos los enlaces de la orden por puertos públicos: suscriptor, ticket (campo y origen Mesa de ayuda), solicitud de visita (y su ticket y expediente) y expediente de origen CRM. Puertos nuevos y delgados: `AssuranceTicketTitularReadPort` y `WfmVisitRequestTitularReadPort` (módulo propio, sin importar `WfmModule`). Un enlace que no se resuelve (ticket o visita inexistente, referencia sin forma de UUID, origen de aprovisionamiento o migración) deja la orden fuera. N-1, cerrado después de la revisión de sec-eng: `VisitRequestTitularLinks` expone `originContext` y `originRef`, y una visita sin suscriptor, contrato ni expediente cuyo origen es aprovisionamiento, migración o CRM con referencia que no es UUID deja la orden fuera, con la misma regla (`isUnresolvableOrigin`) que el origen de la propia orden | B5: orden sin `subscriber_id` ligada a ticket, origen Mesa de ayuda, visita (por suscriptor y por expediente) o expediente protegido → ausente, también con `PRIVACY_READ`; las mismas rutas con titular visible → servida; enlace irresoluble → ausente. I-1 y N-1: un caso por camino (visita ligada a ticket protegido; origen Mesa de ayuda, CRM o migración con referencia que no es UUID o sin puerto; visita con solo origen de aprovisionamiento, migración o CRM no UUID). Los casos de N-1 se vieron en rojo antes del arreglo |
| 3 (B-A) | `without-protected-titulars.ts`: si el CRM devuelve menos respuestas que referencias, lanza | Unitaria nueva |
| 4 (B-B) | En la búsqueda, `NOT_FOUND` de un UUID válido cuenta como protegido; una referencia que no es UUID (identificador externo) no oculta nada | Unitaria; B5: ticket con solicitante borrado lógicamente y equipo con suscriptor inexistente → ausentes |
| 5 (B6-1) | `AND bs.tenant_id = e.tenant_id` en la subconsulta de oportunidades | Cubierto por B4 |
| 6 (B6-2, B-D) | Las marcas se leen dentro de `runInTenantSchema` con `{ manager: queryRunner.manager }` en suscriptores, contratos, oportunidades y facturas. Para eso, dos extensiones opcionales y compatibles hacia atrás de puertos ajenos, que el encargo preveía como posible atajo: `IPrivacyMarksReadPort.partyIdsWithActiveMark(mark, ctx?)` (igual que `activeMarks`) y `BillingContractReadPort.findTitularRefs(ids, ctx?)` | B4 y B5 en verde con la lectura en la transacción |
| 7 (B-E) | Con `blockedServed > 0` la auditoría añade `privacyMark: 'DATOS_BLOQUEADOS'` y `grantedBy` (`PRIVACY_READ` o `CRM_BLOCKED_DATA_READ`), el formato de `logBlockedDataAccess` | Unitaria de servicio |
| 8 (B-G, B-C) | `Cache-Control: no-store` en la respuesta; el aviso del 429 lleva `actor=` y sigue sin el término | HTTP y unitaria de servicio |
| 9 (B-F) | Prueba con el puerto de privacidad rechazando: grupo `error`, `items: []`, sin ids ni salto | B4 (suscriptores y oportunidades) y B5 (tickets, órdenes, facturas y equipos) |
| 10 (I-1, I-3) | `@Roles` del endpoint = unión de los roles de los 8 proveedores (ya no todos los de tenant: HR, SUBSCRIBER, PARTNER e INVESTOR dan 403 sin llegar al servicio); `@ApiBadRequestResponse` | La prueba de acceso canónico compara la lista con la unión real; HTTP con HR → 403 |

**B. Contrato (v2)**

| # | Qué cambió |
| --- | --- |
| 11-12 | Ítem `contract`: `subscriberId` (uuid) y `matchedField` (`alias`, `address` o `null`; `null` si el titular está protegido, para no revelar que coincidió por un alias oculto) |
| 13 (H2) | La petición acepta `groups` (1 a 9, sin repetir). El servicio ejecuta la intersección con lo elegible; el límite de uso se consume igual |
| 14 (H3) | `contract.status` toma `ContractResponseSchema.shape.status`, `opportunity.channel` es `AcquisitionChannel` e `invoice.status` es `BILLING_DOCUMENT_STATUSES`, con su `enum` en el espejo OpenAPI |
| 15 (H4) | `exactMatch` con documento, teléfono o correo: si el grupo `subscriber` trae coincidencias, decide solo él; si un grupo que reconoce el identificador queda en `error` o `timeout`, no hay salto. Pruebas de ambos casos, unitarias y contra Postgres |
| 16 (H10) | `superRefine`: `exactMatch.id` debe estar entre los ítems de su grupo |
| 17 (H15) | Orden canónico de §6.1: suscriptor, ticket, contrato, factura, oportunidad, orden, equipo, IP, usuario (contrato, registro y prueba de arranque) |
| 18 (H11) | `portal-search.openapi.spec.ts` compara claves, `required`, `nullable` y enums de cada ítem, la petición, la respuesta, el resultado, el grupo, `exactMatch` y el 429. Se verificó rompiendo a propósito el espejo (6 fallos). `matchedBy` ahora lleva `null` en el enum, como pide OpenAPI 3.0 con `nullable`. Se quitó la cita a un `portal-search.swagger.spec.ts` que no existe |
| 19 (H12) | Casos de aceptación y rechazo para `contract`, `opportunity` y `user` |
| 20-21 | `(row): PortalSearchItem =>` en los 8 proveedores (destapó que `invoice.status` salía como `string`); etiquetas «v1» → «v2» |

**Interpretación a confirmar (H4).** El encargo dice que `exactMatch` se decide en el grupo `subscriber`. Lo implementé así cuando ese grupo trae alguna coincidencia por identificador. Si no trae ninguna (un prospecto que aún no es suscriptor y tiene oportunidad con ese documento), vale la regla general y salta a la oportunidad. La lectura literal lo dejaría sin salto aunque el actor vea ambos grupos. Un cambio de una línea en `resolvePortalSearchExactMatch` si AI-EM-ARCH prefiere la literal.

**Evidencia** (jest directo sin Turbo, `--maxWorkers=2`):

| Gate | Resultado |
| --- | --- |
| `@iwana/api` | Suites 677 → 679 · Tests 9353 → 9384 · Skipped 11 → 11; 0 suites en rojo. Suites nuevas: `portal-search.openapi.spec` y `without-protected-titulars.spec` |
| `@iwana/shared` | Suites 68 → 68 · Tests 911 → 934 · Skipped 0 → 0 |
| Integración, una suite a la vez (`DB_NAME=test`) | B5 26/26 (era 20; los casos nuevos de I-1 y N-1 viven dentro de pruebas ya contadas) · B4 14/14 (era 11) |
| Lint / typecheck `@iwana/api` y `@iwana/shared` | 0 errores (los mismos 6 avisos previos de `api`) / sin errores |

**Atajos:** una orden con origen de tarea interna o manual no aporta titular propio (solo cuenta su `subscriber_id` y su `ticket_id`); si una tarea pudiera ligarse a un titular, hay que sumarle un puerto. Un enlace de ticket o de visita que no se encuentra deja la orden fuera aunque el dato sea solo huérfano: es la elección fail-closed del encargo.

**Omitido y riesgo:** las marcas de privacidad y los permisos siguen siendo dobles en la integración; el puerto real de marcas con `ctx` lo cubre la prueba de arranque del grafo, pero no una corrida contra la tabla de marcas. `partyIdsWithActiveMark` con `ctx` y `findTitularRefs` con `ctx` cambian puertos de `privacy` y `crm`: aditivos, sin otro llamador afectado, pero conviene que sus dueños los revisen. Con `privacyMarks` y `groups` nuevos, fe-platform y sr-qa deben releer el contrato v2 antes de B10 y B11.

## Ola 2 — gates (B9)

| Gate | Resultado |
| --- | --- |
| Lint y typecheck de `api`, `shared`, `database` | 0 errores (avisos previos: api 6, database 5) |
| `@iwana/api`, jest sin Turbo, `--maxWorkers=2` | Suites 673 → 679 · Tests 9297 → 9384 · Skipped 11 → 11 |
| `@iwana/shared` | Suites 67 → 68 · Tests 860 → 934 · Skipped 0 → 0 |
| `@iwana/database` | 95 suites, 498 tests (sin cambios de la ola) |
| Integración de búsqueda contra Postgres (`DB_NAME=test`) | B4 14/14 · B5 26/26 |
| Cobertura `search/portal/` | 97,9 % líneas · 92,93 % ramas · 100 % funciones |
| OpenAPI | `POST /api/v1/portal/search` con 400, 401, 403, 429 y 503; prueba de deriva verde |
| Migraciones | Ninguna |
| PII en logs | Sin término, hash ni longitud; solo ids |
| Revisiones | `boundary-reviewer` apto · `contract-drift-reviewer` sin deriva (21 ajustes aplicados) · `sec-eng` GO tras cerrar M-A y N-1 · `test-change-reviewer` sin regresión oculta |

## Ola 3 — portal sobre el endpoint (B10-B12)

**Entrega:** un solo `POST /portal/search` por consulta, validado con el contrato v2; `timeout` como `error` con «Reintentar» que repite solo ese grupo; 429 con ventana: `minute` frena todo, `hour` solo identificadores personales (`// atajo:` heurística de forma en el cliente; decide el servidor); «Mejor coincidencia» y Enter diferido; documento enmascarado, fechas y estados en español, chip «Coincide…». Destinos por id: suscriptor, ticket, contrato, oportunidad, orden (`?executionOrderId=`), equipo (`?abrir=`, añadido en `InventoryClient`). Factura y usuario sin activar (CA-30). Corrección en `@iwana/ui`: la trampa de foco de `ShellSearchSheet` ya no cuenta `tabindex="-1"` (defecto encontrado por la E2E; afecta también a la consola web).

| Gate | Resultado |
| --- | --- |
| Lint y typecheck `portal`, `ui`; typecheck `web` | 0 errores (42 avisos previos en portal) |
| `@iwana/portal`, jest sin Turbo | Suites 472 → 472 · Tests 5543 → 5591 · Skipped 1 → 1 |
| `@iwana/ui` | 18 suites, 191 tests (3 nuevos de `ShellSearchSheet`) |
| E2E `portal-busqueda-global.spec.ts`, bloque «API simulada», Chromium, 1 worker | 14/14 |
| E2E bloque «API real» | Sin ejecutar: requiere el provisionador `scripts/e2e-provision-operational.mjs` con credenciales de plataforma, que corre el usuario |
| `test-change-reviewer` | Sin regresión; CA-25 se cubre en servidor |
| PII en logs y storage | 0 coincidencias |

**Omitido y riesgo:** el bloque real de la E2E no tiene evidencia; el spec no está en `e2e/r41-shards.json`; factura y usuario esperan destino por id; IP fuera de la fase 1; la sede del usuario no existe en el modelo; el presupuesto de 1000 ms por grupo está sin medir.

**Capa 1 — usuarios (2026-12-01):** cierra DEC-4. `UsersClient` lee `?abrir={id}` (solo UUID, carga por `usersApi.getById`, quita el parámetro y avisa si el usuario no existe) y la búsqueda pinta el grupo Usuarios con destino `/dashboard/users?abrir={id}`; la ayuda y la consulta lo ofrecen solo al administrador (techo de rol leído de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP` en `@iwana/shared`, la misma constante que usan los 8 proveedores del API; mientras la sesión carga no se consulta). Jest `search` + `users`: 18 suites, 280 tests; API `search` + `users`: 29 suites, 459 tests; lint 0 errores (42 avisos previos); typecheck limpio. Factura sigue sin destino (DEC-2). **Resuelto (2026-12-01, aprobado por el usuario):** el techo de rol de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP` se aplica a todos los grupos buscables y `remoteTypesFor` ofrece la intersección del menú con la constante (auditor y técnico ya no ven «suscriptores» en la ayuda, ventas no ve órdenes de trabajo, contabilidad, NOC y técnico no ofrecen contratos; auditoría sí nombra «contratos» porque no busca suscriptores). Un rol sin tipos no consulta y la ayuda solo ofrece «Ir a»; el menú no cambia. Jest `search`: 3 suites, 129 tests; lint 0 errores (42 avisos previos); typecheck limpio; E2E `portal-busqueda-global.spec.ts`, API simulada, Chromium, 1 worker: 18/18 (SUPPORT, AUDITOR y HR ajustados a su nueva ayuda y consulta; bloque API real sin ejecutar). Defecto aparte, sin corregir: el menú muestra Suscriptores a auditor y técnico y `GET /crm/subscribers` los rechaza por `@Roles` (`apps/api/src/modules/crm/subscribers/subscribers.controller.ts:363`; `portal-nav.ts:71-76`).


**Menú de Suscriptores (2026-12-01):** `portal-nav.ts` limita Suscriptores con `allowedRoles` a administrador, NOC, ventas, soporte y contabilidad, espejo del `@Roles` de `GET /crm/subscribers` (`subscribers.controller.ts:363`); auditor y técnico, que tenían el permiso en su perfil, ya no lo ven (el acceso real no cambia: la API los rechazaba). Contratos pasa de colgar de Suscriptores a colgar de Oportunidades (`crm.expedientes.read`, el permiso de su proveedor), así auditoría conserva la búsqueda de contratos que el servidor le sirve; quien ve Oportunidades sin Suscriptores ahora ve «contratos» en la ayuda. Usuarios también queda solo para el administrador (`allowedRoles: [ADMIN]`, espejo de `GET /users`, `users.controller.ts:101`): soporte, talento humano y auditoría tienen `users.read` pero ya no ven el ítem ni el módulo en «Ir a»; talento humano queda sin ningún módulo buscable y no consulta. Por URL directa un no administrador sigue viendo «Acceso restringido» y «Permisos insuficientes» sin pedir el listado; `PagePermissionGate.tsx:83,95,135` aún ofrece «Ver usuarios y accesos» a quien tiene `users.read`. Sin tocar y por revisar: Comercial lo ve NOC pero `GET /commercial/promotions` no lo admite (`promotion.controller.ts:41`); Programación lo ven técnico y contratista y `GET /wfm/visit-requests` no (`wfm.controller.ts:141`, aunque `GET /wfm/events` sí, `:281`); Configuración tiene lecturas con `@Roles(ADMIN)` (`configuration.controller.ts:55`). Jest `search` + `layout` + `users`: 24 suites, 388 tests; lint 0 errores (42 avisos previos); typecheck limpio; E2E de búsqueda (API simulada) y `portal-users.spec.ts`, 1 worker: 18/18 y 13/13.

**Estado interino (2026-12-01):** los techos de rol del menú y de la búsqueda quedan como espejo del API vigente. El usuario pidió devolver a técnico y auditor el listado de Suscriptores. AI-SEC-ENG constató que lo retiró la decisión D3 del CTO (PRD MOD05 Fase 04 §9.4, auditoría SUB-A05), que sigue vigente, así que no se reabrió. El usuario aprobó sustituir los techos por rol por un modelo en el que el permiso asignado por el administrador es la única autoridad dentro del tenant. Se redacta en ADR-120 (Propuesto). Al aprobarse, estos techos del portal se retiran junto con los del API.

## Corrección 2026-12-17 — órdenes cuya visita tiene ticket

**Qué fallaba:** `ticketIdsOf` de `execution-orders-portal-search.provider.ts` hacía el spread de una cadena (el `ticketId` de la visita), que se partía en caracteres. Ninguno resolvía como ticket, la orden quedaba sin titular comprobable y desaparecía de la búsqueda. Fallaba cerrado: toda orden cuya visita tenía ticket se ocultaba, aunque su titular fuera visible; `viaVisitTicketBlocked` pasaba por el motivo equivocado.

**Qué se sirve:** la orden cuya visita tiene un ticket de un titular visible, por el campo `ticket_id` (también en mayúsculas) o por el origen Mesa de ayuda, y la de un ticket que resuelve sin referencia de titular (mismo trato que un ticket directo de la orden).

**Qué no se sirve:** ticket de la visita con titular bloqueado o anonimizado, con solicitante visible y asunto bloqueado, con solicitante borrado lógicamente, inexistente, sin forma de UUID o de otra empresa; ticket visible junto a un origen de aprovisionamiento sin otros enlaces; y las divergencias entre el ticket o expediente propio de la visita y su origen declarado. El proveedor consulta siempre el origen Mesa de ayuda y CRM de la visita. La divergencia de origen CRM (expediente visible y origen CRM de un expediente ligado a un titular bloqueado) se servía antes de la corrección y también quedó cerrada. La clave de la visita se busca en minúsculas en las dos lecturas.

**Evidencia:** `portal-search.b5.postgres.integration.spec.ts` 26/26 contra `DB_NAME=test`, en rojo antes del arreglo; tres mutaciones (ignorar el ticket de la visita, su origen Mesa de ayuda y su origen CRM) lo ponen rojo. Spec unitario nuevo `tasks/tests/execution-orders-portal-search.provider.spec.ts`, 3 tests. Sin migraciones ni cambio de contrato HTTP.

**Deuda:**
- (a) El puerto WFM debería devolver también el origen divergente y tareas dejar de interpretarlo. Hoy el buscador consulta siempre el origen, como recoge HLD-PRIVACY v1.6.
- (b) ~~Referencias con espacios o UUID sin guiones servidas como identificador externo; origen no interpretable ignorado si la visita tiene otro enlace; solicitante suscriptor sin id tratado como ticket sin titular.~~ **Resuelta el 2026-12-17:** los tres casos ocultan la orden. `crm/ports/canonical-titular-id.ts` da la forma canónica de la referencia al filtro de búsqueda y al bloqueo de escritura. La búsqueda de tickets sigue encontrando una PQR con solicitante suscriptor sin id.
- (c) ~~Una referencia a un titular visible escrita como UUID sin guiones también se oculta: el CRM no la reconoce y no se puede comprobar.~~ **Resuelta el 2026-12-17:** `resolveTicketParties` usa la forma canónica, así que la referencia sin guiones se resuelve por su titular real: visible se sirve; bloqueado, anonimizado o borrado se oculta.
- (d) ~~Una orden creada desde un evento de agenda directo, ligado solo a un expediente o contrato, se sirve aunque ese titular esté bloqueado. Pendiente: la búsqueda debe consultar los enlaces del evento por un puerto de WFM.~~ **Resuelta el 2026-12-17:** la búsqueda de órdenes consulta los enlaces del evento de agenda (suscriptor, contrato, expediente y ticket, aunque esté borrado) por `WfmScheduleEventTitularReadPort`; un evento inexistente oculta la orden. Sin origen nuevo ni cambio en la supresión.
- (e) Una orden nacida de una tarea interna con ticket, origen CRM o destinatario suscriptor, sin otros enlaces, se sirve sin comprobar a ese titular.
- (f) Un ticket con asunto suscriptor, contrato o expediente sin referencia se considera comprobable y su orden se sirve.
- (g) Llaves, guiones tipográficos y caracteres invisibles no se reconocen como UUID: la referencia se trata como identificador externo.
- (h) Si después se cambia o vacía el expediente o contrato del evento, la orden vuelve a servirse aunque el titular original esté bloqueado. El origen manual de la orden conserva a veces ese expediente o ticket, pero el buscador no lo consulta.
