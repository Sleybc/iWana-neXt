import {
  MIGRATION_CANDIDATE_WITHHELD_REASONS,
  MIGRATION_OBSERVATIONS,
  MigrationPendingValueSchema,
} from '@iwana/shared';
import {
  MIGRATION_BATCH_REPORT_OPENAPI,
  MIGRATION_PENDING_VALUE_OPENAPI,
} from './migration-openapi.schemas';

type Schema = {
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, Schema>;
  type?: string;
  minimum?: number;
};

const counts = (): Schema => MIGRATION_BATCH_REPORT_OPENAPI.properties!['counts'] as Schema;

describe('MIGRATION_BATCH_REPORT_OPENAPI (conteos de tareas de la ola D)', () => {
  it.each(['tareasImportables', 'tareasAbiertas', 'actividadImportada'])(
    '%s es un entero >= 0 opcional (los lotes anteriores no lo traen)',
    (key) => {
      const schema = counts().properties![key];
      expect(schema).toMatchObject({ type: 'integer', minimum: 0 });
      expect(counts().required).not.toContain(key);
    },
  );

  it('las observaciones declaran cada valor del contrato, incluidas las de tareas', () => {
    const declared = Object.keys(counts().properties!['observaciones']!.properties!);
    expect(declared).toEqual(expect.arrayContaining([...MIGRATION_OBSERVATIONS]));
    expect(declared).toEqual(
      expect.arrayContaining(['LECTURA_API_TRUNCADA', 'TAREAS_SIN_CLIENTE_EN_UISP']),
    );
  });
});

describe('MIGRATION_PENDING_VALUE_OPENAPI (candidatos de titular, SR2-07)', () => {
  const properties = MIGRATION_PENDING_VALUE_OPENAPI.properties as Record<string, Schema>;

  it('declara los mismos campos que el contrato; los del candidato son opcionales', () => {
    expect(Object.keys(properties).sort()).toEqual(
      Object.keys(MigrationPendingValueSchema.shape).sort(),
    );
    for (const key of ['candidateRef', 'titularSummary', 'candidateWithheld']) {
      expect(MIGRATION_PENDING_VALUE_OPENAPI.required).not.toContain(key);
    }
  });

  it('candidateWithheld enumera los motivos del contrato', () => {
    expect(properties['candidateWithheld']?.enum).toEqual([
      ...MIGRATION_CANDIDATE_WITHHELD_REASONS,
    ]);
  });
});
