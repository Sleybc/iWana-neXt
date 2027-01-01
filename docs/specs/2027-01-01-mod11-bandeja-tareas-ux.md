# Spec UX — MOD11 Operaciones · Bandeja y detalle de tareas

**Versión:** 1.0
**Estado:** Aprobado (G0) por el usuario en sesión el 2027-01-01 · D1–D4 resueltas con la recomendación · ajustes posteriores del paso 2 en §3, §6.2 y §6.3, listados en el [informe](../informes/INFORME-MOD11-BANDEJA-TAREAS-v1.0.md) §4 y confirmados por el usuario el mismo día · Planes: [paso 1](../plans/2027-01-01-mod11-bandeja-tareas.md) y [paso 2](../plans/2027-01-01-mod11-bandeja-tareas-api.md)
**Fecha:** 2027-01-01
**Alcance:** `/dashboard/operations/tasks` en el portal: marco, bandeja y detalle. No cambia «Nueva tarea» ni las órdenes.
**Complementa:** [subrutas y bandeja](2026-09-13-mod11-operaciones-subrutas-bandeja-ot-ux.md) · [tablas operativas](2026-09-13-mod11-operaciones-tablas-operativas-contrato-componente.md) · [lenguaje visual](2026-12-08-lenguaje-visual-unico-ds-contrato.md) §3.12, §3.15, §3.28 · patrón: [bandeja de órdenes](2026-11-19-mod11-bandeja-ordenes-colas-ux.md)

| Regla que enmienda                               | Cambio y motivo                                                                                                                              |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-13 UX §7.1, filtro «Ticket»              | Se retira el campo, que pedía un identificador; queda el enlace `?ticketId=` como chip                                                       |
| 2026-09-13 UX §6.1, E1                           | Rige el texto de DS §3.28                                                                                                                    |
| Tablas §7.1 (7 columnas)                         | Las 6 de DS §3.28                                                                                                                            |
| §3.28, `h1` «Tareas» con descripción             | `h1` «Operaciones» sin descripción: el marco lo comparten las dos pestañas                                                                   |
| §3.28, colas por estado                          | Colas de trabajo: «Mías» y «Vencidas» no caben entre diez chips; el estado pasa a «Más filtros»                                              |
| §3.28, «Más filtros»                             | Panel con grupos de radios, como manda; suma Estado y Tipo (ya existen) y Responsable busca usuarios: la página no trae a todas las personas |
| §3.28, `DeadlineIndicator` y «Vence hace N días» | Gramática vigente de «Vence»: la pieza no está construida y la vigente ya está aprobada                                                      |
| §3.28, vínculos como texto, «Evento de agenda»   | Con enlace según permiso; «Visita», que existe antes del evento de agenda                                                                    |
| §3.28, pie «Cambiar estado»                      | Una primaria por estado y «Más acciones» (D3)                                                                                                |
| §3.28, baldosa y título a 2 líneas en el detalle | Sin baldosa (`OperationalSidePeek` no la admite) y título completo, para no perderlo                                                         |
| §3.28, «Las demás transiciones no confirman»     | Resolver confirma solo si puede haber visita u orden abierta (D2)                                                                            |
| §3.28, columnas a cualquier ancho                | Plegado cuando la tabla es angosta (§4)                                                                                                      |
| §3.28, motivo obligatorio al bloquear            | Se aplaza al paso 2: hoy `transition` descarta `notes` (`tasks.service.ts:430-459`)                                                          |

El resto de §3.28 rige sin cambio; su búsqueda y sus filtros de prioridad y vencimiento llegan en el paso 2. También siguen los vacíos E2, E3 y E7, la URL (ADR-065 §9), un solo pie, los encabezados no ordenables y `?taskId=`.

## 1. Entrega en dos pasos

- **Paso 1 (solo portal, API de hoy):** marco, colas sin conteo, filtros, tabla, tarjetas, detalle con sus acciones y copy.
- **Paso 2 (servidor, §8):** colas completas con conteo, «Vencidas», búsqueda, filtros y orden por prioridad o vencimiento, nombres y motivo. No se toca la API hasta que lo pendiente de `apps/api/src/modules/tasks` esté en git.

## 2. Encabezado y marco

Un `h1` «Operaciones», sin descripción (hoy describe solo tareas también en Órdenes), «Nueva tarea» y las pestañas. Se retira el título visible «Bandeja de tareas» y su descripción; queda un `h2` «Tareas» solo para lectores, destino del foco al cerrar un detalle abierto por enlace. Sin KPIs: los conteos de las colas ya dan esas cifras.

## 3. Colas y filtros

Colas en fila de `FilterChip`, como en órdenes (una línea; a 375 px se desplaza dentro de su fila). Pulsar una reemplaza estado y responsable; conserva tipo y caso.

| Paso | Colas, en orden                                             | Abre sin parámetros |
| ---- | ----------------------------------------------------------- | ------------------- |
| 1    | Todas · Mías · En progreso · Bloqueadas                     | Todas               |
| 2    | Activas · Mías · Vencidas · Vencen hoy · Bloqueadas · Todas | Activas (D1)        |

- **Mías** (para cualquier usuario, también quien administra): tareas cuyo responsable es el usuario de la sesión. Paso 1: `responsibleRefId`, incluye terminadas. Paso 2: solo activas.
- **Activas:** ni resueltas ni canceladas. **Vencidas:** activas con día límite anterior a hoy. **Vencen hoy:** activas con día límite hoy. Siempre el día de la empresa.
- Un enlace con filtros explícitos no se reinterpreta (`?status=RESOLVED` abre en Todas). En el paso 2, elegir un estado o responsable que la cola no puede contener pasa a Todas.

Filtros con la composición de §3.15: `ListToolbar` con «Más filtros» (`OperationalSidePeek`, grupos de radios: Estado, Tipo, Responsable; en el paso 2 también Prioridad y Vence) y «Actualizar»; `TableResultsStrip` con los chips activos, «Limpiar filtros» y el orden vigente. «Responsable» solo se pinta con permiso de consultar usuarios (`users.read`). A 375 px no hay selectores a la vista. El chip del enlace dice «Caso {número}» si se puede leer el caso; si no, «Caso vinculado». «Vence» ofrece «Vencidas», «Vencen hoy», «En los próximos 7 días» y «Sin fecha».

Paso 2: buscador «Buscar tarea» («Número, título o destinatario») y «Ordenar»: «Vencen primero» (por defecto en colas activas, sin fecha al final) o «Más recientes primero» (Todas). Los encabezados siguen sin ordenar. A 375 px «Ordenar» va dentro de «Más filtros». El texto buscado no va en la URL ni se guarda: se pierde al recargar. En el paso 1 no hay buscador, «Ordenar» ni conteos.

```
Operaciones                                                          [ Nueva tarea ]
Tareas   Órdenes de trabajo
╭────────────────────────────────────────────────────────────────────────────────────────╮
│ (Activas 18) (Mías 4) (Vencidas 3) (Vencen hoy 2) (Bloqueadas 1) (Todas 52)            │
│ ( Buscar: número, título o destinatario ) ( Más filtros ) ( Ordenar ) (Actualizar)     │
│ (Tipo: Instalación ×)  Limpiar filtros                    Orden: Vencen primero        │
│ TAREA                  ESTADO         PRIORIDAD  RESPONSABLE  DESTINATARIO   VENCE     │
│ Revisar caja de        (En progreso)  ↑ Alta     Técnico A    Cliente ej. 1  ⏰ Vencida │
│ distribución norte…                                           Suscriptor     · 30 dic  │
│ TSK-EJEMPLO-0012 · Visita de campo                                                     │
│ Confirmar pago         (Abierta)      Normal     Persona B    Cartera        Hoy ·     │
│ TSK-EJEMPLO-0013 · Cobranza                                   Área interna   3:00 p.m. │
│ 1–18 de 18 tareas                                    Filas: 20   ‹ 1 ›                 │
╰────────────────────────────────────────────────────────────────────────────────────────╯
```

## 4. Tabla (desde 768 px)

| Columna      | Contenido                                                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Tarea        | Título (enlace, máximo 2 líneas); debajo número en mono, sin partirse, y tipo. Toma el ancho sobrante                                    |
| Estado       | Insignia con icono y tono del mapa de §3.28, en una sola fuente compartida (sustituye `TASK_STATUS_VARIANTS`)                            |
| Prioridad    | «Urgente» en error, seminegrita, con icono de advertencia; «Alta» en peso medio con flecha arriba; «Normal» y «Baja» en texto secundario |
| Responsable  | `responsibleLabel`; sin nombre, «Responsable asignado». Nunca un identificador                                                           |
| Destinatario | Nombre y, debajo, su tipo; «—» si no hay                                                                                                 |
| Vence        | Gramática vigente; sin fecha, «Sin fecha»                                                                                                |

- El título largo se recorta con `line-clamp-2` y parte palabras sin espacios; completo en el nombre accesible y en el detalle.
- La fila entera abre el detalle (`onActivate`); el enlace del título es el control de teclado. Tareas terminadas: texto de celda neutro, sin opacidad.
- Sin el ancho mínimo `wide`. Si la tabla mide menos de 1000 px (container query; incluye 768 a 1279 px), «Prioridad» pasa bajo Estado y «Destinatario» bajo Tarea.

## 5. Tarjeta (bajo 768 px)

`DataList`: título, número y tipo, estado y prioridad, y Responsable, Destinatario (con su tipo) y Vence.

```
┌ 375 px ─────────────────────────┐
│ ≡  (barra superior)             │
│ Operaciones                     │
│ [ Nueva tarea ]                 │
│ Tareas  Órdenes de trabajo      │
│ (Activas 18)(Mías 4)(Vencid… →  │
│ ( Más filtros )  (Actualizar)   │
│ Orden: Vencen primero           │
│ ╭─────────────────────────────╮ │
│ │ Revisar caja de distribución│ │
│ │ del sector norte            │ │
│ │ TSK-EJEMPLO-0012 · Visita…  │ │
│ │ (En progreso)  ↑ Alta       │ │
│ │ Responsable   Técnico A     │ │
│ │ Destinatario  Cliente ej. 1 │ │
│ │               Suscriptor    │ │
│ │ Vence     ⏰ Vencida · 30 dic│ │
│ ╰─────────────────────────────╯ │
└─────────────────────────────────┘
```

Objetivo por medir, sin filtros activos: barra 64 + margen 16 + encabezado 88 + 24 + pestañas 44 + 24 + margen 16 + colas 44 + 12 + filtros 44 + 12 + orden 40 + 16 = 444. Con holgura: **la primera tarjeta empieza en y ≤ 500**.

## 6. Detalle (side peek `lg`)

Orden de arriba abajo: título completo con «número · tipo»; chips de estado, Vence y «Prioridad: {valor}»; aviso de resultado o error; tarjetas Datos clave (Responsable, Destinatario con su tipo, Vence con fecha y hora, Modo de ejecución, Prioridad, Creada), Descripción («Sin descripción»), Vínculos (Caso, Visita, Orden de trabajo; solo si existen o se pueden pedir) e Historial. Pie fijo: «Cerrar», «Más acciones» y la primaria.

```
╭ Revisar caja de distribución del sector norte            × ╮
│ TSK-EJEMPLO-0012 · Visita de campo                         │
│ (En progreso)  ⏰ Vencida · 30 dic  (Prioridad: Alta)      │
│ ╭ Datos clave ───────────────────────────────────────────╮ │
│ │ Responsable  Técnico A      Destinatario Cliente ej. 1 │ │
│ │ Vence  30 dic, 5:00 p.m.                 Suscriptor    │ │
│ │ Modo  Trabajo de campo   Prioridad Alta   Creada 28 dic│ │
│ ╰────────────────────────────────────────────────────────╯ │
│ Descripción   Sin descripción                              │
│ ╭ Vínculos ──────────────────────────────────────────────╮ │
│ │ Caso    TCK-EJEMPLO-0003                               │ │
│ │ Visita  Programada · 2 ene, 8:00 a.m.        Ver visita│ │
│ │ Orden   OTE-EJEMPLO-0007 (En progreso)     Abrir orden │ │
│ ╰────────────────────────────────────────────────────────╯ │
│ Historial  · En progreso  · Reasignada  · Creada           │
├────────────────────────────────────────────────────────────┤
│ ( Cerrar )             ( Más acciones ▾ ) [ Abrir orden ] │
╰────────────────────────────────────────────────────────────╯
```

### 6.1 Acciones por estado

Solo se pintan transiciones válidas (`tasks.service.ts:78-116`). `STATUS_TRANSITIONS` no se exporta: en el paso 1 el portal lleva una copia, con los destinos de quien ejecuta, y una prueba que recorre los 9 estados. Permisos:

- **T:** `operations.tasks.transition`. **A:** `…transition_assigned`, solo en tareas propias y sin Lista, Programada ni Cancelar.
- **G:** `operations.tasks.manage` (Editar, Reasignar). Reasignar exige además `users.read`.
- **V:** `wfm.schedule.manage` y `wfm.dispatch.read` (Pedir visita).

| Estado                      | Primaria (permiso)        | «Más acciones»: T o A                          | Solo T                                  | G y V                             |
| --------------------------- | ------------------------- | ---------------------------------------------- | --------------------------------------- | --------------------------------- |
| Abierta                     | Marcar en progreso (T, A) | Pasar a pendiente interno o externo · Bloquear | Marcar como lista · Cancelar tarea      | Pedir visita · Editar · Reasignar |
| Lista                       | Marcar en progreso (T, A) | Bloquear                                       | Marcar como programada · Cancelar tarea | Pedir visita · Editar · Reasignar |
| Programada                  | Marcar en progreso (T, A) | Bloquear                                       | Cancelar tarea                          | Pedir visita · Editar · Reasignar |
| En progreso                 | Resolver (T, A)           | Pasar a pendiente interno o externo · Bloquear | Cancelar tarea                          | Pedir visita · Editar · Reasignar |
| Pendiente interno o externo | Marcar en progreso (T, A) | Bloquear                                       | Marcar como lista · Cancelar tarea      | Pedir visita · Editar · Reasignar |
| Bloqueada                   | Marcar en progreso (T, A) | —                                              | Marcar como lista · Cancelar tarea      | Pedir visita · Editar · Reasignar |
| Resuelta · Cancelada        | Ninguna                   | —                                              | —                                       | —                                 |

Reglas que cambian la primaria:

1. **Orden abierta y visible:** la primaria es «Abrir orden» (cerrar la orden lleva la tarea a su estado final, ADR-068); la transición primaria baja al menú.
2. **Pedir visita** es primaria en Abierta o Lista si la tarea es programada o de campo y consta que no tiene visita; la transición baja al menú.
3. Sin permiso para la primaria no se sube otra acción a su lugar. Menú vacío: no se pinta. El pie tiene «Cerrar», salvo en móvil si ya lleva «Más acciones» y primaria (queda el ×); en tareas terminadas añade «Esta tarea está cerrada: ya no cambia de estado.»

«Más acciones» sigue el patrón de menú de §3.28 dentro del panel (popover manual anclado encima, teclado, foco y Escape), con «Resolver» en tono de éxito, «Bloquear» en advertencia y «Cancelar tarea» tras un separador, en peligro.

### 6.2 Confirmaciones

| Acción         | Diálogo                                                                                                                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cancelar tarea | «¿Cancelar «{número}»?» · «La tarea pasará a «Cancelada» y ya no podrá cambiar de estado.» · «Mantener la tarea» (foco inicial) / «Cancelar tarea» (peligro). Sin motivo                                                 |
| Bloquear       | «¿Bloquear esta tarea?» · «La tarea pasará a «Bloqueada» y quedará detenida hasta que se reanude.» · «Bloquear». Paso 2: «Motivo del bloqueo» obligatorio, de 10 a 500 caracteres, con el error común de `ConfirmDialog` |
| Resolver       | Directo, salvo visita u orden posible: «¿Resolver «{número}»?» con el aviso siguiente                                                                                                                                    |
| Resto          | Directo                                                                                                                                                                                                                  |

**Visita u orden abierta al resolver o cancelar (D2):** se permite y el diálogo lo dice: «La visita y la orden de esta tarea siguen abiertas. {Resolver/Cancelar} la tarea no las cierra; si la orden se cierra después, actualizará el estado de la tarea.», con «Abrir orden» o «Ver visita». Si solo consta una, se nombra solo esa: «La visita de esta tarea sigue abierta. {Resolver/Cancelar} la tarea no la cierra.» o «La orden de trabajo de esta tarea sigue abierta. {Resolver/Cancelar} la tarea no la cierra; si se cierra después, actualizará el estado de la tarea.» Si el tipo admite visita y no se pueden consultar: «Si tiene una visita o una orden abierta, seguirán abiertas.»

### 6.3 Editar, reasignar, visita, orden, caso e historial

- **Editar:** formulario dentro del mismo panel (título, descripción, prioridad, destinatario, vencimiento solo con «Con fecha límite»). «Guardar cambios» / «Descartar», con aviso si se sale con cambios. No edita tipo, modo ni responsable. Límite conocido: sin control de edición simultánea ni registro en el historial.
- **Reasignar:** diálogo con «Nuevo responsable» y «Motivo (opcional)», hasta 500 caracteres. Un rechazo de la API se muestra en el diálogo.
- **Pedir visita:** solo si el tipo la admite (no Cobranza, Trámite administrativo ni Revisión), la tarea es programada o de campo, no está terminada y no consta visita abierta. Menú «Agendar ahora» / «Enviar a pendientes»; usa `createTaskVisitRequestAndRoute`, que reutiliza la solicitud si ya hay trabajo activo.
- **Visita, orden y caso:** un solo `GET /tasks/:id/links` (paso 2; sustituye las tres consultas del paso 1). Ven el resumen quien es responsable de la tarea y quien tiene el permiso completo; la orden, también quien puede abrirla (D4). Solo es enlace lo que se puede abrir. Visita con su estado y la fecha vigente; orden no anulada sin terminar o, si no hay, la más reciente, con «Ver las {n} órdenes» si hay más; caso con número o «Caso vinculado». Si no se puede ver, la fila no se pinta; si no se pudo consultar, se avisa y se reintenta solo ese bloque. Ninguno de los dos casos afirma que no exista ni ofrece «Pedir visita».
- **Historial:** una sola lista, de lo más reciente a lo más antiguo; reemplaza «Timeline» e «Historial de reasignaciones». `LifecycleTimeline` con «Más reciente», nombre accesible, carga y error de §3.28. «Reasignada» muestra motivo, fecha y, en el paso 2, los nombres; «Bloqueada», su motivo. Un autor sin nombre se omite.
- **Nombres en paso 1:** el de la fila ya cargada (se conserva tras cambiar el estado); si la responsable es la persona de la sesión, «Tú»; si no, «Responsable asignado».

## 7. Estados y copy

| Estado                      | Pantalla                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Primera vez (E1)            | «Aún no hay tareas» · «Cuando se cree una tarea, aparecerá aquí con su estado y su fecha de vencimiento.»; «Nueva tarea» si puede crear                                  |
| Cola vacía                  | «No hay tareas en esta cola» · «Las demás están en «Todas».» · «Ver todas». En Mías: «No tienes tareas asignadas»                                                        |
| Filtros sin resultados (E2) | «No hay tareas con estos filtros» · «Limpiar filtros»                                                                                                                    |
| Caso sin resultados (E3)    | «No hay tareas para ese caso» · «Limpia los filtros para ver todas las tareas.»                                                                                          |
| Carga                       | Filas o tarjetas esqueleto; en el detalle, esqueleto por bloque                                                                                                          |
| Error de la lista           | «No pudimos cargar la información» · «Reintentar»: `ErrorState` sin datos; con datos se conservan y se avisa encima                                                      |
| Error de un bloque          | «No pudimos consultar la visita» (o la orden, o el historial) · «Reintentar»; el resto sigue usable                                                                      |
| Enlace roto (E7)            | «No pudimos abrir esta tarea» · «Ver todas las tareas»                                                                                                                   |
| Sin permiso                 | Pestaña oculta; por dirección directa, «No tienes acceso a las tareas»                                                                                                   |
| Cambio de estado            | «Estado cambiado» · «La tarea pasó de «X» a «Y».» Error: «No pudimos cambiar el estado» · «No se cambió nada: la tarea sigue en «X». Inténtalo de nuevo.» · «Reintentar» |
| Otros éxitos                | «Cambios guardados.» · «Tarea reasignada.» · «Visita solicitada.»                                                                                                        |

Vocabulario: «Historial» (no «Timeline»), «Trámite administrativo» (no «Backoffice»), «Caso» (no «Ticket»), «Orden de trabajo» (D6 de [acciones de órdenes](2027-01-01-mod11-acciones-ordenes-ux.md)), «Responsable asignado». Los diálogos no muestran identificadores ni valores internos; un error 400 de la API se traduce, no se repite.

## 8. Contrato del paso 2 (dueño: sr-backend)

| Regla de pantalla                       | Dato que falta                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Pedir una cola                          | Parámetro de cola en `GET /tasks`; sin él, la respuesta no cambia                                                     |
| Conteo por cola                         | Conteos relativos al alcance de quien consulta, con el mismo criterio que el listado                                  |
| Vencidas y Vencen hoy                   | Corte por día en la zona de la empresa                                                                                |
| Buscar                                  | Texto sobre número, título y etiqueta del destinatario, dentro del alcance; sin distinguir mayúsculas ni tildes       |
| Ordenar por vencimiento                 | `dueAt` en la lista blanca de orden, sin fecha al final                                                               |
| Filtrar por prioridad y por vencimiento | Filtros de prioridad y de rango de vencimiento en el listado                                                          |
| Destinos válidos                        | Una sola fuente compartida o expuesta por la API (con fe-platform)                                                    |
| Nombre del responsable                  | `responsibleLabel` en detalle, cambio de estado, reasignación y edición                                               |
| Historial con nombres                   | Etiqueta del autor y de responsables anterior y nuevo                                                                 |
| Motivo de bloqueo                       | Guardar `notes` y devolverlo en el historial                                                                          |
| Visita y orden para quien ejecuta       | Resumen (estado, fecha, número) dentro de la tarea, sin exigir `wfm.dispatch.read` (D4); requiere revisión de sec-eng |
| Número del caso                         | Etiqueta del caso en la tarea, según el permiso de lectura de casos                                                   |

## 9. Criterios de aceptación

| #     | Paso | Criterio verificable                                                                                                                       |
| ----- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| CA-1  | 1    | A 1440×900, con un título de 200 caracteres, las 6 columnas quedan visibles; ahí, a 1280 y a 768 px `scrollWidth` es igual a `clientWidth` |
| CA-2  | 1    | A 1440×900 se ven al menos 7 filas con títulos de una línea y 6 con títulos de dos                                                         |
| CA-3  | 1    | El número de tarea ocupa una línea; un clic en cualquier celda abre su detalle                                                             |
| CA-4  | 1    | A 375×812 no hay desplazamiento lateral de página y la primera tarjeta empieza en y ≤ 500                                                  |
| CA-5  | 1    | Colas, filtros, página, tamaño y detalle quedan en la URL y sobreviven a recargar; `?ticketId=` sigue filtrando                            |
| CA-6  | 1    | Prueba por estado × permiso (9 estados; T, A, G, V y sin permisos): se pintan exactamente las acciones de §6.1                             |
| CA-7  | 1    | Ninguna acción o consulta ofrecida produce un 400 o 403 previsible                                                                         |
| CA-8  | 1    | En bandeja y detalle no aparece ningún UUID ni valor interno, tampoco al abrir por enlace o tras cambiar el estado                         |
| CA-9  | 1    | Resolver o cancelar con visita u orden abierta muestra el aviso de §6.2                                                                    |
| CA-10 | 1    | Una tarea de campo sin visita permite pedirla desde su detalle                                                                             |
| CA-11 | 1    | Todo se opera con teclado, el foco vuelve a la fila al cerrar y axe no reporta violaciones en claro ni oscuro                              |
| CA-12 | 2    | El conteo de cada cola coincide con su total (una prueba de integración por cola), sin tareas de otro tenant ni fuera del alcance          |
| CA-13 | 2    | Sin parámetros abre «Activas» y el listado sin cola responde igual que hoy a los demás consumidores                                        |
| CA-14 | 2    | El motivo escrito aparece en el historial al volver a abrir la tarea                                                                       |

Reglas visuales del dueño: superficies a 24 px, controles a 16 px, botones y chips en píldora. Solo primitives existentes de `@iwana/ui`.

## 10. Decisiones

Resueltas el 2027-01-01 por el usuario, con la recomendación.

| #   | Decisión                                                                               | Recomendación                                                                                  |
| --- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| D1  | Cola por defecto en el paso 2                                                          | «Activas», como en órdenes; «Mías» queda a un clic                                             |
| D2  | Resolver o cancelar con visita u orden abierta                                         | Permitir con aviso; impedirlo exige una regla de servidor y bloquea casos legítimos            |
| D3  | Cambiar el menú único «Cambiar estado», ya aprobado, por una primaria y «Más acciones» | Sí: el paso habitual queda a un clic y caben en el mismo menú editar, reasignar y pedir visita |
| D4  | Que quien ejecuta vea visita y orden de sus tareas (amplía un perfil reducido)         | Sí, como resumen de solo lectura en el paso 2, tras revisión de sec-eng                        |
