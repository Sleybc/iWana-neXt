# Contrato DS — Gráficas del portal (`--chart-*` y wrapper `Chart`)

**Versión:** 2.1 (2026-12-10) — **aditiva** sobre la 2.0: nuevo §2.6 (variante de módulo de la `ChartCard`, sin cifra, sin selector de serie ni de periodo y con la región viva del tablero) y el registro de la tipografía de datos (`font-mono`). No cambia ningún tipo, token, estado ni contraste de la 2.0. Origen: [lenguaje visual único v2.17](2026-12-08-lenguaje-visual-unico-ds-contrato.md) §3.33.
**Versión 2.0:** 2026-12-09 — **cambio no aditivo** sobre la 1.0 (congelada el 2026-11-17)
**Estado:** Congelado (v1.0, 2026-11-17); v2.0 aprobada por el dueño el 2026-12-09
**Constancia — Decisión del dueño 2026-12-09 (Inicio y gráficas)** («Sí, a los contratos»), tal como quedó en la lámina `docs/prototipo/prototipo_lenguaje_visual_unico.html`, sección B `#dashboard`, bloque `#gp`. Cambios sobre la v1.0: (1) tipo nuevo `area` (§2.2, §2.3) con su tabla de contrastes (§1.1bis); (2) **detalle accesible** que reemplaza el «solo puntero» y el `role="img"` de la v1.0 (§2.4, §2.5): un tab stop, flechas, Inicio/Fin, Escape, toque y una región viva única y persistente; (3) **muestra de leyenda única**, un segmento de 16 × 4 px, que sustituye el cuadro pleno o hueco (§2.3); (4) series: «Altas» pasa a `--chart-1` en área y «Retiros» a `--chart-4` discontinuo, «Creados» `--chart-1` y «Resueltos» `--chart-2` con avance, «Recaudado» `--chart-1` y «Facturado» `--chart-4` discontinuo (§6); (5) el periodo es local a la `ChartCard` (contrato del lenguaje visual único v2.1 §3.3), con estados de carga, sin movimiento y error al mismo alto (§3); (6) se conservan 4 colores de serie y los tonos de estado quedan solo para estados (§1). **Fe-platform y sr-qa deben enterarse** (vía el orquestador): cambian `Chart`, `ChartPlot`, la estructura accesible, los selectores de E2E y los snapshots de la tendencia.
**Autor:** Claude Code (AI-DS-OWNER) · **Implementa:** AI-FE-PLATFORM (§B3) · **Verifica:** AI-SR-QA
**Origen:** [ADR-112](../adrs/ADR-112-Sistema-de-Graficas-del-Portal.md) D3–D7 · dirección [`2026-11-16-portal-dashboard-pulso-y-atencion-direccion.md`](2026-11-16-portal-dashboard-pulso-y-atencion-direccion.md) §5, §5.4, §9, §13 · [HLD-MOD02 v3.0](../hlds/HLD-MOD02-DASHBOARD-EMPRESA-v3.0.md) §2, §3, §6 · Firma iWana §4/Fase 3 ítem 3.1 · prototipo `docs/prototipo/prototipo_dashboard_inicio.html` (bloque Tendencia)

Un cambio no aditivo a este contrato se versiona y se notifica a fe-platform y sr-qa vía el orquestador. Contrato hermano: [lenguaje visual único v2.1](2026-12-08-lenguaje-visual-unico-ds-contrato.md) (§3.3 `ChartCard`, §3.5ter rejilla del Inicio).

## 1. Tokens `--chart-1..4`

Alias de tokens existentes; no se crea ningún valor nuevo. Se declaran en `@theme` de `globals.css` como `var(--color-iwana-…)` y se redefinen para oscuro en la regla `.dark` fuera de `@theme`, mismo patrón que `--color-veil`. Consumo: `var(--chart-N)` en el wrapper; `bg-(--chart-N)` / `fill-(--chart-N)` en CSS.

| Token | Claro | Oscuro | Uso |
| --- | --- | --- | --- |
| `--chart-1` | `--color-iwana-primary` | `--color-iwana-primary-300` | Serie principal (la que lleva el relleno en `area`) |
| `--chart-2` | `--color-iwana-secondary-700` | `--color-iwana-secondary-400` | **Solo series de avance** (resueltos; ya no «altas», v2.0) |
| `--chart-3` | `--color-iwana-primary-400` | `--color-iwana-primary-400` | Tercera serie |
| `--chart-4` | `--color-iwana-neutral-600` | `--color-iwana-neutral-600` | Serie de referencia o comparación |

Rejilla y ejes sin token nuevo: rejilla `iwana-neutral-200` / `dark-border`; texto de eje `gray-600` (7,56:1) / `gray-400` (6,27:1), `font-mono` 11 px. **v2.0:** la lámina pinta el eje con `iwana-neutral-700` / `iwana-neutral-400` (5,02 / 8,02, cifras de fe-platform); `neutral-700` es el par de texto secundario del contrato del lenguaje visual único §2.8 y **sustituye** a `gray-600` / `gray-400` (alias de grises a `iwana-neutral`, §2.9 de ese contrato).

**Cuatro colores de serie y tonos de estado solo para estados (v2.0).** No se amplía la paleta: una gráfica usa `--chart-1..4`, con `--chart-2` solo para avance. `success`, `warning` y `error` no son colores de serie; se reservan para estados y para la bondad de una variación (lenguaje visual único §3.5ter).

### 1.1 Contraste como objeto gráfico (WCAG 1.4.11, mínimo 3:1)

Superficie real del bloque: `PortalPanel` (`bg-white` / `dark:bg-dark-surface-2`). Se añade `iwana-surface-soft` y `dark-surface-3` como margen. Luminancia relativa sRGB calculada con node el 2026-11-17.

| Token | Claro (hex) | vs `#ffffff` | vs `#f8faf5` | Oscuro (hex) | vs `#222222` | vs `#2a2a2a` |
| --- | --- | --- | --- | --- | --- | --- |
| `--chart-1` | `#17163a` | 17,32 | 16,48 | `#a8a4c8` | 6,67 | 6,02 |
| `--chart-2` | `#6a7a1c` | 4,76 | 4,53 | `#b2d93c` | 9,76 | 8,81 |
| `--chart-3` | `#7b75ab` | 4,22 | 4,02 | `#7b75ab` | 3,77 | 3,40 |
| `--chart-4` | `#8a8a8a` | 3,45 | 3,29 | `#8a8a8a` | 4,61 | 4,16 |

Descartados de la propuesta de la dirección §5.4:

| Candidato | Tema | Ratio | Motivo |
| --- | --- | --- | --- |
| `secondary-600` `#8ba020` | Claro | 2,94 | **Falla 3:1**; §5.4 y el prototipo lo daban por válido. Se sustituye por `secondary-700` |
| `primary-200` `#d1cfe1` | Claro | 1,53 | Falla |
| `primary-700` `#3d3461` | Oscuro | 1,41 | Falla |
| `secondary-500` `#a5c330` | Oscuro | 7,92 | Pasa, pero `globals.css` (ADR-056 §2) fija `secondary-400` como mínimo del lima en oscuro |

Los valores `--chart-*` del prototipo quedan superados por esta tabla; el prototipo no se edita.

### 1.1bis Contraste del tipo `area` (nuevo, v2.0)

Cifras calculadas por fe-platform (2026-12-09) con la misma fórmula; **no las recalculé**. Superficie: `bg-white` / `dark:bg-dark-surface-2`. «Relleno» es el degradado de `--chart-1` de 16 % de opacidad arriba a 0 % abajo; el valor es el del **tope** del degradado, el peor caso.

| Elemento | Claro | Oscuro | Cumple |
| --- | --- | --- | --- |
| Trazo `--chart-1` sobre la superficie | 17,32 | 6,67 | 3:1 |
| Trazo `--chart-4` sobre la superficie | 3,45 | 4,61 | 3:1 |
| Trazo `--chart-2` sobre la superficie | 4,76 | 9,76 | 3:1 |
| Texto de eje (`neutral-700` / `neutral-400`) | 5,02 | 8,02 | 4,5:1 |
| Relleno (tope) sobre la superficie | 1,39 | 1,35 | **No cumple 3:1, por diseño:** es decorativo; el que cumple es el trazo |
| Trazo `--chart-1` sobre el relleno (tope) | 12,44 | 4,96 | 3:1 |
| Trazo `--chart-4` sobre el relleno (tope) | **2,48** | 3,42 | Claro **falla 3:1** (riesgo, abajo) |
| Par `--chart-1` / `--chart-4` entre sí | 5,02 | **1,45** | Oscuro falla: **la distinción por trazo es obligatoria** |

**El relleno es decorativo.** No transmite dato: la información está en el trazo, en el último punto (r = 4), en la leyenda con su último valor, en el detalle accesible (§2.4) y en la tabla (§4). Por eso el 1,39 y el 1,35 no incumplen 1.4.11: el criterio exige 3:1 para lo que hace falta ver para entender el contenido, y el relleno no lo es.

**Riesgo: trazo `--chart-4` discontinuo sobre el relleno en claro (2,48).** Ocurre solo donde la serie de comparación cruza la franja alta del degradado, es decir, cuando **ambas** series están cerca del tope del eje; hacia la base el relleno se desvanece y el trazo vuelve a 3,45. Mitigación: (1) el relleno solo existe bajo la serie principal y se desvanece a 0 hacia la base; (2) el trazo es de 2 px y **discontinuo**, así que no depende solo de su contraste para distinguirse de la serie principal; (3) el eje redondea su máximo hacia arriba a un tick, de modo que a veces queda holgura sobre las series (no siempre: con el máximo justo en un tick las series tocan el tope); (4) su valor está en el detalle accesible y en la tabla. **No lo declaro cerrado:** sr-qa mide en la implementación el peor caso real (ambas series en el máximo del eje, en claro). Si no alcanza 3:1, el arreglo sin token nuevo es bajar la opacidad del tope del relleno de 16 % a un valor menor (cambio aditivo en una constante) antes que cambiar el color de la serie; el valor no está calculado.

### 1.2 Contraste entre series del mismo gráfico (informativo)

| Gráfica | Par | Claro | Oscuro |
| --- | --- | --- | --- |
| Suscriptores (v2.0) | `--chart-1` / `--chart-4` | 5,02 | 1,45 |
| Recaudo | `--chart-1` / `--chart-4` | 5,02 | 1,45 |
| Casos | `--chart-1` / `--chart-2` | 3,64 | 1,46 |

(La v1.0 daba a Suscriptores `--chart-2` / `--chart-4`: 1,38 y 2,12; el par ya no existe.) Ningún par alcanza 3:1 en ambos temas: por eso la distinción por trazo (§2.3) es obligatoria, no opcional. En `area` la serie principal lleva relleno y trazo continuo y la segunda solo trazo discontinuo, de modo que en oscuro, donde `--chart-1` y `--chart-4` miden 1,45 entre sí, las dos se distinguen por forma.

## 2. Wrapper `Chart`

### 2.1 Reparto y carga diferida (D2, D4)

| Pieza | Dónde | Contiene Recharts |
| --- | --- | --- |
| `Chart` (marco: leyenda, conmutador, tabla, estados), `ChartSkeleton`, tipos | `@iwana/ui` (barril) | No |
| `ChartPlot` (el SVG de Recharts) | Entrada nueva `@iwana/ui/chart` (`package.json` → `exports["./chart"]`) | Sí, único módulo |
| `PortalChart` = `Chart` con `Plot` cargado por `next/dynamic(() => import('@iwana/ui/chart').then(m => m.ChartPlot), { ssr: false, loading: ChartSkeleton })` | `apps/portal/src/components/shared/portal-chart.tsx` (archivo nuevo; `portal-ui.tsx` no se toca) | No |

Decisión: **la app difiere, el paquete se separa en una entrada propia.** Motivos:

1. `packages/ui` no depende de `next`; `next/dynamic` dentro del paquete lo acoplaría a Next y rompería `apps/web`.
2. Si `ChartPlot` saliera del barril, cualquier `import { Button } from '@iwana/ui'` podría arrastrar Recharts al chunk común (el paquete no declara `sideEffects`). La entrada `./chart` lo aísla.
3. Marco, tabla y estados quedan en el JS inicial y se renderizan en servidor: la tabla alternativa funciona aunque el chunk de la gráfica no cargue.
4. Una sola llamada a `next/dynamic` por app (`PortalChart`); las pantallas no la repiten.

**v2.0:** la región viva única (§2.5), el nombre accesible del grupo y la lógica de mensajes viven en el **marco** (`Chart`), no en `ChartPlot`: así existen antes de que cargue el chunk y no se recrean al cambiar de serie o de periodo. `ChartPlot` solo dibuja y avisa al marco qué punto está activo. El tipo `area`, la curva monótona y la capa de teclado y toque hacen **crecer el chunk diferido**; la medida antes y después (ADR-112 §5) es obligatoria (§7).

ESLint (§B3): `recharts` solo en `packages/ui/src/chart/**`; en `apps/**`, import estático de `@iwana/ui/chart` prohibido salvo `import type` (`no-restricted-imports` con `allowTypeImports`); `import()` dinámico permitido.

### 2.2 API

```ts
export type ChartToken = 'chart-1' | 'chart-2' | 'chart-3' | 'chart-4';

/** El lima exige declarar la serie como avance (CA-PA-03). */
type ChartColor =
  | { token: Exclude<ChartToken, 'chart-2'>; progress?: false }
  | { token: 'chart-2'; progress: true };

type SeriesBase<K extends string> = { key: K; label: string } & ChartColor;
export type BarSeries<K extends string> = SeriesBase<K> & { mark: 'solid' | 'outline' };
export type LineSeries<K extends string> = SeriesBase<K> & { mark: 'solid' | 'dashed' };
/** `area`: la primera serie es la principal (`solid`, con relleno); la segunda, de comparación (`dashed`, solo trazo). */
export type AreaSeries<K extends string> = LineSeries<K>;

/** `x`: clave civil ya calculada en la zona del tenant ('2026-11', '2026-11-16'). El wrapper no parsea fechas. */
export type ChartPoint<K extends string> = { x: string } & { [P in K]: number | null };

interface ChartCommon<K extends string> {
  data: readonly ChartPoint<K>[];
  formatX: (x: string) => string;          // eje: «nov», «16»
  formatXLong: (x: string) => string;      // tooltip y tabla: «noviembre de 2026 (en curso)»
  formatValue: (v: number) => string;      // tooltip, leyenda y tabla, valor completo
  formatAxisValue?: (v: number) => string; // eje Y compacto («182 M»); por defecto formatValue
  valueKind: 'count' | 'amount';           // count: ticks enteros
  height?: number;                          // px; defecto 240, mínimo 160
  summary: string;                          // nombre accesible del grupo (aria-label de role="group"); obligatorio
  xHeader: string;                          // primer <th>: «Mes», «Día»
  tableCaption: string;                     // <caption> de la tabla
  status?: 'ready' | 'loading' | 'empty' | 'error'; // defecto 'ready'
  updating?: boolean;                       // conserva la última lectura
  emptyLabel?: string;                      // defecto «Sin datos en el periodo»
  emptyAction?: ReactNode;
  onRetry?: () => void;                     // solo con status 'error'
  defaultView?: 'chart' | 'table';          // defecto 'chart'
  Plot: ComponentType<ChartPlotProps<K>>;   // lo inyecta PortalChart; las pantallas no lo pasan
}

export type ChartProps<K extends string> = ChartCommon<K> &
  ({ kind: 'grouped-bar'; series: readonly BarSeries<K>[] } |
   { kind: 'line'; series: readonly LineSeries<K>[] } |
   { kind: 'area'; series: readonly [AreaSeries<K>] | readonly [AreaSeries<K>, AreaSeries<K>] });

/** Lo que el plot dibuja. Avisa al marco del punto activo; el marco compone el mensaje y lo escribe en la región viva (§2.5). */
export type ChartPlotProps<K extends string> = Pick<ChartProps<K>,
  'kind' | 'data' | 'series' | 'formatX' | 'formatXLong' | 'formatValue' | 'formatAxisValue' | 'valueKind' | 'height' | 'summary'> & {
  onActiveChange: (index: number | null, source: 'keyboard' | 'touch' | 'pointer' | 'escape') => void;
};
```

Reglas: 1–4 series (`area`: 1 o 2, decisión mía: la lámina muestra dos y no medí un relleno con más series); `key` y `token` únicos por gráfica (aserción en desarrollo). Tipos admitidos `grouped-bar`, `line` y, desde la v2.0, `area` (D5 de ADR-112 pide la enmienda: riesgo 26 del contrato del lenguaje visual único). Eje Y desde 0. En `area`, **solo la primera serie lleva relleno** y es `solid`; la segunda, `dashed`, sin relleno. Importes: la pantalla convierte el texto decimal con `Number()` (exacto en COP por debajo de 2^53) y la tabla muestra `formatValue`, no el número crudo. Formatos de fecha y moneda los da la pantalla (`i18n-localization`).

### 2.3 Distinción por trazo (D6)

| Tipo | `mark` | Dibujo |
| --- | --- | --- |
| Barras | `solid` | Relleno pleno del token; radio superior 3 px; ancho máx. 16 px; 3 px entre barras del grupo |
| Barras | `outline` | Borde 2 px del token (lleva el 3:1) y relleno `color-mix(token 20 %, transparent)` |
| Líneas | `solid` | Trazo 2 px continuo; punto r=4 en el último valor |
| Líneas | `dashed` | Trazo 2 px `5 4`; punto r=4 en el último valor |
| Área | `solid` (serie principal) | Trazo 2 px continuo, esquinas y extremos redondeados; punto r=4 en el último valor; **relleno** bajo la curva: degradado vertical de `--chart-1` al 16 % de opacidad en lo alto del recuadro de trazado a 0 % en la base. El relleno es decorativo (§1.1bis): el que cumple 3:1 es el trazo |
| Área | `dashed` (serie de comparación) | Trazo 2 px `5 4`, mismas esquinas; punto r=4 en el último valor; **sin relleno** |

**Interpolación del área (v2.0): monótona, que no excede los datos.** Entre dos puntos la curva no sube por encima del mayor ni baja por debajo del menor, y un tramo plano queda plano (la lámina usa Fritsch–Carlson). Con Recharts, `type="monotone"` es el candidato; fe-platform comprueba con una serie que baja a 0 que la curva no cruza el eje ni se hunde bajo la base. Sin animación de entrada (la lámina no la tiene; cubre también `prefers-reduced-motion`).

**Muestra de leyenda única (v2.0).** Un **segmento de 16 × 4 px** `rounded-full` del color de la serie, **discontinuo si la serie lo es** (`repeating-linear-gradient` de 5 px de color y 3 de hueco, sin radio). Es la misma pieza en la leyenda, en las filas del detalle (§2.4) y en toda leyenda suelta del producto; **sustituye** a la línea de 14 px y al cuadro pleno o hueco de 10 px de la v1.0, y las leyendas de 3 formas distintas del dashboard convergen aquí. En `grouped-bar` el segmento no distingue `solid` de `outline` (ambos son continuos): la distinción queda en las barras y la identidad la da la etiqueta de texto al lado, que nunca depende del color. Cambio no aditivo.

### 2.4 Anatomía

```
<figure>
  fila: <ul> leyenda (muestra aria-hidden · etiqueta · último valor) ·········· [Ver como tabla]
  cuerpo: <div tabindex="0" role="group" aria-roledescription="gráfica" aria-label={summary} aria-describedby={ayuda}>
            <svg aria-hidden="true" focusable="false"> ChartPlot </svg>
            <div aria-hidden="true"> tooltip </div>
          </div>
          | o |   <div role="region" aria-label="Datos de la gráfica en tabla" tabindex="0"><table>…</table></div>
  <p id={ayuda} class="sr-only">Con las flechas izquierda y derecha recorres los puntos; Inicio y Fin van a los extremos; Escape oculta el detalle.</p>
  <p class="sr-only" aria-live="polite" aria-atomic="true">…</p>   región viva ÚNICA, siempre en el árbol (§2.5)
</figure>
```

**v2.0: reemplaza** el «tooltip solo con puntero», el `role="img"` y el `accessibilityLayer={false}` de la v1.0. La ruta por teclado a cada valor ya no es solo la tabla: la gráfica se recorre punto a punto. Título, selectores de serie y periodo, cifra y variación viven en la `ChartCard` (lenguaje visual único §3.3); el wrapper `Chart` suelto sigue sin ellos y los pone la pantalla. El contenedor de la gráfica es `rounded-xl`, con el foco de §2.4 de ese contrato **con desfase** y `touch-action: pan-y` (el desplazamiento vertical de la página no se bloquea) y `select-none`. La tabla es un contenedor desplazable: lleva `tabindex="0"` y nombre (`role="region"`) para que el teclado pueda desplazarla, y la cabecera de la tabla queda fija al desplazar.

**Tooltip (detalle visual).** Superficie `bg-white` / `dark:bg-dark-surface-3`, borde con `overlayEdgeClassName` (la lámina: `border-line` / `dark:border-iwana-neutral-600`), `rounded-xl`, `px-3 py-2`, `shadow-iwana-overlay`, `max-w-64`, `pointer-events-none` y **`aria-hidden`** (lo que se oye lo dice la región viva, no el tooltip). Contenido: la fecha larga (`formatXLong`, `text-xs font-semibold`) y, por serie, una fila `flex items-center gap-2 text-xs` con **muestra** (§2.3), **etiqueta** y **valor** (`formatValue`, `font-mono font-medium tabular-nums`). Se coloca 14 px a la derecha de la línea del punto, a 8 px del borde superior, y pasa a la izquierda si no cabe. Mide lo que su texto: sin anchura fija.

**Indicador de foco del punto.** Línea vertical de 1,5 px en `--color-focus` de lo alto del recuadro de trazado a la base, y por serie un punto r = 5 del color de la serie con halo de 2 px del color de la superficie (`white` / `dark-surface-2`). Está siempre que haya un punto activo, por ratón, teclado o toque; es lo que distingue «punto activo» de «gráfica enfocada» (el anillo del contenedor).

### 2.5 Detalle accesible (reemplaza §2.4 de la v1.0)

Un solo tab stop por gráfica. El mecanismo es libre (Recharts o SVG propio); el comportamiento es contrato.

| Entrada | Efecto | Anuncio por la región viva |
| --- | --- | --- |
| Tab | Foco al contenedor. Con `:focus-visible` se activa el **último punto**. Un clic de ratón no activa por sí solo | Sí: el último punto |
| ← / → | Punto anterior / siguiente; sin dar la vuelta en los extremos. Con el detalle oculto, parte del último | Sí |
| Inicio / Fin | Primer / último punto | Sí |
| Escape | Si hay detalle visible, lo oculta y evita que la tecla suba; si no hay, **no hace nada** y deja subir el evento (p. ej. para cerrar un diálogo) | «Detalle oculto.» |
| Tab otra vez / perder el foco | El detalle se oculta | No |
| Ratón (mover) | El detalle sigue al puntero; al salir se oculta, salvo que el contenedor tenga foco visible | **No** (el hover no se anuncia) |
| Toque (tocar o arrastrar) | Muestra el detalle del punto más cercano; **tocar fuera de la gráfica lo cierra**. El arrastre vertical sigue desplazando la página | Sí |
| Cambiar de serie o de periodo, o «Ver como tabla» | Lo hace la `ChartCard` o la pantalla; el marco anuncia | «Suscriptores, este mes. Altas en el periodo: 24.» / «Mostrando la tabla.» / «Mostrando la gráfica.» / «Cargando gráfica.» / «Sin movimiento en el periodo.» / «No se pudo cargar la gráfica.» |

**Región viva única y persistente.** Una `aria-live="polite"` con `aria-atomic="true"`, `sr-only`, **presente desde el primer render del marco** (antes de que cargue el chunk) y en todos los estados, incluida la vista de tabla. Es la única fuente de anuncio: el tooltip es `aria-hidden` y no anuncia, y el aviso «Actualizando» de `updating` escribe aquí en vez de usar un segundo `aria-live`. Mensaje de un punto: «{`formatXLong`}: {etiqueta A} {valor A}, {etiqueta B} {valor B}.». Una región por gráfica; dos gráficas visibles no comparten la suya.

**Nombre del grupo.** `summary` (§4), con el último punto: «{qué} por {unidad}. Último punto, {fecha}: {A} y {B}.». La descripción (`aria-describedby`) es la ayuda de teclado de arriba. `aria-roledescription="gráfica"` evita que el lector diga solo «grupo».

**Implementación con Recharts (riesgo).** `accessibilityLayer` de Recharts es el **camino candidato** para el foco y las flechas. Debe verificarse que **el marco no lo anule ni lo duplique**: (a) el `aria-hidden` del SVG y el `role="group"` del contenedor pueden dejar la capa de Recharts fuera del árbol o dar dos tab stops (el contrato exige uno); (b) no verifiqué qué teclas cubre (Inicio, Fin, Escape) ni cómo anuncia: lo que falte lo completa el marco, y si no se puede, el plot se dibuja a mano, como la lámina. Decisión de fe-platform, con prueba de teclado y de lector (§7). Es un riesgo abierto del contrato.

### 2.6 Variante de módulo de la `ChartCard` (nuevo, v2.1)

*Decisión del dueño 2026-12-10 (tablero de módulo):* las gráficas de los módulos usan **este contrato como fuente única** (`ChartCard` sobre `Chart`/`PortalChart`), sin gráfica propia por módulo. Receta de la pantalla: lenguaje visual único §3.33. **Aditiva:** `variant="module"` no cambia la variante del Inicio.

| Regla | Valor |
| --- | --- |
| Qué no lleva | **Cifra grande, variación ni selector de serie** (la cifra ya está en las tarjetas del tablero) y **ningún selector de periodo**: el periodo es una prop controlada desde fuera, que fija el `SegmentedControl` del encabezado de página y gobierna tarjetas y gráfica. La descripción de la cabecera sigue el periodo («{qué} por día · este mes») |
| Qué conserva | Leyenda con muestra única y **último valor**, «Ver como tabla» (tabla enfocable, §4), recuadro de alto fijo igual en datos, carga, vacío y error (§3), foco y detalle accesible de §2.5 |
| Series | Tipo `area`, 1 o 2: la principal `--chart-1` continua con relleno y la de comparación `--chart-4` discontinua. **Máximo una gráfica por tablero** |
| Región viva | **No lleva la suya:** recibe la única región `aria-live="polite"` del tablero, que además anuncia periodo, carga, error y recuperación. Una sola región viva por pantalla; el contenido del anuncio del punto es el de §2.5 |
| Tipografía de datos (decisión) | Ejes, valores de la leyenda, tooltip y tabla van en **`font-mono tabular-nums`**: son lectura de una serie, no el indicador. No es `Money` (§3.23: dinero de un documento o de una cuenta) ni Exo 2 (reservada a la cifra de indicador, §3.5). El valor lo da el `formatValue` del wrapper, que debe usar **la misma función de formato de moneda que `Money`** (mismo texto, ningún `Intl.NumberFormat` a mano) |
| Par `--chart-1` / `--chart-4` | **Sin cambio:** es el de §1.1bis y §1.2 (5,02 claro, **1,45 oscuro**, el trazo es obligatorio). En el módulo lo distinguen el trazo continuo o discontinuo, la muestra de la leyenda con su etiqueta y la tabla; nunca el color solo |

Contraste contra la tarjeta (claro / oscuro; cifras de fe-platform, salvo `--chart-1` oscuro, **recalculado: 6,67**): `--chart-1` 17,32 / 6,67; `--chart-2` 4,76 / 9,76; `--chart-3` 4,22 / 3,77; `--chart-4` 3,45 / 4,61; texto de eje 5,02 / 8,02. Los cuatro cumplen 3:1 como objeto gráfico.

## 3. Estados requeridos

| Estado | Disparador | Render |
| --- | --- | --- |
| Carga | `status='loading'` o chunk de `ChartPlot` pendiente | `ChartSkeleton` a la misma `height` (rejilla + 6 barras, una línea o, en `area`, la rejilla y una silueta de área gris en `animate-pulse motion-reduce:animate-none`), `aria-busy`, sr-only «Cargando gráfica»; sin salto de layout. Leyenda con «—» y conmutador `disabled` |
| Actualizando | `updating` | Datos previos visibles + aviso por la región viva única (§2.5), no por un segundo `aria-live` |
| Vacío | `status='empty'`, o `data` sin puntos, o todos los valores `null` | Icono de gráfica `size-6`, `emptyLabel` (en la `ChartCard`: «Sin movimiento en el periodo» y «Prueba con otro periodo o con otra serie.») + `emptyAction`; recuadro `border-dashed border-line rounded-xl` a la misma altura; sin ejes. Una serie toda en 0 en una gráfica suelta **no** es vacía: es dato y se pinta; en la `ChartCard`, un periodo sin movimiento sí es «sin movimiento» |
| Error | `status='error'` | Icono de error (`error-600`, oscuro `error-500`), «No se pudo cargar la gráfica», «Revisa la conexión e inténtalo de nuevo.» + `Button secondary sm` «Reintentar» si hay `onRetry` (**obligatorio en la `ChartCard`**); misma altura |
| Fallo del chunk | `import()` rechaza | Límite de error interno: pasa a vista tabla y oculta el conmutador; los datos siguen accesibles |
| Foco | Plot, conmutador, tabla desplazable | Plot: anillo del contenedor con desfase + indicador de punto (§2.4); conmutador: `interactiveFocusClassName`, área táctil ≥44 px |
| Hover | Plot | Tooltip e indicador del punto, **sin anuncio**; sin cambio de color de la serie |
| Toque | Plot | Detalle del punto con anuncio; tocar fuera lo cierra (§2.5) |

No aplican: disabled, readonly, success, active (la gráfica no es control).

**Pantalla de inicio (HLD §2, CA-PA-05):** la fuente que falla o no está autorizada no ofrece su opción de serie; si ninguna de las tres tiene datos, el bloque Tendencia **no se monta**. Nunca serie de muestra ni ceros sustitutos. **v2.0:** el estado de error del wrapper **sí se usa** cuando falla la petición de un cambio de serie o de periodo de una opción ya ofrecida (la `ChartCard` lo pinta con «Reintentar»); la carga inicial sigue la regla de arriba. Reconciliación mía con el HLD, abierta (riesgo 29 del contrato del lenguaje visual único).

## 4. Resumen textual y tabla alternativa

| Pieza | Regla |
| --- | --- |
| `summary` | Nombre accesible del grupo (v2.0; antes `aria-label` de `role="img"`). Lo redacta la pantalla con los datos: «{qué} por {unidad}. {último punto}: {valor serie A} y {valor serie B}.» Ej.: «Altas y retiros de suscriptores por mes. En noviembre: 61 altas y 23 retiros.» Prohibido un texto genérico |
| Tabla | `<table>` con `<caption>` (`tableCaption`), `<thead>`: `<th scope="col">` `xHeader` + una por serie (`label`); filas `<th scope="row">` `formatXLong(x)` y `<td>` con `formatValue`; `null` → «Sin dato». Números alineados a la derecha, `font-mono tabular-nums`. Envuelta en un contenedor `overflow-auto` con `role="region"`, nombre y `tabindex="0"` (v2.0; cabecera fija al desplazar) si desborda (sin `iwana-scroll-inset`: esa utilidad no está publicada en `globals.css` y el contenedor no es redondeado) |
| Conmutador | Un `<button type="button">` cuyo texto alterna «Ver como tabla» / «Ver como gráfica» (sin `aria-pressed`, el nombre ya cambia); `aria-controls` al cuerpo. Enter y Espacio nativos. El foco **se queda** en el botón al conmutar |
| Lectores | En vista gráfica, el lector oye `summary` como nombre del grupo y recorre los puntos con las flechas (§2.5); los valores completos están también en la tabla, a un Tab de distancia (conmutador) |

## 5. Promoción a `portal-ui`

| Pieza | Veredicto | Motivo |
| --- | --- | --- |
| Celda de pulso (`DashboardPulse.tsx`) | **Después** | Un solo consumidor (inicio); la Fase 2 aún cambia su contenido (recaudo con `ProgressMeter`, cartera con barra por antigüedad); `portal-ui.tsx` tiene cambios ajenos sin commit. Destino: variante `layout="cell"` de `PortalDashboardMetric`, no primitive nueva. Se reabre al cerrar la Fase 2 con `portal-ui.tsx` limpio |
| Barras (`dashboard-visuals.tsx`: `DashboardStackBar`, `DashboardStackLegend`, `DashboardBars`) | **Superado (v2.0)** | La v1.0 las dejaba en «Después» sin segundo consumidor. Con las tarjetas de área del Inicio ya tienen consumidores: composición → `StackedBar` (lenguaje visual único §3.5bis); comparación entre categorías → `Chart kind="grouped-bar"`. `DashboardStackLegend` converge en la muestra de leyenda única (§2.3). No migran a Recharts por defecto (D7). Sigue vigente la deuda P2: el tono `warning` con `bg-amber-500` (2,15:1 sobre blanco) sale con tokens que pasen 3:1. Un diseño horizontal de `Chart` sería una prop aditiva, solo cuando exista un consumidor |

## 6. Series del bloque Tendencia

Las tres series son `area` (v2.0). **Serie A = la principal** (relleno y trazo continuo, `--chart-1` salvo indicación); **serie B = la de comparación** (trazo discontinuo). El eje X y su formato siguen al periodo de la `ChartCard`: «Hora» (Hoy), «Día» (7 días, Este mes), «Mes» (12 meses).

| Pestaña | Fuente | `kind` | Serie A | Serie B | `goodDirection` | `valueKind` | Roles |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Suscriptores | N2 `series[]` (12 meses; otros periodos: riesgo 27) | `area` | Altas · `--chart-1` · `solid` | Retiros · `--chart-4` · `dashed` | `up` | `count` | Administradora, Ejecutivo comercial, Contadora (HLD v3.0 §5) |
| Recaudo | N1 `series[]` (12 meses; ídem) | `area` | Recaudado · `--chart-1` · `solid` | Facturado · `--chart-4` · `dashed` | `up` | `amount` (eje compacto en millones) | Administradora, Contadora, Ejecutivo comercial (D4, HLD v3.0 §8.9) |
| Casos | N3 `series[]` (14 días; ídem) | `area` | Creados · `--chart-1` · `solid` | Resueltos · `--chart-2` `progress` · `dashed` | `down` (más casos creados es peor) | `count` | Administradora, Monitoreo operativo, Soporte inicial |

**Registro del cambio (v2.0, no aditivo).**

| Pestaña | v1.0 | v2.0 |
| --- | --- | --- |
| Suscriptores | `grouped-bar`: Altas `--chart-2` `progress` `solid`, Retiros `--chart-4` `outline` | `area`: **Altas pasa a `--chart-1`** (ya no lima) y **Retiros `--chart-4` discontinuo**. Decisión del dueño 2026-12-09 |
| Recaudo | `grouped-bar`: Facturado `--chart-4` `outline` (A), Recaudado `--chart-1` `solid` (B) | `area`: Recaudado pasa a ser la serie A y Facturado la B discontinua; mismos tokens. Es **consecuencia** de que la serie principal sea la primera y lleve el relleno; el encargo no lo nombraba y lo tomo de la lámina |
| Casos | `line`: Creados `--chart-1`, Resueltos `--chart-2` `progress` `dashed` | `area`: mismos tokens y marcas; Creados lleva el relleno |

`goodDirection` es de la serie A y decide el tono del `Badge` de variación de la `ChartCard` (lenguaje visual único §3.3); no cambia el color de la serie. Recaudado usa `--chart-1`, no lima: el avance del recaudo ya lo pinta el degradado de la celda de pulso (CA-PA-04) y el lima no se repite. Con «Altas» fuera de `--chart-2`, el lima queda **solo** para «Resueltos» y otros avances. El mes en curso se marca en `formatXLong` («(en curso)»).

## 7. Verificación (sr-qa)

| Qué | Cómo |
| --- | --- |
| Tokens | `--chart-*` en `globals.css` solo como `var(--color-iwana-…)`; cero hex nuevos |
| Aislamiento | `grep -r "from 'recharts'" apps/` = 0; `grep -r "from '@iwana/ui/chart'" apps/` solo `import type` |
| JS inicial y chunk | Tamaño de `/dashboard` en `next build` **y del chunk diferido de `@iwana/ui/chart`**, antes y después de `area` y del detalle accesible (ADR-112 §5). `area` y la capa de teclado y toque lo hacen crecer; si fe-platform no lo acepta, se reabre el ADR (§4 del ADR) |
| Accesibilidad | axe en la E2E del inicio con la gráfica montada, en claro y oscuro; conmutador operable solo con teclado; tabla con `caption` y `scope` y contenedor desplazable enfocable |
| Detalle por teclado y toque (v2.0) | E2E y unitarias: **un solo tab stop**; foco activa el último punto; ← → Inicio Fin mueven sin dar la vuelta; Escape oculta y anuncia «Detalle oculto.» (y sin detalle no consume la tecla); hover **no** escribe en la región viva; el toque muestra y anuncia y tocar fuera cierra; exactamente **una** región `aria-live` por gráfica, presente antes de cargar el chunk, y el tooltip `aria-hidden`. Con lector real (NVDA o VoiceOver): el nombre del grupo, la descripción de teclas y que el mensaje de un punto se oiga una vez |
| `accessibilityLayer` | Si el plot usa el de Recharts: que el marco no lo anule ni duplique el tab stop (§2.5). Prueba de teclado en claro y oscuro |
| Contraste de `area` | Medir en píxel el peor caso del trazo `--chart-4` sobre el tope del relleno en claro (2,48 calculado, §1.1bis) y el par `--chart-1` / `--chart-4` en oscuro; confirmar que la distinción por trazo se ve |
| Curva | Una serie que baja a 0 y un tramo plano: la curva no cruza el eje ni ondula (§2.3) |
| Estados | Unitarias del marco: loading, empty (incluye todo `null`), serie toda en 0 pintada, error con y sin `onRetry` (en la `ChartCard`, `onRetry` obligatorio), fallo del chunk → tabla; esqueleto, vacío y error con la misma altura que la gráfica (224 / 256 / 288) |
| Leyenda | La muestra es un segmento de 16 × 4 px y discontinuo si la serie lo es; ninguna leyenda del producto conserva el cuadro pleno, el hueco o la línea de 14 px (`grep` en `apps/`) |
| Lima | El tipo impide `chart-2` sin `progress: true` |

## 8. Qué no está verificado (v2.0)

- No rendericé ni ejecuté la lámina; leí el marcado del bloque `#gp`, su CSS (`leg-sw`, `gp-*`) y su script (líneas 3003-3209).
- Los contrastes de §1.1bis son de fe-platform; no los recalculé. No medí el valor de `--color-focus` de la línea del indicador contra el relleno ni contra la superficie oscura.
- No consulté la documentación de Recharts: lo que dice §2.5 de `accessibilityLayer` y de `type="monotone"` es expectativa, no comprobación. No sé qué teclas cubre ni su versión instalada.
- No leí `Chart`, `ChartPlot`, `PortalChart`, `AvailabilityTracker` ni `DashboardClient`; las convergencias que citan líneas son de fe-platform.
- Propuestas mías, ausentes de la lámina: máximo de 2 series en `area`, `onActiveChange` en `ChartPlotProps`, `goodDirection`, el `onRetry` obligatorio en la `ChartCard` y la escalera de mitigación del riesgo del 2,48.
- Con lector de pantalla real no se probó nada: el anuncio del toque y la lectura de `aria-roledescription` quedan por verificar.
- v2.1 (variante de módulo): no rendericé la lámina T; el §2.6 sale del marcado y script de `#tablero-modulo` y del encargo. Los contrastes de las series contra la tarjeta son de fe-platform (solo recalculé `--chart-1` oscuro). Sin verificar: el peso de JS inicial de una gráfica por tablero y la región viva única con lector de pantalla (riesgos 180 y 187 del contrato del lenguaje visual único).
