# ADR-119: Búsqueda global del portal con endpoint de servidor sobre PostgreSQL

**Versión:** 1.1 (enmienda §7, 2026-12-12)
**Estado:** Aprobado
**Aprobación:** CTO, 2026-11-30 («Apruebo ambos»: este ADR y la spec v1.1).
**Fecha:** 2026-11-30
**Autor:** AI-EM-ARCH (modo Architect) · **Revisión de seguridad:** AI-SEC-ENG, GO condicionado e incorporado (§6)
**Aprobador requerido:** CTO
**Módulos:** `apps/api` (`search` y módulos proveedores) · `packages/shared` · `apps/portal`
**Enmienda:** [ADR-036](ADR-036-Typesense-Busqueda-Global.md), consecuencia «base extensible para CRM, tickets, pagos y suscriptores»: esos dominios no van a Typesense (D2). ADR-036 sigue vigente para la consola de plataforma.
**Spec UX:** [2026-11-30-portal-busqueda-global-ux](../specs/2026-11-30-portal-busqueda-global-ux.md) · **HLD:** [HLD-TRANSVERSAL-BUSQUEDA-GLOBAL](../hlds/HLD-TRANSVERSAL-BUSQUEDA-GLOBAL-v1.0.md) §13

## 1. Contexto

La búsqueda global del portal no tiene backend propio. El navegador lanza en cada consulta tres listados (`/users`, `/crm/subscribers`, `/crm/expedientes`) y filtra una lista fija de módulos (`apps/portal/src/lib/api-client.ts:6105`, `:5155`). Typesense solo atiende a la consola de plataforma: `GET /search/global` exige `SYSTEM_ADMIN` o `IWANA_SUPPORT` (`search.controller.ts:29`) y sus tres colecciones son globales, sin aislamiento por tenant.

Consecuencias observadas:

- El subtítulo de cada resultado muestra documento, teléfono y correo del suscriptor y de la oportunidad en claro (`api-client.ts:5272-5292`). El resultado de usuario pone el correo en la URL (`:5294`).
- Los 403 y 500 se convierten en «sin resultados» (`withSearchFallback`). Se llama a listados que el rol no puede leer.
- No se pueden buscar PQR/CUN, órdenes de ejecución, equipos (serial, MAC), IP, facturas ni contratos, que es lo que pide un operador que atiende una llamada.

El dato sensible ya tiene un mecanismo de búsqueda exacta sin claro: el suscriptor resuelve documento, teléfono y correo por HMAC (`subscribers.service.ts:875-878`, migración tenant 143). Llevar esos dominios a Typesense obligaría a copiar PII a un índice externo y a construir un aislamiento por tenant que hoy no existe (una sola llave de administración, `typesense.client.ts:30-34`).

## 2. Decisión

| # | Decisión |
| --- | --- |
| D1 | Se crea `POST /api/v1/portal/search` con cuerpo `{ q, limit }` en `SearchModule`: el término nunca va en la URL (`api.instructions.md:16`). Lleva `@HttpCode(200)` y `@SkipAudit()` (la auditoría es la de D9, no la del interceptor CUD). Solo acepta actores `type === 'tenant'`, con `@Roles` de tenant y una prueba negativa con token de plataforma (`PermissionsGuard` aprueba siempre a plataforma). Límite de tasa con cubeta propia `portal-search`: 30 consultas/min por tenant y actor, y 120/hora con identificadores personales (documento, teléfono, correo), con alerta al superarlo. Al superarlo responde 429 con la ventana (`minute` o `hour`) y los segundos restantes, sin repetir el término. Valores de partida, a recalibrar con dos semanas de telemetría. Reemplaza el fan-out del navegador. |
| D2 | El motor es PostgreSQL del schema tenant (`SET LOCAL search_path` por transacción): `pg_trgm` para texto y coincidencia exacta para identificadores. Los dominios tenant no se indexan en Typesense. Se revisa esta decisión si la p95 del endpoint supera 300 ms con el volumen de un tenant real (medida, no estimada). |
| D3 | `SearchModule` no lee tablas de otros módulos. Cada módulo dueño registra un proveedor que implementa un puerto tipado (`PortalSearchProvider`: roles y permiso requeridos, tipos de identificador que reconoce, `search(term, actor, limit)`) y consulta sus propios repositorios con `tenantId = :tenantId`. Un proveedor sin roles y permiso declarados no se registra (falla cerrado). `SearchModule` solo orquesta, aplica el presupuesto de tiempo y arma la respuesta; no cachea resultados en el servidor. |
| D4 | El servidor clasifica la consulta (documento/NIT, teléfono, correo, CUN, número de ticket, número de orden, número de factura, serial, MAC, IP, texto libre) y normaliza (puntos de cédula, `+57`, espacios, separadores de MAC). Los identificadores se buscan por igualdad, sin tolerancia a errores. Si un identificador coincide con un solo registro visible, la respuesta lo marca `exactMatch` y el portal lo abre con un Enter. `exactMatch` y cualquier conteo (`total` = registros visibles que coinciden) se calculan después de excluir lo bloqueado, lo anonimizado y lo que el actor no puede ver. Con documento, teléfono o correo, `exactMatch` se decide en el grupo de suscriptores cuando ese grupo trae coincidencia (un suscriptor y su oportunidad comparten la parte); si no la trae, rige la regla general; si un grupo que reconoce el identificador queda en `error` o `timeout`, no hay salto. Enmienda de AI-EM-ARCH, 2026-11-30, tras B7. Texto libre desde 3 caracteres; `limit` ≤ 10 por grupo en Zod. |
| D5 | Un proveedor solo se ejecuta si el actor cumple **los mismos roles y permiso** del listado canónico de su módulo (p. ej. suscriptores: `ADMIN`, `NOC`, `SALES`, `SUPPORT`, `ACCOUNTANT` + `CRM_SUBSCRIBERS_READ`, `subscribers.controller.ts:363-364`; órdenes: `OPERATIONS_EXECUTION_ORDERS_READ`). B4 entrega la tabla proveedor → roles y permiso, copiada de cada controlador canónico, y una prueba compara cada proveedor con esos decoradores. Ampliar a otros roles lo decide producto con finalidad declarada ([ADR-067](ADR-067-Proyeccion-PII-Listados-Operativos.md) cl. 9). Un grupo sin acceso no se consulta ni aparece. Todo proveedor ligado a una parte (suscriptor, contrato, oportunidad, ticket, orden, factura, equipo, IP) excluye a titulares bloqueados por Habeas Data o anonimizados, salvo `canSeeBlocked`, que se audita por `logBlockedDataAccess`. El proveedor dueño de la parte (`crm`) excluye en su SQL; los demás excluyen por el puerto público del dueño (CRM, contratos, privacidad), nunca con un JOIN a sus tablas, y siempre antes de calcular `total` y `exactMatch`. Enmienda de AI-EM-ARCH, 2026-11-30, tras B6: los proveedores que no son dueños no sirven titulares protegidos ni con `canSeeBlocked`, porque los puertos no distinguen la excepción; ampliarlo exige un método nuevo en el CRM. **Enmienda de AI-EM-ARCH, 2026-12-02, por [ADR-120](ADR-120-Permiso-Unica-Autoridad-de-Acceso-en-el-Tenant.md) ola 1 ([encargo](../prompts/PROMPT-MOD00-PERMISO-UNICO-OLA1-v1.0.md)), solo para suscriptores:** el grupo no lleva techo de rol. Lo gobierna `requiredPermission` (`crm.subscribers.list`) más `crm.subscribers.lookup` para identificadores, y se retira `subscriber` de `PORTAL_SEARCH_REQUIRED_ROLES_BY_GROUP`; el resto de grupos conserva rol y permiso. `POST /portal/search` mantiene su techo de roles como unión de los demás grupos hasta la ola 8. Contrato v3: la fila que coincide por identificador trae solo id y nombre visible, con `municipality`, `maskedDocument` y `status` en null y `matchedBy` presente; el contador de 120 por hora se comparte con `POST /crm/subscribers/search` (SR-12). `maskedDocument` y `municipality` siguen con la clave de la superficie por equivalencia, residual del CTO en la ola 5. **Nota sobre H2 y B1:** la protección que daba el techo de rol pasa al permiso. **Nota sobre CA-22:** el titular bloqueado o anonimizado ya no aparece por identificador ni con `canSeeBlocked`; la excepción de este D5 queda para la búsqueda por nombre. |
| D6 | La respuesta sigue una lista cerrada por tipo (§2.1), validada con esquemas Zod `.strict()` y una prueba que falla si aparecen `email`, `phone`, `documentNumber` o `address`. La excepción de ADR-067 para listados (documento, teléfono y correo en claro) no se hereda. Las rutas de destino usan el id del registro, nunca el término ni un dato personal. |
| D7 | Cada grupo trae su estado (`ok`, `error` o `timeout`) y un presupuesto de tiempo, aplicado en PostgreSQL con `SET LOCAL statement_timeout` en la transacción de cada proveedor (un corte solo en JS deja la consulta viva y agota el pool). Todo `ILIKE` o trigram usa `escapeLikePattern`. Un proveedor que falla o vence no tumba la respuesta: el portal muestra el grupo degradado y los demás. |
| D8 | El contrato (consulta, grupos, ítems, `exactMatch`, estado por grupo, y la respuesta 429 de D1) es un esquema Zod en `@iwana/shared`, usado por el controlador y por el portal, y se publica en OpenAPI. |
| D9 | El término no se registra en logs ni en telemetría, tampoco su hash (la clave `PII_HASH_KEY` es global y permitiría correlacionar entre tenants) ni su longitud exacta. Se audita una entrada `AuditAction.LIST_ACCESS` por consulta que llega al servidor, escrita antes de responder (si falla, la consulta falla): `entityType: 'PortalGlobalSearch'`, rol, `identifierKind`, `exactMatch`, `documentNumberAccess: 'MASKED'`, grupos con estado y servidos, `blockedServed` y `tookMs`. La auditoría `LIST_ACCESS` por listado deja de dispararse en cada tecla. |
| D10 | Los módulos de navegación se resuelven en el cliente a partir de `portal-nav.ts`, con el mismo filtro de rol y permiso que el menú lateral. La lista fija `PORTAL_SEARCH_MODULES` se retira. |

Entidades de la fase 1, con su dueño: suscriptores (`crm`), contratos por alias y dirección de instalación (`crm`), oportunidades (`crm`), tickets y PQR por número y CUN (`assurance`), órdenes de ejecución por número (`tasks`), facturas por número (`billing`), equipos por serial y MAC (`inventory`) y usuarios internos (`users`). **IP asignadas (`network`) quedan fuera de la fase 1** (AI-EM-ARCH, 2026-11-30, durante B5): no hay un listado canónico de asignaciones de IP del que copiar roles y permiso (D5) ni destino por id en el portal (CA-30). Entran cuando exista ese listado.

### 2.1 Lista cerrada de datos por tipo (D6)

Prohibido en todos los tipos: documento completo, teléfono, correo, dirección completa, coordenadas, texto libre (asunto, notas, descripción) y montos.

| Tipo | Título | Datos secundarios permitidos |
| --- | --- | --- |
| Suscriptor | Nombre o razón social; «Suscriptor anonimizado» si aplica | Estado, tipo de persona, municipio del servicio principal (oculto si bloqueado o anonimizado), documento enmascarado con los últimos 4 (`maskDocumentNumber`), también con `CRM_SUBSCRIBERS_DOCUMENT_READ` |
| Contrato | Número o alias (alias oculto si bloqueado) | Estado, plan, municipio, `subscriberId` (id para la ruta de destino) y si coincidió por alias o por dirección. Se busca por dirección de instalación, pero no se muestra |
| Oportunidad | Número o nombre (regla de ADR-067 cl. 4) | Estado, canal de origen, municipio, fecha de creación |
| Ticket o PQR | Número o CUN | Categoría, estado, fecha de radicación |
| Orden de ejecución | Número | Tipo, estado, fecha programada, municipio |
| Factura | Número | Estado, período, vencimiento |
| Equipo | Serial o MAC | Marca y modelo, estado, bodega |
| IP | Dirección IP | Tipo de asignación, estado |
| Usuario interno | Nombre | Rol en lenguaje visible, estado (sin sede: el modelo de usuario no la tiene) |

## 3. Alternativas descartadas

| Alternativa | Por qué no |
| --- | --- |
| Mantener el fan-out en el navegador y corregirlo | Una petición por dominio y tecla, permisos y PII resueltos en cada listado, y sin lugar para la clasificación de identificadores |
| Typesense por tenant (colección o `filter_by` con llave restringida) | Copia PII a un índice externo, exige un aislamiento que no existe y un rebuild por tenant; la ganancia en tolerancia a errores no aplica a identificadores |
| Una vista materializada transversal de búsqueda | Rompe el boundary del Modulith: una tabla que lee datos de todos los módulos |

## 4. Consecuencias

- Una petición por consulta en vez de tres o más. El costo pasa al servidor, que corre los proveedores en paralelo dentro del presupuesto.
- Sin tolerancia a errores tipo Typesense en nombres: `pg_trgm` cubre similitud. Las tildes requieren la extensión `unaccent`, que hoy no está instalada (migración reversible). Si no basta, D2 fija el criterio para revisar.
- Cada módulo nuevo que quiera ser buscable implementa el puerto. Es trabajo por módulo, pero mantiene el boundary.
- Serial y MAC (`uq_serialized_assets_tenant_normalized_*`, migración 047) e IP (`uq_ip_assignments_live`, 161) ya tienen índice. Número de factura, número de orden, CUN, alias y dirección de contrato se verifican al planear: si falta índice, migración tenant reversible.
- ADR-036, el índice de plataforma y su worker no cambian. Su deuda (duplicación API/worker, rebuild no atómico, falta de `tenant.delete`) queda fuera de este ADR.

## 5. Fuera de alcance

Prefijos de alcance y página «ver todos» (capas 2 y 3 de la spec). Acciones rápidas sobre resultados. Para la capa 2 queda fijado desde ya: los recientes se guardan en el servidor como referencias (tenant, usuario, tipo, id, fecha), máximo 10 y unos 30 días, con el título reconstruido al leer bajo los permisos y bloqueos vigentes; nunca en el navegador ni con el término.

Conflicto escalado al CTO: el endpoint de plataforma `GET /api/v1/search/global?q=` (ADR-036) lleva el término en la URL, el mismo defecto que H1 corrige aquí; allí el término es un correo o nombre de usuario interno, no un dato del suscriptor. Este ADR no lo cambia. Opciones: (a) enmendar ADR-036 para pasarlo a POST en un bloque propio, (b) aceptarlo como riesgo por tratarse de usuarios internos y roles de plataforma. Recomendación: (a).

## 6. Revisión de AI-SEC-ENG

AI-SEC-ENG, 2026-11-30. **GO condicionado** a H1-H3, incorporados en esta versión. El código no pasa G6 sin ellos.

| # | Severidad | Hallazgo | Resolución |
| --- | --- | --- | --- |
| H1 | Alta | El término (cédula, teléfono, correo) en la query string de un GET acaba en logs, proxy e historial | D1: POST con cuerpo |
| H2 | Alta | Autorizar solo por permiso abría la búsqueda de suscriptores a TECHNICIAN y AUDITOR, que hoy no pueden | D5: rol y permiso del listado canónico, con prueba |
| H3 | Alta | Sin `@Roles` de tenant, un token de plataforma llegaba a PII del tenant | D1: solo `type === 'tenant'`, prueba negativa |
| M1 | Media | `exactMatch` o un total previo a la exclusión revelan titulares ocultos | D4 |
| M2 | Media | Habeas Data exigido solo a suscriptores | D5: todo proveedor ligado a una parte, en el SQL |
| M3 | Media | El throttler no tiene cubeta propia ni freno a la enumeración | D1 |
| M4 | Media | Un presupuesto solo en JS no corta la consulta | D7 |
| M5 | Media | Lista cerrada delegada a una spec aún inexistente | §2.1 |
| M6 | Media | Órdenes, contratos y oportunidades sin permiso declarado | D3 y D5: falla cerrado |
| B1 | Baja | Con `CRM_SUBSCRIBERS_READ` sin `DOCUMENT_READ` se confirma a quién pertenece una cédula (ya pasa hoy) | Aceptado por la finalidad de atención (ADR-067 cl. 2); lo compensan D9 y el sublímite de D1 |
| B2 | Baja | NOC busca suscriptores pero no abre su detalle: el salto termina en 403 | A decidir por producto; no es fuga |
| B3 | Baja | Telemetría con hash o longitud del término | D9 |

Requiere verificación con fuente oficial: si el valor de una factura es dato financiero semiprivado (Ley 1581) y si registrar los ids servidos en consultas por identificador personal responde a un deber legal. Mientras no se verifique rige la opción restrictiva: la factura sale sin valor (§2.1) y la auditoría no guarda ids. Ninguna decisión de este ADR depende de esa respuesta; solo la habilitaría.

## 7. Enmienda v1.1 (2026-12-12): cubeta de la consola de plataforma

Aprobada por el usuario el 2026-12-12 («Sí, pídele que corrija H1 y H2»), a partir de la revisión `boundary-reviewer` del riesgo 259 ([contrato DS](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md)).

- **D1 se extiende a `GET /api/v1/search/global`** (consola, ADR-036): mismo limitador (`PortalSearchRateLimiter`) y mismos límites, con el ámbito `platform` en lugar del tenant. Una consulta con «@» cuenta en la cubeta horaria.
- **D9 se extiende:** cada consulta de la consola deja una entrada `LIST_ACCESS` (`PlatformGlobalSearch`) en `platform_audit_logs`, sin el término. Si no se escribe, la consulta falla.
- **Ámbito tipado:** el limitador recibe `SearchRateScope` (`{ kind: 'tenant', tenantId }` o `{ kind: 'platform' }`, en `common/personal-identifier-lookup-limiter.ts`), no un id suelto. La clave conserva `portal-search:<tenantId|platform>:<actor>` para no reiniciar los contadores en curso. `platform` no choca con un tenant porque sus ids son UUID.

## Referencias

- [AGENTS.md](../../AGENTS.md) — Architecture Rules
- [ADR-036](ADR-036-Typesense-Busqueda-Global.md)
- [ADR-067](ADR-067-Proyeccion-PII-Listados-Operativos.md)
- [HLD-TRANSVERSAL-BUSQUEDA-GLOBAL-v1.0](../hlds/HLD-TRANSVERSAL-BUSQUEDA-GLOBAL-v1.0.md)
- [Stack_Tecnologico.md](../prds/Stack_Tecnologico.md)
- [INFORME-TRANSVERSAL-XSS-BUSQUEDA-GLOBAL-v1.0](../informes/INFORME-TRANSVERSAL-XSS-BUSQUEDA-GLOBAL-v1.0.md)
