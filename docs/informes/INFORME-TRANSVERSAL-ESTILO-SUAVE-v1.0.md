# INFORME — Estilo suave y tablero de Oportunidades

**Versión:** 1.0 · **Estado:** fase abierta; ola 1 en commit local, sin publicar ni desplegar · **Plan:** [`2026-12-20-estilo-suave-y-tablero-oportunidades.md`](../plans/2026-12-20-estilo-suave-y-tablero-oportunidades.md)

## Ola 1 — Piezas compartidas (2026-12-20)

Encargo: [`PROMPT-TRANSVERSAL-ESTILO-SUAVE-OLA1-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-ESTILO-SUAVE-OLA1-v1.0.md). Base: `afc75c4e`. Contrato: v2.53.

**Qué cambia en todo el sistema**

- Botón en píldora con peso 600; solo el primario lleva sombra. Secundario con borde `iwana-primary` al 25 %.
- Campo con borde `line-field` (reposo 1,47:1, cursor 2,60:1 sobre blanco); foco 17,32:1 en claro y 6,67:1 en oscuro.
- Tarjetas y `PulseStrip` con sombra suave en claro; en oscuro, sin sombra.
- Encabezado de tabla en mayúsculas a 12 px.
- Botones de icono de la barra superior sin borde.
- Las pantallas de acceso no cambian.

**Decisiones**

| Decisión                                                                                    | Motivo                                                                                                                                         |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Encabezado de tabla en `font-medium tracking-wide`, no `font-semibold tracking-widest`      | Con el segundo, la tabla de routers pasaba de 942 a 1051 px y desbordaba 109 px a 1280. El estilo no puede ensanchar una tabla que ya cabía (§3.12) |
| `OperationalSidePeek` con `shadow-iwana-overlay`                                            | §3.10; con `soft` quedaba sin sombra en oscuro                                                                                                 |
| `ModuleSubnav`, `SectionAccordion` y `ExecutionOrderProvisioningPanel` sin sombra en oscuro | Regla general de superficies (§2.11); antes usaban un valor fijo                                                                               |
| Casilla, radio, pista y otros 8 controles siguen en `line-control`                          | §2.2 los trata como controles, no como campos                                                                                                  |

**Atajo:** `AccessControlSettingsClient.tsx`, tabla «Perfiles personalizados»: relleno de celda reducido solo en `xl` para que quepa en media columna. Sin holgura a 1280 px; con nombres largos vuelve a desplazarse, como antes de la ola. Sube a una prop de densidad de `Table` al segundo consumidor.

**Revisiones:** `test-change-reviewer` GO (13 specs ajustados, todos por regla de v2.53; sin aserciones aflojadas). `ds-owner`, veredicto visual: aprobado con observaciones, las de código cerradas en la ola.

**Evidencia previa al commit**

| Gate                                  | Resultado                                                                                                    |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Lint y typecheck de `ui`, `portal`, `web` | Sin errores                                                                                              |
| `ui`                                  | 109 suites, 1473 pruebas (base 107 / 1435); cobertura de líneas 92,64 %                                      |
| `portal` / `web`                      | 546 suites, 6993 pruebas, 1 omitida (igual a la base) / 54 suites, 504 pruebas (igual a la base)             |
| Reutilización                         | `ui-reuse.arch.spec` en verde en los tres; `ui-reuse.baseline.json` sin cambios                              |
| E2E portal                            | 113 de 115 en la segunda pasada; los 2 restantes, `portal-settings-access-ui`, 14 de 14 tras el ajuste       |
| E2E consola                           | 25 de 25, con `web-estilo-suave-ca.spec.ts` nuevo (8 pruebas)                                                |
| Skills, agentes y documentos          | `sync:skills:check` (43), `sync:agents:check` (16), `audit:doc-locations` sin hallazgos; `test:tooling` 411 de 413, 2 omitidas |

Tras esa corrida completa hubo un retoque (hover del botón secundario y comentarios de atajo) verificado solo con sus specs: `Button` 27 de 27, `AccessControlSettingsClient` 91 de 91, typecheck de `ui` y portal, y el E2E de ajustes de acceso 14 de 14 sin regenerar capturas.

Cambio de la ola en código y pruebas: 54 archivos, +424 / −95 líneas (antes de ese retoque).

**Sin corregir**

- Las 12 capturas de referencia `*-win32.png` de ajustes de acceso y de organización quedan desfasadas; se regeneran en Windows. CI corre en Linux y no las usa.
- En tableta y modo oscuro, la tabla de sedes parte algunas celdas en dos líneas; ya ocurría.

**No verificado:** E2E `*-live` y con base real (la base de desarrollo no tiene empresas); el resto de E2E de portal y consola; desborde de tablas del portal distintas a la de routers; una casilla sin marcar junto a un campo; lector de pantalla; navegadores distintos de Chromium; el resultado en el estable.
