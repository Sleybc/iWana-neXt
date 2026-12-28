# Recetas canónicas por patrón

Qué usar (y qué nunca) al construir cada patrón de pantalla. La receta visual (radios, sombras, foco, alturas, contraste) la fija el [contrato DS del lenguaje visual único](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) («contrato» en esta página); donde esta página lo contradiga, manda el contrato. Las piezas salen de `@iwana/ui` (inventario en `core-components`) y, las propias de una app, de `apps/portal/src/components/shared/` o `apps/web/src/components/shared/`. **Antes de estilar a mano, verifica que el patrón no exista ya**: reimplementar una primitive es hallazgo P2.

## Índice

1. [KPI / metric cards](#1-kpi--metric-cards) · 2. [Tabla operativa](#2-tabla-operativa) · 3. [Panel / card de contenido](#3-panel--card-de-contenido) · 4. [Pestañas y secciones](#4-pestañas-y-secciones) · 5. [Empty states](#5-empty-states) · 6. [Loading](#6-loading) · 7. [Alertas y feedback](#7-alertas-y-feedback) · 8. [Formularios](#8-formularios) · 9. [Side peek / diálogo](#9-side-peek--diálogo) · 10. [Shell](#10-shell-sidebarheader) · 11. [Cabeceras y eyebrows](#11-cabeceras-y-eyebrows) · 12. [Auth](#12-auth) · 13. [Timeline de actividad](#13-timeline-de-actividad) · 14. [Chip de salud de módulo](#14-chip-de-salud-de-módulo) · 15. [Agenda y calendario](#15-agenda-y-calendario) · 16. [Orden en campo (celular)](#16-orden-en-campo-celular) · 17. [Inventario](#17-inventario) · 18. [Casos e historia](#18-casos-e-historia)

## 1. KPI / metric cards

- **Usa:** `MetricCard size="kpi"` dentro de `MetricGrid` (`columns` 3 o 4) para todo indicador: `label`, `value`, `description` (una línea) y, si hay dato real, `visual` (`StackedBar size="kpi"` o `DailyBars`). En un tablero enlaza (`asChild`); en un listado filtra (`onActivate` + `isActive`). `state="error"` con `onRetry`; `value={null}` se lee «Sin dato».
- **Excepción:** el Inicio usa `PulseStrip` (`cells`, `ariaLabel`, `labels`); su minigráfica es `PortalSparkline` (`apps/portal`).
- **Receta:** contrato §3.5, §3.5bis y §3.33. Límite de 5 a 9 métricas núcleo por vista.
- **Nunca:** una tarjeta de cifra propia; `delta` en `size="kpi"`; una cifra `0` cuando la fuente falló; tono en el fondo de la tarjeta; lima en alertas; una serie o un porcentaje inventados.

## 2. Tabla operativa

- **Anatomía:** `ListToolbar` → `TableResultsStrip` → `Table` dentro de `Card padding="none"` → pie como hermano del scroller. Bajo `md`, los listados de entidad pasan a `DataList` + `DataListItem`.
- **`ListToolbar`:** `search`, `statusFilter`, `toggleFilters`, `filters`, `moreFilters`, `sort`, `density`, `busy`.
- **`Table`:** `caption` obligatorio, `density` `comfy`\|`compact`, `fixedColumn` `wide`\|`narrow`, `busy`. Filas `TableRow` (`selected`, `inactive`, `onActivate` con enlace real en la primera celda), celdas `TableCell` (`rowHeader`, `numeric`, `mono`), carga `TableSkeletonRows`, acciones `TableRowActions` (una visible y «⋯»), masivas `BulkActionBar`.
- **Pie (ADR-065):** el modo lo declara el servidor en `meta.capabilities.randomAccess`. `true` → `TablePager` con `TablePageSizeSelect` (10, 20, 50) en `pageSizeControl`; con una sola página solo muestra el conteo. `false` → `Button` «Cargar más» solo si hay más, y el conteo va en `TableResultsStrip loadMoreCount`. **Nunca los dos (P1)** ni dos conteos visibles.
- **Orden:** solo las columnas de `meta.capabilities.sortableFields` usan `TableSortableHead` (`field`, `activeSort`, `onSortChange`); las demás, `TableHead`. Bajo `sm` el orden va en la barra.
- **Estado en la URL:** `page`, `pageSize`, orden, filtros y búsqueda (`push` al cambiar de página, `replace` en filtros; cambiar filtro, orden o tamaño vuelve a la página 1).
- **Estado de fila:** `Badge` con texto, nunca el enum crudo.
- **Receta:** contrato §3.12 y §3.15; paginación en `docs/specs/2026-07-24-paginacion-numerada-ds-contrato.md` y `docs/specs/2026-07-24-paginacion-numerada-ux.md`.
- **Nunca:** `<table>` a mano; tabla sin vacío; spinner como carga; acciones solo en hover; listado operativo sin cota de página; ornamento de fin («Fin de resultados»); lima en el pager o en el orden. Excepciones (preview de 10 filas o menos, matrices fijas, pickers) se documentan en el módulo.

## 3. Panel / card de contenido

- **Usa:** `Panel` (`title`, `description`, `actions`, `footer`, `headingLevel` 2 o 3) cuando la card lleva título; `Card` cuando no (`variant`, `density`, `padding`, `busy`). Una card por bloque operativo, sobre el canvas `bg-iwana-surface-soft`; el pozo interior es `Card variant="soft"`.
- **Receta:** contrato §3.3.
- **Nunca:** un `Card` que envuelva las pestañas y todo el contenido de la página; cards anidadas con sombra; glass en contenido; `iwana-secondary-50` como fondo de panel.

## 4. Pestañas y secciones

| Caso | Pieza |
| --- | --- |
| Secciones de un módulo, agrupadas | `ModuleSubnav` (`groups`, `value`, `onValueChange`, `ariaLabel`), contrato §3.41.9 |
| Secciones por ruta | `TabsNav` + `TabsNavLink` (`aria-label`, `active`, `asChild`), contrato §3.8 |
| Paneles de una ficha | `Tabs variant="underline"` con `TabsList`, `TabsTrigger`, `TabsContent`, contrato §3.8 |
| Alternar vista o elegir una opción breve | `SegmentedControl`, contrato §3.9 |

- Las pestañas que solo filtran un listado van dentro de su card, como primera fila (contrato §3.8).
- **Nunca:** un `tablist` a mano; volver a una pestaña perdiendo los filtros.

## 5. Empty states

- **Usa:** `EmptyState` con `variant` obligatorio (`block` dentro de una `Card`; `embedded` en el cuerpo de un listado), `message`, `title`, `icon`, `action` y `size="compact"`. Error de bloque: `ErrorState` (`message`, `onRetry`, `retryLabel`); página: `StatusPage`.
- **Distinguir:** *primera vez* (explicación y acción primaria; admite decoración ligera) de *sin resultados de filtro* (mensaje corto y «Limpiar filtros»). Un vacío sin salida es P1.
- **Receta:** contrato §3.17 y §3.15.

## 6. Loading

- **Usa:** `SkeletonBlock` con la forma del contenido, `TableSkeletonRows`, o la carga propia de la pieza (`DataList loading`, `MetricCard state="loading"`, `DescriptionList loading`, `EntityHeader loading`).
- Acción puntual: `Button loading` (`aria-busy` y `aria-disabled`, conserva el foco).
- **Nunca:** spinner bloqueante como carga primaria de página o tabla (P3); atenuar con opacidad.

## 7. Alertas y feedback

- **Usa:** `Alert` (`variant`, `placement`, `density`, `live`, `action`, `onClose`; `AlertTitle`, `AlertDescription`); su semántica ARIA ya está resuelta. Confirmación: `ConfirmDialog`. Toast: `useToast` (la `ToastRegion` la monta el shell), solo con «Deshacer» o cuando la pantalla cambia; si el resultado queda a la vista, aviso en el sitio; **el error nunca es toast**.
- **Receta:** contrato §3.4.
- **Nunca:** el lima como severidad; `sky`, `amber`, `emerald` o `red` crudos; `err.message` en pantalla.

## 8. Formularios

| Necesidad | Pieza de `@iwana/ui` |
| --- | --- |
| Texto | `Input` (`label`, `helperText`, `error`), `Textarea` (`showCount`) |
| Control que no trae etiqueta | `FormField` (`label`, `hint`, `error`, `labelAdornment` con `InfoHint`) |
| Elegir | `Select`, `MultiSelect`, `Combobox`, `ComboboxMulti`, `RadioGroup`, `Radio`, `RadioCardGroup`, `SegmentedControl` |
| Sí o no | `Checkbox`, `CheckboxGroup`, `CheckboxCard`, `Switch` |
| Fecha, hora, código, archivo | `DatePicker`, `TimePicker`, `CodeField`, `FileDropzone` |
| Página | `FormPage`, `FormPageSection`, `FormActionBar`, `FormErrorSummary`, `ChangeSummary` |
| Edición en el sitio y agrupación | `EditableCard`, `InlineEditForm`, `FormFieldset`, `FormPanel`, `FormSectionTitle`, `SettingsLayout` |

- Guarda de salida: `FormPage dirty` o `useLeaveGuard`; las salidas por código pasan por `guardLeave`. En el portal, `useInvalidSubmitFocus`.
- En `apps/portal`, los pickers de búsqueda en servidor que ya existen usan `SearchablePicker`; para uno nuevo, `Combobox`.
- **Receta:** contrato §3.2, §3.13, §3.14 y §3.41. Formulario de página: una `Card` por decisión de negocio; validar en blur y al enviar, error junto al campo.
- **Nunca:** un campo, casilla o selector a mano; un formulario de más de unos 6 campos en ventana.

## 9. Side peek / diálogo

- **Usa:** `OperationalSidePeek` (`open`, `onOpenChange`, `title`, `description`, `eyebrow`, `size` `default`\|`wide`\|`lg`\|`xl`, `busy`, `footer`, `onBeforeClose`, `returnFocusFallbackRef`). Ventana: `Dialog` con `DialogContent size="sm"` (`md`, `lg`), `DialogHeader`, `DialogBody`, `DialogFooter`. Confirmación: `ConfirmDialog` (con `reason` si exige motivo).
- Un campo se edita en el sitio; varios, en panel o en página. Lo largo (más de unos 6 campos) va a `FormPage`.
- **Receta:** contrato §3.16. Las capas ya apilan Escape, foco y candado de scroll.
- **Nunca:** un panel o modal a mano (`role="dialog"` propio); superficie translúcida.

## 10. Shell (sidebar/header)

- **Usa:** `ShellLayout` (`sidebar`, `header`, `stripe`, `notices`), `SidebarNav` con `SidebarGroup`, `SidebarItem` y `SidebarSubmenu`, `ShellHeader` (`search`, `actions`), `GlobalSearch` y `ActivityBell`. Cada app pone rutas, permisos y datos.
- Aside **blanco** / `dark-surface-2`; activo con tinte, barra lima e icono lima. **Prohibido** `bg-iwana-primary` en el aside (BLOQUEO-3): el navy del prototipo no es receta ni deuda.
- Pie fijo de un formulario o modo de creación: `FormActionBar`.
- **Receta:** contrato §3.6, §3.7 y §3.38.

## 11. Cabeceras y eyebrows

- Página: `PageHeader` (`title`, `description`, `actions`; un solo `h1`). Ficha: `EntityHeader`. Sección de card: `Panel`, o `SectionHeader` (`icon`, `title`, `headingLevel`) si lleva baldosa de icono.
- Eyebrow: `.portal-eyebrow` / `.portal-eyebrow-muted`, nunca uno manual (P3).
- Acciones de un listado: las de página en `PageHeader actions`; los filtros en `ListToolbar`.

## 12. Auth

- **Usa:** `AuthPremiumShell` (`aside`, `intro`, `form`), `AuthBrandHeader` y las constantes `AUTH_FORM_*` de `packages/ui/src/components/auth/auth-form-styles.ts`; `CodeField` para el código. Aquí sí se permiten glass y decoración orgánica.
- **Excepción acotada (contrato §3.1 y §3.2, v2.52):** botón principal y campos usan esas constantes (borde de campo bajo 3:1, riesgo aceptado por el dueño); no es patrón para otras pantallas.

## 13. Timeline de actividad

| Caso | Pieza |
| --- | --- |
| Historia simple con «Ver más» | `Timeline` (`label`, `items`, `empty`, `error`, `onRetry`, `onLoadMore`) |
| Eventos de un objeto con ciclo de vida | `LifecycleTimeline` + `LifecycleTimelineItem` (`icon`, `tone`, `current`, `limit`) |
| Actividad de la empresa agrupada por día | `ActivityFeed`; fila suelta: `ActivityEventRow` |

- **Receta:** contrato §3.21 y §3.26.
- **Nunca:** un conector o nodo a mano.

## 14. Chip de salud de módulo

- **Usa:** `ModuleHealthChip` de `apps/portal/src/components/dashboard/ModuleHealthChip.tsx` (`label`, `status`, `value`, `state`, `href`): compone `Card`, `ListRow` y `Badge`. Estados: Al día `lime`, Atención `warning`, En riesgo `error`, Sin dato `neutral`.
- **Dónde:** franja «Salud de la operación» del Inicio. Contrato: `docs/specs/2026-09-04-portal-dashboard-centro-mando-ds-contrato.md` (nombra la pieza con su nombre anterior).
- **Nunca:** usarlo como KPI de módulo; lima en Atención o En riesgo; cifra `0` cuando la fuente falló; card dentro de card.

> **Secciones 15 en adelante:** describen el destino del contrato y varias piezas que nombran aún no existen. Antes de importar una, búscala en el inventario de core-components o en la app.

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

- **Receta:** [contrato DS §3.36](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.20), que **enmienda §3.22** (estados, prioridades, colas y plazo), y lámina J `#casos`; no se redefine aquí. **Hoy no existen en código** la página «Nuevo caso» (se crea en un `Dialog`) ni `PriorityBadge` (el `TicketPriorityBadge` actual es anterior a la receta); el tablero ya está (`/dashboard/assurance/tablero`). Dueño del vocabulario: «caso», **nunca «ticket»**.
- **Piezas:** un **mapa de nueve estados** `[texto, tono]` sobre `Badge` (fuente única en el módulo, `assurance-labels.ts`); `PriorityBadge` (**receta** sobre `Badge neutral`, texto más cinco puntos de nivel decorativos; ni variante ni primitive: se promueve con un segundo consumidor, y la prioridad de Tarea de §3.28 difiere, riesgo 223); `DeadlineIndicator` enmendado; siete colas y el grupo «Plazo» como `FilterChip`; página «Nuevo caso» (`FormPage`, cinco secciones, la quinta solo con PQR); tablero sobre `ModuleDashboard` (§3.33).
- **Reglas:** el tono dice la **fase**: Abierto y Asignado `primary`, En progreso y Visita técnica solicitada `lime`, las dos esperas y Cancelado `neutral`, Resuelto y Cerrado `success`; **ningún estado en `warning` ni `error`** (esos tonos son del plazo). **Prioridad = texto y nivel, sin rojo ni ámbar.** Plazo: **«Por vencer»** (no «Vence hoy» ni «En riesgo»); muestra la primera respuesta mientras esté pendiente y luego la resolución, **con su rótulo visible**. PQR: CUN, «15 días hábiles desde la presentación» con la cita de la fuente aprobada y la prórroga solo como «Pendiente de regla» (riesgos 59, 60 y 226). **El compositor abre en «Nota interna»**; responder al cliente es la acción explícita (confirmación adicional: decide sec-eng, riesgo 61). Tablero: cuatro `MetricCard` (Abiertos, Vencidos, Por vencer, Resueltos hoy), barras por prioridad con «Ver como tabla» y `AttentionQueue` que abre la bandeja filtrada; **sin selector de periodo ni gráfica por día** (el resumen es una foto). El menú «Mesa de ayuda» lleva al tablero (alternativa: riesgo 229).
- **Nunca:** «ticket» en texto visible, «Escalado» o «Media» (no existen), un estado en `warning` o `error`, la prioridad en rojo o ámbar, «Vence hoy» o «En riesgo» como texto del plazo, una acción o botón de prórroga, regulación o compensaciones inventadas, crear el caso en un `Dialog`, «Adjuntar archivo» al crear (la API no lo admite), un periodo o una serie diaria inventados en el tablero, una región viva por cada mensaje.

## 33. Consola de plataforma

- **Receta:** [contrato DS §3.37](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.22) y lámina W `#plataforma`; no se redefine aquí. **Hoy `apps/web` la cumple en parte:** shell compartido (`SidebarNav` con la etiqueta «Plataforma»), pero el menú conserva sus rótulos anteriores (riesgo 233), el alta de empresa usa `Tabs` y el Inicio usa `PulseStrip` en vez de `ModuleDashboard`. Es **el mismo shell y los mismos tokens que el portal**, no un segundo juego.
- **Piezas:** ninguna nueva. **Marca discreta** = etiqueta «Plataforma» (`Badge primary`) en la cabecera del aside + franja decorativa de 4 px bajo la cabecera (`iwana-primary`; sin color ni token nuevo). Inicio sobre `ModuleDashboard` (§3.33) con una **fila secundaria opcional** (5 + 7: salud de los servicios y colas de trabajo). **Mapa de seis estados de la empresa** (Activa `success`, En configuración `primary`, Con error `error`, Suspendida `warning`, Inactiva `neutral`, En eliminación `error`; fuente única en el módulo). Ficha de empresa como **destino propio** (resumen, uso, administradores, zona de peligro). Alta como `FormPage` de **seis secciones fijas**, sin `Stepper` ni pestañas, más pantalla de puesta en marcha. Usuarios con `UserStatusBadge` y `TwoStepIndicator` (§3.25); actividad con §3.26 y la exportación de §3.34. **Acceso (v2.22):** las cinco rutas de `apps/web/src/app/auth/` usan el acceso del portal (§27, `AuthLayout`) con la etiqueta «Plataforma» (`Badge primary`) al final de la fila del logo; sin panel de marca, sin fondo por imagen y sin formulario en «Olvidé mi contraseña» (la consola no tiene autoservicio). **Cabecera (v2.23):** la búsqueda y la campana son las del portal (§34); «empresas que requieren atención» queda en el Inicio, no en la campana.
- **Reglas:** una contraseña temporal se entrega **una sola vez** con `SecretOnceNotice` (§3.25, `closedby="none"`, confirmación antes de cerrar; **no es una receta nueva**), tras motivo de 20 a 500 caracteres y código de verificación. **Contener a un administrador** va en dos vistas (datos y confirmación). **Suspender y reactivar** van en la zona de peligro con `ConfirmDialog` y sus efectos. La puesta en marcha **no inventa porcentaje** (barra indeterminada) y su mapa de estados es gemelo de §3.34 y §3.35. **Suplantación = pieza futura «Sin capacidad hoy»:** «Entrar como…» con motivo obligatorio y banda de shell persistente primera en la prioridad de §3.34; **duración, reglas y auditoría «Pendiente de ADR»** y sec-eng antes de construir.
- **Nunca:** un color, token o variante de marca propios de la consola, la franja como única señal, «tenant», «slug», «MFA», «Email» o «impersonation» en texto visible, zonas horarias o idiomas crudos, `err.message` o un enum crudo en pantalla, una tabla `<table>` a mano, un `ConfirmDialog` propio, una contraseña temporal que se vuelva a mostrar o que entre a un historial, una regla de suplantación inventada (duración, quién entra, largo del motivo), porcentaje de avance inventado, un periodo en el Inicio, «Eliminar empresa» sin la decisión del dueño, dos regiones vivas por contexto.

## 34. Búsqueda global y actividad reciente (cabecera)

- **Receta:** [contrato DS §3.38](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.23) y lámina X `#busqueda`; no se redefine aquí. **Una sola receta para el portal y la consola:** las dos apps ya usan `GlobalSearch` y `ActivityBell` de `@iwana/ui`.
- **Piezas:** `GlobalSearch` (recibe un modelo de vista; cada app aporta su proveedor), `ListboxOption` (fila: pastilla de icono, título con `SearchHighlight`, `Badge` del **mapa de su módulo**, detalle de hasta 2 líneas, alto mínimo 44 px), `ShellSearchSheet` y `ActivityBell` (la receta de §3.26). Panel desde `lg` con la superficie de overlay de §3.10; hoja bajo `lg`.
- **Reglas:** **un solo `listbox`** con `role="group"` por grupo (encabezado con conteo «5 de 12» y «Hay N más…» como `role="presentation"`), `aria-activedescendant` solo con opción activa, foco siempre en el campo, **una región `role="status"` por contexto**, `Enter` sin opción activa no hace nada y dice «Elige un resultado con las flechas.», mínimo 3 caracteres, `Ctrl/⌘+K` con **un oyente en el shell** (abre la hoja bajo `lg`, ambas apps). Opción activa = fondo suave + barra lima + anillo (tres señales). **Doce estados:** vacío inicial, corto, cargando, resultados, mejor coincidencia, muchos, sin resultados, error de un grupo, error total, límite por minuto, límite por hora y sesión caducada (la búsqueda no pinta mensaje: lo resuelve el diálogo «Sesión vencida»). **Orden = spec del portal §6.1:** «Ir a» al frente solo si el texto empieza una etiqueta del menú; si no, al final. Consola: Empresas y Usuarios de empresa, **sin correo en la fila**, con el mismo límite de uso y la misma auditoría (sec-eng antes de construir). Campana «Actividad reciente» (§3.26) en ambas, con el registro de la plataforma en la consola; sin punto ni «sin leer».
- **Nunca:** un correo, documento completo, teléfono, dirección o monto en la fila; el valor que coincidió en el chip; «No encontramos resultados» para un fallo; spinner; reintento automático tras un límite; mensaje de sesión propio; `rounded-[N]`, sombra o color literal; `err.message` en pantalla; «Ticket» en texto visible; un enlace o botón dentro de una opción; el tipo fuera del nombre accesible de la fila; un banner de sesión o un toast «Se abre…» (artefactos de la lámina); «Notificaciones», «Avisos del directorio», un punto de color o «sin leer» en la campana.

## 35. Compras

- **Receta:** [contrato DS §3.39](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.26) y lámina Y `#compras`; no se redefine aquí. **Hoy `apps/portal` no la cumple:** no hay tablero de Compras ni detalle de la orden como página (solicitud, orden y recepción siguen en `PurchaseRequestWorkbenchDrawer` y `PurchaseOrderDrawer`), el estado de la orden va en texto y no existe `OrderStatusBadge`. Pantallas: Tablero de Compras (**plantilla de §3.33 tal cual**: cuatro `MetricCard` —Solicitudes abiertas con `StackedBar`, Por aprobar, Por recibir con `ProgressMeter`, Vencidas— y `AttentionQueue` a 12 columnas, sin periodo ni gráfica), Solicitudes de compra (la tabla, vista propia), Órdenes de compra y Proveedores; el detalle de la orden y la ficha del proveedor son **páginas**, no drawers.
- **Piezas:** `OrderStatusBadge` (**receta sobre `Badge`**: un mapa `[texto, tono, icono]` de siete estados, fuente única en `inventory-labels.ts`), `ReceiptProgress` (barra «N de M», `role="progressbar"`, sobre la pista de `StockLevelBar` y `OccupancyBar`); `ModuleDashboard` **no cambia** (nunca más de cuatro tarjetas). Resto: `Table`, `FilterChip`, `Tabs` subrayadas, `EntityHeader`, `DescriptionList`, `Dialog` («Recibir»), `ConfirmDialog` con motivo (Cancelar y Cerrar) y el side peek del PDF.
- **Reglas:** «Aprobada» y «Recepción parcial» comparten `primary` (el informativo): se distinguen **por icono y texto**, nunca por color; «Cerrada» es `neutral` con candado. **Cerrar solo con la orden Recibida**; Recepción parcial no se cancela; «Recibir» valida cantidades de 0 a lo pendiente por línea; Cancelar y Cerrar piden motivo de 10 a 500. **Sin permiso de costos** se ocultan precios, subtotales, totales y el PDF (y el dato no llega al navegador). NIT enmascarado **por el backend** (hoy el API no lo envía); contacto de compras solo con permiso («Restringido»; hoy sale con `inventory.purchasing.read`, salvo titular protegido); **sin cuentas bancarias**. La pista de `ProgressMeter` lleva el borde `line-control`, igual que `ReceiptProgress`. El tablero son **cifras agregadas sin nombres**. Los textos acortados de la solicitud («Por cotizar», «Por aprobar», «Lista para orden») son **propuesta pendiente de `system-vocabulary-review`**; «Con orden» sí es decisión del dueño.
- **Nunca:** el estado de la orden en color o texto plano; dos mapas de estado; un tono informativo propio; el NIT completo, el contacto o una cuenta bancaria en una lista; precios o PDF sin permiso de costos; Cancelar o Cerrar sin motivo; una cantidad recibida mayor que lo pendiente; una barra sin su «N de M»; spinner; `err.message` en pantalla; toast para el éxito de la orden; una persona nombrada en una tarjeta del tablero; IVA, retenciones o plazos legales sin fuente; «Deshacer» o «Reabrir» inventados.

## 36. Catálogo comercial

- **Receta:** [contrato DS §3.40](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) (v2.29) y lámina Z `#comercial`; no se redefine aquí. Pantallas: **Tablero** (plantilla de §3.33 tal cual: cuatro `MetricCard` —Planes activos, Productos y servicios activos con `StackedBar`, Ofertas en riesgo, Sin precio vigente— y `AttentionQueue` a 12 columnas, sin periodo ni gráfica), **Catálogo** (Planes, Productos y Servicios en `Tabs` con búsqueda y `FilterChip` de estado), **Ofertas** (Combos y Promociones con vigencia derivada) y un **panel lateral `md`** con edición, precio e historial.
- **Piezas:** `CatalogStatusBadge` y `ValidityBadge` (**recetas sobre `Badge`**: mapas `[texto, tono, icono]` en `commercial-labels.ts`, una sola fuente); `ProgressMeter` para el uso; `Money` en negrita para precios (aditivo). `ModuleDashboard` **no cambia**.
- **Reglas:** estados Activo (`success`, `ok`), Inactivo (`neutral`, `pause`), «Sin precio vigente» (`warning`, `warn`, insignia adicional; ausencia, no $ 0) y vigencia Vigente, Por vencer (`warning`, `clock`), Vencida (`error`, `x`), Inactiva y «Cerca del límite» (adicional); **la vigencia se deriva de las fechas** (Inactiva, Vencida, Por vencer, Vigente) con **una sola constante compartida** (el API usa 7 días y 80 % o 2 usos; los 7 días y el 90 % de la lámina son propuesta). «Activo / Activa» concuerda con el sustantivo y es correcto. **«Desactivar» reversible** con `ConfirmDialog` (`primary`, no `destructive`) y «Activar» inmediato; **sin «Eliminar»**. Precio: diálogo con «Definir precio» o «Cambiar precio», y **aviso con el conteo de contratos activos** solo en planes; **el precio nuevo aplica a contratos nuevos desde hoy y no se promete nada sobre los activos (política del CTO pendiente)**. **IVA sin tarifa escrita:** planes «IVA según estrato del suscriptor» (ADR-093); productos y servicios General, Exento o Excluido con base legal obligatoria si no es General. Historial de precios solo con `commercial.prices.read`; precio solo con `commercial.pricing.manage`. Sin `commercial.offers.read` el tablero sigue con **cuatro** tarjetas («Inactivos» sustituye a «Ofertas en riesgo»).
- **Nunca:** «Eliminar» o «irreversible»; una tarifa de IVA o un artículo en el copy; $ 0 como «Sin precio vigente»; un estado solo en color; vigencia guardada; umbrales definidos en la pantalla; conteo de contratos calculado en el cliente; promesa sobre los contratos activos; precio o historial del combo, uso del combo o conteo por plan que el API no tiene; `<select>` donde van `FilterChip`; tres tarjetas en el tablero; `err.message`; toast para el éxito; permanencia y segmentos (fuera de alcance).

---

## Regla de promoción

Un patrón repetido 2 veces o más (clase compuesta, valor arbitrario, mini-componente local) se promueve: a utility en `globals.css` o a primitive en `@iwana/ui` (o, si lleva lógica de dominio, a composición sin clases propias en la app), y el hallazgo debe decir a cuál. Antes de crear una variante local, pide la variante o prop en el primitive (contrato §4.6).
