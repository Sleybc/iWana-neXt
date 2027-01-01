# INFORME — MOD11 · Bandeja y detalle de tareas · v1.0

**Fecha:** 2027-01-01 · **Autor:** AI-EM-ARCH
**Spec:** [2027-01-01-mod11-bandeja-tareas-ux](../specs/2027-01-01-mod11-bandeja-tareas-ux.md) (aprobada por el usuario) · **Planes:** [paso 1, portal](../plans/2027-01-01-mod11-bandeja-tareas.md) · [paso 2, servidor y pantallas](../plans/2027-01-01-mod11-bandeja-tareas-api.md)
**Veredicto:** paso 1 en git (commit local `592c0f49`, que incluye también la entrega A de órdenes). Paso 2 (servidor y pantallas) en `4f150acd`. Publicado en `main`; G6.5 GO el 2027-01-01: corrida de CI [53208787222](https://github.com/Sleybc/iWana-neXt/actions/runs/53208787222) sobre `1b743f1c`, 23 de 23 jobs en verde. Instalada en el estable el 2027-01-01 (`c2877cfc` → `1b743f1c`, migración 256, unos 5 s sin servicio). CA-11 92/93: falla C7 porque Docker no puede leer entero el log de nginx (bytes nulos); con `--tail` no aparece ninguna IP de Docker. Falta recorrerlo con sesión y datos reales.

---

## 1. Paso 1: qué cambió

| Antes                                                          | Después                                                                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Siete columnas; número, título y tipo por separado             | Seis: Tarea (con número y tipo debajo), Estado, Prioridad, Responsable, Destinatario y Vence. En pantallas estrechas se pliegan dos; en móvil, tarjetas |
| Tres selectores y un campo que pedía el identificador del caso | Colas Todas, Mías, En progreso y Bloqueadas; «Más filtros» en panel lateral; el caso se ve como chip                                                    |
| Elegir 50 filas seguía mostrando 20                            | El tamaño de página de la URL manda                                                                                                                     |
| Un botón por cada transición                                   | Una acción primaria y «Más acciones», según estado, permisos, visita y orden                                                                            |
| Resolver o cancelar sin avisar                                 | Aviso si la visita o la orden sigue abierta, con su enlace                                                                                              |
| Sin edición, reasignación ni visita desde el detalle           | Editar, reasignar y pedir visita, cada una con su permiso                                                                                               |
| Historial y reasignaciones en dos listas                       | Una sola lista, que dice a qué estado pasó la tarea                                                                                                     |
| Pestaña «Órdenes de ejecución»                                 | «Órdenes de trabajo» (D6 de la spec de órdenes)                                                                                                         |

La lógica de acciones es una función pura: `apps/portal/src/components/operations/task-detail-actions.ts`.

## 2. Paso 1: evidencia

| Gate                                                        | Resultado                                                                                                       |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `src/components/operations`, sin caché                      | 61 suites, 1237 pruebas, 0 omitidas. Línea base: 56, 1039 y 0. El total incluye cambios de la sesión de órdenes |
| Solo tareas y marco del módulo                              | 17 suites, 263 pruebas                                                                                          |
| `src/architecture` y guarda de mocks estables               | 9 de 9 y 1 de 1                                                                                                 |
| Lint y typecheck de `@iwana/portal`                         | 0 errores (30 avisos, ninguno en tareas) y correcto                                                             |
| E2E nuevo `portal-tareas-bandeja-detalle.spec.ts`           | 15 de 15; repetido tres veces, 45 de 45                                                                         |
| Los cinco E2E que tocan tareas                              | 73 de 78; los 5 rojos son casos de órdenes, en construcción en otra sesión                                      |
| Revisión de expectativas cambiadas (`test-change-reviewer`) | Ninguna regresión tapada; los siete huecos de cobertura quedaron cubiertos                                      |

Criterios medidos en navegador:

| CA                  | Medida                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| CA-1                | Sin desborde a 1440, 1280, 1024 y 768 px con un título de 200 caracteres                                    |
| CA-2                | A 1440×900, 9 filas de una línea (se piden 7) y 7 con título de dos líneas (se piden 6)                     |
| CA-4                | A 375×812 sin desborde; primera tarjeta en y = 363 (límite 500)                                             |
| CA-3 y CA-5 a CA-10 | Cumplen                                                                                                     |
| CA-11               | Teclado, foco y axe en claro y oscuro cumplen; el hallazgo del buscador compartido se corrigió después (§4) |

La primera vuelta dio NO-GO: menú sin anclar, tarjetas sin relleno, 6 filas visibles, tamaño de página ignorado y foco perdido al editar. Todo se corrigió y se volvió a medir.

## 3. Paso 1: diferencias con la spec

- Sin permiso se lee «No tienes acceso a esta sección», no el texto de §7: lo pinta `PagePermissionGate`, común a todo el portal.
- La fila «Visita» muestra el estado sin la fecha de la cita, porque el listado de solicitudes no la trae (paso 2).
- §6.1 y §6.2 se precisaron al construir: «Cerrar» se oculta del pie en móvil si no cabe (queda el ×), y el aviso nombra solo lo que consta abierto.

## 4. Paso 2: servidor y pantallas

| Qué                   | Cómo quedó                                                                                                                                                                                                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colas                 | Activas (por defecto), Mías, Vencidas, Vencen hoy, Bloqueadas y Todas, con conteo. Un solo predicado para listado y conteo; los días son los de la empresa                                                                                                                       |
| Búsqueda              | `POST /tasks/search`: número, título o destinatario, sin distinguir mayúsculas ni tildes. El texto va en el cuerpo, no en la URL ni en el navegador. Una tarea cuyo destinatario o expediente de origen tiene los datos bloqueados solo se encuentra por su número; límite en §5 |
| Orden y filtros       | «Vencen primero» o «Más recientes primero»; Prioridad y Vence                                                                                                                                                                                                                    |
| Nombres               | Responsable, autor y responsables anterior y nuevo: solo nombre y apellido, nunca el correo, tampoco en el listado                                                                                                                                                               |
| Motivo de bloqueo     | Obligatorio en pantalla (10 a 500 caracteres); se guarda en el evento, se lee en el historial y el borrado del titular lo elimina                                                                                                                                                |
| Visita, orden y caso  | `GET /tasks/:id/links` sustituye tres consultas; cada bloque dice si existe, no existe, no se puede ver o no se pudo consultar                                                                                                                                                   |
| Cambios simultáneos   | Cambiar de estado, editar, reasignar, vincular y cerrar la orden (esto último, en `execution-orders.service.ts`, de órdenes) bloquean la fila: antes podían reabrir una tarea recién resuelta o reponer textos viejos (reproducido en PostgreSQL antes de corregirlo)            |
| Edición               | Validar al destinatario interno ya no abre una segunda conexión; cambiar de tipo de destinatario exige indicarlo                                                                                                                                                                 |
| Componente compartido | `ListToolbar`: elegir en «Ordenar» devuelve el foco a su botón; también en el catálogo de planes y en las empresas de la consola web                                                                                                                                             |

Sin migración. Las condiciones de seguridad C1-1 a C11-12 están en el plan, con las decisiones tomadas sobre ellas.

**Cambios en la spec después de aprobada**

| Cambio                                                                                                           | Motivo                                                        | Confirmado |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------- |
| La búsqueda no distingue tildes                                                                                  | Pedido del usuario                                            | Sí         |
| El motivo de bloqueo exige al menos 10 caracteres (solo había un máximo de 500)                                  | El mismo mínimo que usan los demás motivos de `ConfirmDialog` | Sí         |
| El texto buscado se pierde al recargar                                                                           | Seguridad (C6-8): puede ser el nombre de un cliente           | Sí         |
| Elegir un estado o responsable que la cola no puede contener pasa a «Todas»                                      | Evita una lista siempre vacía                                 | Sí         |
| En celular, «Ordenar» va dentro de «Más filtros»                                                                 | Espacio                                                       | Sí         |
| Vínculos en una sola consulta: también ve el resumen el responsable de la tarea, y una consulta fallida se avisa | D4 aprobada y condiciones C11                                 | Sí         |

| Gate                                        | Resultado                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Suite unitaria de la API                    | 827 suites y 13 096 pruebas, 11 omitidas (CI de `81eef3ef`: 817, 12 763 y 11). Un rojo, `log-error-safety`, corregido y repetido; la suite completa no se repitió. Incluye lo de órdenes                                                                                                                                                                                                                                                                               |
| `@iwana/shared`                             | 90 suites, 1192 pruebas                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Integración de tareas en PostgreSQL         | 4 suites, 87 pruebas, 0 omitidas: cada cola en los cuatro alcances, con señuelos de otro tenant (CA-12); respuesta sin parámetros nuevos (CA-13); motivo en el historial y ausente tras el borrado (CA-14)                                                                                                                                                                                                                                                             |
| Borrado del titular en PostgreSQL           | 17 suites, 351 pruebas; `retention-expiry-queue` omitida por su propia guarda                                                                                                                                                                                                                                                                                                                                                                                          |
| Compilación, tipos, lint, guardas, arranque | Correctos; el arranque compila el grafo completo de Nest                                                                                                                                                                                                                                                                                                                                                                                                               |
| Cobertura de los archivos del servidor      | Líneas: 87,8 % a 100 %, unitarias e integración unidas (`jest --coverage`, por `gate-verifier`). `task-assignment.service.ts` tenía 5 de 10 ramas; ahora 10 de 10                                                                                                                                                                                                                                                                                                      |
| Búsqueda con 20 000 tareas                  | 0,37 a 0,42 s por llamada, medida con un guion temporal no versionado en la base `test`; el plegado de tildes cuesta unas cuatro veces más que sin él                                                                                                                                                                                                                                                                                                                  |
| Revisiones independientes                   | Seguridad: GO en servidor y portal. Boundaries: GO. Contratos y pruebas: sin regresiones; sus hallazgos quedaron corregidos                                                                                                                                                                                                                                                                                                                                            |
| Navegador                                   | `portal-tareas-bandeja-detalle` 40 de 40 (CA-1 a CA-14), y 167 casos vecinos (órdenes, visitas, zona horaria, paginación, planes), con la API simulada. Sin desbordes de 320 a 1440 px; a 375 px la primera tarjeta empieza en y = 415 (límite 500); axe sin violaciones en claro y oscuro; «Más acciones» no se mueve al cargar. `e2e/r41-shards.json`: portal 93 specs y 1391 aprobadas. Capturas a 1440, 768 y 375 px en claro y oscuro, revisadas y no versionadas |

## 5. Atajos y deuda

| Tipo                  | Detalle                                                                                                                                                                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Atajo                 | `task-search.ts`: el límite de 3 s es por sentencia, no por petición. Poner un plazo total si el volumen crece (medido con 20 000 tareas)                                                                                                                                     |
| Índice                | `execution_orders.task_id` no tiene índice y `/links` filtra por esa columna. Medir si crece el volumen de órdenes                                                                                                                                                            |
| Menor                 | A 320 px, «Marcar en progreso» ocupa dos líneas ajustadas al alto del botón; se lee y no se corta. Sin probar con el espaciado de texto de WCAG 1.4.12                                                                                                                        |
| Privacidad            | Límite de la búsqueda: una tarea nacida del caso de un cliente bloqueado, con su nombre escrito en el título, aún se encuentra por texto; `GET /tasks` ya muestra ese título. Resolver los dos juntos                                                                         |
| Privacidad            | Un texto que se guarda justo después de un borrado del titular queda sin borrar. Común a cualquier texto nuevo                                                                                                                                                                |
| Concurrencia          | Anterior: borrar a un titular mientras se cierra su instalación puede cancelar una de las dos operaciones (se revierte entera). `crm-personal-data-erasure.adapter.ts` toma el caso antes que la orden; el cierre, al revés                                                   |
| Seguridad             | Anteriores: nombres de clientes en la URL de las búsquedas de casos y expedientes; `link-schedule-event` y `link-work-order` aceptan cualquier identificador, y el borrado del titular usa esas columnas como vínculo                                                         |
| Accesibilidad         | Corregido el 2027-01-01 en `packages/ui`: el `listbox` sin opciones del `Combobox` y el foco de «Reintentar», también en los cajones laterales (contrato visual §3.41.1, v2.70 y v2.71)                                                                                       |
| Componente compartido | `OperationalSidePeek` no da el contenedor de portal a su pie, y `DropdownMenu` no se ancla si su contenido va antes que el botón. El detalle lo resuelve pintando el pie desde el cuerpo. El cierre doble con Escape quedó corregido en `DropdownMenu` (entrega B de órdenes) |
| Dato interno          | `visit-request-origin-orchestration.ts` guarda el identificador de la tarea en la etiqueta de origen de la solicitud                                                                                                                                                          |
| Menor                 | En móvil, la cuarta cola se corta sin indicar que la fila se desplaza                                                                                                                                                                                                         |

## 6. Pendiente

1. Recorrer en el estable colas, búsqueda, bloqueo y vínculos. La revisión `docs-governance` se hizo el 2027-01-01; sus hallazgos quedaron corregidos o recogidos aquí.

**No verificado:** las pantallas contra la API real y con datos reales, lector de pantalla, otros navegadores ni la suite E2E completa. **Riesgo:** el primer uso conjunto de pantallas y servidor será en el entorno estable; conviene recorrer ahí colas, búsqueda, bloqueo y vínculos.
