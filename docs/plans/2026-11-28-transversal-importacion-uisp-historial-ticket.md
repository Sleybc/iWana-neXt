# Importación UISP, ola B: historial del ticket — plan de implementación

> **Para agentes:** usar `executing-plans` en modo con subagentes. Un implementador Sonnet fresco por tarea; búsquedas con Haiku; revisión por el orquestador entre tareas. Pasos con `- [ ]`.

**Objetivo:** que un ticket importado de UISP conserve en `ticket_timeline_events` sus cambios de estado y reasignaciones con autor, que el comentario sin `userId` quede como «Cliente», y que revertir el lote borre esos eventos.

**Spec:** [2026-11-28-transversal-importacion-uisp-historial-ticket.md](../specs/2026-11-28-transversal-importacion-uisp-historial-ticket.md) (aprobada el 2026-11-28).

**Arquitectura:**

- Una función pura de mapeo (`ticketHistoryEntries`) lee `activity[]` con números de usuario de UISP.
- La atribución los resuelve por la equivalencia `USUARIO`.
- La promoción los entrega a Soporte solo por `MigrationSupportImportPort`. El adaptador escribe por SQL, sin `TimelineService`.
- Los eventos importados se marcan con `import_batch_id`. Así «Actualizar autores» los reconstruye, la reversión los borra y `revertBlockers` los ignora.

**Stack:** NestJS + TypeORM (SQL crudo en el adaptador), migración tenant, Jest, Next.js (portal).

**No tocar (ola F en paralelo):**

- `migration-uisp-users-resolution.service.ts`
- `users/migration-adapters/*`
- `packages/shared/src/contracts/migration/migration-uisp-users.contract.ts`
- `MigrationUispUsers*.tsx`

**Reglas de ejecución:**

- Solo `pnpm`.
- Pruebas en serie, solo los specs afectados, con `--maxWorkers=2`.
- Sin push ni despliegue.
- Un commit al final (G6) con `iwana-checkpoint-commit`.

---

## Mapa de archivos

| Archivo                                                                                      | Cambio                                                                                                      |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `packages/database/src/migrations/tenant/220_ticket_history_import_and_customer_comments.ts` | Nuevo: columna `import_batch_id` en eventos; `author_kind` en comentarios, con su `author_user_id` nullable |
| `packages/database/src/migrations/tenant/runner.ts`                                          | Registrar la 220                                                                                            |
| `packages/database/src/entities/ticket-comment.entity.ts`                                    | `authorKind`; `authorUserId: string \| null`                                                                |
| `packages/database/src/entities/ticket-timeline-event.entity.ts`                             | `importBatchId: string \| null`                                                                             |
| `apps/api/src/modules/migration/uisp/uisp-promotion-mapping.ts`                              | `ticketHistoryEntries`; `authorKind` en `ticketCommentEntries`                                              |
| `apps/api/src/modules/migration/uisp/uisp-user-attribution.ts`                               | `history` resuelto; `authorKind` en comentarios; `referencedUserNumbers`                                    |
| `apps/api/src/modules/migration/uisp/uisp-staged-user-refs.ts`                               | Sumar `assignment.assignedUserId`                                                                           |
| `apps/api/src/modules/migration/uisp-api/uisp-process-user-refs.ts`                          | Quitar el bucle duplicado (ya lo hace `stagedUispUserRefs`)                                                 |
| `apps/api/src/modules/migration/ports/migration-import.ports.ts`                             | `ImportedTicketEvent`; `history` y `authorKind`; `events` en el resultado                                   |
| `apps/api/src/modules/assurance/migration-adapters/assurance-migration-import.adapter.ts`    | Insertar eventos; reconstruirlos en refresh; comentarios `CUSTOMER`; blockers; revert                       |
| `apps/api/src/modules/assurance/migration-adapters/imported-comment-matching.ts`             | `authorUserId: string \| null`                                                                              |
| `apps/api/src/modules/migration/migration-promotion.service.ts`                              | Pasar `history` y `authorKind` al crear y en `refreshAuthors`; conteo de eventos en la auditoría            |
| `apps/api/src/modules/assurance/ticket-attachments.openapi.ts`                               | `authorUserId` nullable y `authorKind`                                                                      |
| `apps/portal/src/lib/api-client.ts`                                                          | `AssuranceTicketComment.authorUserId: string \| null`, `authorKind`                                         |
| `apps/portal/src/components/assurance/assurance-labels.ts`                                   | Autor «Cliente»; `STATUS_CHANGED` sin origen                                                                |
| `apps/portal/src/components/assurance/AssuranceTicketDetail.tsx`                             | `usersById.get` null-safe (l.658 y 1470)                                                                    |
| `apps/api/src/modules/migration/migration-promotion.postgres.integration.spec.ts`            | Caso de aceptación: promover, actualizar autores, revertir                                                  |

---

### Tarea 1: Migración 220 y entidades

**Archivos:** los de `packages/database` del mapa. Skill: `iwana-tenant-migration`.

- [ ] **Paso 1.** Crear `220_ticket_history_import_and_customer_comments.ts`, clase `TicketHistoryImportAndCustomerComments2200000000220`:

```ts
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migración 220: historial importado del ticket y comentario del cliente (spec 2026-11-28
 * ola B §4). Los eventos importados llevan su lote para revertirlos y reconstruirlos; un
 * comentario del cliente (D-B1) no tiene usuario de iWana.
 */
export class TicketHistoryImportAndCustomerComments2200000000220 implements MigrationInterface {
  name = 'TicketHistoryImportAndCustomerComments2200000000220';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE ticket_timeline_events ADD COLUMN import_batch_id uuid`);
    await queryRunner.query(
      `CREATE INDEX idx_ticket_timeline_import_batch ON ticket_timeline_events (import_batch_id)
        WHERE import_batch_id IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE ticket_comments
         ADD COLUMN author_kind varchar(16) NOT NULL DEFAULT 'STAFF',
         ALTER COLUMN author_user_id DROP NOT NULL,
         ADD CONSTRAINT chk_ticket_comments_author_kind CHECK (author_kind IN ('STAFF', 'CUSTOMER')),
         ADD CONSTRAINT chk_ticket_comments_author_user
           CHECK ((author_kind = 'CUSTOMER') = (author_user_id IS NULL))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const rows = (await queryRunner.query(
      `SELECT COUNT(*)::int AS n FROM ticket_comments WHERE author_kind = 'CUSTOMER'`,
    )) as Array<{ n: number }>;
    if (Number(rows[0]?.n ?? 0) > 0) {
      throw new Error(
        'Migración 220: hay comentarios del cliente sin usuario; revertir los lotes de importación antes de bajar.',
      );
    }
    await queryRunner.query(
      `ALTER TABLE ticket_comments
         DROP CONSTRAINT chk_ticket_comments_author_user,
         DROP CONSTRAINT chk_ticket_comments_author_kind,
         ALTER COLUMN author_user_id SET NOT NULL,
         DROP COLUMN author_kind`,
    );
    await queryRunner.query(`DROP INDEX idx_ticket_timeline_import_batch`);
    await queryRunner.query(`ALTER TABLE ticket_timeline_events DROP COLUMN import_batch_id`);
  }
}
```

- [ ] **Paso 2.** Registrar la clase en `runner.ts`, con su import tras la 219 y al final de `TENANT_MIGRATIONS`.
- [ ] **Paso 3.** Ajustar las entidades.
  - `TicketComment` suma `@Column({ name: 'author_kind', type: 'varchar', length: 16, default: 'STAFF' }) authorKind: 'STAFF' | 'CUSTOMER';` y pasa a `@Column({ name: 'author_user_id', type: 'uuid', nullable: true }) authorUserId: string | null;`.
  - `TicketTimelineEvent` suma `@Column({ name: 'import_batch_id', type: 'uuid', nullable: true }) importBatchId: string | null;`.
- [ ] **Paso 4.** Correr `pnpm --filter @iwana/database exec jest --maxWorkers=2 migration-order`. Se espera PASS. Corregir los errores de tipos que aparezcan en Soporte donde se asumía `string`; la tarea 6 cubre el portal.

### Tarea 2: Mapeo `ticketHistoryEntries` (TDD)

**Archivos:** `uisp/uisp-promotion-mapping.ts`, `uisp/uisp-promotion-mapping.spec.ts`.

- [ ] **Paso 1.** Pruebas que fallan, en `describe('ticketHistoryEntries')`:
  - **Caso de aceptación.** `activity` en este orden: `{id:1,userId:7,createdAt:'2024-01-01T10:00:00-0500',assignment:{assignedUserId:11}}`, luego `{id:2,userId:8,createdAt:'2024-01-02T10:00:00-0500',assignment:{assignedUserId:12}}`, luego `{id:3,userId:8,createdAt:'2024-01-03T10:00:00-0500',statusChange:{status:3}}`. Resultado: tres entradas.
    - `{kind:'ASSIGNMENT', type:'ASSIGNED', userId:7, previousAssignee:undefined, assignee:11, occurredAt:<iso>}`
    - `{kind:'ASSIGNMENT', type:'REASSIGNED', userId:8, previousAssignee:11, assignee:12}`
    - `{kind:'STATUS', type:'CLOSED', userId:8, from:null, to:'CLOSED'}`
  - Cadena de estados `0 → 2 → 3`. Primer cambio: `STATUS_CHANGED` con `from:null`, `to:'OPEN'`. Segundo: `from:'OPEN'`, `to:'PENDING_CUSTOMER'`. Tercero: `CLOSED` con `from:'PENDING_CUSTOMER'`.
  - `0 → 1` (ambos `OPEN`). El segundo se omite.
  - Omisiones:
    - `statusChange` sin `status` o con `status:'x'`;
    - `assignment` sin la clave `assignedUserId`;
    - `createdAt` ausente o inválido;
    - una entrada que solo trae `comment`;
    - `activity` ausente o que no es array. Devuelve `[]`.
  - `assignment:{assignedUserId:null}` tras uno con 11 da `REASSIGNED` con `assignee:null`. Uno siguiente con 12 da `ASSIGNED`, porque el anterior conocido es «sin asignar».
  - Una entrada con `comment` y `statusChange` produce el evento; `ticketCommentEntries` sigue dando el comentario.
- [ ] **Paso 2.** Correr `pnpm --filter api exec jest --maxWorkers=2 uisp-promotion-mapping`. Se espera FAIL: no existe.
- [ ] **Paso 3.** Implementar junto a `ticketCommentEntries`:

```ts
type TicketStatusValue = ImportedTicketInput['status'];

/** Entrada de historial de `activity[]` con números de UISP sin resolver (spec ola B §3.1). */
export type UispTicketHistoryEntry =
  | {
      kind: 'STATUS';
      type: 'STATUS_CHANGED' | 'CLOSED';
      occurredAt: string;
      userId: unknown;
      from: TicketStatusValue | null;
      to: TicketStatusValue;
    }
  | {
      kind: 'ASSIGNMENT';
      type: 'ASSIGNED' | 'REASSIGNED';
      occurredAt: string;
      userId: unknown;
      /** `undefined`: sin asignado conocido antes en `activity[]`. */
      previousAssignee: unknown;
      assignee: unknown;
    };

/**
 * Cambios de estado y reasignaciones de `activity[]` en orden (spec ola B §3.1, supuestos U1–U5
 * sin confirmar contra el ZIP real): campo ausente = entrada omitida, nunca inventada.
 */
export function ticketHistoryEntries(raw: Raw): UispTicketHistoryEntry[] {
  const activity = Array.isArray(raw?.['activity']) ? (raw['activity'] as Raw[]) : [];
  const result: UispTicketHistoryEntry[] = [];
  let lastStatus: TicketStatusValue | null = null;
  let lastAssignee: unknown = undefined;
  for (const entry of activity) {
    if (!entry || typeof entry !== 'object') continue;
    const occurredAt = instant(entry['createdAt']);
    const change = entry['statusChange'] as Raw;
    const code = change?.['status'];
    if (
      occurredAt &&
      (typeof code === 'number' || (typeof code === 'string' && /^\d+$/.test(code)))
    ) {
      const to = ticketStatus(code);
      if (to !== lastStatus) {
        result.push({
          kind: 'STATUS',
          type: to === 'CLOSED' ? 'CLOSED' : 'STATUS_CHANGED',
          occurredAt,
          userId: entry['userId'],
          from: lastStatus,
          to,
        });
      }
      lastStatus = to;
    }
    const assignment = entry['assignment'] as Raw;
    if (
      occurredAt &&
      assignment &&
      typeof assignment === 'object' &&
      'assignedUserId' in assignment
    ) {
      const assignee = assignment['assignedUserId'] ?? null;
      const known = lastAssignee !== undefined && lastAssignee !== null;
      result.push({
        kind: 'ASSIGNMENT',
        type: known ? 'REASSIGNED' : 'ASSIGNED',
        occurredAt,
        userId: entry['userId'],
        previousAssignee: lastAssignee,
        assignee,
      });
      lastAssignee = assignee;
    }
  }
  return result;
}
```

Antes de implementar, verificar que `instant()` devuelve `null` con una fecha inválida. Si no, validar con `Number.isNaN(Date.parse(...))`.

- [ ] **Paso 4.** En `ticketCommentEntries`, sumar `authorKind: entry?.['userId'] === undefined || entry?.['userId'] === null ? 'CUSTOMER' : 'STAFF'` al objeto `comment`. Prueba: un comentario sin `userId` da `'CUSTOMER'`, y con `userId: 5` da `'STAFF'`.
- [ ] **Paso 5.** Correr la misma prueba. Se espera PASS.

### Tarea 3: Atribución y personal referido (TDD)

**Archivos:**

- `uisp/uisp-user-attribution.ts` y su spec;
- `uisp/uisp-staged-user-refs.ts` y su spec;
- `uisp-api/uisp-process-user-refs.ts` y su spec.

- [ ] **Paso 1.** Pruebas que fallan.
  - **`ticketAttribution` con el caso de aceptación** y resolver `{7:'u7', 8:'u8', 11:'u11'}`, donde el 12 no tiene equivalencia. Se espera:

    ```ts
    history: [
      { type: 'ASSIGNED', occurredAt, actorUserId: 'u7', payload: { assignedUserId: 'u11' } },
      {
        type: 'REASSIGNED',
        occurredAt,
        actorUserId: 'u8',
        payload: { previousAssignedUserId: 'u11', assignedUserId: null },
      },
      { type: 'CLOSED', occurredAt, actorUserId: 'u8', payload: { from: null, to: 'CLOSED' } },
    ];
    ```

  - **Comentario sin `userId`:** `authorKind: 'CUSTOMER'`, `authorUserId: null`. **Con `userId` sin equivalencia:** `authorKind: 'STAFF'`, `authorUserId: null`, comportamiento actual.
  - **`referencedUserNumbers('TICKET', raw)`** incluye 7, 8, 11 y 12.
  - **`stagedUispUserRefs('TICKET', { raw })`** incluye el `assignment.assignedUserId` de cada entrada.
  - **`uisp-process-user-refs.spec.ts`:** la prueba existente sigue en verde con el bucle quitado.

- [ ] **Paso 2.** Correr `pnpm --filter api exec jest --maxWorkers=2 uisp-user-attribution uisp-staged-user-refs uisp-process-user-refs`. Se espera FAIL.
- [ ] **Paso 3.** Implementar.
  - Tipo en `ports/migration-import.ports.ts`, que también usa la tarea 4:

    ```ts
    /** Evento histórico importado (spec ola B §3.1): SQL directo, sin notificar. */
    export interface ImportedTicketEvent {
      type: 'STATUS_CHANGED' | 'CLOSED' | 'ASSIGNED' | 'REASSIGNED';
      occurredAt: string;
      /** Por la equivalencia `USUARIO`; `null`: automático, del cliente o sin equivalencia. */
      actorUserId: string | null;
      payload: Record<string, unknown>;
    }
    ```

    `ImportedTicketComment` suma `authorKind?: 'STAFF' | 'CUSTOMER'`, con el comentario de doc «`CUSTOMER`: escrito por el cliente (D-B1), sin usuario».

  - `TicketAttribution` suma `history: ImportedTicketEvent[]`.
  - `ticketAttribution` arma el historial desde `ticketHistoryEntries(raw)`.
    - `STATUS` da `payload: { from, to }`.
    - `ASSIGNED` da `{ assignedUserId: lookup(assignee) }`.
    - `REASSIGNED` da `{ previousAssignedUserId: lookup(previousAssignee), assignedUserId: lookup(assignee) }`.
    - En los tres, `actorUserId: lookup(userId)`.
    - Los comentarios ya traen `authorKind`; `authorUserId` queda en `null` si es `CUSTOMER`.
  - `referencedUserNumbers` suma `userId`, `assignee` y `previousAssignee` de cada entrada del historial.
  - `stagedUispUserRefs` suma `add((entry['assignment'] as Raw)?.['assignedUserId'])` en el bucle de `activity`.
  - En `uisp-process-user-refs.ts`, borrar el bucle de `assignment` (l.29-36); queda `refs: (item) => stagedUispUserRefs('TICKET', { raw: item })`.

- [ ] **Paso 4.** Correr la misma prueba. Se espera PASS.

### Tarea 4: Puerto y adaptador de Soporte (TDD)

**Archivos:**

- `ports/migration-import.ports.ts`;
- `assurance/migration-adapters/assurance-migration-import.adapter.ts` y su spec;
- `imported-comment-matching.ts` y su spec.

- [ ] **Paso 1.** Tipos del puerto.
  - `ImportedTicketInput` suma `history?: ImportedTicketEvent[]`.
  - `ImportedTicketAuthors` suma `history: ImportedTicketEvent[]`, y en `comments[]` suma `authorKind: 'STAFF' | 'CUSTOMER'`.
  - `ImportedTicketAuthorsResult` suma `events: number`.
  - Actualizar los docs de `refreshImportedAuthors` («reconstruye los eventos importados del ticket») y de `revertBatch`.
- [ ] **Paso 2.** Pruebas que fallan en el spec del adaptador, con el mismo estilo de `manager.query` simulado del archivo:
  - **`createImportedTicket` con `history` de 3 eventos.** Tres `INSERT INTO ticket_timeline_events (ticket_id, tenant_id, event_type, payload, actor_user_id, occurred_at, import_batch_id)`. Los parámetros son `event_type` como `$3::ticket_timeline_event_type`, `payload` como JSON, el actor (o `null`), `occurredAt` y `ctx.batchId`.
  - **Comentario `CUSTOMER`.** Se inserta con `author_kind = 'CUSTOMER'` y `author_user_id = null`, sin caer en `ctx.actorId`. El `STAFF` sin autor sigue cayendo en `ctx.actorId`.
  - **`refreshImportedAuthors` con `history`.**
    - Ejecuta `DELETE FROM ticket_timeline_events WHERE ticket_id = $1 AND tenant_id = $2 AND import_batch_id = $3` y reinserta. `result.events` es el número insertado.
    - Lo hace también si el ticket no tiene asignado, creador ni comentarios que cambiar.
    - No toca eventos sin `import_batch_id`, porque el `WHERE` lo garantiza.
  - **`refreshImportedAuthors` con comentario esperado `CUSTOMER`.**
    - Si el almacenado está a nombre de un importador: `UPDATE ticket_comments SET author_kind = 'CUSTOMER', author_user_id = NULL`. Suma a `comments` y deja el cambio en `changes` con `from: <importador>` y `to: null`.
    - Si ya es `CUSTOMER`: no hace nada ni lo cuenta como respetado.
    - Si está a nombre de otra persona: lo cuenta como respetado.
  - **`revertBatch`.** Antes de borrar comentarios y tickets, ejecuta `DELETE FROM ticket_timeline_events WHERE tenant_id = $1 AND import_batch_id = $2`.
  - **`revertBlockers`.** La subconsulta de eventos incluye `AND e.import_batch_id IS NULL`.
- [ ] **Paso 3.** Correr `pnpm --filter api exec jest --maxWorkers=2 assurance-migration-import imported-comment-matching`. Se espera FAIL.
- [ ] **Paso 4.** Implementar.
  - Un helper privado `insertImportedEvents(manager, tenantId, batchId, ticketId, events)`, que usan `createImportedTicket` y `refreshImportedAuthors`. La rama `CUSTOMER` va en el INSERT de comentarios.
  - En refresh:
    - Quitar el `continue` temprano que hoy salta tickets sin autor en sus comentarios.
    - El emparejamiento ignora `CUSTOMER` al calcular `target`. Para un esperado `CUSTOMER`, el `target` es `null` y el cambio aplica la regla del Paso 2.
    - `StoredImportedComment.authorUserId` pasa a `string | null`, y el SELECT trae `author_kind`.
  - En el SQL nuevo, `tenant_id` siempre va en el `WHERE`.
- [ ] **Paso 5.** Correr la misma prueba. Se espera PASS.

### Tarea 5: Promoción

**Archivos:** `migration-promotion.service.ts`, `migration-promotion.attribution.spec.ts`.

- [ ] **Paso 1.** Pruebas que fallan en `migration-promotion.attribution.spec.ts`:
  - La creación pasa `history` y el `authorKind` de cada comentario al puerto.
  - `refreshAuthors` incluye un ticket que solo tiene historial o comentarios `CUSTOMER`. Hoy lo salta la condición «todo null» de la l.666-672.
  - La auditoría de la acción registra `eventos: support.events` en `newValue`, mientras el valor devuelto conserva su forma actual.
- [ ] **Paso 2.** Correr `pnpm --filter api exec jest --maxWorkers=2 migration-promotion.attribution`. Se espera FAIL.
- [ ] **Paso 3.** Implementar.
  - `history: attribution.history` en `createImportedTicket` (l.~1056).
  - En `refreshAuthors`:
    - `history: attribution.history`;
    - `authorKind` en `comments.map`;
    - la condición de salto exige además `attribution.history.length === 0` y que ningún comentario sea `CUSTOMER`;
    - `newValue: { action: 'ACTUALIZAR_AUTORES', ...result, eventos: support.events }`.
  - No cambiar `MigrationAuthorsRefreshResult`, que es archivo de la ola F.
- [ ] **Paso 4.** Correr la misma prueba y además `pnpm --filter api exec jest --maxWorkers=2 migration-promotion migration-revert`. Se espera PASS.

### Tarea 6: Portal y OpenAPI

**Archivos:** los de `apps/portal` del mapa y `ticket-attachments.openapi.ts`. Skill: `frontend-dev-guidelines` y `system-vocabulary-review`.

- [ ] **Paso 1.** En `api-client.ts`, `AssuranceTicketComment` pasa a `authorUserId: string | null` y suma `authorKind: 'STAFF' | 'CUSTOMER'`. En el OpenAPI, quitar `authorUserId` de `required` si hace falta, declararlo `nullable: true` y sumar `authorKind` con `enum: ['STAFF', 'CUSTOMER']`.
- [ ] **Paso 2.** En `assurance-labels.ts`:
  - Agregar `ASSURANCE_CUSTOMER_AUTHOR_LABEL = 'Cliente'`.
  - Agregar `getAssuranceCommentAuthorName(comment, usersById)`, que devuelve «Cliente» si `authorKind === 'CUSTOMER'`; si no, `getAssuranceAuthorDisplayName(comment.authorUserId ? usersById.get(comment.authorUserId) : undefined)`.
  - En `STATUS_CHANGED`, sin `from` se muestra solo la etiqueta de `to`. Con `from` sigue `A → B`.
  - Pruebas en el spec de etiquetas existente: «Cliente», el autor normal y `STATUS_CHANGED` sin origen.
- [ ] **Paso 3.** En `AssuranceTicketDetail.tsx`, l.658 y l.1470, usar `getAssuranceCommentAuthorName`. El tono de autor usa la clave `comment.authorKind === 'CUSTOMER' ? 'customer' : (comment.authorUserId ?? '')`.
- [ ] **Paso 4.** Correr `pnpm --filter portal exec jest --maxWorkers=2 assurance-labels` (o el nombre real del spec) y `pnpm --filter portal typecheck`. Se espera PASS.

### Tarea 7: Integración contra Postgres

**Archivo:** `migration-promotion.postgres.integration.spec.ts`.

- [ ] **Paso 1.** Verificar la infraestructura con `docker ps --format '{{.Names}}' | grep -i postgres`. Si no está arriba, registrarlo y saltar a la tarea 8, reportándolo como no verificado.
- [ ] **Paso 2.** Agregar un caso que:
  - Promueve un lote con un ticket de dos reasignaciones y un cierre, más un comentario sin `userId`, reutilizando los helpers del archivo para armar lote, equivalencias y ZIP.
  - Comprueba exactamente tres filas en `ticket_timeline_events` con `import_batch_id` del lote: tipos `ASSIGNED`, `REASSIGNED` y `CLOSED`, su `occurred_at` y su `actor_user_id`. El comentario queda con `author_kind = 'CUSTOMER'` y `author_user_id IS NULL`.
  - Agrega la equivalencia faltante y ejecuta `refreshAuthors`. Siguen tres eventos, ahora con el actor y el asignado resueltos.
  - Revierte el lote con el servicio de reversión: cero eventos y cero tickets del lote.
  - Variante: un evento sin `import_batch_id` insertado a mano sobre un ticket del lote bloquea la reversión con `TICKET_POSTERIOR`.
- [ ] **Paso 3.** Correr `IWANA_IT_WORKERS=1 pnpm --filter api test:integration -- migration-promotion.postgres`. Se espera PASS.

### Tarea 8: Gates, revisión, commit y HLD

- [ ] Typecheck y lint de `api`, `portal` y `@iwana/database`, en serie.
- [ ] Unitarias afectadas, en serie, con `--maxWorkers=2`, y conteo real con `iwana-test-evidence`.
- [ ] Revisores: `boundary-reviewer`, `contract-drift-reviewer` y `test-change-reviewer` si cambió alguna expectativa existente.
- [ ] HLD as-built (`docs/hlds/HLD-TRANSVERSAL-IMPORTACION-UISP-v1.0.md`): historial del ticket, columna `import_batch_id`, `author_kind`, reversión y bloqueos.
- [ ] Commit en la rama con `iwana-checkpoint-commit`, sin push.
