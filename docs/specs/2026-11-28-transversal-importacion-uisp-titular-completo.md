# Spec — Transversal · Importación UISP: ola C, titular completo

**Versión:** 1.0 (2026-11-28: aprobada, §13)
**Estado:** Aprobada el 2026-11-28. D-C1, D-C2 y D-C3 aprobadas tal como las recomienda §2 (§13).
**Fecha:** 2026-11-28
**Emisor:** Claude Code, con criterio de AI-DATA-ENG
**Módulos:** plataforma (migración) · MOD05 CRM
**Relacionado:** [anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) · [spec base](2026-11-10-transversal-exportacion-importacion-suscriptor-uisp.md) §3.2 (D-CONT) · [spec de complemento de titular](2026-11-15-transversal-importacion-uisp-complementar-titular.md) · [ADR-110](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) D3, D7, D11 · ADR-030 · plan maestro, brechas B7–B8

---

## 0. Problema

De `client.json`, iWana importa hoy nombre, documento, estrato, dirección, coordenadas, fecha de alta y contactos. Quedan fuera:

- **B7:** la nota del cliente y los atributos personalizados distintos de «Cédula» y «Estrato».
- **B8:** el plan maestro dice que las personas de contacto distintas del titular están excluidas por D-CONT. **El código muestra otra cosa** (§1.2): los correos y teléfonos de todos los contactos ya entran. Lo que se pierde es el **nombre** de cada persona de contacto y para qué recibe avisos.

## 1. Lo que hay hoy (verificado en código)

### 1.1 Nota y atributos

- **Fuente:** `attributes[]` de `client.json` trae `id`, `clientId`, `customAttributeId`, `name`, `key`, `value`, `clientZoneVisible` (fixture `uisp-zip.fixture.ts:157-179`); el mapeo usa solo las claves `cedula` y `estrato`. La nota del cliente **no está en el fixture**; su clave exacta se confirma con el anexo de la ola 0 §3 (candidato: `note`). La bitácora del cliente (`client-logs`, [referencia UISP CRM](../referencias/REFERENCIA-UISP-CRM-MOD05-v1.1.md) l.81) es otra cosa y no viaja en el ZIP según lo documentado; queda fuera.
- **Destino:** el suscriptor no tiene columna de nota. Existe `subscriber_note` (`180_subscriber_note.ts:22-35`): varias notas por suscriptor, `body_encrypted` AES-256-GCM, `created_by` NOT NULL, sin `external_id` ni `import_batch_id`. La migración 181 la hace de solo inserción: bloquea UPDATE y DELETE salvo con el GUC `iwana.titular_erasure = 'on'` de la supresión o `iwana.pii_reencrypt = 'on'` de K2 (`181_subscriber_note_guard.ts:21-82`), y bloquea el INSERT en un titular anonimizado. La ficha las lee por `GET /crm/subscribers/:id/notes` con auditoría `RECORD_ACCESS`.
- **Atributos personalizados:** no existe un modelo en iWana. Las etiquetas (`subscriber_tags`) son otra cosa.

### 1.2 Contactos

`uisp-promotion-mapping.ts:69-120` arma los contactos así:

- principal: el primero con `isContact === true`, o el primero de la lista;
- alterno: el primer contacto secundario con teléfono distinto del principal → `subscribers.alt_contact_name` y `alt_contact_phone_encrypted`;
- `additionalContacts`: **todos** los correos y teléfonos de los demás contactos, sin duplicados, que el adaptador escribe en `party_contact` con `isPrimary: false` (`crm-migration-import.adapter.ts:160-172`).

No se guardan el `name` de cada contacto (salvo el del alterno) ni `isBilling`, que ningún código de producción lee. `party_contact` (`022`, `143`, `148`) guarda `type`, `value_encrypted`, `value_hmac`, `is_primary` y `metadata` jsonb; no tiene nombre. La tabla `subscriber_contacts` está desmontada (ADR-030, `crm.module.ts:44`).

## 2. Decisiones abiertas

| # | Decisión | Recomendación | Alternativas |
| --- | --- | --- | --- |
| D-C1 | Dónde viven la nota y los atributos | **Una nota interna importada** en `subscriber_note`, con la nota del cliente y, debajo, cada atributo restante como «Nombre: valor». Cifrada, visible en la ficha, cubierta por la supresión y por K2 sin cambios. | (b) Tabla nueva `subscriber_imported_attributes` (nombre, valor cifrado): estructurado y filtrable, pero modelo nuevo, entrada nueva de K2 y del manifiesto, y pantalla nueva. (c) Atributos como etiquetas: pierde el valor; solo sirve para atributos booleanos o enumerados. |
| D-C2 | Personas de contacto que D-CONT dejó fuera | **No guardar más datos de personas.** Correos y teléfonos ya entran; se añade solo, sin PII, el propósito de cada contacto (`isBilling` → «recibe avisos de facturación») en `party_contact.metadata`. El nombre de otras personas no se guarda, por minimización (Ley 1581). | (b) Lo que recomendaba el plan, «contactos no principales» con nombre: exige una columna cifrada nueva en `party_contact` (K2 y manifiesto) y reabre D-CONT, una decisión del CTO del 2026-10-15. (c) Nombre en `metadata` en claro: descartada, deja PII sin cifrar. |
| D-C3 | Reversión de la nota importada (decisión nueva) | **Columnas `external_id` e `import_batch_id` en `subscriber_note`** y una excepción nueva y estrecha en la guarda de la 181: DELETE permitido solo con un GUC `iwana.migration_revert = 'on'` y solo si la fila tiene `import_batch_id`. Requiere revisión de AI-SEC-ENG, porque abre una tabla de solo inserción. | (b) No revertir la nota: la reversión deja la nota sobre un suscriptor que también se borra; no es posible por la FK a `subscribers`. (c) Revertir por la vía de la supresión (`iwana.titular_erasure`): mezcla dos propósitos y deja rastro de supresión que no hubo. |

## 3. Alcance si D-C1 a D-C3 se aprueban como se recomienda

**Entra:** la nota del cliente; los atributos distintos de `cedula` y `estrato`; el propósito de cada contacto; reversión y complemento (ADR-110 D11).

**No entra:** la bitácora `client-logs`; las etiquetas (ya tratadas); nombres de personas de contacto distintas del alterno.

## 4. Correspondencia campo a campo

| UISP | iWana | Regla |
| --- | --- | --- |
| `note` (confirmada) | `subscriber_note.body_encrypted` | Primera parte del cuerpo. Vacía o solo espacios: no se escribe nota salvo que haya atributos. |
| `attributes[]` con `key` distinto de `cedula` y `estrato` | misma nota, una línea por atributo | `name: value`. Sin valor: se omite. Orden por `name`. |
| — | `subscriber_note.created_by` | Quien promueve el lote (NOT NULL; UISP no trae autor de la nota). |
| — | `subscriber_note.external_id` | `uisp:client_note:<id del cliente>`; índice único parcial por tenant. Una sola nota importada por cliente. |
| — | `subscriber_note.import_batch_id` | Lote que la creó. |
| `contacts[].isBilling` | `party_contact.metadata` | `{"avisosFacturacion": true}` en cada contacto importado con esa bandera. Sin PII. |

La nota empieza con una línea fija «Importada de UISP» para que se distinga en la ficha de las notas escritas en iWana. El cuerpo tiene el tope de tamaño que ya aplique el servicio de notas; si el texto lo supera, se corta y la simulación lo observa.

Puertos: `ImportedSubscriberInput` (`ports/migration-import.ports.ts:103-133`) gana `importedNote?: string`; el contacto de `additionalContacts` gana `receivesBillingNotices?: boolean`. Los dos son opcionales.

## 5. Reglas

1. La nota importada se crea en la misma transacción del titular, después del suscriptor.
2. **Complemento (ADR-110 D11):** si el titular ya existía, la nota importada se agrega solo si no existe ya una con el mismo `external_id`; nunca se edita una nota existente.
3. Un titular anonimizado no recibe nota: la guarda de la 181 ya rechaza el INSERT, y la simulación debe observarlo antes en lugar de fallar al promover.
4. Los atributos con nombre que sugiera un dato sensible especial (salud, creencias) no se filtran por nombre: son configuración del ISP. La nota es cifrada y sigue el acceso de la ficha.

## 6. Impacto en conciliación

Ninguno: la ola no toca cartera.

## 7. Reversión

- `revertBatch` del puerto de CRM borra las notas importadas del lote antes de `subscribers` (orden en `crm-migration-import.adapter.ts:685-711`), activando el GUC de D-C3 solo en esa sentencia.
- `revertComplement` (titular complementado): borra la nota importada y quita la clave `avisosFacturacion` de los contactos agregados por el lote.
- Bloqueo nuevo: una nota escrita en iWana **después** de la promoción sobre un titular creado por el lote bloquea la reversión con 409 `MIGRATION_REVERT_BLOCKED`, como ya hacen los demás registros posteriores. Hoy el adaptador ya cuenta notas en su chequeo (`crm-migration-import.adapter.ts:664`); el plan ejecutable confirma que distingue la importada de las posteriores.

## 8. Supresión del titular e inventario K2

- `subscriber_note.body_encrypted` ya está en el manifiesto como `CUBIERTA` por `CrmTitularErasureParticipant` (`text-erasure-manifest.ts:3307-3311`) y en K2 (`reencrypt-aes.pii.ts:92`). La nota importada queda cubierta sin cambios: la supresión reemplaza el cuerpo por un marcador cifrado.
- Columnas nuevas, sin PII: `external_id` (texto) entra al manifiesto como `EXCLUIDA` con motivo; `import_batch_id` es `uuid` y no entra, porque el manifiesto solo clasifica columnas de texto (igual que los demás `import_batch_id`). Sin cambios en K2.
- `party_contact.metadata` ya es `CUBIERTA` (`text-erasure-manifest.ts:2529-2543`).

## 9. Criterios de aceptación

- **CA-C1:** un cliente con nota y un atributo distinto de cédula y estrato muestra en la ficha una nota «Importada de UISP» con los dos.
- **CA-C2:** un contacto con aviso de facturación queda marcado así en iWana; no se guarda ningún nombre de contacto nuevo.
- **CA-C3:** importar dos veces el mismo cliente no duplica la nota.
- **CA-C4:** revertir el lote borra la nota importada; un intento de borrar esa nota fuera de la reversión sigue fallando con `SUBSCRIBER_NOTE_APPEND_ONLY`.
- **CA-C5:** suprimir el titular reemplaza el cuerpo de la nota importada por el marcador, igual que las demás.
- **CA-C6:** un titular complementado recibe la nota sin perder ni editar las suyas.

Pruebas: unitarias del mapeo de nota y atributos; integración contra Postgres de promoción, complemento, reversión y supresión con la guarda de la 181 activa; ampliación del E2E de importación. En serie y con `--maxWorkers=2`.

## 10. Riesgos

- D-C3 es el riesgo principal: abre una excepción en una guarda de solo inserción. Mal acotada, permitiría borrar notas reales.
- La lista de atributos del ISP puede crecer; si un día hace falta filtrar por un atributo, la nota no basta y habrá que ir a la alternativa (b) de D-C1.

## 11. Gobierno

- Enmienda propuesta de ADR-110 D3 (al aprobar): sumar «nota importada del suscriptor» a las entidades con `external_id`.
- D-C2, tal como se recomienda, **no reabre D-CONT**: no guarda personas nuevas. Si el usuario elige la alternativa (b), hace falta escalar al CTO porque D-CONT es suya.
- Migración tenant con `iwana-tenant-migration`; revisión de AI-SEC-ENG (D-C3), `boundary-reviewer` y `contract-drift-reviewer`.
- Siguiente paso: aprobación de D-C1 a D-C3 → confirmar la clave de la nota con la ola 0 §3 → plan ejecutable con `writing-plans`.

## 12. Actualización con la muestra real (v0.2)

Según el [anexo de la ola 0](2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md) §6:

- La nota del cliente es `client.json` → `note`. Viene vacía en la muestra, que trae un solo atributo (`estrato`).
- Los contactos traen además `types[].name` (en la muestra, «Cliente» y «General»). Junto con `isBilling`, es el propósito del contacto. La regla de §4 se amplía: `metadata` guarda los nombres de `types[]`, que son configuración del ISP y no PII. **No aprobada ni implementada** (ver §13, seguimiento S-C1).
- En la muestra ningún contacto tiene nombre, así que la alternativa (b) de D-C2 aportaría poco con estos datos.
- `client.json` trae también `companyContactFirstName`, `companyContactLastName`, `previousIsp`, `referral` y `username`. Quedan fuera de esta spec. Si el usuario quiere alguno, se decide aparte, porque son datos personales o comerciales nuevos.

## 13. Aprobación y precisiones de implementación (v1.0)

**Aprobación del usuario, 2026-11-28, textual:** «Apruebo las recomendaciones de la ola C, arráncala». Aprueba D-C1 (nota y atributos como nota interna importada en `subscriber_note`), D-C2 (no guardar nombres de otras personas de contacto; solo el aviso de facturación, sin PII, en `party_contact.metadata`) y D-C3 (`external_id` e `import_batch_id` en `subscriber_note` y excepción estrecha de borrado con `iwana.migration_revert = 'on'` solo para filas con `import_batch_id`), tal como las recomienda §2. No aprueba nada más.

**Fuera de la aprobación:** la ampliación de §12 que guardaría `types[].name` en `metadata` es posterior a la recomendación de D-C2 y no se implementa en esta ola. Queda como decisión pendiente del usuario (seguimiento S-C1).

Precisiones que no cambian lo aprobado y que fija el plan ejecutable:

1. **Clave de la nota:** `client.json` → `note` (anexo de la ola 0 §6). Se lee de forma tolerante: si falta, no es texto o queda vacía tras recortar espacios, se omite.
2. **Atributos:** cada `attributes[]` que la importación no use ya como documento ni estrato, con `name` y `value` no vacíos tras recortar espacios. La regla es la misma de la simulación: `key` y `name` contra los patrones de documento y estrato, que cubren `cedula` y `estrato`; así el documento no se copia a la nota. Valores numéricos o booleanos se escriben como texto; otros tipos se omiten. Orden por `name` con `localeCompare('es')`.
3. **Cuerpo:** línea «Importada de UISP», luego la nota, luego una línea en blanco y los atributos (la línea en blanco solo si hay ambas partes). Sin nota ni atributos, o si el id del cliente no tiene la forma segura de los demás `external_id`, no se escribe nota. Tope de 2000 caracteres (`SUBSCRIBER_NOTE_BODY_MAX_LENGTH`): si se supera, se corta en 2000 y la simulación cuenta la observación `NOTA_UISP_RECORTADA`, solo para titulares que se van a crear o complementar (no para los ya importados ni los rechazados).
4. **Forma en el puerto:** `importedNote?: { externalId: string; body: string }` en `ImportedSubscriberInput` y en `ComplementSubscriberInput`. El `external_id` (`uisp:client_note:<id>`) lo arma el módulo de migración, dueño del espacio `uisp:`; CRM no lo deriva.
5. **Aviso de facturación:** `{"avisosFacturacion": true}` en `metadata` de cada fila de `party_contact` que el lote **crea** a partir de un contacto UISP con `isBilling === true`, incluido el correo y el teléfono principales (`primaryReceivesBillingNotices?: boolean` en `ImportedSubscriberInput`). Si dos contactos comparten un valor, basta que uno tenga la bandera. En el complemento no se modifica la `metadata` de contactos que ya existían: como `revertComplement` ya retira los contactos que agregó el lote, la reversión no tiene que quitar la clave de ninguna fila.
6. **Bloqueo de reversión:** el conteo de notas de `revertBlockers` excluye las que tengan `import_batch_id` igual al lote que se revierte. Cualquier otra nota (escrita en iWana o importada por otro lote) sigue bloqueando con `SOPORTE_POSTERIOR`.
7. **Guarda (D-C3):** la excepción de `iwana.migration_revert` se evalúa después de la comprobación de titular anonimizado, solo admite `DELETE` y solo de filas con `import_batch_id` no nulo; con el GUC activo, cualquier otra operación falla con `SUBSCRIBER_NOTE_REVERT_ONLY`. El adaptador activa el GUC con `set_config(..., true)` inmediatamente antes del `DELETE` y lo desactiva inmediatamente después.
8. **Titular anonimizado (§5.3):** la simulación ya lo rechaza con `TITULAR_ANONIMIZADO`, y el complemento exige un titular vigente, así que no se llega a insertar la nota. Se cubre con una prueba, sin código nuevo.
9. **Complemento (§5.2):** la nota se inserta con `ON CONFLICT (external_id) WHERE external_id IS NOT NULL DO NOTHING`; nunca se edita una nota existente. `revertComplement` borra la nota importada por el lote de cada titular complementado.

Seguimientos: **S-C1**, decidir si `types[].name` entra en `metadata` (§12).

## 14. Revisión de seguridad (AI-SEC-ENG, 2026-11-28)

Sin hallazgos críticos ni altos; D-C3 queda aceptable para producción.

- **B-2 y B-4, aplicados.** El GUC se desactiva solo en el camino exitoso, para que un fallo no quede oculto por `25P02`. La nota excluye además otras etiquetas de documento (`NOTE_EXTRA_DOCUMENT_LABEL`: CC, C.C., pasaporte, NUIP, tarjeta de identidad, RUT, cédula de extranjería, CE), sin cambiar la detección del documento.
- **M-1 (medio), aceptado por el usuario como riesgo conocido (S-C2 cerrado).** Decisión del 2026-11-28, textual: «Dejarlos visibles», en respuesta a «¿Se excluyen de la nota importada los atributos de UISP que guardan claves (PPPoE, WiFi, equipo)?». No se filtran; §5.4 se mantiene. Los atributos personalizados de UISP pueden traer claves PPPoE, WiFi o del equipo del cliente, y la nota la lee cualquier rol del tenant con `CRM_SUBSCRIBERS_READ`. Esta spec (§5.4) no filtra atributos por nombre. La recomendación de AI-SEC-ENG es excluir los que casen un patrón de credenciales y contarlos en una observación sin valores.
- **B-1 (bajo), seguimiento S-C3.** Atar el GUC al uuid del lote y que la guarda lo compare con `OLD.import_batch_id`. Cambiaría el texto aprobado de D-C3, así que no se aplica sin decisión.
- **B-3 (bajo), no aplicado.** El conteo de notas borradas no entra en `retirados` de la auditoría de reversión, porque `retirados` es la respuesta HTTP tipada (`MigrationRevertResult`, enum cerrado `MIGRATION_ENTITIES` en `@iwana/shared`). Sumarlo exige versionar ese contrato (S-C4).
