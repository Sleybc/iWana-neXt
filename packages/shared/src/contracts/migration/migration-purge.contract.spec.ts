import {
  MIGRATION_ERROR_CODES,
  MIGRATION_PURGE_MAX_DAYS,
  MigrationBatchListQuerySchema,
  MigrationPurgePostponeSchema,
} from './migration-import.contract';

describe('Contrato de retención de los archivos del lote (spec 2026-11-10 §3.4)', () => {
  it.each([7, 15, 30])('aplazar admite %i días con un motivo de la lista', (days) => {
    const body = { days, reason: 'AUTORES_PENDIENTES' };
    expect(MigrationPurgePostponeSchema.parse(body)).toEqual(body);
  });

  it.each([
    ['días fuera de la lista', { days: 8, reason: 'OTRO' }],
    ['días como texto', { days: '7', reason: 'OTRO' }],
    ['sin motivo', { days: 7 }],
    ['motivo en texto libre', { days: 7, reason: 'Falta revisar' }],
    ['campos de más', { days: 7, reason: 'OTRO', detalle: 'texto libre' }],
  ])('aplazar rechaza %s', (_case, body) => {
    expect(MigrationPurgePostponeSchema.safeParse(body).success).toBe(false);
  });

  it('purgeWithinDays es opcional y va de 1 a 30', () => {
    expect(MigrationBatchListQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(MigrationBatchListQuerySchema.parse({ purgeWithinDays: '7' }).purgeWithinDays).toBe(7);
    for (const purgeWithinDays of ['0', '31', '1.5', 'x', '']) {
      expect(MigrationBatchListQuerySchema.safeParse({ purgeWithinDays }).success).toBe(false);
    }
  });

  it('el tope del aplazamiento son 90 días desde la creación del lote', () => {
    expect(MIGRATION_PURGE_MAX_DAYS).toBe(90);
  });

  it('declara los códigos de error de la retención', () => {
    expect(MIGRATION_ERROR_CODES).toEqual(
      expect.arrayContaining([
        'MIGRATION_BATCH_PURGED',
        'MIGRATION_BATCH_FILES_NOT_PURGEABLE',
        'MIGRATION_BATCH_ERASURE_PENDING',
        'MIGRATION_BATCH_POSTPONE_LIMIT',
        'MIGRATION_BATCH_BUSY',
      ]),
    );
  });
});
