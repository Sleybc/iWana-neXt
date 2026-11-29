# Spec — Transversal · Importación UISP, ola B: historial completo del ticket

**Estado:** Aprobada por el usuario el 2026-11-28, incluida D-B1 («Cliente», sin usuario de iWana).
**Plan maestro:** `docs/plans/2026-11-28-transversal-importacion-uisp-cobertura-completa.md` §3, ola B (brechas B5 y B6).
**Base:** ADR-110 v1.4 · [spec base](2026-11-10-transversal-exportacion-importacion-suscriptor-uisp.md) v1.1 · [spec de usuarios](2026-11-15-transversal-importacion-uisp-usuarios.md) v1.4 · HLD-TRANSVERSAL-IMPORTACION-UISP-v1.0.

## 1. Objetivo

Un ticket importado de UISP conserva en su línea de tiempo los cambios de estado y las reasignaciones, con su fecha y su autor. Un comentario del cliente ya no queda a nombre de quien importa.

## 2. Forma de `activity[]` y supuestos sin confirmar

En el repo no hay muestra real de `activity[]`. El fixture (`test/uisp-zip.fixture.ts`) solo trae comentarios. La referencia `REFERENCIA-UISP-CRM-MOD05-v1.1.md` no describe los campos. Hoy el código lee `{ id, public, createdAt, userId, comment: { body, attachments[] } }` y, en `uisp-api/uisp-process-user-refs.ts`, `assignment.assignedUserId`.

La spec se apoya en la forma `TicketActivity` de la documentación pública de la API CRM de UISP.

**Ola 0 (anexo `2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md` §6.2–§6.3, rama `claude/uisp-ola-0-specs-7df87d`):**

- Un ZIP real confirmó las claves de cada entrada: `type`, `userId`, `createdAt`, `public`, `ticketId`, `comment` y los objetos de cambio `assignment`, `statusChange`, `jobAssignment`, `groupAssignment`, `clientAssignment`, `subjectChange` y `tagAssignment`.
- Las 27 entradas de la muestra eran comentarios con `userId`, y los objetos de cambio venían en `null`. Por eso se confirman los **nombres** `statusChange` y `assignment`, pero **no su forma interna**: U2, U3 y U4 siguen sin confirmar.
- Un objeto de cambio en `null` se trata como ausente.

| #   | Supuesto                                                                                                                                                           | Si no se cumple                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| U1  | Una entrada es cambio de estado si trae el objeto `statusChange`, y reasignación si trae `assignment`. No se usa `type`                                            | La entrada se omite. No se adivina por texto                                              |
| U2  | `statusChange.status` es el estado **nuevo** (mismo código numérico que `tickets[].status`, 0/1 abierto, 2 pendiente del cliente, 3 resuelto). No trae el anterior | Sin `status` numérico, la entrada se omite                                                |
| U3  | `assignment.assignedUserId` es el asignado **nuevo**; `null` explícito es «sin asignar». `assignedGroupId` se ignora porque iWana no importa grupos                | Sin la clave `assignedUserId`, la entrada se omite                                        |
| U4  | `userId` es quien hizo el cambio; ausente o `null` es automático o del cliente                                                                                     | Autor «Sistema» en eventos (§3.1) y «Cliente» en comentarios (§3.3)                       |
| U5  | `createdAt` es la fecha del cambio                                                                                                                                 | Sin fecha válida, la entrada se omite. No se usa la fecha del ticket ni la de importación |

## 3. Comportamiento

### 3.1 Eventos de la línea de tiempo

`ticketHistoryEntries(raw)` es una función pura nueva en `uisp/uisp-promotion-mapping.ts`. Recorre `activity[]` en orden y devuelve los eventos. Una entrada que traiga comentario y cambio a la vez produce ambos.

| Entrada de UISP                                | Evento iWana     | `payload`                                    |
| ---------------------------------------------- | ---------------- | -------------------------------------------- |
| `statusChange` con estado nuevo `CLOSED`       | `CLOSED`         | `{ from, to }`                               |
| `statusChange` con cualquier otro estado nuevo | `STATUS_CHANGED` | `{ from, to }`                               |
| `assignment` sin asignado conocido antes       | `ASSIGNED`       | `{ assignedUserId }`                         |
| `assignment` con asignado conocido antes       | `REASSIGNED`     | `{ previousAssignedUserId, assignedUserId }` |

- `from` es el estado del cambio anterior dentro de `activity[]`. En el primer cambio vale `null` («desconocido»), porque UISP no trae el estado inicial. Un cambio con `from === to` (p. ej. 0→1, ambos abiertos) se omite.
- El asignado anterior es el de la reasignación previa dentro de `activity[]`. No se toma de `tickets[].assignedUserId`, que es el actual.
- Estados en el vocabulario de iWana (`ticketStatus` existente). Los asignados y el autor (`actor_user_id`) se resuelven por la equivalencia `USUARIO`. Un número de UISP sin equivalencia queda en `null`. «Actualizar autores» lo completa cuando se mapee (§3.2).
- `occurred_at` es el `createdAt` de la entrada.
- Se escriben con SQL directo en el adaptador de Soporte, como el resto del ticket importado: sin `TimelineService`, sin notificaciones ni eventos de dominio.
- Cada evento importado lleva `import_batch_id` (columna nueva, §4).

**Aceptación:** un ticket con dos reasignaciones y un cierre deja exactamente tres eventos (`ASSIGNED` o `REASSIGNED`, `REASSIGNED`, `CLOSED`), con sus fechas y sus autores.

### 3.2 «Actualizar autores» re-atribuye los eventos

`refreshAuthors` (`migration-promotion.service.ts`) ya re-atribuye comentarios y pagos. Ahora también reconstruye los eventos importados de cada ticket del lote. En una transacción, borra los eventos con `import_batch_id` de ese ticket y los vuelve a insertar desde `raw` con la equivalencia vigente.

- Es seguro porque la línea de tiempo es append-only y nadie edita un evento importado. Los eventos que el personal agregó después de importar no tienen `import_batch_id` y no se tocan.
- También completa los lotes promovidos antes de esta ola, que hoy no tienen eventos. No hace falta revertir y reimportar. No aplica a un lote purgado.
- El conteo de eventos reconstruidos va a la auditoría de la acción, que registra solo ids y conteos, sin PII. La respuesta HTTP (`MigrationAuthorsRefreshResult`, en `migration-uisp-users.contract.ts`, archivo de la ola F) no cambia en esta ola.

### 3.3 Comentario sin usuario (D-B1, recomendación)

Una entrada con comentario y sin `userId` es un comentario del cliente. Se guarda con `author_kind = 'CUSTOMER'` y `author_user_id = null`. El portal la muestra como «Comentario de Cliente».

- Un `userId` presente pero sin equivalencia sigue el comportamiento actual: queda a nombre de quien importa y «Actualizar autores» lo corrige.
- «Actualizar autores» convierte a `CUSTOMER` los comentarios ya importados que siguen a nombre de quien importó y cuya entrada no trae `userId`. Se aplica la regla de respeto vigente: si alguien cambió el autor, no se toca.
- `createdByUserId` del ticket sigue tomando el primer comentario con autor de personal. Si no hay, queda como hoy.

### 3.4 Personal referido en la revisión de usuarios

`stagedUispUserRefs` (`uisp/uisp-staged-user-refs.ts`) suma `activity[].assignment.assignedUserId` de cada reasignación. Así se incluye a quien fue asignado y luego dejó de serlo, como ya hace `uisp-api/uisp-process-user-refs.ts`. Esa función queda delegando en `stagedUispUserRefs`, sin duplicar el recorrido. `referencedUserNumbers` (`uisp/uisp-user-attribution.ts`) suma los autores y asignados de los eventos, para que la promoción los resuelva.

### 3.5 Reversión del lote

- `revertBatch` del adaptador borra `ticket_timeline_events` con el `import_batch_id` del lote antes de borrar los tickets.
- `revertBlockers` deja de contar como `TICKET_POSTERIOR` los eventos importados. Solo cuenta los que tienen `import_batch_id IS NULL`, es decir, actividad real posterior a la importación.

**Aceptación:** revertir el lote deja cero eventos importados, y un evento posterior agregado por el personal sigue bloqueando la reversión.

## 4. Modelo de datos

Una migración tenant nueva (skill `iwana-tenant-migration`):

| Tabla                    | Cambio                                                                                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ticket_timeline_events` | `import_batch_id uuid NULL` e índice parcial `WHERE import_batch_id IS NOT NULL`                                                                                                    |
| `ticket_comments`        | `author_kind varchar(16) NOT NULL DEFAULT 'STAFF'` con CHECK `IN ('STAFF','CUSTOMER')`; `author_user_id` pasa a NULL; CHECK `(author_kind = 'CUSTOMER') = (author_user_id IS NULL)` |

- `down()` borra el índice y la columna de eventos. Si hay comentarios `CUSTOMER`, se niega con un error claro, porque no puede restaurar el NOT NULL sin inventar un autor. Si no los hay, restaura el NOT NULL y quita `author_kind`.
- La única columna de texto nueva es `ticket_comments.author_kind` (`varchar(16)`, dominio cerrado `STAFF | CUSTOMER`): entra al manifiesto de supresión como `EXCLUIDA` (código, sin texto libre). El inventario K2 no cambia. Corregido en la integración de olas del 2026-11-28, cuando la prueba contra Postgres real lo detectó.
- Es una migración con NOT NULL y CHECK, así que su G6.5 se exige antes de lanzar la ola siguiente (ADR-107).

## 5. Contratos y boundaries

- La escritura en Soporte va solo por `MigrationSupportImportPort` (`ports/migration-import.ports.ts`) y su adaptador (`assurance/migration-adapters/assurance-migration-import.adapter.ts`).
  - `ImportedTicketInput` suma `history: ImportedTicketEvent[]`.
  - `ImportedTicketComment` suma `authorKind?: 'STAFF' | 'CUSTOMER'`.
  - `ImportedTicketAuthors` suma `history` y `authorKind` por comentario. El resultado suma `events`, que solo llega a la auditoría.
- `packages/shared` no tiene contrato del comentario. El contrato real es la respuesta de `GET` de comentarios: la entidad `TicketComment`, `AssuranceTicketComment` en `apps/portal/src/lib/api-client.ts` y `TICKET_COMMENT_WITH_ATTACHMENTS_OPENAPI`. Los tres suman `authorKind`, y `authorUserId` pasa a `string | null`.
  - El portal muestra «Cliente» cuando `authorKind === 'CUSTOMER'`.
  - Consumidores revisados: notificaciones, PQR, exportaciones y el SLA de primera respuesta no leen el autor. Lo leen `AssuranceTicketDetail.tsx`, `assurance-labels.ts`, `comment-author-tone.ts`, `imported-comment-matching.ts` y el adaptador.
  - Lo revisa `contract-drift-reviewer`.
- Los tipos de evento no cambian, porque los cuatro ya existen en el enum.

## 6. Pruebas

- Unitarias del mapeo (`uisp-promotion-mapping.spec.ts`) cubren:
  - los tres eventos del caso de aceptación;
  - `from` desconocido en el primer cambio;
  - omitir el cambio a sí mismo;
  - cada campo ausente de U1–U5, que omite la entrada;
  - el comentario del cliente.
- Unitarias de la atribución (`uisp-user-attribution.spec.ts`) cubren autores y asignados resueltos o sin equivalencia, y que `referencedUserNumbers` incluye los de los eventos.
- `uisp-staged-user-refs.spec.ts` y `uisp-process-user-refs.spec.ts` cubren el asignado anterior.
- La unitaria del adaptador cubre insert, refresh (borrar y reinsertar), revert y blockers.
- La integración contra Postgres (`migration-promotion.postgres.integration.spec.ts`) cubre promover el caso de aceptación, «Actualizar autores» y revertir, si la infraestructura local está arriba. No hay integración Postgres de la reversión; se agrega al mismo archivo.
- Las pruebas corren en serie, solo los specs afectados, con `--maxWorkers=2`.

## 7. Fuera de alcance

- `clientAssignment`, `jobAssignment` y `jobUnassignment` de UISP. La ola D cubre las tareas.
- Grupos de asignación.
- El estado inicial del ticket antes del primer cambio.
- Notificar o emitir eventos de dominio por el historial importado.
- El E2E `portal-importacion-uisp-live.spec.ts`, que necesita un UISP con reasignaciones reales (ola 0).

Riesgos:

- **Otros nombres.** Si `activity[]` usa nombres distintos, el historial se omite sin error. Solo cambia `ticketHistoryEntries` y sus pruebas.
- **El ZIP podría no traer los cambios (no verificado).** En dos ZIP reales (anexo de la ola 0, §6.3 y §7.3) hay 32 entradas de `activity[]`, todas comentarios, y `assignment`, `statusChange` y `jobAssignment` vienen siempre en `null`. Caben dos explicaciones:
  - Esos tickets no tuvieron cambios.
  - La exportación por cliente de UISP no incluye esa actividad. En ese caso esta ola nunca recibiría eventos por ZIP, y haría falta leer la actividad por API, por el camino de la ola D.

  Falta que el usuario lo compruebe en UISP. Esta ola no construye la lectura por API.
