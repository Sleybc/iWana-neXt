# PROMPT — TRANSVERSAL · Lenguaje visual único, ola 6b (primitives faltantes, retiro final y Agenda)

**Versión:** 1.0 · **Fecha:** 2026-12-14 · **Emitido por:** AI-EM-ARCH
**Plan:** [`docs/plans/2026-12-08-lenguaje-visual-unico.md`](../plans/2026-12-08-lenguaje-visual-unico.md) v1.8 (bloques y dispatch de la ola 6b) · **Contrato congelado:** [`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) **v2.40** (v2.41 la redacta B1 y la aprueba el dueño)
**Parte de:** `main` en `bef07f66`, publicado y con CI en verde (run 49452200626). Hay cambios sin commitear de otra sesión en `apps/api/src/modules/crm/**`.

## Decisiones del dueño (2026-12-14)

- Alcance: «6b = primitives + Agenda (Recomendado)». Los flujos como página pasan a una fase propia, «Adopción de flujos», y esta fase cierra al terminar 6b.
- Contrato: «Borrador primero, apruebo yo (Recomendado)». **Nada se construye antes del visto bueno del dueño a la v2.41.**

## Entradas

- `AGENTS.md` y el plan.
- El informe [`INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md`](../informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md):
  - «Ola 6a», con la **tabla consolidada para 6b** (filas 1-27), los P3 de B8 y los `// atajo:`;
  - «Ola 4», con las piezas del calendario (A1, `CalendarGrid`, `EventBlock`, `DragHandle`, `TimePicker`, celda del mes acotada).
- Del plan: las primitives de la tabla consolidada de 5a («Agregado a la ola 6», B7 de 5a).
- Del contrato: §3.5bis, §3.13, §3.15, §3.16, §3.17, §3.19 Agenda, §3.33, §3.36 y §4.4-§4.5.
- `apps/portal/src/architecture/ui-reuse.baseline.json` y el de `apps/web`.

## Alcance

La ola se parte en dos tramos **en serie**, en esta misma sesión, cada uno con su gate y su commit local.

| Tramo | Qué                                | Contenido                                                                                                             |
| ----- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 6b1   | Primitives y retiro final del gate | Filas 1-24, 26 y 27 de la tabla de 6a, más las primitives de 5a sin consumidor de flujo; los 9 `EmptyState` de la web |
| 6b2   | Agenda (§3.19)                     | Fila 25: `components/scheduling/` (383 grises, U1 `<table>` y `<button>`), piezas del calendario y A1                 |

Base del portal tras 6a (B0 da el conteo exacto):

| Regla                       | Hoy                         | Meta al cerrar 6b                                                            |
| --------------------------- | --------------------------- | ---------------------------------------------------------------------------- |
| `U1` (button, input, table) | 13 / 3 / 3                  | 0; ESLint U1 a `error` en el portal                                          |
| `U2`                        | 10 en 4 archivos            | 0; ESLint U2 a `error` en el portal                                          |
| `U4:gray`                   | 383 en 21 archivos          | 0                                                                            |
| `U4:hex`, `h-arbitrary`     | 5 / 5                       | 0, o excepción con veredicto de ds-owner (`CoverageMap` usa colores de mapa) |
| `U5:classname-*`            | 13 importadas, 2 declaradas | 0                                                                            |
| `U6` (medida)               | portal 60, web 8            | Baja; se mide y se fija su línea base                                        |

**Una primitive entra solo si tiene consumidor en el portal o la web hoy.** Las que solo pide un flujo de la fase siguiente (por ejemplo `SecretOnceNotice`, `MfaEnrollmentSteps`, `DeadlineIndicator`, editor de permisos) **no** entran: se anotan para «Adopción de flujos».

**Fuera de 6b:**

| Qué                                                                                                                                                                                                                                               | Destino                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Flujos de Red 2, 3 y 5, creación de tareas, OC como página, Ajustes (§3.18), Usuarios (§3.25), Perfil (§3.27), Incidentes (§3.30), Importación (§3.35), consola web (§3.31, §3.37), tablero de Inventario (§3.21), Comercial (§3.40), P2-5 y P2-8 | Fase «Adopción de flujos» |
| 44 px sin CA (lista de v2.39)                                                                                                                                                                                                                     | Fase «Adopción de flujos» |
| Backend, API, datos, textos legales y valores regulados                                                                                                                                                                                           | —                         |

## Regla de archivos ajenos, reglas del dueño y lecciones

Las mismas de [`PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA6A-v1.0.md`](PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA6A-v1.0.md), secciones «Regla de archivos ajenos», «Reglas del dueño» y «Lecciones». Además:

- **Gate local:** el commit de cada tramo pasa `pnpm prepush` antes de cualquier push. Las patas sobre el árbol (sin commit) las corre `gate-verifier` a mano.
- **Conteos:** usa el motor del gate o un parser de JSX, no un `grep` por línea (en 6a, el `grep` contó 22 y 191 donde había 16 y 9).
- **Regresiones de la propia ola:** si un bloque descubre que la ola rompió algo, se corrige en la ola con una prueba que falla sin el arreglo. No pasa a B8 como duda.

## Bloques

Orden, en serie:

- **6b1:** B0 → B1 (borrador v2.41, **espera al dueño**) → B2 → B3 → B4 → B5 → B6 → B7 → B8 → B9 → commit 6b1.
- **6b2:** B0b → BZ1 → BZ2 → BZ3 → commit de zona horaria → B10 → B11 → B6b → B7b → B8b → B9b → commit 6b2.

### BZ1 a BZ3 — Zona horaria de la Agenda (ampliación del dueño, 2026-12-15)

Regla: la Agenda pinta, posiciona, filtra y **guarda** en la zona de la empresa, nunca en la del navegador. Decisiones en el plan, «Ampliación de 6b2».

- **BZ1 (`sr-backend`):** `GET /wfm/agenda-settings` → `{ timezone }`, de solo lectura, con `WfmTenantSettingsReadPort.getTimezone` y el tenant del JWT; lo lee todo rol que hoy abre la Agenda y nadie más. «Hoy» y «próximos 7 días» de `wfm-dashboard.service.ts` en la zona de la empresa. Los endpoints existentes no cambian.
- **BZ2 (`fe-platform`):** un solo módulo de hora por zona en `packages/shared`, sin dependencia nueva, que absorbe `dashboard-day.ts`; `timeZone` obligatoria, sin valor por defecto, para que un olvido no compile. Si la zona no carga: error con «Reintentar», sin horas ni acciones de agendar. Rótulo bajo el título. Fuera: `TaskForm` y `ExecutionOrdersClient`.
- **BZ3:** navegador en Los Ángeles y Madrid con empresa en Bogotá, y empresa en Nueva York con cambio de horario. Elegir 09:00 envía las 09:00 de la empresa. Cada prueba falla sin el arreglo.

### B0 / B0b — Línea base (`gate-verifier`)

Tests de `@iwana/ui`, `@iwana/portal` y `@iwana/web` en serie y sin caché, E2E de las carpetas del tramo (`--workers=1 --retries=0`, en una copia fuera del repo), conteos con el motor del gate y `git status --short`.

### B1 — Borrador v2.41 (`ds-owner`)

- Una entrada por primitive o variante nueva, con API, receta (tokens de §2), estados, comportamiento de teclado y foco, y los CA que mide sr-qa. Parte de las filas de la tabla de 6a y de las primitives de 5a.
- Incluye las piezas del calendario de 6b2 (`CalendarGrid`, `EventBlock`, `DragHandle`, `TimePicker`, celda del mes acotada), para que el dueño apruebe una sola versión.
- Marca qué es **aditivo** y qué **no**. Lista las que se descartan por no tener consumidor hoy.
- No escribe código ni toca el contrato: el borrador va en el informe. **El dueño lo aprueba** por el orquestador; con su visto bueno, ds-owner lo registra en el contrato con Edit.

### B2 — Primitives de formulario y selección (`fe-platform`)

`Combobox`, `Radio`/`RadioGroup`, `Disclosure`, `Stepper`, `FormPage` + `FormActionBar` con la guardia de salida, y `EmptyState size="compact"`, en `@iwana/ui` con sus specs. Adopción: `CatalogPicker`, `SearchablePicker`, `TimeFieldSelect`, `PurchaseProductSearch` (U1/U2 a 0), `StockIssueCreateModeParts` (filas 6-7) y los formularios largos de la fila 16. Retira los `// atajo:` que cubren.

### B3 — Primitives de visualización y navegación (`fe-platform`)

`Sparkline`, `ModuleSubnav`, `DropZone`, `InfoHint`, `ListGroup`, `ProgressMeter` y las variantes aditivas aprobadas (`Alert action`, `Panel action`, `ModuleDashboard actions`, `OperationalSidePeek size="xl"`). Adopción: filas 1-5, 8, 10-12, 15 y 21, y los P3 de B8 de 6a que la v2.41 cubra.

### B4 — Consolidación y retiro final (`fe-platform`)

- Fila 14: el `PageHeader` local de la web pasa al de `@iwana/ui`.
- Fila 18: `PortalConfirmationDialog` y el `ConfirmDialog` local de la web pasan al de `@iwana/ui`.
- Filas 19, 20, 23 y 24: `TableRowActions`, un solo hook de media query, la barra de filtros de `ExecutionOrdersToolbar` y las clases de foco y de shell restringido absorbidas por un primitive.
- Fila 22: los 9 `EmptyState` de la web a `block` con `title` y, donde aplique, `compact`. Los `title` los revisa `system-vocabulary-review`.
- U4 `hex` y `h-arbitrary` a 0 o con excepción y veredicto.
- Fila 27: el orquestador decide retirar o conservar la regla `U5:portal-ui-import`; se pregunta en B9.

### B5 — ESLint a `error` (`fe-platform`)

Con U1 y U2 del portal en 0 fuera de `scheduling/`, la regla de `eslint.config.js` pasa a `error` en el portal con una excepción de carpeta para `components/scheduling/`, que se quita en 6b2.

### B6 / B6b — Gate y E2E (`sr-qa`)

La base baja, con conteo antes → después; E2E de B0 y de `rg` sobre lo tocado; live declaradas; 44 px; contraste en claro y oscuro; teclado y foco de cada primitive nueva; PNG `chromium-linux` en lote aparte.

### B7 / B7b — Revisión de pruebas (`test-change-reviewer`)

Veredicto por cada spec cuyo fixture o expectativa cambió. En B2, el cambio de rol ARIA del selector de periodo (fila 2) cambia 3 E2E: el motivo va escrito.

### B8 / B8b — Veredicto visual (`ds-owner`)

P0-P3 en claro y oscuro, a 1280 y 390 px, con capturas de cada primitive nueva en su pantalla real. En 6b2: mes, semana, día y matriz semanal de la Agenda.

### B9 / B9b — Gates (`gate-verifier`)

Las patas de `pnpm prepush --stress` sobre el árbol, `prettier --check` y la auditoría documental. La lista de rutas pasa por el orquestador; commit con el visto bueno del dueño; después `pnpm prepush` sobre el commit.

### B10 — Piezas del calendario (`fe-platform`) · §3.19

`CalendarGrid`, `EventBlock`, `DragHandle` (con teclado), `TimePicker` y la celda del mes acotada (chips y «+n más»), según la v2.41 aprobada.

### B11 — Adopción en la Agenda (`fe-platform`) · §3.19

- `ScheduleCalendar`, `WeeklyTechnicianMatrix` y el resto de `components/scheduling/`: U1, grises por rol y piezas de B10. A1 queda corregido.
- `DispatchDrawerPortal` pasa a `OperationalSidePeek` (fila 17).
- Si `ScheduleCalendar.spec.tsx` exige textos que la receta retira («Responsables», «Ventana operativa», «Abrir día»), el cambio de expectativa cita la regla de la v2.41 que lo motiva.
- Al cerrar, se quita la excepción de `scheduling/` de ESLint: U1/U2 en `error` en todo el portal.

## Cierre

- Informe de la fase, secciones «Ola 6b1» y «Ola 6b2», con base antes → después, `// atajo:` y qué no se verificó.
- Lista para la fase «Adopción de flujos»: flujos, primitives sin consumidor y 44 px.
- Después del commit de 6b2, el orquestador abre el cierre de la fase: `docs-governance`, comparación antes → después por paquete y `pnpm release patch` con `--follow-tags`.
