# PROMPT — TRANSVERSAL · Lenguaje visual único, ola 4 (portal: Programación, Operaciones y Red)

**Versión:** 1.0 · **Fecha:** 2026-12-12 · **Emitido por:** AI-EM-ARCH
**Plan:** [`docs/plans/2026-12-08-lenguaje-visual-unico.md`](../plans/2026-12-08-lenguaje-visual-unico.md) v1.5 (bloques y dispatch de la ola 4) · **Contrato congelado:** [`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) **v2.35** · **Lámina:** [`docs/prototipo/prototipo_lenguaje_visual_unico.html`](../prototipo/prototipo_lenguaje_visual_unico.html)
**Parte de:** `main` en `c5df1ca4`. Son las olas 0 a 3 en local; la ola 3 aún sin push ni CI. Hay cambios sin commitear de otras sesiones.

## Entradas

- `AGENTS.md` y el plan.
- Del contrato:
  - §3.19 Agenda y calendario.
  - §3.20 Orden en campo (celular).
  - §3.28 Operaciones y tareas.
  - §3.29 Red y aprovisionamiento.
  - §3.33 Tablero de módulo.
  - §3.10 y §3.16 Capas, side peek y guarda del velo.
  - §3.15 `ListToolbar`.
  - §4.1-§4.5.
  - La enmienda v2.35, con `Panel`, `ListRow`, `Button bare`, `Badge dataColor`, `StackedBar series/spacer`, «Cerrar {título}» y `EntityHeader`.
- El informe [`INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md`](../informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md), sección «Ola 3»: B7 (tabla consolidada), B8 y deuda.
- `apps/portal/src/architecture/ui-reuse.baseline.json`.

## Alcance

Las pantallas del portal en estas carpetas dejan `portal-ui.tsx` y los controles nativos por primitives de `@iwana/ui`, con la receta del contrato:

| Tramo        | Carpetas                                              | Archivos con base | Recetas             |
| ------------ | ----------------------------------------------------- | ----------------- | ------------------- |
| Programación | `components/scheduling/`, `app/dashboard/scheduling/` | 30                | §3.19, §3.33        |
| Operaciones  | `components/operations/`, `app/dashboard/operations/` | 31                | §3.28, §3.20, §3.33 |
| Red          | `components/network/`, `app/dashboard/network/`       | 12                | §3.29, §3.10        |

- **Gate:** bajan U1, U2, U5 y `U4:palette-state`; la base solo baja. Hoy en estas carpetas hay U1 69, U2 4, palette-state 183 y U5 133 de portal-ui. `U4:gray` (1083) baja solo donde un primitive lo absorbe; su retiro es de la ola 6.
- **U3** se mide con el motor corregido en la ola 3 y no puede subir. Cada clase prohibida se quita, se justifica por §4.3 o se marca `[BLOQUEO-DS]`.
- **`NetworkCatalogDrawerFrame`** migra a `OperationalSidePeek` o `Dialog` del DS. Es uno de los 5 emisores de `PORTAL_MODAL_DRAWER_STATE_EVENT`; el evento se retira en la ola 5, cuando migren los de Inventario.

**Fuera de la ola 4:**

| Qué                                                                                              | Por qué                                                       | Destino          |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ---------------- |
| Backend, API, datos y reglas de negocio de OT, agenda y aprovisionamiento                        | El plan no cambia API                                         | —                |
| `portal-ui.tsx`, `PortalSidePeek` y los grises por rol                                           | Son de la ola 6. `portal-ui.tsx` tiene cambios de otra sesión | 6                |
| `PageHeader` (E9 de v2.35)                                                                       | El dueño lo aprobó para la ola 6                              | 6                |
| Inventario, Compras, Comercial, Facturación, Configuración, Usuarios, Privacidad, auth y consola | Son de la ola 5                                               | 5                |
| B4b del Inicio                                                                                   | Espera `DashboardClient.*`                                    | Cuando se libere |

## Regla de archivos ajenos (obligatoria)

Antes de cada bloque y antes de cerrarlo, ejecuta `git status --short` sobre sus carpetas.

- Un archivo con cambios que no son de esta ola **no se toca**. Se anota y el bloque sigue con el resto.
- Si el bloque no puede cerrar sin él, `[BLOQUEO]` y se consulta.
- Nunca `git stash`, `git clean`, `reset` ni `checkout --`.

## Lecciones de la ola 3 (obligatorias)

- Los cambios en `docs/` van **solo con Edit**, nunca con Python ni heredoc por Bash. Así los hooks los ven.
- Cada caso sin variante del DS se anota en **una sola tabla consolidada**, fusionada y sin los casos que la API actual ya resuelve. ds-owner la recibe en B7. Mientras tanto, nada de estilos locales.
- Todo cambio de un control nativo a un primitive comprueba estas cuatro cosas, porque fueron las regresiones reales de la ola 3:
  - el foco de retorno con capas anidadas;
  - la inercia del shell bajo capas;
  - la guarda del velo con campos tocados por controles del DS (`Select`, `DatePicker`, `Switch`);
  - el nombre accesible que contiene el texto visible (WCAG 2.5.3).
- Una expectativa de E2E o de spec solo cambia con motivo escrito. Un criterio de aceptación (CA-\*) nunca se ajusta para que pase.

## Bloques

Orden: B0 → B1 → B2 → B3 → B5 → B6 → B7 → B8, en serie. No hay B4. Ningún bloque commitea.

### B0 — Línea base (`gate-verifier`)

1. Tests de `@iwana/ui`, `@iwana/portal` y `@iwana/web`, uno tras otro y sin caché: `turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`.
2. E2E de los tres tramos con `--workers=1 --retries=0`. La lista sale de `rg -l` sobre `e2e/tests/portal-*` por `scheduling|agenda|visita|operations|orden|tarea|network|red|ipv4|router|aprovision`. Declara la lista exacta y cuántas son «API real».
3. Conteos U1, U2, U3, U4 y U5 por tramo, y `git status --short`.

Escribe todo en el informe y en el plan, con los rojos preexistentes. El de `DashboardClient`, que es ajeno, ya es conocido.

### B1 — Programación (`fe-platform`) · §3.19, §3.33

- Agenda, calendario, visitas pendientes y no realizadas.
- Tablas a `Table*` y `ListToolbar`, filtros a `FilterChip`/`SegmentedControl`, paneles a `Panel` y formularios a `FormField` con los controles del DS.
- Si hay tablero, va a `ModuleDashboard`.
- El calendario conserva su lógica. Solo cambia la capa visual, y si la receta §3.19 pide una pieza que no existe, se anota `[BLOQUEO-DS]`.

### B2 — Operaciones (`fe-platform`) · §3.28, §3.20, §3.33

- Órdenes de ejecución, tareas y bandeja.
- La orden en campo (§3.20) se comprueba a 390 px con objetivos táctiles de 44 px.
- Los paneles laterales pasan a `OperationalSidePeek` con la guarda del velo.

### B3 — Red (`fe-platform`) · §3.29, §3.10

- Redes IPv4, routers, aprovisionamiento y ajustes.
- `NetworkCatalogDrawerFrame` y los drawers que lo usan pasan al DS. Deja de emitir el evento del portal: comprueba que la inercia del shell siga cubierta por `useShellContentInert`.

### B5 — Gate y E2E (`sr-qa`)

- `ui-reuse.baseline.json` baja en los archivos tocados, con conteo antes → después por regla y tramo, incluido U3.
- E2E de B0 en verde.
- Además corre las specs de `rg` que cubren lo tocado y no estaban en B0, en tandas.
- Regenera los PNG `chromium-linux` en un lote aparte.

### B6 — Revisión de pruebas (`test-change-reviewer`)

Veredicto por cada spec cuyo fixture o expectativa cambió, más un barrido de las cuatro comprobaciones de las lecciones.

### B7 — Veredicto visual (`ds-owner`)

- P0-P3 de la agenda, una orden de ejecución en escritorio y a 390 px, y el catálogo de routers con su panel lateral.
- En claro y oscuro, a 1280 y 390 px, con capturas.
- Una propuesta por fila de la tabla consolidada y el borrador v2.36 si hace falta, que **aprueba el dueño** antes de aplicarlo.

### B8 — Gates (`gate-verifier`)

- `pnpm --filter @iwana/{ui,portal,web} lint` y `typecheck`.
- Tests sin caché contra B0 y el arch del portal.
- `prettier --check` y la auditoría documental sobre los documentos tocados.

## Reglas del dueño (todas las olas)

- «Contrato congelado: si un valor no compila o rompe AA, [BLOQUEO] y me avisas.»
- «Pruebas en serie, --maxWorkers=2 como máximo.» En Playwright, `--workers=1`.
- «Hay otras sesiones trabajando en esta carpeta (facturación y contratos del CRM): no toques sus archivos y nunca uses git stash, git clean ni reset.»
- «Commit local solo al cerrar B6 en verde y con mi visto bueno; sin push.» En esta ola el cierre es B8. Antes del commit, la lista de rutas a stagear pasa por el orquestador. Los PNG van en un commit aparte.
- «Responde en español; cada informe termina con qué no se verificó.»

## Cierre

- Sección «Ola 4» del informe, con conteos reales, deuda por severidad, la tabla consolidada y los archivos ajenos saltados.
- Plan actualizado.
- Termina con qué se omitió, qué no se verificó y qué riesgo queda.
