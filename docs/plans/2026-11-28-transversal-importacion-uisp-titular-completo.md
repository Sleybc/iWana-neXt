# Importación UISP, ola C (titular completo) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` (subagent mode recommended) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** importar desde UISP la nota del cliente y sus atributos personalizados como una nota interna cifrada del suscriptor, y marcar los contactos con aviso de facturación, con reversión del lote y supresión cubiertas.

**Architecture:** el módulo de migración arma el cuerpo de la nota y las banderas de contacto desde `client.json` y los entrega por el puerto `MigrationCrmImportPort`. El adaptador de CRM escribe `subscriber_note` (con `external_id` e `import_batch_id`, migración tenant 221) y la `metadata` de `party_contact` por el puerto de Parties. La reversión borra la nota importada con una excepción estrecha de la guarda 181 (`iwana.migration_revert`).

**Tech Stack:** NestJS 11, TypeORM (SQL crudo sobre `ctx.manager`), PostgreSQL 16 (trigger PL/pgSQL), Zod en `@iwana/shared`, Jest.

**Spec:** [`docs/specs/2026-11-28-transversal-importacion-uisp-titular-completo.md`](../specs/2026-11-28-transversal-importacion-uisp-titular-completo.md) v1.0 (aprobada; precisiones en §13).

**Convivencia con otras olas:** la ola B usa la migración tenant 220 y toca la parte de tickets de `uisp-promotion-mapping.ts`, `migration-promotion.service.ts`, `migration-revert.service.ts` y `assurance/migration-adapters/*`; la ola F toca `migration-uisp-users-resolution.service.ts`, `users/migration-adapters/*` y el contrato y UI de usuarios. Esta ola solo toca el bloque del titular de esos archivos compartidos y usa la migración **221**. `migration-revert.service.ts` no necesita cambios.

**Commits:** solo al final, a pedido del flujo de la sesión, con `iwana-checkpoint-commit` sobre la rama de la ola. Ninguna tarea commitea.

---

## Mapa de archivos

| Archivo | Responsabilidad |
| --- | --- |
| `packages/database/src/migrations/tenant/221_subscriber_note_import_columns.ts` (nuevo) | Columnas `external_id`, `import_batch_id`, índice único parcial, guarda con la excepción D-C3 |
| `packages/database/src/migrations/tenant/221_subscriber_note_import_columns.integration.spec.ts` (nuevo) | La guarda contra Postgres real |
| `packages/database/src/migrations/tenant/runner.ts` | Registro de la 221 |
| `packages/shared/src/contracts/migration/migration-import.contract.ts` | Observación `NOTA_UISP_RECORTADA` |
| `apps/portal/src/components/settings/migration/migration-labels.ts` | Etiqueta visible de la observación |
| `apps/api/src/modules/migration/uisp/uisp-promotion-mapping.ts` (bloque del titular) | `importedClientNote`, banderas de facturación en `subscriberContacts` |
| `apps/api/src/modules/migration/uisp/uisp-simulation.ts` (bloque del titular) | Cuenta `NOTA_UISP_RECORTADA` |
| `apps/api/src/modules/migration/ports/migration-import.ports.ts` (solo suscriptor) | `importedNote`, `primaryReceivesBillingNotices`, `receivesBillingNotices` |
| `apps/api/src/modules/parties/ports/party-write.port.ts`, `adapters/party-write.adapter.ts` | `addContactsIfAbsent` acepta `metadata` opcional |
| `apps/api/src/modules/crm/migration-adapters/crm-migration-import.adapter.ts` | Inserción de la nota y de la metadata; reversión; bloqueo |
| `apps/api/src/modules/migration/migration-promotion.service.ts` (solo titular) | Pasa nota y banderas en `createSubscriber` y en `promoteComplement` |
| `apps/api/src/cli/text-erasure-manifest.ts`, CSV de clasificación, `text-erasure-coverage.postgres.integration.spec.ts` | Columnas nuevas como `EXCLUIDA` |
| `docs/hlds/HLD-TRANSVERSAL-IMPORTACION-UISP-v1.0.md`, `docs/adrs/ADR-110-...md` | As-built y enmienda de D3 |

---

### Task 1: Migración tenant 221

**Files:**
- Create: `packages/database/src/migrations/tenant/221_subscriber_note_import_columns.ts`
- Create: `packages/database/src/migrations/tenant/221_subscriber_note_import_columns.integration.spec.ts`
- Modify: `packages/database/src/migrations/tenant/runner.ts` (import junto a la 219, clase al final de `TENANT_MIGRATIONS`)

Skill: `iwana-tenant-migration`. Recalcular el número antes de crear: si existe otra 221 en `main`, detenerse y avisar.

- [ ] **Step 1: spec de integración que falla.** Siguiendo el patrón de `181_subscriber_note_guard.integration.spec.ts` (mismo helper de schema temporal), casos:
  1. Las columnas `external_id text NULL` e `import_batch_id uuid NULL` existen; el índice `uq_subscriber_note_external_id` es único y parcial (`WHERE external_id IS NOT NULL`).
  2. Dos INSERT con el mismo `external_id` → `23505`.
  3. Sin GUC, `DELETE` de una nota con `import_batch_id` → `55000`, HINT `SUBSCRIBER_NOTE_APPEND_ONLY`.
  4. Con `set_config('iwana.migration_revert','on',true)`, `DELETE` de nota con `import_batch_id` → borra.
  5. Con el GUC, `DELETE` de nota sin `import_batch_id` → `55000`, HINT `SUBSCRIBER_NOTE_REVERT_ONLY`.
  6. Con el GUC, `UPDATE` de cualquier nota → `SUBSCRIBER_NOTE_REVERT_ONLY`.
  7. Con el GUC, `DELETE` de nota importada de un titular anonimizado → `PRIVACY_TITULAR_ANONYMIZED`.
  8. Las excepciones previas siguen: `iwana.titular_erasure` permite UPDATE; `iwana.pii_reencrypt` permite cambiar solo `body_encrypted` y rechaza cambiar `import_batch_id`.
  9. `down()` deja la función como la 181 y retira columnas e índice (con la guarda destructiva si hay filas con `import_batch_id`).
- [ ] **Step 2: ejecutar y ver rojo** (si Postgres de integración está arriba): `IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/db exec jest --config jest.integration.config.js --runTestsByPath src/migrations/tenant/221_subscriber_note_import_columns.integration.spec.ts --maxWorkers=2`.
- [ ] **Step 3: migración.** Clase `SubscriberNoteImportColumns2210000000221`. `up()`:

```sql
ALTER TABLE subscriber_note
  ADD COLUMN IF NOT EXISTS external_id text NULL,
  ADD COLUMN IF NOT EXISTS import_batch_id uuid NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_subscriber_note_external_id
  ON subscriber_note (external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_subscriber_note_import_batch
  ON subscriber_note (import_batch_id) WHERE import_batch_id IS NOT NULL;
```

  Y `CREATE OR REPLACE FUNCTION subscriber_note_guard()` con el cuerpo de la 181 más este bloque **después** del `RAISE` de titular anonimizado y **antes** de `IF TG_OP = 'INSERT' THEN RETURN NEW`:

```sql
IF current_setting('iwana.migration_revert', true) = 'on' THEN
  IF TG_OP = 'DELETE' AND OLD.import_batch_id IS NOT NULL THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'La reversión de una importación solo puede borrar notas importadas.'
    USING ERRCODE = '55000', HINT = 'SUBSCRIBER_NOTE_REVERT_ONLY';
END IF;
```

  `down()`: restaura la función exacta de la 181 (copiar su cuerpo), retira los dos índices y las columnas. Si hay filas con `import_batch_id`, bloquear salvo `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true` (patrón de la 180). JSDoc con objetivo, D-C3 y reversibilidad. Schema sin calificar.
- [ ] **Step 4: registrar** en `runner.ts` y correr `pnpm --filter @iwana/db exec jest src/migrations/tenant/migration-order.spec.ts --maxWorkers=2`, `pnpm --filter @iwana/db typecheck`.
- [ ] **Step 5: verde** del spec de integración (si hay Postgres).

### Task 2: Observación `NOTA_UISP_RECORTADA` en el contrato

**Files:**
- Modify: `packages/shared/src/contracts/migration/migration-import.contract.ts:171-187` (añadir al final de `MIGRATION_OBSERVATIONS`)
- Modify: `apps/portal/src/components/settings/migration/migration-labels.ts` (~l.154)
- Test: el spec del contrato en `packages/shared` que enumere observaciones, si existe; `MigrationBatchDetailClient.spec.tsx` solo si el tipo exige cambios.

- [ ] **Step 1:** añadir `'NOTA_UISP_RECORTADA'` al final de la lista.
- [ ] **Step 2:** etiqueta `NOTA_UISP_RECORTADA: 'Notas de UISP recortadas a 2000 caracteres'` (revisar con `system-vocabulary-review`).
- [ ] **Step 3:** `pnpm --filter @iwana/shared build && pnpm --filter @iwana/shared typecheck && pnpm --filter @iwana/portal typecheck`.

### Task 3: Mapeo de nota, atributos y avisos de facturación

**Files:**
- Modify: `apps/api/src/modules/migration/uisp/uisp-promotion-mapping.ts` (bloque `subscriberContacts`, l.69-120, y función nueva junto a él)
- Test: `apps/api/src/modules/migration/uisp/uisp-promotion-mapping.spec.ts`

- [ ] **Step 1: pruebas que fallan** para `importedClientNote(raw)`:
  - nota `'  Cliente con portón azul  '` y atributo `{key:'referencia', name:'Referencia', value:'Torre 2'}` → `body === 'Importada de UISP\nCliente con portón azul\n\nReferencia: Torre 2'`, `truncated === false`, `externalId === 'uisp:client_note:9001'` (id del cliente).
  - atributos `cedula`, `Estrato` (mayúscula) se excluyen; atributo con `value` `null`, `''` o `'  '` se omite; `value` numérico `5` → `'5'`; booleano → `'true'`/`'false'`; objeto → omitido; sin `name` → omitido.
  - orden por `name` con `localeCompare('es')`.
  - `note` ausente, no texto o vacía y sin atributos → `null`.
  - solo atributos → sin línea en blanco intermedia: `'Importada de UISP\nReferencia: Torre 2'`.
  - cuerpo de más de 2000 caracteres → cortado a 2000 exactos y `truncated === true`.
  - `raw.id` ausente → `null` (sin id no hay `external_id`).
- [ ] **Step 2: pruebas que fallan** para `subscriberContacts`:
  - principal con `isBilling: true` → `primaryReceivesBillingNotices === true`; sin bandera → `false`.
  - secundario con `isBilling: true` → sus entradas de `additionalContacts` llevan `receivesBillingNotices: true`; sin bandera, la propiedad se omite (no `false`), para no alterar las expectativas existentes.
  - dos secundarios con el mismo correo, el segundo con `isBilling` → una sola entrada con `receivesBillingNotices: true`.
  - el nombre de los contactos secundarios (distintos del alterno) no aparece en ningún campo de la salida.
- [ ] **Step 3: implementar.** Exportar `UISP_IMPORTED_NOTE_HEADER = 'Importada de UISP'` e `importedClientNote(raw: Raw): { externalId: string; body: string; truncated: boolean } | null`. Importar el tope `SUBSCRIBER_NOTE_BODY_MAX_LENGTH` desde `@iwana/shared` (ya lo exporta `schemas/subscriber-note.schema.ts`). Ampliar `UispSubscriberContacts` con `primaryReceivesBillingNotices: boolean` y el elemento de `additionalContacts` con `receivesBillingNotices?: true`. En el bucle de `others`, si la clave ya está en `seen` y el contacto actual tiene `isBilling === true`, marcar la entrada existente (usar un `Map` clave → entrada; la clave del principal no tiene entrada y no se marca).
- [ ] **Step 4:** `pnpm --filter @iwana/api exec jest --runTestsByPath src/modules/migration/uisp/uisp-promotion-mapping.spec.ts --maxWorkers=2` en verde.

### Task 4: Simulación cuenta la nota recortada

**Files:**
- Modify: `apps/api/src/modules/migration/uisp/uisp-simulation.ts` (donde se aceptan titulares, cerca de l.396 donde se emiten observaciones)
- Test: `apps/api/src/modules/migration/uisp/uisp-simulation.spec.ts`

- [ ] **Step 1: prueba que falla:** un cliente aceptado con `note` de 2100 caracteres → `counts.observaciones.NOTA_UISP_RECORTADA === 1`; con nota corta → sin la clave; un cliente rechazado (por ejemplo `TITULAR_ANONIMIZADO`) con nota larga → sin la observación.
- [ ] **Step 2:** implementar con `acc.observe('NOTA_UISP_RECORTADA')` cuando `importedClientNote(raw)?.truncated` y el titular no tiene `titularReason`.
- [ ] **Step 3:** el spec en verde.

### Task 5: Puertos de migración y de Parties

**Files:**
- Modify: `apps/api/src/modules/migration/ports/migration-import.ports.ts` (`ComplementSubscriberInput` l.71, `ImportedSubscriberInput` l.103-127)
- Modify: `apps/api/src/modules/parties/ports/party-write.port.ts:83-87`, `apps/api/src/modules/parties/adapters/party-write.adapter.ts:198-225`
- Test: el spec existente del adaptador de Parties para `addContactsIfAbsent` (buscar `addContactsIfAbsent` en `*.spec.ts`)

- [ ] **Step 1:** en los puertos de migración, tipo compartido y campos opcionales:

```ts
/** Nota interna importada del suscriptor (spec ola C §13.4). Sin PII en `externalId`. */
export interface ImportedSubscriberNote {
  externalId: string;
  body: string;
}
// ImportedSubscriberInput y ComplementSubscriberInput:
importedNote?: ImportedSubscriberNote | null;
// ImportedSubscriberInput:
primaryReceivesBillingNotices?: boolean;
additionalContacts?: Array<{ type: 'EMAIL' | 'PHONE'; value: string; receivesBillingNotices?: boolean }>;
// ComplementSubscriberInput.additionalContacts: mismo elemento.
```

- [ ] **Step 2: prueba que falla** en Parties: `addContactsIfAbsent` con `{ type, value, metadata: { avisosFacturacion: true } }` guarda esa `metadata`; sin `metadata`, `null` (comportamiento actual).
- [ ] **Step 3:** el elemento de `contacts` de `addContactsIfAbsent` gana `metadata?: Record<string, unknown> | null`; el adaptador escribe `input.metadata ?? null`.
- [ ] **Step 4:** spec de Parties en verde; `pnpm --filter @iwana/api typecheck`.

### Task 6: Adaptador de CRM

**Files:**
- Modify: `apps/api/src/modules/crm/migration-adapters/crm-migration-import.adapter.ts` (`createSubscriber` l.142-242, `fillEmptyFields` l.415-523, `revertComplement` l.525-567, `revertBlockers` l.638-678, `revertBatch` l.680-737)
- Test: `apps/api/src/modules/crm/migration-adapters/crm-migration-complement.spec.ts` y, si no hay unitario de `createSubscriber`/`revertBatch`, uno nuevo `crm-migration-import.note.spec.ts` con el mismo estilo de `manager` simulado.

- [ ] **Step 1: pruebas que fallan:**
  - `createSubscriber` con `importedNote` → tras el `INSERT INTO subscribers`, un `INSERT INTO subscriber_note (subscriber_id, body_encrypted, created_by, external_id, import_batch_id)` con el id devuelto, `ctx.actorId`, `importedNote.externalId`, `ctx.batchId`, y un `body_encrypted` que **no** contiene el texto plano y que `decryptAes256Gcm` devuelve igual al cuerpo. Sin `importedNote` → no hay INSERT de nota.
  - `createSubscriber` con `primaryReceivesBillingNotices: true` → los contactos principales enviados a `ensurePartyWithRole` llevan `metadata: { avisosFacturacion: true }`; un adicional con `receivesBillingNotices: true` también; los demás sin `metadata` (o `null`).
  - `fillEmptyFields` con `importedNote` → INSERT de nota con `ON CONFLICT (external_id) WHERE external_id IS NOT NULL DO NOTHING`; contactos adicionales con bandera llegan a `addContactsIfAbsent` con `metadata`.
  - `revertComplement` → por cada registro, `set_config('iwana.migration_revert','on',true)`, `DELETE FROM subscriber_note WHERE subscriber_id = $1 AND import_batch_id = $2`, `set_config(...,'off',true)`, en ese orden; el `off` se ejecuta aunque el DELETE falle (`try/finally`).
  - `revertBatch` → el mismo trío con `DELETE FROM subscriber_note WHERE import_batch_id = $2 AND subscriber_id IN (SELECT id FROM subscribers WHERE tenant_id = $1 AND import_batch_id = $2)`, **antes** de `DELETE FROM subscribers`.
  - `revertBlockers` → el conteo de notas pasa el `batchId` y filtra `import_batch_id IS DISTINCT FROM $N::uuid`.
- [ ] **Step 2: implementar.** Helper privado `insertImportedNote(ctx, subscriberId, note, { onConflictDoNothing })` que cifra con `encryptAes256Gcm(note.body, this.activeKey)` (mismo formato que `subscriber-notes.service.ts`). Helper privado `withMigrationRevertGuc(ctx, fn)` con `try/finally`. Mapear `receivesBillingNotices` / `primaryReceivesBillingNotices` a `metadata: { avisosFacturacion: true }` en una función pura `billingNoticeMetadata(flag)` que devuelve `undefined` si no hay bandera. Ningún log con el cuerpo ni con valores de contacto.
- [ ] **Step 3:** specs del adaptador en verde.

### Task 7: Promoción (bloque del titular)

**Files:**
- Modify: `apps/api/src/modules/migration/migration-promotion.service.ts` (`createSubscriber` l.1177-1195, `fillEmptyFields` de `promoteComplement` ~l.1251)
- Test: `apps/api/src/modules/migration/migration-promotion.complement.spec.ts` y el spec unitario de promoción del titular que ya verifique la llamada a `createSubscriber` (buscar `createSubscriber` en `migration-promotion*.spec.ts`)

- [ ] **Step 1: pruebas que fallan:** la llamada a `crm.createSubscriber` recibe `importedNote: { externalId, body }` sin `truncated`, `primaryReceivesBillingNotices` y los `additionalContacts` con bandera; la de `crm.fillEmptyFields` recibe `importedNote` y los contactos con bandera. Cliente sin nota ni atributos → `importedNote: null`.
- [ ] **Step 2:** implementar con `const note = importedClientNote(raw)` y `importedNote: note ? { externalId: note.externalId, body: note.body } : null`. Diff limitado a esas dos llamadas y al import.
- [ ] **Step 3:** specs en verde.

### Task 8: Manifiesto de supresión e inventario K2

**Files:**
- Modify: `apps/api/src/cli/text-erasure-manifest.ts` (junto a l.3307)
- Modify: `docs/informes/evidence/privacy-barrido-texto-libre-2026-11-03/clasificacion-columnas.csv` (si el manifiesto declara generarse desde él; mantener ambos coherentes)
- Modify: `apps/api/src/cli/text-erasure-coverage.postgres.integration.spec.ts:27` (`EXPECTED_MANIFEST_SIZE` + 1)

- [ ] **Step 1:** entradas:

```ts
{ t: 'subscriber_note', c: 'external_id', k: 'EXCLUIDA', d: 'Ola C UISP: identificador técnico uisp:client_note:<id>, sin PII' },
```

- [ ] **Step 2:** K2 sin cambios: confirmar que `reencrypt-aes.pii.ts:92` ya cubre `body_encrypted` y que la excepción `pii_reencrypt` de la guarda compara `to_jsonb(NEW) - 'body_encrypted'`, que incluye las columnas nuevas (Task 1, caso 8).
- [ ] **Step 3:** si hay Postgres, `text-erasure-coverage.postgres.integration.spec.ts` en verde.

### Task 9: Integración de promoción, complemento, reversión y supresión

**Files:**
- Modify: `apps/api/src/modules/migration/migration-promotion.postgres.integration.spec.ts`
- Modify: `apps/api/src/modules/migration/test/uisp-zip.fixture.ts` (opciones `note` y `extraAttributes`, por defecto ausentes para no cambiar los casos existentes)

- [ ] **Step 1: casos nuevos** (CA-C1 a CA-C6):
  - CA-C1: cliente con `note` y atributo `referencia` → una fila en `subscriber_note` con `external_id = 'uisp:client_note:<id>'`, `import_batch_id` del lote, `created_by` = actor; el cuerpo descifrado empieza por «Importada de UISP» y contiene nota y atributo; `GET` por el servicio de notas la lista (o lectura directa + descifrado si el servicio no está en el módulo de prueba).
  - CA-C2: el contacto principal con `isBilling` → `party_contact.metadata = {"avisosFacturacion": true}`; el `name` de un contacto secundario no alterno no aparece en ninguna columna de `party_contact` ni `subscribers` (buscar el valor descifrado en `alt_contact_name` y comprobar que `party_contact` no tiene columna de nombre).
  - CA-C3: una segunda promoción del mismo cliente no crea otra nota (sigue 1).
  - CA-C4: revertir el lote borra la nota; después, un `DELETE` directo sin GUC de una nota escrita a mano sobre otro titular falla con `SUBSCRIBER_NOTE_APPEND_ONLY`; una nota escrita en iWana sobre un titular del lote bloquea la reversión con `MIGRATION_REVERT_BLOCKED` (`SOPORTE_POSTERIOR`).
  - CA-C5: suprimir el titular (participante `CrmTitularErasureParticipant` o el camino que use la suite de supresión existente) deja `body_encrypted` de la nota importada en el marcador cifrado.
  - CA-C6: titular complementado con una nota previa escrita en iWana recibe la nota importada; la previa queda intacta (mismo `body_encrypted`); revertir el lote borra solo la importada.
- [ ] **Step 2:** si Postgres de integración está arriba: `IWANA_DB_INTEGRATION_AVAILABLE=true pnpm --filter @iwana/api exec jest --config jest.integration.config.js --runTestsByPath src/modules/migration/migration-promotion.postgres.integration.spec.ts --maxWorkers=2`. Si no, registrarlo como no verificado.

### Task 10: Revisiones, gates y documentación

- [ ] **Step 1:** revisores: `boundary-reviewer`, `contract-drift-reviewer`, `sec-eng` (D-C3 y texto libre con PII); `test-change-reviewer` si algún spec existente cambió expectativas.
- [ ] **Step 2:** gates en serie, solo paquetes afectados: `pnpm --filter @iwana/db typecheck`, `pnpm --filter @iwana/shared typecheck`, `pnpm --filter @iwana/api typecheck`, `pnpm --filter @iwana/portal typecheck`, lint de los mismos, y los specs unitarios tocados con `--maxWorkers=2`.
- [ ] **Step 3:** HLD as-built (`docs/hlds/HLD-TRANSVERSAL-IMPORTACION-UISP-v1.0.md`): qué se importa de la nota, atributos y avisos; migración 221 y la excepción de la guarda; reversión; seguimiento S-C1.
- [ ] **Step 4:** enmienda de ADR-110 D3 (sección `## Enmienda (2026-11-28)`): «nota importada del suscriptor» entre las entidades con `external_id`, citando la aprobación de D-C3.
- [ ] **Step 5:** commit con `iwana-checkpoint-commit` en la rama de la ola (sin push).

## Autorrevisión

- Cobertura de la spec: §4 → Tasks 3, 5, 6, 7; §5.1 → Task 6 (misma transacción, después del suscriptor); §5.2 → Tasks 6, 9 (CA-C6); §5.3 → Task 4 (caso rechazado) y spec §13.8; §7 → Tasks 1, 6, 9; §8 → Task 8; §9 → Task 9; §11 → Task 10.
- Fuera: `types[].name` (S-C1), bitácora `client-logs`, nombres de contactos.
