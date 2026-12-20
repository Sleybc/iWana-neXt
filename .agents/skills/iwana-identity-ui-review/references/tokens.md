# Tokens canónicos iWana

> **Copia derivada de `packages/ui/src/styles/globals.css`**, que es la fuente de verdad y la que define `core-components`. Los hex se conservan aquí porque `scripts/audit-ui.mjs` los usa como tabla hex → token; si divergen de `globals.css`, manda el archivo y esta copia debe corregirse.

Referencia de valores exactos para afirmar o negar con evidencia. **Fuente de verdad: `packages/ui/src/styles/globals.css`** — si este documento y ese archivo divergen, manda el archivo y esta referencia debe corregirse. Complementa: `docs/identity/Manual_Implementacion_Identidad_Iwana.md`.

## Colores de marca

### `--color-iwana-primary` — Azul noche (estructura, confianza, texto, acción principal de página y de sección)

| Paso | Hex | Uso típico |
| --- | --- | --- |
| DEFAULT / 900 | `#17163A` | Texto principal y botones sólidos (acción principal de página y de sección) |
| 50 | `#F8F8FB` | (histórico de prototipo — para fondo suave usar `iwana-surface-soft`) |
| 100 | `#E8E7F0` | Fondos de acento primario suaves |
| 200 | `#D1CFE1` | Bordes suaves |
| 300 | `#A8A4C8` | — |
| 400 | `#7B75AB` | — |
| 500 | `#5A5190` | — |
| 600 | `#4A4176` | — |
| 700 | `#3D3461` | — |
| 800 | `#342E52` | — |
| 950 | `#0F0E24` | Fondos oscuros de marca |

### `--color-iwana-secondary` — Lima (acento, avance/éxito, señal de interacción)

**Regla AA documentada en `globals.css`: el lima DEFAULT `#A5C330` NO pasa WCAG AA sobre blanco.** El texto lima depende del fondo:

| Fondo | Texto lima (tamaño normal) |
| --- | --- |
| Blanco, `iwana-surface-soft` | `iwana-secondary-700` |
| `iwana-primary-50` | `iwana-secondary-800` — `-700` está prohibida como texto sobre este fondo (`globals.css`) |
| `iwana-secondary-100` (par tonal) | `iwana-secondary-900` |
| Otro fondo claro tintado | Mide el par antes de usar `-700`; no la des por válida |
| `dark-surface`, `-2`, `-3`, `-4` | La regla se invierte: ver «Dark mode» |

Las relaciones de contraste medidas viven en el comentario de accesibilidad de `globals.css` y en ADR-056 §2; esta referencia no las repite.

| Paso | Hex | Uso típico |
| --- | --- | --- |
| DEFAULT / 500 | `#A5C330` | Solo decorativo/acento: barras, iconos activos, indicadores |
| 50 | `#F7FCE8` | Acentos de interacción (tab activa, filtro seleccionado) — **nunca fondo base** |
| 100 | `#EDF8CC` | Fondo del par tonal de completitud (badges) |
| 200 | `#DCF19F` | — |
| 300 | `#C5E668` | — |
| 400 | `#B2D93C` | — |
| 600 | `#8BA020` | — |
| **700** | **`#6A7A1C`** | **Texto lima sobre blanco e `iwana-surface-soft`** |
| 800 | `#55621C` | Texto lima sobre `iwana-primary-50` |
| 900 | `#48531D` | Texto del par tonal de completitud |
| 950 | `#252E0B` | — |

### `--color-iwana-neutral` — Gris

DEFAULT `#AEAEAD` · 50 `#F9F9F9` · 100 `#F1F1F1` · 200 `#E4E4E4` · 300 `#D1D1D1` · 400 `#B8B8B8` · 500 `#AEAEAD` · 600 `#8A8A8A` · 700 `#6F6F6F` · 800 `#5C5C5C` · 900 `#4F4F4F` · 950 `#2E2E2E`.

## Superficies

| Token | Valor | Regla |
| --- | --- | --- |
| `--color-iwana-background` | `#FFFFFF` | La card base es **blanca** |
| `--color-iwana-surface-soft` | `#F8FAF5` | Superficie suave de apoyo: cards de navegación, fondos de icono en hubs, empty states activos |
| `--color-iwana-foreground` | `#17163A` | Texto sobre claro |
| `--color-iwana-muted` | `#F5F5F5` | (nota: el Manual dice `#AEAEAD` para muted — manda `globals.css`) |
| `--color-iwana-accent` | `#A5C330` | — |

- `iwana-secondary-50` **no** es fondo base de paneles/toolbars/empty states: solo acentos de interacción (tab activa, filtro seleccionado, pill transitoria, hover marcado).
- La deriva `#F8F8FB` de los prototipos se reemplaza por `#F8FAF5` (`iwana-surface-soft`).

## Semánticos

Base: success `#22C55E` · warning `#F59E0B` · error `#EF4444` · info `#3B82F6`.

Escalas OKLCH (heredadas de TailAdmin, para pills/trend badges y estados — existen en `globals.css`):

```
--color-success-{50,400,500,600,700}
--color-error-{50,400,500,600,700}
--color-warning-{50,200,400,500,600,700}
```

Para texto de aviso sobre claro se usa `warning-700`; `warning-600` no pasa como texto (comentario de la escala en `globals.css`).

**El lima nunca sustituye a `warning`/`error`: urgencia, prioridad alta y alerta usan estas escalas, no `iwana-secondary`.**

## Dark mode (ADR-056 §2 — norma dura; valores en el bloque `@theme` de `globals.css`)

| Token | Valor | Rol |
| --- | --- | --- |
| `--color-dark-surface` | `#181818` | Fondo base (layout, page wrapper) |
| `--color-dark-surface-2` | `#222222` | Elevación 1: cards, panels, topheader |
| `--color-dark-surface-3` | `#2A2A2A` | Elevación 2: inputs, botones, dropdowns |
| `--color-dark-surface-4` | `#333333` | Elevación 3: hover, avatar |
| `--color-dark-border` | `#2E2E2E` | Borde principal (reemplaza gray-800) |
| `--color-dark-border-2` | `#383838` | Borde secundario (reemplaza gray-700) |

**Prohibido `dark:bg-gray-{700,800,900,950}` en código nuevo.** El dark mode se activa por clase `.dark` (`@variant dark`).

Emparejamiento (ADR-056 §2): estas superficies definen el fondo, no lo que va encima. El texto lima sobre oscuro usa `iwana-secondary-400` o más claro; `iwana-secondary-700` es exclusiva de claro.

## Tipografía

| Token | Valor |
| --- | --- |
| `--font-sans` | `var(--font-exo-2)` (Exo 2, cargada por cada app) → SF Pro Display → system-ui |
| `--font-display` | `var(--font-exo-2)` |
| `--font-mono` | `var(--font-jetbrains-mono)` → JetBrains Mono → Fira Code |

Los tres se declaran en el bloque `@theme inline` de `globals.css`.

- **Escala dual (Firma iWana §3):** rol *title* (títulos y cifras grandes, Exo 2, la cifra de indicador va en `font-bold`, no en Thin; `.font-thin-exo` queda para titulares de marca) separado del rol *UI/theme* (12–14 px, line-height fijo para densidad).
- IDs, SKUs, coordenadas, timestamps y columnas numéricas: `font-mono` o `tabular-nums`.
- Nada por debajo de 12 px para contenido operativo; los 10 px están reservados al eyebrow del sistema (`.portal-eyebrow`).

## Radios

`--radius-sm 0.375rem` · `--radius-md 0.5rem` · `--radius-lg 0.75rem` · `--radius-xl 1rem` · `--radius-2xl 1.5rem` · `--radius-full 9999px`.

**Regla de radios (Firma iWana §3.6, enmienda dueño/CTO 2026-12-08; botón en píldora desde v2.53):** escala «Actual unificada»: `2xl` (24 px) = superficies (cards, paneles, KPI, tablas, menús, modales, avisos, toast) · `xl` (16 px) = controles (campos, segmentado y su pista, ítems de menú y de sidebar, tooltip; `Button` `bare`) · `lg` (12 px) = ítems internos de una pista · `sm` = checkbox, `kbd`, enlace en línea · `full` = **botones con rótulo o de icono**, filtros de periodo, badges, chips y avatares. `md` (8 px) queda fuera de la escala por rol; el código existente migra por ola. Detalle y valores en el [contrato DS del lenguaje visual único](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §2.1 y §3.1; bajo `AuthPremiumShell` el botón fija `rounded-xl` (excepción de acceso, §3.1).

## Borde de campo

`--color-line-field` (reposo) y `--color-line-field-hover` (hover) los usan solo `Input`, `Select`, `Textarea` y el trigger de `DatePicker`; casilla, interruptor y pistas siguen en `line-control`. En claro quedan bajo 3:1 (1.4.11): riesgo aceptado por el dueño, no se declara conforme; en oscuro cumplen. Valores, contrastes y gate U4 (`gray-N` solo dentro de estos tokens) en el [contrato DS](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §2.2 y §7 riesgo 306. Nunca escribas `gray-300` en una pantalla.

## Sombras (única técnica de profundidad)

| Token | Rol |
| --- | --- |
| `--shadow-iwana-soft` (v2.53) | Superficie en reposo con borde `border-line`: `Card`, `MetricCard`, `PulseStrip`, `DataListItem`, tabla |
| `--shadow-iwana-rest` | Reposo de elementos pequeños: casilla activa de segmentado y `Tabs pill`, `FormActionBar` en flujo, `Button primary` |
| `--shadow-iwana-active` | Foco / edición / elemento en curso |
| `--shadow-iwana-overlay` | Dropdown, popover, modal, side-peek, toast |
| `--shadow-iwana-stuck` (contrato DS v1.7) | Solo la barra de acciones de formulario mientras está fijada abajo (sombra hacia arriba) |
| `-card` / `-lg` / `--shadow-iwana` | **Deprecados** (siguen definidos hasta migrar su último consumidor); no usar en código nuevo. `soft` ya no lo está |

Roles y valores en el [contrato DS del lenguaje visual único](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §2.3 (v2.53: `soft` vuelve a ser vigente). Foco: token único `--color-focus` (`iwana-primary`, anillo de 2 px); el lima no es foco (§2.4).

Toda sombra deriva de `iwana-primary` (`color-mix`). Glass (`.iwana-glass`) es excepcional: overlays, drawers, controles flotantes — nunca tablas ni formularios.

## Utilidades del sistema (existen en `globals.css`)

`.iwana-glass` · `.iwana-gradient` (135deg primary→secondary — **solo progreso**) · `.iwana-text-gradient` · `.font-thin-exo` · `.portal-eyebrow` · `.portal-eyebrow-muted` · `.portal-input-surface`.

## Divergencias conocidas (no citar como si no existieran)

1. `packages/ui/src/tokens/` (`iwanaColors`, `iwanaSpacing`, `iwanaTypography`) se retiró el 2026-11-08 (spec `2026-11-08-ui-tokens-fuente-unica-spec.md`, D1): no hay tokens en TypeScript. Si reaparece un espejo TS de los tokens en código, es hallazgo de deriva (P2) — **manda `globals.css`**.
2. `Login-prototipo.html` usa una config antigua (lima como `primary`, dark `#181818` plano) — no es canónica; ver `prototype-map.md`.
3. **Lima como texto en oscuro — conflicto abierto.** ADR-056 §2 (regla 2) fija `iwana-secondary-400` o más claro; el código usa además `dark:text-iwana-secondary` (lima base), entre otros sitios en el icono activo del aside de `apps/web/src/components/layout/Sidebar.tsx`, y la receta #1 de `firma-elements.md` lo refleja. La decisión —alinear el código o enmendar la regla— es de DS-OWNER; no la resuelvas en una pantalla. En código nuevo sigue el ADR.

Los tokens `--chart-1..4` ya existen (alias de la escala de marca; ADR-112): su fuente y su guía de uso están en `core-components`.
