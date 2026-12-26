import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migracion 245: siembra la categoria `CPE` «Equipos de cliente» en cada tenant.
 *
 * `INSTALACION_ESTANDAR` (131) exige material de esa categoria y la 052 solo crea categorias
 * desde productos existentes: una empresa nueva no la tenia y no podia registrar el equipo.
 *
 * - Si el tenant ya tiene el codigo `CPE`, no toca nada, ni su nombre ni su estado.
 * - Prefijo de SKU y nombre libres y deterministas, sin cambiar los existentes.
 * - `down()` borra solo la fila sembrada aqui y falla si ya tiene productos.
 */
export class SeedInstallationEquipmentCategory2450000000245 implements MigrationInterface {
  name = 'SeedInstallationEquipmentCategory2450000000245';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $migration$
      DECLARE
        tenant_schema       TEXT := current_schema();
        canonical_tenant_id UUID;
        tenant_count        INTEGER;
        free_prefix         TEXT;
        free_name           TEXT;
        attempt             INTEGER := 1;
      BEGIN
        IF tenant_schema IS NULL
           OR tenant_schema !~ '^tenant_[a-z][a-z0-9_]{0,54}$'
        THEN
          RAISE EXCEPTION
            'La migracion 245 solo puede ejecutarse sobre un schema tenant valido; schema actual: %',
            tenant_schema;
        END IF;

        PERFORM set_config('search_path', quote_ident(tenant_schema), true);

        SELECT COUNT(*)
        INTO tenant_count
        FROM public.tenants
        WHERE schema_name = tenant_schema;

        IF tenant_count <> 1 THEN
          RAISE EXCEPTION
            'Se esperaba exactamente un tenant canonico para el schema %, encontrados: %',
            tenant_schema,
            tenant_count;
        END IF;

        SELECT id
        INTO canonical_tenant_id
        FROM public.tenants
        WHERE schema_name = tenant_schema;

        IF EXISTS (
          SELECT 1 FROM inventory_categories
          WHERE tenant_id = canonical_tenant_id AND code = 'CPE'
        ) THEN
          RETURN;
        END IF;

        SELECT candidate.prefix
        INTO free_prefix
        FROM (
          SELECT 'CPE' AS prefix, 0 AS position
          UNION ALL
          SELECT 'CP' || n, n FROM generate_series(1, 9) AS n
          UNION ALL
          SELECT 'C' || n, n FROM generate_series(10, 99) AS n
        ) AS candidate
        WHERE NOT EXISTS (
          SELECT 1 FROM inventory_categories
          WHERE tenant_id = canonical_tenant_id AND code_prefix = candidate.prefix
        )
        ORDER BY candidate.position
        LIMIT 1;

        free_name := 'Equipos de cliente';
        WHILE EXISTS (
          SELECT 1 FROM inventory_categories
          WHERE tenant_id = canonical_tenant_id AND lower(btrim(name)) = lower(free_name)
        ) LOOP
          free_name := 'Equipos de cliente (instalación'
            || CASE WHEN attempt = 1 THEN '' ELSE ' ' || attempt END || ')';
          attempt := attempt + 1;
        END LOOP;

        INSERT INTO inventory_categories (
          id, tenant_id, code, code_prefix, name, description, status, sort_order
        )
        VALUES (
          md5(concat_ws(chr(31), 'iwana', 'migration-245', canonical_tenant_id::TEXT))::UUID,
          canonical_tenant_id,
          'CPE',
          free_prefix,
          free_name,
          'Equipos que el técnico instala y registra en el sitio del cliente',
          'ACTIVE',
          0
        );
      END
      $migration$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $rollback$
      DECLARE
        tenant_schema TEXT := current_schema();
        seeded_id     UUID;
        product_count INTEGER;
      BEGIN
        IF tenant_schema IS NULL
           OR tenant_schema !~ '^tenant_[a-z][a-z0-9_]{0,54}$'
        THEN
          RAISE EXCEPTION
            'El rollback de la migracion 245 solo puede ejecutarse sobre un schema tenant valido; schema actual: %',
            tenant_schema;
        END IF;

        PERFORM set_config('search_path', quote_ident(tenant_schema), true);

        SELECT md5(concat_ws(chr(31), 'iwana', 'migration-245', id::TEXT))::UUID
        INTO seeded_id
        FROM public.tenants
        WHERE schema_name = tenant_schema;

        IF seeded_id IS NULL THEN
          RAISE EXCEPTION
            'El rollback de la migracion 245 no encontro tenant canonico para el schema %',
            tenant_schema;
        END IF;

        SELECT COUNT(*)
        INTO product_count
        FROM inventory_items
        WHERE category_id = seeded_id;

        IF product_count > 0 THEN
          RAISE EXCEPTION
            'Rollback de la migracion 245 bloqueado en %: la categoria de equipos de cliente ya tiene % producto(s). Pasalos a otra categoria antes de revertir.',
            tenant_schema,
            product_count;
        END IF;

        DELETE FROM inventory_categories WHERE id = seeded_id;
      END
      $rollback$;
    `);
  }
}
