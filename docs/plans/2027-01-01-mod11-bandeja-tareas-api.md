# Plan — MOD11 · Bandeja de tareas, paso 2 (servidor y pantallas)

**Estado:** construido y verificado en local, sin commit (2027-01-01) · **Cierre:** [informe](../informes/INFORME-MOD11-BANDEJA-TAREAS-v1.0.md) · **Autor:** AI-EM-ARCH · **Spec:** [2027-01-01-mod11-bandeja-tareas-ux](../specs/2027-01-01-mod11-bandeja-tareas-ux.md) §3, §8 y CA-12 a CA-14 · **Paso 1:** [plan](2027-01-01-mod11-bandeja-tareas.md)

El usuario confirmó el paso 2 el 2027-01-01. Primero el servidor y después las pantallas, con el paso 1 ya en git.

## Contrato

Tipos y listas en `packages/shared/src/contracts/operations/tasks-list.ts`, como `execution-orders-list.ts`.

| #   | Cambio                                                                                                                                   | Regla                                                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | `queue` en el listado: `ACTIVE`, `MINE`, `OVERDUE`, `DUE_TODAY`, `BLOCKED`, `ALL`                                                        | Sin `queue`, la respuesta es idéntica a la de hoy (CA-13). `MINE` sale del token, nunca de la petición                                                                                |
| C2  | `queueCounts`, solo si llega `queue`                                                                                                     | Mismo predicado y mismo alcance que el listado; recogen los filtros sueltos y la búsqueda (CA-12)                                                                                     |
| C3  | Día de la empresa                                                                                                                        | `OVERDUE` y `DUE_TODAY` usan la zona del tenant, como la cola «Hoy» de órdenes                                                                                                        |
| C4  | `sortBy=dueAt`                                                                                                                           | Sin fecha siempre al final; desempate por `id`. Sin orden pedido, el actual                                                                                                           |
| C5  | Filtros `priority` y `due` (`OVERDUE`, `TODAY`, `NEXT_7_DAYS`, `NONE`)                                                                   | Con fecha, solo tareas activas                                                                                                                                                        |
| C6  | Búsqueda de texto sobre número, título y etiqueta del destinatario, sin distinguir mayúsculas ni tildes (pedido del usuario, 2027-01-01) | Dentro del alcance. La etiqueta puede ser el nombre de un cliente: S1 decide el transporte; propuesta, cuerpo de `POST /tasks/search` y nunca la URL                                  |
| C7  | Transiciones de estado en `@iwana/shared`                                                                                                | Una sola fuente para `tasks.service.ts` y el portal; los valores no cambian                                                                                                           |
| C8  | `responsibleLabel` en consultar, cambiar estado, reasignar y editar                                                                      | Misma resolución que el listado                                                                                                                                                       |
| C9  | Historial con `actorLabel` y nombres del responsable anterior y nuevo                                                                    | Una consulta de nombres por respuesta; sin nombre, `null`                                                                                                                             |
| C10 | Motivo al bloquear                                                                                                                       | `notes` se guarda en el evento de historial y se devuelve (CA-14). Opcional en el servidor mientras el portal actual no lo envíe                                                      |
| C11 | `GET /tasks/:id/links`: resumen de visita (estado y fecha de la cita), orden (número y estado) y número del caso                         | Exige poder leer la tarea. Los identificadores para enlazar y el número del caso, solo con el permiso de ese módulo. Visita por un puerto de lectura de WFM; caso por el de Assurance |

No hay migración: los índices de `045_create_tasks_module` cubren estado, responsable y vencimiento. `execution_orders.task_id` no tiene índice y C11 filtra por él: deuda en el informe §5.

## Condiciones de seguridad (S1)

Dictamen de `sec-eng`: C7, GO; el resto, GO con estas condiciones. Cada una se prueba y se revisa por su número en R1.

| #      | Regla verificable                                                                                                                                                                                                                                                     |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1-1   | `MINE` exige `responsible_type = 'USER'` y `responsible_ref_id` = `sub` del token, **sumado** al alcance, nunca en su lugar                                                                                                                                           |
| C2-1   | Los conteos salen de un clon de la consulta con tenant, alcance, filtros y búsqueda, y cada cola usa un único predicado compartido con el listado                                                                                                                     |
| C2-2   | Prueba por cola en los cuatro alcances (`ALL`, `ASSIGNED`, `OWN`, `ASSIGNED_OR_OWN`), con señuelos de otro tenant y fuera de alcance                                                                                                                                  |
| C3-1   | Zona leída por el puerto del tenant y validada como IANA. Si falta o es inválida, 503; nunca la zona del servidor                                                                                                                                                     |
| C4-1   | Lista blanca cerrada; un `sortBy` desconocido se ignora, como hoy. `dueAt` con `NULLS LAST` en ambos sentidos y desempate por `id`                                                                                                                                    |
| C5-1   | `queue`, `priority` y `due` como enumeraciones. Fechas calculadas en el servidor y siempre parametrizadas                                                                                                                                                             |
| C5-2   | Conteos en una sola consulta agregada. Se mantienen `clampPage` y el máximo de 100 por página                                                                                                                                                                         |
| C6-1   | `POST /tasks/search`, 200, mismo `@ReadScopePermissions` que `GET /tasks`. `GET /tasks` no declara ni usa `search`                                                                                                                                                    |
| C6-2   | Cuerpo `.strict()`: `search` más los parámetros del listado. `search` se recorta, mide de 2 a 100 caracteres y rechaza caracteres de control con 400 (un NUL daría 500)                                                                                               |
| C6-3   | `ILIKE :p ESCAPE '\'` parametrizado, con `escapeLikePattern` (`execution-order-queues.ts:73`). Prueba: `%`, `_` y `\` se buscan como literales                                                                                                                        |
| C6-4   | `@SkipAudit()` y `Cache-Control: no-store`. `TASK_ROUTES` en `audit.interceptor.operations-free-text.spec.ts:176` no cambia                                                                                                                                           |
| C6-5   | Cupo propio `tasks-search` de 60 por minuto, elegido por método y ruta exacta sin query. Prueba: agotar la búsqueda no da 429 en `/transition`                                                                                                                        |
| C6-6   | El término no aparece en respuesta, `meta`, errores ni logs. `SET LOCAL statement_timeout` en esa transacción                                                                                                                                                         |
| C6-7   | Una tarea cuyo titular no esté `AVAILABLE` en CRM coincide **solo por número**, nunca por título ni destinatario                                                                                                                                                      |
| C6-8   | Portal: el término no va en la URL de la página ni en `localStorage`/`sessionStorage` (excepción a CA-5)                                                                                                                                                              |
| C8-1   | Las etiquetas nuevas llevan solo nombre y apellido. Sin nombre, `null`; nunca el correo ni el UUID                                                                                                                                                                    |
| C8-2   | `responsibleLabel`, `actorLabel`, `previousResponsibleLabel` y `newResponsibleLabel` no llegan a `newValue`: a `AUDIT_ALWAYS_OMITTED_KEYS` o con `@AuditOmitResponseFields`. Añadir `responsibleLabel` a `fullTask()` del spec de auditoría                           |
| C9-1   | Los nombres se resuelven al leer y van fuera de `payload`; nunca se guardan en él                                                                                                                                                                                     |
| C9-2   | El acceso a la tarea se comprueba antes de leer historial o nombres, como hoy (`tasks.controller.ts`, `listTimeline`). Fuera de alcance, 403                                                                                                                          |
| C9-3   | Una sola consulta de nombres por respuesta. Cuenta eliminada: `null`                                                                                                                                                                                                  |
| C10-1  | Se guarda solo en el `payload` del evento `BLOCKED`, en la misma transacción. Con otro destino no se guarda. Vacío tras recortar equivale a ausente                                                                                                                   |
| C10-2  | Con destino `BLOCKED`, máximo 500 caracteres, con `safeTextField`                                                                                                                                                                                                     |
| C10-3  | Sale solo por `GET /tasks/:id/timeline`. No va en las respuestas de mutación, el listado, los logs ni los eventos de cola                                                                                                                                             |
| C10-4  | Prueba de auditoría: bloquear con un texto marcado y comprobar que no aparece en `newValue`                                                                                                                                                                           |
| C10-5  | Prueba en PostgreSQL: el borrado deja `payload = {}` y el motivo no vuelve por la API                                                                                                                                                                                 |
| C10-6  | De `BLOCKED` a `BLOCKED` no crea otro evento ni otro motivo                                                                                                                                                                                                           |
| C10-7  | Portal: la ayuda del campo pide no escribir datos del cliente                                                                                                                                                                                                         |
| C11-1  | `GET /tasks/:id/links` con los permisos de lectura de la tarea. Primero el acceso a la tarea; fuera de alcance, 403 sin consultar otros módulos                                                                                                                       |
| C11-2  | Resumen de visita u orden si el usuario es el **responsable** de la tarea, o si tiene `wfm.dispatch.read` (visita) o `operations.execution_orders.read` (orden). En otro caso, `HIDDEN`                                                                               |
| C11-3  | Se resuelve solo desde el módulo dueño: `visit_requests` con origen `TASKS` y `lower(trim(origin_ref))` = id, y `execution_orders.task_id` = id. La cita directa, por el `schedule_event_id` de esa orden. **Nunca** por `task.scheduleEventId` ni `task.workOrderId` |
| C11-4  | Visita: solo estado e inicio de la cita. Orden: solo número y estado. Sin dirección, municipio, sede, cliente, técnico, motivo, notas ni resultado                                                                                                                    |
| C11-5  | `scheduleEventId` solo con `wfm.schedule.read` y, además, `wfm.dispatch.read` o cita asignada al usuario. `visitRequestId` solo con `wfm.visit_requests.read` y `wfm.dispatch.read`                                                                                   |
| C11-6  | Id de la orden solo con `execution_orders.read`, o con `read_assigned` si es suya o está sin técnico ni cuadrilla y fuera de `CREATED`. Si no, número y estado con id `null`                                                                                          |
| C11-7  | Número e id del caso solo con `assurance.tickets.read`, o con `read_assigned` si el caso está asignado al usuario. Ajeno, inexistente o no UUID: el mismo `null`                                                                                                      |
| C11-8  | Permisos desde `@RequestPermissions()`; ausentes cuentan como ninguno. Sin `@SiteScopedPermissions`: un perfil de sede no abre ids, y una visita de otra sede da resumen sin id ni sede                                                                               |
| C11-9  | Reprogramada: solo la fecha vigente. Cita retirada o en pendientes: fecha `null`. Solicitud con borrado lógico: no existe                                                                                                                                             |
| C11-10 | Orden anulada: no sale ni cuenta. Vigente: la no terminal; si no hay, la más reciente. El total de órdenes solo con `execution_orders.read`                                                                                                                           |
| C11-11 | Estados distintos `FOUND`, `NONE`, `HIDDEN` y `UNAVAILABLE`. Si falla un puerto, su bloque queda `UNAVAILABLE`, nunca `NONE`                                                                                                                                          |
| C11-12 | Puertos de lectura con el `qr` del llamante, filtro explícito por `tenant_id`, UUID validado antes del SQL y módulo fino de WFM (sin ciclo)                                                                                                                           |

Detalle de C6-7:

- **Titular:** el destinatario `SUBSCRIBER` o `PROSPECT` (este como `EXPEDIENTE`), y el expediente de origen CRM.
- **Resolución:** por el puerto de CRM, con la regla de `without-protected-titulars.ts`. Nunca leyendo tablas de CRM.
- **Mismo predicado** en listado, total y conteos; nunca filtrado después de paginar.
- **Fallos:** si CRM falla, 503 sin resultados. Si hay un tope de referencias, 422 pidiendo precisar, nunca un recorte silencioso.
- **Prueba:** titular bloqueado como señuelo; su nombre da 0 en `total` y en todas las colas, y su número de tarea da 1.

Decisiones de AI-EM-ARCH sobre el dictamen:

- D4 se queda en lo aprobado: resumen para el responsable de la tarea y para quien ya tiene el permiso completo. Quien solo la creó recibe `HIDDEN` (C11-2).
- CA-13 se conserva: `dueAt` se publica en `meta.sortableFields` solo si la petición trae `queue`.
- El correo del responsable sin nombre deja de salir también en el listado (`null`, «Responsable asignado» en pantalla): excepción a CA-13 por privacidad, conforme a la spec §4.
- La orden propia (`read_assigned`) se muestra aunque la tarea sea de otra persona: ya la ve en su listado. Si no puede abrirla, `HIDDEN` (amplía C11-2).
- La búsqueda limita 3 s por sentencia, no por petición: con 20 000 tareas tarda 0,4 s. Se revisa si crece el volumen.
- C6-7 cubre el destinatario y el expediente de origen, según su detalle. Una tarea nacida de un caso, con el nombre escrito en el título, queda fuera: deuda en el informe §5.
- C6-8 y C10-7 son del portal y van con las pantallas. Consecuencia: el texto buscado no se conserva al recargar (excepción a CA-5).

Defectos previos que halló S1 y quedan fuera: nombres en la URL de las búsquedas de casos y expedientes; titulares bloqueados visibles en el listado de tareas; `link-schedule-event` y `link-work-order` aceptan cualquier identificador; repetir el estado en una tarea terminada reescribe sus fechas; el cupo de peticiones mira la query; `POST /tasks` no valida `ticketId`.

## Bloques (en serie)

| Bloque                                                                                   | Subagente                                                 | Skills obligatorias                                                                      | De apoyo          |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------- |
| **S1** Revisión previa de C6, C8 a C11                                                   | `sec-eng`                                                 | `security-auditor`                                                                       | —                 |
| **A1** C1 a C5 y C7                                                                      | `sr-backend`                                              | `nestjs-expert`, `backend-security-coder`, `openapi-spec-generation`, `testing-patterns` | `postgresql`      |
| **A2** C6                                                                                | `sr-backend`                                              | las de A1                                                                                | —                 |
| **A3** C8 a C11                                                                          | `sr-backend`                                              | las de A1                                                                                | —                 |
| **R1** Revisión del diff                                                                 | `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` | `requesting-code-review`                                                                 | —                 |
| **G** Gates del servidor                                                                 | `gate-verifier`                                           | `iwana-test-evidence`                                                                    | —                 |
| **P1** Pantallas con el servidor: colas, búsqueda, «Ordenar», motivo, nombres y vínculos | `fe-platform`                                             | `frontend-dev-guidelines`, `frontend-security-coder`, `testing-patterns`                 | `core-components` |
| **Q2** E2E, medidas y accesibilidad en navegador                                         | `sr-qa`                                                   | `e2e-testing-patterns`, `wcag-audit-patterns`                                            | —                 |
| **R2** Revisión de las pantallas (C6-8, C10-7) y de los specs cambiados                  | `sec-eng`, `test-change-reviewer`                         | `requesting-code-review`                                                                 | —                 |

**Límites:** no tocar `execution-orders.*` ni `execution-order-*` (sesión de órdenes); `apps/portal`, solo los bloques P1 y Q2. Otra IA trabaja en la misma carpeta: sin stash, reset ni checkout; sin commit.

## Gates

- CA-12: una prueba de integración por cola contra PostgreSQL real (conteo = total), con tareas de otro tenant y fuera del alcance como señuelos, y un vencimiento a cada lado de la medianoche de la empresa.
- CA-13: sin parámetros nuevos, la misma respuesta.
- CA-14: el motivo vuelve en el historial, y el borrado de datos del titular lo elimina.
- Specs de `apps/api/src/modules/tasks`, lint, typecheck y OpenAPI en verde; conteos no inferiores a la línea base.
