# INFORME TRANSVERSAL — Lenguaje visual único v1.0

| Campo       | Valor                                            |
| ----------- | ------------------------------------------------ |
| Fase        | TRANSVERSAL · Lenguaje visual único              |
| Plan        | `docs/plans/2026-12-08-lenguaje-visual-unico.md` |
| Contrato    | DS v2.45 (la fase empezó con v2.29)              |
| Fecha       | 2026-12-16                                       |
| Estado      | Vigente (fase cerrada)                           |
| Commit base | `4b5d32784d8d7a36906c552ef869792be8f175e3`       |

## Línea base

Tomada en B0 (ola 0) sobre el árbol tal como estaba, **con cambios sin commitear de otras sesiones** (facturación, contratos CRM, portal). En `apps/portal` están tocadas (`git status --short`, sin `packages/ui` ni `apps/web`):

- `components/crm/subscribers/`: `ChangeContractPlanDialog.tsx`, `CreateContractDialog.tsx`, `CreateContractPageClient.tsx`, `use-contract-plan.ts`, `contract-service-pages.portal.spec.tsx`, `contracts-dialogs.behavior.spec.tsx`, `mod05-deuda-fiscal-ui.portal.spec.tsx`, `stratum-evidence-upload.portal.spec.tsx`
- `components/dashboard/`: `DashboardClient.tsx`, `DashboardClient.spec.tsx`
- `components/shared/portal-ui.tsx`

| Paquete         | Suites          | Tests                                | Skipped | Cobertura | Duración |
| --------------- | --------------- | ------------------------------------ | ------- | --------- | -------- |
| `@iwana/ui`     | 19/19 pasadas   | 201 pasados, 0 fallidos, 201 total   | 0       | no medida | ~13 s    |
| `@iwana/portal` | 498/498 pasadas | 6125 pasados, 0 fallidos, 6126 total | 1       | no medida | ~6 min   |
| `@iwana/web`    | 47/47 pasadas   | 445 pasados, 0 fallidos, 445 total   | 0       | no medida | ~36 s    |

- Rojos preexistentes: ninguno.
- Skipped de `@iwana/portal`: `it.skip('registra una solicitud de baja sin aplicar movimiento inmediato')` en `apps/portal/src/components/inventory/InventoryClient.spec.tsx:3068` (preexistente).
- Cobertura no medida: el script `test` de los tres paquetes es `jest` sin `--coverage`; B0 no corrió `pnpm test:coverage` para no saturar el equipo.
- Última corrida de CI de `main`: run 48819245171 (E2E Web Admin Smoke), success, sobre `Merge remote-tracking branch 'origin/main'`.

Comandos (en serie, uno tras otro; salida `Cached: 0 cached, 2 total` en los tres):

```bash
pnpm exec turbo run test --filter=@iwana/ui     --force --concurrency=1 -- --maxWorkers=2
pnpm exec turbo run test --filter=@iwana/portal --force --concurrency=1 -- --maxWorkers=2
pnpm exec turbo run test --filter=@iwana/web    --force --concurrency=1 -- --maxWorkers=2
```

## B1 — Tokens y primitives (G3 y llamadores tocados)

Ejecutor: fe-platform. Contrato congelado v2.29; no se editó. Todo vive en `packages/ui/src`, salvo un llamador en `apps/web`.

### G3 — qué compiló

**Veredicto G3: cerrado.** §2.11 compila en Tailwind 4.2; los hallazgos cambiaron el mecanismo, no los valores.

- Compilado con `@tailwindcss/postcss` 4.2.1 sobre el `globals.css` real (escanea componentes y apps): salen `shadow-iwana-{rest,overlay,active}`, `ring-focus`, `border-focus`, `border-line{,-subtle,-control}`, `pointer-coarse:*`, `read-only:*`, `group-data-[density=compact]/card:*`, `from-(--chart-1)`/`bg-(--chart-1)` sobre `::-webkit-progress-value` y `::-moz-progress-bar`, y las reglas `.iwana-tabs-fade`. Las variables `--color-line`, `--color-focus`, `--sticky-shadow` y `--color-row-selected` se sobrescriben bien en `.dark` (la utilidad emite `var(--color-*)`).
- **Hallazgo 1 (mecanismo, no valor): las sombras de `@theme` no cambian en `.dark`.** Tailwind 4.2 pone el valor literal de `--shadow-*` en la utilidad, así que redefinir `--shadow-iwana-rest` bajo `.dark` (§2.11 tal como está escrito) no hace nada. Solución que conserva nombres y valores: `@theme { --shadow-iwana-X: var(--iwana-shadow-X) }` y los valores reales en `:root` (claro) y `.dark`. Comprobado: la utilidad emite `--tw-shadow: var(--iwana-shadow-rest)` y compone con el anillo. **ds-owner debe reflejarlo en §2.11** (no es `[BLOQUEO]`: ningún valor cambió).
- **Hallazgo 2: `tailwind-merge` no conoce `shadow-iwana-*`** y los trata como color de sombra (`shadow-iwana-rest` + `shadow-none` convivían). `cn` usa `extendTailwindMerge` con la escala de sombras del sistema.
- **Hallazgo 3: `border-l-*` pierde contra un `border-*` posterior en `twMerge`.** La franja de `Alert` se aplica al final de `cn`.
- **Hallazgo 4: `:read-only` también coincide con `<button>`.** `Select`, `DatePicker` y `MultiSelect` (disparadores de botón) no llevan las clases `read-only:`; viven en una constante aparte (`fieldReadOnlyClassName`, solo para campos editables).

### Primitives cambiadas y cambios de API

| Primitive                                                  | Cambio de API                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`                                                   | Tamaños `sm`, `md` (por defecto), `icon`, `icon-sm`; **se quita la clave `default`**; `lg` queda como alias deprecado de `md` (ver «Pendiente»). `loading` ya no usa `disabled`: `aria-disabled` + `aria-busy` y el clic se bloquea. `outline` es alias de `secondary`. Nueva prop `inline` para `link` en párrafo (sin área táctil). Sin sombra.                                                    |
| `Input`, `Textarea`, `Select`, `DatePicker`, `MultiSelect` | Prop `size` `'sm'\|'md'` (en `Input` se omite el `size` nativo) y `errorOrigin` `'blur'\|'submit'` (`role="alert"` solo si nace al salir del campo; por defecto `blur` en `Input`/`Textarea`/`DatePicker` y `submit` en `Select`/`MultiSelect`, que es como se comportaban). `DatePicker` pasó de `Button` a disparador propio con la caja de campo. El ojo de contraseña es `Button ghost icon-sm`. |
| `FormField`                                                | Props `optional` y `errorOrigin`; usa las piezas internas `lib/field-parts.tsx` (`FieldLabel`, `FieldHint`, `FieldError`).                                                                                                                                                                                                                                                                           |
| `Card`                                                     | Props `density="compact"`, `padding="none"`, `busy`; datos `data-*` para que las partes los lean sin `'use client'`; `CardDescription` nueva; `CardTitle as="h2\|h3\|h4"`; variantes `default`, `soft`, `interactive`, `active`, `danger` (y `glass`/`outline` deprecadas).                                                                                                                          |
| `Alert`                                                    | `info` = alias de `primary`; props `density`, `placement="page"`, `live`, `action`, `onClose`; `alertVariants` ahora devuelve las clases completas (las usa `FormStatus`).                                                                                                                                                                                                                           |
| `Badge`                                                    | Prop `size` `sm`/`md`; `neutral` en tokens; `info` = `primary`.                                                                                                                                                                                                                                                                                                                                      |
| `MetricCard`                                               | Anatomía única §3.5: etiqueta, cifra, fila de variación reservada, descripción y hueco `visual` (`undefined` sin hueco, `null` hueco vacío). Props nuevas `delta`, `visual`, `state="error"` + `onRetry`. `tone` y `emphasized` **se aceptan y se ignoran** (el tono ya no tiñe el fondo). `metricCardVariants` ignora el tono. Estado seleccionado con «(seleccionada)».                            |
| `PulseStrip`                                               | Celda `min-h-48`, fila de variación `h-5` y hueco `h-8` reservados en todas las celdas, `bg-line` + `shadow-iwana-rest`. La variación sale de la pieza interna `lib/delta.tsx` (compartida con `MetricCard`).                                                                                                                                                                                        |
| `ProgressMeter`, `StackedBar`, `Tone.ts`                   | Pista con `border-line-control` sin hex; relleno `--chart-N` (en oscuro `--chart-1` liso); `FillEmphasis` gana `graphic`; el `primary` por defecto se ve en oscuro (`dark:bg-iwana-primary-300`).                                                                                                                                                                                                    |
| `AttentionQueue`                                           | Card con cabecera y contador en `Badge neutral`, una fila por asunto con `Button secondary sm`. `state="error"` nuevo; `labels.action`, `labels.loadError`, `labels.countNoun` y `row.actionLabel` opcionales. El nombre accesible del botón es «{acción}: {asunto}».                                                                                                                                |
| `SearchHighlight`                                          | `mark` con `text-inherit`; `SearchSnippetPill` se queda deprecado con tokens (sigue en `apps/web`).                                                                                                                                                                                                                                                                                                  |
| `DropdownMenu`, `Popover`                                  | Receta de overlay (`rounded-2xl`, `shadow-iwana-overlay`, `dark:bg-dark-surface-3`), ítem `h-8`/44 px táctil con foco interior; `aria-current="page"` resaltado.                                                                                                                                                                                                                                     |
| `Dialog`                                                   | Prop `size` `sm\|md\|lg` y piezas `DialogBody`/`DialogFooter`; sin `size` queda el modo heredado.                                                                                                                                                                                                                                                                                                    |
| `Tabs`                                                     | `variant="underline"` (por defecto sigue la pista); desborde con `data-fade-*` y `scrollIntoView` al enfocar.                                                                                                                                                                                                                                                                                        |
| `interactiveFocusClassName`                                | Un solo foco `--color-focus` (`ring-2` + `ring-offset-2`); nueva `fieldFocusClassName`. `headerIconControlClassName` sin tocar (ola 2).                                                                                                                                                                                                                                                              |
| `auth-form-styles.ts`                                      | Se quitan `h-14` y `!h-14`: campo y botón van en `md` (40 px, 44 px táctil).                                                                                                                                                                                                                                                                                                                         |

Archivos nuevos internos (fuera del barrel): `lib/field.ts`, `lib/field-parts.tsx`, `lib/delta.tsx`. Tokens `deprecado: contrato 2026-12-08 §5`: `--radius-md`, `--shadow-iwana`, `-lg`, `-soft`, `-card` (siguen con consumidores).

### Llamadores tocados

- `apps/web/src/components/users/UserManagementModal.tsx:806`: se quita `size="default"` (la clave ya no existe; el tamaño por defecto es el mismo `md`). Único cambio fuera de `packages/ui`.
- Enmienda v2.32 (a), con la protección levantada por el titular: `apps/portal/src/components/dashboard/DashboardClient.tsx` (botón «Reintentar»: sin `size="lg"` ni `min-h-11`) y su `DashboardClient.spec.tsx` (5 rojos de B3). Detalle en «Enmienda v2.32 (a)».
- Ningún archivo protegido tocado. `pnpm --filter @iwana/web typecheck` y `pnpm --filter @iwana/portal typecheck` pasan.

### Resultado de pruebas

- `@iwana/ui`: **20 suites / 227 tests** (línea base 19 / 201): +1 suite (`VisualLanguage.spec.tsx`) y +26 tests; ninguno borrado ni omitido. Typecheck y lint de `@iwana/ui` limpios.
- Especificaciones con expectativa cambiada, cada una con su regla (para B4):
  - `DashboardPrimitives.spec.tsx`: tonos de `Tone.ts` en tokens (§3.5, v2.17: el tono no tiñe el fondo; §3.5bis `graphic` y primary oscuro), `MetricCard` (orden etiqueta-cifra, sin `min-h-37`, sin anillo), `ErrorState` con `aria-disabled` en vez de `disabled` (§3.1, `loading`), `Card outline` con `border-line` (§3.3).
  - `PulseAttention.spec.tsx`: nombre accesible «{acción}: {asunto}» (§3.5ter), aviso parcial como `role="status"` (§3.4, `live`), icono de severidad en `li`, `Badge neutral` en token (§3.11).
  - `FormStatus.spec.tsx`: franja `border-l-error-500` (§3.4). `Textarea.spec.tsx`: `text-error-700` (§3.13).
- **Pruebas de `apps/` no ajustadas (son de B3/B4; no se tocaron).** `@iwana/web` (corrida completa): 45 de 47 suites pasan, 11 tests rojos en `DashboardClient.spec.tsx` (siete; la cola cambió de anatomía, §3.33) y `lib/ui-dark-primitives.spec.tsx` (cuatro; foco único §2.4 y borde de campo `line-control` §3.13). `@iwana/portal`: corrida parada tras ~53 de 498 suites por carga; ya hay rojos en `DashboardClient.spec`, `dashboard-metrics-states`, `InventoryClient.spec` (espera `toBeDisabled()` en un botón con `loading`; ahora es `aria-disabled`, §3.1), `AccessControlSettingsClient.spec` (clases del foco), `BrandingForm.spec` (`border-gray-300` del secundario, §3.1), `OrganizationSettingsClient.spec` (`text-gray-600` del `Badge neutral`, §3.11) y `AssuranceTicketDrawer.p1.spec` (`text-gray-500` del texto atenuado, §2.8). Todas son clases viejas, no comportamiento roto; el conteo real del portal queda para B3.

### Pendiente

- **`[BLOQUEO]` parcial, `Button size="lg"`:** `apps/portal/src/components/dashboard/DashboardClient.tsx:1554` (archivo protegido de otra sesión) todavía lo pasa y `ts-jest` del portal falla por tipos si la clave desaparece. `lg` queda como alias de `md` y se borra en cuanto esa línea migre. Quedan además unos 60 usos de `size="lg"` en llamadores sin proteger (login y MFA de web y portal, ajustes, privacidad, inventario, `PortalConfirmationDialog`): compilan y ya no pintan 48 px, pero su `className="min-h-11"` compensatorio sobra. Migración = ola 6 por pantalla.
- Ola 1 (primitives nuevas): `ConfirmDialog`, pila de capas del `Dialog` y su Escape, bloqueo de scroll, hoja inferior móvil, botón ×, `busy` e `initialFocusRef`; `Toast`; `SegmentedControl`; `Table`; `Checkbox`; `Alert placement="shell"`; `CodeField` (sustituye a `OtpInput`, que conserva `h-12`).
- `SectionHeader` (`h-12 w-12` de avatar) no es un control: sin cambio.

### Atajos

- `// atajo:` `DialogContent` sin `size` conserva el modo heredado (`p-6`, `max-w-2xl`) para ~84 usos; se retira con la ola 6.
- `Button lg`, `Card glass/outline`, `Alert/Badge info`, `SearchSnippetPill`, `MetricCard tone/emphasized`: alias o props aceptadas y sin efecto hasta migrar a sus consumidores.
- `StackedBar` por defecto sigue en `h-2.5` y emphasis `default`: el contrato fija `graphic` y `sm` solo en el hueco `visual`; lo pasa la pantalla.

### No verificado

- Contraste medido de los pares nuevos (se aplicaron los pares de §2.8 sin recalcular) y revisión visual en navegador, en claro y en oscuro.
- Corrida completa del portal (498 suites) y E2E.

### Retorno por P1 de B5

- **Causa:** B1 volvió `flex` el hueco `visual` de `MetricCard` y `PulseStrip`; el contenedor de `ProgressMeter compact` no tenía ancho y la barra se encogía a ~2 px («Recaudo del mes», Inicio).
- **Arreglo (una vez, en el código compartido):** `w-full` en el contenedor compact de `packages/ui/src/components/ProgressMeter.tsx`, con comentario citando §3.5bis. Prueba nueva en `ProgressMeter.spec.tsx` (compact dentro de `MetricCard visual` y de `PulseStrip`); falla sin el arreglo (verificado: 1 fallo, 2 pasan).
- **Llamadores de `compact` revisados:** portal `DashboardClient` (477), web `DashboardClient` (420) y portal `RequirementChecklist` (266), todos en un hueco `visual` o un bloque de ancho completo, donde `w-full` es inocuo. Los demás usos no son compact y no cambian.
- **Conteo real `@iwana/ui`:** 23 suites, 307 tests (antes 306), 0 fallos; typecheck verde.
- **No verificado:** verificación visual en navegador y E2E CA-PA-04.

### Enmienda v2.32 (a)

`fe-platform`, 2026-12-11. Contrato v2.32 (a), §3.33 y §3.5ter.

- **Cambio (`packages/ui/src/components/AttentionQueue.tsx`):** `maxVisible` por defecto de 6 a 4, de modo que «Ver N más» cuenta desde la quinta fila. El esqueleto sigue en cuatro filas, pero ahora usa la altura de una fila real (`divide-y`, `px-5 py-3`, bloque `h-10`; antes `h-12` con `space-y-3`), para que la cola no salte al cargar. Specs de `PulseAttention.spec.tsx`: «5 filas: 4 visibles» (antes 7 y 6), «4 filas sin Ver N más y `maxVisible` explícito manda» y esqueleto de cuatro `li`; cada una cita §3.33 v2.32.
- **Llamadores de `AttentionQueue`:** portal `DashboardClient.tsx` (1813) y web `DashboardClient.tsx` (550). Ninguno pasa `maxVisible` ni otra prop de tope; el Inicio no fijaba las filas, así que el informe B5 se equivocó al decir que «lo pasa explícito». CA-PA-01 se resuelve con el primitive.
- **Llamadores tocados (ampliación autorizada por el titular):** portal `DashboardClient.tsx` solo en el botón «Reintentar» (se retira `size="lg"` y `className="min-h-11"`; `Button link` ya trae `pointer-coarse:min-h-11 pointer-coarse:min-w-11`). El alias `lg` de `Button` **se conserva**: quedan 57 usos de `size="lg"` en 25 archivos de `apps/` sin spec (login y MFA, ajustes, privacidad, inventario, etc.). `DashboardClient.spec.tsx` del portal: los 5 rojos de B3 (texto atenuado → `iwana-neutral-800` §2.9; sombra → `shadow-iwana-rest` §2.3; nombre accesible «Ver: {asunto}» §3.33 con severidad y área leídas del `li`, como `expectQueueRow` de web; «seis visibles» → cuatro, con «Ver los 4 restantes»).
- **Conteo real:** `@iwana/ui` 23 suites, 308 tests (antes 307), 0 fallos; typecheck de `ui` y `portal` verdes. Portal `src/components/dashboard`: 13 suites, 182 tests, 0 rojos. Web `src/components/dashboard`: 2 suites, 93 tests, 0 rojos.
- **CA-PA-01 medido** (E2E `portal-dashboard-empresa.spec.ts`, `--workers=1`, red simulada): `{"B0":126,"B1":375,"B2 Tendencia":810,"B2 Atención":826}`; antes 976. Cumple 900 px (fue medido con 4 filas y «Ver los 4 restantes» colapsado).
- **Rojo abierto en E2E (46 de 47):** `portal-dashboard-empresa.spec.ts:1244` («indicador → lista filtrada…», UX-15/16) hace clic en el enlace «casos en riesgo de incumplir», que ahora es la quinta fila y queda tras «Ver los 4 restantes» (confirmado en `error-context.md`). Es consecuencia del tope de cuatro; el arreglo es expandir la cola antes del clic y está en `e2e/`, fuera del alcance de este encargo.
- **No verificado:** que el esqueleto y la cola colapsada con «Ver N más» midan lo mismo al píxel (no se midió la altura del esqueleto en navegador); revisión visual; el resto de las specs de portal fuera de `dashboard`.
- **E2E ajustado, `sr-qa`, 2026-12-11 (regla a, §3.33 v2.32):** `portal-dashboard-empresa.spec.ts` 47 de 47 en verde (`--workers=1 --retries=0`; antes 46 de 47): se pulsa «Ver los N restantes» (botón por rol y nombre) antes de los enlaces «casos en riesgo de incumplir» (l. 1244) y «solicitudes listas para programar» (l. 1280, segundo rojo oculto tras el primero; la cola se recoge al volver al Inicio). `web-centro-control-portada.spec.ts` 41 de 41 en verde: «mientras carga no pinta 0 ni filas» (l. 840) afirmaba cero `listitem`, pero el esqueleto son ahora cuatro `li`; pasa a cero enlaces (una fila real siempre trae enlace). Sin tests añadidos ni borrados. No verificado: el resto de E2E de portal/web.

## B2 — Gate de reutilización (U3 y U6)

**Bloque:** `sr-qa`, 2026-12-11. **Contrato:** §4.5 v2.29. El gate está construido y en verde sobre el árbol del momento; la línea base es la deuda de entrada de la fase.

### Archivos

| Archivo                                                                        | Qué es                                                                                                                                                                  |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/ui/src/architecture/ui-reuse.engine.ts`                              | Motor único (compilador de TypeScript para U1-U3, U5 y U6; regex sobre literales del AST para U4). Sin dependencia nueva                                                |
| `packages/ui/src/architecture/ui-reuse.engine.spec.ts`                         | 64 pruebas del motor con fuentes en memoria y un árbol temporal: cada regla, el ratchet en los dos sentidos, excepciones                                                |
| `{apps/portal,apps/web,packages/ui}/src/architecture/ui-reuse.arch.spec.ts`    | Spec delgado por paquete (4 pruebas: no sube, no queda holgada, reglas válidas, excepciones válidas)                                                                    |
| `{apps/portal,apps/web,packages/ui}/src/architecture/ui-reuse.baseline.json`   | `{ regla: { archivo: n } }`; ruta relativa a `src`                                                                                                                      |
| `{apps/portal,apps/web,packages/ui}/src/architecture/ui-reuse.exceptions.json` | `[]`. Cada entrada exige `path`, `rule`, `reason`, `verdict` (DS-OWNER, changelog Firma §9) y `expires` (AAAA-MM-DD); sin veredicto, vencida o sin hallazgo vivo, falla |
| `scripts/ui-baseline.mjs` + script `ui:baseline` en `package.json`             | `pnpm ui:baseline` baja números y sale con 1 sin escribir si alguno subiría; `--init` solo crea líneas base inexistentes; `--report` imprime los conteos de U1-U6       |

**Dónde vive el motor.** §4.5 no lo ubica. Está en `packages/ui` porque es el único paquete que las tres suites ya resuelven (alias `@iwana/ui` en sus `jest.config`) y es dueño del contrato; los specs de apps lo importan por ruta relativa porque `@iwana/ui` no exporta ese subpath. Es un solo `.ts` con sintaxis borrable para que `pnpm ui:baseline` lo cargue con el type stripping nativo de Node (>=24) sin `tsx` ni dependencia. No sale por el barrel, y el gate no se escanea a sí mismo (`architecture/` queda fuera del recorrido).

### Reglas encendidas y apagadas

| Regla                                                                                                     | Estado                     | Alcance              | Definición operativa                                                                                                     |
| --------------------------------------------------------------------------------------------------------- | -------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| U1 `button`, `input`, `select`, `textarea`                                                                | encendida                  | apps                 | Elemento JSX nativo. `<input type="hidden\|file\|radio">` exento (P1)                                                    |
| U1 `table`, `checkbox`                                                                                    | **apagada** hasta la ola 1 | apps                 | Se detectan y se informan, no fallan                                                                                     |
| U2                                                                                                        | encendida                  | apps                 | `role` literal `tablist\|dialog\|menu\|listbox\|combobox` en cualquier elemento JSX                                      |
| U4 `hex`, `h-arbitrary`, `rounded-arbitrary`, `shadow-arbitrary`, `palette-state`, `gray`, `dark-bg-gray` | encendida                  | apps y `packages/ui` | Literales de texto del AST (los comentarios no cuentan)                                                                  |
| U5 `classname-declared`, `classname-imported`, `portal-ui-import`                                         | encendida                  | apps                 | `const\|function *ClassName`; import (o reexport) de `*ClassName`; cualquier otro especificador importado de `portal-ui` |
| U3                                                                                                        | **medida**                 | apps                 | `className` o `*ClassName` con clase de §4.3 sobre un primitive importado de `@iwana/ui`                                 |
| U6                                                                                                        | **medida**                 | apps                 | Componente local `Portal*`, `*Button`, `*Alert`, `*Panel` o con el nombre de un export PascalCase del barrel             |

En `packages/ui` solo corre U4: allí los primitives son la implementación nativa, así que U1, U2, U5 y U6 no corresponden.

### Línea base (conteo de hallazgos / archivos)

| Regla                                  | portal      | web      | ui      |
| -------------------------------------- | ----------- | -------- | ------- |
| U1 `button`                            | 146 / 76    | 39 / 22  | n/a     |
| U1 `input`                             | 80 / 32     | 24 / 5   | n/a     |
| U1 `select`                            | 49 / 22     | 0        | n/a     |
| U1 `textarea`                          | 69 / 50     | 0        | n/a     |
| U2                                     | 30 / 24     | 3 / 3    | n/a     |
| U4 `hex`                               | 61 / 15     | 0        | 2 / 2   |
| U4 `h-arbitrary`                       | 24 / 18     | 0        | 0       |
| U4 `rounded-arbitrary`                 | 8 / 5       | 13 / 4   | 6 / 3   |
| U4 `shadow-arbitrary`                  | 7 / 6       | 9 / 5    | 3 / 2   |
| U4 `palette-state`                     | 797 / 100   | 211 / 25 | 22 / 2  |
| U4 `gray`                              | 3 882 / 289 | 629 / 51 | 98 / 14 |
| U4 `dark-bg-gray` (incluido en `gray`) | 3 / 3       | 1 / 1    | 1 / 1   |
| U5 `classname-declared`                | 114 / 28    | 12 / 8   | n/a     |
| U5 `classname-imported`                | 496 / 168   | 31 / 26  | n/a     |
| U5 `portal-ui-import`                  | 774 / 256   | 0        | n/a     |
| _Apagadas:_ U1 `table`                 | 72 / 61     | 6 / 5    | n/a     |
| _Apagadas:_ U1 `checkbox`              | 52 / 40     | 3 / 3    | n/a     |

Los números de §4.5 (medidos con `grep` por líneas el 2026-12-08) no son comparables uno a uno: el motor cuenta nodos JSX, ocurrencias de clase y especificadores importados, no líneas. Ejemplos: `gray-N` 2 842 líneas contra 3 882 ocurrencias; `<button` 152 líneas contra 146 elementos; `portal-ui` 272 archivos contra 256 con especificador contado. Además `<input>` ya excluye `checkbox`, `radio`, `hidden` y `file`, y `h-[N]` no cuenta `max-h-[..]` (permitido en regiones con scroll, §4.3).

### U3 y U6 (solo medidas)

| Medida                                                         | portal                                                                                                                   | web                                                                                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| **U3**: elementos con `className` prohibido sobre un primitive | **564 en 162 archivos** (837 clases)                                                                                     | **118 en 34 archivos** (239 clases)                                                                                       |
| U3 por categoría (elementos que la tocan)                      | medida 533, tipografía 40, forma 39, color 35                                                                            | medida 104, forma 49, color 9, tipografía 6                                                                               |
| U3 primitives más tocados                                      | `Button` 353, `Input` 62, `Select` 50, `SkeletonBlock` 29, `Badge` 21, `DropdownMenuItem` 12                             | `SkeletonBlock` 32, `Button` 21, `Card` 20, `TabsTrigger` 5, `Alert` 4                                                    |
| **U6**: componentes locales con forma de primitive             | **85 en 57 archivos**                                                                                                    | **8 en 7 archivos**                                                                                                       |
| U6 por patrón                                                  | `*Panel` 42, `Portal*` 36, `*Button` 3, `*Alert` 3, colisión con el barrel 1 (`FormField` en `ContractDetailDrawer.tsx`) | `*Panel` 5, `*Button` 1, colisión 2 (`EmptyState` en `AuditLogsTable.tsx`, `Avatar` en `PlatformUserActivationPanel.tsx`) |

Cómo leerlas: la mayor parte de U3 es `min-h-11` y `h-*`/`px-*` sobre `Button` (medida del control, §4.3: debería ser una `size`), y en `SkeletonBlock` (`h-* rounded-*`). En U6, `*Panel` mezcla piezas de dominio (p. ej. `ConsentsPanel`, `GoodsReceiptPanel`) que el contrato deja como composición (§4.4) con copias reales del primitive (`PortalPanel`-like); el conteo aplica la definición literal de §4.5 y no distingue, así que el orquestador debe decidir si `*Panel` de dominio se excluye antes de encender U6.

### Decisiones y supuestos (confirmar)

1. **Valores arbitrarios en U3.** §4.3 prohíbe `[..]` y a la vez permite `w-* max-w-* min-w-*`. Interpretación: `[..]` solo cuenta si la utilidad ya es de una categoría prohibida; `w-[28rem]` y `grid-cols-[1fr_2fr]` son layout. Variante arbitraria (`[&_p]:mt-2`) se juzga por su utilidad.
2. **`h-full`, `min-h-0`, `size-full` cuentan en U3.** §4.3 prohíbe `h-* min-h-* size-*` sin excepción por valor; no recorté la regla. Si el DS-OWNER quiere permitir las de «llenar al padre», es un cambio de una línea en `classifyClass`.
3. **Unidad de U3** = elemento por atributo `className`/`*ClassName`, no por clase; el informe da también las clases.
4. **U5 `portal-ui-import`** cuenta especificadores (no archivos), y un `*ClassName` importado de `portal-ui` cuenta solo en `classname-imported`, sin duplicar. Los `AUTH_FORM_*_CLASS` de `@iwana/ui` no se ven (no terminan en `ClassName`).
5. **U4 `palette-state`** usa solo la lista de P3 (`red amber emerald sky rose green yellow blue slate zinc`); `orange`, `purple`, `indigo`, `teal`, etc. no entran. Utilidades de color: `bg text border* ring fill stroke from via to divide outline decoration accent caret shadow placeholder`.
6. **Línea base sobre árbol sucio.** Se tomó el 2026-12-11 sobre `4b5d3278` más los cambios sin commitear de otras sesiones: portal `components/crm/subscribers/*`, `components/dashboard/DashboardClient*.tsx`, `components/shared/portal-ui.tsx`, `lib/api-client.ts`, y los de B1 en `packages/ui`. Si esas sesiones cambian archivos con hallazgos, el gate fallará «sube» o «baja»; la fase lo resuelve corriendo `pnpm ui:baseline` en B6 (solo puede bajar). Un «sube» no se arregla con la herramienta: es deuda nueva real.

### Verificación

| Corrida                                                                           | Resultado                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @iwana/ui exec jest src/architecture --maxWorkers=1`               | 2 suites, 68 tests, verde (64 del motor y 4 del gate)                                                                                                                                                      |
| `pnpm --filter @iwana/portal exec jest src/architecture --maxWorkers=1`           | 2 suites, 5 tests, verde (incluye `c3-no-token-storage`); ~16 s                                                                                                                                            |
| `pnpm --filter @iwana/web exec jest src/architecture --maxWorkers=1`              | 2 suites, 5 tests, verde; ~7 s                                                                                                                                                                             |
| `pnpm ui:baseline`                                                                | «sin cambios» en los tres paquetes; con un número subido a mano se niega (exit 1) y no escribe; con uno bajado a mano falla el spec «no queda holgada» con «baja la línea base a N» y el script lo corrige |
| ESLint sobre `architecture/` de los tres paquetes y `tsc --noEmit` de `@iwana/ui` | sin hallazgos; typecheck del spec del portal con tsconfig acotado, sin errores                                                                                                                             |

### Deuda y no verificado

- **Media:** el motor no ve clases armadas con variables ni `cva()` locales (límite de §4.5); U5/U6 cubren la fuga solo en parte (`AUTH_FORM_*_CLASS` y `*_CLASS` en mayúsculas no se cuentan).
- **Media:** `U1:input` no distingue `type` dinámico: `type={x}` cuenta como input.
- **Baja:** la regla ESLint complementaria de §4.5 punto 5 (`no-restricted-syntax` U1/U2) no se implementó: no estaba en el encargo de B2.
- **Baja:** `portal` tarda ~16 s en el spec (ts-jest compila el motor y se recorren 671 archivos de producción); el timeout del `beforeAll` es 120 s.
- No corrí la suite completa de portal, web ni ui, ni `pnpm lint`/`typecheck` de los paquetes completos (B3 y B6); no verifiqué `pnpm ui:baseline` en Windows ni con Node 24 (corrí con Node 26; `engines` pide >=24 y no medí el comportamiento del type stripping en 24).

## B3 — Regresión

Ejecutor: sr-qa. Pruebas en serie, `pnpm --filter <app> exec jest --maxWorkers=2`, sin tareas de todo el monorepo. No se tocó producción ni `packages/ui` ni `*/src/architecture/`.

### Conteo real contra la línea base

| Paquete         | Línea base B0 (suites / tests / skipped) | B3 antes de ajustar       | B3 después de ajustar       | Diferencia                                                                                                                                                                                                     |
| --------------- | ---------------------------------------- | ------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@iwana/web`    | 47 / 445 / 0                             | 48 / 445 / 0 (11 rojos)   | **48 / 449 / 0, 0 rojos**   | +1 suite y +4 tests: `ui-reuse.arch.spec.ts` de B2. B3 no añadió ni borró tests                                                                                                                                |
| `@iwana/portal` | 498 / 6126 / 1                           | 499 / 6130 / 1 (31 rojos) | **500 / 6134 / 1, 5 rojos** | +2 suites y +8 tests de otras sesiones y de B2 (`ui-reuse.arch.spec.ts`, `api-client-contract-plan-price.spec.ts`). B3 no añadió ni borró tests. El skipped es el de siempre (`InventoryClient.spec.tsx:3068`) |

Los 5 rojos que quedan en el portal son todos de `apps/portal/src/components/dashboard/DashboardClient.spec.tsx` (protegido). Ni `Tests` ni `Suites` bajan; `Skipped` no sube. Ninguna prueba se borró ni se saltó. Cobertura no medida (mismo motivo que B0).

### Specs ajustadas (regla a: expectativa atada a clase, radio, sombra o estado que cambió el contrato)

Cada una lleva un comentario de una línea con la regla. Donde el ajuste lo permitía se sustituyó la clase por una aserción de comportamiento.

| Spec                                                                            | Cambio                                                                                                                                                                                                                           | Regla del contrato 2026-12-08                |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `apps/web/src/lib/ui-dark-primitives.spec.tsx` (4 tests)                        | foco `ring-focus` en vez de `dark:...primary-300`; borde `border-line-control`; placeholder `neutral-400`; `disabled` = `opacity-50` y `toBeDisabled()`                                                                          | §2.4, §3.2                                   |
| `apps/web/src/components/dashboard/DashboardClient.spec.tsx` (7 tests)          | el enlace de la cola se llama «Ver: {asunto}»; severidad y empresa se comprueban en el texto de la fila (`expectQueueRow`); el cupo se identifica por `href`                                                                     | §3.33 (`aria-label` «{acción}: {asunto}»)    |
| `apps/portal/.../InventoryClient.spec.tsx`                                      | `toBeDisabled()` → `aria-disabled` + `aria-busy` (y su ausencia al terminar)                                                                                                                                                     | §3.1 (`loading`)                             |
| `apps/portal/.../settings/migration/MigrationUispUserNamesImport.spec.tsx`      | ídem                                                                                                                                                                                                                             | §3.1 (`loading`)                             |
| `apps/portal/.../settings/AccessControlSettingsClient.spec.tsx`                 | `dark:focus-visible:ring-iwana-primary-300` → `focus-visible:ring-focus`                                                                                                                                                         | §2.4                                         |
| `apps/portal/.../settings/SettingsClient.spec.tsx`                              | ídem en `SettingsSubTabs`                                                                                                                                                                                                        | §2.4                                         |
| `apps/portal/.../settings/BrandingForm.spec.tsx`                                | `border-gray-300` → `border-iwana-primary-300` (secondary)                                                                                                                                                                       | §3.1                                         |
| `apps/portal/.../settings/OrganizationSettingsClient.spec.tsx`                  | `text-gray-600` → `text-iwana-neutral-800` (`Badge neutral`)                                                                                                                                                                     | §3.11                                        |
| `apps/portal/.../crm/expedientes/sections/TechnicalFeasibilitySection.spec.tsx` | `bg-gray-100` → `bg-iwana-neutral-100` (`Badge neutral`)                                                                                                                                                                         | §3.11                                        |
| `apps/portal/.../crm/expedientes/ExpedienteTimelinePanel.spec.tsx`              | botones de paginación `rounded-full` + `border-iwana-primary/25` → `rounded-xl` + `border-iwana-primary-300`                                                                                                                     | §3.1                                         |
| `apps/portal/.../crm/expedientes/sections/ExpedienteSections.spec.tsx`          | `not.toHaveClass('rounded-xl')` → `rounded-xl` y no `rounded-full`                                                                                                                                                               | §3.1 (el botón deja de ser píldora)          |
| `apps/portal/.../assurance/AssuranceTicketDrawer.p1.spec.tsx`                   | valor vacío del `Select`: `text-gray-500` → `text-iwana-neutral-700`                                                                                                                                                             | §3.2, §2.8                                   |
| `apps/portal/.../dashboard/dashboard-metrics-states.spec.tsx` (2 tests)         | sombra de reposo `shadow-iwana-rest` y descripción en `neutral-800`/`neutral-700`                                                                                                                                                | §2.3, §2.8, §2.9                             |
| `apps/portal/.../shared/portal-dashboard-metric.spec.tsx`                       | eyebrow `text-gray-700` → `text-iwana-neutral-800` (y `dark:...-200`)                                                                                                                                                            | §2.8, §2.9                                   |
| `apps/portal/.../shared/select-placeholder-contrast.spec.tsx` (2 tests)         | placeholder `text-iwana-neutral-700` / `dark:...neutral-400`; se conserva la guarda de «nunca más claro»                                                                                                                         | §3.2 (7,24:1 oscuro, 5,02:1 claro)           |
| `apps/portal/.../shared/ui-primitives-a11y.spec.tsx` (11 tests)                 | error `text-error-700 dark:text-error-400`, borde `border-error-600`, marcador obligatorio `text-error-700`; `disabled` = `opacity-50` + cursor bloqueado (Button, Input, Select, opción, Tabs, DropdownMenu) y `toBeDisabled()` | §3.1, §3.2, §3.10, FormField                 |
| `e2e/tests/web-centro-control-portada.spec.ts` (4 tests)                        | enlace de la cola «Ver: {asunto}»; orden y severidad por el texto de la fila (`li`)                                                                                                                                              | §3.33                                        |
| `e2e/tests/portal-settings-branding-smoke.spec.ts` (2 tests)                    | error `text-error-700` por clase (el valor ya no es `#DC2626`; el contraste lo valida axe); foco `ring-focus`                                                                                                                    | §3.2, §2.4                                   |
| `e2e/tests/portal-dashboard-empresa.spec.ts` (1 test)                           | el degradado de la barra de avance se reconoce también por `--chart-2` (antes solo `iwana-secondary`); el degradado sigue existiendo                                                                                             | §3.5bis (v2.28: «los degradados no cambian») |

Total: 19 archivos de spec con expectativas ajustadas (web 2, portal 14, e2e 3).

### Bloqueos (archivos protegidos de otra sesión)

`[BLOQUEO]` `apps/portal/src/components/dashboard/DashboardClient.spec.tsx`: 5 tests rojos que la sesión dueña del archivo debe ajustar; todos son regla (a), ninguna regresión de comportamiento.

| Test                                                              | Línea (spec)                 | Aserción vieja                       | Regla                                                         |
| ----------------------------------------------------------------- | ---------------------------- | ------------------------------------ | ------------------------------------------------------------- |
| `métrica nula muestra sustituto AA y no cifra cero (D-2)`         | 598                          | `text-gray-700`                      | §2.9 (grises a `iwana-neutral`: `text-iwana-neutral-800`)     |
| `B0–B3 ADMIN: identidad, pulso en una superficie…`                | 1009                         | `shadow-iwana-soft` en la franja     | §2.3 (reposo = `shadow-iwana-rest`)                           |
| `cola de atención: En riesgo primero, seis visibles…`             | 965 (`attentionRows`) y 1082 | enlaces `/^(En riesgo\|Atención): /` | §3.33: el enlace se llama «{acción}: {asunto}»; usar «Ver: …» |
| `contiene fallos parciales: un contrato caído no borra el resto…` | 1151                         | `aria-label` «Atención: …. {área}»   | §3.33, ídem                                                   |
| `ACCOUNTANT: pulso de dinero, solo sus señales…`                  | 1254                         | ídem                                 | §3.33, ídem                                                   |

Recomendación para esa sesión: replicar `expectQueueRow` de `apps/web/src/components/dashboard/DashboardClient.spec.tsx` (severidad y área por el texto de la fila). Además, `apps/portal/src/components/dashboard/DashboardClient.tsx:1554` sigue con `Button size="lg"` (pendiente de B1).

### Posibles defectos de B1 (no se ajustó la spec)

1. **Conflicto de CA-PA-01 con la anatomía de `AttentionQueue` (§3.33).** `e2e/tests/portal-dashboard-empresa.spec.ts:1881` (test «1440×900: B0, B1 y B2 completos sin desplazar») mide la cola «Requiere tu atención» hasta **976 px** a 1440×900 (límite del criterio: 900). Medido: `{"B0":126,"B1":375,"B2 Tendencia":810,"B2 Atención":976}`. La cola nueva (cabecera con descripción, contador y una fila con `Button secondary sm` por asunto, hasta 6) es más alta. No es una expectativa de estilo sino un criterio de aceptación (primer viewport), así que no se aflojó el 900. Decide EM-ARCH / ds-owner: acotar `maxVisible` en el Inicio, o enmendar CA-PA-01 y el contrato. El valor previo de esa altura no se midió en B0 (no hay línea base E2E); no se afirma qué parte del aumento es de B1.
2. **Nombre accesible de la fila de la cola sin severidad ni área** (`AttentionQueue.tsx`, enlace `aria-label={`${action}: ${row.title}`}`). Es lo que fija §3.33, pero pierde la severidad y el área que el nombre anterior sí leía; la severidad queda como texto `sr-only` dentro de la fila (comprobado en las specs). Además `apps/web/src/components/dashboard/DashboardClient.tsx` no pasa `labels.action` ni `row.actionLabel`, de modo que todas las filas dicen «Ver». Es deuda de adopción, no de B1.
3. **Cambio de postura de `disabled` (informativo).** Los 6 tests de `ui-primitives-a11y.spec.tsx` que exigían «sin `opacity-50` y con colores explícitos de AA» se invirtieron porque §3.1 y §3.2 fijan `opacity-50` y el contrato declara el estado inactivo exento de 1.4.3. Si el dueño quiere conservar colores explícitos para inactivos, es una enmienda al contrato, no un arreglo de spec.

No hay regresión de comportamiento ni de accesibilidad detectada en los rojos de jest: todo rojo fue clase, sombra, radio o `disabled`/`aria-disabled` de `loading`.

### Humo E2E

Servicios: ninguno hizo falta (no hay API, Postgres ni Redis arriba, y estas specs simulan la red con `page.route`). Web: `next dev` en `127.0.0.1:3001` levantado por el `webServer` del config. Portal: build standalone de producción por `scripts/next-standalone-e2e.mjs`. Navegador: Chromium de Playwright. `--workers=1`, `--retries=0` en portal.

| Config | Specs corridas                                                                                                                                                                             | Resultado antes del ajuste | Resultado después                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------- |
| Web    | `web/admin-bootstrap` (el humo de CI), `web-auth-dashboard` (incluye axe WCAG 2.2 AA 375/1280, claro y oscuro), `web-centro-control-portada` (incluye axe), `web-shell-sidebar-touch-a11y` | 45 pasan, 4 fallan (49)    | 49 de 49 (la spec ajustada, 41 de 41 en la segunda corrida; las otras 8 pasaron en la primera) |
| Portal | `portal-settings-branding-smoke` (axe), `portal-dashboard-empresa`, `portal-login-branding`                                                                                                | 51 pasan, 4 fallan (55)    | 54 de 55; **1 rojo abierto: CA-PA-01 (arriba, defecto 1)**                                     |

No se corrió la suite E2E completa del portal (cientos de pruebas, incluidas las «live» contra API real y los `e2e/tests/*.spec.ts` protegidos). **No se regeneraron las capturas de referencia** de `portal-settings-access-ui.spec.ts-snapshots` ni de `portal-settings-organization-ui` (regresión visual): se comparan en B5 contra la lámina, no se aceptan aquí.

### No verificado

- Suite E2E completa de portal y web, y las specs «live» (necesitan API, Postgres y Redis).
- Regresión visual por capturas (`toHaveScreenshot` en `portal-settings-access-ui`, `portal-settings-organization-ui`): no corridas; sus PNG de Linux quedarán desfasados por el lenguaje nuevo y su actualización es decisión de B5.
- Contraste medido en navegador de los pares nuevos (solo lo cubre axe en las vistas del humo).
- Cobertura por paquete.
- Lint y typecheck (son B6).

## B4 — Revisión de pruebas

`test-change-reviewer`, 2026-12-11, solo lectura (consolidado aquí por el orquestador: el revisor no tiene `Edit`). Revisó las 5 specs de B1 y las 19 de B3 contra `git diff HEAD` y el código de `packages/ui`; corrió aisladas las 5 de `packages/ui`: 5 suites, 122 tests en verde. Excluye cambios ajenos (`crm/subscribers`, `DashboardClient` del portal, `api-client`, sparkline de `portal-ui.tsx`).

**Veredicto:** 22 de 24 specs son ajuste exigido por el contrato. Ninguna oculta un cambio de comportamiento no autorizado. `disabled` → `opacity-50` está respaldado literalmente (§3.1, §3.2, convención §3) y las 6 specs invertidas suman `toBeDisabled()`. `Button loading` bloquea el clic (`VisualLanguage.spec.tsx:51`). La severidad de `AttentionQueue` sigue expuesta como `sr-only` (cubierta en web por `expectQueueRow`). Ningún umbral aflojado (CA-PA-01 900 px, tope de 6 filas).

| #   | Gravedad                         | Dónde                                                                                                      | Hallazgo                                                                                                     | Propuesta                                                      |
| --- | -------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| S1  | Media (posible regresión oculta) | `apps/portal/src/components/assurance/AssuranceTicketDrawer.p1.spec.tsx:202`                               | `toContain('text-iwana-neutral-700')` sobre el string siempre es verdadero (`placeholder:` en todo `Select`) | Comparar por token exacto con `split(/\s+/)`                   |
| S2  | Media (posible regresión oculta) | `e2e/tests/portal-dashboard-empresa.spec.ts:1643-1649`                                                     | La guarda CA-PA-03 «sin lima» no ve `--chart-2`                                                              | Ampliar `limeNodes` a `/iwana-secondary\|--chart-2/`           |
| S3  | Media                            | `apps/web/src/lib/ui-dark-primitives.spec.tsx:6-29` y specs de foco                                        | Nada prueba que `.dark` redefina `--color-focus`, `--color-line` ni `--iwana-shadow-*`                       | Spec en `packages/ui` que lea `globals.css` y afirme §2.2-§2.4 |
| S4  | Media-baja                       | `InventoryClient.spec.tsx:2178`, `MigrationUispUserNamesImport.spec.tsx:193`, `VisualLanguage.spec.tsx:51` | Sin prueba de envío de `<form>` con `Button type="submit" loading`                                           | Spec con `<form onSubmit>` y segundo clic en consumidor        |
| S5  | Media-baja                       | `packages/ui/src/components/PulseAttention.spec.tsx:278`                                                   | Se perdió la cobertura de severidad y área en `packages/ui`                                                  | Afirmar el `textContent` del `li`                              |
| S6  | Baja                             | `InventoryClient.spec.tsx:2187`, `MigrationUispUserNamesImport.spec.tsx:200`                               | `toBeEnabled()` reemplazado en vez de complementado                                                          | Dejar ambas aserciones                                         |
| S7  | Baja                             | `e2e/tests/portal-settings-branding-smoke.spec.ts:460`, comentario `:16`                                   | Color calculado sustituido por clase; comentario desfasado                                                   | Afirmar color resuelto o corregir comentario                   |
| S8  | Baja                             | `packages/ui/src/components/DashboardPrimitives.spec.tsx:161-176`, `:219-225`                              | Se quitaron `focus-visible:ring-2` y `not hover:shadow`                                                      | Restituirlas                                                   |
| S9  | Informativa                      | `dashboard-metrics-states.spec.tsx:157`                                                                    | Fija `hover:shadow-iwana-active` que §3.3/§3.5 retiran                                                       | Se invierte en la ola 2                                        |
| S10 | Baja, decisión                   | `DashboardPrimitives.spec.tsx:54-56`, `Tone.ts`                                                            | Relleno `neutral` `gray-400/500` → `iwana-neutral-400/500` sin fila en §2.9                                  | Veredicto ds-owner en B5                                       |

**Sin cubrir en `VisualLanguage.spec.tsx`:** `errorOrigin` por defecto de `Select`/`MultiSelect`/`DatePicker` y de `FormField`; `scrollIntoView` y `data-fade-*` de `Tabs`; API nueva de `AttentionQueue`; `Button loading` con `asChild`.

**No verificado por B4:** specs de `apps/` y E2E no ejecutadas (veredicto por lectura); `DashboardClient.spec.tsx` del portal (protegido); contraste y aspecto (B5).

**Destino (orquestador):** S1-S8 → `sr-qa` (corrección B4); S10 → `ds-owner` en B5; S9 → ola 2.

### Corrección S1-S8

`sr-qa`, 2026-12-11, solo specs (sin tocar producción). S9 y S10 no se tocaron.

| #   | Estado                | Archivo                                                                                         | Cambio                                                                                                                                                                                                                                                                                   |
| --- | --------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Corregido             | `apps/portal/src/components/assurance/AssuranceTicketDrawer.p1.spec.tsx`                        | Compara el token exacto con `split(/\s+/)`. Nota: en `Select.tsx:512` el trigger ya no lleva `placeholder:`, así que el falso positivo descrito por B4 hoy no se daba; la aserción queda igualmente más estricta                                                                         |
| S2  | Corregido             | `e2e/tests/portal-dashboard-empresa.spec.ts`                                                    | `limeNodes` busca `/iwana-secondary\|--chart-2/`. Con la guarda ampliada, vencidos y área Facturación siguen en 0                                                                                                                                                                        |
| S3  | Creado                | `packages/ui/src/styles/globals.dark-tokens.spec.ts`                                            | Lee `globals.css` y afirma las redefiniciones de `.dark`: `--color-focus` (§2.4), `--color-line` y `--color-line-subtle` (§2.2), `--color-line-control` sin redefinir, las cuatro `--iwana-shadow-*` en `:root` y `.dark`, `rest` transparente y overlay oscuro sin anillo de 8 % (§2.3) |
| S4  | Agregado, sin defecto | `packages/ui/src/components/VisualLanguage.spec.tsx`                                            | `<form onSubmit>` + `<Button type="submit" loading>`: el envío NO se dispara (pasa en verde) y un control sin `loading` sí lo dispara, para que no pase en vacío. No hay `[DEFECTO B1]`. No se añadió el «segundo clic en consumidor» de la propuesta                                    |
| S5  | Restituido            | `packages/ui/src/components/PulseAttention.spec.tsx`                                            | El `textContent` del `li` afirma severidad (`En riesgo: Fila 1`, `Atención: Fila 2`) y área (`Empresas`)                                                                                                                                                                                 |
| S6  | Restituido            | `InventoryClient.spec.tsx`, `settings/migration/MigrationUispUserNamesImport.spec.tsx` (portal) | `toBeEnabled()` vuelve junto a `not aria-disabled`                                                                                                                                                                                                                                       |
| S7  | Corregido             | `e2e/tests/portal-settings-branding-smoke.spec.ts`                                              | Compara el color calculado de la alerta con el de una sonda `var(--color-error-700)` y descarta `rgb(220, 38, 38)`; comentario de cabecera y título del caso corregidos                                                                                                                  |
| S8  | Restituido            | `packages/ui/src/components/DashboardPrimitives.spec.tsx`                                       | `focus-visible:ring-2` en el botón activo de `MetricCard` y `not hover:shadow` en la tarjeta en reposo                                                                                                                                                                                   |

**Conteo real (en serie, `--maxWorkers=2` / `--workers=1`):** `packages/ui` (4 suites: las 3 tocadas + la nueva) 117 tests en verde; portal (3 suites) 160 en verde y 1 skipped preexistente (`InventoryClient.spec.tsx:3073`, no es de esta corrección); E2E `portal-settings-branding-smoke` 6 de 6; E2E `portal-dashboard-empresa -g "ADMIN: tres series"` 1 de 1.

**No verificado:** corrida completa de `packages/ui` y del portal; el resto de `portal-dashboard-empresa.spec.ts` (solo el caso de S2); el cambio de S7 solo se corrió con la red simulada; la nueva spec de S3 no se contrastó con una mutación de `globals.css`; lint y typecheck (B6).

### Revisión complementaria (specs cambiadas después de B4)

`test-change-reviewer`, 2026-12-11, solo lectura (consolidado por el orquestador). Revisó `DashboardClient.spec.tsx` del portal (solo hunks de la ola), `PulseAttention.spec.tsx`, `ProgressMeter.spec.tsx`, `globals.dark-tokens.spec.ts`, `portal-dashboard-empresa.spec.ts` y `web-centro-control-portada.spec.ts:840`. **Veredicto:** todos son ajuste exigido por el contrato (§2.3, §2.9, §3.5bis, §3.5ter, §3.11, §3.33 v2.32); ninguna regresión oculta. `web-centro-control-portada.spec.ts:840` sigue probando que no se pintan filas reales ni «0».

| #   | Gravedad | Dónde                                                                 | Hueco                                                                                                      | Propuesta                                                    |
| --- | -------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| A   | Baja     | `apps/portal/src/components/dashboard/DashboardClient.spec.tsx:~1100` | Tras expandir solo se cuenta `toHaveLength(8)`; se pierde el orden «En riesgo» → «Atención» en el límite   | Afirmar que `queueLabels().slice(4)` empieza por `Atención:` |
| B   | Baja     | `e2e/tests/web-centro-control-portada.spec.ts:~221`                   | Tope `<= 6` sin actualizar a 4                                                                             | `<= 4` si la fixture trae más de 4 filas                     |
| C   | Media    | `packages/ui/src/styles/globals.dark-tokens.spec.ts`                  | No afirma el cableado `@theme { --shadow-iwana-X: var(--iwana-shadow-X) }`, razón de la enmienda v2.32 (b) | Regex sobre las cuatro líneas de `@theme`                    |

**Destino (orquestador):** A, B y C → `sr-qa` después de B6, para no mover los conteos durante la corrida.

**Cierre A/B/C, `sr-qa`, 2026-12-11 (§3.33 v2.32 / §2.11 v2.32):** A aplicado (filas 5 a 8 empiezan por `Atención:`; portal `DashboardClient.spec.tsx` 68 de 68). C aplicado (4 casos nuevos sobre `@theme`; `globals.dark-tokens.spec.ts` 13 de 13; con el texto esperado alterado fallan 4 y al restituirlo pasan 13). B: tope `<= 4`, 41 de 41 con `--workers=1 --retries=0`, pero la fixture trae exactamente 4 filas, así que el tope no detecta un regreso a 6 (hace falta una fixture con 5 o más filas, que mueve otras aserciones: no se tocó). No verificado: resto de suites de portal, `packages/ui` y E2E de portal.

## B5 — Veredicto visual

`ds-owner`, 2026-12-11, solo lectura. **Modo:** review, código + capturas. **Script:** `audit-ui.mjs` sobre `SubscriberDetailClient.tsx` y `DashboardClient.tsx` del portal, sin hallazgos (el script no ve clases en primitives de `@iwana/ui`, así que no cubre el P1).

**Entorno (declarado).** No se levantó el portal con datos reales: no hay API arriba, no hay credenciales de desarrollo en seeds ni fixtures del repo y no las inventé. Se aplicó el plan alterno: (1) capturas del humo E2E de B3 (portal real compilado, red simulada con `page.route`, Chromium, 1440×900) en `test-results/evidencia/informes/evidencias/portal-dashboard-recomposicion/fase2-tendencia-{light,dark}-1440.png` y `test-results/portal-dashboard-empresa-F-c7754--desplazar-pulso-≤-5-cifras-chromium/test-failed-1.png`; (2) la lámina `prototipo_lenguaje_visual_unico.html` abierta en el navegador integrado (1440×900, claro y oscuro; medí alturas por DOM); (3) lectura de código. **La ficha de suscriptor real no se capturó**: se revisó solo por código y contra la lámina C. No dejé servidores: el de `8765` ya estaba activo y no es mío.

### Hallazgos

Puntaje de la pantalla Inicio: `100 − 10·1 − 3·3 − 1·2 = 79` (P0: 0, P1: 1, P2: 3, P3: 2). No aplica a la ficha (sin captura).

#### [P1][Diseño visual / Ingeniería frontend] `ProgressMeter compact` se encoge a una marca de 2 px dentro del hueco `visual`

- **Evidencia:** captura clara y oscura del Inicio, celda «Recaudo del mes» (77 % de lo facturado): en lugar de la barra, un trazo de ~2 px; la lámina pinta la barra completa con el degradado `--chart-1` → `--chart-2`. Causa: `packages/ui/src/components/PulseStrip.tsx:170` y `packages/ui/src/components/MetricCard.tsx:150` pasaron el hueco de `block` a `flex h-8 w-full items-end`; `ProgressMeter.tsx:59-60` (`compact`) devuelve un `<div className={className}>` sin ancho, que como ítem flex se ajusta al contenido, y la `<progress>` con `w-full` lo hereda. `StackedBar` (`flex w-full`) y la minigráfica no se ven afectados.
- **Impacto:** la única barra de avance con degradado azul→lima del Inicio (CA-PA-04) no se lee; además la `MetricCard` «Recaudado (avance)» del tablero de módulo (§3.33) saldría igual. Ninguna prueba lo vio: CA-PA-04 solo comprueba que el degradado exista.
- **Recomendación:** en `ProgressMeter.tsx` el contenedor `compact` lleva `w-full` (`cn('w-full', className)`); una prueba en `VisualLanguage.spec.tsx` de `ProgressMeter compact` dentro del hueco de `PulseStrip` y de `MetricCard`, y en `portal-dashboard-empresa.spec.ts` (CA-PA-04) que la barra mida más de 100 px de ancho.
- **Esfuerzo:** S.
- **Devuelve la ola a B1.**

#### [P2][Usabilidad] Cola «Requiere tu atención» a 976 px: se sale del primer viewport (CA-PA-01) y deja un vacío bajo la gráfica

- **Evidencia:** `e2e/tests/portal-dashboard-empresa.spec.ts:1881`; captura: Tendencia termina en ~810 px y la cola sigue más allá de 900 con 6 filas. Valor del criterio previo: 859 px (`INFORME-MOD02-DASHBOARD-PULSO-ATENCION-FASE-02-v1.0.md`, G6).
- **Recomendación:** veredicto (a) abajo.
- **Esfuerzo:** S. **Impacto:** la persona ve cuatro de seis asuntos sin desplazar; la columna de la cola es más alta que la gráfica.

#### [P2][Identidad / Diseño visual] La franja de Cartera y la de Casos del Inicio siguen con tonos de estado

- **Evidencia:** captura: segmentos gris, morado, ámbar y rojo en «Cartera vencida»; `apps/portal/src/components/dashboard/DashboardAreaCards.tsx:55-59` y `:82-85` (`warning`, `error`, `primary soft`, `neutral`). El contrato (§3.33, «Regla de color de las franjas», riesgo 25) manda `--chart-4`, `--chart-3`, `--chart-1` sin `warning` ni `error`, y emphasis `graphic` en el hueco.
- **Impacto:** el Inicio real dice «mora» con rojo mientras la lámina dice «antigüedad» con colores de serie; el primer tramo gris (`neutral` `default`, `#b8b8b8`, 1,98:1 sobre blanco) no llega a 3:1.
- **Recomendación:** adopción de la ola 2 (pantalla del Inicio, archivo de otra sesión): segmentos con `--chart-*` y `emphasis="graphic"`. No es B1.
- **Esfuerzo:** M.

#### [P2][Identidad] Selector de periodo en la cabecera del Inicio

- **Evidencia:** captura: «Hoy · 7 días · Este mes · 12 meses» junto a «Actualizar». §3.5ter: sin selector en la cabecera; vive en la `ChartCard`. Riesgo 178 del contrato (cambio de píxeles ya aceptado).
- **Recomendación:** ola 2. **Esfuerzo:** M.

#### [P3][Identidad] Ficha de suscriptor: pestañas en pista (píldora) y sin «Datos clave»

- **Evidencia (código, sin captura):** `apps/portal/src/components/crm/subscribers/SubscriberTabsContainer.tsx:6-8,78-122` usa `portalModuleTab*ClassName`; la lámina C (§3.14) pide `Tabs variant="underline"`, cabecera `EntityHeader` y panel fijo «Datos clave». Es adopción por pantalla (ola 6), no regresión de B1.
- **Esfuerzo:** L.

#### [P3][UX] Todas las filas de la cola de web dicen «Ver»

- **Evidencia:** `apps/web/src/components/dashboard/DashboardClient.tsx` (llamada a `AttentionQueue`, sin `labels.action` ni `row.actionLabel`). Veredicto (e) abajo.

**Verificado y conforme (claro y oscuro):** contador en `Badge neutral` («8»), una acción `Button secondary sm` por fila con nombre accesible «{acción}: {asunto}», iconos de fila con tonos de estado, reparto 8 + 4, barra lima en el ítem activo, gráfica con `--chart-*` en ambos temas, deltas con texto, foco y bordes sin hex. Sin P0.

### Veredictos del dueño del contrato

**(a) CA-PA-01.** Recomendación: **acotar `maxVisible` a 4 en el Inicio y conservar el criterio en 900 px.** Motivos: (1) el contrato ya fija **cuatro** filas de esqueleto (§3.33, «Alturas estables»: la cola debe medir lo mismo cargando que con datos; con 6 visibles la altura salta al cargar) y la lámina muestra «cuatro asuntos»; (2) con 4 filas la cola mide ~420 px y empata con Tendencia (422 px), lo que cierra el vacío bajo la gráfica; con «Ver N más» queda en ~830 px, dentro de 900; (3) enmendar el criterio para acomodar una cola más larga movería el primer viewport en contra de la tarea (ver lo urgente primero). Clasificación **P2**, no devuelve a B1 (la primitive ya acepta `maxVisible`); el cambio es una prop en `DashboardClient.tsx` (sesión dueña) y la prueba «seis visibles» de `DashboardClient.spec.tsx` pasa a cuatro. Enmienda propuesta v2.32 (a) para fijar el valor por defecto.

**(b) Sombras en `.dark`.** **Aceptado como implementación de §2.11.** Los nombres públicos (`shadow-iwana-rest|active|overlay|stuck`) y los valores de §2.3 no cambian; solo cambia dónde viven (`@theme` apunta a `--iwana-shadow-*`, definidos en `:root` y `.dark`: `globals.css:149-152` y `255-290`), porque Tailwind 4.2 inlinea el literal y el bloque escrito en §2.11 no oscurecería nada. Condiciones: `--iwana-shadow-*` es almacén interno, no API (las apps no lo citan; el gate U4 ya veta `shadow-[..]`); y se agrega la prueba S3 de B4 (un spec en `packages/ui` que lea `globals.css` y afirme `.dark` para `--color-line`, `--color-focus` y `--iwana-shadow-*`). Enmienda propuesta v2.32 (b): reemplaza el bloque del contrato.

**(c) Decisiones de B2.**

1. _Valores arbitrarios en U3:_ **aceptada** la interpretación (`[..]` se juzga por su utilidad: `w-[28rem]` y `grid-cols-[…]` son layout; `[&_svg]:size-4` es medida y cuenta; `!` siempre prohibido). Es una aclaración que estrecha una lectura literal que habría prohibido `w-*` permitido en la misma tabla.
2. _`h-full`, `min-h-0`, `size-full`:_ **se permiten sobre primitives contenedor** (`Card`, `Alert`, `Dialog*`, `SkeletonBlock`, `Tabs*` de panel) y **siguen contando sobre primitives de control** (`Button`, `Input`, `Select`, `Textarea`, `DatePicker`, `MultiSelect`, `Badge`): en un contenedor llenar al padre o dejar encoger es layout (igual que `min-w-0`, ya permitido); en un control, redefine la altura que es una `size`. `SkeletonBlock` además queda **exento de las categorías medida y forma**: `h-* w-* rounded-*` son su API (es el tamaño final del bloque que reemplaza).
3. *`*Panel`de dominio en U6:* **no se cuenta si compone`Card`**; U6 detecta el componente local cuyo elemento raíz es nativo y trae clases de superficie (`rounded-_`, `border`, `shadow-_`, `bg-_`), que es redibujar la `Card`. `Portal_`, `*Button`, `*Alert` y la colisión con el barrel se mantienen. U6 sigue **medida, no encendida**, hasta rehacer el conteo con este criterio y fijar su línea base (antes de la ola 6). Enmienda propuesta v2.32 (c).

**(d) S10, relleno `neutral` `gray-400/500` → `iwana-neutral-400/500`.** **Aceptado con condición y con fila nueva en §2.9.** Contrastes calculados con `globals.css`: en oscuro mejora (`gray-500` 2,97:1 → `neutral-500` 6,46:1 sobre `dark-surface-3`); en claro baja (`gray-400` 2,54:1 → `neutral-400` 1,98:1 sobre blanco). Para un relleno ordinal decorativo (`soft`/`default`, §5.5 v1.1) con leyenda y texto no cambia lo que se entiende; para un objeto gráfico no sirve (1.4.11), y para eso existe `graphic` = `neutral-600` (3,45:1 claro, 4,16:1 oscuro). Por eso la pantalla debe pasar `graphic` en el hueco (P2 de arriba); el Tone no se vuelve a tocar. Enmienda propuesta v2.32 (d).

**(e) B3.**

1. _«Ver» en todas las filas de web:_ **no es defecto de B1 ni de a11y**: el nombre accesible «Ver: {asunto}» es único por fila. «Ver» es el verbo correcto cuando la fila lleva a una lista; `row.actionLabel` se pasa solo donde el destino es una acción (la lámina usa «Reasignar» en una orden vencida). Se resuelve en la adopción del Inicio de web (ola 2) con `system-vocabulary-review`. **P3**.
2. _PNG de `portal-settings-access-ui` y `portal-settings-organization-ui`:_ **no regenerar en la ola 0; regenerar al cerrar la ola 1.** Estas dos pantallas dibujan `Table`, `Checkbox` y `Dialog`, que la ola 1 cambia otra vez; regenerar ahora los dejaría desfasados de nuevo y fijaría una línea base intermedia. La ola 0 se commitea en local (ADR-107) y el push sale por tren con la ola 1, así que no hay un rojo publicado en medio. Condiciones: sr-qa regenera `chromium-linux`; los `chromium-win32` (hay una pareja por plataforma en `e2e/tests/*-snapshots/`) los regenera el dueño en su equipo Windows o se quedan fuera con el motivo anotado; ds-owner compara cada PNG contra la lámina antes de aceptar; commit separado del código.

### Enmiendas (aprobadas por el dueño/CTO e incorporadas al contrato)

**Enmienda v2.32 — Aprobada 2026-12-11, incorporada en v2.32** (el número v2.30 de la propuesta ya lo ocupaba otra entrada del contrato)

- **(a) §3.33, tabla `AttentionQueue`, y §3.5ter:** añadir al final de la fila `AttentionQueue`: «Filas visibles por defecto: **4**; el resto detrás de «Ver N más» (misma altura que el esqueleto, cuatro filas). El Inicio y los tableros de módulo no lo cambian. CA-PA-01 (primer viewport a 1440 × 900) se conserva en 900 px.» Efecto en código: `AttentionQueue.tsx:67` pasa de 6 a 4 (aditivo; el Inicio lo pasa explícito mientras tanto).
- **(b) §2.11:** sustituir el bloque `@theme { --shadow-iwana-X: … }` y `.dark { --shadow-iwana-X: … }` por: «Las sombras se definen en `:root` y `.dark` como `--iwana-shadow-{rest,active,overlay,stuck}` (valores de §2.3, sin cambio) y `@theme` las referencia con `--shadow-iwana-X: var(--iwana-shadow-X)`. Motivo: Tailwind 4.2 inlinea el literal de `--shadow-*` en la utilidad y un valor redefinido en `.dark` no se aplicaría. `--iwana-shadow-*` es interno: las pantallas usan solo `shadow-iwana-*`.»
- **(c) §4.3, última fila:** «`!` siempre prohibido. Un valor arbitrario `[..]` se juzga por su utilidad: es layout (permitido) si la utilidad lo es (`w-[28rem]`, `grid-cols-[…]`) y cuenta como su categoría si no lo es. `h-full`, `min-h-0` y `size-full` se permiten sobre `Card`, `Alert`, `Dialog*`, `SkeletonBlock` y `Tabs*`, y siguen prohibidos sobre los controles. `SkeletonBlock` queda exento de medida y forma.» **§4.5, U6:** «`*Panel` cuenta solo si su raíz es un elemento nativo con clases de superficie; una composición de `Card` no cuenta.»
- **(d) §2.9, tabla por rol:** fila nueva «`bg-gray-400` / `dark:bg-gray-500` en relleno ordinal decorativo → `bg-iwana-neutral-400` / `dark:bg-iwana-neutral-500` (1,98 claro y 6,46 oscuro; no sirve como objeto gráfico). Objeto gráfico → `emphasis="graphic"` (`neutral-600`, 3,45 / 4,16).»

### Qué devuelve a quién

| Destino                                        | Qué                                                                                                            |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **B1 (`fe-platform`)**                         | P1: `w-full` en el contenedor `compact` de `ProgressMeter` y su prueba. Nada más: el resto no es de primitives |
| `sr-qa`                                        | CA-PA-04: la barra mide más de 100 px; S3 de B4 (prueba de `globals.css`); tras la ola 1, PNG de ajustes       |
| Sesión dueña de `DashboardClient.tsx` (portal) | `maxVisible={4}` y el spec «seis visibles»; `Button size="lg"` de B1 sigue pendiente                           |
| Ola 2                                          | franjas con `--chart-*` y `graphic`, selector de periodo en la `ChartCard`, `actionLabel` de web               |
| Orquestador / dueño / CTO                      | — (Enmienda v2.32 (a)-(d) aprobada e incorporada; pendiente solo la ejecución de las filas anteriores)         |

### Veredicto

**Aprobada con cambios: un P1 devuelve la ola a B1.** Todo lo demás es adopción de pantalla (ola 2 y siguientes) o prueba pendiente; no hay P0.

### No verificado

- Inicio y ficha de suscriptor con la API real y datos de desarrollo (no hay credenciales de seeds); la ficha real no se vio, solo se leyó su código.
- Capturas de la lámina en oscuro de la ficha; el Inicio de la lámina se midió pero el oscuro solo se miró en el Inicio.
- Contrastes nuevos: solo recalculé los de relleno `neutral` (S10); el resto de pares de B1 sigue sin recalcular (los cubre axe en las vistas del humo).
- Que `maxVisible={4}` deje la cola en ~830 px: es una estimación por filas de la captura, no una medición; debe confirmarla CA-PA-01.
- La altura de la cola con el «Ver N más» y el comportamiento táctil y móvil (375/768).

## B6 — Gates (`gate-verifier`)

2026-12-11, 15:23-15:37, sobre el árbol sin commitear de la ola (commit base `62111d62`). En serie, sin caché (`Cached: 0 cached, 2 total` en los seis informes de `turbo`), `--concurrency=1`, `--maxWorkers=2`.

### Conteo real contra la línea base B0

| Paquete         | Suites antes → después | Tests antes → después | Skipped antes → después | Fallidos  |
| --------------- | ---------------------- | --------------------- | ----------------------- | --------- |
| `@iwana/ui`     | 19 → **23**            | 201 → **308**         | 0 → 0                   | 0         |
| `@iwana/web`    | 47 → **48**            | 445 → **449**         | 0 → 0                   | 0         |
| `@iwana/portal` | 498 → **500**          | 6126 → **6142**       | 1 → 1                   | 0 (ver 1) |

Nada baja y `Skipped` no sube; el único skipped del portal es el de B0 (`InventoryClient.spec.tsx:3068`). Cobertura no medida (mismo motivo que B0).

Atribución de las altas:

- `ui` (+4 suites, +107 tests): `VisualLanguage.spec.tsx` (B1), `globals.dark-tokens.spec.ts` (B1/B4), `src/architecture/ui-reuse.arch.spec.ts` y `ui-reuse.engine.spec.ts` (B2; las dos suman 68 tests), y los casos de `ProgressMeter.spec.tsx` (corrección B4/B5) y `PulseAttention.spec.tsx` (v2.32). Ninguna prueba borrada.
- `web` (+1 suite, +4 tests): `ui-reuse.arch.spec.ts` (B2). Sin más altas.
- `portal` (+2 suites, +16 tests): `ui-reuse.arch.spec.ts` (B2, +1 suite y +4 tests); `api-client-contract-plan-price.spec.ts` (otra sesión, +1 suite, 2 tests); el resto (~10 tests) viene de specs de la sesión de contratos CRM (`ChangeContractPlanDialog.spec.tsx` +6, `contracts-dialogs.behavior.spec.tsx` +1) y del cambio de `DashboardClient.spec.tsx`; atribución por conteo de líneas `it(` del diff, aproximada.

### Resultados por gate

| Gate                                | Estado                                   | Evidencia                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint                                | **cumple**                               | `pnpm --filter @iwana/{ui,portal,web} lint`: 0 errores; avisos: ui 0, portal 42, web 7 (`react-hooks/exhaustive-deps`; no hay línea base de avisos, no verificado si son previos).                                                                                                                                               |
| Typecheck                           | **cumple**                               | `pnpm --filter @iwana/{ui,portal,web} typecheck` (`tsc --noEmit`): exit 0 en los tres.                                                                                                                                                                                                                                           |
| Tests `ui`                          | **cumple**                               | `pnpm exec turbo run test --filter=@iwana/ui --force --concurrency=1 -- --maxWorkers=2`: Suites 23/23, Tests 308/308.                                                                                                                                                                                                            |
| Tests `web`                         | **cumple**                               | idem `@iwana/web`: Suites 48/48, Tests 449/449.                                                                                                                                                                                                                                                                                  |
| Tests `portal`                      | **cumple** (1.ª corrida roja, 2.ª verde) | 1.ª: 499/500 suites, 1 fallido, 1 skipped, 6140 pasados, 6142 total. 2.ª, tras `pnpm ui:baseline`: Suites 500/500, Tests 1 skipped, 6141 pasados, 6142 total.                                                                                                                                                                    |
| Gate de reutilización               | **cumple**                               | `pnpm ui:baseline`: «[portal] línea base actualizada», «[web] sin cambios», «[ui] sin cambios», exit 0. El script se niega (exit 1) si algún número sube; salió 0, así que no hay deuda nueva. `src/architecture` de los tres (`jest src/architecture --maxWorkers=2`): ui 2 suites/68 tests, portal 2/5, web 2/5, todas verdes. |
| OpenAPI, migraciones, backend       | **no aplica**                            | El alcance es `packages/ui`, `apps/web`, `apps/portal`; no hay endpoints, migraciones ni `*.module.ts` de la ola (los cambios de `apps/api` son de otra sesión).                                                                                                                                                                 |
| No PII en logs                      | **cumple** (acotado)                     | Sin `logger.*` ni `console.*` en el código de producción modificado de los tres paquetes (búsqueda sobre `git diff HEAD`). No revisé los archivos sin cambios.                                                                                                                                                                   |
| Vulnerabilidades críticas           | **no aplica**                            | El único cambio en `package.json` raíz es el script `ui:baseline`; ninguna dependencia ni `pnpm-lock.yaml` cambia. No corrí `pnpm audit`.                                                                                                                                                                                        |
| Boundaries / `test-change-reviewer` | **sin evidencia en este bloque**         | No hay backend de la ola. La revisión de pruebas ajustadas es la de B4 (arriba); no la repetí.                                                                                                                                                                                                                                   |

### El rojo de la primera corrida del portal

- **Prueba:** `apps/portal/src/architecture/ui-reuse.arch.spec.ts:39` («no queda holgada: si la deuda bajó, la línea base baja con ella»). Mensaje: `U1:select components/crm/subscribers/CreateContractDialog.tsx: baja la línea base a 1 (era 2)`.
- **Clasificación:** no es regresión ni flaky: es el trinquete de B2 funcionando. La sesión de contratos CRM (archivo ajeno, `CreateContractDialog.tsx`) bajó un `select` de deuda; la línea base quedó holgada. Se reprodujo en las dos pasadas de `jest` de la misma corrida (`src/` y espejo `architecture/`).
- **Qué hice:** el encargo mandaba correr `pnpm ui:baseline`, que escribe la línea base del portal (solo baja números). Eso es lo único que modifiqué, y es archivo sin commitear de B2: `apps/portal/src/architecture/ui-reuse.baseline.json`. Reejecuté la suite completa del portal y quedó verde (500/500). **El orquestador debe commitear ese JSON junto con la ola;** si no, el CI reproduce el rojo.

### Veredicto G6

**Verde.** Ningún paquete baja `Tests` ni `Suites`, `Skipped` no sube (1 → 1), lint y typecheck sin errores, y la deuda de reutilización no sube. Condición: commitear `apps/portal/src/architecture/ui-reuse.baseline.json` actualizado.

### No verificado

- Cobertura (≥80 %): no se midió; los tres paquetes son UI y no figuran como módulos core.
- Si los 42 y 7 avisos de lint son previos a la ola.
- E2E (los cierra B3/v2.32 por su cuenta), `pnpm audit` y G6.5 (CI), que dependen del push.
- La atribución exacta de ~10 tests del portal a su sesión de origen (aproximada).

## Ola 1 — Primitives faltantes

Encargo: `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA1-v1.0.md` (aprobado por el usuario el 2026-12-11). Contrato v2.32.

### Línea base (B0)

`gate-verifier`, 2026-12-11, 19:37-19:44, `HEAD` `b934fd06` con cambios sin commitear de la ola 0 y de otras sesiones (`apps/api/src/modules/crm/*` y specs de `crm/expedientes`, `settings`, `AssuranceTicketDrawer`, `InventoryClient` del portal). En serie, `--force --concurrency=1 -- --maxWorkers=2`, `Cached: 0 cached, 2 total` en los tres.

| Paquete         | Suites  | Tests (pasados / fallidos / total) | Skipped | Cobertura | Duración    |
| --------------- | ------- | ---------------------------------- | ------- | --------- | ----------- |
| `@iwana/ui`     | 23/23   | 312 / 0 / 312                      | 0       | no medida | ~10 s       |
| `@iwana/web`    | 48/48   | 449 / 0 / 449                      | 0       | no medida | ~27 s       |
| `@iwana/portal` | 500/500 | 6143 / 0 / 6144                    | 1       | no medida | ~5 min 50 s |

- Sin rojos preexistentes. Skipped del portal: el mismo de la ola 0, ahora en `InventoryClient.spec.tsx:3073` (el spec cambió sin commitear).
- Contra el cierre de la ola 0 (308 / 449 / 6142): ui +4 y portal +2 tests, sin atribuir. B10 compara contra esta tabla.
- No verificado: lint, typecheck, cobertura y la atribución de las altas.

### B1 — Capas y avisos (`fe-platform`)

- **Primitives:** `Toast`, `ToastRegion`, `useToast` (§3.4); registro de capas `useLayerStack`/`useHasOpenLayer` (`lib/layer-stack.ts`, §3.16 req. 1-4 y 7: Escape solo la capa superior, candado de scroll apilado, Tab atrapado solo arriba, foco de retorno al control pulsado); `DialogContent size`, `DialogHeader` con ×, `DialogBody`, `DialogFooter`, `busy`, `initialFocusRef`, `returnFocusFallbackRef` (§3.16); `ConfirmDialog` (§3.16); `Alert placement="shell"` (§3.4); `StatusPage` (§3.17); `EmptyState variant` (§3.17, §3.15). `OperationalSidePeek` entra al registro sin cambiar su aspecto.
- **Archivos:** nuevos `lib/layer-stack.ts`, `Toast.tsx`, `ConfirmDialog.tsx`, `StatusPage.tsx` y sus specs (`Toast`, `DialogLayers`, `ConfirmDialog`, `StatusPage`, `Alert`); modificados `Dialog.tsx`, `OperationalSidePeek.tsx`, `Alert.tsx`, `EmptyState.tsx`, `Tone.ts` (`toneIconClassName`), `index.ts`, `globals.css` (`@keyframes toast-in`) y el inventario de `core-components` (202 exportaciones: 117 valores, 85 tipos). Ninguna spec existente cambió.
- **Conteo real:** `@iwana/ui` 28 suites, 361 tests (B0: 23/312), verificado por el orquestador en 28/355 antes de la corrección del foco. Typecheck de ui, portal y web verde. Portal `portal-ui.spec.tsx` y `ExecutionOrderExperience.spec.tsx`: 65 en verde.
- **Atajos:** `DialogContent` sin `size` y `EmptyState` sin `variant` conservan el modo heredado (ola 6); el velo cierra al presionar; un clic cuenta como disparador 10 s (después, `activeElement`).
- **Decisión abierta (ds-owner, B9):** §3.16 no define el destino del foco sin disparador ni respaldo declarado; hoy el foco no se mueve. Opción: `<main>` como último recurso (una línea en el registro).
- **Deuda:** P3 `OperationalSidePeek` sin la receta visual de §3.16; P3 el host `role="region"` de `Alert shell` es del shell (ola 2). La escucha de clics se instala al importar `layer-stack.ts` (solo cliente).
- **No verificado:** navegador real (hoja inferior, animación, contrastes, clic sin foco en Safari/Firefox), `DropdownMenu` real en el caso de menú, specs de `apps/` que montan diálogos (B10), `pnpm sync:skills:check`.

### B2 — Selección y campos (`fe-platform`)

- **Primitives:** `Checkbox` y `CheckboxGroup` (§3.15, §3.13, §3.30; nativos, marca `lucide` con `peer-checked`, grupo con control `.sr-only` en `fieldset relative`), `Switch` (§3.18), `SegmentedControl` (§3.9, `shape="pill"` y en formulario), `FilterChip` (§3.15, `removable` con `removeButtonRef`), `ListboxOption` (§3.38, `<a role="option">`, `titleSnippet` para el resaltado), `CodeField` (§3.31, sobre `Input`, pegado con `onPaste`). Sin dependencias nuevas.
- **Archivos:** seis componentes nuevos con su spec en `packages/ui/src/components/`; `index.ts` (seis `export *`); `lib/field-parts.tsx` exporta `fieldLabelClassName` sin cambiar comportamiento; inventario de `core-components` en 220 exportaciones (124 valores, 96 tipos). Ninguna spec existente cambió.
- **Conteo real:** `@iwana/ui` 34 suites, 415 tests (antes 28/361), verificado por el orquestador. Typecheck verde.
- **Decisión abierta (ds-owner, B9):** fondo de la opción activa de `ListboxOption` en oscuro: el contrato no lo fija; se usó `dark-surface-4` (el del ítem activo de §3.10), igual que el hover.
- **Deuda:** baja, `Tabs variant="default"` sigue (lo reemplaza `SegmentedControl` en la adopción); baja, `OtpInput` sin cambios en la línea base U4. Límite: el control `.sr-only` del grupo es `input type="text"`; sin `noValidate`, el navegador intentaría enfocarlo.
- **No verificado:** render en navegador (claro, oscuro, 320 px, puntero grueso), contrastes, Espacio/Enter reales en `Switch`, tests de `apps/` (B10).

### B3 — Tabla y listado (`fe-platform`)

- **Primitives:** `Table`, `TableHeader`, `TableBody` (`aria-busy`), `TableFooter`, `TableRow`, `TableHead`, `TableSortableHead`, `TableCell`, `TableGroupRow`, `TableSkeletonRows` (§3.12, §2.12, §2.5); `TableRowActions`; `TablePager` y `TablePageSizeSelect` (§3.12, ADR-065); `TableResultsStrip` (§3.15, ADR-064 §3: «20 de 128» en «Cargar más»); `ListToolbar`, `BulkActionBar`, `DataList`/`DataListItem` (§3.15). Estado en URL por callbacks.
- **Archivos:** siete componentes nuevos con spec en `packages/ui/src/components/`; `index.ts`; inventario de `core-components` en 269 exportaciones (142 valores, 127 tipos). Ninguna spec existente cambió.
- **Conteo real:** `@iwana/ui` 41 suites, 490 tests (antes 34/415), verificado por el orquestador. Typecheck, ESLint y Prettier limpios.
- **Desviación del contrato para veredicto (ds-owner, B9):** `ListToolbar busy` no deshabilita buscador ni chips (§3.15, columna «disabled»), para no quitar el foco mientras se teclea. Si ds-owner no la acepta, vuelve a `fe-platform`.
- **Decisiones donde el contrato no fija valor:** `fixedHead` exige `regionLabelledBy` por tipo; columna fija `wide` 18 rem y `narrow` 10 rem; el anuncio «Orden: …» vive en `TableResultsStrip`; foco del paginador inhabilitado → número actual → botón contrario (el portal hacía lo inverso); botón de orden oculto con CSS bajo `sm`; prev/next `ghost icon-sm` (el portal usa `secondary`).
- **Deuda:** P2 `DropdownMenu` solo navega con flechas entre `menuitem` (no `menuitemradio`) y reposiciona en vez de cerrar al desplazar; P3 `ErrorState` sin variante embebida; P3 `EmptyState` heredado con `gray-*`; P3 `Avatar shape="tile"` llega en B4.
- **No verificado:** navegador (claro, oscuro, 44 px táctil, lector de pantalla), sombra de la columna fija en `.dark` (riesgo 9), foco del primer ítem de los menús fuera de temporizadores simulados, selección entre páginas (riesgo 15, sin validar con prod-ux).

### B4 — Datos, ficha y formulario (`fe-platform`)

- **Primitives:** `FieldList`/`FieldRow` y `Timeline` (§4.4, contratos congelados; copiados de `portal-ui.tsx` sin tocarlo, grises a `iwana-neutral`), `DescriptionList`/`DescriptionItem`, `EntityHeader` (+ `compact`), `KeyFactsPanel`/`KeyFactsSection`, `EditableCard` (controlada) (§3.14); `Money`/`formatMoney` (§3.23, §3.40); `FormPage`, `FormPageSection`, `FormActionBar`, `FormErrorSummary` (§3.13). Aditivos: `Avatar shape="tile"` `sm`/`md`/`lg`; `Badge size="md"` ya existía y ganó spec; `Alert` acepta `ref`.
- **Archivos:** nueve componentes nuevos con spec y `Badge.spec.tsx` en `packages/ui/src/components/`; `Avatar.tsx`, `Alert.tsx`, `index.ts`; `globals.css` con `html { scroll-padding-bottom: … }` que §3.13 pide al documento; inventario de `core-components` en 302 exportaciones (157 valores, 145 tipos).
- **Spec existente cambiada (para B8):** `Avatar.spec.tsx`, «tamaños cerrados … siempre circular»: leía el código fuente buscando `rounded-xl`/`rounded-2xl`, que `tile` trae por §2.1 v1.7; ahora afirma lo pintado (`rounded-full` por defecto en los cuatro tamaños).
- **Conteo real:** `@iwana/ui` 51 suites, 563 tests (antes 41/490), verificado por el orquestador. Typecheck de ui, portal y web y lint de ui verdes.
- **Desviaciones para veredicto (ds-owner, B9):** (1) baldosa de `EntityHeader compact` en 36 px (`tile md`); la receta pide `size-10`, que no es un tamaño de `tile`; (2) `KeyFactsPanel` es `Card role="complementary"`, no `<aside>`; (3) `Avatar tile size="xl"` se pinta como `lg`; (4) la regla `scroll-padding-bottom` la escribió `fe-platform`.
- **No implementado:** exclusión mutua de menús de `EntityHeader` (pantalla), guardia de salida y «atrás» de §3.13, `FormActionBar` dentro de `SettingsLayout` (`// atajo:`, §3.18), estados de carga y error de `FormPage` completa.
- **Deuda:** media, salto de `KeyFactsPanel` al hidratar en móvil (Anexo A); baja, «Sin dato» y «Sin registrar» distintos (`system-vocabulary-review`).
- **No verificado:** navegador y Next (variantes `@md:`, `data-[stuck=true]:`, etc. solo por typecheck), `IntersectionObserver`/`ResizeObserver` reales, `--bar-h` con la región de `Toast`, lector de pantalla, contraste oscuro.

### B5 — Tableros (`fe-platform`)

- **Primitives:** `ModuleDashboard` (§3.33 v2.25/v2.32, cuatro `MetricCard` en tupla, gráfica y cola ya armadas, región viva única, fila secundaria 5 + 7 de §3.37), `ChartCard` + `variant="module"` (§3.3, gráficas §2.6; estados propios de carga, vacío y error con `onRetry` obligatorio), `ReceiptProgress` (§3.39, `role="progressbar"` con `aria-valuetext`, «Sin recepción» sin datos). `Chart.tsx`: aditivo, extrae `ChartLegend` y `ChartViewToggle` y suma `liveRegion` (por defecto `true`). `Sparkline` no entra (ADR-112).
- **Archivos:** tres componentes nuevos con spec; `Chart.tsx`; `index.ts`; inventario de `core-components` en 311 exportaciones (160 valores, 151 tipos). Ninguna spec existente cambió.
- **Conteo real:** `@iwana/ui` 54 suites, 589 tests (antes 51/563), verificado por el orquestador. Typecheck de ui, portal y web verde.
- **Desviaciones para veredicto (ds-owner, B9):** (1) alto del recuadro de gráfica fijo en 256 px; §3.3 pide 224/256/288 por breakpoint y `Chart` recibe el alto en píxeles; (2) la pista de `ReceiptProgress` es un `div` con los tokens de `ProgressMeter` (que usa `<progress>`), no la misma cadena de clases; (3) con `liveRegion={false}`, «Actualizando» lo anuncia el `liveMessage` de la tarjeta o pantalla.
- **Deuda:** media, `Chart` sigue en v1.0 (sin `kind="area"`, detalle por teclado §2.5, muestra de leyenda 16×4, `role="group"` con resumen): `variant="module"` no se adopta completa hasta esa enmienda; baja, `AttentionQueue` no devuelve el foco tras «Volver a cargar» (§3.33); `style={{ width }}` dinámico en la barra de `ReceiptProgress`.
- **No verificado:** navegador, contraste, lector de pantalla, Recharts real, `*:h-full` y `xl:col-span-*` por render.

### B6 — Retiro de `Button size="lg"` (`fe-platform`)

- **Resultado:** la clave `lg` ya no existe en `Button` (`packages/ui/src/components/Button.tsx`). Se migraron 57 usos de producción en 26 archivos (54 `size="lg"` y 3 `buttonVariants({ size: 'lg' })`) quitando `size` (el defecto es `md`) y el `min-h-11` compensatorio del mismo botón (§3.1, §4.3); no cambió copy ni lógica. Los `size="lg"` de `DialogContent` y `Avatar` son legítimos y siguen.
- **Archivos:** portal 19 (auth `verify-email`, `forgot-password`, `ResetPasswordForm`, `MfaSetupForm`, `MfaVerifyForm`; `settings/*` 7 archivos; `InventoryClient`, `PagePermissionGate`, `EffectivePermissionsPanel`, `PortalConfirmationDialog`, `OperationsCreateTaskAction`, `OperationsLandingRedirect`, `PrivacyWorkspace`); web 7 (`change-password`, `UserManagementModal`, `UserCreateModal`, `TenantSettingsForm`, `TenantCreateForm`, `MfaVerifyForm`, `LoginForm`). Ningún archivo tenía cambios de otra sesión. Inventario de `core-components` corregido (tamaños de `Button`).
- **Specs ajustadas (para B8), §3.1 v2.32:** `AccessControlSettingsClient.spec.tsx` (CA-ACC-UX-24 l. 918, CA-ACC-UX-29 l. 1528) y `PagePermissionGate.spec.tsx` (CA-GATE-03 l. 137): de `min-h-11` en el `className` a `pointer-coarse:h-11` del propio `Button`.
- **Conteo real:** typecheck de ui, portal y web verde; `@iwana/ui` 54/589; portal, specs relacionadas (`--findRelatedTests`) 54 suites en verde tras el ajuste (antes 3 rojos, las specs de arriba); web relacionadas 4 suites, 24 tests; `src/architecture` de portal y web 2/5 cada uno, sin cambio de línea base.
- **Deuda:** `authClassNames.primaryButton` de `LoginForm` (web) conserva `h-14` local: §4.3 lo prohíbe; ola 5/6 por pantalla.
- **No verificado:** suites completas de portal y web (B10), E2E que esperen 48 px o `min-h-11`, navegador.

### B7 — Gate, hueco B y capturas (`sr-qa`)

- **Gate:** U1 `table` y U1 `checkbox` encendidas (`ENABLED_RULES.app`; `OFF_RULES` vacío) en `packages/ui/src/architecture/ui-reuse.engine.ts`; el mensaje de «sube» nombra el primitive («usa Table/Checkbox de @iwana/ui»). Línea base sin subir respecto a la ola 0: portal `table` 72/61, `checkbox` 52/40; web 6/5 y 3/3 (sembradas con script temporal porque `pnpm ui:baseline` no siembra reglas nuevas; luego «sin cambios»). Mutaciones temporales revertidas: el spec falla con «supera la línea base», «no está en la línea base» y la pista del primitive, y `ui:baseline` se niega (exit 1). Spec del motor 68 → 69 tests.
- **Hueco B:** `web-centro-control-portada.spec.ts`: la fixture suma «Empresa Theta» y «Empresa Iota» (cola de 6 filas); helper `expandQueue` antes de los enlaces que quedan tras «Ver los N restantes» (CA-PP2-03, CA-PP3-03, §8.0), §3.33 v2.32. Con `maxVisible = 6` (mutación revertida) fallan CA-PP-03 (6 > 4) y CA-PP2-06 (934 > 900 px); con 4 pasan. CA-PP2-06 cubre ahora la altura de la cola plegada (pendiente de B5 de la ola 0).
- **PNG:** 12 `chromium-linux` regenerados en `portal-settings-access-ui.spec.ts-snapshots/` y `portal-settings-organization-ui.spec.ts-snapshots/` (las capturas móviles y de tableta bajan 10-42 px de alto por el retiro de `lg`); segunda corrida sin `--update-snapshots` en verde. Los `win32` quedan para el dueño en Windows (desfasados hasta entonces).
- **Specs ajustadas (para B8):** `portal-settings-access-ui.spec.ts:698` y `portal-settings-organization-ui.spec.ts:630`, `>= 44` → `toBe(40)` (§3.1 v2.32: con ratón `md` mide 40; el 44 lo da `pointer-coarse`); los títulos siguen diciendo «44px». `web-centro-control-portada.spec.ts` (fixture y `expandQueue`). `ui-reuse.engine.spec.ts` (infraestructura).
- **Humo E2E (`--workers=1 --retries=0`):** web 49/49 (`admin-bootstrap`, `web-auth-dashboard`, `web-centro-control-portada`, `web-shell-sidebar-touch-a11y`); portal 77/77 (`branding-smoke` 6, `dashboard-empresa` 47 —incluido CA-PA-01—, `login-branding` 2, `settings-access-ui` 12, `settings-organization-ui` 10). Sin `[DEFECTO B1-B6]`.
- **Alto mínimo tras B6:** ninguna aserción de E2E cae sobre un botón migrado; `portal-operations-consola-ot-r2` 5/5, `portal-network-interfaces-a11y` 14/14, `portal-shell-touch-a11y` 1/1, `portal-busqueda-global` 18/18 (9 skipped, API real). Ninguna spec emula puntero grueso.
- **No verificado:** los 44 px con puntero grueso (ninguna spec lo prueba); specs «live» (`portal-mod05-equipos-suscriptor-live`, variantes API real); E2E de las pantallas de B6 sin aserción de alto; build E2E sobre árbol con cambios ajenos y sin API; `ui:baseline` con Node 24.

### B8 — Revisión de pruebas (`test-change-reviewer`)

Solo lectura, hunks de la ola 1. **Veredicto:** los seis ajustes (`Avatar.spec`, `AccessControlSettingsClient.spec` ×2, `PagePermissionGate.spec`, E2E de ajustes `toBe(40)`, `web-centro-control-portada`, `ui-reuse.engine.spec`) los exige el contrato (§2.1, §2.5, §3.1, §3.33, §4.3, §4.5); ninguna otra spec existente cambió en la ola 1. Corridas aisladas: 86 y 98 tests en verde. Hallazgos y cierre:

| #   | Gravedad | Hallazgo                                                                                                   | Cierre                                                                                                                                                                                         |
| --- | -------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Media    | §8.0 de `web-centro-control-portada` vacío: con 6 filas, la fila vigilada queda tras el pliegue            | `sr-qa`: `expandQueue` + `toHaveCount(6)`; con `HISTORY_RECENT` (mutación revertida) falla (7)                                                                                                 |
| 2   | Media    | Sin cobertura táctil de 44 px tras `toBe(40)`                                                              | `sr-qa`: `describe 'con puntero grueso'` (`hasTouch`, `isMobile`, 390×844; confirma `matchMedia('(pointer: coarse)')`): «Crear perfil», «Usar este perfil» y «Crear sede» `toBe(44)`, en verde |
| 3   | Baja     | `expandQueue` condicional (posible flake)                                                                  | Espera `aria-busy` y `toBeVisible()` sin `if`                                                                                                                                                  |
| 4   | Baja     | CA-PP-03 no fija 4 ni el orden completo                                                                    | `toHaveLength(4)` y orden sobre las 6 desplegadas                                                                                                                                              |
| 5   | Baja     | Títulos «target 44px» con alto 40                                                                          | «alto de Button md con ratón»                                                                                                                                                                  |
| 6   | Baja     | Nada fija la receta de tamaño de `Button`                                                                  | `VisualLanguage.spec.tsx` «receta de tamaño (§3.1 v2.32, D3)» para `md`, `sm`, `icon`, `icon-sm`; quitar `pointer-coarse:h-11` (mutación revertida) da 1 rojo                                  |
| 7   | Baja     | `Avatar.spec` solo recorre `variant="default"`                                                             | `fe-platform`: añade `soft`; título «circular por defecto»                                                                                                                                     |
| 8   | Baja     | «Volver a la lista» de `AccessControlSettingsClient.tsx:1796` conserva `min-h-11` (§4.3) y su spec lo fija | Deuda de adopción, ola 5 (Configuración)                                                                                                                                                       |

PNG sin cambios con estos ajustes: `portal-settings-access-ui` y `-organization-ui` 24/24 sin `--update-snapshots`.

### B9 — Veredicto visual (`ds-owner`)

Código, render real de 15 primitives en claro y oscuro a 1280 y 390 px (componentes y `globals.css` compilados en el scratchpad) y PNG antes/después. **Aprobado con observaciones, 88/100: P0 0, P1 0, P2 2, P3 6.**

- **P2-1 (B1, accesibilidad):** el foco podía caer en `body` al cerrar una capa sin disparador ni respaldo (§3.16 req. 4). **Cerrado:** el registro de capas envía el foco a `<main>` (le pone `tabindex="-1"` si no lo tiene) como último recurso.
- **P2-2 (B5):** `ChartCard` con gráfica fija de 256 px; §3.3 pide 224/256/288 por breakpoint. **Aceptado solo como atajo:** se corrige antes de que el Inicio o un tablero adopte `ChartCard`, junto con `Chart` v1.0 (sin `kind="area"`).
- **P3 cerrados:** `ReceiptProgress` «N de M» con `whitespace-nowrap`; barra lima de `ListboxOption` `rounded-r-full`; `Avatar` con unión discriminada (`tile` no admite `xl`).
- **P3 abiertos:** chip `Badge neutral` de `ListboxOption` en oscuro se funde con la fila activa (legible); `tile lg` de 48 px es un círculo exacto (observación para el dueño); en ajustes, acciones de fila apiladas en móvil y banda de cabecera de «Sedes registradas» corta (previos a la ola, van a la ola 5).
- **Decisiones y desviaciones:** acepta B2 (fondo `dark-surface-4` de la opción activa, igual que la lámina), B3 (`ListToolbar busy` deja operables buscador y chips; la pantalla descarta la respuesta anterior), B4 (baldosa 36 px en `compact`, `KeyFactsPanel` como `Card role="complementary"`, `tile xl` = `lg`, `scroll-padding-bottom` literal de §3.13) y B5 (pista de `ReceiptProgress` con los tokens, no la cadena de clases). Rechaza «no mover el foco» de B1 y fija `<main>`.
- **Enmiendas (aditivas; las siete aprobadas por el dueño/CTO el 2026-12-11 e incorporadas en el contrato v2.34):** §3.16 req. 4 «sin disparador ni respaldo, el foco va al `<main>` (`tabindex="-1"`, que el shell declara)»; §3.38 opción activa en oscuro; §3.15 `ListToolbar` en carga; `EntityHeader compact` con `tile md` 36 px; `KeyFactsPanel` `<aside>` o `role="complementary"` sobre `Card`; `tile` admite `sm`/`md`/`lg`; §3.39 la pista comparte tokens, no clases.
- **PNG:** acepta los 12; seis vistos uno a uno y seis condicionados (misma causa, alto −10 a −42 px). Los `win32` siguen desfasados.
- **No verificado:** render de `Toast`, `Dialog`, `ConfirmDialog`, `ModuleDashboard`, `ChartCard` con Recharts y columna fija en oscuro; Exo 2 no cargada; lector de pantalla y puntero grueso reales.

### Defecto de B1 hallado tras B9

- **Síntoma:** `web-centro-control-portada.spec.ts:421` falló 3/3 en `:511` (`toBeFocused`): tras cerrar «Cerrar definitivamente», el foco no volvía a «Crear cuenta».
- **Causa raíz (`fe-platform`):** en `PlatformUserCreateDialog.tsx` el `ConfirmDialog` es hijo del `Dialog` y se desmontan juntos. El exterior devolvía el foco a «Crear cuenta»; la confirmación, cuyo disparador estaba dentro del diálogo ya desmontado, caía en el último recurso `<main>` y pisaba ese foco.
- **Arreglo (una vez, `lib/layer-stack.ts`):** el último recurso no actúa si queda otra capa abierta ni si `document.activeElement` ya es un elemento conectado distinto de `body`. Prueba nueva en `DialogLayers.spec.tsx` (capas anidadas desmontadas a la vez) que falla sin el arreglo. E2E `web-centro-control-portada` 41/41; `@iwana/ui` 54 suites, 595 tests.
- **No verificado:** orden de cierre inverso (interna después de externa) y el clic sin foco real de Safari.

### B10 — Gates (`gate-verifier`)

2026-12-11, en serie, `--force --concurrency=1 -- --maxWorkers=2`, `Cached: 0 cached, 2 total` en los tres.

- **Primera corrida: rojo.** `StockIssueComposer.spec.tsx:586` («confirmar el alta devuelve el foco al buscador…»): la pantalla enfoca el buscador justo antes de abrir el panel y el registro de capas devolvía el foco al botón pulsado. Regresión de B1 (falla también aislado; pasaba en B0). **Arreglo (`fe-platform`, `lib/layer-stack.ts`):** se guarda el foco del instante del clic; si al abrir la capa el foco cambió, la pantalla lo movió a propósito y ese es el destino; si no, el control pulsado (§3.16 req. 4). +1 test en `DialogLayers.spec.tsx` que falla sin el arreglo. Barrido heurístico de «enfocar y luego abrir»: además `UsersClient.tsx:~572`, cubierto (15 specs de `components/users`, 193 tests).
- **Segunda corrida: verde.**

| Paquete         | Suites B0 → ahora | Tests B0 → ahora | Fallidos | Skipped |
| --------------- | ----------------- | ---------------- | -------- | ------- |
| `@iwana/ui`     | 23 → **54**       | 312 → **596**    | 0        | 0 → 0   |
| `@iwana/web`    | 48 → 48           | 449 → 449        | 0        | 0 → 0   |
| `@iwana/portal` | 500 → 500         | 6144 → 6144      | 0        | 1 → 1   |

- **Gates:** lint 0 errores (ui 0 avisos; web 7 y portal 42 avisos en archivos que la ola no tocó, primera corrida); typecheck de los tres verde; `pnpm ui:baseline` «sin cambios» en los tres; `pnpm sync:skills:check` OK (43 skills); sin `console.*`/`logger.*` nuevos en el diff ni en los archivos nuevos de `packages/ui`, `apps/web/src` y `apps/portal/src`. OpenAPI, migraciones y boundaries no aplican.
- **Humo E2E tras los cambios de foco (`sr-qa`, `--workers=1 --retries=0`, sin `--update-snapshots`):** web 49/49; portal 79/79 (incluye los casos de puntero grueso y las 24 capturas de ajustes con los PNG nuevos).
- **Veredicto G6: verde.**

### Cierre de la ola 1

- **Terminado:** 45 primitives nuevos o ampliados en `@iwana/ui`, cada uno con spec y fila en `core-components` (311 → 311+ exportaciones medidas por bloque); U1 `<table>` y checkbox encendidas con línea base; `Button size="lg"` retirado; hueco B cerrado; PNG `chromium-linux` regenerados; conteos sin bajar de B0; lint y typecheck en verde.
- **Atajos vivos:** `DialogContent` sin `size` y `EmptyState` sin `variant` en modo heredado (ola 6); alto fijo de 256 px de `ChartCard` (antes de su adopción); un clic cuenta como disparador 10 s; `FormActionBar` fuera de `SettingsLayout`.
- **Decisiones cerradas (dueño/CTO, 2026-12-11):** las siete aclaraciones de B9, en el contrato v2.34 (verificadas en §2.1, §3.14, §3.15, §3.16, §3.38 y §3.39); la enmienda de ADR-112 v1.1 (D5 admite `area` y `Sparkline`, D6 exime a `Sparkline` de tabla; riesgos 6 y 26 resueltos). `Sparkline` se construye con su adopción en el Inicio, tras medir el chunk (condición del ADR).
- **Publicación y G6.5 (2026-12-12):** commits `9d608326` (olas 0 y 1), `45219a23` (PNG `chromium-linux`) y `0fae1835` (contrato v2.34 y ADR-112 v1.1), en un push a `main`. CI 48928786275 en **failure**: 1 test rojo de 6142 en el portal (`ui-reuse.arch.spec.ts:39`, base U5 de `DashboardClient.tsx` holgada: 9 frente a 8, porque el commit dejó fuera el import ajeno de `hasPortalMetricSeries`); E2E Web Admin Smoke 48928786273 en success. Corregido en `99ca5672` (base 9 → 8): CI 48958797198 y E2E Web Admin Smoke 48958797280 en **success**. G6.5 en verde. La sesión de la minigráfica, cuando commitee, debe subir esa base a 9 con justificación o importar por otra vía.
- **Pendientes de ejecución:** PNG `win32` (dueño, Windows); `Chart` v1.0 → área y alto responsivo (antes de adoptar `ChartCard`); `<main>` con `tabIndex={-1}` en el shell (ola 2); «Volver a la lista» con `min-h-11` y `h-14` de `LoginForm` (olas 5/6).
- **No verificado:** navegador real de los primitives que no renderizó B9 (`Toast`, `Dialog`, `ConfirmDialog`, `ModuleDashboard`, `ChartCard`), Safari/Mac y táctil reales, lector de pantalla, E2E fuera del humo tras los cambios de foco, specs «live», cobertura y la atribución exacta de las altas por bloque. Líneas agregadas y quitadas de la ola no medidas: el árbol mezcla la ola 0 sin commitear y cambios de otras sesiones.

## Ola 2 — Shell

Encargo: `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA2-v1.0.md`.

### Línea base (B0)

`gate-verifier`, 2026-12-12, 05:17-05:28, `HEAD` `8efd6785`. Última corrida de CI de `main` (`gh run list --branch main --limit 1`): `E2E Web Admin Smoke`, run 48958797280, success.

**Cambios ajenos sin commitear (otras sesiones, no tocados):** `apps/api/src/modules/crm/attributions/tests/attributions.service.spec.ts`, `apps/api/src/modules/crm/expedientes/dto/create-contact-attempt.dto.ts` y `create-coverage-check.dto.ts`, y en el portal `components/dashboard/DashboardClient.tsx`, `DashboardClient.spec.tsx` y `components/shared/portal-ui.tsx`. Propios de la ola: el plan y los dos prompts de la ola 2.

**Tests** (en serie, `pnpm exec turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`, `Cached: 0 cached, 2 total` en los tres):

| Paquete         | Suites            | Tests (pasados / fallidos / total) | Skipped | Cobertura | Duración |
| --------------- | ----------------- | ---------------------------------- | ------- | --------- | -------- |
| `@iwana/ui`     | 54/54             | 596 / 0 / 596                      | 0       | no medida | 10,4 s   |
| `@iwana/web`    | 48/48             | 449 / 0 / 449                      | 0       | no medida | 27,3 s   |
| `@iwana/portal` | 499/500 (1 falla) | 6142 / 1 / 6144                    | 1       | no medida | 353 s    |

**E2E** (`pnpm exec playwright test --config e2e/playwright.<app>.config.ts --workers=1 --retries=0`, sin `--update-snapshots`; cada app por separado):

| App        | Spec                              | Pasados | Fallidos | Skipped |
| ---------- | --------------------------------- | ------- | -------- | ------- |
| web        | `web-shell-sidebar-touch-a11y`    | 1       | 0        | 0       |
| web        | `web-auth-dashboard`              | 6       | 0        | 0       |
| web        | `web-centro-control-portada`      | 41      | 0        | 0       |
| web        | `web-platform-users-search`       | 1       | 0        | 0       |
| **web**    | **total**                         | **49**  | **0**    | **0**   |
| portal     | `portal-shell-touch-a11y`         | 1       | 0        | 0       |
| portal     | `portal-busqueda-global`          | 18      | 0        | 9       |
| portal     | `portal-settings-federated-shell` | 9       | 0        | 0       |
| portal     | `portal-auth-notifications`       | 1       | 0        | 0       |
| portal     | `portal-dashboard-empresa`        | 47      | 0        | 0       |
| **portal** | **total**                         | **76**  | **0**    | **9**   |

Los 9 skipped de `portal-busqueda-global` son los de «API real» (8 de «Búsqueda global — API real» y 1 de «API real: permisos»): la spec los salta por falta de variables `E2E_*` para sembrar la API real. No se ejecutaron; sin evidencia de ellos. No se actualizó ningún snapshot y `git status` no cambió tras las E2E.

**Gate de reutilización, archivos del shell** (`ui-reuse.baseline.json`; los `layout-client.tsx` de las dos apps no tienen entradas: 0 hallazgos):

| Archivo                                        | Portal U1             | Portal U2 | Portal U5                      | Web U1                | Web U2 | Web U5     |
| ---------------------------------------------- | --------------------- | --------- | ------------------------------ | --------------------- | ------ | ---------- |
| `layout-client.tsx`                            | 0                     | 0         | 0                              | 0                     | 0      | 0          |
| `components/layout/DropdownUser.tsx`           | button 1              | 0         | imported 1                     | button 1              | 0      | imported 1 |
| `components/layout/NotificationBell.tsx`       | button 1              | 0         | imported 2, portal-ui-import 2 | button 1              | 0      | imported 2 |
| `components/layout/Sidebar.tsx`                | button 3              | 0         | imported 1                     | button 1              | 0      | imported 1 |
| `components/layout/TopHeader.tsx`              | button 3              | 0         | imported 2                     | button 3              | 0      | imported 2 |
| `components/layout/PlatformBrandMark.tsx`      | no existe             | no existe | no existe                      | 0                     | 0      | declared 3 |
| `components/search/GlobalSearch.tsx`           | button 1, input 1     | 1         | imported 1                     | input 1               | 1      | imported 1 |
| `components/search/GlobalSearchOverlay.tsx`    | 0                     | 1         | 0                              | button 1              | 1      | 0          |
| `components/search/GlobalSearchResultItem.tsx` | 0                     | 0         | declared 3                     | button 1              | 0      | 0          |
| **Total**                                      | **button 9, input 1** | **2**     | **12**                         | **button 8, input 1** | **2**  | **10**     |

Fuera de U1, U2 y U5, el shell arrastra U4: portal `gray` 68 (DropdownUser 5, NotificationBell 9, PageHeader 3, Sidebar 16, TopHeader 1, GlobalSearch 13, GlobalSearchOverlay 15, GlobalSearchResultItem 15), `palette-state` 3, `shadow-arbitrary` 3 y `rounded-arbitrary` 1; web `gray` 94, `palette-state` 14, `shadow-arbitrary` 4 y `rounded-arbitrary` 1.

**Rojo preexistente (1):** `apps/portal/src/architecture/ui-reuse.arch.spec.ts`, «no sube la línea base»: `U5:portal-ui-import components/dashboard/DashboardClient.tsx: 9 supera la línea base de 8`. Causa (leída del diff): `DashboardClient.tsx` tiene cambios sin commitear de otra sesión que agregan la importación `hasPortalMetricSeries` desde `@/components/shared/portal-ui` (el commit `99ca5672` bajó esa línea base a 8 sobre el árbol commiteado). No es del shell ni de la ola; el cierre no puede sumar fallos nuevos a este.

- **Contra el cierre de la ola 1** (54 / 596 · 48 / 449 · 500 / 6144): sin diferencia en suites ni tests de ui, web y portal. Skipped del portal: el mismo de la ola 1 (`InventoryClient.spec.tsx`).
- **No verificado:** lint, typecheck, cobertura, `pnpm ui:baseline`, las 9 E2E de «API real» de la búsqueda, E2E fuera de las nueve specs del encargo.

### B1 — Menú lateral (`fe-platform`)

- **Primitives (§3.6, §3.37):** `SidebarNav` (aside, cabecera con ranura `badge`, cajón bajo `lg` con `inert`, velo, foco de ida y vuelta, oyente único de `Ctrl/⌘+B`), `SidebarGroup`, `SidebarItem` (+ contador sólido contraído «99+»), `SidebarItemSkeleton`, `SidebarSubmenu` (flyout contraído como divulgación, padre `button`); estado `data-nav` con `SIDEBAR_NAV_BOOTSTRAP_SCRIPT`, `setSidebarCollapsed`, `toggleSidebarCollapsed`, `useSidebarCollapsed`, `getSidebarShortcutKeys`.
- **Archivos:** nuevos `SidebarNav.tsx` y cinco specs, `lib/layer-stack.spec.tsx`, `lib/sidebar-testing.ts`; modificados `lib/layer-stack.ts` (opción `{ modal: false }`: participa en Escape, sin candado de scroll ni foco de retorno), `Tooltip.tsx` (receta §3.6: `rounded-xl`, `shadow-iwana-overlay`, `dark:bg-iwana-neutral-50`, `sideOffset`), `index.ts`, `ui-reuse.baseline.json` de ui (−2 U4 de `Tooltip`), inventario de `core-components` (330 exportaciones).
- **Conteo real (verificado por el orquestador):** `@iwana/ui` 60 suites, 688 tests (B0: 54/596). Por el cambio compartido de `Tooltip` y `layer-stack`: web completo 48/449 y 53 specs del portal que montan tooltip, diálogo o shell, 833 tests, en verde.
- **Para veredicto de B9:** capas no modales en `layer-stack`; aspecto nuevo de todos los `Tooltip`; barra activa contraída `-left-6`/`-left-5.5`; hijo activo `-left-3.25`; aside `lg:sticky lg:h-dvh` con scroll en todo el aside; contador solo `error`/`warning` (el portal usa `primary`: mapear o par sólido nuevo); `SidebarGroup pending` solo en el nombre accesible.
- **Deuda:** P1 el cajón no atrapa Tab (igual que hoy; el contrato no lo exige); P2 flyout sin `max-height`; P2 `Ctrl+B` con el foco en un padre con subsecciones lo remonta y pierde el foco; P2 línea guía a ~1,5 px del centro del icono; P2 contraste del tooltip oscuro sin medir; P3 script previo al pintado sin nonce de CSP.
- **No verificado:** navegador (geometría, transiciones, claro/oscuro), `PointerEvent` real, lector de pantalla, capturas de las apps con el `Tooltip` nuevo.

### B2 — Cabecera y marco (`fe-platform`)

- **Primitives (§3.7, §3.4, §3.16, §3.37):** `ShellHeader` (sticky `h-16` con borde, `raised` a `--z-shell-raised`, botón de contraer `max-lg:hidden` con tooltip y `kbd`, botón de menú `lg:hidden`, ranuras `search` y `actions`); `ShellLayout` (rejilla 18 ↔ 5,5 rem por `data-nav`, una transición de 200 ms, orden cabecera → franja → avisos → `<main id="main" tabIndex={-1} isolate>`, desplazamiento del documento); `ShellNoticeRegion` (host `role="region"` «Avisos del sistema», `aria-live="polite"`, siempre montado). `Tooltip` gana `shortcut` (`kbd`).
- **Archivos:** nuevos `ShellHeader.tsx`, `ShellLayout.tsx` y sus specs; modificados `Tooltip.tsx`, `index.ts` y el inventario de `core-components` (335 exportaciones). `layer-stack.ts` sin cambios.
- **Conteo real (verificado por el orquestador):** `@iwana/ui` 62 suites, 707 tests. Incluye la prueba de dos capas (cajón + `Dialog`: Escape cierra solo la superior y el foco vuelve en cada paso) y el último recurso de foco a `<main>`.
- **Para veredicto de B9:** `ShellLayout` y `ShellNoticeRegion` no figuran en §4.1 (marco sin valores nuevos); franja como prop del marco, no del header; rejilla `1fr` con `min-w-0`; `<main>` sin el `lg:rounded-3xl` del portal; `id="main"` (la lámina usa `contenido`); botón de menú sin tooltip.
- **Para B5/B6:** quitar `overflow-x-hidden` de los layouts (rompe el sticky); el campo de búsqueda trae su `max-w-lg`; un solo `TooltipProvider` en el shell; retirar `headerIconControlClassName` cuando no quede consumidor (`ShellSearchSheet` también lo usa).
- **No verificado:** transición y sticky en navegador, contraste de la franja `primary-300` en oscuro, `pnpm sync:skills:check`.

### B3 — Campana (`fe-platform`)

- **Primitives (§3.26, §3.38):** `ActivityEventRow` (`<li>`, pastilla de 32 px con los pares de `Badge`, `<time>`, enlace solo con ruta interna validada por `isSafeActivityHref`) y `ActivityEventRowSkeleton`; `ActivityBell` (un nombre con estado, popover `role="dialog"` portalado `w-96 max-w-[calc(100vw-1rem)]`, foco atrapado sin `aria-modal`, Escape y × devuelven el foco, clic fuera y «Ver todo» no, cargando/vacío/error con «Reintentar», `open`/`onOpenChange` controlables para que el shell la cierre al abrir la búsqueda). Se registra en `layer-stack` con `{ modal: false }` y devuelve el foco por su cuenta. El mapa acción → icono y tono y el formato de hora quedan en cada app.
- **Archivos:** nuevos `ActivityEventRow.tsx`, `ActivityBell.tsx` y sus specs; `index.ts`; inventario de `core-components` (Prettier reformateó la tabla, sin cambio de contenido). `layer-stack.ts` sin cambios.
- **Conteo real (verificado por el orquestador):** `@iwana/ui` 64 suites, 743 tests; incluye dos capas (campana + `Dialog` real dentro de `ShellLayout`).
- **Para veredicto de B9:** hora ya formateada por la app; «Ver todo, {destino}» en el nombre accesible; textos por defecto de vacío y error en `ui`; el clic fuera solo cierra si la campana es la capa superior; `txt-strong`/`txt-muted` resueltos a `text-iwana-primary` y `text-iwana-neutral-700`.
- **Deuda:** media, sin variante larga de `ActivityEventRow` para el historial (ola 3).
- **No verificado:** navegador, colocación real, lector de pantalla, contraste del popover oscuro.

### B4 — Búsqueda global (`fe-platform`)

- **Primitives (§3.38, §3.7):** `GlobalSearch` (campo desde `lg`, panel §3.10, botón «Buscar» y `ShellSearchSheet` con el mismo árbol bajo `lg`, un `listbox` con grupos y conteo, «Mejor coincidencia», «Ir a», reintento por grupo, doce estados, región viva con 60/300 ms, teclado APG, `open`/`onOpenChange`, `onSheetOpenChange` para `raised`) y `useGlobalSearchShortcut` (oyente único de `Ctrl/⌘+K`; no actúa con capa modal; `preventDefault` solo si abre); tipos `GlobalSearchView`/`Group`/`Row`/`Copy` en `GlobalSearchModel.ts`. `ListboxOption` exporta su receta; `ShellSearchSheet` pasa su Escape a `layer-stack` (`modal: false`): antes un `Dialog` encima no impedía que Escape cerrara la hoja (prueba nueva que falla sin el cambio).
- **Qué queda en las apps:** espera, cancelación, descarte de respuestas viejas, orden §6.1, cálculo de «Mejor coincidencia», `titleSnippet`, cierre al cambiar de ruta y el cableado campana ↔ búsqueda (la lógica de portal y consola no es idéntica).
- **Conteo real:** `@iwana/ui` 65 suites, 792 tests (verificado por el orquestador). Retorno: el comentario de `GlobalSearchModel.ts:6` nombraba el sink de HTML crudo y rompía los controles XSS de `GlobalSearchResultItem.spec.tsx` de web y portal (barren `packages/ui/src/components`); reescrito sin tocar las specs: web `search` 3/34 y portal `search` + `layout` 9/266 en verde.
- **Para veredicto de B9:** «Ir a» como un solo grupo con el área en el detalle; la región viva no cuenta «Ir a»; las filas previas no se deshabilitan mientras carga; `kbd` «Ctrl K» en la primera pintura y «⌘ K» tras montar en Apple; cruzar 1024 px cierra la búsqueda; hoja como capa no modal.
- **Deuda:** media, cada app debe armar `titleSnippet`; baja, `SearchSnippetPill` deprecado hasta B6; baja, contrastes del resaltado y de `opacity-60` sin medir (riesgo 269).
- **No verificado:** navegador, posición y `z-index` del panel, lector de pantalla, contraste oscuro.

### B5 — Adopción en el portal (`fe-platform`)

- **Resultado:** `layout-client.tsx` monta `ShellLayout` (un `TooltipProvider`, sin `overflow-x-hidden` ni `<main>` propio); `app/layout.tsx` inserta el script de `data-nav` en `<head>`; `Sidebar.tsx` sobre `SidebarNav`/`Group`/`Item`; `TopHeader.tsx` sobre `ShellHeader` con `GlobalSearch` y `useGlobalSearchShortcut`; `NotificationBell.tsx` queda como envoltorio fino de `ActivityBell` (lo importa `DashboardClient.spec.tsx`, de otra sesión) con el mapa `lib/audit-activity-map.ts` y la regla de permiso del API (403 → sin campana, riesgo 98); `DropdownUser.tsx` solo en lo visual. Borrados `GlobalSearchOverlay.tsx`, `GlobalSearchResultItem.tsx` y su spec (los controles XSS pasan a `GlobalSearch.spec.tsx`). Los cuatro contadores del menú son «en riesgo» y mapean a `error` sin ambigüedad.
- **Gate del shell (B0 → B5):** U1 `button` 9 → 1 (`DropdownUser`), U1 `input` 1 → 0, U2 2 → 0, U5 12 → 2; U4 `gray` 78 → 0. Base del portal bajada a mano solo a la baja (23 entradas): `pnpm ui:baseline` se niega por el rojo ajeno de `DashboardClient.tsx`.
- **Specs modificadas (para B8):** `layout/Sidebar.spec.tsx`, `TopHeader.spec.tsx` (reescrita), `TopHeader.search.spec.tsx`, `NotificationBell.spec.tsx` (reescrita), `nav-counters.spec.tsx`, `search/search-model.spec.ts`, `search/GlobalSearch.spec.tsx`, `app/dashboard/layout.spec.tsx`; nuevas `search/search-view.spec.ts` y `lib/audit-activity-map.spec.ts`. Comportamiento que cambia: un `<mark>` literal en un título ya no se interpreta nunca. Fuera del encargo: con 403 o sin módulos buscables y texto escrito, el adaptador devuelve `idle` en lugar de «sin resultados» (CA-4 de la spec de búsqueda).
- **[BLOQUEO] devueltos a `@iwana/ui` (B4b):** `index.ts` no exportaba `GlobalSearch` ni `GlobalSearchModel` (typecheck del portal rojo); «Ir a» se recortaba a 3 filas también en «Vacío inicial» (§3.38 pide todas).
- **Hueco de backend (fuera de la ola):** `QueryAuditLogsDto` no tiene `excludeAccessEvents` para el historial de la empresa; la campana filtra `LIST_ACCESS`/`RECORD_ACCESS` en el cliente (`// atajo:`) y puede mostrar menos de 5. Va a `sr-backend`.
- **Deuda:** P2 ayuda del buscador dependiente de permisos, no el texto fijo de §3.38; P2 tonos antiguos de cuatro acciones en `audit-activity-map` (riesgo 102, prod-ux); P2 la cabecera solo sube a `--z-shell-raised` con la hoja abierta (antes también con el panel de escritorio, §3.7 solo lo pide con la hoja); P3 se quitó el enlace del logo en la cabecera móvil (lo da el cajón).
- **No verificado:** navegador, E2E (B7), contraste, lint del paquete completo; typecheck y jest con la config oficial quedan para después de B4b.

### B1b y B4b — Correcciones de `@iwana/ui` (`fe-platform`)

B1b lo autorizó el usuario (mensaje de la sesión de la ola 0, 2026-12-12: «Sí, pásalo como B1b después de B5»); B4b son los retornos de B5.

- **B4b-1:** `index.ts` exporta `GlobalSearch` y `GlobalSearchModel` (sin colisiones); el typecheck del portal queda limpio.
- **B4b-2:** `visibleRows(group, status)`: «Ir a» muestra todas las secciones en «Vacío inicial» y «Corto»; el tope de 3 rige con texto buscado (§3.38). Prueba que falla sin el arreglo.
- **B1b-1:** bajo `lg`, el cajón abierto es `role="dialog"` `aria-modal="true"` con Tab atrapado (trampa extraída de `ShellSearchSheet` a `lib/focus-trap.ts`); `ShellLayout` expone `useShellContentInert`, que `SidebarNav` llama: cabecera, franja, avisos y `<main>` quedan `inert` y se liberan antes de que `layer-stack` devuelva el foco al botón de menú (Escape, velo y navegación). La prueba de retorno emula que el navegador ignora el foco en `inert` y falla si se invierte el orden.
- **B1b-2:** `Ctrl/⌘+B` con el foco en un subítem, el chevron o el flyout deja el foco en el padre visible; un segundo `Ctrl/⌘+B` lo deja en el mismo ítem.
- **Conteo real:** `@iwana/ui` 65 suites, 805 tests; typecheck y lint de ui limpios; typecheck del portal limpio; web `layout` + `search` 7/61 en verde; `pnpm sync:skills:check` OK. Portal `layout` + `search` + `app/dashboard`: 2 rojos esperados (`Sidebar.spec.tsx` busca `complementary` con el cajón abierto; `GlobalSearch.spec.tsx` CA-6 espera 3 filas de «Ir a» en vacío), devueltos a B5. `layer-stack.ts` sin cambios.
- **Para veredicto de B9:** lectura de «Corto» sin tope; «Cargando» con tope de 3 (salto de 14 a 3 filas al escribir); `role="dialog"` en el `aside` junto a «Navegación principal» (validar con lector); `useShellContentInert` fuera de §4.1.
- **Deuda:** `Dialog` y `ActivityBell` conservan su propia trampa de Tab (migrar a `lib/focus-trap.ts`).
- **No verificado:** navegador, lector de pantalla, `checkVisibility` real.

### B6 — Adopción en la consola (`fe-platform`)

- **Resultado:** `layout-client.tsx` monta `ShellLayout` con franja (sin `h-screen overflow-hidden` ni `<main overflow-y-auto>`: desplaza el documento); script de `data-nav` en `app/layout.tsx`; `Sidebar.tsx` sobre `SidebarNav` con los rótulos y permisos de hoy y `Badge` «Plataforma» en la ranura `badge`; `TopHeader.tsx` sobre `ShellHeader` con un solo `GlobalSearch` y `useGlobalSearchShortcut`; `NotificationBell.tsx` es `ActivityBell` sobre el registro de plataforma (sin «Avisos del directorio»). Nuevos `platform-nav.ts` (fuente única del menú y de «Ir a»), `search-view.ts`, `lib/platform-activity-map.ts`, `search-test-fixtures.ts`, `TopHeader.spec.tsx`. Borrados `GlobalSearchOverlay.tsx`, `GlobalSearchResultItem.tsx` y su spec (controles XSS movidos a `GlobalSearch.spec.tsx` y `SearchXssChainPoC.spec.tsx`).
- **Conteo real (verificado por el orquestador):** `@iwana/web` 48 suites, 461 tests (B0: 48/449); typecheck limpio; lint 0 errores (7 avisos previos, ninguno en archivos tocados).
- **Gate del shell (B0 → B6):** U1 `button` 8 → 1 (`DropdownUser`), `input` 1 → 0, U2 2 → 0, U5 10 → 4 (`DropdownUser` 1, `PlatformBrandMark` 3); U4 del shell en 0. Base de web bajada con el motor solo sobre `apps/web`, solo a la baja.
- **Specs modificadas (para B8):** `Sidebar.spec.tsx` (landmarks y clases → §3.6/§3.37; Escape del cajón y tooltip contraído pasan a las specs del primitive), `NotificationBell.spec.tsx` y `search/GlobalSearch.spec.tsx` (reescritas), `SearchXssChainPoC.spec.tsx` (renderiza la fila real), `layout.spec.tsx` (+1).
- **Huecos de backend (fuera de la ola; `sr-backend` con `sec-eng`):** `/search/global` sigue enviando el correo en `subtitle`, en `title` sin nombre y en `route` (el cliente lo quita de la fila, pero el dato viaja al navegador); sin señal de coincidencia exacta («Mejor coincidencia» no construible), sin límites ni auditoría de la consulta ni «N suscriptores» (riesgo 259); estado y rol llegan como texto en inglés o mayúsculas y se remapean con heurística; «Coincide el correo» se infiere del resaltado.
- **Decisiones del dueño abiertas:** dos «Plataforma» en el aside (etiqueta de marca y rótulo de Ajustes, riesgo 233); «Ver todo» dice «Registro de actividad» y el menú «Historial de cambios»; área de «Ir a» inferida («Página principal» y «Plataforma»).
- **Deuda:** P2 duplicación portal/consola (`foldText`, `titleSnippetOf`, «Ir a», esqueleto del hook, mapa de actividad); P2 `PlatformBrandMark` con 3 U5; P2 la clave de plegado pasa a la compartida y la preferencia se reinicia una vez; P3 claves `PLATFORM_UI_COPY.shell.*` sin consumidor.
- **No verificado:** navegador, E2E, pantallas que dependieran del `<main overflow-y-auto>` anterior, lector de pantalla.

### B7 — Gate y E2E (`sr-qa`)

- **E2E (`--workers=1 --retries=0`):** web 57 pasados, 1 fallido (B0: 49/49; suma `admin-bootstrap` y la spec nueva); portal 112 pasados, 5 fallidos, 9 skipped de «API real» (B0: 76 + 9 skipped).
- **[DEFECTO B2] P1:** a 390 px el documento mide 854 px (1150 px a 1024) en `/dashboard/settings/organization`: los `span.sr-only` absolutos de la tabla (`OrganizationSettingsClient.tsx:812-813`) escapan del `overflow-x-auto`, y `ShellLayout` ya no lleva el `overflow-x-hidden` que lo tapaba. Afecta a toda tabla con `sr-only` en un contenedor con desplazamiento horizontal; la spec solo miraba `body`. Devuelto a `fe-platform` (recorte `overflow-x-clip` en la columna del shell).
- **[DEFECTO B1] P2:** el enlace de marca del cajón mide 32 px con puntero grueso (`SidebarNav.tsx:~969`); rompe CA-T1 de web y los 44 px del portal. Devuelto a `fe-platform`.
- **Specs ajustadas (para B8), §3.6, §3.7, §3.38:** `web-shell-sidebar-touch-a11y` (cajón `dialog`, `hasTouch`), `web-centro-control-portada` (CA-PP2-03 un `listbox`; CA-PP-06 y CA-PP2-04 con los dos GET a `/platform-audit-logs`), `portal-auth-notifications` (campana «Actividad reciente»), `portal-busqueda-global` (hoja con `hasTouch`, `Alert` sin `role` en el panel, «Reintentar» fuera del `listbox`), `portal-shell-touch-a11y` (`hasTouch`, permiso `audit.logs.read`, marca medida en el cajón), `portal-settings-organization-ui` (`scrollTo(0,0)` antes de la captura completa: el documento es ahora el que desplaza); `e2e/r41-shards.json` con la spec nueva del portal (gate de reparto 23/23; `baseline.passed` sin tocar, es de `plat-ops`).
- **E2E nuevas:** `web-shell-navegacion.spec.ts` (9/9) y `portal-shell-navegacion.spec.ts` (9): contraer con botón y `Ctrl+B` con persistencia, exclusiones del atajo, tooltip por teclado, cajón a 390 px modal con foco atrapado y retorno, cruzar 1024 px, Escape con dos capas, campana, `Ctrl+K` (panel, hoja y sin efecto con el cajón abierto), cabecera de 64 px sticky, `main#main[tabindex=-1]`, desplazamiento del documento en una pantalla larga de web. Flyout contraído no ejecutable: ninguna app monta `SidebarSubmenu` (lo cubre su spec de `@iwana/ui`).
- **PNG `chromium-linux` regenerados (8):** `portal-settings-access-ui` 6 y `organization-desktop` 2 (cabecera 69 → 64 px, aside, campana, `Tooltip`). No se regeneraron `organization-mobile`/`tablet` (fijarían el desborde). `win32` para el dueño.
- **Gate `src/architecture`:** web 2/2 suites, 5/5; portal rojo solo por el U5 ajeno de `DashboardClient.tsx`. Ninguna base del shell subió.
- **No verificado:** resto de la suite E2E, lector de pantalla, contraste oscuro, PNG `win32`.

#### Segunda corrida

Tras el cambio de `fe-platform` en `@iwana/ui` (`ShellLayout.tsx:71` con `overflow-x-clip` en la columna del contenido; `SidebarNav.tsx:969` con `pointer-coarse:min-h-11 pointer-coarse:min-w-11` en el enlace de marca). Todo en serie, `--workers=1 --retries=0`, sin código de producción tocado.

- **[DEFECTO B1] cerrado:** `web-shell-sidebar-touch-a11y` 1/1 y `portal-shell-touch-a11y` (`hitboxes ≥ 44 px`) pasan.
- **[DEFECTO B2/B5] sigue abierto: el arreglo no recorta el desborde.** Ancho medido de `document.documentElement.scrollWidth` en `/dashboard/settings/organization`:

  | Ventana | `scrollWidth` | `clientWidth` | Cabecera con `scrollY` 600 |
  | ------- | ------------- | ------------- | -------------------------- |
  | 390 px  | 854           | 390           | `top` 0, alto 64 (sticky)  |
  | 1024 px | 1150          | 1024          | `top` 0, alto 64 (sticky)  |
  | 1440 px | 1440          | 1440          | `top` 0, alto 64 (sticky)  |

  Causa: los dos `span.sr-only` absolutos de la tabla (derecha en 731 y 854 px) tienen como bloque contenedor el inicial, porque ninguno de sus ancestros está posicionado (la columna calcula `overflow-x: clip` y `position: static`). Un `overflow` en un ancestro no posicionado no recorta a un descendiente absoluto. Hace falta `relative` en la columna de `ShellLayout` o en el contenedor `overflow-x-auto` de la tabla (`OrganizationSettingsClient.tsx:812-813`), o que el `sr-only` de la tabla quede dentro de un contenedor posicionado.

- **PNG `organization-{mobile,tablet}-{light,dark}`: no regenerados**, porque el desborde sigue y fijarían 854 y 1150 px como línea base. Siguen rojos (4).
- **Efecto lateral del cambio:** `portal-settings-access-ui` `tablet light` y `tablet dark` pasaron a rojo (566 y 683 px distintos, mismo tamaño 1024 × 1194, determinista en dos corridas). Es una diferencia de glifos en la tabla de perfiles, sin cambio de maquetación. No se regeneraron: queda para decidir si se aceptan con la corrección del desborde.
- **Ajuste de prueba propio:** `web-shell-navegacion` y `portal-shell-navegacion` (caso del marco) rechazaban cualquier `overflow` no `visible` en los ancestros de `<main>`; ahora aceptan `clip` en el eje X, que no crea contenedor de scroll ni rompe `sticky`. Con eso ambos casos pasan.
- **Conteos finales:** web 58/58 (`web-shell-sidebar-touch-a11y`, `web-auth-dashboard`, `web-centro-control-portada`, `web-platform-users-search`, `admin-bootstrap`, `web-shell-navegacion` 9/9). Portal 111 pasan, 6 fallan (4 de `organization-ui` mobile/tablet y 2 de `access-ui` tablet), 9 skipped de «API real»; `portal-shell-navegacion` 9/9.
- **No verificado:** PNG `win32`, lector de pantalla, contraste oscuro, resto de la suite E2E.

#### Tercera corrida

Tras `relative` junto a `overflow-x-clip` en la columna de `ShellLayout` (`ShellLayout.tsx:72`). Todo en serie, `--workers=1 --retries=0`, sin código de producción tocado.

- **[DEFECTO B2/B5] cerrado.** `document.documentElement.scrollWidth` en `/dashboard/settings/organization`, con la cabecera medida tras desplazar a `scrollY` 600:

  | Ventana | `scrollWidth` | `clientWidth` | Cabecera                  |
  | ------- | ------------- | ------------- | ------------------------- |
  | 390 px  | 390           | 390           | `top` 0, alto 64 (sticky) |
  | 1024 px | 1024          | 1024          | `top` 0, alto 64 (sticky) |
  | 1440 px | 1440          | 1440          | `top` 0, alto 64 (sticky) |

- **PNG `chromium-linux` regenerados (6) y confirmados con una corrida sin `--update-snapshots`:**
  - `organization-{mobile,tablet}-{light,dark}` (4): el documento mide 390 × 4103 px y 1024 × 2935 px (antes 854 y 1150 de ancho por el desborde); la tabla de sedes desplaza dentro de su tarjeta. Cambia además el shell (cabecera de 64 px, aside, campana, `Tooltip`).
  - `access-tablet-{light,dark}` (2): `access-ui` tablet seguía rojo sin actualizar (1946 y 2463 px distintos, mismo tamaño 1024 × 1194, sin movimiento de bloques visible); es diferencia de glifos tras el `relative` y el recorte de la columna. Regenerados por instrucción; `ds-owner` los juzga en B9.
- **Conteos finales:** web 58/58 (`web-auth-dashboard` 6, `web-centro-control-portada` 41, `web-platform-users-search` 1, `web-shell-navegacion` 9, `web-shell-sidebar-touch-a11y` 1) más `web/admin-bootstrap` 1/1 aparte. Portal 117 pasan, 0 fallan, 9 skipped de «API real» (`portal-busqueda-global` 27, `portal-dashboard-empresa` 47, `portal-settings-access-ui` 13, `portal-settings-organization-ui` 11, `portal-settings-federated-shell` 9, `portal-shell-navegacion` 9, `portal-settings-branding-smoke` 6, `portal-login-branding` 2, `portal-auth-notifications` 1, `portal-shell-touch-a11y` 1).
- **Corrección a corridas anteriores:** `admin-bootstrap` vive en `e2e/tests/web/admin-bootstrap.spec.ts`, fuera del patrón de las corridas previas (filtro por `e2e/tests/admin-bootstrap.spec.ts`, sin coincidencia); se corrió por separado en esta pasada.
- **No verificado:** PNG `win32`, lector de pantalla, contraste oscuro, resto de la suite E2E, el gate `src/architecture` tras los cambios de `@iwana/ui` (último dato: web verde y portal rojo solo por el U5 ajeno de `DashboardClient.tsx`).

### B8 — Revisión de pruebas (`test-change-reviewer`)

Solo lectura; `git diff HEAD` de las specs existentes modificadas o borradas de B1-B7 (no las nuevas; sin `DashboardClient.spec.tsx`). Corridas aisladas en serie, `--maxWorkers=2`: portal `search` + `NotificationBell` + `TopHeader` ×2 + `nav-counters` + `Sidebar` + `app/dashboard/layout` 9 suites / 255 tests en verde; web `search` + `NotificationBell` + `Sidebar` 4 / 57 y `(protected)/layout` 4 tests; ui `ShellSearchSheet` 4 tests. No corrí Playwright.

**Veredicto: condicionado.** Los ajustes de rótulos, roles, clases y estructura los exige el contrato v2.34 (§3.4, §3.6, §3.7, §3.16 req. 4, §3.26, §3.37, §3.38). Los controles XSS de búsqueda sobreviven en las dos apps, la regla de permiso de la campana (riesgo 98) y la exclusión de consultas de acceso están cubiertas. Quedan 3 **posibles regresiones** (Media) sin regla que las justifique y 8 hallazgos Bajos; las Medias no deben cerrarse sin respuesta de `fe-platform` o decisión de AI-EM-ARCH.

| Spec                                                                                                                                                                                  | Cambio                                                                                                                            | Motivo en producción                                                                                               | Regla                                                                                                                                                                         | Veredicto                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| portal `app/dashboard/layout.spec.tsx`                                                                                                                                                | velo `.fixed` → estado `mobileOpen`; `<main tabindex=-1>`, un solo `<main>`, sin `overflow-x-hidden`, región «Avisos del sistema» | `ShellLayout` y `SidebarNav`                                                                                       | §3.4, §3.6, §3.16 req. 4; el velo lo cubre `SidebarNav.spec.tsx:126-132`                                                                                                      | justificado                                                                                      |
| portal `Sidebar.spec.tsx`                                                                                                                                                             | cajón = `dialog` modal; borde `border-line`; icono `neutral-700`; contador `error`; plegado por clase `hidden`                    | `SidebarNav`                                                                                                       | §3.6 (aside, ítem, contador, cajón B1b)                                                                                                                                       | justificado, salvo CA-12 (hallazgo 2)                                                            |
| portal `TopHeader.spec.tsx`                                                                                                                                                           | reescrita: de 15 casos a 6                                                                                                        | `ShellHeader` + cableado campana ↔ búsqueda                                                                        | §3.7, §3.38                                                                                                                                                                   | posible regresión (hallazgo 1)                                                                   |
| portal `TopHeader.search.spec.tsx`                                                                                                                                                    | un combobox → `within(dialog)`; clic en la primera opción                                                                         | `GlobalSearch` único en `@iwana/ui`                                                                                | §3.38 (una sola búsqueda)                                                                                                                                                     | justificado (hallazgo 9)                                                                         |
| portal `NotificationBell.spec.tsx`                                                                                                                                                    | «Notificaciones» → «Actividad reciente»; sin punto, sin amber                                                                     | `ActivityBell`                                                                                                     | §3.26, §3.38; riesgo 98                                                                                                                                                       | justificado (hallazgo 8)                                                                         |
| portal `nav-counters.spec.tsx`                                                                                                                                                        | nombre con «,»; punto → contador sólido `bg-error-700`                                                                            | `SidebarItem`                                                                                                      | §3.6 «Contador contraído» (`error`/`warning`); gana sobre la spec 2026-11-30 §2 (`primary`, punto)                                                                            | justificado                                                                                      |
| portal `GlobalSearch.spec.tsx`                                                                                                                                                        | `Harness`; un grupo «Ir a»; error total como `Button`; límite como `Alert`; XSS migrado                                           | `GlobalSearch` de `@iwana/ui`                                                                                      | §3.38                                                                                                                                                                         | justificado, salvo hallazgos 3, 4, 5, 6                                                          |
| portal `search-model.spec.ts`                                                                                                                                                         | `buildSearchView` → `buildGlobalSearchView`; borra `rateLimitMessage`                                                             | modelo de vista                                                                                                    | §3.38                                                                                                                                                                         | justificado (hallazgo 4)                                                                         |
| portal `GlobalSearchResultItem.spec.tsx` (borrada)                                                                                                                                    | 12 casos                                                                                                                          | fila → `ListboxOption`                                                                                             | §3.38                                                                                                                                                                         | casos 1-11 migrados; falta Ctrl/⌘+clic (hallazgo 3)                                              |
| web `(protected)/layout.spec.tsx`                                                                                                                                                     | +1 caso (franja, un `<main>`, sin `overflow`)                                                                                     | `ShellLayout`                                                                                                      | §3.37, §3.6                                                                                                                                                                   | justificado (aditivo)                                                                            |
| web `NotificationBell.spec.tsx`                                                                                                                                                       | E-2, L-8 y «orden del servidor» salen; entran 9 casos de actividad                                                                | `ActivityBell` sobre `platform-audit-logs`                                                                         | §3.38 «Sale de la campana» (retira «Avisos del directorio»); `list({limit:5, excludeAccessEvents:true})` en `:76`                                                             | justificado                                                                                      |
| web `Sidebar.spec.tsx`                                                                                                                                                                | aside `complementary` + clases → `SidebarNav`; Escape y tooltip pasan al primitive                                                | `SidebarNav`                                                                                                       | §3.6, §3.37                                                                                                                                                                   | justificado (hallazgos 7, 10)                                                                    |
| web `GlobalSearch.spec.tsx`                                                                                                                                                           | reescrita (`Harness`, un listbox, error sin texto del servidor)                                                                   | `GlobalSearch`                                                                                                     | §3.38 (retira error crudo y `listbox` por grupo)                                                                                                                              | justificado (hallazgos 5, 6, 11)                                                                 |
| web `SearchXssChainPoC.spec.tsx`                                                                                                                                                      | renderiza la fila real (`buildGlobalSearchView` + `ListboxOption`)                                                                | la consola ya no pinta fragmentos del motor; `item.highlights` solo se lee para detectar `@` (`search-view.ts:93`) | §3.38                                                                                                                                                                         | justificado: 5 cargas, sonda de sink y parser conservados                                        |
| web `GlobalSearchResultItem.spec.tsx` (borrada)                                                                                                                                       | 9 casos                                                                                                                           | fila → `ListboxOption`                                                                                             | §3.38                                                                                                                                                                         | `parseSearchHighlight` y XSS migrados; «varios fragmentos» y «dos primeros» salen con la función |
| ui `ShellSearchSheet.spec.tsx`                                                                                                                                                        | +1 caso de dos capas; los 3 de trampa de Tab intactos aunque la trampa pasó a `lib/focus-trap.ts`                                 | B1b                                                                                                                | §3.16                                                                                                                                                                         | justificado (aditivo)                                                                            |
| E2E `portal-auth-notifications`, `portal-busqueda-global`, `portal-shell-touch-a11y`, `web-shell-sidebar-touch-a11y`, `web-centro-control-portada`, `portal-settings-organization-ui` | roles, nombres, `hasTouch`, dos GET a `platform-audit-logs`, `scrollTo(0,0)`                                                      | shell nuevo                                                                                                        | §3.6 (cajón `dialog`, 40/44 px), §3.7 (sin logo en la cabecera), §3.38 (`Alert` sin `role`, «Reintentar» fuera del listbox, campana `limit=5` + `excludeAccessEvents`), §2.12 | justificado                                                                                      |
| `e2e/r41-shards.json`                                                                                                                                                                 | +`portal-shell-navegacion.spec.ts` en la parte 1                                                                                  | spec nueva                                                                                                         | `balance.estimatedSeconds` y `baseline.passed` sin tocar (de `plat-ops`)                                                                                                      | justificado                                                                                      |

**Cobertura que no se perdió** (buscada antes de declararla perdida): Escape del cajón, velo, foco de ida y vuelta y dos capas en `SidebarNav.spec.tsx:136, 205-290` y `ShellLayout.spec.tsx:157-250`; tooltip contraído, Escape y foco en `SidebarItem.spec.tsx:141-190`; separador entre grupos en `SidebarGroup.spec.tsx:112-123`; hoja móvil, `Ctrl+K`, un solo oyente, campana ↔ búsqueda en `GlobalSearch.spec.tsx` de ui; sink de HTML crudo y cargas de script e `img` en las dos apps (`GlobalSearch.spec.tsx` portal `:1510-1590`, web `:369-441`); `href` externos en ui `:856`; 44 px del enlace de marca en `SidebarNav.spec.tsx:77-78` y en `portal-shell-touch-a11y`.

| #   | Gravedad | Hallazgo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Devolver a                                                   |
| --- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 1   | Media    | **Posible regresión.** Se borran «mientras los permisos cargan muestra el marcador del campo» y «en modo degradado no ofrece búsqueda ni marcador» (HEAD `TopHeader.spec.tsx:115-150`). Producción: `SearchFieldFallback` ya no existe (`TopHeader.tsx:45-72`; `search={canSearch ? … : null}`), así que con `status: 'loading'` la cabecera no reserva el campo y lo pinta al cargar los permisos (salto de maquetación). §3.7 y §3.38 no retiran el marcador ni piden esa regla. El caso nuevo (`TopHeader.spec.tsx:84`) solo prueba permiso sí/no. Falta una prueba de `loading` | `fe-platform`; si el contrato lo retira, decisión AI-EM-ARCH |
| 2   | Media    | **Posible regresión.** `Sidebar.spec.tsx:724` invierte «grupo recogido con contador muestra el punto» a `span.rounded-full` nulo. Producción: `SidebarNav.tsx:410` solo añade «, con pendientes» a `sr-only`; el punto `h-2 w-2` del encabezado del grupo (HEAD `Sidebar.tsx:167`) desaparece. §3.6 «Contador contraído» sustituye el punto del **ítem** contraído (HEAD `:267`), no el del **grupo** plegado; hoy un usuario vidente no ve pendientes en un grupo plegado. El informe B1 lo lista solo «para veredicto de B9». Requiere decisión                                   | AI-EM-ARCH (regla ambigua) y `ds-owner`                      |
| 3   | Media    | **Cobertura perdida.** El caso borrado «clic normal navega y cierra; Ctrl+clic deja la búsqueda como está» (HEAD `GlobalSearchResultItem.spec.tsx`) no existe en ningún sitio. `GlobalSearch.tsx:362-371` (`onRowClick`: `button !== 0`, `metaKey`, `ctrlKey`, `shiftKey`, `altKey`) no tiene prueba; ui `GlobalSearch.spec.tsx:664` cubre solo el clic simple en la hoja, y `:337` solo `Ctrl+Enter`. §3.38 «Opción» exige que `Ctrl/⌘+clic` abra en pestaña nueva. Ninguna E2E nueva lo toca. Tampoco hay clic simple en el panel de escritorio                                   | `fe-platform` (ui `GlobalSearch.spec.tsx`)                   |
| 4   | Baja     | `rateLimitMessage` se borra (`search-model.spec.ts`, HEAD `:626-636`) y el equivalente de ui (`GlobalSearch.spec.tsx:538-556`) solo prueba 1 s, 20 s y 600 s. Ya no se prueba el redondeo hacia arriba (`GlobalSearchModel.ts:117`, `Math.ceil`: 61 s → «2 minutos») ni «1 minuto». Cambiar `ceil` por `floor` pasa en verde                                                                                                                                                                                                                                                        | `fe-platform`                                                |
| 5   | Baja     | Igualdades relajadas a `>0`: portal `GlobalSearch.spec.tsx:182, 250, 1395, 1438, 1445, 1460` (antes `toHaveLength(2)`: a la vista y en la región viva) y web `GlobalSearch.spec.tsx:113`; `aria-busy` `'false'` → «no `true`» (portal `:567, 593, 1381`). El motivo (el texto sale en el panel y en `role=status`) es válido, pero ya no se detecta que falte la región viva en «Corto» (§3.38: «El mismo texto») ni en los avisos de persistencia. Afirmar `getByRole('status')` en `:182` y `:113`                                                                                | `fe-platform`                                                |
| 6   | Baja     | Regla sin documento: un `<mark>` literal en el título deja la fila **sin resaltado alguno** (portal `GlobalSearch.spec.tsx:1543`, web `:404`, `SearchXssChainPoC` último `describe`; antes el portal resaltaba solo la coincidencia real y mostraba la marca literal como texto). Producción: `search-view.ts` portal `:90` y web `:45`. Es fail-safe y no abre XSS, pero §3.38 no lo dice. Falta también el caso «`<mark>` literal sin coincidencia» (HEAD `GlobalSearchResultItem.spec.tsx`). Requiere decisión: documentarlo en §3.38                                            | AI-EM-ARCH; `sec-eng` si lo juzga                            |
| 7   | Baja     | Web `Sidebar.spec.tsx:160` y `Sidebar.tsx:62`: contraído, el prefijo «iWana neXt» pasa de `lg:sr-only` a oculto (el lector ya no lo lee); el portal ya lo ocultaba, §3.6 no lo fija. Se pierde además la guarda negativa «no reabrir `bg-iwana-primary`/`backdrop-blur`/`bg-white/95`» (BLOQUEO-3 del `Sidebar.spec.tsx` web de HEAD); `SidebarNav.spec.tsx:99-114` no afirma `bg-white` ni esa negación                                                                                                                                                                            | `fe-platform`                                                |
| 8   | Baja     | Regla de permiso de la campana (`NotificationBell.tsx:46-52`): `NotificationBell.spec.tsx:134` solo prueba degradado + 403. Sin prueba: degradado + 200 (debe dibujarla), `status: 'loading'` (no debe pedir), sin `user`. El filtro de accesos (`:52-55`, `trim().toUpperCase()`) solo se prueba con mayúsculas exactas. La regla coincide con `DashboardActivityHistory.tsx:18-19`                                                                                                                                                                                                | `fe-platform`                                                |
| 9   | Baja     | `TopHeader.search.spec.tsx:104-105`: el clic pasa de «Configuración» a la primera opción con un comentario obsoleto («tope de filas»); B4b-2 ya muestra todas las secciones en «Vacío inicial». Mismo patrón en portal `GlobalSearch.spec.tsx:468`: el orden de «Ir a» se afirma en 3 posiciones (antes 4) y el resto con `arrayContaining`, aunque `portal-nav.ts` no cambió                                                                                                                                                                                                       | `fe-platform`                                                |
| 10  | Baja     | Web `GlobalSearch.spec.tsx:352` («con 401 no pinta ningún mensaje propio») no afirma que el panel se cierre (§3.38 «Sesión caducada»); la del portal sí (`:601-604`)                                                                                                                                                                                                                                                                                                                                                                                                                | `fe-platform`                                                |
| 11  | Baja     | La hoja y el cambio de ruta: el caso `onNavigate` se borra (`GlobalSearch.spec.tsx` portal `:788`) y el nuevo solo prueba el panel; la hoja se cierra por el mismo estado `open` (`GlobalSearch.tsx:138`, `routeKey` `:65-75`), sin prueba propia                                                                                                                                                                                                                                                                                                                                   | `fe-platform`                                                |

**Sin hallazgo, con alcance declarado:** controles XSS (los de `GlobalSearchResultItem.spec.tsx` de portal y web están en `GlobalSearch.spec.tsx` de cada app y en `SearchXssChainPoC.spec.tsx`; el vector original —fragmentos crudos del motor— ya no llega al render); exclusión de consultas de acceso (portal por filtro de cliente con `// atajo:`, web por `list({limit:5, excludeAccessEvents:true})`, E2E `web-centro-control-portada` verifica el query); `hasTouch` en las E2E táctiles mide 44 px con puntero grueso y no afirma los 40 px con puntero fino (los cubre `VisualLanguage.spec.tsx` de la ola 1); la retirada del enlace del logo en la cabecera móvil (`portal-shell-touch-a11y`) la respalda §3.7 (la tabla no lo lista) y el informe B5 ya la declara P3.

**No verificado:** ninguna E2E (no las corrí; me apoyo en los conteos de B7); los 12 PNG `chromium-linux` regenerados (juicio de B9); `r41-shards.json` contra el gate de reparto, `baseline.passed` y `estimatedSeconds`; las specs nuevas (`ui`, `search-view.spec.ts`, `audit-activity-map.spec.ts`, `web TopHeader.spec.tsx`); mutaciones de los hallazgos 3-4 (inferidas por lectura, no ejecutadas); lector de pantalla; el comportamiento real de `pointer: coarse` con solo `hasTouch` (lo respalda que B7 detectó con él el defecto del enlace de marca).

### Retornos de B8 (`fe-platform`)

Cerrados #1, #3, #4, #5, #7, #8, #9, #10 y #11; #2 y #6 quedan fuera (ds-owner y orquestador). Sin valores nuevos ni cambios de contrato.

| #   | Cierre                                                                                                                                                                                                                                                                                                                                                                                                                  | Archivos                                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | `SearchFieldFallback` vuelve en el portal: con permisos en `loading`, `SkeletonBlock h-10` (`pointer-coarse:h-11`) en un contenedor `hidden max-w-lg lg:block`, la medida de `Input md` de §3.38. Dos casos: `loading` reserva el campo sin montar la búsqueda; `degraded` sin la clave no ofrece ni reserva. La consola no tiene este caso (`TopHeader` no consulta permisos: siempre monta la búsqueda)               | `apps/portal/src/components/layout/TopHeader.tsx` y `.spec.tsx`          |
| 3   | El código ya cumplía §3.38. Casos nuevos: clic normal navega con `onOpenRow` y cierra y limpia; Ctrl, ⌘, Mayús, Alt y clic central no cierran, no limpian ni cancelan la navegación nativa; sin `onOpenRow` el clic simple deja navegar al enlace                                                                                                                                                                       | `packages/ui/src/components/GlobalSearch.spec.tsx`                       |
| 4   | Límite por hora: 61 s → «2 minutos», 60 s → «1 minuto», 1,2 s → «1 minuto». La regla de `minute` no redondea (usa los segundos tal cual)                                                                                                                                                                                                                                                                                | ídem                                                                     |
| 5   | Igualdades exactas a `toHaveLength(2)` (texto a la vista más región viva) y `getByRole('status')` en «Corto» (portal y web); 3 filas «Ventas y atención» (una por ítem de `portal-nav.ts`). `aria-busy`: el primitive no emite `'false'` (`loading \|\| undefined`), así que se afirma `not.toHaveAttribute('aria-busy')`, más estricto que «no `true`». Esperas con `waitFor` donde la región viva llega 60 ms después | `apps/portal` y `apps/web` `src/components/search/GlobalSearch.spec.tsx` |
| 7   | Prefijo «iWana neXt» contraído vuelve a `lg:in-data-[nav=collapsed]:sr-only`; la guarda contra `bg-iwana-primary`, `backdrop-blur` y `bg-white/95` (más `bg-white`) vuelve                                                                                                                                                                                                                                              | `apps/web/src/components/layout/Sidebar.tsx` y `.spec.tsx`               |
| 8   | Campana del portal: degradado + 200 la dibuja, degradado con conjunto sin la clave no pide, `loading` no pide, sin `user` no pide, acción `' record_access '` filtrada                                                                                                                                                                                                                                                  | `apps/portal/src/components/layout/NotificationBell.spec.tsx`            |
| 9   | Clic por nombre («Configuración») y orden completo de «Ir a» (17 etiquetas, igual que `portal-nav.ts`)                                                                                                                                                                                                                                                                                                                  | `TopHeader.search.spec.tsx`, portal `GlobalSearch.spec.tsx`              |
| 10  | Web, 401: el panel se cierra, sin opciones y con la región viva vacía                                                                                                                                                                                                                                                                                                                                                   | web `GlobalSearch.spec.tsx`                                              |
| 11  | Hoja abierta + cambio de ruta: se cierra y al reabrir el campo está vacío, en las dos apps                                                                                                                                                                                                                                                                                                                              | portal y web `GlobalSearch.spec.tsx`                                     |

**Mutaciones (temporales, revertidas):** `ceil`→`floor` rompe 2 casos de #4; quitar el filtro de modificadores de `onRowClick` o solo `button !== 0` rompe #3; quitar el cierre por ruta rompe #11 en las dos apps; `sr-only`→`hidden` y `bg-white/95 backdrop-blur` en `SidebarNav` rompen #7; quitar `Boolean(user)`, `status === 'degraded'` o el `trim().toUpperCase()` rompe #8; quitar el marcador rompe #1; `showLive=false` rompe 4+ casos de #5; no cerrar con `session-expired` rompe #10; renombrar «Pagos» rompe #9.

**Conteos:** typecheck y lint de `@iwana/ui`, `portal` y `web` sin errores (warnings previos: portal 42, web 7). Jest ui 65 suites / 810 tests (antes 65/805, +5). Portal `layout`+`search`+`app/dashboard` 21 suites / 347 tests en verde. Web completo 48 suites / 462 tests (antes 48/461).

**No verificado:** E2E y Playwright; salto de maquetación real en navegador (solo clases); el conteo previo del portal por carpetas; la prueba de #9 en `TopHeader.search` no se mutó (solo la de orden).

### B9 — Veredicto visual (`ds-owner`)

Render real de portal (`/dashboard`) y consola (Centro de control), builds de producción servidos por Playwright con mocks propios (specs en el scratchpad, `--workers=1 --retries=0`, sin tocar `e2e/` ni código): claro y oscuro, 1280 y 390 px, expandido, contraído con tooltip, cajón, cabecera, búsqueda (panel y hoja: vacío con «Ir a», corto, resultados, activa, sin resultados, error total; límite y error de grupo solo en el portal), campana (eventos, vacío, error, cargando). Más contrato v2.34 y los 12 PNG contra `HEAD`. **Aprobado con observaciones, 84/100: P0 0, P1 0, P2 5, P3 8.** Los P2 no bloquean el cierre de la ola; los cuatro primeros devuelven un bloque, el quinto pide decisión del dueño.

**Hallazgos**

| #   | Sev. | Hallazgo                                                                                                                                                                                                                                                                                                                              | Archivo:línea                                                                                                                   | Bloque / arreglo                                                                                                                                                        |
| --- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | P2   | El conmutador de tema de las dos cabeceras es un óvalo de 44×56 con `rounded-2xl`, borde `gray-200` y fondo `dark-surface-3`, entre botones cuadrados de 40 px (visible en todas las capturas; el botón × de la hoja de búsqueda también es óvalo). §3.7 retira ese control y pide `Button secondary icon`                            | `packages/ui/src/focus.ts:17`, `packages/ui/src/components/ThemeToggle.tsx:7,24`, `ShellSearchSheet.tsx` (importa la constante) | B2 dejó dos consumidores sin migrar y B5/B6 no lo vieron. `fe-platform`: ambos pasan a `Button variant="secondary" size="icon"` y se borra `headerIconControlClassName` |
| 2   | P2   | Cajón de la consola a 390 px: «iWana neXt» se trunca a «iWa…» junto a la etiqueta «Plataforma» (el nombre cede, la etiqueta no)                                                                                                                                                                                                       | `SidebarNav` ranura `badge` (cabecera del aside) + `apps/web/.../Sidebar.tsx:58`                                                | B1/B6. Ver enmienda E5 (el contrato fija la etiqueta «al final de la cabecera», no cómo cabe en 288 px)                                                                 |
| 3   | P2   | La ayuda del campo del portal dice «Busca tickets y usuarios, o ve directo a un módulo.»: «Ticket» no puede verse (§3.36, «Nunca» de §3.38) y no es el texto fijo de §3.38. B5 solo lo anotó como ayuda dependiente de permisos                                                                                                       | `apps/portal/src/components/search/search-view.ts:46`, rótulo `'Tickets'` en `search-model.ts:257`                              | B5. Vocabulario: `system-vocabulary-review`/prod-ux (riesgo 262). No es un valor del DS                                                                                 |
| 4   | P2   | Con los grupos del menú plegados (estado inicial del portal en `/dashboard`: los tres), el usuario vidente no ve ningún pendiente; antes lo daba el punto del encabezado. Es B8 #2, ver veredicto 2                                                                                                                                   | `SidebarNav.tsx:410`                                                                                                            | B1. Decisión del dueño/CTO                                                                                                                                              |
| 5   | P2   | Consola contraída (88 px) y bajo `lg` con el cajón cerrado: ningún texto dice «Plataforma» (la etiqueta se oculta contraída, la cabecera móvil no lleva marca, la franja es `aria-hidden`, sin `sr-only`). §3.37 dice que la franja «nunca es la única señal»; ahí lo es. §3.37 admite «contraído y cajón: no dibujados» (riesgo 234) | `Sidebar.tsx:58` (`lg:in-data-[nav=collapsed]:hidden`), `ShellLayout.tsx:74-79`                                                 | B6 por construcción del contrato. Enmienda E5                                                                                                                           |
| 6   | P3   | A 390 px, tras entrar a la consola el documento quedó en `scrollY` 6 y la franja de 4 px (`top` 58) queda bajo la cabecera de 64 px: en la captura no se ve. A 1280 no pasa. Causa no hallada (¿foco a `<main>` tras el login?)                                                                                                       | `ShellLayout.tsx`                                                                                                               | B2, a investigar; no reproducido fuera del flujo de login                                                                                                               |
| 7   | P3   | «Ir a» de la consola repite el área «Plataforma» en cinco de seis filas: no informa. Origen: `platform-nav.ts`                                                                                                                                                                                                                        | `apps/web/.../platform-nav.ts:39-64`                                                                                            | B6; se resuelve con veredicto 5                                                                                                                                         |
| 8   | P3   | La primera fila de la campana es el único enlace subrayado (solo hay ruta segura en ella): el subrayado parece jerarquía y es dato                                                                                                                                                                                                    | `ActivityEventRow`                                                                                                              | B3, observación                                                                                                                                                         |
| 9   | P3   | Los PNG de página completa fijan que el borde y el fondo del aside terminan a 768 px (aside `lg:sticky lg:h-dvh`): artefacto de la captura, no del uso                                                                                                                                                                                | PNG `access-*`, `organization-*`                                                                                                | B2/B7, aceptado                                                                                                                                                         |
| 10  | P3   | En la hoja de búsqueda el × va a la izquierda del título «Buscar» (preexistente de `ShellSearchSheet`)                                                                                                                                                                                                                                | `ShellSearchSheet.tsx`                                                                                                          | observación                                                                                                                                                             |
| 11  | P3   | Cajón oscuro: `dark-surface-2` sobre el velo se separa poco del fondo (el contrato lo asume: «lo cargan superficie y velo»)                                                                                                                                                                                                           | §3.6                                                                                                                            | aceptado                                                                                                                                                                |
| 12  | P3   | Con el grupo del menú plegado y el rótulo de grupo `text-xs`, «Administración» etc. no cambia de tono al haber ruta activa dentro                                                                                                                                                                                                     | `SidebarNav`                                                                                                                    | observación                                                                                                                                                             |
| 13  | P3   | Banner de shell, flyout y submenú sin consumidor en las dos apps: sus valores no se vieron en render                                                                                                                                                                                                                                  | —                                                                                                                               | no verificable aquí                                                                                                                                                     |

**Lo que se ve bien:** cabecera de 64 px con borde y botón de contraer con tooltip y `kbd` «Ctrl B»; barra lima de la ruta activa a ras del borde contraído; tooltip invertido en claro y oscuro, a 8 px de la barra; franja de 4 px de la consola (`primary` en claro, `primary-300` en oscuro) bajo la cabecera; etiqueta «Plataforma» en `Badge primary` al final de la cabecera del aside; panel de búsqueda con superficie de §3.10, pie de teclas, «5 de 7», «Hay 2 más», opción activa con barra lima y anillo (en oscuro con el mismo fondo del hover, como pide v2.34), «Ir a» sigue operable en «sin resultados» y con una coincidencia; error total como `Alert` con «Reintentar» fuera del `listbox`; campana con eventos, vacío, error con «Reintentar» y cargando con esqueleto, de `w-96` a 1280 y `100vw − 1rem` a 390; cajón de 288 px con velo; documento sin desborde horizontal (390 = 390).

**Veredicto 1 — decisiones «Para veredicto de B9»**

| Bloque  | Decisión                                                                                                                                                             | Veredicto                                                                                                                                                               |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1      | `Tooltip` nuevo en todas las apps                                                                                                                                    | Acepto: es la receta de §3.6 y se ve igual en claro y oscuro. No vi otros tooltips de las apps; lo cubre el humo de B7                                                  |
| B1      | Capas no modales en `layer-stack` (`{ modal: false }`)                                                                                                               | Acepto: mecanismo sin valores visuales. Aclaración E7                                                                                                                   |
| B1      | Barra contraída `-left-6`/`-left-5.5`; hijo activo `-left-3.25`                                                                                                      | Acepto la primera (vista a ras del borde en las dos apps); la segunda no se ve en render (ninguna app monta submenú), queda derivada del contrato                       |
| B1      | Aside `lg:sticky lg:h-dvh` con desplazamiento en todo el aside                                                                                                       | Acepto (hallazgo 9 es solo de captura)                                                                                                                                  |
| B1      | Contador solo `error`/`warning`; el portal mapea `primary` a `error`                                                                                                 | Acepto: es §3.6. No lo vi pintado (mocks sin cifras)                                                                                                                    |
| B1      | `SidebarGroup pending` solo en el nombre accesible                                                                                                                   | Ver veredicto 2 (P2)                                                                                                                                                    |
| B2      | `ShellLayout`, `ShellNoticeRegion` y `useShellContentInert` fuera de §4.1                                                                                            | Acepto las piezas, no el silencio: E1 los agrega a §4.1                                                                                                                 |
| B2      | Franja como prop del marco, no de la cabecera                                                                                                                        | Acepto: §3.37 la llama «opción de franja del shell»                                                                                                                     |
| B2      | `<main>` sin `lg:rounded-3xl`; `id="main"` en vez de `contenido`; botón de menú sin tooltip                                                                          | Acepto: `rounded-3xl` está prohibido por §4.2 P3 y el lienzo plano se ve correcto; `id` es de la lámina, no del contrato; el menú no pide tooltip                       |
| B3      | Hora formateada por la app; «Ver todo, {destino}» en el nombre; clic fuera solo cierra si es la capa superior; `txt-strong/muted` a `primary` y `neutral-700`        | Acepto las cuatro                                                                                                                                                       |
| B4      | «Ir a» como un grupo con el área en el detalle                                                                                                                       | Acepto (es §3.38); el área repetida es el hallazgo 7                                                                                                                    |
| B4      | La región viva no cuenta «Ir a»; filas previas no se deshabilitan al cargar; `kbd` «Ctrl K» y «⌘ K»; cruzar 1024 px cierra; hoja como capa no modal                  | Acepto las cuatro primeras. La hoja: §3.7 la llama «modal» y B4 la registra `modal: false`; falta confirmar que bloquea el desplazamiento del documento (no verificado) |
| B1b/B4b | Salto de 14 a 3 filas al escribir                                                                                                                                    | Acepto: con 3 o más caracteres «Ir a» filtra y se topa en 3 (§3.38); no es movimiento de maquetación sino otra lista                                                    |
| B1b     | Cajón `role="dialog"` `aria-modal` con «Navegación principal»                                                                                                        | Acepto con reserva: validar con lector de pantalla, que sigue sin hacerse                                                                                               |
| B5/B6   | `<mark>` literal sin resaltado; ayuda dependiente de permisos; clave de plegado compartida (la preferencia se reinicia una vez); quitar el logo de la cabecera móvil | Acepto los tres primeros (el segundo con el hallazgo 3); el cuarto: §3.7 no lo lista, pero deja a la consola sin marca bajo `lg` (hallazgo 5)                           |
| B5      | Cabecera sube a `--z-shell-raised` solo con la hoja                                                                                                                  | Acepto (es lo que dice §3.7)                                                                                                                                            |

**Veredicto 2 — B8 #2 (punto del grupo plegado):** no acepto la regresión tal cual. §3.6 sustituye el punto del ítem contraído, no el del grupo; hoy un vidente con los grupos plegados (estado inicial) no ve ningún pendiente. Propongo una receta aditiva para el dueño/CTO (E2): el encabezado de un grupo plegado con pendientes lleva un punto `size-2 rounded-full` `aria-hidden` al lado del nombre, del tono del peor contador de sus ítems (`bg-error-700` / `dark:bg-error-400`; `warning` en `-700` / `-400`), sin cifra, y conserva «, con pendientes» en el nombre accesible. No depende solo del color (presencia más texto para lector), pares ya medidos en §3.6. Alternativa si prefieren no añadir punto: el grupo con pendientes se abre solo.

**Veredicto 3 — B8 #6 (`<mark>` literal):** sí, aclaración aditiva a §3.38 «Resaltado» (E3): «si el título trae marcas `<mark>` literales, la fila no se resalta y el título se pinta como texto; nunca se interpretan». Es alcanzable: el contrato de la API acota el título solo por longitud (`portal-search.contract.ts:137`). Pruebas ya cubren las dos apps.

**Veredicto 4 — PNG `chromium-linux`:** son **12**, no 14 (`access` ×6 y `organization` ×6); acepto los 12. Todos pierden 5 px de alto (cabecera 69 a 64). Los 4 móviles: cero píxeles distintos bajo la cabecera con ese desplazamiento. `access-tablet-{light,dark}`: vistos uno a uno contra `HEAD`; la maquetación es la misma y el glifo cambia porque el aside pasa de 290 a 288 px y la columna se corre 2 px (posición subpíxel del texto), sin bloque movido; además salen el botón de campana (la mock no da `audit.logs.read`, §3.7 «v2.10») y el botón de contraer. `organization-tablet-light` visto: mismas causas. Los demás (`desktop`, `organization-*-dark`) por tamaño y diferencia, no uno a uno. `win32` sigue pendiente del dueño.

**Veredicto 5 — «Plataforma» ×2 y «Registro de actividad» vs «Historial de cambios»:** un solo arreglo para los dos. Recomiendo al dueño aplicar el menú provisional que ya fija §3.37 (riesgo 233): **Inicio · Empresas · Usuarios · Registro de actividad · Ajustes**. Así «Plataforma» queda solo como etiqueta y rol, el rótulo de Ajustes deja de chocar y «Ver todo → Registro de actividad» coincide con el menú. Lo ejecutan prod-ux y `system-vocabulary-review` (rutas y permisos no cambian). Si el dueño no quiere renombrar aún, el mínimo es no tocar «Ver todo» (§3.38 lo fija) y renombrar solo «Historial de cambios». Con el menú nuevo, «Ir a» de la consola deja de repetir «Plataforma» (hallazgo 7).

**Enmiendas propuestas (aditivas; no las apruebo ni edité el contrato)**

- **E1 (§4.1):** fila «Marco del shell» con `ShellLayout`, `ShellNoticeRegion`, `useShellContentInert`, y `Tooltip` con `shortcut`.
- **E2 (§3.6):** punto del grupo plegado con pendientes (veredicto 2).
- **E3 (§3.38 «Resaltado»):** título con `<mark>` literal, sin resaltado.
- **E4 (§3.38 «Resultados por app»):** la ayuda del campo puede nombrar solo los grupos que el rol busca, con el vocabulario de §3.36 («casos», nunca «tickets»).
- **E5 (§3.37):** (a) la consola contraída y bajo `lg` lleva una señal de texto: nombre accesible del enlace de marca «iWana neXt, consola de plataforma» y el mismo texto en el tooltip del logo contraído; (b) en el cajón, el nombre de producto no se trunca: la etiqueta pasa a su propia línea bajo la cabecera (`px-5 pb-2`) en lugar de competir en `w-72`.
- **E6 (§3.7):** el conmutador de tema y el cierre de la hoja son `Button secondary icon` (aclaración del hallazgo 1).
- **E7 (§2.12/§3.16):** las capas no modales (campana, hoja) participan en Escape y no bloquean el desplazamiento; aclarar si la hoja de búsqueda debe bloquearlo.

**Qué devuelve a quién:** `fe-platform` hallazgos 1, 6 y 7; prod-ux/`system-vocabulary-review` hallazgo 3 y veredicto 5; dueño/CTO E2, E3, E5 y el menú. Ningún P0/P1: la ola puede cerrar.

**No verificado:** contrastes (tooltip oscuro, resaltado, `opacity-60`, franja `primary-300`, punto propuesto: usa pares ya medidos pero no los recalculé); lector de pantalla; contadores del menú (los mocks no los pintaron), flyout, hijo activo y banner de shell; resultados con filas en el portal (mi mock no pasó la validación del contrato y el panel mostró «error total»; el primitive es el mismo que el de la consola, que sí se vio con resultados, activa, sin resultados y error); límite por minuto y por hora y error de grupo del portal (capturas hechas, no revisadas) y límite en la consola (la mock devolvió el error genérico); estados de la hoja de la consola en oscuro; transición de 200 ms; puntero grueso; `win32`; si el desplazamiento de 6 px a 390 px ocurre fuera del flujo de login.

### Retornos de B9 (`fe-platform`)

Cierra P2-1, P2-2 y P2-3 del veredicto B9 (P2-4 y P2-5 esperan la enmienda del dueño; no se tocaron). Sin valores nuevos.

- **P2-1 (§3.7):** `ThemeToggle` es `Button secondary icon` y el × de `ShellSearchSheet` es `Button ghost icon` (40 px, 44 con puntero grueso). Se borró `headerIconControlClassName` (`focus.ts` e `index.ts`); no quedan otros consumidores en `packages/ui` ni `apps/*` (el `ThemeToggle` del portal solo reexporta). Base U4 `focus.ts` de `ui` bajó de 3 a 0.
- **P2-2 (§3.37):** cabecera de `SidebarNav` con `flex-wrap`; bajo `lg` la ranura `badge` baja a su línea (`order-last basis-full`) y el nombre de marca no cede; desde `lg` vuelve a una línea (`lg:flex-nowrap lg:h-16`, badge `lg:order-none lg:basis-auto`). El × del cajón usa `ml-auto`. Es el mismo efecto de E5(b) con clases existentes; si el dueño lo rechaza, se revierte en `SidebarNav.tsx`.
- **P2-3 (§3.36, §3.38):** rótulo de grupo «Casos» y de tipo «Caso» en `search-model.ts`; la ayuda dependiente de permisos conserva su lógica y dice «casos». Sin otros «ticket» visibles en el shell ni la búsqueda de las dos apps (la consola no tenía).
- **Archivos:** `packages/ui/src/{focus.ts,index.ts}`, `components/{ThemeToggle,ShellSearchSheet,SidebarNav}.tsx`, specs `ThemeToggle.spec.tsx` (nueva), `ShellSearchSheet.spec.tsx`, `SidebarNav.spec.tsx`, `architecture/ui-reuse.baseline.json`; portal `search-model.ts`, `search-model.spec.ts`, `GlobalSearch.spec.tsx`; `e2e/tests/portal-busqueda-global.spec.ts` (dos textos «Tickets» a «Casos», no ejecutado).
- **Conteos:** typecheck y lint de `ui`, `portal`, `web` sin errores (lint: 42 y 7 avisos preexistentes). `ui` jest 66/813 (antes 65/810). Portal (layout, search, app/dashboard, architecture) 22 de 23 suites, 351 de 352 tests; el rojo es U5 `DashboardClient.tsx` 9 sobre 8, ajeno y sin tocar. `web` jest 48/462 (igual que antes).
- **No verificado:** navegador real (390 px del cajón: el ajuste está probado solo por clases), alto de la cabecera del cajón con la etiqueta en su línea, E2E, otros «Tickets» visibles fuera del shell y la búsqueda (p. ej. `subscriber-activity.ts`, `migration-labels.ts`).

### B10 — Gates (`gate-verifier`)

2026-12-12, `HEAD` `8efd6785`, todo en serie. Tests: `pnpm exec turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`, `Cached: 0 cached, 2 total` en los tres. Ajenos sin tocar: CRM de `apps/api` (3 archivos), `DashboardClient.tsx`/`.spec.tsx` y `portal-ui.tsx`.

| Paquete         | Suites B0 → ahora                  | Tests B0 → ahora                             | Fallidos                | Skipped B0 → ahora | Duración |
| --------------- | ---------------------------------- | -------------------------------------------- | ----------------------- | ------------------ | -------- |
| `@iwana/ui`     | 54 → **66**                        | 596 → **813**                                | 0                       | 0 → 0              | 8,8 s    |
| `@iwana/web`    | 48 → 48                            | 449 → **462**                                | 0                       | 0 → 0              | 22,7 s   |
| `@iwana/portal` | 500 → **501** (500 pasan, 1 falla) | 6144 → 6144 (6142 pasan, 1 falla, 1 skipped) | 1 (ajeno, igual que B0) | 1 → 1              | 396 s    |

- **Carraca:** ni `Tests` ni `Suites` bajan en ningún paquete y `Skipped` no sube. El portal conserva 6144 tests aunque se borraron `GlobalSearchResultItem.spec.tsx` y `GlobalSearchOverlay` (portal y web); la suite total sube de 500 a 501 porque entraron specs nuevas. No se verificó caso por caso que lo borrado se movió; eso es del veredicto de B8 (`test-change-reviewer`).
- **Único rojo de tests:** `apps/portal/src/architecture/ui-reuse.arch.spec.ts` por `U5:portal-ui-import components/dashboard/DashboardClient.tsx: 9 supera la línea base de 8`. Es el rojo ajeno de B0 (cambios sin commitear de otra sesión). Sin fallos nuevos.

| Gate                                           | Estado                   | Evidencia                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint                                           | cumple                   | `pnpm --filter @iwana/{ui,portal,web} lint`: 0 errores; avisos ui 0, portal 42, web 7 (los mismos de la ola 1)                                                                                                                                                                                                                                 |
| Typecheck                                      | cumple                   | `pnpm --filter @iwana/{ui,portal,web} typecheck`: exit 0 los tres                                                                                                                                                                                                                                                                              |
| Tests                                          | cumple con el rojo ajeno | tabla de arriba                                                                                                                                                                                                                                                                                                                                |
| `pnpm ui:baseline`                             | se niega (rojo ajeno)    | `[portal] ui:baseline se niega a subir números: U5 DashboardClient.tsx 8 -> 9`; `[web]` y `[ui]` «sin cambios». Comprobado a mano con `git diff -U0` de los tres `ui-reuse.baseline.json`: solo líneas retiradas (shell, `GlobalSearch*`, `Tooltip`, `focus.ts`; portal +2/-27, web -24, ui -5); ningún número subió ni entró un archivo nuevo |
| `sync:skills:check` / `sync:agents:check`      | cumple                   | OK 43 skills; OK 16 agentes                                                                                                                                                                                                                                                                                                                    |
| Sin PII en logs                                | cumple                   | ningún `console.*`/`logger.*` agregado en el diff ni en archivos nuevos de `apps/web/src`, `apps/portal/src`, `packages/ui/src`                                                                                                                                                                                                                |
| OpenAPI / migraciones / boundaries / cobertura | no aplica / no medida    | sin endpoints, migraciones ni backend; cobertura no medida                                                                                                                                                                                                                                                                                     |

**E2E** (`--workers=1 --retries=0`, sin `--update-snapshots`, cada app por separado):

| App        | Spec                                                                                                                                                             | Pasados | Fallidos | Skipped |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------- | ------- |
| web        | `web-shell-navegacion`                                                                                                                                           | 10      | 0        | 0       |
| web        | `web-shell-sidebar-touch-a11y`                                                                                                                                   | 1       | 0        | 0       |
| web        | `web-auth-dashboard`                                                                                                                                             | 6       | 0        | 0       |
| web        | `web-platform-users-search`                                                                                                                                      | 1       | 0        | 0       |
| web        | `web-centro-control-portada`                                                                                                                                     | 41      | 0        | 0       |
| web        | `web/admin-bootstrap`                                                                                                                                            | 1       | 0        | 0       |
| **web**    | **total**                                                                                                                                                        | **60**  | **0**    | **0**   |
| portal     | `portal-shell-navegacion` + `portal-shell-touch-a11y` + `portal-busqueda-global` + `portal-settings-federated-shell` + `portal-auth-notifications` (una corrida) | 37      | 1        | 9       |
| portal     | `portal-dashboard-empresa` + `portal-settings-branding-smoke` + `portal-login-branding` (una corrida)                                                            | 55      | 0        | 0       |
| portal     | `portal-settings-access-ui`                                                                                                                                      | 6       | 6        | 0       |
| portal     | `portal-settings-organization-ui`                                                                                                                                | 6       | 6        | 0       |
| **portal** | **total**                                                                                                                                                        | **104** | **13**   | **9**   |

Los 9 skipped de la búsqueda son los de «API real» (igual que B0).

**Fallos E2E (no se corrigió ni regeneró nada):**

1. **`portal-busqueda-global.spec.ts:723`** («un fallo parcial solo marca su grupo y “Reintentar”…»): el spec busca `groupOf(page, /^Tickets/u)` (líneas 750 y 763), pero los retornos de B9 (P2-3) renombraron el rótulo del grupo a «Casos» en `search-model.ts:257`. Es una expectativa de E2E que quedó atrás del cambio de producción: **falla**, derivada a `test-change-reviewer`/`sr-qa`. No es regresión de comportamiento: el propio mensaje esperado ya dice «Casos».
2. **12 capturas de `portal-settings-access-ui` y `portal-settings-organization-ui`** (mobile/tablet/desktop × claro/oscuro): `toHaveScreenshot` con 64 a 337 px distintos (ratio 0,01). Coincide con el cambio posterior a los PNG de B7: `ThemeToggle` pasó a `Button secondary icon` y la cabecera del cajón (retornos B9 P2-1 y P2-2). No regenerados; **falla** a la espera de que `ds-owner` confirme el diff y `sr-qa` regenere los PNG en un commit aparte.

**Veredicto G6: rojo.** Lint, typecheck, conteos contra B0, línea base de UI, sync y PII están en verde (con el rojo ajeno U5 sin variación). Quedan abiertos 13 fallos de E2E del portal (1 spec de búsqueda desactualizada + 12 PNG de ajustes por el conmutador de tema y el cajón). La E2E de la consola está 60/60 en verde.

**Gates abiertos:** (1) spec `portal-busqueda-global` con «Tickets» → «Casos»; (2) PNG de `portal-settings-access-ui` y `portal-settings-organization-ui`; (3) U5 de `DashboardClient.tsx` (ajeno, de otra sesión).

**No verificado:** cobertura ≥80 %, `pnpm audit` (no cambian dependencias), E2E fuera de las 16 specs del encargo, las 9 de «API real», justificación por prueba de lo borrado (B8), navegador a 390 px del cajón, lector de pantalla.

### Retornos de B10 (`sr-qa`)

Tras los retornos de B9 (`ThemeToggle` como `Button secondary icon`, × de `ShellSearchSheet` como `ghost icon`, cabecera del cajón con `flex-wrap`) y el rótulo «Casos» del grupo de búsqueda (§3.36, `search-model.ts:257`). Todo en serie, `--workers=1 --retries=0`, sin código de producción tocado.

- **Spec ajustada:** `portal-busqueda-global.spec.ts` (grupo `^Tickets` → `^Casos` y su comentario de teclado; regla §3.36 citada en una línea). Spec completa: 18 pasan y 9 skipped de «API real».
- **PNG `chromium-linux` regenerados (12), confirmados con una corrida sin `--update-snapshots` (34/34):** antes de regenerar, el diff de Playwright de los 12 quedó dentro de la cabecera (`y` < 64), solo en el botón de tema; la altura de cada captura no cambió. El × de la hoja y la cabecera del cajón no aparecen en estas capturas (hoja y cajón cerrados). La comparación a nivel de píxel dio 0 px fuera de la cabecera salvo ruido bajo el umbral de Playwright en `organization-desktop` (máximo 4/255, más 25 px de borde de glifo con máximo 50/255), sin cambio de bloque.

  | PNG (`access-` y `organization-`) | px distintos | Qué cambió                                                                                                             |
  | --------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------- |
  | `mobile-light`                    | 252          | botón de tema: de píldora a cuadrado redondeado de 40 px con borde `secondary`; la lupa se desplaza 16 px a la derecha |
  | `mobile-dark`                     | 145          | ídem, en oscuro                                                                                                        |
  | `tablet-light`                    | 337          | botón de tema, mismo cambio                                                                                            |
  | `tablet-dark`                     | 274          | ídem, en oscuro                                                                                                        |
  | `desktop-light`                   | 122          | botón de tema, mismo cambio                                                                                            |
  | `desktop-dark`                    | 64           | ídem, en oscuro                                                                                                        |

  Los seis valores se repiten entre `access-ui` y `organization-ui`, y su origen es la cabecera compartida.

- **Conteos:** `portal-settings-access-ui` 13/13, `portal-settings-organization-ui` 11/11, `portal-shell-navegacion` 9/9, `portal-shell-touch-a11y` 1/1.
- **Corrección a la tercera corrida:** `portal-busqueda-global` figuraba con 27 pasan; son 18 pasan y 9 skipped (el total de 117 pasan y 9 skipped era correcto).
- **No verificado:** PNG `win32`; la cabecera del cajón con `flex-wrap` y el × de la hoja de búsqueda no tienen captura de regresión (solo las cubren las aserciones de `portal-shell-navegacion` y `portal-busqueda-global`); lector de pantalla; contraste en oscuro; los 9 casos de «API real»; web no se volvió a correr en esta pasada.

### Cierre de la ola 2

- **Terminado:** un solo shell en portal y consola sobre `@iwana/ui` (`SidebarNav` y familia, `ShellHeader`, `ShellLayout`, `ShellNoticeRegion`, `GlobalSearch`, `ActivityBell`, `ActivityEventRow`); `<main tabIndex={-1}>` y región de avisos de shell; cabecera de 64 px; un solo modelo de desplazamiento; cajón modal con foco atrapado; `headerIconControlClassName` retirado. Gate del shell: portal U1 10 → 1, U2 2 → 0, U5 12 → 2; web U1 9 → 1, U2 2 → 0, U5 10 → 4; U4 del shell en 0.
- **Gates (B10 y retornos):** ui 54/596 → 66/813, web 48/449 → 48/462, portal 500/6144 → 501/6144 (1 rojo ajeno, U5 de `DashboardClient.tsx`, igual que B0; 1 skipped); lint 0 errores; typecheck verde; bases del gate solo bajan; `sync:skills:check` y `sync:agents:check` OK. E2E: web 60/60; portal 117 pasan tras los retornos (incluye `portal-busqueda-global` 18 + 9 skipped de «API real», ajustes 24/24 con los 12 PNG regenerados por el botón de tema). **G6: verde salvo el rojo ajeno.**
- **Decisiones para el dueño/CTO:** (1) enmiendas E1-E7 de B9 (marco del shell en §4.1; punto del grupo plegado, B8 #2 / P2-4; aclaración del `<mark>` literal; señal de texto «Plataforma» con la consola contraída, P2-5; etiqueta en su línea bajo `lg`, ya aplicada como E5(b) y reversible); (2) menú de la consola con los nombres de §3.37 (riesgo 233), que resuelve el doble «Plataforma» y «Registro de actividad».
- **A otros dueños (fuera de la ola):** `sr-backend` + `sec-eng`: `/search/global` envía el correo de personas al navegador; sin señal de coincidencia exacta, límites ni auditoría en la consola (riesgo 259); `QueryAuditLogsDto` sin `excludeAccessEvents` para la campana del portal. `prod-ux`: tonos de cuatro acciones en `audit-activity-map` (riesgo 102); otros «Tickets» visibles fuera del shell (`subscriber-activity.ts`, `migration-labels.ts`). Sesión de `DashboardClient.tsx`: su base U5. Los pendientes que el informe de la ola 0 asignó a «Ola 2» (franjas del Inicio, selector de periodo, `actionLabel` de web) son de las olas 3 y 5.
- **Atajos vivos:** filtro cliente de consultas de acceso en la campana del portal (`// atajo:`); `Dialog` y `ActivityBell` con su propia trampa de Tab (migrar a `lib/focus-trap.ts`); duplicación portal/consola en la lógica de búsqueda y el mapa de actividad.
- **No verificado:** PNG `win32` (dueño, Windows), lector de pantalla real (cajón `dialog`, flyout, campana), contraste en oscuro medido, cobertura, E2E fuera de las 16 specs del shell, las 9 E2E de «API real», el cajón con `flex-wrap` y el × de la hoja sin captura de regresión.

## Huecos de backend de la ola 2 (`sr-backend`, revisión `sec-eng`)

### 1. `GET /search/global` sin correo (riesgo 259)

- **Cambio:** `search.service.ts` deja de enviar el correo de los usuarios de empresa. El título sin nombre es «Usuario sin nombre». El subtítulo es solo la empresa. La ruta se arma con ids: los índices anteriores a 6895d9b4 aún guardan el correo en la suya. Los resaltados de usuario pasan por una lista de permitidos (`firstName`, `lastName`, `jobTitle`, `tenantName`, `tenantSlug`), y un resaltado sin campo o de otro campo no viaja. El correo sigue en `query_by`.
- **Contrato (aditivo):** `matchedBy: 'email' | 'slug' | null` por resultado (qué coincidió, sin el valor) y `exactMatch: { type, id } | null`, que da el registro único cuyo slug o correo completo es el texto, para «Mejor coincidencia». `// atajo:` la unicidad se cuenta entre los resultados recibidos (`limit`), no en todo el índice.
- **Consola:** «Coincide el correo» sale de `matchedBy`, no del resaltado. Se ajustaron los fixtures, `GlobalSearch.spec.tsx` (fila por la ruta con id) y los tipos de `api-client.ts`. **«Mejor coincidencia» no se cablea en `search-view.ts`:** el API ya la entrega y su adopción es de `fe-platform`.
- **sec-eng: aprobado con condiciones.** Se aplicaron el H1 (entrada de `highlights[]` sin `field` fallaba abierta) y el H2 (lista de exclusión → lista de permitidos). El oráculo de prefijos sobre el correo («Coincide el correo») no es peor que buscar por correo y es aceptable para `SYSTEM_ADMIN`/`IWANA_SUPPORT`; Ley 1581 sin verificar con fuente oficial.
- **Cierre del riesgo 259 (91bf4646 + ola siguiente):** ver «Cierre de los pendientes».

### 2. `excludeAccessEvents` en el historial de la empresa (riesgo 100)

- **Cambio:** `QueryAuditLogsDto.excludeAccessEvents` saca `LIST_ACCESS` y `RECORD_ACCESS` del listado, del total y de la exportación. En la exportación lo hace también junto a un filtro de `action`. El listado y el total comparten ahora `applyFilters`. El portal tiene el parámetro en `auditApi` (`api-client.ts`).
- **Hallazgo:** con `enableImplicitConversion` del pipe global, `@Transform` recibía `Boolean('false') === true`; también lo sufría el DTO de plataforma. Corregido en «Cierre de los pendientes».
- **Portal:** resuelto en «Cierre de los pendientes».

### Pruebas y gates (`gate-verifier`)

- **Rojo sin el cambio:**
  - `search.service.spec.ts`: 5 de 8 fallan con el servicio y el DTO de `HEAD` (sin diagnóstico de tipos).
  - Unitarias del historial: 10 de 28 fallan.
  - `GlobalSearch.spec.tsx`: «Coincide el correo» falla con el `search-view.ts` de `HEAD`.
  - La integración y `api-client-audit.spec.ts` del portal no compilan sin el cambio.
- **Conteos (base → ahora):**

  | Corrida                                                                                 | Base   | Ahora  |
  | --------------------------------------------------------------------------------------- | ------ | ------ |
  | api `search` + `audit`                                                                  | 24/276 | 27/294 |
  | web `components/search`                                                                 | 2/40   | 2/40   |
  | web completo                                                                            | —      | 48/462 |
  | portal `NotificationBell` + `audit-feed-cache` + `api-client`                           | 17/141 | 18/143 |
  | integración PostgreSQL (`audit-query-exclude-access`, `platform-audit-exclude-session`) | —      | 2/8    |

  Sin `skipped`.

- **Gates:** typecheck de api, web y portal en verde; lint y Prettier de los archivos de la ola limpios; sin logs nuevos; sin migraciones ni dependencias.
- **No verificado:** suites completas de api y portal; cobertura; Typesense real (las formas de resaltado se validaron con el tipo del cliente y mocks); registros de acceso del proxy con `q`; E2E de la consola y de la campana; revisiones `boundary-reviewer`, `test-change-reviewer` y `contract-drift-reviewer`; G6.5.

### Cierre de los pendientes (`sr-backend`, revisión `sec-eng`)

- **Riesgo 259, `/search/global`:**
  - Límite por persona con el limitador del portal (`PortalSearchRateLimiter`, ámbito `platform`, claves `portal-search:platform:<actor>:*`). Son 30 consultas por minuto y 120 por hora si la consulta lleva `@`. Al superarlo responde 429 `GLOBAL_SEARCH_RATE_LIMITED` con la ventana y los segundos restantes; sin Redis responde 503.
  - Una entrada `LIST_ACCESS` (`PlatformGlobalSearch`) en `platform_audit_logs` por consulta, sin el texto buscado: tipo de identificador, coincidencia exacta, conteos por grupo y `tookMs`. Si no se escribe, responde 503.
  - Mínimo de 3 caracteres medido tras el `trim`.
  - El reintento tras crear las colecciones de Typesense responde 503, no 500.
  - OpenAPI documenta el 429 y el 503.
- **sec-eng: aprobado con condiciones, ya aplicadas.**
  - H1 (medio): el límite horario se esquivaba con `ana@` o `ana@x.co zz`. Ahora cualquier `@` cuenta como consulta personal.
  - H2 (bajo): `q=  *` pasaba el mínimo y llegaba a Typesense como comodín.
  - Sin colisión de claves con tenants.
  - Ninguno de los 3 logs nuevos registra datos personales.
- **DTO de plataforma:** `parseQueryBoolean` (lee el valor crudo de `obj`) corrige `?excludeSessionEvents=false` y `?excludeAccessEvents=false`, que llegaban como `true`. El DTO de la empresa lo reusa.
- **Portal:**
  - `audit-feed-cache.ts` pide `excludeAccessEvents: true` para el Inicio y la campana (§3.5ter, §3.26).
  - `NotificationBell.tsx` pierde el filtro de cliente y su `// atajo:`.
  - Se ajustó una línea de `DashboardClient.spec.tsx` (la aserción de `auditList`); los demás cambios de ese archivo son de otra sesión y no entran en este commit.
- **Pruebas:**
  - Rojo sin el cambio:
    - búsqueda: 8 de 21;
    - H1 y H2: 3 de 20;
    - DTO de plataforma: 2 de 6;
    - portal: 3 de 81.
  - Conteos (base 91bf4646 → ahora):

    | Corrida                                                       | Base   | Ahora  |
    | ------------------------------------------------------------- | ------ | ------ |
    | api `search` + `audit`                                        | 27/294 | 27/305 |
    | portal `NotificationBell` + `audit-feed-cache` + `api-client` | 18/143 | 18/143 |
    | portal `DashboardClient.spec.tsx`                             | —      | 1/68   |
    | web completa                                                  | 48/462 | 48/462 |
    | integración PostgreSQL                                        | —      | 2/8    |

  - Typecheck de api y portal en verde; lint y Prettier limpios; sin migraciones ni dependencias.

- **Para `fe-platform`:** resuelto en «Consola: límite, «Mejor coincidencia» y registro».
- **No verificado:**
  - Typesense real: el descarte de palabras y la búsqueda por prefijo se dedujeron de sus valores por defecto.
  - La escritura de la auditoría contra PostgreSQL: probada solo con un doble.
  - E2E de la consola y del portal.
  - Suites completas de api y portal, y cobertura.
  - Revisiones de `boundary-reviewer` y `test-change-reviewer`.
  - G6.5.
  - Ley 1581 con fuente oficial.

### Consola: límite, «Mejor coincidencia» y registro (`fe-platform`)

- **Límite de uso (§3.38):**
  - `ApiError` de la consola guarda el cuerpo del error en `details`.
  - `useGlobalSearch.ts` lleva a `GlobalSearchView.rateLimit` solo un 429 `GLOBAL_SEARCH_RATE_LIMITED` con ventana y segundos válidos; otro 429 sigue siendo error total.
  - Sin reintento automático: la ventana por minuto frena toda consulta mientras dura, y la de por hora solo los textos con «@», como cuenta el API.
  - Se conservan los resultados anteriores sin operarlos.
- **«Mejor coincidencia»:** `search-view.ts` arma el grupo `best` con `exactMatch`, saca el registro de su grupo y de su total, y dice «Coincide el correo» o «Coincide el identificador» según `matchedBy`, sin el valor. Orden de la spec del portal §6.1.
- **Registro de actividad:** `PlatformGlobalSearch` se muestra como «búsqueda global» («consultó la búsqueda global»), en `platform-ui-copy.ts`. `system-vocabulary-review` lo da por aprobable; **provisional hasta que lo confirme `prod-ux`**.
- **Pruebas:** web completa 48/462 → 48/470. Las 7 pruebas nuevas fallan sin el cambio, incluida la de la ventana por hora (rojo forzando que frene siempre). Typecheck de web en verde; eslint y Prettier limpios.
- **No verificado:**
  - El aviso y «Mejor coincidencia» contra el API real y en el navegador.
  - Las E2E que simulan `/search/global`: no usan `exactMatch` ni el 429, así que no se tocaron ni se corrieron.
  - El texto del registro con `prod-ux`.

### Corrección post-tren: target-size en usuarios de UISP (`fe-platform`)

- **Rojo:** CI 48991722290, «E2E operativo R4.1 (parte 1/2)», `portal-importacion-uisp-usuarios-live.spec.ts:533` (axe `target-size` sobre «Importar nombres»). Verde en 99ca5672; rojo desde la ola 2 (6dea2ede).
- **Causa (confirmada, no era la hipótesis del `sr-only`):** `ShellHeader` es sticky de 64 px sobre el scroll del documento (un solo modelo de scroll). Al abrir `/dashboard/settings/imports#usuarios-uisp` la sección queda con su borde superior en y=0 y los botones de acciones quedan bajo la cabecera. Axe lo mide así: «partially obscured (smallest space is 175px by 13.5px)» y «safe clickable space 17px». Antes de la ola 2 la cabecera no cubría el contenido. El `<input type="file" class="sr-only">` toca solo la esquina del botón y axe no lo cuenta. Reproducido con mocks (página con 30 filas, campana visible por `audit.logs.read`, ancla de la sección): sin la campana no falla, con ella sí; falla en la misma ruta de selector del CI.
- **Arreglo (una vez, en el shell):** `html { scroll-padding-top: calc(var(--portal-sticky-offset) + 12px) }` en `packages/ui/src/styles/globals.css`, junto al `scroll-padding-bottom` existente. Ancla y foco por teclado aterrizan bajo la cabecera (también WCAG 2.4.11 arriba). No se tocó el componente de UISP, ni la regla de axe, ni se excluyó `target-size`.
- **Otros `<input type="file" class="sr-only">`** (`TicketAttachmentPicker`, `BrandingForm`, `EvidenceUploadField`, `TenantBrandingForm`): no comparten la causa; no se tocaron. Cualquier ancla del portal o de la consola con el botón bajo la cabecera queda cubierta por el mismo relleno.
- **Verificación:** con el relleno, la reproducción pasa (0 violaciones; antes 1 `target-size`). `portal-shell-navegacion` + `portal-settings-access-ui` 22/22; `web-shell-navegacion` 9/9; jest `@iwana/ui` `src/architecture` + `src/styles` 3 suites / 82 tests; lint de `@iwana/ui` y Prettier limpios. La spec de reproducción era temporal y se borró.
- **No verificado:** la spec live real contra API, worker y UISP falso (necesita el stack completo; solo se reprodujo con mocks); typecheck (solo CSS); la sección de «Usuarios de UISP» en oscuro; el resto de las E2E live de R4.1.

- **G6.5 de la corrección:** `486460c1`, CI `49007670754` success (incluye «E2E operativo R4.1 (parte 1/2)», donde corre `portal-importacion-uisp-usuarios-live`, e Integration) y «E2E Web Admin Smoke» `49007670400` success.

## Ola 3 — Portal: Mesa de ayuda, CRM e Inicio

Encargo: `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA3-v1.0.md`.

### Línea base (B0)

`gate-verifier`, 2026-12-12, 15:55-16:15, `HEAD` `486460c1`. Última corrida de CI de `main` (`gh run list --branch main --limit 1`): `CI`, run 49007670754, success.

**Cambios ajenos sin commitear (otras sesiones, no tocados):** `apps/api/src/modules/crm/attributions/tests/attributions.service.spec.ts`, `apps/api/src/modules/crm/expedientes/dto/create-contact-attempt.dto.ts` y `create-coverage-check.dto.ts`, y en el portal `components/dashboard/DashboardClient.tsx`, `DashboardClient.spec.tsx` y `components/shared/portal-ui.tsx`. Propios de la ola: el plan, este informe y los dos prompts de la ola 3.

**Tests** (en serie, `pnpm exec turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`, `Cached: 0 cached, 2 total` en ambos):

| Paquete         | Suites            | Tests (pasados / fallidos / total) | Skipped | Cobertura | Duración |
| --------------- | ----------------- | ---------------------------------- | ------- | --------- | -------- |
| `@iwana/ui`     | 66/66             | 813 / 0 / 813                      | 0       | no medida | 14,0 s   |
| `@iwana/portal` | 501/502 (1 falla) | 6144 / 1 / 6146                    | 1       | no medida | 363,6 s  |

**Rojo preexistente (1), el mismo de la ola 2:** `apps/portal/src/architecture/ui-reuse.arch.spec.ts`, «no sube la línea base»: `U5:portal-ui-import components/dashboard/DashboardClient.tsx: 9 supera la línea base de 8`. Causa (leída del diff): el cambio ajeno sin commitear de `DashboardClient.tsx` agrega la importación `hasPortalMetricSeries` desde `@/components/shared/portal-ui`. No es de la ola; el cierre no puede sumar fallos nuevos a este. Afecta al tramo Inicio (B4).

**E2E** (`pnpm exec playwright test --config e2e/playwright.portal.config.ts <specs> --workers=1 --retries=0 --reporter=list`, sin `--update-snapshots`; una sola tanda, 2,7 min). El `rg -l` del encargo devuelve 69 de las 73 specs `portal-*` (la palabra «dashboard» está en casi toda URL), así que no sirve de lista de tramo. Se acotó a las specs que visitan `dashboard/{assurance,crm,subscribers,leads,novedades,actividad}` o el Inicio, y se dejaron fuera las de otros dominios (facturación, red, privacidad, importación UISP, Operaciones, ajustes, comercial) y las `*-live` (exigen API, worker y UISP reales). Las del shell (`portal-busqueda-global`, `portal-shell-*`) ya se midieron en la ola 2.

| Tramo                   | Spec                                     | Pasados | Fallidos | Skipped |
| ----------------------- | ---------------------------------------- | ------- | -------- | ------- |
| Mesa de ayuda           | `portal-assurance`                       | 2       | 0        | 0       |
| Mesa de ayuda           | `portal-assurance-adjuntos`              | 4       | 0        | 0       |
| Mesa de ayuda           | `portal-assurance-asignacion`            | 6       | 0        | 0       |
| Expedientes             | `portal-crm-expedientes`                 | 15      | 0        | 0       |
| Expedientes             | `portal-crm-expedientes-contacto`        | 2       | 0        | 0       |
| Expedientes             | `portal-crm-gestion-comercial-operativa` | 12      | 0        | 0       |
| Suscriptores            | `portal-crm-subscribers-pagination`      | 1       | 0        | 0       |
| Suscriptores            | `portal-mod05-lifecycle`                 | 2       | 0        | 0       |
| Suscriptores            | `portal-mod05-lista-movil`               | 1       | 0        | 0       |
| Suscriptores            | `portal-mod05-lista-operativa`           | 5       | 0        | 0       |
| Suscriptores            | `portal-mod05-pestana-soporte`           | 8       | 0        | 0       |
| Inicio                  | `portal-dashboard-empresa`               | 47      | 0        | 0       |
| Transversal (paginador) | `portal-pager-a11y`                      | 9       | 0        | 0       |
| **Total**               | 13 specs                                 | **114** | **0**    | **0**   |

Sin rojos de E2E. No hay specs de Novedades ni Actividad en la lista (ninguna `portal-*` visita esas rutas): ese tramo solo tiene cobertura Jest. `git status --short` idéntico antes y después (10 entradas, sin archivos nuevos ni snapshots).

**Gate de reutilización** (`ui-reuse.baseline.json`, conteo de hallazgos por regla en las carpetas del tramo; 13 / 18 / 50 / 10 archivos con base, igual que el encargo):

| Tramo         | Archivos | U1                                                                  | U2    | U4 `gray` | U4 `palette-state` | U4 otros                                               | U5 `declared` | U5 `imported` | U5 `portal-ui-import` |
| ------------- | -------- | ------------------------------------------------------------------- | ----- | --------- | ------------------ | ------------------------------------------------------ | ------------- | ------------- | --------------------- |
| Mesa de ayuda | 13       | 16 (button 6, checkbox 1, table 1, textarea 8)                      | 0     | 142       | 36                 | h-arbitrary 2                                          | 13            | 18            | 24                    |
| Expedientes   | 18       | 12 (button 5, checkbox 2, table 1, textarea 4)                      | 2     | 285       | 90                 | h-arbitrary 1, rounded-arbitrary 4, shadow-arbitrary 1 | 1             | 16            | 27                    |
| Suscriptores  | 50       | 63 (button 33, checkbox 7, input 10, select 3, table 6, textarea 4) | 5     | 466       | 85                 | hex 6, rounded-arbitrary 1, shadow-arbitrary 2         | 4             | 63            | 111                   |
| Inicio        | 10       | 5 (button 4, table 1)                                               | 0     | 49        | 4                  | dark-bg-gray 1                                         | 3             | 12            | 26                    |
| **Total**     | **91**   | **96**                                                              | **7** | **942**   | **215**            | 18                                                     | **21**        | **109**       | **188**               |

`U4:gray` suma 942, la cifra del encargo (meta de la ola 6, no de esta). Meta de la ola: U1, U2, U5 y `U4:palette-state`.

- **No verificado:** lint, typecheck, cobertura, `pnpm ui:baseline`, las specs `*-live` y las E2E de dominios ajenos a los cuatro tramos, y Novedades y Actividad en E2E (no existen).

### B1 — Mesa de ayuda (`fe-platform`)

Migrados a `@iwana/ui`: los 13 archivos de `components/assurance/` y el tablero nuevo `AssuranceDashboard.tsx` sobre `ModuleDashboard`, en la ruta `/dashboard/assurance/tablero` (botón «Ver tablero» en la bandeja). Ningún archivo ajeno tocado.

| Regla (tramo)                             | B0           | B1        |
| ----------------------------------------- | ------------ | --------- |
| U1                                        | 16           | 0         |
| U2                                        | 0            | 0         |
| U5 declared / imported / portal-ui-import | 13 / 18 / 24 | 0 / 0 / 1 |
| `U4:palette-state`                        | 36           | 0         |
| `U4:gray` (no es meta)                    | 142          | 58        |
| U3 (solo medida, fuera de la base)        | 11           | 55        |

La medición se hizo con `scanTree` del motor `ui-reuse`, filtrado al tramo. La línea base se baja en B5.

**Pruebas.** Typecheck del portal en verde. Jest de las dos carpetas: 26 suites y 682 tests en verde con `--maxWorkers=2`. Hay 5 specs ajustadas:

- `comment-author-tone`
- `AssuranceTicketDrawer.p1`: cambió el gris.
- `AssuranceInbox.qa1`: `Table` es dueño del `<table>`.
- `AssuranceClient.inventario`: debounce de 200 ms de `ListToolbar`.
- `AssuranceClient`: «Página siguiente».

Hay 3 specs nuevas: `AssuranceDashboard`, `tablero/page` y el test de tonos de plazo.

**Deuda.**

- **Media:**
  - El tablero usa `Card` + `ProgressMeter`, no `ChartCard`, porque necesitaría Recharts (riesgo 228). No tiene periodo ni serie.
  - El enlace del menú lateral al tablero no se hizo (riesgo 229).
  - El `<details>` «Resumen» sigue en la bandeja (divergencia 6).
  - «Crear caso» sigue como `Dialog`, no como `FormPage`. Faltan además el selector «Nota interna / Respuesta al cliente» y los estados por fase con `PriorityBadge` (§3.36).
  - El autor del comentario queda en 3 tonos.
- **Baja:**
  - `AssigneeReassignControl` usa `Button`, no `Select`. Un `Select` rompería el flujo de dos clics y 27 specs que usan «Asignar a X». Es un desvío del encargo con motivo.
  - Queda `PortalSidePeek` (1 `portal-ui-import`).
  - No se adoptó `DataList` bajo md.
  - El texto «ticket» no se renombró a «caso».
  - El debounce de búsqueda baja de 300 a 200 ms.

**No verificado:** navegador (oscuro, 390 px, AA real), E2E, suite completa del portal y gate `ui-reuse.arch.spec`. Tampoco se volvió a medir U6 tras renombrar `RailActionButton` a `RailAction`.

### B2 — Expedientes (`fe-platform`)

Se migraron `app/dashboard/crm/expedientes/[id]/` (`page`, `loading`) y 16 archivos de `components/crm/expedientes/` y `sections/`. Fichas: `EntityHeader`, `KeyFactsPanel`, `Tabs`. Historial: `Timeline`. Formularios: `FormField`, `Input`, `Select`, `Textarea`, `Checkbox`. Se agregó `ExpedientePanel.tsx`, un `Card` con región y título que reemplaza a `PortalPanel`. No se tocó backend, contratos ni ningún archivo ajeno.

| Regla (tramo)                             | B0          | B2                    |
| ----------------------------------------- | ----------- | --------------------- |
| U1                                        | 12          | 0                     |
| U2                                        | 2           | 0                     |
| U5 declared / imported / portal-ui-import | 1 / 16 / 27 | 0 / 1 / 0             |
| `U4:palette-state`                        | 90          | 0                     |
| `U4:gray` (no es meta)                    | 285         | 0                     |
| U3 (solo medida)                          | 27          | 26                    |
| U6 (solo medida)                          | 6           | 7 (`ExpedientePanel`) |

**Pruebas.** Typecheck del portal en verde. Jest de `components/crm` y `app/dashboard/crm`: 86 suites, 976 tests en verde (`--maxWorkers=2`). Specs ajustadas:

- `[id]/page.spec`: stub de `matchMedia`, que pide `KeyFactsPanel`.
- `ExpedientesLandingClient.spec`: mock de `Select` con `options`; la pestaña se verifica por `aria-selected`.
- `ExpedienteTimelinePanel.spec`: de aserciones de clase a comportamiento.
- `ExpedienteTabsContainer.spec`: `Tabs` usa activación manual y el panel inactivo no se monta.
- `ExpedienteHeader`, `ExpedienteSections`, `TechnicalFeasibilitySection`, `SeguimientoTab` y `expediente-ui`: clases, miga de pan y tipo de contenedor.

**Textos visibles.**

- «Acción recomendada ahora» se conserva como título del panel (lo usan las E2E).
- Se quitaron los antetítulos «Avance», «Estado comercial», «Caso» y «Ley 1581». «Consentimientos (Ley 1581)» se conserva.
- «Volver a oportunidades» pasa a ser la miga de pan «Oportunidades».
- «Cargando la bitácora…» pasa a «Cargando…».
- Los enums crudos se muestran como etiquetas. El placeholder de tecnología dice «Fibra, cable, inalámbrica».
- La búsqueda usa el debounce de 200 ms de `ListToolbar`; se retiró `searchDraft`.
- «Revocar atribución» pasa a `softDestructive`.

**Deuda.**

- **Media:**
  - `ExpedientePanel` sube U6. Se propone a `ds-owner` como primitive.
  - `ContactAttemptsPanel` y `CoverageChecksPanel` no tienen importadores.
  - U3 queda en 26 por falta de variantes: alto de `SkeletonBlock`, padding de `Card` y `TabsList`.
- **Baja:**
  - `PulseStrip` con `className` de layout.
  - Medidor en el slot `actions` de `EntityHeader` (`// atajo:`).
  - `PrivacyAnonymizedBadge`, fuera del tramo, todavía importa `portal-ui`.

**No verificado:** navegador (oscuro, 390 px, AA real), E2E y gate `ui-reuse.arch.spec`.

### Correcciones de B1 pedidas por el orquestador (`fe-platform`)

**U3 en los archivos de B1:** de 55 baja a 24. Volvieron a sus variantes `Button`, `Textarea`, `Select size="sm"`, `Card density="compact"` y `TableCell`. `RailAction` pasó a `Button secondary sm`. De las 24 que quedan:

- **12 de `SkeletonBlock`:** las exime §4.3 v2.32.
- **12 marcadas `[BLOQUEO-DS]` para `ds-owner`:** faltan estas variantes.
  - `Button` con forma de avatar (`AssigneeReassignControl:72`).
  - `PopoverContent` compacto (`:83`).
  - `Textarea size="sm"` (`AssuranceTicketDetail:839`).
  - `Table` con reflujo en bloque bajo md (`AssuranceTicketsTable:426`, `428`, `485`, `496`, `530` y `543`).
  - `Button bare` para medios (`TicketAttachmentList:153`).
  - Fila seleccionable `ListRow` (`TicketListItem:166` y `257`).

**U6:** 0.

**Pruebas:** typecheck en verde; 26 suites y 682 tests en verde.

**Destino del menú «Mesa de ayuda» → tablero: `[BLOQUEO]`, sin cambios.** El ítem vive en `portal-nav.ts:85` y se muestra con `TICKETS_READ_PERMISSIONS`. Los perfiles Técnico y Contratista solo tienen `assurance.tickets.read_assigned`, sin `assurance.dashboard.read`. Con el tablero como destino caerían en «sin acceso». Además, `nav-counters.tsx:29` busca el contador por el `href` exacto, y `Sidebar.spec.tsx` fija ese `href`. Alternativa, no aplicada: un `href` según el permiso. La decisión es del orquestador o de `prod-ux`.

**No verificado:** cómo se ve el cambio en el navegador (`FieldRow`, `Textarea` y riel sin clases locales).

### B3a — Suscriptores I: lista, ficha y pestañas (`fe-platform`)

**Archivos.** Se migraron 26 archivos de `components/crm/subscribers/` y se ajustaron 7 specs. `FiscalDataIncompleteAlert` y `VatTreatmentBanner` entraron por ser dependencias de la cabecera. Quedan 26 archivos para B3b: contratos, documentos, diálogos, formulario, fiscal y etiquetas. `app/dashboard/subscribers` y `leads` no tienen base. No se tocaron archivos ajenos.

| Regla (archivos B3a)                      | Antes          | B3a                             |
| ----------------------------------------- | -------------- | ------------------------------- |
| U1 (button / select / table / checkbox)   | 13 / 1 / 4 / 1 | 2 / 0 / 0 / 0                   |
| U2                                        | 1              | 0                               |
| U5 declared / imported / portal-ui-import | 4 / 32 / 63    | 0 / 5 / 1                       |
| `U4:palette-state`                        | 21             | 0                               |
| `U4:gray` (no es meta)                    | 214            | 0                               |
| U3 (solo medida)                          | 44             | 27 (22 son `SkeletonBlock`)     |
| U6 (solo medida)                          | 4              | 1 (`FiscalDataIncompleteAlert`) |

**Pruebas.** Typecheck en verde y ESLint limpio. Jest: 56 suites en verde con `--maxWorkers=2`.

**Specs ajustadas y textos visibles.**

- «Siguiente» pasó a «Página siguiente» (`TablePager`).
- «Cerrar filtros» pasó a «Cerrar».
- «Volver a suscriptores» pasó a la miga «Suscriptores». El nombre ahora es `h1`.
- `Tabs` usa activación manual: las flechas mueven el foco y Enter activa.
- El debounce bajó de 350 a 200 ms. El tope de 500 caracteres se aplica al enviar (test nuevo).
- En `SubscriberEquipmentTab`, `Select` es un listbox y las filas skeleton son `tr[aria-hidden]`.
- El tamaño táctil se mide por `pointer-coarse:h-11`.
- En `mod05-deuda`, «Datos bloqueados» aparece dos veces.
- Se retiró el antetítulo «Red».

**`[BLOQUEO-DS]` para B7.**

- `Button` de fila multilínea, que usan `SubscriberMobileCard:84`, `VisitItem` y `VisitRow` (las dos últimas siguen como `<button>` nativo).
- `DropdownMenuItem` de nota (`SubscriberHeader:264`).
- `FieldList` con divisor (`SubscriberIdentityCard:169`).
- `SkeletonBlock` con variantes de forma (22).
- Paginador por cursor en `TablePager` (materiales de Equipos).
- Ficha numérica clicable (`SummaryFigure`).

**Deuda.**

- **Media:**
  - La ficha no adoptó `KeyFactsPanel`, aunque el encargo lo pide en §3.14. Es un desvío: falta que `prod-ux` defina el contenido y obligaría a agregar stubs de `matchMedia`.
  - La activación manual de `Tabs` cambia el uso con teclado.
  - Hay dos paneles más con `Card` y complemento: `RemoteCard` y `TitledSection`. Pasan a `ds-owner` junto con `ExpedientePanel`.
- **Baja:**
  - `FiscalDataIncompleteAlert` está pendiente de renombrar.
  - `useMinWidth` sigue en `portal-ui`.
  - `PortalActionHintButton` y `PortalInfoHint` siguen en uso.

**No verificado:** navegador, E2E (`portal-crm-subscribers-pagination`, `portal-mod05-*` y `portal-pager-a11y` pueden fallar por los textos) y la suite completa.

### Resolución del `[BLOQUEO]` de B1: destino del menú por permiso (`fe-platform`)

El dueño decidió que el destino dependa del permiso. Con `assurance.dashboard.read`, «Mesa de ayuda» lleva a `/dashboard/assurance/tablero`. Sin ese permiso, por ejemplo Técnico o Contratista, lleva a la bandeja.

- **Navegación:** `portal-nav.ts` suma `landing?: { href, permission }` y `useNavHref()`, con el `hasPermission` del contexto existente, y `Sidebar.tsx` resuelve el enlace con `resolveHref`.
- **Contador:** `nav-counters.tsx` no cambia. Se indexa por el `href` canónico `/dashboard/assurance`, que sigue igual. La búsqueda global también usa el `href` canónico.
- **Estado activo:** se compara por prefijo, así que funciona con los dos destinos.
- **Pruebas:** los tests nuevos de `Sidebar.spec.tsx` cubren el destino con permiso y sin él (rol Técnico), el contador en los dos casos y `aria-current` en 5 combinaciones. Se ajustó «CA-1: ADMIN», que ahora apunta al tablero. Typecheck en verde; `layout`, `search` y `assurance` dan 33 suites y 945 tests en verde.
- **E2E:** las cuatro de Mesa de ayuda (`portal-assurance`, `-asignacion`, `-adjuntos` y `portal-field-flow-ticket-ot-inventory`) entran por URL directa. Ninguna E2E hace clic en el ítem del menú.

**No verificado:** perfiles reales contra la API, navegador y el contador contra la API.

**`KeyFactsPanel` en la ficha del suscriptor:** queda como deuda media para `prod-ux`, que tiene que definir su contenido. Sale de esta ola.

### B3b — Suscriptores II: contratos (solo capa visual), documentos, diálogos y formularios (`fe-platform`)

**Alcance.** Se migraron 25 de los 26 archivos que B3a dejó. `tags/subscriber-tag-ui.ts` no se migró. `app/dashboard/{leads,subscribers}/page.tsx` solo hacen `redirect()`, sin UI. No se tocaron archivos ajenos: fuera de los tramos, `git status` sigue mostrando solo los seis ajenos de B0 y los documentos de la ola. No hubo `[BLOQUEO]` de lógica: `FirstChargePreview` y los ciclos de facturación solo cambiaron en su capa visual.

| Regla (archivos B3b)           | Antes   | B3b                                            |
| ------------------------------ | ------- | ---------------------------------------------- |
| U1                             | 44      | 0                                              |
| U2                             | 4       | 0                                              |
| U5 imported / portal-ui-import | 31 / 48 | 0 / 0                                          |
| `U4:palette-state`             | 64      | 0                                              |
| `U4:gray` (no es meta)         | 252     | 0                                              |
| `U4:hex`                       | 6       | 6 (`subscriber-tag-ui.ts`)                     |
| U3 (solo medida)               | 84      | 24 (20 de `SkeletonBlock`, 1 de `Card h-full`) |
| U6 (solo medida)               | 2       | 1 (`SubscriberDocumentsPanel`)                 |

**Pruebas.** Typecheck en verde. Jest de las specs afectadas: 33 suites en verde.

**Specs ajustadas:**

- `SubscriberLifecycleDialog.portal`: «Cerrar diálogo» pasa a la X «Cerrar». Ahora hay dos «Cerrar» (la X y el pie).
- `SubscriberDocumentsPanel.portal`: el control pasa a `Select` del DS.
- `crm-contract-dialogs.portal`: el detalle pasa a `OperationalSidePeek` y el cierre es asíncrono. Se retiró la prueba que difundía el estado modal al chrome, porque ese hook ya no se usa.

**Arreglo.** A `CutoffAgendaClient` le faltaba `variant="block"` en `EmptyState`, y por eso no mostraba el título.

**Textos visibles:**

- «Cerrar diálogo» y «Cerrar panel» pasan a «Cerrar». Los diálogos de activar, cambiar plan, convertir, crear y cambiar estado ganan la X «Cerrar».
- «Reintentar» pasa de enlace a botón.
- La tarjeta móvil de corte pierde los rótulos `dt` «Suscriptor» y «Plan».
- El tipo de persona pasa a `SegmentedControl`.
- El contador de la nota lo pinta `Textarea showCount`.

Ninguno de esos textos aparece en `e2e/tests`. No se buscaron «Reintentar», «Interés comercial» ni la X nueva.

**«Cerrar filtros» (pedido del orquestador): no se corrigió, por `[BLOQUEO-DS]`.** `DialogHeader` trae `aria-label="Cerrar"` fijo y solo acepta `hideClose`. El mismo hueco deja dos botones «Cerrar» en `SubscriberLifecycleDialog` y en los diálogos de contratos. Es un riesgo de a11y (2.4.6 / 4.1.2) que va a B7 con prioridad.

**`[BLOQUEO-DS]` nuevos, para B7:**

- Etiqueta de cierre configurable en `DialogHeader`.
- Chip con color de dato elegido por el usuario (`subscriber-tag-ui.ts`, hex y contraste).
- Fila atenuada para el contrato archivado (se retiró `opacity-70`).
- `ServiceSummaryRow` y `ContractStatusBadge` (§3.32), que no existen.
- `Alert` sin icono.

**Divergencia entre el motor y el contrato.** §4.3 permite `SkeletonBlock` y `Card h-full`, pero el motor los cuenta como U3: 21 hallazgos en B3b, 22 en B3a y 12 en B1. Se decide en B5 o B7.

**Deuda:**

- **Media:**
  - `ContractDetailDrawer` en layout drawer solo lo usan las specs.
  - La lista desplegable de `SearchablePicker` puede recortarse dentro de un `DialogBody` con scroll (antes `md:overflow-visible`). No se probó en el navegador.
  - El chrome ya no se vuelve inerte por el evento retirado. Hay que confirmar en B6 y B7 que `OperationalSidePeek` lo cubre.
- **Baja:**
  - Con una edición abierta, el velo de `OperationalSidePeek` la cancela.
  - Aviso `act(...)` en `ContractDetailView`.

**No verificado:** navegador (oscuro, AA, `SearchablePicker` en `Dialog`) y E2E.

### B4 — Inicio y actividad (`fe-platform`), parcial

**`ActivityFeed` en `@iwana/ui` (§3.26).** Está construido sobre `ActivityEventRow`.

- **Agrupación:** una `<section>` por día, con un `h2` de fecha relativa más `<time>` y un `<ol>` de filas.
- **Estados:** `loading`, `error`, vacío y `ready`.
- **«Ver más»:** usa `Button secondary` con `loading`, y el foco pasa a la primera fila nueva. Si «Ver más» falla, un `role="alert"` ofrece «Reintentar».
- **Anuncios:** una región `role="status"` anuncia la carga.
- **Pruebas e inventario:** la spec tiene 14 tests. Se exportó en `index.ts` y tiene su fila en `core-components`.

**Migrado:**

- **Historial** (`DashboardActivityHistory`): pasa a `ActivityFeed`. Agrupa por día y avanza por cursor con «Ver más».
- **Actividad reciente** (`RecentActivityPanel`): `Card` con 4 filas y un enlace «Ver historial».
- **Novedades:** `Card` + `Badge` por versión, con `<time>` largo.
- **Componentes del Inicio:** pasan a `Card`, `Alert`, `EmptyState`, `Button`, `DescriptionList` y `SkeletonBlock`. Son `DashboardTrend`, `TenantSummaryCard`, `DashboardTodayAgenda`, `OnboardingAlerts`, `DashboardAreaCards` y `dashboard-visuals`.
- **Composición nueva:** `DashboardPanel.tsx` (un `Card` con título).
- **Lib:** `audit-activity-event.ts` (agrupación y enlaces seguros, sin IP, agente ni valores), `audit-activity-map` (LOGIN, LOGOUT, RECORD_ACCESS, LIST_ACCESS), `audit-vocabulary` y `format-date`.

**Desvío del encargo.** Novedades no usa `ActivityFeed`. Es una lista de versiones (`RELEASE_NOTES`), no un feed de eventos. Le corresponde `ReleaseNoteCard` (§3.26, pieza 4), que no existe y pasa a `[BLOQUEO-DS]`.

**`[BLOQUEO]` por archivo ajeno.** El Inicio no pasó a `ModuleDashboard` ni a la rejilla §3.5ter. El layout vive en `DashboardClient.tsx` (1939 líneas), que tiene cambios sin commitear de otra sesión y no se tocó. Cuando se libere, el cambio pendiente es:

1. Pasar `gap-3` a `gap-4`.
2. Mover el selector de periodo al `ChartCard`.
3. Dejar de pasar `minimized` a `RecentActivityPanel`.
4. Reemplazar `PortalPanel` y `BlockError` por `DashboardPanel` o `Card` y `Alert`.
5. Cambiar 3 `<button>` y 1 `<table>` por los primitives.
6. Retirar 4 `palette-state`, 9 imports de `portal-ui` y 7 `*ClassName`.
7. Quitar 2 `min-h-11`.

Además, `ModuleDashboard` no aloja el `PulseStrip` de hasta 5 celdas (admite 4 `MetricCard`), ni las tarjetas por área, la banda de salud o los bloques por rol. La composición necesita una decisión de `ds-owner` (B7).

| Regla (tramo Inicio)                      | B0          | B4                                     |
| ----------------------------------------- | ----------- | -------------------------------------- |
| U1                                        | 5           | 4 (todos en `DashboardClient`)         |
| U2                                        | 0           | 0                                      |
| U5 declared / imported / portal-ui-import | 3 / 12 / 26 | 0 / 7 / 9 (todos en `DashboardClient`) |
| `U4:palette-state`                        | 4           | 4 (en `DashboardClient`)               |
| `U4:gray` (no es meta)                    | 49          | 12                                     |
| U3 (solo medida)                          | 3           | 7 (5 son `SkeletonBlock`)              |
| U6 (solo medida)                          | 1           | 2 (`DashboardPanel`)                   |

**Pruebas.** Typecheck de ui y portal en verde.

- **ui:** 67 suites y 827 tests.
- **Portal:** 46 suites y 407 tests (`dashboard`, `novedades`, `lib`), más 5 suites y 58 tests (`NotificationBell`, `profile`). `DashboardClient.spec` pasa sin cambios.
- **Specs ajustadas:** `RecentActivityPanel`, `DashboardActivityHistory` y `novedades/page`.
- **Specs nuevas o ampliadas:** `audit-activity-event` (nueva) y `audit-activity-map` (ampliada).

**Textos visibles** (revisar en `portal-dashboard-empresa`):

- «Historial de cambios» (AUDITOR minimizado) pasa a «Actividad reciente».
- «No pudimos cargar el historial» pasa a «…la actividad».
- «Cargando historial» pasa a «Cargando actividad reciente…».
- «No tienes acceso a este historial» pasa a «No tienes permiso para ver el historial de actividad».
- «Ver cambios anteriores» pasa a «Ver más».
- Se retira «Volver al inicio del historial».
- La fecha de Novedades pasa a formato largo.
- `RECORD_ACCESS` se etiqueta «Consulta de ficha». Hay que validarlo con vocabulario.

**`[BLOQUEO-DS]` para B7:**

- `StackedBar` con tonos de serie `--chart-*`.
- `ReleaseNoteCard`.
- Variante larga de fila o `LifecycleTimeline`: el conector del feed va por `className`.
- Cuarta copia de «Card con título» (`DashboardPanel`, junto a `ExpedientePanel`, `RemoteCard` y `TitledSection`).
- Huecos de `ModuleDashboard` para el Inicio.

**Deuda:**

- **Alta:** el `[BLOQUEO]` de `DashboardClient.tsx` y la composición del Inicio.
- **Media:** filtros del Historial (persona, acción, fecha, chip de consultas a datos personales).
- **Baja:**
  - `groupActivityByDay` usa la zona del navegador (`// atajo:`).
  - `NotificationBell` conserva su `toBellEvent`.

**No verificado:** navegador, E2E y suite completa.

### Chrome inerte bajo diálogos del DS (pedido del orquestador, `fe-platform`)

**Causa.** Antes de B3b, los `ModalLayer` y drawers locales emitían `PORTAL_MODAL_DRAWER_STATE_EVENT` (`portal-side-drawer-layers.ts`). `layout-client.tsx` lo escuchaba y ponía `inert` en `Sidebar` y `TopHeader`; el subnav de `portal-ui.tsx:2649` también lo escuchaba. Al migrar a `Dialog` y `OperationalSidePeek` del DS, el evento dejó de emitirse. Esos primitives traían trampa de Tab, `aria-modal` y capas, pero no ponían `inert` ni `aria-hidden` en el exterior. La regresión era real (WCAG 2.4.3 y 1.3.2).

**Arreglo**, una sola vez en `@iwana/ui` y sin cambio de API:

- `Dialog.tsx` y `OperationalSidePeek.tsx` llaman a `useShellContentInert(open)`.
- `ShellLayout.tsx` lleva un contador de `inert`, para que cerrar una capa no libere el contenido si queda otra abierta.

**Spec nueva:** `ShellLayout.capas-inert.spec.tsx`, 4 casos en verde: diálogo, side peek, capas apiladas y Tab que no sale del diálogo. Typecheck de ui y portal en verde. ui: 7 suites y 87 tests. Portal: `layout.spec` y `crm-contract-dialogs.portal`, 20 tests.

**Hueco restante, `[BLOQUEO-DS] P0` para B7:**

- En escritorio, el menú lateral no queda `inert` bajo un diálogo del DS, porque `ShellLayout` solo aísla la columna de contenido. Lo cubren la trampa de Tab y `aria-modal`, pero ya no el `inert`. Cerrarlo exige que `ShellLayout` también marque el aside, sin aislar el cajón móvil, y eso cambia el contrato del shell.
- El subnav del módulo sigue escuchando solo el evento del portal; no se revisó.

**No verificado:** navegador real y lector de pantalla (solo jsdom).

### Decisión del dueño sobre B4: «Cerrar con deuda»

- **Inicio: deuda alta.** B4 cierra parcial. El cambio pendiente de `DashboardClient.tsx` es la lista de 7 pasos de B4. En ese archivo quedan U5 `portal-ui-import` 9 y U1 4. Lo resuelve un **B4b**, que se lanza cuando se cumplan dos condiciones:
  - La otra sesión commitea `DashboardClient.*`. Quien hace ese cambio sube la base U5 a 9, con su motivo.
  - `ds-owner` decide en B7 cómo se compone el Inicio: `PulseStrip` de 5 celdas, tarjetas por área, banda de salud y bloques por rol, o `ModuleDashboard` extendido.

  `DashboardClient.*` no se toca en esta ola.

- **Novedades.** Se acepta que use `ReleaseNoteCard` y no `ActivityFeed`. Va a B7 como `[BLOQUEO-DS]`.
- **Textos del Inicio.** B5 ajusta `portal-dashboard-empresa` solo con un motivo escrito. Antes hay que verificar dos cosas:
  - Que «Historial de cambios» → «Actividad reciente» (AUDITOR) y «Ver cambios anteriores» → «Ver más» pasen `system-vocabulary-review`.
  - Que «Ver más» tenga un nombre accesible que diga qué expande.

**Cierre del hueco P0 del menú lateral.** El orquestador decidió que no es un cambio de contrato, porque §3.16 req. 4 y la fila z-index de §3.6 ya lo exigen.

- **Arreglo:** `layer-stack.ts` suma `useModalLayerCount()`, que no se exporta. Cuando hay capas modales abiertas que no son el propio cajón, `SidebarNav.tsx` marca el aside `inert` y `aria-hidden`. El cajón móvil abierto solo sigue operable. No cambia la API pública de `SidebarNav` ni de `ShellLayout`.
- **Subnav del módulo:** `PortalModuleSubnav` vive dentro del `<main>`, que ya queda inerte, así que no hizo falta editar `portal-ui.tsx`.
- **Pruebas:** la spec `ShellLayout.capas-inert` suma 3 casos: el aside, el subnav y el cajón solo. Typecheck de ui y portal en verde. En ui pasan 8 suites con 99 tests; en el layout del portal, 2 suites con 11 tests.
- **`PORTAL_MODAL_DRAWER_STATE_EVENT` no se retira.** Lo siguen emitiendo cinco drawers sin migrar. Lo escuchan `layout-client.tsx` y `portal-ui.tsx`. Se retira cuando migre el último de los cinco, en la ola 5:
  - Red (ola 4): `NetworkCatalogDrawerFrame`.
  - Inventario (ola 5): `SupplierFormDrawer`, `InventorySideDrawerShell`, `StockItemDetailDrawer` e `InventoryCreateProductDialog`.
- **No verificado:**
  - Si un `Dialog` abierto desde el aside devuelve el foco al cerrarse (hoy ninguno se abre desde ahí).
  - Navegador y lector de pantalla reales; solo se probó en jsdom.

### B5 — Gate y E2E (`sr-qa`)

**Motor U3.** En `ui-reuse.engine.ts`, la nueva función `isExemptOnPrimitive` aplica §4.3 v2.32. Exime el tamaño y la forma de `SkeletonBlock`, y `h-full`/`min-h-0`/`size-full` sobre `Card`, `Alert`, `Dialog*`, `SkeletonBlock` y `Tabs*`; no los exime en los controles. La exención se resuelve por el primitive exportado, no por el alias. Se sumaron 13 tests (de 65 a 78).

U3 por tramo: Mesa de ayuda 24 → 12, Expedientes 26 → 12, Suscriptores 51 → 9, Inicio 7 → 2. En los tramos, 108 → 35; en todo el portal, 477 → 381.

**Duda de contrato para B7:** el motor también castiga `accent`, `caret`, `decoration`, `placeholder` y `divide`, que §4.3 no nombra.

**Línea base `ui-reuse.baseline.json`.** `pnpm ui:baseline` se niega a escribir si algún valor sube, así que se usó `planBaselineUpdate`, que conserva el valor previo donde subiría. Ninguna entrada sube. Los archivos con base en los tramos pasan de 91 a 15 (en el portal, de 359 a 283).

| Regla                  | Mesa de ayuda | Expedientes | Suscriptores | Inicio  | Total tramos |
| ---------------------- | ------------- | ----------- | ------------ | ------- | ------------ |
| U1                     | 16 → 0        | 12 → 0      | 63 → 2       | 5 → 4   | 96 → 6       |
| U2                     | 0 → 0         | 2 → 0       | 5 → 0        | 0 → 0   | 7 → 0        |
| `U4:palette-state`     | 36 → 0        | 90 → 0      | 85 → 0       | 4 → 4   | 215 → 4      |
| `U4:gray` (no es meta) | 142 → 58      | 285 → 0     | 466 → 0      | 49 → 12 | 942 → 70     |
| U5 declared            | 13 → 0        | 1 → 0       | 4 → 0        | 3 → 0   | 21 → 0       |
| U5 imported            | 18 → 0        | 16 → 1      | 63 → 4       | 12 → 7  | 109 → 12     |
| U5 portal-ui-import    | 24 → 1        | 27 → 0      | 111 → 1      | 26 → 8  | 188 → 10     |

**Specs de arquitectura.**

- `packages/ui`: 2 suites, 82 tests, en verde.
- Portal: `c3` en verde. `ui-reuse` en rojo por 2 hallazgos:
  - El ajeno conocido: `DashboardClient.tsx`, U5 9 > 8.
  - **Uno nuevo de B3a:** `SubscriberMobileCard.tsx:5` y `:68` importan `interactiveFocusClassName` (U5 imported 0 → 1). Se devuelve a `fe-platform`.

**E2E de B0 (13 specs).** La primera corrida dio 87/114. Después de ajustar expectativas con motivo, 111/114, con 0 skipped. Ajustes:

- `portal-dashboard-empresa`, 17 tests: `locator('section')` pasa a `[data-variant]`, porque `Card` renderiza `div` (B4).
- `portal-pager-a11y` y `portal-crm-subscribers-pagination`, 5 tests: el helper usa `p:not(.sr-only)`, porque el `TablePager` del DS solo deja un `p[aria-live]` visible. La regex cambia a «Página siguiente / Página anterior» (B3a).
- `portal-crm-gestion-comercial-operativa`, 2 tests: `aside > div` pasa a `term` y valor de `KeyFactsPanel` (B2).
- `portal-mod05-pestana-soporte` RF-SO-14: «Datos bloqueados» con `level: 3`, porque el `h1` del nombre enmascarado también lo dice (B3a).

**Las 3 regresiones que quedan:**

1. `portal-crm-expedientes:1766`. El nombre del documento queda oculto a 1280 px: `DocumentSupportSection.tsx:406` usa `md:grid-cols-3` en una columna de unos 220 px, y el `gap-x-6` de `DescriptionList` colapsa el `truncate`.
2. `portal-dashboard-empresa:1654` (CA-PA-03). Con cartera vencida, el enlace de Facturación sale en lima: `Button variant="link"` usa `text-iwana-secondary-700` en `DashboardAreaCards.tsx:432` y `:451`. Lo decide `ds-owner` o el criterio.
3. `portal-mod05-pestana-soporte:798` (CA-17). A 1440×900 se ven 4 filas de casos y no 5, porque la cabecera nueva del suscriptor (B3a) es unos 10 px más alta.

**E2E adicionales (condición del orquestador).** De las 56 specs restantes del `rg` original:

- Se excluyen 17 `*-live`, que necesitan API, worker y UISP reales.
- Entran 29 por alguno de tres criterios: ruta de la ola, texto cambiado, o que abren un diálogo, drawer o side peek (cambio de inercia global).
- Quedan fuera 10 sin relación.

Resultado: 212 pasados, 9 skipped y 1 fallido; además, 7 tests no corrieron.

- Los 9 skipped son de `busqueda-global` y piden variables `E2E_*`.
- El fallido es `portal-billing-flow`: `ECONNREFUSED 127.0.0.1:3000` al sembrar, porque pide la API real. Es un problema de entorno, no una regresión, y sus otros 7 tests no corrieron.
- La inercia del shell no rompió ningún clic: pasan las de shell, Operaciones, Inventario y Ajustes.

**Textos del Inicio (`system-vocabulary-review`).**

- «Historial de cambios» → «Actividad reciente» (AUDITOR): **pasa**. Quedan dos residuos menores: `RecentActivityPanel.tsx:91` («…historial de cambios» como respaldo) y `ActivityFeed.tsx:104` («Cargando historial…»).
- «Ver cambios anteriores» → «Ver más»: **pasa**.
- **El nombre accesible de «Ver más» no cumple.** `ActivityFeed.tsx:212` no tiene nombre contextual. Propuesta: `aria-describedby`, o `aria-label` «Ver más eventos» que conserve «Ver más» (2.5.3). En la ficha hay además dos «Ver más» ambiguos: `SubscriberEquipmentTab:446` y `:532`.

**PNG:** no se regeneró ninguno. Las dos specs con `toHaveScreenshot` (Ajustes) pasan sin cambios.

**No verificado:** `portal-billing-flow` y las `*-live`, por falta de API real; lint y typecheck del portal en este bloque; las regresiones 1 y 3 en un navegador abierto, porque la causa de la 3 sale de leer la captura.

### Retornos de B5 (`fe-platform`)

1. **Expedientes, documento oculto.** En `DocumentSupportSection.tsx` se retiró `md:grid-cols-3`, así que queda una sola columna.
2. **CA-PA-03, decisión del dueño «tono neutro existente».** En `DashboardAreaCards.tsx`, «Abrir» y «Ver routers» pasan a `Button variant="ghost" size="sm"`. El spec nuevo `DashboardAreaCards.spec.tsx` comprueba que el enlace de Facturación con cartera vencida no use `iwana-secondary`.
3. **U5 de `SubscriberMobileCard`.** Se reemplazó `interactiveFocusClassName` por `Button asChild variant="link"`, que ya trae el foco del primitive.
4. **Nombre accesible de «Ver más».** En `ActivityFeed`, el `aria-label` es «Ver más eventos» y, mientras carga, «Cargando más eventos…». Los dos «Ver más» ambiguos no estaban en `SubscriberEquipmentTab` sino en `inventory/SerializedAssetDetailDrawer.tsx:446` y `:532`, ahora con «…eventos del ciclo de vida» y «…movimientos de inventario». Ese archivo está fuera de los tramos (Inventario es de la ola 5): el cambio es solo `aria-label`, sobre un archivo sin cambios ajenos. Queda pendiente el «Ver más» genérico de `Timeline.tsx:206` en `@iwana/ui`, con 8 usos, como deuda baja para B7.
5. **Vocabulario.** `RecentActivityPanel.tsx:91` y `lib/audit-feed-cache.ts:32` dicen ahora «No pudimos cargar la actividad. Reintenta en unos minutos.». `ActivityFeed` muestra «Cargando actividad…».

**Pruebas.** Typecheck de ui y portal en verde. Pasan `ActivityFeed.spec` (14 de 14), `DashboardActivityHistory.spec` (10 de 10) y 88 suites del portal. En `src/architecture` solo queda en rojo el caso ajeno de `DashboardClient.tsx`.

**CA-17 (`portal-mod05-pestana-soporte:798`, 5 filas a 1440×900): `[BLOQUEO-DS]`.** La cabecera crece porque `EntityHeader` apila la miga, la identidad, el subtítulo y una fila de metadatos. La fila de metadatos siempre existe, porque `VatTreatmentBanner inline` se pinta siempre. Hay tres salidas posibles: densidad de página en `EntityHeader`, el subtítulo en línea con el nombre (unos 24 px) o no pintar el contenedor de metadatos cuando está vacío. Bajar el `space-y-6` de la ficha ahorraría unos 8 px y no está claro que alcance. No se tocó el test.

**Nueva corrida tras los retornos (`sr-qa`).** Se corrieron las E2E con `--workers=1 --retries=0`: 128 de 129 pasan.

- `portal-crm-expedientes`: 15 de 15; la 1766 pasa.
- `portal-dashboard-empresa`: 47 de 47; la 1654 pasa sin tocar la expectativa.
- Ficha y lista de suscriptores: `mod05-lista-movil` 1, `-lista-operativa` 5 y `crm-subscribers-pagination` 1.
- Inventario: `inventory-scm` 42, `inventory-purchasing-awards` 6 y `field-flow` 4.
- `portal-mod05-pestana-soporte`: 7 de 8. Falla solo la 798 (CA-17).

**Medición de CA-17.** La cabecera ocupa 232 px (de y=64 a y=296). La quinta fila va de y=833 a y=908 y se sale 8 px del alto de 900.

**Arquitectura del portal.** El único rojo es `DashboardClient.tsx` (U5 9 > 8), que viene desde B0 por un cambio de otra sesión. Ningún valor de la línea base bajó.

### B6 — Revisión de pruebas (`test-change-reviewer`)

Se revisaron 35 specs ajustadas. Las 5 nuevas no entran en la revisión. No hay regresiones confirmadas. Ninguna spec pierde tests, salvo `crm-contract-dialogs` (13 → 12, por la prueba retirada). No se agregaron `skip`, `xit` ni `todo`.

El detalle por spec (exigido o neutro) está en el reporte del bloque. Los hallazgos de riesgo son estos:

- **R1, medio: pérdida de datos.** `crm-contract-dialogs.portal.spec.tsx:142` pasó a esperar que el velo cancele la edición en curso. §3.16 req. 5 dice que el velo solo cierra sin campos tocados. `Dialog` lo cumple; `OperationalSidePeek.tsx:123` pasa `requestClose` al velo sin guarda, y `ContractDetailDrawer.tsx:1388` descarta lo escrito.
- **R2, medio: tamaño táctil de la miga.** Se borraron las aserciones `min-h-11` de «Volver a suscriptores». La miga de `EntityHeader` (`EntityHeader.tsx:44`) es `text-xs` y no tiene objetivo táctil (§1). Va a B7.
- **R3, bajo: aserción debilitada.** En `SeguimientoTab.spec`, `getAllByText(...).length > 0` pasa con la sola región `sr-only` aunque el `Alert` visible no se pinte.
- **R4, bajo: aserción que fija un defecto conocido.** `SubscriberLifecycleDialog.portal.spec:319` exige dos «Cerrar», el `[BLOQUEO-DS]` de `DialogHeader`. Hay que dejar un comentario en la aserción.
- **R5, bajo: tope de búsqueda invisible.** El tope de 500 caracteres se aplica al enviar y el usuario no lo ve. `ListToolbar` no expone `maxLength`. Va a B7.
- **R6, bajo: aserción tautológica.** `TechnicalFeasibilitySection.spec:124` verifica `toHaveClass('font-medium')`.
- **R7 y R8, bajo: sin acción.** R7: la activación de pestañas usa `click`, pero el teclado ya está cubierto en otras specs. R8: `[data-variant]` es más ancho que `Card`; hoy no es ambiguo.
- **Hueco de integración (sin acción en la ola).** No hay una spec que monte `ContractDetailDrawer` dentro de `ShellLayout`.
- **Selectores viejos.** `portal-assurance:864`, `portal-pager-a11y:838-914` y `web-platform-users-search` todavía usan `name: 'Siguiente'`. Pasan porque Playwright compara por subcadena.

**No verificado:** el navegador, el puntero grueso real y la ejecución de R1 (el hallazgo sale de leer el código).

### Tabla consolidada de [BLOQUEO-DS] para B7 (fe-platform)

Medida el 2026-12-12 sobre el árbol actual (`HEAD` `486460c1` más cambios sin commitear) con `scanTree` del motor corregido en B5 (`/tmp/claude-1000/s/961381112563/scratchpad/b7-u3.mjs`). U3 en los cuatro tramos: **35** (Mesa de ayuda 12, Expedientes 12, Suscriptores 9, Inicio 2), igual que B5. U1 6 (4 en `DashboardClient.tsx`), U6 11, `U4:hex` 6. La API se comprobó leyendo `packages/ui/src/index.ts` y el código de cada primitive.

**Conteo.** 46 menciones en las fuentes (por nombre, con los subcasos) pasan a **34 filas distintas: 21 abiertas y 13 resueltas con la API actual**. Al medir aparecieron 3 casos que las fuentes no nombraban: la franja compacta (U), la divergencia del motor sobre U6 (W) y las limpiezas de aplicación (R14). De los 35 U3, **12 siguen abiertos** (filas A, B, C, D, E, S y U) y **23 se resuelven** sin tocar el DS.

**Prioridad.** P0: bloquea el cierre de la ola. P1: pérdida de datos, a11y real o duplicación que se multiplica en la ola 4. P2: resolver antes de B8, sin bloquear. P3: puede diferirse como deuda anotada.

**P0:** M. **P1:** A, F, L y O.

#### Casos abiertos

| #   | Caso                                                                                                                                           | Archivos:línea y conteo U3                                                                                                                                                                                                                                                                                                                      | Primitive existente más cercano y por qué no basta                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Propuesta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Prioridad |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| A   | **Card con título** (fusiona `ExpedientePanel`, `DashboardPanel`, `RemoteCard`, `TitledSection` y el `CardTitle` enfocable)                    | `ExpedientePanel.tsx:20` (27 usos, 17 archivos); `DashboardPanel.tsx:22` (13 usos, 7); `RemoteCard` en `SubscriberOverviewCards.tsx:112` (6 usos, 4); `TitledSection` en `SubscriberEquipmentTab.tsx:125` (3 usos, 2). U3 2: `CardTitle className="outline-none"` en `SubscriberEquipmentTab.tsx:146` y `SubscriberOverviewCards.tsx:149`. U6 2 | `Card` + `CardHeader` + `CardTitle` + `CardDescription` + `CardContent`. Cada copia repite `useId`, `role="region"`, `aria-labelledby`, cabecera `flex-wrap` y bloque de acciones. `CardTitle` no admite título enfocable por programa sin `outline-none` por `className` (prohibido, §4.3)                                                                                                                                                                                                                                | Primitive `Panel` en `@iwana/ui` (nombre a decidir): `title`, `description?`, `actions?`, `headingLevel` h2/h3, `region`, `density`, `busy`, `titleRef?` (pone `tabIndex=-1` y quita el contorno). Se borran las 4 copias; `RemoteCard` conserva solo su lógica de carga y compone `Panel`. Sin esto la ola 4 suma una quinta                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | P1        |
| B   | **Fila interactiva multilínea y seleccionable** (fusiona `ListRow` de B1 y «Button de fila multilínea» de B3a)                                 | `TicketListItem.tsx:166` y `:257` (U3 2); `SubscriberMobileCard.tsx:80` (U3 1); `SubscriberUpcomingVisitsStrip.tsx:156` y `SubscriberVisitsSection.tsx:243` (`<button>` nativo, U1 2, más 5 importaciones de `interactiveFocusClassName`). U3 3, U1 2                                                                                           | `Button variant="ghost"`: fuerza alto de 40 px, `whitespace-nowrap` y centrado; los llamadores lo anulan con `h-auto min-h-11 whitespace-normal justify-start text-left font-normal` y pintan a mano el fondo y el borde del seleccionado. `DataListItem` es tarjeta bajo md, no fila                                                                                                                                                                                                                                      | `ListRow` (botón o enlace con `asChild`): multilínea, `selected` (`aria-current`, borde izquierdo 2 px, `surface-soft`), 44 px táctil y foco del primitive. Sirve a los 5 llamadores                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | P2        |
| C   | **`Button bare`** (medio y enlace sin cromo)                                                                                                   | `TicketAttachmentList.tsx:153` (U3 1). Mismo hueco en las importaciones de `interactiveFocusClassName` de `ExpedientesLandingClient.tsx:746` y `SubscribersListClient.tsx:755`, `:932` y `:939`                                                                                                                                                 | `ghost` pone alto, `gap` y hover de botón; `link` pone color y subrayado. Ninguna variante deja solo el foco                                                                                                                                                                                                                                                                                                                                                                                                               | `Button variant="bare"`: sin fondo, borde ni hover propios; conserva foco, `rounded-xl` y 44 px táctil. Es la base de B                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | P2        |
| D   | **`Textarea size="sm"`** (compositor colapsado)                                                                                                | `AssuranceTicketDetail.tsx:839` (U3 1)                                                                                                                                                                                                                                                                                                          | `Textarea` trae `min-h-24` fijo: `rows={1}` no baja de 96 px. §3.22 (`ReplyComposer`) fija 3 filas; el compositor colapsado no está en el contrato                                                                                                                                                                                                                                                                                                                                                                         | Primero decisión de prod-ux. Si se conserva colapsado: `size="sm"` (`min-h-11`). Si no, 3 filas y sin variante                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | P3        |
| E   | **Nota dentro de un menú**                                                                                                                     | `SubscriberHeader.tsx:264` (U3 1)                                                                                                                                                                                                                                                                                                               | `DropdownMenuItem` (default/danger/success/warning) es siempre acción; `DropdownMenuHeader` es título fijo arriba. La nota explica por qué «Cancelar suscriptor» está deshabilitado (`aria-describedby`)                                                                                                                                                                                                                                                                                                                   | `DropdownMenuNote`: texto `text-xs` sin rol de ítem y con `id`. Alternativa sin primitive: el motivo fuera del menú                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | P3        |
| F   | **Etiqueta de cierre de `DialogHeader` y de `OperationalSidePeek`**                                                                            | `Dialog.tsx:430` y `OperationalSidePeek.tsx:170`: `aria-label="Cerrar"` fijo, solo existe `hideClose`. U3 0 (no lo ve el motor). Lista de capas afectadas abajo                                                                                                                                                                                 | `DialogHeader` (`hideClose`). Con pie «Cerrar» quedan dos botones con el mismo nombre (2 casos); en las otras 15 capas la X no dice qué cierra (los pedidos como «Cerrar filtros»)                                                                                                                                                                                                                                                                                                                                         | Sin prop nueva: la X con `aria-labelledby` = [id de la X, id del título] y nombre «Cerrar Más filtros» (empieza por «Cerrar», 2.5.3). `closeLabel` solo si el título no es texto. Cambia los selectores `name: 'Cerrar'` exactos. Salvedad: dos botones con el mismo nombre y la misma función no son un fallo AA estricto; el riesgo es ambigüedad para voz, lector y E2E                                                                                                                                                                                                                                                                                                                                                                                                                                  | P1        |
| G   | **Chip con color de dato**                                                                                                                     | `subscriber-tag-ui.ts:7`, `:13` (`U4:hex` 6); `SubscriberTagChips.tsx:19` (`style` inline)                                                                                                                                                                                                                                                      | `Badge`: 7 variantes de token, ninguna con color de dato                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `Badge dataColor="#RRGGBB"` (valida `^#[0-9a-f]{6}$`; si no, `neutral`) con el cálculo de texto negro o blanco dentro de `@iwana/ui`. **AA:** la regla elige el de mayor razón; su mínimo es 4,58:1 (luminancia 0,179). Barrí 140 608 colores (paso 5) y el menor valor fue 4,583, así que el texto cumple 4,5:1 con cualquier hex, en claro y oscuro. No cubre el contorno del chip frente al fondo (1.4.11), que no se exige porque lleva texto                                                                                                                                                                                                                                                                                                                                                           | P2        |
| H   | **`ServiceSummaryRow`, `ContractStatusBadge` y fila atenuada del archivado**                                                                   | `ContractCard.tsx:142` (el `opacity-70` retirado). Ninguna de las dos piezas existe en `packages/ui` ni en `apps`                                                                                                                                                                                                                               | `Badge` y `TableRow inactive` (atenúa con `neutral-700`/`neutral-400`, sin opacidad) cubren el listado en tabla. Para la fila de la ficha y la tarjeta bajo md no hay pieza                                                                                                                                                                                                                                                                                                                                                | Ya especificadas en §3.32, sin decisión de contrato: construir el mapa único `[texto, tono, icono]` y `ServiceSummaryRow`. El archivado atenúa por escalón de token (riesgo 176). Pide a ds-owner la ubicación (`@iwana/shared` o `@iwana/ui`) y confirmar que `Badge` admite icono                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | P2        |
| I   | **`StackedBar` con tonos de serie**                                                                                                            | `StackedBar.tsx` (`tone: Tone`); `DashboardAreaCards.tsx:59-63`, `:86-89`, `:100`, `:114-117`; `AssuranceDashboard.tsx:227-235`; `dashboard-visuals.tsx` (`DashboardStackLegend`). U3 0                                                                                                                                                         | `StackedBar` solo acepta `Tone` (neutral/primary/success/warning/error). §3.33 «Regla de color de las franjas» manda `--chart-1/3/4` para categorías y reserva success/warning/error a estados; hoy prioridad y antigüedad pintan con error/warning                                                                                                                                                                                                                                                                        | `series: 'chart-1'\|'chart-3'\|'chart-4'` en `StackedBarSegment` (`chart-2` solo con `progress`, como `Chart.tsx:18`). La leyenda con los mismos swatches pasa al primitive (`DashboardStackLegend` es la otra copia). Sin `chart-1` junto a `chart-4` (1,45 en oscuro, riesgo 181)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | P2        |
| J   | **`ReleaseNoteCard`**                                                                                                                          | `app/dashboard/novedades/page.tsx` (`Card` + `Badge` + `<time>`; U3 0, U6 0). 1 uso                                                                                                                                                                                                                                                             | `Card` + `Badge` ya dan lo visual y cumplen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Dejar como composición y quitar la pieza de §3.26; si ds-owner la quiere primitive, sin API distinta de `Card`. Decisión del dueño: se acepta Novedades con esta pieza, pasa por B7                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | P3        |
| K   | **`LifecycleTimeline` / variante larga de fila**                                                                                               | `ActivityFeed.tsx:56-57` y `:168` (conector `before:*` como constante local); `Timeline.tsx` (8 usos en el portal); la ola 5 lo necesita en `SerializedAssetDetailDrawer.tsx`                                                                                                                                                                   | `Timeline` (congelado, §4.1) y `ActivityEventRow` (fila corta). Ninguno tiene punto de 32 px por tono ni conector 2 px                                                                                                                                                                                                                                                                                                                                                                                                     | Construir `LifecycleTimeline` una vez (§3.21, `tone` opcional de §3.26) y que `ActivityFeed` la use en lugar de su constante. Antes de la ola 5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | P2        |
| L   | **Composición del Inicio** (`PulseStrip` de 5 celdas, tarjetas por área, banda de salud, bloques por rol). **Decisión del dueño: pasa por B7** | `DashboardClient.tsx` (1939 líneas, ajeno): U1 4 en `:730`, `:847`, `:1124`, `:1157`; U3 2 en `:1717` y `:1728`; U5 `portal-ui-import` 9. También `DashboardAreaCards.tsx` y `dashboard-module-health.ts`                                                                                                                                       | `ModuleDashboard` admite exactamente 4 `MetricCard` más `chart`, `queue` y `secondary` 5+7. `PulseStrip` ya admite 5 celdas. §3.5ter pone `PulseStrip` de 5, `ChartCard` + cola 8+4, áreas en 3 columnas y bloque de rol 7+5                                                                                                                                                                                                                                                                                               | **Recomendada:** no extender `ModuleDashboard` (§3.33 dice «exactamente cuatro»); el Inicio es composición de pantalla según §3.5ter con piezas existentes. La banda de salud queda en la app como composición de `Badge` (§4.4 lo prevé). Alternativa: plantilla con slots `pulse`, `areas` y `roleBlock`, API aditiva para un solo uso. Desbloquea B4b                                                                                                                                                                                                                                                                                                                                                                                                                                                    | P1        |
| M   | **Densidad de `EntityHeader` (CA-17).** **Decisión del dueño: va a B7**                                                                        | `EntityHeader.tsx` (`gap-4`, subtítulo `mt-1`, `meta` `mt-3`); `SubscriberHeader.tsx:132-141`. E2E `portal-mod05-pestana-soporte:798`. U3 0. La cabecera mide 232 px y la quinta fila se sale 8 px                                                                                                                                              | `EntityHeader` apila miga, identidad, subtítulo y metadatos                                                                                                                                                                                                                                                                                                                                                                                                                                                                | **Perfil completo.** Candidato: el subtítulo en la misma línea del nombre y el estado, unos 24 px, con holgura sobre los 8 px que faltan. Restricciones: (1) `VatTreatmentBanner inline` siempre imprime datos, así que no se puede ocultar el contenedor de metadatos; (2) `compact` es la variante del side peek (§3.14) y no sirve para el perfil completo. Medición real (B5): la cabecera mide 232 px (y=64 a y=296) y la quinta fila va de y=833 a y=908, 8 px fuera de los 900. Bajar el `space-y-6` de la ficha ahorra unos 8 px y no deja margen; el subtítulo en línea ahorra unos 24 px. Decide ds-owner con estos datos y después aprueba el dueño. Requiere enmienda de §3.14 («subtítulo en una línea propia»). La E2E sigue en rojo hasta aplicarla, antes de B8, y su expectativa no cambia | P0        |
| N   | **«Ver más» genérico de `Timeline`** (deuda baja confirmada por el coordinador)                                                                | `Timeline.tsx:206` (8 usos: `AssuranceTicketDetail.tsx:1700`, `:1715`, `CoverageChecksPanel.tsx:239`, `ContactAttemptsPanel.tsx:212`, `DocumentSupportSection.tsx:560`, `ExpedienteTimelinePanel.tsx:377`, `:418`, `SubscriberEquipmentTab.tsx:594`)                                                                                            | `ActivityFeed` ya lo resolvió con `aria-label` «Ver más eventos»                                                                                                                                                                                                                                                                                                                                                                                                                                                           | En `Timeline`, `aria-describedby` hacia el `<ol>` (el nombre visible «Ver más» no cambia) o `aria-label` «Ver más {label}». Sin API                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | P3        |
| O   | **Guarda de campos tocados en el velo de `OperationalSidePeek`** (§3.16 req. 5)                                                                | `OperationalSidePeek.tsx:123` (`onVeilClick` sin guarda); `ContractDetailDrawer.tsx:1383-1388` (descarta lo escrito); `crm-contract-dialogs.portal.spec.tsx:142` (fija el comportamiento contrario). 8 llamadores                                                                                                                               | `Dialog` ya lo cumple (`touchedRef`, `Dialog.tsx:161`, `:323`, `:351`). `onBeforeClose` también corre con Esc y × (donde el contrato sí cierra) y no distingue campos tocados                                                                                                                                                                                                                                                                                                                                              | Mismo `touchedRef` que `Dialog`: el velo queda inerte con campos tocados o `busy`. Sin API nueva. La spec vuelve a esperar velo inerte. Pérdida de datos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | P1        |
| P   | **Objetivo táctil de la miga de `EntityHeader`** (§1, D3)                                                                                      | `EntityHeader.tsx` (enlace `text-xs`, `linkClassName` sin alto). U3 0                                                                                                                                                                                                                                                                           | `Button variant="link"` suelto ya trae `pointer-coarse:min-h-11`; la miga no lo usa                                                                                                                                                                                                                                                                                                                                                                                                                                        | En el primitive: `inline-flex items-center pointer-coarse:min-h-11`. Sin API. No verifiqué 2.5.8 (24 px): la excepción por espaciado queda en el límite entre filas envueltas                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | P2        |
| Q   | **`search.maxLength` en `ListToolbar`**                                                                                                        | `ListToolbar.tsx:93-125` (`SearchField`); `SubscribersListClient` aplica 500 al enviar y el tope no se ve                                                                                                                                                                                                                                       | `ListToolbar` no expone el atributo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `search.maxLength` aditivo hacia `Input`. Carril rápido                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | P3        |
| S   | **`PulseStrip` compacto**                                                                                                                      | `ExpedientesLandingClient.tsx:468` (U3 1: `[&>article]:min-h-28`, paddings y 2 columnas móviles)                                                                                                                                                                                                                                                | Celdas `min-h-48 px-5 py-4` con hueco `visual` de 32 px reservado (§3.5bis). `MetricCard` también reserva fila de variación y hueco                                                                                                                                                                                                                                                                                                                                                                                        | `PulseStrip density="compact"` sin hueco `visual` ni delta, o decidir que cuatro cifras simples no usan franja                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | P3        |
| T   | **Medidor de avance en la cabecera de una ficha**                                                                                              | `ExpedienteHeader.tsx:104-111` (`// atajo`: `Card soft` + `ProgressMeter` en `actions`)                                                                                                                                                                                                                                                         | `EntityHeader.actions` es «una primary y Más acciones»; el avance no es acción                                                                                                                                                                                                                                                                                                                                                                                                                                             | Decide ds-owner con prod-ux: `meta` o `KeyFactsPanel` (§3.14). Probablemente sin API                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | P3        |
| U   | **Franja compacta** (`Card`/`CardContent`/`FilterChip`)                                                                                        | `SubscriberTicketsSection.tsx:474` (`FilterChip px-2`), `:669` (`CardContent px-3 pb-2 pt-1.5`); `SubscriberUpcomingVisitsStrip.tsx:358` (`CardContent px-3 py-1.5`). U3 3                                                                                                                                                                      | `Card density="compact"` da cuerpo `p-4`. Estas franjas existen para que quepan 5 filas a 900 px (CA-17). §3.3 dice que `compact` «absorbe `dense`»                                                                                                                                                                                                                                                                                                                                                                        | Revertir el retiro de `dense` es decisión de ds-owner. Opciones: `Card density="dense"` y `FilterChip` que llene su celda; o rediseñar la pestaña junto con M                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | P2        |
| W   | **Motor frente a contrato**                                                                                                                    | `ui-reuse.engine.ts:154`, `:167`, `:200` (`accent`, `caret`, `decoration`, `placeholder` como color y `divide` como forma); U6 en `isLocalPrimitiveShape` (solo mira el nombre)                                                                                                                                                                 | §4.3 no nombra `accent`/`caret`/`decoration`/`placeholder`/`divide`: hallazgos hoy 0 en los tramos. v2.32 dice que un `*Panel` que compone `Card` no cuenta en U6, pero el motor lo cuenta: 10 de los 11 U6 son `*Panel`. Los que leí (`ConsentsPanel` ×2 → `ExpedientePanel`, `ExpedientePanel`, `DashboardPanel`, `RecentActivityPanel`) componen `Card`; `ContactAttemptsPanel`, `CoverageChecksPanel` y `ExpedienteTimelinePanel` tienen raíz `div`; no revisé `SubscriberDocumentsPanel` ni el tercer `ConsentsPanel` | ds-owner añade una línea a §4.3 (color o forma) o los exime; sr-qa corrige U6 para leer la raíz. Sin esto A cuenta 2 U6 que el contrato no cuenta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | P2        |

**Capas afectadas por F** (búsqueda con `rg` en `apps/portal`, solo cuentan las con `size` o `OperationalSidePeek`; el modo heredado no pinta X):

- **Dos botones «Cerrar» (X y pie):** `SubscriberLifecycleDialog.tsx:618`, `ContractDetailDrawer.tsx:649`.
- **`Dialog` estructurado, X sin contexto (9 en total con el anterior):** `ActivateServiceDialog`, `ChangeContractPlanDialog`, `ConvertExpedienteToContractDialog`, `CreateContractDialog`, `SubscriberStatusTransitionDialog`, `SubscriberDocumentsPanel`, `TaxProfileBlock`, `SubscriberMoreFilters` (el «Cerrar filtros» pedido) y `SubscriberLifecycleDialog`.
- **`OperationalSidePeek` (8 llamadores):** `ContractDetailDrawer`, `SubscriberPeek`, `SubscriberVisitsSection`, `VisitRequestRecommendationPanel` (además tiene su propio «Cerrar panel»), `ScheduleEventDrawer`, `ExecutionOrderMomentContainer`, `StockIssueLineSidePeek`, `NetworkRouterDetailSidePeek`.
- **Futuras:** los ~84 `Dialog` en modo heredado heredan el hueco al migrar en la ola 6.

#### Resuelto con la API actual

| #   | Caso                                                                                                  | Cómo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | U3  |
| --- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| R1  | `Button` avatar (`AssigneeReassignControl.tsx:72`)                                                    | §2.1 retira `rounded-full` de los botones. Sin nombre: `Button ghost size="icon-sm"` con el avatar dentro; con nombre: `size="sm"` sin `px-1`. Cambia el radio y 8 px de relleno; no probado en navegador                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 1   |
| R2  | `PopoverContent` compacto (`AssigneeReassignControl.tsx:83`, `SubscriberTicketsSection.tsx:763`)      | Relleno por defecto `p-4` con `w-72`/`w-64`: +4 px por lado. La variante solo haría falta si prod-ux exige el ajuste                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 2   |
| R3  | `Table` con reflujo bajo md (`AssuranceTicketsTable.tsx:426`, `:428`, `:485`, `:496`, `:530`, `:543`) | `Table className="max-md:hidden"` + `DataList`/`DataListItem` (`title`, `subtitle`, `meta`, `fields`, `actions`); es lo que fija §3.22 y B1 dejó como deuda baja                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 6   |
| R4  | `SkeletonBlock` con forma y alto, y `Card h-full`                                                     | Exención de §4.3 v2.32 aplicada en el motor en B5 (`isExemptOnPrimitive`). Con el motor corregido: 0 hallazgos de `SkeletonBlock` en los tramos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 0   |
| R5  | `FieldList` con divisor (`SubscriberIdentityCard.tsx:169`)                                            | Un solo uso: `<div className="border-t border-line-subtle">` alrededor (no es un primitive)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 1   |
| R6  | Paginador por cursor (`SubscriberEquipmentTab.tsx:476-495`)                                           | Modo «Cargar más» de ADR-064: `Button secondary sm` + `TableResultsStrip loadMoreCount`. `TablePager` es solo numerado. Precaución: `loadMoreCount.total` es obligatorio y la API devuelve `total` opcional                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 0   |
| R7  | Ficha numérica clicable (`SummaryFigure`, `SubscriberTicketsSection.tsx:142`)                         | Ya compone `Button secondary sm`; el motor no da U3 ni U6. Si se quiere un chip: `FilterChip count`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 0   |
| R8  | `Alert` sin icono                                                                                     | `icon` es opcional en `Alert`; el título lleva el significado. Confirmar con ds-owner que §3.4 no exige icono por tono                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 0   |
| R9  | Fila atenuada en tabla                                                                                | `TableRow inactive`. La de tarjeta/fila de la ficha va en H                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 0   |
| R10 | Chrome inerte (menú lateral en escritorio y subnav)                                                   | Cerrado en B4 con `useModalLayerCount` en `SidebarNav`; el subnav vive en el `<main>` ya inerte. Pendiente solo la verificación en navegador y lector                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 0   |
| R11 | Nombre accesible de «Ver más» en `ActivityFeed`                                                       | `aria-label` «Ver más eventos» (B5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 0   |
| R12 | CA-PA-03                                                                                              | `Button variant="ghost" size="sm"` (retorno de B5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 0   |
| R13 | `TabsList px-4` (`ExpedientesLandingClient.tsx:613`)                                                  | §3.8 pone las pestañas fuera del panel que gobiernan: sacar `Tabs` de la `Card` y no hace falta inset. Cambia el layout de la lista                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 1   |
| R14 | Limpiezas de aplicación (sin hueco del DS)                                                            | `ExpedienteSchedulingActions.tsx:147`, `:179` → `Card variant="soft" density="compact"` + `CardContent` (-4 px vertical); `DocumentSupportSection.tsx:332`, `:404`, `:562` → quitar clases de `CardContent`, `Card density="compact"` y un `div` con `border-t` alrededor de `Timeline`; `TechnicalFeasibilitySection.tsx:418-419` → retirar `labelClassName` y `pl-1`; `SeguimientoTab.tsx:873` → `h-fit` por `self-start`/`items-start` en la rejilla; `ExpedientesLandingClient.tsx:799` → quitar `font-mono` (§3.12: la fecha no es mono); `ExpedienteTimelinePanel.tsx:328` → `SectionAccordion`; `DashboardClient.tsx:1717`, `:1728` → quitar `min-h-11` (el paso 7 de B4b) | 12  |

**Fuera de BLOQUEO-DS pero que B7 no debe perder:** `KeyFactsPanel` en la ficha (prod-ux, deuda media); la lista de `SearchablePicker` puede recortarse en un `DialogBody` con scroll (componente de `shared`); el rojo ajeno `DashboardClient.tsx` U5 9 > 8; `PORTAL_MODAL_DRAWER_STATE_EVENT` se retira en la ola 5.

**No verificado:** ningún cambio en navegador (oscuro, 390 px, puntero grueso); los «cómo» de R1, R2, R13 y R14 cambian píxeles y no los vi renderizados; el mínimo 4,58:1 de G es cálculo, no captura; la raíz de `SubscriberDocumentsPanel` y del tercer `ConsentsPanel` en W; 2.5.8 de la miga; no corrí lint, typecheck ni tests (no se tocó código). Riesgo: R2, R5 y R14 sustituyen una variante por composición y dependen de que prod-ux acepte la diferencia visual.

**Decisiones del dueño y del orquestador posteriores a la tabla:**

- **CA-17 (fila M):** el dueño eligió la opción (c), llevarla a B7. La E2E `portal-mod05-pestana-soporte:798` sigue en rojo como `[BLOQUEO-DS]` conocido hasta que se aplique la enmienda, antes de B8. Su expectativa no cambia.
- **Fila O (guarda del velo, R1 de B6):** no espera a B7. El orquestador pidió corregirla ya en `OperationalSidePeek` con la lógica de `Dialog`, porque §3.16 req. 5 ya la exige. Solo si cambia la API pública pasa a `[BLOQUEO-DS] P1` con un rodeo local.
- **R2:** las aserciones `min-h-11` de «Volver» vuelven como `.skip` con un comentario `[BLOQUEO-DS]`.
- **R3, R4 y R6:** se corrigen en el mismo despacho.
- **R5:** va a B7.

### Retornos de B6 (`fe-platform`)

- **R1 (pérdida de datos), corregido en el primitive:**
  - `packages/ui/src/lib/touched-fields.ts` es nuevo y trae `useTouchedFields(open)`. `Dialog` pasa a usarlo y `OperationalSidePeek` lo adopta. Con campos tocados el velo queda inerte; Esc y × siguen cerrando. La API pública no cambia.
  - `DialogLayers.spec` suma 3 tests.
  - `crm-contract-dialogs.portal` restaura la aserción original: el velo no cierra y conserva «Sede norte». Sin la guarda, esa aserción falla.
  - Se revisaron 8 consumidores de `OperationalSidePeek`. Ninguno esperaba el descarte.
  - La fila O de la tabla queda resuelta.
- **R2:** la miga con `pointer-coarse:min-h-11` vuelve como `it.skip` con un comentario `[BLOQUEO-DS]` (+1 skipped justificado, pendiente de B7). «Completar datos fiscales» queda como aserción viva.
- **R3:** se afirman por separado la región `aria-live` y el `Alert` visible.
- **R4:** comentario `[BLOQUEO-DS]` (fila F) en el `toHaveLength(2)`.
- **R6:** `toHaveClass('font-medium')` pasa a `toBeInTheDocument()`.

Typecheck de ui y portal en verde.

| Ámbito                                                       | Suites | Tests          |
| ------------------------------------------------------------ | ------ | -------------- |
| ui: `Dialog*`, `OperationalSidePeek*`, `ShellLayout*`, `lib` | 5      | 57             |
| Portal: specs tocadas                                        | 5      | 56 + 1 skipped |
| Portal: consumidores + `src/architecture`                    | 78/79  | 1128           |

El único rojo es el de `DashboardClient.tsx`, ajeno a la ola.

**No verificado:** suites completas, lint, navegador y teclado real (el evento `input` es sintético).

### B7 — Veredicto visual y propuesta de enmienda v2.35 (ds-owner)

`ds-owner`, 2026-12-12, modo review (código y capturas). Sin código de producto tocado y sin commit. El texto de la enmienda v2.35 se aprobó después y pasó al contrato (ver más abajo).

**Entorno.** Build standalone de producción del portal (el que usa `playwright.portal.config.ts`) sobre el árbol actual, servido por Playwright con mocks de red copiados de `portal-dashboard-empresa.spec.ts` (Inicio, Novedades, Tablero) y de `portal-mod05-pestana-soporte.spec.ts` (ficha), `--workers=1 --retries=0`. Specs y mediciones en el scratchpad (`.../scratchpad/b7/`), nada en `e2e/`. Claro y oscuro, 1280×900 y 390×844, página completa. Chromium escritorio con puntero fino. `audit-ui.mjs` sobre las cuatro pantallas: 0 P0, 0 P1, 0 P2 y un `[revisar]` P3 (`animate-spin` en `AssuranceClient.tsx:1025`, fuera de estas pantallas).

**Capturas (20 PNG)** en `docs/informes/evidencias/transversal-lenguaje-visual-ola3-b7/`, nombre `b7-{pantalla}-{claro|oscuro}-{1280|390}.png`: `tablero`, `novedades`, `inicio`, `ficha-resumen` y `ficha-soporte`.

#### Veredicto

| Pantalla                       | P0    | P1    | P2    | P3     | Puntaje | Lectura                                                                              |
| ------------------------------ | ----- | ----- | ----- | ------ | ------- | ------------------------------------------------------------------------------------ |
| Tablero de Mesa de ayuda       | 0     | 0     | 2     | 4      | 90      | Alineado; la distribución por prioridad usa el degradado de avance                   |
| Ficha del suscriptor           | 1     | 1     | 3     | 3      | 58      | CA-17 (P0 del DS) y «Más acciones» fuera de pantalla a 390 px (P1 de implementación) |
| Novedades                      | 0     | 0     | 1     | 2      | 95      | Alineada; cabecera en la `PageHeader` heredada                                       |
| Inicio (solo lo migrado en B4) | 0     | 0     | 2     | 3      | 91      | Piezas hijas y feed conformes; franjas con tonos de estado                           |
| **Total**                      | **1** | **1** | **8** | **12** |         |                                                                                      |

Puntaje = `100 − 20·P0 − 10·P1 − 3·P2 − 1·P3`. Todo en claro y oscuro salvo lo marcado.

#### Tablero de Mesa de ayuda (`/dashboard/assurance/tablero`)

| #   | Sev. | Hallazgo y evidencia                                                                                                                                                                                                                                                                                                                                                             | Dueño                                                                                           |
| --- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| T1  | P2   | Las cinco filas de «Abiertos por prioridad» usan `ProgressMeter compact` con el degradado azul a lima, escalado contra el máximo (Normal llena la barra). §3.5bis fija el degradado como **único uso en avance, una razón 0-100 % sobre un total conocido**; una distribución no lo es y lee como «30 % completado». `AssuranceDashboard.tsx:128-134`; PNG `tablero-claro-1280`  | B1 (fe-platform). Ver fila I y aclaración E10                                                   |
| T2  | P2   | Si la respuesta no trae `byWorkQueue` (API desfasada o sobre distinto) `buildAttentionRows` lanza `TypeError` y la ruta cae a la página de error de Next, sin el error por bloque que pide §3.33 («no hay un error de página que tape el resto»). Lo vi por un fallo de mi mock (sobre `{ data }` en lugar de plano): `Cannot read properties of undefined (reading 'breached')` | B1: tratar la falta de `byWorkQueue` como error del bloque o validar la respuesta en el cliente |
| T3  | P3   | La tarjeta de prioridad se estira a la altura de la cola y deja ~200 px en blanco bajo cinco filas (`tablero-claro-1280`)                                                                                                                                                                                                                                                        | B1, observación                                                                                 |
| T4  | P3   | «Ver todos los casos» queda pegado a la línea de apoyo del título, no a la derecha del encabezado                                                                                                                                                                                                                                                                                | B1, observación                                                                                 |
| T5  | P3   | Descripción de la cola «Asuntos que llevan a la bandeja ya filtrada»: §3.33 pide «{N} asuntos pendientes hoy»                                                                                                                                                                                                                                                                    | `system-vocabulary-review`                                                                      |
| T6  | P3   | A 390 px la cola (la tarea principal) queda tras ~1 270 px de tarjetas. Cumple el orden de §3.33; solo se anota                                                                                                                                                                                                                                                                  | observación                                                                                     |

**Bien:** cifras en Exo 2 con etiqueta y descripción por par, `StackedBar` de «Abiertos» con escalones del mismo tono, cola `AttentionQueue` con iconos de estado, botón por fila y contador neutro, esqueleto de alto estable, contador del menú, sin desborde horizontal a 390 px, oscuro sin fondos fuera de `dark-surface-*`.

#### Ficha del suscriptor (`/dashboard/crm/subscribers/:id`, pestañas Vista general y Soporte)

| #   | Sev.                   | Hallazgo y evidencia                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Dueño                                                                                                       |
| --- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| F1  | **P1, implementación** | A 390 px «Más acciones» queda en x 359-505 de un viewport de 390: solo asoman 31 px y el documento no desplaza (`scrollWidth` 390), así que la acción no es alcanzable al tacto. Causa: el contenedor `actions` de `EntityHeader` no envuelve y `SubscriberHeader.tsx:166-260` le pasa tres elementos (grupo «Suspender servicios» con su nota, «Registrar», «Más acciones»), más de los dos que §3.14 supone. PNG `ficha-resumen-{claro,oscuro}-390` y `ficha-soporte-*-390`. Regla dura: «acciones frecuentes comprimidas en mobile», P1 | **Vuelve a B3a (fe-platform) antes de B8.** Arreglo: `flex-wrap` en `actions` (E3, aditivo en la primitive) |
| F2  | **P0, del DS**         | CA-17 abierto (fila M): a 1440×900 la cabecera va de y 88 a 272 (184 px; los 232 de B5 cuentan desde y 64 hasta la lista en 296) y la quinta fila acaba en y 908; **4 filas visibles**. La E2E `portal-mod05-pestana-soporte:798` sigue roja. Medición en el apartado «CA-17»                                                                                                                                                                                                                                                              | Enmienda E3. No es defecto de implementación                                                                |
| F3  | P2                     | En la vista dividida de 1280 la fila densa pone número, asunto y plazo en una sola línea: el asunto se corta a «Sin ser…» en las doce filas y el plazo a «Plazo pasado el 22/1…» (pierde la fecha). El asunto es lo que distingue una fila de otra. `TicketListItem.tsx:176-206` (`max-w-[45%]` en el plazo); PNG `ficha-soporte-claro-1280`                                                                                                                                                                                               | B1. Pasar el plazo a la segunda línea o bajar su tope; el presupuesto de 74 px por fila de CA-17 no cambia  |
| F4  | P2                     | Compositor colapsado de «Agregar comentario»: el marcador «Escribe un comentario: diagnóstico, conversación o siguiente paso» se corta por abajo (dos líneas en una fila). `AssuranceTicketDetail.tsx:839`; PNG `ficha-soporte-*-1280`                                                                                                                                                                                                                                                                                                     | B1, fila D                                                                                                  |
| F5  | P2                     | A 390 px la fila de filtros de la lista de tickets corta «Resueltos y cerrados» («Resueltos y cen») y «Filtros» se monta sobre el chip. `SubscriberTicketsSection.tsx:474` (`FilterChip px-2`); PNG `ficha-soporte-claro-390`                                                                                                                                                                                                                                                                                                              | B3b, fila U                                                                                                 |
| F6  | P3                     | «Suspender servicios» (softDestructive deshabilitado) con su nota va fuera de «Más acciones»; §3.14 dice una primaria y «Más acciones». Si saliera del encabezado la cabecera ahorra 28 px más (medido: 160 a 132). Decisión de producto, no se propone                                                                                                                                                                                                                                                                                    | prod-ux                                                                                                     |
| F7  | P3                     | Sin panel «Datos clave» (`KeyFactsPanel`), deuda media ya anotada: en Soporte nada persiste a la derecha                                                                                                                                                                                                                                                                                                                                                                                                                                   | prod-ux, deuda ya registrada                                                                                |
| F8  | P3                     | «Asignar etiqueta» arranca 12 px a la derecha del nombre y del subtítulo; §3.14 pide `-ml-2` de alineación óptica                                                                                                                                                                                                                                                                                                                                                                                                                          | B3a                                                                                                         |

**Bien:** pestañas subrayadas con barra lima activa, cabecera con baldosa, nombre, estado y migas, `Badge` de estado con texto, secciones en `Card`, chips y badges en píldora, oscuro coherente. En «Vista general» el aviso «No pudimos cargar la actividad» sale de mi mock (forma de respuesta no válida) y solo sirve para ver el `Alert` de error, correcto en ambos temas.

#### Novedades (`/dashboard/novedades`)

| #   | Sev. | Hallazgo y evidencia                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Dueño                                |
| --- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| N1  | P2   | El título va en `PageHeader`, una tarjeta propia del portal con `border-gray-200`, `shadow-iwana-soft` (marcado «deprecado» en `globals.css:159`) y `text-gray-500`. Tablero e Inicio llevan el título **sobre el lienzo, sin tarjeta** (§3.5ter bloque 1, §3.33). Tres pantallas, dos cabeceras. 38 pantallas usan esa `PageHeader`; el DS no tiene pieza de cabecera de página fuera de `ModuleDashboard`. `components/layout/PageHeader.tsx`; PNG `novedades-claro-1280` frente a `tablero-claro-1280` | Nueva fila X1 (E9) y B4 al adoptarla |
| N2  | P3   | La entrada es solo el texto de versión del pie del menú (`Sidebar.tsx:226`); §3.26 habla de un ítem de menú                                                                                                                                                                                                                                                                                                                                                                                               | prod-ux                              |
| N3  | P3   | `h2` por versión en la tarjeta; §3.26 dice `h4` y viñetas con `pl-10`. El código (`h2`, `pl-5`) es el correcto (un `h4` bajo un `h1` salta niveles; `pl-10` come 10 % del ancho a 390 px). Se aclara el contrato, no el código (E8)                                                                                                                                                                                                                                                                       | DS                                   |

**Bien:** `Card` por versión con `Badge primary md` dentro del encabezado, fecha en `<time>`, viñetas legibles, sin carga ni error (JSON empaquetado), sin desborde a 390 px, oscuro correcto.

#### Inicio (solo lo que migró B4: tarjetas «Por área», cola, «Actividad reciente»)

La composición (cabecera con selector de periodo, `PulseStrip`, `Tendencia`) es de `DashboardClient.*`, ajeno, y queda como deuda decidida; la miro solo para ver cómo conviven las piezas migradas. Con el reloj fijado a 2026-11-17 para que los mocks caigan en «este mes».

| #   | Sev. | Hallazgo y evidencia                                                                                                                                                                                                                                                                                     | Dueño           |
| --- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| I1  | P2   | Las franjas de las tarjetas «Facturación» (antigüedad: gris, morado, ámbar, rojo) y «Programación» («Vencidas» en rojo) siguen con tonos de estado, no con `--chart-1/3/4` (§3.33, «Regla de color de las franjas»). `DashboardAreaCards.tsx:59-117`. Es el P2 de B5, aún abierto porque falta la fila I | B4 tras E6      |
| I2  | P2   | «Tendencia» con «Este mes» (el periodo por defecto) pinta el recuadro vacío: la serie es mensual y con un solo mes no hay línea (un solo rótulo «nov.»). No lo confirmé con «12 meses» (mi segunda captura falló por el selector). Es de `DashboardClient`, anotado para B4b                             | B4b             |
| I3  | P3   | Tres estilos para «ir al módulo»: «Abrir» (ghost neutro), «Ver agenda completa» (enlace lima) y «Ver historial»/«Ver routers» (ghost)                                                                                                                                                                    | B4              |
| I4  | P3   | Las tarjetas de área dejan 80-100 px en blanco cuando la cifra no lleva filas (Mesa de ayuda, Oportunidades, Inventario)                                                                                                                                                                                 | B4, observación |
| I5  | P3   | La cola dice «Ver los 4 restantes»; §3.33 fija «Ver N más». El texto viene de `DashboardClient`                                                                                                                                                                                                          | B4b             |

**Bien:** `ProgressMeter` de «Recaudo del mes» ya pinta la barra completa (el P1 de B5 está resuelto), cola de 4 filas con «Ver los 4 restantes», contador neutro, `ActivityEventRow` en «Actividad reciente» con icono y hora relativa, estados «Al día / En riesgo / Sin medición» con texto, oscuro coherente.

#### Qué vuelve a un bloque antes de B8

| Hallazgo                    | Bloque              | Qué                                                                                                                                                                                         |
| --------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F1 (P1, implementación)** | B3a (`fe-platform`) | `SubscriberHeader`: que «Más acciones» sea alcanzable a 390 px. Usa el `flex-wrap` de E3 y, si no basta, mover la nota de «Suspender servicios» bajo el botón. Añadir una aserción a 390 px |
| F2 (P0, del DS)             | Enmienda E3 y B3a   | Aplicar el subtítulo en línea; la E2E de CA-17 pasa sin tocar su expectativa                                                                                                                |
| T2, F3, F4 (P2)             | B1                  | Se pueden cerrar en el despacho único después de B7; no bloquean                                                                                                                            |

No hay otro P0 o P1 de implementación. Los P0/P1 de la tabla consolidada son del DS y los resuelve la enmienda.

#### CA-17 (fila M): medición

Medido en el árbol actual a 1440×900, pestaña Soporte, doce tickets y tres visitas pendientes, con DOM (`getBoundingClientRect`), y emulando el cambio moviendo el subtítulo dentro de la fila del nombre y el estado.

| Caso                                                      | Cabecera (y) | Lista de pestañas (y) | Quinta fila (y) | Filas completas en 900 px           |
| --------------------------------------------------------- | ------------ | --------------------- | --------------- | ----------------------------------- |
| Hoy                                                       | 88 a 272     | 296                   | 833 a 908       | 4                                   |
| Subtítulo en línea                                        | 88 a 248     | 272                   | 809 a 884       | **5, con 16 px de holgura**         |
| Subtítulo en línea y sin «Suspender servicios» ni su nota | 88 a 220     | 244                   | 781 a 856       | 5, 44 px de holgura (no se propone) |

El ahorro es de 24 px (`mt-1` de 4 más la línea de 20), que son los 8 px que faltaban y 16 de margen. A 390 px el subtítulo no cabe junto al nombre y envuelve: queda como hoy.

#### Propuesta para las 21 filas abiertas

Resumen: **8 con API (variante, prop o pieza)**, **5 composiciones con piezas existentes**, **3 rechazos con alternativa**, **5 sin API (aclaración o comportamiento)**. Prioridad entre paréntesis, la de la tabla consolidada. Respeto las decisiones ya tomadas (Novedades con `Card`, Inicio sin extender `ModuleDashboard`, `dense` absorbida por `compact`, fila O ya cerrada).

| #      | Tipo                                         | Propuesta y justificación                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A (P1) | **Pieza nueva `Panel`**                      | Cuatro copias (`ExpedientePanel` 27 usos, `DashboardPanel` 13, `RemoteCard` 6, `TitledSection` 3) repiten `useId`, `role="region"`, `aria-labelledby`, cabecera y bloque de acciones; en la ola 4 habría una quinta. Es una composición **de `Card`** con la accesibilidad resuelta, sin valores visuales nuevos. API en E4. Quita las 2 `outline-none` de `CardTitle` (`titleRef` pone `tabIndex=-1` y el contorno lo gestiona la pieza, como `EntityHeader`) y los 2 U6                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| B (P2) | **Pieza nueva `ListRow`**                    | Cinco llamadores pintan a mano alto, `whitespace-normal`, seleccionado y foco sobre `Button ghost`. Pieza sobre `Button bare` (fila C). API y contrastes en E5. Hover con `iwana-surface-soft` (n700 sobre él 4,78); `neutral-100` daría 4,45 y falla                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| C (P2) | **Variante `Button bare`**                   | Ninguna variante deja «solo el foco». Variante aditiva; base de B, resuelve `TicketAttachmentList` y 4 importaciones de `interactiveFocusClassName`. E4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| D (P3) | **Rechazo**                                  | No hay `Textarea size="sm"`. El compositor colapsado no está en §3.22 (3 filas) y en captura corta su propio marcador (F4). Alternativa: un botón «Responder» (`Button secondary`) que despliega el `ReplyComposer` de 3 filas, o el compositor siempre abierto. Decide prod-ux; sin API                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| E (P3) | **Rechazo**                                  | No hay `DropdownMenuNote`. Alternativa con piezas actuales: un solo `DropdownMenuItem variant="danger" disabled` con el motivo como segunda línea dentro del mismo ítem (`text-xs font-normal`), y el motivo entra en el nombre accesible del ítem. Quita el pseudo-ítem sin rol y su `aria-describedby`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| F (P1) | **Comportamiento y prop opcional**           | Prioritaria (accesibilidad). La × de `DialogHeader` queda con nombre «Cerrar {título}» por `aria-labelledby="{id de la ×} {id del título}"` (la × se referencia a sí misma, usa su `aria-label` «Cerrar» y suma el título): «Cerrar Más filtros» resuelve el pedido, empieza por «Cerrar» (2.5.3) y desambigua los dos casos con pie «Cerrar». `closeLabel?: string` solo para títulos muy largos. Mismo comportamiento en `OperationalSidePeek`; hoy su cabecera sigue en la receta heredada (`size 'default' \| 'wide'`, clases `gray-*`): aplicar el nombre ya en ella (existe `titleId`) y el resto al migrarla a §3.16. Cambia los selectores `name: 'Cerrar'` exactos a `/^Cerrar/` (E1)                                                                                                                                                                                                                                   |
| G (P2) | **Prop `Badge dataColor`**                   | El color es dato de la persona, no marca: es la excepción única a «los valores de marca se citan por token» y se escribe como tal. El hex vive solo en el dato (`#RRGGBB` validado, si no `neutral`). Texto negro o blanco por luminancia dentro de la pieza. **AA recalculado:** el cruce está en L = 0,179 y da 4,585:1 en el peor color (`1,05 / 0,229`), por eso cualquier hex cumple 4,5:1 en claro y oscuro. Sin 1.4.11: el chip lleva texto. E4                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| H (P2) | **Composición (pieza ya contratada)**        | `ServiceSummaryRow` y `ContractStatusBadge` ya están en §3.32. El mapa único `[texto, tono, icono]` va en `@iwana/shared` (es dato de dominio; no `apps/`). `ContractStatusBadge` es `Badge` más ese mapa (`Badge` admite icono: es `inline-flex gap-1` con hijos libres, confirmado en el código). `ServiceSummaryRow` entra en `@iwana/ui` (solo presenta). El archivado atenúa por escalón de token (`neutral-700` / `neutral-400`), como `TableRow inactive`, no con opacidad                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| I (P2) | **Prop `series` en `StackedBar`**            | `StackedBarSegment` con `series: 'chart-1' \| 'chart-3' \| 'chart-4'` en lugar de `tone` (unión excluyente por tipo). `chart-2` solo con `progress`. Leyenda en la pieza (`legend?: boolean`, mismos swatches, valores con `formatValue`) y se borra `DashboardStackLegend`. `chart-1` y `chart-4` no contiguos (1,45 en oscuro). Con esto T1 se resuelve con un `StackedBar`. E6                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| J (P3) | **Composición**                              | `ReleaseNoteCard` sale de §3.26: es `Card` + `Badge primary md` + `<time>` y no lleva API distinta; 1 solo uso. Novedades queda como está (decisión del dueño). Se aclara `h2` y `pl-5` (E8)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| K (P2) | **Pieza ya contratada**                      | Construir `LifecycleTimeline` (§3.21) con `tone` opcional (§3.26) en `@iwana/ui` y que `ActivityFeed` la use en lugar de su constante `before:*`. Sin texto nuevo de contrato. Antes de la ola 5 (`SerializedAssetDetailDrawer`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| L (P1) | **Composición**                              | **Confirmo la recomendada:** el Inicio **no** extiende `ModuleDashboard` (§3.33 dice «exactamente cuatro» y el Inicio es una pantalla única). Se compone en pantalla, en el orden de §3.5ter, con piezas existentes: bloque 1 cabecera (la `PageHeader` de E9), 2 `PulseStrip` de 5 celdas, 3 `ChartCard` más `AttentionQueue` 8+4 (con el selector de periodo dentro de la `ChartCard`), 4 tarjetas «Por área» en `Card` (3 columnas desde `xl`), 5 bloque de rol 7+5. La **banda de salud** es una fila de `Badge` («Al día», «En riesgo», «Sin medición») dentro de la cabecera de cada tarjeta, como hoy. Sin API. Con esto **B4b queda desbloqueado** por parte del DS; sigue pendiente que la otra sesión commitee `DashboardClient.*`. Pasos de B4b: franjas con `series` (I1), `Ver N más` (I5), un solo estilo de «ir al módulo» (I3), selector de periodo a la `ChartCard`, y revisar «Tendencia» con un solo mes (I2) |
| M (P0) | **Layout, no aditivo, aprobación del dueño** | Subtítulo **en la fila del nombre y el estado**, que envuelve a línea propia cuando no cabe. Medido: 24 px y 16 de holgura (tabla de CA-17). `compact` no se toca (side peek) y `VatTreatmentBanner` sigue imprimiéndose. Cambia el aspecto de las dos fichas que usan `EntityHeader` (suscriptor y expediente). Es un cambio de §3.14 («Subtítulo: línea propia») y por eso no entra en el carril rápido. La E2E no cambia de expectativa. E3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| N (P3) | **Comportamiento sin API**                   | `Timeline` nombra su botón «Ver más {label en minúscula}» con el `label` que ya recibe (`aria-label`; el texto visible «Ver más» queda contenido, 2.5.3). Sin `label` útil se queda «Ver más». Mismo patrón que `ActivityFeed`. Cierra 8 usos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| O (P1) | **Confirmado, ya resuelto**                  | Leí `OperationalSidePeek.tsx:123-127` y `lib/touched-fields.ts`: el velo es inerte con campos tocados (`touchedRef`), Esc y × siguen cerrando, y `Dialog` usa el mismo hook. Sin API. Falta solo dejarlo escrito en §3.16 req. 5 (E2). Spec: `DialogLayers.spec` (+3 tests) y la aserción restaurada de `crm-contract-dialogs.portal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| P (P2) | **Comportamiento sin API**                   | Miga de `EntityHeader`: `inline-flex items-center pointer-coarse:min-h-11`, como el `Button link` suelto (§3.1). El `it.skip` `[BLOQUEO-DS]` vuelve a vivo. No verifiqué 2.5.8 (24 px) sin puntero grueso: la miga mide ~16 px y depende de la excepción por espaciado (E3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Q (P3) | **Prop aditiva (carril rápido)**             | `ListToolbarSearch.maxLength?: number`, pasada a `Input`. Lo apruebo yo por carril rápido y lo anoto en el changelog del DS; no hace falta enmienda                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| S (P3) | **Rechazo**                                  | No hay `PulseStrip density="compact"`. Alternativa según lo que sean las cuatro cifras de Expedientes: si son filtros de cola, `FilterChip count` como `SubscriberQueueChips` (§3.15); si son indicadores, `PulseStrip` estándar sin compactar. Lo decide prod-ux; sin API                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| T (P3) | **Composición**                              | El avance del expediente va en el hueco `meta` de `EntityHeader` como par «Avance» más `ProgressMeter compact` (con `w-*` de layout, permitido), no en `actions`. Sin API. Es una razón sobre un total conocido: el uso legítimo del degradado                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| U (P2) | **Composición**                              | No se restaura `dense`. Con M las cinco filas caben con 16 px de holgura; quitar el relleno a mano de la franja de visitas devuelve ~20 px y volvería a dejarla fuera por 4. Alternativa sin variante: `Card density="compact" padding="none"` con un `div` de layout (`px-4 py-2`) dentro: `p-*` sobre un `div` no es `className` de un primitive (§4.3). `FilterChip` con su relleno por defecto y la fila envuelve (F5). Si tras M faltaran px, se mide de nuevo antes de pedir variante                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| W (P2) | **Aclaración sin API**                       | §4.3 cuenta como color `accent-*`, `caret-*`, `decoration-*` y `placeholder-*`, y `divide-*` como forma, igual que `bg`, `text` y `border` y `rounded`. Con la regla de v2.32 (`*Panel` que compone `Card` no cuenta en U6) el motor debe leer la raíz del componente: es corrección de `ui-reuse.engine.ts` por sr-qa, no del DS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

**Fila nueva X1 (no estaba entre las 21): cabecera de página.** Surge de N1. `ModuleDashboard` lleva su cabecera por dentro y el Inicio la repite a mano; las otras 38 pantallas usan `PageHeader` del portal (tarjeta, `gray-*`, `shadow-iwana-soft` deprecada). Propongo una pieza `PageHeader` en `@iwana/ui` con la receta que ya fija §3.5ter bloque 1 (E9). Si el dueño prefiere no ampliar el alcance de esta ola, queda como deuda de la ola 6 y Novedades conserva la tarjeta.

#### Enmienda v2.35 (aprobada e incorporada al contrato)

Aprobada por el dueño/CTO el 2026-12-12 (las 11 entradas, incluido el cambio no aditivo E3). El texto vive en [`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md), versión 2.35, en la cabecera y en cada sección que toca; aquí solo el resumen.

- **E1 (§3.16):** la × de `DialogHeader` y del side peek se llama «Cerrar {título}»; `closeLabel` opcional.
- **E2 (§3.16 req. 5):** `Dialog` y side peek comparten la marca de campo tocado; el velo es inerte con campos tocados.
- **E3 (§3.14, no aditivo):** `EntityHeader` con subtítulo en la fila del nombre (24 px; CA-17), acciones con `flex-wrap` y miga de 44 px táctil.
- **E4 (§3.1, §3.3, §3.11, §3.21, §3.32):** `Button bare`, `Badge dataColor`, `Panel`, `ServiceSummaryRow` y `ContractStatusBadge`, `LifecycleTimeline`.
- **E5 (§3.15):** `ListRow`.
- **E6 (§3.33):** `StackedBar` con `series` y `legend`.
- **E7 (§3.15):** `ListToolbarSearch.maxLength`.
- **E8 (§3.26):** `ReleaseNoteCard` no es pieza, `h2` y `pl-5`; `Timeline` con «Ver más {label}».
- **E9 (§3.5ter):** `PageHeader`; adopción en la ola 6.
- **E10 (§3.5bis):** el degradado es solo de avance; una distribución usa `StackedBar`.
- **E11 (§4.3):** `accent`, `caret`, `decoration` y `placeholder` son color; `divide`, forma.

Pendiente de aplicar: un despacho único a `fe-platform` con la enmienda y las 12 limpiezas de R14, notificando a `sr-qa` los selectores de E1. El apartado de cambios de API por primitive está en el contrato, en cada entrada.

**Qué se omitió, qué no se verificó y qué riesgo queda.** Se omitió la revisión de WCAG a fondo (`wcag-audit-patterns`): solo recalculé los contrastes de E5 y E4 con los valores de `globals.css`; el resto cita los de B1 a B9. No se verificó: navegador con puntero grueso ni lector de pantalla; «Tendencia» con «12 meses» (mi segunda captura falló por el selector) y por eso I2 queda por confirmar; la ficha con datos reales y con contratos o equipos cargados (mis mocks los dejan vacíos y la actividad responde en error); Soporte y Vista general solo, no Servicios, Documentos, Datos, Tributario ni Cumplimiento; la ficha a 1280 con servicios activos (sin la nota de «Suspender» la fila de acciones podría caber en una línea y cambiar la medida de CA-17); la medida de CA-17 con el subtítulo es una emulación por DOM, no el cambio aplicado; la lista de la fila F en `OperationalSidePeek` mientras no migre a §3.16. Riesgo: E3 toca también la ficha de expediente, que no vi renderizada, y el hover de `ListRow` y la `Panel` dependen de que fe-platform repita el cálculo de contraste al construirlos.

**Desvío de proceso.** El contrato v2.35 se editó con Python por Bash. Las subsecciones de esta ola también se agregaron al informe con un `heredoc` por Bash. En los dos casos el cambio no pasó por `Edit`, así que los hooks no lo vieron: guard-paths, Prettier ni las auditorías documentales. El orquestador revisó el diff del contrato y no hubo pérdida. Desde aquí, todo cambio en `docs/` se hace con `Edit`.

### Aplicación de v2.35 y limpiezas (`fe-platform`)

**API v2.35 en `@iwana/ui`.** Cada pieza tiene spec, fila en `core-components` y export.

| Entrada | Cambio                                                                                                                                                                                                                                       |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1      | La × de `Dialog` y `OperationalSidePeek` se llama «Cerrar {título}» (por `aria-labelledby`); `closeLabel?` la reemplaza                                                                                                                      |
| E2      | Ya estaba (`touched-fields.ts`)                                                                                                                                                                                                              |
| E3      | `EntityHeader`: subtítulo en la fila del nombre, `actions` con `flex-wrap` y miga `pointer-coarse:min-h-11`                                                                                                                                  |
| E4      | `Button bare`. `Badge dataColor` (valida `#RRGGBB`, texto negro o blanco con ≥ 4,585:1, cae a `neutral`). `Panel`. `ContractStatusBadge` y `ServiceSummaryRow`. `LifecycleTimeline`, que también compone `ActivityEventRow` y `ActivityFeed` |
| E5      | `ListRow`                                                                                                                                                                                                                                    |
| E6      | `StackedBar` con `series` (`chart-1`, `chart-3`, `chart-4`) y `legend`                                                                                                                                                                       |
| E7      | `ListToolbar` `search.maxLength`                                                                                                                                                                                                             |
| E8      | `Timeline` «Ver más {label}»                                                                                                                                                                                                                 |
| E9      | No se construye (ola 6)                                                                                                                                                                                                                      |
| E10     | Sin cambio de código                                                                                                                                                                                                                         |
| E11     | El motor ya los contaba; se agregaron tests                                                                                                                                                                                                  |

El mapa de estados de contrato vive en `@iwana/ui`, no en `@iwana/shared`. E4d admite los dos lugares, y `shared` está fuera de alcance.

**Adopción en el portal:**

- **`Panel`:** reemplaza a `ExpedientePanel` (27 usos) y `DashboardPanel` (13); los dos helpers se borraron. `RemoteCard` y `TitledSection` ahora componen `Panel`.
- **`ListRow`:** `TicketListItem`, `SubscriberMobileCard`, `SubscriberUpcomingVisitsStrip` y `SubscriberVisitsSection`.
- **`Button bare` o `link`:** `TicketAttachmentList`, más los enlaces de las listas de suscriptores y expedientes. Esos enlaces dejan de importar `interactiveFocusClassName`.
- **`Badge dataColor`:** `SubscriberTagChips`.
- **`StackedBar series`:** `DashboardAreaCards` y el tablero de Mesa de ayuda.
  - En el tablero, las prioridades se mapean así: Crítica y Urgente a `chart-1`, Alta y Normal a `chart-3`, Baja a `chart-4`.
  - Las prioridades vecinas comparten color y se distinguen por la leyenda. Esta asignación la decidió `fe-platform`.
- **`ContractStatusBadge` y `ServiceSummaryRow`:** en contratos, solo en la capa visual.
- **Búsqueda de suscriptores:** `maxLength` 500 visible; el `slice` al enviar se mantiene como frontera.
- **Fila T:** el medidor del expediente pasa a `meta`.
- **Fila J:** sin cambio.
- **Fila L:** sin cambio; queda para B4b.

**Limpiezas.** Las 12 de R14 están aplicadas, salvo las de `DashboardClient.tsx`, que quedan para B4b. También se aplicaron R1, R2, R5 y R13 de la tabla.

**P1 móvil y R2.**

- `flex-wrap` de E3 deja «Más acciones» dentro del viewport. La aserción es de clases en jsdom; no se midió a 390 px.
- R2 vuelve a ser una aserción real.
- Se actualizaron 9 specs Jest con selectores «Cerrar» o «Ver más».

**Conteos por tramo.**

| Tramo         | U3     | U5 classname-imported | U6    | Otros                           |
| ------------- | ------ | --------------------- | ----- | ------------------------------- |
| Mesa de ayuda | 12 → 7 | —                     | —     | —                               |
| Expedientes   | 12 → 1 | 1 → 0                 | 7 → 6 | —                               |
| Suscriptores  | 9 → 4  | 4 → 3                 | —     | U1 button 2 → 0, `U4:hex` 6 → 1 |
| Inicio        | —      | —                     | 2 → 1 | —                               |

En todo el portal, U3 pasa de 381 a 360. Bajan 6 entradas de la línea base y ninguna sube. `DashboardClient` se conserva en 8, ajeno.

**Gates.**

- Typecheck de ui y portal en verde.
- Lint: 0 errores. El portal tiene 42 warnings preexistentes de `react-hooks`.
- Jest de ui: 75 suites y 924 tests.
- Jest completo del portal: 505 de 506 suites; 6177 tests pasados, 1 fallido y 1 skipped. El fallido es el ajeno de `DashboardClient`. El skipped es el preexistente de B0, porque el de R2 ya revivió.

**E2E con «Cerrar» exacto, para `sr-qa`.** Los selectores cambian a «Cerrar {título}»:

- `portal-assurance:817`
- `portal-assurance-adjuntos:616` y `:718`
- `portal-mod05-pestana-soporte:531` y `:597`
- `portal-operations-bandeja-ot:570`, `:706` y `:723`
- `portal-network-interfaces-a11y:579`
- `portal-inventory-scm:4130`, `:5047`, `:5058` y `:5311`
- `portal-settings-access-ui:504`
- `web-centro-control-portada:510` y `:669`
- `web/admin-bootstrap:467`

**Sin hacer:**

- **R3 de la tabla:** `AssuranceTicketsTable` (6 U3) no pasa a `DataList` bajo md porque duplica el DOM. Pide decisión del orquestador.
- **Filas U, D, E y S:** siguen abiertas, fuera de v2.35.
- **T2 del veredicto B7:** `buildAttentionRows` lanza `TypeError` cuando no hay `byWorkQueue`.
- **F3:** el plazo se corta en la fila densa.

**No verificado:** navegador (oscuro, 390 px, puntero grueso), `h-full` de `Panel` en las rejillas, el layout de la bitácora con `SectionAccordion` y las E2E. El AA se calculó, no se midió.

### E2E tras v2.35 (`sr-qa`)

Las corridas fueron con `--workers=1 --retries=0` y sin snapshots regenerados.

| App    | Specs                                                                                                                                                                                                                      | Pasados | Fallidos   |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------- |
| Portal | 18: las 13 de B0, `crm-expedientes-contacto` y `-gestion-comercial-operativa`, y las de selectores (`operations-bandeja-ot`, `network-interfaces-a11y`, `settings-access-ui`, `settings-organization-ui`, `inventory-scm`) | 215     | 1 (CA-17)  |
| Web    | `admin-bootstrap` y `web-centro-control-portada`                                                                                                                                                                           | 41      | 1 (`:513`) |

**Selectores E1.** Se ajustaron 3 E2E, con el motivo «v2.35 E1»:

- `portal-operations-bandeja-ot:570`
- `portal-operations-bandeja-ot:706`
- `portal-network-interfaces-a11y:579`

Los otros 15 de la lista no se tocaron, por uno de tres motivos:

- La capa es `PortalSidePeek`, que tiene su propia × «Cerrar» en `portal-ui.tsx:1705` y queda fuera de E1. Pasa a la ola 6 junto con el retiro de `portal-ui`.
- Usan un `ModalLayer` propio.
- Apuntan a un botón de pie.

En Chromium se comprobó que `aria-label` + `aria-labelledby` dan «Cerrar {título}».

**R3 (condición del orquestador).** La prueba nueva está en `portal-assurance.spec.ts:878`. A 390 px confirma que siguen `table`, `row`, `columnheader` y `cell`, por roles y por el árbol de accesibilidad de Chromium, y pasa. No se probó en Safari.

**CA-17 sigue en rojo, ahora por otra causa.** E3 recuperó 24 px en la cabecera, pero las filas de casos crecieron de 75 a 83 px. La fila 5 queda entre y=841 y y=924, cuando el alto visible es 900. Se devuelve a `fe-platform` para revisar la altura de la fila (probablemente por `ListRow` en `TicketListItem`).

**Regresión nueva en la consola web.** En `web-centro-control-portada.spec.ts:513`, al cerrar «cuenta creada» el foco no vuelve a «Crear cuenta» y queda en `main`. Hipótesis: `PlatformUserCreateDialog` anida un `ConfirmDialog`. La capa exterior devuelve el foco (`layer-stack.ts:185`) mientras el contador de inercia de `ShellLayout` sigue en 1, y `focus()` sobre un nodo inerte no hace efecto. Sería una regresión del arreglo de capas inertes de esta ola. Se devuelve a `fe-platform`.

**Arquitectura.** ui: 2 suites, 97 tests. En el portal, el único rojo es el ajeno de `DashboardClient`. Ningún PNG cambió.

**No verificado:**

- la hipótesis del foco;
- R3 en Safari;
- `portal-billing-flow` y las `*-live` (sin API real).

### Retornos finales antes de B8 (`fe-platform`) y nueva corrida (`sr-qa`)

1. **Foco con diálogos anidados.** La hipótesis se confirmó. El arreglo está en `layer-stack.ts`: si el `focus()` cae en un nodo inerte mientras quedan capas abiertas, queda como `pendingFocus` y la última capa lo reintenta cuando el contador vuelve a 0. Se agregó el caso «capas anidadas que se cierran juntas» en `ShellLayout.capas-inert.spec.tsx`, que falla sin el arreglo.
2. **CA-17.** El `gap-1` de `ListRow` sumaba 4 px entre las hijas de `TicketListItem`, con un total de +8 px. Ahora `TicketListItem` agrupa las líneas en una sola hija y vuelve a 75 px. No hizo falta variante ni estilo local.
3. **T2.** Si falta `byWorkQueue`, `buildAttentionRows` devuelve `[]` y el tablero muestra «Todo al día». Tiene su spec.
4. **F3.** El plazo completo ya se podía leer: está en la descripción accesible de la fila (`aria-describedby`), en el popover y en el detalle («Vence el»). Se agregó una aserción en `TicketListItem.spec`.
5. **Series de prioridad.** `ds-owner` eligió la opción (b): se conservan las 5 prioridades, con el `gap-0.5` de `StackedBar` y la leyenda con el valor. Se corrigió el comentario en `assurance-labels.ts`. El spec comprueba 5 segmentos con su `data-series` y 5 filas de leyenda.

**Gates.** Typecheck y lint de ui, portal y web en verde, solo con advertencias preexistentes. En ui, 75 suites y 925 tests. En el portal, `src/architecture` y `assurance` dan 685 de 686; el único rojo es el ajeno de `DashboardClient`. En web, 5 tests de `platform-users`.

**E2E (`--workers=1 --retries=0`).** Todas pasan sin cambiar expectativas: 41 de 41 en web y 68 de 68 en el portal.

| Spec                           | Resultado                                                                          |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| `web-centro-control-portada`   | 41/41 (la `:513` pasa)                                                             |
| `portal-mod05-pestana-soporte` | 8/8 (**CA-17 pasa**: la fila 5 queda en y=809-884, con 16 px de holgura sobre 900) |
| `portal-assurance`             | 3/3                                                                                |
| `portal-assurance-adjuntos`    | 4/4                                                                                |
| `portal-assurance-asignacion`  | 6/6                                                                                |
| `portal-dashboard-empresa`     | 47/47                                                                              |

**No verificado:** R3 en Safari. Tampoco se volvieron a correr en esta ronda Inventario, Operaciones ni Ajustes, que pasaron en la anterior.

### B8 — Gates (`gate-verifier`), primera corrida

Corrida en serie, sin caché (`--force --concurrency=1 -- --maxWorkers=2`), sobre `HEAD` `486460c1` con los cambios de la ola y de otras sesiones.

| Paquete         | Lint (err/adv) | Typecheck | Suites  | Tests (pasados / fallidos / total) | Skipped | Referencia           | Delta                                |
| --------------- | -------------- | --------- | ------- | ---------------------------------- | ------- | -------------------- | ------------------------------------ |
| `@iwana/ui`     | 0 / 0          | ok        | 75/75   | 925 / 0 / 925                      | 0       | B0: 66, 813, 0       | +9 suites, +112 tests                |
| `@iwana/portal` | 0 / 42         | ok        | 504/506 | 6179 / 2 / 6182                    | 1       | B0: 501/502, 6146, 1 | +4 suites, +36 tests; fallidos 1 → 2 |
| `@iwana/web`    | 0 / 7          | ok        | 48/48   | 470 / 0 / 470                      | 0       | Ola 2: 48, 449, 0    | +21 tests                            |

Las advertencias de lint ya existían antes de la ola. Ningún paquete bajó en suites ni en tests, y los skipped no subieron. La arquitectura de `packages/ui` pasa (2 suites, 97 tests). En la del portal solo queda en rojo el caso ajeno de `DashboardClient`.

**Rojo nuevo.** `SubscriberSupportTab.proximas-visitas.spec.tsx:601` cuenta `row.children === 3`. El arreglo de CA-17 agrupó las tres líneas de `TicketListItem` en una sola hija, así que el conteo falla aunque la intención del test sigue cumpliéndose. Vuelve a `sr-qa` para ajustar la aserción con su motivo y pasar luego por `test-change-reviewer`.

**Gate documental.**

- **`prettier --check`:** falló en los 5 documentos de la ola. Con `--write` quedaron limpios. Como `docs/` no está en lint-staged, el contrato nunca se había formateado. El diff de formato es grande: 5662 líneas en el contrato, 1389 en el informe y 155 en el plan. Cómo commitearlo lo decide el orquestador o el dueño.
- **`doc-audits.mjs`:** salió con código 0. Por separado, `audit-doc-locations` no tuvo hallazgos y `audit-adr-citations` dio 0 bloqueantes y 165 avisos.

**No verificado:** cobertura, OpenAPI, migraciones, PII, boundaries y `pnpm audit` (fuera del encargo).

**Corrección del rojo (`sr-qa`).** En `proximas-visitas.spec:601`, la aserción `row.children` pasa de 3 a 1 y `firstElementChild.children` es 3. Si aparece una cuarta línea, el test sigue fallando. Motivo escrito: CA-17. Con eso, el portal completo sin caché da 505/506 suites y 6180/6182 tests, con 1 fallido (el ajeno) y 1 skipped.

### B6b — Specs cambiadas después de B6 (`test-change-reviewer`)

No hay regresiones en las specs. Todos los ajustes posteriores a B6 son **exigidos** (v2.35, CA-17, R1-R6) o **neutros**. No se agregó ningún `skip`, `xit` ni `todo`. El único skipped del portal es `InventoryClient.spec.tsx:3073`, el mismo de B0 y presente en `HEAD`.

Hallazgos:

- **R-A, riesgo medio (pérdida de datos).** `useTouchedFields` solo escuchaba `input`/`change` nativos. `Select`, `DatePicker` y `Switch` emiten `onChange` sintético. En `ContractDetailDrawer`, cambiar solo «Método de pago» y pulsar el velo descartaba la edición. Frente a `HEAD` era una regresión.
- **R-B, riesgo bajo.** Se borró la aserción `maxlength=500` en `SubscribersListClient.spec`.
- **2.5.3.** En `ActivityFeed`, mientras carga, el nombre «Cargando más eventos…» no contenía el texto visible «Cargando…».

### Retornos de B6b (`fe-platform`)

- **R-A.** Ahora `touched-fields.ts` expone el contexto interno `TouchedFieldsContext` / `useMarkTouched()`. `Dialog` y `OperationalSidePeek` lo proveen. `Select`, `DatePicker`, `Switch`, `SegmentedControl` y `MultiSelect` marcan «tocado» al cambiar de valor. Fuera de una capa es un no-op.
  - **Por qué un contexto y no un evento:** React solo extrae `onChange` de `input`, `select` y `textarea`, y el contexto también cruza portales.
  - **Sin cambio de API pública.**
  - **Controles que ya marcaban por evento nativo:** `Checkbox`, `CheckboxGroup`, `RadioCardGroup`, `CodeField` y `OtpInput`.
  - **Specs nuevas:** 10 en `DialogLayers.spec` (5 controles reales × `Dialog`/`OperationalSidePeek`) y una en `crm-contract-dialogs.portal` («Método de pago» con el `Select` real). Todas fallan sin el arreglo y pasan con él.
- **R-B.** Se restauró `maxlength=500` en el `it.each` del buscador.
- **2.5.3.** Mientras carga, el texto visible es igual al nombre: «Cargando más eventos…» en `ActivityFeed`, y su equivalente en las dos «Ver más» de `SerializedAssetDetailDrawer`.
- **Gates.**
  - Typecheck y lint de ui, portal y web: 0 errores.
  - ui: 75/75 suites, 935 tests.
  - Portal, carpetas tocadas + `src/architecture`: 103/104 suites, 1657/1658 tests. El rojo es el ajeno.

**No verificado:** navegador, E2E, las specs de `apps/web` (solo typecheck y lint) y el ancho del texto de carga más largo en los botones `sm`.

### B8 — Gates (`gate-verifier`), segunda corrida

En verde según la regla de B0: no bajan tests ni suben skipped.

| Paquete         | Lint                         | Typecheck | Suites  | Tests                      | Skipped | B0 (suites / tests / skipped) |
| --------------- | ---------------------------- | --------- | ------- | -------------------------- | ------- | ----------------------------- |
| `@iwana/ui`     | 0 err / 0 adv                | ok        | 75/75   | 935/935                    | 0       | 66 / 813 / 0                  |
| `@iwana/portal` | 0 err / 42 adv preexistentes | ok        | 505/506 | 6183 (6181 pasan, 1 falla) | 1       | 501/502 / 6146 / 1            |
| `@iwana/web`    | 0 err / 7 adv                | ok        | 48/48   | 470                        | 0       | 48 / 449 / 0 (ola 2)          |

- **Único rojo del portal:** `ui-reuse.arch.spec.ts`, «U5:portal-ui-import `DashboardClient.tsx`: 9 supera la línea base de 8». Es ajeno y preexistente desde B0.
- **Skipped del portal:** `InventoryClient.spec.tsx:3073`, el mismo de B0.
- **Prettier `--check`** de los 5 documentos: plan, contrato y los 2 prompts pasan; este informe marca 10 líneas. El formato queda pendiente de la decisión del orquestador sobre el commit.
- **`doc-audits.mjs`:** código 0; `audit-doc-locations` limpio; `audit-adr-citations` con 0 bloqueantes y 165 avisos.
- **Árbol:** las pruebas no dejaron cambios.

### Series de prioridad: mapa de 5 con riel (decisiones del dueño del 2026-12-12)

- **Decisiones:** «Mapa de 5 con guarda» y «Prop aditiva». La aclaración está en el contrato v2.35, §3.36 «Abiertos por prioridad» y §3.33.
- **`@iwana/ui` (`fe-platform`):** `StackedBar` admite `spacer?: boolean`. Un tramo en 0 con esa prop se pinta como riel de 4 px (`w-1`, `bg-line-control`, `aria-hidden`), no suma y no entra en el nombre accesible. Sin la prop, el comportamiento sigue igual. Lleva 4 specs y una nota en `core-components`.
- **Portal:** se aplicó la opción (a) que aprobó el orquestador: todo tramo en 0 es riel, y así la leyenda muestra siempre las 5 prioridades. Si todo está en 0, se muestra el estado vacío, sin riel. Lleva 3 specs.
- **Foco con capas anidadas:** se agregó el caso de cierre en secuencia en `ShellLayout.capas-inert.spec.tsx`. El cierre conjunto `Dialog` → `ConfirmDialog` con el disparador en el `main` ya estaba cubierto.
- **Navegador (`sr-qa`, datos simulados con `page.route`, `--workers=1`):** 16 de 16 casos.
  - Con Alta = 7 y 4 rieles: a 390 px, el tramo mide 292 px y la franja 316; a 1280 px, 558 y 582. Sin desborde.
  - Contraste del riel: en claro, 3,45:1 contra la tarjeta y 3,06:1 contra el fondo de la franja; en oscuro, 4,61:1 y 4,16:1.
  - Nombre accesible: «Casos abiertos por prioridad: Alta 7».
  - Capturas: `b8-tablero-prioridad-*` y 12 recortes en la carpeta de evidencias de B7.
- **`test-change-reviewer`:** sin regresiones. El ajuste de `proximas-visitas:601-603` lo exige el `span.block` de `TicketListItem` (CA-17). Las specs nuevas de `AssuranceDashboard`, `StackedBar` y `capas-inert` están justificadas. Queda un hueco de severidad baja: `crm-contract-dialogs.portal.spec` borró la prueba de que `ContractDetailDrawer` difunde el estado modal al chrome. Ahora lo cubre solo `ShellLayout.capas-inert` en el DS, porque el drawer pasó a `OperationalSidePeek`.

### B8 — Gates (`gate-verifier`), corrida final sin caché

| Paquete         | Lint                         | Typecheck | Suites  | Tests                      | Skipped |
| --------------- | ---------------------------- | --------- | ------- | -------------------------- | ------- |
| `@iwana/ui`     | 0 err                        | ok        | 75/75   | 940                        | 0       |
| `@iwana/portal` | 0 err / 42 adv preexistentes | ok        | 505/506 | 6186 (6184 pasan, 1 falla) | 1       |
| `@iwana/web`    | 0 err / 7 adv                | ok        | 48/48   | 470                        | 0       |

- **Resultado:** el único rojo es el ajeno de `DashboardClient` (U5, 9 frente a 8), y el único skipped, `InventoryClient.spec.tsx:3073`.
- **Prettier `--check`:** pasa en los 5 documentos (se aplicó `--write` al informe).
- **`doc-audits.mjs`:** código 0, con 0 bloqueantes y 165 avisos.
- **Árbol:** las pruebas no dejaron cambios.

### Cierre de la ola 3

- **Conteos B0 → B8 final:** ui 66/813/0 → 75/940/0; portal 501/502 suites, 6146 tests, 1 skipped → 505/506, 6186, 1; web 48/449/0 → 48/470/0. El gate `ui-reuse` del portal solo bajó; el único rojo es el ajeno de `DashboardClient`.
- **E2E (últimas corridas):** las 13 specs de B0 y las adicionales en verde; `web-centro-control-portada` 41/41, `portal-mod05-pestana-soporte` 8/8, `portal-dashboard-empresa` 47/47. De las 56 restantes se corrieron 29: 212 pasan, 9 skipped por falta de variables `E2E_*`, `billing-flow` en rojo por entorno sin API.
- **Deuda:**
  - alta: Inicio, B4b, condicionado a que la otra sesión commitee `DashboardClient.*` y suba la base U5 a 9;
  - media: `KeyFactsPanel` de la ficha del suscriptor (prod-ux); el evento `PORTAL_MODAL_DRAWER_STATE_EVENT` sigue vivo hasta la ola 5 (5 drawers de Red e Inventario);
  - baja: R3 de `AssuranceTicketsTable`; «Ver más» de `Timeline`; adopción de `PageHeader` (E9), movida a la ola 6.
  - baja, ola 6, dueño ds-owner: `StackedBar` no da ancho mínimo a un tramo con valor (solo `(value/total)*100%`). Queda por debajo de 4 px si pesa menos del 0,57 % del total a 700 px, o del 1,3 % a 300 px. Es un cálculo, no una medición. En el tablero no se pierde información, porque la leyenda muestra las 5 prioridades con su valor. Opciones para decidir:
    - (a) `min-w-1` por defecto, que no es aditivo;
    - (b) una prop opcional;
    - (c) dejarlo como está.
- **Archivos ajenos saltados:** `DashboardClient.tsx` y su spec, `shared/portal-ui.tsx` y los DTO y la spec del CRM en `apps/api`.
  - baja: la prueba del portal de que `ContractDetailDrawer` deja inerte el chrome se borró; hoy la cubre solo `ShellLayout.capas-inert` en el DS.
- **Commits (decisión del dueño, «Dos commits»):**
  1. Solo formato: la versión de HEAD del informe, el plan y el contrato pasada por Prettier, sin cambios de contenido.
  2. La ola 3, la v2.35 y el registro G6.5 de `486460c1`.
  3. Las capturas de evidencia.

  Sin push.

**Omitido:** B4b (Inicio con `ActivityFeed` en `DashboardClient`). **No verificado:**

- 27 de las 56 specs E2E restantes, las 9 skipped por entorno y `billing-flow` contra una API real;
- la franja de prioridad con datos reales: solo se probó con datos simulados;
- la cobertura ≥80 %.

**Riesgo:** el riel del tema claro queda en 3,06:1 contra el fondo de la franja, sin margen sobre 3:1. Es decorativo y `aria-hidden`.

## Ola 4 — Portal: Programación, Operaciones y Red

Encargo: `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA4-v1.0.md`.

### Línea base (B0)

`gate-verifier`, 2026-12-12, 22:26-22:50, `HEAD` `c5df1ca4`. `git status --short` idéntico antes y después (9 entradas). Cambios ajenos sin commitear, no tocados: `DashboardClient.tsx` y su spec, `shared/portal-ui.tsx`, `attributions.service.spec.ts` y los 2 DTO de `crm/expedientes` en `apps/api`.

**Tests** (en serie, `pnpm exec turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`, `Cached: 0` en los tres):

| Paquete         | Suites            | Tests (pasados / fallidos / total) | Skipped | Duración |
| --------------- | ----------------- | ---------------------------------- | ------- | -------- |
| `@iwana/ui`     | 75/75             | 940 / 0 / 940                      | 0       | 8,0 s    |
| `@iwana/portal` | 505/506 (1 falla) | 6184 / 1 / 6186                    | 1       | 337,0 s  |
| `@iwana/web`    | 48/48             | 470 / 0 / 470                      | 0       | 25,7 s   |

Rojo preexistente (1): `ui-reuse.arch.spec.ts`, U5 de `DashboardClient.tsx` 9 frente a 8, el ajeno conocido.

**E2E** (`pnpm exec playwright test --config e2e/playwright.portal.config.ts <specs> --workers=1 --retries=0 --reporter=list`, 1,6 min). El `rg -l` literal del encargo devuelve 68 de 73 specs; se acotó a las que visitan `dashboard/{scheduling,operations,network}`, sin las `*-live`.

| Tramo                   | Spec                                    | Pasados | Fallidos | Skipped |
| ----------------------- | --------------------------------------- | ------- | -------- | ------- |
| Programación            | `portal-wfm-scheduling`                 | 18      | 0        | 0       |
| Operaciones             | `portal-operations-bandeja-ot`          | 15      | 0        | 0       |
| Operaciones             | `portal-operations-consola-ot-b0`       | 2       | 0        | 0       |
| Operaciones             | `portal-operations-consola-ot-ola1`     | 2       | 0        | 0       |
| Operaciones             | `portal-operations-consola-ot-r2`       | 5       | 0        | 0       |
| Operaciones             | `portal-operations-consola-ot-r3`       | 4       | 0        | 0       |
| Operaciones             | `portal-operations-origen-ot-e4`        | 3       | 0        | 0       |
| Operaciones             | `portal-field-flow-ticket-ot-inventory` | 3       | 1        | 0       |
| Red                     | `portal-network-interfaces-a11y`        | 14      | 0        | 0       |
| Transversal (paginador) | `portal-pager-a11y`                     | 9       | 0        | 0       |
| **Total**               | 10 specs                                | **75**  | **1**    | **0**   |

Rojo preexistente de E2E (1): `portal-field-flow-ticket-ot-inventory.spec.ts:1105`. `getByRole('button', { name: 'Cerrar OT' })` resuelve a 2 botones: la × de la capa, cuyo nombre es «Cerrar OT-…» desde la v2.35 («Cerrar {título}»), y el botón «Cerrar OT». Falla en `HEAD` sin cambios de esta ola; no estaba en la lista de la ola 3. **Escape de la ola 3** (su B5 no lo detectó): no es un selector viejo sino un defecto de a11y con riesgo de datos, porque un lector de pantalla oye «Cerrar OT-…» (cierra el panel) junto a «Cerrar OT» (finaliza la orden, irreversible). Decisión del orquestador: se corrige en B2 sin cambiar el contrato, con la prop `closeLabel?` de v2.35 («Cerrar detalle de OT-…», texto por `system-vocabulary-review`), revisando toda capa de la ola cuyo título empiece por un verbo de acción; la E2E puede usar `exact: true` pero debe probar que los dos nombres difieren. Revisa B6. Excluidas por `*-live`: `portal-network-provisioning-live`, `portal-mod05-cierre-venta-live` y `portal-mod05-cierre-venta-f2-live`.

**Gate de reutilización** (suma por prefijo de `ui-reuse.baseline.json`; U3 medido con `scanTree` del motor `packages/ui/src/architecture/ui-reuse.engine.ts`):

| Tramo        | Archivos | U1                                                       | U2    | U3 (medido) | U4 `gray` | U4 `palette-state` | U4 otros                                            | U5 `declared` | U5 `imported` | U5 `portal-ui-import` |
| ------------ | -------- | -------------------------------------------------------- | ----- | ----------- | --------- | ------------------ | --------------------------------------------------- | ------------- | ------------- | --------------------- |
| Programación | 30       | 38 (button 19, checkbox 3, input 1, table 7, textarea 8) | 2     | 18          | 544       | 121                | h-arbitrary 12, rounded-arbitrary 2, dark-bg-gray 1 | 7             | 21            | 55                    |
| Operaciones  | 31       | 9 (button 5, table 2, textarea 2)                        | 0     | 31          | 309       | 48                 | h-arbitrary 2                                       | 3             | 20            | 47                    |
| Red          | 12       | 22 (checkbox 2, select 13, table 5, textarea 2)          | 2     | 54          | 230       | 14                 | 0                                                   | 0             | 26            | 31                    |
| **Total**    | **73**   | **69**                                                   | **4** | **103**     | **1083**  | **183**            | 17                                                  | **10**        | **67**        | **133**               |

Cifras del encargo confirmadas. U3 103 es el tope.

- **No verificado:** lint, typecheck, cobertura, `pnpm ui:baseline --report`, las 3 specs `*-live` y si el rojo de E2E ya fallaba al cerrar la ola 3.

### B1 — Programación (`fe-platform`)

28 archivos de `components/scheduling/` migrados y `SchedulingSummaryStrip.tsx` borrado (lo reemplaza `ModuleDashboard`). `portal-typecheck` en verde; 32 suites y 360 tests de scheduling en verde con `--maxWorkers=2`; arch del portal solo con el rojo ajeno. La base bajó a mano solo en scheduling, porque `pnpm ui:baseline` se niega por el rojo ajeno de `DashboardClient`; comprobado contra `HEAD`: ninguna entrada sube ni se agrega.

| Regla del tramo                | B0      | B1         |
| ------------------------------ | ------- | ---------- |
| U1 (button/table/resto)        | 38      | 10 (7/3/0) |
| U2                             | 2       | 0          |
| U3 medido                      | 18      | 0          |
| U4 `palette-state`             | 121     | 0          |
| U4 otros                       | 15      | 0          |
| U4 `gray` (no es meta)         | 544     | 397        |
| U5 declared/imported/portal-ui | 7/21/55 | 0/0/0      |

**Specs cambiadas (7), con motivo:** `SchedulingClient` (+ `.inventory`, `.pending-counts`): el conmutador de vistas es `SegmentedControl`, un `radiogroup`; el tablero pasa a `ModuleDashboard` y «Riesgos que requieren atención» a «Requiere atención». `PendingVisitRequestsView`: `role="tab"` sobre enlaces era ARIA incorrecto (U2), pasa a `nav` con `aria-current`. `ScheduleList`: `grid` → `table`. `ExhaustedAttemptsDecisionDialog` y `UnrealizedVisitsView`: dejan de mockear `portal-ui`. Ningún CA-\* tocado. La E2E `portal-wfm-scheduling` (~1828-1834) debe pasar a `radiogroup`/`radio` en B5.

**Filas para la tabla consolidada [BLOQUEO-DS] (B7):** grilla mensual, jornada diaria, `EventBlock` y borrador de `ScheduleCalendar` (6 botones y 2 tablas nativos); `CalendarToolbar`; celda y tabla de la matriz semanal (`WeeklyTechnicianMatrix`, 1 botón y 1 tabla); `TimePicker` (paliativo `Input type="time"`); `Panel` sin `eyebrow` (se quitaron 6) y sin altura mínima o relleno; `SegmentedControl` de valor compuesto (duración en `RescheduleEventDialog`); navegación por rutas en `PendingVisitRequestInbox` (`nav` + `Button asChild`); filtros de `UnrealizedVisitsView` sin `ListToolbar` con selects.

**Decisiones para el dueño (vía B7):** el tablero pliega 6 métricas en 4 («Próximos 7 días» y «En ruta» van a la descripción de «Activas hoy»); la vista mensual pierde el tinte por densidad (pasa a `ProgressMeter`); el nombre del conmutador queda «Vista de agenda» (la E2E) frente a «Vista de la agenda» (contrato).

**Comprobaciones de la ola 3:** por lectura de código y Jest, sin navegador. Sin capas nuevas; `PopoverContent` perdió un `role="dialog"` duplicado; los nombres de cierre siguen siendo «Cerrar panel» y los de `Dialog`.

- **Deuda:** alta, piezas del calendario fuera del DS; media, `PendingVisitRailCard` sigue con `Card role="button"` y un botón anidado (preexistente); baja, orden de imports en `SchedulingOverview.tsx`.
- **No verificado:** navegador, 390 px, oscuro y contraste de los tintes de los bloques; `system-vocabulary-review` de «Visitas sin realizar por revisar», «Requiere atención» y «Resumen del módulo…»; lint completo.

**Condición del orquestador hasta que decida el dueño:** ningún dato desaparece de la pantalla. Para las 2 métricas plegadas y el tinte por densidad, la tabla de B7 dice dónde siguen visibles; si no lo están, se restauran con la API existente (valor secundario de `MetricCard`, línea en `ChartCard`) y el dueño decide con capturas antes y después. Antes de B7 se revisa si `Table*` y `Button bare` de v2.35 cubren los 10 U1 del calendario. Va en los retornos de B1.

### B2 — Operaciones (`fe-platform`)

31 archivos del tramo migrados; nuevos `OperationsLoadMore.tsx` y `OperationsTableFooter.tsx`. Tablas a `Table*` (órdenes con `DataList` móvil), `Panel`, `FilterChip`, `Alert`/`EmptyState`/`SkeletonBlock`, `SegmentedControl` en `TaskForm`, `RadioCardGroup` en `CloseSection`, `Button bare` en `RequirementChecklist`; `TaskDetailDrawer` pasa de `Dialog` a `OperationalSidePeek wide` (§3.28). Typecheck verde; 56 suites y 924 tests de operations verdes; arch solo con el rojo ajeno. Base bajada a mano; comprobado contra `HEAD`: nada sube ni se agrega.

| Regla del tramo                | B0      | B2                                          |
| ------------------------------ | ------- | ------------------------------------------- |
| U1                             | 9       | 0                                           |
| U3 medido (tope)               | 31      | 31                                          |
| U4 `palette-state`             | 48      | 0                                           |
| U4 `h-arbitrary`               | 2       | 1 (`h-[70vh]` del iframe de `ContractStep`) |
| U4 `gray` (no es meta)         | 309     | 280                                         |
| U5 declared/imported/portal-ui | 3/20/47 | 0/3/0 (`portalModuleTabs*`)                 |

**Corrección del escape de la ola 3:** la × de la capa de la OT usa `closeLabel` «Cerrar detalle de OT-…» («Cerrar detalle de la orden» sin orden o sin acceso); la de la tarea, «Cerrar detalle de la tarea». El botón que finaliza sigue siendo «Cerrar OT». La E2E `portal-field-flow-ticket-ot-inventory` usa `exact: true` y prueba que la × (`/^Cerrar detalle de OT-/`) y «Cerrar OT» son un botón cada uno: 4/4. Barrido por verbo de acción: «Revertir consumo» y «Liberar servicio técnico» son diálogos sin ×; los side peeks de Programación y Red tienen títulos de datos. Quedan por revisar `NetworkCatalogDrawerFrame` (B3) y «Cerrar el caso» de `UnrealizedVisitsView`. Textos pendientes de `system-vocabulary-review`.

**Specs y E2E cambiadas, con motivo:** `ExecutionOrdersTable` (tabla y `DataList` conviven en jsdom: consultas `within`; fila activa `aria-selected`; skeleton en filas `aria-hidden`), `ExecutionOrdersInbox.inventory` (mismo duplicado), `ExecutionOrdersClient` y `TasksInboxClient` (nombre de la ×; el foco de retorno va al `h2` del `Panel` porque `#…-results` ya no existe), `TaskDetailDrawer` (nombre de la ×; sigue midiendo 44 px), `TaskForm` (`radio`), `TasksTable` (`aria-busy` en `Table*`). E2E `portal-operations-bandeja-ot`: nombres de la ×, foco al heading, `getByRole('heading')` por el `caption` sr-only y `p:visible` del `TablePager`; 15/15. Tanda de Operaciones de B0: 38/38 tras el ajuste. Ningún CA-\* tocado.

**Filas [BLOQUEO-DS]:** `TabsNav` (§3.8) para `OperationsModuleTabs` (queda con `portalModuleTabs*`); pie «Cargar más» (`OperationsLoadMore`, extraer al DS si se repite); `DataList` móvil de tareas (deuda propia, no la pide el contrato).

**Para confirmar (B7):** se quitaron los eyebrows «Seguimiento» y «Despacho operativo»; la tarea pasa de diálogo a side peek.

**Comprobaciones de la ola 3:** foco de retorno e inercia cubiertos por `OperationalSidePeek` (`useLayerStack`, `useShellContentInert`) y sus specs; guarda del velo con `Textarea` y `SegmentedControl` por `useMarkTouched`, sin prueba con `Select`, `DatePicker` ni `Switch`; 2.5.3 cumplido en la × y las filas. 44 px: la E2E R2 de firma lo mide y pasa.

- **Deuda:** media, `U4:gray` 280; baja, lista móvil de tareas y el `h-[70vh]`.
- **No verificado:** 390 px y oscuro en navegador, contraste AA de los tonos nuevos.

**Corrección del orquestador:** `TabsNav` no es `[BLOQUEO-DS]`: §3.8 ya lo define («secciones por ruta: `nav` + enlaces con `aria-current="page"`, sin `role=tablist`»); falta construirlo. Va a los retornos, antes de B5, junto con el barrido de verbos restante y `system-vocabulary-review` de los textos nuevos de B1 y B2.

### B3 — Red (`fe-platform`)

12 archivos (9 componentes y 3 `page.tsx`). `NetworkCatalogDrawerFrame` es ahora un `OperationalSidePeek` y **Red ya no emite `PORTAL_MODAL_DRAWER_STATE_EVENT`** (comprobado con `grep`); lo siguen emitiendo `SupplierFormDrawer`, `InventorySideDrawerShell`, `StockItemDetailDrawer`, `InventoryCreateProductDialog` y `portal-ui.tsx` (ola 5 y 6). `tsc --noEmit` del portal limpio (el hook `guard-bash` bloqueó `pnpm --filter … typecheck` desde la sesión del agente); Jest de `components/network` 7 suites y 61 tests, y una corrida ampliada con `app/dashboard/network`, `crm` y `operations` 145 suites y 1911 tests, en verde; arch solo con el rojo ajeno; E2E `portal-network-interfaces-a11y` 14/14. Base: 48 entradas de Red retiradas; comprobado contra `HEAD`: nada sube ni se agrega.

| Regla del tramo       | B0                                              | B3                                                      |
| --------------------- | ----------------------------------------------- | ------------------------------------------------------- |
| U1                    | 22 (select 13, table 5, checkbox 2, textarea 2) | 0                                                       |
| U2                    | 2                                               | 0                                                       |
| U3 medido             | 54                                              | 1 (`min-h-11` de «Añadir interfaz», la E2E exige 44 px) |
| U4 `palette-state`    | 14                                              | 0                                                       |
| U4 `gray`             | 230                                             | 0                                                       |
| U5 imported/portal-ui | 26/31                                           | 0/0                                                     |

**Specs y E2E cambiadas, con motivo:** los 4 drawers con selects pasan de `fireEvent.change` sobre el nativo a combobox → clic → opción (el `Select` del DS es un botón con `<select hidden>`); `AssistedIpv4NetworkDrawer` busca el `role=alert` del resumen por texto, porque cada campo del DS anuncia su error; `NetworkRouterCatalogClient` espera la fila con `findByRole` por el esqueleto; `NetworkProvisioningComponents` retira el caso «usa la receta compartida para las pestañas» (las clases `portalModuleTab*` ya no existen) y lo reemplaza por uno de tablist, tres pestañas y `aria-selected`. E2E: el `getByRole('alert')` del formulario de interfaz filtra por «Selecciona una clase de interfaz.»; el `id` `router-interface-create-name` se fija para conservar el `aria-describedby` esperado. Prueba nueva en `NetworkRouterDrawer.spec`: el velo cierra el panel sin cambios y deja de cerrarlo tras cambiar un `Select` del DS. Ningún CA-\* tocado.

**Capas:** los títulos con verbo («Editar…», «Registrar…», «Regularizar OT-…», «Configurar lista PCQ…») no chocan por prefijo con ningún botón interno («Guardar…», «Cancelar»); queda la × por defecto. El detalle del router se titula con su nombre. El `ConfirmDialog` de ajustes devuelve el foco al `Switch`.

**Filas [BLOQUEO-DS]:** `NetworkAddressCell` con «Copiar» (§3.29; hoy `font-mono` sin copiar); `OccupancyBar` de dos tramos (hoy `ProgressMeter compact` + texto); `eyebrow` en `Panel` (3 quitados); `Input mono` para IP/CIDR; `Button` de 44 px fijos en escritorio (el U3 restante). Las pestañas de aprovisionamiento usan `Tabs variant="underline"` con estado en la URL: candidatas a `TabsNav` en los retornos.

**Para el dueño (B7):** §3.29 pide `Dialog` md para routers, página para «Nueva red IPv4», `ConfirmDialog` con motivo para regularizar y detalle de router de solo lectura con edición apilada; B3 no cambió los flujos, los formularios siguen en panel lateral.

**Comprobaciones de la ola 3:** foco de retorno cubierto por `NetworkRouterDetailSidePeek.spec`; guarda del velo con `Select` del DS probada (caso nuevo); 2.5.3 por los nombres de las specs. Inercia: el agente afirma que bajo capas del DS solo queda `inert` la columna de contenido y no el menú lateral; el informe de la ola 3 (B4, R10) dice que `SidebarNav` ya se vuelve inerte con `useModalLayerCount`. Se contrasta en B5 con una E2E de navegador.

- **Deuda:** media, los flujos de §3.29 y las filas [BLOQUEO-DS]; baja, `<header>` de página a mano (`PageHeader`, ola 6).
- **No verificado:** inercia con `ShellLayout` real, navegador, `portal-network-provisioning-live`.

**Respuesta del orquestador sobre la inercia:** resuelta en código, `SidebarNav.tsx:939-963` (`otherModalLayer`) y `ShellLayout.capas-inert.spec.tsx`. El riesgo es una capa que no se registre en `layer-stack`; B5 lo prueba con E2E a 1280 px (capa de Red, de la OT y de B1, `aside` con `inert`); si falla, el arreglo va en la capa. Los flujos de §3.29 son decisión del dueño en B7 y no cambian en esta ola sin aprobación.

### Retornos antes de B5 (`fe-platform`)

- **`TabsNav` (§3.8)** en `packages/ui/src/components/Tabs.tsx`: `TabsNav` (`nav` con `aria-label` obligatorio, sin `tablist`) y `TabsNavLink` (`active` → `aria-current="page"`, `asChild` para `Link`); el aviso de desborde pasa a un hook interno compartido con `Tabs`. Spec `TabsNav.spec.tsx` (4 casos) y fila en `core-components`. Adoptado en `OperationsModuleTabs` (U5 imported de Operaciones 3 → 0) y `PendingVisitRequestInbox` («Actualizar» sale del `nav`). Aprovisionamiento de Red no se migra: son paneles con `?queue=`, no rutas.
- **Datos plegados de B1:**

  | Dato                                | Estado                                                                                             |
  | ----------------------------------- | -------------------------------------------------------------------------------------------------- |
  | «En ruta», «Próximos 7 días»        | Visibles en la descripción de «Activas hoy»                                                        |
  | «Programadas hoy»                   | Había desaparecido; restaurado en la descripción de «Activas hoy»                                  |
  | «Alta prioridad abierta»            | Había desaparecido; restaurado como «Alta prioridad: N» en «Pendientes por agendar»                |
  | Tinte por densidad del mes          | Solo era color; el dato sigue en texto («Carga ligera… Alta densidad»), `Badge` con conteo y barra |
  | Color por tramo de la barra del mes | Pasa a un degradado único; la etiqueta cubre los mismos tramos (6, 12, 20)                         |

- **U1 del calendario:** 2 de 10 migrados («Confirmar agenda» y «Quitar borrador» a `Button` `icon-sm`, objetivo de 24 a 32 px). Quedan 8 abiertos: `Table*` y `Button bare` exigirían `className` de color, padding o forma (sube U3): grilla mensual y jornada diaria (`table-fixed`, `colgroup`, `th` pegajoso en dos ejes), matriz semanal (`fixedHead` fija `max-h-80`), celdas de franja (destino de arrastre), bloque de evento, 2 asas de redimensionar (sin teclado, a11y preexistente) y celda de la matriz. Propuesta para B7: `DragHandle` y celda de calendario.
- **Barrido de verbos:** sin cambios; «Cerrar el caso» vive en diálogos sin ×, y ningún side peek de los tramos tiene botón interno con prefijo de su ×.
- **Vocabulario:** pasan «Visitas sin realizar por revisar», «Requiere atención», «Crítica», los tres «Cerrar detalle de…», «Programadas hoy» y «Alta prioridad: N»; «No hay alertas activas en la ventana actual.» → «No hay alertas activas por ahora.»; «Listas: N» se sugiere «Listas para agendar» (B7). «Resumen del módulo…» no existe en el código.
- **Gate:** Programación U1 10 → 8, `gray` 397 → 395; Operaciones U5 imported 3 → 0. Nada sube.
- **Specs y E2E con motivo:** `PendingVisitRequestsView` («Actualizar» fuera del `nav`); `portal-wfm-scheduling` (`radiogroup`/`radio`, «Requiere atención», enlace de «Activas hoy», `gridcell` → `cell`), las que B1 dejó para B5. Ningún CA-\*.
- **Verificación:** `tsc --noEmit` de ui y portal limpio; Jest ui Tabs/TabsNav 32 y arch 97; portal scheduling 32 suites/359, network 8/70; arch del portal solo con el rojo ajeno; E2E `portal-wfm-scheduling` 18/18 y `portal-operations-bandeja-ot` 15/15.
- **Para B7:** `DragHandle` y celda de calendario; `OperationsLoadMore` y `DataList` móvil de tareas; reserva del ancho del semibold en `Tabs`/`TabsNav` (P3); las pestañas de Programación y Operaciones pasan de píldora a subrayado (§3.8).
- **No verificado:** navegador, 390 px, oscuro, contraste de los botones nuevos sobre el bloque de color, lint, suites completas.

### B5 — Gate y E2E (`sr-qa`)

**Gate** (motor `scanTree`; el «antes» de U3 y U6 sobre `git archive HEAD` coincide con B0). La base solo bajó: 173 entradas retiradas, ninguna sube ni se agrega, nada fuera de los tramos; la base de los tramos coincide con lo medido. Archivos con base: 73 → 38 (22/16/0).

| Regla                 | Programación | Operaciones | Red     | Total      |
| --------------------- | ------------ | ----------- | ------- | ---------- |
| U1                    | 38 → 8       | 9 → 0       | 22 → 0  | 69 → 8     |
| U2                    | 2 → 0        | 0           | 2 → 0   | 4 → 0      |
| U3 medido             | 18 → 0       | 31 → 31     | 54 → 1  | 103 → 32   |
| U4 `gray`             | 544 → 395    | 309 → 280   | 230 → 0 | 1083 → 675 |
| U4 `palette-state`    | 121 → 0      | 48 → 0      | 14 → 0  | 183 → 0    |
| U4 otros              | 15 → 0       | 2 → 1       | 0       | 17 → 1     |
| U5 declared           | 7 → 0        | 3 → 0       | 0       | 10 → 0     |
| U5 imported           | 21 → 0       | 20 → 0      | 26 → 0  | 67 → 0     |
| U5 `portal-ui-import` | 55 → 0       | 47 → 0      | 31 → 0  | 133 → 0    |
| U6 (solo medida)      | 5 → 5        | 1 → 1       | 0       | 6 → 6      |

U3 de Operaciones queda en 31 porque `OperationsLandingRedirect.tsx:73` (`Card className="p-6 md:p-8"`) pasa de 0 a 1 y compensa la baja de `TaskDetailDrawer`: va a retornos. Arch del portal: 1 rojo (el ajeno de `DashboardClient`) y 4 verdes; arch de `packages/ui` 2 suites, 97 tests.

**E2E de B0** (`--workers=1 --retries=0`, 1,6 min): **80 pasan, 0 fallan, 0 skipped**, frente a 75 + 1 rojo en B0. Ningún test borrado; el rojo de `field-flow:1105` queda resuelto por B2.

**E2E de inercia a 1280 px** (helper nuevo `e2e/tests/helpers/shell-inert.ts`: `inert` en `aside#sidebar` y en el padre de `main#main`, libre → inerte → libre y foco al disparador): pasan las 5 capas, detalle del router, «Registrar router» (`NetworkCatalogDrawerFrame`), detalle de la OT, `ScheduleEventDrawer` y despacho de la solicitud. Todas se registran en `layer-stack`; la duda de B3 queda resuelta.

**Specs adicionales:** 20 de las 43 no-live fuera de B0, en 4 tandas (criterio: las 14 con `tablist` o rol `tab` por el cambio de `Tabs.tsx`, 5 por enlaces o textos de las áreas y `portal-settings-access-ui` por capturas): 220 pasan, 9 skipped (`busqueda-global`, variables `E2E_*`, como en la ola 3), 0 fallan tras un ajuste. `portal-dashboard-empresa:1266` pedía `button «Día»` con `aria-pressed`: expectativa obsoleta por el `SegmentedControl` de B1 (`radiogroup`, §3.19); pasa a `radio` con `toBeChecked`, CA-V2-05 igual; 47/47.

**PNG:** ninguno regenerado; los tramos no tienen `toHaveScreenshot` y las dos specs de Ajustes con capturas pasan sin cambios.

- **No verificado:** 17 `*-live` y `portal-billing-flow`; 23 specs no-live fuera de los criterios; inercia a 390 px y en oscuro; lint, typecheck y Jest completos (B8).

### B6 — Revisión de pruebas (`test-change-reviewer`)

25 specs modificadas, solo lectura. Los conteos de casos son iguales en 22 y solo suben en 4; sin `skip`, `only` ni `fixme` nuevos; el único caso reemplazado es el de `NetworkProvisioningComponents`. Veredictos: justificadas por regla explícita (§3.8, §3.9, §3.19, §3.2, §3.16, v2.35 E1) o reexpresiones equivalentes, incluido el foco de retorno al `h2` del `Panel` (UX §8.2.2 pide «encabezado de la región de resultados») y la E2E de `field-flow`, que prueba dos botones con nombres distintos. Ningún CA-\* con nombre perdió su observable salvo el proxy de CA-2.

| #   | Sev.  | Hallazgo                                                                                                                                                                |
| --- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | Media | `ExecutionOrdersTable.spec.tsx:351`: el proxy de CA-2 (≥6 filas a 1440×900) pierde `md:py-2` y `nowrap`; la tabla pasa a densidad `comfy` (filas de 56 px) sin medición |
| H2  | Media | `SchedulingDashboard` sin spec: nada prueba que «Programadas hoy», «Alta prioridad», «En ruta» y «Próximos 7 días» sigan visibles (condición del orquestador)           |
| H3  | Media | `ExecutionOrderMomentContainer.tsx:166`: «Cerrar detalle de la orden» sin prueba; ninguna spec de Jest renderiza la × y «Cerrar OT» juntos                              |
| H4  | Baja  | `UnrealizedVisitsView` y `ExhaustedAttemptsDecisionDialog` siguen mockeando `Dialog`, `Button` y `Select` del DS                                                        |
| H5  | Baja  | CA-6 y rótulos de tarjeta de `ExecutionOrdersTable.spec` dependen de la medición a 390 px                                                                               |
| H6  | Baja  | `NetworkProvisioningComponents` no ejercita flechas, Inicio ni Fin (las cubre `Tabs.spec`)                                                                              |
| H7  | Baja  | `ScheduleList.tsx:100` «Listado de tareas del rango» frente a «Visitas de <rango>» del contrato §3.19                                                                   |
| H8  | Baja  | Comentarios viejos en `portal-operations-bandeja-ot.spec.ts:572,709` («Cerrar {orden}»)                                                                                 |

**Barrido de las cuatro comprobaciones:**

- **Foco de retorno:** cubierto en Red y Operaciones, con capas anidadas en la OT. Sin prueba en los diálogos anidados de Programación (`MoveEventToPendingDialog`, `ScheduleVisitRequestConfirmDialog`, `RescheduleEventDialog`).
- **Inercia:** cubierta por las 5 E2E de B5. Sin capas propias en las carpetas.
- **Guarda del velo:** los controles del DS marcan por `useMarkTouched` (`DialogLayers.spec.tsx:704-740`). Hay controles preexistentes que cambian valor sin marcar el campo, de modo que el velo podría descartar ese único cambio:
  - botones de duración rápida o personalizada (4 archivos de Programación);
  - franjas con `aria-pressed`;
  - «Sumar 1» y «Restar 1» del material;
  - el lienzo de firma de la OT.
- **2.5.3:** sin colisiones de la ×. Dos incumplimientos preexistentes:
  - `SchedulingClient.tsx:1379`: el nombre es «Crear solicitud manual» y el texto visible, «Nueva solicitud».
  - `SchedulingAlertRail.tsx:65`: el nombre es «Abrir alerta {título}» y el texto visible, «Abrir detalle».

- **No verificado:** no se corrió ninguna suite; nada en navegador; `TabsNav.spec` y `Tabs.tsx` quedaron fuera de esta revisión.

**Decisión del orquestador:** los controles que no marcan «tocado» no son deuda: son pérdida de datos (AGENTS.md, «Nunca recortar»). Se clasifican y se corrigen en los retornos.

### Retornos de B6 (`fe-platform`)

- **H1:** hay una E2E nueva, «CA-2 (spec 2026-11-19 §5)», en `portal-operations-bandeja-ot`. Mide **6 filas enteras a 1440×900 con densidad `comfy`**: cumple el mínimo sin margen. La spec fija `data-density="comfy"` como proxy, porque la medición solo vale con esa densidad.
- **H2:** spec nueva `SchedulingDashboard.spec.tsx` con 3 casos:
  - «Programadas hoy», «Alta prioridad», «En ruta», «Próximos 7 días» y las 4 métricas se ven con su valor;
  - sin resumen no se inventan conteos.
- **H3:** 3 casos en `ExecutionOrderMomentContainer.spec.tsx`:
  - la × `/^Cerrar detalle de OTE-…/` y «Cerrar OT» son dos botones distintos;
  - sin orden, la × es «Cerrar detalle de la orden»;
  - con `forbidden`, también «Cerrar detalle de la orden».
- **U3:** `OperationsLandingRedirect` usa `CardContent` en vez de `p-6 md:p-8`.
- **2.5.3:** «Nueva solicitud manual» y «Abrir detalle de la alerta {título}». Specs y E2E ajustadas con ese motivo.
- **H8:** comentarios actualizados.

**Controles que no marcan «tocado».** `useMarkTouched` no se exporta, así que el arreglo usa `apps/portal/src/lib/mark-layer-touched.ts` (`// atajo:`). Ese helper despacha un `input` con burbuja que la capa captura con `onInputCapture`, sin cambiar la API pública. Spec de apoyo: `test-utils/layer-veil.ts`.

| Control                                                | Capa                                              | Clase | Arreglo y spec                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------- |
| Duración, `RescheduleEventDialog`                      | `Dialog` heredado sin `size`                      | (2)   | No aplica, pero ver el riesgo de abajo                                                             |
| Duración, `ScheduleEventForm`                          | Sin capa (solo se monta en su spec)               | (2)   | No aplica                                                                                          |
| Duración, `TaskAgendaStep`                             | `Dialog` heredado de `CreateTaskSchedulingDialog` | (2)   | No aplica, pero ver el riesgo de abajo                                                             |
| Duración, `VisitRequestRecommendationPanel`            | `OperationalSidePeek`                             | (1)   | Marca los 4 botones; specs de duración rápida y personalizada, con control sin tocar que sí cierra |
| Hora sugerida, `VisitRequestRecommendationPanel`       | `OperationalSidePeek`                             | (1)   | Marca; spec «tras elegir una hora sugerida»                                                        |
| «Sumar 1» / «Restar 1», `ExecutionOrderMaterialAction` | Side peek de la OT                                | (1)   | Marca ambos; spec de «Sumar 1» («Restar 1» exige cantidad previa ya tocada)                        |
| Lienzo de firma, `ExecutionOrderSignatureCapture`      | Side peek de la OT                                | (1)   | Marca en `pointerdown`; spec «tras trazar, el velo no cierra»                                      |

Los 5 casos (1) fallan sin el arreglo y pasan con él.

**Riesgo preexistente de pérdida de datos, para B7 y el dueño.** En `Dialog`, el velo solo respeta «tocado» si el diálogo es estructurado (lleva `size`, `Dialog.tsx:322`). Hay 6 diálogos heredados sin `size`, cuyo velo cierra siempre, aunque haya texto escrito: `RescheduleEventDialog`, `CreateTaskSchedulingDialog`, `MoveEventToPendingDialog`, `ScheduleVisitRequestConfirmDialog`, `UnrealizedVisitsView` y `ExhaustedAttemptsDecisionDialog`. No es una regresión de la migración. Migrarlos a `size` cambia la cabecera y el pie.

- **Verificación:**
  - `tsc` del portal limpio.
  - Jest de scheduling y operations: 86 suites y 1281 tests verdes, tras corregir una aserción propia.
  - Arch solo con el rojo ajeno.
  - E2E `portal-operations-bandeja-ot` 17/17 y `portal-wfm-scheduling` 20/20.
  - Son 17 tests nuevos.
- **No verificado:**
  - el velo con un clic real en navegador;
  - el margen de las 6 filas;
  - «Restar 1» sin spec propia;
  - las clases (2), deducidas por lectura de `Dialog.tsx`.

**Corrección del orquestador:** los 6 diálogos heredados no necesitan decisión del dueño. Son trabajo pendiente de B1: §3.16 ya aprueba la receta y su req. 5 exige la guarda del velo. Se migran antes de B7.

### Remate de B1: diálogos heredados a `Dialog size` (`fe-platform`)

| Diálogo                                    | `size` | `closeLabel`                                                                       |
| ------------------------------------------ | ------ | ---------------------------------------------------------------------------------- |
| `MoveEventToPendingDialog`                 | `sm`   | «Cerrar movimiento a pendientes»                                                   |
| `RescheduleEventDialog`                    | `lg`   | «Cerrar reagendamiento del evento»                                                 |
| `CreateTaskSchedulingDialog`               | `lg`   | «Cerrar asistente de tarea»                                                        |
| `ScheduleVisitRequestConfirmDialog`        | `lg`   | «Cerrar revisión del agendamiento»                                                 |
| Revisión de causa (`UnrealizedVisitsView`) | `md`   | «Cerrar revisión de la visita» (títulos «Cerrar el caso», «Reprogramar visita», …) |
| `ExhaustedAttemptsDecisionDialog`          | `md`   | Sin `closeLabel`: el título no colisiona                                           |

- **Comportamiento.** Cabecera, cuerpo y pie del DS. Todos pasan `busy` al enviar, así que Escape, el velo y la × no cierran durante el envío. Los botones de duración y el cambio rápida/personalizada marcan la capa con `markLayerTouched`. `CreateTaskSchedulingDialog` también marca cuando el formulario queda sucio, porque sus pickers eligen sin evento DOM.
- **Specs.** Hay dos nuevas, `MoveEventToPendingDialog` (7 casos) y `ScheduleVisitRequestConfirmDialog` (6). Otras cuatro se ampliaron con velo con campo tocado, velo sin cambios, colisión por prefijo y foco de retorno. Se quitaron los mocks de `Dialog*` y el del DS completo en `ExhaustedAttempts`: ese mock no tenía `DialogBody`/`DialogFooter`, y al quitarlo volvieron a pasar sus 3 casos sin cambiar expectativas.
- **Verificación.**
  - `tsc` limpio.
  - Jest de scheduling: 34 suites y 388 tests en verde.
  - Arch: solo el rojo ajeno.
  - E2E `portal-wfm-scheduling`: 20/20. Es la única spec que abre estos diálogos.
  - Base: `U4:gray` de `CreateTaskSchedulingDialog` bajó de 4 a 3.
- **Hallazgos para B7.** `RescheduleEventDialog` no tiene importadores fuera de su spec: parece huérfano, ¿se elimina? `CreateTaskSchedulingDialog` tiene 9 campos en el paso 1, por encima de los ~6 de §3.16: candidato a página, a decidir por prod-ux o ds-owner.
- **No verificado.** Navegador, hoja inferior bajo 640 px, contraste, la inercia en spec propia y el foco con el `ScheduleEventDrawer` real (solo se probó con un arnés).

### B7 — Veredicto visual (`ds-owner`)

**Método.** Build de producción del portal con los mocks de las tres E2E, en Chromium y en serie. Capturas en claro y oscuro a 1280 y 390 px, con puntero grueso en la orden en campo. El «antes» sale de `git archive HEAD` compilado con webpack. Son 80 PNG, guardados en `docs/informes/evidencias/transversal-lenguaje-visual-ola4-b7/` (commit aparte).

**Resultado.** 0 P0, 3 P1, 10 P2 y 8 P3. No hay `[BLOQUEO]` de contraste: ningún valor del contrato rompe AA.

| Pantalla                                     | P0  | P1  | P2  | P3  | Puntaje |
| -------------------------------------------- | --- | --- | --- | --- | ------- |
| Programación (tablero, agenda, diálogos)     | 0   | 2   | 5   | 4   | 63      |
| Operaciones (bandeja, tarea, orden en campo) | 0   | 0   | 3   | 3   | 88      |
| Red (catálogo de routers y panel)            | 0   | 1   | 2   | 1   | 79      |

| #      | Sev. | Hallazgo                                                                                                                                                                                                                          | Propuesta                                                                            |
| ------ | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| A1     | P1   | La vista mensual se desarma: la celda crece a ~370 px, las minimétricas se cortan y «Abrir día» se repite en cada celda. Ya fallaba en `HEAD`; la migración no lo corrigió.                                                       | Acotar la celda a §3.19 sin tocar el DS; la pieza `CalendarGrid` queda para la ola 6 |
| A2     | P1   | **Regresión de B1.** A 390 px, el `SegmentedControl` Día/Lista/Semana/Mes se apila en columna; en `HEAD` eran 4 píldoras en fila.                                                                                                 | Ocultarlo bajo `md` y mostrar la lista agrupada por día (§3.19)                      |
| A3     | P1   | Catálogo de routers. A 390 px, «Ver router» queda fuera de pantalla y solo aparece con scroll horizontal. A 1280 px se corta «Detalle y acciones».                                                                                | `DataList` móvil (§3.15) y `stickyEnd` (§3.12)                                       |
| A4     | P2   | `EventBlock` «Programada» se ve como una píldora sólida, sin barra ni icono. El estado se distingue solo por el color.                                                                                                            | Pieza en la ola 6                                                                    |
| A5     | P2   | Iconos `text-iwana-primary` en oscuro a 1,21:1 (12 usos en `MoveEventToPendingDialog`, `PendingVisitRailCard` y `ScheduleEventDrawer`); igual en `HEAD`.                                                                          | `text-iwana-neutral-700 dark:text-iwana-neutral-400`, con par de §2.8                |
| A6     | P2   | Los filtros de la bandeja de OT no usan `ListToolbar`: alturas distintas, selects truncados y fechas nativas.                                                                                                                     | `ListToolbar` + `DatePicker`                                                         |
| A7     | P2   | A 390 px, los filtros de «Visitas pendientes» ocupan unos 400 px.                                                                                                                                                                 | «Filtros» plegable                                                                   |
| A8     | P2   | La cabecera del `OperationalSidePeek` sigue heredada (× de texto).                                                                                                                                                                | Ola 6                                                                                |
| A9-A14 | P3   | Tarjetas anidadas con `border-gray-200` en «Confirmar»; vacíos en el tablero; vocabulario («Score», «Timeline», `tarea(s)`); «Ir al cierre» en `secondary`; nombre de `ScheduleList` (H7); enlace de 20 px en el panel de router. | fe-platform y prod-ux                                                                |

**Cumple:**

- Orden en campo a 390 px: los 12 controles de su pantalla, y los 15 con el lienzo, miden 44 px o más.
- H1 medido: filas de 61 px y 6 filas enteras a 1440×900, con 0 px de margen.
- Tablero con datos plegados visibles.
- Tarea en side peek.
- `TabsNav` con subrayado.
- Diálogos migrados con hoja inferior y asa a 390 px.

**Tabla consolidada [BLOQUEO-DS]:**

| #   | Fila                                       | Propuesta                                                         | Ola |
| --- | ------------------------------------------ | ----------------------------------------------------------------- | --- |
| 1   | Grilla mensual, jornada diaria, `TimeGrid` | `CalendarGrid` con `role="grid"` y celda acotada                  | 6   |
| 2   | `EventBlock` y `DragHandle`                | Pieza con barra, tinte, icono y 9 estados                         | 6   |
| 3   | Celda de calendario y de matriz            | La resuelve la fila 1; `fixedHead` con `max-h` por prop (aditivo) | 6   |
| 4   | `TimePicker`                               | Según §3.19, un solo `listbox` cada 15 min                        | 6   |
| 5   | `CalendarToolbar`                          | Composición de primitives existentes                              | 6   |
| 6   | `Panel` sin `eyebrow` ni altura mínima     | Se queda (decisión B2-1)                                          | —   |
| 7   | `SegmentedControl` de valor compuesto      | Se queda: `ToggleGroup` o `RadioCardGroup` con valor simple       | 5   |
| 8   | `OperationsLoadMore`                       | Receta; se extrae si aparece un segundo uso                       | 5   |
| 9   | `DataList` móvil de tareas                 | Receta §3.15                                                      | 5   |
| 10  | `NetworkAddressCell` con «Copiar»          | Primitive nuevo (§3.29)                                           | 5   |
| 11  | `OccupancyBar`                             | Ya lo resuelve `StackedBar series` (v2.35 E6)                     | 5   |
| 12  | `Input mono`                               | Prop aditiva `mono?`                                              | 5   |
| 13  | `Button` de 44 px fijos                    | Se queda (`min-h-11` local por la E2E)                            | —   |
| 14  | Reserva del semibold en `Tabs`/`TabsNav`   | Aditivo, carril rápido                                            | 5   |

**Decisiones del dueño, con la recomendación de ds-owner:**

- **B1:**
  - Tablero de 6 a 4 métricas: aceptar.
  - Mes sin tinte: aceptar.
  - Contrato: «Vista de agenda».
  - «Listas para agendar».
  - Código: «Visitas de <rango>».
  - Eliminar `RescheduleEventDialog` si es huérfano.
  - `CreateTaskSchedulingDialog` como página (lo decide prod-ux; no se cambia en esta ola).
- **B2:**
  - Retirar los eyebrows: aceptar.
  - Tarea en side peek: aceptar.
  - Pestañas con subrayado: aceptar.
- **B3:** los cuatro flujos de §3.29 se difieren a la ola 5 con prod-ux; solo A3 se hace ya.
- **v2.36:** exportar `useMarkTouched`: aprobar.
- **H1:** mantener `comfy`; con `compact` caben 8 filas o más.

**Borrador v2.36 (sin aplicar):**

1. `useMarkTouched` exportado y documentado en §3.16 req. 5.
2. `Input mono?` (§3.2).
3. Reserva del ancho del semibold en `Tabs`/`TabsNav` (§3.8).
4. Nombre del conmutador «Vista de agenda» (§3.19, no aditivo).
5. `SegmentedControl` bajo `md` según la resolución de A2.

- **No verificado:**
  - datos reales;
  - vistas Semana y Lista, «Visitas sin realizar», `tasks/new` y «Nueva red IPv4»;
  - pestañas de Aprovisionamiento;
  - puntero grueso fuera de la orden en campo;
  - lector de pantalla;
  - contraste fuera de A5;
  - el «antes» de la agenda diaria sale sin eventos (difiere el día del mock).

**Aprobación del orquestador** para cuatro arreglos antes de B8, cada uno con su condición:

- **A2:** ocultar el conmutador solo si existe la lista por día; si no, `SegmentedControl` desplazable.
- **A3:** la copia oculta usa `display:none` y se comprueba con R3 por árbol de accesibilidad.
- **A5:** usar el par existente de §2.8, también fuera de la ola si nadie más tiene cambios en esos archivos.
- **A1:** no se cambia el DS.

### Retornos de B7 (`fe-platform`)

- **A2.** §3.19 dice para celular: «Lista agrupada por día. Sin selector de vistas ni arrastre». Esa lista no existe en el código, así que ocultar el conmutador dejaría Día, Semana y Mes inalcanzables. Por eso el `SegmentedControl` va en un contenedor `max-w-full overflow-x-auto`, con `className="max-sm:flex-row"`, que sustituye el `max-sm:flex-col` del primitive (§3.9: «Bajo `sm` se apila») mediante `twMerge`. Una E2E nueva comprueba que a 390 px los 4 radios caben en una fila. **Para el dueño (v2.36):** esto contradice §3.9 en esta pantalla. Se resuelve construyendo la lista agrupada de §3.19.
- **A3.** `NetworkRouterCatalogClient` tiene ahora `DataList` bajo `md`, con las mismas acciones. La tabla lleva `max-md:hidden` y `DataList` lleva `md:hidden` (`display:none`). Se quitó `wide`, porque es para matrices de cifras (§3.12). `stickyEnd` no existe. Hay una E2E nueva, R3 por CDP: a 390 px expone 1 lista, 0 tablas y 1 «Ver router» visible, sin desplazamiento horizontal; a 1280 px, 1 tabla, 0 listas y «Detalle y acciones» dentro de la pantalla. La spec usa `within(table)` porque en jsdom conviven las dos copias. Ninguna expectativa de contenido cambió.
- **A5.** Los 12 usos pasan a `text-iwana-neutral-700 dark:text-iwana-neutral-400` (§2.8 «Atenuado»: 5,02 y 8,02/7,24). Están en `ScheduleEventDrawer` (6), `MoveEventToPendingDialog` (2), `PendingVisitRailCard` (2) y `ScheduleCalendar` (2). No hubo que saltar archivos ajenos. Fuera de los módulos quedan sin tocar: `StockTransferDialog:434`, `SubscribersLandingClient:19`, `DocumentSupportSection:334`, `BulkImportUsersModal:1096` y los iconos de `auth/mfa/{setup,verify}` (ola 5).
- **A1 queda como `[BLOQUEO-DS]` y no se fuerza.** La receta pide el chip de `EventBlock` y la celda de `CalendarGrid` (filas 1 y 2, ola 6). Además, `ScheduleCalendar.spec.tsx` exige «Responsables», «Ventana operativa» y «Abrir día», y cambiarlo sería ajustar expectativas sin una regla nueva. Nueva fila, fusionada con 1 y 2: «Celda del mes acotada a §3.19 (chips + «+n más»)», ola 6.
- **Verificación:**
  - `tsc` limpio.
  - Jest de scheduling y network: 41 suites y 451 tests, sin fallos.
  - Arch: solo el rojo ajeno.
  - E2E: `portal-network-interfaces-a11y` 16/16 y `portal-wfm-scheduling` 21/21.
  - La base no se tocó.
- **No verificado:** la altura real de la celda del mes, el dispositivo táctil, el oscuro con axe, Safari y los textos largos a 1280. `prettier --write` reformateó archivos que ya tenían cambios de la ola.

### E2E tras los retornos de B7 (`sr-qa`)

Las 10 specs de B0 dan **83 pasan, 0 fallan, 0 skipped**; en B5 eran 80. Los 3 casos nuevos son CA-2, A2 a 390 y A3 con R3. `portal-dashboard-empresa` pasa 47/47, y en total son 130/130.

Se agregaron 6 casos a `portal-wfm-scheduling`, que queda en 27 y pasa:

- A2 a 390 y a 1280 px.
- A5 en claro y oscuro, a 390 y 1280 px. Mide el color computado de cada icono decorativo contra el fondo efectivo y exige 3:1 o más en el detalle del evento y en «Mover a pendientes».

Con `#17163a` forzado, los casos de oscuro fallan con 1,207:1, el mismo valor que midió B7. No hay regresiones y no se regeneró ningún PNG.

- **No verificado:**
  - A5 en `PendingVisitRailCard` y en el estado vacío de `ScheduleCalendar`.
  - El cambio de tema desde el conmutador real.
  - El uso táctil del conmutador desplazable.

### B8 — Gates (`gate-verifier`)

Tests sin caché (`turbo … --force --concurrency=1 -- --maxWorkers=2`, `Cached: 0`):

| Paquete         | Lint                         | Typecheck | Suites B0 → B8    | Tests B0 → B8                     | Skipped |
| --------------- | ---------------------------- | --------- | ----------------- | --------------------------------- | ------- |
| `@iwana/ui`     | 0 err                        | ok        | 75/75 → 76/76     | 940 → 944                         | 0 → 0   |
| `@iwana/portal` | 0 err / 42 adv preexistentes | ok        | 505/506 → 508/509 | 6186 → 6229 (6227 pasan, 1 falla) | 1 → 1   |
| `@iwana/web`    | 0 err / 7 adv                | ok        | 48/48 → 48/48     | 470 → 470                         | 0 → 0   |

- **Resultado:** el único rojo es el ajeno de `DashboardClient` (U5 9 frente a 8). Suites y tests suben, skipped igual. Arch del portal: 4/5 (el mismo rojo); arch de ui 97/97.
- **Base `ui-reuse`:** 900 → 727 entradas, suma 5064 → 4181; ninguna sube ni aparece.
- **Auditoría documental:** `audit-doc-locations` sin hallazgos; `audit-adr-citations` 0 bloqueantes y 165 avisos (igual que la ola 3).
- **Prettier `--check`:** falla en el informe, el plan y los 2 prompts de la ola (tablas sin alinear; el hook `format-file` no cubre `docs/`), y en `core-components/SKILL.md` (una fila de `HEAD` y la de `Tabs.tsx`). Pendiente de formatear antes del commit.
- **Árbol:** las pruebas no dejaron cambios; 122 entradas, sin rutas fuera de la ola salvo las ajenas.
- **Gates:** boundaries, OpenAPI y migraciones no aplican; vulnerabilidades, cobertura y PII en logs sin medir.

### Decisiones del dueño y v2.36 (2026-12-13)

El dueño aprobó todo el paquete de B7 y el borrador v2.36. El contrato pasa a v2.36 ([contrato](../specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md), entrada de versión y §3.2, §3.8, §3.9, §3.16 req. 5 y §3.19). Los flujos de Red de §3.29 y la creación de tareas como página se difieren a la ola 5 con `prod-ux` (plan, «Bloques y dispatch de la ola 4»).

- **`fe-platform`:**
  - `useMarkTouched` exportado desde `@iwana/ui`; sustituye el atajo `mark-layer-touched.ts`, que se borra (firma, material, duración, hora y `CreateTaskSchedulingDialog`).
  - `Input mono?`, `SegmentedControl wrap="scroll"` y la reserva del semibold en `Tabs`/`TabsNav` (copia `aria-hidden`), cada uno con spec.
  - **A2:** la agenda usa `wrap="scroll"`; ya no queda `className` que sobrescriba §3.9.
  - Vocabulario: «Listas para agendar» y la tabla «Visitas de &lt;rango&gt;» («Vista de agenda» ya estaba).
  - `RescheduleEventDialog` eliminado: `rg` confirmó que solo lo importaba su spec.
  - Las demás decisiones (4 métricas, mes sin tinte, sin eyebrows, tarea en side peek, subrayado, `comfy`) ya estaban aplicadas.
  - Specs ajustadas por la copia de reserva (`textContent` → nombre accesible): `OperationsModuleTabs`, ficha del suscriptor (2), `ExpedientesLandingClient` y 18 líneas de 2 E2E de CRM (`getByRole('tab')`).
- **`sr-qa`:** 163/163 E2E, 0 skipped, en las 10 specs de B0, `portal-dashboard-empresa` y las 2 de CRM. A2 pasa a 390 y 1280 px con la prop. Ninguna E2E ubicaba pestañas por texto.
- **B8 repetido (`gate-verifier`):**

| Paquete         | Lint                         | Typecheck | Suites B0 → B8    | Tests B0 → B8                     | Skipped |
| --------------- | ---------------------------- | --------- | ----------------- | --------------------------------- | ------- |
| `@iwana/ui`     | 0 err                        | ok        | 75/75 → 77/77     | 940 → 957                         | 0 → 0   |
| `@iwana/portal` | 0 err / 42 adv preexistentes | ok        | 505/506 → 507/508 | 6186 → 6217 (6215 pasan, 1 falla) | 1 → 1   |
| `@iwana/web`    | 0 err / 7 adv                | ok        | 48/48 → 48/48     | 470 → 470                         | 0 → 0   |

- **Portal, 12 tests y 1 suite menos que el B8 anterior (`test-change-reviewer`):** los 12 son de `RescheduleEventDialog` (11 de su spec y 1 caso por archivo del arch de Programación). La conducta del velo con «tocado» sigue cubierta en `CreateTaskSchedulingDialog`, `VisitRequestRecommendationPanel` y `DialogLayers`; la regla de 15 minutos, en `ScheduleEventForm`. Hidratación, recálculo del fin y payload de reagendar solo vivían en el componente borrado. Veredicto: justificado por la decisión del dueño.
- **Resto:** el único rojo sigue siendo el ajeno de `DashboardClient`; arch de ui 97/97; base 726 entradas, suma 4170, nada sube; Prettier limpio tras formatear 2 specs de la ola y los documentos (solo espacios y el escape `CA-\*`); auditorías sin cambios; `sync:skills:check` ok; árbol sin cambios por la corrida.

### Cierre de la ola 4

- **Conteos B0 → B8:** ui 75/940/0 → 77/957/0; portal 505/506, 6186, 1 → 507/508, 6217, 1; web 48/470/0 → 48/470/0. E2E: 75 + 1 rojo → 163/163 (10 specs de B0, `portal-dashboard-empresa` y 2 de CRM), con los casos de anchos y contraste de `portal-wfm-scheduling`.
- **Gate de los tramos:** U1 69 → 8, U2 4 → 0, U3 103 → 32, `palette-state` 183 → 0, U5 210 → 0, `U4:gray` 1083 → 675. Red sin entradas en la base. Red ya no emite `PORTAL_MODAL_DRAWER_STATE_EVENT`.
- **Corregido en la ola:**
  - el escape de la ola 3 «Cerrar OT» (`closeLabel`);
  - 5 controles de capas que no marcaban «tocado» (firma, material, duración, hora);
  - 6 diálogos heredados cuyo velo descartaba texto;
  - 2 incumplimientos de 2.5.3;
  - iconos a 1,21:1 en oscuro;
  - el catálogo de routers a 390 px;
  - el conmutador de vistas a 390 px.
- **Nuevo en el DS:** `TabsNav` (§3.8) y v2.36 (`useMarkTouched`, `Input mono`, `SegmentedControl wrap`, reserva del semibold).
- **Deuda:**
  - alta: piezas del calendario, ola 6 (`CalendarGrid`, `EventBlock`, `DragHandle`, `TimePicker`, celda del mes acotada; A1 sigue en P1, ya presente en `HEAD`);
  - media: la lista agrupada por día de §3.19, que no existe (ola 6, ds-owner); mientras tanto, `wrap="scroll"`;
  - media: los flujos de §3.29 y la creación de tareas como página (ola 5, prod-ux);
  - media: filtros sin `ListToolbar` (A6, A7);
  - media: la bandeja de OT con 6 filas exactas a 1440×900;
  - baja: A8-A14 y las filas 7-14 de la tabla consolidada;
  - baja: iconos `text-iwana-primary` fuera de los módulos (ola 5).
- **Decisiones del dueño:** paquete de B7 y v2.36 aprobados el 2026-12-13 y aplicados.
- **Archivos ajenos saltados:** `DashboardClient.tsx` y su spec, `shared/portal-ui.tsx`, `attributions.service.spec.ts` y los 2 DTO de `crm/expedientes`.
- **Atajos (`// atajo:`):** ninguno; `mark-layer-touched.ts` se retiró con v2.36.

**Omitido:** A1 (celda del mes), por la ola 6. **No verificado:**

- cobertura ≥80 %, `pnpm audit` y PII en logs;
- las 17 `*-live`, `portal-billing-flow` y 23 specs no-live;
- lector de pantalla, Safari, dispositivo táctil real y datos reales;
- la inercia a 390 px y en oscuro;
- el ancho real de la reserva del semibold en navegador, el desplazamiento táctil de `wrap="scroll"` y que los 5 casos «tocado» fallen sin `useMarkTouched`;
- el foco de retorno en los diálogos anidados de Programación (hueco previo).

**Riesgo:** A1 y la bandeja de OT sin margen de filas; una E2E futura que busque una pestaña con `getByText` verá 2 nodos (usar `getByRole`).

### Corrección del rojo de CI y G6.5 de las olas 3 y 4 (2026-12-13)

- **Rojo:** el push de `740653fc` (olas 3 y 4) falló en el CI 49102140806, job «E2E operativo R4.1 (parte 2/2)», en 2 specs live:
  - `portal-mod05-equipos-suscriptor-live:498/511` (CA-8: disparador a 40 px e ítems del menú a 32 px, con 44 exigidos);
  - `portal-mod05-ficha-uisp-live:394` (CA-7: «Siguiente cobro» en y=925, con < 900 exigido).
- **Causa:** la ola 3 quitó `min-h-11`/`min-w-11` locales sin buscar si una spec los medía, y la ficha creció unos 25 px. B5 no corrió las specs live.
- **Arreglo `5d0ecdc6`**, con el contrato v2.37 (`Button size="icon-lg"` y `DropdownMenuContent size="lg"`, aprobado por el dueño el 2026-12-13):
  - `icon-lg` en 4 sitios;
  - `lg` en el menú de Equipos y en 3 menús de la ficha del suscriptor;
  - `Panel density="compact"` en `SubscriberIdentityCard`.
- **G6.5:** CI 49106036853 en verde (12/12 jobs, incluidas las partes 1 y 2 de R4.1) y E2E Web Admin Smoke 49106036850 en verde. G6.5 de las olas 3 y 4 queda cerrado.
- **No verificado:** las alturas en navegador fuera del menú de Equipos. Con datos reales solo consta que «Siguiente cobro» queda por debajo de 900; su posición exacta no se midió.

## Ola 5 — 5a: Inventario y Compras, Comercial y Facturación

Encargo: `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA5-v1.0.md`.

### Línea base (B0)

`gate-verifier`, 2026-12-13, 07:13-07:23, `HEAD` `5d0ecdc6`. `git status --short` idéntico antes y después (9 entradas). Cambios ajenos sin commitear, no tocados: `DashboardClient.tsx` y su spec, `shared/portal-ui.tsx`, `attributions.service.spec.ts` y los 2 DTO de `crm/expedientes` en `apps/api`. Propios de la ola, sin commitear: el plan y los 2 prompts de la ola 5.

**Tests** (en serie, `pnpm exec turbo run test --filter=<paquete> --force --concurrency=1 -- --maxWorkers=2`, `Cached: 0` en los tres):

| Paquete         | Suites            | Tests (pasados / fallidos / total) | Skipped | Duración |
| --------------- | ----------------- | ---------------------------------- | ------- | -------- |
| `@iwana/ui`     | 78/78             | 960 / 0 / 960                      | 0       | 8,5 s    |
| `@iwana/portal` | 507/508 (1 falla) | 6215 / 1 / 6217                    | 1       | 336,1 s  |
| `@iwana/web`    | 48/48             | 470 / 0 / 470                      | 0       | 30,3 s   |

Rojo preexistente (1): `ui-reuse.arch.spec.ts:35`, U5 de `DashboardClient.tsx` 9 frente a 8, el ajeno conocido. Skipped (1, ya existente): `it.skip` en `components/inventory/InventoryClient.spec.tsx:3073` (`act()` de React 19 en jsdom).

**E2E** (`pnpm exec playwright test --config e2e/playwright.portal.config.ts <specs> --workers=1 --retries=0 --reporter=list`, 2,9 min; el config levanta solo el portal, sin API en `:3000`). El `rg -l` literal devuelve 63 de 73 specs; se acotó a las 9 `portal-*` no-live que visitan `dashboard/{inventory,commercial,leads,billing}`, más `portal-session-recovery` (para B11) y `portal-pager-a11y`.

| Tramo                | Spec                                          | Pasados | Fallidos | No corrieron |
| -------------------- | --------------------------------------------- | ------- | -------- | ------------ |
| Inventario y Compras | `portal-inventory-scm`                        | 42      | 0        | 0            |
| Inventario y Compras | `portal-inventory-scm-federated`              | 8       | 0        | 0            |
| Inventario y Compras | `portal-inventory-purchasing-awards`          | 6       | 0        | 0            |
| Comercial            | `portal-commercial-catalog-products-services` | 3       | 0        | 0            |
| Comercial            | `portal-commercial-ui-evidence`               | 2       | 0        | 0            |
| Comercial            | `portal-commercial-alerts-gate`               | 1       | 0        | 0            |
| Comercial            | `portal-commercial-plans-pagination`          | 1       | 0        | 0            |
| Facturación          | `portal-billing-flow`                         | 0       | 1        | 7            |
| Transversal          | `portal-session-recovery`                     | 2       | 0        | 0            |
| Transversal          | `portal-pager-a11y`                           | 9       | 0        | 0            |
| **Total**            | 10 specs                                      | **74**  | **1**    | **7**        |

Rojo de entorno (1): `portal-billing-flow.spec.ts:537`, `ECONNREFUSED 127.0.0.1:3000` al crear un tenant desechable contra la API real; las 7 siguientes del `describe` en serie no corrieron. No es regresión de código: Facturación no tiene evidencia E2E en B0, y B5 debe correrla con API y DB levantadas o declararla. `*-live` de 5a, no corridas: `portal-billing-iva-cortesias-live` y `portal-billing-primer-cobro-completo-live`.

**Gate de reutilización** (suma por prefijo de `ui-reuse.baseline.json`; U3 medido con `scanTree` del motor):

| Tramo                | Archivos | U1                                                                  | U2    | U3 (medido) | U4 `gray` | U4 `palette-state` | U4 otros      | U5 `declared` | U5 `imported` | U5 `portal-ui-import` |
| -------------------- | -------- | ------------------------------------------------------------------- | ----- | ----------- | --------- | ------------------ | ------------- | ------------- | ------------- | --------------------- |
| Inventario y Compras | 74       | 77 (button 15, checkbox 10, input 1, table 27, textarea 24)         | 6     | 18          | 561       | 12                 | h-arbitrary 1 | 6             | 161           | 190                   |
| Comercial            | 17       | 22 (button 7, checkbox 1, input 1, table 8, textarea 5)             | 0     | 34          | 142       | 23                 | h-arbitrary 1 | 2             | 60            | 92                    |
| Facturación          | 20       | 38 (button 1, checkbox 2, input 19, select 12, table 1, textarea 3) | 0     | 38          | 85        | 8                  | 0             | 0             | 12            | 38                    |
| **Total**            | **111**  | **137**                                                             | **6** | **90**      | **788**   | **43**             | 2             | **8**         | **233**       | **320**               |

U3 90 es el tope. Las cifras «≈ 279, 338 y 766» del encargo son del portal entero.

**Evento del portal.** Emiten en 5a: `InventorySideDrawerShell:58` (usado por `InventoryCatalogDrawer` e `InventoryCategoryDrawer`), `InventoryCreateProductDialog:302`, `StockItemDetailDrawer:113` y `SupplierFormDrawer:332`. Fuera de 5a: `PortalSidePeek` en `portal-ui.tsx:1618` (ajeno) y `SessionRecoveryModal:269-280` (5b). Escuchan: `layout-client.tsx:230` y `use-portal-modal-drawer-broadcast.ts:52`. Comercial, Facturación, Usuarios, privacidad y acceso usan `PortalSidePeek`, así que el retiro del listener y de los helpers queda para la ola 6.

- **No verificado:** lint, typecheck, cobertura, `pnpm ui:baseline --report`, las `*-live`, la E2E de Facturación (sin API), si `portal-billing-flow` ya fallaba con API, y si el skipped de `InventoryClient.spec.tsx` es el mismo de la ola 4.

### B1 — Spec de los diferidos (`prod-ux`)

[Spec](../specs/2026-12-13-lenguaje-visual-diferidos-red-tareas.md) v1.0, propuesta y pendiente de aprobación del dueño. Cubre 5 flujos con 82 CA:

- routers en `Dialog md`;
- «Nueva red IPv4» como página;
- «Regularizar» con página y `ConfirmDialog` con motivo;
- detalle de router en peek `lg` de solo lectura;
- tareas con `operations/tasks/new` como página canónica y una página «Nueva visita» en lugar de `CreateTaskSchedulingDialog`.

Quedan 14 decisiones abiertas y 6 filas `[BLOQUEO-DS]` (heredadas o evitables) para la tabla de B7. La spec depende de piezas que el contrato define y `@iwana/ui` aún no tiene: `ConfirmDialog` con motivo, peek `sm|md|lg`, guardia de salida de página, `NetworkAddressCell`, `ProvisioningStatusBadge` y `FormPage` en el portal.

**Decisión del dueño (2026-12-13):**

- Alcance: «Flujos 1, 3 y 4». Decisiones abiertas: «Aceptar recomendaciones», las 14.
- El flujo 3 necesita `FormPage` y la guardia de salida para cumplir CA-RG-02, CA-RG-03 y CA-RG-14 (spec §8 bis). El dueño eligió la opción C: «Pasarlo a la ola 6». Así, B12 cubre solo los flujos 1 y 4.
- B12 construye solo `ConfirmDialog` con motivo (campo, mínimo y contador) y `OperationalSidePeek size="lg"`, cada uno con su spec y su nota en `core-components`. Los CA del flujo 4 que citan `NetworkAddressCell` o `ProvisioningStatusBadge` quedan «parcial, se completa en la ola 6»: mantienen el badge y la dirección de hoy, sin clase local que los imite, y no cuentan como cumplidos. Ninguna E2E da por hecho el botón «Copiar».
- Los flujos 2, 3 y 5 se difieren a la ola 6, junto con la guardia de salida, `FormPage`, `NetworkAddressCell` y `ProvisioningStatusBadge` (plan, «Olas»).
- ~~Deuda para la ola 6 o backend: el orquestador de visitas puede duplicar la tarea al reenviar tras un fallo intermedio.~~ **Resuelta** en `5344337a`, fuera de la ola, por decisión del dueño «Llave + reanudar»: `POST /tasks` acepta `Idempotency-Key` (migración tenant 239) y el portal reanuda desde el paso que falló con la misma llave; la OT solo se ofrece en `FIELD_SERVICE`. Pruebas: `scheduling-task-orchestration.spec.ts` y `tasks.create-idempotency.postgres.integration.spec.ts`. Deuda que queda: una recarga de página pierde la llave y el reenvío cuenta como nuevo, y si se pierde la respuesta de `POST /wfm/events` puede quedar un evento huérfano (WFM no tiene llave).

### B2 — Inventario y Compras (`fe-platform`)

Se hizo en cuatro despachos: Inventario, Compras, remate de Inventario y un arreglo corto. Antes de migrar se clasificaron los 74 archivos: 43 de Inventario y 31 de Compras.

- **Capas:**
  - pasan a `OperationalSidePeek`: `InventoryCatalogDrawer`, `InventoryCreateProductDialog`, `StockItemDetailDrawer`, `SupplierFormDrawer` (`wide`) y `PurchaseRequestWorkbenchDrawer` (`wide`);
  - pasan a `Dialog`: `InventoryCategoryDrawer`, los de ajuste, traslado y ubicación, `SerializedAssetDetailDrawer`, `StockIssueDetailDrawer` y `PurchaseOrderDrawer` (`lg`);
  - pasan a `ConfirmDialog`: borrar producto y descartar líneas;
  - se elimina `InventorySideDrawerShell`.
- **Evento del portal:** ningún archivo de producción de `components/inventory/` lo emite.
- **Listados:** usan `Table*`, `DataList` bajo `md` (13 de Inventario y los de Compras), `TablePager`, `ListToolbar`/`FilterChip` y `MetricCard`. El tablero no pasa a `ModuleDashboard` (va a B7). `FormField` tiene 0 casos con motivo: todos los controles traen su etiqueta del DS.
- **Iconos:** los de contraste 1,21:1 pasan al par «Atenuado».
- **`StockKardexPanel` (ADR-065):** en verde. El rojo que vio otra sesión era un estado a medio migrar.
- **`exhaustive-deps`:** los 4 avisos ya estaban en `HEAD` (comparados con `git show`).
- **Atajo:** la base se bajó con el motor (`planBaselineUpdate`) desde un script fuera del repo, porque `pnpm ui:baseline` se niega a correr por el rojo ajeno de `DashboardClient`. B5 lo verificó.
- **`ListToolbar` (`@iwana/ui`), dos arreglos sin cambio de API:**
  - primero perdía lo tecleado si se desmontaba antes de 200 ms;
  - después, el vaciado al desmontar secuestraba la navegación: un `replace` tardío revertía el `push`. Se probó con 6 specs que fallaban antes del arreglo.
  - Variante final: confirma en `onBlur` y no vacía al desmontar. Va al borrador v2.38 como aclaración de §3.15.
  - Era también la causa del «eco de URL» de url-sync en Comercial; su espera vuelve a 100 ms.
  - Hay 2 E2E con Next real (cambio de pestaña y enlace del menú) en verde.
- **`AwardMatrixTable`:** el radio de celda vuelve a `interactiveFocusClassName`, como en `HEAD`, con entrada `U5:classname-imported` 1 aceptada (el archivo baja frente a `HEAD`).

### B3 — Comercial (`fe-platform`)

- **Capas:** los 8 `PortalSidePeek` pasan a `OperationalSidePeek` con `busy` y foco de retorno. Eliminar y desactivar pasan a `ConfirmDialog` (`alertdialog`). La insignia es `CatalogStatusBadge` (va a B7).
- **Rutas:** `app/dashboard/commercial` y `leads` no tenían hallazgos.
- **Bug heredado:** había 4 `aria-label="..."` sueltos como texto JSX en `TaxApplicationRulesManager`; los retornos los llevaron al `Select`.
- **No hecho, por ser comportamiento:** lo nuevo de §3.40 (tablero, «Desactivar» reversible, historial de precios, aviso de contratos y vigencia derivada). Va a B7.

### B4 — Facturación (`fe-platform`)

- **Archivos:** 20 tocados.
- **Capas:** 0 `PortalSidePeek`. Los peeks de contrato, factura y pago pasan a `OperationalSidePeek`. Los diálogos pasan a `Dialog` con `size`, y las confirmaciones anidadas quedan como hermanas del panel.
- **Valores fiscales:** sin cambios. `billing-copy`, `billing-withholdings`, `ledger-period`, `billing-document-pdf` y `use-subscriber-statement` no tienen diff. Se compararon los literales con `HEAD`: el único cambio de texto es el rótulo «Estado de pago», que pasa a chips, y un `hint` que pasa a `helperText` con el mismo texto.
- **Pruebas:** 283 tests en billing y 1124 en sus importadores.

### B5 — Gate y E2E (`sr-qa`)

Nota completa en las notas de la sesión, `ola5-b5.md` y `ola5-b5-retornos.md`. Gate del tramo, de B0 a después de los retornos:

| Regla                 | Inventario y Compras | Comercial | Facturación | Total    |
| --------------------- | -------------------- | --------- | ----------- | -------- |
| U1                    | 77 → 0               | 22 → 0    | 38 → 0      | 137 → 0  |
| U2                    | 6 → 2                | 0         | 0           | 6 → 2    |
| U3 medido             | 18 → 4               | 34 → 0    | 38 → 0      | 90 → 4   |
| U4 `gray`             | 561 → 1              | 142 → 0   | 85 → 0      | 788 → 1  |
| U4 `palette-state`    | 12 → 0               | 23 → 0    | 8 → 0       | 43 → 0   |
| U5 (todas las reglas) | 357 → 8              | 154 → 4   | 50 → 0      | 561 → 12 |

- **Restos:**
  - U2 en `PurchaseProductSearch` ×2 (combobox);
  - U3 en 4 `TableCell font-mono`;
  - U5: `PortalModuleSubnav`, `restrictedShellClassName`, `PortalActionToolbar` y `StockIssueComposer`, todos en `[BLOQUEO-DS]`; más `interactiveFocusClassName` del DS en `AwardMatrixTable` y Comercial.
- **Base:** solo baja. Ninguna entrada sube ni se agrega salvo la de `AwardMatrixTable` (aceptada), nada cambia fuera de los tramos y la base coincide con lo medido.
- **Barrido E2E de controles migrados:** 10 specs reescritas, cada una con su motivo:
  - `chooseSelectOption` («Select del DS no es nativo, v2.37 §3.2»);
  - `.filter({visible:true})` por `DataList`;
  - `exact:true`;
  - el nombre de `TablePager`.

  Ninguna aserción cambió.

- **Regresión encontrada y corregida:** axe `aria-allowed-role` en `<aside role="dialog">` de `OperationalSidePeek` (CA-311 de `purchasing-awards:1230`). Es un bug del primitive: pasa a `div role="dialog"`, sin cambio de API.
- **Corrida final:** 43 specs, `--workers=1 --retries=0`, contra un build standalone único con `.env`. Resultado: 387 pasan, 1 rojo de entorno, 9 skipped («API real» de búsqueda global) y 7 no corridos.
  - El rojo de entorno es `portal-billing-flow`, sin API: el dueño eligió «Confirmar en CI» y no se ejecutó `db:apply-least-privilege`.
  - Las specs del peek de las olas 3 y 4 dan 130/130.
- **Inercia del shell a 1280 px:** helper `expectShellLayerCycle`. Pasan 6 capas: ítem de stock, catálogo, workbench de Compras, `PlanCatalogFormPeek`, «Registrar pago» y factura.
- **R3 de `DataList`:** 28 de 28 listados a 1280 y 390 px (spec `portal-datalist-r3-ola5`).
- **PNG:** ninguna spec de los tramos usa `toHaveScreenshot`.
- **Se confirman en el CI del tren 5a:** `portal-billing-flow` completa, las 3 `*-live` reescritas (`billing-primer-cobro-completo`, `billing-iva-cortesias` y `mod05-facturacion-ficha`) y las demás `*-live`.

### B6 — Revisión de pruebas (`test-change-reviewer`) y retornos

Sin bajas ocultas, sin `skip` ni `only` nuevos y ningún CA tocado. Los 38 `filter({visible:true})` van con `toBeVisible` o `toHaveCount(1)`. Retornos: 0 altos, 6 medios y 7 bajos. Todos están hechos:

- **M1:** `useMarkTouched` en 4 controles que cambiaban valor sin marcar: pagar el saldo completo, retenciones, «Usar tecnología» y «Agregar línea».
- **M2:** specs del velo en 11 capas.
- **M3:** `returnFocusFallbackRef` en 9 capas y 3 specs de capa anidada.
- **M4:** la inercia por E2E (ver B5).
- **M5:** R3 en 28 listados.
- **M6:** se quitó el realce de celda local en 2 tablas; las cajas pasan a `Card soft`/`outline` y el DV a `Input readOnly`.
- **Bajos:** las 7 negativas vuelven a `screen`, se retiró una espera que sobraba con `onBlur`, se restituyeron 2 aserciones y se corrigieron 2 casos de WCAG 2.5.3 previos.

**Criterio `closeLabel` (D3, orquestador):** se usa solo cuando el nombre visible de una acción empieza por «Cerrar». Si el título repite la acción del pie («Cerrar Registrar pago» frente a «Registrar pago»), basta `exact:true` en las E2E (v2.35 E1).

**44 px (D2, dueño: «Restaurar con el DS»):**

- CA-UX-FAC-15 y CA-5 de Compras no cambian.
- Los controles que medían 44 en `HEAD` son todos botones de texto, y v2.37 no tiene variante de 44 px con puntero fino. Entran en el borrador v2.38 de B7 y se aplican antes de B8 si el dueño lo aprueba. 5a no cierra con esos CA rotos.

**Atajos y excepciones:**

- el anillo del `<summary>` del workbench pasa a `interactiveFocusClassName` en el retorno de B7;
- los 4 `<details>` quedan como en `HEAD`, re-tokenizados, en `[BLOQUEO-DS]` (divulgación);
- `PurchaseCreateParts.tsx` lleva `// atajo` y va a B7.

### B7 — Veredicto visual (`ds-owner`) y v2.38

Detalle completo en las notas de la sesión (`ola5-b7.md`). Capturas: 32 PNG en `evidencias/transversal-lenguaje-visual-ola5-b7/`, con 8 vistas (catálogo de inventario con su panel, orden de compra con adjudicación, catálogo comercial y estado de cuenta), en claro y oscuro, a 1280 y 390 px.

- **Resultado:** 0 P0, 3 P1, 7 P2 y 5 P3. Sin `[BLOQUEO]`.
- **Contraste medido:** el par real `neutral-800 dark:neutral-300` da 10,42:1 sobre `Card outline` y 9,40:1 sobre `soft`. De 1.974 textos medidos, fallan 2:
  - P1-1 (fuera del tramo);
  - P2-6, que quedó corregido con d.1.
- **P1:**
  - P1-1: «Sección: Catálogo» del subnav queda a 1,09:1 en oscuro bajo `lg`, en `portal-ui.tsx:2698`, que es ajeno y estaba así en `HEAD`. Pasa a la ola 6 con la clase exacta (plan).
  - P1-2: «Cancelar» salía deshabilitado en «Nuevo plan», por el defecto `null === null` que ya estaba en `HEAD`. Corregido.
  - P1-3: botones de texto de 40 px frente a los 44 de CA-UX-FAC-15 y CA-5. Corregido con v2.38 (a).
- **Contrato v2.38, aprobado por el dueño/CTO el 2026-12-13.** Todo es aditivo o aclaratorio:
  - (a) `Button size="lg"` de 44 px con cualquier puntero. Reutiliza el nombre retirado en la ola 0, que medía 48.
  - (b) §3.15: `ListToolbar` confirma a los 200 ms o al perder el foco, y descarta al desmontar.
  - (c) §3.16: `OperationalSidePeek` es un `div role="dialog"`.
  - d.1: enlace en fila seleccionada con `secondary-800`/`400`, medido en 6,29:1 y 9,16:1. Se extiende a `DataListItem` seleccionado por decisión del dueño.
  - d.2: `TableCell mono`. d.3: `Badge mono`. d.4: `statusFilter.multiple` (errata: la prop es `onValueChange`). d.5: `FormField labelAdornment`.
  - d.6: §4.3 admite `overflow-hidden` en una `Card` que contiene solo una tabla.
  - d.7: §3.40 tiene dos estados más una insignia.
- **Retorno de B7 (`fe-platform`):**
  - v2.38 en `@iwana/ui`, con una spec por variante;
  - `size="lg"` en los botones de la lista de Facturación y Compras;
  - d.1 a d.5 en los tramos (d.4 solo en planes; «Sin concepto fiscal» como segundo eje va a la ola 6);
  - P1-2;
  - P2-9: «Producto sin identificar» en lugar de un id crudo, que ya estaba en `HEAD`;
  - P3-11: «órdenes»;
  - el `<summary>` del Workbench pasa al helper del DS.
- **Cambio visible que justifica el contrato:** el SKU y el código de categoría pasan de `text-xs` a `text-sm`, porque §3.12 fija `tbody td … text-sm` y el `text-xs` era la desviación local. Con eso U3 del tramo queda en 0.
- **E2E tras el retorno:** 43 specs, 401 en verde, 1 rojo de entorno (`portal-billing-flow`), 9 omitidas y 7 sin correr. 14 controles `lg` miden 44 px con puntero fino y táctil (`boundingBox` con `matchMedia`). d.1 queda con pruebas permanentes.
- **Decisiones del dueño:**
  - pasan a la ola 6: el tablero de Inventario, el comportamiento de §3.40, el detalle de la orden como página y las ventanas largas, `PurchaseCreateParts` a primitive, la cabecera del peek, P2-5 y P2-8;
  - los importes de Facturación no se tocan (D-BIL-8).
- **Procesos que un agente intentó detener:** al limpiar el entorno tras las E2E de B7, `sr-qa` lanzó un `pkill` por nombre. Dos `next-server` sobrevivieron: los PID 4167144 y 4167354, del usuario 1001, que llevaban más de dos días corriendo y no eran de esta ola. No se tocaron. Desde B8 rige la regla del orquestador: ningún agente detiene procesos que no inició, y ante un puerto ocupado lo informa y usa otro o espera. Los puertos 3000 a 3002 quedaron libres.

### B8 — Gates (`gate-verifier`)

Sin caché, en serie, sobre `HEAD` `73ceef43`:

| Paquete | Suites B0 → B8    | Tests B0 → B8          | Omitidas |
| ------- | ----------------- | ---------------------- | -------- |
| ui      | 78 → 80           | 960 → 979              | 0 → 0    |
| portal  | 507/508 → 507/508 | 6.217 → 6.284 (1 roja) | 1 → 1    |
| web     | 48 → 48           | 470 → 470              | 0 → 0    |

- **Carraca:** ningún conteo baja y las omitidas no suben. La única roja es el U5 ajeno de `DashboardClient.tsx` (9 frente a 8) en `ui-reuse.arch.spec.ts`.
- **Lint y typecheck:** 0 errores. Los avisos son los de B0: 42 en el portal y 7 en web. La arquitectura de `packages/ui` pasa 97/97.
- **Auditorías:**
  - `audit:doc-locations`: sin hallazgos.
  - `audit:adr-citations`: 0 bloqueantes y 165 avisos, igual que antes.
  - Los tres `sync:*:check`: en ok.
- **PII, boundaries, OpenAPI y migraciones:** el diff no toca `apps/api`, `apps/worker` ni `packages/database`. Los dos `console.log` nuevos de la E2E solo imprimen razones de contraste.
- **Prettier:**
  - Los 6 documentos autorizados pasan.
  - 5 archivos de código que 5a había dejado sin formato se formatearon. El cambio es solo de espacios, comprobado contra la copia previa.
  - `core-components/SKILL.md` se formateó con autorización del dueño. Su diff frente a `HEAD` es solo la nota de 5a y el realineado de la fila de `DropdownMenu`.
- **Procesos:** el agente no intentó detener ninguno.
- **Rutas:** el commit 1 lleva 207 rutas de código y documentos. Incluye `ExecutionOrderDrawer.spec.tsx`, consecuencia del peek como `div role="dialog"`. El commit 2 lleva las 32 PNG.

### Commit de 5a y rojo del reparto R4.1

- **Commits:** `67778ae4` (código y documentos, 207 rutas) y `e2638683` (32 PNG), con el visto bueno del dueño. El orquestador publicó el tren `5d0ecdc6..e2638683`.
- **Rojo de CI 49142599306, causado por 5a:** `portal-datalist-r3-ola5.spec.ts` no estaba asignada en `e2e/r41-shards.json`. Fallaron el gate estático (`scripts/e2e-r41-gate.test.mjs:440`) y las dos partes de R4.1.
- **Corrección:** se asignó a la parte 1, la más corta (403 s frente a 436 s; la spec suma unos 20 s con red simulada). `node --test scripts/e2e-r41-gate.test.mjs` da 23/23. Era la única spec del portal sin asignar.
- **Dónde quedó:** la corrección entró en `3e6f85a8`, el commit de la sesión de Visitas, porque las dos sesiones compartían el índice y esa sesión commiteó con el archivo ya preparado. El hunk es el reportado (+4 líneas). El orquestador eligió dejarlo así y lo publicó en `e2638683..3e6f85a8`.
- **Lección:** antes de preparar, revisar `git diff --cached`. Commitear siempre con la ruta explícita, `git commit -- <rutas>`.

### G6.5 de 5a (2026-12-13)

Cerrado en verde sobre `a4dbd69a`: CI 49166656456 (12/12 jobs, incluidos E2E del portal y las dos partes de R4.1) y E2E Web Admin Smoke 49166656424.

| Rojo de CI  | Causa                                                                                                                                      | Corrección                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| 49142599306 | `portal-datalist-r3-ola5.spec.ts` no estaba en el manifiesto R4.1                                                                          | `3e6f85a8` (entró en el commit de Visitas por compartir el índice) |
| 49148037307 | La live de cortesías buscaba un `group` y 5a lo dejó como `radiogroup` (§3.9)                                                              | `0e8241bc`                                                         |
| 49151916494 | React #418 por `SIDEBAR_NAV_BOOTSTRAP_SCRIPT`, definido en un módulo `'use client'` e inyectado en `<head>`; venía de `6dea2ede`, no de 5a | `a4dbd69a`, con un gate de arquitectura en el portal y la web      |

En el #418, el diagnóstico de `sr-qa` lo reprodujo con un build de producción y retraso de chunks: 8/30 antes de 5a, de 6/30 a 18/60 en `HEAD` y 0/60 con la corrección. Con el gate nuevo, un layout de servidor solo usa un valor de un módulo cliente como etiqueta JSX. Lección: después de `git commit -- <rutas>` se vuelve a revisar `git diff --cached`, porque lint-staged puede dejar en el índice la copia previa al formateo.

## Ola 5 — 5b: Configuración y acceso, Usuarios, perfil y privacidad, Auth y consola web

### Línea base (B0b)

`gate-verifier`, sobre `e2638683`. Detalle en las notas de la sesión (`ola5-b0b.md`).

| Paquete         | Suites  | Tests (pasados / fallidos / total) | Omitidas |
| --------------- | ------- | ---------------------------------- | -------- |
| `@iwana/ui`     | 80/80   | 979 / 0 / 979                      | 0        |
| `@iwana/portal` | 507/508 | 6282 / 1 / 6284                    | 1        |
| `@iwana/web`    | 48/48   | 470 / 0 / 470                      | 0        |

- **Rojo preexistente:** el U5 ajeno de `DashboardClient` (9 frente a 8).
- **E2E del portal:** 20 specs no-live de las rutas de 5b, con 158 verdes. Configuración y acceso 110, Usuarios, perfil y privacidad 30, Auth 18. Cuatro `*-live` tocan 5b y no corrieron por falta de API: `portal-privacy-live`, `portal-privacy-fase-1b-live` y las dos `portal-importacion-uisp*-live`.
- **E2E de la web:** 91 verdes, 5 rojos y 1 omitida (`web-tenant-create-happy-path`, que necesita API real).

**Conteos por tramo** (`scanTree` del motor, que coincide con la suma de las bases en U1, U2, U4 y U5):

| Tramo                                 | U1  | U2  | U3  | `gray` | `palette-state` | U5 `classname-imported` | U5 `portal-ui-import` |
| ------------------------------------- | --- | --- | --- | ------ | --------------- | ----------------------- | --------------------- |
| Portal: Configuración y acceso        | 45  | 1   | 118 | 515    | 105             | 59                      | 91                    |
| Portal: Usuarios, perfil y privacidad | 66  | 0   | 18  | 268    | 94              | 16                      | 38                    |
| Portal: Auth                          | 28  | 1   | 3   | 15     | 102             | 1                       | 0                     |
| Web (`apps/web/src`)                  | 64  | 1   | 86  | 537    | 197             | 25                      | 0                     |

- **Línea base corregida de U5 en la web:** 37, no los 34 del encargo. Son 12 `classname-declared` y 25 `classname-imported`, según `scanTree` y `apps/web/src/architecture/ui-reuse.baseline.json` sobre `e2638683`.
- **Evento del portal:** emiten `SessionRecoveryModal` (5b) y `PortalSidePeek` en `portal-ui.tsx:1618`, que es ajeno. Escuchan `layout-client.tsx:230` y `use-portal-modal-drawer-broadcast.ts:52`. Los emisores de Inventario ya no emiten. Retirar el listener y los helpers queda para la ola 6.

**Deuda hallada en B0b.** `e2e-triage` la revisó: no es regresión de 5a. 5a no cambió nada en `apps/web`, ni tampoco `GlobalSearch` ni `Input`.

| Prueba                                                 | Clase                     | Causa                                                                                                                                              |
| ------------------------------------------------------ | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web-consola-identidad-mi-cuenta.spec.ts:144` y `:179` | Preexistente (`6dea2ede`) | El mock del buscador devuelve un grupo `modules`, y desde la ola 2 `search-view.ts` solo lee `tenants` y `users`. Enter sin fila activa no navega. |
| `web-users-tenant-history.spec.ts:99` y `:124`         | Preexistente              | `users/page.tsx:55-78` carga en `useEffect(..., [])` sin guarda. Con Strict Mode en `next dev` pide la lista dos veces.                            |
| `web-shell-sidebar-touch-a11y.spec.ts:42`              | Intermitente              | Redondeo de subpíxel (43,99999). Pasa 3 de 3. 5a no tocó `icon` ni `icon-lg`.                                                                      |

Se corrigen en B13, con `sr-qa` y solo en las pruebas. Para el buscador, el mock gana un grupo `tenants` con `exactMatch`. En tenant-history, el conteo de peticiones tolera Strict Mode, sin compilar `next start`. La medición del intermitente admite ±0,5 px.

### Corrección del rojo de CI del tren 5a (cortesías)

- **Rojo:** CI 49148037307 sobre `3e6f85a8`. `portal-billing-iva-cortesias-live.spec.ts:594`, llamado desde CA-3 `:732`, buscaba un `group` llamado «Tipo de cortesía».
- **Causa:** 5a cambió el `fieldset` de `BillingCourtesyDialog` por `SegmentedControl`, que es un `radiogroup` (§3.9). El nombre y las opciones no cambian.
- **Corrección:** `0e8241bc`, de una línea, con el visto bueno del dueño. El rol pasa a `radiogroup`.
- **Otros `group` de las live de Facturación:** el resto siguen vigentes frente al markup de 5a.
- **Rojo #418:** apareció en el intento 1 del job 151188291845, en `portal-network-interfaces-a11y:555`, y el intento 2 pasó.
  - Se clasificó como intermitente de hidratación probable, sin confirmar. No es regresión de 5a: el servidor solo renderiza «Validando sesión…» (`AuthReadyGate.tsx:19-23`), así que nada de lo que tocó 5a llega al HTML del servidor.
  - En 12 corridas previas de main no aparece.
  - La hipótesis es una carrera del `Suspense` raíz (`app/layout.tsx:56`) bajo carga.
  - Se vigila. Si reaparece en 2 corridas, se reproduce con un build de desarrollo, sin relajar `pageErrors`.

### B9 — Configuración y acceso (`fe-platform`)

- La arquitectura de información del centro de Ajustes según §3.18 pasa a la ola 6 por decisión del dueño (plan).
- Los popups de `CoverageMap` interpolan nombres sin escapar, algo que ya ocurría antes de esta ola. Se revisa y corrige en una sesión aparte que abre el orquestador, fuera de 5b.

### B10 — Usuarios, perfil y privacidad (`fe-platform`)

- **Cambio visible que justifica el contrato:** la búsqueda de usuarios responde a los 200 ms en lugar de 500 ms. Se retiró el retardo propio de la pantalla y rige el de `ListToolbar` (§3.15).
- **`DeleteUserDialog`:** se mantiene la regla de HEAD. La confirmación escrita ignora mayúsculas y minúsculas. Por eso se compone con `Dialog sm` y `alertdialog` (`// atajo`) en lugar de `ConfirmDialog`, que compara de forma exacta.

### B11 — Auth del portal y consola web (`fe-platform`)

- **CA-PP-07 acotado** (decisión del dueño: «Aceptar el ajuste»). `web-centro-control-portada` sigue prohibiendo el lima en fondos, bordes y degradados. Ya no lo prohíbe en el texto `text-iwana-secondary-N`, que usa la variante `link` de `Button` (§3.1). La spec cita §3.1.
- **Cambios visibles que justifica el contrato:**
  - el botón primario del login pasa de lima a `primary`;
  - «MFA» pasa a «verificación en dos pasos».

  Ambos se revisan con `system-vocabulary-review` en B6b.

- **Cuenta atrás del código TOTP:** se retira en el portal y también en la web (decisión del dueño: «Quitarla también en web»), por §3.31.
- **Revisión de `sec-eng`:** sin hallazgos críticos, altos ni medios.
  - No cambian las llamadas a `/auth/*`, las cookies, el refresh, los destinos de MFA y contraseña ni las redirecciones.
  - `c3-no-token-storage` pasa en las dos apps.
  - Se corrigen en el retorno de B11: INFO-1 (un fixture con dominio real), INFO-2 (`one-time-code` en el MFA de la web) e INFO-4 (`surfaceName` vuelve a respetar la opción del tenant).
- **Deuda preexistente fuera de la ola:**
  - INFO-3: el aviso de cambio de contraseña del modal de recuperación nunca se ve, porque antes redirige al login.
  - INFO-5: al recuperar la sesión con otra empresa, en pantalla siguen los datos de la anterior. El servidor no permite el acceso cruzado. El orquestador lo lleva al dueño como tarea aparte.
  - Fixtures con el dominio real `@demo.co` fuera de B11 (`TenantBrandingForm.spec`, `TenantCreateSummary.spec`, `api-client.spec` y specs del portal): pasan a una limpieza posterior.
- **Retorno de B11:**
  - El modal de recuperación se queda dentro de `ShellLayout`. La E2E del camino real de expiración en `portal-session-recovery.spec.ts` lo demuestra:
    - el modal sigue montado;
    - el shell queda inerte;
    - el foco queda atrapado;
    - al reautenticar vuelve a la misma ruta, sin recargar.
  - El retiro del `MutationObserver` queda en el plan de la ola 6.

### B12 — Diferidos de Red, flujos 1 y 4 (`fe-platform`)

- **Corrección de comportamiento:** en «Convertir referencia LAN», con la protección activa, un campo de dirección vacío hacía fallar el formulario en silencio. Ahora ese campo no se envía, como pide la spec, y una prueba unitaria lo reproduce.

### B6b — Consentimiento en `CompliancePanel`

- El payload de autorización es igual al de HEAD en los tres casos probados. Tres pruebas lo comprueban; una mutación demuestra que fallan ante el riesgo sospechado.
- **Observación para producto o jurídico** (no es deuda de la ola): una finalidad marcada «necesaria para continuar» se puede desmarcar y entonces no se registra, sin bloqueo. HEAD se comporta igual.
- `PrivacyRequestDetail` gana `aria-label="Tareas de la solicitud"` como región nombrada. No cambia texto visible.

### B12 — Estado al cierre

- Implementados los flujos 1 (routers en `Dialog md`) y 4 (detalle de solo lectura con edición apilada), con D1-1..D4-3. Los flujos 2, 3 y 5 siguen en la ola 6.
- CA-DT-02 queda parcial: se mantienen el badge y la dirección actuales, sin E2E de «Copiar».
- Retorno Zod: los mensajes por defecto de Zod en inglés de los diálogos del detalle se traducen por `issue.code` en el resolver («El nombre es obligatorio.»), sin tocar `packages/shared`.
- B5b cubre en Chromium CA-RT-04 (foco de vuelta) y CA-DT-08 (dos capas apiladas).
- El esqueleto de carga de sedes y nodos no lo exige ningún CA: queda como desviación menor.

### B13 — Consola web (`sr-qa`)

- Los 4 rojos de B0b y el intermitente se corrigen solo en las pruebas, con el criterio aprobado. La tolerancia del intermitente queda en 0,05 px (B6b).
- `web-empresas-directorio:95` se refuerza: antes pasaba siempre, ahora afirma el chip activo.
- Contraste en oscuro: 0 violaciones de axe en 20 corridas sobre las pantallas principales.

### B5b, B6b y B7b

- **B5b (`sr-qa`):** barrido E2E sin rojos. Se reescriben contra el markup de 5b `portal-privacy-live`, `portal-importacion-uisp-live` y `portal-importacion-uisp-usuarios-live`. Se confirman en el CI del tren. `portal-privacy-fase-1b-live` no necesita cambios.
- **Retorno de 44 px de B9 y B10:** 38 botones de texto vuelven a 44 con `Button size="lg"`. Los campos, `Select`, pestañas y casillas pasan a `[BLOQUEO-DS]`.
- **B6b:**
  - `test-change-reviewer` clasifica la aserción invertida de «Cargar más» como exigida por ADR-065 §4, ADR-064 §3 y el contrato §4.1. Se conserva.
  - Se restauran 7 aserciones que B12 y B13 habían debilitado. Ninguna falla contra el producto.
  - `system-vocabulary-review`: la verificación en dos pasos tiene un solo nombre en las dos consolas, «Volver al inicio de sesión», `persona@example.com` y tildes.
  - `regulatory-reviewer` confirma que ningún texto legal cambió más allá de los dos puntos y las mayúsculas.
- **B7b (`ds-owner`):** tabla consolidada de 40 filas (A 8, B 20, C 11 y una limitación conocida). El borrador v2.39 lo aprueba el dueño con «Solo lo que exige un CA», «Sí, pie en 44 px», «Aprobar todo» y «Añadir `size` a ListToolbar». Las capturas están en `docs/informes/evidencias/transversal-lenguaje-visual-ola5b-b7b/` (32 PNG).

### B7c — v2.39 aplicado (44 px solo donde un CA lo exige)

- Primitives con `size="lg"`: `Input`, `Select`, `DatePicker`, `Tabs`, `Checkbox`, `CheckboxGroup`, `FilterChip`, `TableSortableHead`, `Button link`/`bare`, `ListRow`, `ListToolbar` y `TableResultsStrip`. También `AlertTitle as`, `OperationalSidePeek titleRef` y el pie de `ConfirmDialog` en `lg`, que no es aditivo y afecta a 27 usos en 25 archivos.
- Sitios migrados:
  - 82 en total. En el portal: privacidad 38, Acceso 12 y Organización 11. En la web: 17.
  - Además, el directorio con `ListToolbar` y las 3 tablas de CA-ORD-08.
- Atajos retirados: `min-h-11` en el historial web, `AlertTitle`→`<p>` (8 sitios), el foco por DOM del detalle de router e `inline` en «Activas: 2».
- Pruebas permanentes:
  - la aserción firme de 44 en las filas de Acceso (CA-ACC-UX-29);
  - 4 E2E de 44 px en privacidad, con puntero fino y táctil (CA-UX-PRIV-42).
- La entrada G de v2.39 (`ListToolbar size`) se implementa en dos piezas. `ListToolbar size` cubre el buscador y los chips de estado. `TableResultsStrip size` cubre los chips «Filtros activos», porque la franja es un componente aparte.

### B8b — Gates de 5b (`gate-verifier`)

Sin caché, en serie, sobre `HEAD` `a4dbd69a` con 5b sin commitear.

| Gate                            | Resultado                                                                      | Línea base B0b   |
| ------------------------------- | ------------------------------------------------------------------------------ | ---------------- |
| Jest `@iwana/ui`                | 80/80 suites, 1014 tests, 0 omitidas                                           | 80/979           |
| Jest `@iwana/portal`            | 513/514 suites; 6416 pasan, 1 falla y 1 omitida de 6418                        | 507/508; 6284    |
| Jest `@iwana/web`               | 54/54 suites, 503 tests, 0 omitidas                                            | 48/470           |
| Typecheck ui, portal y web      | 0 errores                                                                      | —                |
| Lint ui, portal y web           | 0 errores (avisos preexistentes: web 7, portal 42)                             | —                |
| Prettier                        | 286 archivos revisados; 3 de 5b formateados (solo espacios)                    | —                |
| `ui-reuse`                      | Ninguna entrada sube; portal −255 y web −133; U3 de 5b 139 → 1 y web 86 → 4    | —                |
| `r41-shards`                    | 23/23; 5b no agrega specs `portal-*`                                           | —                |
| OpenAPI, migraciones, PII, deps | No aplican; los 3 archivos de `apps/api` son de CRM, ajenos y fuera del commit | —                |
| E2E no-live del portal          | 248 pasan, 0 fallan, 9 omitidas (modo API real de la búsqueda global)          | 158 (B0b)        |
| E2E no-live de la web           | 106 pasan, 0 fallan, 1 omitida (`web-tenant-create-happy-path`)                | 91 / 5 rojos / 1 |

- **Único rojo de Jest:** `ui-reuse.arch.spec.ts:35` en el portal, por el U5 ajeno de `DashboardClient` (9 frente a 8).
- **44 px en Chromium**, con puntero fino y táctil:
  - Con puntero táctil, todo control medido llega a 44.
  - Con ratón miden 44 los sitios con CA: chips, buscador y encabezados del directorio, los 7 enlaces de la portada, pestañas y `DatePicker` del historial, y filas y campos de Acceso.
  - Los controles `md` miden 40 con ratón, como pide D3.
  - Los pies de diálogo quedan en dos alturas: `ConfirmDialog` en 44 y `DialogFooter` en 40. Queda para `ds-owner` en la ola 6.
- **Axe en oscuro y claro** sobre `OperatorContractProfileSection`: 0 violaciones en 8 combinaciones.
- **Fila de `MigrationUispUsersReview`** con botones `lg`: 61 px, sin crecer frente a B7b (C-11, sin acción).

### Cierre de 5b

**Archivos ajenos fuera del commit:**

- `apps/api/src/modules/crm/**` (3 archivos);
- `apps/portal/src/components/dashboard/DashboardClient.tsx` y su spec;
- `apps/portal/src/components/shared/portal-ui.tsx`;
- `e2e/r41-shards.json`;
- las áreas de la sesión de Visitas.

**Evento del portal:** solo emite `PortalSidePeek`, en `portal-ui.tsx:1618`, que es ajeno. `SessionRecoveryModal` vive dentro de `ShellLayout` y reafirma el bloqueo con un `MutationObserver` (`// atajo`). El retiro del listener, los helpers y el observador está en el plan de la ola 6.

**Procesos:**

- Ningún agente de 5b detuvo procesos ajenos.
- Los `next-server` 4167144 y 4167354 (usuario 1001) no se tocaron.
- En B7b, el puerto 3002 estaba ocupado por un servidor de otra sesión (PID 2905729). No se tocó: el agente esperó a que quedara libre.
- Al corregir el rojo de CI del tren de 5b, `sr-qa` compiló el portal en producción sobre `apps/portal/.next`. No ejecutó `next start` ni detuvo procesos. El dueño confirma que los `next-server` del usuario 1001 son suyos y que no importa. Regla desde ahora: toda compilación del portal va a un `distDir` aparte en el scratchpad, nunca a `apps/*/.next`.

**Rojo de CI del tren de 5b (49193066088):**

- `portal-billing-flow.spec.ts:538` seguía usando `selectOption` sobre «Momento del cobro», que B9 pasó al `Select` del DS. Se corrigió en `6a7068fa` con `chooseSelectOption`. Las aserciones son las mismas; el nombre y las opciones no cambian frente a `3e6f85a8`.
- El barrido de `e2e/tests/**` no encontró otro selector obsoleto.
- El fallo de Integration fue un 403 del repositorio apt de Microsoft. Es infraestructura, no código, y no se repitió en la corrida siguiente.

**G6.5 de 5b (2026-12-13):**

| Corrida     | Commit     | Resultado                                                                        |
| ----------- | ---------- | -------------------------------------------------------------------------------- |
| 49193066088 | `05ab49de` | 1 rojo real (`portal-billing-flow:538`) y 1 de entorno (Integration, 403 de apt) |
| 49201549683 | `6a7068fa` | 12/12 en verde, con las dos partes de R4.1 (live reescritas) e Integration       |
| 49201549723 | `6a7068fa` | E2E Web Admin Smoke en verde                                                     |

**La ola 5 queda cerrada:**

- 5a: `67778ae4` y `e2638683`.
- 5b: `1f4bfa82`, `05ab49de` y `6a7068fa`.
- Correcciones del tren de 5a: `3e6f85a8`, `0e8241bc` y `a4dbd69a`.
- El contrato queda en v2.39.
- Las specs live reescritas en B5b pasan en el CI.
- Lo pendiente está en el plan de la ola 6 y en la tabla de deuda de arriba.

**Deuda por severidad:**

| Severidad | Deuda                                                                                                                                                                                | Destino              |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| Media     | `[BLOQUEO-DS]` B y C de la tabla de B7b (atajos y piezas sin CA) y los 44 px sin CA de B9, B13 y B7b                                                                                 | Ola 6 (plan)         |
| Media     | INFO-5: al recuperar la sesión con otra empresa, en pantalla siguen los datos de la anterior                                                                                         | Cerrada (`98010f93`) |
| Baja      | Vocabulario de la API: «MFA ya está activo en esta cuenta.» (`auth.service.ts:1555`) y «Debe indicar una dirección IPv4…» (`packages/shared`, en «usted»)                            | Sesión de API aparte |
| Baja      | INFO-3: el aviso de cambio de contraseña del modal de recuperación nunca se ve                                                                                                       | Ola 6                |
| Baja      | Fixtures con `@demo.co` fuera de B11                                                                                                                                                 | Limpieza posterior   |
| Baja      | Pulido de vocabulario P3 (ejemplos de «Empresa», «Lat/Lng centro», «...» frente a «…», «NIST SP 800-63B», «(E.164)», «Credenciales» frente a «Credenciales de acceso»)               | Ola 6                |
| Baja      | Pestañas de «Nueva empresa», «¿Necesitas ayuda con tu acceso?» y `summary` de la web, por debajo de 44 ya en HEAD. Sin fuente que lo exija; cumplen el mínimo de 24 px de WCAG 2.5.8 | Ola 6                |
| Baja      | `UsersTable` oculta la franja de conteo cuando todo está cargado (ADR-064 §3 pide «{total} usuarios»)                                                                                | Ola 6                |
| Nota      | Una finalidad marcada como «necesaria para continuar» se puede desmarcar y entonces no se registra, igual que en HEAD                                                                | Producto o jurídico  |

**Commits de 5b:** se separan en código y documentos, y en PNG. El mensaje cita la G6.5 de 5a (CI 49166656456 y 49166656424) y la correspondencia de los rojos de CI con sus correcciones: R4.1 en `3e6f85a8`, cortesías en `0e8241bc` y #418 en `a4dbd69a`.

**Notas de cobertura** (revisión de `test-change-reviewer` sobre las specs posteriores a B6b):

- `ConfirmDialog.spec`: la prueba de limpiar el motivo al reabrir no reabría el diálogo. Se corrige antes del commit, con una mutación que lo comprueba, y el pie de 44 px pasa a probarse también en los tonos destructivos.
- E2E de 44 px de privacidad:
  - con puntero táctil, el tamaño `md` ya mide 44, así que solo la corrida con ratón distingue `lg`;
  - miden la altura, no el ancho;
  - cubren unos 8 de los 38 sitios, y el resto se prueba en jsdom.
- Zod en Red:
  - las dos pruebas de dirección fijan un texto que ya estaba en español;
  - las ramas `too_big`, `invalid_value` y el mensaje genérico no tienen prueba.
- Ninguna prueba permanente mide 44 px con `AuditLogsTable` y `DatePicker` reales a la vez.
- La mutación del consentimiento solo cubrió el caso (a).
- Los dos pies de diálogo (`ConfirmDialog` 44 y `DialogFooter` 40) son deuda de la ola 6.

**Qué se omitió, qué no se verificó y qué riesgo queda:**

- **No verificado:**
  - las specs `*-live` reescritas, que se confirman en el CI del tren;
  - 44 px a 390 px y en popovers abiertos;
  - `tenant-history` con `E2E_WEB_PORT`;
  - cobertura ≥80 % y `pnpm audit`, sin dependencias nuevas.
- **Riesgo:** que una live falle en el CI por markup que solo se revisó leyéndolo.

## Seguridad, deuda y estable (2026-12-14)

Trabajo fuera de las olas, en sesiones aparte, con el visto bueno del dueño en cada commit. Cada arreglo lleva una spec que falla sin él (mutación) y la revisión de `sec-eng`.

**Arreglos:**

- `075c3b6b`: XSS almacenado en los popups de `CoverageMap` (alta). Los nombres de zona y nodo van como texto.
- `98010f93`: INFO-5. Si la sesión se recupera con otra persona u otra empresa, el portal recarga el inicio.
- `271b3f72`: M-1 y M-2. `AuthProvider` vacía las cachés del cliente al cambiar de identidad y al cerrar sesión. El job de importación masiva se guarda con su dueño.
- `13a30b92`: la API entrega el estado y el resultado de una importación masiva solo a quien la lanzó (mismo 404 para lo ajeno).
- `3ba9a622`: el reclamo de las contraseñas temporales se audita, solo con conteos.
- `8839f6e9`: `POST /users/bulk` valida la `Idempotency-Key` (≤128, `[A-Za-z0-9_-]`).
- `f885f7f1` y `3d15e154`: deuda del portal (contadores del menú, bloqueo hasta conocer la identidad, etiquetas por empresa, login en dos pasos pendiente, aviso entre pestañas y descargas de compras por el cliente).
- `3cbac1ff`: el job Integration quita la fuente apt de Microsoft antes de instalar `postgresql-client` (403 en dos corridas).
- Locales, sin push: `8cd68bbc` (arch spec contra `fetch` directo; la clave antigua de etiquetas se descarta), `f9c4b9fd` (los accesos denegados a una importación se auditan, patrón SR-03, sin migración) y `ed95725c` (U5 del Inicio vuelve a 8, commit de la sesión «UI/UX polish»).

**CI:** verde en 49263173525 (`271b3f72`), 49264552918 (`3cbac1ff`), 49273551256 (`13a30b92`), 49288790002 (`3ba9a622`), 49291284933 (`8839f6e9`) y 49293035640 (`3d15e154`). El rojo de 49257699044 (`075c3b6b`) fue `portal-importacion-uisp-live:374`, inestable: pasó en las corridas siguientes sin cambios.

**Estable (runbook §1.3):** de `7fba572e` a `ed95725c`, desde el commit local. Respaldo en `/var/backups/iwana/release-ed95725c/` con checksum. Migración tenant 239 aplicada en `tenant_iwana`; `check-config` y migrador en 0; salud 200 y CA-11 93/93. Las imágenes se reconstruyeron una vez por permisos del clon (`umask 077`); api, worker, web y portal se reiniciaron dos veces. El dueño agregó `TASK_IDEMPOTENCY_SECRET` a `stable.env`.

**Deuda que queda:** contratos `DropPlatformUsersEmailHash` y `DropPiiSha256HashColumns` diferidos; la API anterior no está probada contra el esquema con la 239; sin copia fuera del host.

**No verificado:** acceso desde otro equipo de la LAN; reversión del estable; descargas PDF/ZIP de compras en E2E; CI de los tres commits locales.

## Ola 6a — Retiro mecánico y gate encendido (2026-12-14)

Encargo: `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA6A-v1.0.md` (plan v1.7). Base `d7bc917d`. Bloques B0 → B9 en serie, más tres rondas de arreglo: B3-fix, la ronda tras B8 y la v2.40. Sin commit hasta el visto bueno del dueño.

**E2E fuera del repo.** Las E2E corrieron en una copia del scratchpad: `git archive` más el árbol de trabajo encima y `pnpm install --prefer-offline`. Es el mismo mecanismo de `pnpm prepush`. En ningún bloque se compiló en `apps/*/.next` del repo.

### Antes (B0) → después (B9)

| Paquete         | B0 (suites / tests)   | B9                    | Diferencia                                                                                                                              |
| --------------- | --------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `@iwana/ui`     | 80 / 1014             | 81 / 1023             | +9: `PageHeader` +5, `Dialog` +1, `ShellLayout.capas-inert` +1, `Button` +2                                                             |
| `@iwana/portal` | 519 / 6465, 1 omitido | 515 / 6340, 1 omitido | −125: 8 specs borradas (−132; probaban código retirado o tienen su cobertura en otra spec, según B7), 4 nuevas (+16), 9 casos retirados |
| `@iwana/web`    | 54 / 503              | 54 / 503              | 0                                                                                                                                       |

E2E en la copia, con `--workers=1 --retries=0`:

- **Portal:** B0 corrió 18 specs con 273 pasados. B9 corre 48 specs: 441 pasados, 0 fallidos y 9 omitidos (los de «API real» de `portal-busqueda-global`).
- **Web:** B0 corrió 4 specs con 10 pasados y 1 omitido. B9 corre 12 specs: 105 pasados y 1 omitido (`tenant-create-happy-path`).
- **Estrés:** las 3 specs E2E cambiadas, ×5 con la CPU ×4, dan 95/95 sin flaky.
- **Lint y typecheck:** 0 errores en ui, portal y web.
- **Estáticos:** R4.1, `sync:*:check`, `audit-doc-locations` y cuarentena dan exit 0.
- **Líneas:** en archivos versionados, 1969 agregadas y 7965 quitadas. Los 13 archivos nuevos de código suman 1172 líneas.

**Gate del portal, por regla:**

| Regla                      | B0     | B9     | Meta 6a                              |
| -------------------------- | ------ | ------ | ------------------------------------ |
| `PageHeader` del portal    | 36     | 0      | 0 (archivo borrado)                  |
| `U5:portal-ui-import`      | 20     | 0      | 0 (`portal-ui.tsx` borrado)          |
| `U4:palette-state`         | 56     | 0      | 0                                    |
| `U4:gray`                  | 931    | 383    | 0 fuera de `scheduling/` (383 en 6b) |
| `U4:dark-bg-gray`          | 1      | 0      | —                                    |
| `U1:button` / `U1:table`   | 23 / 4 | 13 / 3 | bajar donde hay primitive            |
| `U2`                       | 11     | 10     | ídem                                 |
| `U5:classname-declared`    | 68     | 2      | solo lo que 6b necesita              |
| `U5:classname-imported`    | 22     | 13     | ídem                                 |
| `U3` (medida)              | 59     | 59     | —                                    |
| `DialogContent` sin `size` | 16     | 0      | 0; modo heredado borrado             |

Notas sobre el gate:

- La línea base del portal solo baja: 0 entradas suben y 52 desaparecen, y el total pasa de 1149 a 437. La web no cambia.
- U6, que es solo medida, baja en el portal (85 → 60) y sube 1 en la web (7 → 8), porque su `PageHeader` local tiene el mismo nombre que el de `@iwana/ui`. Es la fila 14 de la tabla para 6b.
- El encargo partía de 22 `DialogContent` sin `size` y 191 `EmptyState` sin `variant`. Medido en B0, son 16 y 9; el portal tiene 0 de 184 `EmptyState` sin `variant`.
- **ESLint U1/U2** (`no-restricted-syntax` en `eslint.config.js`, con los mismos criterios que el motor): `error` en `apps/web` con 0 hallazgos y `warn` en el portal con 29 (19 U1 y 10 U2, igual que la línea base).

### Qué se hizo

- **B1:** `PageHeader` en `@iwana/ui` con la receta E9, que también usa `ModuleDashboard`. Se migraron 35 importadores y se borró el del portal.
  - Cambio visual aprobado por E9: sin tarjeta y con el `h1` en `text-2xl`. Se regeneraron 12 PNG `chromium-linux`.
- **B2:** Inicio limpio.
  - `ModuleHealthChip` compuesto con primitives.
  - `hasSeriesVariation` vive solo en `shared/metric-sparkline.tsx`, lo que cierra la deuda de `ed95725c`.
- **B3:** `portal-ui.tsx` borrado.
  - `PortalSidePeek` pasa a `OperationalSidePeek`, y su × pasa a llamarse «Cerrar {ticket}».
  - Se crea `ModuleSubnav` con el ajuste P1-1.
  - Se retiraron `PORTAL_MODAL_DRAWER_STATE_EVENT`, su listener, sus helpers y el `MutationObserver` de `SessionRecoveryModal`. `portal-session-recovery` sigue en verde.
- **B3-fix:** no había regresión. El sidebar y el header siguen inertes bajo el panel por `useModalLayerCount` y `useShellContentInert`. Se añadieron pruebas, con mutación.
  - Se pierde un comportamiento: abrir un panel ya no cierra el cajón móvil. §3.6 no lo exige; el orquestador lo acepta.
- **B4:** los grises fuera de `scheduling/` pasan a tokens por rol en 27 archivos. Ningún texto baja de 4,5:1 en claro ni en oscuro: el mínimo es 4,74 en claro y 5,06 en oscuro, medido en navegador.
- **B5:**
  - `size` en los 15 `DialogContent` que no lo tenían, y se borra el modo `structured`.
  - Los 5 diálogos que heredaban 42 rem pasan al ancho de §3.16.
  - Regla ESLint U1/U2.
- **B6:** corrigió dos regresiones de 6a, cada una con mutación.
  - **Velo de «Cuenta creada» (web):** se arregló con `key` por vista en `PlatformUserCreateDialog`.
  - **Foco a `body` al cerrar un panel a 390 px con el cajón abierto:** se arregló en `layer-stack.ts`. La situación se alcanza volviendo por el historial.
- **Tras B8:**
  - `closeLabel` en 5 diálogos donde la × chocaba por subcadena con el botón del pie, y se revirtieron los `exact: true`.
  - Mesa de ayuda tiene un solo `h1` en `PageHeader` en todos los estados. El fallo ya estaba en HEAD.
  - El foco de retorno se prueba con Escape, con la × y con «Atrás», con mutación.
- **v2.40 del contrato:** el dueño eligió «A: fondo opaco (Recomendado)».
  - `softDestructive` en oscuro usa `color-mix` opaco en hover y al pulsar.
  - Medido por píxel en d2, d3 y d4: 5,34 y 4,62. Antes, al pulsar sobre d4 daba 3,84.
  - Tiene una prueba con mutación.

### Decisiones del dueño (2026-12-14)

- `softDestructive`: «A: fondo opaco (Recomendado)». Queda en el contrato como v2.40.
- `EmptyState`: «Pasarlo a 6b (Recomendado)».
  - El modo heredado sigue.
  - `compact` no entra en la v2.40.
  - Los 9 usos de la web van a 6b: `platform-users/page.tsx:227`, `SystemStatusPanel:115`, `LatestTenantsPanel:60`, `RecentActivityPanel:50`, `PlatformUsersArea:61`, `TenantUsageArea:67`, `TenantTrendPanel:129`, `WorkQueuesArea:70` y `TenantStatusDistribution:81`.
  - Propuesta: `variant="block"` con `title`, y `compact` en 7 de ellos.

### Tabla consolidada para 6b (B1-B8, veredicto de `ds-owner`)

| #   | Dónde                                                                                    | Qué falta                                              | Propuesta                                           | Prioridad |
| --- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------- | --------- |
| 1   | `shared/metric-sparkline.tsx`                                                            | `Sparkline` (§3.5bis)                                  | Primitive nuevo; retira el `// atajo`               | P2        |
| 2   | `DashboardClient`, selector de periodo                                                   | Hecho a mano                                           | `SegmentedControl` (cambia el rol ARIA y 3 E2E)     | P2        |
| 3   | `DashboardClient`, `Alert` con enlace                                                    | Acción al lado del texto                               | Variante `Alert action`                             | P3        |
| 4   | Inicio, `EmptyState` sin icono                                                           | `icon` y `title`                                       | Existente, con `compact` si se aprueba              | P3        |
| 5   | `shared/ModuleSubnav.tsx`                                                                | Subnav agrupado y selector móvil                       | Primitive nuevo; retira el `// atajo`               | P2        |
| 6-7 | `inventory/StockIssueCreateModeParts.tsx`                                                | Cabecera, pie fijo y encabezado sin icono              | `FormPage` / `FormActionBar`; retira el `// atajo`  | P2        |
| 8   | `AssuranceTicketDrawer`, `TaskDetailDrawer`, `StockIssueComposer`                        | Peek de 56 rem con `className`                         | `OperationalSidePeek size="xl"`                     | P3        |
| 9   | `CatalogPicker`, `SearchablePicker`, `TimeFieldSelect`                                   | Selectores con búsqueda                                | `Combobox`                                          | P2        |
| 10  | Adjuntos, evidencias, equipos                                                            | Cajas con borde punteado                               | `DropZone`                                          | P3        |
| 11  | `PortalInfoHint`                                                                         | Tooltip invertido                                      | `InfoHint`/`Tooltip`                                | P3        |
| 12  | `RequirementChecklist`                                                                   | Lista con divisor                                      | `ListGroup` (§3.15)                                 | P3        |
| 14  | `apps/web` `PageHeader` local                                                            | U6 por nombre duplicado                                | Consolidar en el de `@iwana/ui`                     | P2        |
| 15  | `AssuranceDashboard`, `SchedulingDashboard`                                              | `ModuleDashboard` sin `actions`                        | Variante aditiva `actions`                          | P2        |
| 16  | `AssuranceClient`, `SubscriberSupportTab`, `OrganizationSettingsClient`, `ConsentsPanel` | Formulario largo en `Dialog lg`, sin pie fijo a 390 px | `FormPage` + `FormActionBar` (§3.36)                | P2        |
| 17  | `scheduling/DispatchDrawerPortal`                                                        | `Dialog placement="end"` como panel                    | `OperationalSidePeek`                               | P3        |
| 18  | `PortalConfirmationDialog`, `ConfirmDialog` local de web                                 | Confirmaciones duplicadas                              | `ConfirmDialog` de `@iwana/ui`                      | P2        |
| 19  | `portal-row-actions`                                                                     | Perdió la píldora suave                                | `TableRowActions` (decide `prod-ux`)                | P3        |
| 20  | `lib/useMediaQuery.ts`, `lib/useMinWidth.ts`                                             | Duplicados                                             | Consolidar                                          | P3        |
| 21  | Paneles del Inicio (P2-2)                                                                | Sin receta de acción de panel                          | Variante `Panel action`                             | P3        |
| 22  | 9 `EmptyState` de la web                                                                 | Ver «Decisiones del dueño»                             | `block` + `title` (+ `compact`)                     | P2        |
| 23  | `operations/ExecutionOrdersToolbar` (P2-5)                                               | 7 filtros apretados a 1280 (sin atribuir a 6a)         | `FilterBar` o ancho mínimo por filtro               | P2        |
| 24  | `restrictedShellClassName`, `interactiveFocusClassName`                                  | 13 importadas y 2 declaradas                           | Variante o primitive que absorba la clase           | P3        |
| 25  | `components/scheduling/`                                                                 | 383 grises, U1 y calendario                            | Agenda (§3.19)                                      | P2        |
| 26  | U1/U2 restantes del portal (13 button, 3 input, 3 table, 10 U2)                          | Nativos sin primitive                                  | Primitives de 6b; con base 0, ESLint pasa a `error` | P2        |
| 27  | `ui-reuse.engine.ts`, regla `U5:portal-ui-import`                                        | Guarda viva con base 0                                 | Retirar o conservar (orquestador)                   | P3        |

La fila 13 de `ds-owner` (el título de la bandeja de Mesa de ayuda) quedó resuelta en la ronda posterior a B8. También van a 6b los P3 de B8:

- alturas desiguales de los paneles del Inicio;
- el placeholder del compositor cortado a 390 px;
- la × pequeña;
- la separación tenue entre cabecera y pie del diálogo en oscuro.

**Atajos nuevos (`// atajo:`):**

- `shared/metric-sparkline.tsx` (filas 1-2);
- `shared/ModuleSubnav.tsx` (fila 5);
- `inventory/StockIssueCreateModeParts.tsx` (filas 6-7);
- el cierre al presionar del contrato de `ModalLayer`, en el código de capas.

**Archivos ajenos:** los 3 de `apps/api/src/modules/crm/**` no se tocaron y no van en el commit.

**Procesos:** ningún agente detuvo procesos ajenos.

**Qué no se verificó y qué riesgo queda:**

- **No verificado:**
  - las 17 `*-live`, `portal-billing-flow` y los 9 omitidos «API real», que se confirman en el CI del push;
  - `pnpm prepush` sobre el commit, que se corre tras el commit local;
  - cobertura ≥ 80 % y `pnpm audit`, sin dependencias nuevas;
  - `boundary-reviewer`, porque no se tocó backend;
  - los PNG `win32`, que no se pueden regenerar en Linux;
  - `softDestructive` medido en un botón inyectado, no dentro de un `Dialog` o una `BulkActionBar` reales.
- **Riesgo:** una `*-live` que dependa de la × «Cerrar» antigua o de la estructura de diálogo retirada; solo se revisó con `rg`.

## Ola 6b1 — Primitives y retiro final del gate (2026-12-14)

Encargo: `docs/prompts/PROMPT-TRANSVERSAL-LENGUAJE-VISUAL-OLA6B-v1.0.md`. Base `bef07f66`. Decisión del dueño: «Borrador primero, apruebo yo (Recomendado)»: nada se construye antes de su visto bueno. Este bloque (B1) lo redacta `ds-owner` y no toca el contrato, el plan, los prompts ni el código.

### Línea base (B0)

| Paquete         | Suites / tests        | Nota                                       |
| --------------- | --------------------- | ------------------------------------------ |
| `@iwana/ui`     | 81 / 1023             | igual que el cierre de 6a                  |
| `@iwana/portal` | 515 / 6340, 1 omitido | igual                                      |
| `@iwana/web`    | 54 / 503              | igual                                      |
| E2E portal      | 44 specs, 411 pasados | en copia fuera del repo                    |
| E2E web         | 12 specs, 105 pasados | más 1 omitido (`tenant-create-happy-path`) |

Gate del portal (coincide exacto con `ui-reuse.baseline.json`): `U1:button` 13, `U1:input` 3, `U1:table` 3, `U2` 10, `U4:gray` 383 (todos en `scheduling/`), `U4:hex` 5, `U4:h-arbitrary` 5, `U5:classname-declared` 2, `U5:classname-imported` 13; medida: `U3` 59 y `U6` 60. Web: `U6` 8, `U3` 4, `U5:classname-imported` 1. ESLint: portal 71 avisos (29 de U1/U2), web 7. `EmptyState` sin `variant`: web 9 de 12, portal 0 de 184. Notas del B0 con `archivo:línea`: `ola6b-b0.md` de la carpeta de notas de la sesión.

### B1 — Borrador v2.41 (aprobado por el dueño el 2026-12-15)

**Aprobada el 2026-12-15, a través del orquestador, y registrada en el contrato** (`docs/specs/2026-12-08-lenguaje-visual-unico-ds-contrato.md`, versión 2.41, nueva §3.41). El borrador de abajo se conserva como trazabilidad; **fe-platform y sr-qa construyen y miden contra el contrato**, no contra este texto. El resto de la v2.41 quedó aprobado como está escrito.

| Decisión                                      | Respuesta del dueño (textual)              | Efecto                                                                                                                                                                        | Se ejecuta en |
| --------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1. Hora (`TimePicker`)                        | «15 en Agenda, 5 en Ajustes (Recomendado)» | Opción B: `step` 15 en la Agenda y 5 en Ajustes; el cierre 23:59 y los valores guardados se conservan y se pueden elegir                                                      | B2, B10       |
| 2. Agenda: visitas guardadas                  | «A: contrato completo (Recomendado)»       | Mes con chips, Semana por hora, Día con carga (`ProgressMeter tone`) y lista agrupada por día en celular; mover y reagendar siguen en «Adopción de flujos»                    | B10, B11      |
| 3. `PageHeader` de web                        | «Sí, las tres (Recomendado)» (A)           | Se usa el de `@iwana/ui` y se borra el de web                                                                                                                                 | B4            |
| 4. Formularios largos en ventana              | «Sí, las tres (Recomendado)» (A)           | Botones al `DialogFooter` en `AssuranceCreateTicketForm` y `ConsentsPanel`                                                                                                    | B4            |
| 5. Acciones de fila de Facturación y Usuarios | «Sí, las tres (Recomendado)» (A)           | Se conserva `PortalRowActions`                                                                                                                                                | —             |
| 6. Cinco archivos de `scheduling/` sin uso    | «Borrarlos (Recomendado)»                  | Se borran con sus 3 specs (918 + 217 líneas); `@iwana/portal` 515 → 512 suites y 6340 → 6336 tests, que se justifican como código sin uso                                     | B11           |
| Orquestador, no del dueño                     | —                                          | Se retira `U5:portal-ui-import`; `Sparkline` sobre el motor de gráficas con medición del chunk en B3 (`[BLOQUEO]` si hay salto o más peso); «Cargar más» como pieza, diferida | B3, B4        |

Al trasladar quedaron dos contradicciones menores con el contrato (`[BLOQUEO]`, contrato §3.41.17): la prop de `Sparkline` (`values` en §4.1 frente a `data` aprobada) y la altura de `ProgressMeter` con tono (6 px en §4.1 frente a los 8 px de `compact`). Y una incoherencia de este borrador: la fila «`ProgressMeter` con tonos» de §6 y de §7 sigue como «descartada» y dice que entra solo con la opción A; con la Decisión 2 (A) **entra** (contrato §3.41.12).

#### 1. Reglas que aplica el borrador

- **Entrada.** Una pieza o variante entra solo si tiene consumidor hoy en portal o web, citado con `archivo:línea`. Lo que no tiene va a la lista de descartadas (§6).
- **Aditiva / no aditiva.** Cada pieza dice si añade sin alterar lo existente (aditiva) o cambia lo que se ve o el comportamiento de algo ya construido (no aditiva), con la lista de pantallas, specs y E2E que toca. Las no aditivas necesitan aviso a fe-platform y sr-qa vía orquestador.
- **Tokens.** Todo valor de marca va por token. Los contrastes de pares que no están en §2.8 llevan el cálculo (relación de luminancias WCAG sobre los valores de `globals.css`).
- **Táctil.** Los objetivos siguen v2.38-v2.39: con puntero grueso 44 px sin que crezca lo visible; con puntero fino, lo que fija §3.2.
- **Reutilizar antes de crear.** Donde el DS ya tiene la pieza, el borrador no crea otra y dice qué cambia.

Hallazgos que cambian el encargo de 6a, verificados en el código:

- `FormPage` y `FormActionBar` **no tienen ningún consumidor de página** en producción (`rg '<FormPage|<FormActionBar'` solo da specs). Solo `FormPageSection` se usa (`SubscriberForm.tsx:531`, `InventoryCatalogDrawer.tsx:756`). La guardia de salida entra con un consumidor real: `apps/web/src/components/settings/PlatformBrandingSettings.tsx:441` (`useLeaveGuard`).
- Fila 8 de 6a dice que tres pantallas usan un peek de 56 rem con `className`. Solo una lo hace: `assurance/AssuranceTicketDrawer.tsx:90` (`size="lg" className="lg:max-w-4xl"`). `TaskDetailDrawer.tsx:55` y `StockIssueLineSidePeek.tsx:225` usan `size="wide"`.
- Fila 3 («`Alert` con acción al lado del texto») ya la cubre `density="compact"` (`Alert.tsx:122`: la acción va a la derecha en compact y en `placement` no inline). No hace falta variante.
- `AssuranceDashboard.tsx:268` es el único `ModuleDashboard` con acción en la cabecera; `SchedulingDashboard.tsx:204` no tiene.
- Todo el gate de U1/U2 del portal se explica con 6 piezas o retiros (§4). Lo que queda tras 6b1 es `ScheduleCalendar.tsx` (4 button, 2 table), que cierra 6b2.
- La Agenda **no mueve visitas guardadas**: las asas y el arrastre son del borrador de una visita nueva, `RescheduleEventDialog` ya no existe y `events.reschedule` no tiene consumidor de UI (§5). El borrador anterior mezclaba eso con 6b2 y se corrigió.
- La «lista agrupada por día» de celular de §3.19 **no existe en el código**; hoy el conmutador se queda con `wrap="scroll"` (v2.36).
- `Dialog`: `DialogFooter` ya queda fijo; el defecto de pie a 390 px existe solo en 3 de los 4 formularios largos, donde los botones están dentro del cuerpo (Decisión 4).

#### 2. Resumen de piezas

| #    | Pieza                                                                                                                                                                              | Aditiva                   | Consumidor que la justifica (muestra)                                                                                                                                                     | Bloque   |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 3.1  | `Combobox` (y `ComboboxMulti`)                                                                                                                                                     | sí; adopción no           | `SearchablePicker.tsx:628`; `PurchaseProductSearch.tsx:152`; `CommercialInterestSection.tsx:239`                                                                                          | B2       |
| 3.2  | `TimePicker`                                                                                                                                                                       | sí; adopción **no**       | `TimeFieldSelect.tsx` (4 usos: `CalendarExceptionsPanel.tsx:108`, `BusinessHoursWeekEditor.tsx:240`, `OperationalEventualitiesPanel.tsx:559`, `VisitRequestRecommendationPanel.tsx:1211`) | B2, B10  |
| 3.3  | `Radio` / `RadioGroup`                                                                                                                                                             | sí                        | `AwardMatrixTable.tsx:168`; `ExecutionOrderProvisioningPanel.tsx:764,774`                                                                                                                 | B2       |
| 3.4  | `Disclosure`                                                                                                                                                                       | sí; adopción **no**       | 7 `<details>` con caja (`StockTransferDialog.tsx:488`, `PlanCatalogFormPeek.tsx:258`, …)                                                                                                  | B2       |
| 3.5  | `Stepper`                                                                                                                                                                          | sí; adopción **no**       | `PurchaseCreateParts.tsx:90`; `StockIssueCreateModeParts.tsx:95`; `CreateTaskSchedulingDialog.tsx:352`; `SubscriberLifecycleDialog.tsx:380`                                               | B2       |
| 3.6  | Guardia de salida (`useLeaveGuard`, `FormPage dirty`) y `FormActionBar summary`                                                                                                    | sí; sin cambio visible    | `PlatformBrandingSettings.tsx:441`; `PurchaseSummaryFooter`, `CreateModeSummaryFooter`                                                                                                    | B2       |
| 3.7  | `EmptyState size="compact"`; retiro del modo heredado                                                                                                                              | compact sí; retiro **no** | 9 usos de web (§3.7)                                                                                                                                                                      | B2, B4   |
| 3.8  | `Sparkline`                                                                                                                                                                        | sí; adopción **no**       | `DashboardClient.tsx:459` vía `shared/metric-sparkline.tsx`                                                                                                                               | B3       |
| 3.9  | `ModuleSubnav` (subida a `@iwana/ui`)                                                                                                                                              | sí                        | `InventoryClient.tsx:2461`; `CommercialTabLayout.tsx:78`                                                                                                                                  | B3       |
| 3.10 | `FileDropzone` (la del contrato §3.35)                                                                                                                                             | sí; adopción **no**       | `BrandingForm.tsx:752`; `ExecutionOrderEvidenceAction.tsx:161`; `MigrationImportsClient.tsx:76`                                                                                           | B3       |
| 3.11 | `InfoHint` (subida 1:1 de `PortalInfoHint`)                                                                                                                                        | sí; sin cambio visible    | 18 archivos del portal                                                                                                                                                                    | B3       |
| 3.12 | Variantes: `ModuleDashboard actions`, `OperationalSidePeek size="xl"`, `TableRow` con foco por código, receta de acción de `Panel`                                                 | sí                        | `AssuranceDashboard.tsx:268`; `AssuranceTicketDrawer.tsx:90`; `SubscribersListClient.tsx:929`; `DashboardTodayAgenda.tsx:48`                                                              | B3       |
| 3.13 | Consolidaciones (`ConfirmDialog`, `PageHeader` web, `useMediaQuery`)                                                                                                               | **no** (web y portal)     | `PlatformBrandingSettings.tsx:856`; 9 importadores de `PageHeader` en web; `ModuleSubnav.tsx:164`                                                                                         | B4       |
| 6b2  | `CalendarGrid`, `EventBlock`, `DragHandle` (solo el borrador de visita nueva), celda de Mes, `TimePicker` en agenda, medidor de carga de Día y lista de celular (según Decisión 2) | **no**                    | `ScheduleCalendar.tsx` (:489, :881, :1010, :1088, :1442)                                                                                                                                  | B10, B11 |

#### 3. Entradas por pieza

##### 3.1 `Combobox` y `ComboboxMulti` (B2)

- **API.** `Combobox<T>`: `value: T | null`, `onValueChange`, `getKey`, `getLabel`, `renderOption?`, `onSearch(query, signal) => Promise<{ items: T[]; hasMore?: boolean }>`, `minChars` (2), `debounceMs` (300), `placeholder`, `disabled`, `invalid`, `readOnly`, `labels` (buscando, vacío, error, reintentar, mínimo de caracteres, «N resultados»), `id` y `aria-describedby` los pone el `FormField`. `ComboboxMulti`: `value: T[]`. Los nombres y los valores por defecto son los de `SearchablePicker.tsx` (`SearchablePickerProps`, `SearchableMultiPickerProps`); `ComboboxMulti` tiene 4 consumidores (`CommercialInterestSection.tsx:239,253`, `CreateContractDialog.tsx:595,604`).
- **Receta.** Campo = `Input` de §3.2 sin cambio. Lista = la superficie y `ListboxOption` de `Select` (§3.10): `rounded-2xl`, sombra de popover, opción activa y elegida como en `Select`. Ancho = el del campo, tope = ancho útil del viewport menos 1 rem. Sin valores nuevos.
- **Estados.** Reposo, foco, hover de opción, activa, elegida, `disabled`, `readOnly`, `invalid`, cargando (`aria-busy`, «Buscando…»), vacío («Sin resultados» y, bajo `minChars`, la pista del mínimo), error de búsqueda (texto y «Reintentar»).
- **Teclado y ARIA.** `role="combobox"` en el `input`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`, `aria-activedescendant`; lista `role="listbox"`, opciones `role="option"` con `aria-selected`. ↓ abre y baja, ↑ sube, Inicio y Fin, Enter elige y cierra, Escape cierra sin cambiar el valor, Tab cierra sin elegir. Una sola región viva `polite` anuncia el recuento tras la búsqueda.
- **390 px y temas.** La lista no pasa del viewport; con puntero grueso la opción mide 44 px. Solo tokens de §3.10, sin `gray-*`.
- **Contraste.** Sin pares nuevos (todo de §3.10 y §2.8).
- **CA.**
  1. Escribir «abc» sin pausa lanza una sola búsqueda tras `debounceMs`, y una consulta nueva cancela la anterior con `AbortSignal`.
  2. Bajo `minChars` no se consulta y se muestra la pista.
  3. ↓ abre y mueve la opción activa; el foco real no sale del `input`.
  4. Escape cierra sin tocar `value`; Tab cierra sin elegir.
  5. El recuento se anuncia una vez por búsqueda en una sola región viva.
  6. Un error de la búsqueda deja el campo editable y ofrece «Reintentar».
  7. Con `invalid`, `aria-invalid` y el borde de error de §3.2.
  8. A 390 px la lista no genera desplazamiento horizontal de la página.
  9. Los 10 CA-PICK de `docs/specs/2026-07-25-searchable-picker-ds-contrato.md` siguen cumpliéndose.
  10. 0 hallazgos `U1` y `U2` en los archivos migrados.
- **Retira.** `shared/CatalogPicker.tsx` **se borra con su spec**: no tiene importador de producción (solo `CatalogPicker.spec.tsx`); elimina 2 `U1:button` (:57, :285), 2 `U1:input` (:122, :332), 3 `U2` (:135, :247, :343) y 1 `U4:h-arbitrary` (:264). `shared/SearchablePicker.tsx` (1174 líneas): 4 `U1:button` (:645, :704, :1060, :1135), 3 `U2` (:198, :628, :1077) y la clase declarada `listboxSurfaceClassName` (:177). `inventory/PurchaseProductSearch.tsx`: 2 `U2` (:152, :204). Los 14 wrappers por recurso (`InventoryItemPicker`, `SupplierPicker`, `OperationsUserPicker`, …) no cambian de API: `SearchablePicker` queda como envoltura delgada de `Combobox` (recomendado) o se borra, a elección de fe-platform.
- **Adopción.** No cambia lo que se ve si se cumplen los CA-PICK. `PurchaseProductSearch` pasa a `Combobox` (`CounterPurchasePanel.tsx:500`, `PurchaseLinesEditor.tsx:196`).

##### 3.2 `TimePicker` (B2; en agenda, B10)

- **API.** `value: string` («HH:mm» o vacío), `onValueChange`, `step` (15 por defecto), `min` y `max` (00:00 y 23:59 por defecto; la lámina de la agenda usa 06:00 a 21:00), `placeholder`, `disabled`, `readOnly`, `invalid`, `id`, `aria-label`, `aria-describedby`, `compact` y `data-testid`. `compact` (sin icono de reloj, chevron pequeño, marcador corto) lo pasa `BusinessHoursWeekEditor.tsx:245`; `dataTestId` lo pasan `BusinessHoursWeekEditor.tsx:254`, `CalendarExceptionsPanel.tsx:116` y `OperationalEventualitiesPanel.tsx:567`: entran los dos, con consumidor. **El `max` siempre es elegible aunque no caiga en paso**: con `step` 15 y `max` 23:59 la lista termina en 23:45 y 23:59, de modo que se conserva el cierre de fin de día que prueban `BusinessHoursWeekEditor.spec.tsx:189` y `TimeFieldSelect.spec.tsx:116` (hoy se llega con las listas de hora y minuto).
- **Receta.** La de §3.19, sin cambio: disparador de §3.2 con la hora en mono y `tabular-nums`; `Popover` de §3.10 `w-36` con un `listbox` y una opción cada `step`; `h-8` (`h-11` con puntero grueso); elegida `primary-100` (oscuro `primary-800/50`) en semibold. Añade dos reglas: (a) **un valor fuera de paso se muestra y se conserva** como opción marcada («09:07»), nunca se redondea sin que la persona elija; (b) «Fin conserva la duración al cambiar Inicio» (§3.19) es del formulario, no del primitive.
- **Estados.** Reposo, hover, foco, abierto, `disabled`, `readOnly`, `invalid`, sin valor.
- **Teclado y ARIA.** Disparador `role="combobox"` con `aria-haspopup="listbox"`, `aria-expanded`, `aria-controls`; opciones `role="option"`. ↓ abre; ↑ ↓; Inicio y Fin; Re Pág y Av Pág ±8 opciones; Escape cierra y devuelve el foco al disparador; Tab cierra.
- **Contraste.** Sin pares nuevos: la opción elegida usa los de §3.19.
- **CA.**
  1. Un solo `listbox` con una opción cada `step` minutos entre `min` y `max`.
  2. ↓ en el disparador abre; Re Pág y Av Pág mueven 8 opciones.
  3. Escape cierra y devuelve el foco al disparador.
  4. Un `value` de 09:07 con `step` 15 aparece marcado y no cambia hasta que se elige otra; con `max` 23:59 se puede elegir 23:59.
  5. La hora se pinta con `tabular-nums` y mono.
  6. Con puntero grueso la opción mide 44 px.
  7. `invalid` pone `aria-invalid`.
  8. 0 hallazgos `U1` y `U2` en los archivos migrados.
- **No aditiva en la adopción.** Cambia lo que ven y hacen los 4 consumidores de `TimeFieldSelect`: de dos listas (hora 0-23 y minuto 0-59) a una sola lista (cada 15 min, o cada 5 en Ajustes según la Decisión 1). Toca `settings/CalendarExceptionsPanel.tsx`, `BusinessHoursWeekEditor.tsx`, `OperationalEventualitiesPanel.tsx`, `scheduling/VisitRequestRecommendationPanel.tsx` y sus specs. **Specs que cambian:** `TimeFieldSelect.spec.tsx` (10 casos; se reemplaza por la del `TimePicker`), `BusinessHoursWeekEditor.spec.tsx` (26 casos; los de :186-189, con el cierre 23:59, y los que abren el diálogo), `CalendarExceptionsPanel.spec.tsx` (12) y las del `OperationalEventualitiesPanel` y `VisitRequestRecommendationPanel` que abran la hora; todas dejan de buscar el `dialog` «Selecciona una hora» y las listas «Hora» y «Minutos». **E2E que cambian (hoy eligen hora en dos listas):** `e2e/tests/portal-settings-calendar.spec.ts:208-221` (`selectTimeFromPicker`, usada en :962 y :969 con 07:00 y 09:00) y `e2e/tests/portal-wfm-scheduling.spec.ts:1964-1981` (`selectManualStartTime`, usada en :1614 con 14:00); pasan a abrir el disparador y elegir una opción «HH:mm» de un solo `listbox`. El nombre del disparador («Hora de inicio», «Lunes, desde») no cambia. **Decisión 1.** Retira `TimeFieldSelect.tsx` (311 líneas): 1 `U1:button` (:283), 2 `U2` (:199, :275) y 1 `U5:classname-imported` (:11).
- **Aparte.** `scheduling/PendingVisitRequestDetailPanel.tsx:371,399` usan `Input type="time"` nativo, y `ScheduleEventForm.tsx:537` y `TaskAgendaStep.tsx:185` un `Select` de horas («Selecciona una hora»); los tres pasan a `TimePicker` en B10 (cambia el selector nativo del navegador y las listas por la lista única).

##### 3.3 `Radio` y `RadioGroup` (B2)

- **API.** `RadioGroup`: `legend` o `aria-label`, `name`, `value`, `onValueChange`, `orientation` (vertical por defecto), `disabled`, `invalid`, `aria-describedby`. `Radio`: `value`, `label?`, `description?`, `disabled`, `aria-label` (obligatorio si no hay `label`, como en la celda de `AwardMatrixTable.tsx:168`). Sin `size`: el área táctil la da v2.38-v2.39.
- **Receta.** Envuelve el `<input type="radio">` nativo (teclado y formularios del navegador intactos) con `appearance-none`. Círculo `size-5`, borde `line-control`, fondo de superficie. Marcado = anillo y disco `size-2.5` del color `iwana-primary` (oscuro `iwana-primary-300`), de modo que **marcado = disco lleno y libre = vacío** (el nativo se lee al revés en oscuro, hallazgo P2-7 de 5a). Foco `ring-2 ring-focus` (token `focus`). Etiqueta `neutral-800` sobre blanco.
- **Estados.** Reposo, hover (fondo `surface-soft` de la etiqueta), foco, marcado, `disabled`, `invalid` (borde de error de §3.2).
- **Teclado y ARIA.** Flechas mueven y marcan dentro del grupo, Tab entra y sale del grupo (comportamiento del navegador). `RadioGroup` es `role="radiogroup"` con su nombre; en `AwardMatrixTable.tsx:114` el `TableRow role="radiogroup"` se conserva.
- **390 px y temas.** El área de 44 px con puntero grueso sale de la etiqueta o de un pseudo-elemento, sin crecer el círculo. Claro y oscuro por tokens.
- **Contraste (cálculo).** Borde `line-control` sobre blanco 3,45 (≥ 3, 1.4.11); sobre `dark-surface-2` 4,61; sobre `dark-surface-3` 4,16. Disco `iwana-primary` sobre blanco 17,32; `iwana-primary-300` sobre `dark-surface-2` 6,67 y sobre `dark-surface-3` 6,02.
- **CA.**
  1. Una sola opción marcada por grupo; las flechas cambian la opción y el valor.
  2. En oscuro, la opción marcada se distingue de la libre con el disco lleno (R3 con captura).
  3. El borde del círculo mide ≥ 3:1 contra su fondo en ambos temas.
  4. Foco visible con `ring-focus`.
  5. Con puntero grueso el área mide ≥ 44 px.
  6. `AwardMatrixTable` ya no importa `interactiveFocusClassName` (:18) ni declara `CELL_RADIO_CLASS_NAME` (:81).
- **Toca.** `inventory/AwardMatrixTable.tsx` y `operations/ExecutionOrderProvisioningPanel.tsx` (fieldset «Dirección IP», 2 radios) y sus specs. `RadioCardGroup` queda como está.

##### 3.4 `Disclosure` (B2)

- **API.** `Disclosure`: `summary: ReactNode`, `description?`, `variant`: `boxed` (por defecto) o `plain`, `defaultOpen?`, `children`. Sin `open` controlado: ningún consumidor lo necesita. Marcado nativo `<details>` y `<summary>`.
- **Receta.** `boxed`: `rounded-2xl border border-line p-4`, título en `neutral-800` semibold, descripción en `neutral-700`, chevron `size-4` que gira 180° al abrir (sin transición con `motion-reduce`). `plain`: sin caja, `summary` como enlace de texto con el mismo chevron. Foco del `summary`: `ring-2 ring-focus` (sustituye al `interactiveFocusClassName` local).
- **Estados.** Cerrado, abierto, hover, foco, `disabled` no aplica (si no se puede abrir, no se pinta).
- **Teclado y ARIA.** Enter y Espacio abren y cierran (nativo). Con puntero grueso el `summary` mide ≥ 44 px.
- **Contraste (cálculo).** Texto `neutral-800` sobre blanco 6,69; chevron `neutral-700` sobre blanco 5,02 (identifica el control con ≥ 3:1). El borde `line` es decorativo y no se exige (1,27 sobre blanco; el control lo identifica el chevron).
- **CA.**
  1. Abre y cierra con Enter y con Espacio.
  2. El `summary` muestra foco visible.
  3. El chevron cambia de dirección con el estado.
  4. A 390 px el contenido no desborda.
  5. 0 `U5:classname-imported` en `PlanCatalogFormPeek.tsx:24`, `PurchaseRequestWorkbenchDrawer.tsx:27` y `BrandingForm.tsx:32`.
- **Adopción (no aditiva: unifica la vista de 7 cajas).** `boxed`: `StockTransferDialog.tsx:488`, `InventoryCreateProductDialog.tsx:550`, `PurchaseRequestWorkbenchDrawer.tsx:238`, `PlanCatalogFormPeek.tsx:258`, `BrandingForm.tsx:673`, `AssuranceClient.tsx:825`, `OnboardingAlerts.tsx:143` («Ver los N pendientes restantes»). Los otros 10 `<details>` (`users/EditUserModal.tsx:640`, `access-control/EffectivePermissionsPanel.tsx:101`, `users/CreateUserModal.tsx:463`, `FiscalDataIncompleteAlert.tsx:48`, `contract-auto-creation-ui.tsx:70`, `MfaSetupForm.tsx:192`, web `PlatformBrandingSettings.tsx:329`, web `PlatformMfaQr.tsx:21`) siguen nativos: no los marca el gate y se van a `plain` en «Adopción de flujos».

##### 3.5 `Stepper` (B2)

- **API.** `steps: { id: string; label: string }[]`, `current: string`, `onStepClick?(id)`, `aria-label`. `onStepClick` solo se invoca para pasos hechos; si falta, ninguno es clicable.
- **Receta.** La que ya fija §3.35 (v2.19, «cierra el riesgo 11»): `nav` con `ol`; «Paso N de M · nombre» siempre visible (`text-sm tabular-nums`); círculo `size-7`; actual `iwana-primary` con texto blanco y `shadow-iwana-active`, `aria-current="step"`; hecho `primary-100` (oscuro `primary-800/50`) con marca; futuro con borde `line-control`; conectores `h-px`; bajo `sm` solo los círculos. El estado va también en texto para el lector («(hecho)», «(pendiente)»). El volver a un paso lo decide la pantalla vía `onStepClick`: «el último paso no admite volver» (§3.35) es regla del asistente, no del primitive.
- **Contraste (cálculo).** Blanco sobre `iwana-primary` 17,32; marca `iwana-primary` sobre `primary-100` 14,12; en oscuro `primary-100` sobre `primary-800/50` (sobre `dark-surface-2`) 11,67; borde de paso futuro `line-control` sobre blanco 3,45 y sobre `dark-surface-2` 4,61; texto de paso futuro `neutral-700` sobre blanco 5,02.
- **CA.**
  1. Siempre existe «Paso N de M · nombre» en texto.
  2. Solo el paso actual lleva `aria-current="step"`.
  3. Un paso futuro no es clicable ni focusable.
  4. El estado de cada paso se anuncia en texto, no solo en color.
  5. Un paso hecho clicable mide ≥ 44 px de área con puntero grueso.
  6. Bajo `sm`, el nombre solo sigue en «Paso N de M».
- **Adopción (no aditiva: cambia 4 indicadores).** `inventory/PurchaseCreateParts.tsx:90` (usado en `PurchaseRequestComposer.tsx:399`, `SupplierFormDrawer.tsx:652,805`), `StockIssueCreateModeParts.tsx:95` (`StockIssueComposer.tsx:1329`), `scheduling/CreateTaskSchedulingDialog.tsx:352` (3 barras con grises), `crm/subscribers/SubscriberLifecycleDialog.tsx:380`. El navegador de fases del workbench (`<nav aria-label="Fase del flujo">`, fila 16 de 5a) se evalúa en B2: si ya es un `nav` con `aria-current="step"`, entra con `onStepClick`.

##### 3.6 Guardia de salida y pie de formulario (B2)

- **Qué existe.** `FormPage`, `FormPageSection` y `FormActionBar` (§3.13). Falta la guardia dentro de `@iwana/ui`: hoy hay dos copias, `apps/web/src/components/settings/useLeaveGuard.ts` (consumidor `PlatformBrandingSettings.tsx:441`) y `shared/PortalDiscardChangesDialog.tsx` (4 drawers de inventario).
- **API.** `useLeaveGuard(dirty: boolean) => { guarded(go: () => void): void; dialog: ReactNode }` en `@iwana/ui`, con `beforeunload` si `dirty`, captura de clic en enlaces internos y el centinela de `popstate` (la mecánica del hook de web). `FormPage` acepta `dirty?: boolean` y lo usa por dentro. «Cancelar» y la navegación por código pasan por `guarded(go)`. Diálogo: `ConfirmDialog` de `@iwana/ui` con `tone="softDestructive"`, «Seguir editando» y «Salir sin guardar» (§3.13).
- **`FormActionBar summary?: ReactNode`.** Resumen previo al envío (título y cifra) sobre las acciones, dentro de la misma región. Consumidores: `inventory/PurchaseCreateParts.tsx:54` (`PurchaseSummaryFooter`) y `StockIssueCreateModeParts.tsx:57` (`CreateModeSummaryFooter`). No se añade `sticky` por prop: el comportamiento de fijarse lo sigue dando `FormPage`; el pie móvil (`PurchaseCaptureFooter`, `CreateModeMobileCaptureFooter`) lo confirma fe-platform contra §3.13 antes de migrar (no lo verifiqué).
- **Encabezados de sección sin icono (fila 6-7).** `StockIssueSectionHeader` y `PurchaseSectionHeader` pasan a `Panel` (título, descripción, `actions`): el eyebrow ya se retiró (decisión B2-1 de la ola 4). No hace falta variante nueva; se retira el `// atajo` de `StockIssueCreateModeParts.tsx:6`.
- **CA.**
  1. Con `dirty`, cerrar la pestaña dispara `beforeunload`.
  2. Con `dirty`, un clic en un enlace interno abre el diálogo y no navega.
  3. «Seguir editando» devuelve el foco al elemento que lo tenía; «Salir sin guardar» navega.
  4. Sin `dirty` no hay diálogo ni escuchas.
  5. El botón «atrás» del navegador pasa por la guardia (aviso a fe-platform: es la parte frágil).
  6. 0 copias de la guardia fuera de `@iwana/ui`.
- **Aditiva en `@iwana/ui`.** La migración de `apps/web` (`useLeaveGuard.ts`, `leave-guard.ts`, `PlatformBrandingSettings.tsx`) y de `PortalDiscardChangesDialog` toca specs y no cambia lo que ve la persona. **Fila 16 (formularios largos):** ver Decisión 4.

##### 3.7 `EmptyState size="compact"` y destino del modo heredado (B2, B4)

- **API.** `size?: 'default' | 'compact'`. `compact`: `py-5` y `gap-2` en `block`; con `icon`, `[&_svg]:size-8`. Nada más cambia.
- **Estados.** Reposo (el vacío no tiene hover ni foco; su acción es un `Button`).
- **Contraste (cálculo).** Título `iwana-primary` sobre blanco 17,32; mensaje `neutral-700` 5,02; icono `neutral-600` sobre blanco 3,45 (decorativo, `aria-hidden`).
- **Modo heredado.** Hoy es el que se usa en los 9 `EmptyState` de web (`platform-users/page.tsx:227`, `SystemStatusPanel:115`, `LatestTenantsPanel:60`, `RecentActivityPanel:50`, `PlatformUsersArea:61`, `TenantUsageArea:67`, `TenantTrendPanel:129`, `WorkQueuesArea:70`, `TenantStatusDistribution:81`) y en 2 specs de `ui`. Con la decisión de 6a («Pasarlo a 6b»): los 9 pasan a `variant="block"` con `title` y `compact` en 7; luego `variant` pasa a ser obligatorio y se borra la rama heredada (`EmptyState.tsx:19-26`, con `text-gray-600` y el `// atajo` de :6). **No aditivo**: rompe el tipo para quien no pase `variant`; web 9 y 2 specs. Los títulos propuestos son los de `ola6a-b8.md`; el copy lo pasa por `system-vocabulary-review` fe-platform.
- **CA.** (1) `compact` reduce el alto vertical sin cambiar la jerarquía de título y mensaje. (2) 0 `EmptyState` sin `variant` en web y portal. (3) `EmptyState.tsx` sin `gray-*`.

##### 3.8 `Sparkline` (B3)

- **API.** `data: readonly number[]`, `aria-hidden` siempre (decorativo: la cifra va en texto en la `MetricCard`). Las reglas de datos de §3.5bis pasan a ser del primitive: sin historial suficiente o sin variación no se pinta línea («Sin historial suficiente», «Sin movimiento en el periodo»); `hasSeriesVariation` se mueve a `@iwana/ui`.
- **Receta.** La de §3.5bis, sin cambio: ancho completo × 32 px, línea de 2 px en `--chart-1`, área del 16 % al 0 %, punto final de 6 px, sin ejes, tooltip ni animación; skeleton `h-8`. Va sobre el motor de gráficas (`@iwana/ui/chart`, ADR-112), que la app carga con `next/dynamic`.
- **Contraste (cálculo).** `--chart-1` es `iwana-primary` en claro (17,32 sobre blanco) y `iwana-primary-300` en oscuro (6,67 sobre `dark-surface-2`); ambos ≥ 3:1 (1.4.11).
- **CA.** (1) Con 2 o más puntos distintos se pinta la línea y el punto final. (2) Con serie plana o corta no se pinta línea y el texto de la tarjeta lo dice. (3) `aria-hidden`. (4) Reserva `h-8` mientras carga (sin salto de diseño). (5) Sin tooltip ni animación. (6) `shared/metric-sparkline.tsx` se borra y su `// atajo` (:11) con él.
- **No aditiva en la adopción** (`DashboardClient.tsx:459`): la línea pasa del SVG propio de 72×28 al ancho completo de la tarjeta. **Riesgo:** la sparkline está sobre el pliegue en las 4 `MetricCard` del Inicio y ahora depende de un chunk cargado con `next/dynamic`; hay que medir el peso y el salto de carga. Si no cumple, la alternativa (SVG propio en `@iwana/ui`) **cambia §3.5bis y ADR-112 y la decide el CTO**, no `ds-owner`.

##### 3.9 `ModuleSubnav` (B3)

- **Qué pasa.** Se sube `shared/ModuleSubnav.tsx` (240 líneas, `// atajo` en :160) a `@iwana/ui` tal cual: grupos con eyebrow (`hideLabel` aditivo), raíl horizontal desde `lg` y selector con `Dialog` bajo `lg`. Sin cambio visible.
- **API.** `groups: { id; label; hideLabel?; items: { id; label; icon? }[] }[]`, `value`, `onValueChange`, `ariaLabel` (los de hoy).
- **Cambio de contrato que sí trae.** Usa el hook `useMediaQuery` unificado (3.13, fila 20) en lugar del de `apps/portal`; en jsdom sin `matchMedia` el valor pasa de `false` a `serverSnapshot` (verdadero en este uso): las specs que no mockean `matchMedia` verán el raíl de escritorio. Verificar las de Inventario y Comercial.
- **Contraste.** Sin pares nuevos: texto activo `iwana-primary` sobre `iwana-surface-soft`, resto como hoy; el icono activo usa `iwana-secondary-700` (4,76 sobre blanco, par de §2.8).
- **CA.** (1) Desde `lg` es un `nav` horizontal con grupos; bajo `lg` un botón «Sección: …» que abre un `Dialog`. (2) El ítem actual lleva `aria-current`. (3) Elegir un ítem en el diálogo lo cierra y devuelve el foco al botón. (4) 0 `U5:classname-imported` y 0 `// atajo`. **Verificar con wcag-audit:** `aria-current="page"` en botones que cambian un panel de la misma página es lo que hay hoy; se conserva, y sr-qa decide si es `true`.
- **Aditiva.** Toca los dos importadores y `ModuleSubnav.spec`.

##### 3.10 `FileDropzone` (B3)

- **Nombre.** El contrato ya la llama `FileDropzone` (§3.35, v2.19, «resuelta como pieza»; la adopta §3.22 y la migración). El plan la nombra `DropZone`; propongo conservar el nombre del contrato.
- **API y receta.** Las de §3.35 sin cambio: `label` con el `<input type="file">` real dentro (`sr-only`), borde punteado `border-2 border-dashed border-line-control` sobre `surface-soft`, «Seleccionar archivo» (`secondary`), «o arrástralo aquí», ayuda con formato y tope. `accept`, `multiple`, `onFiles`, `maxBytes`, `describedBy`, `invalid`. Foco `has-[:focus-visible]:ring-2 ring-focus`; arrastrando, borde y fondo `primary`.
- **Contraste (cálculo).** Borde `line-control` sobre `surface-soft` 3,29 (≥ 3, 1.4.11) y sobre `dark-surface-2` 4,61; ayuda `neutral-800` sobre `surface-soft` 6,36.
- **CA.** (1) El `input` es real, no `hidden`. (2) Teclado: Tab llega, Enter o Espacio abre el selector. (3) Arrastrar marca `data-drag`. (4) `invalid` pone `aria-invalid` y `aria-describedby`. (5) Un archivo mayor que `maxBytes` no se entrega a `onFiles` y se anuncia el error.
- **Consumidores.** Con caja punteada: `settings/BrandingForm.tsx:752`, `operations/ExecutionOrderEvidenceAction.tsx:161`, `ExecutionOrderCloseSection.tsx:179,279`, `settings/migration/MigrationImportsClient.tsx:76`, web `tenants/TenantBrandingForm.tsx:215` y `settings/PlatformBrandingSettings.tsx:276`. Hay 13 `type="file"` en total; los demás (`TicketAttachmentPicker.tsx:34`, `CreateContractDialog.tsx:967`, `DocumentSupportSection.tsx:439`, `SubscriberDocumentsPanel.tsx:938`, `BulkImportUsersModal.tsx:881`, `EvidenceUploadField.tsx:65`, `MigrationUispUserNamesImport.tsx:77`) son flujos y siguen en «Adopción de flujos». Pueden estar bajo la excepción de §4.2 P1 (`input type="file"`) hasta entonces. **No aditiva en la adopción** (BrandingForm y Operaciones cambian la caja).

##### 3.11 `InfoHint` (B3)

- **Qué pasa.** Se sube `shared/PortalInfoHint.tsx` 1:1 a `@iwana/ui` con su nombre del contrato: no es `Tooltip` (el tooltip es hover y foco, no interactivo; esto es un `Popover` que abre con clic o toque, con foco y desplazamiento propios). Mismas props: `label`, `text`, `trigger`, `children`. Misma superficie invertida que `Tooltip`: `iwana-primary` con texto blanco en claro, `iwana-neutral-50` con texto `iwana-primary` en oscuro.
- **Contraste (cálculo).** Blanco sobre `iwana-primary` 17,32; `iwana-primary` sobre `iwana-neutral-50` 16,45.
- **CA.** (1) Abre con clic y con Enter o Espacio y cierra con Escape. (2) El disparador mide 44 px con puntero grueso (hoy `min-h-11 min-w-11`). (3) Dentro de un diálogo modal el contenido se monta en el contenedor del diálogo (`container`). (4) `[overflow-wrap:anywhere]` y tope de ancho al viewport. (5) Los 18 importadores cambian de ruta sin cambiar la vista.
- **Aditiva.** `FormField labelAdornment` (§3.2, v2.38 d.5) ya lo cita por su nombre.

##### 3.12 Variantes aditivas

| Variante                                    | Qué se añade                                                                                                                                                            | Consumidor                                                                                | Aditiva |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------- |
| `ModuleDashboard actions`                   | `actions?: ReactNode` entra en el `PageHeader` junto al selector de periodo. Mueve «Ver todos los casos» fuera de la descripción.                                       | `AssuranceDashboard.tsx:268`                                                              | sí      |
| `OperationalSidePeek size="xl"`             | `md:max-w-[56rem]` (hoy: `default` 32 rem, `wide` y `lg` 48 rem). Quita el `className` (`U3`).                                                                          | `AssuranceTicketDrawer.tsx:90`                                                            | sí      |
| `TableRow` con foco por código              | Si recibe `onActivate` y `tabIndex={-1}`, lleva su contorno `focus-visible` (token `focus`: 17,32 en claro, 6,67 en oscuro). La fila sigue sin ser un tab stop (§3.12). | `SubscribersListClient.tsx:929` (`U5`)                                                    | sí      |
| Receta de acción de `Panel` (fila 21, P2-2) | Una sola: la acción de un panel es `Button variant="link"`, en `actions` (cabecera) o en `footer` (pie). Sin prop nueva. Cambia 3 botones `ghost` a `link`.             | `DashboardTodayAgenda.tsx:48`, `RecentActivityPanel.tsx:65`, `DashboardAreaCards.tsx:452` | receta  |
| `Alert action` (fila 3)                     | **Descartada como variante.** Se usa `density="compact"`, que ya pone la acción a la derecha. Cambia el relleno (12/8 en lugar de 16/12 px) y el icono (16 px).         | `DashboardClient.tsx:723,1123`, `DashboardTodayAgenda.tsx:63`                             | —       |

La excepción de `U5` por foco programático de un contenedor no se resuelve con otra clase: `web/src/components/audit/AuditSummary.tsx:409` (`div tabIndex={-1}` con `interactiveFocusClassName` para enfocar el error) usa la receta que ya fija §3.3 para el foco por código de `Panel` (`titleRef`); fe-platform elige entre `ErrorState` con `ref` o el `Panel`. Con el último consumidor migrado, `interactiveFocusClassName` y `overlayEdgeClassName` salen del barrel (§4.4).

##### 3.13 Consolidaciones (B4)

| Fila | Qué                                                       | Veredicto                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Aditiva |
| ---- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 14   | `PageHeader` local de `apps/web`                          | Se borra `layout/PageHeader.tsx` (usa `Card`, `h1` `text-xl`, `subtitle`) y sus 9 importadores usan el de `@iwana/ui` (sin tarjeta, `text-2xl`, `description`). 6 specs lo mockean y cambian. Es el cambio visual que 6a aprobó (E9) para el portal. **Decisión 3.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | **no**  |
| 18   | `ConfirmDialog` local de web y `PortalConfirmationDialog` | Web: `shared/ConfirmDialog.tsx` se borra (importadores `PlatformBrandingSettings.tsx:856,867`, `PlatformUserCreateDialog.tsx:169`, `UserManagementModal.tsx:752,769`, más su spec). Mapeo: `confirmationText`→`confirmation.text` (más `matchAnnouncement`, obligatorio), `isConfirming`→`loading`, `onCancel`→`onOpenChange(false)`; `confirmationLabel` solo está declarada, ninguna pantalla la pasa. Portal: `PortalConfirmationDialog` (importadores `PortalDiscardChangesDialog`, `use-portal-confirmation`) pasa a `ConfirmDialog`; `confirmVariant`→`tone`, el valor por defecto de cancelar pasa de «Volver» a «Cancelar» (o «Seguir editando» en el descarte) y **se pierde el eyebrow «Confirmación»**, ya retirado por B2-1. | **no**  |
| 20   | `useMediaQuery` y `useMinWidth` del portal                | Un solo `useMediaQuery(query, serverSnapshot)` en `@iwana/ui` (`useSyncExternalStore`). `useMinWidth(n)` desaparece: sus 2 usos (`PurchaseRequestComposer.tsx:130`, `StockIssueComposer.tsx:327`) pasan a `useMediaQuery('(min-width: 768px)', true)`. Hoy `useMediaQuery` sin `matchMedia` devuelve `false` y `useMinWidth` `true`: con un solo hook, el valor sin `matchMedia` es `serverSnapshot`; las specs de Compras y Salidas siguen en escritorio, las de `SubscriberSupportTab.tsx:241` (que pasa `false`) no cambian.                                                                                                                                                                                                          | **no**  |
| 12   | `RequirementChecklist` (lista con divisor)                | **`ListGroup` no entra.** Sería un wrapper sin props; es la composición `ul` con `divide-y` que §4.3 ya permite y que usan 22 sitios más con `divide-line-subtle` (p. ej. `SubscriberVisitsSection.tsx:448`). Se cambia `divide-line` por `divide-line-subtle` en `operations/RequirementChecklist.tsx:323` (carril rápido, token existente; el divisor queda más suave).                                                                                                                                                                                                                                                                                                                                                                | —       |

#### 4. Asignación de los hallazgos de B0

| Hallazgo B0 (`archivo:línea`)                                                                      | Destino                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `U1:button` (1 de los 13) `DropdownUser.tsx:56`                                                    | `Button variant="bare"` dentro de `DropdownMenuTrigger asChild`; también sus 4 `interactiveFocusClassName` (:53, :87, :97, :113)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `U1:button` `SearchablePicker` ×4, `CatalogPicker` ×2, `TimeFieldSelect` ×1                        | `Combobox` (3.1), borrado de `CatalogPicker`, `TimePicker` (3.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `U1:button` `ScheduleCalendar.tsx:1010, :1071, :1333, :1442`                                       | `DragHandle` (×2, solo en el borrador de visita nueva), celda de franja y `EventBlock` de `CalendarGrid` (6b2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `U1:button` `WeeklyTechnicianMatrix.tsx:288` y `U1:table` :143                                     | Se borra el archivo si el dueño aprueba la Decisión 6; si no, se migra con B11                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `U1:input` `SubscriberTagsSettingsClient.tsx:89` (`type="color"`, marcado `[BLOQUEO-DS]`)          | **Excepción** con veredicto de `ds-owner` (un consumidor; sin primitive). Ver tabla de excepciones                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `U1:input` `CatalogPicker.tsx:122, :332`                                                           | Se borra `CatalogPicker`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `U1:table` `ScheduleCalendar.tsx:513, :1225`                                                       | `CalendarGrid` (6b2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `U2` ×10 (`PurchaseProductSearch` 2, `CatalogPicker` 3, `SearchablePicker` 3, `TimeFieldSelect` 2) | `Combobox`, borrado de `CatalogPicker`, `TimePicker`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `U5:classname-declared` `PagePermissionGate.tsx:54` (`restrictedShellClassName`)                   | `Card` + `flex flex-col items-start gap-4 p-6 md:p-8`; solo lo importa `InventoryClient.tsx:42` (uso :2472)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `U5:classname-declared` `SearchablePicker.tsx:177`                                                 | Se va con `Combobox`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `U5:classname-imported` ×13                                                                        | `AdditionalProductsPanel.tsx:38` → `Button asChild variant="link"`; `PlanCatalogFormPeek.tsx:24`, `PurchaseRequestWorkbenchDrawer.tsx:27`, `BrandingForm.tsx:32` → `Disclosure`; `SubscribersListClient.tsx:27` → `TableRow` con foco por código; `SubscriberTicketsSection.tsx:17` → borrar el import sin uso; `SubscriberUpcomingVisitsStrip.tsx:20` → quitar la clase (el `Button ghost` ya trae foco); `AwardMatrixTable.tsx:18` → `Radio`; `InventoryClient.tsx:42` → `Card`; `DropdownUser.tsx` → `Button bare`; `Sidebar.tsx:14` (enlace de versión :218) → `Button asChild variant="bare"`; `SearchablePicker.tsx`, `TimeFieldSelect.tsx:11` → `Combobox`, `TimePicker`. Web `AuditSummary.tsx:23` → §3.12 |
| `U4:hex` `subscriber-tag-ui.ts:7` (`SUBSCRIBER_TAG_DEFAULT_COLOR`)                                 | **Excepción**: dato de usuario, análogo a `Badge dataColor` (el único hex permitido)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `U4:hex` `settings/CoverageMap.tsx:171-172` (4 colores del trazo de Leaflet)                       | **Excepción**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `U4:h-arbitrary` `AssuranceClient.tsx:111` (`h-[540px]`)                                           | `h-135` (escala de espaciado de Tailwind v4: 135 × 4 px = 540 px)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `U4:h-arbitrary` `BrandingForm.tsx:916, :940` (`min-h-[88px]`)                                     | `min-h-22` (22 × 4 px = 88 px)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `U4:h-arbitrary` `ExecutionOrderContractStep.tsx:543` (`h-[70vh]` en el iframe)                    | **Excepción** hasta `AttachmentPreview` (§3.22): `vh` no está en la escala de espaciado                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `U4:h-arbitrary` `CatalogPicker.tsx:264`                                                           | Se borra                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `U4:gray` 383 en `scheduling/`                                                                     | 63 en 4 archivos sin importador (se borran solo con la Decisión 6; si no, se migran con B11) y 320 con la Agenda (6b2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `// atajo` retirables                                                                              | Con sus piezas: `metric-sparkline.tsx:11`, `ModuleSubnav.tsx:160`, `StockIssueCreateModeParts.tsx:6`, `EmptyState.tsx:6`, `PurchaseCreateParts.tsx:10`. Siguen: `FormPage.tsx:131` y `SettingsSectionPanel.tsx:21` (Ajustes), `UserIdentityCard.tsx:12`, `OptionCheckboxCard.tsx:14`, `DeleteUserDialog.tsx:69` (Usuarios): flujos                                                                                                                                                                                                                                                                                                                                                                                 |

**Excepciones propuestas para `ui-reuse.exceptions.json`** (hoy `[]`; cada una con `path`, `rule`, `reason`, `verdict`, `expires`):

| Archivo                                     | Regla            | Motivo y veredicto de `ds-owner`                                                                                                                                                                                                | `expires` sugerido             |
| ------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `crm/subscribers/tags/subscriber-tag-ui.ts` | `U4:hex`         | Color por defecto de una etiqueta que la persona elige: dato de usuario, no color de marca. Aprobada; el texto del chip lo calcula `Badge dataColor` con su regla de contraste.                                                 | 2027-06-30                     |
| `settings/CoverageMap.tsx`                  | `U4:hex`         | Trazo del mapa sobre teselas que son siempre claras en ambos temas: un token por tema rompería el contraste del trazo. Aprobada. **No se calculó** el contraste del trazo contra la tesela (varía): sr-qa lo mide en navegador. | 2027-06-30                     |
| `settings/SubscriberTagsSettingsClient.tsx` | `U1:input`       | `<input type="color">` sin primitive; un solo consumidor. Aprobada (no se crea `ColorField` por un consumidor).                                                                                                                 | 2027-06-30                     |
| `operations/ExecutionOrderContractStep.tsx` | `U4:h-arbitrary` | Alto del visor del PDF en `vh`. Aprobada hasta `AttachmentPreview` (§3.22, «Adopción de flujos»).                                                                                                                               | al cerrar «Adopción de flujos» |

Con esto, tras 6b1 quedan en el portal: `U1:button` 4 y `U1:table` 2 (solo `ScheduleCalendar.tsx`, cierran en B10-B11), `U2` 0, `U4:hex` 0 y `U4:h-arbitrary` 0 (con las 4 excepciones), `U5` 0 y 0. La regla `U5:portal-ui-import` (con base 0 y `portal-ui.tsx` borrado, un import no compila) se retira con `ui-reuse.engine.ts` y su spec: **recomendación para el orquestador (fila 27)**; es una decisión de gate, no de DS.

#### 5. Piezas de 6b2 (§3.19, Agenda)

La receta visual, los 9 estados de `EventBlock`, las medidas y el teclado ya están en §3.19 y no cambian. Este borrador añade la API, la regla de cada cambio visible y los CA.

- **`CalendarGrid` (B10).** `view: 'month' | 'week' | 'day'`, `aria-label` («Agenda del mes», «de la semana por hora», «del día por técnico»), `aria-describedby` a la ayuda de teclado, columnas y filas, `activeCell` y `onActiveCellChange` (roving), `onCellActivate`, `renderCell`. Un solo `role="grid"` por vista con un tab stop. Se monta **desde `md`**. Bajo `md`, §3.19 (v2.36) manda la lista agrupada por día y ocultar el conmutador, **pero solo cuando esa lista exista**; hoy no existe (`SchedulingToolbar.tsx:141` lo dice: `wrap="scroll"`). Qué pasa con ella, en la Decisión 2. Estados: cargando (skeleton), vacío (sin eventos en el rango, con acción «Nueva visita»), error del rango (texto y «Reintentar»).
- **Celda del Mes.** Mínimo `min-h-28`, número del día, **máximo 3 chips y «+n más»**, sin arrastre; Enter o clic abre el día en la vista Día. Cierra A1 (celda de ~370 px, minimétricas cortadas y «Abrir día» repetido): la celda deja de ser un resumen de carga.
  - **Regla que motiva retirar textos.** `ScheduleCalendar.spec.tsx` exige «Responsables» y «Ventana operativa» (:163-164, :318-319), «Abrir día jueves 5 junio» (:168, :508, :527) y su ausencia en días sin carga (:489-528). Esos textos viven en `MonthAgenda` (:489-:641), que pinta contador, `ProgressMeter`, responsables, ventana y «Abrir día» por celda. §3.19 define el Mes como rejilla 6×7 con chips, y la decisión B1 de la ola 4 («Mes sin tinte: aceptar») ya apartó el resumen de carga. Las 3 expresiones desaparecen del Mes y de la Semana (`WeekAgenda` las pinta igual: :690-:750). **Qué se pierde y dónde queda cada dato (comprobado en el código; Día hoy no tiene medidor de carga, el único `ProgressMeter` de la Agenda está en Mes :588 y Semana :736):**

| Dato que hoy se ve en Mes y Semana                                                             | Con la opción A de la Decisión 2                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Responsables (`getDayAssignedCount`: técnicos distintos con visitas ese día)                   | Mes y Semana: **se pierde la cifra**. Día: se ve una fila por técnico con «N eventos»; contar filas es hacerlo a ojo                                                                                                                          |
| Ventana operativa (`getDayTimeCoverageLabel`: primera y última hora del día)                   | Mes y Semana: **se pierde**. Día: se ve en la rejilla (primer y último bloque), sin texto                                                                                                                                                     |
| Carga (`getMonthDayLoadPercent`: % por cantidad de eventos sobre `HIGH_DENSITY_DAY_THRESHOLD`) | Mes y Semana: **se pierde**. Día: **entra un medidor distinto**, por técnico y en horas («X,X h de 8,0 h», §3.19), que hoy no existe. No es el mismo dato (cantidad frente a horas)                                                           |
| Tareas por asignar (`getDayUnassignedCount`: eventos del día sin técnico)                      | **No se pierde nada.** `assigned_user_id` es obligatorio (`schedule-event.entity.ts:83`, `create-schedule-event.dto.ts:44`): la cifra siempre es 0. Las solicitudes por agendar siguen en `PendingVisitsRail` (comprobado por el orquestador) |
| «Abrir día» (botón por celda)                                                                  | Lo sustituye abrir el día desde la celda del Mes y desde el encabezado de la columna en Semana, con el mismo nombre accesible (ver E2E en «No aditiva», abajo)                                                                                |

- **`EventBlock` (B10).** Los 9 estados de §3.19: relleno tintado, barra de 4 px, icono y nombre (cierra A4: «Programada» como píldora sólida). `props`: `state`, `title`, `time`, `technician?`, `compact` (chip del Mes), `selected`. Los pares de contraste por estado son los de la tabla de §3.19 (el más justo, barra de «Programada», 3,18:1; ya aprobado). Reemplaza `getDayEventBlockClass` y el `<button>` de :1442.
- **Alcance de 6b2: la Agenda no mueve visitas guardadas.** Verificado: los `onPointerDown` de :1018, :1025 y :1079 son de `DailyDraftBlock` (:881), el **borrador de una visita nueva** (`dailyDraft`). El bloque de una visita guardada (:1442) es un `button` que abre el detalle y no se arrastra. No existe «Reagendar» en la UI: `RescheduleEventDialog` se eliminó en la ola 4 (aprobación del dueño) y `events.reschedule` de `lib/api-client.ts:5005` no tiene ningún consumidor (`rg 'reschedule\(|RescheduleEventDialog|Reagendar'` en `apps/portal/src` y `e2e` no da nada fuera de esa definición). Mover o reagendar una visita guardada, «Alt + flechas sobre un bloque», «⋯ → Reagendar», el toast con «Deshacer» y la confirmación por choque son un **flujo nuevo** y pasan a «Adopción de flujos». 6b2 solo cubre el borrador.
- **`DragHandle` (B10), solo sobre el borrador.** Asa de redimensionar al inicio y al final del borrador. Sustituye los `<button>` de :1010 y :1071, que hoy son focusables, tienen nombre («Ajustar inicio del borrador») y no hacen nada con el teclado (defecto).
  - **Asa y tacto, sin cambiar §3.19.** §3.19 dice «el tacto no arrastra (en ningún ancho)» y fija un asa de 8 px. El borrador anterior pedía 44 px con puntero grueso, lo que contradecía eso. Se corrige: el asa mide **8 px** como en §3.19, se pinta y opera **solo con puntero fino** (`pointer-fine`) y con puntero grueso no se pinta. Como el tacto no arrastra, el asa no es un objetivo táctil y no le aplica el 44 px de v2.38-v2.39. Es `aria-hidden` y `tabIndex={-1}`: el nombre y la operación por teclado no van en el asa (están en el borrador, abajo).
  - **Cambio visible (NA).** Hoy el tacto sí arrastra el borrador: `DailyDraftBlock` usa `onPointerDown` sin distinguir el tipo de puntero (`rg pointerType` en `ScheduleCalendar.tsx` no da nada). Con el borrador, quien usa tacto deja de poder mover y estirar el borrador con el dedo.
  - **Cómo ajusta el borrador quien usa tacto o teclado.** (a) Ningún formulario edita el borrador: `setDailyDraft` solo lo llaman el calendario, descartar y confirmar (`SchedulingClient.tsx:405-465`), y el diálogo de confirmación no cambia la hora. La alternativa de puntero único (2.5.7) es quitar el borrador y programar la misma solicitud desde su panel, con técnico, fecha, «Hora de inicio» y duración (`VisitRequestRecommendationPanel.tsx:868-1213`), como hoy (comprobado por el orquestador). (b) Con el foco en el borrador (pasa a ser un `group` con `tabIndex={0}`, nombre «{título}, {inicio} a {fin}» y `aria-keyshortcuts`): Alt + ← → lo mueve 30 min, Alt + ↑ ↓ cambia de técnico, Alt + Mayús + ← → cambia la duración en pasos de 30 min. Se apoya en `moveDailyDraftToTime` y en `onDailyDraftChange`, que ya existen, y anuncia el nuevo horario en la región viva. «Confirmar agenda» y «Quitar borrador» siguen como hoy.
- **`TimePicker` en la agenda (B10).** 3.2. Cierra la fila 4 del [BLOQUEO-DS] de la ola 4.
- **`CalendarToolbar` (B11).** Sin pieza: `SchedulingToolbar.tsx` ya lo compone con `SegmentedControl aria-label="Vista de agenda"` y `DatePicker`. Aclaración: el orden de las vistas del código es Día, Lista, Semana, Mes y el de §3.19 es Día, Semana, Mes, Lista; B11 lo alinea al contrato.
- **Semana (B11).** Hoy es una lista de tarjetas por día (`WeekAgenda`, :662); §3.19 pide `TimeGrid` de 7 columnas por hora. Es el cambio visible mayor de 6b2. **Decisión 2.**
- **Carga por técnico en Día y `ProgressMeter` con tono (B10, con las opciones A y B de la Decisión 2).** §3.19 pide bajo el nombre del técnico un `ProgressMeter` y «X,X h de 8,0 h» (capacidad 8 h; las canceladas no cuentan), y sobre 8 h tono `error`, «· sobrecarga» y `aria-valuetext` «sobre la capacidad». Hoy Día muestra solo «N eventos · Cruce» y el primitive no tiene tono. **Decisión coherente:** si el dueño elige A o B, Día con carga entra en 6b2, hay consumidor y `ProgressMeter` recibe `tone?: 'default' | 'error'` y `valueText?` (aditivo). Si elige C, no entra, y el medidor de carga de Día (y su tono) queda como **parte de §3.19 que sigue sin cumplirse**, dicho en el informe de cierre. Contraste del tono (cálculo, sobre la pista con borde `line-control` del primitive): relleno `error-600` en claro, 4,23 sobre la pista `neutral-200` y 5,38 sobre blanco; relleno `error-400` en oscuro, 4,75 sobre la pista `dark-surface-4` y 5,98 sobre `dark-surface-2`. Con `error-500` no sirve en claro (2,77 sobre la pista). El texto «sobrecarga» y el `aria-valuetext` evitan que el color sea la única señal.
- **Lista agrupada por día en celular (B11, solo con la opción A).** No existe en el código (`SchedulingToolbar.tsx:141`). Se construye en B11 con la receta de §3.19, fila «Celular»: por día un `h3` con el día, `Badge` «Hoy» y festivo; por visita, la hora de inicio y fin (mono, 48 px) a la izquierda y una tarjeta `EventBlock` con «técnico · tipo · estado» en texto, que abre el detalle; «Sin visitas.» si no hay; la semana omite sábado y domingo sin visitas. Sin el botón «⋯»: sus acciones de §3.19 son «Reagendar» (flujo que no existe) y «Cancelar visita» (no hay ese texto en la UI: tampoco es 6b). Con la lista, el conmutador «Vista de agenda» se oculta bajo `md`; sin ella se queda con `wrap="scroll"` (v2.36), que es lo que hay hoy. Cambio visible para quien usa la agenda en celular: pierde las vistas Día y Mes.
- **Archivos de `scheduling/` sin importador.** `WeeklyTechnicianMatrix.tsx` (469 líneas), `TechnicianLoadStrip.tsx`, `TechnicianWorkList.tsx`, `SchedulingOverview.tsx` y `SchedulingAlertRail.tsx` (solo lo importa el anterior) **no tienen importador de producción** (confirmado también por el orquestador) y suman 63 de los 383 grises. El encargo del dueño nombra `WeeklyTechnicianMatrix` como pieza que se adopta (B11) y se captura (B8b): **borrarlos cambia el alcance aprobado**, así que no lo propongo como veredicto de DS sino como **Decisión 6**. La fila 3 del [BLOQUEO-DS] («`fixedHead` con `max-h` por prop») no tiene consumidor y no entra.
- **No aditiva: «Abrir día».** `e2e/tests/portal-wfm-scheduling.spec.ts:2042-2061` («admin deriva desde Semana y Mes hacia Día con Abrir día») entra a Día desde Semana y desde Mes con `getByRole('button', { name: /Abrir día/i }).first()`. La regla que motiva el cambio es §3.19: en Mes, «+n más» y Enter o Espacio en la celda abren el día; en Semana lo abre el encabezado de la columna. Para no tocar ese E2E, el control que abre el día en la celda del Mes y en el encabezado de la columna de la Semana conserva el nombre accesible «Abrir día {día completo}» (hoy el número del día usa «Abrir el detalle del {día}», que no coincide con la expresión). Lo que sí cambia: `ScheduleCalendar.spec.tsx` (:168, :508, :527 y los negativos de :489-528) y el E2E se vuelve a correr. Es no aditiva por esto y por los textos retirados.
- **CA (6b2).**
  1. Un solo `role="grid"` por vista, con un solo tab stop (roving) y `aria-describedby` a la ayuda.
  2. En Mes, una celda con 5 eventos muestra 3 chips y «+2 más»; ninguna celda supera `min-h-28` por contenido.
  3. Con el foco en el borrador, Alt + ← → lo mueve 30 min y Alt + Mayús + ← → cambia su duración; el nuevo horario se anuncia en la región viva.
  4. Sin arrastrar, la misma solicitud se programa desde su panel con técnico, fecha, hora y duración (alternativa de tacto y de puntero único).
  5. Las asas miden 8 px, no reciben foco, no se anuncian y no se pintan con puntero grueso; el tacto no arrastra el borrador.
  6. Cada estado de `EventBlock` se distingue por barra, icono y texto, no solo por color (R3 en ambos temas).
  7. Con la opción A: bajo `md` no hay rejilla ni conmutador y está la lista agrupada por día. Con B o C: el conmutador sigue con `wrap="scroll"` y no hay lista.
  8. Con las opciones A y B: cada técnico de Día muestra «X,X h de 8,0 h»; con más de 8 h, el relleno es `error`, el texto dice «sobrecarga» y `aria-valuetext` «sobre la capacidad».
  9. El control que abre el día conserva el nombre «Abrir día …» y `portal-wfm-scheduling.spec.ts:2042` pasa sin cambios.
  10. 0 `U1` en `scheduling/` y 0 `U4:gray` fuera de las excepciones que el orquestador fije.

#### 6. Descartadas sin consumidor (para «Adopción de flujos»)

| Pieza                                                                                                                                                          | Motivo                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SecretOnceNotice`, `MfaEnrollmentSteps`, `DeadlineIndicator`, editor de permisos                                                                              | Sin consumidor en portal ni web hoy: son flujos que se construyen con su pantalla                                                                                                                                                                                                                                                                      |
| `ListGroup`                                                                                                                                                    | Wrapper sin props; composición nativa permitida por §4.3 (ver 3.13, fila 12)                                                                                                                                                                                                                                                                           |
| `ProgressMeter` con tonos                                                                                                                                      | Los 6 usos de hoy (`expedientes/[id]/page.tsx:1255`, `Ipv4NetworkCatalogClient.tsx:412`, `StockLocationsMatrix.tsx:510`, `ExpedienteHeader.tsx:104`, `ScheduleCalendar.tsx:588,736`) no piden tono. **Solo entra con la opción A de la Decisión 2** (medidor de carga de Día, §5); con B o C, la carga de Día con tono `error` sigue sin cumplir §3.19 |
| «Cargar más» por cursor como pieza                                                                                                                             | Hay ~12 sitios (`UsersTable.tsx:585`, `AssuranceTicketsTable.tsx:556`, web `TenantsTable.tsx:514`, …) que ya componen `Button`; sin hallazgo del gate. `OperationsLoadMore.tsx` y `TableResultsStrip` cubren el patrón. Se extrae en «Adopción de flujos» si el orquestador la quiere                                                                  |
| `Panel` con eyebrow                                                                                                                                            | Eyebrow retirado (decisión B2-1 de la ola 4)                                                                                                                                                                                                                                                                                                           |
| `Alert` con título y descripción por defecto (`BillingNotice`)                                                                                                 | `BillingNotice` es una composición de `Alert`; un icono por defecto cambiaría ~425 usos (no aditivo)                                                                                                                                                                                                                                                   |
| Barra de selección con acciones de formulario; fila sin variante de selección                                                                                  | `Card variant="soft"` compuesta (§4.3); sin consumidor nuevo                                                                                                                                                                                                                                                                                           |
| `DataList` de render único con slot de edición                                                                                                                 | Depende de prod-ux (qué edición móvil); duplica texto en jsdom                                                                                                                                                                                                                                                                                         |
| Acciones de fila de §3.23 (menú «⋯», PDF con zoom)                                                                                                             | `AttachmentPreview` sin consumidor aprobado; ver Decisión 5                                                                                                                                                                                                                                                                                            |
| Mover y reagendar visitas guardadas (Alt + flechas sobre un bloque, «⋯ → Reagendar», toast «Deshacer», confirmación por choque, arrastre de bloques guardados) | Flujo nuevo: no existe en la UI (`RescheduleEventDialog` eliminado en la ola 4; `events.reschedule` sin consumidor); 6b no cambia flujos                                                                                                                                                                                                               |
| `fixedHead` con `max-h` por prop; `FilterBar`                                                                                                                  | Un consumidor cada uno (matriz borrada; `ExecutionOrdersToolbar`, fila 23: ajuste local de layout)                                                                                                                                                                                                                                                     |

#### 7. Trazabilidad con 6a (filas 1-27) y con las primitives de 5a

| Fila de 6a / pieza de 5a                                        | Destino en v2.41                                                                                                                                                                                                                                                               | Bloque   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 1 `Sparkline`                                                   | 3.8                                                                                                                                                                                                                                                                            | B3       |
| 2 selector de periodo del Inicio                                | `SegmentedControl` (`DashboardClient.tsx:1721-1737`); **no aditiva**: pasa de `role="group"` y `aria-pressed` a `radiogroup` y `radio`, y toca `e2e/tests/portal-dashboard-empresa.spec.ts:1320, :1330, :1559` y `DashboardClient.spec.tsx:476`; 4 opciones (máximo 5 de §3.9) | B3       |
| 3 `Alert action`                                                | Descartada: `density="compact"` (3.12)                                                                                                                                                                                                                                         | B3       |
| 4 `EmptyState` sin icono del Inicio                             | `EmptyState` existente (`icon` y `title` opcionales) y `compact` (3.7)                                                                                                                                                                                                         | B3       |
| 5 `ModuleSubnav`                                                | 3.9                                                                                                                                                                                                                                                                            | B3       |
| 6-7 `StockIssueCreateModeParts`                                 | `Panel` y `FormActionBar summary` (3.6); retira el `// atajo`                                                                                                                                                                                                                  | B2       |
| 8 peek de 56 rem                                                | `OperationalSidePeek size="xl"` (un solo consumidor, no tres)                                                                                                                                                                                                                  | B3       |
| 9 `CatalogPicker`, `SearchablePicker`, `TimeFieldSelect`        | 3.1 y 3.2; `CatalogPicker` se borra                                                                                                                                                                                                                                            | B2       |
| 10 cajas punteadas                                              | `FileDropzone` (3.10)                                                                                                                                                                                                                                                          | B3       |
| 11 `PortalInfoHint`                                             | `InfoHint` (3.11)                                                                                                                                                                                                                                                              | B3       |
| 12 `RequirementChecklist`                                       | `ListGroup` no entra; `divide-line-subtle` (3.13)                                                                                                                                                                                                                              | B3       |
| 13 título de la bandeja de Mesa de ayuda                        | Resuelta tras B8 de 6a                                                                                                                                                                                                                                                         | —        |
| 14 `PageHeader` de web                                          | 3.13; Decisión 3                                                                                                                                                                                                                                                               | B4       |
| 15 `ModuleDashboard actions`                                    | 3.12 (solo `AssuranceDashboard`)                                                                                                                                                                                                                                               | B3       |
| 16 formularios largos en `Dialog lg`                            | Decisión 4                                                                                                                                                                                                                                                                     | B2       |
| 17 `DispatchDrawerPortal`                                       | `OperationalSidePeek` (consumidores `VisitRequestRecommendationPanel.tsx`, `PendingVisitRequestDetailPanel.tsx`); no lo leí a fondo                                                                                                                                            | B11      |
| 18 confirmaciones duplicadas                                    | 3.13                                                                                                                                                                                                                                                                           | B4       |
| 19 `portal-row-actions`                                         | Decisión 5                                                                                                                                                                                                                                                                     | B4       |
| 20 `useMediaQuery` y `useMinWidth`                              | 3.13                                                                                                                                                                                                                                                                           | B4       |
| 21 acción de panel                                              | Receta de `Panel` (3.12)                                                                                                                                                                                                                                                       | B3       |
| 22 9 `EmptyState` de web                                        | 3.7                                                                                                                                                                                                                                                                            | B4       |
| 23 `ExecutionOrdersToolbar`                                     | Sin pieza (un consumidor): ajuste local de layout, p. ej. quitar `xl:flex-nowrap` (:143) y fijar un mínimo por campo. No comparé contra HEAD y no verifiqué la causa                                                                                                           | B4       |
| 24 `restrictedShellClassName`, `interactiveFocusClassName`      | §4 (tabla de hallazgos de B0)                                                                                                                                                                                                                                                  | B2, B3   |
| 25 `scheduling/`                                                | §5; Decisiones 2 y 6                                                                                                                                                                                                                                                           | B10, B11 |
| 26 U1 y U2 restantes                                            | §4; ESLint pasa a `error` en B5 con base 0, salvo `scheduling/` hasta B11                                                                                                                                                                                                      | B2-B5    |
| 27 `U5:portal-ui-import`                                        | Retirar (recomendación al orquestador)                                                                                                                                                                                                                                         | B4       |
| P3 de B8: alturas desiguales de los paneles del Inicio          | Ajuste local (`h-full` en la rejilla); sin pieza                                                                                                                                                                                                                               | B4       |
| P3 de B8: placeholder del compositor cortado a 390 px           | Copy más corto, con `system-vocabulary-review` y `design:ux-copy`; sin pieza                                                                                                                                                                                                   | B4       |
| P3 de B8: × pequeña                                             | **Sin dato** para el veredicto: si mide menos de 44 px con puntero grueso es un defecto de v2.39; si son 32 px con puntero fino es la receta                                                                                                                                   | B4       |
| P3 de B8: separación tenue cabecera y pie del diálogo en oscuro | Se conserva: el separador es decorativo y 1.4.11 no lo exige. Cambiarlo cambia todos los diálogos y lo decide el dueño si lo quiere                                                                                                                                            | —        |
| 5a: `Radio`/`RadioGroup`                                        | 3.3                                                                                                                                                                                                                                                                            | B2       |
| 5a: divulgación `<details>`                                     | 3.4                                                                                                                                                                                                                                                                            | B2       |
| 5a: `Combobox`                                                  | 3.1                                                                                                                                                                                                                                                                            | B2       |
| 5a: subnav agrupado                                             | 3.9                                                                                                                                                                                                                                                                            | B3       |
| 5a: `Stepper`                                                   | 3.5                                                                                                                                                                                                                                                                            | B2       |
| 5a: «Cargar más» por cursor                                     | Descartada (§6)                                                                                                                                                                                                                                                                | —        |
| 5a: `Panel` con eyebrow                                         | Descartada (§6)                                                                                                                                                                                                                                                                | —        |
| 5a: `Alert` con título y descripción (`BillingNotice`)          | Descartada (§6)                                                                                                                                                                                                                                                                | —        |
| 5a: barra de selección con acciones de formulario               | Descartada (§6)                                                                                                                                                                                                                                                                | —        |
| 5a: `ProgressMeter` con tonos                                   | Descartada (§6)                                                                                                                                                                                                                                                                | —        |
| 5a: `DataList` de render único; fila sin variante de selección  | Descartadas (§6)                                                                                                                                                                                                                                                               | —        |
| 5a: acciones de fila §3.23                                      | Decisión 5                                                                                                                                                                                                                                                                     | —        |
| 5a: `TimePicker`                                                | 3.2 y 5                                                                                                                                                                                                                                                                        | B2, B10  |

#### 8. Decisiones para el dueño

**Decisión 1. Precisión de la hora en Ajustes y en la Agenda (`TimePicker`).** Hoy se elige la hora y el minuto de 0 a 59 en dos listas; §3.19 manda una lista cada 15 minutos.

En todas las opciones el cierre de fin de día se conserva: el `max` (23:59) es siempre elegible aunque no caiga en paso (3.2), y un valor guardado fuera de paso (09:07) se muestra y se conserva. Cambian los mismos E2E y specs en cualquiera (3.2). Hoy se puede guardar un horario de Ajustes con cualquier minuto; con 15 min esa precisión se pierde para elegir, no para lo ya guardado.

- **A. 15 min en todo.** Una sola lista, como el contrato. En Ajustes ya no se elige, por ejemplo, 17:50.
- **B. 15 min en la Agenda y 5 min en Ajustes (recomendada).** La Agenda cumple §3.19 y Ajustes no pierde precisión (la lista tiene 12 opciones por hora). Es el mismo primitive con otro `step`, y tiene consumidor en las dos formas.
- **C. Conservar las dos listas actuales.** No se construye `TimePicker`; la agenda no cumple §3.19 y `TimeFieldSelect` queda con su `U1` y sus 2 `U2`.

**Decisión 2. Agenda: cómo se ven las visitas guardadas.** Alcance: solo la vista; no se mueven ni reagendan visitas (§5). Hoy el Mes y la Semana son un resumen de carga por día (contador, barra, responsables, ventana, tareas por asignar, «Abrir día»), Día no tiene medidor de carga y en celular las cuatro vistas se quedan en una fila desplazable. §3.19 define: Mes con hasta 3 chips y «+n más», Semana como rejilla por hora, Día con «X,X h de 8,0 h» por técnico y, en celular, una lista agrupada por día que no existe.

- **A. Contrato completo (recomendada).** Mes con chips, Semana con rejilla horaria, Día con medidor de carga (con `ProgressMeter tone`), y en celular la lista agrupada por día sin conmutador. Se pierde: responsables y ventana operativa como cifras (tabla de §5), el arrastre táctil del borrador en Día (también con B, por §3.19), la carga por cantidad de Mes y Semana (Día trae la de horas), y las vistas Día y Mes en celular. Retira 3 textos que exigen specs y cambia 1 E2E de «Abrir día» (se conserva su nombre).
- **B. Solo Mes con chips y Día con carga.** La Semana sigue como lista; el celular sigue con el conmutador desplazable. Corrige A1 y deja sin cumplir la rejilla de Semana y la lista de celular.
- **C. Conservar Mes y Semana** y solo acotar la altura de la celda del Mes (A1). No hay medidor en Día ni `ProgressMeter` con tono: siguen sin cumplir §3.19 el Mes con chips, la Semana, la carga de Día y la lista de celular; `U1:table` y `U1:button` de `ScheduleCalendar.tsx` no llegan a 0.

**Decisión 3. `PageHeader` de la consola de plataforma (web).** Los 9 encabezados de web son una tarjeta con `h1` de 20 px; el de `@iwana/ui` va sin tarjeta y con `h1` de 24 px, como ya lo aprobó E9 para el portal.

- **A. Usar el de `@iwana/ui` (recomendada).** Una sola cabecera en todo el sistema; elimina el duplicado que marca `U6`.
- **B. Conservar la tarjeta en web** y renombrarla para que no choque. Dos cabeceras distintas para la misma pieza.

**Decisión 4. Formularios largos en ventana (fila 16).** Revisé `Dialog.tsx` y los 4 consumidores (lectura de código, sin navegador): `DialogContent` es una columna `flex` con `max-h` y `overflow-hidden`, `DialogBody` es la región que se desplaza (`min-h-0 flex-1 overflow-y-auto`) y `DialogFooter` es `shrink-0`, así que **un `DialogFooter` queda siempre fijo**. El defecto existe en 3 de los 4: `OrganizationSettingsClient.tsx:948-1157` ya usa `DialogFooter` (:199-208) dentro de un `form` `flex min-h-0 flex-1 flex-col`, sin defecto. En cambio `AssuranceClient.tsx:918` y `SubscriberSupportTab.tsx:778` (los dos con `AssuranceCreateTicketForm`, botones en :670-673) y `ConsentsPanel.tsx:566` (botones en :647-:668) ponen «Cancelar» y el botón principal **dentro del cuerpo desplazable**, y con 390 px quedan fuera de pantalla hasta bajar.

- **A. Dejarlos como ventana y mover los botones al `DialogFooter` en los 3 (recomendada).** Mismo patrón que `OrganizationSettingsClient`; sin cambiar rutas ni E2E. Es un arreglo local de fe-platform en `AssuranceCreateTicketForm` (que cubre 2 pantallas) y `ConsentsPanel`; no cambia el DS.
- **B. Pasarlos a página con `FormPage` y guardia.** Es el criterio de §3.16 para más de ~6 campos; implica ruta nueva, navegación y cambios en E2E de 4 pantallas. `FormPage` no tiene hoy ningún consumidor de página.
- **C. Diferirlos a «Adopción de flujos».**

**Decisión 5. Acciones de fila de Facturación y Usuarios (fila 19).** `PortalRowActions` y `PortalRowIconButton` (`UsersTable.tsx:44`, `BillingDocumentTable.tsx:59`, `BillingPaymentsClient.tsx:30`) son botones de icono con tooltip en la fila. `TableRowActions` de `@iwana/ui` es una acción visible más un menú «⋯» (§3.12/§3.23).

- **A. Conservar lo actual (recomendada).** Sin hallazgo del gate; no cambia ningún flujo. Con `prod-ux` si pide el menú.
- **B. Pasar a `TableRowActions`.** Cambia lo que se ve y cómo se llega a cada acción en 3 pantallas, y sus E2E (no los conté).
- **C. Subir `PortalRowActions` a `@iwana/ui` tal cual**, como pieza de acciones de icono.

**Decisión 6. Cinco archivos de `scheduling/` que ninguna pantalla importa.** `WeeklyTechnicianMatrix.tsx`, `TechnicianLoadStrip.tsx`, `TechnicianWorkList.tsx`, `SchedulingOverview.tsx` y `SchedulingAlertRail.tsx` no tienen importador de producción (comprobado por el orquestador y por mí; `rg` por nombre no da nada fuera de ellos y de sus specs). El encargo del dueño nombra `WeeklyTechnicianMatrix` como pieza que se adopta (B11) y se captura (B8b): no se puede capturar una pantalla a la que nadie llega. Borrarlos cambia ese alcance.

- **A. Borrarlos con sus specs (recomendada).** Salen 918 líneas de código, 3 suites (217 líneas) y 4 tests (`TechnicianLoadStrip` 1, `TechnicianWorkList` 1, `SchedulingOverview` 2): `@iwana/portal` baja de 515 a 512 suites y de 6340 a 6336 tests, que hay que justificar como código sin uso. `U4:gray` baja 63 (de 383 a 320), `U1:button` y `U1:table` bajan 1 cada una. Ningún E2E los nombra (no miré E2E por texto).
- **B. Migrarlos como parte de B11** (grises por rol, `Table`, `Button`) aunque nadie los use. Mantiene el alcance escrito, cuesta una migración y una captura sin pantalla, y deja 918 líneas que nadie ve.
- **C. Conectarlos a una pantalla.** Es un flujo nuevo (qué pantalla, con qué permiso): no es 6b.

**Para el orquestador (no son decisiones del dueño).** (1) Fila 27: retirar `U5:portal-ui-import` y el motor (recomendado). (2) `Sparkline` sobre el motor de gráficas: si el peso o el salto de carga no son aceptables, la alternativa exige enmendar §3.5bis y ADR-112 (CTO). (3) «Cargar más» por cursor como pieza: diferida. (4) Aviso a fe-platform y sr-qa de las no aditivas: `TimePicker`, `Disclosure`, `Stepper`, `FileDropzone`, `Sparkline`, selector de periodo, `EmptyState` sin modo heredado, `ConfirmDialog` y `PageHeader` de web, `useMediaQuery`, y la Agenda (sus E2E de hora y de «Abrir día»).

**Borrador del encabezado para el contrato (a aplicar tras el visto bueno).** «**Versión 2.41 — 2026-12-14 (primitives y variantes de la ola 6b; aditiva en `@iwana/ui`, no aditiva en la adopción de `TimePicker`, `Disclosure`, `Stepper`, `FileDropzone`, `Sparkline`, `EmptyState` sin modo heredado, selector de periodo del Inicio, `ConfirmDialog` y `PageHeader` de web y la Agenda; no cambia tokens de marca ni valores existentes; aprobada por el dueño el {fecha}):**». Entradas: 3.1 a 3.13 y §5.

#### 9. Bloqueos, riesgos y lo no verificado

- **`[BLOQUEO]`:** ninguno. No encontré un valor que incumpla AA ni que contradiga el contrato congelado. El par más justo sigue siendo la barra de «Programada» de §3.19 (3,18:1), ya aprobado.
- **No verificado:**
  - `DispatchDrawerPortal` (fila 17) y su cambio a `OperationalSidePeek`;
  - los E2E por texto de los archivos de `scheduling/` de la Decisión 6;
  - el pie de los 3 formularios de la Decisión 4: lo concluyo leyendo `Dialog.tsx` y los consumidores, no en el navegador;
  - la causa de la fila 23;
  - el tamaño real de la × a 390 px y la separación del diálogo en oscuro (P3 de B8);
  - qué specs de `OperationalEventualitiesPanel` y `VisitRequestRecommendationPanel` abren la hora (solo conté las de `TimeFieldSelect`, `BusinessHoursWeekEditor` y `CalendarExceptionsPanel`);
  - cuántos E2E toca cada adopción, salvo el selector de periodo (3), la hora (2) y «Abrir día» (1);
  - el contraste del trazo de `CoverageMap` contra la tesela;
  - todo contraste con captura en navegador: los valores salen del cálculo sobre `globals.css`, no de una medición por píxel.
- **Riesgos:**
  - `FormPage` sin consumidor de página: la guardia se ejercita primero en web y el primer uso de página completa será el de las filas 6-7 o 16;
  - la «Agenda» sigue siendo la parte más grande (rejilla, medidor de Día, lista de celular y teclado del borrador); si el dueño elige A en la Decisión 2, B10 y B11 son los bloques que más se alargan;
  - quitar el arrastre táctil del borrador (§5) y las cifras de Mes y Semana (Decisión 2) son pérdidas que el usuario nota;
  - `useMediaQuery` unificado cambia el valor sin `matchMedia` de las specs;
  - la sparkline con Recharts depende de un chunk cargado con `next/dynamic`.

### B2 a B9 — Construcción, pruebas y cierre (2026-12-15)

Estado: commit `5b072e81` (2026-12-15), publicado el 2026-12-16 con 6b2 (ver «Publicación y G6.5 de 6b»). `pnpm prepush --stress` sobre ese commit, en verde: 22 comprobaciones, 0 fallos y 2 avisos que solo cubre CI; Jest 1613 suites y 20965 pruebas (12 omitidas); E2E portal 463 (17 omitidas) y web 108; estrés ×5 portal 1020/1020 y web 290/290. Detalle con `archivo:línea` en las notas `ola6b-*.md` de la carpeta de la ola.

| Bloque | Qué quedó                                                                                                                                                                                                                                                            |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B2     | `Combobox`, `TimePicker`, `Radio`, `Disclosure`, `Stepper`, `useLeaveGuard` y `EmptyState size="compact"`, con sus consumidores. `Select`, `DatePicker` y las capas: foco y montaje dentro de diálogos y paneles; agendar solo con teclado estaba roto en `bef07f66` |
| B3     | `Sparkline`, `ModuleSubnav`, `InfoHint`, `useMediaQuery` y las variantes de §3.41.12. `FileDropzone`, adoptada en 2 pantallas                                                                                                                                        |
| B4     | Retirados `PageHeader` y `ConfirmDialog` de web y `PortalConfirmationDialog`; `EmptyState variant` obligatorio; botones al `DialogFooter`; 4 excepciones del gate; `U5:portal-ui-import` fuera                                                                       |
| B5     | U1 y U2 en `error` en el portal; `scheduling/` en `warn` hasta B11                                                                                                                                                                                                   |
| B6     | E2E, teclado, foco y medidas en navegador; regresiones corregidas; base del gate ajustada; 0 PNG regenerados                                                                                                                                                         |
| B7     | 46 specs cambiadas y 6 borradas, revisadas; huecos cubiertos                                                                                                                                                                                                         |

**Conteos finales (B9, sobre el código definitivo)**

| Paquete         | B0                        | B9                         |
| --------------- | ------------------------- | -------------------------- |
| `@iwana/ui`     | 81 / 1023                 | 96 / 1218                  |
| `@iwana/portal` | 515 / 6340, 1 omitida     | 511 / 6327, 1 omitida      |
| `@iwana/web`    | 54 / 503                  | 53 / 500                   |
| E2E portal      | 44 specs, 411 pasan       | 55 specs, 481 y 9 omitidas |
| E2E web         | 12 specs, 105 y 1 omitida | 13 specs, 108 y 1 omitida  |

- Sin fallos en Jest ni en la E2E completa. `shared` 74 / 994, `db` 95 / 498, `api` 752 / 11 075 (11 omitidas) y `worker` 32 / 365, en verde y sin línea base en B0. Typecheck y lint 8 de 8; lint del portal, de 71 a 50 avisos. Prettier, `audit-doc-locations`, `audit-adr-citations` (0 bloqueantes) y las sincronizaciones, en verde.
- **`prepush --stress` dio dos rojos, ya corregidos**, los dos en `portal-importacion-uisp-zona-carga.spec.ts`, nueva. No estaba en `e2e/r41-shards.json`: va a la parte 1. Y el caso de teclado fallaba 3 de 25 veces con CPU ×4: la pulsación se adelantaba a la escucha de `filechooser`; el selector sí se abría y un `input` sin React falla igual, así que no afecta a personas. Tras armar la escucha antes: 50 de 50, y 30 de 30 en la spec completa. No se repitió el resto de B9, porque solo cambiaron esa spec y el reparto.
- Intermitentes sin causa probada: `NetworkProvisioningComponents.spec` (17/17 en 5 repeticiones) y `web-auth-dashboard.spec.ts:214` (3/3 aislada).

**Pruebas Jest retiradas.** Comparación por nombre de prueba con `bef07f66` (B7). Portal: 33 nombres dejan de existir (26 de 5 specs borradas y 7 renombradas) y aparecen 20 (7 renombradas y 13 nuevas). Web: 3, de 1 spec borrada.

| Spec borrada                            | Casos | Dónde se comprueba ahora                                                                             |
| --------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------- |
| portal `ModuleSubnav`                   | 7     | `ModuleSubnav.spec` de `@iwana/ui`                                                                   |
| portal `TimeFieldSelect`                | 10    | `TimePicker.spec`; los minutos libres se retiran por la Decisión 1                                   |
| portal `metric-sparkline`               | 3     | `Sparkline.spec` (ui) y `portal-sparkline.spec`                                                      |
| portal `useMinWidth`                    | 2     | `use-media-query.spec` (ui)                                                                          |
| portal `CatalogPicker` (sin importador) | 4     | `Combobox.spec` (ui); la capa `--z-popover` no la cubría nada y se repuso ahí y en `TimePicker.spec` |
| web `ConfirmDialog`                     | 3     | `ConfirmDialog.spec` (ui); el cancelar, en `UserManagementModal.spec`                                |

**E2E omitidas del portal (9).** Todas en `portal-busqueda-global.spec.ts` (:389, :422, :458, :526, :555, :601, :629, :650 y :1384), bloques «API real»: faltan las variables `E2E_*`. No las causa la ola: el archivo es idéntico al de `bef07f66`. B0 daba 0 porque no incluía esa spec; con sus mismas 44 sigue en 0.

**Gate `ui-reuse`, portal**

| Regla                   | `bef07f66` | 6b1 | Queda en                  |
| ----------------------- | ---------- | --- | ------------------------- |
| `U1:button`             | 13         | 5   | `scheduling/`             |
| `U1:input`              | 3          | 0   | —                         |
| `U1:table`              | 3          | 3   | `scheduling/`             |
| `U2`                    | 10         | 0   | —                         |
| `U4:gray`               | 383        | 380 | `scheduling/`             |
| `U4:hex`, `h-arbitrary` | 5 y 5      | 0   | 4 excepciones de §3.41.15 |
| `U5:classname-declared` | 2          | 0   | —                         |
| `U5:classname-imported` | 13         | 1   | `BrandingForm`            |

**El objetivo U5 de 6b1 no llega a 0,** como preveían el encargo y la sección de B1: quedan `BrandingForm` en el portal, cuya caja es también vista previa, y `AuditSummary` en web, que conserva el color de foco del sistema. `@iwana/ui` baja `U4:gray` de 94 a 92; su deuda anterior no es objetivo de 6b1.

**Regresiones de la ola encontradas y corregidas**

- Bandeja de OT a 5 filas a 1440×900 (CA-2): los filtros vuelven a una fila desde 1440 px.
- Panel de `TimePicker` sin nombre accesible.
- Selector de periodo apilado a 390 px (salto de 52 px, CLS 0,0006 → 0,037): una fila, CLS 0,0006. Con texto al 150 % se recortaba: ahora el grupo se desplaza y la opción elegida se ve.
- Panel del ticket a 896 px entre 768 y 1023 de ventana (CA 4 de MOD05): 768 px ahí y 896 desde 1024.

**Medidas del Inicio.** `Sparkline`: +5 KB gzip (+0,7 %), sin chunk nuevo y sin salto. CLS a 1280: 0,234 → 0,047.

**Contraste.** Las cifras de foco y borde salían del CSS declarado; las que apoyaron decisiones se midieron en píxeles (Chromium) y cumplen 3:1. Foco: ≥ 16,45 en claro y ≥ 6,02 en oscuro. Bordes en claro, con poco margen: `Radio` 3,20, `FileDropzone` 3,29, `TimePicker` 3,45. **Corrección:** el 1,07:1 de `AuditSummary` en oscuro era el color declarado; pintado medía 17,76:1. La clase se restauró para usar el color de foco del sistema y no cambiar nada respecto a `bef07f66`.

**Veredicto de B8: aprobado con correcciones, sin P0.** Se corrigió el contorno de `TableRow`, que solo se veía arriba.

**Decisiones del dueño del 2026-12-15 posteriores a la v2.41** (a través del orquestador; registradas en la v2.42 y en las specs citadas)

| Tema                                                              | Respuesta literal                     | Efecto                                                                                  |
| ----------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------- |
| Pies y encabezados de Compras y Salidas                           | «Dejarlos como están (Recomendado)»   | Se retira `FormActionBar summary`, sin consumidor                                       |
| `guardLeave`, `setLeaveInterceptor`, atributos nativos de `Radio` | «Sí, registrarlas (Recomendado)»      | API registrada                                                                          |
| `ProgressMeter` en Día                                            | «8 px (Recomendado)»                  | Se aplica en 6b2                                                                        |
| Selector de periodo a 390 px                                      | «En una sola fila (Recomendado)»      | `wrap="scroll"`                                                                         |
| `Plot` en `Sparkline`                                             | «Sí, registrarla (Recomendado)»       | API registrada                                                                          |
| `FileDropzone`                                                    | «Solo en 2 pantallas (Recomendado)»   | Evidencia de OT e importación UISP                                                      |
| Foco de `AuditSummary`                                            | «Restaurar lo anterior (Recomendado)» | Clase de `bef07f66`                                                                     |
| Arrastrar en la evidencia de OT                                   | «Permitir arrastrar (Recomendado)»    | Enmienda §18 de la spec de consola OT (v1.6)                                            |
| Panel del ticket                                                  | «Respetar la regla (Recomendado)»     | CA 4 de MOD05 se mantiene                                                               |
| Filtros de la bandeja de OT                                       | «Dos filas legibles (Recomendado)»    | Una fila desde 1440 px. Órdenes visibles: 4 → 3 a 1366×768 y 1280×800, 3 → 2 a 1280×720 |
| Barra de la Agenda                                                | «Conservar la actual (Recomendado)»   | Se aplica en 6b2                                                                        |
| Aclaraciones de B8                                                | «Sí, los cinco (Recomendado)»         | `Select`, `TableRow`, `PageHeader` y `FileDropzone` registradas                         |
| Foco de `Stepper`                                                 | «Registrar lo real (Recomendado)»     | Sustituye a la quinta aclaración, que partía de un dato equivocado                      |
| Defecto de Compras (abajo)                                        | «Tras el commit de 6b1 (Recomendado)» | Cambio y commit propios, antes de 6b2                                                   |

**Defecto anterior a la ola (P1):** Compras > «Nueva solicitud» a 1280 px con el menú abierto. Medido sobre la captura de `bef07f66` (±1 px): «Título» 56 px, «Área solicitante» 69 px y «Fecha requerida» termina en x = 906, 22 px dentro de la columna del resumen (x = 884). En el árbol de la ola se ve igual. No se tocó en 6b1.

**Corregido el 2026-12-15, en un cambio propio.** La rejilla de cinco columnas de `PurchaseRequestComposer` se activaba por el ancho de la ventana y su columna mide 527 px. Ahora usa dos columnas según el ancho de la sección (`md:@xs:grid-cols-2`); las cinco columnas se retiran porque ningún ancho las alcanza (834 px como máximo, a 1920 px). A 1280 px con el menú abierto los cinco campos miden 257 px; con texto al 150 % pasan a una columna de 294 px. El número de columnas al 100 % no cambia por debajo de 1280 px. Caso E2E nuevo a 100 % y 150 %: los dos fallan con el composer de `5b072e81` y pasan con el arreglo, también 10/10 con CPU ×4. `portal-inventory-scm` 72/72; Jest de Inventario 93 suites, 855 pruebas y 1 omitida; lint y tipos del portal sin errores. Quedan, anteriores al arreglo: a 1024 px con el menú abierto «Tipo de compra» se recorta 4 px, y con texto al 150 % a 1280 px «Agregar línea manual» tapa «Buscar producto». Sin verificar: tema oscuro con la versión final y API real. Commit local `22738849`, sin push. `prepush --stress` sobre él, en verde: 19 comprobaciones, 0 fallos y 0 avisos; Jest del portal 511 / 6326 (1 omitida), E2E 92/92 y estrés 360/360.

**Otros defectos anteriores a la ola (B8), sin corregir:** «Más opciones» blanco en tema oscuro en Mesa de ayuda y Soporte (`SectionAccordion.tsx:297`); error visible al abrir (`AssuranceCreateTicketForm.tsx:257`, `SubscriberLifecycleDialog.tsx:482`); «ejecucion» y «accion» sin tilde (`TaskCoreFields.tsx:197`); «1 archivo seleccionados» (`MigrationImportsClient.tsx:87`); submenú de Inventario cortado a 1280 px sin indicio.

**Para el cierre de la fase:** ocultar «o arrástralo aquí» en teléfonos; títulos de confirmación de web en forma de pregunta.

**Atajos:** `PurchaseProductSearch.tsx:98` (`isSearching` solo decide un texto; cae cuando Compras deje de exponerlo), `PurchaseCreateParts.tsx:10` y `StockIssueCreateModeParts.tsx:6` (piezas locales de Compras y Salidas hasta «Adopción de flujos»).

**Para «Adopción de flujos»:**

- `FileDropzone` en los otros 4 archivos; `BrandingForm` y `AuditSummary` (U5); pies y encabezados de Compras y Salidas;
- foco al título del paso en Compras, Proveedor y Salidas, y en Tarea si `CreateTaskSchedulingDialog` sigue existiendo. En Proveedor, medido: al volver al paso anterior el foco cae a `body`, igual que en `bef07f66`;
- el foco cae a `body` tras «Confirmar agenda»;
- la capa inferior sigue en el árbol de accesibilidad con un diálogo anidado (comparado por código con `bef07f66`);
- 5 `PopoverContent` sin nombre: `DatePicker.tsx:114`, `SubscriberTicketsSection.tsx:762`, `TaxCatalogManager.tsx:64`, `TaxApplicationRulesManager.tsx:96` y `WeeklyTechnicianMatrix.tsx:333` (este se borra en B11);
- `CoverageMap` no tiene pantalla que lo use y su trazo inactivo queda en 1,5 a 2,5:1 por cálculo.

**No verificado:** las 17 `*-live` y `portal-billing-flow` (solo en CI, así que `BillingCourtesyDialog` queda sin E2E); cobertura; `Radio` de aprovisionamiento y `Stepper` de Tarea en navegador; los pasos clicables de `Stepper` (sin consumidor); otros navegadores y un lector de pantalla real. `portal-settings-branding-smoke.spec.ts:530` y `portal-operations-consola-ot-r2.spec.ts:420` escuchan `filechooser` con el mismo patrón que falló; medidas en B0b de 6b2, son estables con carga y no se tocan.

## Ola 6b2 — Agenda y detalles pendientes

### Línea base (B0b, 2026-12-15, sobre `22738849`)

Portal, scheduling e Inicio: 47 suites / 573 pruebas. `shared` 74 / 994; `api`, módulo WFM, 41 / 616. E2E de la Agenda 95/95 (`wfm-scheduling` 27, `dashboard-empresa` 49, `crm-expedientes` 15, `field-flow` 4). Gate `ui-reuse` en `scheduling/`: `U1:button` 5, `U1:table` 3, `U4:gray` 380 y U6 6.

### BZ1 a BZ3 — La Agenda usa la hora de la empresa (2026-12-15)

Defecto anterior a la ola: la Agenda pintaba, filtraba y guardaba con la zona del navegador. Con el equipo en Los Ángeles y la empresa en Bogotá, agendar a las 09:00 guardaba las 17:00Z en vez de las 14:00Z (medido contra `22738849`). El dueño pidió corregirlo en la 6b2, antes que la Agenda nueva y en su propio commit.

| Bloque | Qué quedó                                                                                                                                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BZ1    | `zoned-time` en `@iwana/shared`; `GET /api/v1/wfm/agenda-settings` devuelve solo la zona; el «hoy» del resumen del Inicio se calcula en la zona de la empresa (antes, en la del servidor)                                    |
| BZ2    | Agenda, Visitas pendientes, Visitas sin realizar, Inicio y visitas del suscriptor leen y guardan en la zona de la empresa; «Hora de Bogotá» bajo el título; sin zona, aviso y «Reintentar», sin horas ni acciones de agendar |
| BZ3    | Scheduling, Inicio y visitas de CRM corren también con el navegador en Los Ángeles y Madrid; 10 pruebas E2E en esas zonas                                                                                                    |

**Decisiones del dueño (2026-12-15):** «En la 6b2, primero (Recomendado)»; si falla la zona, «Error y reintentar (Recomendado)»; rótulo «Bajo el título (Recomendado)»; Tareas y órdenes de trabajo, «Después de la 6b2».

**Ampliaciones respecto al encargo**

- Puede leer la zona quien ve Visitas pendientes sin ver la Agenda (`wfm.visit_requests.read`; de los roles de plantilla, solo SALES). La respuesta contiene únicamente la zona horaria.
- `POST /tenants` rechaza una zona horaria inválida; editar ya lo hacía.
- El Inicio toma la zona de la fuente que permite cada rol. Sin esto, contabilidad perdía «Cortes de hoy»: lo introdujo BZ2 y lo encontró `contract-drift-reviewer` antes del commit.

**Revisiones.** `boundary-reviewer` y `contract-drift-reviewer`: hallazgos P1 y P2 propios del cambio, corregidos. `test-change-reviewer`: 23 specs usaban un doble en Bogotá con Jest en Bogotá y no distinguían la hora del equipo; BZ3 lo cerró. Siete pruebas en Los Ángeles y nueve en Madrid esperaban la hora del equipo; ahora parten de instantes fijos. Al revertir la conversión en una copia, fallan las pruebas de todos los flujos que guardan; la de la tarea con agenda solo cae si se revierte la función raíz.

**CI corre en UTC.** Las horas de los mocks de E2E salían de la máquina: con el reloj a las 21:00 de Bogotá (02:00Z) fallaban 16 de 31. Parten ya de la zona de la empresa (`e2e/tests/helpers/company-time.ts`).

| Comprobación                                            | Resultado                                                               |
| ------------------------------------------------------- | ----------------------------------------------------------------------- |
| API: WFM, tenant, access-control y arquitectura         | 99 suites / 1579                                                        |
| Integración del resumen contra PostgreSQL de desarrollo | 2/2 con el proceso en UTC y en Bogotá; el cálculo anterior falla en UTC |
| `@iwana/shared`                                         | 75 / 1025                                                               |
| Portal, corrida completa final                          | 513 / 6388 (1 omitida)                                                  |
| Portal con el navegador en Los Ángeles y en Madrid      | 51 / 680 en cada zona; con un error provocado fallan 14                 |
| E2E con proceso y navegador en UTC                      | 182 pasan, 9 omitidas (API real de `portal-busqueda-global`)            |
| Las 10 E2E nuevas contra el portal de `22738849`        | fallan las 10                                                           |
| Estrés ×5 con CPU ×4, 6 specs                           | 595/595                                                                 |

**Commit `154f9f48`, publicado el 2026-12-16** (aprobado por el dueño, con las tres ampliaciones a la vista). `prepush --stress` sobre él, en verde: Jest 1719 suites y 22 444 pruebas (12 omitidas); E2E portal 490 (17 omitidas por API real); estrés 595/595.

**Atajos:** `zoned-time` busca el inicio del día en una ventana de 48 h; `dueAtToIso` (`scheduling-task-orchestration.ts`) sigue en la hora del equipo hasta el cambio de Tareas.

**Límites conocidos.** Quien solo tenga `wfm.dispatch.read` ve «Hora no disponible» en las visitas del suscriptor; ningún rol de plantilla está en ese caso. Para después de 6b2: vencimiento de tareas y hora de las visitas en Actividad del suscriptor. Sin decidir: el portal ofrece 5 zonas horarias y la consola 9.

**No verificado:** las E2E con API real y CI; empresas ya guardadas con una zona inválida; el rechazo de `POST /tenants` por HTTP; captura del aviso de zona inválida.

### B10 a B9b — Agenda nueva (2026-12-15)

Estado: commit `d828b3d2` (2026-12-16), aprobado por el dueño y publicado; ver «Publicación y G6.5 de 6b». Contrato v2.45 (§3.41.14, CA 1-21).

| Bloque | Qué quedó                                                                                                                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B10    | Piezas de calendario en `@iwana/ui`: `EventBlock`, `CalendarGrid`, `TimeGrid`, `MonthGrid`, `DraftEventBlock`, `DragHandle`, `AgendaDayList` y `calendar-time`; `ProgressMeter` con tono y texto propio      |
| B11    | Día, Semana, Mes, Lista y celular sobre esas piezas; hora con `TimePicker` (15 min en la Agenda); panel de despacho como `OperationalSidePeek`; grises por función; sin excepción de ESLint en `scheduling/` |
| B6b    | E2E, teclado, táctil, zonas, permisos, medidas y mutaciones                                                                                                                                                  |
| B7b    | Cada prueba retirada responde al contrato, a una decisión del dueño o a código sin consumidor; las mutaciones que sobrevivían ya se detectan                                                                 |
| B8b    | Aprobada con correcciones, aplicadas                                                                                                                                                                         |
| B9b    | GO                                                                                                                                                                                                           |

**Conteos finales (B9b, código definitivo)**

| Comprobación                                                  | Antes                  | Después                          |
| ------------------------------------------------------------- | ---------------------- | -------------------------------- |
| `@iwana/ui`                                                   | 96 / 1218              | 99 / 1281                        |
| `@iwana/portal`                                               | 513 / 6388, 1 omitida  | 510 / 6402, 1 omitida            |
| Portal en Los Ángeles y en Madrid                             | 51 / 680               | 48 / 698                         |
| `@iwana/web`                                                  | 53 / 500               | 53 / 500                         |
| E2E portal, selección de `prepush`                            | 490 pasan, 17 omitidas | 498 pasan, 17 omitidas, 0 fallan |
| E2E web                                                       | 108 pasan, 1 omitida   | 108 pasan, 1 omitida             |
| Estrés ×5 con CPU ×4, `portal-wfm-scheduling`                 | —                      | 300/300                          |
| Gate en `scheduling/`: `U1:button`, `U1:table`, `U4:gray`, U6 | 5, 3, 380, 6           | 0, 0, 0, 5                       |
| Líneas del portal, producción / pruebas                       | 184 638 / 147 414      | 182 913 / 147 737                |
| Líneas de `ui`, producción / pruebas                          | 19 992 / 18 216        | 22 361 / 19 646                  |

Typecheck y lint 8 de 8 (portal, 42 avisos); compilación de producción de las dos aplicaciones, Prettier, auditorías documentales y sincronizaciones, en verde. Sin dependencias nuevas, migraciones ni cambios de API. Bajan tres suites: se borran cuatro specs de componentes retirados y entra `ScheduleTimeField.spec`.

**E2E omitidas del portal.** Son 17 con la selección de `prepush`: `portal-busqueda-global` 9 y `portal-billing-flow` 8. Con los `*-live`, 62: se suman 45 que exigen API real y credenciales. También eran 62 en `154f9f48`. El 9 de 6b1 era solo `portal-busqueda-global`. Ninguna es de la Agenda y la ola no agrega ningún `skip`. `portal-crm-suscriptores-ux-qw-live.spec.ts:6` fija el puerto 3002: falla en otro puerto y pasa al ajustarlo en la copia.

**Medidas con 115 eventos y 6 técnicos.** Apertura 425 → 417 ms; CLS 0,0019 sin cambio y 0 al cambiar de vista; JS de la ruta +1,1 %. Semana a 1440 px con el menú abierto: columnas de 149 px, sin desplazamiento; a 1366 y 1280 px con el menú abierto se desplaza. axe: 0 violaciones en las cuatro vistas, claro y oscuro, y en celular claro.

**Defectos encontrados por las revisiones y corregidos**

- Día: la columna de técnicos se soltaba al desplazar hacia la tarde.
- Oscuro: los eventos se veían a través de la cabecera de hoy, y la trama, a través de los eventos.
- Semana: la etiqueta de la hora actual tapaba títulos; está en la columna de horas y no se cruza con ningún rótulo en ningún minuto.
- Sin permiso de planeación se pedía la ventana operativa hasta ocho veces, con 403; ya no se pide.
- Celular: un aviso recomendaba vistas que ahí no existen.
- Al pasar el ratón ya no se leía la información completa de un evento recortado; se repuso con `title`.

**Decisiones del dueño (2026-12-15), además de las del plan:** en Día, «Solo las horas (Recomendado)» por técnico; «Jornada de alto volumen» y «Superficie recomendada activa», «Quitar los dos (Recomendado)»; festivos en Mes, «Después de esta ola (Recomendado)».

**Límites conocidos**

- Los festivos no se ven en Mes: falta una lectura por rango en el servidor.
- `title` no aparece con tacto ni con teclado; ahí la información está en el detalle.
- Con `wfm.schedule.read` y sin `wfm.planning.read`, Día sale vacío aunque haya eventos; ya ocurría en `154f9f48`.
- Cobertura bajo 80 % en alguna métrica: `CalendarGrid` (sentencias 74,8; ramas 67,3), `DragHandle` (ramas 57,1), `AgendaDayList` (ramas 77,8; funciones 75), `MonthGrid` (funciones 72,7) y `DraftEventBlock` (funciones 50). No tienen spec propia; las ejercitan las de `TimeGrid` y `EventBlock`, las del portal y la E2E.

**Selector de fecha (2026-12-16).** El `prepush` de `d828b3d2` falló en `LayerKeyboard.spec` (4 casos). Defecto anterior a la ola: `DatePicker` abría siempre en el mes actual y no en el del valor. La prueba, de 6b1, esperaba un 15 y pasó el día 15 por coincidencia. El dueño pidió «Corregir y commit (Recomendado)», en un commit propio. Las pruebas nuevas fijan el reloj; Jest de `ui` y del portal con la fecha en 2027-01-31 y 2027-03-15: 0 fallos. Con la corrección, `ui` 99 / 1287 y portal 510 / 6402 (1 omitida). Dos ayudantes de E2E contaban los meses desde hoy; parten del mes visible.

**Para después:** en Lista, los totales en columna dejan un hueco y bajan la tabla (anterior a la ola); el puerto fijo del spec citado; funciones de `scheduling-ui.ts` sin consumidor desde antes de `154f9f48`; `font-mono` no se aplica en el portal (`portal-typography.css`).

**Publicación y G6.5 de 6b (2026-12-16).** Push aprobado por el dueño de `5b072e81`, `22738849`, `154f9f48`, `d828b3d2` y `2a074cd3`. `prepush --stress` final sobre `2a074cd3`: 0 fallos y 2 avisos en 2541 s; Jest 1713 suites y 22 563 pruebas (12 omitidas); E2E portal 498 (17 omitidas) y web 28; estrés 350/350 y 15/15.

- CI `49791618282`: **failure** en «R4.1 (parte 2/2)», con 2 casos de `portal-privacy-live.spec.ts` (:350 y :362). 6b1 pasó «Registrar autorización» al pie del diálogo y la prueba lo buscaba en la región del formulario. El prepush no ejecuta los specs con API real.
- Corrección solo de la prueba en `a7cec076`; corrida local contra la API real: 3 pasan, 0 fallan.
- **G6.5 de 6b: GO.** Sobre `a7cec076`, CI `49798827818` en success (12/12 jobs) y E2E Web Admin Smoke `49798827738` en success.
- **Prepush rehecho** (pedido del dueño: menos horas de verificación). De 22 rojos de CI revisados, al menos 13 incluían specs con API real, que el prepush no corría. Ahora los corre, y deja en CI las suites completas. Mismo rango (`154f9f48..2a074cd3`, `--stress`): de 2541 s a 1258 s, 0 fallos. Sobre `bef07f66..2a074cd3` reprodujo los 2 fallos de CI. Límite: 321 suites unitarias del portal y 56 specs E2E de ese rango quedan solo en CI.

**No verificado:** lector de pantalla real; otros navegadores; la ayuda al pasar el ratón con un puntero real; celular en oscuro sobre la versión final.

## Cierre de la fase (2026-12-16)

Olas 0 a 6b publicadas. G6.5 GO: `a7cec076` (CI `49798827818`) y `6953c340` (CI `49824715115`, E2E Web Admin Smoke `49824715185`). Versión 0.1.2 (`fc5093b6`): CI `49834198625` y E2E Web Admin Smoke `49834198430` en success. Su prepush corrió todo el unit por el cambio de versión (1075 s); corregido, el mismo rango tarda 176 s.

| Medida                             | Antes      | Después    |
| ---------------------------------- | ---------- | ---------- |
| Deuda del gate, portal             | 6663       | 1          |
| Deuda del gate, web                | 981        | 1          |
| Deuda del gate, `ui`               | 132        | 125        |
| `@iwana/ui` (suites / pruebas)     | 19 / 201   | 99 / 1287  |
| `@iwana/portal` (suites / pruebas) | 498 / 6126 | 510 / 6402 |
| `@iwana/web` (suites / pruebas)    | 47 / 445   | 53 / 500   |

«Antes» de la deuda es la línea base publicada en `9d608326`; el de las pruebas, B0. La deuda que queda en `ui` son sobre todo grises propios de sus primitives (92).

| Código sin pruebas (`4b5d3278..6953c340`) | Agregadas | Quitadas | Neto    |
| ----------------------------------------- | --------- | -------- | ------- |
| `packages/ui/src`                         | 16 518    | 1 004    | +15 514 |
| `apps/portal/src`                         | 40 673    | 50 812   | −10 139 |
| `apps/web/src`                            | 4 459     | 6 133    | −1 674  |

El rango incluye correcciones de contratos, seguridad y zona horaria publicadas en las mismas fechas.

**Revisión `docs-governance`:** 3 bloqueantes, todos del plan (alcance de la ola 6, G3 y versión del contrato), corregidos. De los menores quedan sin corregir, porque no cambian ninguna decisión: el historial largo del contrato, las líneas base copiadas en el plan y el enlace a la plantilla en los 8 prompts ya ejecutados.

**Para después:** festivos en Mes (lectura por rango en el servidor); zona horaria de Tareas y órdenes de trabajo; adopción de flujos (mover y reagendar visitas guardadas); cobertura de los cinco componentes de calendario bajo 80 %; «o arrástralo aquí» en celular; títulos de confirmación de la consola como pregunta; tildes en `TaskCoreFields.tsx`; y lo listado en 6b2.

**No verificado en la fase:** lector de pantalla real; navegadores distintos de Chromium; despliegue de 6b en el estable.

## Después del cierre — Pantallas de acceso (2026-12-20)

Rediseño aprobado por el dueño sobre la lámina `docs/prototipo/prototipo_ingreso.html`; reglas y riesgo aceptado del borde en el contrato DS v2.52. Alcance: las pantallas bajo `AuthPremiumShell` en portal y web. Sin cambios en el flujo de autenticación.

| Prueba                                         | Resultado                |
| ---------------------------------------------- | ------------------------ |
| `@iwana/ui`, completo                          | 107 suites, 1435 pruebas |
| `@iwana/portal`, acceso y arquitectura         | 17 suites, 119 pruebas   |
| `@iwana/web`, acceso y arquitectura            | 8 suites, 25 pruebas     |
| E2E portal (acceso) / web (acceso y dashboard) | 21 de 21 / 14 de 14      |
| Typecheck y lint de los tres paquetes          | Sin errores              |

**Ajuste posterior:** bajo `sm` (640 px) el enlace «¿Olvidaste tu contraseña?» pasa bajo el campo, a la derecha; antes, entre 320 y 412 px la fila ensanchaba la columna y el campo de contraseña se salía del formulario. Cubierto por E2E a 320, 360 y 390 px en portal y web.

**Límites:** verificar correo excede el alto de la ventana en 41 px a 1600 × 900; la marca de empresa se revisó con datos simulados; sin lector de pantalla real.

**Publicación y G6.5:** `32748462` y `afc75c4e` publicados el 2026-12-20. G6.5 GO sobre `afc75c4e`: CI `50649258891` en success (el primer intento cortó «Unit tests (portal)» a los 15 min; relanzado, 119 suites y 2023 pruebas) y E2E Web Admin Smoke `50649258817` en success. «Unit tests (portal)» tarda entre 9 y 14 min con límite de 15: subir el límite es decisión del dueño.

## Después del cierre — Un solo diseño de indicadores (2026-12-24)

Decisión del dueño: todos los indicadores tienen un solo diseño, salvo los del dashboard principal; si en una pantalla no se ve bien, se ajusta con él, sin variantes propias. Referencia aprobada: `docs/prototipo/prototipo_indicadores.html`; reglas en el contrato DS v2.61. Las tarjetas altas intermedias no se publicaron.

**Qué cambió:**

- `@iwana/ui`: `MetricCard size="kpi"` y `MetricGrid`; `StackedBar size="kpi"` con las series `chart-1-alt` y `chart-4-strong`; `DailyBars`; `series` en `FilterChip`; token `--text-kpi`.
- Oportunidades: cuatro tarjetas que filtran y una fila de reparto con filtro por etapa; sin pestañas. Se corrige que una respuesta atrasada reemplazara el listado vigente. Si fallan las cifras, la etapa activa sigue visible, las ya cargadas se conservan con aviso, y el lector de pantalla lo anuncia.
- Mesa de ayuda: las cuatro tarjetas enlazan a su cola; «Abiertos» cuenta todos los activos (antes omitía los que esperan) y su panel los reparte por estado y por prioridad.
- API: `breachedBreakdown`, `dueSoonBreakdown` y `resolvedByDay`. «Resueltos hoy» usa la zona horaria de la empresa y excluye los casos importados (antes, medianoche del proceso, que en el estable es UTC).

**Medidas de QA:** tarjetas de 122 px; primera fila de Oportunidades al 37,9 % del alto a 1090 × 978 (CA-1 pide menos del 45 %); axe con 0 violaciones.

**Gates:**

| Gate                                     | Resultado                                                                                      |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `@iwana/ui`                              | 115 suites, 1574 pruebas (base 112 / 1534)                                                     |
| `@iwana/web`, suites relacionadas        | 3 suites, 114 pruebas                                                                          |
| `@iwana/portal`, suite completa          | 565 de 567 suites; 7557 pasan, 2 fallan (ajenas) y 1 omitida, ya publicada                     |
| `@iwana/api`, assurance y access-control | 73 suites, 1012 pruebas (base 73 / 1008)                                                       |
| `@iwana/api`, integración con Postgres   | 14 suites, 152 pruebas, 0 omitidas                                                             |
| E2E, build final, 1 worker               | 303 pruebas en 6 specs; tras el último arreglo se repitió solo el de Oportunidades, 144 de 144 |
| Lint; `sync:skills`                      | 0 errores; en orden                                                                            |
| Typecheck                                | ui, portal y web en orden; api con 1 error ajeno                                               |
| Revisiones                               | `boundary-reviewer` sin hallazgos; `test-change-reviewer` sin regresiones confirmadas          |

**Fallos ajenos que bloquean el push:**

- `privacy-channel-capture.portal.spec.tsx:441` espera dos botones «Revocar» y hay uno, desde `b9613e85`.
- `jest-context-mocks-stable.structure.spec.ts`: `ConsentsPanel.spec.tsx` (`b9613e85`), y `StockExistences.spec.tsx` y `StockWorkspace.spec.tsx` (MOD12, sin commit).
- Typecheck de api: `cursor-codec.spec.ts:81` no sigue la nueva firma de `cursor-codec.ts` (sin commit, la usa inventario).

**Pendiente:**

- Olas de convergencia que faltan (repartos de servidor; Inventario, hecho el 2026-12-28) y retiro de las props que quedan sin uso (contrato §3.33).
- Conteo sin separador de miles en el `ariaLabel` de `StockExistences.tsx:336` (MOD12).
- Panel «Abiertos»: espacio vacío en pantallas anchas, y «En progreso» cortado a 320 px con miles de casos.
- Comparación con el periodo anterior.
- Casos reabiertos: cuentan como resueltos en el día de su última resolución, como acepta HLD-MOD02 §8.4.

**No verificado:** con datos reales, con lector de pantalla, en un dispositivo táctil físico ni en navegadores distintos de Chromium.

### Ola 1: Programación, Agenda y Comercial

El dueño aprobó `docs/prototipo/prototipo_programacion_comercial.html` con «Próximos 7 días»; reglas en el contrato DS v2.62.

**Qué cambió:**

- Programación: «Por agendar» y «Para hoy» enlazan a una lista con el mismo total; «Atrasadas» y «Próximos 7 días» informan. Salen «Activas hoy» y «En riesgo».
- Lista de la Agenda: cuatro tarjetas que filtran, con fila de reparto, y «Visita» en lugar de «Evento».
- Comercial: las cuatro tarjetas con reparto; «Planes activos» enlaza al listado filtrado.
- `@iwana/ui`: `DailyBars highlight`. API: `todayBreakdown`, `overdueBreakdown`, `upcomingByDay`, `scope=open` y `pendingInbox: null`.

**Defectos corregidos:**

- «Activas hoy» contaba visitas de cualquier fecha.
- «Atrasadas» y «Pendientes por agendar» abrían listas con otro total.
- La bandeja de solicitudes caída tumbaba el resumen o se veía como cero.
- Alertas de inicio próximo que no salían cuando las atrasadas llenaban el cupo.
- «Próximos 7 días» daba dos cifras, en el Inicio y en el tablero.
- Una relectura fallida dejaba cifras viejas sin aviso ni reintento.
- Corregidos en la ronda de QA:
  - El rótulo de la tarjeta `kpi` lleva `tracking-tight`, para que quepa.
  - El aviso sobre el estado de los datos dura mientras dure ese estado, sin temporizador.
  - La lista conservada tras una relectura fallida se rotula con el rango y el filtro leídos.
  - Cambiar el filtro de estado o el rango reinicia la selección.

**Medidas de QA:** tarjetas de 122 px en 204 combinaciones de pantalla, ancho, tema y estado, y en 54 táctiles; axe con 0 violaciones, medido antes de las últimas correcciones.

**Gates:**

| Gate                                     | Resultado                                                                                                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@iwana/ui`                              | 115 suites, 1575 pruebas (base 115 / 1574)                                                                                                           |
| `@iwana/portal`, suite completa          | 565 de 567 suites; 7591 pasan (base 7557), 2 fallan (ajenas) y 1 omitida                                                                             |
| `@iwana/api`, wfm                        | 51 suites, 932 pruebas (base 50 / 924)                                                                                                               |
| `@iwana/api`, wfm con Postgres           | 10 suites, 172 pruebas; 5 omitidas, que piden `E2E_TENANT_SLUG`                                                                                      |
| `@iwana/api`, assurance y access-control | 73 suites, 1012 pruebas; con Postgres, 20 suites y 201 pruebas                                                                                       |
| E2E, build final, 1 worker               | 566 de 566 en 15 specs                                                                                                                               |
| Lint y typecheck                         | 0 errores en ui, portal y api; typecheck también en web                                                                                              |
| Cobertura de ramas                       | `wfm-dashboard.service` 80 %; `visit-requests.service` 78,05 %, bajo el 80 % (sin medir la base)                                                     |
| Revisiones                               | `boundary-reviewer` y `contract-drift-reviewer` sin hallazgos bloqueantes; `test-change-reviewer` sin regresiones, antes de las últimas correcciones |

**Bloquean el push (ajenos):** `privacy-channel-capture.portal.spec.tsx` y `jest-context-mocks-stable`, los mismos de la ola anterior. El error de tipos de `cursor-codec.spec.ts` ya no aparece.

**Pendiente:**

- La Agenda lee como máximo 2.000 visitas; por encima, avisa «Cobertura parcial».
- «Productos y servicios» se corta con contenedor de 640 px (ventanas de unos 672), y a 320 se cortan algunas líneas.
- En el celular, «Para hoy» abre el día completo, con las cerradas, y su número no se repite allí.
- Con cifras de más de diez mil se corta alguna línea descriptiva entre 375 y 1024 px.

**No verificado:** con datos reales en el navegador, con lector de pantalla ni en navegadores distintos de Chromium.

### Ola 2: consola de plataforma

El dueño aprobó `docs/prototipo/prototipo_consola_plataforma.html` con «Total»; reglas en el contrato DS v2.63.

**Qué cambió:**

- Empresas e Historial de cambios con la tarjeta única.
- API: `/summary` en los dos historiales, `group` y `part` en listado y CSV, `status` múltiple y `/tenants/status-counts`.
- Clasificación única de los cambios en `packages/shared`. Sin migraciones.

**Defectos corregidos:**

- Las cifras del historial salían de los últimos 100 registros.
- «Requieren atención» no filtraba.
- «Suspender» desde la fila navegaba a la ficha sin confirmar (anterior a la ola).
- El historial de plataforma no saneaba al leer.
- Las fechas a mano se cortaban en UTC.
- El CSV era distinto de la tabla.

**Rendimiento** (200.000 filas en un año): 24 h y 7 días, por debajo de 0,1 s; un año, 0,9 s.

**Gates** (2026-12-24, árbol sobre `3d2e645c`, sin commit):

| Gate                                                                   | Resultado                                                                        |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `@iwana/web`                                                           | 51 suites, 509 pruebas                                                           |
| `@iwana/ui`                                                            | 115 suites, 1576 pruebas                                                         |
| `@iwana/shared`                                                        | 83 suites, 1115 pruebas                                                          |
| API, unitarias de `audit`, `tenant`, `access-control` y `architecture` | 77 suites, 1208 pruebas                                                          |
| API, integración con Postgres de auditoría y directorio                | 7 suites, 76 pruebas                                                             |
| Portal, specs con filas activables                                     | 120 suites, 1717 pruebas                                                         |
| E2E web, build nuevo                                                   | 194 pasan, 1 omitida (`web-tenant-create-happy-path`, requiere servidor real)    |
| E2E portal, 23 specs, build nuevo                                      | 651 pasan                                                                        |
| Lint y typecheck de los cinco paquetes                                 | 0 errores                                                                        |
| Límites, tenancy y permisos (`boundary-reviewer`)                      | sin violaciones                                                                  |
| Contratos (`contract-drift-reviewer`)                                  | sin bloqueantes; tres hallazgos menores corregidos y uno intencional             |
| Pruebas cambiadas (`test-change-reviewer`)                             | sin fallos funcionales; se repusieron la alerta de cifras y las pruebas perdidas |

`apps/web` empezó la ola con 54 suites y 513 pruebas. Baja porque se retiraron `AuditSummary`, `summary-presets` y `TenantDirectoryPulse` con sus specs; su regla se prueba ahora en `packages/shared` y en la API.

Cobertura de servidor: las líneas pasan de 80 % en los cuatro archivos. Las ramas quedan por debajo en `platform-audit.service` (62 %; antes 64,6 %), `audit-query.service` (68,8 %; antes 66,7 %) y `tenant.service` (72,7 %; antes 72,5 %).

**Pendiente:**

- Textos de tarjeta cortados a 320 px y, con cifras de cinco dígitos, la comparación también a 1024 px.

**No verificado:** servidor real en el navegador, lector de pantalla, navegadores distintos de Chromium y suites completas de API y portal en esta ola.

### Facturación del cliente

El dueño aprobó `docs/prototipo/prototipo_facturacion_cliente.html` con dos tarjetas por fila en celular; reglas en el contrato DS v2.64.

**Qué cambió:**

- Pestaña Facturación: siempre cuatro tarjetas (antes, de cuatro a seis). «Estado de cuenta» de la Vista general usa las dos primeras. Un solo componente, `StatementMetrics`, pinta ambas.
- Retenciones y cortesías pasan a una línea bajo las tarjetas.
- `MetricCard`: los importes bajan de talla cuando no caben, con la misma talla en toda la rejilla (`longestValueLength`).
- `formatBillingMoney` muestra centavos solo si los hay. Alcanza a todas las pantallas de Facturación. Sin cambios en el servidor ni migraciones.

**Defecto corregido:** el mismo importe salía `$ 65.000` en Node y `$ 65.000,00` en Chromium, y se salía de la tarjeta. Jest no lo veía; lo encontró el E2E.

**Gates** (2026-12-25, árbol sobre `3d2e645c`, sin commit):

| Gate                                       | Resultado                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `@iwana/ui`                                | 115 suites, 1582 pruebas                                                                                |
| Portal, suite completa                     | 568 de 570 suites; 7637 pruebas pasan, 2 fallan (ajenas) y 1 omitida                                    |
| API, unitarias de `billing/payments`       | 10 suites, 140 pruebas                                                                                  |
| E2E portal, 21 specs, build nuevo          | 417 de 418; la restante pasa después de la 1:00                                                         |
| Lint y typecheck de portal, ui, web y api  | 0 errores                                                                                               |
| Pruebas cambiadas (`test-change-reviewer`) | sin regresiones; se añadieron las tres pruebas de dinero que faltaban                                   |
| Cobertura de líneas                        | `SubscriberStatementSummary` y `billing-copy`, 100 %; `SubscriberBillingTab`, 62,9 %, por código previo |

Fallos ajenos: `privacy-channel-capture.portal.spec.tsx` y `jest-context-mocks-stable` (`ConsentsPanel`, `StockExistences` y `StockWorkspace`).

**Pendiente:**

- Importes de diez cifras, y de nueve con centavos en «Estado de cuenta»: tocan el borde de la tarjeta o se salen unos píxeles.
- Entre 340 y 343 px, `$ 125.000.000` se parte entre dígitos en «Facturas por cliente» (`DataList.tsx:165`).
- Inventario a 320 px (MOD12): el nombre de la bodega no se ve (`StockLocationsPanel.tsx:355`) y el título del historial de bajas se parte casi letra por letra (`WriteOffsPanel.tsx:320`).
- `portal-commercial-alerts-gate.spec.ts:1202` es intermitente: falló 1 de 10 repeticiones.
- `portal-crm-ficha-oportunidad.spec.ts` (CA-03 y CA-08) falla entre las 0:00 y la 1:00.
- La escalera de estados de pago está repetida en `billing-payments.service.ts` (`statementDocumentState` y `periodStates`); solo la primera tiene prueba del abono vencido.

**No verificado:** los E2E que piden servidor real (`portal-billing-flow` y los `*-live`), la revisión visual de la agenda de corte, el primer cobro y la migración, lector de pantalla y navegadores distintos de Chromium.

#### Acciones de facturas y pagos en celular

Con cuatro o cinco iconos por tarjeta, el número de factura se cortaba o desaparecía; en pagos, el título también. Bajo `md` las acciones van en un menú «⋯» (contrato §3.12, §3.15 y §3.41.13); la tabla conserva los iconos si le caben (ver «Repaso de cierre»). `billing-row-actions.tsx` define las acciones una sola vez para las dos vistas. «Facturas por cliente» sigue la misma regla y muestra el nombre completo, en varias líneas si hace falta.

Cambios en `@iwana/ui`: `TableRowActions` admite `busy`, y `DataListItem` parte los valores largos y usa una columna de campos cuando el contenido mide menos de 13rem.

| Gate                                      | Resultado                                 |
| ----------------------------------------- | ----------------------------------------- |
| Jest `billing`                            | 29 suites, 330 pruebas (antes 28 y 309)   |
| `@iwana/ui`                               | 115 suites, 1584 pruebas                  |
| Portal, specs relacionados con `DataList` | 83 suites; 1208 pruebas pasan y 1 omitida |
| E2E portal, 29 specs, build nuevo         | 591 pasan, 5 omitidas y 4 fallan (ajenas) |
| Lint y typecheck de portal y ui           | 0 errores                                 |

Tres fallos son capturas en tema oscuro de `portal-settings-access-ui.spec.ts:771`, por el cambio ajeno en `CheckboxCard.tsx:45`; el cuarto es el intermitente de Comercial. A 360, 375 y 430 px el paso a una columna no movió nada en las cinco pantallas medidas (facturas, pagos y calendario). A 320 px, 22 listados pasan a una columna y 9 siguen en dos, sin recortes nuevos.

**No verificado:** un celular real ni la suite completa del portal tras estos cambios.

### Repaso de cierre

Pedido del dueño: buscar y superar lo que quede antes de pasar a otros módulos. Fuera: Inventario, Compras y Órdenes de trabajo.

**Datos y reglas**

- «Para hoy» cuenta la visita que empezó ayer y sigue hoy; el cupo de 12 alertas reserva sitio para saturación y borradores.
- Fechas sin hora: una sola función (`formatCivilDay`); antes algunas vigencias salían un día antes.
- Usuarios de empresa (consola): un enlace a una empresa inexistente, suspendida o fuera de las 100 primeras mostraba **otra** y permitía crear un usuario en ella. Ahora muestra la correcta o un aviso. El historial de cambios usa la misma búsqueda (`find-tenant-by-slug.ts`).
- Facturación: mientras se releen los datos, las acciones que los cambian quedan bloqueadas, con prueba para «Emitir» por fila y en lote.

**Pantallas**

- Agenda: error con reintento si falla la lectura con otro rango o filtro, «visitas» en vez de «eventos», «Desde ayer» y «Hasta mañana».
- Facturas y pagos: los iconos nunca se apilan; si no caben, «⋯».
- Mesa de ayuda: el asunto y el plazo tienen línea propia en la lista de la ficha, con 5 casos visibles a 1440×900.
- Páginas de «no encontrado» y de error en español, dentro del menú.
- Tarjetas en celular (`DataList`): un importe nunca se parte entre cifras; dos iconos quedan junto a un título corto desde 390 px. En Oportunidades, el responsable ya no se sale de la tarjeta.
- `Badge`: fija el tamaño del icono que no lo trae.
- `Card` anidada: ya no hereda el espaciado de la exterior.
- Mesa de ayuda: el número de la orden y la ayuda del comentario se leen completos en el detalle; la bandeja cabe a 1024 px con una orden vinculada.
- Configuración de empresa (consola): «Guardar» no hacía nada ni avisaba si fallaban dirección, coordenadas, ciudad, departamento, postal, CIIU o máximo de suscriptores. Ahora cada campo muestra su error.
- Formularios de la consola: mensajes de validación en español. «Email» pasa a «Correo» en portal y consola.
- Una sola palabra para las visitas activas ya terminadas: «atrasadas». «Vencida» queda como estado.

**Gates (2026-12-25, HEAD `3d2e645c` más el árbol sin commit)**

| Gate                                                      | Resultado                                         | Conteo                                                        |
| --------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------- |
| Jest `@iwana/shared`                                      | Pasa                                              | 83 suites, 1115 pruebas                                       |
| Jest `@iwana/ui`                                          | Pasa                                              | 117 suites, 1605 pruebas                                      |
| Jest `@iwana/web`                                         | Pasa                                              | 53 suites, 533 pruebas                                        |
| Jest `@iwana/portal`                                      | 1 rojo ajeno (`jest-context-mocks-stable`, MOD12) | 574 de 575 suites; 7727 pasan, 1 falla, 1 omitida             |
| Portal por zona horaria                                   | Pasa                                              | 120 suites y 2150 pruebas en cada zona (Los Ángeles y Madrid) |
| API, seis módulos y arquitectura                          | Pasa                                              | 221 suites, 3356 pruebas                                      |
| API, integración con Postgres                             | Pasa                                              | 59 de 62 suites; 687 pasan, 22 omitidas por entorno           |
| Typecheck y lint (`shared`, `ui`, `web`, `portal`, `api`) | Pasa                                              | 0 errores; avisos: web 4, portal 29, api 6                    |
| E2E web                                                   | Pasa                                              | 194 pasan, 1 omitida                                          |
| E2E portal, completa                                      | 5 rojos, ver abajo                                | 1140 pasan, 5 fallan, 14 omitidas, 7 sin ejecutar             |
| E2E portal, dirigida tras los últimos remates             | Solo los rojos conocidos                          | 1092 y luego 331 pasan                                        |

Rojos de E2E: `portal-billing-flow:541` necesita la API real y arrastra las 7 sin ejecutar. Las tres capturas oscuras de `portal-settings-access-ui` cambiaron por `CheckboxCard`, ajeno a esta fase. La quinta era la captura clara en celular; se corrigió y se regeneraron las tres claras.

**No verificado:** pruebas `*-live`, API real, navegadores distintos de Chromium, cobertura y CI (G6.5). La suite completa del portal no se repitió después de los últimos remates. Las 22 omitidas de integración piden `E2E_TENANT_SLUG` o Redis.

**Pendiente:**

- A 768 y 1024 px, facturas (listado central) y las dos tablas de pagos se desplazan de lado dentro de su tarjeta. Un borrador con motivo de bloqueo mide hasta 129 px.
- Una visita que cruza la medianoche no se mueve sobre la agenda; se cambia con «Reagendar visita».
- «Carga por técnico» cuenta por hora de inicio.
- Pagos: la búsqueda de repetidos no tiene índice por suscriptor; `(tenant_id, subscriber_id, paid_at)` pide migración.
- Algunos esquemas aceptan claves de más y sus nombres quedan en el historial (`update-tax-definition.dto.ts`, `organization-site.dto.ts`, `update-responsibility.dto.ts`). No esconden cambios.
- Los cambios de estado guardados como `fromStatus`/`toStatus` (suscriptor, expediente) no cuentan como sensibles; ya era así.
- Al editar un servicio del catálogo, los datos de detalle que envía el formulario (velocidad, tecnología) aparecen como cambiados aunque no cambien. No cuentan como sensibles.
- `byType` y `byQueue` del resumen de Mesa de ayuda quedaron sin consumidor.
- `/tenants/me/plans` sigue publicado sin pantalla que lo use, con otra lista de reglas de cobro de instalación que `/commercial/catalog`.
- Al llegar a la Agenda con clics, `wfm/events` se pide tres veces; en carga directa, una. Ya ocurría.
- La base `test` local no tiene los permisos de `iwana_app` sobre `public.tenants`: dos casos de `network-execution-event.wiring.postgres.integration.spec.ts` fallan por eso.
- Inventario, Compras y Órdenes de trabajo, para su sesión: `PATCH /inventory/counts/:id` pasa de `OPEN` a `COUNTING` sin declararlo en la auditoría (`cycle-count.service.ts:361-364`) y ahora sale normal, garantía vencida el último día (`inventory-labels.ts:577-590`), solicitud atrasada antes de tiempo (`purchase-filters.ts:81`), día de invitación corrido (`RfqInvitationsPanel.tsx:686`), «1 productos», filtros cortados a 1440 px (`ExecutionOrdersToolbar.tsx`), pie del panel de la orden cortado en celular y mocks inestables en `StockExistences.spec.tsx` y `StockWorkspace.spec.tsx`, que dejan en rojo `jest-context-mocks-stable`.

### Decisiones del repaso (2026-12-25)

El dueño aprobó las cuatro recomendaciones.

| Decisión                                      | Resultado                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| «Cambios sensibles» cuenta solo lo que cambió | Cada `UPDATE` guarda los nombres de los campos modificados (nunca los valores) y la API los entrega en `changedFields`. Tarjeta, filtro, exportación y fila usan esa lista. Sin migración: va dentro de `new_value`. Los registros anteriores conservan la regla de antes. Se añaden como sensibles la verificación en dos pasos obligatoria, los permisos y los perfiles de acceso |
| Retirar «Resumen de la mesa de ayuda»         | Hecho. Los contadores de las colas y «Ver tablero» siguen                                                                                                                                                                                                                                                                                                                           |
| Lista de visitas atrasadas                    | `/dashboard/scheduling/agenda?view=list&overdue=true`, desde Inicio y desde la tarjeta «Atrasadas». El servidor usa el mismo criterio que la cifra (`overdue-events.ts`)                                                                                                                                                                                                            |
| Avisar de un pago repetido, sin bloquear      | 409 `BILLING_PAYMENT_POSSIBLE_DUPLICATE` y `confirmDuplicate`. Quién confirma queda en la auditoría. Si otro pago ya dejó la factura sin saldo, el formulario relee los saldos y lo explica                                                                                                                                                                                         |

**Enlaces con filtro.** Agenda, Pendientes por agendar, Nueva visita y Privacidad conservaban la pantalla anterior al volver por un enlace, porque leían la dirección solo al montar. Ahora se montan de nuevo en cada llegada (`FreshOnNavigation.tsx`).

**Seguridad (sec-eng): GO en los tres cambios de servidor**, tras corregir dos casos en que un cambio sensible dejaba de contar: desactivar el rol de un tercero y apagar la verificación en dos pasos obligatoria. **Boundaries: sin violaciones.**

**Commits.** Inventario y paginación se guardaron antes por su lado (`893d4cc7`, `b5e3346b`, `a37a04b5`), así que esta fase quedó sin archivos mezclados. Antes de guardarla se comprobó en una copia limpia con solo esos commits y esta fase (tipos también en el paso intermedio, sin web ni portal):

- `ui` 117 suites y 1605 pruebas; `shared` 83 y 1119; portal 577 de 577 suites, 7751 pasan y 1 omitida, y 120 suites con 2159 pruebas por zona horaria. El rojo de MOD12 ya no aparece. `web`: 54 suites y 549 pruebas, sin los commits de Inventario.
- API, 14 módulos, `common` y arquitectura: 570 de 571 suites. Fallaba `log-error-safety.architecture.spec.ts` por `party-titular-access.service.ts:218`, que venía de `ab7c305b`; corregido después con `summarizeErrorForLog` (`parties` y ese guard: 10 suites, 172 pruebas).
- Tipos y lint de los nueve paquetes, sin errores.
- Capturas oscuras de `portal-settings-access-ui`: regeneradas después en Linux. Cambian la casilla de `CheckboxCard` (`b5e3346b`) y «1 acceso» en singular; la spec pasa 14 de 14. Las de Windows no se tocaron.
- `e2e/r41-shards.json`: las cinco specs nuevas del portal no tenían parte asignada. Suman unos 300 s; las partes quedan en unos 1041 s y 1067 s, cerca del tope de 1275 s.

**Gates de este tramo** (HEAD `3d2e645c`, sin commit; sustituyen a los del repaso)

| Gate                                                      | Estado                                            | Conteo                                            |
| --------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------- |
| Jest `@iwana/shared`                                      | Pasa                                              | 83 suites, 1119 pruebas                           |
| Jest `@iwana/ui`                                          | Pasa                                              | 117 suites, 1605 pruebas                          |
| Jest `@iwana/web`                                         | Pasa                                              | 54 suites, 548 pruebas                            |
| Jest `@iwana/portal`                                      | 1 rojo ajeno (`jest-context-mocks-stable`, MOD12) | 576 de 577 suites; 7746 pasan, 1 falla, 1 omitida |
| Portal por zona horaria                                   | Pasa                                              | 120 suites y 2159 pruebas en cada zona            |
| API unitarias, 14 módulos y arquitectura                  | Pasa                                              | 465 suites; 8063 pasan, 11 omitidas               |
| API integración con Postgres, 9 módulos                   | Pasa, con omisiones de entorno                    | 102 de 108 suites; 1105 pasan, 71 omitidas        |
| Typecheck y lint (`shared`, `ui`, `web`, `portal`, `api`) | Pasa                                              | 0 errores; avisos: web 4, portal 29, api 6        |
| E2E portal, completa                                      | 4 rojos conocidos                                 | 1157 pasan, 4 fallan, 9 omitidas, 7 sin ejecutar  |
| E2E web, completa                                         | Pasa                                              | 196 pasan, 1 omitida                              |
| E2E portal, dirigida tras los últimos cinco ajustes       | 1 rojo conocido                                   | 509 pasan, 1 falla, 7 sin ejecutar                |
| E2E web, historial tras los últimos ajustes               | Pasa                                              | 57 pasan                                          |

En Mesa de ayuda bajan 10 pruebas: cubrían el bloque retirado. Omitidas de API: faltan `E2E_TENANT_SLUG` o Redis de integración.

**Revisión de pruebas (`test-change-reviewer`): ninguna expectativa ajustada oculta una regresión.** Pidió cubrir los servicios que declaran sus cambios. Al hacerlo aparecieron seis errores, ya corregidos: reenviar el mismo dato contaba como cambio (tarifas, fecha de vigencia, correo y teléfono de contacto, administrador principal), una revisión anotaba un campo que no era suyo y el perfil tributario del suscriptor no anotaba nada. Después de esa corrección:

- `commercial`, `organization`, `taxation`, `crm` y `users`: 209 suites y 3879 pruebas unitarias; 48 suites y 439 pruebas con Postgres, 49 omitidas.
- `audit`, `tenant`, `parties`, `access-control`, `platform-users` y arquitectura: 92 suites, 1470 pruebas.
- OpenAPI: el documento generado se comprueba para `changedFields`, `overdue` y `confirmDuplicate` con su 409.

**Publicación y G6.5:** `cab3ef6a` a `49a2aa70`, publicados el 2026-12-26 dentro del tren `dc9d1449`. G6.5 GO sobre `6b5d2656` (CI `52123688316` y E2E Web Admin Smoke `52123688308` en success). En el estable desde el 2026-12-27.

**No verificado en este tramo:** `*-live`, API real de punta a punta (el historial de la consola se probó en navegador con datos simulados), la suite E2E completa después de los últimos cinco ajustes, lector de pantalla y cobertura.

### Inventario (2026-12-28)

El dueño aprobó `docs/prototipo/prototipo_inventario_indicadores.html` con cuatro tarjetas y dos avisos en Compras y el valor abreviado; reglas en el contrato DS v2.68.

**Qué cambió:**

- Vista general, Salidas, Compras y Conteos usan la tarjeta única. Salidas, Compras y Conteos comparten `InventoryKpiFilters`; salen los paneles «Resumen de salidas» y «Resumen de compras» y el selector «Estado» de Conteos, que gana «Total».
- «Por recibir» solo filtra: ya no abre la primera solicitud.
- «Urgentes» cuenta y lista solo lo que sigue en trámite. Una solicitud con una orden recibida y líneas por ordenar sigue contando.
- `GET /inventory/counts/summary` (`inventory.stock.read`): las cuatro cifras en una consulta. «En conteo» incluye los `OPEN` heredados, en la cifra y en la lista. Sin migraciones.
- Importes desde mil millones, en millones: «$ 3.483 M», con el valor completo debajo. El nombre de ADR-059 queda en la nota bajo las tarjetas.
- `@iwana/ui`: `MetricGrid columns={3}`, y un importe corto entre conteos conserva los 28 px. Facturación no cambia.
- Si falla una relectura, las cifras anteriores se conservan con aviso.

**Encontrado al revisar y corregido:** la ruta nueva no estaba en la foto de acceso (habría puesto en rojo el CI); el valor salía a 20 px y no a 28 en celular y anchos medios; el contenido bajo las tarjetas saltaba al cargar; la tabla y la pantalla anunciaban lo mismo; y una prueba de «pulsar de nuevo quita el filtro» no comprobaba nada.

**Gates** (árbol sobre `a5a20ad6`):

| Gate                                                               | Resultado                                                                                           |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| API, `inventory`                                                   | 94 suites, 1021 pruebas (base 94 / 1012)                                                            |
| API, arquitectura, OpenAPI y `access-control`                      | 66 suites, 779 pruebas                                                                              |
| API con Postgres real, resúmenes, conteos y reglas de compras      | 3 suites, 108 pruebas                                                                               |
| `@iwana/ui`, completa                                              | 119 suites, 1639 pruebas                                                                            |
| Portal, `inventory`                                                | 110 suites, 1299 pruebas y 1 omitida (base 109 / 1269 y 1)                                          |
| Portal, módulos con tarjetas y arquitectura                        | 252 suites, 3590 pruebas y 1 omitida                                                                |
| E2E portal con red simulada, `inventory-*` y `field-flow`          | 153 de 153                                                                                          |
| Tipos (`shared`, `ui`, `api`, `portal`, `web`) y lint de lo tocado | 0 errores                                                                                           |
| Pantalla en Chromium, 5 anchos, claro y oscuro                     | 122 y 96 px de alto, sin cortes; axe sin violaciones WCAG                                           |
| Revisiones                                                         | `contract-drift-reviewer` y `test-change-reviewer`: sin hallazgos abiertos de gravedad media o alta |

**Pendiente:**

- A 320 px, o con el espaciado de texto ampliado, algunas líneas de las tarjetas terminan en puntos suspensivos. Es de la tarjeta común (`MetricCard`), no solo de Inventario.
- `TablePager` anuncia su propio recuento: tras filtrar pueden oírse dos (riesgo 196 del contrato).
- Un reintento de cifras que vuelve a fallar no se anuncia.
- Buscar con una tarjeta elegida deja la lista por debajo de su cifra, que es el total de la empresa; ya era así.
- El conteo de `purchase_orders` por solicitud no tiene índice propio; no se midió con volumen.

**No verificado:** la API real de punta a punta desde el navegador, `mod12-inventario-live` (actualizado, sin ejecutar), lector de pantalla, navegadores distintos de Chromium, cobertura y CI (G6.5).
