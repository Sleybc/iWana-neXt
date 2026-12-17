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

`boundary-reviewer`: GO. **G6.5:** GO el 2026-12-16 sobre `ee298495` (CI 49879965663 y E2E Web Admin Smoke 49879965966, en verde).

**Despliegue al estable, 2026-12-16:** `ee298495`, con respaldo previo verificado; api, worker, web y portal sanos. CA-11, 92 de 93: falla C7 porque el archivo de registro de nginx está dañado y Docker no lo lee completo; con `--tail` se ven las IP reales. Recrear nginx queda para el próximo despliegue. El estable no tenía promociones ni combos, así que no hay vigencias que revisar.

## Ola 2 — Festivos en la Agenda (2026-12-16)

Encargo: [`PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA2-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA2-v1.0.md). Base: `ee298495`.

**Entregado**

- Día, Semana, Mes y la lista del celular marcan con su nombre los cierres y festivos que cargó la empresa, con una lectura por rango. Si falla, la Agenda sigue usable y avisa.
- Día muestra todas las visitas aunque no se cargue el directorio de responsables. Antes salía vacío sin `wfm.planning.read`.
- El Inicio usa los 12 permisos que leen la zona de la empresa.
- `CoverageMap` borrado. Specs propias de los cinco componentes de calendario.

**Decisiones**

| Decisión                                                                                                          | Motivo                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `GET /wfm/calendar-closures` con `wfm.schedule.read`, solo fecha y nombre, 62 días como máximo y años 2000 a 2100 | Es la clave que abre la Agenda. Solo ganan lectura los perfiles propios sin `wfm.planning.read`              |
| Una sola regla de cierre (`findClosureForDate`) para la lectura nueva y el resolver                               | Si coinciden dos cierres, gana el de la sede y luego el de fecha exacta; antes dependía del orden de la base |
| La hora de las PQR sigue en Bogotá                                                                                | Spec de PQR del 2026-11-29 §3.7: hora legal, no configurable                                                 |

**Revisiones:** `sec-eng`, NO-GO inicial por un bucle sin fin con la fecha 9999-12-31, corregido y con prueba; GO después, condicionado a una corrección de la prueba con PostgreSQL, ya hecha y en verde. `boundary-reviewer` y `contract-drift-reviewer`, GO. `test-change-reviewer`, sin regresiones. `ds-owner`, GO con cambios, aplicados: el nombre del festivo se lee en la cabecera de Día.

**Evidencia previa al commit**

| Gate                                                        | Resultado                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Lint y typecheck de `shared`, `ui`, `api` y `portal`        | Sin errores                                                                                                               |
| `ui` / `shared`                                             | 107 suites, 1424 pruebas (base 100 / 1291) / 78, 1041 (base 76 / 1028); incluyen las olas 3 y 4                           |
| `api`: `organization`, `wfm`, `access-control` y paginación | 99 suites, 1527 pruebas                                                                                                   |
| Portal, carpetas afectadas                                  | 166 suites, 2207 pruebas; 1 fallo de la ola 3 (`CatalogPriceSection.tsx`, `ui-reuse`). Los Ángeles y Madrid, 695 por zona |
| PostgreSQL, base `test`                                     | 4 de 4: dos empresas con esquemas reales                                                                                  |
| E2E                                                         | Tras los ajustes visuales, 116 de 116 (Agenda e Inicio); antes, otras 4 specs, 37 de 37                                   |
| Cobertura de los cinco componentes                          | 92,5 % o más en las cuatro métricas                                                                                       |

Solo baja un conteo: la prueba de `CoverageMap`, borrada con su componente.

**No verificado:** `api` y `portal` completos (van en el `prepush` y en CI), pruebas `*-live`, navegadores distintos de Chromium, lector de pantalla, el filtro por sede en E2E y los nodos de contraste que axe dejó «incompletos».

**Pendiente, fuera de la ola**

- Citar cierres y festivos en la descripción de `wfm.schedule.read`: el texto vive en la base y pide migración.
- Ayuda en el formulario de horarios: el nombre del cierre lo ve más gente y no debe llevar datos personales.
- Contrato: en Mes, ↑ y ↓ en los bordes saltan a la primera o última celda; y §3.19 y §3.41.14 definen distinto las flechas del borrador en Semana (se decide en la ola 6).
- «Cobertura parcial», título de los avisos de la Agenda, es jerga (`system-vocabulary-review`).
- Bloqueo de las recomendaciones de agenda, hallado por `sec-eng`: corregido aparte en `8673325c`.

**Estado:** commit local `6ef1de44`; push y G6.5 pendientes.

## Ola 4 — Red como página (2026-12-16)

Encargo: [`PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA4-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA4-v1.0.md). Criterios: [spec de diferidos](../specs/2026-12-13-lenguaje-visual-diferidos-red-tareas.md) §2 y §3.

**Entregado**

- «Nueva red IPv4» y «Regularizar» son páginas, las primeras con `FormPage`; «Editar red» es un diálogo. Se retiraron los dos paneles laterales de red.
- Con cambios sin guardar, piden confirmación «Cancelar», los enlaces, el buscador, «Cerrar sesión» y el botón «atrás».
- `ProvisioningStatusBadge`, `RegularizedBadge` y `NetworkAddressCell` en `@iwana/ui`, con un solo mapa de estados. «Certificado» deja de ser verde y «Cerrado sin certificar» pasa a «Cerrada sin certificar».
- Lo que se envía a la API no cambia.

**Decisiones**

| Decisión                                                                               | Motivo                                                                     |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Ayuda y error del motivo en `ConfirmDialog` con los textos de la spec (contrato v2.48) | El contador anterior se anunciaba en cada pulsación y duplicaba el límite  |
| Secciones en `h2`, asterisco en `Select` y `PageHeader` con foco de llegada            | Son las primeras páginas de formulario y fijan el patrón de las siguientes |
| Sin permiso, el texto único de `PagePermissionGate`                                    | Evita una excepción para dos pantallas                                     |

**Defectos hallados por las pruebas y corregidos:** un motivo de más de 500 caracteres llegaba a la API; tras un error del servidor el foco saltaba de «Guardar red»; no se leía por qué una dirección /32 no sirve; sin router elegido se listaban errores de campos ocultos; «atrás» reabría el formulario ya guardado.

**Revisiones:** `ds-owner`, NO-GO inicial y GO tras las correcciones. `test-change-reviewer`: huecos de cobertura cerrados y cambios justificados por la spec. Sin backend, no aplican `boundary-reviewer` ni `contract-drift-reviewer`.

**Evidencia previa al commit**, sobre una copia de `90cdbf66` con solo los archivos de la ola

| Gate                                                  | Resultado                                                                                |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Lint y typecheck de `ui` y `portal`                   | Sin errores                                                                              |
| `ui` completo                                         | 102 suites, 1313 pruebas (base 100 / 1291)                                               |
| Portal, carpetas afectadas                            | 157 suites, 2333 pruebas                                                                 |
| E2E con red simulada                                  | 53 de 53 (31 nuevas); antes de los últimos ajustes, otras 35 de 35 en órdenes de trabajo |
| E2E con API real (`portal-network-provisioning-live`) | 1 de 1                                                                                   |
| Contraste en navegador, claro y oscuro                | Mínimo 4,74 («Activo»); sin desborde a 375 ni 390 px                                     |

Se borraron dos specs con sus paneles (8 pruebas). Su cobertura pasó a los specs nuevos.

**No verificado:** lector de pantalla, navegadores distintos de Chromium y la edición de red contra la API real.

**Pendiente, fuera de la ola**

- Llevar `NetworkAddressCell` y `ProvisioningStatusBadge` a las tablas de Red y al detalle del router (CA-DT-02 sigue parcial).
- `main` anidado en varias páginas del portal, anterior a la ola.
- La spec titula la cola «Aprovisionamiento»; la pantalla dice «Bandeja de aprovisionamiento».

**Estado:** push y G6.5 pendientes.
