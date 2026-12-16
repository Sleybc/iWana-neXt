import { MigrationInterface, QueryRunner } from 'typeorm';

const NATURAL_DOCUMENT =
  "person_type = 'NATURAL' AND document_type IS NOT NULL AND (document_number_encrypted IS NOT NULL OR anonymized_at IS NOT NULL) AND first_name IS NOT NULL AND last_name IS NOT NULL";
const JURIDICA = "person_type = 'JURIDICA' AND nit IS NOT NULL AND business_name IS NOT NULL";
// `IS NOT NULL AND <>` y no `IS DISTINCT FROM`: un segmento NULL no debe liberar el estrato.
const NON_RESIDENTIAL_SEGMENT =
  "(customer_segment IS NOT NULL AND customer_segment <> 'RESIDENTIAL')";

/**
 * Migracion 240: «Comercial» (estrato null) para persona natural con segmento no residencial
 * (ADR-093 D1-D2: uso no residencial = 19 % sin estrato).
 *
 * `up` amplia `chk_subscriber_person_fields`: el NATURAL admite `stratum` NULL tambien cuando
 * el segmento no es RESIDENTIAL; el resto del CHECK (documento, nombres, excepcion
 * `anonymized_at`, rama JURIDICA) queda igual. No cambia datos.
 *
 * `down` restaura el CHECK de la 177. Si hay NATURAL sin estrato y sin anonimizar (comerciales)
 * falla con un mensaje claro y sin tocar datos: no se inventan estratos.
 */
export class SubscriberStratumOptionalNonResidential2400000000240 implements MigrationInterface {
  name = 'SubscriberStratumOptionalNonResidential2400000000240';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE subscribers
        DROP CONSTRAINT chk_subscriber_person_fields,
        ADD CONSTRAINT chk_subscriber_person_fields CHECK (
          (${NATURAL_DOCUMENT} AND (stratum IS NOT NULL OR anonymized_at IS NOT NULL OR ${NON_RESIDENTIAL_SEGMENT}))
          OR (${JURIDICA})
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const rows: Array<{ total: number }> = await queryRunner.query(
      `SELECT count(*)::int AS total FROM subscribers
        WHERE person_type = 'NATURAL' AND stratum IS NULL AND anonymized_at IS NULL`,
    );
    const total = rows[0]?.total ?? 0;
    if (total > 0) {
      throw new Error(
        `No se puede revertir la migracion 240: ${total} suscriptor(es) de persona natural sin estrato y sin anonimizar (comerciales). Asigna un estrato a cada uno antes de revertir; no se modifico ningun dato.`,
      );
    }
    await queryRunner.query(`
      ALTER TABLE subscribers
        DROP CONSTRAINT chk_subscriber_person_fields,
        ADD CONSTRAINT chk_subscriber_person_fields CHECK (
          (${NATURAL_DOCUMENT} AND (stratum IS NOT NULL OR anonymized_at IS NOT NULL))
          OR (${JURIDICA})
        )
    `);
  }
}
