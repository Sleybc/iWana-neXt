import { MigrationInterface, QueryRunner } from 'typeorm';

const DESTRUCTIVE_DOWN_ENV_VAR = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';

/** Cuerpo de `subscriber_note_guard()` de la 181; `down()` lo restaura tal cual. */
const GUARD_FUNCTION_181 = `
      CREATE OR REPLACE FUNCTION subscriber_note_guard()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $function$
      DECLARE
        target_subscriber uuid;
        titular_is_anonymized boolean := false;
      BEGIN
        IF current_setting('iwana.titular_erasure', true) = 'on' THEN
          IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
          RETURN NEW;
        END IF;

        IF current_setting('iwana.pii_reencrypt', true) = 'on' THEN
          IF TG_OP = 'UPDATE'
             AND NEW.id IS NOT DISTINCT FROM OLD.id
             AND NEW.subscriber_id IS NOT DISTINCT FROM OLD.subscriber_id
             AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by
             AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
             AND (to_jsonb(NEW) - 'body_encrypted') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'body_encrypted') THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'El recifrado solo puede cambiar body_encrypted de una nota.'
            USING ERRCODE = '55000', HINT = 'SUBSCRIBER_NOTE_REENCRYPT_ONLY';
        END IF;

        IF TG_OP = 'INSERT' THEN
          target_subscriber := NEW.subscriber_id;
        ELSE
          target_subscriber := OLD.subscriber_id;
        END IF;

        -- Schema del trigger, no el search_path de la sesión: la guarda no depende de él.
        EXECUTE format(
          'SELECT anonymized_at IS NOT NULL FROM %I.subscribers WHERE id = $1 FOR SHARE',
          TG_TABLE_SCHEMA
        )
          INTO titular_is_anonymized
          USING target_subscriber;

        IF COALESCE(titular_is_anonymized, false) THEN
          RAISE EXCEPTION 'La fila pertenece a un titular anonimizado y es de solo lectura.'
            USING ERRCODE = '55000', HINT = 'PRIVACY_TITULAR_ANONYMIZED';
        END IF;

        IF TG_OP = 'INSERT' THEN
          RETURN NEW;
        END IF;

        RAISE EXCEPTION 'Las notas del suscriptor son de solo inserción.'
          USING ERRCODE = '55000', HINT = 'SUBSCRIBER_NOTE_APPEND_ONLY';
      END;
      $function$
    `;

/** Cuerpo de la 221: el de la 181 más la excepción `iwana.migration_revert`. */
const GUARD_FUNCTION_221 = `
      CREATE OR REPLACE FUNCTION subscriber_note_guard()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $function$
      DECLARE
        target_subscriber uuid;
        titular_is_anonymized boolean := false;
      BEGIN
        IF current_setting('iwana.titular_erasure', true) = 'on' THEN
          IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
          RETURN NEW;
        END IF;

        IF current_setting('iwana.pii_reencrypt', true) = 'on' THEN
          IF TG_OP = 'UPDATE'
             AND NEW.id IS NOT DISTINCT FROM OLD.id
             AND NEW.subscriber_id IS NOT DISTINCT FROM OLD.subscriber_id
             AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by
             AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
             AND (to_jsonb(NEW) - 'body_encrypted') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'body_encrypted') THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'El recifrado solo puede cambiar body_encrypted de una nota.'
            USING ERRCODE = '55000', HINT = 'SUBSCRIBER_NOTE_REENCRYPT_ONLY';
        END IF;

        IF TG_OP = 'INSERT' THEN
          target_subscriber := NEW.subscriber_id;
        ELSE
          target_subscriber := OLD.subscriber_id;
        END IF;

        -- Schema del trigger, no el search_path de la sesión: la guarda no depende de él.
        EXECUTE format(
          'SELECT anonymized_at IS NOT NULL FROM %I.subscribers WHERE id = $1 FOR SHARE',
          TG_TABLE_SCHEMA
        )
          INTO titular_is_anonymized
          USING target_subscriber;

        IF COALESCE(titular_is_anonymized, false) THEN
          RAISE EXCEPTION 'La fila pertenece a un titular anonimizado y es de solo lectura.'
            USING ERRCODE = '55000', HINT = 'PRIVACY_TITULAR_ANONYMIZED';
        END IF;

        -- Reversión de una importación (221): solo borra notas importadas.
        IF current_setting('iwana.migration_revert', true) = 'on' THEN
          IF TG_OP = 'DELETE' AND OLD.import_batch_id IS NOT NULL THEN
            RETURN OLD;
          END IF;
          RAISE EXCEPTION 'La reversión de una importación solo puede borrar notas importadas.'
            USING ERRCODE = '55000', HINT = 'SUBSCRIBER_NOTE_REVERT_ONLY';
        END IF;

        IF TG_OP = 'INSERT' THEN
          RETURN NEW;
        END IF;

        RAISE EXCEPTION 'Las notas del suscriptor son de solo inserción.'
          USING ERRCODE = '55000', HINT = 'SUBSCRIBER_NOTE_APPEND_ONLY';
      END;
      $function$
    `;

/**
 * Migración 221 — columnas de importación de `subscriber_note` y excepción de reversión
 * (UISP ola C, titular completo, D-C3; spec §13.7).
 *
 * Schema tenant. Añade a `subscriber_note`:
 * - `external_id text NULL` con índice único parcial `uq_subscriber_note_external_id`
 *   (`WHERE external_id IS NOT NULL`): idempotencia de la nota importada de UISP.
 * - `import_batch_id uuid NULL` con índice parcial `idx_subscriber_note_import_batch`:
 *   identifica las notas de un lote para poder revertirlo.
 *
 * Redefine `subscriber_note_guard()` (181) con un bloque nuevo, después del rechazo de
 * titular anonimizado y antes del INSERT: con `iwana.migration_revert = 'on'` solo se permite
 * DELETE de una nota con `import_batch_id` (HINT `SUBSCRIBER_NOTE_REVERT_ONLY` en cualquier
 * otro caso). Las excepciones `iwana.titular_erasure` e `iwana.pii_reencrypt` no cambian; la
 * segunda compara `to_jsonb(NEW) - 'body_encrypted'`, por lo que cubre las columnas nuevas.
 *
 * Reversibilidad: `down()` restaura la función exacta de la 181 y retira índices y columnas.
 * Si hay notas con `import_batch_id` lo bloquea salvo `{DESTRUCTIVE_DOWN_ENV_VAR}=true`
 * (se perdería el vínculo con el lote; las notas permanecen). No hay backfill.
 */
export class SubscriberNoteImportColumns2210000000221 implements MigrationInterface {
  name = 'SubscriberNoteImportColumns2210000000221';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE subscriber_note
        ADD COLUMN IF NOT EXISTS external_id text NULL,
        ADD COLUMN IF NOT EXISTS import_batch_id uuid NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_subscriber_note_external_id
        ON subscriber_note (external_id) WHERE external_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_subscriber_note_import_batch
        ON subscriber_note (import_batch_id) WHERE import_batch_id IS NOT NULL
    `);
    await queryRunner.query(GUARD_FUNCTION_221);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasColumn = (await queryRunner.query(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'subscriber_note'
            AND column_name = 'import_batch_id'
       ) AS present`,
    )) as Array<{ present: boolean }>;
    if (hasColumn[0]?.present && process.env[DESTRUCTIVE_DOWN_ENV_VAR] !== 'true') {
      const rows = (await queryRunner.query(
        `SELECT COUNT(*)::int AS total FROM subscriber_note WHERE import_batch_id IS NOT NULL`,
      )) as Array<{ total: number }>;
      const total = rows[0]?.total ?? 0;
      if (total > 0) {
        throw new Error(
          `Rollback de SubscriberNoteImportColumns bloqueado: hay ${total} nota(s) importada(s). ` +
            `Para continuar de forma destructiva, exporte ${DESTRUCTIVE_DOWN_ENV_VAR}=true.`,
        );
      }
    }
    await queryRunner.query(GUARD_FUNCTION_181);
    await queryRunner.query('DROP INDEX IF EXISTS idx_subscriber_note_import_batch');
    await queryRunner.query('DROP INDEX IF EXISTS uq_subscriber_note_external_id');
    await queryRunner.query(`
      ALTER TABLE subscriber_note
        DROP COLUMN IF EXISTS import_batch_id,
        DROP COLUMN IF EXISTS external_id
    `);
  }
}
