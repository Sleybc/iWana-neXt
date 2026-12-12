# PROMPT — TRANSVERSAL · Lenguaje visual único, ola 1 (primitives faltantes)

**Versión:** 1.0 · **Fecha:** 2026-12-11 · **Emitido por:** AI-EM-ARCH
**Plan:** [`docs/plans/2026-12-08-lenguaje-visual-unico.md`](../plans/2026-12-08-lenguaje-visual-unico.md) v1.2 (bloques y dispatch de la ola 1) · **Contrato congelado:** [`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) **v2.32** · **Lámina:** [`docs/prototipo/prototipo_lenguaje_visual_unico.html`](../prototipo/prototipo_lenguaje_visual_unico.html)
**Parte de:** el árbol de trabajo con la ola 0 (G6 verde el 2026-12-11; su commit lo publica otra sesión).

## Entradas

`AGENTS.md`; el plan; el contrato §3 (recetas citadas por bloque), §4.1 (fuente única), §4.2-§4.5 (prohibiciones y gate); el informe [`INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md`](../informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md) (B1 «Pendiente», B4 hueco B, B5 «Qué devuelve a quién»); `packages/ui/src/components/*` y `packages/ui/src/index.ts`; `.agents/skills/core-components/SKILL.md` (inventario).

## Alcance

Primitives **transversales** de §4.1 que faltan: los que usan dos o más módulos o que la ola 0 dejó pendientes. Cada pieza sale en `@iwana/ui` con su spec y su entrada en `core-components`, sin adoptarla en pantallas.

**Fuera de la ola 1** (se construyen en la ola que las adopta):

| Qué | Por qué | Ola |
| --- | --- | --- |
| Insignias de dominio (`OrderStatusBadge`, `TaskStatusBadge`, `ProvisioningStatusBadge`, `ContractStatusBadge`, `CatalogStatusBadge`, etc.) | El contrato las define como **receta sobre `Badge`, no primitive**: un mapa `[texto, tono, icono]` en el módulo (§3.39 para `OrderStatusBadge`) | 3-5, con su módulo |
| Shell: `SidebarNav`/`Group`/`Item`/`Submenu`, `ShellHeader`, `GlobalSearch`, `ActivityBell` | Alcance de la ola 2 | 2 |
| Piezas de un solo módulo (agenda §3.19, campo §3.20, inventario §3.21, casos §3.22, facturación §3.23, oportunidades §3.24, usuarios §3.25, actividad §3.26, perfil §3.27, red §3.29, acceso §3.31, contratos §3.32, exportar §3.34, importar §3.35, ajustes §3.18) | Sin segundo consumidor hasta su ola; construirlas aquí deja código sin uso | 3-5 |
| `Sparkline` | §4.1 exige una enmienda de una línea a ADR-112 que no está en el ADR; el orquestador no aprueba ADR | Escalado al dueño/CTO |
| Alias `Portal*` en `portal-ui.tsx` | `portal-ui.tsx` tiene cambios de otra sesión; el alias es adopción | 3 |

## Bloques

Orden: B0 → B1 → B2 → B3 → B4 → B5 → B6 → B7 → B8 → B9 → B10, en serie (el equipo se satura). Ninguno commitea.

### B0 — Línea base (`gate-verifier`)
Antes del primer bloque de código. Tests de `@iwana/ui`, `@iwana/web` y `@iwana/portal` en serie y sin caché (`turbo --force --concurrency=1 -- --maxWorkers=2`). Escribe la línea base de la ola 1 en el informe y en el plan. Anota los rojos preexistentes y los archivos ajenos modificados (`git status --short`).

### B1 — Capas y avisos (`fe-platform`) · §3.4, §3.16, §3.17
`Toast`, `ToastRegion`, `useToast`; registro de capas compartido sobre `ModalLayer` (Escape cierra la capa superior, candado de scroll apilado); `Dialog` con `size` `sm`/`md`/`lg`, `DialogHeader`/`DialogBody`/`DialogFooter`, hoja inferior móvil, botón ×, `busy` e `initialFocusRef`; `ConfirmDialog` (`alertdialog`, confirmación tipada, `tone="softDestructive"`, `cancelLabel`); `Alert placement="shell"`; `StatusPage` (`error`, `not-found`, `forbidden`); `EmptyState variant` `block`/`embedded`. El `DialogContent` sin `size` conserva el modo heredado (atajo de la ola 0).

### B2 — Selección y campos (`fe-platform`) · §3.9, §3.13, §3.15, §3.18, §3.31, §3.38
`Checkbox` (con grupo y control `.sr-only` en contenedor posicionado), `Switch`, `SegmentedControl` (+ `shape="pill"`, uso en formulario), `FilterChip` (+ `removable`, multiselección), `ListboxOption`, `CodeField` (sustituye a `OtpInput` al adoptarse; `OtpInput` no se borra).

### B3 — Tabla y listado (`fe-platform`) · §3.12, §3.15
`Table` (scroller, `caption`, `density`, `fixedHead`, columna fija, `groupRow`), `TableHead`, `TableSortableHead`, `TableRow`, `TableCell`, `TableRowActions`, `TablePager`, `TablePageSizeSelect`, `TableResultsStrip` (conteo en «Cargar más», ADR-064 §3); `ListToolbar`, `BulkActionBar`, `DataList`. El estado en URL llega por callbacks.

### B4 — Datos, ficha y formulario (`fe-platform`) · §3.7, §3.13, §3.14
`FieldList`/`FieldRow` y `Timeline` (contratos congelados de `PortalFieldList` y `PortalTimeline`: se copian a `@iwana/ui` sin cambiar API; `portal-ui.tsx` no se toca), `DescriptionList`, `EntityHeader` (+ `compact`), `KeyFactsPanel`, `EditableCard`, `Money` (un solo formateador de pesos, peso `font-bold` de catálogo), `FormPage`, `FormActionBar`, `FormErrorSummary`; aditivos `Avatar shape="tile"` y `Badge size="md"`.

### B5 — Tableros (`fe-platform`) · §3.3, §3.33, §3.39
`ModuleDashboard` (plantilla de §3.33 con fila secundaria opcional de §3.37), `ChartCard` (+ `variant="module"`; marco sin Recharts, el plot lo inyecta la app), `ReceiptProgress` (pista compartida de §3.21 y §3.29).

**Regla común B1-B5:** cada primitive exporta desde `index.ts`, trae spec (roles, nombre accesible, teclado y estados de la receta) y su fila en el inventario de `core-components`. Cierra con `pnpm --filter @iwana/ui typecheck` y `pnpm --filter @iwana/ui exec jest --maxWorkers=2` en verde, y reporta los primitives con su sección del contrato.

### B6 — Retiro de `Button size="lg"` (`fe-platform`)
Quita la clave `lg` de `Button` y migra sus usos en `apps/` (54 líneas en 25 archivos medidos el 2026-12-11: auth y MFA de web y portal, ajustes, privacidad, inventario, `PortalConfirmationDialog`, usuarios y empresas de web) a `md`, quitando el `className="min-h-11"` compensatorio. Antes de editar, `git status` de cada archivo: si otra sesión lo tiene modificado y no es cambio de la ola 0, `[BLOQUEO]` con la lista y no lo toques. Corre las specs de los archivos tocados.

### B7 — Gate, hueco B y capturas (`sr-qa`)
1. Enciende U1 `<table>` y U1 checkbox en `ui-reuse.arch.spec.ts` de portal y web, con la línea base medida (hoy apagadas: portal 72/61 y 52/40, web 6/5 y 3/3); `pnpm ui:baseline` sin subir números.
2. Hueco B: fixture de `e2e/tests/web-centro-control-portada.spec.ts` con 5 o más filas en la cola, para que el tope `<= 4` detecte una vuelta a 6; ajusta solo las aserciones que la fixture mueva, citando §3.33 v2.32.
3. Regenera los PNG `chromium-linux` de `portal-settings-access-ui.spec.ts-snapshots` y `portal-settings-organization-ui` (`--update-snapshots`, `--workers=1`). Los `chromium-win32` quedan para el dueño en Windows, con el motivo en el informe.
4. Humo E2E de web y portal (las mismas specs de la ola 0).

### B8 — Revisión de pruebas (`test-change-reviewer`)
Veredicto sobre cada spec modificada en B1-B7 (no sobre las nuevas): ajuste exigido por el contrato o regresión oculta.

### B9 — Veredicto visual (`ds-owner`)
P0-P3 de los primitives nuevos contra la lámina, en claro y oscuro, y aceptación o rechazo de cada PNG regenerado en B7. Un P0/P1 devuelve el bloque que lo causó.

### B10 — Gates (`gate-verifier`)
Lint, typecheck y tests de los tres paquetes con `--filter`, `Cached: 0`, conteo contra B0; `pnpm ui:baseline` sin subir. Resultado al informe.

## Restricciones

- Contrato congelado: un valor que no compila o rompe AA → `[BLOQUEO]` y parar.
- Sin estilos locales en `apps/`; sin backend, API ni datos; sin PII.
- Pruebas en serie, `--maxWorkers=2` como máximo. Jest: `pnpm --filter <paquete> exec jest --maxWorkers=2`, nunca `pnpm --filter X test -- --maxWorkers=2`.
- Archivos de otras sesiones (facturación y contratos CRM): no se tocan. Nunca `git stash`, `git clean` ni `reset`.
- El orquestador commitea en local al cerrar B10 con el visto bueno del usuario; los PNG van en un commit aparte del código. Sin push.

## Stop

La ola cierra cuando B10 está en verde sin bajar la línea base de B0, U1 `<table>` y checkbox encendidas, B8 sin ajustes sospechosos abiertos y B9 sin P0/P1.

## Salida

Cada bloque reporta archivos con ruta, conteo real de pruebas, deuda nueva por severidad y qué no verificó. El orquestador consolida la sección «Ola 1» del informe.
