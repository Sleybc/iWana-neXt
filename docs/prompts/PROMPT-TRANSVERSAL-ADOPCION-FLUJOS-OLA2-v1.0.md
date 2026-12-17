# PROMPT — Adopción de flujos, ola 2: festivos en Mes

**Versión:** 1.0 · **Fecha:** 2026-12-16 · **Emitido por:** AI-EM-ARCH · **Plan:** [`2026-12-16-adopcion-de-flujos.md`](../plans/2026-12-16-adopcion-de-flujos.md) (aprobado) · **Base:** `ee298495`

Rige `AGENTS.md`. Cada agente lee antes las skills de su fila del dispatch. Las olas 2, 3 y 4 avanzan a la vez en la misma carpeta.

## Reglas para todos

- Sin commit, push, stash, reset, clean, ramas ni migraciones: si una migración hace falta, parar y avisar. No tocar los cambios ajenos de `apps/api/src/modules/crm` (`attributions/tests/attributions.service.spec.ts` y dos DTO de `expedientes`).
- Cada agente escribe solo sus archivos propios. Si necesita otro, lo pide en el retorno. **Archivos comunes con dueño único:**

| Archivo                                  | Dueño                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------- |
| `apps/portal/src/lib/api-client.ts`      | 2A; cuando 2A termina, 3C. La ola 4 no lo toca                                  |
| `packages/shared/src/index.ts`           | 2A. 3B escribe en `packages/shared/src/commercial/`, que tiene su propio índice |
| `packages/ui/src/index.ts`               | 4B                                                                              |
| Contrato del design system               | `ds-owner` (3A y 4A, un solo agente)                                            |
| `e2e/` y `e2e/r41-shards.json`           | `sr-qa`, un solo agente para las tres olas                                      |
| `ui-reuse.exceptions.json` del portal    | 2B                                                                              |
| `ui-reuse.baseline.json`, informe y plan | Orquestador, al cerrar cada ola                                                 |

- Todo comando de pruebas, typecheck, lint, build o E2E corre con `flock <cerrojo> <comando>` (la ruta la da el despacho), para que nunca haya dos a la vez, y con `--maxWorkers=2` como máximo. Solo los archivos afectados. Los builds de Next van fuera de `apps/*/.next`.
- Contrato congelado: si un valor no compila o rompe AA, se responde `[BLOQUEO]` y no se improvisa.
- Un bugfix deja una prueba que falla sin él. Un texto ya probado se cambia con su prueba.
- Retorno, de 25 líneas como máximo: archivos tocados, comandos con conteo real, criterios cubiertos, lo omitido y lo no verificado.

## Decisiones de la definición

- **Ruta:** `GET /wfm/calendar-closures?from&to&organizationSiteId?` con `@Permissions(WFM_SCHEDULE_READ)`. Es la única ampliación de lectura de la ola y la revisa `sec-eng` (bloque 2S).
- **Respuesta:** `{ data: [{ date, name }] }`, una fila por fecha y en orden. Solo cierres (`isOpen = false`): una apertura extraordinaria no se marca.
- **Rango:** fechas `AAAA-MM-DD` reales, `from <= to`, 62 días como máximo contando ambos extremos; si no, 400.
- **Regla única:** la coincidencia de `findHolidayBlackout` se extrae a una función pura que usan la lectura nueva y el resolver.
- **Fuente en pantalla:** Día, Semana, Mes y la lista del celular toman los festivos de la lectura nueva. `operating-window/resolve` queda solo para el horario.
- **Hora de las PQR: no se toca.** `AssuranceCreateTicketForm` fija Bogotá por la spec aprobada [`2026-11-29-mod10-pqr-resolucion-registro.md`](../specs/2026-11-29-mod10-pqr-resolucion-registro.md) §3.7 («Hora legal de Colombia», no configurable), y `sla.service.ts` calcula el plazo con esa hora. Cambiarla pide una decisión del dueño, no un arreglo.

## Criterios de aceptación

1. Con `wfm.schedule.read` y sin `wfm.planning.read`, Mes, Semana y Día marcan los cierres y festivos que cargó la empresa, con su nombre.
2. Mes hace una sola lectura por rango visible, no una por día.
3. Sin sede filtrada se marcan los cierres de toda la empresa; con sede, también los suyos. Se sigue la precedencia de `operating-window-resolver.service.ts`.
4. El rango tiene tope en el servidor, las fechas son civiles de la empresa y la respuesta solo lleva fecha y nombre. Sin la clave, 403; los cierres de otra empresa no salen nunca.
5. Si la lectura falla, la agenda sigue usable y lo dice; nunca aparenta que no hay festivos.
6. Inicio decide si pide la zona con `COMPANY_ZONE_READ_PERMISSIONS`, no con 2 claves copiadas. No se añade ninguna clave a esa lista.
7. Un recurrente guardado con otro año sale en el año pedido, también si el rango cruza diciembre y enero; el 29 de febrero, solo en bisiesto. Para cada fecha, la lectura nueva y el resolver coinciden en si hay cierre y en su nombre.
8. Mes cubre sus 42 celdas, incluidos los días de otro mes.
9. Día muestra todo evento aunque su responsable no esté en el directorio cargado (sin `wfm.planning.read` no se carga). Filas: responsables visibles más los asignados de los eventos. El propio usuario sale con su nombre; otro, «Responsable no disponible», numerado si hay varios. Sin eventos ni responsables: «Sin eventos en el rango». La prueba falla sin el arreglo.
10. Nadie importa `CoverageMap` antes de borrarlo, y sale también lo que solo él usaba (estilos, tipos, imágenes).
11. E2E: con un cierre cargado, Mes lo muestra; con `wfm.schedule.read` solo, Día muestra la visita asignada. Se amplía un spec de Agenda existente.

## Bloques

| Bloque               | Encargo                                                                                                                                                                                                                                                                                  | Archivos propios                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **2A** `sr-backend`  | Lectura por rango en `wfm` con `WFM_SCHEDULE_READ`, sin permiso nuevo; los datos llegan por el puerto de `organization`, sin leer sus tablas. Contrato en `@iwana/shared`, OpenAPI y función del portal. CA 1 a 4 y 7 en servidor, y las instantáneas de rutas de `access-control/tests` | `apps/api/src/modules/wfm`, puerto de `organization`, `packages/shared`, `apps/portal/src/lib/api-client.ts` |
| **2S** `sec-eng`     | Revisar 2A: quién pasa a leer los cierres, qué datos salen, aislamiento entre empresas y ADR-120                                                                                                                                                                                         | Solo lectura                                                                                                 |
| **2B** `fe-platform` | CA 1, 2, 5, 6 y 8 a 10 en pantalla (`MonthGrid` ya acepta `holidays`; `DashboardClient.tsx:1328`). Borrar `CoverageMap`, su envoltorio, su spec y su excepción                                                                                                                           | `components/scheduling/`, `components/dashboard/`, `settings/CoverageMap*`                                   |
| **2C** `sr-qa`       | Spec propia de `CalendarGrid`, `DragHandle`, `AgendaDayList`, `MonthGrid` y `DraftEventBlock`, con 80 % o más por componente. Los defectos se reportan, no se corrigen                                                                                                                   | Los cinco specs nuevos en `packages/ui/src/components/`                                                      |

Orden: (2A ∥ 2C) → (2S ∥ 2B) → E2E → «Cierre común» del plan.
