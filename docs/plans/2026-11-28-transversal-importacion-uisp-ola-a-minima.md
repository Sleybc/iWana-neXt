# Plan: importación UISP, ola A mínima

> **Para agentes:** sub-skill obligatoria `executing-plans` (modo subagente). Pasos con casillas `- [ ]`.

**Objetivo:** guardas y observaciones de facturación de UISP según la [spec de facturación fiel](../specs/2026-11-28-transversal-importacion-uisp-facturacion-fiel.md) §12–§13 (D-A5, aprobada el 2026-11-28).

**Arquitectura:** cambios puros en `apps/api/src/modules/migration/uisp/` (parser, simulación y mapeo de promoción), cinco códigos nuevos en la lista `as const` de observaciones del contrato compartido y su texto en el portal. Sin migración tenant ni cambios en la conciliación.

**Stack:** NestJS, Jest (`--maxWorkers=2`, en serie), Zod/TS en `packages/shared`, Next.js en `apps/portal`.

---

### Tarea 1: guarda de coberturas (CA-A4)

**Archivos:** `uisp/uisp-promotion-mapping.ts` (`paymentCovers`) y su spec.

- [ ] Prueba roja: una cobertura `{ invoiceId: '1', creditNoteId: '9', amount: 10 }` no aparece en el resultado; lo mismo con `refundId`; `creditNoteId: null` sí aparece.
- [ ] Implementar: `continue` si `creditNoteId` o `refundId` no son nulos ni indefinidos.
- [ ] Prueba verde.

### Tarea 2: contrato y parser

**Archivos:** `packages/shared/src/contracts/migration/migration-import.contract.ts`, `uisp/uisp-parser.ts` y su spec.

- [ ] Añadir `FACTURA_CON_IMPUESTO`, `FACTURA_CON_DESCUENTO`, `COBERTURA_NOTA_CREDITO`, `REEMBOLSO_SIN_IMPORTAR` y `FACTURA_PROFORMA` a la lista de observaciones.
- [ ] Prueba roja en el parser: el paquete de un cliente expone `refundsCount` (número de registros de `refunds.json`, 0 si falta o no es arreglo), sin tipar los registros.
- [ ] Implementar y dejar la prueba en verde.

### Tarea 3: observaciones en la simulación

**Archivos:** `uisp/uisp-simulation.ts` y `uisp/uisp-simulation.spec.ts`.

- [ ] Pruebas rojas, una por código (§13): impuesto, descuento de cabecera, descuento de renglón, cobertura con nota crédito, cobertura con reembolso, registro en `refunds.json` y proforma.
- [ ] Prueba roja: la proforma no se guarda como intermedia `DOCUMENTO_COBRO` ni suma a `leidos`, y no aparece en los rechazos.
- [ ] Prueba roja de no regresión: un paquete sin nada de lo anterior da los mismos registros, conteos y observaciones que antes.
- [ ] Implementar y dejar todo en verde.

### Tarea 4: promoción y conciliación

**Archivos:** `migration-promotion.service.spec.ts` (o el spec de integración existente).

- [ ] Prueba: un pago con cobertura `creditNoteId` + `invoiceId` no llama a `allocateImported`.
- [ ] Integración contra Postgres si hay base local: ZIP sintético con los cinco casos; la proforma no entra y el lote concilia. Si no hay base, dejarlo dicho.

### Tarea 5: portal

**Archivos:** el mapa de textos de observaciones del detalle de lote en `apps/portal` (con `system-vocabulary-review`).

- [ ] Texto para cada código, en español de operador, que diga que el lote necesita la importación completa de facturación.

### Tarea 6: cierre

- [ ] Typecheck y lint de `api`, `shared` y `portal`; specs afectados en serie.
- [ ] Revisiones: `contract-drift-reviewer`, `boundary-reviewer` y `test-change-reviewer` si cambió algún spec existente.
- [ ] HLD as-built §8–§9 y commit con `iwana-checkpoint-commit`.
