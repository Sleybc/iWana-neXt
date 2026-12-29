# INFORME — `privacy` · H-EXP Fase 1 · Anonimizar al vencer la retención · Cierre

**Versión:** 1.0
**Fecha:** 2026-11-09 · **Actualizado:** 2026-12-29 (§8 y §9)
**Autor:** AI-DOCS (B5)
**Estado:** Construcción de la Fase 1 cerrada: G6 y G6.5 GO. **G7 sigue bloqueado** (§5): el job aún no está habilitado ni demostrado en operación
**Spec:** [2026-11-07-privacy-h-exp-retencion-spec.md](../specs/2026-11-07-privacy-h-exp-retencion-spec.md) v1.1 · **Plan:** [orquestación](../plans/2026-11-07-privacy-h-exp-fase-1-orquestacion.md) v1.0 · **ADRs:** [ADR-104](../adrs/ADR-104-Enmienda-ADR-094-D7-Retencion-PQR-y-Veracidad.md), [ADR-105](../adrs/ADR-105-Jobs-de-Dominio-Procesados-en-la-API.md) · **HLD:** [Privacy v1.6](../hlds/HLD-PRIVACY-HABEAS-DATA-v1.6.md)

## 1. Resultado

Un titular con `DATOS_BLOQUEADOS` cuyo deber de conservación vence se anonimiza sin radicar otra solicitud y sin reescribir la resolución `NO_PROCEDENTE` histórica. Los prospectos descartados sin contrato vencen a los 24 meses con reloj propio (`PQR_SOPORTES`, 3 años desde la respuesta, ADR-104). Las solicitudes terminales se minimizan a metadatos a los 5 años, con `closed_at` explícito y backfill determinista para `TRASLADADA`/`DESISTIDA`. Cada objetivo deja su fila en el ledger `privacy_retention_expiry_runs` (migración tenant 179), que es la garantía de idempotencia. El barrido lo ejecuta un job diario procesado en la propia API (ADR-105, opción B) y el mismo motor expone el CLI `privacy:expire-retention` con dry-run por defecto. CA-EXP-01 a 09 y 12 a 16 demostrados; CA-EXP-10 y 11 quedan para la Fase 2.

## 2. Olas, commits y gates

| Ola | Contenido | Gate |
| --- | --- | --- |
| B1+B2 | Motor y relojes (`privacy/retention/`, `ConservationDutyService` extraído de `requests.service.ts`), puertos CRM/Billing/Assurance, migración 179, minimización de solicitudes (D-EXP-3), `@Processor`, payload Zod, CLI | G2 ✅ 2026-11-08 (shared 32/491 · db 78/426 · api 488/6427; integración db 55/172, api 77 suites / 531 tests) |
| B2-R | R1–R4 en la 179 sin publicar (decisión del CTO): `reason` y `requester_evidence_media_id` solo hacia `NULL` bajo minimización, `minimized_at` monótono en estado terminal | G2 ✅ (db 55/176; api 77/531) |
| B3 | Suite `retention-expiry-b3` (CA-EXP-01 a 09 y 12 a 16) | G3 ⛔ → ✅ tras B2-R2 (api 79 suites / 568 tests, 0 rojas; B3 16/16) |
| B2-R2 | Alcance explícito del prospecto (`resolveProspectScope` con `FOR UPDATE`, sin ampliar por HMAC) y `reason_code` durable en el ledger | Incluido en G3 ✅ |
| B2-R3 + B2-R4 | B1 (vía puerto CRM), P2a (R4 ampliada), P2b (`BEFORE TRUNCATE` en cuatro tablas), P3 (`request_id` `NULL`); P1 residual cerrado en B2-R4 (caso mixto + métodos abstractos) | G2 ✅ (api 80 suites / 575 tests; suite mixta 7/7) |
| B4-R2 | M-1 (409 solo cuando nada más justifica conservar), M-2 (reloj completo `PQR_SOPORTES` al prospecto), B-1, B-3, B-5 | G6 ✅ 2026-11-08 |
| CI-PIIKEY | 4 specs con clave sintética propia (8 líneas cada una) | G2 ✅ (27/27 con `PII_HASH_KEY` ausente) |
| B5-P3 | Sin guardas `?.bind` muertas; `selectProspectos` no conciliado → `ATTENTION_REQUIRED` | G2 ✅ 2026-11-09 (6 suites 37/37; integración 83 suites / 570 pasadas) |

| Commit | CI | G6.5 |
| --- | --- | --- |
| `81c9be55` | 42536520408 🔴 (job «Integration tests — API»: 4 suites, 14 pruebas H-EXP, «PII_HASH_KEY es requerida») y 42544794538 🔴 | ⛔ 2026-11-08 |
| `b48b2ba7` | 42548805100 ✅ (los 5 jobs en `success`) + E2E Web Admin Smoke 42548805121 ✅ | ✅ 2026-11-08 |

G0: spec §10 puntos 1 a 4 y ADR-105, CTO 2026-11-07. P2 (R1 de G7) cerrada al lanzar: `requests.service.ts` sin diff; el diff ajeno de H-1 en el manifiesto (región distinta) no bloqueó.

## 3. Cifras

G6 (§1.10 del plan, PostgreSQL nuevo):

| Medida | Valor |
| --- | --- |
| Unitarias sin caché | shared 32/491 · db 78/426 · api 488/6451 · portal 348/3479 |
| Integración `@iwana/db` | 55/178 en 62 s |
| Integración `@iwana/api` | 82 suites / 588 tests, 0 rojas, 3 suites omitidas = lista esperada, en 371 s |
| Typecheck / lint | 8/8; ESLint y Prettier limpios salvo `next-env.d.ts` generados (fuera del commit) |
| `pnpm audit --prod` | Sin críticas |
| Revisiones | `sec-eng` (M-1 y M-2 cerrados, sin Crítico ni Alto) · `boundary-reviewer` (B1 cerrado) · `contract-drift-reviewer` (sin deriva) · `test-change-reviewer` (6/6 ajustes exigidos) |

G6.5 (CI 42548805100 sobre `b48b2ba7`): 5 jobs en `success` (imágenes, citas ADR, Lint + Typecheck + Build + Unit tests, E2E R4.1, E2E portal). Integración de la API: 82 suites pasadas y 3 omitidas (lista esperada); 569 pruebas pasadas, 19 omitidas, 0 fallos.

## 4. Errores encontrados por el camino

Se dejan porque explican varias reglas del proyecto.

- **Prospectos nunca anonimizados (B3, CA-EXP-12 positivo):** `processProspecto` pasaba un objetivo sin `partyId` ni HMAC, `resolve()` del adaptador CRM no derivaba candidatos y `sameSet` lanzaba; todo prospecto vencido terminaba en `PARTICIPANT_ERROR`. Lo cerró B2-R2 con alcance explícito del prospecto en el puerto de supresión, revalidado con `FOR UPDATE`. Origen: el puerto no declaraba el alcance del prospecto y el servicio lo llamaba como si fuera un titular.
- **P1 mixto (B2-R3 → B2-R4):** el reloj contractual y el fiscal marcaban incidencia solo si *ningún* reloj tenía fecha (`terminalWithClock === 0`, `withDate === 0`). Con un contrato terminado con fecha antigua y otro sin fecha, el reloj tomaba la antigua y el titular vencía antes de tiempo. Además `hasUnreconciledFiscalClock` era opcional y se llamaba con `?.`: un puerto sin el método fallaba abierto. B2-R4 lo cierra con `terminalWithClock < terminalCount` / `withDate < total` y métodos abstractos llamados sin `?.`.
- **Regresión M-1 de la ruta API (B4):** `ConservationDutyService` respondía 409 `CONTRACT_UNRECONCILED` aunque un contrato abierto (y luego también un deber fiscal o PQR vigente) justificara conservar. El 409 solo aplica cuando nada más justifica conservar. B4-R2 lo corrige; B-1 añade las pruebas por la ruta HTTP y en el ledger.
- **La clave HMAC tomada del `.env` dejó el CI en rojo (G6.5 ⛔):** las 4 suites nuevas construían `new ConfigService(process.env)` y la clave solo existía porque se cargaba el `.env` local; CI no tiene `.env`. El G6 se verificó con el `.env` presente, así que no reprodujo CI. CI-PIIKEY inyecta clave sintética por spec. Regla nueva: la verificación «como en CI» exige `PII_HASH_KEY` ausente del entorno y del `.env`.
- **Ajenos sin costo:** `execution-orders.close-by-result` en rojo solo en la base local del ejecutor (semilla, no se reproduce); `report-subscriber-phone-readiness` flaky por slug de 8 dígitos; `git stash` usado para probar el rojo contra la regla (registrado, lista vacía); E2E R4.1 de MOD14 en rojo desde `49e8448f`, ajeno a H-EXP, ya verde en `b6b2c759`.

## 5. Lo que sigue bloqueando G7

G7 (Fase 1, diferido hasta la beta según el plan §5) exige, por tenant:

1. Job diario habilitado en la API y primera corrida demostrada (§6 de la spec).
2. Recuperación tras reinicio demostrada. El reencolado por cursor quedó probado el 2026-12-28 (§8); falta probar parada y reanudación.
3. Pendientes vencidos en cero: ningún objetivo en `ATTENTION_REQUIRED`/`FAILED` vencido, ninguna tarea de clasificación vencida, ningún `MEDIA_PENDING` sin confirmar.
4. Controles de exposición y secretos revisados para la operación programada.
5. Cobertura pgAudit verificada para el ledger y la 179 (pendiente, §6).

Las dependencias generales de beta, dictámenes de ADR-094 §7.3 y conciliación del backfill continúan según HLD §11. La Fase 2 (autorizaciones con enmienda de ADR-094 D2 y borrado físico confirmado en Media, CA-EXP-10 y 11) se planifica aparte, antes del primer vencimiento posible de una autorización.

## 6. Deuda preexistente (B-6, fuera de alcance de la Fase 1)

Verificada en el código por B4; no la introduce H-EXP y no bloquea G6:

- `PqrRetentionReadAdapter` devuelve «sin PQR» si faltan tablas o columnas (falla abierto ante esquema incompatible).
- Se ignoran contratos con `deleted_at` al evaluar el reloj contractual.
- `anonymize-titular.ts` solo verifica el deber de PQR antes de ejecutar.
- Las guardas `TRUNCATE` no cubren `party_privacy_marks` ni otras tres tablas del módulo.
- R4 no protege `closed_at`, `retention_closed_at`, `resolved_at` ni `legal_basis` en filas minimizadas.

## 7. Pendientes operativos

- Verificar que `iwana_app` ya no puede hacer `TRUNCATE` tras `5229e023` (rol y guardas en entorno real, no solo en spec de migración).
- Cobertura pgAudit: confirmar que el ledger `privacy_retention_expiry_runs` y las tablas de la 179 quedan registrados según la política operativa aprobada.
- Fuera de alcance por decisión (§1.5 del plan): A22 (`reject(SOLICITANTE_NO_LEGITIMADO)` y `transfer` sin identidad verificada, preexistente en `requests.service.ts`) y OpenAPI `note maxLength:1000` frente a 120 real.
- Los P3 menores de `sec-eng` quedaron **cerrados en B5** (G2 ✅ 2026-11-09, plan §1.12):
  - las guardas `?.bind` inalcanzables desaparecen de `retention-expiry.service.ts`;
  - `selectProspectos` deja una fila `ATTENTION_REQUIRED` con su `reason_code` cuando falla el deber de PQR. La suite `retention-expiry-b5` lo cubre;
  - la integración pasa a 83 suites y 570 pruebas pasadas, con 0 fallos.

  Su G6.5 depende del CI del tren en el que se publique (ADR-107).

## 8. Actualización 2026-12-28 — Una corrida de más de 100 vencidos no terminaba

El job quedaba fallido y avanzaba como mucho unos 500 datos por empresa y día. Las pruebas no lo veían: simulaban `queue.add`, y la de CA-EXP-13 cambiaba la política entre lotes, lo que ocultaba los saltos. Corregido y sin publicar; su G6.5 depende del CI del tren en que salga (ADR-107).

| Defecto | Causa | Arreglo |
| --- | --- | --- |
| El lote siguiente no se encolaba | Su `jobId` llevaba un solo «:» y BullMQ 5.71 lo rechaza | Sufijo `-lote-<ms>` |
| Se saltaba un dato en cada frontera de lote, y las fases siguientes cuando una agotaba justo el cupo | El cursor señala al primero sin procesar, pero la selección lo excluía | El cursor se incluye; en titulares identifica la solicitud, no la persona |
| Un lote con retenidas detenía la corrida; con 100 al frente no avanzaba ningún día | Solo se seguía con `CONTINUE` | El job y el CLI siguen mientras haya `nextCursor`. El CLI conserva la salida 2 |
| Los jobs terminados no caducaban | `removeOnComplete: false`, sin `removeOnFail` ni edad máxima | Familia de mantenimiento: 50 jobs y 7 días. Al arrancar, la API reemplaza el repetible anterior, que si no conservaría sus opciones |

El rastro de cada lote queda ahora en el log, con conteos y motivos y sin datos personales.

**Evidencia** (`retention-expiry-queue.postgres.integration.spec.ts`, PostgreSQL y Redis reales, roja antes y verde después):

| Caso | Antes | Ahora |
| --- | --- | --- |
| 205 vencidas | «Custom Id cannot contain :». Solo con el `jobId` corregido, 203 | 205 en tres lotes, 0 fallidos |
| 100 retenidas al frente y 5 vencidas detrás | 0 de 5 en dos corridas seguidas | 5 de 5 en dos lotes, 0 fallidos |

El CLI compilado, con el segundo caso, hizo dos lotes y salió con 2.

### Cuatro defectos previos, corregidos el mismo día

Aparecieron al probar el arreglo anterior. El CTO aprobó la regla del primero ([ADR-104](../adrs/ADR-104-Enmienda-ADR-094-D7-Retencion-PQR-y-Veracidad.md) E2, enmienda 1.1).

| Defecto | Arreglo |
| --- | --- |
| Una supresión negada se minimizaba a los 5 años aunque su titular siguiera bloqueado. Ese titular no se anonimizaba nunca y el tenant salía «conciliado» | Se conserva hasta anonimizar al titular y se minimiza en la misma corrida. `verifyTenant` cuenta en `titularesBloqueadosSinSolicitud` las marcas que el motor no puede procesar |
| Con dos supresiones negadas, la segunda pisaba la fila `COMPLETE` del ledger | Un solo objetivo por titular, y el ledger no degrada un `COMPLETE` |
| Los expedientes se buscaban solo con el documento de una solicitud | Se usan los de todas las que presentó el propio titular |
| Un plazo ampliado durante el lote podía no respetarse | Las políticas se bloquean una vez, antes de seleccionar |

La revisión encontró tres casos más en el mismo camino. Ahora fallan cerrados con `UNRECONCILED_SCOPE`, sin anonimizar nada:

- La solicitud es de un apoderado, representante o causahabiente: el motor buscaba con **su** documento y anonimizaba **sus** expedientes.
- El titular tiene dos fichas: se anonimizaba un expediente enlazado al contrato abierto de la otra.
- Su suscriptor enlaza un expediente con otro documento o sin él: quedaba sin anonimizar y el tenant salía «conciliado».

**Evidencia:** `retention-expiry-titular.postgres.integration.spec.ts`, 16 pruebas con PostgreSQL real. 15 fallaban antes de su arreglo; la otra es un control. Cómo resolver cada `UNRECONCILED_SCOPE`: runbook v1.1, §A.4.

### Supresión manual presentada por un tercero

`requester_document_hmac` es el documento de quien presenta la solicitud. El portal y `anonymize-titular` lo tomaban como del titular: con un apoderado, representante o causahabiente anonimizaban los expedientes de esa persona, y una PQR suya retenía al titular. Ahora se usa el documento de la ficha del titular. Sin ficha, sin documento o con expedientes que no concuerdan, la solicitud queda bloqueada con `UNRECONCILED_TITULAR`. El detalle muestra «Presentada por» y el diálogo avisa de que se anonimiza al titular.

**Expediente de otra ficha.** El mismo bloqueo aplica cuando la presenta el propio titular: antes se anonimizaba un expediente enlazado al contrato activo de otra ficha, y bastaba que dos personas tuvieran el mismo número en CC y CE. `anonymize-titular` también se detiene, incluso con `--confirm-unmatched`. Cinco pruebas más, rojas antes y verdes después.

**Evidencia:** `privacy-erasure-api` y `anonymize-titular` (`*.postgres.integration.spec.ts`), 8 pruebas rojas antes y verdes después; en el portal, 3.

### Asignar la ficha a una solicitud abierta

Una solicitud radicada sin ficha no se podía resolver si su expediente tenía suscriptor, ni rechazar, y el plazo legal seguía corriendo. `POST /privacy/requests/:id/titular` (`privacy.manage`) asigna la ficha por tipo y número de documento. Solo admite solicitudes abiertas y sin ficha, y no se puede deshacer. Si la presenta el titular, el documento debe ser el de la solicitud; si la presenta un tercero, la pantalla pide el número dos veces, porque un error asignaría a otra persona. Quedan auditados el cambio y los intentos fallidos, sin documento.

Asignar y rechazar a la vez podía dejar activa la marca de un reclamo cerrado: las marcas guardan ahora la hora real, no la de inicio de la transacción.

**Ficha obligatoria.** Una supresión del titular sin ficha asignada quedaba `RESUELTA` sin anonimizar su ficha, y una revocación, sin registrar el retiro. Ahora, si existe una ficha vigente con ese tipo y documento, o la solicitud no los tiene, no se resuelve hasta asignarla (`PRIVACY_REQUEST_TITULAR_REQUIRED`; en la vista previa, `TITULAR_NOT_ASSIGNED`). La revocación de un tercero también la exige. Ocho pruebas rojas antes y verdes después.

**Evidencia:** `request-titular-assignment.postgres.integration.spec.ts`, 26 pruebas por HTTP.

### Gates

| Gate sobre el código final | Resultado (línea base) |
| --- | --- |
| Unitarias, suites/pruebas | api 808/12.572 y 11 omitidas (808/12.551 y 11) · shared 87/1.163 (87/1.162) · portal 605/8.539 y 1 omitida · worker 33/379 (igual), sin cambios desde el primer arreglo |
| Integración de `privacy/retention`, con `PII_HASH_KEY` vacía | 8/56, 0 omitidas (6/37) |
| Integración de lo que usa los mismos puertos (`privacy`, adaptadores de CRM, `parties`, `src/cli` y specs de `billing`, `media`, `wfm` y `crm/subscribers`) | 36/336, 0 fallidas; 1 suite y 5 pruebas (`reencrypt-aes.pii`) omitidas por su propia condición y corridas aparte en un PostgreSQL desechable: 5/5 |
| Cobertura de líneas del motor, con la integración | 89 % |
| Portal, `components/privacy` | 10/130 (10/98) |
| Typecheck y ESLint de api, shared y portal | Sin errores |
| Revisión de `sec-eng` | GO, tras un NO-GO por el caso de las dos fichas. GO también para la supresión manual, para asignar la ficha y para exigirla al resolver |

### Defectos previos que siguen abiertos

Eran ocho: los tres ya corregidos y las decisiones que esperan los demás están en §9.

| Severidad (`sec-eng`) | Defecto | Corrección propuesta |
| --- | --- | --- |
| Media, reproducido | La revocación de un prospecto sin ficha queda `RESUELTA`, pero su consentimiento comercial sigue aceptado en el expediente | Registrar el retiro también allí, por un puerto de CRM. Mientras tanto, a mano |
| Media, reproducido | Si la presenta un tercero y el titular no tiene ficha, no se puede asignar, resolver ni rechazar | Permitir cerrarla sin ficha. El fundamento requiere fuente oficial |
| Media si existe alguna en trámite, reproducido | Solicitudes heredadas del titular sin documento ni ficha: una supresión no se puede asignar, resolver ni rechazar. Con permiso para ver datos sensibles, su detalle responde 500 | Contarlas antes de desplegar (runbook §5.1) y decidir cómo completar su documento |
| Baja, leído en el código | El desistimiento automático no cierra la marca de reclamo en trámite; cerrar un reclamo la apaga aunque el titular tenga otro abierto | Encargo aparte |
| Baja, leído en el código | `processSolicitud` no repite la condición de retención: una marca abierta durante el lote podría costar el documento de una negativa anterior por `DEBER_CONTRACTUAL` | Repetirla tras bloquear la fila |

Además, un expediente del titular sin enlace y con otro documento no se puede detectar: ningún dato lo relaciona con él.

**Omitido:** una regla que rechace «:» en cualquier `jobId` del repo; la prueba contra Redis cubre el caso. `privacy-due-alerts` sigue sin caducidad para sus jobs terminados. **No verificado:** el barrido de las 04:00 contra Redis real, el cruce de lotes de titulares y prospectos en base real (solo unitarias) y el bucle del CLI con prueba automática (se comprobó a mano). El dry-run muestra como elegibles los casos de dos fichas y de expediente con otro documento. Cuántos casos reales hay no se consultó. Los avisos y el diálogo «Asignar titular» no se vieron en un navegador. **Riesgo:** al desplegar, un job en reintento con un cursor anterior puede saltarse titulares en esa corrida; la del día siguiente los recoge.

## 9. Actualización 2026-12-29 — `anonymize-titular` y las solicitudes sin ficha vigente

| Defecto | Arreglo |
| --- | --- |
| `anonymize-titular` anonimizaba a un titular con contrato activo | Usa `ConservationDutyService`, el mismo deber que la API y el vencimiento: contrato abierto, plazo contractual o fiscal vigente y PQR. Un reloj sin conciliar también lo detiene. Aplica en dry-run y `--apply`, incluso con `--confirm-unmatched` |
| `anonymize-titular` no avisaba de un expediente del titular sin indicar | Se detiene y dice cuántos faltan, por documento o por enlace de su suscriptor |
| Sin ficha vigente, una supresión o revocación del titular quedaba `RESUELTA` aunque su ficha estuviera borrada o tuviera otro tipo de documento | No se resuelve si queda una ficha sin anonimizar con ese número, de cualquier tipo, borrada o fusionada: `PRIVACY_REQUEST_TITULAR_REVIEW_REQUIRED`; en la vista previa, `TITULAR_REVIEW_REQUIRED` |

Cinco pruebas previas usaban `anonymize-titular` con un contrato abierto (en dos archivos, tras un doble que respondía «sin contratos») y otra omitía un expediente del titular. Sus datos se ajustaron: contrato terminado en 2000 y expediente indicado. Las comprobaciones de anonimización no cambiaron.

**Evidencia:** 10 pruebas con PostgreSQL real, rojas antes y verdes después, en `anonymize-titular` y `request-titular-assignment` (`*.postgres.integration.spec.ts`).

| Gate | Resultado |
| --- | --- |
| Unitarias, suites/pruebas | api 807/12.575 pasadas, 11 omitidas y 6 fallidas en 2 suites de `users`: esperan una IP en formato IPv6, el contenedor no tiene IPv6 y fallan igual en `main` · shared 87/1.163 · portal 606/8.552 y 1 omitida |
| Integración de `privacy`, `src/cli`, `parties` y adaptadores de CRM (PostgreSQL 16) | 33 suites, 248 pasadas, 0 fallidas. `reencrypt-aes.pii` y la cola con Redis real se corrieron aparte |
| Typecheck de api, shared y portal, y ESLint de lo cambiado | Sin errores |
| Revisión de `sec-eng` y CI | Pendientes |

### Dos decisiones de Sley, aplicadas el mismo día

| Decisión | Qué hace el sistema |
| --- | --- |
| Una supresión negada por contrato vigente, cuando el contrato termina: **avisar para revisión manual** | Sin contrato abierto ni plazo vigente, el barrido crea la tarea `REVISAR_SUPRESION_NEGADA` (5 días hábiles) y no anonimiza. Se lista en la bandeja con un filtro, en el aviso diario, en el dry-run (`revisionManual`) y en `verifyTenant` (`supresionesPorRevisar`), y el tenant no concilia hasta decidir (D-EXP-2, runbook §4.6) |
| La ficha hallada es de otra persona o está borrada: **certifica el Oficial de privacidad** | `POST /privacy/requests/:id/titular-review` (`privacy.manage`) guarda la nota, quién y cuándo; la solicitud ya se puede cerrar y ninguna ficha cambia. La auditoría registra el acto sin la nota |

- **La solicitud negada se conserva más de 5 años** si su revisión sigue pendiente. Sin esto se minimizaba antes que el titular pudiera listarse. ADR-104 E2 solo lo prevé para titulares bloqueados: falta recogerlo allí.
- **Hallado y corregido:** una marca abierta sin ninguna negativa por deber legal, herencia del defecto de la Fase 1a, anonimizaba al titular sin que nadie decidiera.
- **Migración 254:** agrega las dos tareas al catálogo. `up`, `down` y `up` probados; el `down` se detiene si existe alguna.
- **Evidencia:** 12 pruebas nuevas con PostgreSQL real en `retention-expiry-titular` y `request-titular-assignment`; las 6 primeras, rojas antes. Unitarias: api 12.576 pasadas y las mismas 6 de `users` por IPv6 · shared 1.163 · portal, `components/privacy` y arquitectura, 147 (la suite completa queda para el CI). Integración: 38 suites, 335 pasadas, 0 fallidas; la cola con Redis se corrió aparte y `reencrypt-aes.pii` no se repitió. Tres comprobaciones previas del catálogo de tareas y de rutas incluyen ahora las nuevas. **No verificado:** revisión de `sec-eng` y las pantallas en un navegador

### Decisiones pendientes

| Asunto | Qué hay que decidir |
| --- | --- |
| La presenta un tercero y el titular no tiene ficha | Con qué fundamento se cierra. Requiere fuente oficial |
| Solicitudes heredadas sin documento ni ficha | Cómo completar su documento. Antes, contarlas (runbook §5.1) |

Los otros tres de la tabla de §8 (revocación de un prospecto sin ficha, marca de reclamo y `processSolicitud`) no esperan una decisión.

**Riesgo:** si dos personas comparten número en CC y CE, el bloqueo es un falso positivo hasta que se certifica. Si una ficha borrada es del titular, certificar cierra la solicitud y sus datos siguen guardados; la pantalla lo advierte. Con un deber de PQR vigente y sin ficha, la solicitud certificada tampoco se puede resolver ni rechazar. La certificación no caduca si después se borra otra ficha. Una ficha sin HMAC no se detecta. Una ficha borrada duplicada tampoco se anonimiza si la solicitud ya tiene asignada la vigente.
