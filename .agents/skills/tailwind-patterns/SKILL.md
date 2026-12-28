---
name: tailwind-patterns
description: "Mecánica de Tailwind v4 CSS-first: clases, variantes con CVA, modo oscuro, contraste del lima y el gate ui-reuse; cita los tokens, no los define. Usar cuando se escriben clases o variantes, o falla ui-reuse. No usar para definir tokens o primitives (→ core-components) ni para decidir el aspecto (→ iwana-identity-ui-review)."
---

# Tailwind v4 en iWana neXt

CSS-first: no hay `tailwind.config.js` y no se crea. Los tokens viven en el bloque `@theme { … }` de
`packages/ui/src/styles/globals.css`, que cada app importa en su layout raíz. Los define
`core-components`; aquí solo se citan por nombre.

## Antes de escribir una clase

1. **¿Lo hace una primitive de `@iwana/ui` o una prop suya?** Úsala. Una clase que pisa el padding, el radio, el color o el alto de una primitive indica que falta una variante: pídela, no la fuerces.
2. **¿Hay token?** Úsalo. Un valor arbitrario queda para medidas de layout (`max-w-[…]`, `grid-cols-[…]`) y con una razón.
3. **¿Ya se repite en dos sitios?** Pasa a una primitive o a una utility de `globals.css`, no a una constante `*ClassName`.

## Lo que falla en las pruebas

`src/architecture/ui-reuse.arch.spec.ts` corre en `apps/portal`, `apps/web` y `packages/ui` (contrato
DS `2026-12-08-lenguaje-visual-unico-ds-contrato.md` §4.5). Un archivo nuevo entra con cero:

| Regla | Rechaza |
| --- | --- |
| U1 (apps) | `<button>`, `<input>`, `<select>`, `<textarea>`, `<table>` y casillas nativas |
| U2 (apps) | `role="tablist"`, `dialog`, `menu`, `listbox` o `combobox` a mano |
| U4 (apps y `packages/ui`) | hex, `h-[…]`, `min-h-[…]`, `rounded-[…]`, `shadow-[…]`, `gray-N` y la paleta cruda de estado (`red-600`, `amber-50`…) |
| U5 (apps) | declarar o importar constantes `*ClassName` |

La línea base solo baja, con `pnpm ui:baseline`. Una excepción va en `ui-reuse.exceptions.json` con
veredicto de `ds-owner` y vencimiento. El gate no ve clases armadas con variables ni un `cva()` local:
que pase no prueba que la pantalla use bien el sistema.

## Contraste del lima

- Sobre fondo claro, `iwana-secondary` no pasa AA como texto ni como icono: solo decora (fondos, bordes, barras).
- Texto con acento sobre blanco o `iwana-surface-soft`: `iwana-secondary-700`.
- Sobre `iwana-primary-50`: `iwana-secondary-800`. Sobre otro fondo tintado, mide el par antes de usar `-700`.
- Sobre `dark-surface-*` se invierte: `iwana-secondary-400` o más claro (ADR-056 §2).

Las relaciones medidas están en el comentario que precede a `@theme` en `globals.css`.

## Mecánica

- **Clases completas.** Tailwind solo genera lo que encuentra escrito entero en las rutas `@source` de `globals.css`. `bg-${tono}-500` no se genera: usa un mapa de clases completas.
- **`cn`** (`packages/ui/src/lib/utils.ts`) combina clases y resuelve choques; la última gana. Una escala nueva de sombra o de tamaño de texto se declara también ahí, o `tailwind-merge` la toma por un color y la descarta.
- **Variantes** con `cva`, solo en `packages/ui`. Modelo: `Badge.tsx`. Una pantalla no declara su propio `cva`.
- **Modo oscuro** con el prefijo `dark:` y los tokens `dark-surface*` y `dark-border*`. La variante depende de la clase `.dark` en `<html>`, no de `prefers-color-scheme`.
- **Móvil primero.** Un breakpoint se justifica por el contenido. Hover, foco, deshabilitado y carga se resuelven a la vez que el estado normal, y ninguno depende solo del color.
- `iwana-glass` y `backdrop-blur`, solo en capas sobre el contenido; nunca en tablas, formularios ni paneles.
