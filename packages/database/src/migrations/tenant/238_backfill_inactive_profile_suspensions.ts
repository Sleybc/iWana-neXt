import { MigrationInterface, QueryRunner } from 'typeorm';

import { OLA2_230_CEILINGS, SUSPENSIONS_TABLE_230 } from './230_access_ola2_keys_suspensions';
import { OLA3_231_CEILINGS } from './231_access_inventory_billing_org_keys';
import { OLA4_232_CEILINGS } from './232_access_tasks_assurance_keys';
import { OLA5_233_CEILINGS } from './233_access_crm_keys';
import { OLA6_234_CEILINGS } from './234_access_commercial_keys';
import { OLA7_235_CEILINGS } from './235_access_governance_keys';
import { OLA8_236_CEILINGS } from './236_access_wfm_search_keys';

/** Tabla de procedencia: las suspensiones que creó la 238, para que `down()` borre solo esas. */
export const BACKFILL_TABLE_238 = 'access_suspension_backfill_238';

/** Techo de cada clave suspendible: la unión de los de la 230 a la 236 (los mismos que `SUSPENSION_CEILINGS` del API). */
export const SUSPENSION_CEILINGS_238: Readonly<Record<string, readonly string[]>> = {
  ...OLA2_230_CEILINGS,
  ...OLA3_231_CEILINGS,
  ...OLA4_232_CEILINGS,
  ...OLA5_233_CEILINGS,
  ...OLA6_234_CEILINGS,
  ...OLA7_235_CEILINGS,
  ...OLA8_236_CEILINGS,
};

/**
 * (tenant, usuario, clave) que la 238 suspende. Parámetros: `$1` claves y `$2` sus techos
 * (`rol,rol`, vacío si nadie). La consulta de solo lectura de `db:adr120:238-pending` usa este mismo texto.
 *
 * Una clave entra cuando el usuario la recibe solo por un camino inactivo (perfil o asignación
 * inactivos), su categoría no está en el techo y no hay suspensión previa. Si la recibe también por un
 * perfil activo se omite: ese caso ya lo decidieron la 230 a la 236 o el administrador al confirmar.
 */
export const SUSPENSION_238_CANDIDATES_SQL = `
  WITH ceiling AS (
    SELECT key, string_to_array(roles, ',') AS roles
      FROM unnest($1::text[], $2::text[]) AS rule(key, roles)
  )
  SELECT DISTINCT a.tenant_id, u.id AS user_id, app.permission_key
    FROM user_access_profiles a
    JOIN users u ON u.id = a.user_id
    JOIN access_profiles p ON p.id = a.profile_id AND p.deleted_at IS NULL
    JOIN access_profile_permissions app ON app.profile_id = p.id
    JOIN ceiling ON ceiling.key = app.permission_key
   WHERE (NOT a.is_active OR NOT p.is_active)
     AND u.deleted_at IS NULL AND u.role::text <> 'ADMIN'
     AND NOT (u.role::text = ANY(ceiling.roles))
     AND NOT EXISTS (
       SELECT 1
         FROM user_access_profiles a2
         JOIN access_profiles p2 ON p2.id = a2.profile_id AND p2.is_active AND p2.deleted_at IS NULL
         JOIN access_profile_permissions app2 ON app2.profile_id = p2.id
        WHERE a2.user_id = u.id AND a2.is_active AND app2.permission_key = app.permission_key)
     AND NOT EXISTS (
       SELECT 1 FROM ${SUSPENSIONS_TABLE_230} s
        WHERE s.tenant_id = a.tenant_id AND s.user_id = u.id AND s.permission_key = app.permission_key)`;

/** Parámetros de `SUSPENSION_238_CANDIDATES_SQL`. */
export function suspensionCandidatesParams238(): [string[], string[]] {
  const keys = Object.keys(SUSPENSION_CEILINGS_238);
  return [keys, keys.map((key) => SUSPENSION_CEILINGS_238[key]!.join(','))];
}

/**
 * Migración 238 (BL6-01): suspende las claves con techo que un usuario recibiría al reactivarse un
 * perfil o una asignación inactivos.
 *
 * La 230 a la 236 solo miraron perfiles y asignaciones activos, así que un perfil reactivado después
 * de migrar daba la clave sin que nadie la confirmara. Aquí se crea la misma suspensión D7.4 para
 * esos caminos inactivos; hoy no cambia ningún permiso efectivo, porque el camino sigue inactivo.
 * Idempotente: la segunda corrida no encuentra
 * candidatos porque ya hay suspensión.
 *
 * Reversible sin pérdida: `down()` borra solo las suspensiones registradas en la tabla de
 * procedencia y la elimina. Si el administrador ya confirmó alguna, su fila no existe y no hay nada
 * que borrar. No necesita la variable de entorno de guarda de `down()` destructivo.
 */
export class BackfillInactiveProfileSuspensions2380000000238 implements MigrationInterface {
  name = 'BackfillInactiveProfileSuspensions2380000000238';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${BACKFILL_TABLE_238} (
        tenant_id      UUID        NOT NULL,
        user_id        UUID        NOT NULL,
        permission_key VARCHAR(120) NOT NULL,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT pk_${BACKFILL_TABLE_238} PRIMARY KEY (tenant_id, user_id, permission_key)
      )
    `);
    await queryRunner.query(
      `WITH inserted AS (
         INSERT INTO ${SUSPENSIONS_TABLE_230} (tenant_id, user_id, permission_key)
         SELECT tenant_id, user_id, permission_key FROM (${SUSPENSION_238_CANDIDATES_SQL}) candidates
         ON CONFLICT DO NOTHING
         RETURNING tenant_id, user_id, permission_key
       )
       INSERT INTO ${BACKFILL_TABLE_238} (tenant_id, user_id, permission_key)
       SELECT tenant_id, user_id, permission_key FROM inserted`,
      suspensionCandidatesParams238(),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM ${SUSPENSIONS_TABLE_230} s
       USING ${BACKFILL_TABLE_238} b
       WHERE s.tenant_id = b.tenant_id AND s.user_id = b.user_id AND s.permission_key = b.permission_key
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS ${BACKFILL_TABLE_238}`);
  }
}
