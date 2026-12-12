# PROMPT — TRANSVERSAL · Lenguaje visual único, ola 2 (shell)

**Versión:** 1.0 · **Fecha:** 2026-12-12 · **Emitido por:** AI-EM-ARCH
**Plan:** [`docs/plans/2026-12-08-lenguaje-visual-unico.md`](../plans/2026-12-08-lenguaje-visual-unico.md) v1.3 (bloques y dispatch de la ola 2) · **Contrato congelado:** [`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) **v2.34** · **Lámina:** [`docs/prototipo/prototipo_lenguaje_visual_unico.html`](../prototipo/prototipo_lenguaje_visual_unico.html)
**Parte de:** `main` en `8efd6785` (olas 0 y 1 publicadas, G6.5 verde), con cambios sin commitear de otras sesiones.

## Entradas

`AGENTS.md`; el plan; el contrato §3.6 (menú lateral, contraído, cajón), §3.7 (cabecera), §3.4 «Banner global de shell», §3.16 (capas y foco, req. 4 v2.34), §3.26 «Campana», §3.37 «Shell y marca discreta», §3.38 (búsqueda y campana), §2.12 (capas), §4.1-§4.5; el informe [`INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md`](../informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md), «Ola 1» (B1 deuda, B9, «Defecto de B1», B10 y «Cierre»); el código de hoy: portal `components/layout/*`, `components/search/*`, `app/dashboard/layout-client.tsx`; web `components/layout/*`, `components/search/*`, `app/(protected)/layout-client.tsx`; `packages/ui/src/lib/layer-stack.ts`, `ShellSearchSheet`, `ListboxOption`, `SearchHighlight`, `Tooltip`, `focus.ts`.

## Alcance

Un solo shell en `apps/portal` y `apps/web`, gobernado por `@iwana/ui`:

- `SidebarNav`, `SidebarGroup`, `SidebarItem`, `SidebarSubmenu` (§3.6 completo: expandido, contraído `w-22` con tooltip y flyout, cajón bajo `lg`, contador contraído) y `ShellHeader` (§3.7), presentacionales: datos, permisos, contadores y hooks quedan en la app (§4.1).
- `GlobalSearch` (§3.38: campo, panel, hoja, teclado y doce estados; recibe un modelo de vista) y `ActivityBell` (§3.26 + §3.38), con su fila `ActivityEventRow` (§3.26, una sola para campana e historial).
- Lo que la ola 1 dejó para esta: el `<main>` del shell con `tabIndex={-1}` (último recurso de foco de `layer-stack.ts`, §3.16 req. 4 v2.34) y el host `role="region"` de `Alert placement="shell"` entre cabecera y `<main>` (§3.4).
- `--portal-sticky-offset` ya vale 64 px en `globals.css` (ola 0): la ola solo verifica que la cabecera real mida 64 px con el borde y que los consumidores lo lean.
- Consola: etiqueta «Plataforma» en la cabecera del aside y franja de 4 px (§3.37), como opciones aditivas del shell.

**Fuera de la ola 2:**

| Qué | Por qué | Destino |
| --- | --- | --- |
| Renombrar el menú de la consola a los nombres del portal | Vocabulario sin validar (riesgo 233), es de `prod-ux` y `system-vocabulary-review` | Decisión del dueño; la ola conserva los rótulos de hoy |
| Límites de uso y auditoría de la búsqueda de la consola, conteo «N suscriptores» | Exigen backend (riesgo 259); el plan no cambia API | Se adopta con lo que el backend entrega; el hueco va al informe |
| Grupos Facturas y Direcciones IP del portal | No construibles hoy (riesgo 261) | No se pintan |
| Selector de empresa y personalización de marca en la consola | Sin receta (riesgo 246) | — |
| `ActivityFeed`, Historial y bloque del Inicio | Son de la ola 3 (§3.26); `ActivityEventRow` se construye aquí porque la campana la necesita en las dos apps | 3 |
| `portal-ui.tsx` | Tiene cambios de otra sesión; el shell no lo necesita (los `headerIconControlClassName` viven en `packages/ui/src/focus.ts`) | Si un bloque lo necesita: `[BLOQUEO]` y consulta |

## Bloques

Orden: B0 → B1 → B2 → B3 → B4 → B5 → B6 → B7 → B8 → B9 → B10, en serie (el equipo se satura). Ninguno commitea.

### B0 — Línea base (`gate-verifier`)
Antes del primer bloque de código. Tests de `@iwana/ui`, `@iwana/web` y `@iwana/portal` en serie y sin caché (`turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`). Además, con `--workers=1 --retries=0`, las E2E de shell y navegación que la ola mueve: web `web-shell-sidebar-touch-a11y`, `web-auth-dashboard`, `web-centro-control-portada`, `web-platform-users-search`; portal `portal-shell-touch-a11y`, `portal-busqueda-global`, `portal-settings-federated-shell`, `portal-auth-notifications`, `portal-dashboard-empresa`. Conteos de `ui-reuse.baseline.json` (U1, U2, U5) de los archivos del shell. Escribe todo en el informe y en el plan, con los rojos preexistentes y `git status --short`.

### B1 — Menú lateral (`fe-platform`) · §3.6, §2.12
`SidebarNav` (aside, cabecera con ranura de insignia, cajón bajo `lg` con `inert`, Escape, velo `--color-veil` y foco de ida y vuelta), `SidebarGroup` (plegable; en contraído, separador), `SidebarItem` (estados de la tabla, `aria-current`, barra lima, contador sólido contraído con «99+» y nombre accesible), `SidebarSubmenu` (lista guía; una sola barra por ruta; flyout contraído como divulgación de navegación, padre `button`, teclado y tolerancia de cruce de la receta). Estado contraído en `data-nav` de `<html>` como fuente única, clave `iwana-portal-sidebar-collapsed`, script previo al pintado exportado para que cada `layout` lo inserte, atajo `Ctrl/⌘+B` con todas sus exclusiones. El velo y el cajón no son `ModalLayer` (excepción §2bis vigente) pero el cajón abierto **sí** se registra en `layer-stack` para que Escape cierre solo la capa superior. Specs: roles, teclado, contraído, cajón, foco de retorno, contador.

### B2 — Cabecera y marco del shell (`fe-platform`) · §3.7, §3.4, §3.16, §3.37
`ShellHeader` (sticky `h-16` con borde, `--z-sticky` y ascenso a `--z-shell-raised` con la hoja abierta; botón de contraer `max-lg:hidden` con tooltip y `kbd`; botón de menú `lg:hidden`; ranuras de búsqueda, campana, tema y usuario; opción de franja de 4 px). Marco: la rejilla `grid-template-columns` 5,5 rem ↔ 18 rem desde `lg` con una sola transición de 200 ms, el host de avisos de shell (`role="region"` «Avisos del sistema», `aria-live="polite"`, siempre en el árbol) y el `<main>` con `tabIndex={-1}`, en el orden cabecera → franja → avisos → `<main>`. §4.1 no nombra la pieza del marco: si hace falta un contenedor compartido, exporta el mínimo (p. ej. `ShellLayout`) sin valores nuevos y márcalo para veredicto de B9. Un solo modelo de desplazamiento para las dos apps: el del documento del portal (cabecera sticky, `--portal-sticky-offset` válido); la consola deja de desplazar el `<main>`. `headerIconControlClassName` se retira cuando no quede consumidor.

### B3 — Campana (`fe-platform`) · §3.26, §3.38
`ActivityEventRow` (`<li>`, pastilla de 32 px, resumen, actor, `<time>`; el mapa acción → icono y tono lo pasa la app) y `ActivityBell` (un nombre con su estado, popover `role="dialog"` portalado `w-96 max-w-[calc(100vw-1rem)]`, foco atrapado sin `aria-modal`, Escape y × devuelven el foco, clic fuera y «Ver todo» no; cargando, vacío y error con «Reintentar»; sin punto ni «sin leer»; abrirla cierra el panel de búsqueda). Datos y permiso por props: sin permiso o 403, la app no la dibuja.

### B4 — Búsqueda global (`fe-platform`) · §3.38, §3.7
`GlobalSearch` en `@iwana/ui` sobre `Input`, `ListboxOption`, `SearchHighlight`, `Alert` y `ShellSearchSheet`: un `listbox`, grupos con conteo, «Mejor coincidencia», «Ir a», doce estados, región viva por contexto, teclado APG, `Ctrl/⌘+K` con un solo oyente en el shell. Recibe el modelo de vista armado; fija su tipo en `@iwana/ui` y documéntalo en `core-components`. La lógica de consulta (espera, cancelación, orden de §6.1 de la spec del portal) queda en la app o se mueve a `@iwana/ui` solo si las dos apps la comparten sin cambios. Nunca un correo, documento completo, teléfono ni monto en una fila; el contenido del servidor se pinta como texto.

**Regla común B1-B4:** cada primitive exporta desde `index.ts`, trae spec (roles, nombre accesible, teclado y estados de la receta) y su fila en `core-components`. Cierra con `pnpm --filter @iwana/ui typecheck` y `pnpm exec jest --maxWorkers=2` desde `packages/ui` en verde. Toda capa que abra (cajón, flyout, campana, hoja) pasa por `layer-stack.ts` y trae una prueba del foco de retorno con dos capas abiertas: el registro ya falló tres veces en la ola 1.

### B5 — Adopción en el portal (`fe-platform`)
`layout-client.tsx`, `Sidebar.tsx`, `TopHeader.tsx`, `NotificationBell.tsx`, `DropdownUser.tsx` y `components/search/*` pasan a los primitives de B1-B4; `portal-nav.ts` y `nav-counters.tsx` siguen siendo la fuente de datos. Se borran los componentes reemplazados y sus specs pasan a probar la adopción. La campana deja de mostrar consultas a datos personales y adopta la regla de permiso del API (riesgo 98). Antes de editar, `git status` de cada archivo: si otra sesión lo tiene modificado, `[BLOQUEO]` con la lista. Corre las specs de los archivos tocados (`pnpm exec jest --maxWorkers=2 <rutas>` desde `apps/portal`).

### B6 — Adopción en la consola (`fe-platform`)
Lo mismo en `apps/web`: shell, menú (rótulos de hoy), etiqueta «Plataforma» y franja, búsqueda con los grupos Empresas, Usuarios de empresa e «Ir a» y sin correo en la fila, campana con `GET /platform-audit-logs?limit=5&excludeAccessEvents=true`. Se retiran «Comando rápido», `rounded-[28px]`, la sombra literal, el error crudo, el `listbox` por grupo, los dos `GlobalSearch` montados y «Avisos del directorio». `SearchXssChainPoC.spec.tsx` sigue en verde.

### B7 — Gate y E2E (`sr-qa`)
1. `ui-reuse.arch.spec.ts` de portal y web: la línea base baja en los archivos del shell (`pnpm ui:baseline`, nunca sube).
2. Las E2E de B0 ajustadas al shell nuevo, cada ajuste citando la regla del contrato; una E2E nueva de navegación por app: expandir y contraer con botón y `Ctrl+B`, flyout con teclado, cajón a 390 px, Escape con dos capas, foco de retorno, `Ctrl+K`.
3. Los PNG `chromium-linux` que cambien por la cabecera o el aside se regeneran (`--update-snapshots --workers=1`) y se listan; los `win32` quedan para el dueño.
4. Humo E2E de web y portal (las specs de la ola 1).

### B8 — Revisión de pruebas (`test-change-reviewer`)
Veredicto sobre cada spec existente modificada en B1-B7.

### B9 — Veredicto visual (`ds-owner`)
P0-P3 del shell real en claro y oscuro, a 1280 y 390 px, expandido, contraído y cajón, búsqueda en sus estados y campana; veredicto sobre la pieza de marco de B2 si existe y sobre cada PNG regenerado. Un P0/P1 devuelve el bloque que lo causó.

### B10 — Gates (`gate-verifier`)
Lint, typecheck y tests de los tres paquetes con `--filter`, `Cached: 0`, conteo contra B0; `pnpm ui:baseline` sin subir; `pnpm sync:skills:check`. Resultado al informe.

## Restricciones

- Contrato congelado: un valor que no compila o rompe AA → `[BLOQUEO]` y parar.
- Sin estilos locales en `apps/`; sin backend, API ni datos; sin PII.
- Pruebas en serie, `--maxWorkers=2` como máximo: `pnpm exec jest --maxWorkers=2` desde el paquete, nunca `pnpm --filter X test -- --maxWorkers=2`. E2E con `--workers=1`.
- Archivos de otras sesiones (facturación y contratos del CRM, `DashboardClient.tsx`, `portal-ui.tsx`): no se tocan. Nunca `git stash`, `git clean` ni `reset`.
- El orquestador commitea en local al cerrar B10 con el visto bueno del usuario; los PNG van en un commit aparte. Sin push.

## Stop

La ola cierra cuando B10 está en verde sin bajar la línea base de B0, las E2E de navegación y humo están en verde, B8 no deja ajustes sospechosos abiertos y B9 no deja P0/P1.

## Salida

Cada bloque reporta archivos con ruta, conteo real de pruebas, deuda nueva por severidad y qué no verificó. El orquestador consolida la sección «Ola 2» del informe.
