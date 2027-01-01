import { AnonymizeExecutionOrderTransitionRetention1340000000000 } from './134_anonymize_execution_order_transition_retention';
import { PurgeExecutionOrderTransitionNote2570000000257 } from './257_purge_execution_order_transition_note';

/** SQL emitido, con los espacios normalizados. */
async function emitted(run: (queryRunner: never) => Promise<void>): Promise<string[]> {
  const queries: string[] = [];
  await run({
    query: async (sql: string) => {
      queries.push(sql.replace(/\s+/g, ' ').trim());
      return [];
    },
  } as never);
  return queries;
}

describe('257 — la purga vacía la nota', () => {
  const migration = new PurgeExecutionOrderTransitionNote2570000000257();
  let original: string;

  beforeAll(async () => {
    const queries = await emitted((qr) =>
      new AnonymizeExecutionOrderTransitionRetention1340000000000().up(qr),
    );
    original = queries.find((sql) => sql.startsWith('CREATE OR REPLACE FUNCTION')) ?? '';
    expect(original).toContain('status_transitions_anonymized');
  });

  it('down() emite solo la función que deja la 134', async () => {
    expect(await emitted((qr) => migration.down(qr))).toEqual([original]);
  });

  it('up() difiere de la 134 solo en la nota', async () => {
    const [sql, ...rest] = await emitted((qr) => migration.up(qr));
    expect(rest).toEqual([]);
    expect(sql).not.toBe(original);
    expect(
      sql
        ?.replace('reason = NULL, note = NULL FROM', 'reason = NULL FROM')
        .replace('(actor + motivo + nota)', '(actor + motivo)'),
    ).toBe(original);
  });
});
