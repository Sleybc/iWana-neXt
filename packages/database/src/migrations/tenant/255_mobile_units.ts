import { MigrationInterface, QueryRunner } from 'typeorm';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';
const MANAGE_KEY = 'inventory.mobile_units.manage';
const OWN_UNIT_KEY = 'inventory.own_unit.confirm';
const STOCK_MANAGE_KEY = 'inventory.stock.manage';

/** Claves nuevas (ADR-123 D8), con los mismos textos que `access-control.constants.ts`. */
export const MOBILE_UNITS_255_CATALOG: ReadonlyArray<
  readonly [key: string, moduleKey: string, action: string, description: string, purpose: string]
> = [
  [
    OWN_UNIT_KEY,
    'inventory',
    'own_unit.confirm',
    'Ver mi unidad móvil y confirmar lo que recibo',
    'Mostrar a cada integrante quiénes comparten su unidad móvil y registrar lo que confirma.',
  ],
  [
    MANAGE_KEY,
    'inventory',
    'mobile_units.manage',
    'Crear unidades móviles y gestionar sus integrantes',
    'Registrar qué personal integra cada unidad móvil y responde por lo que tiene.',
  ],
];

/** Claves por plantilla estándar. «Administrador general» recibe toda clave asignable (SR3-02). */
export const MOBILE_UNITS_255_TEMPLATE_ADDED: Readonly<Record<string, readonly string[]>> = {
  ADMIN: [OWN_UNIT_KEY, MANAGE_KEY],
  TECHNICIAN: [OWN_UNIT_KEY],
  CONTRACTOR: [OWN_UNIT_KEY],
  WAREHOUSE: [MANAGE_KEY],
};

/** Categorías con las que el API levanta la suspensión heredada de `inventory.stock.manage`. */
export const MOBILE_UNITS_255_CEILINGS: Readonly<Record<string, readonly string[]>> = {
  [MANAGE_KEY]: ['WAREHOUSE'],
};

const KEYS = MOBILE_UNITS_255_CATALOG.map(([key]) => key);

/**
 * Migración tenant 255 — unidades móviles (ADR-123, plan 2026-12-30 §1).
 *
 * - Seis tablas: integrantes, ausencias, relevos y sus líneas, confirmaciones y sus eventos.
 * - Triggers (D10): los eventos son de solo inserción salvo vaciar una nota una vez; una vigencia
 *   solo se cierra; en una baja no cambian quiénes respondían, la fecha, la hora ni el solicitante.
 * - Carga inicial: el responsable de cada bodega móvil activa queda como `LEAD` desde esta
 *   migración, con `opened_by_user_id` nulo. Se detiene, sin convertir nada, si hay bodegas de
 *   cuadrilla activas, sin responsable, con un responsable que no existe, o si alguien responde
 *   por dos.
 * - `handover_id` de un integrante es el relevo con el que entró; con cuál salió lo dicen las
 *   líneas del relevo.
 *
 * `down()` se niega si hay registros posteriores a la carga, salvo
 * `IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN=true`.
 */
export class MobileUnits2550000000255 implements MigrationInterface {
  name = 'MobileUnits2550000000255';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Primero el ALTER: su bloqueo impide que cambien las bodegas entre la revisión y la carga.
    await queryRunner.query(`
      ALTER TABLE stock_locations
        ADD COLUMN vehicle_asset_id UUID
          CONSTRAINT fk_stock_locations_vehicle_asset REFERENCES serialized_assets (id)
    `);
    await this.assertLoadable(queryRunner);
    await this.createTables(queryRunner);
    await this.createTriggers(queryRunner);
    await queryRunner.query(`
      INSERT INTO mobile_unit_members (tenant_id, location_id, user_id, role)
      SELECT tenant_id, id, responsible_ref_id, 'LEAD'
        FROM stock_locations
       WHERE type = 'MOBILE_TECHNICIAN' AND status = 'ACTIVE'
    `);
    await this.seedPermissions(queryRunner);
  }

  private async assertLoadable(queryRunner: QueryRunner): Promise<void> {
    const problems = (await queryRunner.query(`
      WITH active AS (
        SELECT l.code, l.type::text AS type, l.responsible_ref_id,
               u.id IS NOT NULL AND u.deleted_at IS NULL AS known,
               COUNT(*) OVER (PARTITION BY l.tenant_id, l.responsible_ref_id) AS units
          FROM stock_locations l
          LEFT JOIN users u ON u.tenant_id = l.tenant_id AND u.id = l.responsible_ref_id
         WHERE l.type IN ('MOBILE_TECHNICIAN', 'MOBILE_CREW') AND l.status = 'ACTIVE'
      ), flagged AS (
        SELECT code, CASE
                 WHEN type = 'MOBILE_CREW' THEN 'son de cuadrilla, un tipo que ya no se usa'
                 WHEN responsible_ref_id IS NULL THEN 'no tienen responsable'
                 WHEN NOT known THEN 'tienen un responsable que no existe o fue eliminado'
                 WHEN units > 1 THEN 'comparten el mismo responsable'
               END AS problem
          FROM active
      )
      SELECT problem, string_agg(code, ', ' ORDER BY code) AS codes
        FROM flagged WHERE problem IS NOT NULL GROUP BY problem ORDER BY problem
    `)) as Array<{ problem: string; codes: string }>;
    if (problems.length > 0) {
      throw new Error(
        'Migración 255: hay bodegas móviles activas que no se pueden cargar como unidades. ' +
          problems.map(({ problem, codes }) => `${codes}: ${problem}.`).join(' ') +
          ' Corrija o desactive esas bodegas antes de actualizar y vuelva a ejecutar la migración; no se cambió nada.',
      );
    }
  }

  private async createTables(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE mobile_unit_handovers (
        id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id          UUID        NOT NULL,
        location_id        UUID        NOT NULL REFERENCES stock_locations (id),
        status             VARCHAR(20) NOT NULL DEFAULT 'OPEN'
          CONSTRAINT chk_mobile_unit_handovers_status
            CHECK (status IN ('OPEN', 'CLOSED', 'CANCELLED')),
        next_lead_user_id  UUID        NOT NULL,
        opened_by_user_id  UUID        NOT NULL,
        opened_at          TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        closed_at          TIMESTAMPTZ,
        closed_by_user_id  UUID,
        cancelled_at          TIMESTAMPTZ,
        cancelled_by_user_id  UUID,
        cancel_reason         TEXT,
        CONSTRAINT chk_mobile_unit_handovers_closed
          CHECK (status <> 'CLOSED' OR num_nonnulls(closed_at, closed_by_user_id) = 2),
        CONSTRAINT chk_mobile_unit_handovers_cancelled
          CHECK (status <> 'CANCELLED' OR (num_nonnulls(cancelled_at, cancelled_by_user_id) = 2
            AND COALESCE(length(btrim(cancel_reason)) > 0, false)))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_mobile_unit_handovers_open
        ON mobile_unit_handovers (tenant_id, location_id) WHERE status = 'OPEN'
    `);
    await queryRunner.query(`
      CREATE INDEX idx_mobile_unit_handovers_location
        ON mobile_unit_handovers (tenant_id, location_id, opened_at)
    `);

    await queryRunner.query(`
      CREATE TABLE mobile_unit_members (
        id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id          UUID        NOT NULL,
        location_id        UUID        NOT NULL REFERENCES stock_locations (id),
        user_id            UUID        NOT NULL,
        role               VARCHAR(20) NOT NULL
          CONSTRAINT chk_mobile_unit_members_role CHECK (role IN ('LEAD', 'ASSISTANT')),
        started_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        ended_at           TIMESTAMPTZ,
        opened_by_user_id  UUID,
        closed_by_user_id  UUID,
        handover_id        UUID        REFERENCES mobile_unit_handovers (id),
        CONSTRAINT chk_mobile_unit_members_period CHECK (ended_at >= started_at)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_mobile_unit_members_open_person
        ON mobile_unit_members (tenant_id, user_id) WHERE ended_at IS NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_mobile_unit_members_open_lead
        ON mobile_unit_members (tenant_id, location_id) WHERE ended_at IS NULL AND role = 'LEAD'
    `);
    await queryRunner.query(`
      CREATE INDEX idx_mobile_unit_members_location
        ON mobile_unit_members (tenant_id, location_id, started_at)
    `);

    // Un técnico libre puede apoyar (R13): `home_location_id` admite nulo.
    await queryRunner.query(`
      CREATE TABLE mobile_unit_absences (
        id                        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id                 UUID        NOT NULL,
        user_id                   UUID        NOT NULL,
        kind                      VARCHAR(20) NOT NULL
          CONSTRAINT chk_mobile_unit_absences_kind CHECK (kind IN ('SUPPORT', 'AWAY')),
        home_location_id          UUID        REFERENCES stock_locations (id),
        host_location_id          UUID        REFERENCES stock_locations (id),
        started_at                TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        started_by_user_id        UUID        NOT NULL,
        expected_return_on        DATE        NOT NULL,
        start_contents            JSONB,
        end_contents              JSONB,
        end_requested_at          TIMESTAMPTZ,
        end_requested_by_user_id  UUID,
        ended_at                  TIMESTAMPTZ,
        ended_by_user_id          UUID,
        end_reason                TEXT,
        voided_at                 TIMESTAMPTZ,
        voided_by_user_id         UUID,
        void_reason               TEXT
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_mobile_unit_absences_open_person
        ON mobile_unit_absences (tenant_id, user_id) WHERE ended_at IS NULL AND voided_at IS NULL
    `);
    for (const side of ['home', 'host']) {
      await queryRunner.query(`
        CREATE INDEX idx_mobile_unit_absences_${side}
          ON mobile_unit_absences (tenant_id, ${side}_location_id)
      `);
    }

    await queryRunner.query(`
      CREATE TABLE mobile_unit_handover_lines (
        id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id            UUID        NOT NULL,
        handover_id          UUID        NOT NULL REFERENCES mobile_unit_handovers (id),
        line_kind            VARCHAR(20) NOT NULL
          CONSTRAINT chk_mobile_unit_handover_lines_kind
            CHECK (line_kind IN ('MEMBER_OUT', 'MEMBER_IN', 'ASSET', 'STOCK')),
        user_id              UUID,
        serialized_asset_id  UUID        REFERENCES serialized_assets (id),
        item_id              UUID        REFERENCES inventory_items (id),
        lot_id               UUID        REFERENCES stock_lots (id),
        condition            stock_balance_condition,
        expected_quantity    NUMERIC(12,2),
        counted_quantity     NUMERIC(12,2)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX idx_mobile_unit_handover_lines_handover
        ON mobile_unit_handover_lines (handover_id)
    `);

    await queryRunner.query(`
      CREATE TABLE mobile_unit_confirmations (
        id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id    UUID        NOT NULL,
        location_id  UUID        NOT NULL REFERENCES stock_locations (id),
        user_id      UUID        NOT NULL,
        subject      VARCHAR(20) NOT NULL
          CONSTRAINT chk_mobile_unit_confirmations_subject
            CHECK (subject IN ('DELIVERY', 'HANDOVER', 'SUPPORT_START', 'SUPPORT_END')),
        movement_id  UUID        REFERENCES stock_movements (id),
        handover_id  UUID        REFERENCES mobile_unit_handovers (id),
        absence_id   UUID        REFERENCES mobile_unit_absences (id),
        status       VARCHAR(20) NOT NULL DEFAULT 'PENDING'
          CONSTRAINT chk_mobile_unit_confirmations_status
            CHECK (status IN ('PENDING', 'ON_RETURN', 'CONFIRMED', 'DIFFERENCE',
              'CLOSED_WITHOUT', 'LEFT_UNCONFIRMED', 'VOIDED')),
        decided_at   TIMESTAMPTZ,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT chk_mobile_unit_confirmations_single_fact
          CHECK (num_nonnulls(movement_id, handover_id, absence_id) = 1),
        CONSTRAINT chk_mobile_unit_confirmations_delivery_open
          CHECK (NOT (subject = 'DELIVERY' AND status = 'CLOSED_WITHOUT'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_mobile_unit_confirmations_delivery
        ON mobile_unit_confirmations (tenant_id, movement_id, user_id)
        WHERE movement_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX idx_mobile_unit_confirmations_location_status
        ON mobile_unit_confirmations (tenant_id, location_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX idx_mobile_unit_confirmations_user_status
        ON mobile_unit_confirmations (tenant_id, user_id, status)
    `);

    await queryRunner.query(`
      CREATE TABLE mobile_unit_confirmation_events (
        id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id        UUID        NOT NULL,
        confirmation_id  UUID        NOT NULL REFERENCES mobile_unit_confirmations (id),
        actor_user_id    UUID        NOT NULL,
        action           VARCHAR(20) NOT NULL
          CONSTRAINT chk_mobile_unit_confirmation_events_action
            CHECK (action IN ('CONFIRM', 'DIFFERENCE', 'RESOLVE', 'CLOSE_WITHOUT', 'VOID',
              'LEAVE', 'RETURN')),
        note             TEXT,
        note_erased_at   TIMESTAMPTZ,
        session_jti      VARCHAR(64),
        occurred_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT chk_mobile_unit_confirmation_events_note
          CHECK (action NOT IN ('CLOSE_WITHOUT', 'VOID', 'RESOLVE', 'DIFFERENCE')
            OR COALESCE(length(btrim(note)) > 0, false) OR note_erased_at IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX idx_mobile_unit_confirmation_events_confirmation
        ON mobile_unit_confirmation_events (confirmation_id, occurred_at)
    `);

    await queryRunner.query(`
      ALTER TABLE inventory_write_offs
        ADD COLUMN occurred_on   DATE,
        ADD COLUMN occurred_time TIME,
        ADD COLUMN handover_id   UUID
          CONSTRAINT fk_inventory_write_offs_handover REFERENCES mobile_unit_handovers (id),
        ADD COLUMN responders    JSONB
    `);
  }

  private async createTriggers(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE FUNCTION reject_mobile_unit_event_mutation() RETURNS TRIGGER AS $fn$
      BEGIN
        IF TG_OP = 'UPDATE'
           AND OLD.note IS NOT NULL AND OLD.note_erased_at IS NULL
           AND NEW.note IS NULL AND NEW.note_erased_at IS NOT NULL
           AND (to_jsonb(NEW) - 'note' - 'note_erased_at')
             = (to_jsonb(OLD) - 'note' - 'note_erased_at') THEN
          RETURN NEW;
        END IF;
        RAISE EXCEPTION
          'El historial de confirmaciones es de solo escritura: % sobre %.% esta prohibido.',
          TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
          USING ERRCODE = 'insufficient_privilege';
      END;
      $fn$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_mobile_unit_confirmation_events_immutable
        BEFORE UPDATE OR DELETE ON mobile_unit_confirmation_events
        FOR EACH ROW EXECUTE FUNCTION reject_mobile_unit_event_mutation()
    `);

    await queryRunner.query(`
      CREATE FUNCTION reject_mobile_unit_member_mutation() RETURNS TRIGGER AS $fn$
      BEGIN
        IF TG_OP = 'UPDATE'
           AND OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL
           AND (to_jsonb(NEW) - 'ended_at' - 'closed_by_user_id')
             = (to_jsonb(OLD) - 'ended_at' - 'closed_by_user_id') THEN
          RETURN NEW;
        END IF;
        RAISE EXCEPTION
          'Una vigencia de unidad movil solo se puede cerrar: % sobre %.% esta prohibido.',
          TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
          USING ERRCODE = 'insufficient_privilege';
      END;
      $fn$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_mobile_unit_members_close_only
        BEFORE UPDATE OR DELETE ON mobile_unit_members
        FOR EACH ROW EXECUTE FUNCTION reject_mobile_unit_member_mutation()
    `);

    await queryRunner.query(`
      CREATE FUNCTION reject_write_off_evidence_mutation() RETURNS TRIGGER AS $fn$
      BEGIN
        IF (NEW.responders, NEW.occurred_on, NEW.occurred_time, NEW.requested_by_user_id,
            NEW.handover_id)
           IS DISTINCT FROM
           (OLD.responders, OLD.occurred_on, OLD.occurred_time, OLD.requested_by_user_id,
            OLD.handover_id) THEN
          RAISE EXCEPTION
            'Los responsables, la fecha, la hora, el solicitante y el relevo de una baja no cambian: % sobre %.% esta prohibido.',
            TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
      END;
      $fn$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER trg_inventory_write_offs_evidence
        BEFORE UPDATE ON inventory_write_offs
        FOR EACH ROW EXECUTE FUNCTION reject_write_off_evidence_mutation()
    `);
  }

  private async seedPermissions(queryRunner: QueryRunner): Promise<void> {
    const column = (index: 0 | 1 | 2 | 3 | 4) =>
      MOBILE_UNITS_255_CATALOG.map((entry) => entry[index]);
    await queryRunner.query(
      `INSERT INTO access_permission_catalog
         (tenant_id, permission_key, module_key, action, description, catalog_version,
          availability, personal_data, purpose, is_system, is_active)
       SELECT tenant.tenant_id, seed.key, seed.module_key, seed.action, seed.description,
              'MOD00_ACCESS_V2', 'ASSIGNABLE', true, seed.purpose, true, true
         FROM (SELECT DISTINCT tenant_id FROM access_permission_catalog) tenant
        CROSS JOIN unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
              AS seed(key, module_key, action, description, purpose)
       ON CONFLICT (tenant_id, permission_key) DO UPDATE
          SET module_key = EXCLUDED.module_key, action = EXCLUDED.action,
              description = EXCLUDED.description, catalog_version = EXCLUDED.catalog_version,
              availability = EXCLUDED.availability, personal_data = EXCLUDED.personal_data,
              purpose = EXCLUDED.purpose, is_system = true, is_active = true`,
      [column(0), column(1), column(2), column(3), column(4)],
    );
    for (const [role, keys] of Object.entries(MOBILE_UNITS_255_TEMPLATE_ADDED)) {
      await queryRunner.query(
        `INSERT INTO access_profile_permissions (tenant_id, profile_id, permission_key)
         SELECT p.tenant_id, p.id, seed.key
           FROM access_profiles p CROSS JOIN unnest($2::text[]) AS seed(key)
          WHERE p.is_system AND p.standard_template_role = $1 AND p.deleted_at IS NULL
         ON CONFLICT (tenant_id, profile_id, permission_key) DO NOTHING`,
        [role, [...keys]],
      );
    }
    // Quien tiene suspendida la gestión de inventario (ADR-120 D7.4) no gana las unidades.
    await queryRunner.query(
      `INSERT INTO access_permission_suspensions (tenant_id, user_id, permission_key)
       SELECT tenant_id, user_id, $1
         FROM access_permission_suspensions WHERE permission_key = $2
       ON CONFLICT DO NOTHING`,
      [MANAGE_KEY, STOCK_MANAGE_KEY],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
      const [found] = (await queryRunner.query(`
        SELECT EXISTS (SELECT 1 FROM mobile_unit_confirmations)
            OR EXISTS (SELECT 1 FROM mobile_unit_handovers)
            OR EXISTS (SELECT 1 FROM mobile_unit_absences)
            OR EXISTS (SELECT 1 FROM mobile_unit_members
                        WHERE opened_by_user_id IS NOT NULL OR ended_at IS NOT NULL)
            OR EXISTS (SELECT 1 FROM stock_locations WHERE vehicle_asset_id IS NOT NULL)
            OR EXISTS (SELECT 1 FROM inventory_write_offs
                        WHERE occurred_on IS NOT NULL OR responders IS NOT NULL) AS records,
          EXISTS (SELECT 1 FROM access_profile_permissions app
                    JOIN access_profiles p ON p.id = app.profile_id
                   WHERE app.permission_key IN ('${OWN_UNIT_KEY}', '${MANAGE_KEY}')
                     AND p.standard_template_role IS NULL) AS "ownProfiles"
      `)) as Array<{ records: boolean; ownProfiles: boolean }>;
      const reasons = [
        ...(found?.records ? ['registros de unidades móviles posteriores a la carga inicial'] : []),
        ...(found?.ownProfiles ? ['roles de empresa con los permisos de unidades móviles'] : []),
      ];
      if (reasons.length > 0) {
        throw new Error(
          `Migración 255: hay ${reasons.join(' y ')}, y down() los quitaría. ` +
            `Para continuar de forma destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
        );
      }
    }

    for (const table of [
      'access_permission_suspensions',
      'access_profile_permissions',
      'access_permission_catalog',
    ]) {
      await queryRunner.query(`DELETE FROM ${table} WHERE permission_key = ANY($1::text[])`, [
        KEYS,
      ]);
    }
    await queryRunner.query(
      `DROP TRIGGER trg_inventory_write_offs_evidence ON inventory_write_offs`,
    );
    await queryRunner.query(`DROP FUNCTION reject_write_off_evidence_mutation()`);
    await queryRunner.query(`
      ALTER TABLE inventory_write_offs
        DROP COLUMN responders, DROP COLUMN handover_id,
        DROP COLUMN occurred_time, DROP COLUMN occurred_on
    `);
    for (const table of [
      'mobile_unit_confirmation_events',
      'mobile_unit_confirmations',
      'mobile_unit_handover_lines',
      'mobile_unit_absences',
      'mobile_unit_members',
      'mobile_unit_handovers',
    ]) {
      await queryRunner.query(`DROP TABLE ${table}`);
    }
    await queryRunner.query(`DROP FUNCTION reject_mobile_unit_event_mutation()`);
    await queryRunner.query(`DROP FUNCTION reject_mobile_unit_member_mutation()`);
    await queryRunner.query(`ALTER TABLE stock_locations DROP COLUMN vehicle_asset_id`);
  }
}
