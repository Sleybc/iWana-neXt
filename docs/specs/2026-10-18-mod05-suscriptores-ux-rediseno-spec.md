# MOD05 — CRM / Suscriptores · Spec UX de rediseño (lista y ficha 360)

**Fecha:** 2026-10-18 · **Versión:** 1.0 · **Estado:** Aprobado para los quick wins de la Ola 1 (G0 aprobado por el CTO en la sesión del 2026-10-18; ver [plan](../plans/2026-10-18-mod05-suscriptores-ux-quick-wins.md) §1). Los cambios estructurales de §4 siguen fuera de alcance.
**Emisor:** AI-EM-ARCH con criterio de AI-PROD-UX y AI-DS-OWNER
**Alcance de pantalla:** `/dashboard/crm/subscribers` (lista) y `/dashboard/crm/subscribers/[id]` (ficha)
**Autoridad:**
- [PRD-MOD05 Fase 04 vigente](../prds/PRD-MOD05-CRM-SUBSCRIBERS-FASE-04-v1.0.md), que sucede al PRD Subscriber inicial; este alcance de UX se limita a los quick wins aprobados por el CTO;
- `.agents/skills/iwana-identity-ui-review/references/component-recipes.md` (§2 tabla Firma, §3 cards, §4 tabs, §6 carga, §9 side peek, §10 Cmd+K, §13 timeline);
- [SPEC-PORTAL-SIDEPEEK-A11Y-v1.0](SPEC-PORTAL-SIDEPEEK-A11Y-v1.0.md) para la vista lateral;
- ADR-058 (PII cifrada y buscada por HMAC) y la Ley 1581.

**Método y límite:** el análisis se hizo **sobre el código**, sin sesión de uso en el navegador. La auditoría mecánica (`node .agents/skills/iwana-identity-ui-review/scripts/audit-ui.mjs apps/portal/src/components/crm/subscribers`) dio P0 0 · P1 0 · P2 0 · P3 8. La verificación visual queda como criterio de cierre de la Ola 2 del plan.

---

## 0. Hechos verificados en el código (2026-10-18, `main` en `d9018071`)

| # | Hecho | Fuente |
| --- | --- | --- |
| H1 | La búsqueda libre hace ILIKE sobre `firstName`, `lastName`, `businessName`, `nit` y `commercialName`. La cédula **no** entra porque se guarda cifrada (`documentNumberEncrypted`) y solo existe su HMAC | `subscribers.service.ts` ~L650 y L329-353 |
| H2 | `POST /crm/subscribers/search` acepta también un lookup exacto `{documentNumber \| nit \| email \| phone}` que compara por HMAC (o igualdad para el NIT). No pagina ni acepta filtros | `subscribers.controller.ts:217-260`; `subscribers.service.ts:985-1015` |
| H3 | El portal ya expone el lookup como `subscribersApi.search(params)`, pero ninguna pantalla lo usa. El placeholder de la lista promete «nombre, NIT o razón social» | `api-client.ts:6486`; `SubscribersListClient.tsx:346` |
| H4 | `SubscriberListItem` no trae plan, estado del servicio, saldo, zona, IP ni MAC | `subscriber.schema.ts:101-144` |
| H5 | No existe ninguna entidad de red (RADIUS, ONU, IP, MAC). Sí existen `coverage-zone` (tenant), tickets (`assurance`) y visitas (`wfm`) con `subscriberId` | búsqueda en `apps/api/src` |
| H6 | `Subscriber360Response` no incluye tickets, facturas ni diagnóstico | `api-client.ts:5702` |
| H7 | La ficha tiene 7 tabs en estado local (`activeSubscriberTab`), dos de ellas `StubCard` («Financiero», «Seguimiento») | `SubscriberDetailClient.tsx:78, 352, 395` |
| H8 | `SubscriberTabsContainer` envuelve tabs y contenido en una sola card y usa `portalTabActive/InactiveClassName`; tiene `role="tablist"` y `role="tab"` pero no `aria-controls`, `role="tabpanel"` ni navegación con flechas | `SubscriberTabsContainer.tsx:46-56` |
| H9 | El guardado de facturación captura el error solo con `console.error` y usa `<input>`/`<button>` crudos | `SubscriberDetailClient.tsx:262` |
| H10 | El encabezado: «Volver» es `button` + `router.push`; hasta 5 badges en mayúsculas de 10 px; texto de relleno «Suscriptor de la empresa» | `SubscriberHeader.tsx:59-107` |
| H11 | El diálogo de estado muestra «Razón» siempre, sin marca de obligatoria (solo lo es para `SUSPENDED` y `CANCELLED`), y reemplaza los errores genéricos por un texto fijo | `SubscriberStatusTransitionDialog.tsx:63, 133-139, 171` |
| H12 | `ContractCard` pinta el estado con clases Tailwind fijas (`STATUS_COLORS`), no con variantes de `Badge` | `ContractCard.tsx` |
| H13 | `Button` de `@iwana/ui` ya soporta `loading` (deshabilita y pone `aria-busy`) | `packages/ui/src/components/Button.tsx:65-82` |
| H14 | 8 spinners `animate-spin` hechos a mano | `ContractDetailDrawer.tsx:1230, 1252`; `ConvertExpedienteToContractDialog.tsx:331`; `CreateContractDialog.tsx:429, 695`; `TaxProfileBlock.tsx:260, 357, 417` |
| H15 | Hay dos máquinas de estado: la del suscriptor (`LEAD…CANCELLED`) y la de cada contrato (`DRAFT…ARCHIVED`). Ninguna pantalla explica cómo se relacionan | `subscriber-ui.ts:169-175`; `ContractCard.tsx` |

## 1. Matriz de diagnóstico

| # | Elemento | Problema | Impacto UX | Sev. | Resuelve |
| --- | --- | --- | --- | --- | --- |
| D1 | Búsqueda de la lista | No encuentra por cédula, teléfono ni correo (H1-H3) | La consulta más frecuente de soporte y cobranza falla | **P1** | QW1 |
| D2 | Facturación en la ficha | Falla silenciosa al guardar (H9) | El operador cree que guardó | **P1** | QW3 |
| D3 | Estados suscriptor vs. contrato | Dos flujos de suspensión sin relación explícita (H15) | No se sabe dónde ni con qué efecto suspender | **P1** | E4 (PRD) |
| D4 | Columnas de la lista | Faltan servicio, zona y saldo; sobran Tipo, Segmento y Creado (H4) | Hay que abrir la ficha para casi todo | P2 | E1 |
| D5 | Badges | Tres por fila y hasta cinco en el encabezado (H10) | El estado compite con atributos fijos | P2 | QW5, E1 |
| D6 | Tabs de la ficha | Dos stubs y «Vista general» duplica el encabezado (H7) | Callejones sin salida | P2 | QW2 |
| D7 | A11y de tabs | Sin `aria-controls`, `tabpanel` ni flechas; fuera de la URL (H8) | WCAG 4.1.2 y 2.1.1; se pierde la tab al recargar | P2 | QW2 |
| D8 | Fila de la tabla | Solo el nombre es enlace; sin vista lateral ni acciones | Ir y volver a la ficha para todo | P2 | E2 |
| D9 | Diálogo de estado | Razón siempre visible y sin marca; mensaje de la API perdido (H11) | Errores opacos y motivos no analizables | P2 | QW4 (parcial), E4 |
| D10 | Cambio de plan | No hay flujo | Tarea diaria sin camino guiado | P2 | E5 |
| D11 | Móvil / campo | Tabla con scroll horizontal, sin tarjetas ni tap-to-call | Inservible en terreno | P2 | E3 |
| D12 | Paleta de estados | `ContractCard` con colores fijos (H12) | Mismo concepto, distinto color | P2 | QW5 |
| D13 | Filtros | 4 selects de 48 px siempre visibles, sin chips ni vistas guardadas | La barra pesa más que lo que filtra | P3 | E2 |
| D14 | Encabezado | Relleno y «Volver» como botón (H10) | Espacio perdido; no abre en otra pestaña | P3 | QW5 |
| D15 | Carga | 8 spinners a mano (H14) | Inconsistencia con `Button loading` | P3 | QW6 |

**Fuera del dominio actual (no se diseñan como funcionalidad):** búsqueda por IP y MAC, diagnóstico técnico y estado de conexión. Requieren un ADR de dominio de red y a `data-eng` (RADIUS/OLT). En la ficha queda **reservado** el lugar, sin pestaña visible.

## 2. Arquitectura objetivo

### 2.1 Vista Lista: cola de trabajo

```
┌ Suscriptores ──────────────────────────────── [+ Nuevo suscriptor] ┐
│ [Texto | Documento | Teléfono | Correo] [🔍 ...................]   │
│ (Activos 1.204) (Suspendidos 38) (Contacto pendiente 12)            │
│ (Fiscal incompleto 9)            [Zona ▾] [Más filtros ▾] [Vistas ▾]│
├─────────────────────────────────────────────────────────────────────┤
│ Suscriptor            │ Servicio principal │ Estado    │ Zona   │ ⋯ │
│ Ana Ruiz              │ Hogar 300 Mb       │ ● Activo  │ Norte  │ ⋯ │
│ CC 1.020.***.**1      │ +1 servicio        │           │        │   │
└─────────────────────────────────────────────────────────────────────┘
```

- Búsqueda unificada (QW1), colas con conteo y filtros compactos. Las vistas guardadas siguen en E2.
- Columna Suscriptor en dos líneas; Tipo y Segmento salen de la tabla (E1).
- Clic en la fila abre la vista lateral; `Enter` o «Abrir ficha» navega (E2, según SPEC-PORTAL-SIDEPEEK-A11Y).
- Menos de 768 px: tarjetas con nombre, estado, dirección y botones de llamar y WhatsApp (E3).

### 2.2 Vista Ficha

```
┌ ← Suscriptores                                                     ┐
│ Ana Ruiz  ● Activo                        [Acción primaria] [⋯]    │
│ Persona natural · Residencial · CC 1.020… · 📞 300… · Calle 12 #4-5│
│ ⚠ 2 pendientes: datos fiscales, contacto        [Resolver]         │
├ Resumen │ Servicios │ Datos │ Tributario │ Cumplimiento   (?tab=)  │
├─────────────────────────────────────────────┬──────────────────────┤
│ Servicios y puntos de servicio              │ Pendientes           │
│ (Facturación / Soporte cuando existan)      │ Actividad reciente   │
└─────────────────────────────────────────────┴──────────────────────┘
```

- Tabs en `?tab=` y fuera de cualquier card envolvente (QW2). «Facturación», «Soporte» y «Actividad» aparecen cuando su integración exista (E6, E7).
- Una sola acción primaria según el estado y un menú de desbordamiento (E4).
- Avisos agrupados en un banner con conteo (E4; en la Ola 1 se conservan los componentes actuales).

## 3. Contrato de los quick wins (congelado para la Ola 1)

El alcance original era frontend. La actualización de QW1 del 2026-11-20 amplía el contrato de búsqueda del listado.

### QW1 — Búsqueda y filtros del listado

**Actualización 2026-11-20.** Se sustituye el selector de modos por una barra compartida con la misma interacción de Mesa de ayuda.

- Nombre y razón social admiten coincidencias parciales. Documento, NIT, teléfono y correo admiten coincidencias exactas. Un término numérico puede coincidir en más de un campo.
- Una pausa de 350 ms aplica el término junto con los filtros, el orden y la paginación existentes. Una búsqueda nueva vuelve a la primera página. El término viaja en el cuerpo de POST y la auditoría registra un marcador sin el valor.
- En escritorio, Estado, Tipo de persona, Segmento, Estrato y Etiqueta (si hay catálogo) aparecen bajo las colas. En móvil se mantienen en «Más filtros» y los cambios se confirman con «Aplicar». «Limpiar filtros» restablece también el campo de búsqueda.
  - _Nota 2026-12-26:_ reemplazado. En todos los anchos solo quedan visibles el buscador, las colas y «Más filtros»; los filtros y el orden van en un panel lateral con «Limpiar» y «Aplicar», y la franja de filtros activos se ve también en escritorio (contrato DS 2026-12-08 §3.15, posterior y del dueño).
- Los enlaces antiguos descartan los parámetros de modo y búsqueda. Los errores permiten reintentar y la proyección de resultados sigue ajustada a los permisos.

**Alcance del listado.** Oportunidades gestiona Contacto inicial y Prospecto, incluido el registro vinculado al contrato borrador. Suscriptores lista Activo, Suspendido y Cancelado cuando se ha registrado la primera activación del titular. El alcance se aplica también a la búsqueda y a los conteos. El alta comercial del portal abre «Nueva oportunidad».

### QW2 — Tabs de la ficha

| Regla | Detalle |
| --- | --- |
| R2.1 | La tab activa vive en `?tab=<slug>` (`router.replace`, sin scroll). Slug desconocido → `vista-general` |
| R2.2 | Se ocultan las tabs `financiero` y `seguimiento` (stubs). Un enlace antiguo con esos slugs cae en `vista-general` |
| R2.3 | Composición con `portalModuleTabsShellClassName` y `portalModuleTabsTrackClassName` (patrón de `OperationsModuleTabs.tsx`); el panel va **fuera** de la card de las tabs (recetas §3 y §4) |
| R2.4 | ARIA completo: `aria-controls` ↔ `id` del `role="tabpanel"` con `aria-labelledby`; roving tabindex; flechas izquierda/derecha, `Home` y `End` |
| R2.5 | Cambiar de tab y volver no pierde el estado de edición no guardado de la tab (mantener montado o elevar estado) |

### QW3 — Edición de facturación

**Actualización 2026-11-17.** Por solicitud del usuario, la tarjeta de Vista general queda de solo lectura con el ciclo actual, el nombre fiscal y el último pago. Se retira el formulario de referencia de la venta.

| Regla | Detalle |
| --- | --- |
| R3.1 | `<input>` y `<button>` crudos se reemplazan por `Input` y `Button` de `@iwana/ui` |
| R3.2 | El error de guardado se muestra en `PortalAlert variant="error"` dentro de la tarjeta, con el mensaje de `ApiError` si existe; el `console.error` se elimina |
| R3.3 | Guardar usa `Button loading`; el éxito se anuncia en una región `aria-live="polite"` |

### QW4 — Diálogo de cambio de estado (parcial)

| Regla | Detalle |
| --- | --- |
| R4.1 | «Razón» solo aparece cuando el destino es `SUSPENDED` o `CANCELLED`, y se marca obligatoria (`required`, `aria-required`, asterisco visible) |
| R4.2 | El error genérico muestra el mensaje de `ApiError` cuando existe; el texto fijo queda como respaldo |
| R4.3 | «Confirmar» usa `Button loading` en lugar de cambiar el texto |
| R4.4 | **No** se agregan catálogo de motivos ni previsualización de efecto sobre contratos: dependen de E4 |

### QW5 — Encabezado y paleta de estados

| Regla | Detalle |
| --- | --- |
| R5.1 | «Volver a suscriptores» pasa a `Link` de Next (`href="/dashboard/crm/subscribers"`) |
| R5.2 | Se elimina «Suscriptor de la empresa». Tipo y Segmento dejan de ser badges: van como texto secundario en una línea bajo el nombre (`Persona natural · Residencial`) |
| R5.3 | Quedan como badges solo: estado, anonimizado y contacto pendiente |
| R5.4 | `ContractCard` usa `Badge` con un `CONTRACT_STATUS_META` en `subscriber-ui.ts`: `DRAFT` neutral, `ACTIVE` `portalActiveBadgeVariant`, `SUSPENDED` warning, `TERMINATED` error, `ARCHIVED` neutral. Se elimina `STATUS_COLORS` |
| R5.5 | El estado nunca se comunica solo por color: badge con texto siempre (WCAG 1.4.1) |

### QW6 — Indicadores de carga

| Regla | Detalle |
| --- | --- |
| R6.1 | Los 8 spinners de H14 pasan a `Button loading` cuando están dentro de un botón, o a skeleton cuando representan la carga de un bloque (receta §6) |
| R6.2 | `audit-ui.mjs` sobre la carpeta debe dar **P3 0** |

## 4. Cambios estructurales (fases siguientes, no lanzados)

| # | Cambio | Dependencia / decisión | Dueño |
| --- | --- | --- | --- |
| E1 | Columnas «Servicio principal» y «Zona», documento en segunda línea | Ampliar la proyección de `SubscriberListItem` (contrato compartido) | `sr-backend` + `contract-drift-reviewer`, luego `fe-platform` |
| E2 | Vista lateral, chips de cola con conteo, «Más filtros», vistas guardadas, atajos | Endpoint de conteos; SPEC-PORTAL-SIDEPEEK-A11Y; atajos sin choque con `GlobalSearch` y desactivables (WCAG 2.1.4) | `prod-ux` → `ds-owner` → `fe-platform` |
| E3 | Lista en tarjetas para móvil y tap-to-call | Spec de `prod-ux` | `prod-ux` → `fe-platform` |
| E4 | Relación estado suscriptor ↔ contrato, flujo único de suspensión, catálogo de motivos y previsualización de efecto | **Decisión de producto: addendum al PRD-MOD05** | CTO + `prod-ux` |
| E5 | Asistente de cambio de plan | PRD con reglas de prorrateo (MOD06 Comercial) | CTO + `prod-ux` + `sr-backend` |
| E6 | Tab Soporte (tickets y visitas) | Lectura cruzada vía puertos del Modulith (`assurance`, `wfm`); ampliar `Subscriber360Response` | `sr-backend` + `boundary-reviewer` |
| E7 | Tab Facturación, saldo y cobranza | Módulo de facturación | pendiente de roadmap |
| E8 | Búsqueda por IP/MAC y diagnóstico de conexión | **ADR de dominio de red** (RADIUS/OLT) | `data-eng` + AI-EM-ARCH |

## 5. Criterios de aceptación de la Ola 1

| CA | Criterio | Verifica |
| --- | --- | --- |
| CA1 | Buscar una cédula existente devuelve el suscriptor y un filtro incompatible lo excluye | test de componente, navegador e integración PostgreSQL |
| CA2 | El término buscado solo viaja en el cuerpo de POST | test de componente |
| CA3 | Recargar la ficha conserva la tab; `?tab=financiero` cae en Vista general | test de componente + navegador |
| CA4 | Las tabs se recorren con flechas, `Home` y `End`, y cada tab apunta a su `tabpanel` | test de componente (axe sin violaciones) |
| CA5 | La tarjeta de Vista general muestra los datos de facturación vigentes y el último pago | test de componente y E2E |
| CA6 | «Razón» solo aparece y es obligatoria para Suspender y Cancelar; el mensaje de la API se muestra | test de componente |
| CA7 | `ContractCard` y el badge del suscriptor usan la misma escala de variantes | test de componente |
| CA8 | `audit-ui.mjs` sobre `components/crm/subscribers` da P0-P3 en 0 | script |
| CA9 | `pnpm --filter @iwana/portal test`, `lint` y `typecheck` verdes con conteo real de tests (sin caché) | `gate-verifier` |
