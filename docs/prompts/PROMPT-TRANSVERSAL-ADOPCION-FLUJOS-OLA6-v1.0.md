# PROMPT — Adopción de flujos, ola 6: Reagendar visitas

**Versión:** 1.0 · **Fecha:** 2026-12-17 · **Emitido por:** AI-EM-ARCH · **Plan:** [`2026-12-16-adopcion-de-flujos.md`](../plans/2026-12-16-adopcion-de-flujos.md) · **Spec:** [`2026-12-17-reagendar-visitas-ux-spec.md`](../specs/2026-12-17-reagendar-visitas-ux-spec.md) (aprobada, D1-A, D2-A, D3-A y enmiendas de §9) · **Base:** `32b6816d`

Rige `AGENTS.md`. Cada agente lee antes las skills de su fila del dispatch del plan. Otras sesiones escriben a la vez en la misma carpeta.

## Reglas para todos

- Sin commit, push, stash, reset, clean, checkout ni ramas. Sin dependencias nuevas.
- **Otra migración, una restricción en la base, conversión de visitas en `RESCHEDULED` o algo fuera de la spec: `[BLOQUEO]` y se detiene ese punto.** Lo decide el dueño.
- **No tocar:** los 3 archivos de `apps/api/src/modules/crm` sin commitear, `TaskIntakeClient*` ni `docs/specs/2026-12-13-lenguaje-visual-diferidos-red-tareas.md`. `execution-orders-portal-search.provider.ts` y su prueba (otra sesión).
- Pruebas, typecheck, lint, build y E2E corren con `flock <cerrojo> <comando>` y `--maxWorkers=2`; solo los archivos afectados. Prettier antes. Los temporales van en `~/.cache/iwana-6/tmp` (`TMPDIR`), no en `/tmp`.
- Una expectativa existente solo cambia con motivo escrito.
- Retorno, de 25 líneas como máximo: archivos, comandos con conteo real, criterios cubiertos, lo omitido y lo no verificado.

## Contrato congelado

`POST /wfm/events/:id/reschedule`, permiso `wfm.dispatch.manage`. Los tipos y los códigos viven en `packages/shared/src/contracts/operations/reschedule-visit.ts` y los usan API y portal.

| Campo                                | Regla                                                                                                                                                                            |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scheduledStartAt`, `scheduledEndAt` | ISO con desfase; mínimo 15 min                                                                                                                                                   |
| `assignedUserId`                     | Opcional, UUID. Sin él no cambia el responsable. Debe cumplir las mismas reglas que al crear la visita                                                                           |
| `reason`                             | Recortado, de 1 a 120                                                                                                                                                            |
| `expectedUpdatedAt`                  | Obligatorio: el `updatedAt` que leyó el cliente. Se compara al milisegundo con la fila bloqueada. Sin columna de versión                                                         |
| `notes`                              | Sigue opcional; el portal no lo envía                                                                                                                                            |
| Respuesta                            | La visita, con la proyección actual y su nuevo `updatedAt`                                                                                                                       |
| Repetición                           | Si la visita ya tiene ese horario y responsable, y su último registro es de la misma persona con los mismos datos y motivo, responde igual que la primera vez, sin otro registro |

Rechazos: cuerpo `{ code, message, details? }`, sin datos del cliente.

| `code`                                                                                                 | HTTP | `details`                                                                          |
| ------------------------------------------------------------------------------------------------------ | ---- | ---------------------------------------------------------------------------------- |
| `SCHEDULE_EVENT_CONFLICT`                                                                              | 409  | `{ scheduledStartAt, scheduledEndAt }` de la otra visita                           |
| `SCHEDULE_EVENT_CHANGED`                                                                               | 409  | `{ scheduledStartAt, scheduledEndAt, assignedUserId, status, updatedAt }` vigentes |
| `SCHEDULE_EVENT_NOT_RESCHEDULABLE`                                                                     | 409  | `{ status }`: todo menos Borrador, Programada y la heredada Reagendada             |
| `SCHEDULE_START_IN_PAST`                                                                               | 400  | —                                                                                  |
| `INSTALLATION_OUTSIDE_WINDOW`                                                                          | 400  | `{ window: { startTime, endTime } \| null }`; `null` es día cerrado                |
| `SCHEDULE_ASSIGNEE_NOT_ELIGIBLE`                                                                       | 400  | — (añadido en la revisión de contrato)                                             |
| `TENANT_SETTINGS_UNAVAILABLE`                                                                          | 503  | —                                                                                  |
| `EXECUTION_ORDER_IN_EXECUTION`, `TERMINAL_EXECUTION_ORDER`, `EXECUTION_ORDER_ANNULLED` (ya existentes) | 409  | Llegan sin cambiar de código                                                       |

Orden de comprobación: existe → repetición → cambiada por otra persona → estado → pasado → persona elegible → ventana de instalación → choque → orden vinculada.

`GET /wfm/events/:id/reschedules`, con el permiso y el alcance de `GET /wfm/events/:id` (mismo 404 para una visita ajena). Lista de la más reciente a la más antigua: `{ id, changedAt, changedBy, fromStartAt, fromEndAt, toStartAt, toEndAt, reason, fromAssignedUserId, toAssignedUserId }`. Los dos últimos admiten `null`.

## Reglas de dominio

1. Reagendar conserva el estado; la heredada `RESCHEDULED` pasa a `SCHEDULED` (HLD-MOD09 §estados no conflictivos).
2. `RESCHEDULED` cuenta como activa en los seis sitios de N4. No se convierten datos.
3. Visita y orden cambian de horario y responsable en la misma transacción, o ninguna, por el puerto de MOD11. `wfm` no escribe tablas de `tasks`.
4. La fila de la visita se bloquea antes de comparar. Dos reagendamientos a la vez hacia el mismo responsable y hora no pueden guardarse los dos.
5. Se conservan: zona leída antes de la transacción, una sola conexión por operación y `schedule_reschedule_logs` cubierto por el borrado de datos personales.
6. Ni motivo ni notas van a logs, a la auditoría general ni a eventos.

## Ampliación aprobada por el dueño (2026-12-17)

1. **Migración.** `from_assigned_user_id` y `to_assigned_user_id` (UUID, opcionales, sin CHECK ni FK) en `schedule_reschedule_logs`, en el siguiente número tenant libre. Revisar si el manifiesto de datos personales debe declararlas.
2. **Sin dobles reservas por concurrencia.** Crear, editar, agendar una solicitud, reagendar y asignar desde la orden: dos cambios a la vez no dejan a una persona con dos visitas que se cruzan. Bloqueo por transacción con clave empresa + persona de destino, tomado antes de comprobar el choque. Prueba concurrente en PostgreSQL, en rojo primero, por cada camino.
3. **Visita y orden con el mismo técnico, en los dos sentidos.** Asignar desde la orden actualiza su visita activa en la misma transacción, con comprobación de choque, por un puerto público de `wfm`. El `PATCH` del evento lleva persona, sede y hora a la orden vinculada, o se rechaza.

**Orden único de bloqueos en todos los caminos:** persona de destino → visita → orden. Lo leído antes de bloquear se vuelve a leer después. Si un camino existente toma la orden primero (incluido el worker), se dice y se demuestra que no hay interbloqueo. Una sola conexión por petición.

**Paquetes:** (1) servidor completo, 6B; (2) diálogo y teclado, 6C1; (3) arrastre, 6C2.

## Bloques

| Bloque                | Encargo                                                                                                                                                                  | Depende de       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| **6A'** `ds-owner`    | Enmiendas E1 a E8 en el contrato visual                                                                                                                                  | —                |
| **6B1** `sr-backend`  | Contrato en `shared`; cinco de los seis sitios de N4 y el barrido; puerto de MOD11 con responsable; detalle del choque; DTO; lectura del historial                       | —                |
| **6B2** `sr-backend`  | `reschedule` en `schedule-events.service.ts`, y la ampliación, con pruebas de integración contra Postgres (concurrencia, orden vinculada, vencimiento y paso a En curso) | 6B1              |
| **6C1** `fe-platform` | Criterios C1 de la spec: diálogo, entradas, teclado, historial, verbo único                                                                                              | Contrato de 6B1  |
| **6D1** `sr-qa`       | E2E y trazabilidad de C1                                                                                                                                                 | 6B2 y 6C1        |
| **6C2 + 6D2**         | Arrastre (CA-RG-31 a 36) y su E2E, en otro paquete                                                                                                                       | Paquete de C1    |
| Revisión, por paquete | `sec-eng` (permisos, motivo libre, dos técnicos), `boundary-reviewer`, `contract-drift-reviewer`, `test-change-reviewer`, `ds-owner`, `gate-verifier`                    | Código terminado |
