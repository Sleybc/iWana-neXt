# INFORME — MOD05 Cierre de oportunidad

**Versión:** 1.0 · **Fecha:** 2026-12-21 · **Última actualización:** 2026-12-24 · **Estado:** Fase cerrada (olas 1 a 4 en el estable, v0.1.5; G6.5 GO el 2026-12-23, ver §5) · **Emitido por:** AI-EM-ARCH
**Definición:** [spec](../specs/2026-12-21-mod05-cierre-de-oportunidad.md) · [plan](../plans/2026-12-21-mod05-cierre-de-oportunidad.md) · [ADR-027, enmienda 2026-12-21](../adrs/ADR-027-Conversion-Expediente-Subscriber-Two-Stage.md)

## 1. Antecedente

Una oportunidad del estable quedó en «Cliente activo» con su suscriptor en prospecto: la activación falló por datos fiscales incompletos y el aviso no decía qué faltaba ni dónde completarlo. `82e1f29c` (ya en el estable) rechazó el cierre manual con datos fiscales incompletos y dio enlaces por dato en el aviso.

## 2. Ola 1 — Cierre sin medias

| Antes | Después |
| --- | --- |
| La activación de MOD13 cerraba la oportunidad aunque el suscriptor no pudiera activarse | Evalúa contacto y datos fiscales antes de transicionar; con pendientes deja el servicio en bloqueado con su causa y no mueve la oportunidad (R1) |
| Completar los datos no destrababa nada; había que reintentar a mano | Guardar los datos del suscriptor, activarlo desde su ficha o reintentar la conversión cierra la oportunidad, activa al suscriptor y resuelve el fallo, a nombre de quien lo dispara (R2) |
| Cualquiera con permiso de transición cerraba a mano | Cierre manual solo con `crm.expedientes.close_exception` (migración tenant 242, solo administrador) y motivo obligatorio, guardado en la misma transacción; reactivar hacia «Cliente activo» exige lo mismo (R3) |
| Aviso rojo de conversión para causas que viven en el suscriptor | Una pieza del suscriptor desde «Listo para instalación»: estado, pendientes con enlace a la pestaña de la ficha y «Ir al suscriptor»; el aviso de error queda para fallos propios (R4, R5) |

Contrato nuevo del detalle (`GET /crm/expedientes/:id/bootstrap`): `subscriberSummary.activationRequirements`, `conversionFailure.causeInSubscriber`, `canCloseByException`. Se retiró `conversionFailure.missing` (introducido en `82e1f29c`).

Decisiones tomadas en revisión: spec §5-bis.5.

## 3. Evidencia (2026-12-21, árbol sobre `82e1f29c`)

| Gate | Resultado |
| --- | --- |
| Typecheck y lint de `@iwana/{api,portal,shared,db}` | Limpios (0 errores) |
| Unitarias, suites/tests/omitidas (base → ola) | api 772/11529/11 → 773/11592/11 · portal 546/7043/1 → 547/7118/1 · shared 80/1057/0 = · db 95/498/0 = |
| Único rojo de la corrida completa de api | `tenant-migration-revert.spec.ts` (inventario del freno destructivo sin la 242); corregido y reejecutado con `erasure-coverage.invariant`: 2 suites, 31 tests |
| Manifiesto D-BT-10 | Faltaba la tabla de respaldo de la 242; registrada; `text-erasure-coverage.postgres` 6/6 |
| Integración con Postgres | reintento de activación 5, fallo de conversión 2, evento de red 5, migración 242 3: todo pasa |
| E2E (entorno efímero R4.1) | 4 specs afectados en verde |
| Arquitectura, `sync:*:check`, auditorías documentales | Verde; `audit:adr-citations` 0 bloqueantes |
| PII en logs | 2 `logger.warn` nuevos, solo identificadores |

Revisiones independientes: `boundary-reviewer` GO con observaciones; `sec-eng` aprobado (bajos SEC-01/02/03/05, corregidos); `test-change-reviewer` dos rondas sin regresiones; `contract-drift-reviewer` sin bloqueantes; `sr-qa` trazabilidad CA1–CA4, CA9 y UX1–UX11 completa. `regulatory-reviewer` no aplica (sin valores normativos).

## 3-bis. Ola 2 — Prospectos visibles

| Antes | Después |
| --- | --- |
| El prospecto sin servicio activado no aparecía en Suscriptores (ADR-114) | Chip «Por activar» con su conteo: prospectos con oportunidad en instalación, oportunidad cerrada o activación fallida, y qué les falta. Lista general, búsqueda y cupo de uso sin cambio (CA5) |
| El pendiente comercial solo se veía en la ficha | Cola «Activación comercial pendiente» en la bandeja de aprovisionamiento con la causa por fila (CA6) |
| Las colas «Fallidos» y la nueva paginaban por fecha pero mostraban las filas en orden de inserción | Orden estable por fecha de actualización e `id` (defecto hallado por `sr-qa`) |

Contrato de red v1.17 ([spec MOD13 §14.13](../specs/2026-10-26-mod13-interfaces-api.md)): regulariza tres ediciones previas sin versión; el spec del contrato afirma ahora que la copia activa coincide con el target y el sidecar. Sin migración.

| Gate (2026-12-21, árbol sobre `80f797a1`) | Resultado |
| --- | --- |
| Typecheck y lint de `@iwana/{api,portal,shared}` | Limpios |
| Unitarias, suites/tests/omitidas (ola 1 → ola 2) | api 773/11592/11 → 773/11602/11 · portal 547/7118/1 → 547/7129/1 (zonas horarias 119/2029 =) · shared 80/1057/0 = · db sin cambios, no corrida |
| Contrato v1.17 | `sha256sum -c` OK; copia activa = target; v1.16 intacta; 2 suites, 25 tests |
| Integración con Postgres | «Por activar» 5, contacto pendiente 5, bandeja de aprovisionamiento 6 |
| E2E (entorno efímero R4.1) | 7 specs afectados, 72 pruebas en verde |
| Checks del `prepush` replicados | `sync:*:check`, auditorías, reparto R4.1 (97 specs): verde |

Revisiones: `boundary-reviewer` GO; `contract-drift-reviewer` PASS; `sr-qa` trazabilidad CA5 y CA6 con Postgres real.

## 3-ter. Ola 3, parte 3A-1 — Descarte ordenado

Factibilidad (3F): solo la cancelación de la visita deja hoy una señal durable; agendar y reagendar no emiten nada. Que la etapa siga a la visita exige una cola firmada nueva y un cambio en `@iwana/shared` (ver 3-quater). Esta parte no los necesita.

| Antes | Después |
| --- | --- |
| Se podía descartar con una visita de instalación vigente | 409 `EXPEDIENTE_DISCARD_VISIT_ACTIVE`: cita agendada, reagendada, en camino o en curso, u orden de instalación abierta sin cita (CA8). CRM lo lee por `WfmInstallationVisitReadPort`; la orden, por el puerto de MOD11 |
| El contrato en borrador sobrevivía al descarte | Se anula (borrado lógico con auditoría) si el suscriptor sigue en prospecto, antes de cancelarlo; un fallo queda como pendiente reintentable |
| Reactivar restauraba «Instalación agendada» sin visita ni contrato | Vuelve a «Listo para instalación» y recrea prospecto y contrato; con visita vigente conserva la etapa |

| Gate (2026-12-22, árbol sobre `a72fd021`) | Resultado |
| --- | --- |
| Typecheck y lint de `@iwana/{api,portal}` | Limpios |
| Unitarias, suites/tests/omitidas (ola 2 → 3A-1) | api 773/11602/11 → 774/11625/11 · portal 547/7129/1 → 547/7133/1 (zonas horarias =) · shared y db sin cambios, no corridas |
| Integración con Postgres | descarte, puerto de órdenes, barrido de borrado y reintento de activación: 4 suites, 45 tests |
| Arquitectura y arranque | `*.arch.spec.ts` y `app.module.boot.spec.ts` en verde (afirma el cableado del puerto de visitas) |
| Checks del `prepush` | `prepush --quick` 11/11 y checks sueltos sobre el árbol: verde |

Revisiones: `boundary-reviewer` GO; `sr-qa` trazabilidad CA8/CA9, ninguna prueba debilitada, 19 pruebas agregadas; ningún E2E descarta ni reactiva.

## 3-quater. Ola 3, señal de visita — La etapa sigue a la visita

Aprobado por el dueño el 2026-12-22: cola nueva y cambio en `@iwana/shared`. Contrato operativo v1.9 (adenda en el plan; enmienda de ADR-068).

| Antes | Después |
| --- | --- |
| Agendar y reagendar no dejaban señal; solo el portal movía la etapa | MOD11 emite `VisitScheduledV1` y `VisitWindowChangedV1` por su outbox; el worker avisa a CRM por la cola firmada `crm-installation-visit-events` (solo instalación de origen CRM, sin texto libre) |
| La etapa no retrocedía si la visita se cancelaba o no se realizaba | La API relee la visita y devuelve la oportunidad a «Listo para instalación» con motivo de plantilla; el detalle lo muestra (`installationVisitNotice`) |
| El portal podía marcar «Instalación agendada» sin visita | 409 `EXPEDIENTE_INSTALLATION_VISIT_REQUIRED`; el portal conserva su llamada como segundo disparador y no muestra error si la API ya movió la etapa |
| Los cambios automáticos quedaban a nombre de quien creó la oportunidad y sin auditoría | Autor «Sistema» en historial y auditoría, también en el cierre de MOD13 y en el suscriptor |

Hallado en esta ola: `b5-identity-conversion.postgres.integration.spec.ts` estaba en rojo desde `80f797a1` (reactivaba hacia «Cliente activo» sin el permiso de cierre excepcional; los gates de la ola 1 no corrieron esa integración). Corregida, con el caso contrario.

| Gate (2026-12-22, árbol sobre `f5bcfe98`) | Resultado |
| --- | --- |
| Typecheck y lint de shared, api, worker, portal y web | Limpios |
| Unitarias, suites/tests/omitidas (3A-1 → señal) | api 774/11625/11 → 776/11695/11 · portal 547/7133/1 → 548/7138/1 (zonas horarias 2029 → 2032) · shared 80/1057/0 → 81/1069/0 · worker 33/379/0 y web 54/505/0 (primera línea base) |
| Integración con Postgres | 8 suites, 106 tests, incluidos los 14 casos de CA7 «la etapa sigue a la visita» (agendar, reagendar, cancelar, no realizada con y sin causa, avisos desordenados y simultáneos, oportunidad activa o descartada), que cumplen CA9 para R6; con Redis local, `network-execution-event` 5/5 |
| Arquitectura, contratos y `prepush` | En verde; contrato de red v1.17 intacto |

Revisiones: `boundary-reviewer` GO; `sec-eng` aprobado con condiciones, corregidas; `contract-drift-reviewer` PASS en código y adendas registradas; `test-change-reviewer` sin regresión. La primera corrida de gates fue NO-GO por un log que rompía `log-error-safety`; corregido y suite de api repetida.

## 3-quinquies. Prueba real en el estable y correcciones (2026-12-22)

El CTO probó el retroceso en el estable: cerró la orden de instalación como «No ejecutada» y la oportunidad volvió a «Listo para instalación». Para llegar a esa prueba hubo que corregir defectos anteriores a la fase:

| Commit | Antes | Después |
| --- | --- | --- |
| `4df08a7e` | Viabilidad técnica rechazaba el guardado enumerando todos los requisitos | Nombra solo los campos que faltan, los marca y señala los obligatorios |
| `5fa62c8c` | «No ejecutada» nunca aparecía: catálogo de causas vacío (siembra sin llamador), lista no entregada al cierre, nota y foto sin enviar | El catálogo se siembra al listarlo; lo lee quien lee la agenda o las órdenes; el cierre envía causa, nota y foto |
| `98b60c5b` | Con «No ejecutada» el portal avisaba de la plantilla y podía exigir la firma del cliente | No evalúa plantilla ni aceptación, igual que la API |
| `3778b4f6` | Los rechazos del cierre salían lejos del botón y `CLOSURE_GATE_INCOMPLETE` decía siempre «aprovisionamiento» | Salen en la sección de cierre y nombran lo que falta |
| `33a87840` | Subir la foto cambiaba la versión y el cierre daba 409 | El cierre usa la versión releída; la foto no se sube dos veces |

Evidencia repetida por el orquestador: API 22 suites / 399 pruebas (wfm y access-control tocados); portal `components/operations` 56 / 993 y `expedientes/sections` 7 / 73; typecheck de ambos limpio. Integración Postgres (3 suites / 68, con el caso de lecturas simultáneas) corrida por `sr-backend`. Estable: API `5fa62c8c`, portal `33a87840`, worker y web `17d108c7`; respaldo previo en `/var/backups/iwana/release-5fa62c8c/`.

Decisión de AI-EM-ARCH: `GET /wfm/non-realization-causes` entra en la lista cerrada de `@AnyOfPermissions` (agenda, órdenes o órdenes asignadas), porque el técnico que cierra debe leer el catálogo (ADR-077). Ninguna categoría con plantilla por defecto gana acceso.

Revisiones del 2026-12-22 sobre `ea83cd61..33a87840`: `sec-eng` aprobado con condiciones, sin críticos ni altos (H-1 media, abajo); `test-change-reviewer` sin regresión ni control aflojado; `boundary-reviewer` GO.

Gates sobre `33a87840` (`gate-verifier`, GO para G6 local): api 776 suites / 11686 pasan + 11 omitidas (línea base 11684); portal 548 / 7159 + 1 (línea base 7138; zonas 119 / 2048); integración Postgres 2 suites / 50, sin omitidas; typecheck y lint de ambos sin errores; sin migraciones, dependencias ni variables nuevas. Sin medir: cobertura, E2E y G6.5.

## 3-sexies. Ola 4 — Deuda del cierre «No ejecutada» y visitas en pendientes (2026-12-22)

Pedida por el CTO tras la prueba real. Commits `0871fe9a` y `44d8aec2`.

| Antes | Después |
| --- | --- |
| El servidor aceptaba cerrar «No ejecutada» con cualquier causa, sin foto y desde cualquier estado (H-1) | `close()` exige orden en progreso, causa activa del catálogo (puerto MOD09 → MOD11, ADR-099) y foto de imagen cuando la causa la pide |
| Desde oficina no se podía cancelar una visita | «Cancelar visita» en Programación (spec §5-bis.6); se rechaza si está en camino, en curso o vencida |
| «Mover a pendientes» fallaba siempre (400) y, corregido el portal, duplicaba o dejaba huérfanas cita y orden | ADR-076 D7: la cita sale de la agenda, la orden sigue abierta y al agendar se reactivan las mismas; si la orden se inicia o cierra en campo, la cita vuelve a la agenda |
| Cancelar desde Programación podía pisar un cierre en campo simultáneo | La orden se bloquea siempre antes de cancelarla (prueba de carrera en Postgres) |
| Resolver un ticket con la visita en pendientes dejaba orden y cita abiertas | Cancela cita, orden de agenda y orden; 409 si la orden está en curso |
| Una solicitud se cancelaba o rechazaba desde cualquier estado | Solo desde estados pendientes; no cambia de cliente si ya tiene orden |
| El detalle de la oportunidad no se actualizaba solo | Se relee al volver a la pestaña, sin pisar borradores |
| La reconciliación esperaba `COMPLETED` para una orden no ejecutada | Espera `CANCELLED` (ADR-077; fila corregida en ADR-068) |

Decisión de AI-EM-ARCH, reversible: con la visita en pendientes el técnico puede iniciar la orden y la cita vuelve a su horario anterior, sin comprobar choques. Alternativa: impedir el inicio (regla nueva en MOD11). Enmienda de ADR-076 D7 por la ampliación aditiva del puerto: aprobada por el CTO el 2026-12-22, junto con esta decisión.

Revisiones sobre el árbol de `44d8aec2`: `sec-eng` aprobado, sin críticos, altos ni medios; `boundary-reviewer` GO tras un NO-GO (B1, B2 cerrados); `test-change-reviewer` sin expectativas relajadas.

Gates (`gate-verifier`, GO para G6 local): api 778 suites / 11768 pasan + 11 omitidas (línea base 776 / 11686); portal 548 / 7203 + 1 (línea base 7159; zonas 119 / 2087); worker 33 / 379; integración Postgres API 38 suites / 438 + 1 suite omitida esperada, worker 1 / 8; typecheck de cinco paquetes y lint sin errores. Sin migraciones, variables ni dependencias nuevas.

## 4. Atajos y deuda

- La causa que elige el técnico no llega a la agenda (`ExecutionOrderClosedV1` no la lleva). Opción recomendada, sin implementar: puerto síncrono MOD11 → MOD09 dentro de `close()`.
- Si el cierre falla después de registrar la foto, la foto queda en la orden.

- No hay conciliador de avisos perdidos: si el consumidor agota sus 8 intentos, la etapa se corrige con el siguiente evento de esa visita o con la llamada del portal al agendar; un retroceso perdido no se recupera solo.
- Una visita creada en Programación sin orden de origen CRM no avisa a CRM; anular una orden con cita no cierra la cita. En ambos casos la etapa no retrocede.
- Con el titular en datos bloqueados o la empresa suspendida, el sistema igual mueve la etapa (igual que el cierre de MOD13). Pendiente de `regulatory-reviewer`.
- Un intento fallido sin causa de catálogo cancela la orden y se muestra como «Visita cancelada.».
- Los cambios automáticos anteriores al despliegue conservan como autor a quien creó la oportunidad.
- Sin índice en `schedule_events (tenant_id, execution_order_id)`; la consulta de la última orden por origen no usa el índice único.
- E2E sugeridos y no escritos: aviso en el detalle, rechazo al elegir la etapa sin visita, agendar con 409 sin advertencia.

- Descartar comprueba la visita fuera de la transacción: una visita agendada en ese instante no se detecta (CRM no bloquea filas de WFM).
- Una cita vencida con la orden aún abierta sigue bloqueando el descarte; el barrido de vencidas no emite señal.
- Si el titular queda bloqueado entre el descarte y su reintento, el prospecto no se cancela hasta levantar el bloqueo.
- El borrador de un suscriptor ya activo sobrevive al descarte y se reutiliza al reactivar; sin prueba propia.

- La cola `COMMERCIAL_PENDING` recorre `service_provisionings` sin índice propio y el conteo «Por activar» compara `status::text`; índice parcial si el volumen crece (`// atajo:` en el código).
- La fila de la bandeja de aprovisionamiento no enlaza a la ficha del suscriptor (el contrato no trae el identificador).
- «Por activar» lista solo prospectos; un suscriptor activo con pendiente comercial se ve en la lista general y en la cola de red.

- `INSTALLATION_STATUSES` del portal es una lista fija de dos etapas; se revisa si cambia el pipeline (ola 3).
- Quien edita los datos de un suscriptor provoca su activación sin `crm.subscribers.status_manage` cuando el servicio ya está aprovisionado (definido por R2).

- Resolver un ticket con la visita aún en la agenda solo cancela la solicitud: cita y orden siguen abiertas, y cancelar luego esa visita reabre la solicitud. Previo; requiere definición (ADR-076 D6 solo habla de solicitud pendiente).
- Visita vencida con la orden en curso: la revisión con decisión aún puede cancelar esa orden. Requiere definición.
- Al resolver un ticket solo se mira su solicitud más reciente, y esa cancelación no deja asiento de auditoría propio (`sec-eng` B-4, B-5).
- Orden cerrada «No ejecutada» y aún sin proyectar: agendar en ese intervalo crea la cita nueva sin revisión de causa.
- `tasks` lee `schedule_events` por SQL directo en la reconciliación (previo): excepción escrita o puerto.
- `followUp.reasonCode` no se valida contra el catálogo; el enum de errores del OpenAPI publicado no lista los códigos nuevos (cambio versionado por autorizar).
- En el «Resumen de Programación», tras cancelar una visita el foco no vuelve a un encabezado.

## 5. No verificado y riesgo

- `network-execution-event.wiring.postgres.integration.spec.ts` falla en local por un privilegio del rol en la base `test`; pasó en CI sobre `d19eb154` (run 50855295628), y sobre la fase en `09ccdd1a`. Cobertura porcentual sin medir.
- Pantalla en navegador, WCAG del diálogo y E2E de los avisos de prospecto con API real.
- Ola 4 desplegada en el estable el 2026-12-22: API, worker y portal en `c6f2ef3a` (web sigue en `17d108c7`), con respaldo previo y salud verificada; 0 solicitudes a medias del «Mover a pendientes» anterior. Nada de la ola 4 se probó en navegador ni contra la API real; cobertura sin medir.
- **Cierre de fase (2026-12-22):** la prueba real del retroceso pasó (§3-quinquies). Publicada con v0.1.5 (`f01cbc53`). **G6.5: GO** el 2026-12-23 sobre `d316d92a` (CI [51325368914](https://github.com/Sleybc/iWana-neXt/actions/runs/51325368914), tras repetir «Unit tests (portal)», cancelado por su límite de 15 min). Antes hubo dos rojos: [51175555182](https://github.com/Sleybc/iWana-neXt/actions/runs/51175555182) (`d6189558`, integración y R4.1 parte 1/2) y [51189713844](https://github.com/Sleybc/iWana-neXt/actions/runs/51189713844) (`366f4943`, R4.1 parte 1/2 sin tiempo); los corrigieron `366f4943`, `3638e421` y `d316d92a`. El aviso «La instalación quedó pendiente» y el paso a «Instalación agendada» por la señal no tienen confirmación visual registrada.
- El ensayo CA-11 marca un falso negativo en C7 (`scripts/ca11/ensayo-ca11.mjs` lee `docker logs --since` sin `--tail`); se corrige en otra sesión.
