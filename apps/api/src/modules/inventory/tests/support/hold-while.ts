import type { DataSource, EntityManager } from 'typeorm';
import { runInTenantSchema } from '@iwana/db';

/**
 * Toma bloqueos con `lock` y arranca las operaciones una tras otra mientras siguen tomados: cada una
 * empieza cuando la anterior queda esperando o termina. Al soltarlos, siguen todas a la vez.
 */
export async function holdWhile(
  dataSource: DataSource,
  schemaName: string,
  lock: (manager: EntityManager) => Promise<unknown>,
  operations: Array<() => Promise<unknown>>,
): Promise<Array<PromiseSettledResult<unknown>>> {
  const running: Array<Promise<PromiseSettledResult<unknown>>> = [];

  await runInTenantSchema(dataSource, schemaName, async ({ manager }) => {
    await lock(manager);
    const [{ pid }] = (await manager.query('SELECT pg_backend_pid() AS pid')) as [{ pid: number }];

    let finished = 0;
    for (const operation of operations) {
      running.push(
        Promise.allSettled([operation()]).then(([result]) => {
          finished += 1;
          return result!;
        }),
      );
      const deadline = Date.now() + 10_000;
      for (;;) {
        // Esperan a esta transacción o a otra que ya la espera.
        const [{ waiting }] = (await dataSource.query(
          `WITH session AS (SELECT pid, pg_blocking_pids(pid) AS blockers FROM pg_stat_activity)
           SELECT COUNT(*)::int AS waiting FROM session s
            WHERE $1 = ANY(s.blockers)
               OR EXISTS (SELECT 1 FROM session b
                           WHERE b.pid = ANY(s.blockers) AND $1 = ANY(b.blockers))`,
          [pid],
        )) as [{ waiting: number }];
        if (waiting + finished >= running.length) break;
        if (Date.now() > deadline) throw new Error('La operación no terminó ni quedó esperando.');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
  });

  return Promise.all(running);
}
