-- Reparación MOD11 · inbox de la proyección operativa contaminado por eventos de inventario.
--
-- Qué hace, por cada tenant activo (public.tenants con deleted_at IS NULL y status distinto
-- de MARKED_FOR_DELETION, schema validado como isValidSchemaName de @iwana/db):
--   1. Clasifica las filas del inbox con consumer 'mod11-operation-projection' que son de
--      inventario: solicitudes (event_id del outbox de InventoryConsumptionRequestedV2 e
--      InventoryConsumptionReversalRequestedV1) y respuestas de MOD12 (UUIDv5 determinista
--      del requestId, igual que deterministicUuidV5 de inventory-execution-request.processor).
--      Las reetiqueta a 'mod11-inventory-projection'; si esa fila ya existe, borra la vieja.
--   2. Detecta los eventos de estado descartados por la colisión con la marca de agua y los
--      re-publica como lo hace redriveEvent (published_at=NULL, available_at=NOW(),
--      lease_until=NULL, attempt_count+1), para que el relay y la proyección corregida los
--      apliquen por el camino normal. No toca eventos en DLQ, pendientes ni recientes.
--   3. Deja una fila de audit_logs por cada cambio, con request_id = id de la corrida.
--   Sin PII: solo UUIDs, tipos de evento, versiones, fechas y conteos.
--
-- Requisitos previos (OBLIGATORIOS para aplicar):
--   - La corrección del worker (consumidor 'mod11-inventory-projection') debe estar desplegada.
--     SQL no puede probarlo: la columna fix_evidence cuenta filas con ese consumidor, que solo
--     escribe el worker corregido, pero 0 no significa "no desplegado" si no hubo inventario.
--     Por eso la aplicación exige además -v fix_deployed=1 como declaración del operador.
--   - Backup de cada tenant afectado: pnpm db:backup:tenant --tenant <uuid|slug>
--   - pgcrypto en el schema public (migración public 001_create_public_schema.ts:23).
--     No se usa uuid-ossp: ninguna migración del repo la crea.
--
-- Ensayo (por defecto; solo informa y termina cada tenant con ROLLBACK):
--   docker exec -i <contenedor> sh -c 'PGOPTIONS="-c default_transaction_read_only=on" \
--     psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -f -' < scripts/repair-mod11-inbox-inventory-consumer.sql
--
-- Aplicación (una transacción por tenant; si un tenant falla, psql se detiene, ese tenant
-- queda sin cambios y los anteriores ya quedaron confirmados):
--   ... psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -v apply=1 -v fix_deployed=1 -f - < ...
--   Opcional: -v min_age='1 hour' (antigüedad mínima de published_at para considerar perdido
--   un evento y no uno aún en cola o reintentándose; por defecto 1 hour).
--
-- Vuelta atrás:
--   - Antes de que el relay los recoja (segundos): restaurar published_at y attempt_count
--     desde audit_logs.old_value de action 'execution_event.repair_republish' de la corrida.
--     Una vez proyectados, los efectos (agenda, tarea, red, facturación) no se deshacen por SQL.
--   - Reetiquetado: volver consumer a 'mod11-operation-projection' con los entity_id de action
--     'execution_event.repair_inbox_relabel'; filas borradas: reinsertarlas desde old_value de
--     'execution_event.repair_inbox_delete_duplicate'. Ambas cosas reintroducen el defecto.
--   - Total: pnpm db:restore:tenant con el backup previo.

\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply 0
\endif
\if :{?fix_deployed}
\else
  \set fix_deployed 0
\endif
\if :{?min_age}
\else
  \set min_age '1 hour'
\endif

SELECT (:'apply' = '1') AS apply_mode,
       (:'fix_deployed' = '1') AS fix_ack,
       current_setting('default_transaction_read_only') = 'on' AS session_read_only,
       to_regprocedure('public.digest(bytea,text)') IS NOT NULL AS has_pgcrypto,
       :'min_age'::interval AS min_age,
       gen_random_uuid() AS run_id
\gset

\if :has_pgcrypto
\else
  \echo 'ABORTADO: falta pgcrypto en public (public.digest). Ver migración public 001.'
  \quit
\endif

\if :apply_mode
  \if :fix_ack
  \else
    \echo 'ABORTADO: -v apply=1 exige -v fix_deployed=1 (worker con mod11-inventory-projection desplegado).'
    \quit
  \endif
  \if :session_read_only
    \echo 'ABORTADO: -v apply=1 con default_transaction_read_only=on. Quita PGOPTIONS.'
    \quit
  \endif
  \echo 'MODO APLICACIÓN · run_id' :'run_id'
\else
  \echo 'MODO ENSAYO · cada tenant termina con ROLLBACK · run_id' :'run_id'
\endif

-- Tenants activos y motivo de exclusión de los que no se recorren.
SELECT t.id AS tenant_id,
       t.schema_name,
       CASE
         WHEN t.schema_name !~ '^tenant_[a-z][a-z0-9_]{0,54}$' THEN 'OMITIDO: schema inválido'
         WHEN to_regclass(format('%I.execution_order_inbox_events', t.schema_name)) IS NULL
           OR to_regclass(format('%I.execution_order_outbox_events', t.schema_name)) IS NULL
           OR to_regclass(format('%I.execution_order_item_usage', t.schema_name)) IS NULL
           OR to_regclass(format('%I.execution_order_item_usage_reversals', t.schema_name)) IS NULL
           OR to_regclass(format('%I.audit_logs', t.schema_name)) IS NULL
           THEN 'OMITIDO: faltan tablas MOD11'
         ELSE 'SE RECORRE'
       END AS decision
  FROM public.tenants t
 WHERE t.deleted_at IS NULL
   AND t.status::text <> 'MARKED_FOR_DELETION'
 ORDER BY t.schema_name;

-- Genera y ejecuta (\gexec) las sentencias de cada tenant, en orden.
-- Toda consulta de tenant es relativa al search_path fijado con SET LOCAL.
WITH params AS (
  SELECT (:'apply' = '1') AS apply_mode,
         :'min_age'::text AS min_age,
         :'run_id'::text AS run_id
),
tpl AS (
  SELECT $detect$
WITH inbox_op AS (
  SELECT i.id, i.event_id, i.aggregate_id, i.aggregate_version, i.processed_at, i.created_at
    FROM execution_order_inbox_events i
   WHERE i.tenant_id = __TENANT_ID__ AND i.consumer = 'mod11-operation-projection'
),
request_events AS (
  SELECT o.event_id, o.payload
    FROM execution_order_outbox_events o
   WHERE o.tenant_id = __TENANT_ID__
     AND o.event_type IN ('InventoryConsumptionRequestedV2', 'InventoryConsumptionReversalRequestedV1')
),
-- Nombres que MOD12 usa para el eventId de su respuesta: requestId (consumo) o
-- 'reversal:'||requestId (reversión). Se toman del modelo y del payload de cada solicitud.
response_names AS (
  SELECT u.inventory_request_id::text AS name FROM execution_order_item_usage u
   WHERE u.tenant_id = __TENANT_ID__ AND u.inventory_request_id IS NOT NULL
  UNION SELECT 'reversal:' || r.reversal_request_id::text FROM execution_order_item_usage_reversals r
   WHERE r.tenant_id = __TENANT_ID__ AND r.reversal_request_id IS NOT NULL
  UNION SELECT re.payload ->> 'inventoryRequestId' FROM request_events re
   WHERE re.payload ->> 'reversalRequestId' IS NULL AND re.payload ->> 'inventoryRequestId' IS NOT NULL
  UNION SELECT 'reversal:' || (re.payload ->> 'reversalRequestId') FROM request_events re
   WHERE re.payload ->> 'reversalRequestId' IS NOT NULL
),
-- UUIDv5 (namespace URL 6ba7b811-9dad-11d1-80b4-00c04fd430c8) con pgcrypto; equivale a
-- deterministicUuidV5 de inventory-execution-request.processor.ts.
inv_ids AS (
  SELECT re.event_id FROM request_events re
  UNION
  SELECT encode(set_byte(set_byte(h.b, 6, (get_byte(h.b, 6) & 15) | 80),
                         8, (get_byte(h.b, 8) & 63) | 128), 'hex')::uuid
    FROM response_names n
   CROSS JOIN LATERAL (
     SELECT substring(public.digest(decode('6ba7b8119dad11d180b400c04fd430c8', 'hex')
                                    || convert_to(n.name, 'UTF8'), 'sha1') FROM 1 FOR 16) AS b
   ) h
),
state_ids AS (
  SELECT o.event_id FROM execution_order_outbox_events o
   WHERE o.tenant_id = __TENANT_ID__
     AND o.event_type NOT IN ('InventoryConsumptionRequestedV2', 'InventoryConsumptionReversalRequestedV1')
),
classified AS (
  SELECT i.*,
         i.event_id IN (SELECT event_id FROM inv_ids) AS is_inv,
         i.event_id IN (SELECT event_id FROM state_ids) AS is_state,
         EXISTS (SELECT 1 FROM execution_order_inbox_events d
                  WHERE d.tenant_id = __TENANT_ID__ AND d.consumer = 'mod11-inventory-projection'
                    AND d.event_id = i.event_id) AS has_inventory_row
    FROM inbox_op i
),
-- Marca limpia (filas no clasificadas como inventario cuentan como estado: conservador)
-- y marca de inventario, sobre filas procesadas, por agregado.
marks AS (
  SELECT aggregate_id,
         max(aggregate_version) FILTER (WHERE NOT is_inv) AS state_mark,
         max(aggregate_version) FILTER (WHERE is_inv) AS inv_mark
    FROM classified WHERE processed_at IS NOT NULL
   GROUP BY aggregate_id
),
-- Eventos de estado sin ninguna fila del consumidor operativo y tapados SOLO por inventario:
-- versión > marca limpia (excluye fuera de orden legítimo, p. ej. Started tras Closed) y
-- <= marca de inventario. Agregado sin filas de estado: marca limpia = 0.
candidates AS (
  SELECT o.event_id, o.event_type, o.aggregate_id, o.aggregate_version, o.occurred_at,
         o.published_at, o.attempt_count, o.last_error IS NOT NULL AS outbox_error,
         coalesce(m.state_mark, 0) AS state_mark, m.inv_mark,
         EXISTS (SELECT 1 FROM execution_order_inbox_events k
                  WHERE k.tenant_id = __TENANT_ID__ AND k.consumer = 'mod11-dlq-terminal'
                    AND k.event_id = o.event_id AND k.last_error IS NOT NULL) AS dlq_marker
    FROM execution_order_outbox_events o
    JOIN marks m ON m.aggregate_id = o.aggregate_id
   WHERE o.tenant_id = __TENANT_ID__
     AND o.event_type NOT IN ('InventoryConsumptionRequestedV2', 'InventoryConsumptionReversalRequestedV1')
     AND m.inv_mark IS NOT NULL
     AND o.aggregate_version > coalesce(m.state_mark, 0)
     AND o.aggregate_version <= m.inv_mark
     AND NOT EXISTS (SELECT 1 FROM inbox_op i WHERE i.event_id = o.event_id)
),
judged AS (
  SELECT c.*,
         CASE
           WHEN c.outbox_error OR c.dlq_marker THEN 'EXCLUIDO_DLQ'
           WHEN c.published_at IS NULL THEN 'EXCLUIDO_PENDIENTE'
           WHEN c.published_at > NOW() - __MIN_AGE__ THEN 'EXCLUIDO_RECIENTE'
           ELSE 'PERDIDO'
         END AS verdict,
         CASE WHEN c.event_type IN ('ExecutionOrderClosedV1', 'ExecutionOrderCancelledV1',
                                    'ExecutionOrderAnnulledV1')
              THEN 'TERMINAL' ELSE 'OTRO' END AS grp
    FROM candidates c
),
lost AS (SELECT * FROM judged WHERE verdict = 'PERDIDO')
$detect$ AS detect
),
tenants AS (
  SELECT t.id, t.schema_name
    FROM public.tenants t
   WHERE t.deleted_at IS NULL
     AND t.status::text <> 'MARKED_FOR_DELETION'
     AND t.schema_name ~ '^tenant_[a-z][a-z0-9_]{0,54}$'
     AND to_regclass(format('%I.execution_order_inbox_events', t.schema_name)) IS NOT NULL
     AND to_regclass(format('%I.execution_order_outbox_events', t.schema_name)) IS NOT NULL
     AND to_regclass(format('%I.execution_order_item_usage', t.schema_name)) IS NOT NULL
     AND to_regclass(format('%I.execution_order_item_usage_reversals', t.schema_name)) IS NOT NULL
     AND to_regclass(format('%I.audit_logs', t.schema_name)) IS NOT NULL
),
bound AS (
  SELECT t.id, t.schema_name, p.apply_mode, p.run_id,
         replace(replace(tpl.detect,
           '__TENANT_ID__', quote_literal(t.id::text) || '::uuid'),
           '__MIN_AGE__', quote_literal(p.min_age) || '::interval') AS detect
    FROM tenants t CROSS JOIN params p CROSS JOIN tpl
),
stmts AS (
  SELECT b.schema_name, 1 AS step,
         CASE WHEN b.apply_mode THEN 'BEGIN' ELSE 'BEGIN TRANSACTION READ ONLY' END AS stmt
    FROM bound b
  UNION ALL
  SELECT b.schema_name, 2, format('SET LOCAL search_path TO %I', b.schema_name) FROM bound b
  UNION ALL
  -- Congela relay y proyección durante la reparación para que detección y cambio vean lo mismo.
  SELECT b.schema_name, 3, 'SET LOCAL lock_timeout = ''5s''' FROM bound b WHERE b.apply_mode
  UNION ALL
  SELECT b.schema_name, 4,
         'LOCK TABLE execution_order_outbox_events, execution_order_inbox_events IN EXCLUSIVE MODE'
    FROM bound b WHERE b.apply_mode
  UNION ALL
  SELECT b.schema_name, 5, b.detect || format($q$
SELECT %L AS tenant_schema,
       (SELECT count(*) FROM classified) AS inbox_op_total,
       (SELECT count(*) FROM classified WHERE is_inv AND NOT has_inventory_row) AS to_relabel,
       (SELECT count(*) FROM classified WHERE is_inv AND has_inventory_row) AS to_delete_duplicate,
       (SELECT count(*) FROM classified WHERE is_state) AS inbox_state,
       (SELECT count(*) FROM classified WHERE NOT is_inv AND NOT is_state) AS unclassified,
       (SELECT count(*) FROM lost WHERE grp = 'TERMINAL') AS lost_terminal,
       (SELECT count(*) FROM lost WHERE grp = 'OTRO') AS lost_other,
       (SELECT count(*) FROM judged WHERE verdict = 'EXCLUIDO_DLQ') AS excluded_dlq,
       (SELECT count(*) FROM judged WHERE verdict = 'EXCLUIDO_PENDIENTE') AS excluded_pending,
       (SELECT count(*) FROM judged WHERE verdict = 'EXCLUIDO_RECIENTE') AS excluded_recent,
       (SELECT count(*) FROM execution_order_inbox_events
         WHERE consumer = 'mod11-inventory-projection') AS fix_evidence$q$, b.schema_name)
    FROM bound b
  UNION ALL
  SELECT b.schema_name, 6, b.detect || $q$
SELECT verdict, grp, event_type, event_id, aggregate_id, aggregate_version, occurred_at,
       published_at, state_mark, inv_mark AS covered_by_inventory_version
  FROM judged ORDER BY verdict, grp, aggregate_id, aggregate_version$q$
    FROM bound b
  UNION ALL
  SELECT b.schema_name, 7, b.detect || format($q$,
rep AS (
  UPDATE execution_order_outbox_events o
     SET published_at = NULL, available_at = NOW(), lease_until = NULL,
         attempt_count = o.attempt_count + 1
    FROM lost l
   WHERE o.tenant_id = %1$L::uuid AND o.event_id = l.event_id
     AND o.published_at IS NOT NULL AND o.last_error IS NULL
  RETURNING o.event_id, o.event_type, o.aggregate_id, o.aggregate_version, o.attempt_count,
            l.published_at AS old_published_at, l.inv_mark
),
rel AS (
  UPDATE execution_order_inbox_events i
     SET consumer = 'mod11-inventory-projection'
    FROM classified c
   WHERE i.id = c.id AND c.is_inv AND NOT c.has_inventory_row
  RETURNING i.id, i.event_id, i.aggregate_id, i.aggregate_version, i.processed_at
),
del AS (
  DELETE FROM execution_order_inbox_events i
   USING classified c
   WHERE i.id = c.id AND c.is_inv AND c.has_inventory_row
  RETURNING i.id, i.event_id, i.aggregate_id, i.aggregate_version, i.processed_at, i.created_at
),
aud AS (
  INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, entity_id,
                          old_value, new_value, request_id)
  SELECT %1$L::uuid, NULL::uuid, 'execution_event.repair_republish', 'ExecutionOrderOutboxEvent',
         r.event_id::text,
         jsonb_build_object('publishedAt', r.old_published_at, 'attemptCount', r.attempt_count - 1),
         jsonb_build_object('eventType', r.event_type, 'aggregateId', r.aggregate_id,
                            'aggregateVersion', r.aggregate_version,
                            'coveredByInventoryVersion', r.inv_mark,
                            'attemptCount', r.attempt_count,
                            'reason', 'MOD11_INVENTORY_WATERMARK_COLLISION'),
         %2$L
    FROM rep r
  UNION ALL
  SELECT %1$L::uuid, NULL::uuid, 'execution_event.repair_inbox_relabel', 'ExecutionOrderInboxEvent',
         x.id::text,
         jsonb_build_object('consumer', 'mod11-operation-projection', 'eventId', x.event_id),
         jsonb_build_object('consumer', 'mod11-inventory-projection', 'eventId', x.event_id,
                            'aggregateId', x.aggregate_id, 'aggregateVersion', x.aggregate_version),
         %2$L
    FROM rel x
  UNION ALL
  SELECT %1$L::uuid, NULL::uuid, 'execution_event.repair_inbox_delete_duplicate',
         'ExecutionOrderInboxEvent', d.id::text,
         jsonb_build_object('consumer', 'mod11-operation-projection', 'eventId', d.event_id,
                            'aggregateId', d.aggregate_id, 'aggregateVersion', d.aggregate_version,
                            'processedAt', d.processed_at, 'createdAt', d.created_at),
         NULL::jsonb, %2$L
    FROM del d
  RETURNING action
)
SELECT action, count(*) AS rows_changed FROM aud GROUP BY action ORDER BY action$q$,
         b.id, b.run_id)
    FROM bound b WHERE b.apply_mode
  UNION ALL
  SELECT b.schema_name, 8, CASE WHEN b.apply_mode THEN 'COMMIT' ELSE 'ROLLBACK' END FROM bound b
)
SELECT stmt FROM stmts ORDER BY schema_name, step
\gexec
