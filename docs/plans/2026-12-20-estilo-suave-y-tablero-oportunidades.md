# Plan — Estilo suave y tablero de Oportunidades

**Versión:** 1.0 · **Fecha:** 2026-12-20 · **Estado:** Aprobado por el dueño el 2026-12-20 («Aprobar y lanzar»), con las recomendaciones P1 a P7 · **Emitido por:** AI-EM-ARCH (modo Orquestador)
**Origen:** revisión de UI/UX módulo por módulo que pidió el dueño el 2026-12-20; primer módulo, CRM Oportunidades.
**Definición:** lámina [`prototipo_oportunidades.html`](../prototipo/prototipo_oportunidades.html) («Lo decidido») y [contrato visual](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) v2.53. Citado como §.

## Objetivo

Devolver a todo el sistema el estilo suave de v0.1.1 (botón en píldora, borde de campo claro, sombra suave) y reordenar el tablero de Oportunidades para que la lista sea lo primero que se ve. Medido el 2026-12-20 en el estable a 1090 × 978 px: la lista empieza al 72 % del alto y la tabla mide 968 px en 747 px. La lámina la deja empezando al 42,7 % y sin desplazamiento lateral.

## Decisiones del dueño (2026-12-20)

| #   | Decisión                                                                                         | Respuesta del dueño                      |
| --- | ------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| D1  | Estilo «Suave (anterior)» con sombra suave                                                       | «Sí, Suave»                              |
| D2  | Alcance del estilo                                                                               | «Todo el sistema»                        |
| D3  | Cifras del tablero                                                                               | «Como el Inicio»                         |
| D4  | «Listo para instalación»                                                                         | En la pestaña «En instalación»           |
| D5  | Asesor de origen                                                                                 | En el diálogo, opcional                  |
| D6  | Botón «Nueva oportunidad»                                                                        | En la cabecera («sigo tu recomendación») |
| D7  | Pestañas                                                                                         | «Dentro de la tarjeta»                   |
| D8  | Riesgo aceptado: borde de campo 1,47:1 frente a 3:1 (WCAG 1.4.11), ahora en todo el sistema (§7) | Aceptado al aprobar el plan              |

**Nota (2026-12-24):** el dueño supera D3 y D7 con un solo diseño de indicadores: las cifras son tarjetas compactas que filtran y se retiran las pestañas (contrato visual v2.61, §3.24 y §3.33). CA-1 sigue vigente.

## Preguntas resueltas con la recomendación

Aprobadas en bloque el 2026-12-20; ninguna quedó abierta.

| #   | Pregunta                                                                              | Recomendación                                                        | Bloquea |
| --- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------- |
| P1  | Borde del botón secundario: `iwana-primary-300` o `iwana-primary` al 25 % (v0.1.1)    | Al 25 %, como v0.1.1 y la lámina                                     | Ola 1   |
| P2  | «Origen» como nombre único (hoy «Fuente» en la tabla, «Canal de captación» en el PRD) | «Origen»; la lámina lo marca adoptado y revisable                    | Ola 2   |
| P3  | Orden por nombre y fecha en la tabla: exige parámetros nuevos en la API               | Incluirlo en la ola 2 (bloque 2A)                                    | Ola 2   |
| P4  | ¿El Inicio sigue contando «Listo para instalación» como oportunidad abierta?          | No: usar la misma agrupación del tablero                             | Ola 3   |
| P5  | `StageFunnel`, `PipelineBoard` y el conmutador Tabla/Tablero de §3.24                 | Fuera de esta fase; se deciden al revisar la ficha de la oportunidad | Alcance |
| P6  | La Firma iWana §3 elem. 2 y §4 ítem 3.6 quedan superadas por v2.53                    | Enmendarla en el bloque 1B                                           | Ola 1   |
| P7  | Responsable en la fila: no cabe a 1090 px sin desplazar la tabla                      | Solo en la tarjeta de celular, como la lámina                        | Ola 2   |

## Olas

Cada ola cierra con commits locales; el push sale por tren (ADR-107). No hay launcher: despacha esta misma sesión (ADR-107 D8).

| Ola                            | Entrega                                                                                        | Orden     |
| ------------------------------ | ---------------------------------------------------------------------------------------------- | --------- |
| **1 Piezas compartidas**       | Todo el sistema pasa al estilo suave sin tocar pantallas                                       | Primera   |
| **2 Tablero de Oportunidades** | Lista arriba, diálogo de alta, cifras que filtran, pestañas en la tarjeta, tarjetas en celular | Tras la 1 |
| **3 Barrido**                  | Clases a mano que no heredan el cambio, Inicio y comprobación visual por módulo                | Tras la 1 |

2 y 3 no comparten archivos y pueden avanzar a la vez; los gates corren en serie.

### Ola 1, detalle

- **Alcance (§ v2.53):** `globals.css` (tokens `--color-line-field`, `--color-line-field-hover`, sombra suave vigente), `lib/field.ts`, `Button`, encabezado de `Table`, `Card`, `MetricCard`, `DataList`, `PulseStrip` (`density="compact"`, `pressed`), `StackedBar` (`ramp`, `showValue`), botones de icono de la barra superior, marco de 96 rem y los 10 componentes que usan `border-line-control` por su cuenta (`Calendar`, `Checkbox`, `Radio`, `FilterChip`, `MultiSelect`, `FileDropzone`, `ProgressMeter`, `ReceiptProgress`, `Stepper`, `TimeGrid`): cada uno sigue lo que diga §2.2 para campo o para control.
- **El acceso no cambia:** `auth-form-styles.ts` fija su radio, peso y sombra para no heredar la píldora.
- **Pruebas que cambian de expectativa** (factibilidad de `fe-platform`): 15 specs de `packages/ui`, `globals.dark-tokens.spec`, `ui-reuse.engine.spec`, 3 specs del portal y `ui-dark-primitives.spec` de la consola. La sombra usa el token, no un valor arbitrario, para no mover `ui-reuse.baseline.json`.
- **Criterios de aceptación:**
  1. Botón primario, secundario, fantasma y destructivo en píldora con peso 600, en claro y oscuro; `sm` y `md` conservan su alto y los 44 px táctiles.
  2. Campo en reposo con `line-field`, al pasar el cursor con `line-field-hover`, con foco el anillo único de ≥3:1 y con error borde y texto de error.
  3. Tarjetas y `PulseStrip` con la sombra suave en claro; en oscuro, sin sombra visible (§2.11).
  4. Las pantallas de acceso de portal y consola se ven igual que antes de la ola (E2E de acceso sin cambios de expectativa).
  5. Ningún E2E existente cambia de expectativa salvo los 4 que leen `borderRadius`.

### Ola 2, detalle

- **Alcance:** `ExpedientesLandingClient.tsx`, `expediente-list-view.ts` y `expediente-ui.ts` del portal; `expediente-list-view.ts` y el listado en `apps/api/src/modules/crm/expedientes/`; `StageBadge` nuevo en `@iwana/ui`. La ficha `[id]` queda fuera.
- **Una sola fuente de la agrupación por etapa:** hoy hay una definición en la API y tres copias en el portal. La ola deja una en `packages/shared` y las demás la consumen.
- **Spec a enmendar:** `docs/specs/2026-05-11-crm-postconversion-listing-design.md`, reglas 54-55 y 155-156.
- **Criterios de aceptación:**
  1. A 1090 × 978 px la primera fila de la tabla empieza antes del 45 % del alto y la tabla no se desplaza de lado.
  2. «Nueva oportunidad» abre un diálogo con nombre, tipo de cliente, origen y asesor de origen opcional; al cerrar, el foco vuelve al botón. «Origen» no llega preseleccionado.
  3. Las cuatro cifras coinciden con las pestañas y filtran al pulsar; la seleccionada no depende solo del color. Sin `crm.expedientes.read` no hay cifras y las pestañas siguen funcionando.
  4. «Listo para instalación» aparece en «En instalación» en la API, en las pestañas y en las cifras.
  5. La fila completa abre la oportunidad, hay un solo enlace por fila y la etapa lleva icono y texto.
  6. Bajo `md` el listado son tarjetas y la página no desborda a 390 px.
  7. Vacío de primera vez, sin resultados, carga y error conservan su acción; sus textos son los de la spec de 2026-05-11 §9.5, tomados de la lámina.

### Ola 3, detalle

- **Alcance:** «SOHO» pasa a «Micronegocio» en `CreateContractDialog.tsx:64` y `ContractDetailDrawer.tsx:63` (la ola 2 lo cambió en Oportunidades); `CreateContractDialog.tsx:969` (campo a mano) y los tres usos decorativos de `border-line-control` del portal; en el Inicio, la celda gris vacía con cinco cifras a 1090 px y la definición de «abiertas» (P4); recorrido visual de cada módulo del portal y de la consola en claro, oscuro y 390 px, con lista de lo que no heredó el estilo.
- **Zona horaria en Oportunidades (decisión del dueño, 2026-12-20: «inclúyelo en la ola 3»):** `crm.expedientes.list` y `crm.expedientes.read` entran en `COMPANY_ZONE_READ_PERMISSIONS`, para que la fecha «Creada» salga en la zona de la empresa también con un perfil que solo tiene Oportunidades. Con eso se retira el atajo de `expediente-ui.ts` que caía a la zona del navegador. Revisa `sec-eng` (ADR-120 D1).
- **Criterios de aceptación:**
  1. Un perfil con solo `crm.expedientes.list` lee `GET /wfm/agenda-settings`; uno sin ninguna clave de la lista sigue recibiendo 403.
  2. Sin zona disponible, el tablero no pinta la fecha con la zona del navegador.
  3. El Inicio cuenta como abiertas las mismas etapas que la pestaña «Abiertas», desde `@iwana/shared`, y a 1090 px no queda una celda vacía con cinco cifras.
  4. Ningún texto visible dice «SOHO».
  5. El recorrido deja una lista por módulo de lo que no heredó el estilo, con captura, en claro, oscuro y 390 px.
- **No incluye** rediseñar ninguna otra pantalla: lo que el recorrido encuentre entra a la revisión de su módulo.

## Dispatch de agentes y skills

Skills comprobadas en disco el 2026-12-20. Se leen antes de escribir código. Abreviaturas: **FE** = `frontend-dev-guidelines`, `core-components`, `tailwind-patterns`; **BE** = `nestjs-expert`, `openapi-spec-generation`, `testing-patterns`.

| Bloque                                                             | Subagente     | Skills obligatorias                                                 | Apoyo (condición)                                                        | Descartadas y por qué                                  | Gate ejecutable                            |
| ------------------------------------------------------------------ | ------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------ | ------------------------------------------ |
| 1A Tokens y piezas compartidas, con sus specs                      | `fe-platform` | FE, `testing-patterns`                                              | `wcag-audit-patterns` para foco y error del campo                        | `i18n-localization`: sin textos ni formatos            | Jest de `@iwana/ui` completo; typecheck    |
| 1B Skills de identidad, `core-components` y Firma al día con v2.53 | `ds-owner`    | `core-components`, `iwana-identity-ui-review`, `docs-architect`     | `skill-creator` al editar un `SKILL.md`                                  | `tailwind-patterns`: no construye                      | `pnpm sync:skills`                         |
| 2A Agrupación única por etapa y orden del listado (P3)             | `sr-backend`  | BE                                                                  | `postgresql` si el orden por nombre pide índice                          | `database-migration`: sin esquema                      | Jest de `modules/crm/expedientes`          |
| 2B `StageBadge` y tablero                                          | `fe-platform` | FE, `system-vocabulary-review`                                      | `wcag-audit-patterns` para diálogo y celdas que filtran                  | `frontend-security-coder`: sin contenido externo nuevo | Jest de `crm/expedientes` y de `@iwana/ui` |
| 2C Enmienda de la spec de 2026-05-11                               | `prod-ux`     | `docs-architect`, `system-vocabulary-review`                        | —                                                                        | `brainstorming`: la lámina ya define el flujo          | —                                          |
| 3A Clases a mano e Inicio                                          | `fe-platform` | FE                                                                  | `wcag-audit-patterns` si cambia el orden de lectura                      | `i18n-localization`: sin formatos                      | Jest del portal                            |
| 3A-bis Lectura de la zona con permisos de Oportunidades            | `sr-backend`  | `nestjs-expert`, `auth-implementation-patterns`, `testing-patterns` | —                                                                        | `openapi-spec-generation`: el contrato HTTP no cambia  | Jest de `modules/wfm` y de `@iwana/shared` |
| 3B Recorrido visual por módulo                                     | `sr-qa`       | `e2e-testing-patterns`, `wcag-audit-patterns`                       | `anthropic-skills:built-in-browser (solo Claude Code)` para la evidencia | `testing-patterns`: no escribe unitarias               | —                                          |

**Cierre común de cada ola**, en este orden:

| Bloque                | Subagente                 | Skills obligatorias                        | Condición                                                    |
| --------------------- | ------------------------- | ------------------------------------------ | ------------------------------------------------------------ |
| Pruebas y E2E         | `sr-qa`                   | `testing-patterns`, `e2e-testing-patterns` | Siempre; en la 2, E2E del tablero a 1090 y 390 px            |
| Pruebas modificadas   | `test-change-reviewer`    | — (su perfil)                              | Olas 1 y 2: cambian expectativas existentes                  |
| Contratos compartidos | `contract-drift-reviewer` | — (su perfil)                              | Ola 2: agrupación en `packages/shared` y parámetros de orden |
| Límites y tenancy     | `boundary-reviewer`       | — (su perfil)                              | Ola 2                                                        |
| Veredicto visual      | `ds-owner`                | `iwana-identity-ui-review`                 | Todas, contra la lámina y §v2.53                             |
| Gates y conteos       | `gate-verifier`           | `iwana-test-evidence`                      | Siempre: un `prepush` por tren                               |

**Modelo y esfuerzo** (informe de roles §19): los del frontmatter. Excepciones en `high`: `fe-platform` en 1A (cambia primitives compartidas y sus estados accesibles) y en 2B (permisos y foco).

## Línea base de pruebas

La llena el bloque 1A antes de tocar código (skill `iwana-test-evidence` → «Línea base»). Punto de partida conocido, del 2026-12-20 sobre `afc75c4e`: `@iwana/ui` 107 suites / 1435 pruebas.

| Paquete         | Suites | Pruebas | Omitidas |
| --------------- | ------ | ------- | -------- |
| `@iwana/ui`     | 107    | 1435    | 0        |
| `@iwana/portal` | 546    | 6993    | 1        |
| `@iwana/web`    | 54     | 504     | 0        |
| `@iwana/api`    | 772    | 11520   | 11       |

Medido el 2026-12-20 sobre `afc75c4e` con `pnpm --filter <paquete> exec jest --maxWorkers=2`, en serie y sin cambios de la ola; «Pruebas» es el total (incluye las omitidas). `@iwana/api` no se corrió en local: son los conteos del job «Unit tests (api)» de la última corrida de CI verde de `main`, la de `437590cf` (v0.1.3, run 50141775096). La corrida de `afc75c4e` quedó cancelada; entre ambos commits solo cambió UI de acceso, así que el sustituto vale para api.

## Gates y documentos

- El encargo de cada ola va en `docs/prompts/PROMPT-TRANSVERSAL-ESTILO-SUAVE-OLA{N}-v1.0.md` y se escribe al lanzarla.
- Un informe por fase, `docs/informes/INFORME-TRANSVERSAL-ESTILO-SUAVE-v1.0.md`, que nace en la ola 1; `docs-governance` y `pnpm release patch`, una vez al cierre.
- El despliegue al estable sale del commit local al cerrar cada ola, para que el dueño vea el resultado en la pantalla real.

## Riesgos y lo no verificado

- **Accesibilidad:** el borde de campo queda en 1,47:1 (2,54:1 al pasar el cursor) frente al mínimo de 3:1. Riesgo aceptado por el dueño y registrado en §7. Mitigación: etiqueta siempre visible, foco y error por encima de 3:1. El anillo de foco se comprueba en 1A; la lámina lo cita sin haberlo verificado.
- **Alcance real de la ola 1:** cambia cómo se ven todas las pantallas a la vez. No hay comparación visual automática en los E2E; la red es el recorrido 3B.
- **Contrastes:** todos los de v2.53 son cálculo, ninguno medido en navegador.
- **Tailwind:** falta comprobar que `var(--color-gray-*)` sobrevive al build (v2.53, «No verifiqué»).
- **Estable con pocos datos:** tiene una sola oportunidad; el tablero con muchas filas solo se vio en la lámina.
- **Sin comprobar:** lector de pantalla real; navegadores distintos de Chromium; si los E2E del tablero afirman conteos por pestaña (`e2e/tests/portal-crm-expedientes.spec.ts:826-840`); usos de la agrupación fuera de `crm/expedientes`.
- **Defecto anotado, fuera de alcance:** en el Inicio a 1090 px queda un bloque gris vacío junto a la quinta cifra; entra en 3A.
