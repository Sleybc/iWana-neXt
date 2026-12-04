# Contrato DS: primitive `Textarea` de `@iwana/ui` (v1.0)

- Dueño: ds-owner. Implementa: fe-platform. Origen: F-17, ola D6 de `docs/plans/2026-12-04-adr120-deuda.md`; deuda registrada en `INFORME-MOD00-PERMISO-UNICO-v1.0.md` (tabla de deuda baja: «`@iwana/ui` no tiene Textarea»).
- Estado: congelado el 2026-12-04. Un cambio no aditivo se versiona y se notifica a fe-platform y sr-qa vía el orquestador; uno aditivo (variante o estado nuevo) se anota en el changelog del DS.
- Justificación (por qué no se compone con lo existente): `Input` envuelve `<input>`, y `FormField` + `<textarea>` crudo deja el estilo en cada pantalla. Hoy hay 71 `<textarea>` crudos en 52 archivos de `apps/portal` y 2 archivos en `apps/web`; el portal los estiliza con `portalTextareaClassName` (`apps/portal/src/components/shared/portal-ui.tsx`) y la consola web con una cadena repetida, y ambos reimplementan a mano la etiqueta, el error, `aria-invalid` y `aria-describedby`.

## 1. Anatomía

```
<div containerClassName>           flex flex-col gap-1.5 w-full (igual que Input)
  <label htmlFor>                  opcional; con indicador * si requiredIndicator
  <textarea>                       control
  <p id=…-error role="alert">      solo con error
  <p id=…-helper>                  solo sin error; helperText
  <p id=…-count aria-live>         solo con showCount
</div>
```

Archivo: `packages/ui/src/components/Textarea.tsx`, con `'use client'`, `forwardRef` y `displayName`, igual que `Input.tsx`. Exportar `Textarea` y `TextareaProps` desde `packages/ui/src/index.ts`, y actualizar el inventario y la lista «Lo que NO existe hoy» de `core-components` en el mismo cambio.

## 2. API

`TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement>`; todo lo nativo pasa al `<textarea>` (`rows`, `maxLength`, `name`, `value`, `onChange`, `onBlur`, `readOnly`, `disabled`, `required`, `placeholder`, `autoComplete`, `ref`).

| Prop | Tipo | Valor por defecto | Regla |
|---|---|---|---|
| `label` | `ReactNode` | — | Igual que `Input`: `<label htmlFor>` visible. Sin `label`, el consumidor da `aria-label` o `aria-labelledby` (obligatorio). |
| `helperText` | `ReactNode` | — | Se oculta cuando hay `error` (igual que `Input`). |
| `error` | `ReactNode \| undefined` | — | Es el mensaje, no el objeto de `react-hook-form`. Con `error`: `aria-invalid="true"` y borde de error. |
| `requiredIndicator` | `boolean` | `false` | Solo pinta el `*` (`aria-hidden`). La obligatoriedad semántica es `required` nativo. |
| `containerClassName` | `string` | — | Solo el contenedor externo. |
| `showCount` | `boolean` | `false` | Pinta el contador `{n}/{maxLength} caracteres`. Exige `maxLength`: sin él no pinta nada. Cuenta `value.length` (controlado) o lo leído del nodo en `onInput` (no controlado, usa `defaultValue` como inicial). |
| `className` | `string` | — | Se mezcla al final con `cn` sobre el control. Sin `style` ni valores de marca en bruto. |

Decisiones:

- `rows` por defecto 3 (el valor dominante en los usos actuales; `min-h-24` evita colapsar).
- `resize-y` solo; `resize-none` no se ofrece como prop. Si una pantalla lo necesita, `className`.
- `id`: `id ?? useId()`. Los ids internos son `${id}-error`, `${id}-helper` y `${id}-count`.
- No se añade `variant` ni `size`: `Input` no los tiene. Añadirlos después es aditivo.
- No auto-crece (`field-sizing`) en v1.0.

## 3. Estados requeridos

Las clases del control salen de `Input.tsx` para que ambos se vean hermanos. No se introducen tokens ni hex.

| Estado | Comportamiento |
|---|---|
| Default | `w-full min-h-24 rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900`; oscuro: `dark:border-iwana-neutral-600 dark:bg-dark-surface-3 dark:text-white dark:placeholder:text-gray-400`. `transition-colors duration-200`. |
| Hover | `hover:border-gray-400 dark:hover:border-gray-500` (solo en default, no en error, readOnly ni disabled). |
| Focus | `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-iwana-primary focus-visible:border-transparent dark:focus-visible:ring-iwana-primary-300` (el mismo de `Input`). No usar `interactiveFocusClassName`: añade `ring-offset` y no coincide con el campo hermano. |
| Active | Sin estilo propio (control de texto). |
| Error | `border-red-500 dark:border-red-500 focus-visible:ring-red-500`; mensaje con `role="alert"` y clases `text-xs text-iwana-error-700 dark:text-red-300`, con el mismo icono que `Input`. |
| Disabled | `disabled` nativo. `cursor-not-allowed border-gray-200 bg-gray-50 text-gray-500 placeholder:text-gray-400`; oscuro: `dark:border-dark-border dark:bg-dark-surface-3 dark:text-gray-400`. Sin hover. |
| ReadOnly | `readOnly` nativo; sigue enfocable y seleccionable (a diferencia de `disabled`). `border-gray-200 bg-gray-50 text-gray-900`; oscuro: `dark:border-dark-border dark:bg-dark-surface-2 dark:text-white`. Sin hover; el foco sí se ve. Sin `required` efectivo. |
| Loading | No aplica al control. El envío en curso lo expresa `disabled` o `readOnly` del consumidor (pasa por ejemplo en los dos diálogos de la consola web, que usan `disabled={isSubmitting}`). |
| Skeleton | No aplica: lo da `SkeletonBlock` en la pantalla que carga el valor. |
| Empty | Un campo vacío es el estado default con `placeholder`. El `placeholder` nunca sustituye al `label`. |
| Success | No aplica (no hay validación positiva por campo; lo cubre `FormStatus` del formulario). |
| Contador | `text-right text-xs text-gray-500 dark:text-gray-400`, `aria-live="polite"`. Al llegar a `maxLength`, el texto pasa a `text-iwana-error-700 dark:text-red-300` sin cambiar el mensaje. |

Contraste (calculado sobre los tokens de `packages/ui/src/styles/globals.css`, por valor aproximado: verificar con la herramienta de contraste del repo al implementar):

| Par | Mínimo | Resultado |
|---|---|---|
| Texto `text-iwana-error-700` sobre blanco | 4,5:1 (texto) | ≈ 4,8:1, cumple |
| Borde `border-red-500` sobre blanco | 3:1 (componente, 1.4.11) | ≈ 3,8:1, cumple |
| Ayuda y contador `text-gray-500` sobre blanco | 4,5:1 | ≈ 4,8:1, cumple |
| Borde oscuro `iwana-neutral-600` sobre `dark-surface-3` | 3:1 | ≈ 4:1, cumple (el comentario del bloque oscuro de `globals.css` ya prohíbe `dark-border` aquí, 1,06:1) |
| Texto de error `text-red-300` sobre `dark-surface-2/3` | 4,5:1 | > 7:1, cumple |

Si fe-platform mide un valor por debajo del mínimo, es hallazgo bloqueante antes de exportar.

## 4. Accesibilidad

- `label` enlazado por `htmlFor`/`id`.
- `aria-invalid="true"` solo con `error`; si no, el atributo se omite (como `Input`).
- `aria-describedby` = id del error (o del helper) + id del contador + el `aria-describedby` del consumidor, deduplicado y en ese orden. Reusar la lógica `mergeAriaDescribedBy` de `Input.tsx` extrayéndola a un helper compartido, sin duplicarla (cambio no funcional en `Input`).
- El error usa `role="alert"` (igual que `Input`); el contador usa `aria-live="polite"`. El contador no repite el límite en cada pulsación para lectores de pantalla más allá de `aria-live`; no se usa `aria-live="assertive"`.
- `maxLength` nativo impide pasar del límite; el contador es informativo, no la única barrera.
- Foco visible en teclado en todos los temas. `readOnly` conserva el foco; `disabled` no.
- Texto visible en español, sentence case.

## 5. Pruebas mínimas (`Textarea.spec.tsx`)

1. Render con `label`: `getByLabelText` encuentra el control.
2. `error`: `aria-invalid="true"`, mensaje con `role="alert"`, y `aria-describedby` incluye `${id}-error`; sin `error` no hay `aria-invalid`.
3. `helperText` se oculta con `error`.
4. `aria-describedby` del consumidor se fusiona sin perder el interno ni duplicar.
5. `showCount` con `maxLength`: cuenta controlada y no controlada; sin `maxLength` no pinta contador.
6. `disabled` y `readOnly`: el primero no es enfocable, el segundo sí, y ambos exponen el atributo.
7. `ref` llega al `<textarea>` (necesario para `react-hook-form` y `useDeferredInitialFocus`).

## 6. Migración en esta ola (solo archivos ADR-120, bajo riesgo)

Cada uno sustituye `<label>` + `<textarea>` + párrafos de error/ayuda por `<Textarea>` y conserva `id`, `name`, `rows`, `maxLength` y los handlers. Ningún texto visible cambia.

| Archivo | Campo | Uso | Notas |
|---|---|---|---|
| `apps/portal/src/components/settings/AccessControlSettingsClient.tsx` | `purpose` (finalidad del perfil) | Nota de permisos | Hoy dentro de `Controller`: pasar `field.ref` como `ref`; `required` como en la rama actual; `helperText` con los textos `purposeFieldHelp*`; `error` con el mensaje. `aria-describedby` actual (`helpId errorId`) lo produce la primitive. |
| `apps/portal/src/components/settings/OperatorContractProfileSection.tsx` | `otherConditions` («Otras condiciones») | Plantilla de contrato | `{...register('otherConditions')}` pasa tal cual; `disabled`, `rows={4}` y `maxLength={10_000}` se conservan. |
| `apps/web/src/components/tenants/AdminRecoveryDialog.tsx` | `reason` («Motivo de la recuperación») | Motivo | `ref={reasonRef}` (foco inicial) debe seguir llegando al control. El párrafo «Entre N y M caracteres… Ahora: n» pasa a `helperText` (con `aria-live` por ser texto vivo; ver nota). |
| `apps/web/src/components/tenants/AdminContainmentDialog.tsx` | `reason` («Motivo de la acción») | Motivo | Igual que el anterior, y su `error` pasa a la prop `error` de la primitive en vez de un `aria-describedby` armado a mano. |

Nota sobre el texto vivo de los diálogos web: ese párrafo cambia con cada pulsación y hoy tiene `aria-live="polite"`. La primitive no lo añade al `helperText`; fe-platform lo conserva envolviendo el contenido de `helperText` en un `<span aria-live="polite">`, o se rechaza la migración de ese archivo si la prueba existente (`AdminRecoveryDialog.spec.tsx`, `AdminContainmentDialog.spec.tsx`, que usan `getByLabelText('Motivo de la recuperación')`) cambia de comportamiento.

Fuera de esta ola (no migrar):

- `apps/portal/src/components/billing/**` y `apps/portal/src/components/layout/NotificationBell.tsx`: otra sesión los edita.
- Los 47 archivos restantes del portal (52, menos 3 de billing excluidos y 2 migrados aquí) (inventario, agenda, CRM, comercial, privacidad, red, operaciones, aseguramiento): no son archivos de ADR-120 y se consolidan en una ola posterior, con `portalTextareaClassName` retirado cuando llegue a cero usos. `SubscriberLifecycleDialog.tsx` y `SubscriberStatusTransitionDialog.tsx` ya tienen el patrón de contador `{n}/500 caracteres` y son los primeros candidatos de esa ola.
- Gate de consolidación (propuesto, no activado): cuando `portalTextareaClassName` quede sin usos, retirarlo de `portal-ui.tsx`.

## 7. Cambio visual que debe conocer el orquestador

El portal pasa del radio `rounded-2xl` de `.portal-input-surface` al `rounded-xl` de `Input`, y pierde la sombra `shadow-sm` y el `ring-offset`. Es coherencia con `Input` por decisión del DS, no un token nuevo. Si el CTO prefiere conservar `rounded-2xl` en el portal, es un cambio de lenguaje visual global y no entra por el carril rápido.

## 8. Changelog

- v1.0 (2026-12-04): contrato inicial.
