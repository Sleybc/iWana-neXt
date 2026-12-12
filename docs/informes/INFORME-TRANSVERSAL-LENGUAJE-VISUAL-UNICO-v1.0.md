# INFORME TRANSVERSAL — Lenguaje visual único v1.0

| Campo       | Valor                                            |
| ----------- | ------------------------------------------------ |
| Fase        | TRANSVERSAL · Lenguaje visual único              |
| Plan        | `docs/plans/2026-12-08-lenguaje-visual-unico.md` |
| Contrato    | DS v2.29                                         |
| Fecha       | 2026-12-11                                       |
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

| # | Gravedad | Dónde | Hallazgo | Propuesta |
| --- | --- | --- | --- | --- |
| S1 | Media (posible regresión oculta) | `apps/portal/src/components/assurance/AssuranceTicketDrawer.p1.spec.tsx:202` | `toContain('text-iwana-neutral-700')` sobre el string siempre es verdadero (`placeholder:` en todo `Select`) | Comparar por token exacto con `split(/\s+/)` |
| S2 | Media (posible regresión oculta) | `e2e/tests/portal-dashboard-empresa.spec.ts:1643-1649` | La guarda CA-PA-03 «sin lima» no ve `--chart-2` | Ampliar `limeNodes` a `/iwana-secondary\|--chart-2/` |
| S3 | Media | `apps/web/src/lib/ui-dark-primitives.spec.tsx:6-29` y specs de foco | Nada prueba que `.dark` redefina `--color-focus`, `--color-line` ni `--iwana-shadow-*` | Spec en `packages/ui` que lea `globals.css` y afirme §2.2-§2.4 |
| S4 | Media-baja | `InventoryClient.spec.tsx:2178`, `MigrationUispUserNamesImport.spec.tsx:193`, `VisualLanguage.spec.tsx:51` | Sin prueba de envío de `<form>` con `Button type="submit" loading` | Spec con `<form onSubmit>` y segundo clic en consumidor |
| S5 | Media-baja | `packages/ui/src/components/PulseAttention.spec.tsx:278` | Se perdió la cobertura de severidad y área en `packages/ui` | Afirmar el `textContent` del `li` |
| S6 | Baja | `InventoryClient.spec.tsx:2187`, `MigrationUispUserNamesImport.spec.tsx:200` | `toBeEnabled()` reemplazado en vez de complementado | Dejar ambas aserciones |
| S7 | Baja | `e2e/tests/portal-settings-branding-smoke.spec.ts:460`, comentario `:16` | Color calculado sustituido por clase; comentario desfasado | Afirmar color resuelto o corregir comentario |
| S8 | Baja | `packages/ui/src/components/DashboardPrimitives.spec.tsx:161-176`, `:219-225` | Se quitaron `focus-visible:ring-2` y `not hover:shadow` | Restituirlas |
| S9 | Informativa | `dashboard-metrics-states.spec.tsx:157` | Fija `hover:shadow-iwana-active` que §3.3/§3.5 retiran | Se invierte en la ola 2 |
| S10 | Baja, decisión | `DashboardPrimitives.spec.tsx:54-56`, `Tone.ts` | Relleno `neutral` `gray-400/500` → `iwana-neutral-400/500` sin fila en §2.9 | Veredicto ds-owner en B5 |

**Sin cubrir en `VisualLanguage.spec.tsx`:** `errorOrigin` por defecto de `Select`/`MultiSelect`/`DatePicker` y de `FormField`; `scrollIntoView` y `data-fade-*` de `Tabs`; API nueva de `AttentionQueue`; `Button loading` con `asChild`.

**No verificado por B4:** specs de `apps/` y E2E no ejecutadas (veredicto por lectura); `DashboardClient.spec.tsx` del portal (protegido); contraste y aspecto (B5).

**Destino (orquestador):** S1-S8 → `sr-qa` (corrección B4); S10 → `ds-owner` en B5; S9 → ola 2.

### Corrección S1-S8

`sr-qa`, 2026-12-11, solo specs (sin tocar producción). S9 y S10 no se tocaron.

| # | Estado | Archivo | Cambio |
| --- | --- | --- | --- |
| S1 | Corregido | `apps/portal/src/components/assurance/AssuranceTicketDrawer.p1.spec.tsx` | Compara el token exacto con `split(/\s+/)`. Nota: en `Select.tsx:512` el trigger ya no lleva `placeholder:`, así que el falso positivo descrito por B4 hoy no se daba; la aserción queda igualmente más estricta |
| S2 | Corregido | `e2e/tests/portal-dashboard-empresa.spec.ts` | `limeNodes` busca `/iwana-secondary\|--chart-2/`. Con la guarda ampliada, vencidos y área Facturación siguen en 0 |
| S3 | Creado | `packages/ui/src/styles/globals.dark-tokens.spec.ts` | Lee `globals.css` y afirma las redefiniciones de `.dark`: `--color-focus` (§2.4), `--color-line` y `--color-line-subtle` (§2.2), `--color-line-control` sin redefinir, las cuatro `--iwana-shadow-*` en `:root` y `.dark`, `rest` transparente y overlay oscuro sin anillo de 8 % (§2.3) |
| S4 | Agregado, sin defecto | `packages/ui/src/components/VisualLanguage.spec.tsx` | `<form onSubmit>` + `<Button type="submit" loading>`: el envío NO se dispara (pasa en verde) y un control sin `loading` sí lo dispara, para que no pase en vacío. No hay `[DEFECTO B1]`. No se añadió el «segundo clic en consumidor» de la propuesta |
| S5 | Restituido | `packages/ui/src/components/PulseAttention.spec.tsx` | El `textContent` del `li` afirma severidad (`En riesgo: Fila 1`, `Atención: Fila 2`) y área (`Empresas`) |
| S6 | Restituido | `InventoryClient.spec.tsx`, `settings/migration/MigrationUispUserNamesImport.spec.tsx` (portal) | `toBeEnabled()` vuelve junto a `not aria-disabled` |
| S7 | Corregido | `e2e/tests/portal-settings-branding-smoke.spec.ts` | Compara el color calculado de la alerta con el de una sonda `var(--color-error-700)` y descarta `rgb(220, 38, 38)`; comentario de cabecera y título del caso corregidos |
| S8 | Restituido | `packages/ui/src/components/DashboardPrimitives.spec.tsx` | `focus-visible:ring-2` en el botón activo de `MetricCard` y `not hover:shadow` en la tarjeta en reposo |

**Conteo real (en serie, `--maxWorkers=2` / `--workers=1`):** `packages/ui` (4 suites: las 3 tocadas + la nueva) 117 tests en verde; portal (3 suites) 160 en verde y 1 skipped preexistente (`InventoryClient.spec.tsx:3073`, no es de esta corrección); E2E `portal-settings-branding-smoke` 6 de 6; E2E `portal-dashboard-empresa -g "ADMIN: tres series"` 1 de 1.

**No verificado:** corrida completa de `packages/ui` y del portal; el resto de `portal-dashboard-empresa.spec.ts` (solo el caso de S2); el cambio de S7 solo se corrió con la red simulada; la nueva spec de S3 no se contrastó con una mutación de `globals.css`; lint y typecheck (B6).

### Revisión complementaria (specs cambiadas después de B4)

`test-change-reviewer`, 2026-12-11, solo lectura (consolidado por el orquestador). Revisó `DashboardClient.spec.tsx` del portal (solo hunks de la ola), `PulseAttention.spec.tsx`, `ProgressMeter.spec.tsx`, `globals.dark-tokens.spec.ts`, `portal-dashboard-empresa.spec.ts` y `web-centro-control-portada.spec.ts:840`. **Veredicto:** todos son ajuste exigido por el contrato (§2.3, §2.9, §3.5bis, §3.5ter, §3.11, §3.33 v2.32); ninguna regresión oculta. `web-centro-control-portada.spec.ts:840` sigue probando que no se pintan filas reales ni «0».

| # | Gravedad | Dónde | Hueco | Propuesta |
| --- | --- | --- | --- | --- |
| A | Baja | `apps/portal/src/components/dashboard/DashboardClient.spec.tsx:~1100` | Tras expandir solo se cuenta `toHaveLength(8)`; se pierde el orden «En riesgo» → «Atención» en el límite | Afirmar que `queueLabels().slice(4)` empieza por `Atención:` |
| B | Baja | `e2e/tests/web-centro-control-portada.spec.ts:~221` | Tope `<= 6` sin actualizar a 4 | `<= 4` si la fixture trae más de 4 filas |
| C | Media | `packages/ui/src/styles/globals.dark-tokens.spec.ts` | No afirma el cableado `@theme { --shadow-iwana-X: var(--iwana-shadow-X) }`, razón de la enmienda v2.32 (b) | Regex sobre las cuatro líneas de `@theme` |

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
1. *Valores arbitrarios en U3:* **aceptada** la interpretación (`[..]` se juzga por su utilidad: `w-[28rem]` y `grid-cols-[…]` son layout; `[&_svg]:size-4` es medida y cuenta; `!` siempre prohibido). Es una aclaración que estrecha una lectura literal que habría prohibido `w-*` permitido en la misma tabla.
2. *`h-full`, `min-h-0`, `size-full`:* **se permiten sobre primitives contenedor** (`Card`, `Alert`, `Dialog*`, `SkeletonBlock`, `Tabs*` de panel) y **siguen contando sobre primitives de control** (`Button`, `Input`, `Select`, `Textarea`, `DatePicker`, `MultiSelect`, `Badge`): en un contenedor llenar al padre o dejar encoger es layout (igual que `min-w-0`, ya permitido); en un control, redefine la altura que es una `size`. `SkeletonBlock` además queda **exento de las categorías medida y forma**: `h-* w-* rounded-*` son su API (es el tamaño final del bloque que reemplaza).
3. *`*Panel` de dominio en U6:* **no se cuenta si compone `Card`**; U6 detecta el componente local cuyo elemento raíz es nativo y trae clases de superficie (`rounded-*`, `border`, `shadow-*`, `bg-*`), que es redibujar la `Card`. `Portal*`, `*Button`, `*Alert` y la colisión con el barrel se mantienen. U6 sigue **medida, no encendida**, hasta rehacer el conteo con este criterio y fijar su línea base (antes de la ola 6). Enmienda propuesta v2.32 (c).

**(d) S10, relleno `neutral` `gray-400/500` → `iwana-neutral-400/500`.** **Aceptado con condición y con fila nueva en §2.9.** Contrastes calculados con `globals.css`: en oscuro mejora (`gray-500` 2,97:1 → `neutral-500` 6,46:1 sobre `dark-surface-3`); en claro baja (`gray-400` 2,54:1 → `neutral-400` 1,98:1 sobre blanco). Para un relleno ordinal decorativo (`soft`/`default`, §5.5 v1.1) con leyenda y texto no cambia lo que se entiende; para un objeto gráfico no sirve (1.4.11), y para eso existe `graphic` = `neutral-600` (3,45:1 claro, 4,16:1 oscuro). Por eso la pantalla debe pasar `graphic` en el hueco (P2 de arriba); el Tone no se vuelve a tocar. Enmienda propuesta v2.32 (d).

**(e) B3.**
1. *«Ver» en todas las filas de web:* **no es defecto de B1 ni de a11y**: el nombre accesible «Ver: {asunto}» es único por fila. «Ver» es el verbo correcto cuando la fila lleva a una lista; `row.actionLabel` se pasa solo donde el destino es una acción (la lámina usa «Reasignar» en una orden vencida). Se resuelve en la adopción del Inicio de web (ola 2) con `system-vocabulary-review`. **P3**.
2. *PNG de `portal-settings-access-ui` y `portal-settings-organization-ui`:* **no regenerar en la ola 0; regenerar al cerrar la ola 1.** Estas dos pantallas dibujan `Table`, `Checkbox` y `Dialog`, que la ola 1 cambia otra vez; regenerar ahora los dejaría desfasados de nuevo y fijaría una línea base intermedia. La ola 0 se commitea en local (ADR-107) y el push sale por tren con la ola 1, así que no hay un rojo publicado en medio. Condiciones: sr-qa regenera `chromium-linux`; los `chromium-win32` (hay una pareja por plataforma en `e2e/tests/*-snapshots/`) los regenera el dueño en su equipo Windows o se quedan fuera con el motivo anotado; ds-owner compara cada PNG contra la lámina antes de aceptar; commit separado del código.

### Enmiendas (aprobadas por el dueño/CTO e incorporadas al contrato)

**Enmienda v2.32 — Aprobada 2026-12-11, incorporada en v2.32** (el número v2.30 de la propuesta ya lo ocupaba otra entrada del contrato)

- **(a) §3.33, tabla `AttentionQueue`, y §3.5ter:** añadir al final de la fila `AttentionQueue`: «Filas visibles por defecto: **4**; el resto detrás de «Ver N más» (misma altura que el esqueleto, cuatro filas). El Inicio y los tableros de módulo no lo cambian. CA-PA-01 (primer viewport a 1440 × 900) se conserva en 900 px.» Efecto en código: `AttentionQueue.tsx:67` pasa de 6 a 4 (aditivo; el Inicio lo pasa explícito mientras tanto).
- **(b) §2.11:** sustituir el bloque `@theme { --shadow-iwana-X: … }` y `.dark { --shadow-iwana-X: … }` por: «Las sombras se definen en `:root` y `.dark` como `--iwana-shadow-{rest,active,overlay,stuck}` (valores de §2.3, sin cambio) y `@theme` las referencia con `--shadow-iwana-X: var(--iwana-shadow-X)`. Motivo: Tailwind 4.2 inlinea el literal de `--shadow-*` en la utilidad y un valor redefinido en `.dark` no se aplicaría. `--iwana-shadow-*` es interno: las pantallas usan solo `shadow-iwana-*`.»
- **(c) §4.3, última fila:** «`!` siempre prohibido. Un valor arbitrario `[..]` se juzga por su utilidad: es layout (permitido) si la utilidad lo es (`w-[28rem]`, `grid-cols-[…]`) y cuenta como su categoría si no lo es. `h-full`, `min-h-0` y `size-full` se permiten sobre `Card`, `Alert`, `Dialog*`, `SkeletonBlock` y `Tabs*`, y siguen prohibidos sobre los controles. `SkeletonBlock` queda exento de medida y forma.» **§4.5, U6:** «`*Panel` cuenta solo si su raíz es un elemento nativo con clases de superficie; una composición de `Card` no cuenta.»
- **(d) §2.9, tabla por rol:** fila nueva «`bg-gray-400` / `dark:bg-gray-500` en relleno ordinal decorativo → `bg-iwana-neutral-400` / `dark:bg-iwana-neutral-500` (1,98 claro y 6,46 oscuro; no sirve como objeto gráfico). Objeto gráfico → `emphasis="graphic"` (`neutral-600`, 3,45 / 4,16).»

### Qué devuelve a quién

| Destino | Qué |
| --- | --- |
| **B1 (`fe-platform`)** | P1: `w-full` en el contenedor `compact` de `ProgressMeter` y su prueba. Nada más: el resto no es de primitives |
| `sr-qa` | CA-PA-04: la barra mide más de 100 px; S3 de B4 (prueba de `globals.css`); tras la ola 1, PNG de ajustes |
| Sesión dueña de `DashboardClient.tsx` (portal) | `maxVisible={4}` y el spec «seis visibles»; `Button size="lg"` de B1 sigue pendiente |
| Ola 2 | franjas con `--chart-*` y `graphic`, selector de periodo en la `ChartCard`, `actionLabel` de web |
| Orquestador / dueño / CTO | — (Enmienda v2.32 (a)-(d) aprobada e incorporada; pendiente solo la ejecución de las filas anteriores) |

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

| Paquete         | Suites antes → después | Tests antes → después | Skipped antes → después | Fallidos |
| --------------- | ---------------------- | --------------------- | ----------------------- | -------- |
| `@iwana/ui`     | 19 → **23**            | 201 → **308**         | 0 → 0                   | 0        |
| `@iwana/web`    | 47 → **48**            | 445 → **449**         | 0 → 0                   | 0        |
| `@iwana/portal` | 498 → **500**          | 6126 → **6142**       | 1 → 1                   | 0 (ver 1)|

Nada baja y `Skipped` no sube; el único skipped del portal es el de B0 (`InventoryClient.spec.tsx:3068`). Cobertura no medida (mismo motivo que B0).

Atribución de las altas:

- `ui` (+4 suites, +107 tests): `VisualLanguage.spec.tsx` (B1), `globals.dark-tokens.spec.ts` (B1/B4), `src/architecture/ui-reuse.arch.spec.ts` y `ui-reuse.engine.spec.ts` (B2; las dos suman 68 tests), y los casos de `ProgressMeter.spec.tsx` (corrección B4/B5) y `PulseAttention.spec.tsx` (v2.32). Ninguna prueba borrada.
- `web` (+1 suite, +4 tests): `ui-reuse.arch.spec.ts` (B2). Sin más altas.
- `portal` (+2 suites, +16 tests): `ui-reuse.arch.spec.ts` (B2, +1 suite y +4 tests); `api-client-contract-plan-price.spec.ts` (otra sesión, +1 suite, 2 tests); el resto (~10 tests) viene de specs de la sesión de contratos CRM (`ChangeContractPlanDialog.spec.tsx` +6, `contracts-dialogs.behavior.spec.tsx` +1) y del cambio de `DashboardClient.spec.tsx`; atribución por conteo de líneas `it(` del diff, aproximada.

### Resultados por gate

| Gate                         | Estado                | Evidencia                                                                                                                                                                     |
| ---------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint                         | **cumple**            | `pnpm --filter @iwana/{ui,portal,web} lint`: 0 errores; avisos: ui 0, portal 42, web 7 (`react-hooks/exhaustive-deps`; no hay línea base de avisos, no verificado si son previos). |
| Typecheck                    | **cumple**            | `pnpm --filter @iwana/{ui,portal,web} typecheck` (`tsc --noEmit`): exit 0 en los tres.                                                                                         |
| Tests `ui`                   | **cumple**            | `pnpm exec turbo run test --filter=@iwana/ui --force --concurrency=1 -- --maxWorkers=2`: Suites 23/23, Tests 308/308.                                                         |
| Tests `web`                  | **cumple**            | idem `@iwana/web`: Suites 48/48, Tests 449/449.                                                                                                                                |
| Tests `portal`               | **cumple** (1.ª corrida roja, 2.ª verde) | 1.ª: 499/500 suites, 1 fallido, 1 skipped, 6140 pasados, 6142 total. 2.ª, tras `pnpm ui:baseline`: Suites 500/500, Tests 1 skipped, 6141 pasados, 6142 total.             |
| Gate de reutilización        | **cumple**            | `pnpm ui:baseline`: «[portal] línea base actualizada», «[web] sin cambios», «[ui] sin cambios», exit 0. El script se niega (exit 1) si algún número sube; salió 0, así que no hay deuda nueva. `src/architecture` de los tres (`jest src/architecture --maxWorkers=2`): ui 2 suites/68 tests, portal 2/5, web 2/5, todas verdes. |
| OpenAPI, migraciones, backend | **no aplica**         | El alcance es `packages/ui`, `apps/web`, `apps/portal`; no hay endpoints, migraciones ni `*.module.ts` de la ola (los cambios de `apps/api` son de otra sesión).              |
| No PII en logs               | **cumple** (acotado)  | Sin `logger.*` ni `console.*` en el código de producción modificado de los tres paquetes (búsqueda sobre `git diff HEAD`). No revisé los archivos sin cambios.               |
| Vulnerabilidades críticas    | **no aplica**         | El único cambio en `package.json` raíz es el script `ui:baseline`; ninguna dependencia ni `pnpm-lock.yaml` cambia. No corrí `pnpm audit`.                                      |
| Boundaries / `test-change-reviewer` | **sin evidencia en este bloque** | No hay backend de la ola. La revisión de pruebas ajustadas es la de B4 (arriba); no la repetí. |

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

| Paquete | Suites | Tests (pasados / fallidos / total) | Skipped | Cobertura | Duración |
| --- | --- | --- | --- | --- | --- |
| `@iwana/ui` | 23/23 | 312 / 0 / 312 | 0 | no medida | ~10 s |
| `@iwana/web` | 48/48 | 449 / 0 / 449 | 0 | no medida | ~27 s |
| `@iwana/portal` | 500/500 | 6143 / 0 / 6144 | 1 | no medida | ~5 min 50 s |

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

| # | Gravedad | Hallazgo | Cierre |
| --- | --- | --- | --- |
| 1 | Media | §8.0 de `web-centro-control-portada` vacío: con 6 filas, la fila vigilada queda tras el pliegue | `sr-qa`: `expandQueue` + `toHaveCount(6)`; con `HISTORY_RECENT` (mutación revertida) falla (7) |
| 2 | Media | Sin cobertura táctil de 44 px tras `toBe(40)` | `sr-qa`: `describe 'con puntero grueso'` (`hasTouch`, `isMobile`, 390×844; confirma `matchMedia('(pointer: coarse)')`): «Crear perfil», «Usar este perfil» y «Crear sede» `toBe(44)`, en verde |
| 3 | Baja | `expandQueue` condicional (posible flake) | Espera `aria-busy` y `toBeVisible()` sin `if` |
| 4 | Baja | CA-PP-03 no fija 4 ni el orden completo | `toHaveLength(4)` y orden sobre las 6 desplegadas |
| 5 | Baja | Títulos «target 44px» con alto 40 | «alto de Button md con ratón» |
| 6 | Baja | Nada fija la receta de tamaño de `Button` | `VisualLanguage.spec.tsx` «receta de tamaño (§3.1 v2.32, D3)» para `md`, `sm`, `icon`, `icon-sm`; quitar `pointer-coarse:h-11` (mutación revertida) da 1 rojo |
| 7 | Baja | `Avatar.spec` solo recorre `variant="default"` | `fe-platform`: añade `soft`; título «circular por defecto» |
| 8 | Baja | «Volver a la lista» de `AccessControlSettingsClient.tsx:1796` conserva `min-h-11` (§4.3) y su spec lo fija | Deuda de adopción, ola 5 (Configuración) |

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

| Paquete | Suites B0 → ahora | Tests B0 → ahora | Fallidos | Skipped |
| --- | --- | --- | --- | --- |
| `@iwana/ui` | 23 → **54** | 312 → **596** | 0 | 0 → 0 |
| `@iwana/web` | 48 → 48 | 449 → 449 | 0 | 0 → 0 |
| `@iwana/portal` | 500 → 500 | 6144 → 6144 | 0 | 1 → 1 |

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
