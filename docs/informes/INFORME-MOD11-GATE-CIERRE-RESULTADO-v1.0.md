# INFORME — MOD11 · Gate de cierre por familia de resultado · v1.0

**Fecha:** 2026-10-23 · **Autor:** AI-EM-ARCH
**Decisión:** [ADR-099](../adrs/ADR-099-Requisitos-de-Cierre-de-OT-por-Familia-de-Resultado.md) (Aprobado por el CTO el 2026-10-23, E1 = (a), E2 = sí)
**Plan:** [2026-10-23-mod11-gate-cierre-por-resultado](../plans/2026-10-23-mod11-gate-cierre-por-resultado.md) · **Encargo:** [PROMPT-MOD11-GATE-CIERRE-RESULTADO-v1.0](../prompts/PROMPT-MOD11-GATE-CIERRE-RESULTADO-v1.0.md)
**Veredicto:** G0, G3, G5, G6 y G7 ✅. Encargo cerrado el 2026-10-25: `509237fb` en `origin/main`; CI 40195554094 y E2E Web Admin Smoke 40195554080 en verde sobre `70000111`. Los dos runs anteriores (40096899059 en rojo y 40104246528 cancelado) fallaron por causas de MOD13 y de una prueba intermitente; la integración de MOD11 pasó en ambos.

---

## 1. Defecto corregido

Desde `5de2f5eb` (2026-07-27), `close()` evaluaba todo el snapshot de la plantilla con cualquier resultado. Por eso una instalación v3 no podía cerrarse como `NOT_EXECUTED` sin registrar un CPE instalado, dos fotos y un acta firmada. Aparecieron además dos defectos relacionados:

- `REQUIRES_FOLLOW_UP` era incerrable en instalaciones, porque el requisito `PROVISIONING` no consultaba MOD13.
- El API no exigía la causa de ADR-077 regla 1.

El defecto se confirmó con una sonda sobre `close()` (2/2) antes de diseñar la corrección.

## 2. Qué cambió

| Pieza | Cambio |
| --- | --- |
| `closure-gate-evaluator.service.ts` | Nueva función pura `selectRequirementsForResult`. La familia ejecutada (`EXECUTED`, `EXECUTED_WITH_OBSERVATIONS`, `REQUIRES_FOLLOW_UP`) evalúa todo el snapshot; solo quita `PROVISIONING` si el ajuste de MOD13 está apagado. `NOT_EXECUTED` y `CANCELLED` no evalúan ningún requisito |
| `execution-orders.service.ts` · `close()` | Un `NOT_EXECUTED` sin `reasonCode` → 422 `CLOSE_NOT_EXECUTED_REASON_REQUIRED`, antes de abrir la transacción y el recibo. Un `NOT_EXECUTED` con consumos `INSTALLED_AT_CUSTOMER` vigentes (descontados los reversos confirmados) → 422 `CLOSE_NOT_EXECUTED_HAS_INSTALLED_EQUIPMENT`. `REQUIRES_FOLLOW_UP` consulta el puerto de MOD13 (E1). Se retira el filtro en línea `skipProvisioningRequirement`. `getCompletion()` no cambia |
| `dto/execution-orders.dto.ts` | Solo la descripción OpenAPI de `reasonCode`. La forma del DTO no cambia |
| Pruebas | Unitarias del evaluador (tabla de resultados) y del puerto de MOD13 (CA-06 y CA-07). Ajustes de `reasonCode` en specs existentes. Integración nueva contra Postgres real: `execution-orders.close-by-result.postgres.integration.spec.ts` (CA-02 a CA-05) |
| ADR-098 | Nota «Desarrollo posterior (2026-10-23)»: ADR-099 extiende D5 a `REQUIRES_FOLLOW_UP` |

**Desviación aceptada.** El asiento de transición del cierre guarda ahora `reason = reasonCode ?? summary ?? result`; antes guardaba `summary ?? result`. No estaba en el encargo. Se acepta porque la entidad `ExecutionOrderStatusTransition` define `reason` como «código o nota» y el código es el dato estructurado. Además, el campo deja de llevar texto libre cuando existe una causa.

## 3. Evidencia

| Gate | Evidencia | Fuente |
| --- | --- | --- |
| G3 | Primera ejecución de la integración en rojo, en el gate esperado. Integración en verde contra Postgres real: 1 suite, 4/4, sin omisiones. Unitarias enfocadas: 4 suites, 152 tests | sr-backend (B1) |
| G3 (re-verificación) | Tras B1-bis: 1 suite, 4/4 contra Postgres real con `E2E_TENANT_SLUG` (distinto de `tenant_iwana`) | sr-backend (B1-bis) y AI-EM-ARCH, corrida propia del 2026-10-23 |
| G5 | Ningún import nuevo de `wfm` ni de `network` en producción; el servicio consume `SERVICE_PROVISIONING_READ_PORT`. Contrato sin deriva frente al portal. Hubo un P3 (borrados de prueba sin `tenant_id`), corregido en B1-bis | boundary-reviewer + contract-drift-reviewer |
| G6 | Sin caché de turbo. Lint exit 0 (7 avisos ajenos), typecheck exit 0. Suite completa: 419 suites y 5.592 tests (4 suites y 15 tests omitidos). Las 60 líneas nuevas del servicio y las 13 del evaluador están cubiertas; la única rama sin cubrir (`execution-orders.service.ts:2275`) ya existía | gate-verifier |

Cobertura de `tasks`: sentencias 84,91 %, ramas 69,17 %, funciones 79,74 %, líneas 85,80 %. Por archivo:

- Servicio: 82,66 / 70,98 / 79,50 / 83,67.
- Evaluador: 90,90 / 78,66 / 100 / 91,04.
- DTO: 100 %.

El gate G6 mide funciones y ramas sobre el diff (criterio precisado en el plan el 2026-10-23).

## 4. Deuda declarada

| # | Deuda | Dueño |
| --- | --- | --- |
| D1 | Las ramas (69,17 %) y funciones (79,74 %) de `tasks` siguen bajo el 80 % en archivos que este encargo no tocó | MOD11 |
| D2 | El código de causa no se valida contra el catálogo de MOD09 | MOD09 → MOD11 (puerto) |
| D3 | La evidencia del intento (`requiresEvidence`) solo se exige en el portal, no en el servidor | MOD09 → MOD11 (puerto) |
| D4 | El portal envía el **id** de la causa en `reasonCode` y su **código** en `followUp.reasonCode`, y el asiento de transición guarda el id | MOD11 portal |

## 5. Efecto en otros módulos

- **MOD13:** la prueba V1-ci puede volver a probar la liberación de IP cerrando como `NOT_EXECUTED`, siempre con `reasonCode`. En `network/**` y `e2e/**` no se encontraron cierres sin causa: solo fixtures de eventos.
- **Portal:** no cambia. Ya enviaba `reasonCode` en `NOT_EXECUTED`.

## 6. Corrección 2027-01-01 — cierre de órdenes con tarea vinculada

Una orden con tarea vinculada no podía cerrarse en tres casos: «No ejecutada» con la tarea en progreso (400), responsable de la tarea distinto de quien cierra (403) y cierre antes de proyectarse el inicio (400). La integración no lo detectaba porque su fixture creaba la tarea en `BLOCKED`. Regla y motivo: [ADR-068](../adrs/ADR-068-Sincronizacion-OT-Ejecucion-Proyecciones-Operativas.md), enmienda 2027-01-01. Supera la restricción de destinos en el cierre descrita en [INFORME-MOD00-PERMISO-UNICO](INFORME-MOD00-PERMISO-UNICO-v1.0.md).

Una referencia que no es UUID o que no corresponde a una tarea de la empresa tampoco impide ya el cierre: la orden se cierra y queda un aviso con su id.

Evidencia (sr-backend): integración del cierre contra PostgreSQL real, 20 de 20 sin omisiones; `src/modules/tasks`, 46 suites y 957 tests; lint y typecheck de `@iwana/api` sin errores. Cobertura unitaria de `tasks`: líneas 84,41 %, funciones 80,36 %, ramas 72,74 % (D1 sigue abierta). sec-eng GO y test-change-reviewer sin regresiones, sobre la primera entrega. Sin E2E ni CI todavía.

Deuda que deja la revisión:

| # | Deuda | Dueño |
| --- | --- | --- |
| D7 | «Requiere seguimiento» deja la tarea en `RESOLVED`; la matriz pide `PENDING_INTERNAL` | MOD11 |
| D12 | El duplicado de despacho no se busca por sede: un supervisor de sede puede recibir el número de una orden de otra. Informativo | MOD11 |
| D14 | `POST /wfm/visit-requests` admite `ticketId` sin `wfm.dispatch.read`. Ninguna plantilla queda expuesta, solo perfiles a medida o de sede. Baja | MOD09 |
| D15 | `PATCH /wfm/events/:id`, `POST /wfm/events` con `executionOrderId` y el alta de tareas guardan `ticketId` sin validar. No llega al cierre, pero sí a las próximas visitas, la búsqueda y la supresión de datos. Baja | MOD09 y MOD11 |
| D17 | Los asientos ya guardados en `audit_logs` conservan nombres y texto libre de órdenes, tareas y tickets. ADR-094 supone que esa tabla no contiene datos personales: hay que corregir esa premisa al decidir si se redactan. Es irreversible; decide el usuario | Auditoría |
| D18 | Notas, motivos o nombres en la auditoría de pagos, cortesías, anulación de facturas y reprogramación de prospectos (media); compras, inventario y responsables de CRM (baja). Lista no exhaustiva | Facturación, MOD05 y MOD12 |
| D19 | Referencias y `activityType` admiten texto libre y se auditan. En Soporte el formulario lo permite («Referencia del solicitante» y «Referencia»): exigir UUID cuando apunten a un registro interno. Media | MOD10, MOD11 y MOD09 |
| D20 | La guarda de auditoría no falla ante una columna nueva de texto en tareas ni en la agenda; sí en órdenes y Soporte. Media | MOD11 y MOD09 |
| D21 | El CUN de la PQR no queda en la auditoría: su clave coincide con el patrón `qr` de secretos. El asiento de crear un ticket de instalación tiene `entity_id` «unknown». Informativo | Auditoría |

### Referencias de tarea mal escritas

La referencia de origen «Tareas» era texto libre. Con un valor que no es UUID, el worker abortaba su transacción (22P02, luego 25P02) y ni la agenda ni la visita se actualizaban; se reprodujo contra PostgreSQL real con el código anterior.

| Punto | Cambio |
| --- | --- |
| Crear solicitud de visita, `POST /wfm/events` con orden y despacho | 422 `TASK_REFERENCE_NOT_FOUND` si la referencia no es una tarea de la empresa. MOD09 lo comprueba por el puerto de MOD11. Vacía se admite |
| Agendar una solicitud ya guardada con referencia mala | No se bloquea: la orden nace sin tarea, conserva su referencia de origen y queda un aviso con ids |
| «Nueva visita» (portal) | El selector de origen ya no ofrece «Tareas»: pedía escribir a mano un identificador que el usuario no ve, y esa pantalla ya crea su propia tarea |
| Worker y servicio de convergencia | Exigen UUID antes de consultar; el worker ya no escribe la referencia en el registro |

Evidencia (corrida de AI-EM-ARCH, 2027-01-01): `tasks`, `wfm` y `architecture`, 100 suites y 1.929 tests (tras los retoques de la revisión, `tasks` y `wfm`: 98 y 1.925); portal, `scheduling`: 39 suites y 740; worker, 54 unitarias. Integración contra PostgreSQL real sin omisiones: cierre, despacho, agenda, origen Tareas, permisos y supresión de datos en la API, y 11 de 11 en el worker. Lint sin errores y typecheck limpio en API y worker. boundary-reviewer GO. Sin E2E ni CI todavía.

Sin comprobar: si en el estable hay eventos que el fallo anterior dejó sin proyectar o en la cola de fallidos. No se reprocesan solos.

### Permiso para vincular una tarea desde la agenda

`POST /wfm/events` exigía solo `wfm.visit_requests.manage`, que ventas tiene, y permitía crear una orden ligada a una tarea ajena. Desde el 2027-01-01, el origen «Tareas» exige además `wfm.dispatch.read`, igual que la solicitud de visita. El 403 sale antes de buscar la tarea, así que no revela si existe. Los demás orígenes no cambian.

Evidencia: `tasks`, `wfm`, `architecture`, `access-control` y `crm/expedientes`, 158 suites y 3.195 tests (corrida de AI-EM-ARCH); integraciones PostgreSQL que crean eventos, 6 suites y 173 tests sin omisiones (sr-backend). sec-eng GO.

### Órdenes ya existentes desde la agenda

`POST /wfm/events` con `executionOrderId` también exige `wfm.dispatch.read`; el 403 sale antes de leer la orden. El 409 de trabajo duplicado solo incluye el id y el número de la orden activa si el llamador lo autoriza (`revealsDuplicate`, falso por defecto): agenda y solicitudes lo hacen con `wfm.dispatch.read`, y el despacho siempre.

Evidencia: `tasks`, `wfm`, `architecture`, `access-control` y `crm/expedientes`, 158 suites y 3.203 tests (corrida de AI-EM-ARCH); integraciones PostgreSQL afectadas, 20 suites y 303 tests (sr-backend). sec-eng GO. Sin cubrir en local: `inventory-execution-request.ola3d` (15 fallos porque `tenant_test` no tiene las migraciones 254 y 255) y `execution-orders.item-usage-projection` (falta su base).

### Ticket vinculado a una visita

`ticket_id` es texto libre en visita, evento y orden, pero UUID en el historial del ticket. Reproducido contra PostgreSQL: un valor que no es UUID impedía cerrar la orden (22P02) y uno inexistente dejaba historial huérfano. Reglas desde el 2027-01-01:

- **Cierre:** si la referencia no es un ticket de la empresa, la orden se cierra sin escribir en él y queda un aviso con el id de la orden.
- **Resolución automática:** solo con una orden de instalación y nunca con la de otra oportunidad. Si la orden no nombra oportunidad, se resuelve como antes.
- **Permiso:** sin `wfm.dispatch.read` no se puede enviar `ticketId` en `POST /wfm/events` ni cambiarlo o quitarlo en el contexto de la solicitud.
- **Entrada:** una referencia que no es un ticket de la empresa responde 422 `TICKET_REFERENCE_NOT_FOUND` en la agenda, las solicitudes y el despacho.

Evidencia: `tasks`, `wfm`, `assurance`, `architecture`, `access-control`, `crm/expedientes` y el arranque de la API, 197 suites y 3.677 tests (corrida de AI-EM-ARCH); integraciones PostgreSQL de `wfm` y `tasks`, 22 suites y 319 tests (sr-backend), con las mismas dos suites sin cubrir en local. sec-eng y boundary-reviewer GO.

### Datos personales en la auditoría de órdenes

El interceptor global guardaba como `newValue` la orden completa al iniciarla, cerrarla, anularla, asignarla, bloquearla o desbloquearla. Desde el 2027-01-01 la política de saneado omite `customerDisplayLabel`, `recipientLabel`, `workInstructions`, `closeNotes` y `workSummary`, y cinco rutas de la agenda omiten motivo, resumen, notas y origen. Se conservan actor, fecha, ids, estado y resultado. Al leer, el historial oculta esas cinco claves también en lo antiguo, pero siguen en la base.

Evidencia: `audit`, `tasks`, `wfm`, `assurance`, `architecture`, `access-control`, `crm/expedientes` y el arranque, 220 suites y 4.003 tests (corrida de AI-EM-ARCH); integraciones PostgreSQL de auditoría y cierre, 6 suites y 102 tests (sr-backend). sec-eng GO.

Consulta de solo lectura para contar lo ya guardado en cada schema de empresa (el filtro está probado; no se ha ejecutado en el estable y no cubre tickets):

```sql
SELECT entity_type, count(*), min(created_at), max(created_at)
  FROM audit_logs
 WHERE jsonb_path_exists(jsonb_build_array(old_value, new_value),
   '$.** ? (@.type() == "object").keyvalue() ? (@.key like_regex "^(customer_?display_?label|recipient_?label|work_?instructions|close_?notes|work_?summary)$" flag "i" && @.value.type() == "string")')
 GROUP BY entity_type;
```

### Datos personales en la auditoría de Soporte

Las mutaciones de `assurance.controller.ts` guardaban el asunto del ticket (el de instalación lleva el nombre del cliente) y el texto de los comentarios. Desde el 2027-01-01 el controlador omite `subject`, `body`, `notes` y `filename`. El historial del ticket no cambia: usa `ticket_timeline_events`.

Evidencia: los mismos módulos de la API, 221 suites y 4.019 tests, y worker, 33 suites y 380 tests (corrida de AI-EM-ARCH); integraciones PostgreSQL de `assurance` y `audit`, 22 suites y 298 tests (sr-backend). sec-eng GO.

Consulta de solo lectura para contar lo ya guardado en cada schema de empresa (el filtro está probado; no se ha ejecutado en el estable):

```sql
SELECT count(*), min(created_at), max(created_at)
  FROM audit_logs
 WHERE entity_type = 'Assurance'
   AND (jsonb_path_exists(new_value, '$.**.subject ? (@.type() == "string")')
        OR jsonb_path_exists(new_value, '$.**.body ? (@.type() == "string")')
        OR jsonb_path_exists(new_value, '$.**.filename ? (@.type() == "string")'));
```
