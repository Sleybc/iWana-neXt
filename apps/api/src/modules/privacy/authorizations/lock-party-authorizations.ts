import type { EntityManager } from 'typeorm';

/**
 * Serializa, hasta el fin de la transacción, quien escribe autorizaciones de un titular con quien
 * decide apoyado en ellas (conversión y reactivación de suscriptores).
 */
export async function lockPartyAuthorizations(
  manager: EntityManager,
  partyId: string,
): Promise<void> {
  await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `privacy-authorization:${partyId.toLowerCase()}`,
  ]);
}
