# Spec UX — MOD11 Operaciones · Acciones de la orden y bandeja

**Versión:** 1.0
**Estado:** Aprobado por el usuario el 2027-01-01 · D1–D6 resueltas con la recomendación · Plan: [2027-01-01-mod11-acciones-ordenes](../plans/2027-01-01-mod11-acciones-ordenes.md)
**Fecha:** 2027-01-01
**Emisor:** AI-PROD-UX · **Alcance:** consola de la orden (`?executionOrderId=`) y `/dashboard/operations/execution-orders` del portal.
**Complementa:** [bandeja con colas](2026-11-19-mod11-bandeja-ordenes-colas-ux.md) · [consola por requisito](2026-10-05-mod11-consola-ot-requisito-ux.md) · [ADR-068](../adrs/ADR-068-Sincronizacion-OT-Ejecucion-Proyecciones-Operativas.md) · [ADR-090](../adrs/ADR-090-Correccion-de-OT-Dueno-del-Dato-y-Anulacion-por-Error.md) · [ADR-091](../adrs/ADR-091-Origen-de-la-OT-Despacho-y-Agenda-Actos-Separados.md)
**Enmienda:** [consola](2026-10-05-mod11-consola-ot-requisito-ux.md) §4, §4.1 y §5 (con acción hay botón y no alerta; «Compromiso» pasa a «Siguiente paso») y [bandeja](2026-11-19-mod11-bandeja-ordenes-colas-ux.md) §3 C y D (filtros y etiqueta única).
**Fuera de alcance:** cuadrillas, agendar desde la fila, búsqueda por cliente (fuga F-4 sin cambio), reversa de consumos, la doble etiqueta «Estado no disponible» de aprovisionamiento y la [bandeja de tareas](2027-01-01-mod11-bandeja-tareas-ux.md) (de ella depende quitar la descripción del encabezado compartido).
**Principio:** el portal pinta una acción solo si llega en `allowedActions`; no deduce permisos por rol, estado ni identidad.

## 1. Acciones de la orden (bloque «Siguiente paso»)

Una acción principal visible. Las demás van en «Más acciones»; si solo hay una secundaria, se pinta como botón. «Anular orden» va siempre dentro del menú, separada.

| Acción (botón)          | Se ofrece con                                                     | Dónde                                 | Pide                                                      | Confirmación                        | Éxito                             | Entrega |
| ----------------------- | ----------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------- | ----------------------------------- | --------------------------------- | ------- |
| Asignar responsable     | `ASSIGN` (supervisión, Creada)                                    | Principal                             | Persona                                                   | El propio diálogo, «Asignar»        | «Responsable asignado.»           | A       |
| Reasignar responsable   | `REASSIGN` (supervisión; Asignada, En ruta o, en la B, Bloqueada) | Botón                                 | Persona; motivo opcional (≤255), obligatorio en Bloqueada | El propio diálogo, «Reasignar»      | «Responsable cambiado.»           | A       |
| Iniciar ejecución       | `START`                                                           | Principal, como hoy                   | —                                                         | —                                   | Como hoy                          | Existe  |
| Reportar bloqueo        | `BLOCK` (quien ejecuta, En progreso)                              | Botón secundario                      | Motivo de la lista (§3)                                   | El propio diálogo, «Bloquear orden» | «Orden bloqueada.»                | A       |
| Desbloquear orden       | `UNBLOCK` (quien ejecuta, Bloqueada)                              | Principal                             | Solución de la lista (§3)                                 | El propio diálogo, «Desbloquear»    | «Orden desbloqueada.»             | A       |
| Anular orden            | `ANNUL` (supervisión, no cerrada)                                 | «Más acciones», destructiva           | Motivo obligatorio                                        | `ConfirmDialog` destructivo         | «Orden anulada.»                  | B       |
| Devolver a programación | `CREATE_FOLLOW_UP` (supervisión; §4)                              | «Más acciones» o botón si es la única | Ninguno                                                   | Confirmación                        | «Visita devuelta a programación.» | B       |

Bloquear y desbloquear salen juntos. `UNBLOCK` no puede depender de `canInteract`, que devuelve falso en Bloqueada (`execution-order-moment.ts`). Se retiran «Desbloqueo no disponible» y «Bloqueo no disponible». Supervisión ante una Bloqueada (A) lee: «Solo quien la ejecuta puede desbloquearla. Coordina el siguiente paso.»; en la B, ver §3. La vista de supervisión no puede depender de `CREATE_FOLLOW_UP` (`getCommitmentLens`): si la API lo quita, supervisión vería los textos del técnico.

**Elegir persona.** Fuente: `GET /wfm/eligible-assignees` (`wfm.planning.read`), la de la agenda; `/users/search` exige `users.read`, que la plantilla de monitoreo no tiene. Trae cualquier persona activa de la empresa: primero los recursos operativos, cada uno con su cargo; sin cuadrillas ni la persona actual. El filtro «Asignado a» la usa cuando falta `users.read`.
Sin `wfm.planning.read` no hay botón: «Para asignar desde aquí necesitas acceso a la planificación de la agenda. Pídelo a quien administra los accesos.» Lista vacía: «No hay otras personas que puedan recibir visitas.»; error: «No pudimos cargar las personas.» y «Reintentar». Con visita vinculada: «Si la visita sigue abierta, también pasa a la agenda de la nueva persona.»

**Diálogos.** Título igual al botón; «Cancelar»; foco dentro, Escape cierra y el foco vuelve al disparador (o al título del bloque si ya no existe). Con texto libre: «No escribas nombres, documentos, teléfonos ni direcciones de clientes.» **Envío.** `Idempotency-Key` e `If-Match` en cada comando (el de seguimiento no lee `If-Match`, y no se usa). La clave se conserva al reintentar sin respuesta y cambia si cambian datos o versión. Enviando: confirmar ocupado, «Cancelar» deshabilitado, campos fijos. Al terminar se releen detalle, bandeja y conteos, y el éxito se anuncia con `role="status"`; el panel sigue abierto aunque la orden salga de la cola. **Sin conexión o sin sincronizar:** solo consulta, como hoy: sin botones y con el aviso existente. Si cae con un diálogo abierto, se conserva lo escrito, confirmar se deshabilita y dice «Sin conexión; vuelve a intentar cuando recuperes la red.»

### 1.1 Errores (el diálogo no se cierra; el 404 es posible porque `computeAllowedActions` no mira la sede)

| Caso                                                  | Texto                                                                                                           | Qué queda                                |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `VERSION_CONFLICT`                                    | «La orden cambió mientras trabajabas. Ya cargamos la versión actual: revisa y vuelve a confirmar.»              | Detalle releído; lo escrito intacto      |
| Tras releer, la acción ya no está en `allowedActions` | «La orden cambió y esta acción ya no está disponible.»                                                          | Texto visible para copiar; solo «Cerrar» |
| `TERMINAL_EXECUTION_ORDER`                            | «La orden ya está cerrada y no admite cambios.»                                                                 | Igual que la fila anterior               |
| `SCHEDULE_EVENT_CONFLICT`                             | «{Nombre} ya tiene una visita a esa hora. Elige otra persona o cambia el horario en la agenda.»                 | Selector activo                          |
| `INSTALLATION_OUTSIDE_WINDOW`                         | «La visita queda fuera del horario operativo de {nombre}. Elige otra persona o cambia el horario en la agenda.» | Selector activo                          |
| `SCHEDULE_ASSIGNEE_NOT_ELIGIBLE`                      | «Esa persona ya no puede recibir visitas. Elige otra.»                                                          | Se recarga la lista                      |
| `EXECUTION_ORDER_EVENT_MISMATCH`                      | «La visita de esta orden cambió. Revisa la agenda antes de reintentar.»                                         | Detalle releído                          |
| 404 al enviar                                         | «No puedes hacer este cambio en la sede de esta orden. Pídelo a quien la supervisa.»                            | Solo «Cerrar»                            |
| Red, 503 u otro                                       | «No pudimos guardar el cambio. Lo que escribiste sigue aquí: inténtalo de nuevo.»                               | Confirmar activo                         |

## 2. Anular

El portal muestra «Anular orden» solo cuando la API publique `ANNUL` (§6 B1). Hasta entonces no hay botón.

Título «¿Anular la orden {número}?»; botones «Anular orden» y «Cancelar»; campo «Motivo», obligatorio, con el mínimo 10 y máximo 500 de `ConfirmDialog`. Descripción: «Úsalo solo si esta orden no debió existir. No es cancelar la visita: una cancelación cuenta como trabajo que no se hará. No se puede deshacer.» Nota: «El material ya registrado no vuelve solo al inventario.» y, con visita, «Si la visita sigue abierta, se cancela y su solicitud vuelve a quedar por programar.» (una visita vencida no se toca)

**Anulada abierta por enlace** (`annulled: true`; no sale en la bandeja): etiqueta «Anulada», nunca «Cancelada»; aviso «Orden anulada porque no debió existir. Solo puedes consultarla.»; sin acciones ni bloque «Cierre».

## 3. Bloquear y desbloquear

Listas aprobadas (D2). El código viaja en `reasonCode` o `resolutionCode` y nunca se ve.

| Motivo de bloqueo                         | Código                 | Solución                                 | Código               |
| ----------------------------------------- | ---------------------- | ---------------------------------------- | -------------------- |
| Cliente ausente o no permite el ingreso   | `CUSTOMER_UNAVAILABLE` | El cliente atendió o permitió el ingreso | `CUSTOMER_AVAILABLE` |
| Sin acceso al sitio o al punto de trabajo | `SITE_ACCESS`          | Ya hay acceso al sitio                   | `ACCESS_RESTORED`    |
| Falta material o equipo                   | `MISSING_MATERIAL`     | Llegó el material, el equipo o el apoyo  | `RESOURCE_AVAILABLE` |
| Condiciones inseguras o de clima          | `UNSAFE_CONDITIONS`    | Las condiciones ya permiten trabajar     | `CONDITIONS_OK`      |
| Falla en la red                           | `NETWORK_UNAVAILABLE`  | Otra solución                            | `OTHER`              |
| Se necesita apoyo de otra persona         | `SUPPORT_NEEDED`       |                                          |                      |
| Otro motivo                               | `OTHER`                |                                          |                      |

Antes de la B, la nota se descartaba (`transitionExecutionOrder` guardaba solo el código, sin lectura HTTP) y el detalle no decía por qué estaba bloqueada.

- **Entrega A:** sin campo de nota; ayuda «El motivo todavía no se muestra en la orden. Avisa a supervisión.»; la consola dice «Orden bloqueada», sin motivo.
- **Entrega B:** nota opcional (máximo 500), obligatoria con «Otro motivo» u «Otra solución»; la consola muestra motivo, nota, fecha y quién. Ayuda de la nota: «No escribas nombres, documentos, teléfonos ni direcciones de clientes.»
- **Supervisión sobre una Bloqueada (D4):** «Desbloquear orden» con solución y nota obligatoria, y «Reasignar responsable» con motivo obligatorio. Al reasignar, la orden sigue bloqueada; el diálogo lo dice: «La orden sigue bloqueada hasta que alguien la desbloquee.»
- **Último bloqueo:** bloque «Último bloqueo» con «Motivo», «Nota», «Bloqueada» (fecha · persona) y, si se resolvió, «Solución», «Nota de la solución» y «Desbloqueada». Sin dato: «Sin motivo registrado», «Sin solución registrada», «Sin nombre disponible».
- **Ayuda de supervisión en una Bloqueada (B):** «Coordina el siguiente paso.» Sustituye a «Solo quien la ejecuta puede desbloquearla», que era de la entrega A.
- **Errores de la B:** «La orden cambió y esta acción ya no está disponible.» si el estado ya no la admite; «Escribe el motivo: la orden está bloqueada.» al reasignar sin motivo.

Si la visita ya no se hará, se cierra como «No ejecutada», no se bloquea.

## 4. Seguimiento

No se ofrece ni se promete hasta decidir D1. Textos de supervisión en `execution-order-commitment-copy.ts`: Antes de iniciar: «Asigna o cambia el responsable desde aquí. El inicio lo registra el técnico en campo.» En curso: «La ejecución está en curso. Sigue el avance en la lista de requisitos.» Cerrada: sin texto aquí; lo dice «Cierre» (§5.3 y §11 V11). Quien ejecuta, en Bloqueada y con `UNBLOCK`: «Desbloquéala cuando puedas continuar. Si necesitas ayuda, contacta a supervisión.»

La API no crea ninguna orden: avisa a la agenda, que completa la visita, deja la solicitud por reprogramar y la tarea en pendiente interno; la orden no cambia. Antes de la B lo ofrecía en tres estados donde respondía 409.

| Opción                                          | Qué es                                                                                                     | Coste y riesgo                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **(a) «Devolver a programación»** (recomendada) | Nombra lo que ya hace. Solo cerrada «con observaciones» o «requiere seguimiento» y con solicitud de visita | Portal y API, sin migración; enmienda a ADR-068 decisión 11, PRD y HLD |
| (b) Orden nueva vinculada                       | Lo que prometen ADR-068, HLD y PRD                                                                         | API, columna de vínculo, migración y pantalla del vínculo              |
| (c) No ofrecerlo                                | Queda como en A                                                                                            | Sin coste; supervisión crea la visita a mano en la agenda              |

Por qué (a): según el código (no probado en ejecución), al reagendar esa solicitud nace una orden nueva; cuesta menos que (b), que puede añadir después el vínculo. No sirve en Bloqueada (la orden sigue viva y la unicidad por origen rechazaría la nueva) y «No ejecutada» ya vuelve sola a programación.

**Entrega B, «Devolver a programación»** (acción `CREATE_FOLLOW_UP`, «Más acciones» o botón si es la única). Título «¿Devolver la visita a programación?»; botones «Devolver a programación» y «Cancelar». Descripción: «La orden sigue cerrada como está. La solicitud de visita vuelve a la lista por reprogramar y, al agendarla, se crea una orden nueva.» Éxito: «Visita devuelta a programación.»

## 5. Bandeja y cabecera

**Filtros.** Patrón: `ListToolbar`, panel lateral «Más filtros» y chips de filtros activos, como en `SubscriberMoreFilters.tsx`. Colas como `statusFilter`.

| Ancho                              | A la vista                                                                    | En «Más filtros»                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Desde `md` (1280 y 1440 incluidos) | Colas, Número de orden, Estado, Asignado a, «Más filtros», «Actualizar»       | Resultado, Tipo de trabajo, Sede, Ventana planificada (desde y hasta) |
| Bajo `md`                          | Colas (se desplazan en su fila), Número de orden, «Más filtros», «Actualizar» | Los anteriores más Estado y Asignado a                                |

- Se conservan parámetros de URL, valores, validación del número, ayuda de la ventana y textos de vacío. Si `ListToolbar` no muestra el error del número, se pide a `ds-owner`.
- «Más filtros» cuenta los activos del panel, que tiene «Limpiar» y «Aplicar». Cada filtro activo sale como chip que se quita por separado, también los que llegan por enlace (ticket, tarea, visita) y sin mostrar su identificador; el número se borra en su campo; «Limpiar filtros» los quita todos.
- Bajo `md` se retira el título visible del panel (quedan el `h2` para lectores y el total).
- Píldoras, 24 px y 16 px salen de las primitives. La spec no fija medidas: `fe-platform` compara con la pantalla real antes de ajustar.

### 5.2 Una sola etiqueta

Igual en tabla, tarjeta y consola. Tonos: variantes actuales de `Badge`.

| Estado                        | Resultado                              | Texto                       | Tono          |
| ----------------------------- | -------------------------------------- | --------------------------- | ------------- |
| Creada                        | —                                      | Creada                      | `neutral`     |
| Asignada · En ruta            | —                                      | el del estado               | `primary`     |
| En progreso (§11, 2027-01-02) | —                                      | En progreso                 | `warning`     |
| Bloqueada                     | —                                      | Bloqueada                   | `warning`     |
| Completada                    | Ejecutada o sin dato                   | Ejecutada                   | `success`     |
| Completada con observaciones  | Ejecutada con observaciones o sin dato | Ejecutada con observaciones | `warning`     |
| Completada con observaciones  | Requiere seguimiento                   | Requiere seguimiento        | `warning`     |
| No ejecutada                  | No ejecutada o sin dato                | No ejecutada                | `error`       |
| Cancelada, no anulada         | Cancelada o sin dato                   | Cancelada                   | `error`       |
| Cancelada, anulada            | cualquiera                             | Anulada                     | `neutral`     |
| Combinación no listada        | —                                      | el del estado, uno solo     | el del estado |

El filtro Estado dice «Ejecutada con observaciones», no «Completada con observaciones». El filtro Resultado se conserva; es la forma de aislar «Requiere seguimiento».

### 5.3 Sin datos repetidos

La cabecera conserva tipo de trabajo, etiqueta única, enlaces, cliente, dirección, sitio, ventana, responsable y plantilla. «Compromiso» pasa a «Siguiente paso»: solo ayuda o aviso y acciones; sin contenido, no se pinta. «Cierre» terminal dice «La orden está cerrada y solo puede consultarse.», sin repetir la etiqueta.

## 6. Contrato de API (dueño `sr-backend`; construido en la entrega B)

| #   | Cambio                                                                                                                                                                                                                                                                                                              | Mientras no exista, el portal          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| B1  | `ANNUL` en `allowedActions`: supervisión con alcance en la sede, orden no terminal y visita resuelta (D3). Hoy anular no toca la visita, y la agenda después no puede cancelarla ni reprogramarla                                                                                                                   | No muestra «Anular orden»              |
| B2  | `ASSIGN`, `REASSIGN`, `ANNUL`, `UNBLOCK_SUPERVISED` y `CREATE_FOLLOW_UP` solo con alcance en la sede (sin sede, ninguna)                                                                                                                                                                                            | Muestra el texto de 404                |
| B3  | Quitar `CREATE_FOLLOW_UP` donde hoy da 409; entra junto con B1                                                                                                                                                                                                                                                      | Ignora la acción                       |
| B4  | Guardar la nota de bloqueo y desbloqueo; el detalle publica motivo, nota, fecha y quién. Vence con el motivo y el autor, a los 24 meses del cierre                                                                                                                                                                  | «Orden bloqueada», sin motivo          |
| B5  | Supervisión desbloquea o reasigna una Bloqueada (**decisión D4**)                                                                                                                                                                                                                                                   | Texto informativo de §1                |
| B6  | Validar estado en `assign`, `block`, `unblock` y `start`: hoy aceptan cualquier orden no terminal, más de lo que ofrecen                                                                                                                                                                                            | Solo ofrece `allowedActions`           |
| B7  | Orden por cola y cola «Atrasadas» (contrato de listado v1.2)                                                                                                                                                                                                                                                        | Seis colas y orden de hoy              |
| B8  | Si D1 es (a): restringir estados, exigir solicitud de visita, no repetir, y publicarlo en `allowedActions`. Revisar que cerrar con «Requiere seguimiento» hoy deja la visita cerrada                                                                                                                                | No muestra seguimiento                 |
| B9  | `assign`, `annul`, `block` y los dos desbloqueos devuelven un recibo mínimo (id, estado, versión), no la orden completa. La auditoría ya no guarda nombre del cliente ni textos libres desde el 2027-01-01; lo ya escrito lo decide el usuario ([informe](../informes/INFORME-MOD11-GATE-CIERRE-RESULTADO-v1.0.md)) | Ignora la respuesta y relee el detalle |
| B10 | `reasonCode` y `resolutionCode` como lista cerrada en el servidor (hoy, texto libre de 64)                                                                                                                                                                                                                          | Envía solo los de §3                   |

**Condiciones de seguridad (S1, 2027-01-01):** la comprobación de sede es la misma en `allowedActions` y en el comando. Anular y cancelar la visita van en una transacción. El motivo de anulación no viaja en `ExecutionOrderAnnulledV1` ni queda en la auditoría por `closeNotes`. La nota de bloqueo va en campo propio, fuera de eventos, logs y auditoría, y entra en la supresión del titular. Sobre una Bloqueada, supervisión actúa con sede y motivo obligatorio, sin recibir el permiso de ejecutar.

**Atrasadas:** orden no terminal cuya ventana **terminó** antes de este instante (`planned_window_end_at < now`). Al comparar instantes la zona no altera el resultado; las fechas se muestran en la hora de la empresa. Incluye En progreso y Bloqueada (D5). Sin ventana, no entra. Su conteo es el `total` de su lista, con el mismo alcance y filtros.

| Cola                            | Orden (desempate por `id`)                           |
| ------------------------------- | ---------------------------------------------------- |
| Atrasadas                       | Fin de ventana ascendente: lo más atrasado primero   |
| Activas, Mías, Sin asignar, Hoy | Inicio de ventana ascendente; sin ventana al final   |
| Por programar                   | Creación ascendente: lo que más espera primero       |
| Todas, y sin parámetro `queue`  | Sin cambio (inicio descendente, sin ventana primero) |

## 7. Término visible

**«Orden de trabajo»**, y «orden» cuando basta el contexto.

- **Cambia** (`ExecutionOrder*`, `execution-order*`): en `ExecutionOrdersClient.tsx` y `ExecutionOrdersTable.tsx`, título, leyenda, cargas, pie, enlace roto y vacíos pasan a «orden(es) de trabajo»; en `ExecutionOrderCloseSection.tsx`, «Cerrar OT» pasa a «Cerrar orden» y «La OT» a «La orden». Los E2E que buscan «Cerrar OT» se ajustan en el mismo cambio.
- **Por coordinar, no se toca:** la pestaña «Órdenes de ejecución» (`OperationsModuleTabs.tsx`, `operations-labels.ts`) y los «OT» de inventario, suscriptores, agenda y mesa de ayuda.

## 8. Entregas

- **A, solo portal, al aprobar:** §1 sin anular, §3 entrega A y textos de §4, §5 y §7. Salen **Asignar, Reasignar, Reportar bloqueo y Desbloquear**.
- **B, con API y migraciones 256 y 257:** §2, §3 entrega B, §4 entrega B y §6: Anular, Devolver a programación, acciones de supervisión en Bloqueada, notas y «Atrasadas».

## 9. Criterios de aceptación

| #     | Entrega | Criterio                                                                                                                                               |
| ----- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CA-1  | A       | Por estado y `allowedActions` se pintan exactamente las acciones de §1; no hay alerta de «no disponible»                                               |
| CA-2  | A       | Quien ejecuta bloquea y desbloquea la misma orden desde la consola                                                                                     |
| CA-3  | A       | Un doble clic envía una sola petición, con `Idempotency-Key` e `If-Match`                                                                              |
| CA-4  | A       | Ante `VERSION_CONFLICT` el diálogo sigue abierto, con lo escrito y el detalle releído                                                                  |
| CA-5  | A       | Cada caso de §1.1 muestra su texto, sin códigos                                                                                                        |
| CA-6  | A       | Tras cada éxito cambian detalle, bandeja y conteos, y el foco no se pierde                                                                             |
| CA-7  | A       | Un perfil de monitoreo sin `users.read` asigna; sin `wfm.planning.read` ve el texto de §1 y ningún botón                                               |
| CA-8  | A       | Ningún texto de consola o bandeja ofrece seguimiento                                                                                                   |
| CA-9  | A       | Cada fila de §5.2 pinta una sola etiqueta en tabla, tarjeta y consola; tipo y resultado no se repiten                                                  |
| CA-10 | A       | A 1440 y 1280 ningún filtro ni valor sale cortado; los siete siguen accesibles, con los mismos parámetros y chips que se quitan uno a uno              |
| CA-11 | A       | A 375×812 la primera tarjeta se ve completa sin desplazar, y no hay desplazamiento lateral de página. Con siete filtros activos puede quedar más abajo |
| CA-12 | A       | Diálogos, menú y filtros funcionan con teclado; axe sin violaciones en claro y oscuro                                                                  |
| CA-13 | A       | Una anulada abierta por enlace dice «Anulada», sin «Cierre» ni acciones                                                                                |
| CA-14 | B       | «Anular orden» aparece solo con `ANNUL`, exige motivo y no deja una visita que no se pueda gestionar                                                   |
| CA-15 | B       | El motivo y la nota de un bloqueo se leen en la consola                                                                                                |
| CA-16 | B       | El conteo de «Atrasadas» coincide con su lista; cada cola respeta §6 y sin `queue` la respuesta no cambia                                              |

## 10. Decisiones del usuario

Resueltas el 2027-01-01 con la recomendación. La enmienda de ADR-068 decisión 11, PRD y HLD que pide D1 entra con la entrega B.

| #   | Decisión                                               | Resuelto                                                                  |
| --- | ------------------------------------------------------ | ------------------------------------------------------------------------- |
| D1  | Qué es «seguimiento»                                   | (a) «Devolver a programación», solo en cerradas y con solicitud de visita |
| D2  | Listas de motivos y soluciones                         | Aprobar las de §3                                                         |
| D3  | Al anular una orden con visita, qué pasa con la visita | Se cancela en el mismo acto y el diálogo lo dice                          |
| D4  | Supervisión sobre una Bloqueada                        | Permitir desbloquear y reasignar, con motivo                              |
| D5  | Si «Atrasadas» cuenta las En progreso                  | Sí, y también las Bloqueadas                                              |
| D6  | Término visible                                        | «Orden de trabajo»                                                        |

## 11. Enmienda 2027-01-02: alineación visual con la identidad iWana

Pedida por el usuario («que esté acorde al diseño iWana»). Revisión a 1440 px (claro y oscuro) y 375 px contra el [contrato visual](2026-12-08-lenguaje-visual-unico-ds-contrato.md) §3.11, §3.12, §3.14 a §3.16 y §3.28. Modelo ya aprobado: la bandeja y el detalle de Tareas. **No cambian** permisos, acciones, parámetros de URL, API ni filtros a la vista (§5). De los tonos (§5.2) solo cambia «En progreso».

| #   | Hoy                                                                                                                                   | Queda                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1  | Listado de órdenes en `Panel` con título «Bandeja de…», total repetido y tabla con margen doble                                       | La misma `Card padding="none"` de Tareas: colas, barra y tabla de borde a borde. `h2` solo para lectores (sigue recibiendo el foco). El total queda solo en el pie (ADR-065 §4; sustituye «y el total» de §5)                   |
| V2  | El número no lleva lupa; «Desde» y «Hasta» son campos nativos; los filtros del panel son listas en Órdenes y píldoras en Tareas       | Lupa en el número; `DatePicker`; Resultado, Tipo de trabajo y (bajo `md`) Estado en píldoras, como Tareas. Sede y Asignado a siguen como lista                                                                                  |
| V3  | Etiquetas de estado con icono en Tareas y sin icono en Órdenes                                                                        | Una pieza `ExecutionOrderStatusBadge` con texto, tono de §5.2 e icono de §3.28, en tabla, tarjeta, consola y vínculos de la tarea                                                                                               |
| V4  | Ventana en una línea con un botón de ayuda por fila para ver la hora final                                                            | Celda de hora de §3.28: el día y debajo `inicio–fin` en mono; sin botón                                                                                                                                                         |
| V5  | Nombre de la fila en lima                                                                                                             | `row-link` de §3.12: oscuro y seminegrita, subrayado al pasar, en Tareas y Órdenes (el número, en mono)                                                                                                                         |
| V6  | «Nueva tarea» sin icono; «Cancelar» sin borde en los diálogos de la orden; «Más acciones» sin flecha en la consola                    | `Plus` en «Nueva tarea»; «Cancelar» `secondary` (§3.16); flecha en «Más acciones», como en Tareas                                                                                                                               |
| V7  | Consola: datos sueltos, tarjetas de 12 px sin sombra, «Requisitos» fuera de tarjeta y tarjetas dentro de tarjetas                     | Etiquetas `md` arriba y tarjetas `Card` como el detalle de la tarea: «Datos clave» (`DescriptionList`), «Siguiente paso», «Último bloqueo», «Requisitos», «Cierre». Dentro de una tarjeta se separa con línea, no con otra caja |
| V8  | Descripción genérica en la cabecera; «Sincronizada» siempre visible; la línea del historial suelta                                    | La cabecera dice el tipo de trabajo (deja de ser etiqueta); el estado de sincronización se ve solo si hay algo que avisar; la línea del historial va en «Datos clave»                                                           |
| V9  | Requisitos: dos píldoras por línea pegadas al texto; «Estado no disponible» dos veces; vacío de 250 px                                | Línea con nombre a la izquierda y una sola etiqueta con icono a la derecha; «Obligatorio» u «Opcional» como texto secundario; vacío en una línea                                                                                |
| V10 | Aviso de requisitos pendientes sin ningún estilo                                                                                      | `Alert` de error con su lista                                                                                                                                                                                                   |
| V11 | Cierre: recuadros punteados, resumen en una sola línea, confirmación como aviso dentro del formulario y dos frases que dicen lo mismo | Subsecciones con título y línea; «Resumen de cierre» en `Textarea`; `ConfirmDialog` «¿Cerrar la orden {número}?»; una sola frase                                                                                                |
| V12 | El × del panel lateral es el carácter «×»                                                                                             | Icono `X` de `DialogHeader` y líneas `line-subtle` en `OperationalSidePeek` (pieza común: cambia en todos los paneles)                                                                                                          |

**Se conserva** de la [spec de densidad](2026-11-18-mod11-consola-orden-densidad-y-enlaces-ux.md): a 1440×900, en una instalación en progreso se ven sin desplazar «Siguiente paso» y el primer requisito pendiente (CA-2), y el alto total no pasa de 1300 px (CA-3). Si una medida no cabe, se compacta «Datos clave», no se quita contenido.

**Decisión del usuario (2027-01-02):** «En progreso» es ámbar (`warning`) en Tareas y en Órdenes; antes, azul en Órdenes. Se separa de «Bloqueada», también ámbar, por icono y texto.
