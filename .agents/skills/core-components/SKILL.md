---
name: core-components
description: 'API e inventario real de @iwana/ui y criterios para nuevas primitives; dueña única de los tokens. Usar cuando se crea o cambia una primitive de packages/ui o se define un token. No usar para estilos de una pantalla (→ tailwind-patterns) ni para su aspecto visual (→ iwana-identity-ui-review).'
---

## Inventario real de @iwana/ui (verificado 2026-12-12)

> Fuente única: `packages/ui/src/index.ts` (400 exportaciones públicas: 208 valores y 192 tipos). Importar solo desde `@iwana/ui`; el paquete expone además `@iwana/ui/styles/globals.css` y `@iwana/ui/chart` (`ChartPlot`, único módulo con Recharts; en las apps solo por `import()` dinámico vía `PortalChart`, ADR-112) (`packages/ui/package.json`). Si este inventario discrepa de `index.ts`, manda `index.ts`.

### Componentes (por archivo de `packages/ui/src/components/`)

| Archivo | Exportaciones públicas |
| --- | --- | --- |
| `Alert.tsx` | `Alert`, `AlertTitle`, `AlertDescription`, `alertVariants`; acepta `ref`; `placement` `inline`\|`page`\|`shell` (franja entre `TopHeader` y `<main>`, sin `role` propio; contrato 2026-12-08 §3.4). **v2.39 (D):** `AlertTitle as?: 'h2' \| 'h3' \| 'h4' \| 'p'` (defecto `'h3'`, nada cambia); `as="p"` cuando el aviso no estructura la página (evita el salto de nivel de axe `heading-order`); mismo peso y color |
| `Avatar.tsx` | `Avatar` (más `getInitials`, reexportada de `@iwana/shared`; tipo `AvatarShape`: `shape` `circle`\|`tile`, baldosa de entidad con `size` `sm` 28 px, `md` 36 px y `lg` 48 px, par de color propio que ignora `variant`; §2.1, §3.14 y §3.15) |
| `Badge.tsx` | `Badge`, `badgeVariants` (`size` `sm` `h-5 px-2` defecto\|`md` `h-6 px-3`, el chip de etiqueta de `EntityHeader`; §3.11) **v2.38 (d.3):** `mono?: boolean` (defecto `false`) suma `font-mono` a un valor técnico (código de promoción); sin cambio de color ni tamaño. **v2.35 (E4b):** `dataColor` `` `#${string}` `` (color que es dato del usuario, la única excepción a «los valores de marca se citan por token»; valida `#RRGGBB`, si no cae a `neutral`; texto negro o blanco, el de mayor razón, peor caso 4,585:1; sustituye al `style` inline de `SubscriberTagChips`). |
| `ContractStatusBadge.tsx` | `ContractStatusBadge`, `CONTRACT_STATUS_DISPLAY` (tipos `ContractStatusBadgeProps`, `ContractStatusKey`, `ContractStatusDisplay`; §3.32, v2.35 E4d: **un solo mapa** `[texto, tono, icono]` de los cinco estados (Borrador `neutral` `Pencil`, Activo `success` `CircleCheck`, Suspendido `warning` `CirclePause`, Terminado `error` `CircleX`, Archivado `neutral` `Box` provisional por riesgo 171) y un `Badge` que lo presenta, siempre con icono y texto; `size` `md` en la cabecera del detalle. Vive en `@iwana/ui` y no en `@iwana/shared`: E4d permite ambos y el icono es de presentación; la app deriva de él sus propios `label`/`variant`) |
| `StageBadge.tsx` | `StageBadge`, `STAGE_DISPLAY`, `STAGE_UNKNOWN_DISPLAY`, `getStageDisplay` (tipos `StageBadgeProps`, `StageDisplay`; §3.24, v2.54: **un solo mapa** `[texto, tono, icono]` de las ocho etapas de `ExpedienteStatus` (Nuevo, Precalificado, Validando cobertura y En cotización `primary`; Listo para instalación e Instalación agendada `lime`; Activo `success`; Descartado `neutral`), siempre icono y texto; `status` desconocido o nulo es «Sin etapa» `neutral`, nunca el valor técnico; `md` en la cabecera de la ficha) |
| `ProvisioningStatusBadge.tsx` | `ProvisioningStatusBadge`, `RegularizedBadge`, `PROVISIONING_STATUS_DISPLAY`, `PROVISIONING_NO_SERVICE_DISPLAY` (tipos `ProvisioningStatusBadgeProps`, `RegularizedBadgeProps`, `ProvisioningStatusKey`, `ProvisioningStatusDisplay`; §3.29, v2.47: **un solo mapa** `[texto, tono, icono]` (Reservado `warning` `Clock`, Certificado `primary` `ShieldCheck`, Activo `success` `CircleCheck`, Cerrada sin certificar `error` `CircleX`, Liberado `neutral` `Undo2`, `status={null}` «Sin reserva» `neutral` `Minus`); siempre icono y texto; `size` `md` en la cabecera de «Servicio técnico». «Regularizado» no es clave del mapa: `RegularizedBadge` (`Badge lime` con `Pencil`) se pinta al lado de «Activo», nunca en su lugar) |
| `NetworkAddressCell.tsx` | `NetworkAddressCell` (tipo `NetworkAddressCellProps`; §3.29, v2.47: IP, CIDR o MAC en `font-mono tabular-nums whitespace-nowrap select-all`, sin `aria-label` en el valor; `copyLabel` (sustantivo femenino sin artículo) muestra «Copiar» (`Button ghost icon-sm`, `aria-label` «Copiar {copyLabel} {value}»), copia con `navigator.clipboard` y `execCommand` de respaldo; éxito en un `status` sr-only de la celda («{Qué} copiada.», 2,2 s); fallo: `Alert error` inline «No pudimos copiar») |
| `ServiceSummaryRow.tsx` | `ServiceSummaryRow` (tipo `ServiceSummaryRowProps`; §3.32, v2.35 E4d: `<li>` de un servicio contratado: `alias` (enlace con `href` y `linkComponent`, si no texto), «{plan} · `Money` al mes» (`monthlyPrice?`), `status` (normalmente `ContractStatusBadge`), `detail?` y `archived` (atenúa por escalón de token `neutral-700`/`neutral-400`, nunca con opacidad); `flex-wrap`: el estado cae debajo si falta ancho. Solo la fila de la ficha: la tarjeta bajo `md` del listado entra con la ola 4) |
| `Button.tsx` | `Button`, `buttonVariants` (`size` `sm` 32 px\|`md` 40 px defecto\|`icon`\|`icon-sm`, 44 px con puntero grueso\|`icon-lg` 44×44 con cualquier puntero (v2.37, aditivo: úsalo en un disparador que debe medir 44 siempre, p. ej. el «⋯» de una fila con requisito CA-8)\|`lg` **v2.38**: `h-11 px-4`, 44 px con cualquier puntero, solo en un botón de texto cuyo CA exige 44 (CA-UX-FAC-15, CA-5); no es el `lg` de 48 px retirado en la ola 1, ni aplica a `link inline`; **v2.39 (A):** `link` suelto y `bare` admiten `size="lg"` (`min-h-11 min-w-11`, el texto no cambia de tamaño; no se combina con `inline`), solo donde un CA exige 44 con ratón; **v2.39 (F):** un enlace suelto no lleva `inline` (solo dentro de una frase) y hereda el 44 táctil; un `<a>` desnudo se escribe como `Button variant="link"`; con `lg` nadie escribe `min-h-11` (§3.1). **v2.38 (d.1):** `variant="link"` dentro de un `TableRow selected` (grupo `row`) usa `iwana-secondary-800` en claro y `iwana-secondary-400` en oscuro; no pongas color local). **v2.35 (E4a):** `variant="bare"`: sin fondo, borde, relleno, alto ni hover (`h-auto justify-start whitespace-normal p-0 text-left font-normal text-inherit pointer-coarse:min-h-11`), con el foco y `rounded-xl`; `size` no se aplica; es la base de `ListRow` y de un medio o enlace multilínea donde el contenido pone la presentación **v2.53 (NO ADITIVO, §3.1):** toda variante con rótulo o icono es `rounded-full` y `font-semibold` (`link` y `bare` no cambian); solo `primary` lleva `shadow-iwana-rest`; bajo `AuthPremiumShell` el acceso fija `rounded-xl`, sin sombra y `font-medium` en `auth-form-styles.ts`. |
| `Calendar.tsx` | `Calendar` |
| `Card.tsx` | `Card` (variantes `default`, `glass`, `outline`), `CardHeader`, `CardTitle`, `CardContent`, `CardFooter` **v2.53 (§3.3):** la superficie en reposo lleva `shadow-iwana-soft`, igual que `MetricCard`, `PulseStrip` y `DataListItem`. |
| `Panel.tsx` | `Panel` (tipo `PanelProps`; §3.3, v2.35 E4c: `Card` con título; `title`, `description?`, `actions?` (`flex-wrap`), `headingLevel` `2` (defecto)\|`3`, `region` (defecto `true`: `role="region"` con `aria-labelledby` del título), `titleRef?` (el título pasa a `tabIndex=-1` y la pieza quita su contorno), `footer?` y las props de `Card` (`density`, `variant`, `busy`, `id`, `className`); la raíz es `flex flex-col` y el cuerpo `flex-1`). Sustituye a `ExpedientePanel`, `DashboardPanel`, `RemoteCard` y `TitledSection`; `RemoteCard` conserva su lógica de carga y compone `Panel`. Un `*Panel` que compone `Card` no cuenta en U6 (§4.5) |
| `ListRow.tsx` | `ListRow` (tipo `ListRowProps`; §3.15, v2.35 E5: `Button variant="bare"` con la receta de fila de lista interactiva, multilínea y seleccionable: `flex w-full min-w-0 flex-col gap-1 rounded-xl border-l-2 px-3 py-2`, hover `iwana-surface-soft` (n700 sobre él 4,78:1; con `neutral-100` falla), `selected` (`aria-current="true"`, borde `iwana-primary` y fondo `surface-soft`), `asChild` para un enlace y `type="button"` por defecto). Sustituye a los botones de fila a mano que anulaban `Button ghost`; `DataListItem` sigue siendo la tarjeta bajo `md`. **v2.39 (A):** `size?: 'lg'` (`min-h-11`, 44 px con cualquier puntero; sin `size` no cambia), solo si un CA exige 44 con ratón (CA-ACC-UX-29) |
| `Chart.tsx` | `Chart` (prop `liveRegion={false}` quita su región viva cuando la aporta la `ChartCard` o la pantalla), `ChartSkeleton`, `ChartLegend` y `ChartViewToggle` (sin salir de `index.ts`: los usa `ChartCard`) (tipos `ChartProps`, `ChartPlotProps`, `ChartPoint`, `BarSeries`, `LineSeries`…; contrato `docs/specs/2026-11-17-portal-graficas-ds-contrato.md`) |
| `Checkbox.tsx` | `Checkbox`, `CheckboxGroup` (tipos `CheckboxProps`, `CheckboxGroupProps`, `CheckboxGroupOption`; contrato 2026-12-08 §3.15 y §3.13). `Checkbox` es el `<input type="checkbox">` nativo sin apariencia, con `indeterminate` por prop (asignado por propiedad), `label` opcional y zona de 32 px (44 táctil); el nombre lo pone quien la usa. **v2.39 (A):** `size?: 'md' \| 'lg'` en `Checkbox` y `CheckboxGroup` (en el grupo vale para todas sus casillas); `lg` = zona `size-11` en el flujo, 44 px con cualquier puntero, y la casilla visible sigue en 20 px; solo donde un CA exige 44 `CheckboxGroup`: `fieldset` `relative` con leyenda, ayuda o error y un control `.sr-only` de validación dentro (valor único: valores unidos por coma) |
| `CheckboxCard.tsx` | `CheckboxCard` |
| `CodeField.tsx` | `CodeField` (tipo `CodeFieldProps`; §3.31: un solo campo `autocomplete="one-time-code"`, limpia lo pegado a dígitos, `length` 6; sustituye a `OtpInput` al adoptarse, que no se borra) |
| `DatePicker.tsx` | `DatePicker` (v2.39, A, §3.2: `size` `sm` \| `md` \| `lg`; `lg` = `h-11` con cualquier puntero, solo donde un CA exige 44; sin `size` no cambia; con `lg` nadie escribe `buttonClassName="min-h-11"`) |
| `Dialog.tsx` | `Dialog`, `DialogTrigger`, `DialogContent`, `DialogHeader`, `DialogBody`, `DialogFooter`, `DialogTitle`, `DialogDescription`, `DialogClose` (contrato 2026-12-08 §3.16). `DialogContent size="sm"\|"md"\|"lg"` es estructurado (`returnFocusFallbackRef`, × en `DialogHeader`, hoja inferior bajo 640 px en `md`/`lg`, `busy`, `initialFocusRef`, velo inerte con `busy`, `alertdialog` o campos tocados); sin `size` conserva el modo heredado (`p-6`, `max-w-2xl`) **v2.35 (E1):** la × de `DialogHeader` se llama «Cerrar {título}» (`aria-labelledby` con su propio id, que aporta el `aria-label` «Cerrar», y el del título); `closeLabel?` lo sustituye si el título es muy largo. Un diálogo con pie «Cerrar» queda con dos nombres distintos; las pruebas que buscan `name: 'Cerrar'` exacto pasan a coincidir por el comienzo. |
| `ConfirmDialog.tsx` | `ConfirmDialog` (`alertdialog` `sm`; `tone` `primary`\|`destructive`\|`softDestructive`, `cancelLabel`, `loading`, `confirmation` tipada; §3.16) **v2.39 (B, NO ADITIVO):** «Cancelar» y la acción pasan de `md` a `lg` (44 px con cualquier puntero) **sin prop**: el consumidor no pasa nada; 27 usos en 25 archivos (portal 24 en 23, web 3 en 2); `DialogFooter` no cambia (`md`). **v2.39 (C, aprobada 2026-12-13):** `reason?: { label?, helperText? }` (campo «Motivo» obligatorio, mínimo 10 y máximo 500 con contador visible; recibe el foco inicial; un motivo corto no confirma y marca el error en el campo sin apagar el botón; `onConfirm(reason)` lo entrega recortado y sin `reason` entrega `''`) y `note?: ReactNode` (aclaración dentro de la descripción accesible). Aditivo: `confirmation`, `children` y `returnFocusFallbackRef` no cambian. Constantes `CONFIRM_REASON_MIN_LENGTH`/`CONFIRM_REASON_MAX_LENGTH`. |
| `Toast.tsx` | `Toast`, `ToastRegion`, `useToast` (tipos `ToastProps`, `ToastOptions`, `ToastTone`; §3.4). El shell monta `ToastRegion` una vez; `useToast().toast({ title, onUndo })` emite sin proveedor. Éxito con «Deshacer» o cuando la pantalla cambia; el error no es toast |
| `StatusPage.tsx` | `StatusPage` (`kind` `error`\|`not-found`\|`forbidden`, `linkComponent` de la app; tipos `StatusPageProps`, `StatusPageKind`; §3.17) |
| `EmptyState.tsx` | `EmptyState` (contrato `docs/specs/2026-11-21-web-portal-dashboard-consolidacion-ds-contrato.md` §5.3); `variant` `block`\|`embedded` con `icon` y `title` (§3.17; sin `variant` conserva el modo heredado) |
| `ErrorState.tsx` | `ErrorState` (mismo contrato §5.2) |
| `DropdownMenu.tsx` | `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent` (`size="lg"` v2.37, aditivo: `data-size` en el menú y los ítems miden `h-11` con cualquier puntero vía `in-data-[size=lg]:h-11`; sin `size`, `h-8` y 44 con puntero grueso; la API de los ítems no cambia), `DropdownMenuHeader`, `DropdownMenuItem`, `DropdownMenuSeparator`, `dropdownMenuItemVariants` |
| `FilterChip.tsx` | `FilterChip` (tipos `FilterChipProps`, `FilterChipToggleProps`, `FilterChipRemovableProps`; §3.15: interruptor con `aria-pressed` y `count`, o `removable` con «×» y `removeButtonRef`; cada chip es independiente, el «exactamente uno» lo impone la pantalla). **v2.39 (A, A-07):** `size?: 'md' \| 'lg'` en el toggle y en `removable` (`lg` = `h-11`, el «×» `size-11`; sin `size`, `h-8` y 44 táctil), solo donde la spec exige 44 con ratón; `ListToolbar` no lo propaga. **v2.61:** `series?` pinta un punto decorativo del color de un tramo (fila de reparto bajo unas tarjetas) |
| `FieldList.tsx` | `FieldList`, `FieldRow` (tipos `FieldListProps`, `FieldRowProps`; §4.4: copia de `PortalFieldList`/`PortalFieldRow` con contrato congelado MOD05 v1.0/v1.1, `columns` 1\|2, `empty`, `emptyLabel`, `mono`, `action`; etiqueta a la izquierda) |
| `Timeline.tsx` | `Timeline` (tipos `TimelineItem`, `TimelineProps`; §4.4: copia de `PortalTimeline`, contrato congelado v1.1, `ol` con nombre, `tone` `current`, skeleton, `error` con «Reintentar», «Ver más» con retorno de foco; no sustituye a `LifecycleTimeline`) **v2.35 (E8):** el botón de carga se llama «Ver más {label}» (`aria-label` con el `label` de la lista en minúscula; el texto visible «Ver más» queda contenido, 2.5.3); sin `label` útil queda «Ver más». |
| `DescriptionList.tsx` | `DescriptionList`, `DescriptionItem` (tipos `DescriptionListProps`, `DescriptionItemProps`; §3.14: `dl` etiqueta sobre valor, dos columnas por container query `@md` del ancestro `@container`, `columns={1}`, `loading`, vacío `data-empty` «Sin registrar», `numeric`, `secondary`, `wide`) |
| `EntityHeader.tsx` | `EntityHeader` (tipos `EntityHeaderProps`, `EntityHeaderCrumb`; §3.14: migas, `Avatar tile` decorativo, nombre `h1` enfocable, `status`, `subtitle`, `meta`, `actions` y `loading`; `compact` es la variante de side peek; `linkComponent` de la app) **v2.35 (E3, no aditivo):** el subtítulo va en la fila del nombre y el estado (`flex flex-wrap items-center gap-x-3 gap-y-1`, sin `mt-1`; ahorra 24 px: CA-17), `actions` es `flex-wrap` (con más de dos elementos ninguno sale del viewport a 390 px) y el enlace de miga es `inline-flex items-center pointer-coarse:min-h-11`. |
| `KeyFactsPanel.tsx` | `KeyFactsPanel`, `KeyFactsSection` (tipos `KeyFactsPanelProps`, `KeyFactsSectionProps`; §3.14: rejilla + panel `complementary` fijo desde `lg`; mismo nodo movido por `matchMedia` en un efecto, título texto desde `lg` y botón plegable bajo `lg`, `tabIndex` solo con desborde) |
| `EditableCard.tsx` | `EditableCard` (tipo `EditableCardProps`; §3.14 y §3.13: `Card` `@container` controlada con `editing`, `dirty`, `saving`, `error`, `saved`; foco al abrir y cerrar, `Escape`, confirmación de descarte en línea, aviso persistente de guardado) |
| `Money.tsx` | `Money`, `formatMoney` (tipo `MoneyProps`; §3.23 y §3.40: único formateador de pesos COP `es-CO` sin centavos, `font-mono tabular-nums whitespace-nowrap`, `kind` `amount`\|`balance` («a favor»)\|`deduction` («−» y «menos»), `bold` de catálogo) |
| `FormPage.tsx` | `FormPage`, `FormPageSection`, `FormActionBar` (tipos `FormPageProps`, `FormPageSectionProps`, `FormActionBarProps`; §3.13: columna `max-w-3xl`, sección = `Card`, centinela y pie fijable con `data-stuck`, `shadow-iwana-stuck` y `--bar-h`; `busy` pone `aria-busy` y columna `inert`) |
| `FormErrorSummary.tsx` | `FormErrorSummary` (tipos `FormErrorSummaryProps`, `FormErrorSummaryItem`; §3.13: `Alert error` `role="group"` (no `alert`) con anclas que dan foco al campo, solo con intento de envío y ≥ 2 errores, `ref` para darle el foco) |
| `FormField.tsx` | `FormField` (**v2.38, d.5:** `labelAdornment?: ReactNode`, adorno de ayuda junto a la etiqueta y **fuera del `<label>`**: el nombre accesible no cambia; sustituye a una etiqueta propia con `aria-label`) |
| `FormSection.tsx` | `FormFieldset`, `FormPanel`, `FormSectionTitle` |
| `FormStatus.tsx` | `FormStatus` |
| `Input.tsx` | `Input` (v2.36, §3.2: `mono?` boolean, `false` por defecto; suma `font-mono tabular-nums` para SKU, IP o serial; v2.39, A, §3.2: `size` `sm` \| `md` \| `lg`, `lg` = `h-11` con cualquier puntero, solo donde un CA exige 44; sin `size` no cambia; con `lg` nadie escribe `min-h-11`) **v2.53 (§3.2):** el borde de la caja (también `Select`, `Textarea` y `DatePicker`) es `line-field` (hover `line-field-hover`). |
| `DailyBars.tsx` | `DailyBars` (tipo `DailyBarsProps`; §3.33 v2.61: barras por día con el último en curso (v2.62: `highlight="first"` destaca la primera), 20 px, sin leyenda; franja de `MetricCard size="kpi"`) |
| `MetricCard.tsx` | `MetricCard`, `metricCardVariants`, `MetricGrid` (mismo contrato §3). **v2.61 (§3.33):** `size="kpi"` es la tarjeta de **todo indicador** (96 px, o 122 con `visual`; rótulo, cifra `text-kpi`, una línea y franja sin leyenda), en la rejilla `MetricGrid` (grupo nombrado; 2 columnas, 4 desde 640 px de contenedor); en un tablero enlaza (`asChild`, con flecha) y en un listado filtra (`onActivate` + `isActive`, con fondo, anillo y visto). En cualquier talla, `asChild` enlaza y pinta la flecha solo si hay dato |
| `ListboxOption.tsx` | `ListboxOption` (tipo `ListboxOptionProps`; exporta también `listboxOptionClassName` y `ListboxActiveBar`, que reutiliza la opción «Reintentar» de la búsqueda; §3.38: enlace `role="option"` con pastilla, título con `SearchHighlight`, `status` (el `Badge` del módulo), detalle, `matchLabel`, `active` y tipo en el nombre accesible) |
| `GlobalSearchModel.ts` | **Modelo de vista de la búsqueda (§3.38).** Tipos `GlobalSearchView` (`status`: `idle`, `short`, `loading`, `ready`, `failed`, `session-expired`; `query`; `groups` en el orden de pantalla; `rateLimit`), `GlobalSearchGroup` (`key`, `kind` `best`/`records`/`goto`, `label`, `total`, `failed`, `stale`, `rows`), `GlobalSearchRow` (`id`, `href` interno, `icon`, `title`, `titleSnippet`, `typeLabel`, `status` = `Badge` del módulo, `detail[]`, `matchLabel`), `GlobalSearchCopy` (`label`, `help`, `emptyHint`: lo único por app) y `GlobalSearchRateLimit`. Helpers puros: `sanitizeGlobalSearchInput` (sin control, tope 80), `isInternalSearchHref`, `visibleRows(group, status)` (tope 5 y 3 en «Ir a», que sin texto —`idle` y `short`— muestra todas las secciones del menú; descarta `href` no internos), `isEmptyResults`, `describeGlobalSearchView` (texto de la región viva), `rateLimitCopy`, `emptyResultsHint`. Los doce estados salen de `status` + `groups` + `rateLimit`; el copy genérico es de `@iwana/ui`. La app arma el modelo (espera de 250 ms, cancelación, descarte de respuestas viejas, orden de la spec §6.1) |
| `GlobalSearch.tsx` | `GlobalSearch` (props `value`/`onValueChange`, `view`, `copy`, `open`/`onOpenChange`, `onSheetOpenChange`, `onFlush`, `onRetry(groupKey o null)`, `onOpenRow(row)`; `ref` = `GlobalSearchHandle { open(): boolean }`) y `useGlobalSearchShortcut(ref)`. Campo `Input md` `max-w-lg` desde `lg` (lupa, `kbd` «Ctrl K»/«⌘ K» `aria-hidden` y oculto con texto, «Borrar búsqueda»), panel anclado (superficie §3.10, barra `h-0.5`, pie de teclas) y, bajo `lg`, botón «Buscar» (`aria-haspopup="dialog"`, `aria-controls`) que abre `ShellSearchSheet`; **una sola superficie de resultados** montada en el panel o en la hoja. Combobox APG: foco en el campo, `aria-activedescendant` solo con opción activa, un `listbox`, `role="group"` con conteo «5 de 12», «Hay N más», opciones `<a role="option">` y «Reintentar» por grupo (`role="option"`), ↓↑ con vuelta y salto de `aria-disabled`, Alt+↓, Enter y Ctrl/⌘+Enter, Esc en dos tiempos (en la hoja lo atiende la capa). Región viva `<p role="status">` por contexto (60 ms; «Buscando» a los 300 ms) y `Alert` sin `role` dentro. `useGlobalSearchShortcut` es el **oyente único de `Ctrl/⌘+K`** que monta el shell: no actúa con un diálogo abierto (`useHasOpenLayer`) y solo hace `preventDefault` si abre algo. La campana no se cierra sola al abrir la búsqueda: el shell cablea `open`/`onOpenChange` de ambas y `onSheetOpenChange` → `ShellHeader raised`. Texto del servidor siempre como texto |
| `ModalLayer.tsx` | `ModalLayer`, `overlayEdgeClassName` (la pila de capas vive en `lib/layer-stack.ts`) |
| `MultiSelect.tsx` | `MultiSelect` |
| `OperationalSidePeek.tsx` | `OperationalSidePeek` (registrado en la pila de capas: Escape y candado de scroll apilados, §3.16) **v2.35 (E1):** la × se llama «Cerrar {título}» y admite `closeLabel?` (igual que `DialogHeader`). **v2.39 (C, aprobada 2026-12-13):** `size` suma `'lg'` (48 rem) a `'default' \| 'wide'`; aditivo, sin `size` no cambia y `wide` queda igual (mide lo mismo que `lg`; la ola 6 retira los nombres de hoy); solo lo usa `NetworkRouterDetailSidePeek` hasta entonces. **v2.39 (D):** `titleRef?: Ref<HTMLHeadingElement>` expone el `h2` del título para `initialFocusRef`; solo con `titleRef` el `h2` lleva `tabIndex={-1}`. |
| `OtpInput.tsx` | `OtpInput` |
| `Popover.tsx` | `Popover`, `PopoverTrigger`, `PopoverContent` |
| `ProgressMeter.tsx` | `ProgressMeter` |
| `ReceiptProgress.tsx` | `ReceiptProgress` (tipo `ReceiptProgressProps`; §3.39: `role="progressbar"` con `aria-valuemin` 0, `aria-valuemax`, `aria-valuenow`, `aria-valuetext` «N de M unidades» y `aria-label` del objeto; pista `h-2.5 w-24` con borde `line-control`, relleno sólido `iwana-primary-700`; `received={null}` dice «Sin recepción», sin barra vacía) |
| `StockLevelBar.tsx` | `StockLevelBar`, `StockLevelBarLegend` (tipo `StockLevelBarProps`; §3.21: nivel de existencia con texto obligatorio —insignia con icono y «Mín. N · Reorden N»— y barra `aria-hidden` con las marcas de mínimo y reorden con halo; el `level` llega de la API y no se recalcula; la barra mide el disponible) |
| `ChartCard.tsx` | `ChartCard` (tipos `ChartCardProps`, `ChartCardSelector`, `ChartCardFigure`; §3.3 y gráficas §2.6: `Card` con `h2` que la nombra, selectores de serie y periodo en píldora, cifra, `Badge` de variación y leyenda y conmutador de `Chart`; `variant="module"` sin cifra, selectores ni región viva; recuadro de alto fijo en carga, vacío y error, `onRetry` obligatorio; sin Recharts: el plot va en `chart.Plot`) |
| `ModuleDashboard.tsx` | `ModuleDashboard` (tipos `ModuleDashboardProps`, `ModuleDashboardPeriod`; §3.33 y §3.37: encabezado con periodo, cuatro `MetricCard` en `role="group"`, `chart` opcional 8 + `queue` 4 (12 sin gráfica), fila secundaria opcional 5 + 7, `gap-4` único (salvo tarjetas `kpi`, que van en `MetricGrid`) y región viva única; no consulta datos) |
| `RadioCardGroup.tsx` | `RadioCardGroup` |
| `SearchHighlight.tsx` | `SearchHighlight`, `SearchSnippetPill`, `parseSearchHighlight` |
| `SectionAccordion.tsx` | `SectionAccordion` |
| `SectionHeader.tsx` | `SectionHeader` |
| `SegmentedControl.tsx` | `SegmentedControl` (tipos `SegmentedControlProps`, `SegmentedControlOption`; §3.9: `radiogroup` con flechas, Inicio y Fin; `size` `sm`\; v2.36, §3.9: `wrap` `stack`\|`scroll`, defecto `stack`; `scroll` deja una fila desplazable bajo `sm`, ítems `shrink-0` y el foco por teclado los trae a la vista) | `md`, `shape` `default`\|`pill`; en formulario se nombra con `aria-labelledby`) |
| `Select.tsx` | `Select` (v2.39, A, §3.2: `size` `sm` \| `md` \| `lg`; `lg` = `h-11` con cualquier puntero, solo donde un CA exige 44; sin `size` no cambia) |
| `ShellSearchSheet.tsx` | `ShellSearchSheet` (Escape por `layer-stack`, capa no modal: con otra capa encima cierra solo la superior) |
| `ShellHeader.tsx` | `ShellHeader` (tipo `ShellHeaderProps`; §3.7: `header` sticky `h-16` con borde, `--z-sticky` o `--z-shell-raised` con `raised`, `gap-2 lg:gap-4`, `px-4 md:px-6`; botón de contraer `max-lg:hidden` (`secondary icon`, `aria-expanded` = menú expandido, `aria-controls="sidebar"`, nombre según estado, tooltip abajo con `kbd` «Ctrl B»/«⌘ B» y `toggleSidebarCollapsed`) y botón de menú `lg:hidden` («Abrir menú de navegación», `menuOpen`/`onMenuOpenChange`); ranuras `search` (ocupa el espacio libre) y `actions` (hijos directos del header), `inert` para un drawer modal de la app) |
| `ShellLayout.tsx` | `ShellLayout`, `ShellNoticeRegion`, `useShellContentInert(active)` (lo llama `SidebarNav` con el cajón abierto: la columna cabecera/franja/avisos/`<main>` queda `inert`, imperativo para soltarlo antes de devolver el foco) (tipo `ShellLayoutProps`; marco del shell, §3.6 «Geometría», §3.4, §3.37, §2.12; **pieza no nombrada en §4.1, pendiente de veredicto de ds-owner**: ranuras `sidebar`, `header`, `stripe`, `notices`, `children`; rejilla `lg:grid-cols-[18rem_1fr]` ↔ `5.5rem` por `data-nav`, una transición de 200 ms; columna cabecera → franja `h-1` `aria-hidden` → host `role="region"` «Avisos del sistema» `aria-live="polite"` siempre en el árbol → `<main id="main" tabIndex={-1} className="isolate">`; sin `overflow` en ningún ancestro: el desplazamiento es el del documento) |
| `ActivityEventRow.tsx` | `ActivityEventRow`, `ActivityEventRowSkeleton`, `isSafeActivityHref` (tipos `ActivityEventRowProps`, `ActivityTone`; §3.26 «`ActivityEventRow`», versión corta; presentacional: el mapa acción → icono, tono y etiqueta lo pasa la app, no vive en `@iwana/ui`). `<li tabIndex={-1}>` en rejilla `2rem_1fr` con pastilla `size-8 rounded-full` `aria-hidden` (pares de `Badge` por `tone`: `primary`, `warning`, `error`, `neutral`; el `icon` de la app a 20 px), resumen «Acción · entidad» (`summary`), `actor` opcional (sin actor se omite, nunca «Desconocido»), `<time dateTime>` con `timeLabel` ya formateado y `Badge neutral` «Datos personales» con `personalData`. Con `href` el resumen es enlace subrayado con `hrefLabel` solo para el lector («, ver suscriptor»); `href` se revalida (solo ruta interna `/…`; descarta `//`, `/\`, esquemas y control) y `linkComponent` admite `next/link`. Sin IP, valores ni agente de usuario. El esqueleto es `<li aria-hidden>` (círculo y dos barras). Falta la variante larga dentro de `LifecycleTimeline` (historial) Compone `LifecycleTimelineItem`; `ActivityTone` es `LifecycleTone`. |
| `ActivityFeed.tsx` | `ActivityFeed` (tipos `ActivityFeedProps`, `ActivityFeedDay`, `ActivityFeedEvent`; §3.26 «Historial de actividad»; cuerpo y pie de la `Card padding="none"` de la pantalla, presentacional: la app pide cada tramo por cursor, arma las filas con `ActivityEventRow` y agrupa por día —la zona y la fecha son de la empresa—, y un día que continúa en el tramo siguiente es el mismo grupo). `days` (`key` `AAAA-MM-DD`, `relativeLabel` «Hoy»/«Ayer», `dateLabel`, `events`), `status` `loading`\|`ready`\|`error`, `onRetry`, `hasMore`, `loadingMore`, `loadMoreFailed`, `onLoadMore`, `linkComponent`. Un `h2` con `<time>` y un `<ol>` con nombre por día, conector de 2 px entre pastillas; pie «Mostrando N eventos.» (nunca «de N» ni «página N de M») con «No hay eventos anteriores.» al final; «Ver más» `secondary md` con `loading` (`aria-busy` y `aria-disabled`, sigue en el orden de Tab); región viva `<p role="status">` («Cargando historial…», «N eventos más.»), foco al primer evento nuevo (su enlace, o la fila), fallo de «Ver más» en una región `role="alert"` siempre presente que conserva lo cargado y devuelve el foco a «Ver más»; vacío «Aún no hay actividad», error «No pudimos cargar el historial» con «Reintentar». Sin filtros, sin permiso y sin la variante corta (Inicio y campana usan `ActivityEventRow`) Cada día es una `LifecycleTimeline`: el conector de 2 px es suyo (ya no hay constante local `before:*`). |
| `LifecycleTimeline.tsx` | `LifecycleTimeline`, `LifecycleTimelineItem`, `lifecycleRowClassName` (tipos `LifecycleTimelineProps`, `LifecycleTimelineItemProps`, `LifecycleTone`; §3.21, v2.35 E4e: `<ol>` con `aria-label` y **una sola** receta del conector de 2 px (el último evento no lo lleva); cada `LifecycleTimelineItem` es una pastilla de 32 px con el icono de quien la usa, `tone?` (`primary`\|`warning`\|`error`\|`neutral`, el par de `Badge`; sin `tone`, reposo `iwana-primary-100`) y `current` (relleno `iwana-primary`); `limit?` pliega a los primeros N con «Ver todo (M eventos)» / «Ver solo los últimos N» (`aria-expanded`, `aria-controls`). No sustituye a `Timeline` (§4.4, congelada); `ActivityFeed` y la ficha del serial (ola 5) la componen |
| `ActivityBell.tsx` | `ActivityBell` (tipos `ActivityBellProps`, `ActivityBellEvent`, `ActivityBellStatus`; §3.26 «Campana» y §3.38). `Button secondary icon` con un solo nombre que lleva el estado («Actividad reciente, 5 eventos recientes» / «1 evento reciente» / «…, cargando» / «…, sin eventos» / «…, no se pudo cargar»), `aria-haspopup="dialog"`, `aria-expanded`, `aria-controls`; sin punto, número ni «sin leer». Popover `role="dialog"` `aria-label="Actividad reciente"` portalado en `body`, `fixed z-(--z-popover) w-96 max-w-[calc(100vw-1rem)] p-0`, bajo el botón a 8 px, al borde derecho y con alto máximo según la ventana (recoloca al desplazar y redimensionar); cabecera `h2` + `<p role="status">` + «×»; cuerpo `<ul aria-label="Últimos eventos">` de 5 filas como máximo (`events: ActivityBellEvent[]` = `ActivityEventRowProps` + `id`); pie «Ver todo» (`Button asChild secondary md w-full`, `viewAllHref`, `viewAllDestination` solo para el lector). Foco al popover al abrir, atrapado (Tab/Shift+Tab), sin `aria-modal`; Escape y «×» devuelven el foco, clic fuera, «Ver todo» y los enlaces de las filas no. Se registra en `useLayerStack` con `{ modal: false }` (Escape solo cierra la capa superior; el foco de retorno es de la campana). `status` `loading` (3 esqueletos, cuerpo `aria-busy`), `ready` (vacío con `emptyDescription` por app) y `error` (`Alert` con `onRetry`). `open`/`onOpenChange` opcionales: el shell la cierra al abrir la búsqueda. Permiso y datos por props: sin permiso la app no la monta |
| `SidebarNav.tsx` | `SidebarNav`, `SidebarGroup`, `SidebarItem`, `SidebarItemSkeleton`, `SidebarSubmenu`, `setSidebarCollapsed`, `toggleSidebarCollapsed`, `useSidebarCollapsed`, `getSidebarShortcutKeys`, `SIDEBAR_COLLAPSED_STORAGE_KEY`, `SIDEBAR_NAV_BOOTSTRAP_SCRIPT` (tipos `SidebarNavProps`, `SidebarGroupProps`, `SidebarItemProps`, `SidebarItemCounter`, `SidebarSubmenuProps`, `SidebarSubmenuItem`, `SidebarIcon`; §3.6 y §3.37; presentacional, la app pone rutas, permisos, contadores y plegado guardado). `SidebarNav`: `aside#sidebar` con cabecera (`logo`, `brandName`, ranura `badge` para «Plataforma»), `footer`, `linkComponent`, cajón bajo `lg` (`open`/`onOpenChange`, `inert` cerrado; abierto es `role="dialog"` `aria-modal`, con Tab atrapado por `lib/focus-trap.ts`, el resto del `ShellLayout` `inert`, velo `--color-veil`, registrado en `useLayerStack`, foco al botón de cerrar y de vuelta al botón de menú) y el oyente único de `Ctrl/⌘+B` (con el foco en un submenú, tras alternar el foco queda en su padre). El estado contraído es `data-nav` en `<html>` (fuente única, clave `iwana-portal-sidebar-collapsed`): el CSS lo lee con `lg:in-data-[nav=collapsed]:`; el layout inserta `SIDEBAR_NAV_BOOTSTRAP_SCRIPT` en el `<head>` y el botón de contraer llama `toggleSidebarCollapsed`. `SidebarItem`: `href`, `label`, `icon`, `current`, `disabled`, `counter` (`error`\|`warning`, «99+» desde 100, el conteo con su significado entra al nombre). `SidebarGroup`: `id`, `label` opcional, `open`/`defaultOpen`/`onOpenChange`, `pending`. `SidebarSubmenu`: `items` ya filtrados por permisos (sin ninguno es un `SidebarItem`), lista guía expandido, flyout contraído (divulgación, padre `button`, teclado y tolerancia de cruce) |
| `StackedBar.tsx` | `StackedBar` (tipos `StackedBarSegment`, `StackedBarSeries`, `StackedBarProps`; mismo contrato §5.4–§5.5). Cada tramo lleva `tone` (con `emphasis` opcional; estados) **o** `series: 'chart-1'\|'chart-1-alt'\|'chart-3'\|'chart-4'\|'chart-4-strong'` (categorías ordenadas: antigüedad y prioridad, §3.33 «Regla de color de las franjas»), excluyentes por tipo; `chart-2` es solo del avance y `chart-1` no va contiguo a `chart-4` (1,45:1 en oscuro). **v2.61:** `size="kpi"` es la franja de `MetricCard size="kpi"` (6 px, sin leyenda, nombre con todos los tramos, pista solo con total 0); exporta `stackedBarSeriesClassName`. **v2.35 (E6):** `legend?: boolean` (defecto `false`) pinta bajo la franja una muestra por tramo con su nombre y su valor (`formatValue`) en `font-mono tabular-nums`; el nombre accesible de la franja sigue resumiendo los tramos. **Prop aditiva (2026-12-12):** `spacer?: boolean` (defecto `false`) en `StackedBarSegment`: con valor 0 se pinta como espaciador de 4 px (más el separador), `aria-hidden`, color `line-control`, fuera del nombre accesible y de la suma; la leyenda conserva su fila. La pantalla lo activa según la guarda de contigüidad de §3.36; sin la prop, un tramo en 0 se omite. `DashboardStackLegend` se retira |
| `PulseStrip.tsx` | `PulseStrip` (tipos `PulseCellData`, `PulseDeltaTone`, `PulseStripProps`; contrato de consolidación v1.3 §7bis.2; `linkComponent` lo pasa la app) |
| `AttentionQueue.tsx` | `AttentionQueue` (tipos `AttentionRow`, `AttentionSeverity`, `AttentionQueueProps`; mismo contrato §7bis.3; **v2.46:** `AttentionRow.href` opcional, sin él la fila informa y no pinta botón, §3.33) |
| `Switch.tsx` | `Switch` (tipo `SwitchProps`; §3.18: `button role="switch"`, `checked`, `onCheckedChange`, `busy` (clic ignorado), `readOnly`; el nombre lo pone la fila) |
| `Textarea.tsx` | `Textarea` (tipo `TextareaProps`; contrato `docs/specs/2026-12-04-ui-textarea-contrato.md`: `label`, `helperText`, `error`, `requiredIndicator`, `showCount` con `maxLength`; `rows` 3 por defecto; acepta `ref`) |
| `Table.tsx` | `Table`, `TableHeader`, `TableBody`, `TableFooter`, `TableRow`, `TableHead`, `TableSortableHead`, `TableCell`, `TableGroupRow`, `TableSkeletonRows` (tipos `TableProps`, `TableRowProps`, `TableHeadProps`, `TableSortableHeadProps`, `TableCellProps`, `TableGroupRowProps`, `TableSkeletonRowsProps`, `TableDensity`, `TableFixedColumn`, `TableSort`, `TableSortDirection`, `TableResource`; §3.12 y §3.34). `Table` exige `caption` (sr-only) y es solo el scroller y la tabla: el contenedor es una `Card padding="none"` de la pantalla y el pie es hermano. `density` `comfy`\|`compact`, `fixedColumn` `wide`\|`narrow` (columna fija con sombra `data-scrolled` y `scroll-pl`), `wide` (`min-w-256`), `busy`/`busyLabel` (cuerpo `aria-busy`, status), `fixedHead` exige `regionLabelledBy` (región con nombre y enfocable). `TableSortableHead`: `aria-sort`, nombre con la acción siguiente, ciclo asc → desc → `null`, sin botón bajo `sm`. **v2.39 (A, A-07):** `size?: 'md' \| 'lg'` (`lg` = botón `h-11 min-w-11` con cualquier puntero y la fila de cabecera crece; sin `size` no cambia), solo donde la spec exige el botón de orden de 44×44 con ratón (CA-ORD-08); todas las columnas ordenables de una tabla llevan el mismo. `TableRow`: `selected`, `inactive`, `onActivate` (fila clicable sin `role` ni `tabindex`; es el grupo `group/row` del `link` de la fila seleccionada, v2.38 d.1). `TableCell`: `rowHeader`, `fixed`, `numeric` (en `TableFooter` toma fondo y borde de totales), **v2.38 (d.2)** `mono?` (`font-mono tabular-nums` para un código, SKU o identificador que no es un monto; sustituye a `className="font-mono"`) **v2.53 (NO ADITIVO, §3.12):** `TableHead` en mayúsculas, 12 px, 500, `tracking-wide`. |
| `TableRowActions.tsx` | `TableRowActions` (tipo `TableRowActionsProps`; §3.12: `action` visible + «⋯» `ghost icon-sm` con `moreLabel` y el menú de `DropdownMenu`; foco al primer ítem al abrir y de vuelta al «⋯» tras elegir; `busy?` aditiva: el «⋯» gira y lleva `aria-busy` sin deshabilitarse) |
| `TablePager.tsx` | `TablePager`, `TablePageSizeSelect` (tipos `TablePagerProps`, `TablePagerLabels`, `TablePageSizeSelectProps`; §3.12 «Paginación», ADR-065: conteo `aria-live`, ventana 1 … 4 5 6 … 12, «Página X de Y» bajo `sm`, foco estable; `TablePageSizeSelect` es `Select` `sm` con tamaños 10, 20 y 50) |
| `TableResultsStrip.tsx` | `TableResultsStrip` (tipos `TableResultsStripProps`, `TableActiveFilter`, `TableLoadMoreCount`; §3.15 «Franja»: `FilterChip removable` por filtro, «Limpiar filtros», orden vigente y su anuncio; `loadMoreCount` conserva el conteo en «Cargar más», ADR-064 §3; el foco tras quitar o limpiar lo gobiernan `focusAfterLastRemove` y `focusAfterClear`) |
| `ListToolbar.tsx` | `ListToolbar` (tipos `ListToolbarProps`, `ListToolbarSearch`, `ListToolbarStatusFilter`, `ListToolbarStatusOption`, `ListToolbarMoreFilters`, `ListToolbarSort`, `ListToolbarSortOption`; §3.15: buscador con debounce de 200 ms, «Más filtros» con conteo, orden (menú `menuitemradio` desde `md`, `Select` bajo `md`), chips de estado con exactamente uno pulsado (**v2.38, d.4:** `statusFilter.multiple: true` los vuelve interruptores `aria-pressed` independientes, `value: readonly string[]` y `onValueChange(string[])`; los tipos son `ListToolbarStatusFilterSingle`\|`ListToolbarStatusFilterMultiple`), densidad en píldora; `busy` no deshabilita buscador ni chips) **v2.35 (E7):** `ListToolbarSearch.maxLength?: number` se pasa a `Input` para que el tope sea visible. **v2.39 (E, aclaración):** el conteo va en el pie del `TablePager` en tabla numerada y en la franja (`TableResultsStrip loadMoreCount`) en modo «Cargar más»; un solo conteo visible por tabla. **v2.46:** `toggleFilters` añade un segundo eje de chips independientes junto al estado de valor único, sin conteo; la primera fila solo se pinta si hay búsqueda, «Más filtros», orden o densidad. **v2.39 (G, aditivo):** `size?: 'md' | 'lg'`(defecto`md`); con `lg`propaga`size="lg"` al buscador (`Input`) y a los `FilterChip`de estado y`removable`; «Más filtros», orden, densidad y «Limpiar filtros» no cambian; solo donde un CA exige 44 px (directorio de web, ux-spec §7:204). |
| `BulkActionBar.tsx` | `BulkActionBar` (tipo `BulkActionBarProps`; §3.15: `toolbar` sticky bajo el header, opaco, con `status` propio fuera de la barra; `resource.feminine` concuerda el participio) |
| `DataList.tsx` | `DataList`, `DataListItem` (tipos `DataListProps`, `DataListSelectAll`, `DataListItemProps`, `DataListField`; §3.15 «DataList»: tarjeta móvil `md:hidden`, casilla maestra, 4 tarjetas skeleton en carga) |
| `Tooltip.tsx` | `Tooltip`, `TooltipProvider` (tipo `TooltipProps`; §3.6: invertido `rounded-xl`, `shadow-iwana-overlay`, oscuro `iwana-neutral-50`; `label` texto, `shortcut` (atajo en un `kbd`), `side`, `align`, `sideOffset` (en el menú contraído se mide hasta el borde de la barra), `open`/`onOpenChange`; el proveedor fija los retardos) |
| `Tabs.tsx` | `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`, `TabsNav`, `TabsNavLink`, `tabsTriggerVariants` (`TabsNav`/`TabsNavLink`, §3.8: secciones por ruta, `nav` con `aria-label` obligatorio y enlaces con `active` → `aria-current="page"`, sin `role=tablist`; receta subrayada y aviso de desborde de `Tabs variant="underline"`; `asChild` para `next/link`; v2.36, §3.8: `Tabs variant="underline"` y `TabsNav` reservan el ancho del semibold con una copia `aria-hidden`, invisible y de alto 0 en la misma celda, por lo que `textContent` del trigger duplica el texto y el nombre accesible no; **v2.39, A, §3.8:** `Tabs size?: 'md' \| 'lg'` en la raíz, los `TabsTrigger` lo heredan por contexto (una lista no mezcla alturas); `lg` = trigger `h-11` con cualquier puntero en `underline` y en `pill`, solo donde un CA exige 44; sin `size` no cambia; con `lg` nadie escribe `className="min-h-11"` en un trigger) |
| `Tone.ts` | `toneSurfaceVariants`, `toneTextVariants`, `toneIconClassName`, `toneFillVariants` (con `emphasis`, v1.1 §5.5), `toneMutedTextVariants` (v1.1 §2.1), tipos `Tone` y `FillEmphasis` (mismo contrato §2) |
| `ThemeProvider.tsx` | `ThemeProvider`, `useTheme` |
| `ThemeToggle.tsx` | `ThemeToggle` |
| `auth/AuthPremiumShell.tsx` | `AuthPremiumShell` |
| `auth/AuthBrandHeader.tsx` | `AuthBrandHeader` |
| `auth/auth-form-styles.ts` | 16 constantes `AUTH_FORM_*_CLASS` (clases del formulario de autenticación) |

Los tipos (`*Props`, `AvatarSize`, `AvatarVariant`, `FormStatusState`, `ModalLayerAlign`, `MultiSelectOption`, `RadioCardOption`, `RadioCardOptionBase`, `SearchHighlightSegment`, `SelectOption`, `SectionAccordionItemProps`, etc.) salen del mismo archivo que su componente.

### Utilidades, hooks y providers (fuera de `components/`)

| Origen | Exportaciones públicas |
| --- | --- |
| `lib/utils.ts` | `cn` |
| `lib/aria.ts` | `mergeAriaDescribedBy` (interno; lo usan `Input` y `Textarea`, no sale del barrel) |
| `lib/touched-fields.ts` | `useMarkTouched()` (exportado desde `@iwana/ui`, v2.36; §3.16 req. 5: lo llama todo control que cambia un valor sin despachar `input`/`change` dentro de una capa, y es no-op fuera de ella; el control propio de la app debe vivir **dentro** del `Dialog`/`OperationalSidePeek`, no en el componente que lo renderiza); `useTouchedFields(open)` (interno, no sale del barrel; la marca de «campo tocado» que comparten `Dialog` y `OperationalSidePeek`; con campos tocados el velo queda inerte y Esc y × siguen cerrando) |
| `focus.ts` | `interactiveFocusClassName`, `headerIconControlClassName` |
| `skeleton.tsx` | `SkeletonBlock` |
| `lib/layer-stack.ts` | `useLayerStack(open, onEscape?, returnFocusFallbackRef?, options?)` (registro único de capas: Escape solo en la superior, candado de scroll contado con `scrollbar-gutter: stable`, foco de vuelta al control pulsado, luego al dueño del menú y al respaldo de la pantalla; nunca a `body`; `options.modal: false` registra una capa no modal —el flyout del menú contraído— sin candado, sin foco de retorno y sin contar en `useHasOpenLayer`), `useHasOpenLayer`, tipos `LayerHandle` y `LayerOptions` |
| `hooks/use-deferred-initial-focus.ts` | `useDeferredInitialFocus` (más los tipos `DeferredFocusCleanup`, `DeferredFocusEligibility`, `DeferredFocusScheduler`) |
| `theme-bootstrap.ts` | `THEME_STORAGE_KEY`, `THEME_BOOTSTRAP_SCRIPT`, `resolveThemeFromStorage`, `applyHtmlThemeClass`, tipo `ThemeName` |

### Lo que NO existe hoy

No importar nada de esta lista desde `@iwana/ui`: `PageHeader` (existe `SectionHeader`), `Stack`, `Inline`, `Container`, `Section`, `Text`, `Heading`, `Label`, `Modal` (existen `Dialog` y `ModalLayer`). Las primitives del portal (`PortalPanel`, `PortalAlert`, `PortalEmptyState`, `PortalSkeletonBlock`) viven en `apps/portal/src/components/shared/portal-ui.tsx`, no en `@iwana/ui`. Sus contratos de densidad (dueño `ds-owner`) viven en `docs/specs/2026-11-10-mod05-ficha-suscriptor-estilo-uisp-ux.md` §8:

- v1.0 (2026-11-10, §8.1–8.5) — `PortalPanel density="dense"` y `PortalFieldRow`/`PortalFieldList` (aditivo, D1 MOD05). Desde la ola 1 existen como `FieldRow`/`FieldList` y `Timeline` en `@iwana/ui`; `portal-ui.tsx` conserva los suyos hasta migrar (§4.4).
- v1.1 (2026-11-16, §8.6) — `PortalFieldList columns`, `PortalFieldRow emptyLabel` y ancho del panel con riel (aditivo, MOD10).

Una primitive nueva se añade a `packages/ui/src/index.ts` (la implementa fe-platform) y se refleja aquí en el mismo cambio.

### Cómo verificar este inventario

Resolver las exportaciones del módulo `packages/ui/src/index.ts` con el compilador de TypeScript (`checker.getExportsOfModule`) y compararlas con las tablas anteriores. Además, cada archivo de `components/*.tsx` (salvo `*.spec.tsx`) y de `components/auth/` debe estar exportado por `index.ts`. Un componente listado que no exista, o una exportación pública ausente de las tablas, invalida este inventario.

### Base del sistema de diseño

- **shadcn/ui + Radix Primitives** — ADR-023: base de composición de componentes
- **CVA (class-variance-authority)** — variantes de componentes (`buttonVariants`, `badgeVariants`, `alertVariants`, `tabsTriggerVariants`, `dropdownMenuItemVariants`)
- **Tailwind 4 CSS-first** — tokens en `@theme {}` de `globals.css`, sin `tailwind.config.js`

# Core Components

## Proposito

Este skill gobierna el uso del sistema de componentes del frontend web de iWana neXt. Su objetivo es reducir UI ad hoc, centralizar tokens y mantener consistencia visual, semantica y accesible.

## Reglas base

1. Preferir componentes del sistema antes que HTML o wrappers nuevos.
2. Usar tokens semanticos para color, spacing, radius, shadow y typography.
3. Mantener semantica HTML y accesibilidad desde la primitive.
4. No introducir patrones de React Native ni APIs mobile.
5. Toda nueva primitive debe justificar por que no puede componerse con las existentes.

## Tokens

`core-components` es la **dueña única de los tokens** del frontend. Ninguna otra skill los define ni los copia: `tailwind-patterns` e `iwana-identity-ui-review` los citan por nombre y remiten aquí. Esta skill tampoco transcribe valores: los valores viven solo en la fuente. Un token nuevo o cambiado se propone al Design System Owner (ds-owner) con justificación, impacto y plan de migración; nunca valores paralelos.

| Qué | Dónde vive (fuente) |
| --- | --- |
| Tokens vivos (Tailwind 4 CSS-first) | `packages/ui/src/styles/globals.css`, bloque `@theme { … }` |
| Escalas de marca: primario `--color-iwana-primary-*`, secundario `--color-iwana-secondary-*`, neutral `--color-iwana-neutral-*` | bloque `@theme` |
| Superficie y semánticos (`--color-iwana-background`, `-foreground`, `-success`, `-warning`, `-error`); escalas `--color-success-*`, `--color-error-*` y `--color-warning-*` (U-5, G0-4 2026-11-21) | bloque `@theme` |
| Radios (`--radius-sm` a `--radius-full`) | bloque `@theme` |
| Superficies y bordes oscuros (`--color-dark-surface*`, `--color-dark-border*`) | bloque `@theme` |
| Borde de campo (`--color-line-field`, `--color-line-field-hover`, v2.53; bajo 3:1 en claro, riesgo aceptado por el dueño) | bloque `@theme` y regla `.dark { … }` |
| Sombras (`--shadow-iwana*`) | bloque `@theme` |
| Capas de apilamiento (`--z-sticky` a `--z-toast`, ADR-075 Adenda A) | bloque `@theme` |
| Series de gráficas (`--chart-1..4`, alias de la escala de marca; contrato `2026-11-17-portal-graficas-ds-contrato.md` §1) | al final del bloque `@theme` (claro) y en la regla `.dark { … }` (oscuro), junto a `--color-veil` |
| Velo modal (`--color-veil`) | bloque `@theme` (claro) y regla `.dark { … }` (oscuro) |
| Tipografía (`--font-sans`, `--font-display`, `--font-mono`) | bloque `@theme inline { … }`; fuentes en `packages/ui/src/styles/fonts/` |
| Variante `dark` (clase `.dark` en `<html>`) | directiva `@variant dark (…)`, al final de `globals.css`; arranque en `packages/ui/src/theme-bootstrap.ts` |
| Utilidades de marca (`.iwana-glass`, `.iwana-gradient`, `.portal-eyebrow`…) | bloque `@layer components { … }` |

Las ubicaciones se dan por bloque, selector o nombre de token, nunca por número de línea: `globals.css` cambia y las líneas se corren.

Reglas:

- No hay tokens en TypeScript: `packages/ui/src/tokens/` se retiró el 2026-11-08 (spec `2026-11-08-ui-tokens-fuente-unica-spec.md`, D1). Un valor de token se lee de `globals.css`; si alguien necesita un espejo TS, es un contrato nuevo de esta skill, generado desde `globals.css`, nunca una copia a mano.
- El hex de marca no aparece en código de pantalla ni en otras skills: se cita el token por nombre. Única excepción: la tabla hex → token de `iwana-identity-ui-review/references/tokens.md`, copia derivada de `globals.css` que usa `scripts/audit-ui.mjs` para detectar hex sin tokenizar; si diverge, manda `globals.css`.
- La regla de contraste del lima sobre fondo claro está en el comentario de accesibilidad que precede al bloque `@theme` de `globals.css` y en `iwana-identity-ui-review/references/tokens.md`.
- Las categorías abstractas (`space-*`, `fg-*`, `bg-surface`, `accent-primary`) que citaba la versión anterior no existen como tokens; usar los nombres reales de la tabla.

## Primitives objetivo (roadmap; NO exportadas hoy)

Solo las del inventario real existen. La lista siguiente es intencion de diseno; antes de usar cualquiera, comprobar que esta en `packages/ui/src/index.ts`.

### Layout

- `Stack`
- `Inline`
- `Container`
- `Section`

### Typography

- `Text`
- `Heading`
- `Label`

`Button`, `Checkbox`, `Input`, `Select`, `FormField`, `Card`, `Badge`, `Alert` y `EmptyState` salieron de esta lista porque ya se exportan: estan en el inventario. El esqueleto de carga existe como `SkeletonBlock`, no como `Skeleton`.

## Patrones recomendados

Los ejemplos usan la API real de `@iwana/ui`. Si un ejemplo y el componente discrepan, manda el componente (`packages/ui/src/components/`).

### Encabezado de seccion en una tarjeta

`SectionHeader` exige `icon` (un icono de `lucide-react`), `title` y `headingLevel` (2 o 3, sin valor por defecto: el orden de encabezados es una decision de accesibilidad).

```tsx
import { Card, CardContent, SectionHeader } from '@iwana/ui';
import { FileText } from 'lucide-react';

export function CustomerSummary() {
  return (
    <Card>
      <CardContent>
        <SectionHeader
          icon={FileText}
          headingLevel={2}
          title="Resumen del cliente"
          description="Informacion consolidada del contrato activo."
        />
      </CardContent>
    </Card>
  );
}
```

### Accion primaria

`variant`: `primary` (por defecto), `lime`, `secondary`, `outline`, `ghost`, `destructive`, `softDestructive`, `link`. `size`: `sm`, `md` (defecto), `icon`, `icon-sm`, `icon-lg` (44×44 con cualquier puntero), `lg` (`h-11`, solo donde un CA exige 44; §3.1). Todo botón con rótulo es píldora y pesa 600 (v2.53). `loading` deshabilita el boton y marca `aria-busy`.

```tsx
<Button variant="primary" loading={isSaving}>
  Guardar cambios
</Button>
```

### Campo de formulario

`Input` trae su propia etiqueta: `label`, `helperText` y `error` son props suyas, y es el patron habitual en las apps. Con `react-hook-form`, `error` es el mensaje, no el objeto de error.

```tsx
<Input
  label="Correo"
  type="email"
  autoComplete="email"
  helperText="Usa el correo corporativo"
  error={errors.email?.message}
  {...register('email')}
/>
```

`FormField` envuelve un control que no es `Input` ni `Textarea` (un `input` de archivo): recibe `label`, `hint` y `error` como texto y un unico hijo, al que inyecta `id`, `aria-describedby` y `aria-invalid`. Su `error` no admite `undefined` (el repo compila con `exactOptionalPropertyTypes`): se pasa solo cuando existe.

```tsx
<FormField label="Archivo de instalacion" {...(fileError ? { error: fileError } : {})}>
  <input type="file" {...register('installationFile')} />
</FormField>
```

### Estado vacio

`EmptyState` recibe `message` y, opcional, `action`. No tiene `title`, `description` ni icono.

```tsx
<EmptyState
  message="No hay contratos. Crea el primer contrato para este suscriptor."
  action={<Button>Crear contrato</Button>}
/>
```

## Anti-patrones

```tsx
// MAL - hardcode visual
<div style={{ padding: 16, color: '#202020' }} />

// BIEN - primitive compartida y clases de token
<Card className="p-4 text-iwana-foreground" />

// MAL - primitive mobile ajena al stack
import { View, Text } from 'react-native';

// MAL - ruta de import que no existe
import { Card } from '@/components/ui';

// BIEN - primitives del sistema web
import { Card, CardContent } from '@iwana/ui';
```

## Criterios de calidad para nuevas primitives

- API pequena y consistente
- nombre semantico, no visualista
- soporte de estados disabled, loading o error cuando aplique
- focus visible y navegacion por teclado
- composicion simple antes que configuracion excesiva
- pruebas basicas de render, accesibilidad y variantes

## Integracion con otras skills

- `frontend-dev-guidelines` para arquitectura de pantalla y composicion
- `tailwind-patterns` para clases utilitarias y variantes (cita los tokens; no los define)
- `testing-patterns` para pruebas de variantes y estados
- `wcag-audit-patterns` para accesibilidad y semantica
