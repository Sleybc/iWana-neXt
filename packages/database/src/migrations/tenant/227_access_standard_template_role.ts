import { MigrationInterface, QueryRunner } from 'typeorm';

/** Plantilla canónica de cada categoría (constante `MOD00_ACCESS_V2_SYSTEM_ROLE_TEMPLATES`). */
const STANDARD_TEMPLATES: ReadonlyArray<readonly [string, string]> = [
  ['Administrador general', 'ADMIN'],
  ['Acceso estándar NOC', 'NOC'],
  ['Acceso estándar Soporte', 'SUPPORT'],
  ['Acceso estándar Comercial', 'SALES'],
  ['Acceso estándar Técnico', 'TECHNICIAN'],
  ['Acceso estándar Contable', 'ACCOUNTANT'],
  ['Acceso estándar RRHH', 'HR'],
  ['Acceso estándar Contratista', 'CONTRACTOR'],
  ['Acceso estándar Auditoría', 'AUDITOR'],
];

/**
 * Migración tenant 227 — clave estable de las plantillas estándar (ADR-120 D2, RF-ACC-26, SR-5).
 *
 * `access_profiles.standard_template_role` dice qué categoría recibe la plantilla al alta y al
 * cambiar de categoría. El sistema la busca por esta clave y `is_system`, nunca por el nombre.
 * Solo un perfil de sistema la lleva, y como mucho uno vigente por categoría.
 *
 * El relleno usa el nombre canónico una única vez, aquí. `down()` borra la columna: es un dato
 * derivado, `up()` lo reconstruye igual.
 */
export class AccessStandardTemplateRole2270000000227 implements MigrationInterface {
  name = 'AccessStandardTemplateRole2270000000227';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE access_profiles
        ADD COLUMN IF NOT EXISTS standard_template_role VARCHAR(30),
        DROP CONSTRAINT IF EXISTS ck_access_profiles_standard_template_system,
        ADD CONSTRAINT ck_access_profiles_standard_template_system
          CHECK (standard_template_role IS NULL OR is_system)
    `);
    await queryRunner.query(
      `UPDATE access_profiles profile
          SET standard_template_role = seed.role
         FROM unnest($1::text[], $2::text[]) AS seed(name, role)
        WHERE profile.is_system = true
          AND profile.deleted_at IS NULL
          AND profile.name = seed.name
          AND profile.base_role_constraint = seed.role`,
      [STANDARD_TEMPLATES.map(([name]) => name), STANDARD_TEMPLATES.map(([, role]) => role)],
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_access_profiles_tenant_standard_template
        ON access_profiles (tenant_id, standard_template_role)
        WHERE standard_template_role IS NOT NULL AND deleted_at IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS uq_access_profiles_tenant_standard_template`);
    await queryRunner.query(`
      ALTER TABLE access_profiles
        DROP CONSTRAINT IF EXISTS ck_access_profiles_standard_template_system,
        DROP COLUMN IF EXISTS standard_template_role
    `);
  }
}
