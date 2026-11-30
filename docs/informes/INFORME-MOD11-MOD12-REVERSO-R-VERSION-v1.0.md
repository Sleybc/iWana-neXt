# Informe MOD11 ↔ MOD12 — R-VERSION: el cierre de OT ya no se descarta por versión

**Versión:** 1.0 · **Fecha:** 2026-11-30 · **Estado:** Aprobado (GO del bloque R-VERSION; reparación de datos autorizada por el CTO)

**Rama:** `main` · **SHA base:** `8a4c8149`. Dictamen sobre el árbol de trabajo. Lo generó una revisión de solo lectura del flujo consumo → reversa → respuesta tardía, que concluyó que la OT no puede quedar revertida con el stock aún descontado. El hallazgo colateral que se corrige aquí apareció en la escalada.

## Defecto

La proyección MOD11 descarta un evento de estado cuando su `aggregateVersion` no supera la última versión procesada del agregado. Los eventos de inventario se saltan ese filtro, pero se registraban en el inbox con el mismo consumidor y subían la marca de agua. Un `ExecutionOrderClosedV1` retrasado (por backoff, lease del relay o DLQ) se descartaba si antes se proyectaba un evento de inventario con su misma versión. Ese evento podía ser una reversa sobre la OT cerrada (no subía la versión) o un rescan (reemitía con la versión actual).

Al descartarse el cierre no se proyectaban la agenda ni la visita, y en una instalación no se encolaban ni el evento de red ni la captura de facturación. No había recuperación automática: el redrive borra `last_error` y no admite un segundo intento.

## Corrección

| Cambio | Archivo |
| --- | --- |
| Los eventos de inventario se deduplican en el consumidor `mod11-inventory-projection`; el filtro de orden solo lee `mod11-operation-projection` (mismo patrón que `mod11-dlq-terminal`). Sin migración. | `apps/worker/src/processors/execution-order-events.processor.ts:68-72`, `:350-385`, `:530` |
| `reverseItemUsage` sube la versión con `persistOrderOptimistically`, emite con la versión nueva y la devuelve en el recibo (`version`, ETag). La repetición idempotente devuelve la versión registrada. | `apps/api/src/modules/tasks/services/execution-orders.service.ts:349-353`, `:2210-2297`, `:4167-4176` |
| El rescan reemite consumo y reversa con la `aggregateVersion` del evento original del outbox; si ya se purgó, usa `orders.version`. | `apps/worker/src/services/execution-order-inventory-rescan.service.ts:118-150`, `:260-286` |

## Evidencia

| Prueba o gate | Resultado real |
| --- | --- |
| `execution-order-events.processor.spec.ts`: una prueba nueva, que falla con el consumidor anterior | 38/38 |
| `execution-order-inventory-rescan.service.spec.ts`: una prueba nueva, que falla con el rescan de HEAD | 8/8 |
| `execution-orders.task8.spec.ts`: dos pruebas nuevas; un ajuste exigido por el UPDATE de versión y otro por el campo `version` | 26/26 |
| `pnpm --filter @iwana/worker exec jest --maxWorkers=2 --no-cache` (gate del commit) | 32 suites, 364 tests, 0 skipped |
| `pnpm --filter @iwana/api exec jest src/modules/tasks --maxWorkers=2 --no-cache` (gate del commit) | 43 suites, 831 tests, 0 skipped |
| ESLint de los archivos tocados; `typecheck` de api y worker | salida 0 |
| `execution-order-events.version-collision.integration.spec.ts` (Postgres real) | **No ejecutada**: no hay base de pruebas local. Corre en el job de integración del worker en CI (`R0_3_REAL_DB=1`). |

## Despachos

| Rol | Encargo | Solicitado | Observado (transcript) |
| --- | --- | --- | --- |
| `sr-backend` | Versión de la reversa y del rescan, más comentarios | `opus` · `high` (§19: orden e idempotencia de eventos) | claude-opus-5-5 · high en las 99 respuestas |

La corrección del consumidor del inbox la hizo la sesión principal en modo ejecutor, antes de que se activara la regla de delegación.

## Atajos y riesgos

- Atajo, aún sin su comentario `// atajo:` en el código: la búsqueda del evento original en el rescan recorre el outbox del tenant sin índice por `aggregate_id` (hasta 100 pendientes por tanda). Si pesa, hará falta un índice en una migración tenant.
- Dos reversas simultáneas sobre líneas distintas de la misma OT devuelven ahora 409 `VERSION_CONFLICT` a la segunda, como cualquier otro comando. En el E2E RA-07, el 409 puede llegar con otro código.
- **Datos históricos (autorizado por el CTO):** [`scripts/repair-mod11-inbox-inventory-consumer.sql`](../../scripts/repair-mod11-inbox-inventory-consumer.sql) reetiqueta las filas de inventario del inbox y vuelve a publicar los eventos de estado descartados por la colisión. Deja fuera los eventos en DLQ, los pendientes y los recientes, y audita cada cambio en `audit_logs`. Por defecto solo ensaya. Para aplicar exige `-v apply=1 -v fix_deployed=1` y un backup previo. Ensayo en el estable (`tenant_iwana`, solo lectura): salida 0 y todos los conteos en 0; el entorno no tiene ninguna OT. La rama de aplicación solo se validó con `EXPLAIN`; nunca escribió.
- **El estable no tiene la corrección:** `iwana_worker_prod` e `iwana_api_prod` corren `7f0e31a2`, sin `mod11-inventory-projection`. Hay que desplegar antes de crear la primera OT con consumo de inventario.

Omitido: reparación de datos históricos y recaptura de facturación tras una reversa posterior al cierre (decisión de producto). No verificado: la SQL del rescan y la prueba de colisión contra Postgres real.
