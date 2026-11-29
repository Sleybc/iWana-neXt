import { WorkOrderSourceContext } from '../../enums/wfm/work-order-source-context.enum';
import {
  MIGRATION_ENTITIES,
  MIGRATION_EXTERNAL_ID_PREFIX,
  MIGRATION_OBSERVATIONS,
  MigrationBatchCountsSchema,
} from './migration-import.contract';

const baseCounts = {
  procesamiento: 'COMPLETADO',
  archivos: { recibidos: 1, leidos: 1, rechazados: {} },
  entidades: {},
  observaciones: {},
  tareasSinFuente: 0,
  pendientesEquivalencia: [],
  procesadoEn: null,
};

describe('Contrato de importación de tareas de UISP (ola D, ADR-110 D18)', () => {
  it('declara la entidad TAREA con prefijo job', () => {
    expect(MIGRATION_ENTITIES).toContain('TAREA');
    expect(MIGRATION_EXTERNAL_ID_PREFIX.TAREA).toBe('job');
  });

  it('declara las observaciones de tareas abiertas y de lectura truncada, sin repetidos', () => {
    expect(MIGRATION_OBSERVATIONS).toEqual(
      expect.arrayContaining(['TAREAS_ABIERTAS_EN_UISP', 'LECTURA_API_TRUNCADA']),
    );
    expect(new Set(MIGRATION_OBSERVATIONS).size).toBe(MIGRATION_OBSERVATIONS.length);
  });

  it('declara LECTURA_API_TRUNCADA y TAREAS_SIN_CLIENTE_EN_UISP como observaciones válidas de un informe', () => {
    for (const observation of ['LECTURA_API_TRUNCADA', 'TAREAS_SIN_CLIENTE_EN_UISP'] as const) {
      expect(MIGRATION_OBSERVATIONS).toContain(observation);
      const parsed = MigrationBatchCountsSchema.safeParse({
        ...baseCounts,
        observaciones: { [observation]: 3 },
      });
      expect(parsed.success).toBe(true);
    }
    expect(
      MigrationBatchCountsSchema.safeParse({
        ...baseCounts,
        observaciones: { LECTURA_INVENTADA: 1 },
      }).success,
    ).toBe(false);
  });

  it('acepta conteos opcionales de tareas y actividad, y los de lotes viejos sin ellos', () => {
    expect(MigrationBatchCountsSchema.safeParse(baseCounts).success).toBe(true);
    const parsed = MigrationBatchCountsSchema.safeParse({
      ...baseCounts,
      tareasImportables: 3,
      tareasAbiertas: 1,
      actividadImportada: 0,
    });
    expect(parsed.success).toBe(true);
  });

  it('rechaza conteos de tareas negativos o fraccionarios', () => {
    for (const key of ['tareasImportables', 'tareasAbiertas', 'actividadImportada']) {
      expect(MigrationBatchCountsSchema.safeParse({ ...baseCounts, [key]: -1 }).success).toBe(
        false,
      );
      expect(MigrationBatchCountsSchema.safeParse({ ...baseCounts, [key]: 1.5 }).success).toBe(
        false,
      );
    }
  });

  it('el origen de OT incluye MIGRATION', () => {
    expect(WorkOrderSourceContext.MIGRATION).toBe('MIGRATION');
  });
});
