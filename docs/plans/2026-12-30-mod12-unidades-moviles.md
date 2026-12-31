# Unidades móviles Implementation Plan

> **For agentic workers:** implement this plan with `executing-plans`. Steps use checkbox (`- [x]`) syntax for tracking.

**Estado:** Aprobado por el dueño el 2026-12-30, junto con [ADR-123](../adrs/ADR-123-Unidades-Moviles-Responsable-Integrantes-y-Confirmaciones.md).

**Goal:** entregar material a una cuadrilla con responsable y auxiliares, que todos confirmen, y saber quién respondía en cualquier fecha.

**Architecture:** la unidad es la bodega móvil que ya existe, con integrantes propios de MOD12. El registro de movimientos crea las confirmaciones en la misma transacción que la entrega. Relevo, apoyo y baja escriben vigencias que no se corrigen después.

**Tech Stack:** NestJS, TypeORM, PostgreSQL por schema, Zod en `@iwana/shared`, Next.js y `@iwana/ui`. Sin dependencias nuevas.

**Fuentes:** [definición v1.0](../specs/2026-12-30-mod12-unidades-moviles-design.md) (R1–R17) y [maqueta aprobada](../prototipo/prototipo_unidades_moviles.html), que manda en pantallas y textos.

---

## 1. Datos

Una migración tenant, con el siguiente número libre al empezar (hoy 255; otra sesión puede tomarlo).

| Tabla                             | Columnas propias, además de `id` y `tenant_id`                                                                                                                                                                                                                                                                   |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mobile_unit_members`             | `location_id`, `user_id`, `role` (`LEAD`, `ASSISTANT`), `started_at`, `ended_at`, `opened_by_user_id`, `closed_by_user_id`, `handover_id`                                                                                                                                                                        |
| `mobile_unit_absences`            | `user_id`, `kind` (`SUPPORT`, `AWAY`), `home_location_id`, `host_location_id`, `started_at`, `expected_return_on`, `start_contents` y `end_contents` (`jsonb`: producto, lote, cantidad, serial y condición), `end_requested_at`, `ended_at`, `end_reason`, `voided_at`, `void_reason`, y quién hizo cada acción |
| `mobile_unit_handovers`           | `location_id`, `status` (`OPEN`, `CLOSED`, `CANCELLED`), `next_lead_user_id`, `opened_by_user_id`, `opened_at`, `closed_at`, `closed_by_user_id`, `cancelled_at`, `cancelled_by_user_id`, `cancel_reason`                                                                                                        |
| `mobile_unit_handover_lines`      | `handover_id`, `line_kind` (`MEMBER_OUT`, `MEMBER_IN`, `ASSET`, `STOCK`), `user_id`, `serialized_asset_id`, `item_id`, `lot_id`, `condition`, `expected_quantity`, `counted_quantity`                                                                                                                            |
| `mobile_unit_confirmations`       | Estado actual: `location_id`, `user_id`, `subject` (`DELIVERY`, `HANDOVER`, `SUPPORT_START`, `SUPPORT_END`), `movement_id`, `handover_id`, `absence_id`, `status` (`PENDING`, `ON_RETURN`, `CONFIRMED`, `DIFFERENCE`, `CLOSED_WITHOUT`, `LEFT_UNCONFIRMED`, `VOIDED`), `decided_at`, `created_at`                |
| `mobile_unit_confirmation_events` | Solo inserción: `confirmation_id`, `actor_user_id`, `action`, `note`, `note_erased_at`, `session_jti`, `occurred_at`                                                                                                                                                                                             |
| `stock_locations` (columna)       | `vehicle_asset_id`                                                                                                                                                                                                                                                                                               |
| `inventory_write_offs` (cols)     | `occurred_on`, `occurred_time`, `handover_id`, `responders` (`jsonb`: equipos posibles, elección y quién la hizo)                                                                                                                                                                                                |

Restricciones que no se dejan al código:

```sql
CREATE UNIQUE INDEX uq_mobile_unit_members_open_person
  ON mobile_unit_members (tenant_id, user_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX uq_mobile_unit_members_open_lead
  ON mobile_unit_members (tenant_id, location_id) WHERE ended_at IS NULL AND role = 'LEAD';
CREATE UNIQUE INDEX uq_mobile_unit_absences_open_person
  ON mobile_unit_absences (tenant_id, user_id) WHERE ended_at IS NULL AND voided_at IS NULL;
CREATE UNIQUE INDEX uq_mobile_unit_handovers_open
  ON mobile_unit_handovers (tenant_id, location_id) WHERE status = 'OPEN';
CREATE UNIQUE INDEX uq_mobile_unit_confirmations_delivery
  ON mobile_unit_confirmations (tenant_id, movement_id, user_id) WHERE movement_id IS NOT NULL;
-- Una confirmación apunta a un solo hecho.
CHECK (num_nonnulls(movement_id, handover_id, absence_id) = 1)
-- Una entrega nunca se cierra sin su confirmación (R4).
CHECK (NOT (subject = 'DELIVERY' AND status = 'CLOSED_WITHOUT'))
-- En eventos: cerrar sin confirmación, anular, resolver y reportar llevan nota.
CHECK (action NOT IN ('CLOSE_WITHOUT', 'VOID', 'RESOLVE', 'DIFFERENCE')
       OR COALESCE(length(btrim(note)) > 0, false) OR note_erased_at IS NOT NULL)
```

- **Triggers**, con el patrón de la 075: ningún `UPDATE` ni `DELETE` en los eventos, salvo vaciar `note` y fechar `note_erased_at` una sola vez, que es lo que usa la supresión de datos; en integrantes solo se admite cerrar una vigencia abierta; en la baja, `responders`, fecha, hora, solicitante y relevo de origen no cambian después de crearla.
- **Carga inicial:** cada bodega `MOBILE_TECHNICIAN` activa recibe a su responsable como `LEAD`, con `started_at` de la migración. No se inventa desde cuándo respondía. Con una `MOBILE_CREW` activa, la migración se detiene y la nombra por su código.
- **`down()`:** borra tablas y columnas. Se niega si hay confirmaciones o vigencias posteriores a la carga, salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`, como en la 253.
- **Claves:** `inventory.own_unit.confirm` (plantillas de Técnico, Contratista y Administrador) e `inventory.mobile_units.manage` (Administrador y Compras y almacén), con el patrón de la 231. Los perfiles propios no reciben nada solos: el de «Compras y almacén» que usa hoy el entorno estable necesita que un Administrador le añada la segunda.

## 2. Contratos

En `packages/shared/src/contracts/inventory/mobile-units.ts`, con esquema Zod por entrada. El servidor pone las fechas de inicio y de cierre: ningún cuerpo las acepta.

| Ruta (`/inventory`)                                      | Clave          | Hace                                                                                                                      |
| -------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `GET mobile-units`, `GET mobile-units/:id`               | `stock.read`   | Unidad, responsable, contenido e indicadores. Integrantes, ausencias, entregas e historial solo viajan con `units.manage` |
| `GET mobile-units/people`                                | `units.manage` | Personas elegibles y el motivo de las que no                                                                              |
| `GET mobile-units/:id/responders`                        | `stock.manage` | Quiénes respondían en una fecha, antes de pedir la baja. Las personas solo viajan con `units.manage` o `stock.adjust`     |
| `POST mobile-units`                                      | `units.manage` | Crea la unidad con responsable, auxiliares y vehículo                                                                     |
| `POST mobile-units/:id/handovers`                        | `units.manage` | Abre el relevo con integrantes nuevos y conteo completo; sin contenido, lo cierra ya                                      |
| `POST mobile-units/:id/handovers/:handoverId/cancel`     | `units.manage` | Descarta un relevo abierto para volver a contar; exige motivo y conserva lo confirmado                                    |
| `POST mobile-units/:id/supports`, `POST …/:id/absences`  | `units.manage` | Abre un apoyo o marca «Fuera temporalmente»                                                                               |
| `PATCH mobile-units/absences/:absenceId`                 | `units.manage` | Cambia el regreso previsto                                                                                                |
| `POST mobile-units/absences/:absenceId/end`              | `units.manage` | Pide el cierre; con `reason`, cierra sin la confirmación que falte                                                        |
| `POST mobile-units/absences/:absenceId/void`             | `units.manage` | Anula un apoyo que quien apoya aún no confirma; exige motivo                                                              |
| `POST mobile-units/confirmations/:id/resolve`            | `units.manage` | Resuelve una diferencia; la persona vuelve a confirmar                                                                    |
| `POST mobile-units/confirmations/:id/close-without`      | `units.manage` | Cierra una confirmación de relevo con motivo (R7)                                                                         |
| `GET my-unit`                                            | `own_unit`     | Lo mío: unidad, contenido, equipo y pendientes. Quien ya salió ve solo sus propias confirmaciones                         |
| `POST my-unit/confirmations/:id/confirm`, `…/difference` | `own_unit`     | Confirma o reporta; `difference` exige nota. En apoyos y relevos envía la versión de la lista vista; si cambió, 409       |

`units.manage` es `inventory.mobile_units.manage`. Se añaden, con esa misma clave, `PATCH mobile-units/:id` (nombre y vehículo, que debe ser un equipo con serial ubicado en la unidad) y `POST mobile-units/:id/close` (solo con la unidad vacía y sin apoyos abiertos). Al crear una unidad con vehículo, este entra por un traslado y todos lo confirman (R11).

Cambios a contratos vigentes: `PATCH /inventory/locations/:id` responde 409 si trae otro `responsibleRefId` u otro estado en una bodega móvil; `POST /inventory/locations` ya no crea bodegas móviles; las bajas de una unidad exigen `occurredOn` y aceptan `occurredTime` y `side`; las tres entran en `isSameRequest`. `POST /inventory/returns` responde 400 si el destino es una unidad.

## 3. Reglas que el código debe cumplir

- **Orden de bloqueo:** en `movement-locks.util.ts`, las unidades de `locationIds` con `FOR UPDATE`, por `id`, antes que saldos y costos. Relevos y apoyos: unidades por `id` y después un bloqueo por persona. Toda vigencia usa `clock_timestamp()` ya con el bloqueo, y el mismo instante para cerrar una y abrir la siguiente.
- **Entrega:** `StockLedgerService.recordMovementWithManager` llama, solo cuando el movimiento es nuevo (`created: true`) y para los orígenes `TRANSFER`, `PURCHASE_RECEIPT` y `COUNTER_PURCHASE`:

  ```typescript
  openDeliveryWithManager(
    manager: EntityManager,
    input: { tenantId: string; movementId: string; locationIds: readonly string[] },
  ): Promise<void>;
  ```

  Crea una fila por integrante y por quien apoya. Quien está fuera queda `ON_RETURN` y pasa a `PENDING` al volver.

- **Todo origen que suma en una unidad está clasificado** en un `Record<StockMovementOrigin, 'CONFIRM' | 'SHOW' | 'IF_TEAM_CHANGED' | 'REJECT'>`; uno nuevo sin clasificar no compila. `SHOW` aparece como «sin entrega confirmada». La recepción y la compra de mostrador asignan al equipo el responsable de la unidad, que hoy queda nulo.
- **Con un relevo abierto** no se entrega, no se devuelve ni se da de baja nada de esa unidad: 409. El consumo de órdenes sigue.
- **Relevo:** el conteo debe cubrir todo el contenido. El servidor calcula lo esperado; si difiere de lo que vio la pantalla, 409. Al cerrar cambia vigencias, `responsible_ref_id` y el responsable de cada equipo serializado de la unidad, y crea una solicitud de baja por cada faltante, con los integrantes anteriores y con quien abrió el relevo como solicitante. El faltante descuenta los movimientos entre el conteo y el cierre.
- **Baja de una unidad:** `responders` se calcula en el servidor con las vigencias de `occurredOn` y `occurredTime`. Rechaza una fecha futura (400) y una en la que el Kardex no ubica lo perdido en la unidad (400). Un apoyo anulado aparece como «anulado», con su motivo. Sin registro para esa fecha, se guarda una lista vacía y se muestra «Sin registro de integrantes para esa fecha».
- **Reverso:** en `stock-ledger.service.ts:1869`, vale el responsable actual o quien era `LEAD` de esa bodega en `original.createdAt`, o `original.actorUserId` si el consumo es anterior a la primera vigencia de la bodega. El equipo vuelve al responsable actual.

## 4. Seguridad

Dictamen de `sec-eng` sobre ADR-123, 2026-12-30: **GO condicionado**, sin hallazgos críticos. Cada condición tiene su prueba:

| Condición                                                | Bloque | Prueba que la cierra                                                                                                                  |
| -------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| B-1 Datos de integrantes a la vista de cualquier técnico | B1, B3 | HTTP con las plantillas reales de Técnico, NOC, Soporte y Auditor: sin integrantes, historial ni `responders`                         |
| B-2 Evidencia que se puede reescribir                    | B1     | SQL directo: cada `UPDATE` o `DELETE` falla, salvo la supresión de una nota; diferencia, resolución y confirmación dejan tres eventos |
| B-3 No consta qué se confirmó en un apoyo                | B3     | Contenido cambiado entre lectura y confirmación → 409; la lista guardada no varía                                                     |
| B-4 Juez y parte                                         | B3     | Un 403 por cada caso de D11; un Administrador ajeno sí puede                                                                          |
| B-5 Fecha del hecho manipulable                          | B3     | Antes de la entrega → 400; día con relevo guarda ambos equipos; misma clave con otra fecha → 409                                      |
| B-6 Material que entra sin confirmación                  | B2     | Una prueba por cada origen que suma en una unidad                                                                                     |
| B-7 Carreras e interbloqueo                              | B2, B3 | Dos conexiones reales, sin `40P01`; consumo entre conteo y cierre, sin baja falsa                                                     |
| B-8 Bodegas como segunda vía                             | B1     | `PATCH` de estado o responsable → 409; vigencias intactas                                                                             |

Antes de G6: `@AuditOmitResponseFields` para notas y motivos, con textos centinela ausentes de `audit_logs`; `logWithin` en la misma transacción; la marca «Fuera temporalmente» rechaza cualquier texto; las demás notas llevan tope y el aviso de no escribir datos de salud ni de clientes; el puerto de personas conserva el nombre de un usuario borrado y nunca devuelve su correo; y un participante de supresión para las notas, que se niega mientras haya una baja, diferencia o relevo abierto. Las rutas nuevas declaran `@TenantAudience`.

Revisión del código construido, 2026-12-31 (`sec-eng`, GO condicionado; `boundary-reviewer`, sin bloqueantes). Se corrigen con su prueba, antes de G6:

| Hallazgo                                                              | Regla                                                                       |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| M-1 Marcar fuera a quien sale cerraba el relevo sin su confirmación   | Quien sale o entra en un relevo abierto no queda fuera ni va a apoyar: 409  |
| M-2 Dos relevos seguidos pedían dos bajas del mismo faltante          | Se descuenta lo que ya está en bajas sin resolver por pérdida o robo        |
| M-3 Un equipo en tránsito se daba de baja sin responsables            | Si salió de una unidad, exige fecha, guarda sus responsables y aplica D11   |
| M-4 Un ajuste o conteo reemplazaba a la baja (existía de antes)       | Decisión del dueño, 2026-12-31: ampliación de D11                           |
| N-1 y N-2 Consumo interno, traslado o devolución sacaban un faltante  | Decisión del dueño, 2026-12-31: ampliación de D11                           |
| Reverso rechazado tras un relevo si el equipo volvió a la unidad (D5) | El responsable no se compara mientras el equipo siga en la unidad de origen |

Aceptado sin cambio: la auditoría guarda identificadores de integrantes, no nombres; quien despachó puede resolver la diferencia de su entrega, porque la persona vuelve a confirmar; e Inventario usa el error de supresión de Privacidad, como CRM. Deuda: la base de datos no protege contra `DELETE` o `TRUNCATE` las líneas del relevo ni las bajas.

## 5. Olas y despacho

| Ola | Bloque                                                            | Agente (modelo, esfuerzo)             | Obligatorias                                                                                                | De apoyo (condición)                          |
| --- | ----------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 1   | **B1** Datos, contratos, puerto, clave, crear y leer unidades     | `sr-backend` (Opus, high)             | `iwana-tenant-migration`, `postgresql`, `nestjs-expert`, `auth-implementation-patterns`, `testing-patterns` | `openapi-spec-generation` (rutas)             |
| 2   | **B2** Confirmaciones de entrega, «Mi unidad» y reverso           | `sr-backend` (Opus, high)             | `nestjs-expert`, `backend-security-coder`, `iwana-matriz-motivos`                                           | `systematic-debugging` (rojo sin causa clara) |
| 3   | **B3** Relevo, apoyo, ausencia y baja con integrantes             | `sr-backend` (Opus, high)             | `nestjs-expert`, `testing-patterns`, `openapi-spec-generation`                                              | `postgresql` (consulta de vigencias)          |
| 3   | **F1** Lista, detalle, crear y entregar                           | `fe-platform` (Sonnet, high)          | `frontend-dev-guidelines`, `iwana-identity-ui-review`, `system-vocabulary-review`                           | `core-components` (falta una primitive)       |
| 4   | **F2** Relevo, apoyo, «Mi unidad» y baja                          | `fe-platform` (Sonnet, high)          | `frontend-dev-guidelines`, `frontend-security-coder`, `system-vocabulary-review`                            | `wcag-audit-patterns` (flujo del celular)     |
| 5   | **Q1** E2E contra API real, regresión y accesibilidad             | `sr-qa` (Sonnet, high)                | `e2e-testing-patterns`, `iwana-test-evidence`                                                               | `wcag-audit-patterns`                         |
| 5   | **R1** `sec-eng`, `boundary-reviewer` y `contract-drift-reviewer` | Opus high; Sonnet high para contratos | `security-auditor` (`sec-eng`)                                                                              | —                                             |
| 5   | **G1** Gates y cierre documental                                  | `gate-verifier`, `docs-governance`    | `iwana-test-evidence`                                                                                       | —                                             |

Dependencias: B1 → B2 → B3. F1 empieza con los contratos de B2 publicados y corre junto a B3, sin tocar los mismos archivos. F2 necesita B3. Las tareas pesadas van en serie: el equipo se satura.

## 6. Tareas

### B1 · Datos y unidades

**Archivos:** migración y su `*.integration.spec.ts`, `runner.ts`, seis entidades nuevas en `packages/database/src/entities/`, `packages/shared/src/contracts/inventory/mobile-units.ts`, `access-permission-key.enum.ts` y catálogo, `apps/api/src/modules/inventory/ports/unit-people.port.ts`, `apps/api/src/modules/users/ports/unit-people.{adapter,module}.ts`, `apps/api/src/modules/inventory/services/mobile-unit.service.ts`, `mobile-units.controller.ts`, `stock-location.service.ts`, `stock-issue.service.ts`.

- [x] Línea base con `iwana-test-evidence` en `@iwana/db`, `@iwana/shared` y `@iwana/api` (se usó el CI de `3c1d3e2e`).
- [x] Migración en rojo y verde: `up → down → up`, dos responsables abiertos, persona en dos unidades, `MOBILE_CREW` activa.
- [x] Puerto con el patrón de `AssuranceAssigneeNamesModule`:

  ```typescript
  export interface UnitPerson {
    id: string;
    displayName: string;
    category: UserRole;
    active: boolean;
  }
  export abstract class UnitPeoplePort {
    abstract findByIds(
      m: EntityManager,
      tenantId: string,
      ids: readonly string[],
    ): Promise<ReadonlyMap<string, UnitPerson>>;
    abstract listFieldPeople(m: EntityManager, tenantId: string): Promise<UnitPerson[]>;
  }
  ```

- [x] Condiciones B-1 (lectura de unidades), B-2 y B-8, con sus pruebas en rojo primero.
- [x] Crear: contratista con auxiliares → 400; auxiliar que no es Técnico → 400; persona ya integrada → 409 con el nombre de su unidad.
- [x] Bodegas deja de crear y reasignar bodegas móviles; `CREW_CUSTODY` y `MOBILE_CREW` rechazan altas y conservan su lectura.
- [x] Ajustar los fixtures que creaban bodegas móviles por `POST /inventory/locations` (`git grep -l MOBILE_TECHNICIAN -- e2e apps`), sin relajar lo que prueban.

### B2 · Confirmaciones, «Mi unidad» y reverso

**Archivos:** `mobile-unit-confirmation.service.ts`, `my-unit.controller.ts`, `stock-ledger.service.ts`, `inventory-execution-request.*.spec.ts`.

- [x] Una entrega a una unidad de tres crea tres pendientes; repetir la misma clave de idempotencia no crea más.
- [x] Condiciones B-6 y B-7. Mover el bloqueo antes que el resto y correr las pruebas de concurrencia que ya existen en Inventario.
- [x] Retiro en cliente, ajuste y conteo no crean ninguna; el reverso, solo si cambió el equipo.
- [x] El consumo se confirma con una entrega pendiente (decisión del dueño).
- [x] Reverso tras cambiar de responsable: antes rechazado, ahora confirmado; con alguien que nunca fue responsable de esa bodega sigue en `REVERSAL_ORIGINAL_NOT_FOUND`. Actualizar la matriz de motivos.
- [x] «Mi unidad»: confirmación ajena, de otra unidad o de otro tenant → 404; sin unidad → 200 vacío.

### B3 · Relevo, apoyo, ausencia y baja

**Archivos:** `mobile-unit-handover.service.ts`, `mobile-unit-absence.service.ts`, `write-off.service.ts` y sus DTO.

- [x] Condiciones B-3, B-4, B-5 y el resto de B-1 y B-7.
- [x] Relevo: sin contar algo → 400; el equipo cambia solo al cerrar; quien está fuera no frena el cierre y confirma al volver; quien entra y no confirma no queda como integrante; quien sale y no confirma se cierra con motivo.
- [x] Una entrega que quien sale no confirmó queda `LEFT_UNCONFIRMED`.
- [x] Apoyo: responsable → 409; dos a la vez → 409; contratista como origen o destino → 400; confirman quien apoya y el responsable que recibe; anular tras confirmar → 409; la fecha vencida no cierra nada.
- [x] Baja: integrantes del 10, 15 y 29 de diciembre de la maqueta como casos; día con relevo y sin hora exige `side`; la copia no cambia tras otro relevo; ADR-060 intacto.
- [x] Concurrencia con dos conexiones: relevo contra entrega, contra baja y contra otro relevo; una gana y la otra recibe 409, sin interbloqueo.

### F1 y F2 · Portal

**Archivos:** `apps/portal/src/components/inventory/mobile-units/*`, `inventory-nav.ts` (pestaña «Unidades móviles» en Operación), `inventory-tab-params.ts`, `StockCustodySection.tsx` (enlaza a la unidad), `StockLocationFormDialog.tsx` (sin tipos móviles), `StockIssueComposer`, `WriteOffsPanel.tsx`, `portal-nav.ts` y `apps/portal/src/app/dashboard/my-unit/page.tsx`.

- [x] Reproducir la maqueta con primitives de `@iwana/ui` y la tarjeta única de indicadores; sin componentes visuales nuevos.
- [x] Mostrar los dos casos que la maqueta no dibuja: cerrar un relevo sin quien sigue, y quien entra y no confirma.
- [x] «Mi unidad» aparece con la clave propia, sin `inventory.stock.read`, y usa `useSessionUser` en sus lecturas.
- [x] El relevo que cambia al responsable avisa de reasignar sus órdenes abiertas.
- [x] Inventario obtiene los nombres del nuevo contrato y no consulta Usuarios en estas pantallas.

### Q1 · Verificación

- [x] Un E2E contra API real: crear, entregar a tres, confirmar en «Mi unidad», apoyo entre cuadrillas, relevo con un faltante y baja con los integrantes de la fecha.
- [x] El mismo recorrido del técnico con solo la clave propia; y un consumo de orden real desde una unidad con auxiliares.
- [x] Teclado, foco y contraste de «Mi unidad» y del relevo, en claro y oscuro.

## 7. Cierre

- [x] `pnpm lint`, `pnpm typecheck` y `pnpm build`, con `--concurrency=1`; pruebas sin bajar de la línea base y cobertura ≥ 80 %.
- [x] Actualizar PRD MOD12 (RF-INV-11a, 11b y 19, y estados de custodia), HLD MOD12 y un solo informe `INFORME-MOD12-UNIDADES-MOVILES-v1.0.md`.
- [x] Frases en `unreleased` y `pnpm release patch` al cerrar la fase (ADR-121). Commit, push y despliegue, solo cuando el dueño los pida (autorizados el 2026-12-31). Al desplegar, el Administrador añade la clave nueva al perfil propio «Compras y almacén».

**Fuera de esta fase:** quitar `users.read` del perfil Compras y almacén (exige revisar el resto de Inventario), vista por cliente, separación de la aprobación de compras y tope de mostrador.
