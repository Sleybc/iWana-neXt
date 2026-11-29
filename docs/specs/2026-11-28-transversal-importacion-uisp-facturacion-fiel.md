# Spec — Transversal · Importación UISP: ola A, facturación fiel

**Versión:** 0.4 (2026-11-28: §13 definición de la ola A mínima aprobada)
**Estado:** Aprobada **solo** en §12, §13 y D-A5 (ola A mínima). El usuario, el 2026-11-28, textual: «Apruebo la ola A mínima, lánzala cuando cierre la B». D-A1, D-A2, D-A3 y §1–§10 no se aprueban y quedan como diseño de reserva.
**Fecha:** 2026-11-28
**Emisor:** Claude Code, con criterio de AI-DATA-ENG
**Módulos:** plataforma (migración) · MOD14 Facturación
**Relacionado:** [anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) · [spec base](2026-11-10-transversal-exportacion-importacion-suscriptor-uisp.md) (CA-3, CA-4) · [ADR-110](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) D3, D5, D6, D7, D14 · [HLD as-built](../hlds/HLD-TRANSVERSAL-IMPORTACION-UISP-v1.0.md) §8–§9 · plan maestro, brechas B1–B4

---

## 0. Problema

Una factura de UISP entra hoy a iWana como `billing_documents` `IMPORTADO` con sus renglones, pero:

- el impuesto queda en 0 y el descuento se pierde (B1);
- las notas crédito no entran: la cobertura que trae `creditNoteId` se omite (B2);
- los reembolsos no se leen (B3);
- el autor de la factura es quien importa (B4).

La conciliación (`reconcileTenant`, `migration-promotion.service.ts:491`) compara facturado, pagado y saldo contra UISP sin notas crédito ni reembolsos. Un cliente con notas crédito concilia con diferencia, o por casualidad si otra diferencia la compensa.

## 1. Decisiones abiertas

| # | Decisión | Recomendación | Alternativas |
| --- | --- | --- | --- |
| D-A1 | Cómo entra una nota crédito | **Movimiento importado de solo lectura** en una tabla nueva de Facturación, que reduce la cartera del titular y, si UISP la aplicó a una factura, el saldo de esa factura. Sin numeración ni efecto fiscal. | (b) Pago importado con método «Nota crédito (importada)»: sin modelo nuevo, pero infla el recaudo y mezcla dinero recibido con ajustes. (c) Cortesía `AJUSTE_SOBRE_EMITIDO` (`203_billing_courtesies.ts`): solo aplica a `EMITIDO`, la conciliación no la resta y su semántica es otra. (d) Documento `IMPORTADO` de total negativo: rompe invariantes de la tabla. |
| D-A2 | Impuesto histórico: informativo o a reportes de IVA | **Informativo.** Se llenan `base_amount`, `tax_amount`, `vat_rate` del renglón y `subtotal`, `tax_total` del documento, y `vat_treatment` sigue en `IMPORTADO` para que cualquier reporte de IVA lo excluya (ADR-110 D5). | Entrar a reportes de IVA: exigiría que UISP sea la fuente fiscal de esos periodos, que no lo es (no hay numeración DIAN, CA-4). |
| D-A3 | Cómo se guarda el descuento (decisión nueva, no estaba en el plan) | Si UISP lo da **por renglón**: renglón neto y el descuento en el texto de la descripción. Si lo da **en cabecera**: un renglón propio «Descuento importado» con valor negativo, sujeto a que el plan ejecutable verifique los CHECK de `billing_document_lines`. | Columna `discount_amount` nueva en el renglón: más fiel, pero toca la entidad que usa la emisión normal. Perder el descuento y conservar solo el total: hoy pasa así y es lo que se quiere corregir. |
| D-A4 | Lotes ya promovidos (decisión nueva) | **Solo lotes nuevos.** Un lote promovido dentro de los 30 días de retención se completa revirtiendo y reimportando; uno purgado queda como está. | Acción «Completar facturación» sobre intermedias sin purgar, como «Actualizar autores»: más trabajo y otra ruta de escritura sobre documentos que ya pueden tener pagos nuevos (D14). |

## 2. Alcance

**Entra:** impuesto y descuento por renglón o por factura; notas crédito y reembolsos como movimientos importados; sus aplicaciones a facturas importadas; la conciliación con esos movimientos; el autor de la factura si la ola 0 lo encuentra.

**No entra:** emitir, anular o renumerar nada; notas crédito electrónicas DIAN; recalcular lotes ya conciliados; cotizaciones y planes de pago (ola E).

## 3. Correspondencia campo a campo

Desde la v0.2 los nombres de campo de la factura están **confirmados** por la muestra real (§11); los de la nota crédito y el reembolso siguen siendo **candidatos** a confirmar con el procedimiento del [anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) §3; ninguno está verificado en el repositorio. El plan ejecutable no se escribe hasta tenerlos.

### 3.1 Factura e impuestos

| UISP (candidato) | iWana (verificado en código) | Regla |
| --- | --- | --- |
| renglón: impuesto o tasa (`items[].tax*`) | `billing_document_lines.tax_amount`, `vat_rate` | Monto del impuesto del renglón; tasa si viene. Sin dato: 0, como hoy. |
| renglón: base | `billing_document_lines.base_amount` | `total − tax_amount`; si UISP trae la base, se usa y se valida que cuadre. |
| — | `billing_document_lines.vat_treatment` | Siempre `IMPORTADO` (D-A2). |
| cabecera: subtotal y total de impuestos | `billing_documents.subtotal`, `tax_total` | Si UISP los trae; si no, suma de renglones. `total` no cambia: sigue siendo el de UISP. |
| descuento (renglón o cabecera) | descripción o renglón negativo | D-A3. |

Hoy el puerto `ImportedBillingLine` (`ports/migration-import.ports.ts:274-279`) solo tiene `description`, `quantity`, `unitPrice`, `total`, y `ImportedBillingDocumentInput` (`:281-291`) no tiene impuesto ni autor. La ola añade campos **opcionales**: `taxAmount`, `vatRate`, `baseAmount` en el renglón; `subtotal`, `taxTotal`, `createdBy` en el documento.

Destino verificado: `billing_document_lines` tiene `base_amount`, `tax_amount`, `vat_treatment`, `vat_rate` (`billing-document-line.entity.ts`); `billing_documents` tiene `subtotal`, `tax_total`, `created_by` (`billing-document.entity.ts:78`). No hay columna de descuento en ninguna tabla de Facturación.

Nota: la entidad TypeORM de `billing_documents` no declara `external_id`, `external_number` ni `import_batch_id`, que sí existen en la base por la migración 197 (`197_billing_imported_documents.ts`). El adaptador escribe por SQL. El plan ejecutable decide si las declara; no es parte de esta spec.

### 3.2 Nota crédito (si D-A1 se aprueba como se recomienda)

Tabla nueva de Facturación, propiedad de MOD14, por ejemplo `billing_imported_credits`:

| Columna | Origen UISP (candidato) | Regla |
| --- | --- | --- |
| `external_id` | id de la nota | `uisp:credit_note:<id>`, índice único parcial por tenant (ADR-110 D3). |
| `import_batch_id` | — | Lote que la creó. |
| `kind` | — | `NOTA_CREDITO` o `REEMBOLSO` (§3.3); una sola tabla para los dos. |
| `subscriber_id` | cliente | El titular promovido del mismo ZIP. |
| `external_number` | número de la nota | Texto corto sin PII. |
| `amount` | total | Positivo; el efecto lo da `kind`. |
| `issued_on` | fecha | Fecha de UISP. |
| `created_by` | autor, si existe | Igual que la factura. |

Sin columna de nota libre: el texto que UISP permita escribir en una nota crédito puede tener PII y no aporta a la cartera.

**Aplicaciones:** una cobertura con `creditNoteId` e `invoiceId` crea una aplicación nota → factura importada en una tabla de aplicaciones propia (`billing_imported_credit_allocations`: `credit_id`, `document_id`, `amount`, `import_batch_id`). No se reutiliza `billing_payment_allocations`, que exige `payment_id` y tiene el disparador de documentos importados (`199`, `200`).

El mapeo `paymentCovers` (`uisp-promotion-mapping.ts:204-214`) cambia: una cobertura con `creditNoteId` **nunca** se toma como aplicación de pago, aunque traiga `invoiceId`.

### 3.3 Reembolso

Misma tabla con `kind = REEMBOLSO` y `external_id` `uisp:refund:<id>`. El reembolso **aumenta** la deuda neta del titular frente a su saldo a favor: devuelve dinero que había quedado como crédito. Si UISP lo vincula con un pago o una cobertura (`refundId`), se registra el vínculo; si no, entra solo contra el titular. Lectura de `refunds.json` en el parser con el mismo patrón que los demás archivos (`uisp-parser.ts:187-192`): ausente es `[]`, JSON inválido es `JSON_INVALIDO`.

### 3.4 Fuente de la nota crédito

Si la ola 0 muestra que el ZIP **no** trae el documento de la nota crédito (solo la cobertura), hay dos caminos, a decidir al cerrar la ola 0:

- leerla por API con la conexión de ADR-110 D15, en la **simulación** y no en la promoción, igual que la ola D (spec D §2);
- reconstruir un movimiento por cada `creditNoteId` distinto a partir de la suma de sus coberturas, sin número ni fecha propios. Más pobre, pero sin tráfico saliente.

## 4. Reglas

1. Ninguna fila de esta ola consume numeración, emite eventos de cobro ni aparece como documento fiscal (CA-4, ADR-110 D5).
2. El saldo de una factura importada para cobro (ADR-110 D14) es `total − aplicaciones de pago − aplicaciones de nota crédito`. El plan ejecutable debe listar **todas** las consultas de saldo de MOD14 que hoy solo restan pagos (servicio de pagos, `billing-statement-ledger.ts`, conciliación) y ampliarlas; una que se quede atrás permitiría cobrar dos veces lo que UISP ya acreditó.
3. Los movimientos importados no se editan ni se anulan desde iWana; solo la reversión del lote los borra.
4. El impuesto importado no entra a ningún cálculo de IVA (D-A2). Hoy ningún reporte de `apps/api` suma `billing_document_lines.tax_amount`; los únicos lectores son el detalle del documento y las cortesías (`billing-courtesies.service.ts:380`, `:407`, `:472`). El plan verifica que una cortesía no pueda aplicarse sobre un documento `IMPORTADO` usando ese IVA.
5. Si la suma de renglones no cuadra con el total de UISP, manda el total y la simulación lo observa como diferencia de renglones; no se rechaza la factura.

## 5. Impacto en conciliación

Hoy (`migration-promotion.service.ts:527-566`, SQL en `billing-migration-import.adapter.ts:204-240`):

- UISP: facturado = Σ `total` de facturas; pagado = Σ `amount` de pagos; saldo = −`accountBalance`.
- iWana: facturado = Σ `total` de documentos `EMITIDO` o `IMPORTADO`; pagado = Σ `amount` de pagos `REGISTRADO`; saldo = facturado − pagado.

Cambia a:

- Ambos lados suman además **acreditado** (Σ notas crédito) y **reembolsado** (Σ reembolsos).
- Saldo iWana = facturado − pagado − acreditado + reembolsado.
- El informe de conciliación muestra las cinco cifras por titular.

Que `accountBalance` de UISP siga exactamente esa fórmula es **solo verificable con datos reales**; el anexo de la ola 0 §3 agrega una comprobación local que solo imprime si cuadra o no. Los lotes ya conciliados no se recalculan (D-A4).

## 6. Reversión

- Orden inverso, en la misma transacción de hoy (`migration-revert.service.ts`): aplicaciones de nota crédito → movimientos importados → aplicaciones de pago → documentos → pagos.
- Bloqueo nuevo: un movimiento importado no bloquea por sí mismo; lo que bloquea sigue siendo un pago o una aplicación **posterior** sobre el documento (ya cubierto por `revertBlockers` de Facturación).
- `batchEntityIds` y el detalle del lote cuentan los movimientos por tipo.

## 7. Supresión del titular e inventario K2

- Las columnas nuevas no guardan texto libre ni datos personales: montos, fechas, número externo y `kind`. `external_number` entra al manifiesto de supresión (`apps/api/src/cli/text-erasure-manifest.ts`) como `EXCLUIDA` con su motivo, igual que el número externo de `billing_documents`; el plan ejecutable confirma la clase exacta contra esa entrada.
- Sin columnas cifradas: no hay nada para el inventario K2.
- La supresión del titular no borra movimientos contables, igual que no borra sus facturas importadas.

## 8. Criterios de aceptación

- **CA-A1:** un cliente con una factura con impuesto muestra en iWana base, impuesto y total por renglón iguales a UISP; el documento sigue `IMPORTADO` y fuera de IVA.
- **CA-A2:** un cliente con una nota crédito aplicada a una factura deja esa factura con el saldo de UISP; un pago nuevo por MOD14 no puede cobrar lo ya acreditado.
- **CA-A3:** un cliente con nota crédito y reembolso concilia facturado, pagado, acreditado, reembolsado y saldo.
- **CA-A4:** una cobertura con `creditNoteId` e `invoiceId` no crea aplicación de pago.
- **CA-A5:** ninguna fila importada consume numeración ni aparece como documento fiscal (CA-4 de la spec base).
- **CA-A6:** revertir el lote borra movimientos y aplicaciones; con un pago posterior sobre una factura del lote, la reversión responde 409 `MIGRATION_REVERT_BLOCKED`.
- **CA-A7:** B4 queda cerrada como «no existe en la fuente» (la factura de UISP no tiene clave de usuario; anexo de la ola 0 §6.4). `billing_documents.created_by` sigue a nombre de quien importa.

Pruebas: unitarias del mapeo; integración contra Postgres de promoción, conciliación y reversión con un caso de cada tipo; ampliación del E2E `e2e/tests/portal-importacion-uisp-live.spec.ts`. En serie y con `--maxWorkers=2`.

## 9. Riesgos

- Cambiar la conciliación cambia el resultado de lotes futuros con notas crédito: un lote que hoy «concilia por casualidad» pasará a mostrar diferencias reales.
- La regla 2 de §4 es la de mayor riesgo: toca el cálculo de saldo cobrable de MOD14 fuera del módulo de migración.
- La entidad de `billing_documents` no declara las columnas de importación; un cambio de esquema hecho por TypeORM sin cuidado podría no verlas.

## 10. Gobierno

- Enmienda propuesta de ADR-110 D3 (al aprobar): sumar «movimiento importado de Facturación (nota crédito y reembolso)» a la lista de entidades con `external_id` e índice único parcial.
- Choque con [ADR-111 (propuesto)](../adrs/ADR-111-Importacion-Multi-Fuente.md): asigna la cartera a WispHub y deja a UISP sin facturación (su D7 haría de las facturas de UISP una referencia fiscal, no cartera). Esta spec se apoya en ADR-110 D5, D6 y D14, vigentes. Si ADR-111 se aprueba tal como está, la ola A se reduce a datos informativos y la conciliación de cartera deja de aplicar a UISP. El usuario decide antes de aprobar esta spec.
- Migración tenant con `iwana-tenant-migration`; revisión de `boundary-reviewer` y `contract-drift-reviewer`.
- Siguiente paso: ola 0 §3 → v0.2 de esta spec con los campos reales → aprobación del usuario → plan ejecutable con `writing-plans`.

## 11. Actualización con la muestra real (v0.2)

Lectura de un ZIP real autorizada por el usuario ([anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) §6). Cambia lo siguiente:

- **Impuesto, claves confirmadas:** cabecera `subtotal`, `totalUntaxed`, `totalTaxAmount`, `taxes[]`; renglón `tax1Id`, `tax2Id`, `tax3Id`. El renglón no trae el monto del impuesto, solo hasta tres referencias a impuestos del catálogo. El monto por renglón se calcula con la tasa del impuesto referido, o se reparte `totalTaxAmount` por base. La forma de `taxes[]` y del catálogo de impuestos se confirma con un cliente que tenga impuesto: la muestra no tiene ninguno.
- **Descuento, claves confirmadas en los dos niveles:** cabecera `discount`, `discountLabel`, `totalDiscount`; renglón `discountPrice`, `discountQuantity`, `discountTotal`. D-A3 aplica a los dos casos. Hace falta un cliente con descuento para saber si son excluyentes.
- **Nota crédito:** la exportación **no trae** `credit_notes.json`. Solo viaja la cobertura con `creditNoteId`. La decisión de §3.4 pasa a ser obligatoria: leer por API en la simulación, o reconstruir desde las coberturas.
- **Reembolso:** `refunds.json` existe, sin registros en la muestra. La cobertura trae `refundId`, y el pago trae `creditAmount`.
- **Autor:** no existe en la fuente. B4 se cierra.
- **Conciliación:** en la muestra, −`accountBalance` = Σ facturas − Σ pagos, sin notas crédito ni reembolsos. La fórmula de §5 sigue por verificar con un caso que los tenga.
- **Campos de texto libre no previstos:** la factura trae `notes` y `adminNotes`, y el pago trae `note`. **No se importan**: son texto libre que puede tener PII y no aportan a la cartera.
- **Banderas por decidir en el plan ejecutable:** `proforma`, `uncollectible` y `generatedInvoiceId`. La muestra no tiene proformas. Una proforma no es cartera, y su exclusión debería ser regla de la simulación.

## 12. Alcance reducido (v0.3)

El usuario informa que su ISP no usa impuestos en UISP y que no encontró clientes con nota crédito. Dos exportaciones reales no traen impuestos, descuentos, notas crédito ni reembolsos ([anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) §7). Con eso, la recomendación cambia:

- **No construir** el modelo de notas crédito y reembolsos (§3.2–§3.3) ni el mapeo de impuestos (§3.1). D-A1, D-A2 y D-A3 dejan de hacer falta para este ISP.
- **Ola A mínima**, en su lugar:
  1. Una cobertura con `creditNoteId` o `refundId` **nunca** se toma como aplicación de pago (CA-A4). Hoy, si trajera también `invoiceId`, se tomaría como pago.
  2. La simulación **observa** cualquier factura con `totalTaxAmount`, `totalDiscount` o `discountTotal` mayores que cero, cualquier cobertura con `creditNoteId` o `refundId`, y cualquier registro en `refunds.json`. La promoción sigue: la observación avisa de que ese lote necesita la ola A completa.
  3. Las facturas con `proforma = true` se observan y no entran como cartera.
- La ola A completa (§1–§10) queda como diseño de reserva, para un tenant que sí use estas funciones.
- **Decisión nueva D-A5:** ¿se aprueba la ola A mínima en lugar de la completa? Recomendación: sí.

## 13. Definición ejecutable de la ola A mínima (v0.4, aprobada con D-A5)

**Guarda de coberturas (CA-A4).** Una cobertura de `paymentCovers[]` con `creditNoteId` o `refundId` no nulos nunca genera una aplicación de pago, aunque traiga `invoiceId`.

**Observaciones nuevas.** Ninguna rechaza el registro ni frena la promoción. Todas avisan que el lote necesita la importación completa de facturación (ola A completa):

| Código | Se cuenta una vez por |
|---|---|
| `FACTURA_CON_IMPUESTO` | factura con `totalTaxAmount` > 0 |
| `FACTURA_CON_DESCUENTO` | factura con `totalDiscount` > 0 o algún renglón con `discountTotal` > 0 |
| `COBERTURA_NOTA_CREDITO` | cobertura con `creditNoteId` |
| `REEMBOLSO_SIN_IMPORTAR` | registro de `refunds.json` o cobertura con `refundId` |
| `FACTURA_PROFORMA` | factura con `proforma = true` |

`refunds.json` solo se cuenta; su forma no está confirmada y no se tipa. Si su JSON es inválido no rechaza el ZIP: cuenta 1. `REEMBOLSO_SIN_IMPORTAR` suma los registros de `refunds.json` más las coberturas con `refundId`, sin deduplicar: es un aviso, no un conteo de reembolsos únicos. El resumen del diálogo de titular existente (facturas y cruces) tampoco cuenta las proformas.

**Proformas: se omiten, no se rechazan.** Se deduce de §12 («se observan y no entran como cartera») y de §11 («su exclusión debería ser regla de la simulación»). Una proforma no es un dato inválido que el operador deba corregir, así que no lleva motivo de rechazo. La simulación la cuenta en `FACTURA_PROFORMA` y no la guarda como intermedia: no suma a los `leidos` de `DOCUMENTO_COBRO`, no se promueve y no entra en la conciliación. **Conciliación:** no cambia. UISP no suma las proformas a `accountBalance`, y ahora tampoco las suma el lado UISP del facturado (que se calcula desde las intermedias), ni el de iWana. Una cobertura que apunte a una proforma omitida no encuentra documento y se salta, como ya ocurre con cualquier factura ausente.
