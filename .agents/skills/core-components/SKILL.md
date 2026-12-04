---
name: core-components
description: "API e inventario real de @iwana/ui y criterios para nuevas primitives; dueña única de los tokens. Usar cuando se crea o cambia una primitive de packages/ui o se define un token. No usar para estilos de una pantalla (→ tailwind-patterns) ni para su aspecto visual (→ iwana-identity-ui-review)."
---

## Inventario real de @iwana/ui (verificado 2026-11-29)

> Fuente única: `packages/ui/src/index.ts` (172 exportaciones públicas: 103 valores y 69 tipos). Importar solo desde `@iwana/ui`; el paquete expone además `@iwana/ui/styles/globals.css` y `@iwana/ui/chart` (`ChartPlot`, único módulo con Recharts; en las apps solo por `import()` dinámico vía `PortalChart`, ADR-112) (`packages/ui/package.json`). Si este inventario discrepa de `index.ts`, manda `index.ts`.

### Componentes (por archivo de `packages/ui/src/components/`)

| Archivo | Exportaciones públicas |
|---|---|
| `Alert.tsx` | `Alert`, `AlertTitle`, `AlertDescription`, `alertVariants` |
| `Avatar.tsx` | `Avatar` (más `getInitials`, reexportada de `@iwana/shared`) |
| `Badge.tsx` | `Badge`, `badgeVariants` |
| `Button.tsx` | `Button`, `buttonVariants` |
| `Calendar.tsx` | `Calendar` |
| `Card.tsx` | `Card` (variantes `default`, `glass`, `outline`), `CardHeader`, `CardTitle`, `CardContent`, `CardFooter` |
| `Chart.tsx` | `Chart`, `ChartSkeleton` (tipos `ChartProps`, `ChartPlotProps`, `ChartPoint`, `BarSeries`, `LineSeries`…; contrato `docs/specs/2026-11-17-portal-graficas-ds-contrato.md`) |
| `CheckboxCard.tsx` | `CheckboxCard` |
| `DatePicker.tsx` | `DatePicker` |
| `Dialog.tsx` | `Dialog`, `DialogTrigger`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogClose` |
| `EmptyState.tsx` | `EmptyState` (contrato `docs/specs/2026-11-21-web-portal-dashboard-consolidacion-ds-contrato.md` §5.3) |
| `ErrorState.tsx` | `ErrorState` (mismo contrato §5.2) |
| `DropdownMenu.tsx` | `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuHeader`, `DropdownMenuItem`, `DropdownMenuSeparator`, `dropdownMenuItemVariants` |
| `FormField.tsx` | `FormField` |
| `FormSection.tsx` | `FormFieldset`, `FormPanel`, `FormSectionTitle` |
| `FormStatus.tsx` | `FormStatus` |
| `Input.tsx` | `Input` |
| `MetricCard.tsx` | `MetricCard`, `metricCardVariants` (mismo contrato §3) |
| `ModalLayer.tsx` | `ModalLayer`, `overlayEdgeClassName` |
| `MultiSelect.tsx` | `MultiSelect` |
| `OperationalSidePeek.tsx` | `OperationalSidePeek` |
| `OtpInput.tsx` | `OtpInput` |
| `Popover.tsx` | `Popover`, `PopoverTrigger`, `PopoverContent` |
| `ProgressMeter.tsx` | `ProgressMeter` |
| `RadioCardGroup.tsx` | `RadioCardGroup` |
| `SearchHighlight.tsx` | `SearchHighlight`, `SearchSnippetPill`, `parseSearchHighlight` |
| `SectionAccordion.tsx` | `SectionAccordion` |
| `SectionHeader.tsx` | `SectionHeader` |
| `Select.tsx` | `Select` |
| `ShellSearchSheet.tsx` | `ShellSearchSheet` |
| `StackedBar.tsx` | `StackedBar` (tipos `StackedBarSegment` con `emphasis` opcional, `StackedBarProps`; mismo contrato §5.4–§5.5) |
| `PulseStrip.tsx` | `PulseStrip` (tipos `PulseCellData`, `PulseDeltaTone`, `PulseStripProps`; contrato de consolidación v1.3 §7bis.2; `linkComponent` lo pasa la app) |
| `AttentionQueue.tsx` | `AttentionQueue` (tipos `AttentionRow`, `AttentionSeverity`, `AttentionQueueProps`; mismo contrato §7bis.3) |
| `Textarea.tsx` | `Textarea` (tipo `TextareaProps`; contrato `docs/specs/2026-12-04-ui-textarea-contrato.md`: `label`, `helperText`, `error`, `requiredIndicator`, `showCount` con `maxLength`; `rows` 3 por defecto; acepta `ref`) |
| `Tabs.tsx` | `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`, `tabsTriggerVariants` |
| `Tone.ts` | `toneSurfaceVariants`, `toneTextVariants`, `toneFillVariants` (con `emphasis`, v1.1 §5.5), `toneMutedTextVariants` (v1.1 §2.1), tipos `Tone` y `FillEmphasis` (mismo contrato §2) |
| `ThemeProvider.tsx` | `ThemeProvider`, `useTheme` |
| `ThemeToggle.tsx` | `ThemeToggle` |
| `auth/AuthPremiumShell.tsx` | `AuthPremiumShell` |
| `auth/AuthBrandHeader.tsx` | `AuthBrandHeader` |
| `auth/auth-form-styles.ts` | 16 constantes `AUTH_FORM_*_CLASS` (clases del formulario de autenticación) |

Los tipos (`*Props`, `AvatarSize`, `AvatarVariant`, `FormStatusState`, `ModalLayerAlign`, `MultiSelectOption`, `RadioCardOption`, `RadioCardOptionBase`, `SearchHighlightSegment`, `SelectOption`, `SectionAccordionItemProps`, etc.) salen del mismo archivo que su componente.

### Utilidades, hooks y providers (fuera de `components/`)

| Origen | Exportaciones públicas |
|---|---|
| `lib/utils.ts` | `cn` |
| `lib/aria.ts` | `mergeAriaDescribedBy` (interno; lo usan `Input` y `Textarea`, no sale del barrel) |
| `focus.ts` | `interactiveFocusClassName`, `headerIconControlClassName` |
| `skeleton.tsx` | `SkeletonBlock` |
| `hooks/use-deferred-initial-focus.ts` | `useDeferredInitialFocus` (más los tipos `DeferredFocusCleanup`, `DeferredFocusEligibility`, `DeferredFocusScheduler`) |
| `theme-bootstrap.ts` | `THEME_STORAGE_KEY`, `THEME_BOOTSTRAP_SCRIPT`, `resolveThemeFromStorage`, `applyHtmlThemeClass`, tipo `ThemeName` |

### Lo que NO existe hoy

No importar nada de esta lista desde `@iwana/ui`: `Checkbox` suelto (existe `CheckboxCard`), `Toast`, `Table`, `Sidebar`, `PageHeader` (existe `SectionHeader`), `Stack`, `Inline`, `Container`, `Section`, `Text`, `Heading`, `Label`, `Modal` (existen `Dialog` y `ModalLayer`). Las primitives del portal (`PortalPanel`, `PortalAlert`, `PortalEmptyState`, `PortalSkeletonBlock`) viven en `apps/portal/src/components/shared/portal-ui.tsx`, no en `@iwana/ui`. Sus contratos de densidad (dueño `ds-owner`) viven en `docs/specs/2026-11-10-mod05-ficha-suscriptor-estilo-uisp-ux.md` §8:

- v1.0 (2026-11-10, §8.1–8.5) — `PortalPanel density="dense"` y `PortalFieldRow`/`PortalFieldList` (aditivo, D1 MOD05).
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
|---|---|
| Tokens vivos (Tailwind 4 CSS-first) | `packages/ui/src/styles/globals.css`, bloque `@theme { … }` |
| Escalas de marca: primario `--color-iwana-primary-*`, secundario `--color-iwana-secondary-*`, neutral `--color-iwana-neutral-*` | bloque `@theme` |
| Superficie y semánticos (`--color-iwana-background`, `-foreground`, `-success`, `-warning`, `-error`); escalas `--color-success-*`, `--color-error-*` y `--color-warning-*` (U-5, G0-4 2026-11-21) | bloque `@theme` |
| Radios (`--radius-sm` a `--radius-full`) | bloque `@theme` |
| Superficies y bordes oscuros (`--color-dark-surface*`, `--color-dark-border*`) | bloque `@theme` |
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

### Formularios

- `Checkbox` (hoy solo existe `CheckboxCard`)

`Button`, `Input`, `Select`, `FormField`, `Card`, `Badge`, `Alert` y `EmptyState` salieron de esta lista porque ya se exportan: estan en el inventario. El esqueleto de carga existe como `SkeletonBlock`, no como `Skeleton`.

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

`variant`: `primary` (por defecto), `lime`, `secondary`, `outline`, `ghost`, `destructive`, `softDestructive`, `link`. `size`: `sm`, `default`, `lg`, `icon`; no existe `md`. `loading` deshabilita el boton y marca `aria-busy`.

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
