# PROMPT — TRANSVERSAL · Lenguaje visual único, ola 3 (portal: Mesa de ayuda, CRM e Inicio)

**Versión:** 1.0 · **Fecha:** 2026-12-12 · **Emitido por:** AI-EM-ARCH
**Plan:** [`docs/plans/2026-12-08-lenguaje-visual-unico.md`](../plans/2026-12-08-lenguaje-visual-unico.md) v1.4 (bloques y dispatch de la ola 3) · **Contrato congelado:** [`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) **v2.34** · **Lámina:** [`docs/prototipo/prototipo_lenguaje_visual_unico.html`](../prototipo/prototipo_lenguaje_visual_unico.html)
**Parte de:** `main` en `486460c1` (olas 0-2 publicadas, CI verde), con cambios sin commitear de otras sesiones.

## Entradas

- `AGENTS.md` y el plan.
- Del contrato:
  - §3.5ter (rejilla del Inicio y color de series)
  - §3.14 (fichas)
  - §3.22 (casos e historia del suscriptor)
  - §3.26 (novedades e historial de actividad)
  - §3.32 (contratos del suscriptor)
  - §3.33 (tablero de módulo, con «Tablero de Mesa de ayuda» y «1 · Inicio con la salud del sistema»)
  - §3.36 (Mesa de ayuda)
  - §3.15 (`ListToolbar`)
  - §4.1-§4.5
- El informe [`INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md`](../informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md), secciones «Ola 2» (cierre, deuda y huecos de backend) y «Cierre de los pendientes».
- `apps/portal/src/architecture/ui-reuse.baseline.json`.
- Los primitives exportados en `packages/ui/src/index.ts`.

## Alcance

Las pantallas del portal en estas carpetas dejan `portal-ui.tsx` (`PortalPanel`, `PortalAlert` y las clases importadas) y los controles nativos para usar primitives de `@iwana/ui`, con la receta del contrato:

| Tramo              | Carpetas                                                                                                  | Archivos con base | Recetas                    |
| ------------------ | --------------------------------------------------------------------------------------------------------- | ----------------- | -------------------------- |
| Mesa de ayuda      | `components/assurance/`, `app/dashboard/assurance/`                                                       | 13                | §3.36, §3.33, §3.22        |
| Expedientes        | `components/crm/expedientes/`, `app/dashboard/crm/`                                                       | 18                | §3.14, §3.22               |
| Suscriptores       | `components/crm/subscribers/`, `app/dashboard/subscribers/`, `app/dashboard/leads/`                       | 50                | §3.14, §3.22, §3.32, §3.15 |
| Inicio y actividad | `components/dashboard/`, `app/dashboard/page.tsx`, `app/dashboard/novedades/`, `app/dashboard/actividad/` | 10                | §3.5ter, §3.33, §3.26      |

- `ActivityFeed` (§3.26) aún no existe. Se construye en `@iwana/ui` sobre `ActivityEventRow` de la ola 2, y lo usan Novedades, Historial y el bloque del Inicio.
- Sobre el gate: bajan U1, U2, U5 y `U4:palette-state` en los archivos tocados. `ui-reuse.baseline.json` solo puede bajar.
- `U4:gray` (942 en estas carpetas) **no** es meta de la ola: es de la ola 6. Se baja solo donde un primitive lo absorbe solo.

**Fuera de la ola 3:**

| Qué                                                                                                   | Por qué                                                                                | Destino |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------- |
| Backend, contratos de API, datos y textos legales del CRM                                             | El plan no cambia API. Además, hay sesiones activas de facturación y contratos del CRM | —       |
| Grises por rol (`U4:gray`) y el retiro de `portal-ui.tsx`                                             | Son de la ola 6. Hoy `portal-ui.tsx` tiene cambios de otra sesión                      | 6       |
| Operaciones, Programación y Red                                                                       | Son de la ola 4                                                                        | 4       |
| Decisiones del dueño abiertas en la ola 2: E1-E7, el menú de la consola y el rótulo «búsqueda global» | No las decide esta ola                                                                 | Dueño   |
| Aplicar la migración tenant 109                                                                       | El dueño la difirió                                                                    | —       |

## Regla de archivos ajenos (obligatoria)

Antes de cada bloque, y otra vez antes de cerrarlo, ejecuta `git status --short` sobre sus carpetas.

- Un archivo con cambios que no son de esta ola **no se toca**. Se anota en el informe y el bloque sigue con el resto.
- Si el bloque no se puede cerrar sin ese archivo, emite `[BLOQUEO]` y consulta.

Hoy están en esa situación `components/dashboard/DashboardClient.tsx`, `DashboardClient.spec.tsx` y `components/shared/portal-ui.tsx`. Por eso Inicio va al final (B4).

Nunca `git stash`, `git clean`, `reset` ni `checkout --`.

## Bloques

Orden: B0 → B1 → B2 → B3a → B3b → B4 → B5 → B6 → B7 → B8, en serie, porque el equipo se satura. Ningún bloque commitea.

### B0 — Línea base (`gate-verifier`)

Antes del primer bloque de código:

1. Tests de `@iwana/ui` y `@iwana/portal`, uno tras otro y sin caché: `turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`.
2. Las E2E de los cuatro tramos con `--workers=1 --retries=0`. Las listas `rg -l` sobre `e2e/tests/portal-*` por `assurance|casos|mesa|expediente|suscriptor|subscriber|crm|dashboard|inicio|novedades|actividad`. Declara la lista exacta.
3. Los conteos U1, U2, U4 y U5 por tramo.
4. `git status --short`.

Escribe todo en el informe y en el plan, incluidos los rojos preexistentes.

### B1 — Mesa de ayuda (`fe-platform`) · §3.36, §3.33, §3.22

- El tablero pasa a `ModuleDashboard`.
- Lista, detalle y comentarios pasan a `Table*`, `ListToolbar`, `FilterChip`, `Timeline`, `Card`, `Alert`, `Badge`, `Button` y `Textarea`.
- `comment-author-tone.ts` cambia sus clases por tonos de primitive.
- `AssigneeReassignControl` usa `Select` y `Button`.
- Specs de los llamadores tocados.

### B2 — Expedientes (`fe-platform`) · §3.14, §3.22

- Las fichas pasan a `EntityHeader`, `KeyFactsPanel`, `FieldList` y `Tabs`.
- Los historiales pasan a `Timeline`. Los formularios usan `FormField`, `Input`, `Select`, `Textarea` y `Checkbox`.
- Incluye `app/dashboard/crm/expedientes/[id]`.

### B3a / B3b — Suscriptores (`fe-platform`) · §3.14, §3.22, §3.32, §3.15

Son 50 archivos, en dos despachos. B3a cubre lista, ficha y pestañas. B3b cubre contratos, documentos, prospectos y diálogos.

- Contratos (§3.32) **solo en la capa visual**. Si un archivo de contratos tiene cambios ajenos, se aplica la regla de archivos ajenos.
- Si un cambio exige tocar lógica de negocio de contratos o facturación, emite `[BLOQUEO]`.

### B4 — Inicio y actividad (`fe-platform`) · §3.5ter, §3.33, §3.26

1. `ActivityFeed` en `@iwana/ui`, con spec y fila en `core-components`.
2. Novedades y Historial usan ese `ActivityFeed`.
3. El Inicio pasa a `ModuleDashboard` con la rejilla §3.5ter.

Los archivos con cambios ajenos (hoy `DashboardClient.*`) siguen la regla de archivos ajenos. Si siguen con cambios al llegar aquí, se migra el resto del Inicio, se reporta lo que queda y se consulta.

### B5 — Gate y E2E (`sr-qa`)

- Baja `ui-reuse.baseline.json` en los archivos tocados, con un conteo antes → después por regla y por tramo.
- Las E2E de B0 en verde. Las expectativas obsoletas se ajustan solo con motivo escrito.
- Regenera los PNG `chromium-linux` afectados en un lote aparte.

### B6 — Revisión de pruebas (`test-change-reviewer`)

Da un veredicto por cada spec que cambió su fixture o su expectativa.

### B7 — Veredicto visual (`ds-owner`)

- P0-P3 de un tablero (Mesa de ayuda), una ficha (suscriptor), Novedades y el Inicio.
- En claro y oscuro, a 1280 y 390 px, con capturas.
- Un P0 o un P1 vuelve al bloque dueño antes de B8.

### B8 — Gates (`gate-verifier`)

- `pnpm --filter @iwana/{ui,portal} lint` y `typecheck`.
- Tests sin caché comparados con B0.
- Arquitectura del portal: `pnpm exec jest src/architecture --maxWorkers=2`.

Sin tests de menos ni skipped de más sin justificar.

## Reglas del dueño (todas las olas)

- «Contrato congelado: si un valor no compila o rompe AA, [BLOQUEO] y me avisas.»
- «Pruebas en serie, --maxWorkers=2 como máximo.» En Playwright, `--workers=1`.
- «Hay otras sesiones trabajando en esta carpeta (facturación y contratos del CRM): no toques sus archivos y nunca uses git stash, git clean ni reset.»
- «Commit local solo al cerrar B6 en verde y con mi visto bueno; sin push.» En esta ola, el cierre es B8. El commit funcional lleva además el registro de G6.5 de `486460c1`, que ya está sin commitear en el informe. Los PNG van en un commit aparte.
- «Responde en español; cada informe termina con qué no se verificó.»

## Cierre

- Sección «Ola 3» en el informe, con conteos reales, la deuda por severidad y los archivos ajenos que se saltaron.
- El plan actualizado.
- Termina con qué se omitió, qué no se verificó y qué riesgo queda.
