# Spec — Transversal · Importación UISP: ola D, tareas de Programación como órdenes de trabajo

**Versión:** 1.0 (2026-11-28: aprobada; 2026-11-28: §14, muestra real del ZIP; §15, actividad del ticket por API para la ola B)
**Estado:** Aprobada el 2026-11-28 por el usuario: «Apruebo la ola D, lánzala» (recomendaciones de D-D1 a D-D4 y enmienda de §10). En la tanda de preguntas del mismo día: actividad del ticket por API «Sí, incluirla» (§15 entra en el alcance); sonda de solo lectura «Sí, ejecútala»; F5 de la spec multifuente «OT históricas»; hallazgos A-1 y M-4 del HLD «Fuera de la ola». Enmienda aplicada en ADR-110 v1.5 (D18). Revisión de AI-SEC-ENG: en la ola, sobre el diff.
**Fecha:** 2026-11-28
**Emisor:** Claude Code, con criterio de AI-DATA-ENG
**Módulos:** plataforma (migración) · MOD09 Soporte · MOD13 Tareas (órdenes de trabajo)
**Relacionado:** [anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) §2.5 · [spec base](2026-11-10-transversal-exportacion-importacion-suscriptor-uisp.md) (CA-3) · [spec de usuarios](2026-11-15-transversal-importacion-uisp-usuarios.md) §2.5–§2.7 · [ADR-110](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) D1, D3, D7, D15, D17 · [ADR-111 (propuesto)](../adrs/ADR-111-Importacion-Multi-Fuente.md) · [spec multifuente](2026-11-16-transversal-importacion-multifuente.md) · [HLD as-built](../hlds/HLD-TRANSVERSAL-IMPORTACION-UISP-v1.0.md) §8–§11, §16 · plan maestro, brecha B9

---

## 0. Problema

Un ticket de UISP lista sus tareas de Programación en `assignedJobIds`, pero `jobs.json` llega vacío en la exportación. La simulación cuenta esos números como «tareas sin fuente» (`uisp/uisp-simulation.ts:535-545`) y nada más. Se pierde qué técnico fue, cuándo y para qué ticket. Es la primera entidad de cliente que solo existe por API.

## 1. Lo que hay hoy (verificado en código)

**Fuente.** La tarea existe en `GET /crm/api/v1.0/scheduling/jobs` y `GET …/scheduling/jobs/{id}`; el conector en uso ya la recorre para hallar al personal y lee `assignedUserId` (`uisp-api/uisp-process-user-refs.ts:49`). `ticketId` y `clientId` en la tarea no están confirmados; el vínculo ticket → tarea sí viaja en el ZIP (`tickets[].assignedJobIds`). Detalle en el anexo de la ola 0 §2.5.

**Conector.** `uisp-api/uisp-api.client.ts`: solo `GET`, `X-Auth-App-Key`, 15 s por intento, 2 reintentos, 5 MiB por respuesta, sin redirecciones, huella TLS opcional. La simulación ya llama a la API una vez por lote para los métodos de pago (ADR-110 D17; `migration-simulation.service.ts:183-185`, solo cuando el estado esperado es `SIMULADO`). La promoción **no** llama a la API.

**Intermedias.** `migration_staging_records` no tiene entidad TypeORM; su CHECK admite `SUSCRIPTOR, CONTRATO, DOCUMENTO_COBRO, PAGO, TICKET, SOPORTE_DOCUMENTAL` (`194_migration_import_tables.ts:77-78`). `migration_batches.source` admite solo `UISP_ZIP` (`194:43`). Antes de promover, `restageForPromotion` vuelve a leer el ZIP y **borra todas las intermedias del lote** antes de reinsertarlas (`migration-simulation.service.ts:161-163`, `:204`).

**Destino.** `work_orders` (`030_create_wfm_module.ts:132-158`, `work-order.entity.ts`): `code` NOT NULL único por tenant (`WO-YYYYMMDD-NNN`, generado por conteo en `wfm/services/work-orders.service.ts:68-92`), `type` (`INSTALLATION, SUPPORT, TECHNICAL_VISIT, RETIREMENT, MAINTENANCE`), `status` (`OPEN, ASSIGNED, IN_PROGRESS, DONE, CANCELLED`), `assigned_user_id` **NOT NULL**, `scheduled_event_id`, `source_context` (`CRM, ASSURANCE, PROVISIONING, TASKS, MANUAL`), `source_ref`, `summary`, `notes`, `created_by`, `closed_by`, `closed_at`. Sin `external_id` ni `import_batch_id`. Sin disparadores. El módulo dueño es `wfm` (no `tasks`, como decía el plan).

- Crear una orden por `WorkOrdersService` no emite eventos, no escribe outbox, no toca inventario ni encola nada; sí crea una fila en `work_order_tasks`. Inventario y eventos viven en `execution_orders`, que es otra tabla.
- La agenda y el tablero leen `schedule_events`, no `work_orders` (`wfm-dashboard.service.ts`). `GET /work-orders` lista todos los estados sin filtrar (`work-orders.service.ts:199-209`).
- `ticket_work_order_links` (`031_create_assurance_module.ts:236-255`): sin FK, sin disparadores, sin columnas de importación. La línea de tiempo del ticket lee solo `ticket_timeline_events`, con el evento `WORK_ORDER_LINKED` (`tickets.service.ts:1215`).
- El bloqueo `ORDEN_DE_TRABAJO` de la reversión cuenta `execution_orders`, no `work_orders` (`tasks/migration-adapters/tasks-migration-references.adapter.ts:13-19`).

## 2. Decisiones abiertas

| # | Decisión | Recomendación | Alternativas |
| --- | --- | --- | --- |
| D-D1 | Estado y tipo de una orden importada | Solo entran las tareas **cerradas** en UISP, como `DONE`, tipo `SUPPORT` (todas cuelgan de un ticket), `source_context` nuevo `MIGRATION`, sin evento de agenda. Las abiertas o en progreso no entran: la simulación las lista como «tareas abiertas en UISP: crear a mano». | (b) Abiertas como `CANCELLED` con nota: conserva el vínculo, pero muestra como cancelado algo que sigue vivo en UISP durante la operación en paralelo. (c) Abiertas como `OPEN`: entrarían al listado de trabajo pendiente sin agenda ni orden de ejecución; confunde el despacho. (d) `source_context = ASSURANCE` en vez de valor nuevo: evita tocar el enum, pero ninguna consulta podría distinguir una orden importada de una real. |
| D-D2 | Si la importación llama a la API de UISP para las tareas | **Sí, solo `GET` por id, en la simulación y no en la promoción**, con la conexión de D15. El plan proponía leer al promover; se cambia porque la promoción debe trabajar sobre intermedias fijas (conciliación reproducible, reintento sin tráfico saliente) y porque D17 ya fijó el precedente de leer en la simulación. | (b) Leer en la promoción (plan maestro): la promoción depende de la red y un reintento puede traer datos distintos a los simulados. (c) Pedir al ISP un ZIP con `jobs.json` lleno: no depende de iWana; la exportación de UISP lo deja vacío. (d) No importar tareas: CA-3 queda como hoy. |
| D-D3 | A nombre de quién queda una orden cuyo técnico no tiene equivalencia `USUARIO` (decisión nueva) | **Quien promueve**, igual que tickets y pagos (HLD §8.3), y «Actualizar autores» la re-atribuye cuando aparece la equivalencia (spec de usuarios §2.7). | (b) No importar esa tarea: pierde el vínculo con el ticket. (c) Volver opcional `assigned_user_id`: cambia una regla de WFM para todas las órdenes. |
| D-D4 | Qué texto de la tarea se guarda (decisión nueva) | **Ninguno libre.** `summary` fijo «Tarea importada de UISP n.º <id>», `notes` vacío. Las fechas, el estado y el técnico bastan para el historial. | (b) Copiar título y descripción de UISP a `summary` y `notes`: más útil, pero es texto libre que suele traer direcciones y nombres, y una orden **no tiene `subscriber_id`**: hay que verificar que la supresión del titular la alcance por el ticket antes de aceptarlo. |

## 3. Alcance si D-D1 a D-D4 se aprueban como se recomienda

**Entra:**

1. En la simulación, con conexión D15 activa: por cada número distinto en `tickets[].assignedJobIds` del lote, `GET /crm/api/v1.0/scheduling/jobs/{id}`, con tope por lote (§5, regla 4).
2. La respuesta, reducida a los campos de §4, se guarda cifrada como intermedia de entidad nueva `TAREA`.
3. En la promoción, por titular y después de sus tickets: una orden de trabajo histórica por cada `TAREA` cerrada, su fila en `ticket_work_order_links` y un evento `WORK_ORDER_LINKED` en la línea de tiempo del ticket.
4. Reversión, bloqueos, «Actualizar autores» y detalle del lote con la entidad nueva.

**Sin conexión, o si una lectura falla:** la tarea sigue contando como «tarea sin fuente», como hoy. El lote no falla.

**No entra:** subtareas (`scheduling/jobs/tasks`), comentarios y adjuntos de la tarea; tareas del cliente que no cuelgan de ningún ticket; órdenes de ejecución; consumo de inventario; agenda.

## 4. Correspondencia campo a campo

Los nombres de UISP, salvo `id` y `assignedUserId`, son **candidatos** a confirmar con la sonda (anexo de la ola 0 §3.3).

| UISP (`scheduling/jobs/{id}`) | Intermedia `TAREA` | `work_orders` | Regla |
| --- | --- | --- | --- |
| `id` | sí | `external_id` = `uisp:job:<id>`; `code` = `UISP-<id>` | `code` no usa el prefijo `WO-`, así no altera el conteo de `generateCode`. |
| estado (candidato `status`) | sí | `status = DONE` | Solo cerradas (D-D1). |
| `assignedUserId` | sí | `assigned_user_id`, `closed_by` | Equivalencia `USUARIO`; sin ella, quien promueve (D-D3). |
| fecha de cierre o, si no hay, fecha programada (candidatos) | sí | `closed_at` | Sin ninguna fecha: fecha del ticket. |
| fecha de creación (candidato) | sí | `created_at` | Ídem. |
| — | — | `type = SUPPORT`, `source_context = MIGRATION`, `source_ref` = id del ticket iWana, `scheduled_event_id = null`, `priority` por defecto | Fijos. |
| — | — | `summary` fijo, `notes = null` | D-D4. |
| — | — | `created_by` | Quien promueve. |
| — | — | `import_batch_id` | Lote. |
| título, descripción, dirección, coordenadas, duración | **no** | — | No se guardan en intermedias: minimización. |

`work_order_tasks`: una fila con el título fijo y su estado terminal, como hace `WorkOrdersService` al crear; el valor exacto lo fija el plan ejecutable.

`ticket_work_order_links`: `ticket_id` del ticket importado que lista la tarea, `work_order_id`, `requested_at` = fecha de creación de la tarea, `requested_by_user_id` = el mismo usuario atribuido. Si dos tickets listan la misma tarea, una orden y dos enlaces.

Evento de línea de tiempo `WORK_ORDER_LINKED` con `workOrderId`, fechado en `requested_at`. Usa el mecanismo de eventos importados de la ola B (autor por equivalencia, reversión por lote); esta ola no inventa otro.

## 5. Reglas

1. **La promoción no llama a la API.** Lee las `TAREA` de las intermedias.
2. **El re-staging conserva las `TAREA`.** `restageForPromotion` borra hoy todas las intermedias del lote (`migration-simulation.service.ts:204`); pasa a borrar y releer solo las entidades del ZIP. Una `TAREA` vale lo que se leyó en la última simulación, y el detalle del lote muestra cuándo se leyó.
3. Una orden importada no entra a despacho ni a agenda (no tiene evento de agenda), no crea orden de ejecución, no consume inventario y no dispara eventos.
4. **Tope de tráfico:** como máximo un número fijo de lecturas por lote (propuesta: 500, igual al tamaño de página que ya usa el conector), en serie, con los tiempos y reintentos del cliente actual. Sobre el tope, el resto queda como «tareas sin fuente» y la simulación lo observa.
5. Un 404 de una tarea la deja como «sin fuente»; un 401 o 403 detiene las lecturas del lote con `CREDENCIAL_RECHAZADA` y la simulación sigue sin tareas.
6. Ningún dato de la respuesta va a logs, auditoría ni colas; el payload de la cola sigue siendo solo de identificadores (ADR-110 D9).
7. Escritura solo por un puerto nuevo del módulo dueño de `work_orders` (`MigrationWorkOrderImportPort` con `createImportedWorkOrder`, `linkToTicket`, `revertBatch`, `refreshImportedAuthors`, `revertBlockers`), implementado en `wfm/migration-adapters/`. El puerto actual de referencias (`MigrationWorkOrderReferencesPort`, `ports/migration-import.ports.ts:566`) no se reutiliza para escribir.

## 6. Impacto en conciliación y en CA-3

- Sin efecto en cartera.
- CA-3 de la spec base («reporta 9 tareas referenciadas sin fuente») pasa a: «con conexión, importa las tareas cerradas con su técnico y reporta las abiertas y las que no se pudieron leer; sin conexión, reporta las 9 sin fuente». El detalle del lote muestra tres cifras: importadas, abiertas en UISP, sin fuente.

## 7. Reversión

- Orden: eventos `WORK_ORDER_LINKED` importados → `ticket_work_order_links` de las órdenes del lote → `work_order_tasks` → `work_orders` del lote → tickets (como hoy). Las órdenes se ubican por `import_batch_id`; los enlaces, por `work_order_id`.
- **Bloqueos:** una orden importada modificada después de la promoción (estado, técnico o tareas), o un enlace o una orden de ejecución **no importados** sobre un ticket del lote. Hoy el bloqueo `ORDEN_DE_TRABAJO` cuenta `execution_orders` (§1); el plan ejecutable lo amplía a órdenes y enlaces posteriores sin contar los importados.
- Prerrequisito: resolver antes A-1 (reversión de un lote purgado) y M-4 (lote atascado) del HLD §16; más entidades por lote agravan una reversión incompleta.

## 8. Supresión del titular e inventario K2

- Con D-D4 como se recomienda, la orden importada no guarda texto de UISP. `summary` es fijo; `notes`, nula. Columnas nuevas `external_id` e `import_batch_id` → manifiesto como `EXCLUIDA` con motivo.
- La intermedia `TAREA` va cifrada en `migration_staging_records.payload_encrypted`, que ya está en K2 (`reencrypt-aes.pii.ts`) y se purga a los 30 días (ADR-110 D10).
- Si el usuario elige D-D4 (b), el plan ejecutable debe probar que la supresión del titular alcanza `work_orders.summary` y `notes` de las órdenes importadas, que no tienen `subscriber_id` ni evento de agenda.

## 9. Seguridad

Tráfico saliente nuevo con datos de clientes: la respuesta de una tarea trae dirección y, a veces, texto del cliente. Necesita revisión de AI-SEC-ENG antes de aprobar: lista de rutas del cliente HTTP (añadir solo `GET scheduling/jobs/{id}`), tope por lote, minimización antes de cifrar, y el riesgo R6 de la spec multifuente (guardia SSRF con UISP en la LAN). La huella TLS sigue opcional, como hoy (discrepancia ya registrada en el HLD §18).

## 10. Enmienda propuesta de ADR-110 (v1.5, no aplicada)

Se aplica al ADR con `Edit` solo cuando el usuario la apruebe.

- **§3 Consecuencias, línea «El conector por API de UISP queda para una fase siguiente…»**, se reescribe: «Los clientes entran por ZIP. La conexión de D15 complementa el lote con lecturas de solo `GET`: personal (D15), nombres de métodos de pago (D17) y, desde v1.5, tareas de Programación referenciadas por los tickets del ZIP (D18). Esas lecturas ocurren en la simulación; la promoción trabaja solo sobre intermedias». Corrige también la contradicción que el HLD ya señala entre esa línea y D15–D17.
- **D1:** sin valor nuevo de fuente. Un lote con tareas leídas por API sigue siendo `UISP_ZIP`; la entidad `TAREA` es, en esta fase, siempre de origen API. Una columna de origen por intermedia queda para ADR-111 (propuesto).
- **D3:** se suma «orden de trabajo» (`uisp:job:<id>`) a las entidades con `external_id`, `import_batch_id` e índice único parcial por tenant.
- **D7:** la reversión incluye órdenes de trabajo importadas, sus tareas y sus enlaces con tickets; bloquea si hay órdenes, enlaces u órdenes de ejecución posteriores sobre tickets del lote.
- **D18 (nueva) — Tareas de Programación por API:** «Si el tenant tiene la conexión de D15, la simulación lee con `GET /crm/api/v1.0/scheduling/jobs/{id}`, por id y con tope por lote, cada tarea listada en `tickets[].assignedJobIds` del ZIP, y guarda solo estado, fechas y técnico como intermedia `TAREA` cifrada. El re-staging no las relee. La promoción crea por cada tarea cerrada una orden de trabajo histórica `DONE`, con `source_context = MIGRATION`, sin evento de agenda, orden de ejecución, inventario ni eventos, atribuida por la equivalencia `USUARIO`, y la enlaza al ticket. Sin conexión o si la lectura falla, la tarea se reporta como sin fuente».

### 10.1 Contraste con ADR-111 (propuesto)

| Punto de ADR-111 (propuesto) | Relación con D18 | Riesgo de construir dos conectores |
| --- | --- | --- |
| Papel de UISP: monitoreo, programación y tickets | Coherente: las tareas son el papel que ADR-111 (propuesto) asigna a UISP. | — |
| D1: adaptador por fuente con `extract` y `normalize` | D18 no crea conector: añade una ruta a la lista del cliente actual (`uisp-api.client.ts`). Al aprobarse ADR-111 (propuesto), la lectura pasa al `extract` del adaptador UISP para la entidad tarea. | Bajo si la lectura vive en `uisp-api/` y no en la promoción. |
| D2: modelo canónico con versión y `content_hash` | D18 no los introduce; la `TAREA` intermedia tendrá que migrarse a la forma canónica. | Medio: trabajo de migración posterior, no duplicado. |
| D3: `<fuente>[.<instancia>]:<entidad>:<id>` con `uisp:` sin instancia | Compatible: `uisp:job:<id>`. | — |
| D4: conexiones por fuente e instancia con lista de rutas | Compatible: D18 usa la conexión única de D15 y una ruta más en la lista. | — |
| D8: lotes `DELTA` por `content_hash` | D18 no refresca: una tarea leída queda fija hasta reimportar. | — |
| D10: extracción por API en cola propia con checkpoint | Diverge: D18 lee dentro de la simulación, con tope. Con lotes grandes y la cola única de `concurrency: 1` (HLD M-6), ADR-111 (propuesto) D10 es la vía correcta. | Medio: si ADR-111 (propuesto) se aprueba antes de la ola D, la ola D debe usar su cola y no la simulación. |
| [Spec multifuente](2026-11-16-transversal-importacion-multifuente.md) F5: tareas «como referencia de OT» | **Diverge**: la ola D crea órdenes de trabajo históricas, no solo referencias. | Decisión del usuario: elegir una de las dos antes de aprobar esta spec. |
| Spec multifuente §4.4: migración tenant 213 | El número 213 ya está ocupado (`213_asset_loans_subscriber_index.ts`). | Solo de numeración; la ola D toma el siguiente libre al integrar. |

Conclusión: D18 es un complemento estrecho del conector existente, no un segundo conector. Choca con ADR-111 (propuesto) en dos puntos: dónde corre la lectura (D10) y si la tarea crea una orden o solo una referencia (spec multifuente F5). Los dos los decide el usuario.

## 11. Criterios de aceptación

- **CA-D1:** con conexión, un ticket con tres tareas cerradas en UISP importa tres órdenes `DONE` con su técnico, enlazadas al ticket, y tres eventos `WORK_ORDER_LINKED` en su línea de tiempo.
- **CA-D2:** una orden importada no aparece en agenda ni tablero, no tiene orden de ejecución, no mueve inventario y no escribe outbox.
- **CA-D3:** sin conexión, el resultado es el de hoy: «tareas sin fuente».
- **CA-D4:** la promoción de un lote con tareas no hace ninguna llamada a UISP (verificado con el servidor falso, `test/fake-uisp-server.ts`, que registra cada petición).
- **CA-D5:** reimportar el mismo ZIP no duplica órdenes ni enlaces.
- **CA-D6:** revertir el lote borra órdenes, tareas, enlaces y eventos importados; con una orden real creada después sobre un ticket del lote, responde 409 `MIGRATION_REVERT_BLOCKED`.
- **CA-D7:** «Actualizar autores» reasigna una orden que quedó a nombre de quien promueve cuando aparece la equivalencia del técnico.
- **CA-D8:** ningún log, auditoría ni payload de cola contiene datos de la respuesta de UISP.

Pruebas: unitarias del mapeo y del tope; integración contra Postgres de simulación con servidor falso, promoción, re-staging, reversión y «Actualizar autores»; ampliación del E2E de importación. En serie y con `--maxWorkers=2`.

## 12. Riesgos

- La simulación de un lote grande tarda más y ocupa la cola única (HLD M-6).
- Una tarea leída en la simulación puede cambiar en UISP antes de promover; se importa como se leyó.
- El evento `WORK_ORDER_LINKED` ya se usa también para órdenes de ejecución (`tickets.service.ts:692`); la UI debe distinguir por payload.

## 13. Gobierno

- Enmienda de ADR-110 (§10) y revisión de AI-SEC-ENG antes de aprobar la spec.
- Migraciones tenant con `iwana-tenant-migration`: columnas `external_id` e `import_batch_id` en `work_orders` con índice único parcial; valor `MIGRATION` en el enum de `source_context` (también en `packages/shared/src/enums/wfm/work-order-source-context.enum.ts`); `TAREA` en el CHECK de intermedias y en `MIGRATION_ENTITIES` / `MIGRATION_EXTERNAL_ID_PREFIX` (`migration-import.contract.ts:91-109`).
- Revisión de `boundary-reviewer` (puerto nuevo en `wfm`) y `contract-drift-reviewer` (contrato compartido y enum).
- Depende de la ola B (eventos de línea de tiempo importados) y, recomendado, de la ola A integrada (archivos compartidos).
- Siguiente paso: ola 0 §3.3 → v0.2 con los campos reales → decisiones → enmienda → plan ejecutable con `writing-plans`.

## 14. Actualización con la muestra real (v0.2)

Según el [anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) §6:

- `jobs.json` llega vacío. Los 9 números de tarea viajan en `assignedJobIds` de 8 tickets, sin repetirse.
- La actividad del ticket trae un objeto `jobAssignment`, nulo en la muestra, que puede dar la fecha y el autor de cada asignación de tarea. Si la ola B lo importa como evento, el `WORK_ORDER_LINKED` de §4 debe usar su fecha y su autor en vez de la fecha de creación de la tarea.
- La forma de la tarea (`clientId`, `ticketId`, fechas) sigue pendiente de la sonda (§3.3 del anexo).

## 15. Actividad del ticket por API: una sola enmienda con la ola B (v0.3)

El [anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) §8 muestra que la exportación por cliente solo incluye los comentarios. Los cambios de estado, las reasignaciones y las tareas añadidas al ticket **solo están en la API**.

La ola B necesita, por tanto, la misma clase de lectura que esta ola. Se propone ampliar D18 de §10, con el mismo título y una sola revisión de seguridad:

- «D18 — Lecturas de cliente por API en la simulación»: con la conexión de D15, la simulación lee solo con `GET`, por id y con tope por lote, (a) cada tarea listada en `tickets[].assignedJobIds` y (b) cada ticket del ZIP en `ticketing/tickets/{id}`, de donde toma **solo** las entradas de actividad que no son comentario (estado, asignación, tarea añadida), con fecha y número de usuario. Los comentarios siguen saliendo del ZIP.
- La entidad intermedia de (b) puede ser un tipo nuevo, o la carga del ticket enriquecida. Lo decide la spec de la ola B.
- La forma de `assignment`, `statusChange` y `jobAssignment` debe confirmarse antes del plan ejecutable (anexo §8.3).

Esto convierte la ola B en dependiente de la enmienda de ADR-110 y de la revisión de AI-SEC-ENG, igual que la ola D. Conviene tramitarlas juntas.
