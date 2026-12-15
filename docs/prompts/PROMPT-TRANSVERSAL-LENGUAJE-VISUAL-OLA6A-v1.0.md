# PROMPT — TRANSVERSAL · Lenguaje visual único, ola 6a (retiro mecánico y gate encendido)

**Versión:** 1.0 · **Fecha:** 2026-12-14 · **Emitido por:** AI-EM-ARCH
**Plan:** [`docs/plans/2026-12-08-lenguaje-visual-unico.md`](../plans/2026-12-08-lenguaje-visual-unico.md) v1.7 (bloques y dispatch de la ola 6a) · **Contrato congelado:** [`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) **v2.39**
**Parte de:** `main` en `d7bc917d`, publicado y con CI en verde (run 49358789053). Hay cambios sin commitear de otra sesión en `apps/api/src/modules/crm/**`.

## Entradas

- `AGENTS.md` y el plan.
- Del contrato:
  - §2 (grises por rol, línea 221 en adelante) y §2.8 (pares «Atenuado»);
  - §3.5ter `PageHeader` (E9 de v2.35) y §3.33 `ModuleDashboard`;
  - §3.16 `DialogContent size` y §3.17 `EmptyState variant`;
  - §4.4 (destino de `portal-ui.tsx`) y §4.5 (gate, punto 5: ESLint U1/U2).
- El informe [`INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md`](../informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md): cierre de la ola 5, deuda, «Seguridad, deuda y estable (2026-12-14)».
- `apps/portal/src/architecture/ui-reuse.baseline.json` y el de `apps/web`.

## Alcance

La ola 6 se parte en dos. **6a** retira lo que ya tiene primitive y enciende el gate. **6b** construye las piezas y flujos que faltan (lista del plan, «Agregado a la ola 6») y se define al cerrar 6a.

Base medida por el orquestador el 2026-12-14 en el portal (B0 da el conteo exacto):

| Regla                      | Hoy                      | Meta 6a                                                        |
| -------------------------- | ------------------------ | -------------------------------------------------------------- |
| `PageHeader` del portal    | 36 importadores          | 0 importadores; `components/layout/PageHeader.tsx` borrado     |
| `U5:portal-ui-import`      | 20 en 10 archivos        | 0                                                              |
| `U5:classname-*`           | 68 declaradas, 22 import | Solo las que 6b necesita para sus piezas, con su motivo        |
| `U4:palette-state`         | 56 en 3 archivos         | 0                                                              |
| `U4:gray`                  | 931 en 52 archivos       | 0 fuera de `components/scheduling/` (383, va con 6b)           |
| `U1` / `U2`                | 30 / 11                  | Bajan donde hay primitive; pickers y calendario quedan para 6b |
| `DialogContent` sin `size` | 22                       | 0; se retira el modo heredado                                  |
| `EmptyState` sin `variant` | 191                      | El modo heredado se retira tras el veredicto de B8             |
| ESLint U1/U2               | no existe                | `error` en `apps/web` (base 0) y `warn` en el portal           |

En la web solo queda `U5:classname-imported` 1.

**Fuera de 6a:**

| Qué                                                                                  | Destino |
| ------------------------------------------------------------------------------------ | ------- |
| Piezas nuevas (`Combobox`, `Radio`, `Stepper`, `FormPage`, guardia de salida, etc.)  | 6b      |
| Flujos como página, Usuarios, Perfil, Ajustes, Incidentes, consola web (§3.18-§3.37) | 6b      |
| `CatalogPicker`, `SearchablePicker`, `TimeFieldSelect` (U1/U2): esperan `Combobox`   | 6b      |
| Calendario y `components/scheduling/` (grises, U1 `<table>`)                         | 6b      |
| Backend, API, datos, textos legales y valores regulados                              | —       |

## Regla de archivos ajenos (obligatoria)

- Antes de cada bloque y antes de cerrarlo, ejecuta `git status --short` sobre sus carpetas. Un archivo con cambios que no son de esta ola **no se toca**: se anota y el bloque sigue. Si no puede cerrar sin él, `[BLOQUEO]` y se consulta.
- Nunca `git stash`, `git clean`, `reset` ni `checkout --`. Sin ramas ni worktrees.

## Reglas del dueño

- Contrato congelado: si un valor no compila o rompe AA, `[BLOQUEO]` y se avisa.
- Pruebas en serie, `--maxWorkers=2` como máximo; Playwright `--workers=1`.
- Commit local solo al cerrar B9 en verde y con el visto bueno del dueño. Sin push.
- Cada informe termina con qué no se verificó.

## Lecciones de las olas 3 a 5 (obligatorias)

- Los cambios en `docs/` van **solo con Edit**.
- Cada caso sin variante del DS va a **una sola tabla consolidada** para ds-owner en B8. Nada de estilos locales ni de un `className` que sobrescriba la receta de un primitive.
- Al cambiar un control nativo por un primitive: foco de retorno con capas anidadas, inercia del shell, guarda del velo con `useMarkTouched`, nombre accesible que contiene el texto visible (WCAG 2.5.3) y «Cerrar {título}» sin choque con el pie (`closeLabel`).
- **44 px:** antes de quitar un `min-h-11`/`min-w-11`, `rg` por la spec o el CA que lo mide. Si lo mide, `size="lg"` o `icon-lg` (v2.38-v2.39).
- **Contraste en oscuro:** cada gris que pasa a un token por rol se mide en claro y en oscuro (lección P1-1 de la ola 5: 1,09:1 en oscuro).
- **E2E:** una expectativa solo cambia con motivo escrito. Un CA nunca se ajusta para que pase. Las mediciones esperan `getAnimations().length === 0`, nunca «dos lecturas iguales» (`11c582ab`).
- **Specs live:** B6 las lista; las que no corren en local se confirman en el CI del push.

## Bloques

Orden, en serie: B0 → B1 → B2 → B3 → B4 → B5 → B6 → B7 → B8 → B9 → commit 6a.

### B0 — Línea base (`gate-verifier`)

1. Tests de `@iwana/ui`, `@iwana/portal` y `@iwana/web`, uno tras otro y sin caché: `turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`.
2. E2E del portal y de la web con `--workers=1 --retries=0`: las specs de `rg -l` sobre `e2e/tests/` que cubren las carpetas de B1-B5. Declara la lista y cuáles son live.
3. Conteos U1-U5 por carpeta, importadores de `PageHeader` y de `portal-ui`, `DialogContent` sin `size`, `EmptyState` sin `variant`, y `git status --short`.

### B1 — `PageHeader` (`fe-platform`) · §3.5ter, §3.33

- `PageHeader` nuevo en `@iwana/ui` con la receta de E9, exportado en `index.ts`, con su spec. `ModuleDashboard` lo usa por dentro.
- Los 36 importadores del `PageHeader` del portal pasan al de `@iwana/ui`; se borra `components/layout/PageHeader.tsx`.
- Un solo `h1` por página; no cambia ningún texto.

### B2 — Inicio, B4b pendiente (`fe-platform`) · §3.5ter, §3.26, §3.33

- `components/dashboard/` (ya sin cambios ajenos): `DashboardClient.*` sin imports de `portal-ui` ni `*ClassName`, `<button>` y `<table>` a primitives, `palette-state` y grises a tokens.
- La comprobación de serie plana sigue en un solo sitio: `DashboardClient` usa la de `PortalMetricSparkline` en vez de duplicarla (deuda de `ed95725c`).

### B3 — Retiro de `portal-ui.tsx` (`fe-platform`) · §4.4

- Los importadores restantes (Inventario, Comercial, Mesa de ayuda, CRM, `shared`) usan el primitive directo.
- Las constantes `portal*ClassName` sin consumidor se borran. `portal-ui.tsx` queda sin clases o se elimina; lo que 6b necesita queda listado con su motivo.
- `portal-row-actions` y las demás de `shared` con `palette-state` pasan a tokens de estado.
- P1-1 de la ola 5: el título del `PortalModuleSubnav` con `dark:text-white/90` y el `ChevronDown` en `text-iwana-neutral-700 dark:text-iwana-neutral-400`, si el subnav sigue vivo.
- Si nadie emite ya `PORTAL_MODAL_DRAWER_STATE_EVENT`: se retiran el listener de `layout-client.tsx`, `use-portal-modal-drawer-broadcast.ts`, los helpers de `portal-side-drawer-layers.ts` y el `MutationObserver` de `SessionRecoveryModal`. La E2E de expiración de `portal-session-recovery.spec.ts` debe seguir en verde.

### B4 — Grises por rol (`fe-platform`) · §2, §2.8

- `components/operations/` (280), `components/assurance/` (58), `components/shared/`, `components/layout/` e `components/inventory/`: cada `gray-N` pasa al token de su rol. `components/scheduling/` queda para 6b.
- Medición de contraste en claro y oscuro de los textos atenuados que cambian.
- Puede ir en dos despachos: Operaciones, y luego el resto.

### B5 — Modos heredados y ESLint (`fe-platform`) · §3.16, §3.17, §4.5

- Los 22 `DialogContent` sin `size` reciben el suyo; se borra el modo heredado.
- `EmptyState`: propuesta de qué `variant` toma cada uso, por pantalla, para el veredicto de B8. El retiro del modo heredado se aplica solo después de ese veredicto.
- Regla ESLint `no-restricted-syntax` para U1/U2 (§4.5 punto 5) en `eslint.config.js`: `error` en `apps/web`, `warn` en `apps/portal` hasta que su base llegue a 0.

### B6 — Gate y E2E (`sr-qa`)

- Las bases de portal y web bajan, con conteo antes → después por regla y carpeta, incluido U3.
- E2E de B0 en verde y las de `rg` sobre lo tocado; live declaradas; comprobación de 44 px y de contraste en oscuro.
- PNG `chromium-linux` regenerados en un lote aparte.

### B7 — Revisión de pruebas (`test-change-reviewer`)

Veredicto por cada spec cuyo fixture o expectativa cambió, más el barrido de las lecciones.

### B8 — Veredicto visual (`ds-owner`)

- P0-P3 en claro y oscuro, a 1280 y 390 px, con capturas: una pantalla con `PageHeader`, el Inicio, una de Operaciones con los grises nuevos y una de Mesa de ayuda.
- Veredicto de la propuesta de `EmptyState` de B5, y tabla consolidada para 6b. Si hace falta un borrador v2.40, **lo aprueba el dueño** antes de aplicarlo.

### B9 — Gates (`gate-verifier`)

- Las patas de `pnpm prepush --stress` sobre el árbol, porque el gate evalúa commits y la ola aún no lo está: lint y typecheck de `@iwana/{ui,portal,web}`, tests sin caché contra B0, arch de portal y web, E2E afectadas y estrés de las specs cambiadas. Tras el commit local, `pnpm prepush` lo confirma antes de cualquier push.
- `prettier --check` y la auditoría documental sobre los documentos tocados.
- La lista de rutas pasa por el orquestador y se hace el commit 6a con el visto bueno del dueño. Los PNG van aparte.

## Cierre

Informe de la fase, sección «Ola 6a», con la base antes → después, la tabla consolidada para 6b, los `// atajo:` y qué no se verificó. 6b se define al cerrar 6a.
