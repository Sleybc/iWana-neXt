-- MOD05 M-2 · Contratos cuya copia del plan no coincide con la tarifa del catálogo (riesgo 299).
-- SOLO LECTURA. Ejecutar con el rol `iwana_readonly` (postgres-dev) o con psql en una base de dev.
-- Compara el precio de `plan_snapshot_json` con la tarifa de `catalog_price_history` vigente en
-- `plan_snapshot_json.snapshotAt` (respaldo `contracts.created_at`) para el segmento del suscriptor. Sin PII: ids, estados, segmentos y precios.
-- Motivos: SIN_PRECIO_EN_COPIA · SIN_TARIFA_EN_CATALOGO · PRECIO_DISTINTO ·
--          IMPORTADO_UISP_PRECIO_DISTINTO (ADR-110: el importado conserva su precio individual).

\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;

SELECT current_setting('transaction_read_only') = 'on' AS safe_readonly_context
\gset

\if :safe_readonly_context
\else
  \echo 'ABORTADO: se requiere una transacción READ ONLY.'
  \quit
\endif

-- Una sola consulta con un UNION ALL por schema de tenant (los nombres se validan y se citan con %I).
SELECT COALESCE(string_agg(
  format($scan$
    SELECT %L::text AS tenant, c.id::text AS contract_id, c.status::text AS status,
           s.customer_segment::text AS subscriber_segment,
           p.price_text AS snapshot_price, e.base_price::text AS expected_price,
           CASE
             WHEN p.price_text IS NULL OR p.price_text !~ '^\d+(\.\d+)?$' THEN 'SIN_PRECIO_EN_COPIA'
             WHEN e.base_price IS NULL THEN 'SIN_TARIFA_EN_CATALOGO'
             WHEN c.plan_snapshot_json->>'importedFrom' = 'UISP' THEN 'IMPORTADO_UISP_PRECIO_DISTINTO'
             ELSE 'PRECIO_DISTINTO'
           END AS reason
      FROM %I.contracts c
      JOIN %I.subscribers s ON s.id = c.subscriber_id AND s.tenant_id = c.tenant_id
      CROSS JOIN LATERAL (
        SELECT COALESCE(c.plan_snapshot_json->>'monthlyPrice', c.plan_snapshot_json->>'basePrice') AS price_text
      ) p
      CROSS JOIN LATERAL (
        SELECT CASE WHEN c.plan_snapshot_json->>'snapshotAt' ~ '^\d{4}-\d{2}-\d{2}T'
                    THEN (c.plan_snapshot_json->>'snapshotAt')::timestamptz
                    ELSE c.created_at END AS at
      ) t
      LEFT JOIN LATERAL (
        SELECT h.base_price
          FROM %I.catalog_price_history h
         WHERE h.item_id::text = c.plan_id AND h.tenant_id = c.tenant_id
           AND h.customer_segment = s.customer_segment::text
           AND h.valid_from <= t.at
           AND (h.valid_to IS NULL OR h.valid_to > t.at)
         ORDER BY h.valid_from DESC LIMIT 1
      ) e ON true
     WHERE c.deleted_at IS NULL
       AND (p.price_text IS NULL OR p.price_text !~ '^\d+(\.\d+)?$'
            OR e.base_price IS NULL
            OR CASE WHEN p.price_text ~ '^\d+(\.\d+)?$' THEN p.price_text::numeric END <> e.base_price)
  $scan$, tenant.schema_name, tenant.schema_name, tenant.schema_name, tenant.schema_name),
  E'\n  UNION ALL\n'), 'SELECT NULL::text AS tenant, NULL::text AS contract_id, NULL::text AS status, NULL::text AS subscriber_segment, NULL::text AS snapshot_price, NULL::text AS expected_price, NULL::text AS reason WHERE false') || E'\n  ORDER BY 1, 3, 2' AS drift_query
FROM public.tenants AS tenant
WHERE tenant.schema_name ~ '^tenant_[a-z][a-z0-9_]{0,54}$'
  AND to_regclass(format('%I.contracts', tenant.schema_name)) IS NOT NULL
  AND to_regclass(format('%I.catalog_price_history', tenant.schema_name)) IS NOT NULL
\gexec

COMMIT;
