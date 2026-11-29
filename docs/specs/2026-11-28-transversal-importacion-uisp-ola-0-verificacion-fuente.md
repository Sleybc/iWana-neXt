# Spec — Transversal · Importación UISP: ola 0, verificación de la fuente y orden de las olas

**Versión:** 0.4 (2026-11-28: §6, lectura de un ZIP real autorizada por el usuario; §7, segundo ZIP y datos de operación del usuario; §8, la exportación omite la actividad que no es comentario)
**Estado:** Borrador. Pendiente de revisión del usuario; no aprueba ninguna decisión. De la parte con datos reales (§3) se ejecutó la lectura del ZIP (§3.2) sobre un cliente; la sonda de la API (§3.3) sigue pendiente.
**Fecha:** 2026-11-28
**Emisor:** Claude Code, con criterio de AI-DATA-ENG
**Módulos:** plataforma (migración) · MOD05 CRM · MOD09 Soporte · MOD13 Tareas · MOD14 Facturación
**Relacionado:** plan maestro `docs/plans/2026-11-28-transversal-importacion-uisp-cobertura-completa.md` (sin commitear en el checkout principal) · [spec base](2026-11-10-transversal-exportacion-importacion-suscriptor-uisp.md) · [spec de usuarios](2026-11-15-transversal-importacion-uisp-usuarios.md) · [HLD as-built](../hlds/HLD-TRANSVERSAL-IMPORTACION-UISP-v1.0.md) · [ADR-110](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) · [referencia de APIs](../referencias/REFERENCIA-APIS-FUENTES-IMPORTACION-v1.0.md) · [referencia UISP CRM](../referencias/REFERENCIA-UISP-CRM-MOD05-v1.1.md)
**Specs de ola que usan este anexo:** [A facturación fiel](2026-11-28-transversal-importacion-uisp-facturacion-fiel.md) · [C titular completo](2026-11-28-transversal-importacion-uisp-titular-completo.md) · [D tareas como órdenes de trabajo](2026-11-28-transversal-importacion-uisp-tareas-ordenes-trabajo.md) · [E cotizaciones y planes de pago](2026-11-28-transversal-importacion-uisp-cotizaciones-planes-pago.md)

---

## 0. Qué cubre

La ola 0 del plan maestro resuelve los «Por confirmar» de su tabla §1 antes de diseñar las olas A, C, D y E. Tiene dos partes:

- **Sin credenciales (§2):** lo que se puede afirmar leyendo el contrato documentado en el repositorio, los fixtures, el parser, el cliente de API y la sonda. Hecho en esta versión.
- **Con datos reales (§3):** lo que solo una exportación real y una lectura de la API cerrarían. Solo procedimiento; requiere autorización expresa del usuario.

### 0.1 Límite de las fuentes leídas

- Las dos referencias de UISP describen **conceptos, estados y rutas**, casi nunca nombres de campo. La [referencia UISP CRM](../referencias/REFERENCIA-UISP-CRM-MOD05-v1.1.md) se apoya en el contrato público v1.0 (Blueprint), que no está en el repositorio.
- Los fixtures (`apps/api/src/modules/migration/test/uisp-zip.fixture.ts`, `test/fake-uisp-server.ts`) son **sintéticos**: muestran lo que iWana modeló, no prueban lo que UISP exporta. Un campo ausente en el fixture no demuestra que no exista en la fuente.
- El código del conector **en uso** (`uisp-api/uisp-process-user-refs.ts`) sí es evidencia de forma: lee `scheduling/jobs` en producción desde la v1.3 de ADR-110 D15.

Por eso la clasificación usa tres valores:

| Clasificación | Significa |
| --- | --- |
| **Confirmado por contrato** | La referencia documentada o el conector en uso lo afirman. Se puede diseñar sobre ello. |
| **No existe en la fuente** | La referencia lo descarta o lo describe como otra cosa. La brecha se cierra o cambia de forma. |
| **Solo verificable con datos reales** | El concepto puede existir, pero el nombre del campo, si viaja en el ZIP o su forma no constan. Bloquea el detalle de la correspondencia, no el diseño. |

## 1. Resumen

| # | Punto | Clasificación | Consecuencia para la ola |
| --- | --- | --- | --- |
| 0-1 | Impuesto de la factura | Concepto **confirmado por contrato**; campo y presencia en el ZIP **solo con datos reales** | A diseña con campo a confirmar (§2.1) |
| 0-2 | Descuento de la factura | Ídem | A, ídem |
| 0-3 | Nota crédito como documento | Entidad **confirmada por contrato**; forma y si viaja en el ZIP **solo con datos reales** | A diseña el movimiento; la carga depende de §3 |
| 0-4 | Reembolso | Entidad **confirmada por contrato**; forma de `refunds.json` **solo con datos reales** | A, ídem |
| 0-5 | Autor de la factura | **Solo con datos reales**; ningún indicio en contrato ni fixture | A deja el autor fuera salvo que §3 lo encuentre |
| 0-6 | Tareas: existencia y ruta | **Confirmado por contrato** y por el conector en uso | D se puede diseñar |
| 0-7 | Tareas: técnico asignado (`assignedUserId`) | **Confirmado** por el conector en uso | D atribuye por la equivalencia `USUARIO` |
| 0-8 | Tareas: `ticketId` en la tarea | **Solo con datos reales** (la referencia lo marca NV); **no hace falta**: el vínculo viaja en el ZIP como `tickets[].assignedJobIds` | D enlaza desde el ticket |
| 0-9 | Tareas: `clientId` en la tarea | **Solo con datos reales** | D lee por id, no por cliente (§2.6) |
| 0-10 | Tareas: subtareas y comentarios | Rutas **confirmadas** (la sonda las tiene en su lista); forma **solo con datos reales** | D las deja como opcionales |
| 0-11 | Cotizaciones | Entidad **confirmada por contrato**; forma de `quotes.json` y si existen registros **solo con datos reales** | E |
| 0-12 | Planes de pago | **No existe en la fuente** como plan de cuotas: en UISP es el pago recurrente con la pasarela | E recomienda no importarlos |
| 0-13 | Nota del cliente (`client.json`) | **Solo con datos reales**: el fixture no la trae y la referencia solo documenta la bitácora `client-logs`, que es otra cosa | C confirma el nombre de la clave |
| 0-14 | Atributos y contactos del cliente | **Confirmado** por el mapeo en uso: `attributes[]` (`key`, `name`, `value`) y `contacts[]` (`isContact`, `isBilling`, `name`, correo, teléfono) | C no depende de §3 para esto |

## 2. Parte sin credenciales

### 2.1 Impuestos y descuentos de la factura (0-1, 0-2)

- **Contrato:** UISP maneja impuestos por defecto del cliente heredables a la factura ([referencia UISP CRM](../referencias/REFERENCIA-UISP-CRM-MOD05-v1.1.md) l.71), configuración con o sin impuesto incluido (l.645) y descuento porcentual o fijo con vigencia en el servicio (l.104). No da nombres de campo de la factura ni de sus renglones.
- **Fixture:** `invoices.json` trae `total`, `amountPaid`, `amountToPay`, `status` e `items[]` con `id`, `type`, `label`, `price`, `quantity`, `total` (`uisp-zip.fixture.ts:265-283`); sin impuesto ni descuento.
- **Parser:** `UispInvoiceSchema` exige solo `id` y deja pasar el resto (`uisp/uisp-parser.ts:62-70`). Lo que traiga el ZIP real ya queda en la carga cifrada de las intermedias.
- **Mapeo:** `invoiceLines` toma `label`, `quantity`, `price`, `total` (`uisp/uisp-promotion-mapping.ts:170-189`). No hay un impuesto «fijo en 0» en el mapeo: el puerto `ImportedBillingLine` no tiene campo de impuesto (`ports/migration-import.ports.ts:274-279`) y el adaptador inserta `tax_amount = 0`, `vat_treatment = 'IMPORTADO'`, `vat_rate = 0` (`billing/migration-adapters/billing-migration-import.adapter.ts:84-92`).
- **Clasificación:** el concepto existe; el nombre y la ubicación (cabecera o renglón) son **solo verificables con datos reales**. Se busca en §3: cualquier clave que contenga `tax`, `discount`, `subtotal`.

### 2.2 Nota crédito (0-3)

- **Contrato:** las notas crédito «son documentos propios» y una cobertura toma su monto de un pago o de una nota crédito (l.190, l.192). No hay `/credit-notes` de UISP en las referencias (la ruta citada en la [referencia de APIs](../referencias/REFERENCIA-APIS-FUENTES-IMPORTACION-v1.0.md) l.101 es de Siigo).
- **Código:** el esquema de cobertura del parser ya prevé `creditNoteId` (`uisp-parser.ts:56`), pero `paymentCovers` del mapeo lee solo `invoiceId` y `amount` (`uisp-promotion-mapping.ts:204-214`). Hoy una cobertura con `creditNoteId` y sin `invoiceId` se omite; si trajera ambos, se tomaría como aplicación de pago, que sería un error.
- **ZIP:** ni el parser ni el fixture conocen un `credit_notes.json`. No consta si la exportación trae el documento o solo la cobertura.
- **Clasificación:** la entidad **existe por contrato**; su forma y si viaja en el ZIP son **solo verificables con datos reales**. Si el ZIP no la trae, la ola A necesita leerla por API (misma vía de la ola D) o reconstruirla desde las coberturas.

### 2.3 Reembolsos (0-4)

- **Contrato:** el reembolso contable del CRM es distinto de la devolución en el medio de pago, y una cobertura puede asignarse a una factura o a un reembolso (l.190, l.192). No hay campos.
- **Código:** el parser no lee `refunds.json`; el fixture lo deja en `[]` (`uisp-zip.fixture.ts:338-341`). El plan registra que llegó vacío en la muestra.
- **Clasificación:** **existe por contrato**; la forma es **solo verificable con datos reales** y necesita un cliente que tenga al menos uno.

### 2.4 Autor de la factura (0-5)

- Ni las referencias ni el fixture tienen autor de factura. El autor sí existe en pagos (`payments[].userId`, usado en `uisp-user-attribution.ts:55-59`) y en tickets.
- **Clasificación:** **solo verificable con datos reales**. Si §3 no encuentra una clave de usuario en `invoices.json`, B4 se cierra como «no existe en la fuente» y `billing_documents.created_by` sigue a nombre de quien importa.

### 2.5 Tareas de Programación (0-6 a 0-10)

- **Rutas confirmadas:** `/scheduling/jobs` ([referencia de APIs](../referencias/REFERENCIA-APIS-FUENTES-IMPORTACION-v1.0.md) l.57); el conector en uso la recorre por páginas de 500 (`uisp-api/uisp-process-user-refs.ts:49`). La sonda tiene en su lista `scheduling/jobs?limit=5`, `scheduling/jobs/{id}`, `scheduling/jobs/attachments?jobId=` y `scheduling/jobs/tasks` (`scripts/import-sources-probe.mjs:67-75`, l.789-817). La tabla de la referencia escribe `/jobs/tasks` sin prefijo: la ruta válida es la de la sonda.
- **Técnico asignado:** `assignedUserId` en la tarea es lo que el conector de usuarios ya consume para hallar personal eliminado (ADR-110 D15 v1.3); la prueba de integración modela `[{id, assignedUserId}]` (`migration-uisp-users.postgres.integration.spec.ts:423-436`). **Confirmado.**
- **Estado:** Abierto / En progreso / Cerrado ([referencia UISP CRM](../referencias/REFERENCIA-UISP-CRM-MOD05-v1.1.md) l.234). Fechas, duración, dirección, tareas, comentarios y adjuntos se nombran sin campos.
- **Vínculo con el ticket:** la referencia de APIs marca `ticketId` como NV. No hace falta: el ZIP trae `tickets[].assignedJobIds` (validado por `UispTicketSchema`, `uisp-parser.ts:84-91`), y la simulación ya cuenta como «tareas sin fuente» los ids que no están en `jobs.json` (`uisp/uisp-simulation.ts:535-545`). El enlace ticket → tarea sale del ZIP.
- **`clientId`:** no documentado. Para no depender de él ni de un filtro por cliente, la ola D lee **por id** (`GET scheduling/jobs/{id}`) cada número de `assignedJobIds`. Consecuencia: una tarea del cliente que no cuelga de ningún ticket no entra; §3 dice si son frecuentes.
- **Comentarios:** la referencia cita `/jobs/comments`; la sonda no la tiene en su lista. Forma desconocida.

### 2.6 Cotizaciones (0-11)

- **Contrato:** numeración propia, plantilla, notas visibles e internas, ítems, descuento, impuestos y estado Abierta / Aceptada / Rechazada, con posible vínculo a la factura; servicio en estado «Cotizado» (l.87-88, l.130). No hay ruta ni campos.
- **Código:** el parser no lee `quotes.json`; el fixture lo deja vacío.
- **Clasificación:** **existe por contrato**; la forma y si hay registros son **solo verificables con datos reales**.

### 2.7 Planes de pago (0-12)

- **Contrato:** la referencia solo menciona «planes de pago recurrente con el proveedor», ligados a tarjetas con autopago (l.193). Es una suscripción de cobro automático en la pasarela, no un acuerdo de cuotas sobre deuda.
- **Clasificación:** **no existe en la fuente** como plan de cuotas. Lo que UISP llame plan de pago es configuración de la pasarela, sin destino en iWana y con posibles identificadores del proveedor de pagos. §3 solo confirma la forma y el conteo para cerrar la brecha.

### 2.8 Lo que la sonda no cubre

La sonda (`scripts/import-sources-probe.mjs`) **no lee ZIP** y su lista de rutas UISP no incluye `credit-notes`, `refunds`, `quotes`, `payment-plans` ni `scheduling/jobs/comments`. Por eso §3 tiene dos partes: la sonda para las tareas, y una lectura local del ZIP para lo demás. Ampliar la lista de la sonda es un cambio de código fuera de esta sesión (§5, seguimiento S-1).

## 3. Parte con datos reales — procedimiento (§3.2 ejecutado sobre un cliente, ver §6; §3.3 pendiente)

**Requiere autorización expresa del usuario.** Lo ejecuta el usuario en su terminal, o esta sesión si el usuario lo autoriza y entrega el ZIP. Ninguna salida contiene valores: solo nombres de clave, tipos y conteos.

### 3.1 Qué ZIP hace falta

La exportación de **un cliente** desde UISP (la misma que acepta `/dashboard/settings/imports`), elegido para cubrir el máximo de casos:

- al menos una factura con impuesto y otra con descuento;
- al menos una nota crédito y un reembolso;
- un ticket con dos o más reasignaciones, un cambio de estado y una tarea de Programación asociada;
- si existen en la instancia, una cotización y un plan de pago.

Si ningún cliente reúne todo, dos o tres ZIP. El archivo se guarda **fuera del repositorio** (por ejemplo, en un directorio nuevo del temporal del sistema) y se borra al terminar.

### 3.2 Lectura del ZIP: solo nombres de clave

Con `unzip` y `jq` instalados, y `ZIP` apuntando al archivo:

```bash
unzip -Z1 "$ZIP" | grep -v '/' | sort
```

Lista solo los archivos de la raíz (los de `tickets/<id>/` y `documents/` llevan nombres de adjunto, que pueden tener PII; no se listan).

```bash
for f in client invoices payments refunds quotes payment_plans tickets jobs credit_notes; do echo "== $f"; unzip -p "$ZIP" "$f.json" 2>/dev/null | jq -r '(if type=="array" then "registros: \(length)" else "objeto" end), ([paths | map(if type=="number" then "[]" else . end) | join(".")] | unique[])'; done
```

Imprime, por archivo, el número de registros y las **rutas de clave** sin valores (`items.[].total`, `activity.[].type`…). Un archivo que no existe sale vacío.

Opcional, solo si las rutas anteriores muestran una clave de tipo enumerado (por ejemplo, `activity.[].type`) y el usuario lo aprueba: `jq '[.. | .type? // empty] | unique'` sobre ese archivo, que imprime los valores distintos del enumerado y nada más.

Opcional, para la conciliación de la ola A, una vez conocidos los nombres de campo: un `jq` local que sume facturas, pagos, notas crédito y reembolsos, aplique la fórmula de la spec A §5 y compare con `accountBalance`, imprimiendo **solo** «cuadra» o «no cuadra». La expresión exacta se escribe con los nombres reales; no se imprime ningún monto.

### 3.3 Lectura de la API: forma de las tareas

Variables, en la terminal del usuario y nunca en el chat ni en archivos del repositorio:

- `UISP_BASE_URL`: la URL de la instancia (en la LAN).
- `UISP_APP_KEY`: una clave de aplicación de **solo lectura**.
- `UISP_TLS_SHA256`: opcional, la huella del certificado (64 hexadecimales).
- No definir `UISP_NMS_TOKEN`: evita las lecturas de la red de radio, que no hacen falta.

```bash
pnpm probe:import-sources --only uisp --out "$(mktemp -d)"
```

Hace solo `GET` sobre las rutas fijas de la sonda, con un tope de 30 llamadas, y escribe un único `informe-sonda-fuentes.json` (permisos 0600) con status, tiempos, tamaños, paginación y la **forma** de cada respuesta; los valores solo aparecen para una lista blanca de enumerados (`import-sources-probe.mjs:287-343`). Interesa la verificación V6: claves de `scheduling/jobs` y `scheduling/jobs/{id}` (¿`clientId`?, ¿`ticketId`?, fechas, duración), de `scheduling/jobs/tasks` y de los adjuntos.

V7 (tickets): además lee `ticketing/tickets` con `limit=5` y `ticketing/tickets/{id}` para 1-2 ids de esa respuesta (3 llamadas más; máximo 10 con `--only uisp` sin `UISP_NMS_TOKEN`, 12 con él, bajo el tope de 30) y registra la forma del ticket y de `activity[]`: claves y tipos, `status` y `activity[].type` como enumerados (los tipos que no son cadenas cortas alfanuméricas cuentan como `(otro)`), conteo de entradas de actividad por tipo y cuántos tickets traen `assignedJobIds` no vacío. Nunca texto de comentarios, asuntos, nombres ni ids de cliente.

### 3.4 Qué se registra después

Una versión 0.2 de este anexo con: por archivo, las rutas de clave relevantes y el conteo; por punto de §1, su clasificación final. Sin valores, sin números de cliente, sin nombres. El ZIP y el informe de la sonda no se commitean.

## 4. Orden de implementación y paralelismo

### 4.1 Dependencias

| Ola | Necesita antes | Por qué |
| --- | --- | --- |
| A | §3 (0-1 a 0-5); D-A1, D-A2 | Sin el campo de impuesto ni la forma de la nota crédito no hay correspondencia |
| C | D-C1, D-C2 | Casi no depende de §3: `attributes[]` y `contacts[]` ya están en el fixture y el mapeo los lee; solo el nombre de la clave de la nota del cliente se confirma con §3 (el fixture no la trae) |
| D | §3 (0-9, 0-10); D-D1, D-D2; enmienda de ADR-110; revisión AI-SEC-ENG; A-1 y M-4 del HLD | Primera entidad por API y primera escritura en Tareas |
| E | §3 (0-11, 0-12); D-E1 | Puede cerrarse sin código |

### 4.2 Archivos compartidos

Casi todas las olas tocan `migration-promotion.service.ts`, `ports/migration-import.ports.ts`, `uisp/uisp-promotion-mapping.ts`, `migration-revert.service.ts` y `apps/api/src/cli/text-erasure-manifest.ts`. Las olas F y B, ya en curso, también tocan el mapeo, la atribución y la reversión.

| Ola | Archivos propios | Archivos compartidos |
| --- | --- | --- |
| A | `billing/migration-adapters/*`, entidades y migración de Facturación, `uisp-parser.ts` (refunds) | puertos (puerto de Facturación), mapeo (`invoiceLines`, `paymentCovers`), promoción (conciliación), reversión, manifiesto |
| C | `crm/migration-adapters/crm-migration-import.adapter.ts` | puertos (`ImportedSubscriberInput`), mapeo (titular), manifiesto |
| D | `uisp-api/*` (lectura de tareas), `tasks/migration-adapters/*` nuevo, entidad y migración de `work_orders`, CHECK de intermedias, contrato compartido de migración | puertos (puerto nuevo), promoción (paso nuevo), reversión, simulación, manifiesto |
| E | según D-E1; si se cierra sin código, ninguno | — |

### 4.3 Recomendación

1. **Ahora, en paralelo con F y B:** ejecutar §3 (si el usuario lo autoriza) y escribir el código de la **ola C**, que es la única que no depende de §3. C toca el puerto de CRM y el bloque del titular del mapeo; F y B no tocan esas zonas. Riesgo de conflicto bajo y de texto, no de lógica.
2. **Después de §3 y de cerrar F y B:** ola **A**. Cambia la conciliación; conviene que sea la única ola abierta sobre `migration-promotion.service.ts` mientras se escribe.
3. **Después de A:** ola **D**, tras aprobar la enmienda de ADR-110 y resolver A-1 y M-4. Su paso de promoción va al final del bucle por titular, así que no choca con A si A ya está integrada.
4. **E** se decide con §3: si se cierra sin código, se registra al cerrar A; si no, va con o después de D.

Regla para cualquier solapamiento: una ola por vez sobre `migration-promotion.service.ts` y `migration-revert.service.ts`; los puertos admiten olas simultáneas si cada una solo **añade** su interfaz o sus campos opcionales y se integra con rebase antes de commitear. El manifiesto de supresión y la numeración de migraciones tenant se toman en el momento de integrar, no al planificar (hoy la última es `219_add_refresh_token_family_started_at.ts`).

## 5. Seguimientos fuera de esta spec

- **S-1:** ampliar la lista de rutas de la sonda con `credit-notes`, `refunds`, `quotes`, `payment-plans` y `scheduling/jobs/comments`, solo `GET`, con la misma política de forma sin valores. Es código; no es parte de esta ola documental.
- **S-2:** la referencia de APIs (l.57) escribe `/jobs/tasks` sin el prefijo `/scheduling`; corregir al publicar su siguiente versión.
- **S-3:** `TasksMigrationReferencesAdapter.countReferences` cuenta `execution_orders`, no `work_orders` (`tasks/migration-adapters/tasks-migration-references.adapter.ts:13-19`). Lo usa el bloqueo `ORDEN_DE_TRABAJO` de la reversión; la ola D lo revisa (spec D §6).

## 6. Resultado de la lectura del ZIP real (v0.2)

El usuario autorizó la lectura de **una** exportación real de cliente, custodiada fuera del repositorio. Se ejecutó §3.2 sin descomprimir en disco y se imprimieron solo nombres de clave, conteos y valores de enumerados. No se listaron nombres de adjuntos. El ZIP no se copió ni se commiteó.

### 6.1 Archivos

Raíz: `client.json`, `invoices.json`, `payments.json`, `refunds.json`, `quotes.json`, `payment_plans.json`, `services.json`, `tickets.json`, `jobs.json`, más las carpetas `invoices/`, `tickets/` y `documents/`. **No hay `credit_notes.json`**: la exportación no trae el documento de la nota crédito.

| Archivo | Registros en este cliente |
| --- | --- |
| `invoices.json` | 53 |
| `payments.json` | 69 |
| `tickets.json` | 11 (8 con tareas; 9 números de tarea distintos) |
| `services.json` | 1 |
| `refunds.json`, `quotes.json`, `payment_plans.json`, `jobs.json` | 0 |

### 6.2 Claves encontradas (sin valores)

- **Factura:** `subtotal`, `totalUntaxed`, `totalTaxAmount`, `taxes` (arreglo), `discount`, `discountLabel`, `totalDiscount`, `total`, `amountPaid`, `amountToPay`, `status`, `proforma`, `uncollectible`, `notes`, `adminNotes`, `attributes`, datos del cliente copiados (`clientFirstName`, `clientCompanyTaxId`…). Renglón: `type` (`service`, `product`, `fee`), `label`, `price`, `quantity`, `total`, `unit`, `serviceId`, `tax1Id`, `tax2Id`, `tax3Id`, `discountPrice`, `discountQuantity`, `discountTotal`. Cobertura: `id`, `paymentId`, `invoiceId`, `creditNoteId`, `refundId`, `amount`. **Ninguna clave de autor** (ni `userId` ni `createdBy`).
- **Pago:** `userId`, `methodId`, `amount`, `creditAmount`, `note`, `checkNumber`, `providerName`, `providerPaymentId`, `providerPaymentTime`, y la misma cobertura.
- **Cliente:** `note`, `attributes[]` (`key`, `name`, `value`, `customAttributeId`, `clientZoneVisible`), `contacts[]` (`name`, `email`, `phone`, `isBilling`, `isContact`, `types[].name`), `tax1Id` a `tax3Id`, `hasPaymentSubscription`, `hasAutopayCreditCard`, `accountBalance`, `accountCredit`, `accountOutstanding`.
- **Actividad del ticket:** `type`, `userId`, `createdAt`, `public`, `ticketId`, `comment` (con `body`, `attachments[]`, `emailFromAddress`, `emailFromName`, `phoneFrom`), y los objetos de cambio `assignment`, `statusChange`, `jobAssignment`, `groupAssignment`, `clientAssignment`, `subjectChange`, `tagAssignment`.

### 6.3 Conteos con valor

- Facturas con impuesto: 0; con descuento: 0; renglones con `tax1Id`: 0; `taxes` vacío en todas.
- Coberturas con `creditNoteId`: 0; con `refundId`: 0.
- Pagos con `userId`: 69 de 69.
- Cliente: `note` vacía; un solo atributo (`estrato`); 2 contactos, ninguno con nombre, uno con `isBilling`.
- Actividad: 27 entradas, todas de tipo `comment`, todas con `userId`; los objetos de cambio vienen siempre nulos.
- Estado de factura y de ticket: un solo valor en cada uno.
- Saldo: −`accountBalance` = Σ facturas − Σ pagos, **cuadra**; Σ `amountToPay` también cuadra con el saldo.

### 6.4 Clasificación final por punto

| # | Antes | Ahora |
| --- | --- | --- |
| 0-1 Impuesto | Solo con datos reales | **Campos confirmados** por la muestra (`totalTaxAmount`, `taxes`, `items[].tax1Id`–`tax3Id`, `subtotal`, `totalUntaxed`). **Sin caso con valor**: falta un cliente con impuesto para la forma de `taxes[]` |
| 0-2 Descuento | Ídem | **Campos confirmados** en cabecera (`discount`, `discountLabel`, `totalDiscount`) y en renglón (`discountPrice`, `discountQuantity`, `discountTotal`). Sin caso con valor |
| 0-3 Nota crédito | Solo con datos reales | **El documento no viaja en el ZIP**; solo la cobertura (`creditNoteId`). La ola A necesita la API o reconstruirla desde las coberturas (spec A §3.4) |
| 0-4 Reembolso | Ídem | `refunds.json` existe; **forma sin confirmar** (0 registros). La cobertura trae `refundId` |
| 0-5 Autor de la factura | Ídem | **No existe en la fuente**: la factura no tiene clave de usuario. B4 se cierra |
| 0-8 / 0-9 Tareas | Solo con datos reales | `jobs.json` vacío confirmado; los números viajan en `assignedJobIds`. `clientId` y `ticketId` de la tarea siguen pendientes de la sonda (§3.3) |
| 0-11 Cotizaciones | Ídem | `quotes.json` existe; **forma sin confirmar** (0 registros) |
| 0-12 Planes de pago | No existe como plan de cuotas | Se mantiene. El cliente trae `hasPaymentSubscription` y `hasAutopayCreditCard`, que confirman que es la suscripción de pago con la pasarela. `payment_plans.json` sin registros |
| 0-13 Nota del cliente | Solo con datos reales | **Confirmado: `note`** (vacía en la muestra) |
| 0-14 Contactos | Confirmado | Confirmado; además `types[].name` da el propósito del contacto |

### 6.5 Lo que sigue pendiente

- **Un ZIP de otro cliente** con al menos una factura con impuesto o descuento, una nota crédito, un reembolso y un ticket con reasignación o cambio de estado. Esta muestra no tiene ninguno de esos casos.
- **La sonda** (§3.3), para la forma de la tarea y los conteos de producción.
- Una muestra sin registros no prueba que no los haya en producción. Los conteos globales de notas crédito, reembolsos, cotizaciones y planes de pago necesitan la API (seguimiento S-1).

## 7. Segundo ZIP y datos de operación del usuario (v0.3)

### 7.1 Lo que dice el usuario (2026-11-28)

- El ISP **no usa impuestos en UISP**; solo maneja estratos.
- El usuario **no encontró ningún cliente con nota crédito**.
- Las reasignaciones existen solo en los tickets.

Son datos de operación de este ISP, no del contrato de UISP. Un ISP que sí use impuestos o notas crédito necesitaría de nuevo la ola A completa.

### 7.2 Segundo ZIP

El usuario autorizó la lectura de una segunda exportación real, con el mismo método de §6: solo claves y conteos.

- Archivos de la raíz: los mismos de §6.1, sin `credit_notes.json`.
- Registros: 32 facturas, 32 pagos, 2 tickets, 1 número de tarea. `refunds.json`, `quotes.json`, `payment_plans.json` y `jobs.json` vienen sin registros.
- No hay facturas con impuesto ni con descuento, ni coberturas con `creditNoteId` o `refundId`.
- Actividad: 5 entradas, todas de tipo `comment`, todas con `userId`. Los objetos `assignment`, `statusChange` y `jobAssignment` vienen nulos.

### 7.3 Hallazgo para la ola B

Entre las dos exportaciones hay 32 entradas de actividad, **todas comentarios**. Las claves de cambio (`assignment`, `statusChange`, `jobAssignment`…) existen, pero vienen siempre nulas. Hay dos explicaciones posibles, y solo el usuario puede decir cuál es:

1. Los tickets de estos clientes no tuvieron reasignaciones ni cambios de estado.
2. **La exportación por cliente no incluye esa actividad**, aunque UISP la registre. En ese caso, la ola B no puede sacar el historial del ZIP: necesitaría leer la actividad por API, por el mismo camino que la ola D.

Para distinguirlas: abrir en UISP un ticket de uno de estos clientes y comprobar si su historial muestra una reasignación o un cambio de estado.

### 7.4 Clasificación final

| # | Clasificación final |
| --- | --- |
| 0-1 Impuesto | **No se usa en este ISP** (lo dice el usuario). Los campos existen en la fuente (§6.2). |
| 0-2 Descuento | Los campos existen. **Sin caso** en dos muestras. |
| 0-3 Nota crédito | **No se usa en este ISP** según el usuario. El documento no viaja en el ZIP. |
| 0-4 Reembolso | **Sin caso** en dos muestras. Forma sin confirmar. |
| 0-5 Autor de la factura | **No existe en la fuente.** |
| 0-11 / 0-12 Cotizaciones y planes de pago | **Sin caso** en dos muestras. |
| Actividad del ticket (ola B) | Claves confirmadas. **La exportación omite la actividad que no es comentario**: ver §8. |

## 8. La exportación omite la actividad que no es comentario (v0.4)

### 8.1 Evidencia

El usuario mostró en UISP el historial de un ticket del segundo cliente (captura de pantalla; sus nombres y textos no se copian aquí). En UISP, ese ticket tiene **seis** entradas:

- tres comentarios (uno con adjuntos);
- una tarea añadida al ticket;
- un cambio de estado;
- una asignación, hecha por una persona del personal que no escribe ningún comentario.

En el ZIP, el mismo ticket tiene **tres** entradas, las tres de tipo `comment`, con dos autores distintos y dos adjuntos. Las otras tres no están: ni como entradas, ni como objetos de cambio con valor. El ticket solo conserva el asignado **actual** (`assignedUserId`), que además no figura como autor de ningún comentario del ZIP.

Se descarta así la explicación 1 de §7.3. **La exportación por cliente de UISP solo incluye los comentarios de la actividad.** Las claves `assignment`, `statusChange`, `jobAssignment` y las demás existen en el esquema, pero la exportación las deja nulas.

### 8.2 La API sí trae la reasignación

El conector en uso recorre `GET /crm/api/v1.0/ticketing/tickets` y lee `activity[].assignment.assignedUserId` para hallar personal eliminado (`uisp-api/uisp-process-user-refs.ts:30-34`; [spec de usuarios](2026-11-15-transversal-importacion-uisp-usuarios.md) l.50, v1.3). Es la única subclave confirmada. No lee `type`, `statusChange` ni `jobAssignment`, y en el repositorio no hay ningún modelo de su forma interna.

### 8.3 Consecuencias

- **Ola B (B5):** el historial de cambios de estado, reasignaciones y tareas añadidas **no puede salir del ZIP**. Necesita leer la actividad del ticket por API. El patrón sería el de la ola D: solo `GET` por id de ticket (`ticketing/tickets/{id}`), en la simulación, guardado cifrado en intermedias, sin llamadas en la promoción. Es tráfico saliente nuevo con datos de clientes: los comentarios traen texto libre. Necesita la misma enmienda de ADR-110 y la misma revisión de AI-SEC-ENG que la ola D, así que conviene una sola enmienda para las dos (spec D §10).
- **Personal que interviene sin comentar:** quien asigna o cambia el estado solo aparece en esas entradas. Con el ZIP no se puede atribuir ni crear su equivalencia `USUARIO`. Hoy el conector de usuarios ya lo encuentra por la API como fila «sin datos», si su número aparece como asignado de una reasignación. El autor de la reasignación (`activity[].userId` de esa entrada) también entra por la regla «autor de cada actividad».
- **Ola D:** la fecha y el autor de «tarea añadida» (`jobAssignment`) solo llegan por la API (spec D §14).
- **Forma pendiente:** la forma interna de `assignment`, `statusChange` y `jobAssignment` (asignado anterior, estado anterior y nuevo, id de tarea) solo se confirma con una lectura por API. La sonda no lee `ticketing/tickets`, así que el seguimiento S-1 debe añadir `GET ticketing/tickets/{id}` a su lista, con la misma política de forma sin valores.

## 9. Resultado de la sonda contra el UISP del ISP (2026-11-28, V6 y V7)

Ejecutada por el usuario en su terminal, solo `GET`, 10 llamadas, huella TLS fijada. Solo formas y conteos.

**Tarea (`scheduling/jobs`, `scheduling/jobs/{id}`):** claves `id`, `title`, `description` (texto libre), `assignedUserId` (número, nunca nulo en la muestra), `assignedUserFullName`, `clientId` (número o nulo), `date` (ISO con zona), `duration` (número, minutos), `status` (número; `2` en las 5 de la muestra), `address`, `gpsLat`, `gpsLon`, `attachments[]` (vacío), `tasks[]` (`id`, `jobId`, `label` texto libre, `closed`). **No hay `ticketId`** (`ticketIdEnJob: false`) ni fecha de cierre: el vínculo con el ticket solo sale de `tickets[].assignedJobIds` y el cierre se aproxima con `date + duration`. `scheduling/jobs/tasks` y `…/attachments` por tarea vuelven vacíos.

**Ticket (`ticketing/tickets`, `…/{id}`):** `status` numérico (0 y 1 en la muestra), `assignedJobIds[]` numérico (4 de 5 con tareas), `activity[]` con `id`, `ticketId`, `userId` (nunca nulo), `public`, `createdAt` y **`type` en snake_case**: `comment`, `status_change`, `assignment`, `assignment_job`. Subobjetos: `statusChange.{previousStatus,status}` (números), `assignment.{assignedUserId,type:"add"}`, `jobAssignment.{assignedJobId,type:"add"}`; `clientAssignment`, `subjectChange`, `groupAssignment`, `tagAssignment` nulos en la muestra. La lista ya trae `activity[]` completa (15 entradas en 5 tickets), igual que el detalle.

Consecuencias para la ola D: estado cerrado de tarea = `status === 2` (el único visto; los demás valores se tratan como abiertos); `closedAt = date + duration`; el mapeo de actividad debe aceptar los tipos en snake_case y apoyarse en el subobjeto no nulo; `assignment_job` da fecha y autor del `WORK_ORDER_LINKED`. Sin confirmar: valores de `status` distintos de 2 en tareas, `assignment` de tipo distinto de `add`, y entradas con `userId` nulo.

**Decisión de ejecución (ola D):** una asignación de ticket con `assignment.type` distinto de `add` (p. ej. `remove`) no emite evento pero limpia al asignado previo, para que un `add` posterior sea `ASSIGNED` y no `REASSIGNED` con un previo desfasado; sin `type` (ZIP) se trata como `add`, igual que antes de la ola D.
