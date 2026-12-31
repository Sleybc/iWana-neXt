# HLD — Transversal · Importación desde UISP · v1.0 (tal como está construido)

**Versión:** 1.0
**Estado:** Borrador
**Alcance:** documenta lo construido; no aprueba cambios. Los hallazgos de §16 esperan decisión del CTO.
**Fecha:** 2026-11-28
**Autor:** Claude Code, con cinco investigaciones paralelas (lotes, promoción, conector y personal, portal, sec-eng)
**Línea base:** `main` en `301cfb51` (2026-11-26); las citas `ruta:línea` son de ese commit.
**Decisiones:** [ADR-110](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md) v1.4 (Aprobado) · [ADR-111 (propuesto)](../adrs/ADR-111-Importacion-Multi-Fuente.md) v1.0, fuera de este HLD

## 0. Fuentes

| Tipo      | Documento                                                                                                                                                                                                                                                | Qué fija                        |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Spec base | [2026-11-10 exportación e importación del suscriptor](../specs/2026-11-10-transversal-exportacion-importacion-suscriptor-uisp.md) v1.1                                                                                                                   | Alcance del lote ZIP            |
| Spec      | [2026-11-15 complementar titular](../specs/2026-11-15-transversal-importacion-uisp-complementar-titular.md) v1.0                                                                                                                                         | D11                             |
| Spec      | [2026-11-15 usuarios](../specs/2026-11-15-transversal-importacion-uisp-usuarios.md) v1.3                                                                                                                                                                 | D15                             |
| Spec      | [2026-11-21 estado del suscriptor](../specs/2026-11-21-transversal-importacion-estado-del-suscriptor-v1.1.md) v1.1                                                                                                                                       | Estado `PROSPECT` del importado |
| Plan      | [2026-11-12](../plans/2026-11-12-transversal-importacion-uisp.md) · [2026-11-15 titular](../plans/2026-11-15-transversal-importacion-uisp-complementar-titular.md) · [2026-11-15 usuarios](../plans/2026-11-15-transversal-importacion-uisp-usuarios.md) | Olas                            |
| Informe   | [Cierre](../informes/INFORME-TRANSVERSAL-IMPORTACION-UISP-CIERRE-v1.0.md) · [Complemento](../informes/INFORME-TRANSVERSAL-IMPORTACION-UISP-COMPLEMENTO-v1.0.md) · [Usuarios](../informes/INFORME-TRANSVERSAL-IMPORTACION-UISP-USUARIOS-v1.0.md)          | Evidencia de cada fase          |

No existe PRD propio: el alcance vive en las specs. Este HLD no repite sus reglas; describe dónde y cómo quedaron en el código.

## 1. Vista general

La empresa trae su cartera de UISP a iWana por **lotes reversibles**. Cada lote sube los ZIP que UISP exporta por cliente, los simula sin tocar iWana, espera las equivalencias de catálogo y, al promoverse, escribe en CRM, Facturación y Soporte por los puertos de cada módulo. Aparte, un **conector de solo lectura** a la API de UISP trae al personal para atribuir tickets y pagos a usuarios de iWana.

```mermaid
flowchart LR
  P[Portal · Ajustes → Importaciones] -->|HTTP ADMIN + migration.import.manage| C[Controladores migration]
  C --> S[Servicios de migration]
  S -->|payload solo ids| Q[(BullMQ migration-import)]
  Q --> W[Processor en apps/api]
  W --> S
  S -->|ZIP cifrado IWE1| O[(Object storage)]
  S --> T[(migration_* en el schema del tenant)]
  S -->|puertos| CRM[CRM]
  S -->|puertos| BIL[Facturación]
  S -->|puertos| SUP[Soporte]
  S -->|puertos| USR[Usuarios]
  S -->|solo lectura| TAR[Tareas]
  S -->|GET HTTPS, huella TLS| U[(API de UISP)]
```

Por SQL propio la migración solo toca tablas `migration_*`; todo lo que lee o escribe en CRM, Facturación, Soporte, Usuarios y Tareas pasa por los puertos de §8.2. La única lectura directa fuera de su frontera es `public.tenants`, para resolver el tenant de un job (`migration-import.processor.ts:162`, `migration-simulation.service.ts:82`).

## 2. Componentes

Rutas relativas a `apps/api/src/modules/migration/` salvo que se indique otra.

| Componente                                                                                  | Responsabilidad                                                                                                                           |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `migration.controller.ts`                                                                   | `migration/batches` y `migration/mappings`; tenant desde `TenantContext` (:85-88)                                                         |
| `migration-uisp-users.controller.ts`                                                        | `migration/uisp-connection` y `migration/uisp-users`                                                                                      |
| `migration-upload-size.interceptor.ts`                                                      | 411 sin `Content-Length`, 413 sobre 201 MiB, antes de multer                                                                              |
| `zip/safe-zip-reader.ts`                                                                    | Inspección y lectura defensiva con JSZip, en memoria                                                                                      |
| `migration-batches.service.ts`                                                              | Alta del lote, cifrado y subida, lista, informe, pendientes, borrado (D16)                                                                |
| `uisp/uisp-parser.ts` · `uisp/uisp-simulation.ts`                                           | Paquete tipado del ZIP · simulación pura (registros, conteos, motivos, pendientes)                                                        |
| `migration-simulation.service.ts`                                                           | Ejecuta la simulación y reemplaza las intermedias bajo `FOR UPDATE`                                                                       |
| `migration-mappings.service.ts`                                                             | Equivalencias por tenant (§7)                                                                                                             |
| `migration-promotion.service.ts`                                                            | Promoción, conciliación y «Actualizar autores» (§8)                                                                                       |
| `migration-revert.service.ts` · `migration-purge.service.ts`                                | Reversión por lote (D7) · retención de 30 días, borrado manual y aplazamiento hasta 90 (D10)                                                                                      |
| `migration-source-connection.service.ts` · `uisp-api/*`                                     | Conector UISP: clave cifrada, huella TLS, cliente con defensa SSRF, `users/admins`, procesos, métodos de pago                             |
| `migration-uisp-users.service.ts` · `migration-uisp-users-resolution.service.ts`            | Revisión del personal: traer, listar, crear, enlazar, descartar e invitar                                                                 |
| `migration-import.processor.ts`                                                             | Único consumidor de la cola, en `apps/api` por [ADR-105](../adrs/ADR-105-Jobs-de-Dominio-Procesados-en-la-API.md); `concurrency: 1` (:48) |
| `migration-crypto.ts`                                                                       | ZIP IWE1, intermedias AES-256-GCM con la clave PII, HMAC de documento y correo                                                            |
| `privacy/migration-titular-erasure.participant.ts`                                          | Supresión del titular (Ley 1581)                                                                                                          |
| `ports/*` + `apps/api/src/modules/{crm,billing,assurance,tasks,users}/migration-adapters/*` | Escrituras y lecturas en los módulos dueños (§8.2)                                                                                        |
| `packages/shared/src/contracts/migration/*`                                                 | Contratos Zod, límites y códigos de error                                                                                                 |
| `apps/portal/src/components/settings/migration/*`                                           | UI (§13)                                                                                                                                  |

## 3. Modelo de datos

Migraciones tenant 194 (tablas), 196 y 199 (`external_id`, `import_batch_id`, promoción), 198 (permiso), 210 (`TITULAR`), 211 (personal), 220 (historial del ticket y comentario del cliente, ola B).

```mermaid
erDiagram
  migration_batches ||--o{ migration_staging_records : "ON DELETE CASCADE"
  migration_source_connections ||--o{ migration_uisp_users : "por tenant"
  migration_mappings }o..o{ migration_batches : "por tenant, no por lote"
  migration_batches {
    uuid id
    text status "5 valores"
    jsonb counts "procesamiento, conteos"
    jsonb promotion
    jsonb reconciliation
    text source_object_key
    timestamptz purge_after "creación + 30 días"
    timestamptz purged_at
  }
  migration_staging_records {
    text entity "6 valores"
    text external_id "uisp:<entidad>:<id>"
    text payload_encrypted "AES-GCM"
    text status "VALIDO, RECHAZADO, PROMOVIDO, REVERTIDO"
    text rejection_reason
  }
  migration_mappings {
    text kind "PLAN, METODO_PAGO, CICLO, ETIQUETA, TITULAR, USUARIO"
    text action "EQUIVALE, DESCARTAR, NOTA"
    text external_value
    text target_ref
  }
  migration_uisp_users {
    int uisp_user_id
    text source "API, SIN_DATOS"
    text status "PENDIENTE, ENLAZADO, CREADO, DESCARTADO"
    text display_name_encrypted
    text email_encrypted
    uuid target_user_id
  }
```

Invariantes por CHECK: `rejection_reason` si y solo si `RECHAZADO`; `REVERTIDO` si y solo si `reverted_at`; una fila de personal resuelta no guarda PII; `target_user_id` si y solo si `ENLAZADO` o `CREADO`; `DESCARTAR` y `NOTA` solo en `ETIQUETA`. En destino, cada fila promovida lleva `external_id` (índice único parcial por tenant) e `import_batch_id`.

**Ola B (2026-11-28, migración 220):**

- `ticket_timeline_events.import_batch_id` marca los eventos importados y tiene un índice parcial.
- `ticket_comments.author_kind` (`STAFF` o `CUSTOMER`) convive con `author_user_id` nullable. El CHECK exige `author_user_id IS NULL` si y solo si el autor es `CUSTOMER`.
- El `down()` se niega si quedan comentarios `CUSTOMER`.

## 4. Ciclo del lote

`status` dice dónde está el lote; `counts.procesamiento` dice si la simulación terminó. El lote nace `SIMULADO` antes de simularse (`migration-batches.service.ts:216`).

```mermaid
stateDiagram-v2
  [*] --> SIMULADO : subir ZIP (procesamiento PENDIENTE)
  SIMULADO --> SIMULADO : job simulate-batch → COMPLETADO o FALLIDO
  SIMULADO --> CARGADO : Promover (solo COMPLETADO)
  CARGADO --> CARGADO : reintento si la promoción falló
  CARGADO --> PROMOVIDO : job promote-batch
  PROMOVIDO --> CONCILIADO : conciliación sin diferencias
  CONCILIADO --> PROMOVIDO : conciliación con diferencias
  CARGADO --> REVERTIDO : Revertir (sin promoción en curso)
  PROMOVIDO --> REVERTIDO : Revertir
  CONCILIADO --> REVERTIDO : Revertir
  SIMULADO --> [*] : Eliminar (COMPLETADO o FALLIDO)
  REVERTIDO --> [*] : Eliminar
```

La purga es una marca aparte (`purged_at`), no un estado: un lote purgado ya no se promueve, concilia ni actualiza autores. Purgar, borrar a mano y aplazar se excluyen por lote con `FOR UPDATE` (spec 2026-11-10 §3.4).

## 5. Subida y lectura del ZIP

Los topes de tamaño, número de archivos y entradas, descompresión y razón de compresión viven en `MIGRATION_IMPORT_LIMITS` (`packages/shared/src/contracts/migration/migration-import.contract.ts:52-72`) y `migration.constants.ts`; las reglas de ruta (sin traversal, NUL ni enlaces simbólicos, también sobre el nombre original) en `zip/safe-zip-reader.ts:47-86`. La aceptación exige extensión `.zip`, firma PK y un tipo MIME de la lista (`migration-batches.service.ts:58-64`).

El ZIP se cifra (IWE1) y se sube bajo `<schema>/migration/<id>/`; el alta del lote, la auditoría y el encolado van en una transacción, y si falla se borran los objetos subidos.

**Se lee:** `client.json`, `services.json`, `invoices.json` (+ PDF por id o número), `payments.json`, `tickets.json` (+ adjuntos de `tickets/<id>/`), `documents/*`, y `jobs.json` solo para contar `tareasSinFuente`. **No se lee:** `quotes`, `refunds`, `payment_plans`.

## 6. Simulación

Entidades: `SUSCRIPTOR`, `CONTRATO`, `DOCUMENTO_COBRO`, `PAGO`, `TICKET`, `SOPORTE_DOCUMENTAL`, con `external_id = uisp:<prefijo>:<id>` (D3). La simulación es una función pura (`uisp/uisp-simulation.ts`) que produce las intermedias, los conteos, los rechazos por motivo y los **pendientes de equivalencia**. Anticipa los rechazos de la promoción (titular anonimizado, conflicto por HMAC del documento, datos obligatorios por `uisp-titular-required.ts`, equivalencia faltante). Con conexión D15, nombra los métodos de pago desde `GET /crm/api/v1.0/payment-methods` (D17).

**Ola A mínima** ([spec de facturación fiel](../specs/2026-11-28-transversal-importacion-uisp-facturacion-fiel.md) §13, D-A5): la simulación observa, sin rechazar, `FACTURA_CON_IMPUESTO`, `FACTURA_CON_DESCUENTO`, `COBERTURA_NOTA_CREDITO`, `REEMBOLSO_SIN_IMPORTAR` (registros de `refunds.json`, que solo se cuentan, más coberturas con `refundId`) y `FACTURA_PROFORMA`. Las proformas se omiten: no quedan como intermedias, no suman a `leidos` y no entran en la conciliación.

## 7. Equivalencias

| Kind                           | Origen                  | Destino                                                                | Quién la crea                                                                                               |
| ------------------------------ | ----------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `PLAN`, `CICLO`, `METODO_PAGO` | id de UISP              | catálogo de iWana                                                      | Editor de pendientes                                                                                        |
| `ETIQUETA`                     | etiqueta manual de UISP | etiqueta de iWana, `DESCARTAR` o `NOTA`                                | Editor de pendientes                                                                                        |
| `TITULAR`                      | cliente de UISP         | suscriptor existente (D11), validado por HMAC al guardar y al promover | «Complementar este titular»                                                                                 |
| `USUARIO`                      | número de personal      | usuario de iWana                                                       | Solo la revisión de personal (§10); el endpoint genérico lo rechaza (`migration-mappings.service.ts:64-71`) |

Un valor sin equivalencia rechaza el registro con motivo (D4); las equivalencias son por tenant y sobreviven al lote.

## 8. Promoción

### 8.1 Secuencia

```mermaid
sequenceDiagram
  actor A as ADMIN
  participant API as Controlador
  participant PS as PromotionService
  participant Q as Cola
  participant W as Processor
  participant M as Puertos de módulos
  A->>API: POST /migration/batches/:id/promote
  API->>PS: requestPromotion (FOR UPDATE)
  PS->>PS: CARGADO + auditoría
  PS->>Q: promote-batch {tenantId, batchId, actorId}
  API-->>A: 202 CARGADO
  Q->>W: job
  W->>PS: promote (TenantContext.run, FOR SHARE)
  PS->>PS: re-simula con equivalencias actuales
  loop por titular, en su transacción
    PS->>M: suscriptor nuevo o complemento D11
    PS->>M: contratos, documentos + PDF, pagos, aplicaciones
    PS->>M: tickets + adjuntos, soportes
  end
  PS->>PS: PROMOVIDO + informe + auditoría
  PS->>PS: conciliación → CONCILIADO o queda PROMOVIDO
```

Cada titular abre su transacción y un `SAVEPOINT`; cada registro, otro. Un rechazo deshace solo ese registro, y los dependientes de un titular rechazado quedan `DEPENDE_DE_TITULAR_RECHAZADO`. La idempotencia viene de buscar el `external_id` antes de crear (`migration-promotion.service.ts:896`). Titular nuevo: entra `PROSPECT`. Complemento D11: solo completa campos vacíos y sus contratos entran `TERMINATED`.

### 8.2 Puertos

| Puerto                                                         | Módulo dueño | Escribe                                                                                                       |
| -------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------- |
| `MigrationCrmImportPort`                                       | CRM          | `subscribers`, `contracts`, `crm_lifecycle_changes`, `subscriber_documents`; party por `IPartyWritePort`      |
| `MigrationBillingImportPort`                                   | Facturación  | `billing_documents` `IMPORTADO`, líneas, pagos, aplicaciones                                                  |
| `MigrationSupportImportPort`                                   | Soporte      | `support_tickets`, comentarios (con `author_kind`), adjuntos y eventos importados de `ticket_timeline_events` |
| `MigrationWorkOrderReferencesPort`                             | Tareas       | Nada: cuenta OT para bloquear la reversión                                                                    |
| `MigrationTitularLookupPort`                                   | CRM          | Nada: lee titulares y marcas de privacidad                                                                    |
| `MigrationUserDirectoryPort` · `MigrationUserProvisioningPort` | Usuarios     | Busca por HMAC de correo · crea importados, invita                                                            |
| `SubscriberTagAssignmentPort`                                  | CRM          | Etiquetas con `import_batch_id`                                                                               |

### 8.3 Atribución

Tickets, comentarios y pagos van a nombre del usuario de la equivalencia `USUARIO`; sin ella, a nombre de quien importa (`uisp/uisp-user-attribution.ts`). «Actualizar autores» (`POST /migration/batches/:id/refresh-authors`) re-atribuye solo lo que sigue a nombre del importador, en lotes promovidos y no purgados.

**Historial del ticket (ola B, [spec](../specs/2026-11-28-transversal-importacion-uisp-historial-ticket.md)):**

- `ticketHistoryEntries` (`uisp/uisp-promotion-mapping.ts`) lee de `activity[]`, ordenado por `createdAt`, los objetos `statusChange.status` y `assignment.assignedUserId`.
- Con ellos arma eventos `STATUS_CHANGED`/`CLOSED` (`{ from, to }`; `from` es `null` en el primer cambio) y `ASSIGNED`/`REASSIGNED`.
- El actor y los asignados se resuelven por `USUARIO`. Sin equivalencia quedan en `null`, y el portal los muestra como «Sistema» o «Responsable actualizado».
- Una entrada sin fecha o sin el campo interno se omite.
- La forma interna de esos objetos no está confirmada contra un ZIP real: en las muestras de la ola 0 venían en `null`.
- El adaptador escribe los eventos por SQL con `import_batch_id`, sin `TimelineService` ni notificaciones.
- «Actualizar autores» borra y reinserta los eventos importados de cada ticket del lote. También completa los lotes promovidos antes de la ola B.
- El conteo de eventos va solo a la auditoría; `MigrationAuthorsRefreshResult` no cambia.

**Comentario del cliente (D-B1):**

- Una entrada con comentario y sin `userId` se guarda como `author_kind = 'CUSTOMER'`, sin usuario. El portal la muestra como «Cliente».
- «Actualizar autores» convierte los comentarios ya importados a nombre del importador.

## 9. Conciliación, reversión y borrado

- **Conciliación (D6):** compara por titular saldo, facturado y pagado con UISP; con diferencias el lote queda `PROMOVIDO` con informe. Una cobertura con `creditNoteId` o `refundId` nunca genera aplicación de pago (`paymentCovers`, CA-A4).
- **Reversión (D7):** una transacción. Bloquean, sumados por motivo, los contratos, soportes, etiquetas, documentos, pagos, aplicaciones, tickets, actividad y OT creados después (los eventos con `import_batch_id` no cuentan como actividad posterior); con bloqueos responde 409 `MIGRATION_REVERT_BLOCKED` y no toca nada. Borra en orden inverso de dependencias, empezando por los eventos importados de la línea de tiempo, y retira los objetos después del commit.
- **Borrado (D16):** `DELETE /migration/batches/:id` solo en `SIMULADO` terminado o `REVERTIDO`; borra primero los ZIP y luego la fila (las intermedias caen en cascada).

## 10. Conector UISP y personal (D15)

```mermaid
sequenceDiagram
  actor A as ADMIN
  participant API as UispUsers
  participant W as Processor
  participant U as API de UISP
  participant DIR as Usuarios (puerto)
  A->>API: POST /migration/uisp-users/fetch
  API-->>A: 202 EN_CURSO (job con ids)
  W->>U: GET users/admins
  W->>U: GET tickets, payments, scheduling/jobs (por páginas)
  W->>DIR: ids por HMAC de correo
  W->>W: filas API/PENDIENTE y SIN_DATOS (solo números)
  A->>API: GET /migration/uisp-users (revisión)
  A->>API: POST /resolve CREAR | ENLAZAR | DESCARTAR (todo o nada)
  API->>DIR: crear importado (sin acceso) o validar enlace
  API->>API: equivalencia USUARIO + purga de nombre y correo
  A->>API: POST /invite (token de 7 días, correo tras COMMIT)
```

- **Fila de revisión:** `PENDIENTE` → `ENLAZADO` | `CREADO` | `DESCARTADO`, definitivo. Una `SIN_DATOS` pasa a `API` si el número reaparece. Las `PENDIENTE` se borran a los 30 días o al retirar la conexión.
- **Creación:** activo en UISP → `PENDING_VERIFICATION`; inactivo o sin datos → `INACTIVE` y fuera de Programación. Sin correo propio o con uno tomado → `uisp-<n>@importado.invalid`. Nadie entra sin invitación. Si un administrador restablece la contraseña de un importado, entregarla equivale a activarlo, y la recuperación por enlace exige correo verificado ([ADR-117](../adrs/ADR-117-Ingreso-con-Contrasena-Temporal-en-el-Portal.md) D3 y D6).
- **Conector:** HTTPS, solo `GET`, 15 s por intento, 2 reintentos, respuesta ≤ 5 MiB, sin redirecciones, TLS ≥ 1.2, huella SHA-256 opcional comparada antes de enviar la clave, defensa SSRF con validación de DNS dentro del connect. Excepción de hosts privados prohibida en producción (`apps/api/src/app.config.ts:469`).

## 11. Cola `migration-import`

| Job                            | Qué hace                                                          | Idempotencia                                                     |
| ------------------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| `simulate-batch`               | Simula un lote                                                    | jobId fijo por lote; reemplaza las intermedias bajo `FOR UPDATE` |
| `promote-batch`                | Promueve un lote                                                  | `external_id` (jobId aleatorio)                                  |
| `fetch-uisp-users`             | Lee el personal de UISP                                           | jobId con marca de tiempo                                        |
| `purge-sweep` · `purge-tenant` | Retención diaria (03:30 Bogotá) · por tenant, 50 lotes por vuelta | jobId fijo · por tenant y fecha                                  |

Reintentos y payloads en `migration.constants.ts` y en los esquemas del processor. Payloads `.strict()` en Zod; uno inválido o un error permanente termina en `UnrecoverableError`. `removeOnFail` 14 días.

## 12. API

Todos los endpoints: JWT + `@Roles(ADMIN)` + `migration.import.manage` (permiso sembrado por la 198 solo al perfil de administración); auditoría escrita por el servicio (`@SkipAudit`).

| Método                      | Ruta                                                         | Límite                            |
| --------------------------- | ------------------------------------------------------------ | --------------------------------- |
| POST · GET                  | `/migration/batches`                                         | 10/min · global                   |
| GET                         | `/migration/batches/:id` · `/:id/pending-mappings`           | global                            |
| POST                        | `/:id/promote` · `/:id/refresh-authors`                      | 10/min                            |
| POST · DELETE               | `/:id/reconcile` · `/:id/revert` · `DELETE /:id`             | global                            |
| GET · POST · PATCH · DELETE | `/migration/mappings`                                        | global                            |
| GET · PUT · DELETE          | `/migration/uisp-connection`                                 | global · 10/min · global          |
| POST                        | `/migration/uisp-connection/test`                            | 10/min                            |
| POST · GET · POST · POST    | `/migration/uisp-users/fetch` · `/` · `/resolve` · `/invite` | 10/min · global · 10/min · 10/min |

## 13. Portal

Ruta `/dashboard/settings/imports` (detalle en `/[id]`); acceso por `useMigrationAccess` (ADMIN + permiso).

| Sección           | Acciones                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Nuevo lote        | Subir y simular                                                                                                                             |
| Lotes             | Ver informe · Eliminar (simulados o revertidos); sondeo cada 4 s                                                                            |
| Conexión con UISP | Probar y guardar · Probar · Reemplazar clave · Retirar                                                                                      |
| Usuarios de UISP  | Traer (sondeo, 30 intentos) · Crear con rol · Enlazar · Enlazar con… · Descartar · Invitar (≤ 100 por acción)                               |
| Detalle del lote  | Promover · Conciliar · Actualizar autores · Revertir (con bloqueos) · informe por entidad · equivalencias pendientes · Complementar titular |

```mermaid
flowchart LR
  A[Conexión UISP] --> B[Traer y resolver personal] --> C[Subir ZIP]
  C --> D[Simulación] --> E{¿Pendientes?}
  E -->|sí| F[Equivalencias / Complementar titular] --> D
  E -->|no| G[Promover] --> H[Conciliar] --> I[Actualizar autores]
  G --> R[Revertir] --> X[Eliminar]
  D -->|fallida o descartada| X
```

## 14. Seguridad y privacidad

| Dato                                         | Tratamiento                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| ZIP                                          | IWE1 en storage; prefijo del schema revalidado antes de leer o borrar                                  |
| Intermedias                                  | AES-256-GCM con clave PII; inventario K2 (`apps/api/src/cli/reencrypt-aes.pii.ts`); purga a 30 días    |
| Clave de UISP · nombre y correo del personal | Cifrados; en K2; nunca en respuestas, logs ni auditoría; nombre y correo se purgan al resolver (CHECK) |
| Documento y correo                           | Solo HMAC para coincidir                                                                               |
| Auditoría, logs, colas                       | Solo ids, números de UISP, códigos y conteos                                                           |
| Supresión del titular                        | Borra sus intermedias y las de sus dependientes en los lotes sin purgar donde aparezca, y adelanta la purga de esos lotes           |

Revisión de AI-SEC-ENG hecha para este HLD el 2026-11-28 (STRIDE, estática, sin informe aparte): sin hallazgos críticos ni altos; los suyos son M-1, M-2 y B-1 a B-3 de §16. La cabecera de ADR-110 sigue con «Revisión pendiente: AI-SEC-ENG».

## 15. Pruebas

| Capa                                  | Dónde                                                                                                                             |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Unitarias API                         | `apps/api/src/modules/migration/**/*.spec.ts` y `apps/api/src/modules/*/migration-adapters/*.spec.ts`                             |
| Integración Postgres (`DB_NAME=test`) | `migration-simulation`, `migration-promotion` y `migration-uisp-users` `.postgres.integration.spec.ts`; migraciones 194–198 y 211 |
| Portal                                | `apps/portal/src/components/settings/migration/*.spec.tsx`                                                                        |
| E2E                                   | `e2e/tests/portal-importacion-uisp-live.spec.ts` y `portal-importacion-uisp-usuarios-live.spec.ts`, con axe en claro y oscuro     |

La spec de estado v1.1 (H4) registró ambos E2E en rojo en el CI de `main` (run 44908811979); no se verificó su estado después. Sin E2E: eliminar lote, «Enlazar con…», reemplazar o retirar la clave, reintento de promoción.

## 16. Hallazgos

Severidad de quien investigó. Ninguno está corregido en este documento.

| ID   | Sev.          | Área          | Hallazgo                                                                                                                                                                                     | Dónde                                                                                                                  |
| ---- | ------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| A-1  | Alta          | Reversión     | Revertir un lote purgado no deshace el complemento D11 (campos completados, `external_id`, contactos) y deja parties huérfanos: `revert` no mira `purged_at` y las intermedias ya no existen | `migration-revert.service.ts:115-139`, `:81-104`                                                                       |
| M-1  | Media         | Privacidad    | Un titular suprimido puede volver a entrar: la supresión borra el HMAC del documento y el lookup depende de él o del `external_id` (sec-eng M-01)                                            | `privacy/migration-titular-erasure.participant.ts:60-67`; `crm-migration-titular-lookup.adapter.ts:40-49`              |
| M-2  | Media         | Privacidad    | La purga de 30 días no corre en tenants no `ACTIVE` (sec-eng M-02)                                                                                                                           | `migration-import.processor.ts:160-164`                                                                                |
| M-3  | Media         | Privacidad    | Reimportar un titular con datos bloqueados le agrega historial; D11 pide rechazo                                                                                                             | `migration-promotion.service.ts:1121-1124`; `uisp/uisp-simulation.ts:370-374`                                          |
| M-4  | Media         | Ciclo         | Un lote puede quedar atascado sin salida: simulación `PENDIENTE` u `OMITIDO`, o promoción colgada, no se pueden borrar, re-simular ni revertir                                               | `migration-simulation.service.ts:151-174`; `migration-batches.service.ts:427`; `migration-import.processor.ts:120-126` |
| M-5  | Media         | Concurrencia  | El borrado retira los ZIP antes de bloquear la fila, y la purga no excluye lotes `CARGADO` en promoción                                                                                      | `migration-batches.service.ts` (`deleteBatch`); la purga ya bloquea la fila (2026-12-30), pero no excluye `CARGADO`                                             |
| M-6  | Media         | Operación     | Una cola, `concurrency: 1`, para todos los tenants en el proceso HTTP de la API; descomprime hasta 1 GiB por lote ahí                                                                        | `migration-import.processor.ts:48`                                                                                     |
| M-7  | Media         | Equivalencias | `NOTA` no hace nada: se trata igual que `DESCARTAR`                                                                                                                                          | `migration-promotion.service.ts:1288`                                                                                  |
| M-8  | Media         | Portal        | Sin pantalla para ver, corregir o borrar equivalencias guardadas (los métodos del cliente existen y nadie los usa)                                                                           | `apps/portal/src/lib/api-client.ts:7185-7211`                                                                          |
| M-9  | Media         | Portal        | Un ADMIN ve «No tienes acceso» mientras cargan los permisos, y se queda así si quedan degradados                                                                                             | `useMigrationAccess.ts:10-13`                                                                                          |
| M-10 | Media         | Portal        | Un fallo del sondeo no se muestra si ya hay datos: la pantalla queda con datos viejos                                                                                                        | `MigrationBatchDetailClient.tsx:376-378`; `MigrationUispUsersSection.tsx:110-112`                                      |
| M-11 | Media         | Personal      | Correo enmascarado inalcanzable (solo ADMIN entra) y tres documentos dicen cosas distintas                                                                                                   | `migration-uisp-users.controller.ts:155`; `migration-uisp-users.service.ts:349-361`                                    |
| M-12 | Media         | Rendimiento   | La lista de personal descifra todas las intermedias TICKET y PAGO vigentes en cada `GET` y dentro de `resolve` con filas bloqueadas; sin paginación                                          | `migration-uisp-users.service.ts:348`; `migration-uisp-users-resolution.service.ts:408`                                |
| B-1  | Baja          | Seguridad     | DoS por directorio central: JSZip materializa todas las entradas antes del tope                                                                                                              | `zip/safe-zip-reader.ts:88-107`                                                                                        |
| B-2  | Baja          | Seguridad     | Faltan NAT64, 6to4 e IPv4 compatible en la lista SSRF; cualquier puerto vale                                                                                                                 | `uisp-api/uisp-api.client.ts:134-153`                                                                                  |
| B-3  | Baja          | Seguridad     | `GET /migration/uisp-users` sin `Cache-Control: no-store`                                                                                                                                    | `migration-uisp-users.controller.ts:185-189`                                                                           |
| B-4  | Baja          | Personal      | CREAR sobre una fila con coincidencia crea una segunda cuenta `.invalid`                                                                                                                     | `migration-uisp-users-resolution.service.ts:200-213`                                                                   |
| B-5  | Baja          | Personal      | El job se encola dentro de la transacción y sin deduplicación de lecturas concurrentes                                                                                                       | `migration-uisp-users.service.ts:142`; `migration.constants.ts:38`                                                     |
| B-6  | Baja          | Reversión     | Las OT sobre contratos históricos de un complementado no bloquean (solo se cuenta por suscriptor)                                                                                            | `tasks-migration-references.adapter.ts:15-20`                                                                          |
| B-7  | Baja          | Privacidad    | `reconciliation` guarda para siempre ids y montos del titular; el manifiesto describe mal la equivalencia `TITULAR`                                                                          | `apps/api/src/cli/text-erasure-manifest.ts:4047-4067`                                                                  |
| B-8  | Baja          | Ciclo         | El tope de 1 GiB marca el lote `FALLIDO` sin código ni causa guardada                                                                                                                        | `migration-simulation.service.ts:137-139`                                                                              |
| B-9  | Baja          | Portal        | Lista de lotes sin paginación (50); «Promovidos» ignora `existentes`; el contrato acepta `USUARIO` que el servicio rechaza                                                                   | `MigrationImportsClient.tsx:127`; `migration-import.contract.ts:486-494`                                               |
| B-10 | Baja          | Robustez      | Internos de JSZip (`_data`, `unsafeOriginalName`); objetos huérfanos si el proceso cae entre subir e insertar; un lote con clave ajena nunca se purga                                        | `zip/safe-zip-reader.ts:64-76`; `migration-batches.service.ts:202-212`; `migration-purge.service.ts:58-61`             |
| X-1  | Sin verificar | Privacidad    | PDF y soportes IWE1 no entran en el re-cifrado K2: tras dos rotaciones de clave dejarían de leerse                                                                                           | —                                                                                                                      |

## 17. Nombres del personal

`firstName` y `lastName` de UISP viajan separados hasta crear el usuario (JSON cifrado en `display_name_encrypted`, compatible con el texto plano anterior), y «Traer usuarios» corrige a los importados que conservan el nombre mal partido (`repairImportedUserNames`, guardado por el nombre viejo; auditoría `motivo: NOMBRE_SEPARADO` sin nombres). El resumen de la lectura suma `nombresCorregidos` a `procesos`. Las filas «sin datos» siguen recibiendo un solo texto y lo parten por el primer espacio.

## 18. Discrepancias documentales

- ADR-110 D15 dice «huella TLS fijada»; el código y la spec de usuarios la hacen opcional.
- La cabecera de ADR-110 ubica el módulo en «plataforma (worker)»; el processor vive en `apps/api`, como fija ADR-105.
- La spec de usuarios §3 ubica el cliente HTTP en el worker; vive en `apps/api`.
- La spec base §3.2 escribe `uisp:<id>`; el código y D3 usan `uisp:<entidad>:<id>`. §3.3 dice «simulación sin escrituras»; escribe las intermedias, como pide D2.
- La spec base dice que las etiquetas derivadas «se descartan»; el código exige un `DESCARTAR` manual.
- La spec de complemento pide `linkedExternalId: boolean`, contactos con `import_batch_id` y barrio; el código guarda el texto, retira contactos por id y no completa barrio.
- La spec de estado v1.1 cita `crm-migration-import.adapter.ts:195`; está en la 226.


## 19. Ola C — titular completo (as-built, 2026-11-28)

Spec: [ola C](../specs/2026-11-28-transversal-importacion-uisp-titular-completo.md) v1.0 (D-C1 a D-C3 aprobadas por el usuario el 2026-11-28). Plan: [`docs/plans/2026-11-28-transversal-importacion-uisp-titular-completo.md`](../plans/2026-11-28-transversal-importacion-uisp-titular-completo.md).

- **Nota importada (D-C1):** `importedClientNote` (`uisp/uisp-promotion-mapping.ts`) arma una nota interna con la línea «Importada de UISP», `client.json` → `note` y cada atributo que no sea documento ni estrato como «Nombre: valor», ordenados por nombre. Excluye los atributos que la importación usa como documento o estrato (`DOCUMENT_KEY`, `STRATUM_KEY`, compartidos con la simulación) y otras etiquetas de documento (`NOTE_EXTRA_DOCUMENT_LABEL`). El tope es de 2000 caracteres: si se supera, se corta y la simulación cuenta `NOTA_UISP_RECORTADA` (solo para titulares que se crean o complementan). `external_id` = `uisp:client_note:<id>`, con el id validado por `SAFE_ID`.
- **Escritura:** el puerto `MigrationCrmImportPort` recibe `importedNote` en `createSubscriber` y en `fillEmptyFields`. El adaptador de CRM la inserta en `subscriber_note` cifrada con AES-256-GCM, con `created_by` = quien promueve, `external_id` e `import_batch_id`, en la misma transacción y después del suscriptor. En el complemento usa `ON CONFLICT (external_id) … DO NOTHING` y nunca edita una nota existente.
- **Avisos de facturación (D-C2):** `isBilling` de UISP se convierte en `party_contact.metadata = {"avisosFacturacion": true}` en las filas que el lote crea (principal incluido), por el puerto de Parties (`ensurePartyWithRole`, `addContactsIfAbsent`). No se guarda el nombre de ningún contacto distinto del alterno.
- **Migración tenant 221 (D-C3):** `subscriber_note` gana `external_id text` (índice único parcial) e `import_batch_id uuid` (índice parcial). `subscriber_note_guard()` añade, después del rechazo de titular anonimizado, la excepción `iwana.migration_revert = 'on'`, que solo permite `DELETE` de filas con `import_batch_id`; cualquier otra operación bajo ese GUC falla con `SUBSCRIBER_NOTE_REVERT_ONLY`. Las excepciones `titular_erasure` y `pii_reencrypt` no cambian. El `down()` restaura la función de la 181 y se bloquea si hay notas importadas.
- **Reversión:** `revertBatch` borra las notas del lote antes de `subscribers`, y `revertComplement` borra la nota que el lote importó en cada titular complementado. Ambos activan el GUC solo alrededor de su `DELETE`. `revertBlockers` excluye del bloqueo `SOPORTE_POSTERIOR` las notas del propio lote; una nota escrita en iWana o importada por otro lote sigue bloqueando.
- **Supresión y K2:** el cuerpo ya estaba `CUBIERTA` por `CrmTitularErasureParticipant` y en K2. `subscriber_note.external_id` entra al manifiesto como `EXCLUIDA` (825 entradas); `import_batch_id` es uuid y no se clasifica.
- **Pruebas:** integración 221 (9 casos de la guarda), promoción contra Postgres (CA-C1 a CA-C6, supresión incluida), unitarias del mapeo, la simulación, el adaptador y la promoción.
- **Pendiente:** S-C1, decidir si `types[].name` del contacto entra en `metadata`. Los hallazgos de la revisión de seguridad que siguen abiertos (M-1, B-1, B-3) están en la spec §14.

---

Se omitió: ADR-111 (propuesto), multi-fuente, y la portabilidad D12, que no están construidos. No se verificó: ninguna corrida de pruebas ni de CI; los conteos son por lectura del código. Riesgo: A-1, M-1 y M-2 tocan datos personales y deberían decidirse antes de G7.

## 20. Ola D — tareas de Programación y actividad del ticket por API (as-built, 2026-11-28)

Fuentes: [spec ola D v1.0](../specs/2026-11-28-transversal-importacion-uisp-tareas-ordenes-trabajo.md), [ADR-110 v1.5 D18](../adrs/ADR-110-Importacion-por-Lotes-desde-UISP-y-Portabilidad.md), [plan](../plans/2026-11-28-transversal-importacion-uisp-ola-d-tareas-api.md), forma real de la fuente en el [anexo §9](../specs/2026-11-28-transversal-importacion-uisp-ola-0-verificacion-fuente.md).

- **Lectura (simulación, solo con conexión D15):** `uisp-api/uisp-client-reads.ts` lee por id, solo `GET`, `scheduling/jobs/{id}` (ids de `tickets[].assignedJobIds` que no traiga `jobs.json`) y `ticketing/tickets/{id}`; ids validados `^[0-9]{1,18}$`; topes 500 tareas, 500 tickets, 1000 entradas de actividad por ticket, 10 min por lote y corte tras 5 fallos de red seguidos; lo que no se lee se cuenta «sin fuente» con `LECTURA_API_TRUNCADA`. Se copian solo id, estado, fechas, técnico y cliente; la actividad, sin comentarios. Cliente, SSRF, TLS fijado y 5 MiB: los de §10.
- **Intermedias:** entidad `TAREA` (`uisp:job:<id>`, cifrada); cerrada = `status 2`, `closedAt = date + duration`; abierta → rechazada con motivo y cifra «abiertas en UISP»; tarea de otro cliente → `DATOS_INVALIDOS`; sin `clientId` → aceptada por el ticket, observación `TAREAS_SIN_CLIENTE_EN_UISP`. La actividad va en `derived.apiActivity` del `TICKET`. La re-simulación previa a promover conserva `TAREA`, `apiActivity` y los nombres de D17 sin llamar a UISP (antes D17 se perdía).
- **Promoción:** puerto `MigrationWorkOrderImportPort` en **WFM** (dueño de `work_orders`; el encargo decía `tasks`, que es dueño de `execution_orders`). Orden `SUPPORT`/`DONE`, `source_context = MIGRATION`, resumen fijo, sin notas, sin `work_order_tasks`, agenda, orden de ejecución, inventario ni outbox; técnico por equivalencia `USUARIO` o quien promueve. Soporte enlaza (`ticket_work_order_links.import_batch_id`) y registra `WORK_ORDER_LINKED` importado con fecha y autor de `assignment_job`. La actividad `status_change`/`assignment` alimenta la línea de tiempo de la ola B; una `assignment` distinta de `add` no emite evento y limpia el asignado previo.
- **Datos:** migración tenant 222 (`work_orders.external_id`/`import_batch_id` con índice único parcial, `MIGRATION` en el enum, `ticket_work_order_links.import_batch_id`, `TAREA` en el CHECK); `down()` se niega si hay filas importadas. Manifiesto de supresión: `work_orders.external_id` `EXCLUIDA` (827 entradas).
- **Reversión:** soporte (enlaces y eventos) → órdenes → facturación → CRM. Bloquean las referencias posteriores a órdenes del lote en agenda, tareas de OT, visitas, Soporte y Tareas. No cubiertas: `expediente_records.work_order_id` y `customer_activations.work_order_id` (CRM, OT de instalación).
- **Entrada de usuarios:** los DTO de visita, agenda y despacho rechazan `MIGRATION`; el portal no lo ofrece.
- **Verificación:** integración contra Postgres 18 desechable, CA-D1 a CA-D8 en `migration-uisp-jobs.postgres.integration.spec.ts` (9), 222 up/down/up, paridad de enum, manifiesto; sonda real V6/V7 del ISP el 2026-11-28 (solo formas).
- **Sin verificar contra el UISP real:** lote completo con conexión (solo se sondeó la forma); valores de estado de tarea distintos de 2; `assignment` distinta de `add`; entradas sin usuario; comportamiento con tiempos reales cerca del tope de 10 min.
- **Fuera de la ola (usuario: «Fuera de la ola»):** A-1 y M-4 de §16. Sigue M-6 (cola única): el tope de tiempo lo acota, no lo resuelve.
