# INFORME — Adopción de flujos

**Versión:** 1.0 · **Estado:** vivo · **Plan:** [`2026-12-16-adopcion-de-flujos.md`](../plans/2026-12-16-adopcion-de-flujos.md)

## Ola 1 — Hora de la empresa y defectos visibles (2026-12-16)

Encargo: [`PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA1-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA1-v1.0.md). Base: `1740db81`.

**Defectos corregidos**

- Editar una promoción o un combo corría su fin un día en cada guardado, también con el navegador en Bogotá. Ahora no se envían las fechas que no cambiaron.
- Desde las 19:00 de Bogotá, promociones, combos y reposición proponían mañana como «hoy».
- Tareas y eventualidades guardaban, y Órdenes de trabajo filtraba, con la zona del navegador. La línea de tiempo de Actividad también pasa a la zona de la empresa.
- Una hora que el cambio de horario salta se rechaza con aviso en el campo. Antes se corría sin avisar.
- Los «Defectos visibles» del plan, más el contraste de `SectionAccordion` en oscuro.

**Decisiones**

| Decisión                                                                                                                               | Motivo                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /wfm/agenda-settings` acepta cualquiera de 12 permisos existentes (`COMPANY_ZONE_READ_PERMISSIONS`, marcador `@AnyOfPermissions`) | Abrirla a toda sesión choca con ADR-120 D1. Contador y auditor pasan a leer la zona. El marcador queda limitado a esa ruta por una prueba de arquitectura |
| Catálogo único de 5 zonas en `@iwana/shared`                                                                                           | P3. Una zona guardada fuera de él se conserva                                                                                                             |
| Si la zona no carga, no se guarda ni se pinta con la del navegador                                                                     | Error con «Reintentar»; en lectura, «Hora no disponible»                                                                                                  |

**Revisiones:** `sec-eng` GO, 4 hallazgos bajos cerrados. `contract-drift-reviewer` y `test-change-reviewer`: cerrado lo que introdujo la ola; lo anterior a ella quedó en las olas 2 y 3 del plan.

**Sin corregir:** las vigencias y vencimientos ya guardados con la fecha corrida; no se puede saber cuáles se desplazaron.

**No verificado:** pruebas `*-live`, navegadores distintos de Chromium y lector de pantalla.

**Evidencia previa al commit**

| Gate                                                        | Resultado                                                                                                                     |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Lint y typecheck de `shared`, `ui`, `api`, `web` y `portal` | Sin errores                                                                                                                   |
| `ui` / `web`                                                | 100 suites, 1291 pruebas (base 99 / 1287) / 54 suites, 502 pruebas (base 53 / 500)                                            |
| `shared` / `api`, `wfm` y `access-control`                  | 76 / 1028; 78 / 1196                                                                                                          |
| Portal, carpetas afectadas                                  | 282 suites, 3498 pruebas; en Los Ángeles y Madrid, 1088 por zona                                                              |
| E2E                                                         | 330 del portal: 328 a la primera y 2 tras corregir la preparación del entorno; consola `admin-bootstrap` 1/1 con red simulada |
| Visual (`ds-owner`)                                         | GO. Tres P3 anotados: token entre variantes y radio de `SectionAccordion`, y contraste sin medir de «Reintentar»              |

**`prepush --stress` sobre `29f70840`** (1626 s): 33 comprobaciones, 1 fallo y 4 avisos. El fallo era el registro de la E2E nueva en `e2e/r41-shards.json`, corregido en el commit siguiente. Unit del portal, 321 suites y 4504 pruebas (1 omitida); API, 28 / 551; E2E del portal, 252/252; consola, 1/1; con API real, 4/4; estrés, 33/33 y 3/3. Los avisos dejan para CI el resto de las suites relacionadas.

`boundary-reviewer`: GO. **G6.5:** pendiente del push.
