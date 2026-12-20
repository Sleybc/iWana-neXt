# Recetas canónicas por patrón

> **Contrato vigente (2026-12-08):** radios, sombras, foco, alturas y recetas de formulario, card, alerta, KPI y menús las fija el [contrato DS del lenguaje visual único](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md); donde esta página lo contradiga, manda el contrato. Hasta que fe-platform migre `@iwana/ui`, el código existente conserva los valores antiguos.

Qué usar (y qué nunca) al construir cada patrón de pantalla. Fuentes reales: `apps/portal/src/components/shared/portal-ui.tsx` (primitives y class-tokens del portal), `packages/ui/src` (`@iwana/ui`), spec Firma iWana §Fase 2, prototipos de `docs/prototipo/`. **Antes de estilar a mano, verifica que el patrón no exista ya aquí** — reimplementar una primitive existente es hallazgo P2.

## Índice

1. [KPI / metric cards](#1-kpi--metric-cards) · 2. [Tabla operativa](#2-tabla-operativa-datatable) · 3. [Panel / card de contenido](#3-panel--card-de-contenido) · 4. [Tabs de módulo](#4-tabs-de-módulo) · 5. [Empty states](#5-empty-states) · 6. [Loading](#6-loading) · 7. [Alertas y feedback](#7-alertas-y-feedback) · 8. [Formularios](#8-formularios) · 9. [Side peek / drawer de detalle](#9-side-peek--drawer-de-detalle) · 10. [Shell (sidebar/header)](#10-shell-sidebarheader) · 11. [Eyebrows y headers de sección](#11-eyebrows-y-headers-de-sección) · 12. [Auth](#12-auth) · 13. [Timeline de actividad](#13-timeline-de-actividad) · 14. [Chip de salud de módulo](#14-chip-de-salud-de-módulo) · 15. [Agenda y calendario](#15-agenda-y-calendario) · 16. [Orden en campo (celular)](#16-orden-en-campo-celular) · 17. [Inventario](#17-inventario) · 18. [Casos e historia](#18-casos-e-historia)

## 1. KPI / metric cards

- **Usa:** `PortalDashboardMetric` de `portal-ui.tsx` en el home del portal (props `label`, `value`, `accent`, `delta`, `state`…); en las demás métricas, `MetricCard` de `@iwana/ui` (props `label`, `value`, `tone` — `neutral`, `primary`, `success`, `warning` o `error` —, `eyebrow`, `total`, `description`, `size`).
- **Anatomía (Firma §4/2.1 + elevación 2026-09-04):** eyebrow opcional + cifra en Exo 2 (rol *title*): `text-3xl font-bold tabular-nums` (cifra gruesa como el dashboard desplegado, corrección dueño 2026-12-08; `text-4xl leading-none` en la franja `PulseStrip`), nunca mono (corrección dueño/CTO 2026-12-08; mono queda para IDs, SKUs, timestamps y columnas de tablas). Receta en el [contrato DS del lenguaje visual único](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §3.5 + icono neutro + **delta como badge tonal** (lima solo `tone: progress`) + sparkline **solo si** hay ≥2 puntos reales.
- **Delta sin información se omite** (decisión dueño 2026-12-08, contrato DS v1.4 §3.5bis): cifra 0 sin periodo previo, variación nula o avance sin total no llevan badge («Sin variación», «0 %»); la frase de la celda dice el estado y la fila de delta conserva su alto `h-5`.
- **Límite: 5–9 métricas núcleo por vista**; el resto va tras progressive disclosure. >12 KPIs por vista es anti-patrón.
- **Nunca:** inventar una card de métrica local; usar lima para deltas negativos o alertas; pintar un trazo de sparkline sin serie; % YoY ficticio.

## 2. Tabla operativa (DataTable)

- **Anatomía obligatoria** (contenedor → filtros → conteo → grilla):
  ```text
  PortalPanel (§3)
    ├── filtros / chips (fuera del shell)
    ├── PortalResultsStrip          ← conteo SOLO en modo cursor; en modo paginado cede el conteo al pie
    └── portalDataTableShellClassName
          ├── <table> …
          └── pie — EXACTAMENTE UNO, nunca los dos:
                ├── PortalTablePagination   randomAccess:false · «Cargar más» (omitido si !hasMore)
                └── PortalTablePager        DEFAULT · «Mostrando 21–40 de 128 usuarios»
                                            + PortalPageSizeSelect + Anterior · 1 … 12 · Siguiente
                                            (nav omitida si pageCount <= 1)
  ```
- **Usa los class-tokens de `portal-ui.tsx`:**
  - Shell: `portalDataTableShellClassName` (`rounded-2xl` por el contrato DS 2026-12-08, escala Actual unificada, + borde + overflow contenido — evita scroll horizontal del layout). **Solo envuelve la grilla**, no los filtros.
  - Encabezados: `portalDataTableHeadRowClassName` + `PortalDataTableHead` / `portalDataTableHeadClassName` (eyebrow-muted) / `portalDataTableNestedHeadClassName`.
  - Cuerpo: `portalDataTableBodyClassName` (`divide-y`); celdas: `portalDataTableCellClassName`; hover: `portalTableRowHoverClassName`.
  - **Destino (contrato DS v1.9, §3.12 y §3.15, decisión del dueño 2026-12-09):** `Table*` de `@iwana/ui` dentro de un `Card`, con `caption`, `th` en mayúsculas `text-xs font-medium tracking-wide` (v2.53, §3.12), fila cómoda 56 px y compacta 40 px, columna fija con sombra al desplazar, fila clicable (enlace real en la primera celda + clic de ratón), una acción visible + ⋯, y `ListToolbar`, `FilterChip`, `Checkbox`, `BulkActionBar` y tarjetas `DataList` bajo `md`. Hasta que existan, usa los class-tokens de arriba y no crees variantes locales; el `<main>` del shell lleva `isolate` (§2.12).
- **Paginación (ADR-065 — supersede ADR-064 §§2/3/5/9):**
  - **El modo lo declara el servidor**, no la pantalla: `meta.capabilities.randomAccess`. Nunca lo infieras en el frontend ni lo codifiques por módulo.
  - **Default `randomAccess: true` → `PortalTablePager`**: `Anterior · 1 … N · Siguiente` + `PortalPageSizeSelect` (`[10, 20, 50]`, default 20) + conteo `Mostrando {desde}-{hasta} de {total} {recurso}` **en el pie**. Si `pageCount <= 1` → sin nav; si no hay resultados → sin pie.
  - **`randomAccess: false` → `PortalTablePagination`** (feeds cronológicos y colas de alto volumen): «Cargar más» solo si `hasMore`, conteo en `PortalResultsStrip` con la gramática de ADR-064 §3.
  - **Una tabla monta un pie o el otro, nunca los dos** — hallazgo P1.
  - **Un solo conteo visible por tabla.** En modo paginado el strip cede el conteo; duplicarlo es hallazgo.
  - `page`, `pageSize`, `sort`, filtros y búsqueda **en la URL**: `push` al cambiar de página (el botón Atrás debe funcionar), `replace` para filtros y búsqueda. Cambiar filtro, orden o tamaño → vuelve a página 1.
  - **Prohibido** ornamento en el pie: «Fin de resultados», filas de relleno, badges decorativos.
  - Detalles rechazados del demo TailAdmin: números **con borde** (fallan WCAG 1.4.11 como único identificador), targets de 40 px (el mínimo es 44), opciones 5/8/10.
  - **El lima no entra en el pager** — ni relleno, ni borde, ni subrayado del activo. Página activa = `bg-iwana-primary text-white`; en dark, `bg-iwana-primary-400` **obliga** a `ring-iwana-primary-300`. El lima significa avance; la página actual es posición.
  - El FE **no** materializa listados unbounded como estrategia permanente.
  - Excepciones: preview ≤10 filas, matrices/settings de cardinalidad fija pequeña, pickers en modal (búsqueda tipo-ahead) — documentar en el módulo.
  - Contrato completo: `docs/specs/2026-07-24-paginacion-numerada-ds-contrato.md`; criterios CA-PAG v2 en `docs/specs/2026-07-24-paginacion-numerada-ux.md`.
- **Orden por columna (ADR-065 §Decisión 17-22):**
  - **Qué columnas son ordenables lo declara el servidor** en `meta.capabilities.sortableFields`. Nunca una lista local en la pantalla.
  - Ordenable → `PortalDataTableSortableHead`; no ordenable → `PortalDataTableHead` **sin botón y sin `aria-sort`** (un control deshabilitado sugiere una capacidad que no existe).
  - Ciclo de tres estados calculado por el primitive: `sin orden → asc → desc → sin orden`. El tercer paso restituye el orden por defecto del recurso.
  - `aria-sort` en el `<th>`; exactamente **uno** distinto de `none` por tabla. El nombre accesible del botón enuncia la **acción siguiente**, no el estado actual.
  - El estado activo **no se comunica solo con el ícono**: el rótulo pasa a `font-semibold` + `text-iwana-primary` (WCAG 1.4.1).
  - **Un solo ícono**, no el par de carets apilados de TailAdmin: a 8×5 px no hay estado distinguible y el encabezado se vuelve una rejilla de ruido.
  - En un listado de identidad no hay tabla bajo `md`: pasa a tarjetas y el orden va en un `Select` de la barra (contrato DS v1.9 §3.15); las tablas de cifras conservan el scroll horizontal con la primera columna fija.
  - Bajo `sm` el orden **sale del encabezado** y se expone con el `Select` de `@iwana/ui` en la barra de filtros — pulsar un caret dentro de una tabla que se desplaza horizontalmente es una trampa táctil.
  - **El lima no entra en el orden** (igual que en el pager): el orden es posición, no avance.
  - Solo en recursos con `randomAccess: true`; en modo cursor cada orden exigiría su propio codificador keyset.
- **Cifras:** `tabular-nums` o `font-mono` en columnas numéricas, IDs y timestamps.
- **Estados por fila:** columna de estado con `<Badge variant={...}>` de `@iwana/ui` mapeada por severidad — nunca enum crudo.
- **Dirección aprobada (Firma §2.3):** densidad configurable (cómoda 56 / compacta 40 px), filtros en URL, acciones en bloque, virtualización desde ~1k filas — **complementa** la paginación servidor, no la sustituye. Cabecera fija solo en tablas con región de scroll propia (la matriz de cifras); en un listado de página no es sticky, porque la barra en bloque ocupa ese lugar bajo el header (contrato DS v1.9 §3.12).
- **Nunca:** tabla sin empty state; spinner como carga primaria; acciones solo visibles en hover; filtros metidos dentro del borde del shell; listado operativo sin cota de página.

## 3. Panel / card de contenido

- **Usa (portal):** `PortalPanel` (`rounded-2xl` por el contrato DS 2026-12-08, escala Actual unificada; borde, p-5, header con eyebrow/título/descripción/acciones) — no dupliques su shell a mano.
- **Usa (apps/web, settings y formularios de módulo):** el canvas `bg-iwana-surface-soft` es el fondo. Las **tabs van sobre el canvas** (como Historial/Empresas). Cada bloque operativo es un panel blanco `rounded-2xl border-line shadow-iwana-soft` (antes `border-gray-200 shadow-iwana-card`; `settingsSectionPanelClassName` en settings). **Nunca** un `Card` que envuelva tabs + todo el contenido de la página.
- Card base **blanca** con `shadow-iwana-soft` y `border-line` (v2.53; `rest` queda para elementos pequeños y `-card` está deprecado; ver [contrato DS del lenguaje visual único](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §2.3 y §3.3); `iwana-surface-soft` solo para pozos internos.
- **Nunca:** cards dentro de cards con sombra; glass en superficies de contenido; `iwana-secondary-50` como fondo de panel.

## 4. Tabs de módulo

- **Usa** (class-tokens de `portal-ui.tsx`): `portalModuleTabsShellClassName`, `portalModuleTabsGroupClassName`, `portalModuleTabsDividerClassName`, `portalModuleTabsTrackClassName` y `portalModuleTabTriggerClassName` (el del trigger va sin la «s» de `Tabs`).
- Pista: `rounded-xl p-0.5 items-center` (16 px, contrato §3.9; el padding se ajusta con la ola 1 del plan `docs/plans/2026-12-08-lenguaje-visual-unico.md`). Trigger: ítem inset `rounded-lg min-h-11` (12 px) (activo = `bg-iwana-primary text-white`). Lima no marca la sección actual — el subrayado lima es de `portalResourceTabTriggerClassName` / `PortalModuleSubnav`, no de esta pista.
- Volver a una tab no pierde el estado de filtros (dirección: filtros en URL).

## 5. Empty states

- **Usa:** `PortalEmptyState` (título + explicación + acción). Un vacío sin acción es un callejón sin salida (P1).
- **Distinguir (Firma §2.6):** *primera vez* (ilustración ligera opcional — blob lima 5% permitido aquí — + explicación + CTA primario) vs *sin resultados de filtro* (mensaje corto + acción "limpiar filtros").

## 6. Loading

- **Usa:** `PortalSkeletonBlock` — skeletons con forma de contenido que reservan espacio (sin layout shift). Aparecen solo si la carga supera ~300 ms.
- Loading de acción puntual: estado `loading` del `<Button>` de `@iwana/ui` (spinner + `aria-disabled` + `aria-busy`, sin `disabled` para no perder el foco; contrato DS §3.1, v1.8).
- **Nunca:** spinner bloqueante como estado de carga primario de una página o tabla (P3).

## 7. Alertas y feedback

- **Usa:** `PortalAlert` (semántica ARIA ya resuelta — no re-auditarla). Toda acción asíncrona muestra estado, resultado y siguiente paso.
- Severidad por escala semántica (`success/warning/error` y `primary` como informativo; `info` queda como alias) — el lima no es una severidad. Tonos por `Tone.ts`, nunca `sky/amber/emerald/red` crudos (contrato DS §3.4, v2.0).
- **Éxito según el caso (contrato DS §3.4, v2.0):** Toast solo con «Deshacer» (10 s) o cuando la pantalla cambia (6 s); si el resultado queda a la vista donde se actuó, aviso en el sitio (`Alert success` en una región `role="status"` persistente); **el error nunca es Toast**. El Toast no lleva `role` propio: la región `aria-live="polite"` es la que anuncia; máximo 3, pausa con cursor o foco.
- Alertas en línea: región persistente (`role="alert"` para error, `role="status"` para el resto) que existe antes del aviso, y el `Alert` dentro con `live="off"`; cierre «Cerrar aviso». Avisos globales (impersonación, sesión, mantenimiento): banner de shell, máximo 2, sin sticky (§3.4).
- Vacíos y páginas de error: `EmptyState` con icono `size-10` y una acción; `error.tsx`, `not-found` y 403 con `StatusPage`; carga larga a los 8 s en región `status` (§3.17).

## 8. Formularios

- **Usa** de `@iwana/ui`: `Input` (trae `label`, `helperText` y `error` propios), `FormField` para envolver un control que no es `Input`, `FormFieldset`/`FormPanel`/`FormSectionTitle` para agrupar (no existe `FormSection`), `Select`, `MultiSelect`, `DatePicker`, `CheckboxCard` y `OtpInput`; superficies de input con `.portal-input-surface`; textarea con `portalTextareaClassName`.
- En `apps/web`, el formulario **no** va dentro de un Card de página: tabs en canvas + un `Card` por sección (receta §3; `shadow-iwana-card` está deprecado; la sombra de la sección es `soft`, [contrato DS 2026-12-08](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §2.3).
- Labels: patrón `PortalSearchField` (label asociado o `sr-only`); agrupar por decisión de negocio.
- Validación en blur tras tocar el campo (no si el foco va a un botón del pie) y al enviar; error junto al campo en español claro (el error global no reemplaza al de campo). Al enviar: 1 error → foco al campo; ≥ 2 → resumen de errores con anclas y foco en él (`role="group"`, no `alert`; reescritura solo si cambia, v1.8); el error nacido al enviar no lleva `role="alert"`. Formulario de página: columna `max-w-3xl`, una `Card` por sección, rejilla `gap-x-6 gap-y-5`, barra de acciones fijable (contrato DS §3.13, v1.7). Fichas: contrato DS §3.14.
- Foco visible en todo interactivo custom: `interactiveFocusClassName`.

## 9. Side peek / drawer de detalle

- Panel lateral desde la fila (clic en fila o menú) con edición inline, expandible a página completa (patrón Attio/Airtable; Firma §2.7 — generaliza `SupplierFormDrawer`).
- Regla de edición: cambios de un solo campo → inline; ediciones estructurales o multi-campo → drawer/página con guardado deliberado.
- Base: `OperationalSidePeek` de `@iwana/ui` (`open`, `onOpenChange`, `title`, `size`, `footer`, `busy`); `PortalSidePeek` de `portal-ui.tsx` es alias en retirada y los paneles laterales a mano se migran a él. Receta (contrato DS §3.16, v2.0): `rounded-2xl`, separado 8 px de los bordes, `sm` 24 / `md` 32 / `lg` 48 rem, **pantalla completa sin radio bajo 640 px**; cabecera, cuerpo con scroll propio y pie fijo. Ya no es «sin radio».
- `Dialog`: `sm` 28 / `md` 36 / `lg` 48 rem; bajo 640 px `md`/`lg` suben como hoja desde abajo y `sm` queda centrado. Un formulario de **más de ~6 campos va a página** (`FormPage`), nunca a ventana. Confirmación: `ConfirmDialog` (`alertdialog`, sin ×, «Cancelar» con foco, el velo no cierra); confirmación tipada solo para lo irreversible o masivo.
- Capas apiladas: Escape cierra solo la superior y el scroll se libera al cerrar la última; un `Dialog` sobre un panel es el caso de prueba. La superficie del panel y del diálogo es opaca (§3.16); el velo es `--color-veil`.

## 10. Shell (sidebar/header)

- Sidebar **blanco** (`bg-white` / `dark:bg-dark-surface-2`), sólido, colapsable. Ítem activo: tinte `iwana-surface-soft` / `dark-surface-3` + **barra lima** (firma #1) + icono lima AA. **Prohibido** `bg-iwana-primary` en el aside (navy Superado 2026-08-11; BLOQUEO-3). No puntuar aside blanco como deuda de identidad.
- Header con búsqueda (`PortalSearchField` / dirección Cmd+K), campana, chip de usuario.
- Referencia de arquitectura: TailAdmin (ADR-023) — **solo como referencia**; ver `prototype-map.md` para lo prohibido. El prototipo HTML con sidebar navy **no** es la receta viva.
- Footers sticky de modo creación: `createModeStickyFooterClassName`, `CreateModeSummaryFooter`, `CreateModeMobileStepIndicator`, `CreateModeMobileCaptureFooter`.

## 11. Eyebrows y headers de sección

- **Usa:** `.portal-eyebrow` / `.portal-eyebrow-muted` (10 px, uppercase, tracking del sistema) — nunca un eyebrow manual (P3).
- Headers de sección: `PortalSectionHeader`; toolbars: `PortalActionToolbar` (colapsan `md:flex-row` en tablet).

## 12. Auth

- Split-screen: panel oscuro de marca (imagen + gradiente + logo en badge lima + patrón de puntos) + card blanca `rounded-2xl shadow-2xl max-w-[480px]` (valor previo al contrato; se actualiza con la ola 5 del plan `docs/plans/2026-12-08-lenguaje-visual-unico.md`).
- **Usa:** `AuthPremiumShell`, `AuthBrandHeader`, `auth-form-styles` de `@iwana/ui`. Aquí sí se permiten glass y decoración orgánica (pantalla de marca).
- **Excepción v2.52 (contrato DS, 2026-12-20):** botón principal y campos de estas pantallas usan las constantes de `auth-form-styles.ts` (botón `secondary` con texto `primary`, 56/52 px; campo con borde suave bajo 3:1, riesgo aceptado por el dueño); no es patrón para otras pantallas. Desde v2.53 el borde de campo del resto del sistema también queda bajo 3:1 en claro (`line-field`, mismo riesgo aceptado, §7 riesgo 306); el acceso conserva su valor propio y su botón fija `rounded-xl`, sin sombra y `font-medium`.

## 13. Timeline de actividad

- Línea vertical con degradado a transparente + nodos anillados (`bg-iwana-secondary` activo / `bg-iwana-primary/20` pasado) + timestamps en `font-mono` (prototipo expediente; Firma §3.3).

## 14. Chip de salud de módulo

- **Usa:** `PortalModuleHealthChip` en `portal-ui.tsx`. Contrato: `docs/specs/2026-09-04-portal-dashboard-centro-mando-ds-contrato.md`.
- **Dónde:** banda B1b del inicio (`Salud de la operación`). Mapa de estado por módulo, no KPI.
- **Anatomía:** rótulo de producto + badge (Al día lima AA / Atención warning / En riesgo error / Sin dato neutral) + cifra opcional de **señal** en `font-mono tabular-nums` + chevron. Cáscara blanca `rounded-2xl` `min-h-11` `shadow-iwana-soft` (v2.53).
- **Nunca:** `PortalDashboardMetric` para salud de módulo; lima en Atención o En riesgo; cifra `0` cuando la fuente falló; tinte de cáscara de urgencia; card-dentro-de-card.

## 15. Agenda y calendario

- **Receta:** [contrato DS §3.19](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.3) y lámina G `#agenda`; no se redefine aquí. Vista inicial por rol (Despacho Día, Coordinación Semana, Técnico Lista de hoy).
- **Color = estado** (9 estados: tinte + barra 4 px + icono); el tipo de trabajo va como etiqueta, nunca como color. Hora **de la empresa**, no la del navegador. Mover con arrastre siempre con alternativa (Alt + flechas, «⋯ → Reagendar») y toast con «Deshacer»; confirmar solo ante choque, fuera de horario o festivo.

## 16. Orden en campo (celular)

- **Receta:** [contrato DS §3.20](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.4) y lámina H `#campo`; no se redefine aquí. «Mi día» es la Lista de hoy del técnico (§3.19, `WorkOrderCard`).
- **Una tarea por pantalla y una sola acción principal** en `StickyActionBar` (48 px, `safe-area`, hermano en flujo); no sustituye a `FormActionBar`. 7 pasos con «Paso N de 7», barra de avance y hoja «Pasos de la orden».
- **Sin señal: avisar y esperar.** Nada se guarda sin conexión (sin borrador local; cambiarlo exige ADR); las acciones que guardan van `aria-disabled` y lo escrito se conserva en pantalla.
- **Nunca:** nombre escrito en lugar de trazo de firma (la firma pendiente no cuenta como prueba); escáner sin alternativa («Escribir serial», «Elegir de mi inventario»); hex propio para el visor (`dark-surface`); textos de ubicación y aceptación sin aprobación de prod-ux y legal.

## 17. Inventario

- **Receta:** [contrato DS §3.21](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.5) y lámina I `#inventario`; no se redefine aquí. Existencia **por producto** con desglose desplegable; la bodega es un chip de filtro, sin pestañas producto/bodega.
- **Nivel:** `StockLevelBar` en cada fila (marcas de mínimo y reorden **con halo**) y **siempre el texto** («Sin existencia», «Bajo mínimo», «Por reponer», «Suficiente»); aviso resumen con «Ver para reponer».
- **Serial:** historia corta con `LifecycleTimeline` (5 eventos y «Ver todo») en side peek `md`. **Traslado:** `TransferComposer` en `Dialog lg`, con saldo en origen y destino y «Deshacer» de 10 s; las tres entradas de serial siempre a la vista.
- **Nunca:** costos en pantalla sin el permiso (se ocultan todos, y el dato no debe viajar); barra de nivel sin texto; `bg-red-500` / `bg-amber-500` ni texto interno («sin agregación servidor», «balances drenados»); serial como texto libre sin escáner ni lista.

## 18. Casos e historia

- **Receta:** [contrato DS §3.22](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.6) y lámina J `#casos`; no se redefine aquí. Detalle con conversación a la izquierda y «Datos del caso» a la derecha (plegable bajo `lg`).
- **Canal:** tres (cliente, respuesta al cliente, nota interna), cada uno con icono y **nombre en texto**; la nota con borde discontinuo; sin color por persona. `ReplyComposer` con selector explícito, «Nota interna» predeterminada, destino escrito y botón «Guardar nota» / «Enviar al cliente».
- **Plazo:** `DeadlineIndicator` (a tiempo, vence hoy, vencido, cumplido) con color + icono + texto y la fecha exacta; igual en bandeja, caso e historia. Historia con `LifecycleTimeline` y `FilterChip` multiselección por tipo.
- **Nunca:** plazos o días hábiles escritos a mano (los fija regulatory-reviewer); `sky`/`amber`/`emerald` crudos por autor; el canal solo por color; «expediente» para la historia del suscriptor.

## 19. Facturación y documentos

- **Receta:** [contrato DS §3.23](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.7) y lámina K `#facturacion`; no se redefine aquí. Documento de cobro **como el impreso** (empresa y cliente, líneas, `TotalsBlock` al pie y nota «Valores de ejemplo»); PDF en panel al lado con `AttachmentPreview` y zoom (columna desde 1024 px del contenedor, si no side peek `lg`, bajo `md` pantalla completa).
- **Estado de cobro:** `Badge` con icono y texto: Pendiente `primary`, Pago parcial `lime`, Pagada `success`, Vencida `error` (gana a Pago parcial), Anulada `neutral`. Difiere del «Vencida» ámbar de la agenda: unificar es decisión abierta.
- **Dinero:** un solo `Money` (mono, `tabular-nums`, sin centavos mientras D-BIL-8 esté abierta); el saldo de cartera va en `Money`, el indicador de `MetricCard` en Exo 2. **Cartera:** `LedgerAgingBar` de 4 tramos con separador de 3 px, trama en el último y leyenda con nombre y cifra que filtra; el tramo nunca solo por color.
- **Nunca:** estado DIAN, CUFE o «factura electrónica» (solo se reserva el sitio de `FiscalStatusLine`); IVA, tarifas o cortes de antigüedad escritos a mano (los fija regulatory-reviewer); documento del cliente sin enmascarar; el Blob del PDF en `localStorage`/`sessionStorage`; un segundo formateador de pesos.

## 20. Oportunidades

- **Receta:** [contrato DS §3.24](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.8) y lámina L `#oportunidades`; no se redefine aquí. Embudo por etapa, listado en **tabla o tablero** (`SegmentedControl`, tabla por defecto, mismos filtros), ficha con avance de etapa, conversión a contrato en `Dialog` e historia con `LifecycleTimeline`. Palabra visible: «oportunidad». **v2.53:** alta en la cabecera, pestañas de grupo en la primera fila de la tarjeta del listado (regla de toda pestaña de grupo sobre un listado), cifras con `PulseStrip` que filtran y fila con un solo enlace; lámina `docs/prototipo/prototipo_oportunidades.html`, detalle en el contrato §3.24.
- **Etapa:** 8 del enum `ExpedienteStatus` (ADR-026), `Badge` con icono y texto: Nuevo, Precalificado, Validando cobertura y En cotización `primary`; Listo para instalación e Instalación agendada `lime`; Activo `success`; Descartado `neutral`. El mapa vive en una sola fuente.
- **Mover la etapa:** botón «Avanzar a …» y menú «Cambiar etapa» (radios, etapa actual marcada), **nunca arrastrando**; faltantes en `Dialog`; éxito en la región persistente, no toast. «Instalación agendada» ofrece «Convertir a contrato»; Activa o anonimizada, nada.
- **Embudo:** conteo en texto y barra relativa a la etapa mayor sobre la pista `.slb`; **no son tasas**; sin relleno si el conteo es cero.
- **Nunca:** «expediente», «lead» o «prospecto» como palabra visible; teléfono, correo o dirección en la tarjeta o la fila; el consentimiento solo por color; arrastrar y soltar para cambiar la etapa; próxima acción o recordatorios en el seguimiento (es solo historia); reutilizar el nombre `StepFlow` (§3.20) para el avance de la ficha (es `StageProgress`).

## 21. Usuarios y permisos

- **Receta:** [contrato DS §3.25](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.9) y lámina M `#usuarios`; no se redefine aquí. Listado con 5 indicadores (tabla desde `md`, tarjetas debajo), ficha en **side peek** con `EditableCard` por secciones, alta con **contraseña temporal de un solo uso**, perfiles de acceso con sede y vigencia, accesos efectivos de solo lectura y **confirmación según el riesgo**.
- **Modelo:** categoría base fija (`UserRole`) + perfiles de acceso de la empresa (ADR-120); los siete permisos reservados al administrador nunca van en un perfil. Los permisos de un perfil se editan en Ajustes (§3.18), no aquí.
- **Estado y verificación:** `Badge` con icono y texto. Activo `success`, Pendiente de verificación `warning`, Suspendido `error`, Inactivo `neutral`; verificación en dos pasos Activa `success`, «Exigida, sin activar» `warning`, «No exigida» `neutral`. Suspendido e Inactivo atenúan la fila con `txt-muted`, **nunca con opacidad**.
- **Contraseña temporal:** `alertdialog` que no se cierra sin confirmar (Escape pregunta; el segundo Escape es «Seguir aquí»); el valor se escribe al abrir y se vacía al cerrar. No hay invitación por correo.
- **Casos protegidos** (uno mismo, otro administrador, último administrador): la acción **se oculta** y la ficha dice el motivo con candado; la UI avisa, el API es la barrera.
- **Confirmación:** tipada por **correo** (los nombres se repiten) al cambiar la categoría, quitar el rol de administrador y eliminar; simple al suspender, desactivar y crear una contraseña; ninguna al activar ni al quitar un perfil.
- **Nunca:** restablecer la verificación en dos pasos, invitar por correo, auditoría por usuario ni «restaurar» una baja (no existen); opacidad para atenuar una fila; un botón apagado y mudo en lugar del motivo; nombrar en pantalla los siete permisos reservados.

## 22. Novedades e historial de actividad

- **Receta:** [contrato DS §3.26](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.10) y lámina N `#actividad`; no se redefine aquí. Dos pantallas: «Novedades» (notas de versión, sin permiso, `unreleased` no se muestra) e «Historial de actividad» (auditoría de la empresa, `audit.logs.read`). **Una sola fila**, `ActivityEventRow`, en el Inicio, la campana y el historial.
- **Nombres:** «Novedades», «Historial de actividad» y la campana y el bloque del Inicio «Actividad reciente». Nunca «Historial de cambios» ni tres nombres para lo mismo.
- **Fila:** pastilla redonda de 32 px con icono por tipo (`primary` creación y actualización, `warning` seguridad, `error` bloqueo, borrado y acceso fallido, `neutral` sesión y consultas; pares de `Badge`), resumen «Acción · entidad», actor y `<time>`. Con ruta segura el resumen es enlace subrayado con «, ver suscriptor» `sr-only`; sin ruta, texto plano. **Solo acción, entidad, actor y hora.**
- **Historial:** línea de tiempo agrupada por día («Hoy · miércoles 9 de diciembre», «Ayer», fecha) con «Ver más» por cursor; anuncia «N eventos más.» y mueve el foco al primer evento nuevo; si falla, `role=alert` con «Reintentar» y conserva lo cargado. Filtros persona, acción y fecha (atajos) y el chip **«Mostrar consultas a datos personales», apagado por defecto**. Sin total, sin «página N de M», sin scroll infinito.
- **Campana:** `Button secondary icon` + popover `role=dialog` (últimos 5 sin consultas a datos personales, foco atrapado, Escape devuelve el foco, «Ver todo»). El conteo va en el nombre accesible («Actividad reciente, 5 eventos recientes»). Sin permiso, no se dibuja.
- **Nunca:** punto de color, contador flotante o «sin leer» (no existe leído / no leído); `oldValue`, `newValue`, IP, navegador o `requestId`; ocultar, editar o borrar un evento; exportar, detalle propio o filtro por módulo (no están definidos); el enum crudo de la acción; un `Alert` de error para «sin permiso».

---

## 23. Mi perfil y privacidad

- **Receta:** [contrato DS §3.27](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.11) y lámina O `#perfil`; no se redefine aquí. Dos pantallas: «Mi perfil» (datos y acceso de quien mira) y «Privacidad» (espacio del Oficial de protección de datos de la empresa; **no** la privacidad de la cuenta propia; «Solicitudes» y «Textos legales» aquí, y «Incidentes» e «Inventario de bases» en §26).
- **Mi perfil:** una página de tarjetas: `EntityHeader` sin migas, «Datos personales» como `EditableCard` (documento siempre enmascarado) y «Acceso y seguridad» con `SettingRow` + `status` (Contraseña, Correo de acceso, Verificación en dos pasos). Contraseña y correo, fila + `Dialog` `md`.
- **Cierre de sesión:** el diálogo de contraseña lleva `Alert warning` «Al guardar se cerrará tu sesión» **antes** de confirmar (`aria-describedby`); tras guardar, anuncio en región persistente, cierre diferido ~8 s y «Cerrar sesión ahora» (excepción esencial a WCAG 2.2.1, con condiciones). Error de campo con foco; error del servidor como alerta del diálogo.
- **Verificación en dos pasos:** activar en `Dialog` `md` de 3 pasos (no es `StepFlow`; clave y QR con el comportamiento de `SecretOnceNotice` y fuera del DOM al cerrar; Escape pregunta antes de salir); desactivar en `Card danger` con `ConfirmDialog` de reautenticación (contraseña y código). Si el rol la exige: texto con candado, **sin botón apagado**. «Exigida por tu rol» en el perfil.
- **Privacidad:** `Tabs` subrayado; Solicitudes en `Table` (tarjetas bajo `md`) con titular enmascarado, `RequestStatusBadge` y `DeadlineIndicator` («Por vencer», «Sin plazo activo»); detalle en side peek **`md`** (no `lg`: B1), supresión con `ConfirmDialog` tipada y conteo por categoría, identidad no verificada con motivo con candado. Plazos «de ejemplo», sin cifras legales ni citas.
- **Nunca:** códigos de respaldo ni lista de sesiones (no existen); mezclar el cambio voluntario con `/auth/change-password`; botones apagados sin motivo; glifos «⚠ ◷ ✓»; el documento completo en pantalla; Incidentes e Inventario de bases dentro de esta receta (van en §26); citar leyes o artículos; copiar `EmptyState`, `ConfirmDialog` o `useSimulatedRequest` fuera de `@iwana/ui`.

---

## 24. Operaciones y tareas

- **Receta:** [contrato DS §3.28](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.12) y lámina P `#operaciones`; no se redefine aquí. Tres bandejas con el **mismo motor de listados** de §3.15 (tabla desde `md`, tarjetas por debajo, `FilterChip` con conteo, chips activos, paginación numerada, **sin orden por encabezado**): «Tareas», «Órdenes de ejecución» y, en Programación (MOD09), «Excepciones de visitas». Pestañas de módulo **subrayadas** con `TabsNav` (`aria-current="page"`); la pestaña sin permiso no se pinta.
- **Tareas:** 6 columnas (Tarea, Estado, Prioridad, Responsable, Destinatario, Vence). **Responsable = usuario** (Equipo y Cola no existen: no dibujarlos). «Vence» = `DeadlineIndicator` en días corridos y **sin SLA**; terminada, «Sin plazo activo» y sin fecha. Estado con `TaskStatusBadge`: **9 estados, icono y texto siempre**; «Bloqueada» usa `warning` como «Vencida».
- **Detalle:** side peek **`lg`** con «Datos clave» (`DescriptionList` en `Card` con `@container`, **no** `KeyFactsPanel`), «Vínculos» e «Historial» con carga y error. **Cambiar estado:** `DropdownMenu` en `popover="manual"` **dentro** del diálogo modal, solo con los destinos válidos; Escape cierra solo el menú. **Cancelar:** `ConfirmDialog` simple, sin motivo. **Bloquear:** `ConfirmDialog` **con motivo** (la UI lo exige; la API lo recibe como `notes` opcional).
- **Órdenes:** colas Todas, Activas, **Por programar**, Sin asignar, Hoy y Mías (quien ejecuta ve solo «Mías»); 6 columnas (Orden, Estado, Ventana, Asignado a, Cliente, Municipio), **sin prioridad, dirección ni teléfono**. Estado = paleta de 9 estados de §3.19 en **un solo tono** («Ejecutada» y «Completada con observaciones» en `success`; el resultado es texto, no una segunda insignia). Peek `md` de solo lectura con «Abrir en la consola de la orden» (§3.20).
- **Nueva tarea:** `FormPage` (§3.13); «Vence» solo con «Con fecha límite»; bloque «Visita» solo con modo Programada o Trabajo de campo («Agendar ahora» / «Enviar a pendientes»); destinatario con **combobox** (`aria-activedescendant`, anuncio en región viva, regla `rec`: se elige un registro, no texto libre).
- **Excepciones:** «Pendientes» y «No realizadas», causa, intento («Requiere decisión» al agotarse), «Reprogramar» y «Cerrar con motivo» (motivo obligatorio), ambos en `Dialog` `md`.
- **Nunca:** la sigla «SLA» en texto visible; Equipo o Cola como responsable; un `Select` para cambiar el estado; un `Dialog` centrado como detalle; dos insignias para «Ejecutada»; lima para «Ejecutada» (es `success`); la columna Cliente como arreglo de la fuga F-4 (la receta no la corrige: avisar a sr-qa y sec-eng); dirección o contacto en las bandejas; rótulos sin tilde o lenguaje interno («Referencia del destinatario», «Despacho operativo»); las excepciones dentro de Órdenes; copiar la tabla de transiciones al cliente.

---

## 25. Red y aprovisionamiento

- **Receta:** [contrato DS §3.29](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.13) y lámina Q `#red`; no se redefine aquí. Cuatro pantallas de MOD13 (Routers, Redes IPv4, Aprovisionamiento, Ajustes de red) con el **motor de listados** de §3.15 y `TabsNav` subrayada «Secciones de Red». **Aquí se registra; el router no se toca:** aviso fijo en cada pantalla y una nota de escudo en cada `ConfirmDialog`.
- **Routers:** tabla con `FilterChip` de estado y filtro de sede; **side peek `lg` de solo lectura** (sin campos). Editar (5 campos) abre `Dialog md`; «Agregar interfaz» y «Agregar dirección», `Dialog sm`, **apilados sobre el peek** con el foco devuelto al botón que los abrió. «Nueva red IPv4» (más de 6 campos) va a página.
- **Redes IPv4:** `OccupancyBar` de dos tramos (activas sólido, reservadas rayado, libres = la pista), **sin umbral ni marcas**; `role="meter"` con `aria-valuetext` y cifras visibles `aria-hidden`. CIDR, puerta de enlace y rango en `NetworkAddressCell` (mono, «Copiar»). Aviso de red agotada solo cuando no queda ninguna libre.
- **Aprovisionamiento:** colas en `Tabs` subrayadas («En ejecución», «Sin aprovisionar», «Cerradas sin certificar»); `ProvisioningStatusBadge` con **un solo mapa** (Reservado, Certificado, Activo, Cerrada sin certificar, Liberado, Sin reserva) y «Regularizado» como **insignia de origen aparte**. «Servicio técnico»: instrucción manual en bloque mono con «Copiar instrucción»; certificar para quien tiene el permiso, y texto con candado y el mensaje de actor distinto para el técnico asignado.
- **Ajustes:** `SettingRow` + `Switch` con confirmación que dice a cuántas órdenes en curso aplica, «Guardado» y «Último cambio»; listas PCQ por plan con `Dialog sm`.
- **Confirmaciones:** activar, desactivar, certificar, liberar y regularizar con su efecto en la frase; liberar y regularizar con **motivo de 10 a 500**. Foco inicial en «Cancelar» (en el campo si hay motivo).
- **Errores:** solo el **mensaje en español por código**; nunca el código ni el detalle técnico. Recarga: «Volver a cargar».
- **Nunca:** conexión viva, estado de conexión, probar conexión, sincronizar, credenciales, reintentos, errores del equipo ni suspender y reactivar (no existen: PRD MOD13 «Fuera», ADR-098 D9); «reintentar», «expediente» o «SLA» en texto visible; formularios dentro del peek del router; activar o desactivar sin confirmar; `<select>` nativo en lugar de `FilterChip`; `min-w` fijo en la tabla; una barra de ocupación de un tramo o con umbral; IP o MAC reales (solo RFC 5737 y RFC 7042, nunca `10.x` ni `192.168.x`); mostrar el nombre de la persona junto a la IP en un log.

---

## 26. Privacidad: incidentes e inventario de bases

- **Receta:** [contrato DS §3.30](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.14) y lámina O `#privacidad` (`#priv-incidentes`, `#priv-inventario`, `#priv-incidente-nuevo`); no se redefine aquí. Dos pestañas más en el `tablist` de Privacidad, después de «Textos legales», **solo con `privacy.manage`** (el permiso de lectura es decisión abierta: riesgo 142).
- **Incidentes:** `Table` (tarjetas bajo `md`) con `FilterChip` de estado con conteo (Todos, Pendientes, Vencidos, Reportados; «Vencidos» es subconjunto de «Pendientes») y búsqueda. Columnas Detección, Categorías (`Badge neutral`, máx. 2 y «+N» con texto para el lector), Plazo para informar (`DeadlineIndicator` y fecha exacta) y Estado (`IncidentStatusBadge`, mapa único: Pendiente de reporte `warning`, Reportado `success`). **La descripción no va en la fila.**
- **Aviso fijo:** `Alert` informativo estático «Sobre el plazo» («15 días hábiles desde la detección. El cómputo está en revisión jurídica.»), sobre la tabla y en el peek, sin anuncio. **Nunca «plazo legal» ni citas de normas** (riesgo 140).
- **Detalle:** side peek **`md`** con «Resumen del incidente» (`DescriptionList`) y «Descripción». **«Marcar como reportado»** abre un `Dialog md` con fecha (entre la detección y hoy) y referencia, ambas obligatorias; dice «solo registra, no envía nada»; el 409 va dentro del diálogo; Cancelar y Escape devuelven el foco al botón; tras reportar el botón desaparece y el foco va a «Resumen del incidente».
- **Registrar incidente:** `FormPage` con la ayuda «sin incluir nombres, números de documento ni datos de contacto»; categorías como casillas más «Otra categoría»; el control `.sr-only` del grupo **dentro de un contenedor `relative`**.
- **Inventario:** una ficha por base (`Card` + `DescriptionList`, rejilla `lg:grid-cols-2`); «Personas interesadas»; claves traducidas; transferencia «Sin declaración registrada»; «Generado» en `<time>`; nota «Inventario informativo» sin conteos ni registro ante la autoridad.
- **Nunca:** «brecha», «infracción», «notificación oficial», «cumple RNBD», «plazo legal», «Prospectos», «expediente», claves en mayúsculas o con guion bajo; severidad, responsables, titulares afectados, acciones, evidencia, edición o borrado (no existen); «Registrado por» (no se audita); sugerir que el inventario refleja bases reales o un registro; la descripción en la fila o en un log; radicados realistas (solo «REF-EJ-…»).

---

## 27. Acceso

- **Receta:** [contrato DS §3.31](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.15) y lámina R `#acceso`; no se redefine aquí. Ocho pantallas (iniciar sesión, código al entrar, configurar verificación, olvidé mi contraseña, restablecer o invitación, cambio obligatorio, verificar correo y sesión vencida) en **una tarjeta centrada única** (`AuthLayout`, `max-w-md`) sobre el fondo de marca, sin barra lateral ni cabecera. En oscuro la tarjeta lleva borde `neutral-600`, obligatorio (1,19:1 con el fondo; decisión del dueño 2026-12-10, riesgo 155 cerrada).
- **Campos:** `CodeField` (un campo de 6 dígitos, `inputmode="numeric"`, `autocomplete="one-time-code"`, limpia lo pegado, sin cuenta atrás); `PasswordField` con «Mostrar contraseña» de **etiqueta fija y `aria-pressed`** (no etiqueta cambiante), `current-password` o `new-password` y confirmación en región viva; `PasswordRequirements` como lista «Cumple»/«Falta» que se marca al escribir (anuncio `polite` de 800 ms, resumido; el error solo tras un envío fallido).
- **Errores:** **un solo mensaje** para empresa, correo o contraseña («No pudimos iniciar sesión. Revisa la empresa, el correo y la contraseña.») y **aviso de bloqueo aparte** (`warning`, «15 minutos» y los que faltan, sin cuenta atrás, solo si el servidor lo confirma). `AccessAlert` = `Alert` con `role="group"` y `tabindex="-1"` que **recibe el foco** (no `role="alert"`); excepción acotada a la regla de v1.8. Foco tras error: 3 o más al resumen, 1 al campo, del servidor al aviso. Recuperación **siempre neutra**; solo 429 y sin red se muestran.
- **Verificación al entrar:** contexto perdido = estado «Vuelve a iniciar sesión» con botón. **Configurar** (`MfaEnrollmentSteps` de página, dos pasos visibles): no se omite y **sin redirección automática** («Ir al portal»).
- **Sesión vencida:** `Dialog` **no descartable** sobre el portal `inert`; pide solo la contraseña (empresa y correo como texto) y el código si aplica; **Escape, velo y «×» no cierran**; salidas «Iniciar sesión» e «Ir al inicio de sesión»; al reingresar, el foco vuelve al control que tenía la persona. Excepción acotada a §3.16.
- **Nunca:** «MFA», «token», «login», «OTP», «Sistema Integrado», el dominio real o correos fuera de `example.com`; pedir pegar un código o un enlace en verificar correo; decir si la cuenta existe; redirección automática; cierre por inactividad con aviso, inicio con un servicio externo, llaves de acceso, recordar dispositivo, códigos de respaldo o verificación anti-robots (no existen); guardar la contraseña entre pasos ni un token de sesión en el almacenamiento del navegador; colores crudos o `bg-white` en la tarjeta; tarjeta oscura sin borde.

---

## 28. Contratos del suscriptor

- **Receta:** [contrato DS §3.32](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.16) y lámina S `#contratos`; no se redefine aquí. Dos pantallas: **listado global** (`Table` §3.12 con primera columna fija, chips con conteo, filtro de plan, búsqueda y tarjetas bajo `md`) y **detalle en página** (`EntityHeader` con migas, estado y barra de acciones + `KeyFactsPanel` §3.14 + pestañas Resumen, Facturación y punto de servicio, Documentos e Historia). La **ficha** del suscriptor usa la misma pieza en fila.
- **Piezas:** `ContractStatusBadge` (un solo mapa `[texto, tono, icono]`: Borrador neutral, Activo `success`, Suspendido `warning`, Terminado `error`, Archivado neutral; siempre icono y texto), `ServiceSummaryRow` (fila de la ficha y tarjeta del listado; sustituye a `ContractCard`; el badge cae debajo si falta ancho), `PlanRateSummary` (tarifa con `Money`, «Tarifa congelada» o «Precio actual del plan», adicionales **por nombre**, nunca por ID) y `ContractActionsBar`.
- **Acciones:** una principal visible según el estado (Borrador «Activar», Activo «Cambiar plan», Suspendido «Reactivar»; Terminado y Archivado, ninguna) y el resto en «Más acciones»; el peligro, tras **un solo separador** antes del primer ítem de peligro y nunca al inicio del menú (si todo es peligro, sin separador). **Sin permiso no se dibuja.** En la tabla solo el menú de fila. `ConfirmDialog` con **motivo de lista** y nota («Otro motivo» exige nota de 10 a 500); **Suspender, Terminar y Eliminar borrador `destructive`**, Archivar `softDestructive`, Activar y Reactivar `primary`.
- **Historia y permanencia:** `LifecycleTimeline` con **dos eventos como máximo** y el aviso «Historial parcial»; no inventa eventos ni actor. La permanencia es **un dato** («Sin permanencia» o «Permanencia aceptada hasta …»), sin cláusulas, cuentas ni plazos. El bloque «Servicio técnico» es el de §3.29 y de solo lectura.
- **Nunca:** «Cancelado» (es «Terminado»), «servicio» para nombrar el contrato, claves en mayúsculas, UUID, documento, teléfono o dirección fuera del permiso de ubicación; `Intl.NumberFormat` a mano, clases `gray-*` o `ContractCard` propia; copiar el panel de datos clave en vez de consumir `KeyFactsPanel`; suponer un historial completo, un actor o regulación de permanencia; la columna «Suscriptor» sin el cambio de contrato de datos.

## 29. Tablero de módulo

- **Receta:** [contrato DS §3.33](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.17), la enmienda de §3.5 (`MetricCard`) y [contrato de gráficas §2.6](../../../../docs/specs/2026-11-17-portal-graficas-ds-contrato.md) (v2.1); lámina T `#tablero-modulo`; no se redefine aquí. **Plantilla fija** (`ModuleDashboard`), un solo `gap-4`: encabezado con título, «Última lectura» y el **periodo** (`SegmentedControl` en píldora) → **cuatro `MetricCard`** (`sm:grid-cols-2 xl:grid-cols-4`) → `ChartCard` de módulo (8) + cola «Requiere atención» (4, también desde `2xl`) → **una sola región viva** por pantalla. Celular: una columna.
- **Tarjeta de cifra única:** `MetricCard` en toda pantalla. Cifra Exo 2 30 px peso 700 `tabular-nums` (la del Inicio), fila de variación `h-5` y hueco `visual` de 32 px **siempre reservados** (`visual={null}` si no hay), descripción de **una línea**, fondo siempre blanco, selección con borde y sombra sin cambiar el fondo, error por tarjeta («Sin dato», «No se pudo cargar», «Volver a cargar»). **El tono nunca va en el fondo de una tarjeta**: solo variación, insignias de estado e iconos de fila.
- **Gráfica:** `ChartCard variant="module"` sobre `PortalChart`: sin cifra, sin selector de serie ni de periodo; `--chart-1` continua y `--chart-4` discontinua; leyenda con último valor y «Ver como tabla»; **máximo una por tablero** y solo si hay serie real. Ejes, leyenda y tabla en `font-mono`; la cifra de la tarjeta, en Exo 2.
- **Cola:** `AttentionQueue` (la del Inicio): contador en `Badge` **neutro**, filas con icono de estado, texto y un botón, estados cargando, vacío y error. **No cambia con el periodo** (dice «pendientes hoy»).
- **Color de las franjas:** antigüedad y prioridad son **categorías** con `--chart-1`, `-3` y `-4` (no `warning` ni `error`); la gravedad se dice con texto y orden (riesgo 25, resuelto).
- **Estados:** datos, cargando (esqueleto del tamaño final), vacío, error parcial y total, con **la misma altura**; «Volver a cargar» recarga solo ese bloque y devuelve el foco a él.
- **Nunca:** `font-mono text-2xl font-semibold` gris, fondo tonal, `toneSurfaceVariants` o `iwana-surface-soft` en una tarjeta de cifra, `min-h-37` como piso, `ring-2` como selección, descripción en párrafo, `SummaryCard` o `MetricCard` propia de un módulo, 9 + 3 en la cola, `gap-3` o `gap-5` en el tablero, una gráfica propia fuera de `PortalChart`, una segunda región viva, cifras o series inventadas, nombres de personas en cifras o en la cola, «Lectura operativa».

## 30. Reportes y exportación

- **Receta:** [contrato DS §3.34](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.18), las enmiendas de §3.9 y §3.12 y lámina U `#reportes`; no se redefine aquí. **El módulo no existe en código** y **Regulatorios no se construye** hasta que haya fuente oficial o ADR (riesgo 193). Cuatro pantallas y un patrón: **lista agrupada por área** (`Table` con fila de grupo, sin columna Área; tarjetas bajo `md`), **ficha** (filtros y periodo + vista previa de 20 filas + «Exportar»; `ChartCard` de módulo solo para una serie agregada, máximo una), **Generados** (historial) y el patrón de exportar.
- **Exportación única:** `ExportButton` (`Button secondary` con icono, siempre «Exportar») + `ExportDialog` (`Dialog md`): Formato («Hoja de cálculo (CSV)» / «Documento (PDF)», PDF deshabilitado si no se admite) y Alcance («Lo filtrado (N filas)» / «Todo (N filas)») con `SegmentedControl`, aviso «Exportación parcial» **antes** de generar, Cancelar / Generar. Foco al primer control y de vuelta al botón que lo abrió con Esc, Cancelar, × y Generar. El tope lo da el servidor, no un número en pantalla.
- **Segundo plano:** estados **En espera, Generando, Listo, Falló** (un solo mapa `[texto, tono, icono]`: neutral, primary, success, error); aviso persistente **sin `role`** (cierre solo en Listo y Falló; en producción, franja del shell) y **una sola región viva** por pantalla; Generados con «Descargar» o «Volver a intentar». La caducidad es un valor de ejemplo hasta el ADR de almacenamiento.
- **Datos personales:** el documento sale parcialmente oculto («••••• 821») en vista previa y archivo; permiso propio y registro en auditoría por exportación (riesgos 188 y 189; sec-eng).
- **Nunca:** otro nombre para el botón («Descargar listado», «Exportar resultados»), «CSV» solo, «cola» o «job», toast de «Exportación lista», `MutationObserver` o `role` por bloque de estado, una segunda región viva, plazos, formatos, campos o normas regulatorias inventados, columna Área en la lista, una segunda `ChartCard` en la ficha, una cuarta copia de descarga de `Blob` (usar `triggerBlobDownload`), nombres o documentos completos en la vista previa.

---

## 31. Importaciones masivas

- **Receta:** [contrato DS §3.35](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.19), las enmiendas de §3.16 y §3.34 y lámina V `#importaciones`; no se redefine aquí. **No existe el asistente único en código**; la migración desde otro sistema **no entra** (solo `FileDropzone` y el vocabulario, riesgo 212). Un patrón: **asistente en `Dialog` `lg` con cuatro pasos** (Cargar, Revisar, Confirmar, Resultado), hermano de «Exportar» (§30).
- **Piezas:** `ImportButton` (`Button secondary`, icono de subir, siempre «Importar»), `FileDropzone` **única** (`<input type="file">` real dentro de su `label`, no `hidden`; anillo `has-[:focus-visible]`; estado arrastrando), `Stepper` (`nav` + `ol`, «Paso N de M · nombre» visible, `aria-current="step"`, actual con `shadow-iwana-active`, hechos clicables hasta el Resultado, futuros no; bajo `sm` solo círculos; cierra el riesgo 11), `ImportPreviewTable` (`Table` compacta con cabecera fija y desplazamiento propio; columna Revisión con `Badge`; **celda marcada = anillo + icono + motivo en texto con `aria-describedby`**; documento enmascarado), `ImportResultSummary` (Creados, Omitidos, Con error; «Omitidos» es propuesta, «Actualizados» no se muestra) y `JobNotice` (renombra `ExportJobNotice`).
- **Reglas:** validación **antes** de confirmar con errores por fila y columna, y el servidor vuelve a validar; **se importan las válidas** y las filas con error van a un archivo con las columnas de la plantilla más «Motivo» (protección de fórmulas y BOM; un solo helper con la exportación); plantilla **fija** (mapeo diferido); segundo plano con aviso en la franja del shell y **historial «Procesos»** (antes «Generados», id `rp-generados`; columna Tipo, «Solicitado»; **solo conteos**, nunca filas). **Un solo mapa de estados de seis** `[texto, tono, icono]`: En espera, Generando (exportación), Procesando (importación), Listo, Listo con errores (`warning`), Falló. «Listo con errores» reemplaza a «Importación parcial». Una importación que falló **no se reintenta** y su aviso dice que puede haber filas ya creadas (riesgo 210).
- **Guarda de salida (enmienda a §3.16):** con archivo cargado, Esc, × y Cancelar piden confirmar («Seguir importando» / «Salir sin importar»); el foco vuelve al «Importar» pulsado. **Una región viva por contexto** (`#im-live` en la sección, `#im-dlg-live` en el diálogo), nunca el mismo texto en ambas.
- **Excepción:** las credenciales temporales de la importación de usuarios son de una sola lectura y **nunca** entran a Procesos ni al archivo de errores (riesgo 205).
- **Nunca:** otro nombre para el botón («Carga masiva», «Subir archivo»), un `<input type="file">` oculto dentro de un `label > span`, «Importación parcial», «CSV» solo, jerga de la migración («Simulado», «Promoviendo», «Conciliado», «Lote»), «job» o «cola», un indicador de pasos propio, celdas con error solo en color, filas o datos personales en Procesos, reintentar una importación fallida, un tope escrito a mano en la pantalla, una región viva única que anuncie bajo un modal inerte.

---

## 32. Mesa de ayuda

- **Receta:** [contrato DS §3.36](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.20), que **enmienda §3.22** (estados, prioridades, colas y plazo), y lámina J `#casos`; no se redefine aquí. **Hoy no existen en código** el tablero, la página de creación ni `PriorityBadge`. Dueño del vocabulario: «caso», **nunca «ticket»**.
- **Piezas:** un **mapa de nueve estados** `[texto, tono]` sobre `Badge` (fuente única en el módulo, `assurance-labels.ts`); `PriorityBadge` (**receta** sobre `Badge neutral`, texto más cinco puntos de nivel decorativos; ni variante ni primitive: se promueve con un segundo consumidor, y la prioridad de Tarea de §3.28 difiere, riesgo 223); `DeadlineIndicator` enmendado; siete colas y el grupo «Plazo» como `FilterChip`; página «Nuevo caso» (`FormPage`, cinco secciones, la quinta solo con PQR); tablero sobre `ModuleDashboard` (§3.33).
- **Reglas:** el tono dice la **fase**: Abierto y Asignado `primary`, En progreso y Visita técnica solicitada `lime`, las dos esperas y Cancelado `neutral`, Resuelto y Cerrado `success`; **ningún estado en `warning` ni `error`** (esos tonos son del plazo). **Prioridad = texto y nivel, sin rojo ni ámbar.** Plazo: **«Por vencer»** (no «Vence hoy» ni «En riesgo»); muestra la primera respuesta mientras esté pendiente y luego la resolución, **con su rótulo visible**. PQR: CUN, «15 días hábiles desde la presentación» con la cita de la fuente aprobada y la prórroga solo como «Pendiente de regla» (riesgos 59, 60 y 226). **El compositor abre en «Nota interna»**; responder al cliente es la acción explícita (confirmación adicional: decide sec-eng, riesgo 61; el portal real hoy hace lo contrario, riesgo 218). Tablero: cuatro `MetricCard` (Abiertos, Vencidos, Por vencer, Resueltos hoy), barras por prioridad con «Ver como tabla» y `AttentionQueue` que abre la bandeja filtrada; **sin selector de periodo ni gráfica por día** (el resumen es una foto). El menú «Mesa de ayuda» lleva al tablero (alternativa: riesgo 229).
- **Nunca:** «ticket» en texto visible, «Escalado» o «Media» (no existen), un estado en `warning` o `error`, la prioridad en rojo o ámbar, «Vence hoy» o «En riesgo» como texto del plazo, una acción o botón de prórroga, regulación o compensaciones inventadas, crear el caso en un `Dialog`, «Adjuntar archivo» al crear (la API no lo admite), un periodo o una serie diaria inventados en el tablero, una región viva por cada mensaje.

## 33. Consola de plataforma

- **Receta:** [contrato DS §3.37](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.22) y lámina W `#plataforma`; no se redefine aquí. **Hoy `apps/web` no la cumple** (menú de seis entradas con otros nombres, alta con pestañas y jerga, colores crudos, `<table>` propias, `ConfirmDialog` propio). Es **el mismo shell y los mismos tokens que el portal**, no un segundo juego.
- **Piezas:** ninguna nueva. **Marca discreta** = etiqueta «Plataforma» (`Badge primary`) en la cabecera del aside + franja decorativa de 4 px bajo la cabecera (`iwana-primary`; sin color ni token nuevo). Inicio sobre `ModuleDashboard` (§3.33) con una **fila secundaria opcional** (5 + 7: salud de los servicios y colas de trabajo). **Mapa de seis estados de la empresa** (Activa `success`, En configuración `primary`, Con error `error`, Suspendida `warning`, Inactiva `neutral`, En eliminación `error`; fuente única en el módulo). Ficha de empresa como **destino propio** (resumen, uso, administradores, zona de peligro). Alta como `FormPage` de **seis secciones fijas**, sin `Stepper` ni pestañas, más pantalla de puesta en marcha. Usuarios con `UserStatusBadge` y `TwoStepIndicator` (§3.25); actividad con §3.26 y la exportación de §3.34. **Acceso (v2.22):** las cinco rutas de `apps/web/src/app/auth/` usan el acceso del portal (§27, `AuthLayout`) con la etiqueta «Plataforma» (`Badge primary`) al final de la fila del logo; sin panel de marca, sin fondo por imagen y sin formulario en «Olvidé mi contraseña» (la consola no tiene autoservicio). **Cabecera (v2.23):** la búsqueda y la campana son las del portal (§34); «empresas que requieren atención» queda en el Inicio, no en la campana.
- **Reglas:** una contraseña temporal se entrega **una sola vez** con `SecretOnceNotice` (§3.25, `closedby="none"`, confirmación antes de cerrar; **no es una receta nueva**), tras motivo de 20 a 500 caracteres y código de verificación. **Contener a un administrador** va en dos vistas (datos y confirmación). **Suspender y reactivar** van en la zona de peligro con `ConfirmDialog` y sus efectos. La puesta en marcha **no inventa porcentaje** (barra indeterminada) y su mapa de estados es gemelo de §3.34 y §3.35. **Suplantación = pieza futura «Sin capacidad hoy»:** «Entrar como…» con motivo obligatorio y banda de shell persistente primera en la prioridad de §3.34; **duración, reglas y auditoría «Pendiente de ADR»** y sec-eng antes de construir.
- **Nunca:** un color, token o variante de marca propios de la consola, la franja como única señal, «tenant», «slug», «MFA», «Email» o «impersonation» en texto visible, zonas horarias o idiomas crudos, `err.message` o un enum crudo en pantalla, una tabla `<table>` a mano, un `ConfirmDialog` propio, una contraseña temporal que se vuelva a mostrar o que entre a un historial, una regla de suplantación inventada (duración, quién entra, largo del motivo), porcentaje de avance inventado, un periodo en el Inicio, «Eliminar empresa» sin la decisión del dueño, dos regiones vivas por contexto.

## 34. Búsqueda global y actividad reciente (cabecera)

- **Receta:** [contrato DS §3.38](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.23) y lámina X `#busqueda`; no se redefine aquí. **Una sola receta para el portal y la consola**: hoy hay dos búsquedas y dos `NotificationBell`, y la de `apps/web` incumple el combobox (`aria-controls` huérfano, sin `aria-activedescendant`, `rounded-[28px]`, error crudo, un `listbox` por grupo).
- **Piezas:** `GlobalSearch` (recibe un modelo de vista; cada app aporta su proveedor), `ListboxOption` (fila: pastilla de icono, título con `SearchHighlight`, `Badge` del **mapa de su módulo**, detalle de hasta 2 líneas, alto mínimo 44 px), `ShellSearchSheet` (existe) y `ActivityBell` (la receta de §3.26 promovida por tener dos consumidores). Panel desde `lg` con la superficie de overlay de §3.10; hoja bajo `lg`.
- **Reglas:** **un solo `listbox`** con `role="group"` por grupo (encabezado con conteo «5 de 12» y «Hay N más…» como `role="presentation"`), `aria-activedescendant` solo con opción activa, foco siempre en el campo, **una región `role="status"` por contexto**, `Enter` sin opción activa no hace nada y dice «Elige un resultado con las flechas.», mínimo 3 caracteres, `Ctrl/⌘+K` con **un oyente en el shell** (abre la hoja bajo `lg`, ambas apps). Opción activa = fondo suave + barra lima + anillo (tres señales). **Doce estados:** vacío inicial, corto, cargando, resultados, mejor coincidencia, muchos, sin resultados, error de un grupo, error total, límite por minuto, límite por hora y sesión caducada (la búsqueda no pinta mensaje: lo resuelve el diálogo «Sesión vencida»). **Orden = spec del portal §6.1:** «Ir a» al frente solo si el texto empieza una etiqueta del menú; si no, al final. Consola: Empresas y Usuarios de empresa, **sin correo en la fila**, con el mismo límite de uso y la misma auditoría (sec-eng antes de construir). Campana «Actividad reciente» (§3.26) en ambas, con el registro de la plataforma en la consola; sin punto ni «sin leer».
- **Nunca:** un correo, documento completo, teléfono, dirección o monto en la fila; el valor que coincidió en el chip; «No encontramos resultados» para un fallo; spinner; reintento automático tras un límite; mensaje de sesión propio; `rounded-[N]`, sombra o color literal; `err.message` en pantalla; «Ticket» en texto visible; un enlace o botón dentro de una opción; el tipo fuera del nombre accesible de la fila; un banner de sesión o un toast «Se abre…» (artefactos de la lámina); «Notificaciones», «Avisos del directorio», un punto de color o «sin leer» en la campana.

## 35. Compras

- **Receta:** [contrato DS §3.39](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.26) y lámina Y `#compras`; no se redefine aquí. **Hoy `apps/portal` no la cumple** (tarjetas con fondo tonal, estado de la orden en texto plano, un drawer de 1587 líneas con solicitud, orden y recepción, textos y tonos de estado sin mapa de la orden). Pantallas: Tablero de Compras (**plantilla de §3.33 tal cual**: cuatro `MetricCard` —Solicitudes abiertas con `StackedBar`, Por aprobar, Por recibir con `ProgressMeter`, Vencidas— y `AttentionQueue` a 12 columnas, sin periodo ni gráfica), Solicitudes de compra (la tabla, vista propia), Órdenes de compra y Proveedores; el detalle de la orden y la ficha del proveedor son **páginas**, no drawers.
- **Piezas:** `OrderStatusBadge` (**receta sobre `Badge`**: un mapa `[texto, tono, icono]` de siete estados, fuente única en `inventory-labels.ts`), `ReceiptProgress` (barra «N de M», `role="progressbar"`, sobre la pista de `StockLevelBar` y `OccupancyBar`); `ModuleDashboard` **no cambia** (nunca más de cuatro tarjetas). Resto: `Table`, `FilterChip`, `Tabs` subrayadas, `EntityHeader`, `DescriptionList`, `Dialog` («Recibir»), `ConfirmDialog` con motivo (Cancelar y Cerrar) y el side peek del PDF.
- **Reglas:** «Aprobada» y «Recepción parcial» comparten `primary` (el informativo): se distinguen **por icono y texto**, nunca por color; «Cerrada» es `neutral` con candado. **Cerrar solo con la orden Recibida**; Recepción parcial no se cancela; «Recibir» valida cantidades de 0 a lo pendiente por línea; Cancelar y Cerrar piden motivo de 10 a 500. **Sin permiso de costos** se ocultan precios, subtotales, totales y el PDF (y el dato no llega al navegador). NIT enmascarado **por el backend** (hoy el API no lo envía); contacto de compras solo con permiso («Restringido»; **hoy sale en claro con `inventory.purchasing.read`**); **sin cuentas bancarias**. **Cerrar con motivo exige un cambio de API** (hoy no lo acepta). La pista de `ProgressMeter` lleva el borde `line-control`, igual que `ReceiptProgress`. El tablero son **cifras agregadas sin nombres**. Los textos acortados de la solicitud («Por cotizar», «Por aprobar», «Lista para orden») son **propuesta pendiente de `system-vocabulary-review`**; «Con orden» sí es decisión del dueño.
- **Nunca:** el estado de la orden en color o texto plano; dos mapas de estado; un tono informativo propio; el NIT completo, el contacto o una cuenta bancaria en una lista; precios o PDF sin permiso de costos; Cancelar o Cerrar sin motivo; una cantidad recibida mayor que lo pendiente; una barra sin su «N de M»; spinner; `err.message` en pantalla; toast para el éxito de la orden; una persona nombrada en una tarjeta del tablero; IVA, retenciones o plazos legales sin fuente; «Deshacer» o «Reabrir» inventados.

## 36. Catálogo comercial

- **Receta:** [contrato DS §3.40](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.29) y lámina Z `#comercial`; no se redefine aquí. **Hoy `apps/portal` no la cumple** (alertas en lugar de tablero, `PortalPanel` y `PortalDataTable*`, `<select>` de estado, «Eliminar» e «irreversible» frente a una baja lógica, estado en texto suelto, sin vigencia derivada, «IVA general (19 %)» escrito, sin historial de precios). Pantallas: **Tablero** (plantilla de §3.33 tal cual: cuatro `MetricCard` —Planes activos, Productos y servicios activos con `StackedBar`, Ofertas en riesgo, Sin precio vigente— y `AttentionQueue` a 12 columnas, sin periodo ni gráfica), **Catálogo** (Planes, Productos y Servicios en `Tabs` con búsqueda y `FilterChip` de estado), **Ofertas** (Combos y Promociones con vigencia derivada) y un **panel lateral `md`** con edición, precio e historial.
- **Piezas:** `CatalogStatusBadge` y `ValidityBadge` (**recetas sobre `Badge`**: mapas `[texto, tono, icono]` en `commercial-labels.ts`, una sola fuente); `ProgressMeter` para el uso; `Money` en negrita para precios (aditivo). `ModuleDashboard` **no cambia**.
- **Reglas:** estados Activo (`success`, `ok`), Inactivo (`neutral`, `pause`), «Sin precio vigente» (`warning`, `warn`, insignia adicional; ausencia, no $ 0) y vigencia Vigente, Por vencer (`warning`, `clock`), Vencida (`error`, `x`), Inactiva y «Cerca del límite» (adicional); **la vigencia se deriva de las fechas** (Inactiva, Vencida, Por vencer, Vigente) con **una sola constante compartida** (el API usa 7 días y 80 % o 2 usos; los 7 días y el 90 % de la lámina son propuesta). «Activo / Activa» concuerda con el sustantivo y es correcto. **«Desactivar» reversible** con `ConfirmDialog` (`primary`, no `destructive`) y «Activar» inmediato; **sin «Eliminar»**. Precio: diálogo con «Definir precio» o «Cambiar precio», y **aviso con el conteo de contratos activos** solo en planes; **el precio nuevo aplica a contratos nuevos desde hoy y no se promete nada sobre los activos (política del CTO pendiente)**. **IVA sin tarifa escrita:** planes «IVA según estrato del suscriptor» (ADR-093); productos y servicios General, Exento o Excluido con base legal obligatoria si no es General. Historial de precios solo con `commercial.prices.read`; precio solo con `commercial.pricing.manage`. Sin `commercial.offers.read` el tablero sigue con **cuatro** tarjetas («Inactivos» sustituye a «Ofertas en riesgo»).
- **Nunca:** «Eliminar» o «irreversible»; una tarifa de IVA o un artículo en el copy; $ 0 como «Sin precio vigente»; un estado solo en color; vigencia guardada; umbrales definidos en la pantalla; conteo de contratos calculado en el cliente; promesa sobre los contratos activos; precio o historial del combo, uso del combo o conteo por plan que el API no tiene; `<select>` donde van `FilterChip`; tres tarjetas en el tablero; `err.message`; toast para el éxito; permanencia y segmentos (fuera de alcance).

---

## Regla de promoción

Un patrón repetido ≥2 veces (clase compuesta, valor arbitrario, mini-componente local) se promueve: a utility en `globals.css`, a class-token/primitive en `portal-ui.tsx`, o a componente en `@iwana/ui` — y el hallazgo debe decir a cuál. La cadena de madurez es: pantalla → `portal-ui.tsx` → `@iwana/ui`.
