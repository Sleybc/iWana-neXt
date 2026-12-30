# INFORME — `privacy` · H-EXP Fase 1 · Anonimizar al vencer la retención · Cierre

**Versión:** 1.0
**Fecha:** 2026-11-09 · **Actualizado:** 2026-12-29 (§8)
**Autor:** AI-DOCS (B5)
**Estado:** Construcción de la Fase 1 cerrada: G6 y G6.5 GO. **G7 sigue bloqueado** (§5): la tarea diaria solo clasifica (§8) y falta demostrarla en operación
**Spec:** [2026-11-07-privacy-h-exp-retencion-spec.md](../specs/2026-11-07-privacy-h-exp-retencion-spec.md) v1.2 · **Plan:** [orquestación](../plans/2026-11-07-privacy-h-exp-fase-1-orquestacion.md) v1.0 · **ADRs:** [ADR-104](../adrs/ADR-104-Enmienda-ADR-094-D7-Retencion-PQR-y-Veracidad.md), [ADR-105](../adrs/ADR-105-Jobs-de-Dominio-Procesados-en-la-API.md) · **HLD:** [Privacy v1.6](../hlds/HLD-PRIVACY-HABEAS-DATA-v1.6.md)

## 1. Resultado

> **Desde el 2026-12-29 nada se anonimiza ni se minimiza solo: decide una persona** (§8, «Decide una persona»). Lo que sigue describe el cierre original de la fase.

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

**Evidencia:** `retention-expiry-titular.postgres.integration.spec.ts`, 30 pruebas con PostgreSQL real. De las 16 de este arreglo, 15 fallaban antes y la otra es un control; las demás son de los apartados siguientes. Cómo resolver cada `UNRECONCILED_SCOPE`: runbook v1.1, §A.4.

### Supresión manual presentada por un tercero

`requester_document_hmac` es el documento de quien presenta la solicitud. El portal y `anonymize-titular` lo tomaban como del titular: con un apoderado, representante o causahabiente anonimizaban los expedientes de esa persona, y una PQR suya retenía al titular. Ahora se usa el documento de la ficha del titular. Sin ficha, sin documento o con expedientes que no concuerdan, la solicitud queda bloqueada con `UNRECONCILED_TITULAR`. El detalle muestra «Presentada por» y el diálogo avisa de que se anonimiza al titular.

**Expediente de otra ficha.** El mismo bloqueo aplica cuando la presenta el propio titular: antes se anonimizaba un expediente enlazado al contrato activo de otra ficha, y bastaba que dos personas tuvieran el mismo número en CC y CE. `anonymize-titular` también se detiene, incluso con `--confirm-unmatched`. Cinco pruebas más, rojas antes y verdes después.

**Evidencia:** `privacy-erasure-api` y `anonymize-titular` (`*.postgres.integration.spec.ts`), 8 pruebas rojas antes y verdes después; en el portal, 3.

### Asignar la ficha a una solicitud abierta

Una solicitud radicada sin ficha no se podía resolver si su expediente tenía suscriptor, ni rechazar, y el plazo legal seguía corriendo. `POST /privacy/requests/:id/titular` (`privacy.manage`) asigna la ficha por tipo y número de documento. Solo admite solicitudes abiertas y sin ficha, y no se puede deshacer. Si la presenta el titular, el documento debe ser el de la solicitud; si la presenta un tercero, la pantalla pide el número dos veces, porque un error asignaría a otra persona. Quedan auditados el cambio y los intentos fallidos, sin documento.

Asignar y rechazar a la vez podía dejar activa la marca de un reclamo cerrado: las marcas guardan ahora la hora real, no la de inicio de la transacción.

**Ficha obligatoria.** Una supresión del titular sin ficha asignada quedaba `RESUELTA` sin anonimizar su ficha, y una revocación, sin registrar el retiro. Ahora, si existe una ficha vigente con ese tipo y documento, o la solicitud no los tiene, no se resuelve hasta asignarla (`PRIVACY_REQUEST_TITULAR_REQUIRED`; en la vista previa, `TITULAR_NOT_ASSIGNED`). La revocación de un tercero también la exige. Ocho pruebas rojas antes y verdes después.

**Otras fichas y otro tipo de documento.** Una ficha borrada, duplicada o registrada con otro tipo de documento quedaba intacta con la solicitud `RESUELTA`. Además, los expedientes se buscaban solo por número: se anonimizaba el de otra persona con el mismo número en otro tipo. Ahora se buscan siempre todas las fichas con el número del titular:

- Borrada, sin ninguna vigente: se asigna y se anonimiza.
- Otras con el mismo tipo y número: se anonimizan todas en la misma supresión (decisión del dueño, 2026-12-28). La pantalla dice cuántas son, un bloqueo en cualquiera las detiene todas y la confirmación debe coincidir con la vista previa.
- Ficha o expediente con otro tipo: `TITULAR_DOCUMENT_REVIEW`. Continúa solo si alguien declara que es otra persona; queda auditado y esos datos no se tocan.
- El vencimiento automático termina en `UNRECONCILED_SCOPE` en cualquiera de los casos, y `anonymize-titular` exige `--confirm-unmatched` para un expediente de otro tipo.

De paso se corrigieron dos interbloqueos: al resolver a la vez dos supresiones del mismo titular, y al abrir la vista previa mientras otra persona resuelve (9 errores 500 en 12 rondas provocadas; 0 en 24 después). 31 pruebas rojas antes y verdes después, en tres tandas; para anonimizar todas las fichas, 26 más en la API (en dos el rojo no prueba el defecto: tenían además un error de siembra) y 4 en el portal.

**Número distinto al de la ficha.** `sec-eng` dio NO-GO a la primera versión: si al radicar se digitaba el número de otra persona, su ficha entraba como repetida y se anonimizaba. Ahora, con ficha asignada, manda el documento de la ficha y un número distinto bloquea sin escribir. La misma regla cerró tres defectos previos:

- El rechazo por deber legal bloqueaba los datos de la persona equivocada.
- La revocación registraba el retiro en la ficha equivocada; responde `PRIVACY_REQUEST_TITULAR_MISMATCH`.
- `anonymize-titular` anonimizaba la ficha asignada; se detiene salvo `--confirm-unmatched`.

Además, el rechazo por deber legal abre `DATOS_BLOQUEADOS` en todas las fichas repetidas. 29 pruebas rojas antes y verdes después.

**Aviso al radicar.** Si el titular radica desde una ficha con otro número, `POST /privacy/requests` responde `PRIVACY_REQUEST_DOCUMENT_MISMATCH` sin escribir nada. El formulario permite corregirlo o registrar así (`documentMismatchConfirmed`, auditado). La API y el portal deben desplegarse juntos. Pruebas rojas antes: 13 en la API y 7 en el portal.

**Evidencia:** `request-titular-assignment.postgres.integration.spec.ts`, 120 pruebas por HTTP.

### Mejoras tomadas de la PR 4 (2026-12-29)

La PR 4 se escribió en paralelo y se contradecía con lo anterior en qué hacer con una ficha borrada o con otro tipo de documento. El dueño decidió partir de lo de arriba y dejar fuera «Certificar revisión», que cerraba la solicitud con los datos aún guardados. Lo demás se pasó a mano:

- **`anonymize-titular`** se detiene, también en dry-run y con `--confirm-unmatched`, con un contrato abierto o un plazo vigente en cualquier ficha del titular, si falta indicar un expediente suyo o si hay uno enlazado con otro documento.
- **Marca abierta sin ninguna negativa por deber legal:** ya no anonimiza sola.
- **Supresión negada por contrato vigente:** cuando no queda ningún deber, el barrido crea la tarea `REVISAR_SUPRESION_NEGADA` y no anonimiza. Se ve en la bandeja (filtro «Tarea pendiente»), el aviso diario, el dry-run y `verifyTenant`; el tenant no concilia hasta decidir. Runbook §4.6.
- **Migración tenant 254:** agrega esa tarea al catálogo. El `down` se detiene si existe alguna, aunque esté completada.

La solicitud negada se conserva más de 5 años si su revisión sigue pendiente; ADR-104 E2 solo lo prevé para titulares bloqueados y falta recogerlo allí. Pruebas rojas antes y verdes después: 29 en la API y 3 en el portal. Se ajustaron los datos de cuatro pruebas previas: tres usaban un contrato abierto y una omitía un expediente.

### Suscriptor antiguo sin ficha (2026-12-29)

El deber de conservación solo contaba los suscriptores enlazados a la ficha: con un contrato abierto en uno sin ficha, la API, el vencimiento automático y `anonymize-titular` anonimizaban al titular. Ahora los tres comparan su número, también con puntos o en `nit`:

| Suscriptor sin ficha | Resultado |
| --- | --- |
| Mismo tipo y número, con deber vigente | No se anonimiza. El deber también sustenta el rechazo, y niega la revocación contractual |
| Mismo tipo y número, sin deber | Se detiene: sus datos quedarían fuera (`UNRECONCILED_TITULAR`) |
| Otro tipo o sin tipo, NIT que solo difiere en el dígito de verificación, o número ilegible | Se detiene hasta que una persona lo revise (`TITULAR_DOCUMENT_REVIEW`; el vencimiento lo deja pendiente) |

Para un prospecto descartado rige la regla posterior de «Decide una persona». La aplicación ya no crea suscriptores sin ficha: son datos antiguos o cargados por fuera. Contarlos antes de desplegar (runbook §5.1).

**Carga medida con 5.000:** vista previa 0,6 s y resolver 1,3 s (primera versión del arreglo); 40 titulares en el vencimiento, de 32 a 47 s.

**Pruebas:** rojas antes y verdes después en las tres vías, con PostgreSQL real. **No verificado:** cuántos suscriptores sin ficha hay en las empresas reales, E2E, pantallas y CI.

### Altas simultáneas y rol de proveedor (2026-12-29)

Tres avisos de la revisión de `f353d20a`, reproducidos y corregidos:

- **Rechazo por deber legal:** un alta o un contrato nuevo podía entrar mientras se bloqueaba la ficha, y el contrato quedaba atrapado en ella. Ahora el rechazo reserva suscriptores y fichas antes de evaluar el deber: decide con lo que entró primero o lo que llega después se niega.
- **Supresión y conversión a la vez:** se interbloqueaban (`40P01`). `lockScope`, compartido por API, motor y CLI, toma siempre suscriptores → expedientes → fichas, por id, y relee el alcance; si cambió, se detiene.
- **Proveedor con rol y sin perfil:** el rol vigente también da `SUPPLIER_PROFILE_LINKED`. Uno terminado, sin perfil, no.

**Pruebas:** `titular-erasure-locks.postgres.integration.spec.ts`, con conexiones simultáneas reales.

### Identificadores normalizados (2026-12-29)

Las marcas de privacidad, los titulares suprimidos y el cerrojo de autorizaciones comparan los identificadores normalizados, y la auditoría guarda así `entity_id` en todos los módulos. Los registros anteriores no se modifican. Prueba: `party-id-normalization.postgres.integration.spec.ts`. Revisado por `sec-eng`: GO.

### Referencias de tickets normalizadas (2026-12-29)

La supresión, el plazo de la PQR y el vínculo con el suscriptor comparan la referencia del ticket normalizada, y al crear o editar se guarda así. Visitas, órdenes y tareas usan la misma regla. Cambia la ratificada el 2026-12-17: una PQR sin responder que antes no se relacionaba con su titular ahora impide suprimirlo.

**Pruebas:** `ticket-reference-normalization.postgres.integration.spec.ts`, por API, motor y CLI. Con solo este cambio sobre `7550cb26`: api 809/12.618 y 11 omitidas, integración 61/840 y 5 omitidas (también incluye `parties`, `assurance` y `audit`). `sec-eng`: GO.

**Costo:** 42 ms por consulta con 100.000 tickets normalizados (antes, 0,07 ms). Bajarlo pide un índice o normalizar los datos, con migración.

**Antes de desplegar:** contar los tickets afectados en cada empresa. **Después:** repetir `--verify-only` en los titulares ya anonimizados (runbook, Anexo A).

### Quitar el rol de proveedor en una ficha bloqueada (2026-12-29)

Con el permiso de Terceros se puede quitar solo ese rol ([ADR-094](../adrs/ADR-094-Modelo-Proteccion-Datos-Personales-Habeas-Data.md) D7, enmienda 1.3; detalle en el HLD §6.7). Además:

- Las compras no canceladas, incluidas las de mostrador, y las solicitudes de compra abiertas frenan la supresión por sí mismas, sin depender del rol, en API, motor y CLI.
- `anonymize-titular` vuelve a limpiar una ficha ya anonimizada que conserve el rol, el perfil o las compras.

**Sigue sin salida:** quien tiene perfil de proveedor (todos los creados desde Compras) o compras no canceladas, incluso pasados 10 años. La spec H-EXP §2 deja a los proveedores fuera del vencimiento automático.

**Pruebas:** rojas antes y verdes después, con PostgreSQL real. Junto con el cambio de tickets: api 809/12.617 y 11 omitidas, integración 61/861 y 5 omitidas. Hay una prueba unitaria menos: dos comprobaban el registro de auditoría anterior, que ahora cubre la integración, y se agregó una en Inventario. `sec-eng`: GO.

### Decide una persona, y prospectos con deber vigente (2026-12-29)

El dueño decidió que el sistema no borre datos por su cuenta ([ADR-094](../adrs/ADR-094-Modelo-Proteccion-Datos-Personales-Habeas-Data.md) enmienda 1.4 y [ADR-104](../adrs/ADR-104-Enmienda-ADR-094-D7-Retencion-PQR-y-Veracidad.md) enmienda 1.2). Se entrega en dos partes; esta es la primera:

- **La tarea diaria solo clasifica:** lo vencido queda `PENDING` y lo dudoso en `ATTENTION_REQUIRED`, en los tres grupos. No cambia datos de dominio.
- **`privacy:expire-retention` pierde `--apply`.** `--verify-only` informa aparte lo que espera decisión.
- **Prospectos:** una sola decisión para vista previa, conteos y tarea. Se conserva mientras la misma persona tenga un deber vigente en cualquier ficha, suscriptor u otra oportunidad con PQR (abierta, o respondida hace menos de 3 años); con dudas de identidad queda para revisión; sin nada de eso, vence a los 24 meses. Detalle en el HLD §6.9.

**Retiene más tiempo que antes.** Es una decisión de producto, sin criterio jurídico propio: conviene validarla con asesoría legal, sobre todo el tiempo máximo para decidir. Los 3 años tras la respuesta son la regla de ADR-104, aplicada aquí por criterio técnico.

**Segunda parte:** lista y acción por caso, en la sección siguiente.

**Pruebas:** rojas antes y verdes después, con PostgreSQL y Redis reales: un vencido de cada grupo por el procesador, contrato y alta simultáneos, y PQR simultánea. `retention-expiry-mode.arch.spec.ts` falla si un proceso vuelve a anonimizar por lote.

| Comprobación, sobre `550f55ad` más este cambio | Resultado |
| --- | --- |
| Unitarias de api, suites/pruebas | 811/12.648 y 11 omitidas. Sin este cambio, 810/12.643 (calculado con las suites tocadas) |
| Integración de los mismos módulos | 63/953 y 5 omitidas (`reencrypt-aes.pii`, por su propia condición). En `7159c3cf`, 61/861 y 5 |
| Typecheck de api y worker, y ESLint de api | Sin errores; 6 avisos previos |
| `sec-eng` | GO, tras dos NO-GO por contratos que no se veían |

**Costo con 1.000 prospectos:** vista previa 2,4 s y tarea completa 4,4 s; en el peor caso, 21,6 y 28,2 s. Sin índice ni migración.

**Al desplegar:** volver a una versión anterior reactiva la anonimización automática (runbook §A.4).

**Publicación:** `39fd1b24`, G6.5 ✅ 2026-12-30 (CI 52710224134 y E2E Web Admin Smoke 52710224131, todos los jobs en `success`). En el estable desde ese día: CA-11 93/93, sin migraciones y unos 20 s sin servicio.

### Datos vencidos: decisión por caso (2026-12-30)

Pestaña «Datos vencidos» en Privacidad ([spec](../specs/2026-12-30-privacy-datos-vencidos-spec.md); motor en el HLD §6.9). Lista lo vencido y permite anonimizar o eliminar **un caso a la vez**, con motivo codificado y confirmación. Consultar pide `privacy.read` y decidir, `privacy.manage`. Sin migración, permiso ni dependencia nueva.

- **Al confirmar se vuelve a decidir** con las filas tomadas: un deber, una duda o un cambio dan 409 y no se borra nada. Sin constancia no se ejecuta.
- **Archivos adjuntos:** se borran como último paso antes de confirmar, también al resolver una solicitud. Antes se borraban a mitad del proceso y un fallo posterior no los recuperaba.
- **Un intento fallido** queda en «En revisión»; la tarea diaria no lo modifica y se puede reintentar.
- **PQR en otra oportunidad con número ilegible:** deja la oportunidad en revisión.

**Corregido de paso, anterior a esta entrega:** la lista de Solicitudes no cargaba si había alguna (la API enviaba campos que el portal rechaza; ahora solo los del resumen), y el detalle de una solicitud ya minimizada, o una acción que su estado no admite, daban 500.

| Comprobación, sobre `39fd1b24` más este cambio | Resultado (línea base) |
| --- | --- |
| Unitarias de api, suites/pruebas | 812/12.666 y 11 omitidas (811/12.648 y 11) |
| Unitarias de portal | 609/8.696 y 1 omitida (608/8.654 y 1) |
| Unitarias de shared | 87/1.166 (igual) |
| Integración | 66/994 y 5 omitidas (63/953 y 5; ahora suma `billing/privacy`) |
| E2E `portal-privacy`, con respuestas simuladas | 17/17 (11) |
| Recorrido en navegador contra API, PostgreSQL, Redis y MinIO desechables | 23/23 |
| Typecheck y ESLint de api, portal y shared | Sin errores |
| `sec-eng` | GO, tras un NO-GO por el orden del borrado de archivos |
| `test-change-reviewer` | Sin regresiones ocultas; pruebas reforzadas |

El primer recorrido contra la API real encontró que el diálogo conservaba el motivo y la confirmación al reabrirlo. Corregido y con prueba.

**Límites:** un archivo borrado no se recupera si después falla la confirmación o el borrado de otro (`// atajo:` en `removeFiles`; cerrarlo pide una cola de borrado). El estado de la última revisión diaria se lee de la cola y puede faltar.

**Publicación:** `dd4ce973`, G6.5 ✅ 2026-12-30 (CI 52743154249 y E2E Web Admin Smoke 52743154409, todos los jobs en `success`). En el estable desde ese día a las 06:50: CA-11 93/93, sin migraciones y unos 22 s sin servicio.

**No verificado:** volumen real, fallo a mitad de varios archivos en un almacenamiento real, recorrido con teclado completo y la pantalla con sesión iniciada en el estable. **Corregido después:** el área desplazable de `OperationalSidePeek` y el de `DialogBody` reciben foco cuando desbordan y no tienen controles utilizables, tampoco dentro de un `fieldset` desactivado (axe, a 375 px).

### Gates

| Gate sobre el código final | Resultado (línea base) |
| --- | --- |
| Unitarias, suites/pruebas | api 809/12.618 y 11 omitidas (808/12.551 y 11) · shared 87/1.166 (87/1.162) · portal 608/8.613 y 1 omitida, con `f353d20a` incluido · db 95/498 · worker 33/379 (igual), sin cambios desde el primer arreglo |
| Integración de `privacy/retention`, con `PII_HASH_KEY` vacía | 8/70, 0 omitidas (6/37) |
| Integración de lo que usa los mismos puertos (`privacy`, adaptadores de CRM, `parties`, `src/cli` y specs de `billing`, `media`, `wfm` y `crm/subscribers`) | 37/501, 0 fallidas, más 7/107 de concurrencia en `crm/tests` y de auditoría; 1 suite y 5 pruebas (`reencrypt-aes.pii`) omitidas por su propia condición y corridas aparte en un PostgreSQL desechable: 5/5 |
| Cobertura de líneas del motor, con la integración | 89 % |
| Portal, `components/privacy` | 10/155 (10/98) |
| Typecheck y ESLint de api, shared, portal y db | Sin errores |
| Revisión de `sec-eng` | GO, tras un NO-GO por el caso de las dos fichas. GO también para la supresión manual, para asignar la ficha, para exigirla al resolver, para otras fichas y otro tipo de documento, y para anonimizar todas las fichas, tras otro NO-GO por el número distinto al de la ficha; también para el aviso al radicar. Mejoras de la PR 4: GO en dos rondas; la primera encontró dos frenos incompletos del CLI, ya corregidos. Suscriptor sin ficha, altas simultáneas y rol de proveedor: GO. No revisó las pantallas |

**Prueba inestable:** `AdditionalServicesPanel.url-sync.spec.tsx` («si la primera carga falla…») falló en la primera corrida del portal y pasó en la repetición completa, sin cambios de código. Causa: la navegación simulada de una prueba, sin cancelar, vencía dentro de la siguiente con el equipo saturado. Reproducida cambiando su retraso y corregida en la prueba; la de productos adicionales tenía la misma.

### Defectos previos que siguen abiertos

| Severidad (`sec-eng`) | Defecto | Corrección propuesta |
| --- | --- | --- |
| Media, reproducido | No hay forma de enlazar un suscriptor antiguo a su ficha. Sin deber vigente, la supresión solo se puede rechazar con «Otro motivo», y el bloqueo marca la ficha, no al suscriptor | Herramienta para enlazarlo |
| Baja, leído en el código | Una compra que se registra a la vez que se quita el rol y se suprime a la persona puede quedar a nombre de una ficha anonimizada | Que Compras reserve la ficha al registrar |
| Baja, leído en el código | El portal no tiene botón para quitar el rol | Agregarlo en Terceros |
| Sin clasificar | Los datos de proveedores no tienen plazo de conservación definido: con perfil o compras no canceladas no se pueden suprimir, tampoco pasados 10 años | Definir el plazo con una fuente legal oficial y enmendar ADR-094 D7 antes de programarlo |
| Baja, leído en el código | `--verify-only` no indica si la tarea diaria corre, y falla entero si alguien usa los datos de un titular en ese momento | Informar la última clasificación y contar aparte lo que está en uso (segunda parte) |
| Baja, leído en el código | La tarea para clasificar el destino de un traslado ya no se crea en la corrida diaria | Avisarlo en la pantalla de la segunda parte |
| Baja, leído en el código | Una PQR en otra oportunidad con número ilegible no deja en revisión al prospecto | Tratarla como duda (segunda parte) |
| Baja, reproducido | Las fichas fusionadas no se siguen hasta la vigente al decidir sobre un prospecto. Ningún código fusiona fichas hoy | Seguir el enlace antes de que exista la fusión |
| Sin medir | Un número ilegible puede dejar en revisión a varios prospectos | Contarlos antes de desplegar y corregirlos |
| Baja, reproducido | Dos fichas repetidas y bloqueadas, el motor en marcha y una supresión nueva de ambas pueden interbloquearse. PostgreSQL cancela una, sin borrar a medias | Soltar los cerrojos del titular que el motor no pudo tratar |
| Baja, reproducido | La revocación contractual no pide revisión cuando el documento del suscriptor no se pudo conciliar. No borra datos | Pedir la misma revisión |
| Baja, reproducido | El vencimiento descifra todos los suscriptores sin ficha varias veces por titular, y repite el aviso de número ilegible por cada uno | Leerlos una vez por corrida y releerlos antes de borrar |
| Baja, reproducido | Rechazar dos veces la misma solicitud responde 500 en vez de 409 | Encargo aparte |
| Baja, reproducido | Una carga de datos por fuera de la aplicación durante una supresión no se detecta | No cargar datos mientras se suprime |
| Media, por medir | Las fichas sin número cifrado no se pueden suprimir, revocar ni rechazar por deber legal si lo pide el titular | Contarlas antes de desplegar (runbook §5.1) y correr `backfill:party-pii` |
| Baja, reproducido | Un rechazo al validar el documento al radicar no queda auditado | Auditarlo y uniformar la respuesta |
| Baja, leído en el código | El aviso lee la ficha sin cerrojo, y no salta si la ficha no tiene número o solo difiere el tipo. La supresión y la revocación comprueban el número al resolver | Ninguna por ahora |
| Baja, reproducido | Si la ficha se anonimizó con el CLI y solo hay solicitudes de terceros, la marca queda abierta y el motor la reporta en cada corrida | Cerrarla cuando la ficha ya está anonimizada |
| Baja, leído en el código | El vencimiento automático no anonimiza fichas repetidas: quedan en `UNRECONCILED_SCOPE` | Nueva solicitud de supresión al terminar el deber |
| Baja, leído en el código | El vencimiento automático y `anonymize-titular` no toman el cerrojo por titular: a la vez que una vista previa o resolución pueden interbloquearse. PostgreSQL cancela una, sin pérdida | Que tomen el mismo cerrojo |
| Baja, leído en el código | Al convertir en ficha un expediente con PPT u otro documento, CRM guarda el tipo como CC: puede pedirse revisión siendo la misma persona | Un solo mapa de tipos compartido |
| Baja, leído en el código | `anonymize-titular` no avisa de otras fichas del titular. El HMAC del expediente se calcula sin normalizar el número, y el de la ficha sí | Encargo aparte |
| Baja, sin medir | Buscar fichas solo por número no usa el índice y recorre `party`, también por cada titular del vencimiento automático | Medir con volumen; un índice pide migración |
| Media, reproducido | La revocación de un prospecto sin ficha queda `RESUELTA`, pero su consentimiento comercial sigue aceptado en el expediente | Registrar el retiro también allí, por un puerto de CRM. Mientras tanto, a mano |
| Media, reproducido | Si la presenta un tercero y el titular no tiene ficha, no se puede asignar, resolver ni rechazar | Permitir cerrarla sin ficha. El fundamento requiere fuente oficial |
| Media si existe alguna en trámite, reproducido | Solicitudes heredadas del titular sin documento ni ficha: una supresión no se puede asignar, resolver ni rechazar. Con permiso para ver datos sensibles, su detalle responde 500 | Contarlas antes de desplegar (runbook §5.1) y decidir cómo completar su documento |
| Baja, leído en el código | El desistimiento automático no cierra la marca de reclamo en trámite; cerrar un reclamo la apaga aunque el titular tenga otro abierto | Encargo aparte |
| Baja, leído en el código | `processSolicitud` no repite la condición de retención: una marca abierta durante el lote podría costar el documento de una negativa anterior por `DEBER_CONTRACTUAL` | Repetirla tras bloquear la fila |
| Baja, reproducido | `anonymize-titular` pide como del titular un expediente enlazado que tiene número cifrado pero no HMAC, y con `--confirm-unmatched` lo anonimiza | Detenerse si hay número y falta el HMAC. Contarlos antes de desplegar |
| Baja, reproducido | Un expediente suelto cuyo número es el de otra ficha sin contrato se anonimiza si se indica y se confirma | Detenerse: el sistema ya sabe que es de otra ficha |
| Baja, leído en el código | Buscar tickets por nombre del cliente, y el control previo a revertir una importación, no reconocen referencias antiguas sin normalizar | Usar la misma comparación |
| Baja, reproducido | La nota de una tarea completada después de minimizar la solicitud no se limpia | Limpiarla en la corrida siguiente |
| Baja, leído en el código | Un error SQL al evaluar a un titular bloqueado por deber legal aborta el lote y tapa la causa | El mismo savepoint que ya usan las negadas por contrato |

Además, un expediente del titular sin enlace y con otro documento no se puede detectar: ningún dato lo relaciona con él.

**Omitido:** una regla que rechace «:» en cualquier `jobId` del repo; la prueba contra Redis cubre el caso. `privacy-due-alerts` sigue sin caducidad para sus jobs terminados. **No verificado:** el barrido de las 04:00 contra Redis real, el cruce de lotes de titulares y prospectos en base real (solo unitarias) y el bucle del CLI con prueba automática (se comprobó a mano). El dry-run muestra como elegibles los casos de dos fichas y de expediente con otro documento. Cuántos casos reales hay no se consultó. Los avisos y el diálogo «Asignar titular» no se vieron en un navegador. **Riesgo:** al desplegar, un job en reintento con un cursor anterior puede saltarse titulares en esa corrida; la del día siguiente los recoge.
