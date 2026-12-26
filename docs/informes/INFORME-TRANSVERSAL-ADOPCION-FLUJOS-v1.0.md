# INFORME — Adopción de flujos

**Versión:** 1.0 · **Estado:** fase cerrada el 2026-12-17, con G6.5 GO (ver «Cierre de la fase») · **Plan:** [`2026-12-16-adopcion-de-flujos.md`](../plans/2026-12-16-adopcion-de-flujos.md)

## Ola 1 — Hora de la empresa y defectos visibles (2026-12-16)

Encargo: [`PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA1-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA1-v1.0.md). Base: `1740db81`.

**Defectos corregidos**

- Editar una promoción o un combo corría su fin un día en cada guardado, también con el navegador en Bogotá. Ahora no se envían las fechas que no cambiaron.
- Desde las 19:00 de Bogotá, promociones, combos y reposición proponían mañana como «hoy».
- Tareas y eventualidades guardaban, y Órdenes de trabajo filtraba, con la zona del navegador. La línea de tiempo de Actividad también pasa a la zona de la empresa.
- Una hora que el cambio de horario salta se rechaza con aviso en el campo. Antes se corría sin avisar.
- Los «Defectos visibles» del plan, más el contraste de `SectionAccordion` en oscuro.

**Decisiones**

| Decisión                                                                                                                                                                                                                                              | Motivo                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /wfm/agenda-settings` acepta cualquiera de 12 permisos existentes (`COMPANY_ZONE_READ_PERMISSIONS`, marcador `@AnyOfPermissions`); 14 desde el 2026-12-20, con los de Oportunidades ([informe](INFORME-TRANSVERSAL-ESTILO-SUAVE-v1.0.md), ola 3) | Abrirla a toda sesión choca con ADR-120 D1. Contador y auditor pasan a leer la zona. El marcador queda limitado por una prueba de arquitectura a una lista cerrada: esa ruta y, desde el 2026-12-22, `GET /wfm/non-realization-causes` (agenda u órdenes de trabajo; [informe](INFORME-MOD05-CIERRE-OPORTUNIDAD-v1.0.md) §3-quinquies) |
| Catálogo único de 5 zonas en `@iwana/shared`                                                                                                                                                                                                          | P3. Una zona guardada fuera de él se conserva                                                                                                             |
| Si la zona no carga, no se guarda ni se pinta con la del navegador                                                                                                                                                                                    | Error con «Reintentar»; en lectura, «Hora no disponible»                                                                                                  |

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

| Gate                                                        | Resultado                                                                                                                                       |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint y typecheck de `shared`, `ui`, `api` y `portal`        | Sin errores                                                                                                                                     |
| `ui` / `shared`                                             | 107 suites, 1424 pruebas (base 100 / 1291) / 78, 1041 (base 76 / 1028); incluyen las olas 3 y 4                                                 |
| `api`: `organization`, `wfm`, `access-control` y paginación | 99 suites, 1527 pruebas                                                                                                                         |
| Portal, carpetas afectadas                                  | 166 suites, 2207 pruebas; 1 fallo de la ola 3 (`CatalogPriceSection.tsx`, `ui-reuse`), ya corregido en ella. Los Ángeles y Madrid, 695 por zona |
| PostgreSQL, base `test`                                     | 4 de 4: dos empresas con esquemas reales                                                                                                        |
| E2E                                                         | Tras los ajustes visuales, 116 de 116 (Agenda e Inicio); antes, otras 4 specs, 37 de 37                                                         |
| Cobertura de los cinco componentes                          | 92,5 % o más en las cuatro métricas                                                                                                             |

Solo baja un conteo: la prueba de `CoverageMap`, borrada con su componente.

**No verificado:** `api` y `portal` completos (van en el `prepush` y en CI), pruebas `*-live`, navegadores distintos de Chromium, lector de pantalla, el filtro por sede en E2E y los nodos de contraste que axe dejó «incompletos».

**Pendiente, fuera de la ola**

- Citar cierres y festivos en la descripción de `wfm.schedule.read`: el texto vive en la base y pide migración.
- Ayuda en el formulario de horarios: el nombre del cierre lo ve más gente y no debe llevar datos personales.
- Contrato: en Mes, ↑ y ↓ en los bordes saltan a la primera o última celda; falta decidir si se deja así. ~~§3.19 y §3.41.14 definen distinto las flechas en Semana.~~ Resuelto en la ola 6 (contrato v2.49): ↑ y ↓ cambian la hora; ← y →, el día.
- «Cobertura parcial», título de los avisos de la Agenda, es jerga (`system-vocabulary-review`).
- Bloqueo de las recomendaciones de agenda, hallado por `sec-eng`: corregido aparte en `8673325c`.

**Estado:** commit `6ef1de44`; arreglos posteriores de agenda en `83d7e003`, `645c8492` y `2d1b1efa`. G6.5 GO el 2026-12-17 sobre `2d1b1efa` (CI 49977182716 y E2E Web Admin Smoke 49977182681, en verde).

## Ola 3 — Comercial (2026-12-16)

Encargo: [`PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA3-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA3-v1.0.md). Base: `8e072842`.

**Entregado**

- Comercial abre en un tablero con cuatro cifras y una cola de pendientes; cada fila lleva a la lista de su tipo.
- «Eliminar» pasa a «Desactivar», reversible, en planes, productos, servicios, combos y promociones. Al desactivar un plan se dice cuántos contratos activos lo tienen.
- Historial de precios en el panel, solo con `commercial.prices.read`. Al cambiar el precio de un plan con contratos activos se avisa de que conservan el precio pactado.
- La vigencia se calcula (Programada, Vigente, Por vencer, Vencida, Inactiva) con los umbrales de la API.
- «Vigencia hasta» de un combo se puede vaciar. Ninguna ayuda escribe una tarifa de IVA.

**Decisiones**

| Decisión                                                                                                    | Motivo                                                                |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Los contratos activos conservan su precio, y un borrador se activa aunque su plan esté inactivo o eliminado | P1 y P7 del plan, del dueño                                           |
| La API rechaza activar una promoción que agotó sus usos (409 `PROMOTION_USES_EXHAUSTED`)                    | El tope no es editable                                                |
| Un producto en comodato admite precio 0                                                                     | Decisión de la ola, para conocimiento del dueño                       |
| El precio solo se cambia desde su diálogo                                                                   | Conserva el cargo de instalación; antes, editar podía ponerlo en cero |

**Defectos hallados y corregidos:** con el plan desactivado no se podía reactivar un contrato suspendido ni activar un borrador, y el router perdía las velocidades; Promociones dejaba acciones fuera de la ventana a 1280 px y cortaba textos a 390 px; un registro de error de la API no usaba el resumidor seguro.

**Revisiones:** límites y tenancy, deriva de contratos, pruebas ajustadas, trazabilidad regulatoria y diseño. Sin bloqueantes; los hallazgos mayores están corregidos.

**Evidencia previa al commit**, sobre una copia con solo los archivos de la ola

| Gate                                                      | Resultado                                                                                                |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Lint y typecheck                                          | Sin errores: typecheck de `shared`, `ui`, `api`, `portal`, `web` y `worker`; lint de los cuatro primeros |
| `api` completa                                            | 764 suites, 11.324 pruebas, 11 omitidas (base 759 / 11.248 / 11)                                         |
| Portal completo, sobre `645c8492`                         | 532 suites, 6.740 pasan, 1 omitida (base 521 / 6.639 / 1); Los Ángeles y Madrid, 1.814 por zona          |
| `ui` / `shared`                                           | 107 suites, 1.424 pruebas (base 107 / 1.417) / 78, 1.041 (base 77 / 1.040)                               |
| PostgreSQL real                                           | 163 pruebas: 157 pasan y las 6 que piden Redis pasan aparte                                              |
| E2E de Comercial, Inicio e impuestos, con datos simulados | 115 de 115                                                                                               |
| Accesibilidad automática                                  | 0 hallazgos en 32 capturas, claro y oscuro, 1280 y 390 px                                                |
| Cobertura de Comercial, líneas                            | Portal 82,07 % (base 76,02); API 83,2 %                                                                  |

En la verificación final sobre `645c8492` solo se repitió el portal: los demás paquetes no cambiaron, salvo dos archivos ajenos de wfm. En el portal, la cobertura de ramas (75,76 %) y funciones (73,73 %) sigue bajo el 80 %; en la API, la de funciones (70,3 %).

**No verificado:** las pantallas contra la API real; por HTTP real, `activeContractsCount`, los cinco conteos nuevos y el 409 de promoción agotada; emitir una factura con el plan inactivo (sí se comprobó que facturación lee el precio de la copia del contrato); el historial de un servicio a 390 px; los textos del Estatuto Tributario, citados por ADR-093.

**Pendiente, fuera de la ola**

- ~~Las velocidades del router toman antes el plan de interés que el del contrato; tras un cambio de plan pueden ser las anteriores. Previo a la ola.~~ Corregido el 2026-12-26: manda el contrato vigente ([HLD de Red v1.1](../hlds/HLD-MOD13-RED-APROVISIONAMIENTO-FASE-01-v1.1.md) §12).
- El conteo de contratos por plan no tiene índice para `lower(plan_id)`; pide migración.
- Se puede reactivar un combo con ítems inactivos; el tablero lo avisa después.
- El Inicio y el contador lateral muestran cuántas ofertas están en riesgo a quien no puede verlas, sin nombrarlas. Previo a la ola.
- ~~Reglas propone «19.00» como tarifa inicial, también para Retención e ICA.~~ Resuelto en `2431b9d3`: solo se propone para IVA.
- Los combos desactivados antes de la ola conservan su fecha de fin y volverán como «Vencida».
- Si falla el guardado de un plan, el error aparece dos veces.
- Riesgo 305 del contrato DS: hueco de cabecera del tablero, filtro de precio en Productos y Servicios y diálogo de desactivar único.

**Estado:** commit `ad61654d`. G6.5 GO el 2026-12-17 sobre `2d1b1efa` (CI 49977182716 y E2E Web Admin Smoke 49977182681, en verde).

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

**Estado:** commit `8e072842`. G6.5 GO el 2026-12-17 sobre `2d1b1efa` (CI 49977182716 y E2E Web Admin Smoke 49977182681, en verde).

## Ola 5 — Tarea y visita como página (2026-12-17)

Encargo: [`PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA5-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA5-v1.0.md). Criterios: [spec de diferidos](../specs/2026-12-13-lenguaje-visual-diferidos-red-tareas.md) §5, CA-TR-01 a CA-TR-18. Base: `2d1b1efa`.

**Entregado**

- «Nueva tarea» y «Nueva visita» (`/dashboard/scheduling/agenda/new`) son páginas con guardia de salida. Se retiraron el asistente de tres pasos y el diálogo de alta rápida de la agenda.
- A «Nueva visita» se llega desde la agenda, una franja libre (fecha, hora, duración, técnico y «Operaciones» prellenados) e Inicio. Los enlaces `?open=create` redirigen.
- Desde un caso de Mesa de ayuda, «Cancelar» vuelve al caso.
- Si la tarea se crea y la visita falla, los datos ya creados se bloquean y reenviar completa lo que falta sin duplicar la tarea.
- Los resultados de búsqueda de destinatarios no muestran documento ni correo.
- Lo que se envía a la API no cambia, salvo la etiqueta del área «Monitoreo operativo», antes «NOC» (§5.7).

**Decisiones**

| Decisión                                                                                | Motivo                                                                                        |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Las tareas guardadas con «NOC» se muestran como «Monitoreo operativo», sin migrar datos | Decisión del dueño. Las visitas a un área interna dejan de verse como «—» o `operations-area` |
| Sin nombre de destinatario, el detalle muestra «—» y no el identificador interno        | Mismo criterio que la lista                                                                   |
| La orden de trabajo solo se ofrece con «Trabajo de campo»                               | El servidor la rechaza en otro modo                                                           |
| En una instalación de CRM no se muestra «Referencia externa»                            | Era un identificador interno; se sigue enviando                                               |

**Defectos hallados por las pruebas y corregidos**

- Tras un envío con errores el foco no llegaba al resumen ni al campo, también en «Nueva red IPv4» (ola 4). react-hook-form publica los errores después de `onInvalid`; Jest no lo reproducía. Arreglo común en `use-invalid-submit-focus.ts`.
- A 390 px los campos de «Visita» se salían de su tarjeta, y la prueba solo medía el ancho de la página. Ahora mide cada campo.
- Contraste en oscuro de «Duración» y «Crear orden de trabajo» (2,37 y 3,16).
- La página consultaba la lista de técnicos sin `wfm.planning.read`, y la franja libre había perdido el destinatario.

**Revisiones:** `ds-owner`, NO-GO inicial por el desborde y GO condicionado a repetir las capturas oscuras, ya repetidas con el tema asentado y comprobadas por AI-EM-ARCH. `test-change-reviewer`, sin regresiones. Sin backend, no aplican `boundary-reviewer` ni `contract-drift-reviewer`.

**Evidencia previa al commit**, sobre una copia de `2d1b1efa` con solo los archivos de la ola

| Gate                                                   | Resultado                                                                                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Lint y typecheck del portal                            | Sin errores; 33 avisos anteriores, en archivos ajenos a la ola                                                                  |
| Portal completo                                        | 541 suites, 6852 pasan, 1 omitida (base 532 / 6740 / 1); Los Ángeles y Madrid, 1894 por zona (base 1814)                        |
| Cobertura de `operations` y `scheduling`               | Líneas 84,85 %, sentencias 83,73 %, funciones 81,22 %, ramas 75,74 %                                                            |
| E2E con red simulada, 13 specs                         | 254 de 255; el fallo era de la prueba, corregida y en verde. Spec nuevo, repetido al final: 34 de 34, con axe en claro y oscuro |
| Reparto R4.1, auditorías documentales y `sync:*:check` | Sin hallazgos bloqueantes                                                                                                       |

Se borraron dos specs con sus componentes. Sus casos pasaron a los specs nuevos, salvo los del velo del diálogo, que ya no existe.

**No verificado:** la API real, lector de pantalla, navegadores distintos de Chromium, la entrada desde la página real de un caso (se probó su dirección).

**Pendiente, fuera de la ola**

- ~~«Nueva tarea» puede duplicarse si la conexión se corta al crear y se reenvía.~~ Resuelto en `32b6816d`.
- Sin prueba Jest: el enlace desde la página del caso, la duración «Personalizada» y «Termina», y el foco de «Nueva red IPv4» con varias direcciones base.
- Contrato DS §3.2: exportar `FieldError` y admitir un grupo en `FormField`; hoy el error de «Duración» usa `FormField`.
- Ajustes visuales menores de `ds-owner`: criterio único para «(opcional)», ubicación de «Modo de ejecución», aviso fijo de registros ya creados y botones «Continuar» y «Completar visita».

**Estado:** commit `b66e5f3e`, publicado con `e594f463`, cuyo CI (50088795819) salió en rojo por una prueba E2E del portal que corrigió `551e9d57`. G6.5 GO el 2026-12-17 sobre `5cae188f` (CI [50114975049](https://github.com/sleybc/appiw/actions/runs/50114975049) y E2E Web Admin Smoke [50114975094](https://github.com/sleybc/appiw/actions/runs/50114975094), en verde).

## Ola 6 — Reagendar visitas (2026-12-17)

Encargo: [`PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA6-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-ADOPCION-FLUJOS-OLA6-v1.0.md). Criterios: [spec de reagendar](../specs/2026-12-17-reagendar-visitas-ux-spec.md), CA-RG-01 a CA-RG-36. Base del servidor: `46252acd`. La ola va en tres commits: servidor, diálogo con teclado y arrastre.

### Servidor

**Entregado**

- Reagendar es una sola operación: cambia día, hora y responsable de la misma visita y de su orden, conserva el estado, comprueba choques y guarda el motivo en el historial. `GET /wfm/events/:id/reschedules` lo lee.
- Si otra persona cambió la visita entretanto, se rechaza; repetir la misma petición no duplica el registro.
- Crear, editar, agendar, reagendar y asignar desde la orden ya no pueden dejar dos visitas con horarios cruzados para un técnico, aunque lleguen a la vez.
- Migración tenant 241: responsable anterior y nuevo en `schedule_reschedule_logs`, opcionales y reversibles.

**Decisiones**

| Decisión                                                                                    | Motivo                                                                                                                             |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| No se reagenda una visita en ruta o en curso; cinco motivos; motivo siempre, sin «Deshacer» | Aprobado por el dueño (spec, D1 a D3)                                                                                              |
| Quien gestiona la agenda, incluido Soporte, cambia el técnico de la visita y de su orden    | Aprobado por el dueño el 2026-12-17 (spec, D4). No autoriza cambiar la sede: en una visita con orden se rechaza                    |
| No se asigna a personas inactivas, inexistentes o de otra empresa, tampoco desde la orden   | Aprobado por el dueño el 2026-12-17. Una visita de alguien que quedó inactivo se puede cancelar, mover a pendientes o pasar a otro |
| Editar solo la hora de una visita conserva el técnico de la orden                           | La orden pudo pasar a otra persona después                                                                                         |
| La visita guardada como «Reagendada» vuelve a «Programada» al reagendarla                   | El estado es heredado; no se convierten datos                                                                                      |

**Defectos hallados por las revisiones y corregidos**

- Editar la agenda podía mover la orden a otra sede sin supervisión.
- Cancelar y reagendar a la vez se bloqueaban entre sí, y el barrido de vencidas podía vencer una visita recién movida.
- Una de las correcciones impedía arrancar la API. Lo detecta `app.module.boot.spec.ts`, que las corridas por módulo no incluían.

**Revisiones:** `sec-eng` y `boundary-reviewer`, NO-GO inicial y GO tras las correcciones. `contract-drift-reviewer` y `test-change-reviewer`, hallazgos cerrados.

**Evidencia previa al commit**, sobre una copia con solo los archivos del servidor

| Gate                                                                           | Base       | Resultado                                            |
| ------------------------------------------------------------------------------ | ---------- | ---------------------------------------------------- |
| Build, typecheck y ESLint de api y worker; typecheck del portal actual         | `46252acd` | Sin errores                                          |
| API unitario completo, con arranque y arquitectura                             | `46252acd` | 771 suites, 11500 pasan, 11 omitidas                 |
| API con PostgreSQL: wfm, tasks, search, assurance, privacy y crm/subscribers   | `46252acd` | 72 suites y 1 omitida; 620 pasan, 3 omitidas         |
| Worker, visita reagendada con PostgreSQL; migración 241 arriba, abajo y arriba | `46252acd` | 3 y 1, en verde                                      |
| Cobertura, líneas y ramas                                                      | `46252acd` | wfm 95,4 % y 88,2 %; tasks 84,9 % y 72,3 %           |
| Portal actual sin los cambios nuevos, agenda y cliente de la API               | `46252acd` | 52 suites, 673 pasan                                 |
| Unitarios de worker, shared y database; integración de database                | `e594f463` | 365, 1054, 498 y 492 pasan; nada suyo cambió después |

**No verificado:** la pantalla contra el servidor real, Redis real, las demás integraciones de la API, cuántas visitas «Reagendada» hay guardadas.

**Despliegue:** la migración 241 va antes que la API, y este commit no se despliega sin el del diálogo. El servidor exige `expectedUpdatedAt`, que el portal actual no envía: con él, «Reprogramar» respondería siempre 400. Las pruebas del portal actual no lo muestran porque simulan el servidor.

**Pendiente, fuera de la ola**

- Los cinco motivos no se han validado con quien despacha.
- Un cambio que retenga mucho tiempo a un técnico o una visita hace esperar a los demás: no hay límite propio de espera (`lock_timeout`).
- Anteriores a la ola: pasar una visita de vencida a programada no comprueba choques, se puede editar una visita vencida, y la supresión de datos personales bloquea las filas en otro orden.
- El historial se corta en los 200 cambios más recientes.

### Diálogo y teclado

Criterios CA-RG-01 a CA-RG-30. Base: el commit del servidor.

**Entregado**

- «Reagendar» abre un diálogo único desde el detalle y desde «⋯» en la Lista: día, hora, duración, responsable y motivo, con aviso de choque, de horario y de materiales.
- En Día y Semana, Alt + flechas mueve una vista previa de la visita; nada se guarda hasta confirmar en el diálogo.
- El detalle muestra el historial con fecha, responsable anterior y nuevo, y motivo.
- «Reprogramar» pasa a decir «Reagendar» en toda la agenda. «Reprogramado» de CRM no cambia.
- El calendario de fechas ya no se recorta a 320 px, y «Elegir el mes» y «Elegir el año» miden 44 px con el dedo.

**Defectos hallados en navegador y corregidos:** el foco al guardar, al cancelar y tras un rechazo. Jest no los reproduce.

**Revisiones:** `ds-owner` GO con tres ajustes, aplicados (contrato DS v2.49). `test-change-reviewer`, sin regresiones; su hallazgo (la simulación aceptaba cuerpos que el servidor rechaza) quedó corregido. `contract-drift-reviewer`, sin bloqueantes.

**Evidencia previa al commit**, sobre una copia con el servidor y este paquete

| Gate                                                 | Resultado                                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Typecheck, lint y build de ui, portal y web          | Sin errores                                                                                             |
| Portal completo                                      | 545 suites, 6948 pasan, 1 omitida; Los Ángeles y Madrid, 1982 por zona                                  |
| ui y web completos                                   | 1431 y 502 pasan                                                                                        |
| E2E contra el servidor real                          | Reagendar, 6 de 6; los cinco specs reales existentes de ventas, facturación, privacidad y red, 11 de 11 |
| E2E con red simulada                                 | 247 de 247 en seis specs; tras ajustar la simulación, reagendar y agenda, 148 de 148                    |
| Cobertura de `scheduling`                            | Líneas 80,8 %, sentencias 79,9 %, funciones 78,1 %, ramas 72,2 %                                        |
| Herramientas, reparto R4.1 y auditorías documentales | 411 pasan, 2 omitidas; sin bloqueantes                                                                  |

**No verificado:** lector de pantalla, navegadores distintos de Chromium. El reparto R4.1 queda con un desvío estimado de 20,1 %, ajustado después en «Arrastre».

**Pendiente, fuera de la ola**

- `useOperatingWindow`, `UnrealizedVisitsView` y `PendingVisitRequestsView` tienen menos de 80 % de líneas; aquí solo cambiaron textos y una condición.
- Los menús desplegables no enfocan la primera opción al abrirlos con Enter.
- Agendar una solicitud sobre otra visita responde 400 sin código; reagendar, 409 con código.

### Arrastre

Criterios CA-RG-31 a CA-RG-36. Base: `a05d019c`. Solo portal, `TimeGrid` y pruebas; sin API ni migración.

**Entregado**

- En Día y Semana, con puntero fino, se arrastra una visita a otra hora, día o responsable, y se cambia su duración estirando el borde. Al soltar se abre el mismo diálogo; nada se guarda sin confirmar.
- Escape, soltar fuera o volver al origen cancelan. El tacto no arrastra, y las visitas que no se pueden reagendar tampoco.
- La ayuda de la agenda explica el arrastre y deja de decir «fantasma».
- Reparto R4.1: `portal-network-pages` y `portal-busqueda-global` pasan a la parte 2; desvío estimado, 6,9 %.

**Revisión:** `ds-owner` GO (contrato DS v2.50).

**Evidencia previa al commit**, sobre una copia de `a05d019c` con solo este paquete

| Gate                                 | Resultado                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Typecheck y lint de ui, portal y web | Sin errores                                                                                                  |
| Portal, ui y web completos           | 6973 pasan y 1 omitida; 1434; 502                                                                            |
| Agenda en Los Ángeles y Madrid       | 638 por zona                                                                                                 |
| Cobertura de `scheduling`            | Líneas 81,3 %, sentencias 80,3 %, funciones 78,3 %, ramas 72,5 %                                             |
| E2E con ratón real y red simulada    | 199 de 199 en reagendar y agenda; los otros cuatro specs pasaron antes de los últimos ajustes (292 en total) |
| Diálogo contra el servidor real      | 6 de 6                                                                                                       |

**No verificado:** el gesto de arrastre contra el servidor real (abre el mismo diálogo, que sí se probó), Firefox, Safari y lector de pantalla.

**Pendiente**

- Al arrastrar hasta el borde, la agenda no se desplaza sola; se usa la rueda o el diálogo.
- Atajo: el estilo del bloque agarrado se pone directamente en el elemento (`RescheduleGhost.tsx`). Subir a estado de React si su clase llega a cambiar durante el gesto.

**Estado de la ola 6:** commits `f2cb9e68` (servidor), `73458757` (diálogo y teclado) y `5cae188f` (arrastre). G6.5 GO el 2026-12-17 sobre `5cae188f` (CI [50114975049](https://github.com/sleybc/appiw/actions/runs/50114975049) y E2E Web Admin Smoke [50114975094](https://github.com/sleybc/appiw/actions/runs/50114975094), en verde).

## Cierre de la fase (2026-12-17)

El dueño autorizó el cierre el 2026-12-17. Las olas 1 a 6 están publicadas hasta `5cae188f`, con G6.5 GO. Por la decisión P6, las olas 7 a 12 pasan a la fase «Cuentas y administración».

En el mismo tren salieron arreglos ajenos a las olas: búsqueda de órdenes y protección de titulares (`7dd3df90`, `46252acd`, `a05d019c`) y foco al activar promociones (`551e9d57`).

**Defectos hallados por el dueño en el estable**, corregidos, desplegados y confirmados por él. Publicados con v0.1.3 (`437590cf`), G6.5 GO el 2026-12-17: CI 50141775096, en su segundo intento (el primero agotó el tiempo en R4.1 parte 1/2, sin pruebas fallidas), y E2E Web Admin Smoke 50141775170:

| Commit     | Defecto                                                                                                                                                                                        | Arreglo y prueba                                                                                                                                                                                                                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `7d30d300` | Calcular recomendaciones daba error 500 en toda visita con coordenadas, desde junio. PostgreSQL entrega `numeric` como texto y Zod lo rechazaba; las pruebas usaban `null` o números simulados | La entidad `VisitRequest` convierte el valor. Prueba con PostgreSQL real                                                                                                                                                                                                    |
| `59bb21a5` | Al agendar arrastrando no se veía cómo cambiar la duración, y el diálogo no decía por qué fallaba el agendamiento                                                                              | «Duración» en «Confirmar agendamiento», marca visible en los bordes del borrador, estirar llega al fin de la celda y el error se lee en el diálogo, también en «Visitas pendientes» (contrato DS v2.51). Portal, agenda: 655 pruebas; `ui`: 1435; E2E del archivo: 70 de 70 |

**Estable:** `59bb21a5`, con 37 migraciones public y 236 tenant; CA-11, 93 de 93.

**Atajos vigentes en el código de la fase**

- `RescheduleGhost.tsx`: estilo del bloque agarrado (ver «Arrastre»).
- `schedule-conflict.service.ts`: con varios choques informa uno cualquiera. Subir si la pantalla necesita el primero.

**Pendientes abiertos.** Se suman los «Pendiente» de cada ola que no están tachados.

| Pendiente                                                                                                                                                                               | Quién decide o actúa                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Confirmar los cinco motivos de «Reagendar» con quien despacha                                                                                                                           | Dueño                               |
| Huecos de la supresión de datos personales en visitas, órdenes y tareas: [runbook](../runbooks/RUNBOOK-PRIVACY-BLOQUEO-SUPRESION-MANUAL-v1.1.md) §A.1 bis, «Huecos que siguen abiertos» | Dueño, como CTO                     |
| Órdenes que la búsqueda aún puede mostrar sin comprobar al titular: [informe de búsqueda](INFORME-TRANSVERSAL-BUSQUEDA-PORTAL-v1.0.md), deuda (e) a (h)                                 | Dueño, como CTO; luego `sr-backend` |
| Coordenadas con el mismo tipo inexacto, sin síntoma encontrado: `party`, `expediente-record`, `coverage-check` y `subscriber`, donde la API entrega texto y OpenAPI dice número         | `sr-backend`                        |
| `lock_timeout`, visitas vencidas y orden de bloqueos de la supresión (ola 6, «Servidor»)                                                                                                | `sr-backend`                        |

**Revisión `docs-governance`:** 3 bloqueantes (pendientes ya hechos en el plan y versión sin registrar aquí) y 5 menores, corregidos.

**No verificado en la fase:** confirmar una visita y «Reagendar» en el estable con un usuario real (en la última comprobación había 0 eventos y 0 reagendamientos); Firefox, Safari y lector de pantalla.
