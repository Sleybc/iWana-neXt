import { MigrationInterface, QueryRunner } from 'typeorm';

/** Tabla de procedencia: ids de las asignaciones que creó la 237, para que `down()` borre solo esas. */
export const BACKFILL_TABLE_237 = 'access_template_backfill_237';

/**
 * Migración 237: asigna la plantilla estándar a los usuarios internos que nunca tuvieron una.
 *
 * La 119 solo asignó plantilla a usuarios ACTIVE; desde ADR-120 sin asignación el permiso efectivo
 * es vacío, así que quien se creó antes (p. ej. importados de UISP como INACTIVE o
 * PENDING_VERIFICATION) entraría sin permisos al activarse. Las altas nuevas ya la reciben.
 *
 * Alcance: usuario no borrado con rol interno (no ADMIN, SUBSCRIBER, PARTNER ni INVESTOR) y SIN
 * NINGUNA fila en `user_access_profiles`, activa o no: quien tuvo alguna se respeta porque un
 * administrador pudo retirársela a propósito. Sin filtro por estado: un inactivo recibe la
 * plantilla pero sigue sin poder entrar por su estado. Mismos valores que
 * `assignStandardTemplateWithin` (vigencia desde hoy en Bogotá, sin fin, activa). Idempotente: tras
 * la primera corrida el usuario ya tiene fila.
 *
 * Reversible: `down()` borra solo las asignaciones registradas en la tabla de procedencia (aunque
 * un administrador las haya cambiado después) y elimina la tabla.
 */
export class BackfillStandardTemplateAssignments2370000000237 implements MigrationInterface {
  name = 'BackfillStandardTemplateAssignments2370000000237';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${BACKFILL_TABLE_237} (
        assignment_id UUID        NOT NULL,
        tenant_id     UUID        NOT NULL,
        user_id       UUID        NOT NULL,
        profile_id    UUID        NOT NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_${BACKFILL_TABLE_237} PRIMARY KEY (assignment_id)
      )
    `);
    await queryRunner.query(`
      WITH inserted AS (
        INSERT INTO user_access_profiles (tenant_id, user_id, profile_id, valid_from, valid_to, is_active)
        SELECT u.tenant_id, u.id, p.id, (now() AT TIME ZONE 'America/Bogota')::date, NULL, true
          FROM users u
          JOIN LATERAL (
            SELECT ap.id
              FROM access_profiles ap
             WHERE ap.tenant_id = u.tenant_id
               AND ap.is_system = true
               AND ap.is_active = true
               AND ap.deleted_at IS NULL
               AND ap.standard_template_role = u.role
             ORDER BY ap.id
             LIMIT 1
          ) p ON true
         WHERE u.deleted_at IS NULL
           AND u.role NOT IN ('ADMIN', 'SUBSCRIBER', 'PARTNER', 'INVESTOR')
           AND NOT EXISTS (
             SELECT 1 FROM user_access_profiles uap
              WHERE uap.tenant_id = u.tenant_id AND uap.user_id = u.id
           )
        RETURNING id, tenant_id, user_id, profile_id
      )
      INSERT INTO ${BACKFILL_TABLE_237} (assignment_id, tenant_id, user_id, profile_id)
      SELECT id, tenant_id, user_id, profile_id FROM inserted
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM user_access_profiles
       WHERE id IN (SELECT assignment_id FROM ${BACKFILL_TABLE_237})
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS ${BACKFILL_TABLE_237}`);
  }
}
