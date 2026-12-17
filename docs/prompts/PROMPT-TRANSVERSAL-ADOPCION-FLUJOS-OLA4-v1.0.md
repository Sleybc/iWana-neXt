# PROMPT — Adopción de flujos, ola 4: Red como página

**Versión:** 1.0 · **Fecha:** 2026-12-16 · **Emitido por:** AI-EM-ARCH · **Plan:** [`2026-12-16-adopcion-de-flujos.md`](../plans/2026-12-16-adopcion-de-flujos.md) (aprobado)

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

## Alcance y criterios de aceptación

Los fija la [spec de diferidos](../specs/2026-12-13-lenguaje-visual-diferidos-red-tareas.md) v1.2, con sus decisiones D2-1 a D3-2:

- §2 «Nueva red IPv4» como página y edición en `Dialog md`: CA-RD-01 a CA-RD-17.
- §3 «Regularizar» como página con `ConfirmDialog` y motivo: CA-RG-01 a CA-RG-16.
- Guardia de salida conectada en el buscador y en «Cerrar sesión» del portal, como ya hace la consola: con cambios sin guardar, piden confirmación.
- `NetworkAddressCell` y `ProvisioningStatusBadge` de §3.29, con un solo mapa de estados en `@iwana/ui`, sustituyen a los duplicados de `SubscriberTechnicalServiceSection.tsx` y `ExecutionOrderProvisioningPanel.tsx`.

Los payloads a la API no cambian. Sin escritura en routers.

## Bloques

| Bloque               | Encargo                                                                                  | Archivos propios                                                                                                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **4A** `ds-owner`    | API cerrada de las dos piezas: props, mapa de estados, tonos, iconos y textos            | Contrato                                                                                                                                                                                                                              |
| **4B** `fe-platform` | Todo el alcance. Empieza por la guardia y la página de red; las piezas, cuando 4A cierre | `components/network/`, `app/dashboard/network/`, `components/search/`, `layout/DropdownUser.tsx`, `SubscriberTechnicalServiceSection.tsx`, `ExecutionOrderProvisioningPanel.tsx`, las dos piezas nuevas y `index.ts` de `packages/ui` |

La guardia del botón «atrás» se comprueba en navegador: hasta ahora solo se probó en jsdom.

Orden: (4A ∥ 4B) → E2E → «Cierre común» del plan.
