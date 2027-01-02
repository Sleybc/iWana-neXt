import { EXECUTION_ORDER_RETENTION_MAX_EXTENSION_MONTHS } from '@iwana/shared';
import { PurgeExecutionOrderTransitionNote2570000000257 } from './257_purge_execution_order_transition_note';
import { ExtendExecutionOrderRetention2580000000258 } from './258_extend_execution_order_retention';

/** SQL emitido, con los espacios normalizados. `extended`: órdenes con el plazo ampliado. */
async function emitted(
  run: (queryRunner: never) => Promise<void>,
  extended = 0,
): Promise<string[]> {
  const queries: string[] = [];
  await run({
    query: async (sql: string) => {
      queries.push(sql.replace(/\s+/g, ' ').trim());
      return [{ total: extended }];
    },
  } as never);
  return queries;
}

const DESTRUCTIVE_DOWN = 'IWANA_ALLOW_DESTRUCTIVE_TENANT_DOWN';

describe('258 — ampliar el plazo del historial', () => {
  const migration = new ExtendExecutionOrderRetention2580000000258();
  const previousFlag = process.env[DESTRUCTIVE_DOWN];
  let purge257: string;

  beforeAll(async () => {
    [purge257 = ''] = await emitted((qr) =>
      new PurgeExecutionOrderTransitionNote2570000000257().up(qr),
    );
    expect(purge257).toContain('status_transitions_anonymized');
  });
  beforeEach(() => delete process.env[DESTRUCTIVE_DOWN]);
  afterAll(() => {
    if (previousFlag === undefined) delete process.env[DESTRUCTIVE_DOWN];
    else process.env[DESTRUCTIVE_DOWN] = previousFlag;
  });

  it('la purga difiere de la 257 solo en el vencimiento y en saltar las órdenes bloqueadas', async () => {
    const [, , purge258 = ''] = await emitted((qr) => migration.up(qr));
    const expiry257 = purge257.slice(
      purge257.lastIndexOf('COALESCE('),
      purge257.indexOf('ORDER BY t.changed_at'),
    );
    expect(
      purge258
        .replace(' (más los ampliados)', '')
        .replace(
          'execution_order_history_expires_at( o.tenant_id, o.id, o.closed_at, o.retention_extension_months ) <= NOW() ',
          () => expiry257,
        )
        .replace(
          ' -- Una orden ocupada se trata en la corrida siguiente; al bloquearla se releen sus meses. FOR UPDATE OF o SKIP LOCKED',
          '',
        ),
    ).toBe(purge257);
    expect(purge258).not.toBe(purge257);
  });

  it('el CHECK de la base usa el mismo tope que el contrato', async () => {
    const [addColumn] = await emitted((qr) => migration.up(qr));
    expect(addColumn).toContain(`BETWEEN 0 AND ${EXECUTION_ORDER_RETENTION_MAX_EXTENSION_MONTHS})`);
  });

  it('down() restaura la función de la 257 antes de quitar la columna', async () => {
    const [, purge, dropFunction, dropColumn, ...rest] = await emitted((qr) => migration.down(qr));
    expect(purge).toBe(purge257);
    expect(dropFunction).toContain('DROP FUNCTION');
    expect(dropColumn).toContain('DROP COLUMN');
    expect(rest).toEqual([]);
  });

  it('down() se niega si hay plazos ampliados, salvo con la variable de reversión destructiva', async () => {
    await expect(emitted((qr) => migration.down(qr), 2)).rejects.toThrow(DESTRUCTIVE_DOWN);
    process.env[DESTRUCTIVE_DOWN] = 'true';
    expect((await emitted((qr) => migration.down(qr), 2))[0]).toBe(purge257);
  });
});
