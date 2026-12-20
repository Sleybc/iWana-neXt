# PROMPT — Estilo suave, ola 1: piezas compartidas

**Versión:** 1.0 · **Fecha:** 2026-12-20 · **Emitido por:** AI-EM-ARCH · **Plan:** [`2026-12-20-estilo-suave-y-tablero-oportunidades.md`](../plans/2026-12-20-estilo-suave-y-tablero-oportunidades.md) (aprobado el 2026-12-20, «Aprobar y lanzar»; «Ola 1, detalle» fija alcance y criterios de aceptación CA-1 a CA-5)

Rige `AGENTS.md`. Contrato congelado: [`2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) v2.53; si hay que cambiarlo, `[BLOQUEO]` y parar. Cada agente lee antes las skills de su fila del dispatch.

## Reglas para todos

- Carpeta compartida: no tocar los cambios ajenos de `apps/api/src/modules/crm`. Sin commit, stash, ramas ni push.
- Pruebas en serie, con `--maxWorkers=2`. Una expectativa existente solo cambia si v2.53 lo exige, y se dice cuál regla.
- P1 resuelta: el botón secundario lleva borde `iwana-primary` al 25 %, como v0.1.1.
- Ninguna pantalla se rediseña en esta ola: solo tokens, primitives y sus specs.
- DoR: v2.53 presente en el contrato y `main` sin cambios en `packages/ui`. Si falta, `[BLOQUEO]`.
- Marcadores exactos: `[BLOQUEO]`, `[CONSULTA]`, `[DESEMPATE]`.
- Retorno, de 25 líneas como máximo: archivos tocados, comandos con conteo real, CA cubiertos, lo omitido y lo no verificado.

## Bloques

| Bloque               | Encargo                                                                                                                                                                                                                                                                                                                                                              | No cierra si                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **1A** `fe-platform` | Primero llenar «Línea base de pruebas» del plan (skill `iwana-test-evidence`). Luego aplicar la lista «Primitives para fe-platform» de v2.53: tokens en `globals.css`, `lib/field.ts`, `Button`, encabezado de `Table`, `Card`, `MetricCard`, `DataList`, `PulseStrip`, `StackedBar`, barra superior, marco de 96 rem y `auth-form-styles.ts` fijado. Actualizar sus specs | Baja el conteo de la línea base, cambia el acceso (CA-4) o aparece un valor arbitrario nuevo en `ui-reuse.baseline.json` |
| **1B** `ds-owner`    | Poner al día con v2.53 las referencias de `.agents/skills/iwana-identity-ui-review/` (`tokens.md`, `component-recipes.md`, `firma-elements.md` y la fila afectada de `SKILL.md`), `.agents/skills/core-components/` y la Firma iWana §3 elem. 2 y §4 ítem 3.6. Enlazar al contrato, no copiarlo. Sin tocar código                                                | `pnpm sync:skills:check` falla o queda una regla que contradice v2.53                          |
| **1C** `sr-qa`       | E2E afectados (los 4 que leen `borderRadius`, acceso de portal y consola) y comprobación en navegador de CA-1 a CA-4 en claro, oscuro y 390 px                                                                                                                                                                                                                      | Un E2E de acceso cambia de expectativa                                                         |

Orden: (1A ∥ 1B) → 1C → revisiones y gates del «Cierre común» del plan.
