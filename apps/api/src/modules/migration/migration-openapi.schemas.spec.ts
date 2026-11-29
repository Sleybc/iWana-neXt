import { MIGRATION_OBSERVATIONS } from '@iwana/shared';
import { MIGRATION_BATCH_REPORT_OPENAPI } from './migration-openapi.schemas';

type Schema = {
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
