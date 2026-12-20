# Elementos de firma iWana — recetas

Los 9 rasgos que hacen una pantalla reconocible como iWana **sin logo**. Fuente: `docs/specs/2026-07-12-firma-iwana-diseno-visual-design.md` §3 (dirección visual vigente, aprobada). **Regla de cierre: toda pantalla nueva exhibe ≥2 de estos elementos con función real** (no decorativa).

Postura de la marca: **visualmente sobrio, interactivamente denso**. El color comunica significado (estado, avance, foco, acción); nunca adorno. El ancla diferencial es el dúo **azul noche → lima** como codificación de estado y progreso.

## 1. Barra lima de navegación activa

Ítem activo del sidebar: tinte suave + barra vertical + icono lima; el resto del sidebar atenuado (patrón "dim the sidebar" de Linear).

**Aside vigente (2026-08-11):** blanco / `dark-surface-2`. El navy (`bg-iwana-primary`) está **Superado** — no es receta, no es hallazgo.

```
// aside: bg-white dark:bg-dark-surface-2  (nunca bg-iwana-primary)
// contenedor activo: bg-iwana-surface-soft / dark:bg-dark-surface-3
// indicador: absolute left-0 w-1 h-6 bg-iwana-secondary rounded-r-full
// icono del ítem activo: text-iwana-secondary-700 dark:text-iwana-secondary
// ítems inactivos: text-gray-600 hover:bg-iwana-surface-soft
```

El `dark:text-iwana-secondary` del icono es lo que hace hoy el código; ADR-056 §2 pide `-400` o más claro sobre oscuro. Conflicto abierto: `tokens.md` → «Divergencias conocidas».

## 2. Profundidad por borde y sombra

Borde `border-line` + sombra `soft` en la superficie en reposo (v2.53: la sombra suave de 40 px vuelve a ser vigente); `rest` en elementos pequeños (casilla activa, `Button primary`), `active` para foco/edición/elemento en curso (paso activo de wizard) y `overlay` para superficies flotantes; todas derivadas de `iwana-primary`. Es la **única técnica de profundidad** del sistema (glass es excepción acotada). Clases y valores en el [contrato DS 2026-12-08](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §2.3 (enmienda Firma 2026-12-08 y 2026-12-20).

## 3. Degradado azul→lima solo para progreso

`bg-gradient-to-r from-iwana-primary to-iwana-secondary` (o `.iwana-gradient`) **exclusivamente** en indicadores de avance (barra de progreso con % en lima). Prohibido como fondo decorativo de headers, cards o secciones.

## 4. Par tonal lima de completitud

Badge de éxito/completitud accesible por construcción:

```
bg-iwana-secondary-100 text-iwana-secondary-900   (≈ #EDF8CC / #48531D)
// texto lima suelto: -700 sobre blanco o surface-soft; -800 sobre iwana-primary-50 (tokens.md)
```

## 5. Gramática de 3 estados de workflow

Para acordeones, wizards y checklists (patrón del prototipo de expedientes):

| Estado | Receta |
| --- | --- |
| **Activo** | Borde primario pleno (`border-iwana-primary`, oscuro `iwana-primary-300`; ≥ 3:1, contrato DS v1.7 §3.3) + `shadow-iwana-active` + fondo blanco |
| **Completado** | "Hundido": fondo suave (`bg-gray-50/50`), borde transparente + badge par tonal lima con check |
| **Pendiente** | Neutro (`bg-gray-100 text-gray-500`) con hover que revela acento lima |

## 6. Mono técnico

IDs, SKUs, coordenadas, timestamps y cifras de columnas en `font-mono` (JetBrains Mono) o `tabular-nums`. Evita saltos de layout y señala "dato técnico" al operador.

## 7. Escala tipográfica dual (Exo 2)

Roles *title* (títulos y cifras grandes; la cifra de indicador va en `font-bold`, no en Thin; `.font-thin-exo` queda para titulares de marca) separados de roles *UI* (12–14 px, line-height fijo para densidad operativa). Jerarquía real: h1 > título de panel > cuerpo.

## 8. Badges generativos

Fórmula única — nunca enums crudos visibles:

```
rounded-full bg-{tono}-50 text-{tono}-700        (claro)
dark: bg-{tono}/15                                (oscuro)
// tonos: success/warning/error/info/neutral + par tonal lima para completitud
// en @iwana/ui ya existe <Badge variant="success|warning|error|info|neutral|primary|lime">
```

## 9. Decoración orgánica de costo cero

Blob lima al 5% (`bg-iwana-secondary/5 rounded-full blur-3xl`) o patrón de puntos (`bg-[radial-gradient(...)]`) **solo** en empty states de primera vez, pantallas de auth y superficies de marca. Nunca en vistas operativas de datos.

---

## Reglas semánticas del lima (no negociables)

- Lima **=** avance, éxito, completitud, señal de interacción (nav, progreso, badges tonales, acento). El foco no es lima: token único `--color-focus` ([contrato DS 2026-12-08](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §2.4).
- Lima **≠** botón filled de CTA de página del portal operativo (enmienda CTO 2026-07-23).
- Lima **nunca =** urgencia, prioridad alta, alerta → eso usa las escalas `warning`/`error`.
- Lima **nunca** como fondo base de paneles, toolbars o empty states → el fondo suave es `iwana-surface-soft`.
- Texto lima: `iwana-secondary-700` sobre blanco o `iwana-surface-soft`; `iwana-secondary-800` sobre `iwana-primary-50`, donde `-700` está prohibida como texto (`globals.css`); sobre oscuro, `iwana-secondary-400` o más claro (ADR-056 §2). Tabla por fondo en `tokens.md`.

## Jerarquía de botones

| Nivel | Receta |
| --- | --- |
| Acción principal de página (una por vista) | Azul noche — `<Button variant="primary">` (default CVA) |
| Acciones de sección / submit modal | Azul sólido — `<Button variant="primary">` |
| Secundarias / terciarias | `ghost` / `outline` / `link` (link usa `iwana-secondary-700`) |
| Marca / auth / avance explícito (no default operativo) | `<Button variant="lime">` — API conservada; no es el opener de header/empty del portal |

Todo botón con rótulo o de icono es **píldora** (`rounded-full`) y pesa 600 (v2.53, [contrato DS](../../../../docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md) §3.1); bajo `AuthPremiumShell` fija `rounded-xl` y `font-medium`. Manda el CVA de `packages/ui/src/components/Button.tsx` — verifica las variantes ahí antes de citar; esta tabla no redefine el contrato.

El Manual de identidad (`docs/identity/Manual_Implementacion_Identidad_Iwana.md` §4.1) todavía describe el botón primario como lima. Lo sustituye la enmienda del CTO del 2026-07-23, recogida en la spec Firma §3 → «Reglas semánticas del lima» (viñeta «Jerarquía de botones» y nota «Enmienda CTO 2026-07-23») y en el CVA de `Button`; el Manual sigue sin actualizarse. No cites el Manual para la jerarquía de botones.
