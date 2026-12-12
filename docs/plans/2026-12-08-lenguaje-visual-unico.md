# Plan — Lenguaje visual único en portal y consola

**Versión:** 1.3 · **Fecha:** 2026-12-12 (v1.2, v1.1 y v1.0: 2026-12-11, 2026-12-11 y 2026-12-08; v1.3 agrega la ola 2) · **Emitido por:** AI-EM-ARCH (modo Orquestador)
**Contrato:** [`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) **v2.34** (Aprobado, dueño/CTO; recetas §3.1-§3.40; v2.32 incorpora la enmienda de B5, ver el contrato; riesgos §7 1-300). v1.1 alinea alcance y secciones por ola con v2.29 (el contrato vigente es v2.34); no cambia orden ni bloques
**Dirección:** [Firma iWana](../specs/2026-07-12-firma-iwana-diseno-visual-design.md), enmendada el 2026-12-08 · [ADR-023](../adrs/ADR-023-Referencia-TailAdmin-Shell-Dashboard.md) · [ADR-056](../adrs/ADR-056-Integridad-Base-Normativa-Diseno.md)
**Lámina aprobada:** [`docs/prototipo/prototipo_lenguaje_visual_unico.html`](../prototipo/prototipo_lenguaje_visual_unico.html) · **Radios:** escala «Actual unificada» (superficies 24 px, controles 16 px, píldora en filtros, badges y chips), elegida por el dueño el 2026-12-08 contra el dashboard desplegado; reemplaza 12/8
**Informe de la fase:** `docs/informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md` (lo crea el B0 de la ola 0)

## Objetivo

Que botones, campos, paneles, avisos, dashboard, menús y submenús tengan un solo aspecto en `apps/portal` y `apps/web`, y que cambiar un primitive de `@iwana/ui` cambie todo el producto (contrato §4, D5).

## Gates de entrada

| Gate | Estado |
| --- | --- |
| G1 Dirección visual | Cerrado: Firma enmendada, decisiones D1-D5 y §7 resueltas por el dueño/CTO el 2026-12-08 |
| G2 Contrato de componentes | Cerrado: contrato §2-§5 aprobado |
| G3 Factibilidad | Abierto: lo cierra el B1 de la ola 0 (fe-platform confirma que §2.11 compila en Tailwind 4.2 y lista los primitives afectados) |
| G4 Encargo | Ola 0: [`PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA0-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA0-v1.0.md). Ola 1: [`PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA1-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA1-v1.0.md). Ola 2: [`PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA2-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA2-v1.0.md). Las olas 3-6 reciben su encargo al cerrar la anterior |

## Olas

Cada ola cierra en G6 con commit local; el push sale por tren (ADR-107). Ninguna ola cambia backend, contratos de API ni datos.

| Ola | Alcance | Depende de | Cierre verificable |
| --- | --- | --- | --- |
| **0 — Base** | Tokens de §2.11 en `globals.css`; recetas §3 en los primitives que ya existen (`Button`, `Input`, `Select`, `Textarea`, `DatePicker`, `MultiSelect`, `FormField`, `Card`, `Alert`, `Badge`, `MetricCard`, `DropdownMenu`, `Popover`, `Dialog`, `Tabs` con `variant="underline"`, y los existentes con receta enmendada: `ProgressMeter` y `StackedBar` §3.5bis v2.28, `PulseStrip`, `AttentionQueue` §3.33, `SearchHighlight` §3.38); retiro de `size="lg"` y `h-14`; gate `ui-reuse.arch.spec.ts` con línea base (U2, U4, U5; U1 solo `<button>`/`<input>`/`<select>`/`<textarea>`); medición de U3 y U6 | — | Tests de `@iwana/ui`, portal y web sin bajar de la línea base; E2E de humo de portal y web en verde; lámina y pantalla real coinciden en Inicio (captura) |
| **1 — Primitives faltantes** | `Toast`/`ToastRegion`/`useToast`, `SegmentedControl`, `Table*`, `Checkbox`, `FilterChip`, `FieldList`, `Timeline` y el resto de piezas marcadas nuevas en §4.1 (p. ej. `ModuleDashboard`, `OrderStatusBadge`, `ReceiptProgress`, `ListboxOption`) en `@iwana/ui`; cada regla del gate se enciende con su primitive | 0 | Primitives exportados con spec y entrada en `core-components`; U1 `<table>` y checkbox encendidas |
| **2 — Shell** | `SidebarNav`/`SidebarGroup`/`SidebarItem`/`SidebarSubmenu` y `ShellHeader`; adopción en portal y web; `--portal-sticky-offset` 64; búsqueda global y campana §3.38 | 1 | Un solo shell en las dos apps; E2E de navegación en verde |
| **3 — Portal: Inicio, CRM y Mesa de ayuda** | `PortalPanel`, `PortalAlert`, pestañas, tablas y KPI → primitives en esos módulos (§3.5ter, §3.14, §3.22, §3.26, §3.32, §3.36; tableros con la plantilla §3.33) | 2 | Línea base del gate baja en esos archivos; E2E de los módulos en verde |
| **4 — Portal: Operaciones, Programación, Red** | Igual que 3 (§3.19, §3.20, §3.28, §3.29) | 3 | Igual que 3 |
| **5 — Portal: Inventario, Compras, Comercial, Facturación, Configuración, Usuarios, Privacidad, auth; consola web** | Igual que 3; auth sin `h-14` (§3.18, §3.21, §3.23, §3.24, §3.25, §3.27, §3.30, §3.31, §3.34, §3.35, §3.37, §3.39, §3.40) | 4 | Igual que 3 |
| **6 — Retiro** | `portal-ui.tsx` sin clases o eliminado; grises por rol hasta U4 `gray-N` = 0; ESLint U1/U2 a `error` | 5 | Gate con línea base 0 en U1, U2, U4 y U5 (excepciones con veredicto DS-OWNER) |

Las olas 3 a 5 se cortan por módulo para que dos encargos nunca toquen el mismo archivo; si una ola se divide en paralelo, cada tramo declara sus carpetas.

## Bloques de la ola 0

| Bloque | Responsable | Entrega |
| --- | --- | --- |
| B0 Línea base | `gate-verifier` | Conteos de tests de `@iwana/ui`, portal y web sin caché; crea el informe de la fase con la sección «Línea base» |
| B1 Tokens y primitives | `fe-platform` | `globals.css` con §2.11; primitives de la tabla de alcance con las recetas §3; specs de primitives actualizadas; G3 |
| B2 Gate de reutilización | `sr-qa` | Motor y `ui-reuse.arch.spec.ts` en portal, web y `packages/ui`; `ui-reuse.baseline.json`; `pnpm ui:baseline`; medición U3 y U6 en el informe |
| B3 Regresión | `sr-qa` | Specs y E2E ajustados al cambio de forma (radios, alturas, sombras), cada ajuste citando la regla del contrato; humo E2E de portal y web |
| B4 Revisión de pruebas | `test-change-reviewer` | Veredicto sobre cada spec modificada en B1 y B3 |
| B5 Veredicto visual | `ds-owner` | Review P0-P3 de Inicio y de una ficha reales contra la lámina, en claro y oscuro |
| B6 Gates | `gate-verifier` | Lint, typecheck y tests de los tres paquetes con conteo real contra B0 |

Orden: B0 → B1 → (B2 ∥ B3) → B4 → B5 → B6. B2 y B3 no comparten archivos (B2 solo crea `architecture/` y el motor).

## Dispatch de agentes y skills (ola 0)

Skills verificadas en disco el 2026-12-08 (`ls .agents/skills/<nombre>/SKILL.md`).

| Bloque | Subagente | Skills obligatorias | Apoyo (condición) | Descartadas y por qué | Gate ejecutable |
| --- | --- | --- | --- | --- | --- |
| B0 | `gate-verifier` | `iwana-test-evidence` | — | `testing-patterns`: no escribe pruebas | `pnpm --filter @iwana/ui test`, `pnpm --filter @iwana/portal test`, `pnpm --filter @iwana/web test`, en serie, `--force` |
| B1 | `fe-platform` | `core-components`, `tailwind-patterns`, `iwana-identity-ui-review` | `wcag-audit-patterns` si un par texto/fondo no está en §2.8; `typescript-expert` si cambian props públicas de un primitive; `modern-web-guidance:modern-web-guidance (solo Claude Code)` para `pointer-coarse:` y `<dialog>` | `frontend-dev-guidelines`: no toca pantallas; `system-vocabulary-review`: no cambia copy | `pnpm --filter @iwana/ui typecheck && pnpm --filter @iwana/ui test` |
| B2 | `sr-qa` | `testing-patterns`, `core-components` | `typescript-expert` si el motor usa la API del compilador | `e2e-testing-patterns`: el gate es Jest | `pnpm --filter @iwana/portal exec jest src/architecture`, ídem web y ui |
| B3 | `sr-qa` | `testing-patterns`, `e2e-testing-patterns` | `iwana-test-evidence` para el conteo | `wcag-audit-patterns`: la auditoría a11y completa es de la ola 6 | `pnpm test:e2e` y `pnpm test:e2e:portal` acotados a humo |
| B4 | `test-change-reviewer` | — (su perfil) | — | — | — |
| B5 | `ds-owner` | `iwana-identity-ui-review` | `wcag-audit-patterns` si aparece un contraste dudoso; `anthropic-skills:built-in-browser (solo Claude Code)` para capturas | `core-components`: no define primitives aquí | — |
| B6 | `gate-verifier` | `iwana-test-evidence` | `verification-before-completion` | — | `pnpm lint`, `pnpm typecheck` con `--filter` de los tres paquetes |

Modelos (informe de roles §19): base de cada frontmatter; `fe-platform` en high (cambia primitives compartidos y sus estados accesibles); `ds-owner` en medium.

## Bloques y dispatch de la ola 1

Encargo: [`PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA1-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA1-v1.0.md) (alcance, lo que queda fuera y por qué). Solo primitives transversales; las insignias de dominio son receta en el módulo (§3.39) y las piezas de un solo módulo se construyen en su ola. `Sparkline` espera la enmienda de ADR-112. Orden B0 → B10, en serie. Skills verificadas en disco el 2026-12-11.

| Bloque | Subagente | Entrega | Skills obligatorias | Apoyo (condición) | Descartadas y por qué | Gate ejecutable |
| --- | --- | --- | --- | --- | --- | --- |
| B0 Línea base | `gate-verifier` | Conteos de ui, web y portal; sección en el informe | `iwana-test-evidence` | — | `testing-patterns`: no escribe pruebas | `turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`, uno tras otro |
| B1 Capas y avisos | `fe-platform` | `Toast*`, registro de capas, `Dialog` por `size`, `ConfirmDialog`, `Alert shell`, `StatusPage`, `EmptyState variant` | `core-components`, `tailwind-patterns`, `iwana-identity-ui-review` | `wcag-audit-patterns` si un par no está en §2.8; `typescript-expert` si una prop pública cambia; `modern-web-guidance:modern-web-guidance (solo Claude Code)` para `<dialog>` y foco | `frontend-dev-guidelines`: no toca pantallas | `pnpm --filter @iwana/ui typecheck && pnpm --filter @iwana/ui exec jest --maxWorkers=2` |
| B2 Selección y campos | `fe-platform` | `Checkbox`, `Switch`, `SegmentedControl`, `FilterChip`, `ListboxOption`, `CodeField` | ídem B1 | ídem B1 | ídem B1 | ídem B1 |
| B3 Tabla y listado | `fe-platform` | `Table*`, `ListToolbar`, `BulkActionBar`, `DataList` | ídem B1 | ídem B1 | ídem B1 | ídem B1 |
| B4 Datos y ficha | `fe-platform` | `FieldList`, `Timeline`, `DescriptionList`, `EntityHeader`, `KeyFactsPanel`, `EditableCard`, `Money`, `FormPage`, `FormActionBar`, `FormErrorSummary` | ídem B1 | ídem B1; `i18n-localization` para `Money` | ídem B1 | ídem B1 |
| B5 Tableros | `fe-platform` | `ModuleDashboard`, `ChartCard`, `ReceiptProgress` | ídem B1 | ídem B1 | ídem B1 | ídem B1 |
| B6 Retiro `size="lg"` | `fe-platform` | `Button` sin `lg`; 25 archivos de `apps/` a `md` | `core-components`, `frontend-dev-guidelines` | `testing-patterns` si una spec del llamador cambia | `tailwind-patterns`: no agrega clases | `pnpm --filter @iwana/{portal,web} typecheck` y las specs de los archivos tocados |
| B7 Gate, hueco B, PNG | `sr-qa` | U1 `<table>` y checkbox encendidas; fixture de 5+ filas; PNG `chromium-linux`; humo E2E | `testing-patterns`, `e2e-testing-patterns` | `iwana-test-evidence` para el conteo | `wcag-audit-patterns`: auditoría completa en la ola 6 | `pnpm --filter @iwana/{portal,web} exec jest src/architecture --maxWorkers=2`; Playwright `--workers=1` |
| B8 Revisión de pruebas | `test-change-reviewer` | Veredicto por spec modificada | — (su perfil) | — | — | — |
| B9 Veredicto visual | `ds-owner` | P0-P3 de los primitives y de los PNG | `iwana-identity-ui-review` | `wcag-audit-patterns` si hay contraste dudoso; `anthropic-skills:built-in-browser (solo Claude Code)` para capturas | `core-components`: no define primitives | — |
| B10 Gates | `gate-verifier` | Lint, typecheck, tests contra B0 | `iwana-test-evidence` | `verification-before-completion` | — | `pnpm --filter @iwana/{ui,portal,web} lint`, `typecheck` y tests sin caché |

Modelos (informe de roles §19): `fe-platform` en high (primitives compartidos y estados accesibles); `ds-owner` en medium; el resto, el de su frontmatter.

## Bloques y dispatch de la ola 2

Encargo: [`PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA2-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA2-v1.0.md) (alcance, lo que queda fuera y por qué). Contrato v2.34. Incluye lo que la ola 1 dejó para el shell: `<main tabIndex={-1}>` y el host de `Alert placement="shell"`; `--portal-sticky-offset` ya es 64 px desde la ola 0 y solo se verifica. Los rótulos del menú de la consola no cambian (riesgo 233). Orden B0 → B10, en serie. Skills verificadas en disco el 2026-12-12.

| Bloque | Subagente | Entrega | Skills obligatorias | Apoyo (condición) | Descartadas y por qué | Gate ejecutable |
| --- | --- | --- | --- | --- | --- | --- |
| B0 Línea base | `gate-verifier` | Conteos de ui, web y portal; E2E de shell y navegación; U1/U2/U5 del shell | `iwana-test-evidence` | — | `testing-patterns`: no escribe pruebas | `turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`, uno tras otro; Playwright `--workers=1 --retries=0` |
| B1 Menú lateral | `fe-platform` | `SidebarNav`, `SidebarGroup`, `SidebarItem`, `SidebarSubmenu` (§3.6) | `core-components`, `tailwind-patterns`, `iwana-identity-ui-review` | `wcag-audit-patterns` si un par no está en §2.8; `typescript-expert` si una prop pública cambia; `modern-web-guidance:modern-web-guidance (solo Claude Code)` para `inert` y el script previo al pintado | `frontend-dev-guidelines`: no toca pantallas | `pnpm --filter @iwana/ui typecheck`; `pnpm exec jest --maxWorkers=2` en `packages/ui` |
| B2 Cabecera y marco | `fe-platform` | `ShellHeader`, rejilla, host de avisos, `<main tabIndex={-1}>`, franja (§3.7, §3.4, §3.37) | ídem B1 | ídem B1 | ídem B1 | ídem B1 |
| B3 Campana | `fe-platform` | `ActivityEventRow`, `ActivityBell` (§3.26, §3.38) | ídem B1 | ídem B1; `system-vocabulary-review` para los nombres accesibles | ídem B1 | ídem B1 |
| B4 Búsqueda | `fe-platform` | `GlobalSearch` y su modelo de vista (§3.38) | ídem B1 + `frontend-security-coder` | ídem B1 | ídem B1 | ídem B1 |
| B5 Adopción portal | `fe-platform` | Shell, búsqueda y campana del portal sobre B1-B4 | `frontend-dev-guidelines`, `core-components`, `frontend-security-coder` | `testing-patterns` si una spec del llamador cambia | `tailwind-patterns`: no agrega clases | `pnpm --filter @iwana/portal typecheck`; specs tocadas con `pnpm exec jest --maxWorkers=2` |
| B6 Adopción consola | `fe-platform` | Ídem en `apps/web` (etiqueta y franja, sin correo en la fila) | ídem B5 | ídem B5 | ídem B5 | ídem B5 con `@iwana/web` |
| B7 Gate y E2E | `sr-qa` | Base U1/U2/U5 baja; E2E de navegación nueva por app; PNG `chromium-linux`; humo | `testing-patterns`, `e2e-testing-patterns` | `iwana-test-evidence` para el conteo | `wcag-audit-patterns`: auditoría completa en la ola 6 | `pnpm exec jest src/architecture --maxWorkers=2` en portal y web; Playwright `--workers=1` |
| B8 Revisión de pruebas | `test-change-reviewer` | Veredicto por spec modificada | — (su perfil) | — | — | — |
| B9 Veredicto visual | `ds-owner` | P0-P3 del shell en claro y oscuro, 1280 y 390 px; PNG | `iwana-identity-ui-review` | `wcag-audit-patterns` si hay contraste dudoso; `anthropic-skills:built-in-browser (solo Claude Code)` para capturas | `core-components`: no define primitives | — |
| B10 Gates | `gate-verifier` | Lint, typecheck, tests contra B0 | `iwana-test-evidence` | `verification-before-completion` | — | `pnpm --filter @iwana/{ui,portal,web} lint`, `typecheck` y tests sin caché |

Modelos (informe de roles §19): `fe-platform` en high (shell compartido, capas y foco); `ds-owner` en medium; el resto, el de su frontmatter.

## Restricciones

- Ningún valor visual fuera de tokens o variantes (contrato §4.2-§4.3). Si una pantalla rompe con el cambio, se arregla con una variante del primitive o queda en la línea base; nunca con un estilo local.
- No se tocan pantallas en la ola 0 salvo para compilar (props retiradas como `size="lg"`), y cada uno de esos cambios se lista en el informe.
- Pruebas en serie y con pocos workers (el equipo local se satura).
- Los riesgos del contrato que exigen backend, API o una política (p. ej. 259, 270, 278, 280, 281, 285) no entran en las olas: van a su dueño en §7. Una pantalla que los necesite se adopta con lo que el backend ya entrega y deja el hueco en el informe.

## Línea base de pruebas

Llenada por B0 el 2026-12-11 sobre `4b5d3278` con cambios ajenos sin commitear (detalle y comandos en `docs/informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md`). Sin rojos preexistentes.

| Paquete | Suites | Tests | Skipped | Cobertura |
| --- | --- | --- | --- | --- |
| `@iwana/ui` | 19/19 | 201 (0 fallidos) | 0 | no medida |
| `@iwana/portal` | 498/498 | 6126 (6125 pasados, 0 fallidos) | 1 | no medida |
| `@iwana/web` | 47/47 | 445 (0 fallidos) | 0 | no medida |

**Ola 1 (B0, 2026-12-11, `b934fd06` con cambios sin commitear):** ui 23/23 suites, 312 tests, 0 skipped · web 48/48, 449, 0 · portal 500/500, 6144 (6143 pasados), 1 skipped. Sin rojos.

**Ola 2 (B0, 2026-12-12, `8efd6785` con cambios sin commitear de otras sesiones):** ui 54/54 suites, 596 tests, 0 skipped · web 48/48, 449, 0 · portal 499/500, 6144 (6142 pasados, 1 fallido), 1 skipped. Un rojo preexistente: `ui-reuse.arch.spec.ts` del portal («U5:portal-ui-import `DashboardClient.tsx`: 9 supera la línea base de 8», por el cambio ajeno que importa `hasPortalMetricSeries`). E2E: web 49/49; portal 76 pasados, 9 skipped (búsqueda «API real», faltan variables `E2E_*`). U1/U2/U5 del shell en el informe, sección «Ola 2 — Shell».

## Cierre de la fase

Ola 6 en G6, revisión `docs-governance` una vez, informe con comparación antes → después por paquete y líneas agregadas/quitadas, `pnpm release patch` (ADR-121) y push con `--follow-tags`.

## Lanzamiento

Ola 2: [`PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA2-LAUNCH-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA2-LAUNCH-v1.0.md) (prevalece si diverge). Ola 1: [`PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA1-LAUNCH-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA1-LAUNCH-v1.0.md). Ola 0, fuente: [`PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA0-LAUNCH-v1.0.md`](../prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA0-LAUNCH-v1.0.md); prevalece si diverge con esta sección.

> Actúa como `fe-platform`. Lee `AGENTS.md`, este plan, el contrato y tu encargo `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA0-v1.0.md` §B1. Antes de escribir código lee los `SKILL.md` de `core-components`, `tailwind-patterns` e `iwana-identity-ui-review`. Confirma que B0 anotó la línea base. El contrato está congelado: si un valor no compila o rompe AA, emite `[BLOQUEO]` y para.
