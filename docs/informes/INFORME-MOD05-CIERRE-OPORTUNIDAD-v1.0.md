# INFORME — MOD05 Cierre de oportunidad

**Versión:** 1.0 · **Fecha:** 2026-12-21 · **Estado:** Fase en curso (olas 1 y 2 en G6 local y en el estable; ola 3 pendiente) · **Emitido por:** AI-EM-ARCH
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

## 4. Atajos y deuda

- La cola `COMMERCIAL_PENDING` recorre `service_provisionings` sin índice propio y el conteo «Por activar» compara `status::text`; índice parcial si el volumen crece (`// atajo:` en el código).
- La fila de la bandeja de aprovisionamiento no enlaza a la ficha del suscriptor (el contrato no trae el identificador).
- «Por activar» lista solo prospectos; un suscriptor activo con pendiente comercial se ve en la lista general y en la cola de red.

- `INSTALLATION_STATUSES` del portal es una lista fija de dos etapas; se revisa si cambia el pipeline (ola 3).
- El cierre automático del listener de MOD13 se atribuye en el historial al creador de la oportunidad y su auditoría con actor `network-worker` no se registra (previo a la fase).
- Quien edita los datos de un suscriptor provoca su activación sin `crm.subscribers.status_manage` cuando el servicio ya está aprovisionado (definido por R2).

## 5. No verificado y riesgo

- `network-execution-event.wiring.postgres.integration.spec.ts` falla en local por un privilegio del rol en la base `test`; pasa en CI (run 50855295628). Pendiente de CI, junto con G6.5 y la cobertura porcentual.
- Pantalla en navegador, WCAG del diálogo y E2E de los avisos de prospecto con API real.
- Portal y API de la ola deben desplegarse juntos.
