# PROMPT — TRANSVERSAL · Lenguaje visual único, ola 0 (base)

**Versión:** 1.1 · **Fecha:** 2026-12-11 (v1.0: 2026-12-08) · **Emitido por:** AI-EM-ARCH
**Plan:** [`docs/plans/2026-12-08-lenguaje-visual-unico.md`](../plans/2026-12-08-lenguaje-visual-unico.md) v1.1 · **Contrato congelado:** [`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) **v2.32** (Aprobado; v2.32 incorpora la enmienda de B5)

## Entradas

`AGENTS.md`; el plan (bloques, orden, dispatch); el contrato §2 (tokens), §3 (recetas), §4 (reutilización), §5 (convergencia); la lámina [`docs/prototipo/prototipo_lenguaje_visual_unico.html`](../prototipo/prototipo_lenguaje_visual_unico.html) como referencia visual; `packages/ui/src/styles/globals.css`; `packages/ui/src/components/*`.

## Bloques

### B0 — Línea base (`gate-verifier`)
Corre en serie y sin caché los tests de `@iwana/ui`, `@iwana/portal` y `@iwana/web`. Crea `docs/informes/INFORME-TRANSVERSAL-LENGUAJE-VISUAL-UNICO-v1.0.md` con la sección «Línea base» (suites, tests, skipped, cobertura por paquete) y copia la tabla al plan.

### B1 — Tokens y primitives (`fe-platform`)
1. Añade a `globals.css` el bloque §2.11 tal cual (tokens nuevos y cambiados, claro y `.dark`). No borres tokens que aún tengan consumidores; márcalos `/* deprecado: contrato 2026-12-08 §5 */`.
2. Aplica las recetas §3 a los primitives existentes: `Button`, `Input`, `Select`, `Textarea`, `DatePicker`, `MultiSelect`, `FormField`, `Card`, `Alert` (+ `placement="page"`), `Badge`, `MetricCard` (anatomía única de §3.5, v2.17), `DropdownMenu`, `Popover`, `Dialog`, `Tabs` (`variant="underline"`), `ProgressMeter` (pista con `border-line-control` y relleno oscuro único `--chart-1`, §3.5bis v2.28), `StackedBar`, `PulseStrip`, `AttentionQueue` (§3.33) y `SearchHighlight` (§3.38). Foco único `--color-focus` en `interactiveFocusClassName`.
3. Retira `Button size="lg"` y las alturas `h-14`/`h-12` de primitives; actualiza los llamadores solo lo necesario para compilar y lístalos en el informe.
4. Cierra G3 en el informe: qué compiló, qué primitive cambió de API y qué quedó para la ola 1.
No crees primitives nuevos (son de la ola 1) ni migres pantallas.

### B2 — Gate de reutilización (`sr-qa`)
Implementa §4.5: motor único, `ui-reuse.arch.spec.ts` en `apps/portal/src/architecture/`, `apps/web/src/architecture/` y `packages/ui/src/architecture/`, `ui-reuse.baseline.json` con ratchet (falla si sube y si baja sin actualizar), `ui-reuse.exceptions.json` y el script `pnpm ui:baseline` (se niega a subir números). Enciende U2, U4, U5 y U1 para `<button>`, `<input>`, `<select>`, `<textarea>`; `<table>` y checkbox quedan apagadas hasta la ola 1. Mide U3 y U6 y deja el conteo en el informe.

### B3 — Regresión (`sr-qa`)
Ajusta specs de primitives y E2E que dependan de clases, radios, alturas o sombras. Cada spec modificada cita la regla del contrato que la motiva. Corre el humo E2E de portal y web.

### B4 — Revisión de pruebas (`test-change-reviewer`)
Clasifica cada spec modificada en B1 y B3: ajuste exigido por el contrato o posible regresión oculta.

### B5 — Veredicto visual (`ds-owner`)
Con el dev server levantado, compara Inicio y una ficha de suscriptor reales con la lámina, en claro y oscuro. Review P0-P3; un P0/P1 devuelve la ola a B1.

### B6 — Gates (`gate-verifier`)
Lint, typecheck y tests de los tres paquetes con `--filter`, conteo real contra B0, `Cached: 0`. Resultado al informe.

## Restricciones

- El contrato está congelado. Un valor que no compila o rompe AA → `[BLOQUEO]` y parar.
- Sin estilos locales nuevos en `apps/`; sin cambios de backend, API ni datos; sin PII.
- Pruebas en serie, `--maxWorkers=2` como máximo.
- No commitear desde los bloques: el orquestador commitea la ola al cerrar B6.

## Stop

La ola cierra cuando B6 está en verde sin bajar la línea base, B4 no deja ajustes sospechosos abiertos y B5 no deja P0/P1.

## Salida

Cada bloque reporta archivos tocados con ruta, conteo real de pruebas, deuda nueva por severidad y qué no verificó.
