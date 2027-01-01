# INFORME — MOD11 · Bandeja y detalle de tareas · v1.0

**Fecha:** 2027-01-01 · **Autor:** AI-EM-ARCH
**Spec:** [2027-01-01-mod11-bandeja-tareas-ux](../specs/2027-01-01-mod11-bandeja-tareas-ux.md) (aprobada por el usuario) · **Plan:** [2027-01-01-mod11-bandeja-tareas](../plans/2027-01-01-mod11-bandeja-tareas.md)
**Veredicto:** paso 1 (solo portal) construido y verificado en local con la API simulada. Sin commit: faltan el commit, la corrida de CI y G6.5. El paso 2 (API) no ha empezado.

---

## 1. Qué cambió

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

## 2. Evidencia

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

## 3. Diferencias con la spec

- Sin permiso se lee «No tienes acceso a esta sección», no el texto de §7: lo pinta `PagePermissionGate`, común a todo el portal.
- La fila «Visita» muestra el estado sin la fecha de la cita, porque el listado de solicitudes no la trae (paso 2).
- §6.1 y §6.2 se precisaron al construir: «Cerrar» se oculta del pie en móvil si no cabe (queda el ×), y el aviso nombra solo lo que consta abierto.

## 4. Atajos y deuda

| Tipo                  | Detalle                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Atajo                 | `task-detail-actions.ts` copia las transiciones de la API; la fuente única llega con el paso 2                                                                                                                                                                                                                                            |
| Atajo                 | `use-task-detail-data.ts` cuenta una visita agendada como abierta aunque su cita haya terminado, hasta tener el resumen de visita del paso 2                                                                                                                                                                                              |
| Accesibilidad         | Corregido el 2027-01-01 en `packages/ui`: el `listbox` sin opciones del `Combobox` y el foco de «Reintentar», también en los cajones laterales (contrato visual §3.41.1, v2.70 y v2.71)                                                                                                                                                   |
| Componente compartido | `OperationalSidePeek` no da el contenedor de portal a su pie, y `DropdownMenu` no se ancla si su contenido va antes que el botón. El detalle lo resuelve pintando el pie desde el cuerpo. Además, Escape con un `DropdownMenu` abierto dentro del panel cierra los dos (`layer-stack.ts`); `TaskActionMenu.tsx` lo evita parando la tecla |
| Dato interno          | `visit-request-origin-orchestration.ts` guarda el identificador de la tarea en la etiqueta de origen de la solicitud                                                                                                                                                                                                                      |
| Menor                 | En móvil, la cuarta cola se corta sin indicar que la fila se desplaza                                                                                                                                                                                                                                                                     |

## 5. Pendiente

1. Commit, cuando lo pida el usuario.
2. `e2e/r41-shards.json` ya suma las pruebas de tareas y de órdenes; se confirma en CI.
3. Paso 2 (spec §8, CA-12 a CA-14), con plan propio. Los cambios previos de la API ya están en git (`14e53705`); espera la confirmación del usuario.
4. Revisión `docs-governance` y G6.5, al cerrar la fase.

**No verificado:** nada se probó contra la API real ni con datos reales, y no se corrió la suite E2E completa. **Riesgo:** si la API cambia una transición antes del paso 2, el detalle podría ofrecer una acción que la API rechace.
