# INFORME — Estilo suave y tablero de Oportunidades

**Versión:** 1.0 · **Estado:** fase cerrada el 2026-12-21; olas en `b98ad30e` y `d72c7513`, correcciones en `2698a365`, `56af0c56` y `fb80bbe1`; el estable tiene el portal en `56af0c56` y consola, API y worker en `d72c7513`; publicación en «Cierre de la fase»; G6.5 GO el 2026-12-21 sobre `d19eb154` · **Plan:** [`2026-12-20-estilo-suave-y-tablero-oportunidades.md`](../plans/2026-12-20-estilo-suave-y-tablero-oportunidades.md)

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

| Decisión                                                                                    | Motivo                                                                                                                                              |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Encabezado de tabla en `font-medium tracking-wide`, no `font-semibold tracking-widest`      | Con el segundo, la tabla de routers pasaba de 942 a 1051 px y desbordaba 109 px a 1280. El estilo no puede ensanchar una tabla que ya cabía (§3.12) |
| `OperationalSidePeek` con `shadow-iwana-overlay`                                            | §3.10; con `soft` quedaba sin sombra en oscuro                                                                                                      |
| `ModuleSubnav`, `SectionAccordion` y `ExecutionOrderProvisioningPanel` sin sombra en oscuro | Regla general de superficies (§2.11); antes usaban un valor fijo                                                                                    |
| Casilla, radio, pista y otros 8 controles siguen en `line-control`                          | §2.2 los trata como controles, no como campos                                                                                                       |

**Atajo:** `AccessControlSettingsClient.tsx`, tabla «Perfiles personalizados»: relleno de celda reducido solo en `xl` para que quepa en media columna. Sin holgura a 1280 px; con nombres largos vuelve a desplazarse, como antes de la ola. Sube a una prop de densidad de `Table` al segundo consumidor.

**Revisiones:** `test-change-reviewer` GO (13 specs ajustados, todos por regla de v2.53; sin aserciones aflojadas). `ds-owner`, veredicto visual: aprobado con observaciones, las de código cerradas en la ola.

**Evidencia previa al commit**

| Gate                                      | Resultado                                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Lint y typecheck de `ui`, `portal`, `web` | Sin errores                                                                                                                    |
| `ui`                                      | 109 suites, 1473 pruebas (base 107 / 1435); cobertura de líneas 92,64 %                                                        |
| `portal` / `web`                          | 546 suites, 6993 pruebas, 1 omitida (igual a la base) / 54 suites, 504 pruebas (igual a la base)                               |
| Reutilización                             | `ui-reuse.arch.spec` en verde en los tres; `ui-reuse.baseline.json` sin cambios                                                |
| E2E portal                                | 113 de 115 en la segunda pasada; los 2 restantes, `portal-settings-access-ui`, 14 de 14 tras el ajuste                         |
| E2E consola                               | 25 de 25, con `web-estilo-suave-ca.spec.ts` nuevo (8 pruebas)                                                                  |
| Skills, agentes y documentos              | `sync:skills:check` (43), `sync:agents:check` (16), `audit:doc-locations` sin hallazgos; `test:tooling` 411 de 413, 2 omitidas |

Tras esa corrida completa hubo un retoque (hover del botón secundario y comentarios de atajo) verificado solo con sus specs: `Button` 27 de 27, `AccessControlSettingsClient` 91 de 91, typecheck de `ui` y portal, y el E2E de ajustes de acceso 14 de 14 sin regenerar capturas.

Cambio de la ola en código y pruebas: 54 archivos, +424 / −95 líneas (antes de ese retoque).

**Sin corregir**

- Las 12 capturas de referencia `*-win32.png` de ajustes de acceso y de organización quedan desfasadas; se regeneran en Windows. CI corre en Linux y no las usa.
- En tableta y modo oscuro, la tabla de sedes parte algunas celdas en dos líneas; ya ocurría.

**No verificado:** E2E `*-live` y con base real (la base de desarrollo no tiene empresas); el resto de E2E de portal y consola; desborde de tablas del portal distintas a la de routers; una casilla sin marcar junto a un campo; lector de pantalla; navegadores distintos de Chromium; el resultado en el estable.

## Ola 2 — Tablero de Oportunidades (2026-12-20)

Encargo: [`PROMPT-TRANSVERSAL-ESTILO-SUAVE-OLA2-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-ESTILO-SUAVE-OLA2-v1.0.md). Base: `b98ad30e`. Contrato: v2.54 (aditiva). Textos: [spec del listado](../specs/2026-05-11-crm-postconversion-listing-design.md) §9.

**Qué cambia**

- La lista sube: a 1090 × 978 px la primera fila empieza bajo el 45 % del alto (antes 72 %) y la tabla no se desplaza de lado.
- «Nueva oportunidad» va en la cabecera y abre un diálogo; el origen ya no llega preseleccionado.
- Cuatro cifras (Abiertas, En instalación, Cerradas, Total) que filtran; pestañas dentro de la tarjeta.
- «Listo para instalación» pasa a «En instalación» en la API, las pestañas y las cifras (D4).
- La fila completa abre la ficha; la etapa lleva icono y texto (`StageBadge`); orden por nombre y por fecha.
- Bajo `md` el listado son tarjetas.
- «Origen» sustituye a «Fuente» y «Canal»; «Micronegocio» a «SOHO». También en la ficha, la bitácora y el buscador, porque comparten los textos.

**Decisiones**

| Decisión                                                                                  | Motivo                                                                   |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Una sola agrupación de etapas por pestaña, en `@iwana/shared`                             | Había una en la API y tres copias en el portal                           |
| `sortBy` (`createdAt`, `fullName`) y `sortOrder`; un valor desconocido responde 400       | P3. El orden por defecto no cambia                                       |
| Si falla guardar el asesor de origen, el diálogo se cierra y queda el aviso con su enlace | La oportunidad ya existe; reintentar en el formulario la duplicaría      |
| Etapa u origen no reconocidos se muestran como «Sin etapa» y «Otro»                       | Antes se veía el valor interno                                           |
| Fecha «19 dic 2026», en la zona de la empresa                                             | Contrato §3.24 y spec §9.3                                               |
| `Tabs`: sin pestaña seleccionada, la primera es alcanzable con teclado                    | Con «Total» activa ninguna lo era (WCAG 2.1.1). Aplica a todo el sistema |
| CA-7 del plan: los estados conservan su acción y toman el texto de la spec §9.5           | El plan decía «conservan su texto» y la lámina cambia cuatro             |

**Atajos**

- `expediente.service.ts`: orden por `LOWER(full_name)` sin índice; sube si el listado por nombre se vuelve lento.
- `expediente-ui.ts`: un rol sin lectura de la zona de la empresa ve la fecha en la zona del navegador. Ninguna clave `crm.expedientes.*` está en `COMPANY_ZONE_READ_PERMISSIONS`; ampliarla es una decisión de acceso (ADR-120 D1) que esta ola no tomó.
- `expediente-ui.ts`: los tonos de etapa de la ficha siguen locales y difieren de `StageBadge` en «Nuevo» y «Listo para instalación»; se alinean al revisar la ficha.

**Revisiones:** `boundary-reviewer` y `contract-drift-reviewer` GO. `test-change-reviewer` GO; los 13 casos que señaló sin cobertura quedaron restituidos. `ds-owner`, veredicto visual: aprobado con observaciones; la fecha (P1) quedó corregida. `sr-qa` encontró cuatro defectos con su E2E nuevo (contraste de la cifra seleccionada, pestañas sin teclado, foco al validar y nombre accesible), corregidos en la ola.

**Evidencia previa al commit**

| Gate                      | Resultado                                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Lint y typecheck          | Sin errores en `shared`, `ui`, `api`, `web` y `portal`                                                                  |
| `shared` / `ui`           | 80 suites, 1057 pruebas (base 79 / 1054) / 110 suites, 1498 pruebas (base 109 / 1473); cobertura de líneas 92,86 %      |
| `portal` / `web`          | 546 suites, 7028 pruebas, 1 omitida (base 6993) / 54 suites, 504 pruebas                                                |
| `api`, completa           | 772 suites, 11526 pruebas, 11 omitidas (base 11520); sin Postgres ni Redis                                              |
| Reutilización             | `ui-reuse.arch.spec` en verde; `ui-reuse.baseline.json` sin cambios                                                     |
| E2E                       | `portal-crm-oportunidades-tablero` (nuevo) 81 de 81 en 1090 y 390 px, claro y oscuro; `portal-crm-expedientes` 15 de 15 |
| Herramientas y documentos | `test:tooling` 411 de 413, 2 omitidas; `sync:*:check` y auditorías documentales en verde                                |

Tras la corrida completa cambió el formato de fecha; se verificó con los specs relacionados (portal 113 suites / 2024 pruebas; ui 5 / 187), typecheck y los dos E2E.

**Sin corregir**

- El Inicio cuenta «Listo para instalación» como abierta y enlaza a «Abiertas»: su cifra puede no coincidir con la pestaña hasta la ola 3 (P4).
- `CreateContractDialog` y `ContractDetailDrawer` siguen diciendo «SOHO»; entran en la ola 3.
- El PRD dice «Canal de captación».
- `baseline.passed` de `e2e/r41-shards.json` sigue en 399; se sube con el conteo de la primera corrida de CI.

**No verificado:** el orden por nombre contra Postgres real (depende de la collation); pruebas de integración y `*-live`; el tiempo del E2E nuevo en CI (estimado en local: unos 3 min, en la parte 2); contraste en oscuro del texto de la cifra seleccionada medido a mano; el parpadeo de la fecha mientras carga la zona; lector de pantalla; navegadores distintos de Chromium; el resultado en el estable.

## Ola 3 — Barrido (2026-12-20)

Encargo: [`PROMPT-TRANSVERSAL-ESTILO-SUAVE-OLA3-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-ESTILO-SUAVE-OLA3-v1.0.md). Se construyó sobre la ola 2 sin commit; el dueño aceptó un solo commit para las dos.

**Qué cambia**

- Los perfiles con `crm.expedientes.list` o `crm.expedientes.read` leen la zona de la empresa (decisión del dueño). `GET /wfm/agenda-settings` sigue devolviendo solo la zona; la lista pasa de 12 a 14 claves.
- El tablero ya no pinta «Creada» con la zona del navegador: muestra el marcador de carga mientras la zona llega y «Fecha no disponible» si falla o no hay permiso.
- El Inicio cuenta como abiertas las etapas de la pestaña «Abiertas», desde `@iwana/shared` (P4).
- `PulseStrip` con cantidad impar de cifras: la última ocupa dos columnas entre `sm` y `xl`. Quita la celda vacía del Inicio y del directorio de empresas de la consola.
- «SOHO» pasa a «Micronegocio» y «Pyme» a «PyME» en contratos y en el simulador de impuestos.
- El campo de archivo del diálogo de contrato usa `line-field`. En ajustes de operación en campo, el botón largo ya no se sale de su tarjeta a 390 px.

**Decisiones**

| Decisión                                                                                                     | Motivo                                                                        |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `useOptionalCompanyZone()` devuelve zona y estado de carga; `useOptionalCompanyTimeZone` no cambia           | Sin distinguirlos, «Fecha no disponible» parpadeaba en cada carga del tablero |
| Selector de color, marcador «sin asignar», zona de carga del logo y lienzo de firma siguen en `line-control` | §2.2 los trata como controles                                                 |
| `FilterChip` (peso 500) y `SegmentedControl` (radio 12) no se tocan                                          | Es lo que fijan §3.15 y §3.9; unificarlos a píldora es decisión del dueño     |
| «Pyme» → «PyME»                                                                                              | Dictamen de `ds-owner`; no estaba en el plan                                  |

**Recorrido visual (`sr-qa`):** 52 de 52 rutas del portal y 9 de 9 de la consola, en claro y oscuro, a 1090 y 390 px, con API simulada. Todos los botones salvo las piezas de arriba son píldora de peso 600; los 618 campos y 534 disparadores de lista o fecha llevan `line-field`; ninguna página ni tabla desborda. Los dos hallazgos que se notaban (botón de operación en campo y celda vacía de la consola) se corrigieron en la ola.

**Pendientes para la revisión de cada pieza** (anotados en el contrato v2.54)

- `SectionAccordion variant="card"` cerrado: radio 20, `border-gray-50` y `shadow-sm`, que sigue pintando en oscuro; 8 pantallas.
- `CheckboxCard`, `RadioCardGroup` y `FormSection` con `border-gray-*`; `.portal-input-surface` sin uso.
- 11 `<input type="file">` nativos que deberían usar `FileDropzone`.
- `PulseStrip` `compact` con cantidad impar puede dejar una celda vacía bajo `lg`; no se vio en pantalla.
- Búsqueda por nombre y filtro por documento viajan en la URL del tablero y quedan en el historial del navegador; es anterior a la fase (`sec-eng`, bajo).

**Revisiones:** `sec-eng` GO sobre el acceso a la zona y el listado, sin hallazgos medios ni altos. `test-change-reviewer` GO; sus cuatro observaciones menores quedaron cerradas. `ds-owner`: aprobado con observaciones.

**Evidencia previa al commit (olas 2 y 3 juntas)**

| Gate                      | Resultado                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Lint y typecheck          | Sin errores en `shared`, `ui`, `api`, `web` y `portal`                                                             |
| `shared` / `ui`           | 80 suites, 1057 pruebas (base 79 / 1054) / 110 suites, 1501 pruebas (base 109 / 1473); cobertura de líneas 92,86 % |
| `portal`                  | 546 suites, 7041 pruebas, 1 omitida (base 6993)                                                                    |
| `web` / `api`             | 54 suites, 505 pruebas (base 504) / 772 suites, 11529 pruebas, 11 omitidas (base 11520); sin Postgres ni Redis     |
| Arquitectura y acceso     | 39 `*.arch.spec` en verde; `ui-reuse.baseline.json` sin cambios                                                    |
| E2E                       | Tablero y oportunidades 96 de 96; Inicio 51 de 51; estilo en la consola 8 de 8                                     |
| Herramientas y documentos | `test:tooling`, `sync:*:check` y auditorías documentales en verde                                                  |

En la primera corrida completa del portal falló `AssetLoansPanel.spec.tsx` («muestra estado vacío cuando no hay comodatos»), ajeno a la fase. Pasó en la corrida completa siguiente, 5 de 5 aislado y 3 de 3 con otro spec en paralelo: intermitente bajo carga, sin causa en el diff.

**No verificado:** el marcador de carga de la fecha y el Inicio a 1090 px en un navegador con datos reales; dos rutas que la simulación dejó en error o «no encontrado» (regularizar aprovisionamiento y detalle de un servicio); tablas con datos de usuarios del portal y de usuarios y auditoría de la consola; diálogos de segundo nivel y paneles laterales; lo ya listado en la ola 2.

## Cierre de la fase (2026-12-21)

**Correcciones tras ver el tablero en el estable con datos reales** (un nombre de 45 caracteres; las pruebas usaban nombres cortos)

| Commit     | Defecto                                                                                              | Arreglo                                                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `2698a365` | La tabla medía 780 px en 753 y cortaba la flecha; en el celular el nombre se salía de la tarjeta     | El nombre se recorta con puntos suspensivos y lleva `title`; la fecha va en una línea                                            |
| `56af0c56` | «Origen» quedaba en 94 px y cinco líneas (fila de 105 px)                                            | Ancho mínimo en la celda y canal en una línea                                                                                    |
| `56af0c56` | En el celular la pestaña «Cerradas» quedaba fuera de la vista y el borde atenuado de `Tabs` no salía | Bajo `sm` se ocultan el icono y el conteo (decisión del dueño; el conteo sigue en el nombre accesible); `Tabs` observa sus hijos |

Medido en el estable a 1090 px: desborde 27 → 0 px, «Origen» 94 → 176 px, fila 105 → 69 px. A 375 px las tres pestañas caben (342 de 342 px) con 44 px de alto. E2E del tablero: 91 de 91 con `fb80bbe1`.

**Despliegue al estable** (desde commits locales, runbook §1.3): `d72c7513` en consola, portal, API y worker, sin migraciones ni cambios de compose o nginx; luego solo el portal en `2698a365` y `56af0c56`. Los nueve contenedores quedaron sanos. Respaldo usado: el volcado horario previo (runbook §1.3, paso 6), sin restore de prueba. CA-11 en modo remoto: 92 de 93. Falla C7 (log de acceso de nginx): `docker logs --since` devuelve vacío para el contenedor de nginx con Docker 29.10.2, aunque el log tiene las líneas esperadas; el despliegue no tocó nginx y no se sabe si ya pasaba.

**Líneas de la fase** (`afc75c4e..fb80bbe1`): código y pruebas, 106 archivos, +4972 −1035; documentos, 10 archivos, +1796 −182.

**Atajos**

| Marcador                                             | Dónde                             | Cuándo subir                                   |
| ---------------------------------------------------- | --------------------------------- | ---------------------------------------------- |
| Orden por nombre sin índice sobre `LOWER(full_name)` | `expediente.service.ts`           | Si el listado por nombre se vuelve lento       |
| Tonos de etapa de la ficha fuera de `StageBadge`     | `expediente-ui.ts`                | Al revisar la ficha de la oportunidad          |
| Relleno `xl:[&_td]:px-2` en la tabla de perfiles     | `AccessControlSettingsClient.tsx` | Prop de densidad de `Table` al segundo consumo |

**Regresión hallada por el gate del tren** (`fb80bbe1`): el tablero cambió el formulario de alta en la página por una ventana, y tres entradas (redirección de «nuevo suscriptor», lista de suscriptores y avisos de primeros pasos) siguen enlazando al ancla `#nueva-oportunidad`: llegaban al tablero sin abrir nada. Ahora el ancla abre la ventana si el perfil puede crear, y al cerrarla se quita de la dirección. La destapó `portal-crm-contact-pending-live.spec.ts`, que solo corre con API real; quedó adaptado y exige que la ventana abra tras la redirección.

**Gates** ([lista de `AGENTS.md`](../../AGENTS.md)): `pnpm prepush` sobre `fb80bbe1`, 28 comprobaciones, 0 fallos y 2 avisos que solo cubre CI (611 suites de `api` y 323 de `portal`), en 1334 s. La corrida anterior, sobre `56af0c56`, dio el rojo de arriba.

| Gate                                   | Resultado                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------- |
| Lint y typecheck                       | 8 paquetes, sin errores                                                                     |
| Unit `api` / `portal` / `web`          | 696 / 2066 / 472 pruebas, 0 fallos (relacionadas con el cambio)                             |
| Unit `worker` / `db` / `shared` / `ui` | 284 / 498 (paquete completo) / 107 / 1219 pruebas, 0 fallos                                 |
| E2E portal / consola / API real        | 272 pasan y 8 omitidas (9 specs) / 8 de 8 / 103 de 103 (4 specs)                            |
| Herramientas y documentos              | `test:tooling` 411 pasan, 0 fallos; `sync:*:check` y auditorías documentales en verde       |
| Seguridad, boundaries y contratos      | `sec-eng`, `boundary-reviewer` y `contract-drift-reviewer` GO (olas 2 y 3); sin migraciones |

Las suites completas de los cinco paquetes corrieron antes del commit de las olas 2 y 3 (tabla de la ola 3); después solo cambió el tablero del portal y `Tabs`. Revisión documental (`docs-governance`): sin hallazgos de nombre, carpeta, enlaces ni PII; sus dos bloqueantes (G6.5 anunciado sin registro y gates sin cifras) se corrigieron aquí.

**G6.5: GO** sobre `d19eb154`, CI [50855295628](https://github.com/Sleybc/iWana-neXt/actions/runs/50855295628) y E2E Web Admin Smoke [50855295556](https://github.com/Sleybc/iWana-neXt/actions/runs/50855295556), en verde. La corrida anterior, [50848863417](https://github.com/Sleybc/iWana-neXt/actions/runs/50848863417) (`f38d10c4`), salió en rojo en «E2E portal» y R4.1 parte 2/2. La línea base de R4.1 (`e2e/r41-shards.json`) se subió el 2026-12-24.

**Pendientes**

| Pendiente                                                                              | Responsable         |
| -------------------------------------------------------------------------------------- | ------------------- |
| C7 de CA-11: leer el log de nginx sin `--since`                                        | `plat-ops`          |
| Redesplegar el portal (`fb80bbe1`) y la consola (arreglo de `Tabs`)                    | `plat-ops`          |
| Capturas `*-win32.png` desfasadas desde la ola 1                                       | `sr-qa`, en Windows |
| Pendientes de piezas anotados en la ola 3 y en el contrato v2.54                       | `ds-owner`          |
| Siguiente módulo del programa: ficha de la oportunidad (`StageFunnel`, tonos de etapa) | Dueño               |

**No verificado:** la pestaña «Abiertas» con filas y el orden por nombre o fecha con datos reales (el estable tiene una oportunidad); el orden por nombre contra la collation de Postgres; el arreglo global de `Tabs` contra los E2E de otras pantallas con pestañas fuera del gate del tren; anchos menores de 375 px; lector de pantalla y navegadores distintos de Chromium.
