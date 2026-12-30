# Runbook — Privacidad: bloqueo y supresión manuales (puente hasta la Fase 1b)

**Versión:** 1.1 (reemplaza a [v1.0](RUNBOOK-PRIVACY-BLOQUEO-SUPRESION-MANUAL-v1.0.md)) · **Fecha:** 2026-11-09 · **Actualizado:** 2026-12-29 (§A.4: nada se anonimiza solo) · **Autor:** AI-DOCS
**Estado:** En revisión. Vigente al aprobarse; es **precondición de G7** del módulo `privacy`. Lo revisa `sec-eng`; el Anexo A lo entrega `data-eng` antes de G7.
**Cambio respecto a v1.0:** §A.4 (H-EXP Fase 1 ya construida): tratamiento de los UUID técnicos del preview y paso de G7 con pgAudit para el ledger y la 179.
**Decisión que lo origina:** D-1B (CTO, 2026-10-15). La Fase 1b, que automatiza el bloqueo y la anonimización, va **después** de producción, y mientras tanto rige este procedimiento manual con SLA.
**Referencias:**

- [ADR-094 §D7](../adrs/ADR-094-Modelo-Proteccion-Datos-Personales-Habeas-Data.md) (retención, bloqueo y supresión);
- [HLD-PRIVACY-HABEAS-DATA-v1.6](../hlds/HLD-PRIVACY-HABEAS-DATA-v1.6.md) §6.9 (motor de vencimiento H-EXP);
- [spec H-EXP v1.2](../specs/2026-11-07-privacy-h-exp-retencion-spec.md) §7;
- [re-auditoría MOD05](../informes/INFORME-MOD05-SUBSCRIBERS-REAUDITORIA-v1.0.md) §5 y §6;
- [rollback y restore](RUNBOOK-RELEASE-ROLLBACK-v1.0.md).

## 1. Alcance, vigencia y riesgo aceptado

**Cubre dos situaciones:**

- **Bloqueo:** la solicitud de supresión no procede por un deber de conservación y el sistema abrió la marca `DATOS_BLOQUEADOS`.
- **Supresión procedente:** la solicitud procede o venció la retención. Corresponde la anonimización.

**Vigencia:** desde la salida a producción del módulo `privacy` hasta el G7 de la Fase 1b (§9).

**Riesgo aceptado por el CTO (D-1B):** en la Fase 1a el bloqueo es **procedimental, no técnico**. Los datos bloqueados siguen visibles para los roles de CRM, y su consulta queda auditada (`RECORD_ACCESS`, `LIST_ACCESS`). Las mitigaciones son las de §4.3, la verificación de §4.4 y el aviso visible «Datos restringidos por conservación».

**Fuera de alcance:**

- las facturas y los soportes contables, que se conservan 10 años y son de Billing;
- las copias de seguridad, que no se reescriben (ADR-094 D7). Su rotación la gobierna `plat-ops`.

## 2. Roles

| Rol                          | Quién                                 | Responsabilidad                                                                                  |
| ---------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Oficial de privacidad**    | Usuario del ISP con `privacy.manage`  | Dueño del caso: decide, ejecuta las medidas funcionales, lleva el registro y responde al titular |
| **Administrador del tenant** | `ADMIN` del ISP                       | Instruye a los equipos y revisa la auditoría (§4.4)                                              |
| **Soporte técnico iWana**    | `plat-ops` ejecuta; `data-eng` revisa | Ejecuta la anonimización (Anexo A) con regla de dos personas                                     |
| **Aprobador**                | CTO o quien designe                   | Aprueba cada anonimización antes de ejecutarla                                                   |

## 3. SLA

| Hito                                   | Plazo                                                                                                                                                             |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Respuesta legal al titular             | **15 días hábiles** desde que el reclamo está completo, prorrogables **8** (Ley 1581 art. 15). El sistema calcula `due_at` y `extended_until`. Es el límite duro  |
| Bloqueo efectivo (§4.3)                | ≤ **2 días hábiles** desde que la solicitud queda «No procede» con `DEBER_LEGAL_CONSERVACION`                                                                     |
| Ticket técnico de anonimización (§5.3) | ≤ **2 días hábiles** desde verificar que la supresión procede                                                                                                     |
| Anonimización ejecutada y verificada   | ≥ **2 días hábiles antes** del `due_at` o del `extended_until` vigente. Si no se alcanza, prorrogar **antes** de que venza el plazo (acción «Solicitar prórroga») |
| Revisión del registro de bloqueos      | **Mensual**, más una revisión al terminar cada contrato de un titular con bloqueo diferido (§4.2)                                                                 |

Los días hábiles siguen el calendario colombiano del sistema (C-CAL-1), con festivos.

## 4. Procedimiento A: bloqueo

### 4.1 Identificar el caso

En la bandeja **Solicitudes de datos personales**, una solicitud de **Eliminar los datos** que queda en **No procede** abre la marca **Datos restringidos por conservación** sobre el titular.

El Oficial abre un renglón en el **registro de casos** (§7). Solo registra el número de la solicitud, la fecha y el fundamento; nunca nombres ni documentos.

### 4.2 Según el fundamento de la decisión

| Fundamento registrado                                     | Qué significa                                                                                                 | Acción                                                                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Obligación contractual vigente** (`DEBER_CONTRACTUAL`)  | El titular tiene un contrato abierto. Sus datos se necesitan para prestar el servicio, facturar y dar soporte | **No restringir la operación** mientras haya contrato. Registrar «bloqueo diferido» y revisar cuando termine el último contrato; desde ese momento rige §4.3. Vencidos los plazos, el sistema pide decidir el caso (§4.6) |
| **Deber legal de conservar** (`DEBER_LEGAL_CONSERVACION`) | No hay contrato, pero la retención sigue vigente (5 años desde la terminación)                                | Aplicar §4.3 dentro del SLA                                                                                                                                  |

> **Defecto conocido (P2, corrección en la Fase 1b):** el sistema abre la marca también con el fundamento contractual (`requests.service.ts:776-804`). Hasta que se corrija, la columna «fundamento» del registro es la que manda, no la marca.

### 4.3 Medidas de bloqueo disponibles en la Fase 1a

1. **Retirar las finalidades no necesarias.** En la ficha 360° → Cumplimiento, registrar el retiro de **Ofertas y novedades** y, si existiera, de **Datos biométricos**, con el medio por el que el titular hizo la solicitud. Saca al titular de todo uso comercial.
2. **No iniciar tratamientos nuevos.** No se abren expedientes, contratos ni campañas con este titular sin una nueva solicitud y una autorización vigente.
3. **Excluir de exportaciones y reportes manuales.** Ningún listado exportado fuera del sistema puede incluir al titular.
4. **Instruir a los equipos.** El aviso «Datos restringidos por conservación» se ve en la ficha y en los listados. Solo se consulta el registro con un fin legal (auditoría, requerimiento de autoridad o defensa ante un reclamo), y quien lo consulta deja la razón en las notas del caso del registro (§7).
5. **Responder al titular** con el fundamento legal y el plazo de conservación. El sistema registra la respuesta y el canal al marcar la solicitud como «No procede».

### 4.4 Verificación mensual

- El Administrador revisa en la auditoría del tenant los accesos `RECORD_ACCESS` a los titulares del registro y compara cada uno con una razón registrada.
- Un acceso sin razón es un **incidente**: se registra en **Administración de privacidad → Incidentes** y se analiza si debe reportarse a la SIC.

### 4.5 Fin del bloqueo

Al vencer la retención, el caso pasa al **Procedimiento B** (anonimización), sin que el titular tenga que volver a pedirlo. El vencimiento lo detecta el sistema (§A.4) y lo decide una persona: nada se anonimiza solo.

### 4.6 Supresión negada por un contrato que ya terminó

Cuando no queda contrato abierto ni plazo vigente, el sistema crea la tarea **Decidir si se suprimen los datos: el contrato terminó**. No anonimiza a nadie. Se encuentra en la bandeja con el filtro **Tarea pendiente → Supresiones por revisar**, y el aviso diario la cuenta hasta que se complete.

1. Revisar el caso con §5.1.
2. Si corresponde anonimizar, usar el Anexo A con el UUID de esa misma solicitud. Si el titular tiene fichas repetidas, radicar una supresión nueva: el Anexo A solo anonimiza la ficha de la solicitud.
3. Completar la tarea con la decisión y su razón, sin datos personales, **después** de anonimizar. Hacerlo también si el titular ya se anonimizó por otra solicitud: el aviso la cuenta hasta entonces.

## 5. Procedimiento B: supresión procedente (anonimización asistida)

### 5.1 Verificar que procede

| Comprobación                                        | Dónde                                                                                                                                              |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identidad verificada                                | Detalle de la solicitud: «Identidad verificada», con método y fecha                                                                                |
| Sin contratos abiertos                              | Ficha 360° → Servicios → Contratos                                                                                                                 |
| Retención vencida, o titular que solo fue prospecto | Catálogo de retención (5 años desde la terminación; prospecto: 24 meses desde el descarte, o de inmediato si lo pide el titular y no hay contrato) |
| Sin una autoridad que haya ordenado conservar       | Registro del caso                                                                                                                                  |
| Sin facturación de menos de 10 años | Vista previa de la solicitud: `CONSERVATION_DUTY` |
| Sin PQR respondida hace menos de 3 años ni PQR sin respuesta (ADR-104 E1) | Vista previa de la solicitud: `CONSERVATION_DUTY` |
| El titular no es también proveedor: ni perfil comercial ni rol vigente | Vista previa de la solicitud: `SUPPLIER_PROFILE_LINKED`. Si solo tiene el rol y ya no es proveedor, quitarle el rol, también con la ficha bloqueada. El portal no tiene botón: se hace por la API (`PATCH /parties/:id/roles/:roleId`). Antes, cerrar sus compras y solicitudes abiertas: después solo se podrán cancelar. Quitarlo no basta si tiene compras: siguen frenando |
| Los expedientes son con certeza del titular: ninguno está enlazado a otra ficha y no falta ninguno de los suyos. Si la presenta un tercero, el titular tiene además ficha con documento | Vista previa de la solicitud: `UNRECONCILED_TITULAR`. Corregir el enlace o el documento. Si la solicitud se radicó sin ficha, usar «Asignar titular» en su detalle |
| La solicitud tiene ficha, si el titular tiene una | Vista previa: `TITULAR_NOT_ASSIGNED`. Usar «Asignar titular». Es definitiva: comprobar el documento con el poder o la prueba de parentesco. También encuentra una ficha borrada, que se asigna sin restaurarla |
| Si hay otras fichas con el mismo tipo y número de documento, son del titular | La vista previa avisa de cuántas: se anonimizan todas, aunque estén borradas, y los demás bloqueos se comprueban en cada una. Si alguna es de otra persona por un error de digitación, no confirmar y escalar (§6). `anonymize-titular` solo trata la ficha de la solicitud y, al repetir una ya resuelta, las que ella marcó |
| Si la presenta el titular, el número de la solicitud es el de su ficha | El formulario avisa al radicar y permite «Registrar de todos modos». Si se registró así, vista previa: `UNRECONCILED_TITULAR`; al revocar, `PRIVACY_REQUEST_TITULAR_MISMATCH`. **Solicitud mal digitada o en la ficha de otra persona:** el número y la ficha no se pueden cambiar; rechazarla con «La persona solicitante no está autorizada para este trámite» u «Otro motivo», radicar otra con el número correcto y anotar en el ticket la fecha de la primera. **Ficha mal digitada:** corregir su documento; si está borrada o tiene roles activos, escalar |
| La ficha asignada no está ya anonimizada, o ninguna otra tiene el número de la solicitud | Vista previa: `UNRECONCILED_TITULAR`. Ya no hay con qué comprobar que la otra ficha o expediente sea de la misma persona. Comprobarlo con los soportes de la solicitud. Si es suya, rechazar esta con «Otro motivo» y radicar una nueva sobre esa ficha |
| Los datos que pueden ser del titular se revisaron: mismo número con otro tipo de documento o sin tipo, o suscriptor antiguo con NIT que solo difiere en el dígito o con número ilegible | Vista previa: `TITULAR_DOCUMENT_REVIEW`. Buscar el número en Terceros y en CRM. Los suscriptores ilegibles salen por su id en los avisos del servidor: pedirlos a soporte. **Otra persona:** marcar la casilla; sus datos no se tocan. **La misma persona** (frecuente con cédula y NIT, o con tarjeta de identidad y cédula): no marcarla; corregir el tipo de documento en la ficha o el expediente. Si no se puede, porque la ficha está borrada, tiene roles activos o ya hay otra con ese documento, escalar |

Si falla por deber de conservación, la solicitud es **No procede** y aplica el Procedimiento A. En los demás casos, corregirlo y volver a comprobar.

**Revocación de un prospecto sin ficha:** el sistema no retira el consentimiento comercial de su expediente. Retirarlo en CRM antes de resolver.

**Fichas antiguas sin número cifrado.** Sus supresiones, revocaciones y rechazos por deber legal quedan bloqueados si los pide el propio titular. Contarlas en cada tenant antes de desplegar; si hay alguna, completar con `backfill:party-pii` (`RUNBOOK-MOD05-PARTY-PII-BACKFILL-v1.0.md`):

```sql
SELECT count(*) FROM party WHERE document_number_hmac IS NULL AND anonymized_at IS NULL;
```

**Suscriptores antiguos sin ficha.** Con el número del titular, detienen su supresión aunque no tengan contratos, y todavía no hay cómo enlazarlos: escalar. Uno con el número ilegible exige revisión en todas las supresiones del tenant y deja pendientes sus vencimientos automáticos. Contarlos en cada tenant antes de desplegar:

```sql
SELECT count(*) FROM subscribers WHERE party_id IS NULL AND anonymized_at IS NULL;
```

**Solicitudes antiguas sin documento.** No se pueden asignar, resolver ni rechazar. Contarlas en cada tenant antes de desplegar, y escalar si hay alguna:

```sql
SELECT count(*) FROM data_subject_requests
 WHERE party_id IS NULL AND requester_kind = 'TITULAR' AND "right" IN ('SUPRIMIR', 'REVOCAR')
   AND status IN ('RADICADA', 'INCOMPLETA', 'EN_TRAMITE', 'PRORROGADA')
   AND (requester_document_type IS NULL OR requester_document_hmac IS NULL);
```

### 5.2 Determinar el alcance

| Tipo de titular                                     | Qué se anonimiza (detalle técnico en el Anexo A)                                                                                    |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Prospecto** (expediente o potencial sin contrato) | Los datos personales del expediente o potencial, de sus consentimientos locales, intentos de contacto y verificaciones de cobertura |
| **Ex suscriptor con retención vencida**             | Lo anterior, más el suscriptor, el Party, sus contactos y la evidencia en Media (estrato y privacidad)                              |

**Se conserva siempre:**

- las facturas y los soportes contables (Billing, 10 años);
- los agregados sin identificación;
- `audit_logs`: desde `90d42c7f` (D-BT-5) los escritores no le pasan texto libre; las filas anteriores pueden contenerlo, y el trigger impide reescribirlas;
- `data_authorizations`, que es la prueba de la autorización mientras corre su plazo (ADR-094 D7);
- la propia solicitud, que es la prueba de cumplimiento, 5 años desde su resolución (`SOLICITUDES_TITULAR`, ADR-104 E2). Si se negó, se conserva además hasta anonimizar a su titular.

### 5.3 Ejecutar

1. El Oficial abre un **ticket técnico** con solo el **UUID de `data_subject_requests.id`** y el **tenant**, sin datos personales. La entidad no tiene una columna separada de número de radicado; ese UUID es el valor que recibe el CLI.
2. El Aprobador da su aprobación por escrito en el ticket.
3. **Soporte técnico iWana** ejecuta el Anexo A con regla de dos personas: `plat-ops` ejecuta y `data-eng` revisa, en este orden:
   1. comprobar que existe un backup reciente y restaurable del tenant;
   2. dry-run, con el informe de conteos;
   3. ejecución en una transacción;
   4. verificación: cero valores personales y cero HMAC del titular en las tablas del alcance;
   5. registro del resultado en el ticket, solo con conteos.
4. El Oficial confirma la verificación.

### 5.4 Responder

**Responder y cerrar** la solicitud, con la plantilla de respuesta, el canal y, en la referencia del cambio, el número del ticket. La respuesta informa que las copias de seguridad se eliminan al cumplirse su ciclo de rotación.

## 6. Escalamiento

| Situación                                                   | A quién                                                                                                                                       |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| El SLA de §3 está en riesgo                                 | El Oficial, antes de que venza: prórroga en el sistema y aviso al Aprobador                                                                   |
| La anonimización falla o la verificación encuentra residuos | Se detiene. `plat-ops` y `data-eng` analizan. Si hay daño, se restaura el backup según el runbook de rollback y se reintenta dentro del plazo |
| Acceso indebido a datos bloqueados                          | Incidente (§4.4) y evaluación de reporte a la SIC (15 días hábiles)                                                                           |
| Duda jurídica sobre la procedencia                          | Dictamen jurídico. Mientras tanto, tratar como «No procede» con bloqueo, que es reversible; la anonimización no lo es                         |

## 7. Registro de casos y evidencia

Lo lleva el Oficial en el repositorio operativo restringido del ISP, **sin PII**:

| Campo           | Contenido                                                      |
| --------------- | -------------------------------------------------------------- |
| Solicitud       | Número de la solicitud en iWana                                |
| Tipo            | Bloqueo, bloqueo diferido o anonimización                      |
| Fundamento      | Contractual o legal                                            |
| Fechas          | Decisión, medidas aplicadas o ticket, ejecución y verificación |
| Responsables    | Oficial, Aprobador y ejecutor técnico                          |
| Notas de acceso | Razón de cada consulta a un titular bloqueado                  |

Es la evidencia ante una auditoría o un requerimiento de la SIC.

## 8. Reporte

**Mensual, al CTO:**

- casos abiertos por tipo;
- cumplimiento del SLA;
- accesos revisados e incidentes;
- casos de bloqueo diferido que se activaron.

Sin PII.

## 9. Salida del runbook (al entrar la Fase 1b)

1. Las marcas `DATOS_BLOQUEADOS` ya existen. Con la Fase 1b el sistema aplica el bloqueo técnico a todas, una vez corregido el defecto de §4.2.
2. Las anonimizaciones pendientes aparecen como vencidas (§A.4) y las decide una persona.
3. El registro de casos se archiva como evidencia.
4. Este runbook queda **Superado**.

## Anexo A — Procedimiento técnico de anonimización

> **Decisiones de alcance del 2026-10-15** ([prompt E-3 §6.3](../prompts/PROMPT-MOD05-E3-CONTACTO-PENDIENTE-v1.0.md)): `potential_leads` queda fuera, porque no tiene tabla; los expedientes los indica el Oficial con `--expediente`, verificados por HMAC; la cuenta de `users` enlazada se anonimiza solo si ya está dada de baja.

La herramienta es `apps/api/src/cli/anonymize-titular.ts`. Se usa únicamente después de que el Oficial haya confirmado que la supresión procede y el Aprobador haya dejado constancia escrita en el ticket. El UUID de solicitud identifica el caso dentro del tenant; el ticket operativo conserva el número de radicado, tenant, aprobación y conteos, nunca PII.

> **Lo que detiene al CLI**, en dry-run y en `--apply`, también con `--confirm-unmatched`: un contrato abierto, un plazo contractual, fiscal o de PQR vigente o un reloj sin conciliar, en cualquier ficha con el tipo y número del titular o de un expediente indicado; un expediente de otra ficha; uno enlazado con otro documento, que puede ser de otra persona: comprobar de quién es y corregir el enlace; un expediente del titular que no se indicó; y un suscriptor sin ficha con el mismo tipo y número: sin deber vigente, escalar.
>
> **Suscriptor sin ficha dudoso** (mismo número con otro tipo o sin tipo, NIT que solo difiere en el dígito, o número ilegible): también se detiene. Comprobar de quién es. `--confirm-unmatched` lo da por revisado y sus datos no se tocan, así que usarlo solo si es de otra persona. El informe dice cuántos se dieron por revisados (`reviewedUnlinkedSubscribers`); revisarlo también cuando la opción se use por otro motivo.
>
> **Comprobar a mano antes de `--apply`.** No revisa contratos eliminados (`deleted_at`): buscarlos en CRM por el número, también escrito con puntos o guiones. No avisa de otras fichas del titular, borradas o con otro tipo de documento: buscarlas en Terceros. Si el titular presentó la solicitud y su número no es el de la ficha, se detiene también en simulación: `--confirm-unmatched` anonimiza **la ficha asignada**, así que comprobar antes de quién es.

### A.1 Inventario y alcance de escritura

El CLI toma el `party_id` únicamente de la solicitud. Los expedientes son IDs UUID repetibles indicados por el Oficial; antes de escribir se comparan su tipo de documento y su `document_number_hmac` con los del titular: el de la solicitud si la presentó él, o el de su ficha si la presentó un apoderado, representante o causahabiente. Si falta alguno o difiere, la ejecución se detiene salvo que el Oficial registre el motivo en el ticket y agregue `--confirm-unmatched`. La excepción para repetir un expediente tras su anonimización solo aplica si el HMAC ya es `NULL` y la verificación completa de todos sus campos inventariados confirma cero residuos; un expediente con HMAC ausente y datos personales todavía presentes sigue sujeto a confirmación.

| Tabla                                      | Campos anonimizados                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `expediente_records`                       | `full_name`, `document_type`, `document_number_encrypted`, `document_number_hmac`, `document_number_hash` legacy, `gender`, `birth_date`, `person_type`, `company_name`, nombres y roles de contacto, teléfonos y correos, preferencias/horarios de contacto, dirección y ubicación (`address`, `municipality`, `department`, `postal_code`, `stratum`, `neighborhood`, `zone_type`, `latitude`, `longitude`), `access_references`, `source_detail`, `campaign`, `estimated_budget`, notas comerciales/técnicas, equipo/materiales estimados, verificación de identidad, `document_supports`, datos fiscales (`fiscal_name`, `fiscal_document`, `fiscal_address`, `rut_reference`), dirección y contacto de instalación, ventana de disponibilidad, notas de acceso, razones/notas de descarte o reprogramación y referencias de evidencia de conformidad. Las columnas que existan en el schema del tenant se consultan dinámicamente. |
| `contact_attempts`                         | `notes` en los intentos ligados a los expedientes indicados.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `consent_records`                          | `ip_address`, `evidence_ref`, `revoked_reason` en consentimientos locales ligados a esos expedientes. El registro y su estado se conservan.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `coverage_checks`                          | `latitude`, `longitude`, `address_used` y `snapshot_json` (queda `{}`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `party`                                    | `document_number` se reemplaza por el ciphertext de `ANONIMIZADO:<party UUID>`; `document_number_hmac` queda `NULL`; se limpia el hash legacy, dígito de verificación, nombre legal, nacimiento/constitución, notas, dirección, coordenadas y ciudad/departamento. `display_name` queda `ANONIMIZADO`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `party_contact`                            | `value`, `value_encrypted`, `value_hmac`, `metadata` y `verified_at`; `is_primary` pasa a `false` para respetar el índice parcial único.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `subscribers`                              | Documento/HMAC/hash legacy, nombres, fecha de nacimiento, estrato, NIT/dígito, nombres comerciales, vínculo de representante legal, email/teléfono/WhatsApp cifrados y HMAC, contacto alterno, dirección/geografía, razón de override y `external_id`. Columnas nullable pasan a `NULL`; los ciphertexts heredados que el DDL del tenant marque `NOT NULL` se sustituyen por el cifrado AES-GCM de `ANONIMIZADO`; dirección no nullable queda en `ANONIMIZADO`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `users` enlazado por `subscribers.user_id` | Solo se incluye si `deleted_at IS NOT NULL`; una cuenta activa aborta antes de escribir. Se limpian las columnas personales del perfil y los hashes legacy. `email` se cambia a `anon+<user UUID>@anon.invalid`; `email_hmac` se recalcula con `PII_HASH_KEY` para ese valor, porque es `NOT NULL + UNIQUE` desde la migración 108. No se conserva el HMAC del correo real.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `public.media_assets`                      | Soft-delete (`deleted_at`) de la evidencia de estrato enlazada a sus suscriptores (y de la evidencia de órdenes de ejecución del alcance), solo para el tenant/uso correcto y si el asset no está compartido. **No se borran:** la evidencia de las autorizaciones (`data_authorizations.evidence_media_id`), que es la prueba de la autorización (D-1B-7 = A, 2026-10-16), ni la evidencia de identidad de las solicitudes. El registro de Media se conserva.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `visit_requests` (D1 Fase 1b) | Alcance: `expediente_id` en el alcance o `subscriber_id` en el alcance. `title` → `ANONIMIZADO`; `description`, `origin_label`, `address`, `municipality`, `sector`, `latitude`, `longitude`, `cancel_reason`, `additional_reason` → `NULL`. Se conservan estados, ventanas, SLA, orígenes y vínculos (`origin_context`, `origin_ref`, `ticket_id`, `contract_id`, `schedule_event_id`, `work_order_id`), responsables y fechas. |
| `schedule_events` (D1 Fase 1b) | Mismo alcance. `title` → `ANONIMIZADO`; `description`, `address`, `municipality`, `sector`, `latitude`, `longitude`, `failure_reason`, `review_notes` → `NULL`. Se conservan estados, ventanas, asignaciones, vínculos (`expediente_id`, `subscriber_id`, `ticket_id`, `contract_id`, `work_order_id`, `execution_order_id`) y fechas. |
| `work_orders` (D1 Fase 1b) | Alcance: vinculadas a visitas o eventos del alcance. `summary` → `ANONIMIZADO`; `notes` → `NULL`. Se conservan `code`, type, status, priority, orígenes y fechas. |
| `work_order_tasks` (D1 Fase 1b) | Alcance: tareas de work orders del alcance. `title` → `ANONIMIZADO`; `description`, `result_notes` → `NULL`. Se conservan estado, llegada/salida y fechas. |
| `schedule_reschedule_logs` (D1 Fase 1b) | Alcance: logs de eventos del alcance. `notes` → `NULL`; `reason` → `ANONIMIZADO` (A.1 bis, R-13; antes «se conserva»). El registro append-only se conserva. |
| `execution_orders` (D1 Fase 1b) | Alcance: con `visit_request_id` o `schedule_event_id` del alcance (`subscriber_id` es `VARCHAR(160)`: comparar como texto). `customer_display_label`, `work_summary` → `ANONIMIZADO`; `service_address`, `municipality`, `sector`, `work_instructions`, `close_notes`, `template_label` → `NULL`; `template_requirements_snapshot` → `{}`. Se conservan número, estados, ventanas, asignaciones, orígenes (`task_id`, `ticket_id`, `origin_ref_id`), plantilla (`template_id`, `template_version_id`, `template_key`, `template_version_number`), `version`, `is_annulled` y fechas. |
| `execution_order_activities` (D1 Fase 1b) | Alcance: actividades de órdenes del alcance. `description` → `ANONIMIZADO` (es `NOT NULL`; ver A.1 bis). Se conservan tipo, actor y fechas. |
| `execution_order_evidence` (D1 Fase 1b) | Alcance: evidencias de órdenes del alcance. `notes`, `file_name` → `NULL`. El vínculo `media_asset_id` lo trata Media (soft-delete si no compartida). Se conservan tipo, `requirement_key`, `asset_status`, `captured_at`, actor y fechas. |
| `execution_order_status_transitions` (D1) | Alcance: asientos de órdenes del alcance. `reason` → `NULL`; `changed_by` se conserva (actor técnico; la purga de retención distingue centinela/NULL). Se conservan estados, instante, `correction_of_id` y fechas. |
| `operational_tasks` (D1 Fase 1b) | Alcance: tareas con origen CRM o destinatario del titular, con evento u orden de trabajo del alcance, o referenciadas por `origin_ref` de visitas del alcance con origen TASKS. `execution_orders.task_id` no las alcanza. `title` → `ANONIMIZADO`; `description`, `recipient_label` → `NULL`. Se conservan `task_number`, type, status, priority, orígenes, destinatario (`recipient_type`, `recipient_ref_id`) y fechas. |
| `task_timeline_events`, `task_assignment_history` (D1) | Alcance: filas de tareas del alcance. `payload` → `'{}'` (su DEFAULT); `reason` → `NULL`. Se conservan tipo, actores y fechas. |

> **Alcance WFM/tasks (D1, Fase 1b):** las claves de vínculo (`expediente_id`, `subscriber_id`, `contract_id`, `ticket_id`, `task_id`, `origin_ref_id`, `visit_request_id`, `schedule_event_id`, `work_order_id`, `execution_order_id`, `organization_site_id`, `recipient_ref_id`) se conservan: son el vínculo operativo, no dato del titular. Evaluadas sin dato del titular y sin regla: `technician_availability`, `execution_order_item_usage` y tablas de confiabilidad/outbox (envoltorios efímeros con purga; se incluyen en la verificación de residuales), `organization_sites` (contacto del ISP) y el catálogo `execution_order_templates`. Detalle y decisiones en `docs/informes/INFORME-PRIVACY-FASE-1B-D1-v1.0.md`; si difieren de la Fase 1b §2.5, prevalece el informe D1 y AI-EM-ARCH emite el delta.

`potential_leads` no se modifica: si la tabla existe y contiene filas, la operación aborta mostrando solo el conteo. `data_subject_requests` y `data_authorizations` se leen únicamente para resolver Party, coincidencia HMAC y evidencia; no reciben `INSERT`, `UPDATE` ni `DELETE`. Se excluye la evidencia adjunta a solicitudes. No se toca `audit_logs`, Billing, otros módulos ni DDL.

Los demás HMAC del alcance se ponen en `NULL`. Si una columna histórica de hash no-HMAC es obligatoria, se escribe SHA-256 de una marca y el UUID de su fila, único por ID y sin conservar el digest anterior. Los secretos cifrados obligatorios se verifican en memoria con la clave activa o la previa; no se imprimen plaintexts ni ciphertexts.

### A.1 bis — Barrido de texto libre (2026-11-07)

Ampliación por la [spec del barrido](../specs/2026-11-03-privacy-barrido-texto-libre-supresion-spec.md) v1.2 y [ADR-104](../adrs/ADR-104-Enmienda-ADR-094-D7-Retencion-PQR-y-Veracidad.md), publicada en `90d42c7f`, `c1b56c83` y `74c3a984`. Prevalece sobre las filas de A.1 que la contradigan. La API y el CLI aplican los mismos nueve participantes (R13), en este orden: CRM, Party, usuarios, `assurance`, WFM, órdenes de ejecución, tareas operativas, `network`, Media; Billing actúa al final.

| Tabla | Campos | Dueño |
| --- | --- | --- |
| `contracts` | Ubicación: `installation_city`, `installation_department`, `installation_address`, `installation_postal_code`, `installation_notes` → `NULL`; `installation_stratum` → `NULL`, nunca `1` (ADR-104 E3), con `anonymized_at` fijado. Fiscal: `fiscal_name`, `fiscal_document`, `fiscal_document_encrypted`, `fiscal_document_hmac`, `fiscal_address` → `NULL`. `alias` → marca. Instantáneas JSON: se redactan las claves personales | CRM |
| `quotes` | Instantáneas JSON: se redactan las claves personales | CRM |
| `subscribers` | `stratum` → `NULL`, nunca `1` (ADR-104 E3) | CRM |
| `expediente_records` | `source` → `OTRO` | CRM |
| `operational_responsibility_history`, `status_changes`, `sales_attributions`, `subscriber_tax_assignments` | `notes`, `reason`, `revoked_reason` → `NULL`, solo en filas con texto | CRM |
| `crm_lifecycle_changes` | `note_encrypted` → `NULL` (H-2) | CRM |
| `crm_contract_alias_backup_168` | Se borra la fila: es un respaldo, no un registro | CRM |
| `support_tickets` | `subject` → marca; `description` → `NULL`. Alcance: solicitante o asunto `SUBSCRIBER`, `CONTRACT` o `EXPEDIENTE` del titular, comparando como texto | `assurance` |
| `ticket_comments`, `ticket_timeline_events`, `ticket_work_order_links`, `ticket_pqr_records` | `body` → marca; `payload` → `{}`; `notes` → `NULL` | `assurance` |
| `service_provisionings` | `regularization_reason` → marca (`ck_sp_regularized`) | `network` |
| `execution_order_item_usage_reversals` | `reason` → marca | órdenes de ejecución |
| `schedule_reschedule_logs` | `reason` → `ANONIMIZADO`. **Sustituye** el «se conserva» de A.1: es texto libre sin catálogo (R-13) | WFM |

**Alcance ampliado (A-1 a A-4):** órdenes de ejecución directas por `subscriber_id`; visitas y agenda ligadas solo por `contract_id` o `ticket_id`; work orders y tareas operativas ligadas a tickets del alcance.

**Vínculos que identifican al titular (2026-12-17).** Regla de diseño de esta corrección, **ratificada por el CTO el 2026-12-17**. Prevalecen sobre la columna «Alcance» de A.1. En visitas, órdenes y tareas, las referencias guardadas como texto se comparan completas, sin distinguir mayúsculas ni contar los espacios de los extremos. Desde el 2026-12-29, por decisión del dueño, la misma regla rige en `support_tickets`, y en todas se reconoce también el identificador sin guiones. Una etiqueta, un código corto o un texto libre no identifican a nadie.

| Registro | Vínculo directo | Vínculo por origen CRM, solo si el registro no apunta a nada más |
| --- | --- | --- |
| `visit_requests` | `expediente_id`, `subscriber_id`, `contract_id` o `ticket_id` | `origin_ref` con el expediente, con los cuatro vínculos directos vacíos |
| `execution_orders` | Visita, evento o `subscriber_id` del alcance | `origin_ref_id` con el expediente o suscriptor; sin visita, evento, tarea, suscriptor ni ticket, aunque este sea suyo |
| `operational_tasks` | Origen CRM, destinatario, evento, orden de trabajo, ticket o visita del alcance | No aplica |
| `support_tickets` | Solicitante o asunto del titular, con su tipo | No aplica |

**Huecos que siguen abiertos.** `--verify-only` delata los dos primeros, pero no los demás:

- prospectos ya vencidos antes de este cambio: el job no los reprocesa y su marca no corresponde a una solicitud, así que `--request` no los alcanza;
- visitas, eventos, órdenes y tareas creados después de suprimir al titular: el alta no lo impide. Solo los delata si tienen un vínculo que la supresión alcance;
- expediente enlazado al suscriptor cuyo HMAC no coincide con el de la solicitud;
- visitas y órdenes que nacen de una tarea (origen `TASKS`), y tareas de Mesa de ayuda con el ticket solo en `origin_ref_id`;
- evento directo con el expediente solo en `workOrder.sourceRef` (origen CRM): se suprime su orden de trabajo, pero el evento conserva título y dirección, y su orden de ejecución, nombre y dirección;
- orden directa del titular enlazada a una tarea, aunque la tarea sea suya: se conserva;
- tareas ligadas al titular solo por `execution_orders.task_id`: se conservan, porque pueden ser de otro;
- visitas ligadas solo por un ticket en `origin_ref` (origen Mesa de ayuda) y órdenes directas ligadas solo por un ticket (en `origin_ref_id` o `ticket_id`): se conservan, porque el ticket del titular puede tener otro solicitante;
- visitas y órdenes directas que declaran al titular en su origen y además apuntan a otro registro: se conservan y exigen revisión manual;
- visita sin vínculos directos cuyo evento sí es del titular, posible al editar el evento después de agendar: se conserva;
- visita de origen CRM con el suscriptor, y no el expediente, en `origin_ref`: se conserva;
- `origin_ref` admite texto libre y se conserva.

**Titulares anonimizados antes del 2026-12-29:** repetir `--verify-only`. Puede señalar tickets que antes no veía; se limpian volviendo a pasar `anonymize-titular`.

**Proveedores:** no suprimir mientras se registra una compra de la misma persona. `anonymize-titular` limpia los residuos de una ficha ya anonimizada aunque conserve el rol, el perfil o las compras.

**Correcciones a A.1:** `execution_order_activities.description` usa la marca `ANONIMIZADO`, no `NULL`. El outbox no entra en la verificación de residuos.

**Cuándo no procede (además de §5.1):** una PQR del titular respondida hace menos de 3 años, o sin respuesta, da `CONSERVATION_DUTY` (ADR-104 E1). Un titular que también es proveedor (perfil, rol vigente, compras no canceladas o solicitudes de compra abiertas) da `SUPPLIER_PROFILE_LINKED` y exige resolución manual.

**Escritura posterior:** crear o editar un ticket, un comentario, un vínculo de OT, un trabajo de campo o una regularización sobre un titular suprimido da 409. Cerrar un ticket sigue permitido: sus notas de cierre quedan en claro y `--verify-only` las delata.

### A.2 Ejecución

La herramienta requiere `PII_HASH_KEY` y `MFA_ENCRYPTION_KEY` cargadas por `ConfigService`; cuando haya valores cifrados con clave anterior también carga `MFA_ENCRYPTION_KEY_PREVIOUS`. Compila el paquete antes de ejecutarla:

```powershell
pnpm --filter @iwana/api build
pnpm --filter @iwana/api exec node dist/cli/anonymize-titular.js --tenant <uuid-o-slug> --request <uuid-data_subject_requests.id> [--expediente <uuid>] [--expediente <uuid>] [--confirm-unmatched]
```

El primer comando del CLI siempre es **dry-run**: no cambia datos y presenta solo modo y conteos; `residualFields: null` indica que todavía no se ejecutó la verificación posterior. `--expediente` puede repetirse. Los conteos `changed` representan filas únicas actualizadas por tabla. Se revisan los conteos contra el inventario y se confirma el motivo de cualquier expediente sin HMAC concordante en el ticket antes de ejecutar:

```powershell
pnpm --filter @iwana/api exec node dist/cli/anonymize-titular.js --tenant <uuid-o-slug> --request <uuid-data_subject_requests.id> [--expediente <uuid>] [--expediente <uuid>] [--confirm-unmatched] --apply
```

El modo `--apply` aplica y verifica en una sola transacción, con `SET LOCAL search_path` al schema tenant. Si la tabla `potential_leads` tiene filas, falta una cuenta enlazada, hay una cuenta activa, la evidencia Media no es resoluble o la verificación posterior encuentra residuos, aborta y revierte. La segunda ejecución es idempotente y debe reportar cero cambios. La salida no repite el UUID de solicitud, el tenant, IDs de expedientes, valores personales, HMAC, ciphertext ni detalles de errores PostgreSQL.

Desde R2 (2026-11-08), `--apply` solo con `--request` reintenta los expedientes y suscriptores que esa misma solicitud ya marcó (`anonymized_request_id`): remedia residuos reintroducidos después de la anonimización sin exigir `--expediente`. Si el alcance queda vacío de verdad (sin expedientes, suscriptores, Party ni cuentas enlazadas), `--apply` aborta con un mensaje que pide indicar `--expediente` o revisar la solicitud, sin aplicar cambios. El dry-run y `--verify-only` no cambian: informan sin escribir y no abortan por alcance vacío.

### A.3 Verificación

**Bitácora de supresión (migración 178, spec H-1).** Cada cambio que el CLI o la aplicación hacen con el GUC sobre una fila ya suprimida queda en `privacy_erasure_mutation_log`: es el rastro de una remediación. La lee solo el Oficial de privacidad; la API no puede escribir en ella ni borrarla. Para revisar una solicitud, sin valores personales:

```sql
BEGIN;
SELECT format('SET LOCAL search_path TO %I', :'tenant_schema') \gexec
SELECT occurred_at, table_name, operation, changed_columns, "session_user"
  FROM privacy_erasure_mutation_log
 WHERE anonymized_request_id = :'request_id'::uuid
 ORDER BY occurred_at;
ROLLBACK;
```

Registrar en el ticket los conteos por tabla, no la salida completa. La primera supresión de un expediente aún no marcado no deja entrada: la bitácora cubre las reaplicaciones.

La verificación completa de columnas personales y ciphertexts es la que ejecuta `--apply`: debe terminar con `residualFields: 0` y `activeMediaAssets: 0`. **Alcance de ese cero:** solo comprueba las columnas que tienen regla. Que ninguna columna textual quede sin clasificar lo garantiza otra prueba, la de cobertura sobre el esquema migrado (`text-erasure-coverage.postgres.integration.spec.ts`, D-BT-10), que corre en CI. Como comprobación suplementaria de HMAC, desde `psql` se puede contar residuos sin seleccionar valores. Sustituir `tenant_schema`, `request_id` y la lista CSV de expedientes; si no hay expedientes, usar una cadena vacía. La consulta no modifica tablas y devuelve únicamente conteos:

```sql
BEGIN;
SELECT format('SET LOCAL search_path TO %I', :'tenant_schema') \gexec
WITH request_party AS (
  SELECT party_id FROM data_subject_requests WHERE id = :'request_id'::uuid
), expediente_scope AS (
  SELECT unnest(string_to_array(:'expediente_ids', ',')::uuid[]) AS id
)
SELECT 'expediente_records.document_number_hmac' AS campo, count(*)::int AS residuos
  FROM expediente_records e JOIN expediente_scope s USING (id)
 WHERE e.document_number_hmac IS NOT NULL
UNION ALL
SELECT 'party.document_number_hmac', count(*)::int
  FROM party p JOIN request_party r ON p.id = r.party_id
 WHERE p.document_number_hmac IS NOT NULL
UNION ALL
SELECT 'party_contact.value_hmac', count(*)::int
  FROM party_contact c JOIN request_party r ON c.party_id = r.party_id
 WHERE c.value_hmac IS NOT NULL
UNION ALL
SELECT 'subscribers.*_hmac', count(*)::int
  FROM subscribers s JOIN request_party r ON s.party_id = r.party_id
 WHERE s.document_number_hmac IS NOT NULL OR s.email_hmac IS NOT NULL
    OR s.phone_hmac IS NOT NULL OR s.whatsapp_hmac IS NOT NULL;
ROLLBACK;
```

Cada fila de `residuos` debe ser `0`. La solicitud conserva su `requester_document_hmac` y `data_authorizations` conserva su evidencia según ADR-094 §D7; por eso no se incluyen en esta consulta. `users.email_hmac` se excluye deliberadamente del conteo: debe ser el HMAC del correo sintético único y el CLI valida esa excepción con la clave de configuración.

En el ticket se guardan únicamente tenant, UUID interno de solicitud, aprobación, ejecutor/revisor, fecha y conteos de dry-run/apply/verificación. No se adjuntan logs con PII ni resultados SQL por fila.

### A.4 Vencimiento de retención (`privacy:expire-retention`, H-EXP)

**Ningún modo anonimiza ni minimiza: decide una persona** (ADR-094 enmienda 1.4, ADR-104 enmienda 1.2). La tarea diaria de las 04:00 deja cada vencido en `privacy_retention_expiry_runs`: `PENDING` si espera decisión, `ATTENTION_REQUIRED` si requiere revisión. Se decide en Privacidad → «Datos vencidos», un caso a la vez, con `privacy.manage`, motivo y confirmación. Lo que está en revisión no se puede ejecutar hasta corregir el dato; un intento fallido queda `FAILED`, la tarea diaria no lo toca y se puede reintentar ([spec](../specs/2026-12-30-privacy-datos-vencidos-spec.md)). Sin decisión, lo vencido se conserva. El Anexo A queda como vía de emergencia, con aprobación en el ticket.

Clasifica por tenant, en este orden, los titulares con `DATOS_BLOQUEADOS` cuyo deber de conservación venció, los prospectos descartados sin contrato ni deber vigente de la misma persona y las solicitudes terminales cuyo paquete toca minimizar (spec H-EXP v1.2, D-EXP-1 a D-EXP-3). Usa la misma evaluación que la API.

Requiere el paquete compilado (`pnpm --filter @iwana/api build`), igual que A.2.

```powershell
pnpm --filter @iwana/api privacy:expire-retention --tenant <uuid-o-slug>                 # dry-run
pnpm --filter @iwana/api privacy:expire-retention --tenant <uuid-o-slug> --verify-only
```

**Dry-run (por defecto).** Siempre revierte y no escribe dominio ni ledger. La salida JSON separa:

- `eligible`: titulares, prospectos y solicitudes vencidos que esperan la decisión de una persona.
- `unreconciled`: vencidos que requieren revisión antes de decidir, cada uno con su `reasonCode`.

Solo lleva UUID internos y códigos, sin valores personales.

**UUID técnicos del preview.** El preview imprime UUID internos (solicitud, ledger, corrida) para conciliar cada objetivo entre corridas. Esos UUID **van al ticket y nunca a canales abiertos** (chat general, correo sin restricción, documentos compartidos): identifican a quién se va a anonimizar dentro del tenant. En el ticket se registran como en A.3: tenant, UUID internos, aprobación, ejecutor/revisor, fecha y conteos. No se adjunta la salida JSON completa.

**Códigos que exigen conciliación antes de volver a correr:**

| `reasonCode` | Qué falta | Quién concilia |
| --- | --- | --- |
| `CONTRACT_UNRECONCILED` | Un contrato terminado del titular sin `terminated_at` válido (basta uno) | CRM / Comercial |
| `FISCAL_UNRECONCILED` | Un documento fiscal emitido o anulado sin `issue_date` válida | Facturación |
| `PROSPECT_UNRECONCILED` | Un prospecto `DESCARTADO` sin fecha de descarte verificable | CRM / Comercial |
| `MISSING_REQUEST_CLOSURE` | Una solicitud terminal sin fecha de cierre (`resolved_at` o `closed_at`) | Oficial de privacidad |
| `UNRECONCILED_SCOPE` | No se sabe con certeza qué expedientes son del titular. Ver abajo | Oficial de privacidad |

**Cómo resolver `UNRECONCILED_SCOPE`.** El motor lo reintenta en cada corrida, pero no se resuelve solo. No anonimiza nada y deja la marca abierta.

| Causa | Salida |
| --- | --- |
| Ninguna supresión negada la presentó el propio titular (solo apoderado, representante o causahabiente) | Verificar cuáles son sus expedientes antes de tramitar la supresión |
| Un expediente con su documento está enlazado al suscriptor de otra ficha, o de ninguna | Conciliar las dos fichas con CRM. `anonymize-titular` también se detiene en este caso |
| Su suscriptor enlaza un expediente con otro documento o sin documento | Comprobar de quién es. Corregir el enlace o el documento; si es del titular, el Anexo A permite incluirlo con `--expediente` y el motivo en el ticket |
| Hay otra ficha o expediente con el mismo número, del mismo tipo de documento o de otro | Comprobar de quién es, como en §5.1. Si es del titular, corregir el tipo; si es una ficha repetida suya, el vencimiento automático no la trata: hace falta una solicitud de supresión, que las anonimiza todas; si es de otra persona, escalar (§6) |
| El número de la solicitud no es el de la ficha, o las solicitudes del titular traen números distintos | Comprobar cuál es el correcto, como en §5.1 |
| La ficha ya se anonimizó con el Anexo A y todas las solicitudes son de terceros | No queda nada que anonimizar, pero la marca sigue abierta y el motor lo repite. Escalar (§6): hoy no hay forma de cerrarla desde el sistema |
| Es un prospecto cuyo expediente ya no está descartado, o tiene suscriptor, contrato o cuenta activa | Revisar el expediente en CRM |
| Es un prospecto cuyo número aparece en una ficha o un suscriptor con otro tipo de documento, sin tipo, o con un NIT o RUT que solo difiere en el dígito de verificación | Comprobar si es la misma persona, como en §5.1, y corregir el tipo o el número equivocado. Si son personas distintas y los datos están bien, escalar (§6) |
| Muchos prospectos a la vez | Suele ser una sola ficha o suscriptor con el número ilegible: puede ser de cualquiera. Corregir ese número; el registro da los identificadores de los suscriptores sin ficha |

El dry-run los muestra en `unreconciled` y la tarea diaria los deja en `ATTENTION_REQUIRED`.

El reloj nunca se inventa: un dato ausente no equivale a un plazo cero. Un contrato abierto o un deber de conservación vigente (contractual, fiscal o PQR) conservan por sí mismos. En esos casos el titular no aparece como no conciliado, y la incidencia reaparece cuando ese deber termina. Por la API pasa lo mismo: el 409 `CONTRACT_UNRECONCILED` o `FISCAL_UNRECONCILED` solo responde cuando nada más justifica conservar. Un prospecto con una PQR respondida hace menos de 3 años, o sin respuesta, se conserva por `PQR_SOPORTES` (ADR-104).

**Prospectos conservados.** Un prospecto descartado se conserva mientras la misma persona tenga un contrato abierto o un plazo vigente en cualquier ficha o suscriptor, o una PQR de otra oportunidad con su mismo número, aunque hayan pasado los 24 meses. No aparece en `eligible` ni en `unreconciled`, y vence cuando termina ese deber.

**`--apply` se retiró** el 2026-12-29: responde un error y sale con código 1 sin conectarse.

**Volver a una versión anterior reactiva la anonimización automática**, también de lo que está en `PENDING`. Antes de revertir la API, pausar la cola `privacy-retention-expiry`. No desplegar alrededor de las 04:00 de Bogotá.

**`--verify-only`.** `esperanDecision` cuenta, por grupo, lo que solo espera a una persona: no es un fallo. `requierenRevision` cuenta lo dudoso y sí impide conciliar. `ultimaCorridaCompleta` solo cuenta anonimizaciones y minimizaciones ejecutadas: no sirve para saber si la tarea diaria corre; eso se ve en el registro `[retention-expiry]` de la API. `ultimaClasificacion` es la última vez que la tarea diaria anotó algo de lo que sigue listado (vacía si no hay nada listado). `noEvaluadosPorEstarEnUso` cuenta aparte los titulares que otra sesión tenía tomados: no entran en `requierenRevision`, pero el tenant no queda conciliado; repetir. Si `titularesBloqueadosSinSolicitud` es mayor que 0, hay titulares bloqueados que el barrido no puede anonimizar, porque no tienen una supresión negada utilizable o su anonimización ya consta como terminada. Lo concilia el Oficial de privacidad; volver a correr no lo resuelve. Si `supresionesPorRevisar` es mayor que 0, aplicar §4.6; el dry-run las lista en `revisionManual`.

**Códigos de salida:**

| Código | Modo | Significado | Acción |
| --- | --- | --- | --- |
| `0` | dry-run | Previsualización emitida (aunque `unreconciled` no esté vacío) | Revisar `unreconciled` |
| `0` | `--verify-only` | Tenant conciliado | Registrar conteos en el ticket |
| `1` | cualquiera | Error de ejecución (conexión, tenant, argumentos); en `--verify-only`, tenant no conciliado | Revisar el mensaje saneado y, si alguien estaba usando los datos de un titular, repetir; en `--verify-only`, leer los contadores |

Para listar lo pendiente sin valores personales:

```sql
BEGIN;
SELECT format('SET LOCAL search_path TO %I', :'tenant_schema') \gexec
SELECT tipo, estado, reason_code, count(*)::int AS objetivos
  FROM privacy_retention_expiry_runs
 WHERE estado <> 'COMPLETE'
 GROUP BY tipo, estado, reason_code
 ORDER BY tipo, estado, reason_code;
ROLLBACK;
```

**Paso de G7: verificar con pgAudit que el ledger y la 179 quedan registrados.** Antes de declarar conciliado el tenant en G7, con el rol auditor y sin seleccionar valores personales, confirmar que la política pgAudit aprobada cubre las escrituras en `privacy_retention_expiry_runs` y los objetos creados por la migración 179 (ledger, `closed_at`, clasificación de traslado, `minimized_at`/`retention_closed_at`, triggers R1–R4 y guardas `BEFORE TRUNCATE`). Si algún objeto no queda registrado, se abre incidencia operativa y **no se declara G7** hasta corregir la política. Este paso es de verificación de cobertura, no sustituye la consulta de pendientes anterior.
```
