import { QueryFailedError } from 'typeorm';

type PostgresDriverError = {
  code?: string;
  constraint?: string;
};

export function isPostgresUniqueViolation(error: unknown, constraint?: string): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }

  const driverError = error.driverError as PostgresDriverError | undefined;
  if (driverError?.code !== '23505') {
    return false;
  }

  if (constraint && driverError.constraint !== constraint) {
    return false;
  }

  return true;
}

export interface QueryableManager {
  query: (sql: string, params?: unknown[]) => Promise<unknown>;
}

/**
 * Escritura que puede chocar con un único y a la que le sigue más trabajo: tras un 23505 la
 * transacción queda abortada (25P02) hasta volver a un punto de guardado.
 */
export async function saveWithinSavepoint<T>(
  manager: Partial<QueryableManager>,
  save: () => Promise<T>,
): Promise<T> {
  if (typeof manager.query !== 'function') {
    return save();
  }

  await manager.query('SAVEPOINT unique_attempt');
  try {
    const saved = await save();
    await manager.query('RELEASE SAVEPOINT unique_attempt');
    return saved;
  } catch (error) {
    if (isPostgresUniqueViolation(error)) {
      await manager.query('ROLLBACK TO SAVEPOINT unique_attempt');
    }
    throw error;
  }
}

/**
 * Serializa una sección crítica por clave lógica dentro de la transacción actual.
 * El lock es `xact`: PostgreSQL lo libera al hacer COMMIT o ROLLBACK.
 */
export async function acquireTransactionAdvisoryLock(
  manager: QueryableManager,
  lockKey: string,
): Promise<void> {
  await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [lockKey]);
}

/** Las ubicaciones de una empresa se crean una tras otra: la tabla no tiene único de código ni de sitio. */
export async function acquireLocationCodeLock(
  manager: QueryableManager,
  tenantId: string,
): Promise<void> {
  await acquireTransactionAdvisoryLock(manager, `stock-location-code:${tenantId}`);
}

export async function acquireIdempotencyTransactionLock(
  manager: QueryableManager,
  idempotencyKey: string,
): Promise<void> {
  await acquireTransactionAdvisoryLock(manager, idempotencyKey);
}
