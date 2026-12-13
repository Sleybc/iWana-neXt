# PROMPT — TRANSVERSAL · Lenguaje visual único, ola 5 (portal: Inventario, Compras, Comercial, Facturación, Configuración, Usuarios, Privacidad, auth; consola web)

**Versión:** 1.0 · **Fecha:** 2026-12-13 · **Emitido por:** AI-EM-ARCH
**Plan:** [`docs/plans/2026-12-08-lenguaje-visual-unico.md`](../plans/2026-12-08-lenguaje-visual-unico.md) v1.6 (bloques y dispatch de la ola 5) · **Contrato congelado:** [`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) **v2.37** · **Lámina:** [`docs/prototipo/prototipo_lenguaje_visual_unico.html`](../prototipo/prototipo_lenguaje_visual_unico.html)
**Parte de:** `main` en `5d0ecdc6`, publicado y con CI en verde (run 49106036853). Hay cambios sin commitear de otras sesiones.

## Entradas

- `AGENTS.md` y el plan.
- Del contrato:
  - §3.18 Ajustes y permisos, §3.21 Inventario, §3.23 Facturación, §3.24 Oportunidades, §3.25 Usuarios, §3.27 Perfil y privacidad, §3.30 Privacidad: incidentes, §3.31 Acceso, §3.34 Reportes, §3.35 Importaciones, §3.37 Consola de plataforma, §3.39 Compras y §3.40 Catálogo comercial.
  - §3.10 y §3.16: capas, side peek, guarda del velo y `useMarkTouched` (v2.36).
  - §3.15 `ListToolbar` y §3.33 Tablero de módulo.
  - §4.1-§4.5.
  - Las enmiendas v2.35, v2.36 y v2.37 (`icon-lg`, `DropdownMenuContent size="lg"`).
- El informe [`INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md`](../informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md), secciones «Ola 4» (B7, tabla `[BLOQUEO-DS]` y cierre) y la corrección del rojo de CI de `5d0ecdc6`.
- `apps/portal/src/architecture/ui-reuse.baseline.json` y `apps/web/src/architecture/ui-reuse.baseline.json`.

## Alcance

La ola se parte en dos mitades **en serie**, en esta misma sesión. Cada mitad cierra con su B8 y su commit local. Así B7 revisa un tamaño manejable y un rojo no arrastra a la otra mitad.

| Mitad | Tramo                         | Carpetas                                                                                         | Archivos con base | Recetas             |
| ----- | ----------------------------- | ------------------------------------------------------------------------------------------------ | ----------------- | ------------------- |
| 5a    | Inventario y Compras          | `components/inventory/`, `app/dashboard/inventory/`                                              | 74                | §3.21, §3.39, §3.35 |
| 5a    | Comercial                     | `components/commercial/`, `app/dashboard/commercial/`, `app/dashboard/leads/`                    | 17                | §3.24, §3.40        |
| 5a    | Facturación                   | `components/billing/`, `app/dashboard/billing/`                                                  | 20                | §3.23, §3.34        |
| 5b    | Configuración y acceso        | `components/settings/`, `components/access-control/`, `app/dashboard/settings/`                  | 41                | §3.18, §3.31        |
| 5b    | Usuarios, perfil y privacidad | `components/users/`, `components/profile/`, `components/privacy/`, sus rutas en `app/dashboard/` | 21                | §3.25, §3.27, §3.30 |
| 5b    | Auth del portal               | `components/auth/`, `app/auth/`                                                                  | 13                | §3.31; sin `h-14`   |
| 5b    | Consola web                   | `apps/web/src/` completo (incluye `lib/form-styles.ts`)                                          | 55                | §3.37, §3.31        |

- **Gate:** bajan U1, U2, U5 y `U4:palette-state` en los tramos, y la base solo baja. Lo de hoy en esas carpetas está en la base. Son, en el portal, U1 ≈ 279, `palette-state` ≈ 338 y U5 ≈ 766; en la web, U1 64, `palette-state` 197 y U5 34. B0 da el conteo exacto. `U4:gray` baja solo donde un primitive lo absorbe; su retiro es de la ola 6.
- **U3** no puede subir. Cada clase prohibida se quita, se justifica por §4.3 o se marca `[BLOQUEO-DS]`.
- **Evento del portal.** En 5b, `PORTAL_MODAL_DRAWER_STATE_EVENT` deja de emitirse desde Inventario (`InventorySideDrawerShell` y sus drawers, en 5a) y desde `SessionRecoveryModal` (5b). La inercia del shell queda cubierta por `useShellContentInert`/`useModalLayerCount`. El listener de `layout-client.tsx` y los helpers `use-portal-modal-drawer-broadcast.ts` y `portal-side-drawer-layers.ts` se retiran **solo** si ya nadie emite. `portal-ui.tsx` es ajeno, y si aún emite, el retiro queda para la ola 6 y se anota.
- **Diferidos de la ola 4 que entran aquí:**
  - Los 4 iconos `text-iwana-primary` con contraste 1,21:1 en oscuro (Inventario, CRM, Usuarios, MFA) pasan al par «Atenuado» de §2.8. El de CRM entra en el tramo de su carpeta, y si está en un archivo ajeno se anota.
  - Los 4 flujos de Red de §3.29 y la creación de tareas como página. Primero B1 con `prod-ux`, una spec que **aprueba el dueño**; la implementación va en 5b (B12), después de su aprobación.

**Fuera de la ola 5:**

| Qué                                                                  | Por qué                                                       | Destino          |
| -------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------- |
| Backend, API, datos, reglas fiscales y de facturación                | El plan no cambia API. Facturación es visual                  | —                |
| `portal-ui.tsx`, `PortalSidePeek`, `PageHeader` y los grises por rol | Son de la ola 6. `portal-ui.tsx` tiene cambios de otra sesión | 6                |
| Piezas del calendario, lista por día y vista mensual (A1, ola 4)     | Tabla `[BLOQUEO-DS]` de la ola 4                              | 6                |
| B4b del Inicio y `components/dashboard/`                             | Espera `DashboardClient.*`, que es ajeno                      | Cuando se libere |
| Textos legales, consentimientos y avisos de privacidad               | Su texto vive en la spec del módulo y lo fija legal           | —                |

## Regla de archivos ajenos (obligatoria)

Antes de cada bloque y antes de cerrarlo, ejecuta `git status --short` sobre sus carpetas.

- Un archivo con cambios que no son de esta ola **no se toca**. Se anota y el bloque sigue con el resto.
- Si el bloque no puede cerrar sin él, `[BLOQUEO]` y se consulta.
- Facturación y los contratos del CRM tienen otras sesiones activas. Antes de 5a/B4, confirma que `components/billing/` no tiene cambios ajenos.
- Nunca `git stash`, `git clean`, `reset` ni `checkout --`.

## Lecciones de las olas 3 y 4 (obligatorias)

- Los cambios en `docs/` van **solo con Edit**. Prettier sobre un documento solo con autorización del orquestador.
- Cada caso sin variante del DS va a **una sola tabla consolidada**, que ds-owner recibe en B7. Mientras tanto, nada de estilos locales, y tampoco un `className` que sobrescriba la receta de un primitive (lección A2 de la ola 4).
- Todo cambio de un control nativo a un primitive comprueba:
  - el foco de retorno con capas anidadas;
  - la inercia del shell bajo capas;
  - la guarda del velo con campos tocados, también por controles del DS mediante `useMarkTouched`;
  - el nombre accesible que contiene el texto visible (WCAG 2.5.3);
  - que «Cerrar {título}» no choque con una acción del pie. Si choca, usa `closeLabel`.
- **Objetivos de 44 px (lección del rojo de CI de la ola 3).** Antes de quitar un `min-h-11`/`min-w-11` local, busca con `rg` si una spec o un CA mide 44 px en ese control. Si lo mide, usa `icon-lg` o `DropdownMenuContent size="lg"` (v2.37). Nunca dejes que baje a 40 o 32 en silencio.
- **Specs live.** B5 lista las `e2e/tests/*-live.spec.ts` que cubren pantallas tocadas. Las que no pueden correr en local se declaran, y su resultado se confirma en el CI del push.
- Una expectativa de E2E o de spec solo cambia con motivo escrito. Un criterio de aceptación (CA-\*) nunca se ajusta para que pase.
- Un diálogo heredado sin `size` que pierde lo escrito al tocar el velo se migra en su tramo (§3.16 req. 5). No es una decisión del dueño.

## Bloques

Orden, en serie y sin commits salvo los dos de cierre:

- **5a:** B0 → B1 → B2 → B3 → B4 → B5 → B6 → B7 → B8 → commit 5a.
- **5b:** B0b → B9 → B10 → B11 → B12 → B13 → B5b → B6b → B7b → B8b → commit 5b.

### B0 — Línea base de 5a (`gate-verifier`)

1. Tests de `@iwana/ui`, `@iwana/portal` y `@iwana/web`, uno tras otro y sin caché: `turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`.
2. E2E de los tramos de 5a con `--workers=1 --retries=0`. La lista sale de `rg -l` sobre `e2e/tests/portal-*` por `inventory|inventario|compra|purchase|commercial|comercial|catalog|oportunidad|lead|billing|factur`. Declara la lista exacta y cuáles son live.
3. Conteos U1, U2, U3, U4 y U5 por tramo, y `git status --short`.

Escribe todo en el informe y en el plan, con los rojos preexistentes. El de `DashboardClient`, que es ajeno, ya es conocido.

### B1 — Spec de los diferidos (`prod-ux`) · §3.29, §3.28

- Los 4 flujos de Red: routers en un `Dialog md`, «Nueva red IPv4» como página, «Regularizar» con `ConfirmDialog` y motivo, y el cuarto que nombra la tabla de la ola 4.
- La creación de tareas como página (`CreateTaskSchedulingDialog`, 9 campos, y `operations/tasks/new`).
- Entrega una sección de spec por flujo, con estados, CA y textos revisados con `system-vocabulary-review`.
- No escribe código. **El dueño la aprueba** antes de B12. Mientras tanto, 5a sigue.

### B2 — Inventario y Compras (`fe-platform`) · §3.21, §3.39, §3.35

- Catálogo, ítems, movimientos, activos, préstamos, compras, adjudicación y recepción.
- `InventorySideDrawerShell` y sus drawers pasan a `OperationalSidePeek` o a `Dialog` del DS, con la guarda del velo, y dejan de emitir el evento del portal.
- Las tablas pasan a `Table*` y `ListToolbar`, los filtros a `FilterChip`, los formularios a `FormField` y el tablero a `ModuleDashboard`.
- Respeta las reglas de SKU y `codePrefix` (AGENTS.md, gotchas 12 y 13): solo cambia la capa visual.
- Por tamaño, puede ir en 2 despachos: Inventario, y luego Compras.

### B3 — Comercial (`fe-platform`) · §3.24, §3.40

- Catálogo de planes, impuestos, oportunidades y leads.
- `PlanCatalogFormPeek` pasa a la receta de side peek.

### B4 — Facturación (`fe-platform`) · §3.23, §3.34

- Estado de cuenta, documentos y reportes, solo en su capa visual.
- No cambia ningún cálculo, valor fiscal ni texto normativo. Si una pantalla muestra un valor regulado, su texto no se toca.

### B5 — Gate y E2E de 5a (`sr-qa`)

- `ui-reuse.baseline.json` del portal baja en los archivos tocados, con conteo antes → después por regla y tramo, incluido U3.
- E2E de B0 en verde. Además corre en tandas las specs de `rg` que cubren lo tocado y no estaban en B0, y lista las live que no pueden correr en local.
- Hace la comprobación de 44 px de las lecciones.
- Regenera los PNG `chromium-linux` en un lote aparte.

### B6 — Revisión de pruebas de 5a (`test-change-reviewer`)

Veredicto por cada spec cuyo fixture o expectativa cambió, más un barrido de las comprobaciones de las lecciones.

### B7 — Veredicto visual de 5a (`ds-owner`)

- P0-P3 de:
  - el catálogo de inventario con su panel lateral;
  - una orden de compra con su adjudicación;
  - el catálogo comercial;
  - el estado de cuenta de facturación.
- En claro y oscuro, a 1280 y 390 px, con capturas.
- Una propuesta por fila de la tabla consolidada. Si hace falta, el borrador v2.38, que **aprueba el dueño** antes de aplicarlo.

### B8 — Gates de 5a (`gate-verifier`)

- `pnpm --filter @iwana/{ui,portal,web} lint` y `typecheck`.
- Tests sin caché contra B0 y el arch del portal.
- `prettier --check` y la auditoría documental sobre los documentos tocados.
- Después, la lista de rutas pasa por el orquestador y se hace el commit 5a con el visto bueno del dueño. Los PNG van aparte.

### B0b — Línea base de 5b (`gate-verifier`)

Igual que B0, sobre el commit 5a. La lista de E2E sale de `rg -l` sobre `e2e/tests/portal-*` por `settings|config|ajuste|access|acceso|users|usuario|profile|perfil|privacy|privacidad|auth|login|mfa|password` y sobre todo `e2e/tests/web-*`.

### B9 — Configuración y acceso (`fe-platform`) · §3.18, §3.31

Ajustes, permisos, roles y acceso.

### B10 — Usuarios, perfil y privacidad (`fe-platform`) · §3.25, §3.27, §3.30

- Usuarios, mi perfil, incidentes e inventario de bases.
- Ningún texto legal ni de consentimiento cambia (ver la tabla de fuera de alcance).
- Sin PII en specs ni en capturas.

### B11 — Auth del portal y consola web (`fe-platform`) · §3.31, §3.37

- Login, MFA, cambio de contraseña y recuperación de sesión, sin `h-14`.
- Ningún cambio en el flujo, las cookies ni los tokens (ADR-081, gotchas 3-7 y 14).
- La consola web: tenants, usuarios de plataforma, auditoría, ajustes y `lib/form-styles.ts`. Esta última pasa a primitives o se retira si nadie la usa.
- `SessionRecoveryModal` deja de emitir el evento. Después, retira el listener y los helpers si ya nadie emite (ver Alcance).

### B12 — Diferidos de la ola 4 (`fe-platform`)

Implementa los flujos de B1 tal como el dueño los aprobó. Sin aprobación, se queda en pendiente y no bloquea el cierre de 5b.

### B13 — Gate de la consola web (`sr-qa`)

Igual que B5, para los tramos de 5b, con `apps/web/src/architecture/ui-reuse.baseline.json` y las E2E `web-*`.

### B5b, B6b, B7b y B8b

Igual que B5 a B8, sobre los tramos de 5b.

B7b revisa:

- ajustes y permisos;
- un usuario con su perfil;
- el login y el MFA;
- la lista de tenants de la consola.

Si hace falta, el borrador es la v2.39. Después de B8b, la lista de rutas pasa por el orquestador y se hace el commit 5b.

## Reglas del dueño (todas las olas)

- «Contrato congelado: si un valor no compila o rompe AA, [BLOQUEO] y me avisas.»
- «Pruebas en serie, --maxWorkers=2 como máximo.» En Playwright, `--workers=1`.
- «Hay otras sesiones trabajando en esta carpeta (facturación y contratos del CRM): no toques sus archivos y nunca uses git stash, git clean ni reset.»
- «Commit local solo al cerrar B6 en verde y con mi visto bueno; sin push.» En esta ola el cierre de cada mitad es su B8. Antes del commit, la lista de rutas a stagear pasa por el orquestador. Los PNG van en un commit aparte.
- «Responde en español; cada informe termina con qué no se verificó.»

## Cierre

- Sección «Ola 5» del informe, con conteos reales por mitad, deuda por severidad, la tabla consolidada, los archivos ajenos saltados, el estado del evento del portal y el de B12.
- Plan actualizado.
- Termina con qué se omitió, qué no se verificó y qué riesgo queda.
