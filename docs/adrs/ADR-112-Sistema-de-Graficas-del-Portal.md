# ADR-112: Sistema de gráficas del portal (Recharts tras un wrapper de `@iwana/ui`)

**Versión:** 1.1 (enmienda de D5 y D6; ver §6)
**Estado:** Aprobado
**Aprobación:** CTO, 2026-11-17 · enmienda v1.1: dueño/CTO, 2026-12-11
**Fecha:** 2026-11-17 · v1.1: 2026-12-11
**Autor:** Claude Code (AI-EM-ARCH) · **Ejecución:** AI-DS-OWNER (tokens y API del wrapper), AI-FE-PLATFORM (peso del bundle; resultado en §6)
**Módulos:** `packages/ui` · `apps/portal` (MOD02 inicio; reutilizable por los demás)
**Origen:** decisión D3 de [`2026-11-16-portal-dashboard-pulso-y-atencion-direccion.md`](../specs/2026-11-16-portal-dashboard-pulso-y-atencion-direccion.md) · [Firma iWana](../specs/2026-07-12-firma-iwana-diseno-visual-design.md) §4/Fase 3 ítem 3.1 y §8 (dependencia nueva exige ADR)

## 1. Contexto

El inicio del portal no tiene ninguna serie temporal. La dirección «Pulso y atención» pide una tendencia con tres series (suscriptores, recaudo, casos). La Firma iWana ya fijó la dirección —Recharts envuelto en un `Chart`, tema por variables `--chart-*`— pero la dejó pendiente de ADR. Hoy no existe librería de gráficas ni tokens `--chart-*` en `packages/ui/src/styles/globals.css`.

Verificado el 2026-11-17 con `npm view recharts`: versión 3.10.1, licencia MIT, peer `react ^19.0.0` (el portal usa `^19.2.0`), 7,4 MB desempaquetado.

## 2. Decisiones

| # | Decisión |
| --- | --- |
| D1 | Se adopta **Recharts 3.x** como única librería de gráficas. Se instala en `packages/ui`, no en las apps. |
| D2 | Las pantallas **no importan Recharts**: consumen un wrapper `Chart` de `@iwana/ui`. Una regla de ESLint lo impide fuera de `packages/ui`. |
| D3 | Color solo por tokens `--chart-1..4` definidos en `globals.css` para claro y oscuro. Valores y contraste (3:1 como objeto gráfico, WCAG 1.4.11) los fija AI-DS-OWNER en su contrato. Lima solo en series de avance. |
| D4 | El wrapper carga con `next/dynamic` (sin SSR): la gráfica no entra en el JS inicial del inicio ni en las pantallas que no la usan. |
| D5 | Tipos admitidos en esta fase: barras agrupadas, líneas, **área de una serie** (`kind="area"`, la gráfica principal de `ChartCard`) y **serie única de indicador** (`Sparkline`). Sin dona, sin radial, sin área apilada multicolor (Firma §5, receta #15). *(v1.1)* |
| D6 | Toda gráfica lleva resumen textual (`role="img"` con `aria-label`) y una tabla alternativa con los mismos datos. Series distinguibles por trazo, no solo por color. **Excepción (v1.1):** `Sparkline` no es gráfica de análisis: no lleva tabla, leyenda, ejes ni tooltip; su dato lo dicen la cifra y la variación de la celda que la contiene, y el plot es decorativo salvo que reciba `ariaLabel`. |
| D7 | Las barras de proporción ya entregadas en CSS (`dashboard-visuals.tsx`) **no** migran a Recharts: no son series. |

## 3. Alternativas descartadas

| Alternativa | Por qué no |
| --- | --- |
| SVG propio, como el del prototipo | Cero dependencia, pero ejes, escalas, tooltips por teclado y redimensionado quedarían a cargo del equipo; la Firma ya eligió Recharts |
| Tremor | Arrastra su propio sistema de estilos; choca con los tokens CSS-first |
| ApexCharts (el de TailAdmin) | No es declarativo en React y ADR-023 limita lo que se toma de TailAdmin |

## 4. Consecuencias

- Dependencia nueva de producción en `packages/ui`: entra en `pnpm audit --prod` y en la revisión de `codebase-cleanup-deps-audit`.
- El wrapper es contrato de DS: cambiarlo exige a AI-DS-OWNER.
- Si el peso del chunk diferido supera lo que AI-FE-PLATFORM acepte al medir el build, se reabre este ADR antes de publicar la gráfica.

## 5. Verificación

| Qué | Cómo |
| --- | --- |
| Ninguna pantalla importa Recharts | Regla ESLint + `grep -r "from 'recharts'" apps/` = 0 |
| La gráfica no entra en el JS inicial | Comparar el tamaño de la ruta `/dashboard` en `next build` antes y después |
| Contraste de series | Tabla de contraste en el contrato DS, en claro y oscuro |
| Accesibilidad | axe en la E2E del inicio, con la gráfica montada |

## 6. Enmienda v1.1 (2026-12-11)

Aprobada por el dueño/CTO el 2026-12-11. Origen: contrato DS [`2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §3.5bis, §4.1 y riesgos 6 y 26; ola 1 del [plan](../plans/2026-12-08-lenguaje-visual-unico.md).

| Cambio | Motivo |
| --- | --- |
| D5 admite el área de una serie | `ChartCard variant="module"` y la gráfica principal del Inicio son un área (§3.3); hoy `Chart` solo dibuja barras y líneas |
| D5 admite la serie única de indicador (`Sparkline`) | Reemplaza `PortalMetricSparkline` (SVG propio, que §3 descarta) en el hueco `visual` de `MetricCard` y `PulseStrip` |
| D6 exime a `Sparkline` de tabla, leyenda, ejes y tooltip | La celda ya dice la cifra y la variación; una tabla por celda duplicaría el dato |

**Condición (D4 y §4):** `Sparkline` entra en el primer viewport del Inicio. Antes de publicarla, AI-FE-PLATFORM mide el chunk diferido de Recharts y el JS de `/dashboard` en `next build`, antes y después de `Sparkline` y de `kind="area"`. Si no acepta el peso, se reabre este ADR. Recharts sigue en `packages/ui` y las pantallas siguen sin importarlo (D1, D2).

**Resultado (2026-12-15, ola 6b1):** `Sparkline` suma 5 KB gzip (+0,7 %) al Inicio, sin chunk nuevo y sin salto; no se reabre el ADR. Medición en el [informe](../informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md), «Medidas del Inicio».
