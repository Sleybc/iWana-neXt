# Plan — Importación UISP, ola D: tareas y actividad del ticket por API

> **Para agentes:** ejecutar con `executing-plans` en modo subagentes: un implementador Sonnet fresco por tarea, TDD (prueba roja → mínima implementación → verde), revisión del planificador entre tareas. Búsquedas con Haiku. Pruebas en serie, una corrida de Jest a la vez, `--maxWorkers=2`. Sin push, PR ni merge.

**Objetivo:** con la conexión de D15, la simulación lee por API (solo `GET`, por id, con tope) las tareas de `tickets[].assignedJobIds` y la actividad no comentario de cada ticket; la promoción crea órdenes de trabajo históricas `DONE` enlazadas al ticket y los eventos importados de la línea de tiempo; la reversión lo retira todo.

**Fuentes aprobadas:** [spec ola D v1.0](../specs/2026-11-28-transversal-importacion-uisp-tareas-ordenes-trabajo.md) (D-D1 a D-D4 como se recomiendan, §15 dentro del alcance), [ADR-110 v1.5](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) D18. Fuera: A-1 y M-4 del HLD (usuario: «Fuera de la ola»).

**Arquitectura:** la lectura vive en `migration/uisp-api/` (cliente existente, rutas nuevas); la simulación guarda intermedias `TAREA` y enriquece la carga del `TICKET` con `apiActivity`; el re-staging conserva lo leído por API sin red; la promoción escribe solo por puertos: puerto nuevo de WFM (dueño de `work_orders`, spec §1; **no** `tasks`, que es dueño de `execution_orders`) y ampliación del puerto de Soporte (dueño de `ticket_work_order_links` y la línea de tiempo).

**Stack:** NestJS, TypeORM, PostgreSQL por schema tenant, Jest + Supertest, Next.js (portal).

---

## Decisiones de ejecución del planificador (no cambian la spec)

| # | Decisión | Motivo |
|---|---|---|
| E1 | Puerto de escritura de OT en `apps/api/src/modules/wfm/migration-adapters/`, no en `tasks/` como decía el encargo. | `work_orders` es de `wfm` (spec §1, verificado). Escribir por su dueño. |
| E2 | Actividad por API se guarda como `apiActivity` dentro de la carga cifrada del `TICKET` (sin entidad nueva). | Spec §15 lo deja a la ola; evita otra entidad y otra fila por ticket. |
| E3 | `ticket_work_order_links` gana `import_batch_id` (y `external_id` no). Los bloqueos de reversión excluyen los enlaces del propio lote. | Sin esto, los enlaces importados bloquearían su propia reversión (hoy `assurance-migration-import.adapter.ts:385-402` los cuenta). |
| E4 | `code` de la OT importada: `WO-<AAAAMMDD de la fecha de cierre>-<n>` por el generador existente de WFM dentro de la transacción. | Reusa `generateCode`; sin formato paralelo. |
| E5 | Tope por lote: 500 tareas y 500 tickets leídos; 5 MiB por respuesta (ya existente); al superar el tope, el resto cuenta como «sin fuente» y se observa `LECTURA_API_TRUNCADA`. | Spec «con tope por lote»; M-6 (cola única). |
| E6 | Una OT importada no crea `work_order_tasks`. | CA-D2/D-D4: sin texto; la tarea por defecto copiaría `summary`. |

## Mapa de archivos

- `packages/shared/src/contracts/migration/migration-import.contract.ts` — `TAREA` en `MIGRATION_ENTITIES`, `TAREA: 'job'` en `MIGRATION_EXTERNAL_ID_PREFIX`, observaciones `TAREAS_ABIERTAS_EN_UISP`, `LECTURA_API_TRUNCADA`, conteos `tareasImportables`, `tareasAbiertas`, `tareasSinFuente` (existente), `actividadImportada`.
- `packages/shared/src/enums/wfm/work-order-source-context.enum.ts` — `MIGRATION`.
- `packages/database/src/migrations/tenant/222_work_order_import_columns.ts` + `runner.ts` — ver Tarea 2.
- `packages/database/src/entities/work-order.entity.ts`, `ticket-work-order-link.entity.ts` — columnas nuevas.
- `apps/api/src/modules/migration/uisp-api/uisp-client-reads.ts` (nuevo) — `readJobsById`, `readTicketActivity`.
- `apps/api/src/modules/migration/uisp/uisp-job-mapping.ts` (nuevo) — normaliza tarea → carga `TAREA`.
- `apps/api/src/modules/migration/migration-simulation.service.ts`, `uisp/uisp-simulation.ts` — lectura en simulación, preservación en re-staging.
- `apps/api/src/modules/migration/ports/migration-import.ports.ts` — `MigrationWorkOrderImportPort` nuevo; `MigrationSupportImportPort` ampliado.
- `apps/api/src/modules/wfm/migration-adapters/wfm-migration-work-order-import.adapter.ts` (nuevo) + registro en `wfm.module.ts` y `migration.module.ts`.
- `apps/api/src/modules/assurance/migration-adapters/assurance-migration-import.adapter.ts` — enlace importado, evento, reversión, bloqueos.
- `apps/api/src/modules/migration/migration-promotion.service.ts`, `migration-revert.service.ts` — orquestación.
- `apps/api/src/cli/text-erasure-manifest.ts` + `EXPECTED_MANIFEST_SIZE` — columnas nuevas `EXCLUIDA`.
- `apps/portal/src/components/settings/migration/migration-labels.ts`, `MigrationBatchDetailClient.tsx` — tres cifras.
- `apps/api/src/modules/migration/test/fake-uisp-server.ts` — fixtures de tarea y ticket con `activity[]`.

## Tareas

### Tarea 1 — Contrato compartido y enum
- [ ] Prueba roja en `packages/shared` (spec del contrato existente): `MIGRATION_ENTITIES` incluye `TAREA`; `MIGRATION_EXTERNAL_ID_PREFIX.TAREA === 'job'`; el esquema de conteos acepta `tareasImportables`, `tareasAbiertas`, `actividadImportada` (opcionales, enteros ≥ 0, para no romper lotes viejos); `WorkOrderSourceContext.MIGRATION === 'MIGRATION'`.
- [ ] Implementar. `pnpm --filter @iwana/shared test` y `build`.

### Tarea 2 — Migración tenant 222 (skill `iwana-tenant-migration`)
`up()`:
- `work_orders`: `external_id varchar(64) NULL`, `import_batch_id uuid NULL`; índice único parcial `uq_work_orders_tenant_external_id` sobre `(tenant_id, external_id) WHERE external_id IS NOT NULL`; índice `idx_work_orders_import_batch` parcial.
- `source_context`: ampliar CHECK/enum con `MIGRATION` (seguir cómo lo hizo la 152 para `TASKS`).
- `ticket_work_order_links`: `import_batch_id uuid NULL` + índice parcial.
- `migration_staging_records`: reemplazar el CHECK de `entity` de la 194 por uno que añade `TAREA`.
`down()` simétrico: falla con mensaje claro si existen filas con `source_context='MIGRATION'` o `entity='TAREA'` (no borra datos en silencio).
- [ ] Registrar en `runner.ts`; `migration-order.spec.ts` en verde. Entidades TypeORM con las columnas.

### Tarea 3 — Lectura por API con topes
`uisp-api/uisp-client-reads.ts`:
```ts
export interface UispJobRead { id: number; status: number | string | null; dateStart?: string|null; dateEnd?: string|null; closedDate?: string|null; assignedUserId: number|null; ticketId?: number|null; clientId?: number|null; }
export async function readJobsById(client, conn, ids: number[], opts: { max: number }): Promise<{ jobs: Map<number, UispJobRead>; failed: number[]; truncated: number[] }>;
export async function readTicketActivity(client, conn, ticketIds: number[], opts: { max: number }): Promise<{ activity: Map<number, UispActivityEntry[]>; failed: number[]; truncated: number[] }>;
```
- Solo `GET /crm/api/v1.0/scheduling/jobs/{id}` y `/crm/api/v1.0/ticketing/tickets/{id}`; `id` validado `^[0-9]{1,18}$` antes de construir la ruta (nunca concatena texto del ZIP sin validar). Secuencial. Un 404 o error → `failed`, no aborta el lote.
- Normalización tolerante (forma real pendiente de la sonda V6/V7): solo se copian `id`, estado, fechas, `assignedUserId`, `ticketId`, `clientId`; en actividad, solo entradas con `type` ≠ `comment` y los campos `createdAt`, `userId`, `type`, `statusChange.{previous,status}`, `assignment.{assignedUserId}`, `jobAssignment.{jobId}`. Nada de texto libre.
- Pruebas con `fake-uisp-server.ts`: lee por id, respeta `max` (truncados), 404 → failed, id no numérico descartado sin petición, ninguna petición distinta de `GET`, respuesta > 5 MiB rechazada (existente), texto libre ausente del resultado.

### Tarea 4 — Simulación y re-staging
- `stage()`: si hay conexión (D15 `load` ≠ null) y el estado esperado es `SIMULADO`: leer tareas de todos los `assignedJobIds` que no estén en `jobs.json` y actividad de todos los tickets del ZIP. Insertar una intermedia `TAREA` por tarea leída (`external_id = uisp:job:<id>`, carga cifrada con `{ jobId, ticketExternalId, status, closedAt, startedAt, assignedUserId, closed: boolean }`, estado `VALIDO` si cerrada, `OMITIDO` con motivo `TAREA_ABIERTA_EN_UISP` si abierta). Enriquecer la carga del `TICKET` con `apiActivity`.
- Conteos: `tareasImportables`, `tareasAbiertas`, `tareasSinFuente` (no leídas, fallidas o truncadas), `actividadImportada`. Sin conexión: exactamente como hoy (prueba de regresión CA-D3).
- `restageForPromotion` (estado `CARGADO`): **antes** del `DELETE` (:204) leer las intermedias `TAREA` y los `apiActivity` de los `TICKET` del lote; tras reinsertar desde el ZIP, reinsertar las `TAREA` y fusionar `apiActivity` por `external_id` del ticket. Cero llamadas a UISP (CA-D4). Mismo tratamiento para conservar las etiquetas de D17 (hallazgo del mapa: hoy se pierden).
- La ola B ya mapea `activity[]` en `uisp-promotion-mapping.ts:384` (`ticketHistoryEntries`): alimentarlo con `apiActivity` cuando exista (unión con la del ZIP, deduplicando por `(createdAt,type,userId)`). Añadir `jobAssignment` → evento `WORK_ORDER_LINKED` con su fecha/autor (spec §14).
- `uisp-staged-user-refs.ts`: incluir `assignedUserId` de `TAREA` y `userId` de `apiActivity` para la equivalencia `USUARIO`.
- Pruebas unitarias de `uisp-simulation` y del servicio con dobles.

### Tarea 5 — Puerto WFM y adaptador
`ports/migration-import.ports.ts`:
```ts
export abstract class MigrationWorkOrderImportPort {
  abstract createImportedWorkOrder(manager: EntityManager, input: { tenantId: string; batchId: string; externalId: string; closedAt: Date; createdAt: Date; assignedUserId: string; promotedBy: string; }): Promise<{ workOrderId: string; created: boolean }>;
  abstract refreshImportedAssignee(manager, input: { tenantId: string; batchId: string; externalId: string; fromUserId: string; toUserId: string }): Promise<boolean>;
  abstract revertBatch(manager, input: { tenantId: string; batchId: string }): Promise<number>;
  abstract countPostBatchReferences(manager, input: { tenantId: string; batchId: string }): Promise<number>; // execution_orders que apuntan a OT del lote
}
```
Adaptador `wfm/migration-adapters/wfm-migration-work-order-import.adapter.ts`: inserta `type=SUPPORT`, `status=DONE`, `source_context=MIGRATION`, `summary='Tarea importada de UISP n.º <id>'`, `notes=null`, `scheduled_event_id=null`, `closed_by=assigned_user_id`, `closed_at`, `created_by=promotedBy`, `code` por el generador de WFM (E4); `ON CONFLICT (tenant_id, external_id) DO NOTHING` → `created:false` y devuelve el id existente (CA-D5). Sin `work_order_tasks` (E6), sin outbox, sin agenda. `revertBatch` borra por `import_batch_id`.
- Pruebas unitarias del adaptador (SQL esperado, idempotencia).

### Tarea 6 — Soporte: enlace y evento importados
Ampliar `MigrationSupportImportPort` con `linkImportedWorkOrder(manager, { tenantId, batchId, ticketId, workOrderId, occurredAt, actorUserId })`: inserta `ticket_work_order_links` con `import_batch_id` y el evento `WORK_ORDER_LINKED` importado en `ticket_timeline_events` (con `import_batch_id`, ya soportado por la 220), idempotente. `revertBatch` de soporte borra ambos por `import_batch_id` (ya borra eventos; añadir enlaces, antes de borrar tickets). Bloqueo: contar solo enlaces con `import_batch_id IS DISTINCT FROM <lote>` (E3).

### Tarea 7 — Promoción, reversión y «Actualizar autores»
- Promoción: tras crear el ticket, por cada `TAREA` `VALIDO` cuyo `ticketExternalId` se promovió: resolver usuario por equivalencia `USUARIO` (sin ella, quien promueve — D-D3, y registrar en `recordUnlinkedUsers`), `createImportedWorkOrder`, `linkImportedWorkOrder`. Marcar intermedia `PROMOVIDO`.
- Reversión (`migration-revert.service.ts`): bloqueos suman `countPostBatchReferences`; orden: soporte (enlaces/eventos) → `workOrders.revertBatch` → tickets → billing → CRM. Auditoría con conteo de órdenes retiradas.
- `refreshAuthors`: incluir `TAREA` → `refreshImportedAssignee` solo si el asignado sigue siendo quien promovió (CA-D7).

### Tarea 8 — Supresión y manifiesto
- `text-erasure-manifest.ts`: `work_orders.external_id`, `work_orders.import_batch_id`, `ticket_work_order_links.import_batch_id` como `EXCLUIDA` («identificador técnico de importación, sin PII»). Ajustar `EXPECTED_MANIFEST_SIZE` con el número real que dé la prueba (no estimarlo).
- No hay inventario «K2» en código (mapa §8): dejarlo dicho en el HLD; no inventar artefacto.

### Tarea 9 — Portal
- Detalle del lote: tres cifras «Tareas importadas», «Tareas abiertas en UISP: crear a mano», «Tareas sin fuente». Etiquetas de las observaciones nuevas con `system-vocabulary-review`. Ajustar `MigrationBatchDetailClient.spec.tsx`.

### Tarea 10 — Integración (Postgres desechable propio)
Contenedor `postgres:16` propio en puerto libre, BD `iwana_it_olad`, `IWANA_DB_INTEGRATION_AVAILABLE=true`; se retira al terminar. Nueva `migration-uisp-jobs.postgres.integration.spec.ts` con `fake-uisp-server.ts`:
1. Con conexión: ZIP con ticket con 3 tareas cerradas + 1 abierta y `activity[]` con `statusChange`/`assignment` → 3 OT `DONE` con técnico, 3 enlaces, 3 `WORK_ORDER_LINKED`, eventos de estado y reasignación (CA-D1).
2. Las OT no están en `schedule_events`, `execution_orders` ni outbox; sin movimientos de inventario (CA-D2).
3. Sin conexión: conteos idénticos a hoy (CA-D3).
4. Peticiones del servidor falso durante la promoción = 0; solo `GET` en toda la corrida (CA-D4).
5. Reimportar no duplica (CA-D5).
6. Revertir retira OT, enlaces, eventos; con una OT real enlazada después → 409 `MIGRATION_REVERT_BLOCKED` (CA-D6).
7. «Actualizar autores» reasigna (CA-D7).
8. Logs/auditoría/payload de cola sin valores de UISP (CA-D8: buscar un marcador sembrado en la respuesta falsa).
Más: migración 222 `up` → `down` → `up` sobre la BD desechable; prueba de manifiesto.

### Tarea 11 — Revisión, gates y cierre
`boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` (tráfico saliente, SSRF por id validado, topes, PII), `test-change-reviewer` si cambian specs existentes. Typecheck, lint, unitarias de `@iwana/shared`, `@iwana/db`, `api`, `portal` en serie. HLD as-built §8–§11, §16. Commit con `iwana-checkpoint-commit`.

## Pendiente de confirmar contra UISP real
Forma de `scheduling/jobs/{id}` (estado cerrado, nombres de fechas, `ticketId`) y de `activity[]` (`statusChange`, `assignment`, `jobAssignment`): sonda V6/V7. Si no corre, la normalización de la Tarea 3 es tolerante y el HLD lo registra como no verificado.
