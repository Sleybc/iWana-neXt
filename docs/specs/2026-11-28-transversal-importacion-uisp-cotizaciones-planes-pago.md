# Spec — Transversal · Importación UISP: ola E, cotizaciones y planes de pago

**Versión:** 0.3 (2026-11-28: §9, cierre sin código)
**Estado:** Cerrada sin código (CA-E4). El usuario confirmó el 2026-11-28 que el ISP no usa cotizaciones ni cobro automático con tarjeta en UISP; B10 queda como «no existe en la fuente».
**Fecha:** 2026-11-28
**Emisor:** Claude Code, con criterio de AI-DATA-ENG
**Módulos:** plataforma (migración) · MOD05 CRM · MOD14 Facturación
**Relacionado:** [anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) §2.6–§2.7 · [spec base](2026-11-10-transversal-exportacion-importacion-suscriptor-uisp.md) · [ADR-110](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) D3, D13 · plan maestro, brecha B10

---

## 0. Problema

La exportación de UISP incluye `quotes.json` y `payment_plans.json`. El parser los ignora (`uisp/uisp-parser.ts` lee solo cliente, servicios, facturas, pagos, tickets y tareas) y llegaron vacíos en la muestra.

## 1. Lo que dice la fuente y lo que hay en destino

### 1.1 Cotizaciones

- **Fuente:** existen en UISP con numeración propia, ítems, descuento, impuestos, notas visibles e internas y estado Abierta / Aceptada / Rechazada; un servicio puede estar «Cotizado» ([referencia UISP CRM](../referencias/REFERENCIA-UISP-CRM-MOD05-v1.1.md) l.87-88, l.130). Forma de `quotes.json`: **solo verificable con datos reales**.
- **Destino:** el plan maestro dice que iWana no tiene cotización al cliente; no es exacto. CRM tiene `quotes` activa (`028_create_crm_quotes_and_contracts.ts:40-56`, `crm/quotes/entities/quote.entity.ts`, montada en `crm.module.ts`), pero es la cotización **comercial de un prospecto**: un plan y un valor mensual (`plan_id`, `plan_snapshot_json`, `monthly_amount`), estados `DRAFT, SENT, APPROVED, REJECTED, EXPIRED`, sin ítems, sin numeración, sin `external_id` ni `import_batch_id`. Aceptarla solo cambia el estado (`quotes.service.ts:104-106`).
- **Encaje:** malo. Una cotización de UISP tiene renglones, impuesto y número; la de iWana no. Forzarla obliga a perder detalle o a cambiar una entidad viva del embudo comercial por un dato histórico.

### 1.2 Planes de pago

- **Fuente:** UISP solo describe «planes de pago recurrente con el proveedor», ligados a tarjetas con autopago (l.193): una suscripción de cobro automático en la pasarela. **No existe en la fuente** un plan de cuotas sobre deuda (anexo §2.7).
- **Destino:** no hay plan de pago, acuerdo ni financiación en iWana (verificado en `packages/database/src/entities` y `migrations/tenant`).
- **Encaje:** ninguno. Además, una suscripción de pasarela puede traer identificadores del proveedor de pagos que iWana no debe guardar.

## 2. Decisión abierta

| # | Decisión | Recomendación | Alternativas |
| --- | --- | --- | --- |
| D-E1 | Qué hacer con cotizaciones y planes de pago | **Planes de pago: no se importan**, en ningún caso; la simulación los cuenta. **Cotizaciones: no se importan como entidad.** La simulación las cuenta por estado y, si el ZIP trae su PDF, el PDF entra como soporte documental del suscriptor (ADR-110 D13). Si la ola 0 no encuentra registros, la brecha se cierra como «no existe en la fuente». | (b) Cotización de UISP → `quotes` de CRM con estado equivalente (Abierta→`SENT`, Aceptada→`APPROVED`, Rechazada→`REJECTED`): exige `external_id`, `import_batch_id` y reversión en una tabla comercial viva, y pierde renglones e impuesto. (c) Tabla nueva de cotizaciones históricas de solo lectura: modelo nuevo para un dato sin uso operativo. (d) Resumen de cada cotización como nota del suscriptor: legible, pero mezcla historial comercial con notas de atención. |

El plan maestro recomendaba «soporte documental si existen; nada si no». Esta spec lo afina: solo el PDF va a soporte documental; el JSON no tiene dónde vivir sin modelo nuevo.

## 3. Alcance si D-E1 se aprueba como se recomienda

**Entra:**

- Lectura de `quotes.json` y `payment_plans.json` en el parser con el patrón existente: ausente es `[]`, JSON inválido es `JSON_INVALIDO` (`uisp-parser.ts:148`, `:193-194`). Solo se valida `id`.
- Conteos en la simulación: «cotizaciones no importadas» por estado y «planes de pago no importados». Sin escribir sus datos en intermedias: se cuentan y se descartan, para no guardar identificadores de pasarela ni cifrados innecesarios.
- PDF de cotización, **solo si la ola 0 muestra que el ZIP los trae** (por ejemplo, bajo una carpeta propia como `invoices/<n>.pdf` para las facturas): entra a `subscriber_documents` con `external_id` = `uisp:document:quote-<id>` y el mismo flujo de los demás soportes (`createSubscriberDocument` del puerto de CRM).

**No entra:** cotizaciones como entidad, planes de pago, servicios en estado «Cotizado» (ya se tratan con el mapeo de servicios de la spec base).

## 4. Correspondencia campo a campo

| UISP | iWana | Regla |
| --- | --- | --- |
| `quotes.json` (registro) | ninguno | Se cuenta por estado. |
| PDF de la cotización (si existe) | `subscriber_documents` | `external_id` `uisp:document:quote-<id>`; nombre visible «Cotización importada <número>». |
| `payment_plans.json` (registro) | ninguno | Se cuenta. |

## 5. Conciliación, reversión, supresión y K2

- **Conciliación:** sin efecto. Una cotización no es cartera; un plan de pago tampoco.
- **Reversión:** el PDF importado como soporte se revierte con los demás soportes del lote (ya cubierto por `revertBatch` del puerto de CRM).
- **Supresión del titular e inventario K2:** sin columnas nuevas. El soporte documental ya está en el manifiesto de supresión (`subscriber_documents`, 7 entradas) y sigue su regla de objetos importados.

## 6. Criterios de aceptación

- **CA-E1:** un ZIP con cotizaciones y planes de pago se simula sin error y el resumen muestra cuántos hay de cada uno y que no se importan.
- **CA-E2:** ningún dato de un plan de pago queda en intermedias, auditoría ni logs.
- **CA-E3:** si el ZIP trae el PDF de una cotización, la ficha lo muestra como soporte; revertir el lote lo retira.
- **CA-E4:** sin cotizaciones ni planes en la fuente, B10 se registra cerrada como «no existe en la fuente» y esta ola no escribe código.

## 7. Gobierno

- Sin enmienda de ADR: la recomendación no añade entidades a ADR-110 D3; el PDF usa el `external_id` de soporte documental de D13.
- Siguiente paso: ola 0 §3. Si confirma que no hay registros, esta spec se cierra en v0.2 sin plan ejecutable. Si los hay, aprobación de D-E1 y plan pequeño (parser, simulación, soporte documental).

## 8. Actualización con la muestra real (v0.2)

Según el [anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) §6:

- `quotes.json` y `payment_plans.json` existen en la exportación, sin registros en la muestra.
- El cliente trae `hasPaymentSubscription` y `hasAutopayCreditCard`, lo que confirma que el plan de pago de UISP es la suscripción de cobro automático con la pasarela.
- Una muestra vacía no prueba que no haya registros en producción. Para cerrar B10 sin código hace falta el conteo por API (seguimiento S-1 del anexo) o la confirmación del usuario de que el ISP no usa cotizaciones ni pagos automáticos.

## 9. Cierre sin código (v0.3)

El 2026-11-28 el usuario confirmó que el ISP no usa cotizaciones ni cobro automático con tarjeta en UISP: «No los usamos, cierra la ola E». Con la muestra vacía de §8 se cumple CA-E4:

- La brecha B10 se cierra como «no existe en la fuente».
- No hay plan ejecutable ni cambios de código. El importador sigue sin leer `quotes.json` ni `payment_plans.json`.
- La decisión D-E1 no se toma: deja de ser necesaria.
- Si el ISP empieza a usar cotizaciones o cobro automático antes de migrar, esta spec se reabre desde §3.
